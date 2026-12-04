// ---------------------------------------------------------------------
// Ronda 22: migraciones de esquema y de datos.
//
// Mismo criterio que schema_ronda21.js: todo aditivo e idempotente (se
// puede correr en cada arranque), funciona igual en SQLite y Postgres, y
// los backfills de datos corren una sola vez (schema_migrations).
// ---------------------------------------------------------------------
const db = require('./db');

async function columnExists(table, column, isPg) {
  const exists = isPg
    ? await db.get('SELECT 1 FROM information_schema.columns WHERE table_name = ? AND column_name = ?', [table, column])
    : await db.get(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`, [column]);
  return !!exists;
}
async function addColumnIfMissing(table, column, ddlText, isPg) {
  if (!(await columnExists(table, column, isPg))) {
    await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddlText}`);
  }
}
function ddl(isPg) {
  return {
    idType: isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT',
    ts: isPg ? 'TIMESTAMP' : 'TEXT',
    now: isPg ? '(NOW())' : "(datetime('now'))",
  };
}

// 1.2: sesiones persistidas (ver src/auth.js). last_activity_ms es epoch en
// milisegundos (BIGINT en los dos motores).
async function migrateAuthSessions(isPg) {
  const { ts, now } = ddl(isPg);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      sid TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_activity_ms BIGINT NOT NULL,
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id);
  `);
}

// 3.1: token de idempotencia para crear tareas (Mi Tablero y tableros):
// un doble clic o un reintento por red con el MISMO token devuelve la tarea
// ya creada en vez de crear otra. El índice UNIQUE parcial lo garantiza
// también ante dos requests simultáneas.
async function migrateTaskRequestToken(isPg) {
  await addColumnIfMissing('tasks', 'request_token', 'TEXT', isPg);
  await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS tasks_request_token_uidx ON tasks(request_token) WHERE request_token IS NOT NULL');
}

// 5.6: fecha de fabricación del MATAFUEGO (equipo, no control). Columna
// nueva y vacía: los equipos existentes quedan sin dato (no se inventa) y
// se completa después desde la carga/edición.
async function migrateExtinguisherFabricacion(isPg) {
  await addColumnIfMissing('ctl_extinguishers', 'fecha_fabricacion', 'TEXT', isPg);
}

// 5.5: integridad en base contra duplicados por concurrencia. Índice único
// PARCIAL: solo registros cargados a mano (import_key IS NULL), porque la
// importación de los Excel conserva a propósito filas repetidas históricas.
// Si la base ya tuviera duplicados manuales, el índice no se puede crear:
// se avisa en el log y la validación de la aplicación sigue protegiendo.
async function migrateExtinguisherCheckUnique() {
  try {
    await db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ctl_ext_checks_ext_fecha_manual_uidx
      ON ctl_extinguisher_checks(extinguisher_id, fecha_control)
      WHERE import_key IS NULL AND fecha_control IS NOT NULL`);
  } catch (err) {
    console.warn('[ronda22] No se pudo crear el índice único de controles de matafuegos (hay duplicados previos):', err.message);
  }
}

