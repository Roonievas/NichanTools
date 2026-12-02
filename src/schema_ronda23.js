// ---------------------------------------------------------------------
// Ronda 23: migraciones de esquema y de datos.
//
// Mismo criterio que schema_ronda21/22: todo aditivo e idempotente (corre
// en cada arranque), igual en SQLite y Postgres, y los backfills de datos
// corren una sola vez (schema_migrations). No se borra ninguna tabla,
// columna ni dato.
// ---------------------------------------------------------------------
const db = require('./db');
const { columnExists, addColumnIfMissing, ddl } = require('./schema_ronda22');

async function migrationApplied(name) {
  return !!(await db.get('SELECT 1 FROM schema_migrations WHERE name = ?', [name]));
}
async function markMigrationApplied(name) {
  await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
}

// Punto 3: ranking de supervisores. Se reutilizan las tablas del ranking de
// staff con una columna ranking_type ('staff' | 'supervisores'). Todo lo que
// ya existe queda como 'staff' (DEFAULT), así que nada de lo cargado cambia.
// Los ítems no llevan columna propia: su tipo es el de su categoría.
async function migrateRankingType(isPg) {
  for (const table of ['ranking_categories', 'ranking_points', 'ranking_evaluations', 'ranking_point_movements']) {
    await addColumnIfMissing(table, 'ranking_type', "TEXT NOT NULL DEFAULT 'staff'", isPg);
  }
  // La fila de puntos pasa a ser única por (persona, mes, tipo): si alguien
  // cambia de Staff a Supervisor a mitad de mes, sus dos puntajes conviven
  // sin pisarse. El índice viejo (persona, mes) se reemplaza por el nuevo;
  // como el nuevo es más amplio, ningún dato existente puede violarlo.
  await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS ranking_points_type_uidx ON ranking_points(user_id, month, ranking_type)');
  await db.exec('DROP INDEX IF EXISTS ranking_points_uidx');
  await db.exec('CREATE INDEX IF NOT EXISTS ranking_evaluations_type_idx ON ranking_evaluations(ranking_type, month)');
  // Puntos iniciales del mes propios del ranking de supervisores (el de
  // staff sigue usando ranking_initial_points, sin cambios).
  await addColumnIfMissing('app_settings', 'ranking_initial_points_supervisores', 'INTEGER NOT NULL DEFAULT 100', isPg);
}

// Punto 3: "dejar el catálogo de supervisores vacío o con unas pocas
// categorías de ejemplo desactivadas". Se crean 3 categorías de ejemplo,
// INACTIVAS y sin ítems, una sola vez. Los nombres no chocan con los del
// catálogo de staff (el nombre de categoría es único en toda la tabla).
async function seedSupervisorCatalogExamples() {
  const MIGRATION = 'ronda23_supervisor_catalog_examples_v1';
  if (await migrationApplied(MIGRATION)) return;
  const names = ['Liderazgo del turno', 'Gestión del equipo', 'Controles y reportes'];
  let order = 1;
  for (const name of names) {
    const existing = await db.get('SELECT id FROM ranking_categories WHERE name = ?', [name]);
    if (!existing) {
      await db.run(
        "INSERT INTO ranking_categories (name, display_order, active, ranking_type) VALUES (?, ?, 0, 'supervisores')",
        [name, order]
      );
    }
    order += 1;
  }
  await markMigrationApplied(MIGRATION);
}

// Punto 5 (Métricas): para calcular el aporte individual en objetivos de
// tipo "Lista de ítems" hace falta saber quién tildó cada ítem. Los ítems ya
// marcados antes de esta ronda quedan sin autor (no se inventa).
async function migrateObjectiveItemAuthor(isPg) {
  const { ts } = ddl(isPg);
  await addColumnIfMissing('personal_objective_items', 'status_changed_by', 'INTEGER REFERENCES users(id) ON DELETE SET NULL', isPg);
  await addColumnIfMissing('personal_objective_items', 'status_changed_at', ts, isPg);
}

// Punto 4.4: respuestas anidadas en la conversación de un objetivo.
async function migrateObjectiveCommentParent(isPg) {
  await addColumnIfMissing('objective_comments', 'parent_id', 'INTEGER REFERENCES objective_comments(id) ON DELETE CASCADE', isPg);
}

// Punto 1: "recordar el último complejo elegido por cada usuario". Se guarda
// en el servidor (no solo en el navegador) para que valga en cualquier
// dispositivo. Una fila por (usuario, clave).
async function migrateUserPreferences(isPg) {
  const { ts, now } = ddl(isPg);
  await db.exec(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pref_key TEXT NOT NULL,
      pref_value TEXT,
      updated_at ${ts} DEFAULT ${now},
      PRIMARY KEY (user_id, pref_key)
    );
  `);
}

async function run(isPg) {
  await migrateRankingType(isPg);
  await seedSupervisorCatalogExamples();
  await migrateObjectiveItemAuthor(isPg);
  await migrateObjectiveCommentParent(isPg);
  await migrateUserPreferences(isPg);
}

module.exports = { run, columnExists };
