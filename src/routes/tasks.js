const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const PRIORITIES = ['baja', 'media', 'alta', 'urgente'];
const SHIFTS = ['mañana', 'tarde', 'noche'];

async function userAreaIds(userId) {
  const rows = await db.all('SELECT area_id FROM user_areas WHERE user_id = ?', [userId]);
  return rows.map((r) => r.area_id);
}

async function isAssignee(taskId, userId) {
  const row = await db.get('SELECT 1 FROM task_assignees WHERE task_id = ? AND user_id = ?', [taskId, userId]);
  return !!row;
}

// gerente: acceso total. supervisor/staff: solo dentro de sus áreas asignadas.
async function canAccessArea(user, areaId) {
  if (user.role === 'gerente') return true;
  const allowed = await userAreaIds(user.id);
  return allowed.includes(Number(areaId));
}

function computeProgress(status, subtasks) {
  if (subtasks.length > 0) {
    const done = subtasks.filter((s) => s.completed).length;
    return Math.round((done / subtasks.length) * 100);
  }
  if (status === 'completada') return 100;
  if (status === 'en_progreso') return 50;
  return 0;
}

async function attachExtras(tasks) {
  for (const t of tasks) {
    t.assignees = await db.all(
      `SELECT u.id, u.name FROM users u
       JOIN task_assignees ta ON ta.user_id = u.id
       WHERE ta.task_id = ? ORDER BY u.name`,
      [t.id]
    );
    const subtasks = await db.all('SELECT completed FROM subtasks WHERE task_id = ?', [t.id]);
    t.subtask_total = subtasks.length;
    t.subtask_done = subtasks.filter((s) => s.completed).length;
    t.progress = computeProgress(t.status, subtasks);
    const imgCount = await db.get('SELECT COUNT(*) AS c FROM task_images WHERE task_id = ?', [t.id]);
    t.image_count = Number(imgCount.c);
    const cmCount = await db.get('SELECT COUNT(*) AS c FROM task_comments WHERE task_id = ?', [t.id]);
    t.comment_count = Number(cmCount.c);
  }
  return tasks;
}

async function setAssignees(taskId, assigneeIds) {
  await db.run('DELETE FROM task_assignees WHERE task_id = ?', [taskId]);
  const ids = [...new Set((assigneeIds || []).map(Number).filter((n) => !Number.isNaN(n)))];
  for (const uid of ids) {
    await db.run('INSERT INTO task_assignees (task_id, user_id) VALUES (?, ?)', [taskId, uid]);
  }
  // Mantenemos assignee_id (el primero) solo por compatibilidad con datos viejos.
  await db.run('UPDATE tasks SET assignee_id = ? WHERE id = ?', [ids[0] ?? null, taskId]);
}

