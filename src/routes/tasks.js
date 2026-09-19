const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

async function userAreaIds(userId) {
  const rows = await db.all('SELECT area_id FROM user_areas WHERE user_id = ?', [userId]);
  return rows.map((r) => r.area_id);
}

function register(router) {
  // Lista de tareas, filtrable por área/persona/estado. Alcance según rol:
  //  - gerente: todas las áreas
  //  - supervisor/staff: solo las áreas a las que pertenecen
  router.get('/api/tasks', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { area_id, assignee_id, status } = req.query;

    let allowedAreas = null;
    if (user.role !== 'gerente') {
      allowedAreas = await userAreaIds(user.id);
      if (allowedAreas.length === 0) {
        res.json([]);
        return;
      }
    }

    const clauses = [];
    const params = [];
    if (area_id) {
      clauses.push('t.area_id = ?');
      params.push(area_id);
    } else if (allowedAreas) {
      clauses.push(`t.area_id IN (${allowedAreas.map(() => '?').join(',')})`);
      params.push(...allowedAreas);
    }
    if (assignee_id) {
      clauses.push('t.assignee_id = ?');
      params.push(assignee_id);
    }
    if (status) {
      clauses.push('t.status = ?');
      params.push(status);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const tasks = await db.all(
      `SELECT t.*, a.name AS area_name, u.name AS assignee_name
       FROM tasks t
       LEFT JOIN areas a ON a.id = t.area_id
       LEFT JOIN users u ON u.id = t.assignee_id
       ${where}
       ORDER BY (t.due_date IS NULL), t.due_date ASC, t.id DESC`,
      params
    );
    res.json(tasks);
  });

  router.post('/api/tasks', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const { area_id, title, description, assignee_id, due_date } = req.body || {};
    if (!area_id || !title || !title.trim()) {
      res.json({ error: 'Área y título son obligatorios' }, 400);
      return;
    }
    if (user.role === 'supervisor') {
      const allowed = await userAreaIds(user.id);
      if (!allowed.includes(Number(area_id))) {
        res.json({ error: 'No podés crear tareas fuera de tu área' }, 403);
        return;
      }
    }
    const result = await db.run(
      `INSERT INTO tasks (area_id, title, description, assignee_id, due_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [area_id, title.trim(), description || null, assignee_id || null, due_date || null, user.id]
    );
    res.json({ id: result.lastInsertRowid });
  });

  router.patch('/api/tasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const id = req.params.id;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!task) {
      res.json({ error: 'Tarea no encontrada' }, 404);
      return;
    }

    if (user.role === 'staff') {
      // Staff solo puede cambiar el estado de SU propia tarea.
      if (task.assignee_id !== user.id) {
        res.json({ error: 'Solo podés modificar tus propias tareas' }, 403);
        return;
      }
      const { status } = req.body || {};
      if (!status) {
        res.json({ error: 'Falta el estado' }, 400);
        return;
      }
      const completedAt = status === 'completada' ? new Date().toISOString() : null;
      await db.run('UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?', [status, completedAt, id]);
      res.json({ ok: true });
      return;
    }

    if (user.role === 'supervisor') {
      const allowed = await userAreaIds(user.id);
      if (!allowed.includes(task.area_id)) {
        res.json({ error: 'No podés modificar tareas fuera de tu área' }, 403);
        return;
      }
    }

    const { title, description, assignee_id, due_date, status, area_id } = req.body || {};
    const fields = [];
    const params = [];
    if (title !== undefined) { fields.push('title = ?'); params.push(title); }
    if (description !== undefined) { fields.push('description = ?'); params.push(description); }
    if (assignee_id !== undefined) { fields.push('assignee_id = ?'); params.push(assignee_id); }
    if (due_date !== undefined) { fields.push('due_date = ?'); params.push(due_date); }
    if (area_id !== undefined) { fields.push('area_id = ?'); params.push(area_id); }
    if (status !== undefined) {
      fields.push('status = ?');
      params.push(status);
      fields.push('completed_at = ?');
      params.push(status === 'completada' ? new Date().toISOString() : null);
    }
    if (fields.length === 0) {
      res.json({ ok: true });
      return;
    }
    params.push(id);
    await db.run(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/tasks/:id', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const id = req.params.id;
    if (user.role === 'supervisor') {
      const task = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
      if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
      const allowed = await userAreaIds(user.id);
      if (!allowed.includes(task.area_id)) {
        res.json({ error: 'No podés borrar tareas fuera de tu área' }, 403);
        return;
      }
    }
    await db.run('DELETE FROM tasks WHERE id = ?', [id]);
    res.json({ ok: true });
  });
}

module.exports = { register };
