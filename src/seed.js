// Carga datos iniciales: áreas base, un usuario Gerente y algunos ejemplos.
// Correr una sola vez con: npm run seed

const db = require('./db');
const schema = require('./schema');
const { hashPassword } = require('./auth');
const { normalizePersonName } = require('./names');

async function upsertArea(name) {
  const existing = await db.get('SELECT * FROM areas WHERE name = ?', [name]);
  if (existing) return existing.id;
  const r = await db.run('INSERT INTO areas (name) VALUES (?)', [name]);
  return r.lastInsertRowid;
}

// Sección 3 de la ronda 4: las áreas por defecto (Mantenimiento,
// Operaciones, Administración) reaparecían después de borrarlas, porque
// upsertArea() las volvía a insertar por nombre cada vez que este script se
// ejecutaba de nuevo (ej. si el hosting corre "npm run seed" en cada
// build/deploy, no solo la primera vez). upsertArea() sigue existiendo (la
// usan sucursales/usuarios, y sirve para agregar áreas nuevas a mano), pero
// las áreas de arranque ahora se crean SOLO si la tabla está completamente
// vacía (primer arranque real): si alguien borró una a propósito desde
// Administración, un reseed posterior nunca vuelve a insertarla.
async function seedDefaultAreasIfEmpty(names) {
  const countRow = await db.get('SELECT COUNT(*) AS c FROM areas WHERE is_system = 0');
  if (Number(countRow.c) > 0) {
    // Ya hay áreas (creadas por el seed o por un administrador): no se toca
    // nada, para no revivir una que se haya borrado a propósito.
    const existing = {};
    for (const name of names) {
      const row = await db.get('SELECT * FROM areas WHERE name = ?', [name]);
      if (row) existing[name] = row.id;
    }
    return existing;
  }
  const ids = {};
  for (const name of names) ids[name] = await upsertArea(name);
  return ids;
}

async function upsertUser({ name, username, password, role }) {
  const existing = await db.get('SELECT * FROM users WHERE username = ?', [username]);
  if (existing) return existing.id;
  // Ronda 9, punto 7 (seguridad): toda cuenta nueva creada por este script
  // nace con la contraseña semilla conocida ('cambiar123'), así que se
  // marca must_change_password = 1 — tiene que cambiarla en su primer
  // login (ver PATCH /api/me/password). Las cuentas YA existentes antes de
  // esta migración se marcan aparte, por su contraseña ACTUAL, en
  // backfillMustChangeSeedPassword (schema.js) — no acá, porque esta
  // función ni se llama para una fila que ya existe.
  // Ronda 21, punto 5.4: los usuarios de arranque tienen nombres
  // descriptivos ("Supervisor de ejemplo"), no un nombre y apellido reales:
  // se guardan en MAYÚSCULAS y marcados para completar NOMBRE/APELLIDO
  // desde Administración (name_review = 1), igual que la migración de los
  // usuarios existentes.
  const r = await db.run(
    'INSERT INTO users (name, name_original, name_review, username, password_hash, role, must_change_password) VALUES (?, ?, 1, ?, ?, ?, 1)',
    [normalizePersonName(name), name, username, hashPassword(password), role]
  );
  return r.lastInsertRowid;
}

async function linkArea(userId, areaId) {
  // areaId puede venir undefined si esa área por defecto ya no existe (fue
  // borrada a propósito desde Administración y seedDefaultAreasIfEmpty no la
  // recreó, ver más arriba): en ese caso no hay nada para vincular.
  if (!areaId) return;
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

  const defaultAreas = await seedDefaultAreasIfEmpty(['Mantenimiento', 'Operaciones', 'Administración']);
  const mantenimiento = defaultAreas['Mantenimiento'];
  const operaciones = defaultAreas['Operaciones'];
  const administracion = defaultAreas['Administración'];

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

  const directoraId = await upsertUser({
    name: 'Directora de Operaciones de ejemplo',
    username: 'directora1',
    password: 'cambiar123',
    role: 'directora_operaciones',
  });
  await linkArea(directoraId, mantenimiento);
  await linkArea(directoraId, operaciones);
  await linkArea(directoraId, administracion);
  await linkSucursal(directoraId, rutaVeinte);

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
  console.log('  directora1 / cambiar123 (rol: Directora de Operaciones, mismos permisos que Administrador General)');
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