function register(router) {
  // ---------------------------------------------------------------------
  // Tareas
  // ---------------------------------------------------------------------
  router.get('/api/tasks', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { area_id, status, priority, shift, assignee_id } = req.query;

    let allowedAreas = null;
    if (user.role !== 'gerente') {
      allowedAreas = await userAreaIds(user.id);
      if (allowedAreas.length === 0) { res.json([]); return; }
    }

    const clauses = [];
    const params = [];
    if (area_id) { clauses.push('t.area_id = ?'); params.push(area_id); }
    else if (allowedAreas) { clauses.push(`t.area_id IN (${allowedAreas.map(() => '?').join(',')})`); params.push(...allowedAreas); }
    if (status) { clauses.push('t.status = ?'); params.push(status); }
    if (priority) { clauses.push('t.priority = ?'); params.push(priority); }
    if (shift) { clauses.push('t.shift = ?'); params.push(shift); }
    if (assignee_id) {
      clauses.push('t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?)');
      params.push(assignee_id);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const tasks = await db.all(
      `SELECT t.*, a.name AS area_name
       FROM tasks t
       LEFT JOIN areas a ON a.id = t.area_id
       ${where}
       ORDER BY (t.due_date IS NULL), t.due_date ASC, t.id DESC`,
      params
    );
    await attachExtras(tasks);
    res.json(tasks);
  });

  router.get('/api/tasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const task = await db.get(
      `SELECT t.*, a.name AS area_name FROM tasks t LEFT JOIN areas a ON a.id = t.area_id WHERE t.id = ?`,
      [req.params.id]
    );
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessArea(user, task.area_id))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }

    task.assignees = await db.all(
      `SELECT u.id, u.name FROM users u JOIN task_assignees ta ON ta.user_id = u.id WHERE ta.task_id = ? ORDER BY u.name`,
      [task.id]
    );
    task.subtasks = await db.all('SELECT * FROM subtasks WHERE task_id = ? ORDER BY position, id', [task.id]);
    task.progress = computeProgress(task.status, task.subtasks);
    task.images = await db.all('SELECT * FROM task_images WHERE task_id = ? ORDER BY id', [task.id]);
    task.comments = await db.all(
      `SELECT c.*, u.name AS user_name FROM task_comments c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.task_id = ? ORDER BY c.id`,
      [task.id]
    );
    res.json(task);
  });

  router.post('/api/tasks', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const { area_id, title, description, due_date, priority, shift, assignee_ids } = req.body || {};
    if (!area_id || !title || !title.trim()) { res.json({ error: 'Área y título son obligatorios' }, 400); return; }
    if (!(await canAccessArea(user, area_id))) { res.json({ error: 'No podés crear tareas fuera de tu área' }, 403); return; }
    if (priority && !PRIORITIES.includes(priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
    if (shift && !SHIFTS.includes(shift)) { res.json({ error: 'Turno inválido' }, 400); return; }

    const result = await db.run(
      `INSERT INTO tasks (area_id, title, description, due_date, priority, shift, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [area_id, title.trim(), description || null, due_date || null, priority || 'media', shift || null, user.id]
    );
    const taskId = result.lastInsertRowid;
    await setAssignees(taskId, assignee_ids);
    res.json({ id: taskId });
  });

  router.patch('/api/tasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const id = req.params.id;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }

    if (user.role === 'staff') {
      // Staff (asignado): solo puede cambiar el estado general de SU tarea.
      if (!(await isAssignee(id, user.id))) { res.json({ error: 'Solo podés modificar tareas asignadas a vos' }, 403); return; }
      const keys = Object.keys(req.body || {});
      if (keys.some((k) => k !== 'status')) { res.json({ error: 'Solo podés cambiar el estado de la tarea' }, 403); return; }
      const { status } = req.body;
      if (!status) { res.json({ error: 'Falta el estado' }, 400); return; }
      const completedAt = status === 'completada' ? new Date().toISOString() : null;
      await db.run('UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?', [status, completedAt, id]);
      res.json({ ok: true });
      return;
    }

    // supervisor / gerente
    if (!(await canAccessArea(user, task.area_id))) { res.json({ error: 'No podés modificar tareas fuera de tu área' }, 403); return; }

    const { title, description, due_date, status, area_id, priority, shift, assignee_ids } = req.body || {};
    if (area_id !== undefined && !(await canAccessArea(user, area_id))) {
      res.json({ error: 'No podés mover la tarea a esa área' }, 403); return;
    }
    if (priority !== undefined && priority !== null && !PRIORITIES.includes(priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
    if (shift !== undefined && shift !== null && !SHIFTS.includes(shift)) { res.json({ error: 'Turno inválido' }, 400); return; }

    const fields = [];
    const params = [];
    if (title !== undefined) { fields.push('title = ?'); params.push(title); }
    if (description !== undefined) { fields.push('description = ?'); params.push(description); }
    if (due_date !== undefined) { fields.push('due_date = ?'); params.push(due_date); }
    if (area_id !== undefined) { fields.push('area_id = ?'); params.push(area_id); }
    if (priority !== undefined) { fields.push('priority = ?'); params.push(priority); }
    if (shift !== undefined) { fields.push('shift = ?'); params.push(shift); }
    if (status !== undefined) {
      fields.push('status = ?'); params.push(status);
      fields.push('completed_at = ?'); params.push(status === 'completada' ? new Date().toISOString() : null);
    }
    if (fields.length > 0) {
      params.push(id);
      await db.run(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, params);
    }
    if (assignee_ids !== undefined) await setAssignees(id, assignee_ids);
    res.json({ ok: true });
  });

  router.delete('/api/tasks/:id', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const id = req.params.id;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessArea(user, task.area_id))) { res.json({ error: 'No podés borrar tareas fuera de tu área' }, 403); return; }
    await db.run('DELETE FROM tasks WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------
  // Subtareas — crear/borrar: gerente/supervisor. Marcar completada:
  // también el/los asignados a la tarea (es su checklist de trabajo).
  // ---------------------------------------------------------------------
  router.post('/api/tasks/:id/subtasks', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessArea(user, task.area_id))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    const { title } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'Falta el texto de la subtarea' }, 400); return; }
    const countRow = await db.get('SELECT COUNT(*) AS c FROM subtasks WHERE task_id = ?', [task.id]);
    const result = await db.run(
      'INSERT INTO subtasks (task_id, title, position) VALUES (?, ?, ?)',
      [task.id, title.trim(), Number(countRow.c)]
    );
    res.json({ id: result.lastInsertRowid });
  });

  router.patch('/api/subtasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const sub = await db.get('SELECT * FROM subtasks WHERE id = ?', [req.params.id]);
    if (!sub) { res.json({ error: 'Subtarea no encontrada' }, 404); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [sub.task_id]);

    if (user.role === 'staff') {
      if (!(await isAssignee(task.id, user.id))) { res.json({ error: 'No podés modificar esta subtarea' }, 403); return; }
    } else if (!(await canAccessArea(user, task.area_id))) {
      res.json({ error: 'No tenés acceso a esta tarea' }, 403); return;
    }

    const { completed, title } = req.body || {};
    const fields = [];
    const params = [];
    if (completed !== undefined) { fields.push('completed = ?'); params.push(completed ? 1 : 0); }
    // Solo gerente/supervisor pueden renombrar la subtarea.
    if (title !== undefined && user.role !== 'staff') { fields.push('title = ?'); params.push(title); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(sub.id);
    await db.run(`UPDATE subtasks SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/subtasks/:id', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const sub = await db.get('SELECT * FROM subtasks WHERE id = ?', [req.params.id]);
    if (!sub) { res.json({ error: 'Subtarea no encontrada' }, 404); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [sub.task_id]);
    if (!(await canAccessArea(user, task.area_id))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    await db.run('DELETE FROM subtasks WHERE id = ?', [sub.id]);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------
  // Fotos — solo gerente/supervisor las suben o borran. Se guardan
  // comprimidas (el navegador las reduce antes de mandarlas) como base64.
  // ---------------------------------------------------------------------
  router.post('/api/tasks/:id/images', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessArea(user, task.area_id))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    const { data_url } = req.body || {};
    if (!data_url || !data_url.startsWith('data:image/')) { res.json({ error: 'Imagen inválida' }, 400); return; }
    if (data_url.length > 3_500_000) { res.json({ error: 'La imagen es muy pesada, probá con otra' }, 400); return; }
    const result = await db.run(
      'INSERT INTO task_images (task_id, data_url, uploaded_by) VALUES (?, ?, ?)',
      [task.id, data_url, user.id]
    );
    res.json({ id: result.lastInsertRowid });
  });

  router.delete('/api/images/:id', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const img = await db.get('SELECT * FROM task_images WHERE id = ?', [req.params.id]);
    if (!img) { res.json({ error: 'Imagen no encontrada' }, 404); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [img.task_id]);
    if (!(await canAccessArea(user, task.area_id))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    await db.run('DELETE FROM task_images WHERE id = ?', [img.id]);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------
  // Comentarios — gerente, supervisor (de su área) y asignados a la tarea.
  // ---------------------------------------------------------------------
  router.post('/api/tasks/:id/comments', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }

    if (user.role === 'staff') {
      if (!(await isAssignee(task.id, user.id))) { res.json({ error: 'Solo los asignados pueden comentar' }, 403); return; }
    } else if (!(await canAccessArea(user, task.area_id))) {
      res.json({ error: 'No tenés acceso a esta tarea' }, 403); return;
    }

    const { body } = req.body || {};
    if (!body || !body.trim()) { res.json({ error: 'El comentario no puede estar vacío' }, 400); return; }
    const result = await db.run(
      'INSERT INTO task_comments (task_id, user_id, body) VALUES (?, ?, ?)',
      [task.id, user.id, body.trim()]
    );
    res.json({ id: result.lastInsertRowid });
  });
}

module.exports = { register };
