const db = require('./db');

// DDL levemente distinto entre SQLite y Postgres (autoincremental, tipos).
async function init() {
  const isPg = db.kind === 'pg';
  const idType = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const ts = isPg ? 'TIMESTAMP' : 'TEXT';
  const now = isPg ? '(NOW())' : "(datetime('now'))";

  await db.exec(`
    CREATE TABLE IF NOT EXISTS areas (
      id ${idType},
      name TEXT NOT NULL UNIQUE,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS users (
      id ${idType},
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('gerente','supervisor','staff')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS user_areas (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      area_id INTEGER NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, area_id)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id ${idType},
      area_id INTEGER NOT NULL REFERENCES areas(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','en_progreso','completada')),
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now},
      completed_at ${ts}
    );

    CREATE TABLE IF NOT EXISTS task_assignees (
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS subtasks (
      id ${idType},
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS task_images (
      id ${idType},
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      data_url TEXT NOT NULL,
      uploaded_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS task_comments (
      id ${idType},
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id),
      body TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS objectives (
      id ${idType},
      period_label TEXT NOT NULL,
      percap_target REAL,
      percap_actual REAL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS sub_objectives (
      id ${idType},
      objective_id INTEGER NOT NULL REFERENCES objectives(id) ON DELETE CASCADE,
      area_id INTEGER REFERENCES areas(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      target TEXT,
      actual TEXT,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS evaluations (
      id ${idType},
      supervisor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      period_label TEXT NOT NULL,
      score REAL NOT NULL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at ${ts} DEFAULT ${now}
    );
  `);

  await migrateNewTaskColumns(isPg);
  await backfillTaskAssignees();
}

// Agrega columnas nuevas a "tasks" si vienen de una versión anterior de la
// app (bases ya existentes en Supabase u otro Postgres, o un data/cine.db
// viejo). Es seguro correrlo siempre: si la columna ya existe, no hace nada.
async function migrateNewTaskColumns(isPg) {
  const newColumns = [
    { name: 'priority', ddl: "TEXT NOT NULL DEFAULT 'media'" },
    { name: 'shift', ddl: 'TEXT' },
  ];

  for (const col of newColumns) {
    const exists = isPg
      ? await db.get(
          `SELECT 1 FROM information_schema.columns WHERE table_name = 'tasks' AND column_name = ?`,
          [col.name]
        )
      : await db.get(`SELECT 1 FROM pragma_table_info('tasks') WHERE name = ?`, [col.name]);
    if (!exists) {
      await db.exec(`ALTER TABLE tasks ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

// Las tareas creadas antes de la multi-asignación tienen su persona en
// tasks.assignee_id. Las copiamos a task_assignees una sola vez (si ya
// están copiadas, no duplica nada).
async function backfillTaskAssignees() {
  const pending = await db.all(
    `SELECT id, assignee_id FROM tasks
     WHERE assignee_id IS NOT NULL
       AND id NOT IN (SELECT task_id FROM task_assignees)`
  );
  for (const t of pending) {
    await db.run(
      `INSERT INTO task_assignees (task_id, user_id) VALUES (?, ?)`,
      [t.id, t.assignee_id]
    );
  }
}

module.exports = { init };
