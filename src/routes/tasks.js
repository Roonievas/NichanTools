const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

const PRIORITIES = ['baja', 'media', 'alta', 'urgente'];
const SHIFTS = ['mañana', 'tarde', 'noche'];
const RECURRENCE_FREQS = ['diaria', 'semanal', 'mensual', 'anual'];

async function userAreaIds(userId) {
  const rows = await db.all('SELECT area_id FROM user_areas WHERE user_id = ?', [userId]);
  return rows.map((r) => r.area_id);
}

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

async function isAssignee(taskId, userId) {
  const row = await db.get('SELECT 1 FROM task_assignees WHERE task_id = ? AND user_id = ?', [taskId, userId]);
  return !!row;
}

// Ronda 6, sección 10: a quién puede delegarle una subtarea quien la crea.
// Admin/Directora de Operaciones/Gerente de Operaciones no tienen
// restricción de área (responsables generales de Operaciones, igual que en
// el resto del sistema); un Supervisor solo puede delegar a Staff de
// Operaciones que comparta su área Y su sucursal (mismo criterio que ya se
// usa para decidir "de quién es" un Supervisor en los tableros).
async function userHasAreaAccess(userId, areaId) {
  if (!areaId) return true;
  const row = await db.get('SELECT 1 FROM user_areas WHERE user_id = ? AND area_id = ?', [userId, areaId]);
  return !!row;
}
async function userHasSucursalAccess(userId, sucursalId) {
  if (!sucursalId) return true;
  const row = await db.get('SELECT 1 FROM user_sucursales WHERE user_id = ? AND sucursal_id = ?', [userId, sucursalId]);
  return !!row;
}
async function validateSubtaskDelegate(delegator, assignedTo, task) {
  if (!assignedTo) return null; // des-delegar (null) siempre es válido
  const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [assignedTo]);
  if (!target || target.role !== 'staff_operaciones') return 'Elegí un Staff de Operaciones válido';
  if (!roles.isAdmin(delegator.role) && !roles.isOpsUnrestricted(delegator.role)) {
    const okArea = await userHasAreaAccess(assignedTo, task.area_id);
    const okSucursal = await userHasSucursalAccess(assignedTo, task.sucursal_id);
    if (!okArea || !okSucursal) return 'Ese Staff no pertenece a tu área o sucursal';
  }
  return null;
}

// Un Supervisor no puede asignar tareas a Gerente de Operaciones / Admin
// General, ni borrar una tarea que alguno de ellos creó. Devuelve el id del
// primer asignado "prohibido" encontrado, o null si la lista es válida.
async function findRestrictedAssignee(assigneeIds) {
  const ids = [...new Set((assigneeIds || []).map(Number).filter((n) => !Number.isNaN(n)))];
  if (ids.length === 0) return null;
  // Ronda 6: OPS_SUPERVISOR_RESTRICTED_ROLES pasó a tener 3 roles (se sumó
  // directora_operaciones) — los placeholders de "role IN (...)" tienen que
  // generarse según su longitud real, nunca hardcodeados, o rompe con
  // "column index out of range" apenas la lista cambie de tamaño otra vez.
  const rows = await db.all(
    `SELECT id FROM users WHERE id IN (${ids.map(() => '?').join(',')}) AND role IN (${roles.OPS_SUPERVISOR_RESTRICTED_ROLES.map(() => '?').join(',')})`,
    [...ids, ...roles.OPS_SUPERVISOR_RESTRICTED_ROLES]
  );
  return rows.length > 0 ? rows[0].id : null;
}

// Admin General / Gerente de Operaciones: acceso total. Resto (Supervisor,
// Gerente de Mantenimiento sin áreas propias, Staff): solo dentro de sus
// áreas asignadas.
async function canAccessArea(user, areaId) {
  if (roles.isAdmin(user.role) || roles.isOpsUnrestricted(user.role)) return true;
  const allowed = await userAreaIds(user.id);
  return allowed.includes(Number(areaId));
}

// Igual que canAccessArea, pero para sucursales.
async function canAccessSucursal(user, sucursalId) {
  if (roles.isAdmin(user.role) || roles.isOpsUnrestricted(user.role)) return true;
  if (!sucursalId) return true;
  const allowed = await userSucursalIds(user.id);
  return allowed.includes(Number(sucursalId));
}

