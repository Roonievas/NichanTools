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

async function main() {
  await schema.init();

  const mantenimiento = await upsertArea('Mantenimiento');
  const operaciones = await upsertArea('Operaciones');
  const administracion = await upsertArea('Administración');

  const gerenteId = await upsertUser({
    name: 'Rocío (Gerente)',
    username: 'gerente',
    password: 'cambiar123',
    role: 'gerente',
  });
  await linkArea(gerenteId, mantenimiento);
  await linkArea(gerenteId, operaciones);
  await linkArea(gerenteId, administracion);

  const supervisorId = await upsertUser({
    name: 'Supervisor de ejemplo',
    username: 'supervisor1',
    password: 'cambiar123',
    role: 'supervisor',
  });
  await linkArea(supervisorId, operaciones);

  const staffId = await upsertUser({
    name: 'Staff de ejemplo',
    username: 'staff1',
    password: 'cambiar123',
    role: 'staff',
  });
  await linkArea(staffId, operaciones);

  console.log('Listo. Usuarios de arranque:');
  console.log('  gerente / cambiar123   (rol: gerente, ve las 3 áreas)');
  console.log('  supervisor1 / cambiar123 (rol: supervisor, área Operaciones)');
  console.log('  staff1 / cambiar123    (rol: staff, área Operaciones)');
  console.log('\nIMPORTANTE: cambiá estas contraseñas apenas entres (Administración > Usuarios).');
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
