// Arranque más rápido: el esquema se revisa en cada inicio con cientos de
// consultas chicas ("¿existe esta columna?", "¿ya corrió esta migración?").
// En Postgres cada una es un viaje de red, y el servidor no atiende hasta
// terminar. Acá se lee una sola vez la lista de columnas de cada tabla y la
// lista de migraciones aplicadas, y se responde de memoria.
//
// Regla de seguridad: de memoria solo se responde "sí existe" (una columna
// no se borra nunca y una migración aplicada no se des-aplica). Si en
// memoria NO figura, se hace la consulta original a la base, igual que
// antes. Así el resultado es siempre el mismo que sin esta caché.
const db = require('./db');

const columnasPorTabla = new Map();
async function columnExists(table, column, isPg) {
  if (!columnasPorTabla.has(table)) {
    let rows = [];
    try {
      rows = isPg
        ? await db.all('SELECT column_name AS name FROM information_schema.columns WHERE table_name = ?', [table])
        : await db.all(`SELECT name FROM pragma_table_info('${table}')`);
    } catch { rows = []; }
    columnasPorTabla.set(table, new Set(rows.map((r) => r.name)));
  }
  const conocidas = columnasPorTabla.get(table);
  if (conocidas.has(column)) return true;
  const exists = isPg
    ? await db.get('SELECT 1 FROM information_schema.columns WHERE table_name = ? AND column_name = ?', [table, column])
    : await db.get(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`, [column]);
  if (exists) conocidas.add(column);
  return !!exists;
}

let aplicadas = null;
async function migrationApplied(name) {
  if (!aplicadas) {
    try { aplicadas = new Set((await db.all('SELECT name FROM schema_migrations')).map((r) => r.name)); } catch { aplicadas = null; }
  }
  if (aplicadas && aplicadas.has(name)) return true;
  const row = await db.get('SELECT 1 FROM schema_migrations WHERE name = ?', [name]);
  if (row && aplicadas) aplicadas.add(name);
  return !!row;
}
function noteMigrationApplied(name) { if (aplicadas) aplicadas.add(name); }

module.exports = { columnExists, migrationApplied, noteMigrationApplied };
