// ---------------------------------------------------------------------
// Módulo Concesiones (docs/concesiones/PLAN.md), Ronda C1: tablas base.
//
// Mismo criterio que schema_ronda21/22/23: todo aditivo e idempotente
// (corre en cada arranque), igual en SQLite y Postgres, y la carga inicial
// de datos corre una sola vez (schema_migrations). No se borra ninguna
// tabla, columna ni dato.
//
// Convenciones (PLAN, punto 4):
//  - Prefijo conc_ en todas las tablas.
//  - Fechas de negocio como texto AAAA-MM-DD; JSON guardado como texto.
//  - Booleanos como INTEGER 0/1 (igual que el resto de la app).
//  - Importes y cantidades: REAL en SQLite (8 bytes) y DOUBLE PRECISION en
//    Postgres (REAL en Postgres es de 4 bytes y redondea los precios).
//  - Auditoría de quién y cuándo en cada fila (created_*, y updated_* donde
//    la fila se puede modificar).
//  - Las tablas de datos referencian sucursales(id) SIN cascada (igual que
//    Controles): una sucursal con datos de concesiones no se puede borrar
//    por accidente. La tabla de equivalencias de código sí usa CASCADE: es
//    configuración, y así no bloquea borrar una sucursal sin datos.
// ---------------------------------------------------------------------
const db = require('./db');
const { ddl } = require('./schema_ronda22');

async function migrationApplied(name) {
  return !!(await db.get('SELECT 1 FROM schema_migrations WHERE name = ?', [name]));
}
async function markMigrationApplied(name) {
  await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
}

function concDdl(isPg) {
  return { ...ddl(isPg), num: isPg ? 'DOUBLE PRECISION' : 'REAL' };
}

async function createTables(isPg) {
  const { idType, ts, now, num } = concDdl(isPg);
  const userRef = 'INTEGER REFERENCES users(id) ON DELETE SET NULL';
  await db.exec(`
    CREATE TABLE IF NOT EXISTS conc_sucursal_codigos (
      codigo TEXT PRIMARY KEY,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id) ON DELETE CASCADE,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS conc_productos (
      codigo TEXT PRIMARY KEY,
      descripcion TEXT,
      precio_lista ${num},
      linea TEXT,
      grupo TEXT,
      tipo TEXT NOT NULL DEFAULT 'producto' CHECK (tipo IN ('producto','insumo','combo')),
      unidad TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS conc_costos (
      id ${idType},
      codigo TEXT NOT NULL,
      costo ${num} NOT NULL,
      vigente_desde TEXT NOT NULL CHECK (vigente_desde >= '2020-01-01'),
      anulado INTEGER NOT NULL DEFAULT 0,
      anulado_at ${ts},
      motivo TEXT,
      original_json TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS conc_recetas (
      producto TEXT PRIMARY KEY,
      comps_json TEXT NOT NULL DEFAULT '[]',
      revisada INTEGER NOT NULL DEFAULT 0,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS conc_conteos (
      id ${idType},
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      fecha TEXT NOT NULL,
      responsable TEXT,
      archivo TEXT,
      items_json TEXT NOT NULL DEFAULT '[]',
      reemplazado INTEGER NOT NULL DEFAULT 0,
      reemplazado_por INTEGER,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS conc_ventas (
      id ${idType},
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      desde TEXT NOT NULL,
      hasta TEXT NOT NULL,
      archivo TEXT,
      items_json TEXT NOT NULL DEFAULT '[]',
      entradas_json TEXT,
      excluida INTEGER NOT NULL DEFAULT 0,
      reemplazado INTEGER NOT NULL DEFAULT 0,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS conc_ajustes (
      id ${idType},
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      fecha TEXT NOT NULL,
      codigo TEXT NOT NULL,
      descripcion TEXT,
      conteo ${num},
      stock ${num},
      dif_reporte ${num},
      valor ${num},
      anterior ${num},
      motivo TEXT NOT NULL CHECK (length(trim(motivo)) >= 10),
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS conc_config (
      clave TEXT PRIMARY KEY,
      valor_json TEXT,
      updated_by ${userRef},
      updated_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS conc_papelera (
      id ${idType},
      tabla TEXT NOT NULL,
      registro_id TEXT NOT NULL,
      registro_json TEXT NOT NULL,
      eliminado_por ${userRef},
      eliminado_at ${ts} DEFAULT ${now},
      restaurado_por ${userRef},
      restaurado_at ${ts}
    );

    CREATE INDEX IF NOT EXISTS conc_conteos_suc_fecha_idx ON conc_conteos(sucursal_id, fecha);
    CREATE UNIQUE INDEX IF NOT EXISTS conc_conteos_vigente_uidx ON conc_conteos(sucursal_id, fecha) WHERE reemplazado = 0;
    CREATE INDEX IF NOT EXISTS conc_ajustes_suc_fecha_cod_idx ON conc_ajustes(sucursal_id, fecha, codigo);
    CREATE INDEX IF NOT EXISTS conc_costos_cod_desde_idx ON conc_costos(codigo, vigente_desde);
    CREATE INDEX IF NOT EXISTS conc_ventas_suc_desde_idx ON conc_ventas(sucursal_id, desde);
    CREATE INDEX IF NOT EXISTS conc_papelera_tabla_idx ON conc_papelera(tabla, eliminado_at);
  `);
}

