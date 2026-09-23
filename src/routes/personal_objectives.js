const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

// ---------------------------------------------------------------------
// Objetivos individuales — nueva lógica jerárquica (ronda 3), ADITIVA a la
// ya existente de percap/sub-objetivos por período (routes/objectives.js,
// que sigue igual, solo Admin la edita). Gerente de Operaciones asigna
// objetivos a Supervisores; Supervisor asigna a SU Staff de Operaciones y
// evalúa a su propio Staff. Cada objetivo tiene checklist de subtareas,
// imágenes de referencia, un link externo opcional y seguimiento diario
// (observación de al menos 30 caracteres + foto) que calcula el progreso.
// ---------------------------------------------------------------------

async function userAreaIds(userId) {
  const rows = await db.all('SELECT area_id FROM user_areas WHERE user_id = ?', [userId]);
  return rows.map((r) => r.area_id);
}

// Un Supervisor solo puede asignarle objetivos (o evaluar) a Staff de
// Operaciones que comparta al menos un área con él (mismo criterio que ya
// se usa para decidir "de quién es" un Supervisor en los tableros).
async function sharesAreaWithSupervisor(supervisorId, staffId) {
  const supAreas = await userAreaIds(supervisorId);
  if (supAreas.length === 0) return false;
  const staffAreas = await userAreaIds(staffId);
  return staffAreas.some((a) => supAreas.includes(a));
}

// A quién puede asignarle un objetivo individual quien hace el pedido:
// Admin y Gerente de Operaciones -> cualquier Supervisor (sin restricción,
// como responsables generales de Operaciones). Supervisor -> Staff de
// Operaciones de su(s) misma(s) área(s).
async function canAssignObjectiveTo(assigner, targetUser) {
  if (roles.isAdmin(assigner.role)) return true;
  if (assigner.role === 'gerente_operaciones') return targetUser.role === 'supervisor';
  if (assigner.role === 'supervisor') {
    return targetUser.role === 'staff_operaciones' && (await sharesAreaWithSupervisor(assigner.id, targetUser.id));
  }
  return false;
}

function daysBetweenInclusive(from, to) {
  const a = new Date(`${from}T00:00:00Z`);
  const b = new Date(`${to}T00:00:00Z`);
  if (isNaN(a) || isNaN(b) || b < a) return 0;
  return Math.round((b - a) / 86400000) + 1;
}

// Progreso = cantidad de días distintos con al menos una observación
// cargada, sobre el total de días del período (fecha inicio -> fin,
// ambas inclusive), tope 100%. No había ninguna fórmula de progreso
// documentada para este seguimiento diario nuevo (la pauta explícitamente
// pide no inventar una y respetar una existente si la hay); como no existe
// ninguna lógica previa de este tipo en el sistema, se adoptó este criterio
// simple y se lo documenta acá y en el informe final.
async function computeObjectiveProgress(objective) {
  if (!objective.start_date || !objective.end_date) return 0;
  const totalDays = daysBetweenInclusive(objective.start_date, objective.end_date);
  if (totalDays <= 0) return 0;
  const checkins = await db.all(
    'SELECT created_at FROM personal_objective_checkins WHERE objective_id = ?',
    [objective.id]
  );
  const distinctDays = new Set(checkins.map((c) => String(c.created_at).slice(0, 10)));
  return Math.min(100, Math.round((distinctDays.size / totalDays) * 100));
}

async function attachExtras(obj) {
  obj.subtasks = await db.all('SELECT * FROM personal_objective_subtasks WHERE objective_id = ? ORDER BY position, id', [obj.id]);
  obj.images = await db.all('SELECT * FROM personal_objective_images WHERE objective_id = ? ORDER BY id', [obj.id]);
  obj.checkins = await db.all(
    `SELECT c.*, u.name AS created_by_name FROM personal_objective_checkins c
     LEFT JOIN users u ON u.id = c.created_by WHERE c.objective_id = ? ORDER BY c.created_at DESC, c.id DESC`,
    [obj.id]
  );
  obj.progress = await computeObjectiveProgress(obj);
  return obj;
}