// Una tarea es accesible si el usuario tiene acceso a su área Y a su
// sucursal (así los tableros de cada sucursal quedan realmente separados).
// Las tareas personales (Mi Tablero) son 100% privadas de su dueño: ni
// siquiera Gerencia puede verlas, así se mantiene la misma privacidad que
// tenía el tablero personal antes de reusar la tabla de tareas normal.
async function canAccessTask(user, task) {
  if (task.is_personal) return task.owner_id === user.id;
  if (roles.isAdmin(user.role) || roles.isOpsUnrestricted(user.role)) return true;
  return (await canAccessArea(user, task.area_id)) && (await canAccessSucursal(user, task.sucursal_id));
}

// Área y Sucursal "placeholder" ocultas donde se guardan las tareas
// personales (ver ensurePersonalPlaceholder en schema.js). Se cachean en
// memoria: no cambian mientras el proceso está corriendo.
const PERSONAL_PLACEHOLDER_NAME = '— Personal (uso interno) —';
let personalPlaceholderCache = null;
async function getPersonalPlaceholderIds() {
  if (personalPlaceholderCache) return personalPlaceholderCache;
  const area = await db.get('SELECT id FROM areas WHERE name = ?', [PERSONAL_PLACEHOLDER_NAME]);
  const sucursal = await db.get('SELECT id FROM sucursales WHERE name = ?', [PERSONAL_PLACEHOLDER_NAME]);
  personalPlaceholderCache = { areaId: area ? area.id : null, sucursalId: sucursal ? sucursal.id : null };
  return personalPlaceholderCache;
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

// ---------------------------------------------------------------------
// Tareas recurrentes: calcula la próxima fecha de vencimiento a partir de
// la fecha actual y la regla (diaria/semanal/mensual/anual). Todo en UTC
// para no depender de la zona horaria del servidor.
// ---------------------------------------------------------------------
function parseDateUTC(str) {
  const d = new Date(`${str}T00:00:00Z`);
  return isNaN(d) ? null : d;
}
function toDateStr(d) {
  return d.toISOString().slice(0, 10);
}
function computeNextDueDate(currentDueDate, freq, weekdaysCsv) {
  const d = parseDateUTC(currentDueDate);
  if (!d) return null;
  if (freq === 'diaria') {
    d.setUTCDate(d.getUTCDate() + 1);
    return toDateStr(d);
  }
  if (freq === 'semanal') {
    let days = (weekdaysCsv || '').split(',').map((n) => Number(n)).filter((n) => !Number.isNaN(n));
    if (days.length === 0) days = [d.getUTCDay()];
    for (let add = 1; add <= 7; add++) {
      const candidate = new Date(d);
      candidate.setUTCDate(candidate.getUTCDate() + add);
      if (days.includes(candidate.getUTCDay())) return toDateStr(candidate);
    }
    return null;
  }
  if (freq === 'mensual') {
    const day = d.getUTCDate();
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    const lastDayNextMonth = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(day, lastDayNextMonth));
    return toDateStr(next);
  }
  if (freq === 'anual') {
    const next = new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), 1));
    const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(d.getUTCDate(), lastDay));
    return toDateStr(next);
  }
  return null;
}

