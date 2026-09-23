const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

function register(router) {
  // Admin/Gerente de Operaciones ven todas. Supervisor/Staff solo las suyas.
  router.get('/api/areas', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (roles.isAdmin(user.role) || roles.isOpsUnrestricted(user.role)) {
      const areas = await db.all('SELECT * FROM areas WHERE is_system = 0 ORDER BY name');
      res.json(areas);
      return;
    }
    const areas = await db.all(
      `SELECT a.* FROM areas a
       JOIN user_areas ua ON ua.area_id = a.id
       WHERE ua.user_id = ? ORDER BY a.name`,
      [user.id]
    );
    res.json(areas);
  });

  router.post('/api/areas', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { name } = req.body || {};
    if (!name || !name.trim()) {
      res.json({ error: 'El nombre del área es obligatorio' }, 400);
      return;
    }
    try {
      const result = await db.run('INSERT INTO areas (name) VALUES (?)', [name.trim()]);
      res.json({ id: result.lastInsertRowid, name: name.trim() });
    } catch (e) {
      res.json({ error: 'Ya existe un área con ese nombre' }, 400);
    }
  });

  router.delete('/api/areas/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const id = Number(req.params.id);
    if (!id) { res.json({ error: 'Id de área inválido' }, 400); return; }
    // Antes esto no chequeaba result.changes: si por lo que fuera no se
    // borraba ninguna fila (id inexistente, ya borrada, o is_system=1), la
    // respuesta igual decía {ok:true} y en el navegador parecía haber
    // funcionado hasta el siguiente reload, cuando volvía a aparecer.
    const result = await db.run('DELETE FROM areas WHERE id = ? AND is_system = 0', [id]);
    if (!result.changes) {
      res.json({ error: 'No se pudo eliminar el área (no existe o es un área del sistema)' }, 400);
      return;
    }
    res.json({ ok: true });
  });
}

module.exports = { register };
