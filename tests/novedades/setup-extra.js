// Usuarios extra para las pruebas de Novedades (después de
// ../inventario/setup-db.js, sobre la misma base de prueba):
//   t_ger_ag     Gerente de Operaciones solo de Alta Gracia.
//   t_sup_r20    Supervisor de Ruta 20.
//   t_staff_r20  Staff de Operaciones de Ruta 20.
// Uso: SQLITE_PATH=<base de prueba> node setup-extra.js
require('../inventario/guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
const db = require(path.join(REPO, 'src/db'));
const { hashPassword } = require(path.join(REPO, 'src/auth'));

async function mkUser(username, role, sucNames) {
  if (await db.get('SELECT 1 FROM users WHERE username = ?', [username])) return;
  const r = await db.run("INSERT INTO users (name, first_name, last_name, username, password_hash, role, must_change_password, birth_date) VALUES (?, ?, ?, ?, ?, ?, 0, '1990-01-01')",
    ['Prueba ' + username, 'Prueba', username, username, hashPassword(PASSWORD), role]);
  for (const s of await db.all('SELECT id, name FROM sucursales WHERE is_system = 0')) if (sucNames.includes(s.name)) await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [r.lastInsertRowid, s.id]);
  for (const a of await db.all('SELECT id FROM areas WHERE is_system = 0')) await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [r.lastInsertRowid, a.id]);
}
(async () => {
  await mkUser('t_ger_ag', 'gerente_operaciones', ['Alta Gracia']);
  await mkUser('t_sup_r20', 'supervisor', ['Ruta 20']);
  await mkUser('t_staff_r20', 'staff_operaciones', ['Ruta 20']);
  console.log('ok usuarios extra');
})().catch((e) => { console.error(e); process.exit(1); });