// 5.7: registro de vencimientos ya avisados (evita duplicados) y enlace
// directo desde la notificación al registro.
async function migrateExpiryAlerts(isPg) {
  const { idType, ts, now } = ddl(isPg);
  await addColumnIfMissing('notifications', 'link_url', 'TEXT', isPg);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS ctl_expiry_alerts (
      id ${idType},
      extinguisher_id INTEGER NOT NULL REFERENCES ctl_extinguishers(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      venc TEXT NOT NULL,
      sucursal_id INTEGER REFERENCES sucursales(id) ON DELETE CASCADE,
      check_id INTEGER REFERENCES ctl_extinguisher_checks(id) ON DELETE SET NULL,
      notification_id INTEGER REFERENCES notifications(id) ON DELETE SET NULL,
      created_at ${ts} DEFAULT ${now}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ctl_expiry_alerts_uidx ON ctl_expiry_alerts(extinguisher_id, kind, venc);
  `);
}

// 6: respuestas a notificaciones. Cada respuesta pertenece al hilo PRIVADO
// entre quien envió la notificación y UN destinatario (thread_user_id), así
// no se mezclan las respuestas de distintos destinatarios. Las respuestas
// viejas (thread_user_id NULL) eran un hilo compartido: se conservan tal
// cual y se siguen mostrando como "conversación anterior".
// sender_seen_at: cuándo vio la respuesta el remitente (para el aviso de
// "respuestas nuevas" en Enviadas), sin tocar la lectura de nadie más.
async function migrateNotificationReplyThreads(isPg) {
  const { ts } = ddl(isPg);
  await addColumnIfMissing('notification_replies', 'thread_user_id', 'INTEGER', isPg);
  await addColumnIfMissing('notification_replies', 'seen_at', ts, isPg);
  await db.exec('CREATE INDEX IF NOT EXISTS notification_replies_thread_idx ON notification_replies(notification_id, thread_user_id)');
}

// Ronda 23, punto 1.2: registro de correcciones de datos de una
// observación de Mantenimiento (no reemplaza ni toca ningún dato existente).
async function migrateMaintenanceReportEdits(isPg) {
  const { idType, ts, now } = ddl(isPg);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS maintenance_report_edits (
      id ${idType},
      maintenance_report_id INTEGER NOT NULL REFERENCES maintenance_reports(id) ON DELETE CASCADE,
      changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      changes TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS maintenance_report_edits_report_idx ON maintenance_report_edits(maintenance_report_id);
  `);
}

// Tipos de matafuego que se ofrecen al cargar: solo ABC, BC, A-B-C-K, AK y
// C3 (en ese orden). Los demás valores del catálogo se DESACTIVAN (no se
// borran): los registros que ya los usan los conservan y se pueden seguir
// editando. Corre una sola vez; después, cualquier cambio se hace desde
// "Listas y configuración" y no se pisa en los reinicios.
const MF_TIPOS_OFRECIDOS = ['ABC', 'BC', 'A-B-C-K', 'AK', 'C3'];
async function limitExtinguisherTypes() {
  const MIGRATION = 'ronda24_mf_tipo_opciones';
  if (await db.get('SELECT 1 FROM schema_migrations WHERE name = ?', [MIGRATION])) return;
  const rows = await db.all("SELECT id, value FROM ctl_catalog_items WHERE catalog = 'mf_tipo'");
  const byValue = new Map(rows.map((r) => [String(r.value).toUpperCase(), r]));
  let order = 1;
  for (const value of MF_TIPOS_OFRECIDOS) {
    const row = byValue.get(value);
    if (row) {
      await db.run('UPDATE ctl_catalog_items SET active = 1, sort_order = ? WHERE id = ?', [order, row.id]);
    } else {
      await db.run("INSERT INTO ctl_catalog_items (catalog, value, scope_sucursal_id, sort_order, active) VALUES ('mf_tipo', ?, 0, ?, 1)", [value, order]);
    }
    order += 1;
  }
  for (const r of rows) {
    if (!MF_TIPOS_OFRECIDOS.includes(String(r.value).toUpperCase())) {
      await db.run('UPDATE ctl_catalog_items SET active = 0, sort_order = ? WHERE id = ?', [100 + order++, r.id]);
    }
  }
  await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [MIGRATION]);
}

async function run(isPg) {
  await migrateAuthSessions(isPg);
  await migrateTaskRequestToken(isPg);
  await migrateExtinguisherFabricacion(isPg);
  await migrateExtinguisherCheckUnique();
  await migrateExpiryAlerts(isPg);
  await migrateNotificationReplyThreads(isPg);
  await migrateMaintenanceReportEdits(isPg);
  await limitExtinguisherTypes();
}

module.exports = { run, columnExists, addColumnIfMissing, ddl };
