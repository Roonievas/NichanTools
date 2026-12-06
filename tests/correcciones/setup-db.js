// Prepara la base de prueba de Correcciones 2026-12: sucursales, un
// usuario t_<rol> por rol (el Gerente de Operaciones solo en Ruta 20) y
// usuarios de ejemplo con y sin historial.
// Uso: SQLITE_PATH=<base de prueba nueva> node setup-db.js
require('./guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const db = require(path.join(REPO, 'src/db'));
const schema = require(path.join(REPO, 'src/schema'));
const { hashPassword } = require(path.join(REPO, 'src/auth'));
const roles = require(path.join(REPO, 'src/roles'));
const PW = process.env.TEST_PASSWORD || 'PruebaSegura2026';
async function mkUser(username, role, sucNames) {
  const ex = await db.get('SELECT id FROM users WHERE username = ?', [username]);
  if (ex) return Number(ex.id);
  const r = await db.run("INSERT INTO users (name, first_name, last_name, username, password_hash, role, must_change_password, birth_date) VALUES (?, ?, ?, ?, ?, ?, 0, '1990-01-01')",
    ['EJ ' + username.toUpperCase(), 'EJ', username.toUpperCase(), username, hashPassword(PW), role]);
  const id = Number(r.lastInsertRowid);
  const sucs = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  for (const s of sucs) if (!sucNames || sucNames.includes(s.name)) await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [id, s.id]);
  const areas = await db.all('SELECT id FROM areas');
  for (const a of areas) await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [id, a.id]);
  return id;
}
(async () => {
  await schema.init();
  for (const name of ['Alto Verde', 'Alta Gracia', 'Salsipuedes', '60 Cuadras']) {
    if (!(await db.get('SELECT 1 FROM sucursales WHERE name = ?', [name]))) await db.run('INSERT INTO sucursales (name) VALUES (?)', [name]);
  }
  for (const role of roles.ROLES) await mkUser('t_' + role, role, role === 'gerente_operaciones' ? ['Ruta 20'] : null);
  const r20 = (await db.get("SELECT id FROM sucursales WHERE name = 'Ruta 20'")).id;
  // Usuarios de ejemplo para el punto 1.
  const conRutina = await mkUser('ej_con_rutina', 'staff_operaciones', ['Ruta 20']);
  const conRanking = await mkUser('ej_con_ranking', 'staff_operaciones', ['Ruta 20']);
  await mkUser('ej_sin_nada', 'staff_operaciones', ['Ruta 20']);
  await mkUser('ej_sin_nada_2', 'staff_operaciones', ['Ruta 20']); // para la prueba en el navegador
  const supInactivo = await mkUser('ej_sup_inactivo', 'supervisor', ['Ruta 20']);
  await db.run('UPDATE users SET active = 0 WHERE id = ?', [supInactivo]);
  const paraFk = await mkUser('ej_para_fk', 'staff_operaciones', ['Ruta 20']);
  const admin = (await db.get("SELECT id FROM users WHERE username = 't_admin_general'")).id;
  const tpl = await db.run(
    "INSERT INTO rutina_templates (title, sucursal_id, sector, responsible_type, frequency_type, start_date, created_by) VALUES ('Rutina de prueba', ?, 'hall', 'staff', 'semanal', '2026-12-01', ?)",
    [r20, admin]);
  await db.run(
    `INSERT INTO rutina_instances (template_id, occurrence_key, title, sucursal_id, sector, responsible_type, moment, week_start_date, scheduled_date, original_scheduled_date, assigned_to)
     VALUES (?, 'prueba-1', 'Rutina de prueba', ?, 'hall', 'staff', 'durante_dia', '2026-11-30', '2026-12-01', '2026-12-01', ?)`,
    [tpl.lastInsertRowid, r20, conRutina]);
  await db.run(
    `INSERT INTO rutina_instances (template_id, occurrence_key, title, sucursal_id, sector, responsible_type, moment, week_start_date, scheduled_date, original_scheduled_date, assigned_to)
     VALUES (?, 'prueba-2', 'Rutina de prueba', ?, 'hall', 'staff', 'durante_dia', '2026-11-30', '2026-12-02', '2026-12-02', ?)`,
    [tpl.lastInsertRowid, r20, paraFk]);
  // Rutina de Supervisor (para asignar a un supervisor desactivado).
  const tplSup = await db.run(
    "INSERT INTO rutina_templates (title, sucursal_id, sector, responsible_type, frequency_type, start_date, created_by) VALUES ('Rutina de supervisor', ?, 'hall', 'supervisor', 'semanal', '2026-12-01', ?)",
    [r20, admin]);
  await db.run(
    `INSERT INTO rutina_instances (template_id, occurrence_key, title, sucursal_id, sector, responsible_type, moment, week_start_date, scheduled_date, original_scheduled_date)
     VALUES (?, 'prueba-sup', 'Rutina de supervisor', ?, 'hall', 'supervisor', 'durante_dia', '2026-11-30', '2026-12-03', '2026-12-03')`,
    [tplSup.lastInsertRowid, r20]);
  await db.run("INSERT INTO ranking_point_movements (user_id, month, delta, created_by) VALUES (?, '2026-12', 5, ?)", [conRanking, admin]);
  console.log('ok', { conRutina, conRanking, r20 });
  if (db.close) await db.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