async function canAccessObjective(user, obj) {
  if (roles.isAdmin(user.role)) return true;
  if (obj.assigned_to === user.id || obj.assigned_by === user.id) return true;
  // Un Gerente de Operaciones ve todos los objetivos de Supervisores (rol
  // sin restricción de área/sucursal en Operaciones).
  if (user.role === 'gerente_operaciones') {
    const target = await db.get('SELECT role FROM users WHERE id = ?', [obj.assigned_to]);
    return !!target && target.role === 'supervisor';
  }
  return false;
}

function register(router) {
  router.get('/api/personal-objectives', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    let rows;
    if (roles.isAdmin(user.role)) {
      rows = await db.all('SELECT * FROM personal_objectives ORDER BY id DESC');
    } else if (user.role === 'gerente_operaciones') {
      rows = await db.all(
        `SELECT po.* FROM personal_objectives po
         JOIN users u ON u.id = po.assigned_to
         WHERE u.role = 'supervisor' OR po.assigned_by = ?
         ORDER BY po.id DESC`,
        [user.id]
      );
    } else if (user.role === 'supervisor' || user.role === 'staff_operaciones') {
      rows = await db.all(
        `SELECT * FROM personal_objectives WHERE assigned_to = ? OR assigned_by = ? ORDER BY id DESC`,
        [user.id, user.id]
      );
    } else {
      rows = [];
    }
    const withNames = await db.all(
      `SELECT po.id, ua.name AS assigned_to_name, ub.name AS assigned_by_name
       FROM personal_objectives po
       LEFT JOIN users ua ON ua.id = po.assigned_to
       LEFT JOIN users ub ON ub.id = po.assigned_by`
    );
    const nameMap = new Map(withNames.map((r) => [r.id, r]));
    for (const o of rows) {
      const n = nameMap.get(o.id);
      o.assigned_to_name = n ? n.assigned_to_name : null;
      o.assigned_by_name = n ? n.assigned_by_name : null;
      o.progress = await computeObjectiveProgress(o);
    }
    res.json(rows);
  });

  router.get('/api/personal-objectives/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!(await canAccessObjective(user, obj))) { res.json({ error: 'No tenés acceso a este objetivo' }, 403); return; }
    await attachExtras(obj);
    res.json(obj);
  });

  router.post('/api/personal-objectives', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const allowedRoles = [...roles.OBJ_ASSIGN_TO_SUPERVISOR_ROLES, ...roles.OBJ_ASSIGN_TO_STAFF_ROLES];
    if (!allowedRoles.includes(user.role)) { res.json({ error: 'No tenés permiso para asignar objetivos' }, 403); return; }
    const { title, description, start_date, end_date, assigned_to, external_link, images } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    if (!start_date || !end_date) { res.json({ error: 'La fecha de inicio y de fin son obligatorias' }, 400); return; }
    if (end_date < start_date) { res.json({ error: 'La fecha de fin no puede ser anterior a la de inicio' }, 400); return; }
    if (!assigned_to) { res.json({ error: 'Elegí a quién se lo asignás' }, 400); return; }
    const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [assigned_to]);
    if (!target) { res.json({ error: 'Persona asignada inválida' }, 400); return; }
    if (!(await canAssignObjectiveTo(user, target))) {
      res.json({ error: 'No podés asignarle un objetivo a esa persona' }, 403); return;
    }
    const result = await db.run(
      `INSERT INTO personal_objectives (title, description, start_date, end_date, assigned_to, assigned_by, external_link)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [title.trim(), description || null, start_date, end_date, assigned_to, user.id, (external_link || '').trim() || null]
    );
    const objId = result.lastInsertRowid;
    for (const dataUrl of (images || [])) {
      if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
        await db.run('INSERT INTO personal_objective_images (objective_id, data_url) VALUES (?, ?)', [objId, dataUrl]);
      }
    }
    res.json({ id: objId });
  });

  router.patch('/api/personal-objectives/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!roles.isAdmin(user.role) && obj.assigned_by !== user.id) {
      res.json({ error: 'Solo quien asignó el objetivo (o Admin) puede editarlo' }, 403); return;
    }
    const { title, description, start_date, end_date, external_link } = req.body || {};
    const fields = [];
    const params = [];
    if (title !== undefined) { fields.push('title = ?'); params.push(title.trim()); }
    if (description !== undefined) { fields.push('description = ?'); params.push(description || null); }
    if (start_date !== undefined) { fields.push('start_date = ?'); params.push(start_date); }
    if (end_date !== undefined) { fields.push('end_date = ?'); params.push(end_date); }
    if (external_link !== undefined) { fields.push('external_link = ?'); params.push((external_link || '').trim() || null); }
    if (fields.length > 0) {
      params.push(obj.id);
      await db.run(`UPDATE personal_objectives SET ${fields.join(', ')} WHERE id = ?`, params);
    }
    res.json({ ok: true });
  });

  router.delete('/api/personal-objectives/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!roles.isAdmin(user.role) && obj.assigned_by !== user.id) {
      res.json({ error: 'Solo quien asignó el objetivo (o Admin) puede eliminarlo' }, 403); return;
    }
    await db.run('DELETE FROM personal_objectives WHERE id = ?', [obj.id]);
    res.json({ ok: true });
  });

  // Subtareas (checklist del objetivo): las crea/borra quien lo asignó (o
  // Admin); marcarlas hechas lo puede hacer también la persona asignada
  // (es su propio checklist de trabajo), igual que con las tareas.
  router.post('/api/personal-objectives/:id/subtasks', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!roles.isAdmin(user.role) && obj.assigned_by !== user.id) { res.json({ error: 'No tenés permiso' }, 403); return; }
    const { title } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'Falta el texto de la subtarea' }, 400); return; }
    const countRow = await db.get('SELECT COUNT(*) AS c FROM personal_objective_subtasks WHERE objective_id = ?', [obj.id]);
    const result = await db.run(
      'INSERT INTO personal_objective_subtasks (objective_id, title, position) VALUES (?, ?, ?)',
      [obj.id, title.trim(), Number(countRow.c)]
    );
    res.json({ id: result.lastInsertRowid });
  });

  router.patch('/api/personal-objective-subtasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const sub = await db.get('SELECT * FROM personal_objective_subtasks WHERE id = ?', [req.params.id]);
    if (!sub) { res.json({ error: 'Subtarea no encontrada' }, 404); return; }
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [sub.objective_id]);
    const canToggle = roles.isAdmin(user.role) || obj.assigned_by === user.id || obj.assigned_to === user.id;
    if (!canToggle) { res.json({ error: 'No tenés acceso a este objetivo' }, 403); return; }
    const { completed, title } = req.body || {};
    const fields = [];
    const params = [];
    if (completed !== undefined) { fields.push('completed = ?'); params.push(completed ? 1 : 0); }
    if (title !== undefined && (roles.isAdmin(user.role) || obj.assigned_by === user.id)) { fields.push('title = ?'); params.push(title); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(sub.id);
    await db.run(`UPDATE personal_objective_subtasks SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/personal-objective-subtasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const sub = await db.get('SELECT * FROM personal_objective_subtasks WHERE id = ?', [req.params.id]);
    if (!sub) { res.json({ error: 'Subtarea no encontrada' }, 404); return; }
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [sub.objective_id]);
    if (!roles.isAdmin(user.role) && obj.assigned_by !== user.id) { res.json({ error: 'No tenés permiso' }, 403); return; }
    await db.run('DELETE FROM personal_objective_subtasks WHERE id = ?', [sub.id]);
    res.json({ ok: true });
  });

  // Imágenes de referencia del objetivo (adjuntas por quien lo asigna).
  router.post('/api/personal-objectives/:id/images', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!roles.isAdmin(user.role) && obj.assigned_by !== user.id) { res.json({ error: 'No tenés permiso' }, 403); return; }
    const { data_url } = req.body || {};
    if (!data_url || !data_url.startsWith('data:image/')) { res.json({ error: 'Imagen inválida' }, 400); return; }
    if (data_url.length > 3_500_000) { res.json({ error: 'La imagen es muy pesada, probá con otra' }, 400); return; }
    const result = await db.run('INSERT INTO personal_objective_images (objective_id, data_url) VALUES (?, ?)', [obj.id, data_url]);
    res.json({ id: result.lastInsertRowid });
  });

  router.delete('/api/personal-objective-images/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const img = await db.get('SELECT * FROM personal_objective_images WHERE id = ?', [req.params.id]);
    if (!img) { res.json({ error: 'Imagen no encontrada' }, 404); return; }
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [img.objective_id]);
    if (!roles.isAdmin(user.role) && obj.assigned_by !== user.id) { res.json({ error: 'No tenés permiso' }, 403); return; }
    await db.run('DELETE FROM personal_objective_images WHERE id = ?', [img.id]);
    res.json({ ok: true });
  });

  // Seguimiento diario: solo la persona asignada carga su propia
  // observación (mínimo 30 caracteres) + foto de evidencia.
  router.post('/api/personal-objectives/:id/checkins', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (obj.assigned_to !== user.id) { res.json({ error: 'Solo la persona asignada puede cargar su seguimiento diario' }, 403); return; }
    const { note, photo_data_url } = req.body || {};
    if (!note || note.trim().length < 30) { res.json({ error: 'La observación debe tener al menos 30 caracteres' }, 400); return; }
    if (!photo_data_url || !photo_data_url.startsWith('data:image/')) { res.json({ error: 'La foto de evidencia es obligatoria' }, 400); return; }
    if (photo_data_url.length > 3_500_000) { res.json({ error: 'La imagen es muy pesada, probá con otra' }, 400); return; }
    const result = await db.run(
      'INSERT INTO personal_objective_checkins (objective_id, note, photo_data_url, created_by) VALUES (?, ?, ?, ?)',
      [obj.id, note.trim(), photo_data_url, user.id]
    );
    res.json({ id: result.lastInsertRowid, progress: await computeObjectiveProgress(obj) });
  });

  // ---------------------------------------------------------------------
  // Evaluaciones de Staff (Supervisor -> su Staff de Operaciones). Las
  // evaluaciones de Supervisor (Ger.Op -> Supervisor) siguen en
  // routes/objectives.js (tabla "evaluations", sin tocar su estructura).
  // ---------------------------------------------------------------------
  router.get('/api/staff-evaluations', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    let rows;
    if (roles.isAdmin(user.role)) {
      rows = await db.all(
        `SELECT se.*, u.name AS staff_name FROM staff_evaluations se JOIN users u ON u.id = se.staff_id ORDER BY se.id DESC`
      );
    } else if (user.role === 'supervisor') {
      rows = await db.all(
        `SELECT se.*, u.name AS staff_name FROM staff_evaluations se JOIN users u ON u.id = se.staff_id
         WHERE se.evaluated_by = ? ORDER BY se.id DESC`,
        [user.id]
      );
    } else if (user.role === 'staff_operaciones') {
      rows = await db.all(
        `SELECT se.*, u.name AS staff_name FROM staff_evaluations se JOIN users u ON u.id = se.staff_id
         WHERE se.staff_id = ? ORDER BY se.id DESC`,
        [user.id]
      );
    } else {
      rows = [];
    }
    res.json(rows);
  });

  router.post('/api/staff-evaluations', async (req, res) => {
    const user = requireRole(req, res, roles.EVAL_STAFF_ROLES);
    if (!user) return;
    const { staff_id, period_label, score, notes } = req.body || {};
    if (!staff_id || !period_label || score === undefined) {
      res.json({ error: 'Faltan datos (persona, período, puntaje)' }, 400); return;
    }
    // El documento pide explícitamente "Calificación de 0 a 10" — esta
    // validación no existía antes (se aceptaba cualquier número).
    const scoreNum = Number(score);
    if (!Number.isFinite(scoreNum) || scoreNum < 0 || scoreNum > 10) {
      res.json({ error: 'El puntaje debe ser un número entre 0 y 10' }, 400); return;
    }
    const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [staff_id]);
    if (!target || target.role !== 'staff_operaciones') { res.json({ error: 'Elegí un Staff de Operaciones válido' }, 400); return; }
    // Un Supervisor no puede evaluar Staff que no sea suyo (comparte área);
    // Admin no tiene esta restricción.
    if (user.role === 'supervisor' && !(await sharesAreaWithSupervisor(user.id, target.id))) {
      res.json({ error: 'Ese Staff no pertenece a tu área' }, 403); return;
    }
    const result = await db.run(
      `INSERT INTO staff_evaluations (staff_id, evaluated_by, period_label, score, notes) VALUES (?, ?, ?, ?, ?)`,
      [staff_id, user.id, period_label, scoreNum, notes || null]
    );
    res.json({ id: result.lastInsertRowid });
  });
}

module.exports = { register };
