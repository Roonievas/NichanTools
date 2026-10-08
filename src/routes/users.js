const db = require('../db');
const { hashPassword } = require('../auth');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

// Ronda 5, sección 15 (rendimiento): esto hacía 2 queries POR USUARIO (una
// de áreas, una de sucursales) en un loop — con N usuarios, 1 + 2N queries
// cada vez que se pedía /api/users (que se llama todo el tiempo: tableros,
// Mantenimiento, Administración). Se reemplaza por 2 queries en total
// (una de áreas, una de sucursales, con WHERE user_id IN (...)) sin
// importar cuántos usuarios haya, agrupando el resultado en JS — mismo
// resultado final, mucho menos ida y vuelta a la base.
async function attachAreas(users) {
  if (users.length === 0) return users;
  const ids = users.map((u) => u.id);
  const placeholders = ids.map(() => '?').join(',');
  const [areaRows, sucRows] = await Promise.all([
    db.all(
      `SELECT ua.user_id AS user_id, a.id AS id, a.name AS name
       FROM user_areas ua JOIN areas a ON a.id = ua.area_id
       WHERE ua.user_id IN (${placeholders})`,
      ids
    ),
    db.all(
      `SELECT us.user_id AS user_id, s.id AS id, s.name AS name
       FROM user_sucursales us JOIN sucursales s ON s.id = us.sucursal_id
       WHERE us.user_id IN (${placeholders})`,
      ids
    ),
  ]);
  const byUser = (rows) => {
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.user_id)) map.set(r.user_id, []);
      map.get(r.user_id).push({ id: r.id, name: r.name });
    }
    return map;
  };
  const areasByUser = byUser(areaRows);
  const sucByUser = byUser(sucRows);
  for (const u of users) {
    u.areas = areasByUser.get(u.id) || [];
    u.sucursales = sucByUser.get(u.id) || [];
  }
  return users;
}

function register(router) {
  // Admin/Gerente de Operaciones/Gerente de Mantenimiento: ven a todos (no
  // tienen por qué tener áreas asignadas para poder elegir a alguien).
  // Supervisor y Staff: ven la gente de sus áreas (para poder asignarles tareas).
  router.get('/api/users', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const seesAllUsers = roles.isAdmin(user.role) || roles.isOpsUnrestricted(user.role) || roles.MAINT_MANAGE_ROLES.includes(user.role);
    let users;
    if (seesAllUsers) {
      users = await db.all('SELECT id, name, username, role, active, birth_date FROM users ORDER BY name');
    } else {
      users = await db.all(
        `SELECT DISTINCT u.id, u.name, u.username, u.role, u.active, u.birth_date
         FROM users u
         JOIN user_areas ua ON ua.user_id = u.id
         WHERE u.active = 1 AND ua.area_id IN (
           SELECT area_id FROM user_areas WHERE user_id = ?
         )
         ORDER BY u.name`,
        [user.id]
      );
    }
    await attachAreas(users);
    res.json(users);
  });

  router.post('/api/users', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { name, username, password, role, area_ids = [], sucursal_ids = [], birth_date } = req.body || {};
    if (!name || !username || !password || !role) {
      res.json({ error: 'Faltan datos (nombre, usuario, contraseña, rol)' }, 400);
      return;
    }
    if (!roles.ROLES.includes(role)) {
      res.json({ error: 'Rol inválido' }, 400);
      return;
    }
    try {
      const hash = hashPassword(password);
      // La fecha de nacimiento (si se cargó) hace que el cumpleaños de la
      // persona aparezca solo en el Calendario, todos los años, sin tener
      // que crear un evento a mano (ver GET /api/calendar-events).
      const result = await db.run(
        'INSERT INTO users (name, username, password_hash, role, birth_date) VALUES (?, ?, ?, ?, ?)',
        [name.trim(), username.trim(), hash, role, birth_date || null]
      );
      const userId = result.lastInsertRowid;
      for (const areaId of area_ids) {
        await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [userId, areaId]);
      }
      for (const sucursalId of sucursal_ids) {
        await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [userId, sucursalId]);
      }
      res.json({ id: userId, name, username, role });
    } catch (e) {
      res.json({ error: 'Ya existe un usuario con ese nombre de usuario' }, 400);
    }
  });

  router.patch('/api/users/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { name, role, active, password, area_ids, sucursal_ids, birth_date } = req.body || {};
    const id = req.params.id;
    if (role !== undefined && !roles.ROLES.includes(role)) { res.json({ error: 'Rol inválido' }, 400); return; }
    if (name !== undefined) await db.run('UPDATE users SET name = ? WHERE id = ?', [name, id]);
    if (role !== undefined) await db.run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    if (birth_date !== undefined) await db.run('UPDATE users SET birth_date = ? WHERE id = ?', [birth_date || null, id]);
    if (active !== undefined) await db.run('UPDATE users SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
    if (password) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(password), id]);
    if (area_ids !== undefined) {
      await db.run('DELETE FROM user_areas WHERE user_id = ?', [id]);
      for (const areaId of area_ids) {
        await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [id, areaId]);
      }
    }
    if (sucursal_ids !== undefined) {
      await db.run('DELETE FROM user_sucursales WHERE user_id = ?', [id]);
      for (const sucursalId of sucursal_ids) {
        await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [id, sucursalId]);
      }
    }
    res.json({ ok: true });
  });

  // Eliminar usuario (Gerencia, con confirmación ya pedida del lado del
  // navegador). Sus tareas personales (privadas, sin sentido sin dueño) se
  // borran con él; el resto de los registros que tocó (tareas creadas,
  // comentarios, fotos, objetivos, mantenimiento) se conservan, solo se
  // les saca la referencia a este usuario, para no perder historial.
  router.delete('/api/users/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const id = req.params.id;
    if (Number(id) === user.id) { res.json({ error: 'No podés eliminar tu propio usuario' }, 400); return; }
    const target = await db.get('SELECT * FROM users WHERE id = ?', [id]);
    if (!target) { res.json({ error: 'Usuario no encontrado' }, 404); return; }

    await db.run('DELETE FROM tasks WHERE is_personal = 1 AND owner_id = ?', [id]);
    await db.run('UPDATE tasks SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE task_comments SET user_id = NULL WHERE user_id = ?', [id]);
    await db.run('UPDATE task_images SET uploaded_by = NULL WHERE uploaded_by = ?', [id]);
    await db.run('UPDATE objectives SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE evaluations SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE maintenance_reports SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE maintenance_reports SET read_by = NULL WHERE read_by = ?', [id]);
    await db.run(`UPDATE maintenance_reports SET assigned_to = NULL, status = 'pendiente' WHERE assigned_to = ?`, [id]);

    await db.run('DELETE FROM users WHERE id = ?', [id]);
    res.json({ ok: true });
  });
}

module.exports = { register };
