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

  // Postgres no devuelve el id insertado a menos que se lo pidamos con
  // RETURNING id, y eso solo tiene sentido si la tabla efectivamente tiene
  // una columna "id" (algunas usan clave primaria compuesta y no la tienen).
  // Antes esto era una lista fija a mano (NO_ID_TABLES) que había que
  // mantener actualizada con cada tabla nueva -- y a la que además le
  // faltaba "schema_migrations", lo que rompía por completo el sistema de
  // migraciones (ver Ronda 13, Punto 1: el INSERT fallaba con "column id
  // does not exist" en cada intento, silenciado por un catch vacío en
  // markMigrationApplied). Para que esto no vuelva a pasar con ninguna
  // tabla futura, ahora se consulta directamente al catálogo de Postgres
  // si la tabla tiene columna "id" (con cache, para no pagar esa consulta
  // extra en cada INSERT).
  const tableHasIdColumnCache = new Map();
  async function tableHasIdColumn(table) {
    if (tableHasIdColumnCache.has(table)) return tableHasIdColumnCache.get(table);
    const res = await pool.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = 'id'`,
      [table]
    );
    const has = res.rows.length > 0;
    tableHasIdColumnCache.set(table, has);
    return has;
  }

  engine = {
    kind: 'pg',
    async run(sql, params = []) {
      let pgSql = toPgPlaceholders(sql);
      const insertMatch = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(pgSql);
      if (insertMatch && !/RETURNING/i.test(pgSql) && (await tableHasIdColumn(insertMatch[1]))) {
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
