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
}

module.exports = { init };
