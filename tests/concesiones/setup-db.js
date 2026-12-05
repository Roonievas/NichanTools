// Prepara la base de prueba de Concesiones: corre el esquema dos veces
// (tiene que ser idempotente), crea las 4 sucursales que faltan en una base
// nueva y un usuario de prueba por rol (t_<rol>).
// Uso: SQLITE_PATH=<base de prueba nueva> node setup-db.js
require('./guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
const db = require(path.join(REPO, 'src/db'));
const schema = require(path.join(REPO, 'src/schema'));
const { hashPassword } = require(path.join(REPO, 'src/auth'));
const roles = require(path.join(REPO, 'src/roles'));
(async () => {
  await schema.init();
  await schema.init(); // segunda corrida: idempotente
  for (const name of ['Alto Verde', 'Alta Gracia', 'Salsipuedes', '60 Cuadras']) {
    if (!(await db.get('SELECT 1 FROM sucursales WHERE name = ?', [name]))) await db.run('INSERT INTO sucursales (name) VALUES (?)', [name]);
  }
  const sucs = await db.all('SELECT id FROM sucursales');
  for (const role of roles.ROLES) {
    const username = 't_' + role;
    if (await db.get('SELECT 1 FROM users WHERE username = ?', [username])) continue;
    const r = await db.run("INSERT INTO users (name, first_name, last_name, username, password_hash, role, must_change_password, birth_date) VALUES (?, ?, ?, ?, ?, ?, 0, '1990-01-01')",
      ['TEST ' + role.toUpperCase(), 'TEST', role.toUpperCase(), username, hashPassword(PASSWORD), role]);
    for (const s of sucs) await db.run('INSERT OR IGNORE INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [r.lastInsertRowid, s.id]);
  }
  const cods = await db.all('SELECT codigo FROM conc_sucursal_codigos');
  console.log('códigos antes del arranque del servidor:', cods.length);
})().catch((e) => { console.error(e); process.exit(1); });
