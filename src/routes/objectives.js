const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

function register(router) {
  // Todos pueden VER los objetivos (percap, sub-objetivos). Solo Admin
  // General edita (funcionalidad no mencionada en el nuevo esquema de
  // roles, se conserva restringida como antes con 'gerente').
  router.get('/api/objectives', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const objectives = await db.all('SELECT * FROM objectives ORDER BY id DESC');
    for (const o of objectives) {
      o.sub_objectives = await db.all(
        `SELECT so.*, a.name AS area_name FROM sub_objectives so
         LEFT JOIN areas a ON a.id = so.area_id
         WHERE so.objective_id = ? ORDER BY so.id`,
        [o.id]
      );
    }
    res.json(objectives);
  });

  // Sección 9 (ronda 4): se elimina por completo "Nuevo período" — el botón,
  // el modal y este endpoint de creación (POST /api/objectives). Los
  // períodos que ya existían siguen viéndose/editándose (GET y PATCH acá
  // abajo, que Reportes también sigue usando sin cambios), pero ya no se
  // pueden crear períodos nuevos desde ningún lado de la app.
  router.patch('/api/objectives/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { percap_target, percap_actual, notes } = req.body || {};
    const fields = [];
    const params = [];
    if (percap_target !== undefined) { fields.push('percap_target = ?'); params.push(percap_target); }
    if (percap_actual !== undefined) { fields.push('percap_actual = ?'); params.push(percap_actual); }
    if (notes !== undefined) { fields.push('notes = ?'); params.push(notes); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(req.params.id);
    await db.run(`UPDATE objectives SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.post('/api/objectives/:id/sub', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { name, target, actual, area_id } = req.body || {};
    if (!name) { res.json({ error: 'Falta el nombre del sub-objetivo' }, 400); return; }
    const result = await db.run(
      `INSERT INTO sub_objectives (objective_id, area_id, name, target, actual) VALUES (?, ?, ?, ?, ?)`,
      [req.params.id, area_id || null, name, target || null, actual || null]
    );
    res.json({ id: result.lastInsertRowid });
  });

  router.patch('/api/sub_objectives/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { target, actual } = req.body || {};
    const fields = [];
    const params = [];
    if (target !== undefined) { fields.push('target = ?'); params.push(target); }
    if (actual !== undefined) { fields.push('actual = ?'); params.push(actual); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(req.params.id);
    await db.run(`UPDATE sub_objectives SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  // Evaluaciones: gerente ve/crea todas. Supervisor solo ve las propias.
  router.get('/api/evaluations', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    let rows;
    if (roles.isSucursalUnrestricted(user.role)) {
      rows = await db.all(
        `SELECT e.*, u.name AS supervisor_name FROM evaluations e
         JOIN users u ON u.id = e.supervisor_id ORDER BY e.id DESC`
      );
    } else if (user.role === 'gerente_operaciones') {
      // Ronda 15, punto 1: antes veía las evaluaciones de CUALQUIER
      // supervisor; ahora solo las de los supervisores de sus sucursales.
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { rows = []; }
      else {
        rows = await db.all(
          `SELECT e.*, u.name AS supervisor_name FROM evaluations e
           JOIN users u ON u.id = e.supervisor_id
           WHERE EXISTS (SELECT 1 FROM user_sucursales us WHERE us.user_id = e.supervisor_id AND us.sucursal_id IN (${allowed.map(() => '?').join(',')}))
           ORDER BY e.id DESC`,
          allowed
        );
      }
    } else if (user.role === 'supervisor') {
      rows = await db.all(
        `SELECT e.*, u.name AS supervisor_name FROM evaluations e
         JOIN users u ON u.id = e.supervisor_id WHERE e.supervisor_id = ? ORDER BY e.id DESC`,
        [user.id]
      );
    } else {
      rows = [];
    }
    res.json(rows);
  });

  // El documento de referencia describe esta jerarquía (Ger.Op evalúa
  // Supervisores) como "ya existente", pero el código solo lo permitía a
  // Admin General. Se amplía a Gerente de Operaciones para que coincida
  // con la jerarquía documentada (ver informe final, sección de permisos).
  router.post('/api/evaluations', async (req, res) => {
    const user = requireRole(req, res, roles.EVAL_SUPERVISOR_ROLES);
    if (!user) return;
    const { supervisor_id, period_label, score, notes } = req.body || {};
    if (!supervisor_id || !period_label || score === undefined) {
      res.json({ error: 'Faltan datos (supervisor, período, puntaje)' }, 400);
      return;
    }
    if (!roles.isSucursalUnrestricted(user.role)) {
      // gerente_operaciones: solo puede evaluar supervisores de su propia sucursal.
      const target = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [supervisor_id]);
      const allowed = await userSucursalIds(user.id);
      if (!target.some((t) => allowed.includes(t.sucursal_id))) {
        res.json({ error: 'Ese supervisor no pertenece a tu sucursal' }, 403); return;
      }
    }
    const result = await db.run(
      `INSERT INTO evaluations (supervisor_id, period_label, score, notes, created_by) VALUES (?, ?, ?, ?, ?)`,
      [supervisor_id, period_label, score, notes || null, user.id]
    );
    res.json({ id: result.lastInsertRowid });
  });
}

module.exports = { register };
