// Prepara la base de prueba de Inventario (y Anomalías y Pósters de Proyección): corre el esquema dos veces (tiene
// que ser idempotente), crea las sucursales que faltan en una base nueva y
// los usuarios de prueba:
//   t_<rol>             uno por rol. Admin y Directora ven todo.
//   t_gerente_operaciones  Alto Verde y Ruta 20.
//   t_supervisor, t_proyeccionista, t_staff_operaciones  solo Alto Verde.
//   t_proy_ag           Proyeccionista de Alta Gracia (otro complejo).
// Uso: SQLITE_PATH=<base de prueba nueva> node setup-db.js
require('./guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
const db = require(path.join(REPO, 'src/db'));
const schema = require(path.join(REPO, 'src/schema'));
const { hashPassword } = require(path.join(REPO, 'src/auth'));
const roles = require(path.join(REPO, 'src/roles'));
const ALCANCE = {
  gerente_operaciones: ['Alto Verde', 'Ruta 20'], supervisor: ['Alto Verde'], proyeccionista: ['Alto Verde'], staff_operaciones: ['Alto Verde'], staff_inventario: ['Alto Verde'],
};
async function mkUser(username, role, sucNames) {
  if (await db.get('SELECT 1 FROM users WHERE username = ?', [username])) return;
  const r = await db.run("INSERT INTO users (name, first_name, last_name, username, password_hash, role, must_change_password, birth_date) VALUES (?, ?, ?, ?, ?, ?, 0, '1990-01-01')",
    ['Prueba ' + username, 'Prueba', username, username, hashPassword(PASSWORD), role]);
  const sucs = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  for (const s of sucs) if (!sucNames || sucNames.includes(s.name)) await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [r.lastInsertRowid, s.id]);
  const areas = await db.all('SELECT id FROM areas WHERE is_system = 0');
  for (const a of areas) await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [r.lastInsertRowid, a.id]);
}
(async () => {
  await schema.init();
  for (const name of ['Alto Verde', 'Alta Gracia', 'Salsipuedes', '60 Cuadras']) {
    if (!(await db.get('SELECT 1 FROM sucursales WHERE name = ?', [name]))) await db.run('INSERT INTO sucursales (name) VALUES (?)', [name]);
  }
  await schema.init(); // segunda corrida: idempotente, y siembra las salas de las sucursales recién creadas
  for (const role of roles.ROLES) await mkUser('t_' + role, role, ALCANCE[role] || null);
  await mkUser('t_inv_r20', 'staff_inventario', ['Ruta 20']);
  const salas = await db.all('SELECT s.name, COUNT(ps.id) AS n FROM sucursales s LEFT JOIN proy_salas ps ON ps.sucursal_id = s.id WHERE s.is_system = 0 GROUP BY s.name ORDER BY s.name');
  console.log('ok salas: ' + salas.map((x) => `${x.name} ${x.n}`).join(', '));
})().catch((e) => { console.error(e); process.exit(1); });