// Si la tarea completada (o su tarea raíz) tiene una regla de recurrencia
// vigente, crea la próxima ocurrencia (con los mismos asignados) sin que
// nadie tenga que hacerlo a mano.
async function maybeSpawnRecurrence(task) {
  if (!task.due_date) return;
  const root = task.recurrence_root_id
    ? await db.get('SELECT * FROM tasks WHERE id = ?', [task.recurrence_root_id])
    : task;
  if (!root || !root.recurrence_freq || !root.recurrence_until) return;

  const nextDate = computeNextDueDate(task.due_date, root.recurrence_freq, root.recurrence_weekdays);
  if (!nextDate || nextDate > root.recurrence_until) return;

  const dup = await db.get(
    `SELECT id FROM tasks WHERE (recurrence_root_id = ? OR id = ?) AND due_date = ? AND id != ?`,
    [root.id, root.id, nextDate, task.id]
  );
  if (dup) return;

  const result = await db.run(
    `INSERT INTO tasks (area_id, sucursal_id, title, description, due_date, priority, shift, created_by,
       recurrence_freq, recurrence_weekdays, recurrence_until, recurrence_root_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      task.area_id, task.sucursal_id, task.title, task.description, nextDate, task.priority, task.shift,
      task.created_by, root.recurrence_freq, root.recurrence_weekdays, root.recurrence_until, root.id,
    ]
  );
  const newId = result.lastInsertRowid;
  const assignees = await db.all('SELECT user_id FROM task_assignees WHERE task_id = ?', [task.id]);
  for (const a of assignees) {
    await db.run('INSERT INTO task_assignees (task_id, user_id) VALUES (?, ?)', [newId, a.user_id]);
  }
}

// Ronda 5, sección 15 (rendimiento): esta función hacía 4 queries POR
// TAREA (asignados, subtareas, cantidad de fotos, cantidad de
// comentarios) en un loop secuencial — con N tareas en el tablero, 4N
// queries cada vez que se abría un área/sucursal. Es la causa más
// probable de la lentitud reportada en Operaciones/Mi Tablero (listados
// que antes podían tardar segundos con pocas decenas de tareas). Se
// reemplaza por 4 queries en total (con WHERE task_id IN (...) y GROUP BY
// donde corresponde), agrupadas en JS — mismo resultado por tarea, sin
// importar cuántas tareas tenga el listado.
async function attachExtras(tasks) {
  if (tasks.length === 0) return tasks;
  const ids = tasks.map((t) => t.id);
  const placeholders = ids.map(() => '?').join(',');
  const [assigneeRows, subtaskRows, imgRows, cmRows] = await Promise.all([
    db.all(
      `SELECT ta.task_id AS task_id, u.id AS id, u.name AS name
       FROM task_assignees ta JOIN users u ON u.id = ta.user_id
       WHERE ta.task_id IN (${placeholders}) ORDER BY u.name`,
      ids
    ),
    db.all(`SELECT task_id, completed FROM subtasks WHERE task_id IN (${placeholders})`, ids),
    db.all(`SELECT task_id, COUNT(*) AS c FROM task_images WHERE task_id IN (${placeholders}) GROUP BY task_id`, ids),
    db.all(`SELECT task_id, COUNT(*) AS c FROM task_comments WHERE task_id IN (${placeholders}) GROUP BY task_id`, ids),
  ]);

  const groupByTask = (rows) => {
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.task_id)) map.set(r.task_id, []);
      map.get(r.task_id).push(r);
    }
    return map;
  };
  const assigneesByTask = groupByTask(assigneeRows);
  const subtasksByTask = groupByTask(subtaskRows);
  const imgByTask = new Map(imgRows.map((r) => [r.task_id, Number(r.c)]));
  const cmByTask = new Map(cmRows.map((r) => [r.task_id, Number(r.c)]));

  for (const t of tasks) {
    t.assignees = (assigneesByTask.get(t.id) || []).map((r) => ({ id: r.id, name: r.name }));
    const subtasks = subtasksByTask.get(t.id) || [];
    t.subtask_total = subtasks.length;
    t.subtask_done = subtasks.filter((s) => s.completed).length;
    t.progress = computeProgress(t.status, subtasks);
    t.image_count = imgByTask.get(t.id) || 0;
    t.comment_count = cmByTask.get(t.id) || 0;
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

function validateRecurrence({ recurrence_freq, due_date, recurrence_until }) {
  if (!recurrence_freq) return null;
  if (!RECURRENCE_FREQS.includes(recurrence_freq)) return 'Frecuencia de repetición inválida';
  if (!due_date) return 'Una tarea recurrente necesita una fecha límite inicial';
  if (!recurrence_until) return 'Una tarea recurrente necesita fecha de fin ("hasta")';
  if (recurrence_until < due_date) return 'La fecha de fin no puede ser anterior a la fecha límite';
  return null;
}

function register(router) {
  // ---------------------------------------------------------------------
  // Tareas
  // ---------------------------------------------------------------------
  router.get('/api/tasks', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { area_id, sucursal_id, status, priority, shift, assignee_id, assigned_to_me, personal, objective_id } = req.query;

    const clauses = [];
    const params = [];

    if (personal === '1') {
      // Mi Tablero: solo mis propias tareas personales, sin importar área/sucursal.
      clauses.push('t.is_personal = 1');
      clauses.push('t.owner_id = ?');
      params.push(user.id);
    } else if (assigned_to_me === '1') {
      clauses.push('t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?)');
      params.push(user.id);
      clauses.push('t.is_personal = 0');
    } else {
      clauses.push('t.is_personal = 0');
      if (!roles.isAdmin(user.role) && !roles.isOpsUnrestricted(user.role)) {
        const allowedAreas = await userAreaIds(user.id);
        const allowedSucursales = await userSucursalIds(user.id);
        if (allowedAreas.length === 0 || allowedSucursales.length === 0) { res.json([]); return; }
        clauses.push(`t.area_id IN (${allowedAreas.map(() => '?').join(',')})`);
        params.push(...allowedAreas);
        clauses.push(`t.sucursal_id IN (${allowedSucursales.map(() => '?').join(',')})`);
        params.push(...allowedSucursales);
      }
      if (area_id) { clauses.push('t.area_id = ?'); params.push(area_id); }
      if (sucursal_id) { clauses.push('t.sucursal_id = ?'); params.push(sucursal_id); }
      if (objective_id) { clauses.push('t.objective_id = ?'); params.push(objective_id); }
      // Staff de Operaciones: solo sus propias tareas asignadas, nunca las
      // de otras personas (ni siquiera dentro de su misma área/sucursal).
      if (roles.isStaffRole(user.role)) {
        clauses.push('t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?)');
        params.push(user.id);
      }
    }
    if (status) { clauses.push('t.status = ?'); params.push(status); }
    if (priority) { clauses.push('t.priority = ?'); params.push(priority); }
    if (shift) { clauses.push('t.shift = ?'); params.push(shift); }
    if (assignee_id) {
      clauses.push('t.id IN (SELECT task_id FROM task_assignees WHERE user_id = ?)');
      params.push(assignee_id);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const tasks = await db.all(
      `SELECT t.*, a.name AS area_name, s.name AS sucursal_name, cu.name AS creator_name, po.title AS objective_title
       FROM tasks t
       LEFT JOIN areas a ON a.id = t.area_id
       LEFT JOIN sucursales s ON s.id = t.sucursal_id
       LEFT JOIN users cu ON cu.id = t.created_by
       LEFT JOIN personal_objectives po ON po.id = t.objective_id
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
      `SELECT t.*, a.name AS area_name, s.name AS sucursal_name, cu.name AS creator_name, cu.role AS creator_role,
              po.title AS objective_title
       FROM tasks t LEFT JOIN areas a ON a.id = t.area_id LEFT JOIN sucursales s ON s.id = t.sucursal_id
       LEFT JOIN users cu ON cu.id = t.created_by
       LEFT JOIN personal_objectives po ON po.id = t.objective_id
       WHERE t.id = ?`,
      [req.params.id]
    );
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessTask(user, task))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    if (roles.isStaffRole(user.role) && !task.is_personal && !(await isAssignee(task.id, user.id))) {
      res.json({ error: 'No tenés acceso a esta tarea' }, 403); return;
    }

    task.assignees = await db.all(
      `SELECT u.id, u.name FROM users u JOIN task_assignees ta ON ta.user_id = u.id WHERE ta.task_id = ? ORDER BY u.name`,
      [task.id]
    );
    task.subtasks = await db.all(
      `SELECT st.*, u.name AS assigned_to_name FROM subtasks st
       LEFT JOIN users u ON u.id = st.assigned_to
       WHERE st.task_id = ? ORDER BY st.position, st.id`,
      [task.id]
    );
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
    const user = requireAuth(req, res);
    if (!user) return;
    const {
      area_id, sucursal_id, title, description, source, due_date, priority, shift, assignee_ids,
      recurrence_freq, recurrence_weekdays, recurrence_until, is_personal, objective_id,
    } = req.body || {};
    // Mi Tablero (is_personal) y las tareas de Operaciones tienen distintos
    // roles habilitados para crearlas (Gerente de Mantenimiento puede tener
    // Mi Tablero pero no crea tareas de Operaciones).
    const allowedRoles = is_personal ? roles.PERSONAL_TASK_ROLES : roles.OPS_MANAGE_ROLES;
    if (!allowedRoles.includes(user.role)) { res.json({ error: 'No tenés permiso para crear esta tarea' }, 403); return; }
    if (!title || !title.trim()) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    if (priority && !PRIORITIES.includes(priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
    if (shift && !SHIFTS.includes(shift)) { res.json({ error: 'Turno inválido' }, 400); return; }
    const recError = validateRecurrence({ recurrence_freq, due_date, recurrence_until });
    if (recError) { res.json({ error: recError }, 400); return; }

    let finalAreaId = area_id;
    let finalSucursalId = sucursal_id || null;
    let ownerId = null;
    if (is_personal) {
      // Mi Tablero: tarea 100% privada del que la crea, en el área
      // "placeholder" reservada (no participa de ningún tablero
      // compartido). La sucursal sí es un dato real, elegible por la
      // persona (para saber de qué sucursal es su tarea personal).
      const placeholder = await getPersonalPlaceholderIds();
      finalAreaId = placeholder.areaId;
      ownerId = user.id;
      if (finalSucursalId && !(await canAccessSucursal(user, finalSucursalId))) {
        res.json({ error: 'No podés elegir una sucursal fuera de tu acceso' }, 403); return;
      }
    } else {
      if (!area_id) { res.json({ error: 'El área es obligatoria' }, 400); return; }
      if (!(await canAccessArea(user, area_id))) { res.json({ error: 'No podés crear tareas fuera de tu área' }, 403); return; }
      if (finalSucursalId && !(await canAccessSucursal(user, finalSucursalId))) { res.json({ error: 'No podés crear tareas fuera de tu sucursal' }, 403); return; }
      if (user.role === 'supervisor' && (await findRestrictedAssignee(assignee_ids))) {
        res.json({ error: 'Un Supervisor no puede asignar tareas a Gerencia ni al Administrador' }, 403); return;
      }
    }

    // Sección 14: una tarea puede nacer vinculada a un objetivo individual
    // (creada desde su detalle). Quien crea la tarea debe poder gestionar
    // ese objetivo (Admin/Directora de Operaciones, o quien lo asignó), y
    // solo puede asignarla a gente que YA esté asignada al objetivo — así
    // nunca se "escapa" del alcance autorizado del objetivo.
    let finalObjectiveId = null;
    if (!is_personal && objective_id) {
      const objective = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [objective_id]);
      if (!objective) { res.json({ error: 'Objetivo no encontrado' }, 400); return; }
      const canManageObjective = roles.isAdmin(user.role) || objective.assigned_by === user.id;
      if (!canManageObjective) { res.json({ error: 'No tenés permiso para crear tareas en este objetivo' }, 403); return; }
      if (assignee_ids && assignee_ids.length > 0) {
        const objAssignees = await db.all('SELECT user_id FROM personal_objective_assignees WHERE objective_id = ?', [objective_id]);
        const allowedIds = new Set(objAssignees.map((r) => r.user_id));
        const hasInvalid = assignee_ids.map(Number).some((id) => !allowedIds.has(id));
        if (hasInvalid) { res.json({ error: 'Solo podés asignar la tarea a alguien ya asignado al objetivo' }, 400); return; }
      }
      finalObjectiveId = objective.id;
    }

    const result = await db.run(
      `INSERT INTO tasks (area_id, sucursal_id, title, description, source, due_date, priority, shift, created_by,
         recurrence_freq, recurrence_weekdays, recurrence_until, is_personal, owner_id, objective_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        finalAreaId, finalSucursalId, title.trim(), description || null, source || null, due_date || null, priority || 'media',
        shift || null, user.id,
        recurrence_freq || null, (recurrence_weekdays || []).join(',') || null, recurrence_until || null,
        is_personal ? 1 : 0, ownerId, finalObjectiveId,
      ]
    );
    const taskId = result.lastInsertRowid;
    if (!is_personal) await setAssignees(taskId, assignee_ids);
    res.json({ id: taskId });
  });

  router.patch('/api/tasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const id = req.params.id;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }

    if (roles.isStaffRole(user.role)) {
      // Staff (asignado): solo puede cambiar el estado general de SU tarea.
      if (!(await isAssignee(id, user.id))) { res.json({ error: 'Solo podés modificar tareas asignadas a vos' }, 403); return; }
      const keys = Object.keys(req.body || {});
      if (keys.some((k) => k !== 'status')) { res.json({ error: 'Solo podés cambiar el estado de la tarea' }, 403); return; }
      const { status } = req.body;
      if (!status) { res.json({ error: 'Falta el estado' }, 400); return; }
      const completedAt = status === 'completada' ? new Date().toISOString() : null;
      await db.run('UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?', [status, completedAt, id]);
      if (status === 'completada') {
        const fresh = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
        await maybeSpawnRecurrence(fresh);
      }
      res.json({ ok: true });
      return;
    }

    // Resto de roles con acceso a Mantenimiento/Operaciones (no-staff).
    if (!(await canAccessTask(user, task))) { res.json({ error: 'No podés modificar tareas fuera de tu área o sucursal' }, 403); return; }

    // Sección 11 (ronda 6): el CONTROL de progreso (el botón que cicla el
    // estado) es exclusivo de quien está asignado a la tarea — para
    // cualquier rol, gerencial o no, y sin pasar por la restricción de
    // "solo quien creó la tarea puede modificarla" de más abajo (esa es
    // para EDICIONES completas — sección 6/20 — no para este control
    // puntual). Se detecta porque este control manda ÚNICAMENTE {status} en
    // el PATCH; el formulario "Editar" completo (que también puede tocar el
    // estado, junto con el resto de los campos) es un permiso de gestión ya
    // definido aparte y sigue las reglas de siempre.
    const bodyKeys = Object.keys(req.body || {});
    const isPureProgressControl = bodyKeys.length === 1 && bodyKeys[0] === 'status';
    if (isPureProgressControl) {
      if (!(await isAssignee(id, user.id))) {
        res.json({ error: 'Solo la persona asignada a esta tarea puede cambiar su progreso' }, 403); return;
      }
    } else if (!task.is_personal && task.created_by && !roles.isAdmin(user.role) && task.created_by !== user.id) {
      // Sección 6 (ronda 4) + sección 20 (ronda 6): una tarea creada por
      // otra persona solo la puede modificar quien la creó (Admin
      // General/Directora de Operaciones conservan su acceso sin
      // restricción, igual que en el resto del sistema). Antes esto solo
      // protegía las tareas creadas por Gerencia/Admin de un Supervisor;
      // ahora un Supervisor NUNCA puede modificar la tarea PRINCIPAL de
      // nadie más (recibir una tarea asignada no es lo mismo que haberla
      // creado) — sigue pudiendo agregar subtareas/comentarios/fotos y
      // delegar, que son acciones aparte y no pasan por acá. No alcanza con
      // ocultar el botón "Editar" en el frontend: se valida acá también,
      // contra cualquier PATCH armado a mano.
      if (user.role === 'supervisor') {
        res.json({ error: 'Solo quien creó esta tarea puede modificarla' }, 403); return;
      }
      const creator = await db.get('SELECT role FROM users WHERE id = ?', [task.created_by]);
      if (creator && roles.OPS_SUPERVISOR_RESTRICTED_ROLES.includes(creator.role)) {
        res.json({ error: 'Solo quien creó esta tarea puede modificarla' }, 403); return;
      }
    }

    const {
      title, description, source, due_date, status, area_id, sucursal_id, priority, shift, assignee_ids,
      recurrence_freq, recurrence_weekdays, recurrence_until,
    } = req.body || {};
    // Las tareas personales nunca cambian de área (vive en la placeholder
    // reservada), así que ese chequeo no aplica para ellas. La sucursal sí
    // es editable en una tarea personal (es un dato real, no placeholder).
    if (!task.is_personal && area_id !== undefined && !(await canAccessArea(user, area_id))) {
      res.json({ error: 'No podés mover la tarea a esa área' }, 403); return;
    }
    if (sucursal_id !== undefined && sucursal_id !== null && !(await canAccessSucursal(user, sucursal_id))) {
      res.json({ error: 'No podés mover la tarea a esa sucursal' }, 403); return;
    }
    if (priority !== undefined && priority !== null && !PRIORITIES.includes(priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
    if (shift !== undefined && shift !== null && !SHIFTS.includes(shift)) { res.json({ error: 'Turno inválido' }, 400); return; }
    if (!task.is_personal && user.role === 'supervisor' && assignee_ids !== undefined && (await findRestrictedAssignee(assignee_ids))) {
      res.json({ error: 'Un Supervisor no puede asignar tareas a Gerencia ni al Administrador' }, 403); return;
    }
    if (recurrence_freq !== undefined) {
      const recError = validateRecurrence({
        recurrence_freq,
        due_date: due_date !== undefined ? due_date : task.due_date,
        recurrence_until: recurrence_until !== undefined ? recurrence_until : task.recurrence_until,
      });
      if (recError) { res.json({ error: recError }, 400); return; }
    }

    const fields = [];
    const params = [];
    if (title !== undefined) { fields.push('title = ?'); params.push(title); }
    if (description !== undefined) { fields.push('description = ?'); params.push(description); }
    if (source !== undefined) { fields.push('source = ?'); params.push(source || null); }
    if (due_date !== undefined) { fields.push('due_date = ?'); params.push(due_date); }
    if (!task.is_personal && area_id !== undefined) { fields.push('area_id = ?'); params.push(area_id); }
    if (sucursal_id !== undefined) { fields.push('sucursal_id = ?'); params.push(sucursal_id); }
    if (priority !== undefined) { fields.push('priority = ?'); params.push(priority); }
    if (shift !== undefined) { fields.push('shift = ?'); params.push(shift); }
    if (recurrence_freq !== undefined) { fields.push('recurrence_freq = ?'); params.push(recurrence_freq || null); }
    if (recurrence_weekdays !== undefined) { fields.push('recurrence_weekdays = ?'); params.push((recurrence_weekdays || []).join(',') || null); }
    if (recurrence_until !== undefined) { fields.push('recurrence_until = ?'); params.push(recurrence_until || null); }
    if (status !== undefined) {
      fields.push('status = ?'); params.push(status);
      fields.push('completed_at = ?'); params.push(status === 'completada' ? new Date().toISOString() : null);
    }
    if (fields.length > 0) {
      params.push(id);
      await db.run(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, params);
    }
    if (assignee_ids !== undefined) await setAssignees(id, assignee_ids);
    if (status === 'completada') {
      const fresh = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
      await maybeSpawnRecurrence(fresh);
    }
    res.json({ ok: true });
  });

  router.delete('/api/tasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (roles.isStaffRole(user.role)) { res.json({ error: 'No tenés permiso para borrar tareas' }, 403); return; }
    const id = req.params.id;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessTask(user, task))) { res.json({ error: 'No podés borrar tareas fuera de tu área o sucursal' }, 403); return; }
    // Sección 20.1 (ronda 6): un Supervisor nunca puede eliminar una tarea
    // PRINCIPAL que no creó él mismo (antes solo se protegían las creadas
    // por Gerencia/Admin; ahora aplica a cualquier tarea principal ajena,
    // haya sido creada por quien sea — recibirla asignada no alcanza).
    if (user.role === 'supervisor' && task.created_by && task.created_by !== user.id) {
      res.json({ error: 'No podés eliminar una tarea principal que no creaste vos' }, 403); return;
    }
    await db.run('DELETE FROM tasks WHERE id = ?', [id]);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------
  // Subtareas — crear/borrar: roles con acceso a la tarea (no Staff). Marcar
  // completada: también el/los asignados a la tarea (es su checklist de trabajo).
  // ---------------------------------------------------------------------
  router.post('/api/tasks/:id/subtasks', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (roles.isStaffRole(user.role)) { res.json({ error: 'No tenés permiso para agregar subtareas' }, 403); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessTask(user, task))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    const { title, assigned_to } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'Falta el texto de la subtarea' }, 400); return; }
    // Sección 10: delegación opcional a un Staff de Operaciones propio al
    // crear la subtarea (si no se delega, queda sin responsable propio y el
    // control de progreso es de quien esté asignado a la tarea principal).
    const delegateError = await validateSubtaskDelegate(user, assigned_to, task);
    if (delegateError) { res.json({ error: delegateError }, 400); return; }
    const countRow = await db.get('SELECT COUNT(*) AS c FROM subtasks WHERE task_id = ?', [task.id]);
    const result = await db.run(
      'INSERT INTO subtasks (task_id, title, position, created_by, assigned_to) VALUES (?, ?, ?, ?, ?)',
      [task.id, title.trim(), Number(countRow.c), user.id, assigned_to || null]
    );
    res.json({ id: result.lastInsertRowid });
  });

  router.patch('/api/subtasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const sub = await db.get('SELECT * FROM subtasks WHERE id = ?', [req.params.id]);
    if (!sub) { res.json({ error: 'Subtarea no encontrada' }, 404); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [sub.task_id]);
    const { completed, title, assigned_to } = req.body || {};

    // Sección 11: el control de progreso de la subtarea (el checkbox) es de
    // su propio responsable delegado si tiene uno (subtask.assigned_to); si
    // no, del/los asignado/s de la tarea principal — nunca de un gerente
    // "de paso" que solo tiene acceso administrativo a la tarea, sea o no Staff.
    if (completed !== undefined) {
      const allowed = sub.assigned_to ? sub.assigned_to === user.id : await isAssignee(task.id, user.id);
      if (!allowed) { res.json({ error: 'Solo el responsable de esta subtarea puede cambiar su progreso' }, 403); return; }
    }

    // Renombrar o redelegar: acciones de gestión, no del control de
    // progreso — siguen siendo de los roles con acceso administrativo a la
    // tarea (no Staff), igual que crear/borrar subtareas.
    if (title !== undefined || assigned_to !== undefined) {
      if (roles.isStaffRole(user.role)) { res.json({ error: 'No tenés permiso para modificar esta subtarea' }, 403); return; }
      if (!(await canAccessTask(user, task))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
      if (assigned_to !== undefined) {
        const delegateError = await validateSubtaskDelegate(user, assigned_to, task);
        if (delegateError) { res.json({ error: delegateError }, 400); return; }
      }
    }

    const fields = [];
    const params = [];
    if (completed !== undefined) { fields.push('completed = ?'); params.push(completed ? 1 : 0); }
    if (title !== undefined) { fields.push('title = ?'); params.push(title); }
    if (assigned_to !== undefined) { fields.push('assigned_to = ?'); params.push(assigned_to || null); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(sub.id);
    await db.run(`UPDATE subtasks SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/subtasks/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (roles.isStaffRole(user.role)) { res.json({ error: 'No tenés permiso para borrar subtareas' }, 403); return; }
    const sub = await db.get('SELECT * FROM subtasks WHERE id = ?', [req.params.id]);
    if (!sub) { res.json({ error: 'Subtarea no encontrada' }, 404); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [sub.task_id]);
    if (!(await canAccessTask(user, task))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    // Sección 20.3: un Supervisor solo puede borrar las subtareas que él
    // mismo creó — no alcanza con tener acceso a la tarea principal (y
    // mucho menos con tenerla asignada). El resto de los roles con acceso
    // administrativo a la tarea conserva el permiso que ya tenía (no es
    // algo que esta ronda haya pedido restringir para ellos).
    if (user.role === 'supervisor' && sub.created_by && sub.created_by !== user.id) {
      res.json({ error: 'Solo podés borrar las subtareas que vos mismo creaste' }, 403); return;
    }
    await db.run('DELETE FROM subtasks WHERE id = ?', [sub.id]);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------
  // Fotos — solo los roles con acceso administrativo a la tarea las suben o
  // borran (no Staff). Se guardan comprimidas (el navegador las reduce antes
  // de mandarlas) como base64.
  // ---------------------------------------------------------------------
  router.post('/api/tasks/:id/images', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (roles.isStaffRole(user.role)) { res.json({ error: 'No tenés permiso para subir fotos' }, 403); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }
    if (!(await canAccessTask(user, task))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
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
    const user = requireAuth(req, res);
    if (!user) return;
    if (roles.isStaffRole(user.role)) { res.json({ error: 'No tenés permiso para borrar fotos' }, 403); return; }
    const img = await db.get('SELECT * FROM task_images WHERE id = ?', [req.params.id]);
    if (!img) { res.json({ error: 'Imagen no encontrada' }, 404); return; }
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [img.task_id]);
    if (!(await canAccessTask(user, task))) { res.json({ error: 'No tenés acceso a esta tarea' }, 403); return; }
    await db.run('DELETE FROM task_images WHERE id = ?', [img.id]);
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------
  // Comentarios — roles con acceso administrativo a la tarea (de su área) y
  // asignados a la tarea.
  // ---------------------------------------------------------------------
  router.post('/api/tasks/:id/comments', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const task = await db.get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
    if (!task) { res.json({ error: 'Tarea no encontrada' }, 404); return; }

    if (roles.isStaffRole(user.role)) {
      if (!(await isAssignee(task.id, user.id))) { res.json({ error: 'Solo los asignados pueden comentar' }, 403); return; }
    } else if (!(await canAccessTask(user, task))) {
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
