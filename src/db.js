// Capa de acceso a datos con DOS motores intercambiables:
//  - SQLite (node:sqlite, incluido en Node.js 22+, sin dependencias externas)
//    -> uso por defecto, ideal para probar local o en una PC del cine.
//  - PostgreSQL (via 'pg', instalado con `npm install pg` solo si se usa)
//    -> recomendado para producción en la nube (ej. Supabase), porque
//       persiste los datos aunque el hosting gratuito reinicie el servicio.
//
// Se elige el motor con la variable de entorno DATABASE_URL:
//   - sin definir -> SQLite, archivo local (./data/cine.db)
//   - definida (postgres://...) -> PostgreSQL
//
// El resto de la app (routes/*) NUNCA usa SQL directo: siempre llama a las
// funciones exportadas acá, así el motor es intercambiable sin tocar nada más.

const path = require('node:path');
const fs = require('node:fs');

const usePg = !!process.env.DATABASE_URL;

let engine;

if (usePg) {
  // ---- Motor PostgreSQL (producción, ej. Supabase) ----
  let Pool;
  try {
    ({ Pool } = require('pg'));
  } catch (e) {
    console.error('\nFalta el paquete "pg". Instalalo con:  npm install pg\n');
    throw e;
  }
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });

  engine = {
    kind: 'pg',
    async run(sql, params = []) {
      let pgSql = toPgPlaceholders(sql);
      // Postgres no devuelve el id insertado a menos que se lo pidamos con
      // RETURNING id. Estas tablas no tienen columna "id" propia (usan
      // clave primaria compuesta), así que las excluimos.
      const NO_ID_TABLES = new Set(['user_areas', 'task_assignees', 'user_sucursales', 'notification_recipients', 'task_reads']);
      const insertMatch = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(pgSql);
      if (insertMatch && !/RETURNING/i.test(pgSql) && !NO_ID_TABLES.has(insertMatch[1])) {
        pgSql += ' RETURNING id';
      }
      const res = await pool.query(pgSql, params);
      return { lastInsertRowid: res.rows[0] ? res.rows[0].id : undefined, changes: res.rowCount };
    },
    async get(sql, params = []) {
      const pgSql = toPgPlaceholders(sql);
      const res = await pool.query(pgSql, params);
      return res.rows[0];
    },
    async all(sql, params = []) {
      const pgSql = toPgPlaceholders(sql);
      const res = await pool.query(pgSql, params);
      return res.rows;
    },
    async exec(sql) {
      await pool.query(sql);
    },
  };
} else {
  // ---- Motor SQLite (default, cero dependencias) ----
  const { DatabaseSync } = require('node:sqlite');
  const dataDir = path.join(__dirname, '..', 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'cine.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');

  engine = {
    kind: 'sqlite',
    async run(sql, params = []) {
      const stmt = db.prepare(sql);
      const info = stmt.run(...params);
      return { lastInsertRowid: info.lastInsertRowid, changes: info.changes };
    },
    async get(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.get(...params);
    },
    async all(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.all(...params);
    },
    async exec(sql) {
      db.exec(sql);
    },
  };
}

// Convierte "?" (estilo sqlite) a "$1,$2,..." (estilo postgres) para poder
// escribir el SQL una sola vez en el resto del código.
function toPgPlaceholders(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

module.exports = engine;
