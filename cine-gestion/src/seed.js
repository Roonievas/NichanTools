// Carga datos iniciales: áreas base, un usuario Gerente y algunos ejemplos.
// Correr una sola vez con: npm run seed

const db = require('./db');
const schema = require('./schema');
const { hashPassword } = require('./auth');

async function upsertArea(name) {
  const existing = await db.get('SELECT * FROM areas WHERE name = ?', [name]);
  if (existing) return existing.id;
  const r = await db.run('INSERT INTO areas (name) VALUES (?)', [name]);
  return r.lastInsertRowid;
}

async function upsertUser({ name, username, password, role }) {
  const existing = await db.get('SELECT * FROM users WHERE username = ?', [username]);
  if (existing) return existing.id;
  const r = await db.run(
    'INSERT INTO users (name, username, password_hash, role) VALUES (?, ?, ?, ?)',
    [name, username, hashPassword(password), role]
  );
  return r.lastInsertRowid;
}

async function linkArea(userId, areaId) {
  const existing = await db.get('SELECT * FROM user_areas WHERE user_id = ? AND area_id = ?', [userId, areaId]);
  if (existing) return;
  await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [userId, areaId]);
}

async function upsertSucursal(name) {
  const existing = await db.get('SELECT * FROM sucursales WHERE name = ?', [name]);
  if (existing) return existing.id;
  const r = await db.run('INSERT INTO sucursales (name) VALUES (?)', [name]);
  return r.lastInsertRowid;
}

async function linkSucursal(userId, sucursalId) {
  const existing = await db.get('SELECT * FROM user_sucursales WHERE user_id = ? AND sucursal_id = ?', [userId, sucursalId]);
  if (existing) return;
  await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [userId, sucursalId]);
}

async function main() {
  await schema.init();

  const mantenimiento = await upsertArea('Mantenimiento');
  const operaciones = await upsertArea('Operaciones');
  const administracion = await upsertArea('Administración');

  const rutaVeinte = await upsertSucursal('Ruta 20');
  await upsertSucursal('Alto Verde');
  await upsertSucursal('60 Cuadras');
  await upsertSucursal('Alta Gracia');
  await upsertSucursal('Salsipuedes');

  const gerenteId = await upsertUser({
    name: 'Rocío (Administradora General)',
    username: 'gerente',
    password: 'cambiar123',
    role: 'admin_general',
  });
  await linkArea(gerenteId, mantenimiento);
  await linkArea(gerenteId, operaciones);
  await linkArea(gerenteId, administracion);
  await linkSucursal(gerenteId, rutaVeinte);

  const supervisorId = await upsertUser({
    name: 'Supervisor de ejemplo',
    username: 'supervisor1',
    password: 'cambiar123',
    role: 'supervisor',
  });
  await linkArea(supervisorId, operaciones);
  await linkSucursal(supervisorId, rutaVeinte);

  const staffId = await upsertUser({
    name: 'Staff de Operaciones de ejemplo',
    username: 'staff1',
    password: 'cambiar123',
    role: 'staff_operaciones',
  });
  await linkArea(staffId, operaciones);
  await linkSucursal(staffId, rutaVeinte);

  const gerenteMantId = await upsertUser({
    name: 'Gerente de Mantenimiento de ejemplo',
    username: 'gte-mantenimiento1',
    password: 'cambiar123',
    role: 'gerente_mantenimiento',
  });
  await linkSucursal(gerenteMantId, rutaVeinte);

  const staffMantId = await upsertUser({
    name: 'Staff de Mantenimiento de ejemplo',
    username: 'staff-mantenimiento1',
    password: 'cambiar123',
    role: 'staff_mantenimiento',
  });
  await linkSucursal(staffMantId, rutaVeinte);

  console.log('Listo. Usuarios de arranque:');
  console.log('  gerente / cambiar123   (rol: Administrador General, ve las 3 áreas y todas las sucursales)');
  console.log('  supervisor1 / cambiar123 (rol: Supervisor, área Operaciones, sucursal Ruta 20)');
  console.log('  staff1 / cambiar123    (rol: Staff de Operaciones, área Operaciones, sucursal Ruta 20)');
  console.log('  gte-mantenimiento1 / cambiar123 (rol: Gerente de Mantenimiento)');
  console.log('  staff-mantenimiento1 / cambiar123 (rol: Staff de Mantenimiento)');
  console.log('\nSe crearon 5 sucursales (Ruta 20, Alto Verde, 60 Cuadras, Alta Gracia, Salsipuedes).');
  console.log('Asigná el resto de los usuarios a sus sucursales desde Administración.');
  console.log('\nIMPORTANTE: cambiá estas contraseñas apenas entres (Administración > Usuarios).');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
