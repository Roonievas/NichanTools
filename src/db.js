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

// Chequeo de rendimiento: cuenta las consultas de cada request para poder
// detectar N+1 (consultas dentro de loops). http-lite.js abre un contexto por
// request (requestContext.run) solo cuando LOG_SLOW=1; sin contexto, contar
// no hace nada. No cambia ningún resultado.
const { AsyncLocalStorage } = require('node:async_hooks');
const requestContext = new AsyncLocalStorage();
function countQuery() {
  const ctx = requestContext.getStore();
  if (ctx) ctx.queries += 1;
}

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
  // Chequeo de rendimiento: tamaño del pool explícito (10, el mismo valor
  // por defecto de "pg"; se puede cambiar con PG_POOL_MAX) y un manejador de
  // errores de conexiones ociosas: sin él, si la base corta una conexión que
  // estaba esperando en el pool, el error sin atender tira abajo el proceso.
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX) > 0 ? Number(process.env.PG_POOL_MAX) : 10,
    // Por defecto "pg" cierra cada conexión a los 10 segundos sin uso, y
    // abrir una nueva contra una base remota (con TLS) cuesta cientos de
    // milisegundos: se notaba como un pedido lento cada vez que alguien
    // volvía a tocar algo tras una pausa corta. Se las deja abiertas 10
    // minutos (PG_IDLE_MS para cambiarlo) y con keep-alive.
    idleTimeoutMillis: Number(process.env.PG_IDLE_MS) > 0 ? Number(process.env.PG_IDLE_MS) : 10 * 60 * 1000,
    keepAlive: true,
  });
  pool.on('error', (err) => console.error('[db] error en una conexión ociosa del pool:', err.message));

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

  // Arma un engine run/get/all/exec que ejecuta sobre un "queryable" dado
  // (el pool entero para uso normal fuera de transacción, o un client
  // puntual sacado de pool.connect() mientras se está DENTRO de una
  // transacción) -- así run/get/all/exec no se duplican a mano para cada
  // caso, solo cambia de dónde sale la conexión.
  function makePgEngine(queryable) {
    return {
      kind: 'pg',
      async run(sql, params = []) {
        countQuery();
        let pgSql = toPgPlaceholders(sql);
        const insertMatch = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(pgSql);
        if (insertMatch && !/RETURNING/i.test(pgSql) && (await tableHasIdColumn(insertMatch[1]))) {
          pgSql += ' RETURNING id';
        }
        const res = await queryable.query(pgSql, params);
        return { lastInsertRowid: res.rows[0] ? res.rows[0].id : undefined, changes: res.rowCount };
      },
      async get(sql, params = []) {
        countQuery();
        const pgSql = toPgPlaceholders(sql);
        const res = await queryable.query(pgSql, params);
        return res.rows[0];
      },
      async all(sql, params = []) {
        countQuery();
        const pgSql = toPgPlaceholders(sql);
        const res = await queryable.query(pgSql, params);
        return res.rows;
      },
      async exec(sql) {
        countQuery();
        await queryable.query(sql);
      },
    };
  }

  engine = makePgEngine(pool);
  // Ronda 18, punto 2: transacción real -- hace falta un client PROPIO
  // (pool.connect()), no pool.query() para cada sentencia, porque
  // pool.query() puede sacar una conexión DISTINTA del pool en cada
  // llamada y entonces el BEGIN de una no alcanzaría al resto (cada
  // sentencia terminaría en su propio auto-commit implícito, exactamente
  // el problema que esto tiene que evitar). Se arma un engine nuevo que
  // corre sobre ESE client puntual, se lo pasa a fn(tx), y se hace
  // COMMIT/ROLLBACK sobre el mismo client al final -- siempre se libera
  // (finally) para no dejarlo colgado del pool.
  engine.transaction = async function transaction(fn) {
    const client = await pool.connect();
    const tx = makePgEngine(client);
    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  };
} else {
  // ---- Motor SQLite (default, cero dependencias) ----
  const { DatabaseSync } = require('node:sqlite');
  // Ronda 21: SQLITE_PATH (opcional) permite apuntar a otro archivo, p.ej.
  // una base de prueba descartable, sin tocar data/cine.db. Sin la variable,
  // todo sigue exactamente igual que antes.
  const dbPath = process.env.SQLITE_PATH
    ? path.resolve(process.env.SQLITE_PATH)
    : path.join(__dirname, '..', 'data', 'cine.db');
  const dataDir = path.dirname(dbPath);
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');

  engine = {
    kind: 'sqlite',
    async run(sql, params = []) {
      countQuery();
      const stmt = db.prepare(sql);
      const info = stmt.run(...params);
      return { lastInsertRowid: info.lastInsertRowid, changes: info.changes };
    },
    async get(sql, params = []) {
      countQuery();
      const stmt = db.prepare(sql);
      return stmt.get(...params);
    },
    async all(sql, params = []) {
      countQuery();
      const stmt = db.prepare(sql);
      return stmt.all(...params);
    },
    async exec(sql) {
      countQuery();
      db.exec(sql);
    },
  };
  // Ronda 18, punto 2: acá no hace falta un client aparte -- node:sqlite
  // (DatabaseSync) ya es UNA sola conexión para toda la app, así que
  // run/get/all de arriba YA corren siempre sobre ella; alcanza con
  // envolver fn(tx) entre BEGIN/COMMIT (o ROLLBACK si tira error) usando
  // ese mismo engine como tx.
  engine.transaction = async function transaction(fn) {
    db.exec('BEGIN');
    try {
      const result = await fn(engine);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
}

// Convierte "?" (estilo sqlite) a "$1,$2,..." (estilo postgres) para poder
// escribir el SQL una sola vez en el resto del código.
function toPgPlaceholders(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

engine.requestContext = requestContext;

module.exports = engine;
