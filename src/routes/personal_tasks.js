const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');

// NOTA: esta tabla/endpoint es una implementación anterior de "Mi Tablero",
// reemplazada desde v4 por tareas personales (is_personal/owner_id) en la
// tabla "tasks" (ver routes/tasks.js). El frontend actual no la usa (usa
// Api.tasks({personal:1})); se conserva el archivo por compatibilidad hacia
// atrás y se le actualizan los roles para que no rompa si algo la invoca.
function register(router) {
  router.get('/api/personal-tasks', async (req, res) => {
    const user = requireRole(req, res, roles.PERSONAL_TASK_ROLES);
    if (!user) return;
    const tasks = await db.all(
      'SELECT * FROM personal_tasks WHERE user_id = ? ORDER BY position, id',
      [user.id]
    );
    res.json(tasks);
  });

  router.post('/api/personal-tasks', async (req, res) => {
    const user = requireRole(req, res, roles.PERSONAL_TASK_ROLES);
    if (!user) return;
    const { title, description, due_date } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    const countRow = await db.get('SELECT COUNT(*) AS c FROM personal_tasks WHERE user_id = ?', [user.id]);
    const result = await db.run(
      'INSERT INTO personal_tasks (user_id, title, description, due_date, position) VALUES (?, ?, ?, ?, ?)',
      [user.id, title.trim(), description || null, due_date || null, Number(countRow.c)]
    );
    res.json({ id: result.lastInsertRowid });
  });

  router.patch('/api/personal-tasks/:id', async (req, res) => {
    const user = requireRole(req, res, roles.PERSONAL_TASK_ROLES);
    if (!user) return;
    const task = await db.get('SELECT * FROM personal_tasks WHERE id = ?', [req.params.id]);
    if (!task || task.user_id !== user.id) { res.json({ error: 'No encontrada' }, 404); return; }
    const { title, description, due_date, status } = req.body || {};
    const fields = [];
    const params = [];
    if (title !== undefined) { fields.push('title = ?'); params.push(title); }
    if (description !== undefined) { fields.push('description = ?'); params.push(description); }
    if (due_date !== undefined) { fields.push('due_date = ?'); params.push(due_date); }
    if (status !== undefined) { fields.push('status = ?'); params.push(status); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(task.id);
    await db.run(`UPDATE personal_tasks SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/personal-tasks/:id', async (req, res) => {
    const user = requireRole(req, res, roles.PERSONAL_TASK_ROLES);
    if (!user) return;
    const task = await db.get('SELECT * FROM personal_tasks WHERE id = ?', [req.params.id]);
    if (!task || task.user_id !== user.id) { res.json({ error: 'No encontrada' }, 404); return; }
    await db.run('DELETE FROM personal_tasks WHERE id = ?', [task.id]);
    res.json({ ok: true });
  });
}

module.exports = { register };
