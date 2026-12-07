// ---------------------------------------------------------------------
// Módulo Proyección (docs/proyeccion/): rol Proyeccionista y tablas.
//
// Mismo criterio que schema_ronda21/22/23 y schema_concesiones: todo
// aditivo e idempotente (corre en cada arranque), igual en SQLite y
// Postgres, y la carga inicial de datos corre una sola vez
// (schema_migrations). No se borra ninguna tabla, columna ni dato.
//
// Convenciones:
//  - Prefijo proy_ en todas las tablas (el pedido sugiere nombres sin
//    prefijo: salas, equipos, trailers…; se les antepone proy_ para que no
//    choquen con nada y se reconozcan como del módulo, igual que conc_).
//  - Fechas de negocio como texto AAAA-MM-DD (hora de Argentina).
//  - Booleanos como INTEGER 0/1. Números con decimales: REAL en SQLite y
//    DOUBLE PRECISION en Postgres.
//  - Quién y cuándo en cada fila (created_*, y updated_* donde se edita).
//  - Las tablas de datos referencian sucursales(id) SIN cascada: un
//    complejo con datos de Proyección no se puede borrar por accidente.
// ---------------------------------------------------------------------
const db = require('./db');
const roles = require('./roles');
const { ddl, addColumnIfMissing } = require('./schema_ronda22');
const U = require('../public/js/proyeccion-util');

async function migrationApplied(name) {
  return !!(await db.get('SELECT 1 FROM schema_migrations WHERE name = ?', [name]));
}
async function markMigrationApplied(name) {
  await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
}

