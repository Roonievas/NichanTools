// Protección: estos scripts escriben en la base. Solo pueden correr contra
// una base SQLite de prueba indicada con SQLITE_PATH, nunca contra la base
// real (data/cine.db) ni contra Postgres (DATABASE_URL).
const path = require('node:path');
const REAL_DB = path.resolve(__dirname, '../../data/cine.db');
function assertTestDb() {
  if (process.env.DATABASE_URL) {
    console.error('ABORTADO: DATABASE_URL está definida (Postgres). Estas pruebas solo corren contra una base SQLite de prueba.');
    process.exit(2);
  }
  if (!process.env.SQLITE_PATH) {
    console.error('ABORTADO: falta SQLITE_PATH (ruta de la base SQLite de prueba).');
    process.exit(2);
  }
  if (path.resolve(process.env.SQLITE_PATH) === REAL_DB) {
    console.error('ABORTADO: SQLITE_PATH apunta a la base real data/cine.db.');
    process.exit(2);
  }
}
assertTestDb();
module.exports = { assertTestDb };
