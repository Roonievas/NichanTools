const db = require('../db');
const { hashPassword } = require('../auth');
const { requireAuth, requireRole } = require('../middleware/auth');

async function attachAreas(users) {
  for (const u of users) {
    u.areas = await db.all(
      `SELECT a.id, a.name FROM areas a JOIN user_areas ua ON ua.area_id = a.id WHERE ua.user_id = ?`,
      [u.id]
    );
  }
  return users;
}

function register(router) {
  // Gerente: ve todos. Supervisor: ve la gente de sus áreas (para poder asignarles tareas).
  router.get('/api/users', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    let users;
    if (user.role === 'gerente') {
      users = await db.all('SELECT id, name, username, role, active FROM users ORDER BY name');
    } else {
      users = await db.all(
        `SELECT DISTINCT u.id, u.name, u.username, u.role, u.active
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
    const user = requireRole(req, res, ['gerente']);
    if (!user) return;
    const { name, username, password, role, area_ids = [] } = req.body || {};
    if (!name || !username || !password || !role) {
      res.json({ error: 'Faltan datos (nombre, usuario, contraseña, rol)' }, 400);
      return;
    }
    if (!['gerente', 'supervisor', 'staff'].includes(role)) {
      res.json({ error: 'Rol inválido' }, 400);
      return;
    }
    try {
      const hash = hashPassword(password);
      const result = await db.run(
        'INSERT INTO users (name, username, password_hash, role) VALUES (?, ?, ?, ?)',
        [name.trim(), username.trim(), hash, role]
      );
      const userId = result.lastInsertRowid;
      for (const areaId of area_ids) {
        await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [userId, areaId]);
      }
      res.json({ id: userId, name, username, role });
    } catch (e) {
      res.json({ error: 'Ya existe un usuario con ese nombre de usuario' }, 400);
    }
  });

  router.patch('/api/users/:id', async (req, res) => {
    const user = requireRole(req, res, ['gerente']);
    if (!user) return;
    const { name, role, active, password, area_ids } = req.body || {};
    const id = req.params.id;
    if (name !== undefined) await db.run('UPDATE users SET name = ? WHERE id = ?', [name, id]);
    if (role !== undefined) await db.run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    if (active !== undefined) await db.run('UPDATE users SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
    if (password) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(password), id]);
    if (area_ids !== undefined) {
      await db.run('DELETE FROM user_areas WHERE user_id = ?', [id]);
      for (const areaId of area_ids) {
        await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [id, areaId]);
      }
    }
    res.json({ ok: true });
  });
}

module.exports = { register };
