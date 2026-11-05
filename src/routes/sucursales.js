const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

function register(router) {
  // Ronda 15, punto 1: admin_general/directora_operaciones y Gerente de
  // Mantenimiento (responsable general de su área, no de una sola
  // sucursal) ven todas. gerente_operaciones ya NO ve todas — ahora solo
  // las que tiene asignadas, igual que Supervisor/Staff (antes entraba en
  // este "ven todas" vía isOpsUnrestricted, que mezclaba alcance de área
  // con alcance de sucursal; ver roles.js, isSucursalUnrestricted).
  router.get('/api/sucursales', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    // Sección 9 (ronda 6): orden fijo de sucursales (no alfabético) en todo
    // el sistema, vía la columna display_order (mecanismo centralizado, ver
    // migrateSucursalDisplayOrder en schema.js) — "name" queda solo como
    // desempate para sucursales nuevas que compartan el mismo orden 999.
    if (roles.isSucursalUnrestricted(user.role) || roles.MAINT_MANAGE_ROLES.includes(user.role)) {
      const sucursales = await db.all('SELECT * FROM sucursales WHERE is_system = 0 ORDER BY display_order, name');
      res.json(sucursales);
      return;
    }
    const sucursales = await db.all(
      `SELECT s.* FROM sucursales s
       JOIN user_sucursales us ON us.sucursal_id = s.id
       WHERE us.user_id = ? ORDER BY s.display_order, s.name`,
      [user.id]
    );
    res.json(sucursales);
  });

  router.post('/api/sucursales', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { name } = req.body || {};
    if (!name || !name.trim()) {
      res.json({ error: 'El nombre de la sucursal es obligatorio' }, 400);
      return;
    }
    try {
      const result = await db.run('INSERT INTO sucursales (name) VALUES (?)', [name.trim()]);
      res.json({ id: result.lastInsertRowid, name: name.trim() });
    } catch (e) {
      res.json({ error: 'Ya existe una sucursal con ese nombre' }, 400);
    }
  });

  router.delete('/api/sucursales/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const id = Number(req.params.id);
    if (!id) { res.json({ error: 'Id de sucursal inválido' }, 400); return; }
    // Mismo fix que en areas.js: chequear filas afectadas antes de
    // responder {ok:true}, para no ocultar un borrado que en realidad falló.
    const result = await db.run('DELETE FROM sucursales WHERE id = ? AND is_system = 0', [id]);
    if (!result.changes) {
      res.json({ error: 'No se pudo eliminar la sucursal (no existe o es una sucursal del sistema)' }, 400);
      return;
    }
    res.json({ ok: true });
  });
}

module.exports = { register };
