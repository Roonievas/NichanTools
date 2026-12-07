// ---------------------------------------------------------------------
// Ronda 21: migraciones de esquema y de datos.
//
// Mismo criterio que el resto de schema.js:
//  - Todo es aditivo: se agregan tablas/columnas, nunca se borra ninguna
//    (Devoluciones sale del sistema, pero sus tablas y datos quedan).
//  - Cada ALTER/CREATE es idempotente (se puede correr en cada arranque).
//  - Las migraciones de DATOS (backfills) corren una sola vez en la vida de
//    la base, registradas en schema_migrations.
//  - Funciona igual en SQLite (local) y Postgres (Supabase/Render).
// ---------------------------------------------------------------------
const db = require('./db');
const { splitFullName, normalizePersonName } = require('./names');
const controlesCatalog = require('./controles_catalog');

async function columnExists(table, column, isPg) {
  // Misma respuesta que antes, con memoria para no repetir la consulta (ver schema_cache.js).
  return require('./schema_cache').columnExists(table, column, isPg);
}
async function addColumnIfMissing(table, column, ddl, isPg) {
  if (!(await columnExists(table, column, isPg))) {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}
async function migrationApplied(name) {
  return require('./schema_cache').migrationApplied(name);
}
async function markMigrationApplied(name) {
  await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
}

function ddl(isPg) {
  return {
    idType: isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT',
    ts: isPg ? 'TIMESTAMP' : 'TEXT',
    now: isPg ? '(NOW())' : "(datetime('now'))",
  };
}

// ---------------------------------------------------------------------
// 5.2 / 5.4: Nombre y Apellido separados, en MAYÚSCULAS.
//
// users.name NO se elimina ni cambia de significado: sigue siendo el
// "nombre completo" que usan todas las consultas existentes (JOIN ... AS
// creator_name, assignee_names, etc.). A partir de ahora se arma siempre
// como "NOMBRE APELLIDO" a partir de first_name/last_name (ver
// src/names.js), así ninguna relación ni pantalla existente se rompe.
//
// name_original guarda el texto EXACTO que tenía cada usuario antes de esta
// migración (verificable/reversible). name_review = 1 marca a quienes no se
// pudo separar sin ambigüedad: quedan con su nombre completo en
// MAYÚSCULAS, sin nombre/apellido inventados, para revisar a mano desde
// Administración.
// ---------------------------------------------------------------------
async function migrateUserNameColumns(isPg) {
  await addColumnIfMissing('users', 'first_name', 'TEXT', isPg);
  await addColumnIfMissing('users', 'last_name', 'TEXT', isPg);
  await addColumnIfMissing('users', 'name_original', 'TEXT', isPg);
  await addColumnIfMissing('users', 'name_review', 'INTEGER NOT NULL DEFAULT 0', isPg);
}

async function splitExistingUserNames() {
  const MIGRATION = 'ronda21_split_user_names';
  if (await migrationApplied(MIGRATION)) return;
  const users = await db.all('SELECT id, name, first_name, last_name FROM users');
  let split = 0;
  let review = 0;
  for (const u of users) {
    if (u.first_name || u.last_name) continue; // ya cargado por otro camino
    const result = splitFullName(u.name);
    if (result.ok) {
      await db.run(
        'UPDATE users SET name_original = ?, first_name = ?, last_name = ?, name = ?, name_review = 0 WHERE id = ?',
        [u.name, result.firstName, result.lastName, result.fullName, u.id]
      );
      split += 1;
    } else {
      // Ambiguo: no se separa. Se conserva el texto original en
      // name_original y el nombre completo se muestra en MAYÚSCULAS.
      await db.run(
        'UPDATE users SET name_original = ?, name = ?, name_review = 1 WHERE id = ?',
        [u.name, normalizePersonName(u.name) || u.name, u.id]
      );
      review += 1;
    }
  }
  console.log(`Ronda 21, punto 5.4: nombres de usuario -- ${split} separado(s) en nombre/apellido, ${review} marcado(s) para revisar a mano (sin separar).`);
  await markMigrationApplied(MIGRATION);
}

// ---------------------------------------------------------------------
// 6: Notificaciones solo de NEWSLETTER y CALENDARIO.
// category: 'newsletter' (mensajes que manda Gerencia/Supervisión desde
// Notificaciones), 'calendario' (avisos generados por eventos del
// Calendario). Las notificaciones automáticas viejas de otras secciones
// (rutinas, tareas) se clasifican aparte y dejan de mostrarse, pero NO se
// borran de la base.
// ---------------------------------------------------------------------
async function migrateNotificationCategory(isPg) {
  await addColumnIfMissing('notifications', 'category', 'TEXT', isPg);
  await db.exec('CREATE INDEX IF NOT EXISTS notifications_category_idx ON notifications(category)');
}

async function backfillNotificationCategory() {
  const MIGRATION = 'ronda21_notification_category';
  if (await migrationApplied(MIGRATION)) return;
  await db.run(
    `UPDATE notifications SET category = 'calendario'
     WHERE category IS NULL AND (related_event_id IS NOT NULL OR title LIKE 'Evento%requiere mantenimiento%')`
  );
  await db.run(
    `UPDATE notifications SET category = 'operaciones'
     WHERE category IS NULL AND (task_id IS NOT NULL OR title LIKE 'Nuevo comentario en %'
       OR title LIKE '% leyó la tarea' OR title = 'Te delegaron una subtarea')`
  );
  await db.run(
    `UPDATE notifications SET category = 'rutinas'
     WHERE category IS NULL AND (title LIKE 'Rutina terminada%' OR title LIKE 'Rutina asignada%' OR sucursal_id IS NOT NULL)`
  );
  // Lo que queda son los mensajes escritos a mano desde Notificaciones.
  await db.run(`UPDATE notifications SET category = 'newsletter' WHERE category IS NULL`);
  await markMigrationApplied(MIGRATION);
}

// ---------------------------------------------------------------------
// 1.1 / 1.2: historial de cambios de estado de Mantenimiento (incluida la
// reversión de una tarea finalizada), para no perder el rastro de quién
// finalizó/reabrió qué y cuándo.
// ---------------------------------------------------------------------
async function migrateMaintenanceStatusHistory(isPg) {
  const { idType, ts, now } = ddl(isPg);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS maintenance_status_history (
      id ${idType},
      maintenance_report_id INTEGER NOT NULL REFERENCES maintenance_reports(id) ON DELETE CASCADE,
      old_status TEXT,
      new_status TEXT NOT NULL,
      changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      note TEXT,
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS maintenance_status_history_report_idx ON maintenance_status_history(maintenance_report_id);
    CREATE INDEX IF NOT EXISTS maintenance_reports_status_idx ON maintenance_reports(status);
  `);
}

// ---------------------------------------------------------------------
// 7: Operaciones > Tareas se elige por Sucursal y después por Área
// (OPERACIONES / PROYECCIÓN). Si alguna de las dos áreas no existe todavía
// se crea (una sola vez; si después alguien la borra a propósito desde
// Administración, no se vuelve a crear sola).
// ---------------------------------------------------------------------
function normalizeKey(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
}
async function ensureOperacionesAreas() {
  const MIGRATION = 'ronda21_ensure_ops_areas';
  if (await migrationApplied(MIGRATION)) return;
  const areas = await db.all('SELECT id, name FROM areas');
  for (const name of ['Operaciones', 'Proyección']) {
    if (!areas.some((a) => normalizeKey(a.name) === normalizeKey(name))) {
      await db.run('INSERT INTO areas (name) VALUES (?)', [name]);
      console.log(`Ronda 21, punto 7: se creó el área "${name}" (no existía).`);
    }
  }
  await markMigrationApplied(MIGRATION);
}

// ---------------------------------------------------------------------
// 2: Controles periódicos.
// ---------------------------------------------------------------------
async function migrateControlesTables(isPg) {
  const { idType, ts, now } = ddl(isPg);
  // Columnas de auditoría comunes a todos los registros de control.
  const audit = `
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now},
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at ${ts},
      request_token TEXT,
      import_key TEXT,
      import_flags TEXT`;

  await db.exec(`
    -- Catálogos editables (zonas, tipos, máquinas, accesorios, salas, ...).
    -- scope_sucursal_id = 0 para valores generales; >0 para valores propios
    -- de una sucursal (p.ej. las salas). Se usa 0 y no NULL para que el
    -- índice UNIQUE funcione igual en SQLite y Postgres (en ambos motores
    -- dos NULL nunca se consideran iguales).
    CREATE TABLE IF NOT EXISTS ctl_catalog_items (
      id ${idType},
      catalog TEXT NOT NULL,
      value TEXT NOT NULL,
      scope_sucursal_id INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 999,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_catalog_items_uidx ON ctl_catalog_items(catalog, value, scope_sucursal_id);

    -- Configuración por sucursal (p.ej. qué columnas usa Luces de
    -- emergencia: equipos autónomos = placa/fusibles; unidad central =
    -- fuente/relés). Editable desde la interfaz.
    CREATE TABLE IF NOT EXISTS ctl_sucursal_config (
      sucursal_id INTEGER PRIMARY KEY REFERENCES sucursales(id) ON DELETE CASCADE,
      luces_sistema TEXT,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at ${ts}
    );

    -- MATAFUEGOS: el equipo (número único por sucursal) y cada control.
    CREATE TABLE IF NOT EXISTS ctl_extinguishers (
      id ${idType},
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      numero TEXT,
      tipo TEXT,
      capacidad REAL,
      unidad TEXT,
      capacidad_original TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now},
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_extinguishers_numero_uidx ON ctl_extinguishers(sucursal_id, numero);

    CREATE TABLE IF NOT EXISTS ctl_extinguisher_checks (
      id ${idType},
      extinguisher_id INTEGER NOT NULL REFERENCES ctl_extinguishers(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      fecha_control TEXT,
      zona TEXT,
      descripcion TEXT,
      fecha_prueba_hidr TEXT,
      venc_prueba_hidr TEXT,
      fecha_ultima_carga TEXT,
      venc_carga TEXT,
      situacion TEXT,
      estado_presion TEXT,
      observaciones TEXT,${audit}
    );
    CREATE INDEX IF NOT EXISTS ctl_ext_checks_suc_fecha_idx ON ctl_extinguisher_checks(sucursal_id, fecha_control);
    CREATE INDEX IF NOT EXISTS ctl_ext_checks_ext_idx ON ctl_extinguisher_checks(extinguisher_id);
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_ext_checks_import_uidx ON ctl_extinguisher_checks(import_key) WHERE import_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_ext_checks_token_uidx ON ctl_extinguisher_checks(request_token) WHERE request_token IS NOT NULL;

    -- HANDYS: cada ítem de inventario (código único) y sus movimientos.
    CREATE TABLE IF NOT EXISTS ctl_handy_items (
      id ${idType},
      codigo TEXT NOT NULL,
      tipo TEXT,
      marca_modelo TEXT,
      codigo_ilegible INTEGER NOT NULL DEFAULT 0,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_handy_items_codigo_uidx ON ctl_handy_items(codigo);

    CREATE TABLE IF NOT EXISTS ctl_handy_movements (
      id ${idType},
      item_id INTEGER NOT NULL REFERENCES ctl_handy_items(id) ON DELETE CASCADE,
      tipo_movimiento TEXT NOT NULL,
      fecha TEXT,
      destino TEXT,
      sucursal_id INTEGER REFERENCES sucursales(id),
      responsables_texto TEXT,
      estado TEXT,
      accesorios TEXT,
      observaciones TEXT,${audit}
    );
    CREATE INDEX IF NOT EXISTS ctl_handy_mov_item_idx ON ctl_handy_movements(item_id);
    CREATE INDEX IF NOT EXISTS ctl_handy_mov_fecha_idx ON ctl_handy_movements(fecha);
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_handy_mov_import_uidx ON ctl_handy_movements(import_key) WHERE import_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_handy_mov_token_uidx ON ctl_handy_movements(request_token) WHERE request_token IS NOT NULL;

    CREATE TABLE IF NOT EXISTS ctl_handy_movement_users (
      movement_id INTEGER NOT NULL REFERENCES ctl_handy_movements(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (movement_id, user_id)
    );

    -- MAQUINARIAS: intervenciones preventivas/correctivas.
    CREATE TABLE IF NOT EXISTS ctl_machine_interventions (
      id ${idType},
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      fecha TEXT,
      maquina TEXT,
      motivo TEXT,
      descripcion TEXT,
      identificacion_equipo TEXT,
      realizado_por TEXT,
      tecnico_proveedor TEXT,
      costo REAL,
      datos_facturacion TEXT,
      estado TEXT,${audit}
    );
    CREATE INDEX IF NOT EXISTS ctl_mach_suc_fecha_idx ON ctl_machine_interventions(sucursal_id, fecha);
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_mach_import_uidx ON ctl_machine_interventions(import_key) WHERE import_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_mach_token_uidx ON ctl_machine_interventions(request_token) WHERE request_token IS NOT NULL;

    -- LUCES DE EMERGENCIA: una fila = un grupo de equipos en una zona.
    CREATE TABLE IF NOT EXISTS ctl_emergency_light_checks (
      id ${idType},
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
      fecha_control TEXT,
      zona TEXT,
      sala TEXT,
      tipo_equipo TEXT,
      cantidad INTEGER,
      cantidad_falla INTEGER,
      estado_bateria TEXT,
      estado_luces TEXT,
      estado_placa TEXT,
      estado_fusibles TEXT,
      estado_fuente TEXT,
      estado_reles TEXT,
      observaciones TEXT,${audit}
    );
    CREATE INDEX IF NOT EXISTS ctl_lights_suc_fecha_idx ON ctl_emergency_light_checks(sucursal_id, fecha_control);
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_lights_import_uidx ON ctl_emergency_light_checks(import_key) WHERE import_key IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_lights_token_uidx ON ctl_emergency_light_checks(request_token) WHERE request_token IS NOT NULL;
  `);
}

// Carga inicial de catálogos con la unión de los valores de los Excel
// (ver src/controles_catalog.js). Idempotente: INSERT solo de lo que falta,
// nunca pisa el estado activo/inactivo que alguien haya cambiado después.
async function seedControlesCatalogs() {
  const sucursales = await db.all('SELECT id, name FROM sucursales');
  const sucByKey = new Map(sucursales.map((s) => [normalizeKey(s.name), s.id]));
  for (const [catalog, values] of Object.entries(controlesCatalog.GLOBAL_CATALOGS)) {
    let order = 1;
    for (const value of values) {
      await insertCatalogIfMissing(catalog, value, 0, order++);
    }
  }
  for (const [catalog, bySucursal] of Object.entries(controlesCatalog.SUCURSAL_CATALOGS)) {
    for (const [sucName, values] of Object.entries(bySucursal)) {
      const sucId = sucByKey.get(normalizeKey(sucName));
      if (!sucId) continue;
      let order = 1;
      for (const value of values) await insertCatalogIfMissing(catalog, value, sucId, order++);
    }
  }
  // Sistema de luces por sucursal (configurable después desde la UI).
  for (const [sucName, sistema] of Object.entries(controlesCatalog.LUCES_SISTEMA_DEFAULT)) {
    const sucId = sucByKey.get(normalizeKey(sucName));
    if (!sucId) continue;
    const existing = await db.get('SELECT 1 FROM ctl_sucursal_config WHERE sucursal_id = ?', [sucId]);
    if (!existing) await db.run('INSERT INTO ctl_sucursal_config (sucursal_id, luces_sistema) VALUES (?, ?)', [sucId, sistema]);
  }
}
// Arranque más rápido: los valores de catálogo que ya están cargados se leen
// una sola vez (antes era una consulta por valor en cada inicio). Si un valor
// no figura en memoria, se consulta la base igual que antes.
let catalogoCargado = null;
const claveCatalogo = (catalog, value, scope) => JSON.stringify([String(catalog), String(value), Number(scope)]);
async function insertCatalogIfMissing(catalog, value, scopeSucursalId, order) {
  if (!catalogoCargado) {
    catalogoCargado = new Map();
    const rows = await db.all('SELECT id, catalog, value, scope_sucursal_id FROM ctl_catalog_items WHERE scope_sucursal_id IS NOT NULL ORDER BY id');
    for (const r of rows) { const k = claveCatalogo(r.catalog, r.value, r.scope_sucursal_id); if (!catalogoCargado.has(k)) catalogoCargado.set(k, r.id); }
  }
  if (scopeSucursalId != null && catalogoCargado.has(claveCatalogo(catalog, value, scopeSucursalId))) {
    return catalogoCargado.get(claveCatalogo(catalog, value, scopeSucursalId));
  }
  const existing = await db.get(
    'SELECT id FROM ctl_catalog_items WHERE catalog = ? AND value = ? AND scope_sucursal_id = ?',
    [catalog, value, scopeSucursalId]
  );
  if (existing) return existing.id;
  const r = await db.run(
    'INSERT INTO ctl_catalog_items (catalog, value, scope_sucursal_id, sort_order) VALUES (?, ?, ?, ?)',
    [catalog, value, scopeSucursalId, order]
  );
  return r.lastInsertRowid;
}

// ---------------------------------------------------------------------
// 3: Procedimientos (PDF por área). El archivo va en una tabla aparte
// (procedure_files) para que el listado del árbol nunca tenga que leer el
// contenido de los PDF.
// ---------------------------------------------------------------------
async function migrateProceduresTables(isPg) {
  const { idType, ts, now } = ddl(isPg);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS procedure_documents (
      id ${idType},
      title TEXT NOT NULL,
      area TEXT NOT NULL,
      file_name TEXT,
      file_size INTEGER,
      request_token TEXT,
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now},
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS procedure_documents_area_idx ON procedure_documents(area);
    CREATE UNIQUE INDEX IF NOT EXISTS procedure_documents_token_uidx ON procedure_documents(request_token) WHERE request_token IS NOT NULL;

    CREATE TABLE IF NOT EXISTS procedure_files (
      document_id INTEGER PRIMARY KEY REFERENCES procedure_documents(id) ON DELETE CASCADE,
      data_base64 TEXT NOT NULL
    );
  `);
}

async function run(isPg) {
  await migrateUserNameColumns(isPg);
  await splitExistingUserNames();
  await migrateNotificationCategory(isPg);
  await backfillNotificationCategory();
  await migrateMaintenanceStatusHistory(isPg);
  await ensureOperacionesAreas();
  await migrateControlesTables(isPg);
  await seedControlesCatalogs();
  await migrateProceduresTables(isPg);
}

module.exports = { run, insertCatalogIfMissing, normalizeKey };