// Equivalencias iniciales código de reporte -> sucursal, por coincidencia de
// nombre (sin distinguir mayúsculas ni espacios de los extremos).
const CODIGOS_INICIALES = [
  ['001', 'Alto Verde'],
  ['002', 'Ruta 20'],
  ['003', 'Salsipuedes'],
  ['004', 'Alta Gracia'],
  ['005', '60 Cuadras'],
];

// Carga una sola vez. En una base nueva, seed.js crea las sucursales DESPUÉS
// de schema.init() (ver comentario al final de schema.js), así que la marca
// de "aplicada" se pone recién cuando los 5 códigos quedaron cargados: hasta
// entonces, cada arranque agrega SOLO los códigos que faltan y cuya
// sucursal ya existe. Nunca pisa un código ya cargado (si se editó desde
// "Cómo se calcula", se respeta) y, una vez marcada, no vuelve a correr.
// No se inventa ninguna sucursal: si no existe una con ese nombre, el
// código queda sin cargar.
async function seedSucursalCodigos() {
  const MIGRATION = 'conc_sucursal_codigos_seed_v1';
  if (await migrationApplied(MIGRATION)) return;
  const sucursales = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  const byName = new Map(sucursales.map((s) => [String(s.name).trim().toLowerCase(), s.id]));
  let completos = 0;
  for (const [codigo, nombre] of CODIGOS_INICIALES) {
    if (await db.get('SELECT 1 FROM conc_sucursal_codigos WHERE codigo = ?', [codigo])) { completos += 1; continue; }
    const sucursalId = byName.get(nombre.toLowerCase());
    if (!sucursalId) continue;
    await db.run('INSERT INTO conc_sucursal_codigos (codigo, sucursal_id) VALUES (?, ?)', [codigo, sucursalId]);
    completos += 1;
  }
  if (completos === CODIGOS_INICIALES.length) await markMigrationApplied(MIGRATION);
}

// Modo de cálculo por defecto: "sumar". Solo se inserta si no existe la
// clave (no pisa un valor elegido).
async function seedConfig() {
  if (!(await db.get("SELECT 1 FROM conc_config WHERE clave = 'modo'"))) {
    await db.run("INSERT INTO conc_config (clave, valor_json) VALUES ('modo', ?)", [JSON.stringify('sumar')]);
  }
}

async function run(isPg) {
  await createTables(isPg);
  await seedSucursalCodigos();
  await seedConfig();
}

module.exports = { run, CODIGOS_INICIALES };