// ---------------------------------------------------------------------
// Rol "proyeccionista": hay que sumarlo al CHECK de users.role.
// Postgres deja sacar y poner el CHECK. SQLite no: se reconstruye la tabla
// a partir de SU definición actual (no de una lista de columnas escrita a
// mano, que quedaría vieja con cada columna nueva), conservando ids, filas,
// índices y disparadores.
// ---------------------------------------------------------------------
async function roleCheckAllowsProyeccionista(isPg) {
  if (isPg) {
    const row = await db.get(
      `SELECT cc.check_clause AS def FROM information_schema.check_constraints cc
       JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = cc.constraint_name
       WHERE ccu.table_name = 'users' AND ccu.column_name = 'role'`
    );
    return !!(row && row.def) && roles.ROLES.every((r) => row.def.includes(`'${r}'`));
  }
  const row = await db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`);
  return !!(row && row.sql) && roles.ROLES.every((r) => row.sql.includes(`'${r}'`));
}

// Devuelve la definición de users con el rol nuevo y otro nombre de tabla, o
// null si no se reconoce la forma esperada (en ese caso no se toca nada).
function rebuildUsersSql(sql) {
  const renamed = sql.replace(/^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`[]?users["'`\]]?/i, 'CREATE TABLE users_proy_new');
  if (renamed === sql) return null;
  let hits = 0;
  // Se suman los roles que falten (proyeccionista, staff_inventario y los que
  // se agreguen después a roles.ROLES).
  const out = renamed.replace(/(CHECK\s*\(\s*role\s+IN\s*\()([^)]*)(\))/i, (m, a, list, c) => {
    hits += 1;
    const faltan = roles.ROLES.filter((r) => !list.includes(`'${r}'`));
    return `${a}${list.trim()}${faltan.map((r) => `,'${r}'`).join('')}${c}`;
  });
  return hits === 1 ? out : null;
}

async function migrateRoleProyeccionista(isPg) {
  if (await roleCheckAllowsProyeccionista(isPg)) return;
  if (isPg) {
    await db.exec('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check');
    await db.exec(`ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (${roles.ROLES.map((r) => `'${r}'`).join(',')}))`);
    return;
  }
  const table = await db.get(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'`);
  const newSql = table && table.sql ? rebuildUsersSql(table.sql) : null;
  if (!newSql) throw new Error('Proyección: no se pudo leer la definición de la tabla users para sumar el rol proyeccionista');
  const extras = await db.all(`SELECT sql FROM sqlite_master WHERE tbl_name = 'users' AND type IN ('index', 'trigger') AND sql IS NOT NULL`);
  const before = await db.get('SELECT COUNT(*) AS n FROM users');
  await db.exec('PRAGMA foreign_keys = OFF;');
  try {
    await db.exec('DROP TABLE IF EXISTS users_proy_new;');
    await db.exec(`${newSql};`);
    await db.exec('INSERT INTO users_proy_new SELECT * FROM users;');
    const copied = await db.get('SELECT COUNT(*) AS n FROM users_proy_new');
    if (Number(copied.n) !== Number(before.n)) {
      await db.exec('DROP TABLE users_proy_new;');
      throw new Error('Proyección: la copia de usuarios no coincide; no se cambió nada');
    }
    await db.exec('DROP TABLE users; ALTER TABLE users_proy_new RENAME TO users;');
    for (const e of extras) await db.exec(`${e.sql};`);
  } finally {
    await db.exec('PRAGMA foreign_keys = ON;');
  }
}

// ---------------------------------------------------------------------
// Tablas
// ---------------------------------------------------------------------
async function createTables(isPg) {
  const { idType, ts, now } = ddl(isPg);
  const num = isPg ? 'DOUBLE PRECISION' : 'REAL';
  const userRef = 'INTEGER REFERENCES users(id) ON DELETE SET NULL';
  const sucRef = 'INTEGER NOT NULL REFERENCES sucursales(id)';
  await db.exec(`
    CREATE TABLE IF NOT EXISTS proy_complejos (
      sucursal_id INTEGER PRIMARY KEY REFERENCES sucursales(id) ON DELETE CASCADE,
      tamano TEXT NOT NULL DEFAULT 'chico' CHECK (tamano IN ('grande','chico')),
      sigla TEXT,
      umbral_lampara_h INTEGER NOT NULL DEFAULT 100,
      limp_filtros_meses INTEGER NOT NULL DEFAULT 1,
      limp_proyector_meses INTEGER NOT NULL DEFAULT 6,
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS proy_salas (
      id ${idType},
      sucursal_id ${sucRef},
      numero INTEGER NOT NULL,
      nombre TEXT NOT NULL,
      activa INTEGER NOT NULL DEFAULT 1,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS proy_salas_suc_num_uidx ON proy_salas(sucursal_id, numero);

    CREATE TABLE IF NOT EXISTS proy_equipos (
      id ${idType},
      sucursal_id ${sucRef},
      sala_id INTEGER REFERENCES proy_salas(id),
      proyector_modelo TEXT,
      lente TEXT,
      conversor TEXT,
      es_3d INTEGER,
      servidor_modelo TEXT,
      servidor_serie TEXT,
      software TEXT,
      pantalla_m ${num},
      procesador TEXT,
      potencias TEXT,
      potencias_watts TEXT,
      parlantes TEXT,
      parlantes_cantidad TEXT,
      lampara_tipo TEXT,
      lampara_vida_util_h ${num},
      cantidad_lamparas INTEGER,
      activo INTEGER NOT NULL DEFAULT 1,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_equipos_suc_idx ON proy_equipos(sucursal_id, sala_id);

    CREATE TABLE IF NOT EXISTS proy_equipo_historial (
      id ${idType},
      equipo_id INTEGER NOT NULL REFERENCES proy_equipos(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL,
      detalle TEXT,
      fecha TEXT NOT NULL,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS proy_equipo_historial_idx ON proy_equipo_historial(equipo_id, fecha);

    CREATE TABLE IF NOT EXISTS proy_trailers (
      id ${idType},
      dcp TEXT NOT NULL,
      dcp_norm TEXT NOT NULL,
      titulo TEXT NOT NULL,
      titulo_norm TEXT NOT NULL,
      busqueda TEXT NOT NULL,
      duracion_seg INTEGER,
      tipo TEXT,
      imagen TEXT,
      dimension TEXT,
      idioma TEXT,
      subtitulo TEXT,
      version TEXT,
      audio TEXT,
      resolucion TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS proy_trailers_dcp_uidx ON proy_trailers(dcp_norm);
    CREATE INDEX IF NOT EXISTS proy_trailers_titulo_idx ON proy_trailers(titulo_norm);

    CREATE TABLE IF NOT EXISTS proy_discos (
      id ${idType},
      sucursal_id ${sucRef},
      codigo TEXT NOT NULL,
      fecha_ingreso TEXT NOT NULL,
      recibido_por TEXT,
      distribuidora TEXT,
      descripcion TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_discos_suc_fecha_idx ON proy_discos(sucursal_id, fecha_ingreso);

    CREATE TABLE IF NOT EXISTS proy_trailer_sucursales (
      trailer_id INTEGER NOT NULL REFERENCES proy_trailers(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      disco_id INTEGER REFERENCES proy_discos(id) ON DELETE SET NULL,
      fecha TEXT NOT NULL,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      PRIMARY KEY (trailer_id, sucursal_id)
    );
    CREATE INDEX IF NOT EXISTS proy_trailer_suc_fecha_idx ON proy_trailer_sucursales(sucursal_id, fecha);

    CREATE TABLE IF NOT EXISTS proy_disco_trailers (
      id ${idType},
      disco_id INTEGER NOT NULL REFERENCES proy_discos(id) ON DELETE CASCADE,
      orden INTEGER NOT NULL DEFAULT 0,
      dcp TEXT NOT NULL,
      dcp_norm TEXT NOT NULL,
      titulo TEXT,
      duracion_seg INTEGER,
      estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','si','no')),
      donde TEXT,
      motivo TEXT,
      trailer_id INTEGER REFERENCES proy_trailers(id) ON DELETE SET NULL,
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_disco_trailers_idx ON proy_disco_trailers(disco_id, orden);
    CREATE INDEX IF NOT EXISTS proy_disco_trailers_dcp_idx ON proy_disco_trailers(dcp_norm);

    CREATE TABLE IF NOT EXISTS proy_publicidades (
      id ${idType},
      nombre TEXT NOT NULL,
      nombre_norm TEXT NOT NULL,
      anunciante TEXT,
      duracion_seg INTEGER,
      desde TEXT NOT NULL,
      hasta TEXT NOT NULL,
      dcp TEXT,
      observaciones TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_publicidades_hasta_idx ON proy_publicidades(hasta);

    CREATE TABLE IF NOT EXISTS proy_publicidad_sucursales (
      publicidad_id INTEGER NOT NULL REFERENCES proy_publicidades(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      salas TEXT,
      retirada_fecha TEXT,
      retirada_por ${userRef},
      retirada_en ${ts},
      PRIMARY KEY (publicidad_id, sucursal_id)
    );
    CREATE INDEX IF NOT EXISTS proy_publicidad_suc_idx ON proy_publicidad_sucursales(sucursal_id);

    CREATE TABLE IF NOT EXISTS proy_publicidad_historial (
      id ${idType},
      publicidad_id INTEGER NOT NULL REFERENCES proy_publicidades(id) ON DELETE CASCADE,
      detalle TEXT NOT NULL,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS proy_publicidad_historial_idx ON proy_publicidad_historial(publicidad_id);

    CREATE TABLE IF NOT EXISTS proy_servidores (
      id ${idType},
      sucursal_id ${sucRef},
      tipo TEXT NOT NULL CHECK (tipo IN ('tms','sala')),
      sala_id INTEGER REFERENCES proy_salas(id),
      capacidad_gb ${num},
      libre_gb ${num},
      libre_por ${userRef},
      libre_en ${ts},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS proy_servidores_suc_idx ON proy_servidores(sucursal_id);

    CREATE TABLE IF NOT EXISTS proy_servidor_contenidos (
      id ${idType},
      servidor_id INTEGER NOT NULL REFERENCES proy_servidores(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      dcp TEXT NOT NULL,
      tamano_gb ${num},
      tipo TEXT NOT NULL DEFAULT 'pelicula' CHECK (tipo IN ('pelicula','trailer','publicidad')),
      nota TEXT,
      estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','autorizado','borrado')),
      autorizado_por ${userRef},
      autorizado_en ${ts},
      borrado_por ${userRef},
      borrado_en ${ts},
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_servidor_contenidos_idx ON proy_servidor_contenidos(servidor_id, estado);
    CREATE INDEX IF NOT EXISTS proy_servidor_contenidos_suc_idx ON proy_servidor_contenidos(sucursal_id, estado);

    CREATE TABLE IF NOT EXISTS proy_lampara_cambios (
      id ${idType},
      equipo_id INTEGER NOT NULL REFERENCES proy_equipos(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      fecha TEXT NOT NULL,
      potencia TEXT,
      vida_util_h ${num},
      horas_iniciales ${num} NOT NULL DEFAULT 0,
      lampara_numero INTEGER NOT NULL DEFAULT 1,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS proy_lampara_cambios_idx ON proy_lampara_cambios(equipo_id, fecha);

    CREATE TABLE IF NOT EXISTS proy_lampara_controles (
      id ${idType},
      equipo_id INTEGER NOT NULL REFERENCES proy_equipos(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      fecha TEXT NOT NULL,
      horas ${num} NOT NULL,
      cambio_id INTEGER REFERENCES proy_lampara_cambios(id) ON DELETE SET NULL,
      lampara_numero INTEGER NOT NULL DEFAULT 1,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    -- El índice único de controles (equipo, lámpara, fecha) se crea en migrateLamparas.
    CREATE INDEX IF NOT EXISTS proy_lampara_controles_suc_idx ON proy_lampara_controles(sucursal_id, fecha);

    CREATE TABLE IF NOT EXISTS proy_limpiezas (
      id ${idType},
      equipo_id INTEGER NOT NULL REFERENCES proy_equipos(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      sala_id INTEGER REFERENCES proy_salas(id),
      proyector INTEGER NOT NULL DEFAULT 0,
      filtros INTEGER NOT NULL DEFAULT 0,
      fecha TEXT NOT NULL,
      hecho_por TEXT,
      foto_data_url TEXT,
      observaciones TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS proy_limpiezas_idx ON proy_limpiezas(equipo_id, fecha);
    CREATE INDEX IF NOT EXISTS proy_limpiezas_suc_idx ON proy_limpiezas(sucursal_id, fecha);

    CREATE TABLE IF NOT EXISTS proy_anomalias (
      id ${idType},
      sucursal_id ${sucRef},
      sala_id INTEGER NOT NULL REFERENCES proy_salas(id),
      fecha TEXT NOT NULL,
      hora TEXT,
      que_paso TEXT NOT NULL,
      como_se_soluciono TEXT,
      anotado_por TEXT,
      persistente INTEGER NOT NULL DEFAULT 0,
      persistente_de INTEGER REFERENCES proy_anomalias(id) ON DELETE SET NULL,
      estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta','esperando_tecnico','resuelta')),
      resuelta_fecha TEXT,
      resuelta_comentario TEXT,
      resuelta_por ${userRef},
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_anomalias_suc_idx ON proy_anomalias(sucursal_id, sala_id, fecha);

    CREATE TABLE IF NOT EXISTS proy_posters (
      id ${idType},
      sucursal_id ${sucRef},
      pelicula TEXT NOT NULL,
      pelicula_norm TEXT NOT NULL,
      tipo TEXT NOT NULL DEFAULT 'poster' CHECK (tipo IN ('poster','banner')),
      cantidad TEXT,
      categoria TEXT,
      fecha_ingreso TEXT,
      fecha_estreno TEXT,
      etapa TEXT CHECK (etapa IN ('proximos','cartel','pasados')),
      estado TEXT NOT NULL DEFAULT 'disponible' CHECK (estado IN ('disponible','destacado','cerrado')),
      nota TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_posters_suc_idx ON proy_posters(sucursal_id, fecha_estreno);
    CREATE INDEX IF NOT EXISTS proy_posters_peli_idx ON proy_posters(pelicula_norm);

    CREATE TABLE IF NOT EXISTS proy_config (
      clave TEXT PRIMARY KEY,
      valor TEXT,
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS proy_avisos (
      clave TEXT PRIMARY KEY,
      sucursal_id INTEGER REFERENCES sucursales(id) ON DELETE CASCADE,
      notification_id INTEGER,
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

// ---------------------------------------------------------------------
// Carga inicial (una sola vez): tamaño de cada complejo y sus salas.
// Ruta 20 y Alto Verde: 7 salas (grandes). 60 Cuadras, Alta Gracia y
// Salsipuedes: 2 salas (chicos). Si una sucursal no está en esta lista no
// se le inventa nada: queda sin salas hasta que se carguen desde la app.
// Frecuencias por defecto: filtros 1 vez al mes en todos; proyector cada 3
// meses en los grandes y cada 6 en los chicos.
// ---------------------------------------------------------------------
const COMPLEJOS_INICIALES = [
  { nombre: 'ruta 20', tamano: 'grande', salas: 7, sigla: 'R20' },
  { nombre: 'alto verde', tamano: 'grande', salas: 7, sigla: 'AV' },
  { nombre: '60 cuadras', tamano: 'chico', salas: 2, sigla: '60C' },
  { nombre: 'alta gracia', tamano: 'chico', salas: 2, sigla: 'AG' },
  { nombre: 'salsipuedes', tamano: 'chico', salas: 2, sigla: 'SALSI' },
];

async function seedComplejosYSalas() {
  // Una marca por sucursal (no una sola global): así una sucursal de la lista
  // que se cree más adelante también recibe sus salas, una única vez.
  const sucursales = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  for (const s of sucursales) {
    const def = COMPLEJOS_INICIALES.find((c) => c.nombre === String(s.name).trim().toLowerCase());
    if (!def) continue;
    const MIGRATION = `proy_complejo_seed_v1:${s.id}`;
    if (await migrationApplied(MIGRATION)) continue;
    const existing = await db.get('SELECT 1 FROM proy_complejos WHERE sucursal_id = ?', [s.id]);
    if (!existing) {
      await db.run(
        'INSERT INTO proy_complejos (sucursal_id, tamano, sigla, umbral_lampara_h, limp_filtros_meses, limp_proyector_meses) VALUES (?, ?, ?, 100, 1, ?)',
        [s.id, def.tamano, def.sigla, def.tamano === 'grande' ? 3 : 6]
      );
    }
    for (let n = 1; n <= def.salas; n += 1) {
      const sala = await db.get('SELECT 1 FROM proy_salas WHERE sucursal_id = ? AND numero = ?', [s.id, n]);
      if (!sala) await db.run('INSERT INTO proy_salas (sucursal_id, numero, nombre) VALUES (?, ?, ?)', [s.id, n, `Sala ${n}`]);
    }
    await markMigrationApplied(MIGRATION);
  }
}

// ---------------------------------------------------------------------
// Dos lámparas en los proyectores NEC.
//  - proy_lamparas: una fila por lámpara de cada proyector (1 o 2), con su
//    vida útil, sus horas actuales y la fecha de instalación.
//  - Controles y cambios pasan a llevar el número de lámpara (1 por defecto:
//    todo lo cargado hasta hoy es de la Lámpara 1).
//  - El índice único de controles era (equipo, fecha): con dos lámparas
//    tiene que ser (equipo, lámpara, fecha). Se reemplaza el índice; no se
//    toca ninguna fila.
//  - Una sola vez: crea la Lámpara 1 de cada proyector con sus datos de hoy
//    y la Lámpara 2, vacía, en los NEC.
// ---------------------------------------------------------------------
async function migrateLamparas(isPg) {
  const { idType, ts, now } = ddl(isPg);
  const num = isPg ? 'DOUBLE PRECISION' : 'REAL';
  await addColumnIfMissing('proy_equipos', 'cantidad_lamparas', 'INTEGER', isPg);
  await addColumnIfMissing('proy_lampara_cambios', 'lampara_numero', 'INTEGER NOT NULL DEFAULT 1', isPg);
  await addColumnIfMissing('proy_lampara_controles', 'lampara_numero', 'INTEGER NOT NULL DEFAULT 1', isPg);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS proy_lamparas (
      id ${idType},
      proyector_id INTEGER NOT NULL REFERENCES proy_equipos(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      numero INTEGER NOT NULL CHECK (numero IN (1, 2)),
      potencia TEXT,
      vida_util_horas ${num},
      horas_actuales ${num},
      fecha_instalacion TEXT,
      created_at ${ts} DEFAULT ${now},
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS proy_lamparas_uidx ON proy_lamparas(proyector_id, numero);
    DROP INDEX IF EXISTS proy_lampara_controles_uidx;
    CREATE UNIQUE INDEX IF NOT EXISTS proy_lampara_controles_lamp_uidx ON proy_lampara_controles(equipo_id, lampara_numero, fecha);
    CREATE INDEX IF NOT EXISTS proy_lampara_cambios_lamp_idx ON proy_lampara_cambios(equipo_id, lampara_numero, fecha);
  `);
  const MIGRATION = 'proy_lamparas_v1';
  if (await migrationApplied(MIGRATION)) return;
  const equipos = await db.all('SELECT * FROM proy_equipos ORDER BY id');
  for (const e of equipos) {
    const cambio = await db.get('SELECT id, fecha, horas_iniciales FROM proy_lampara_cambios WHERE equipo_id = ? AND lampara_numero = 1 ORDER BY fecha DESC, id DESC LIMIT 1', [e.id]);
    const control = cambio
      ? await db.get('SELECT horas FROM proy_lampara_controles WHERE equipo_id = ? AND lampara_numero = 1 AND cambio_id = ? ORDER BY fecha DESC, id DESC LIMIT 1', [e.id, cambio.id])
      : await db.get('SELECT horas FROM proy_lampara_controles WHERE equipo_id = ? AND lampara_numero = 1 AND cambio_id IS NULL ORDER BY fecha DESC, id DESC LIMIT 1', [e.id]);
    const horas = control ? Number(control.horas) : (cambio ? Number(cambio.horas_iniciales) : null);
    for (let n = 1; n <= U.cantidadLamparas(e); n += 1) {
      if (await db.get('SELECT 1 FROM proy_lamparas WHERE proyector_id = ? AND numero = ?', [e.id, n])) continue;
      // La Lámpara 2 queda vacía, para completar: no se le inventa ningún dato.
      await db.run('INSERT INTO proy_lamparas (proyector_id, sucursal_id, numero, potencia, vida_util_horas, horas_actuales, fecha_instalacion) VALUES (?, ?, ?, ?, ?, ?, ?)',
        n === 1 ? [e.id, e.sucursal_id, 1, e.lampara_tipo, e.lampara_vida_util_h, horas, cambio ? cambio.fecha : null] : [e.id, e.sucursal_id, 2, null, null, null, null]);
    }
  }
  await markMigrationApplied(MIGRATION);
}

async function run(isPg) {
  await migrateRoleProyeccionista(isPg);
  await createTables(isPg);
  await migrateLamparas(isPg);
  await seedComplejosYSalas();
}

module.exports = { run, rebuildUsersSql, COMPLEJOS_INICIALES };
