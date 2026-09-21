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

    CREATE TABLE IF NOT EXISTS sucursales (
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

    CREATE TABLE IF NOT EXISTS user_sucursales (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id) ON DELETE CASCADE,
      PRIMARY KEY (user_id, sucursal_id)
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

    CREATE TABLE IF NOT EXISTS personal_tasks (
      id ${idType},
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','en_progreso','completada')),
      position INTEGER NOT NULL DEFAULT 0,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id ${idType},
      sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      body TEXT,
      created_at ${ts} DEFAULT ${now}
    );

    CREATE TABLE IF NOT EXISTS notification_recipients (
      notification_id INTEGER NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at ${ts},
      PRIMARY KEY (notification_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      id INTEGER PRIMARY KEY,
      logo_data_url TEXT,
      updated_at ${ts} DEFAULT ${now}
    );
  `);

  await migrateNewTaskColumns(isPg);
  await migrateNewUserColumns(isPg);
  await migrateNewAppSettingsColumns(isPg);
  await backfillTaskAssignees();
  await backfillDefaultSucursal();
  await ensureAppSettingsRow();
}

// Agrega columnas nuevas a "tasks" si vienen de una versión anterior de la
// app (bases ya existentes en Supabase u otro Postgres, o un data/cine.db
// viejo). Es seguro correrlo siempre: si la columna ya existe, no hace nada.
async function columnExists(table, column, isPg) {
  const exists = isPg
    ? await db.get(
        `SELECT 1 FROM information_schema.columns WHERE table_name = ? AND column_name = ?`,
        [table, column]
      )
    : await db.get(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`, [column]);
  return !!exists;
}

async function migrateNewTaskColumns(isPg) {
  const newColumns = [
    { name: 'priority', ddl: "TEXT NOT NULL DEFAULT 'media'" },
    { name: 'shift', ddl: 'TEXT' },
    { name: 'sucursal_id', ddl: 'INTEGER REFERENCES sucursales(id)' },
    { name: 'recurrence_freq', ddl: 'TEXT' },
    { name: 'recurrence_weekdays', ddl: 'TEXT' },
    { name: 'recurrence_until', ddl: 'TEXT' },
    { name: 'recurrence_root_id', ddl: 'INTEGER REFERENCES tasks(id)' },
  ];

  for (const col of newColumns) {
    if (!(await columnExists('tasks', col.name, isPg))) {
      await db.exec(`ALTER TABLE tasks ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

// failed_attempts/locked_until: para el bloqueo temporal de login por
// intentos fallidos (ver routes/auth.js).
async function migrateNewUserColumns(isPg) {
  const newColumns = [
    { name: 'failed_attempts', ddl: 'INTEGER NOT NULL DEFAULT 0' },
    { name: 'locked_until', ddl: 'TEXT' },
  ];
  for (const col of newColumns) {
    if (!(await columnExists('users', col.name, isPg))) {
      await db.exec(`ALTER TABLE users ADD COLUMN ${col.name} ${col.ddl}`);
    }
  }
}

// marca de agua para la landing (login): misma lógica que el logo, en
// una columna aparte para poder cambiarlas por separado.
async function migrateNewAppSettingsColumns(isPg) {
  if (!(await columnExists('app_settings', 'watermark_data_url', isPg))) {
    await db.exec('ALTER TABLE app_settings ADD COLUMN watermark_data_url TEXT');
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

// Las tareas y usuarios creados antes de que existieran las Sucursales
// quedan asignados a "Ruta 20" (la sucursal original) para no perder nada
// ni romper el acceso de nadie.
async function backfillDefaultSucursal() {
  let ruta20 = await db.get('SELECT * FROM sucursales WHERE name = ?', ['Ruta 20']);
  if (!ruta20) {
    const r = await db.run('INSERT INTO sucursales (name) VALUES (?)', ['Ruta 20']);
    ruta20 = { id: r.lastInsertRowid };
  }
  await db.run('UPDATE tasks SET sucursal_id = ? WHERE sucursal_id IS NULL', [ruta20.id]);

  const usersWithoutSucursal = await db.all(
    `SELECT id FROM users WHERE id NOT IN (SELECT user_id FROM user_sucursales)`
  );
  for (const u of usersWithoutSucursal) {
    await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [u.id, ruta20.id]);
  }
}

async function ensureAppSettingsRow() {
  const row = await db.get('SELECT * FROM app_settings WHERE id = 1');
  if (!row) {
    await db.run('INSERT INTO app_settings (id, logo_data_url) VALUES (1, NULL)');
  }
}

module.exports = { init };
