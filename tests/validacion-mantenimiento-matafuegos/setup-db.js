// Prepara la base de prueba. Reúne en un archivo los dos pasos que se
// hicieron a mano en la validación del 04/12/2026:
//   1. crear la base y las 4 sucursales que faltan (la base nueva solo trae
//      "Ruta 20" y la sucursal de sistema);
//   2. crear un usuario de prueba por rol (t_<rol>, contraseña de prueba),
//      asignado a todas las sucursales y áreas (antes: setup.js).
// Uso: SQLITE_PATH=<base de prueba nueva> node setup-db.js
require('./guard');
const path = require('node:path');
const repo = path.resolve(__dirname, '../..');
const db = require(path.join(repo, 'src/db'));
const schema = require(path.join(repo, 'src/schema'));
const { hashPassword } = require(path.join(repo, 'src/auth'));
const roles = require(path.join(repo, 'src/roles'));
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
(async () => {
  await schema.init();
  for (const name of ['Alto Verde', 'Alta Gracia', 'Salsipuedes', '60 Cuadras']) {
    if (!(await db.get('SELECT 1 FROM sucursales WHERE name = ?', [name]))) await db.run('INSERT INTO sucursales (name) VALUES (?)', [name]);
  }
  const sucs = await db.all('SELECT id, name FROM sucursales');
  const areas = await db.all('SELECT id, name FROM areas');
  for (const role of roles.ROLES) {
    const username = 't_' + role;
    const ex = await db.get('SELECT id FROM users WHERE username = ?', [username]);
    let id;
    if (ex) id = ex.id; else {
      const r = await db.run("INSERT INTO users (name, first_name, last_name, username, password_hash, role, must_change_password, birth_date) VALUES (?, ?, ?, ?, ?, ?, 0, '1990-01-01')",
        ['TEST ' + role.toUpperCase(), 'TEST', role.toUpperCase(), username, hashPassword(PASSWORD), role]);
      id = r.lastInsertRowid;
    }
    for (const s of sucs) await db.run('INSERT OR IGNORE INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [id, s.id]);
    for (const a of areas) await db.run('INSERT OR IGNORE INTO user_areas (user_id, area_id) VALUES (?, ?)', [id, a.id]);
  }
  console.log('sucursales:', sucs.map((s) => `${s.id}=${s.name}`).join(', '));
  console.log('usuarios de prueba:', roles.ROLES.map((r) => 't_' + r).join(', '));
})().catch((e) => { console.error(e); process.exit(1); });
