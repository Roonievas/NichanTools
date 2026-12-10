const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const roles = require('../roles');
const { buildXlsxBuffer } = require('../xlsx-writer');
const audit = require('../audit');
const controlesReports = require('../controles_reports');
const proyReports = require('../proyeccion/reportes');
const invReports = require('../inventario/reportes');

// ---------------------------------------------------------------------
// Reportes: 4 paneles (Tablero de Operaciones, Mi Tablero, Tablero de
// Mantenimiento, Objetivos), cada uno con filtro de rango de fechas +
// checkboxes de estado (Completadas/Pendientes/En curso), exportables a
// Excel con TODOS los campos disponibles del módulo salvo imágenes. La
// vista previa en pantalla (GET /data) y la exportación (GET /export)
// comparten exactamente el mismo filtrado, para que lo que se ve sea lo
// que se descarga.
// ---------------------------------------------------------------------

const STATUS_MAP = {
  // Checkbox del reporte -> valor real de "status" en cada tabla.
  tasks: { completadas: 'completada', pendientes: 'pendiente', en_curso: 'en_progreso' },
  maintenance: { completadas: 'finalizada', pendientes: 'pendiente', en_curso: 'asignada' },
};

// Ronda 17: mismo arreglo que en src/routes/personal_objectives.js --
// substr(created_at, 1, 10) funciona en SQLite (created_at es TEXT ahí)
// pero explota en Postgres (created_at es TIMESTAMP en producción, y
// substr() no admite un TIMESTAMP sin convertirlo antes a texto). Se
// saca el "día" en JS en vez de pedírselo a la base con una función de
// texto, para que no dependa del motor.
function toDayStr(createdAt) {
  if (createdAt instanceof Date) return createdAt.toISOString().slice(0, 10);
  return String(createdAt).slice(0, 10);
}

// Ronda 20, punto 2: mismo criterio que compute4LevelStatus() de
// routes/personal_objectives.js (duplicado a propósito, ver cabecera de ese
// archivo sobre módulos separados) -- los 3 cortes de color son SOLO
// base/buena/destacada; "meta" es de referencia y no corta nada.
function goalLevelStatusLabel(value, base, buena, destacada) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '';
  const v = Number(value);
  const b = base != null ? Number(base) : -Infinity;
  const g = buena != null ? Number(buena) : Infinity;
  const d = destacada != null ? Number(destacada) : Infinity;
  if (v < b) return 'Debajo de la meta base';
  if (v < g) return 'Meta cumplida';
  if (v < d) return 'Meta buena';
  return 'Meta destacada';
}
// Ronda 20, punto 3: formato argentino SOLO para campos marcados como
// monetarios (target_is_money) -- mismo alcance acotado por Rocío que en
// personal_objectives.js.
function fmtGoalNumber(n, isMoney) {
  if (n === null || n === undefined) return '';
  return isMoney ? '$' + Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 }) : n;
}

function parseStatusFilter(req) {
  const raw = req.query.status || '';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

async function userAreaIds(userId) {
  const rows = await db.all('SELECT area_id FROM user_areas WHERE user_id = ?', [userId]);
  return rows.map((r) => r.area_id);
}
async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// Rendimiento: trae en una sola consulta (por bloques de 400 ids) las filas
// hijas de muchos registros y las agrupa por `key`, en vez de una consulta
// por registro. `sqlFor(placeholders)` arma el SELECT.
async function groupByIds(ids, key, sqlFor) {
  const map = new Map();
  for (let i = 0; i < ids.length; i += 400) {
    const part = ids.slice(i, i + 400);
    const ph = part.map(() => '?').join(',');
    const rows = await db.all(sqlFor(ph), part);
    for (const r of rows) {
      if (!map.has(r[key])) map.set(r[key], []);
      map.get(r[key]).push(r);
    }
  }
  return map;
}
async function attachSubtaskCounts(rows) {
  const byTask = await groupByIds(rows.map((t) => t.id), 'task_id', (ph) => `SELECT task_id, completed FROM subtasks WHERE task_id IN (${ph})`);
  for (const t of rows) {
    const subtasks = byTask.get(t.id) || [];
    t.subtask_total = subtasks.length;
    t.subtask_done = subtasks.filter((s) => s.completed).length;
  }
}

// ---------------------------------------------------------------------
// Tablero de Operaciones (tasks, is_personal = 0). Mismo criterio de
// alcance por área/sucursal que ya usa el tablero (routes/tasks.js).
// ---------------------------------------------------------------------
async function fetchOperacionesRows(user, { from, to, statuses }) {
  const clauses = ['t.is_personal = 0'];
  const params = [];
  // Ronda 15, punto 1: alcance de área (isOpsUnrestricted, sin cambios) y
  // alcance de sucursal (isSucursalUnrestricted, nuevo) son dos chequeos
  // independientes — gerente_operaciones sigue sin restricción de área
  // pero ahora SÍ queda acotado a sus sucursales.
  if (!roles.isAdmin(user.role) && !roles.isOpsUnrestricted(user.role)) {
    const allowedAreas = await userAreaIds(user.id);
    if (allowedAreas.length === 0) return [];
    clauses.push(`t.area_id IN (${allowedAreas.map(() => '?').join(',')})`);
    params.push(...allowedAreas);
  }
  if (!roles.isSucursalUnrestricted(user.role)) {
    const allowedSucursales = await userSucursalIds(user.id);
    if (allowedSucursales.length === 0) return [];
    clauses.push(`t.sucursal_id IN (${allowedSucursales.map(() => '?').join(',')})`);
    params.push(...allowedSucursales);
  }
  if (from) { clauses.push('t.created_at >= ?'); params.push(from); }
  if (to) { clauses.push('t.created_at <= ?'); params.push(`${to} 23:59:59`); }
  if (statuses.length > 0) {
    const mapped = statuses.map((s) => STATUS_MAP.tasks[s]).filter(Boolean);
    if (mapped.length > 0) { clauses.push(`t.status IN (${mapped.map(() => '?').join(',')})`); params.push(...mapped); }
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.all(
    `SELECT t.*, a.name AS area_name, s.name AS sucursal_name, cu.name AS creator_name
     FROM tasks t
     LEFT JOIN areas a ON a.id = t.area_id
     LEFT JOIN sucursales s ON s.id = t.sucursal_id
     LEFT JOIN users cu ON cu.id = t.created_by
     ${where} ORDER BY t.created_at DESC`,
    params
  );
  // Rendimiento: antes eran 2 consultas por tarea (asignados y subtareas).
  const assigneesByTask = await groupByIds(rows.map((t) => t.id), 'task_id',
    (ph) => `SELECT ta.task_id, u.name FROM users u JOIN task_assignees ta ON ta.user_id = u.id WHERE ta.task_id IN (${ph}) ORDER BY ta.task_id, ta.user_id`);
  await attachSubtaskCounts(rows);
  for (const t of rows) t.assignee_names = (assigneesByTask.get(t.id) || []).map((a) => a.name).join(', ');
  return rows;
}
function operacionesToSheetRows(rows) {
  const header = ['ID', 'Título', 'Descripción', 'Área', 'Sucursal', 'Prioridad', 'Turno', 'Estado', 'Asignados', 'Creada por', 'Fecha límite', 'Creada', 'Finalizada', 'Subtareas hechas', 'Subtareas total'];
  const body = rows.map((t) => [
    t.id, t.title, t.description || '', t.area_name || '', t.sucursal_name || '', t.priority, t.shift || '',
    t.status, t.assignee_names || '', t.creator_name || '', t.due_date || '', t.created_at || '', t.completed_at || '',
    t.subtask_done, t.subtask_total,
  ]);
  return [header, ...body];
}

// ---------------------------------------------------------------------
// Mi Tablero (tasks, is_personal = 1, owner_id = usuario actual). Es
// privado: cada quien exporta solo lo suyo, sin excepción de rol.
// ---------------------------------------------------------------------
async function fetchMiTableroRows(user, { from, to, statuses }) {
  const clauses = ['t.is_personal = 1', 't.owner_id = ?'];
  const params = [user.id];
  if (from) { clauses.push('t.created_at >= ?'); params.push(from); }
  if (to) { clauses.push('t.created_at <= ?'); params.push(`${to} 23:59:59`); }
  if (statuses.length > 0) {
    const mapped = statuses.map((s) => STATUS_MAP.tasks[s]).filter(Boolean);
    if (mapped.length > 0) { clauses.push(`t.status IN (${mapped.map(() => '?').join(',')})`); params.push(...mapped); }
  }
  const rows = await db.all(
    `SELECT t.*, s.name AS sucursal_name FROM tasks t LEFT JOIN sucursales s ON s.id = t.sucursal_id
     WHERE ${clauses.join(' AND ')} ORDER BY t.created_at DESC`,
    params
  );
  await attachSubtaskCounts(rows);
  return rows;
}
function miTableroToSheetRows(rows) {
  const header = ['ID', 'Título', 'Descripción', 'Sucursal', 'Prioridad', 'Estado', 'Fecha límite', 'Creada', 'Finalizada', 'Subtareas hechas', 'Subtareas total'];
  const body = rows.map((t) => [
    t.id, t.title, t.description || '', t.sucursal_name || '', t.priority, t.status,
    t.due_date || '', t.created_at || '', t.completed_at || '', t.subtask_done, t.subtask_total,
  ]);
  return [header, ...body];
}

// ---------------------------------------------------------------------
// Tablero de Mantenimiento (maintenance_reports). Mismo alcance que
// routes/maintenance.js (Admin/Gte.Mant: todo; Gte.Op/Supervisor: sus
// sucursales; Staff de Mantenimiento: solo lo asignado).
// ---------------------------------------------------------------------
async function fetchMantenimientoRows(user, { from, to, statuses }) {
  const clauses = [];
  const params = [];
  if (user.role === 'staff_mantenimiento') {
    clauses.push('m.assigned_to = ?'); params.push(user.id);
  } else if (roles.isOpsStaff(user.role)) {
    return [];
  } else if (roles.MAINT_SCOPED_VIEW_ROLES.includes(user.role)) {
    const allowed = await userSucursalIds(user.id);
    if (allowed.length === 0) return [];
    clauses.push(`m.sucursal_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
  }
  if (from) { clauses.push('m.created_at >= ?'); params.push(from); }
  if (to) { clauses.push('m.created_at <= ?'); params.push(`${to} 23:59:59`); }
  if (statuses.length > 0) {
    const mapped = statuses.map((s) => STATUS_MAP.maintenance[s]).filter(Boolean);
    if (mapped.length > 0) { clauses.push(`m.status IN (${mapped.map(() => '?').join(',')})`); params.push(...mapped); }
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  // Rendimiento: sin las fotos en base64 (el reporte no las usa y arrastraba
  // megas por fila). Mismas columnas que el listado de Mantenimiento.
  const cols = require('./maintenance').MAINT_LIST_COLUMNS.map((c) => `m.${c}`).join(', ');
  return db.all(
    `SELECT ${cols}, s.name AS sucursal_name, cb.name AS created_by_name, ab.name AS assigned_to_name
     FROM maintenance_reports m
     LEFT JOIN sucursales s ON s.id = m.sucursal_id
     LEFT JOIN users cb ON cb.id = m.created_by
     LEFT JOIN users ab ON ab.id = m.assigned_to
     ${where} ORDER BY m.created_at DESC`,
    params
  );
}
function mantenimientoToSheetRows(rows) {
  const header = [
    'ID', 'Sucursal', 'Área (lugar)', 'Descripción', 'Urgente', 'Peligroso', 'Visible al cliente', 'Impide operar',
    'Prioridad', 'Estado', 'Cargada por', 'Cargada', 'Leída', 'Materiales', 'Fecha programada', 'Fecha límite',
    'Notas de gerencia', 'Asignada a', 'Asignada', 'Notas del Staff', 'Finalizada',
  ];
  const body = rows.map((m) => [
    m.id, m.sucursal_name || '', m.area, m.description, m.urgent ? 'Sí' : 'No', m.dangerous ? 'Sí' : 'No',
    m.visible_to_client ? 'Sí' : 'No', m.blocks_operation ? 'Sí' : 'No', m.priority, m.status,
    m.created_by_name || '', m.created_at || '', m.is_read ? 'Sí' : 'No', m.materials || '', m.scheduled_date || '',
    m.due_date || '', m.manager_notes || '', m.assigned_to_name || '', m.assigned_at || '', m.staff_notes || '', m.completed_at || '',
  ]);
  return [header, ...body];
}

// ---------------------------------------------------------------------
// Objetivos: combina el sistema existente (percap/sub-objetivos +
// evaluaciones de Supervisor) con el nuevo (objetivos individuales +
// evaluaciones de Staff), cada uno en su propia hoja del Excel.
// ---------------------------------------------------------------------
async function fetchObjetivosSheets(user, { from, to, statuses }) {
  const canSeeAll = roles.isAdmin(user.role) || user.role === 'gerente_operaciones'; // Gerencia-tier: sin cambios
  // Ronda 15, punto 1: gerente_operaciones sigue siendo "Gerencia" para
  // estas hojas (evalúa/ve evaluaciones de Supervisores y Staff), pero
  // ahora acotado a sus sucursales — admin_general/directora_operaciones
  // siguen sin restricción.
  const isGerenteOps = user.role === 'gerente_operaciones';
  const gerenteSucursales = isGerenteOps ? await userSucursalIds(user.id) : null;

  // Hoja 1: períodos (percap + sub-objetivos), visibles para todos (como en
  // la pantalla de Objetivos existente).
  const periods = await db.all('SELECT * FROM objectives ORDER BY id DESC');
  const periodRows = [['ID', 'Período', '% Percap objetivo', '% Percap actual', 'Notas']];
  for (const p of periods) periodRows.push([p.id, p.period_label, p.percap_target ?? '', p.percap_actual ?? '', p.notes || '']);

  // Estas dos hojas son los períodos del sistema anterior (ya no se crean
  // períodos nuevos). La tabla no guarda fechas de inicio y fin (solo un texto
  // libre "período"), así que no se pueden filtrar por rango: se muestran todas.
  const subRows = [['ID', 'Período', 'Área', 'Nombre', 'Meta', 'Actual']];
  const subsByPeriod = await groupByIds(periods.map((p) => p.id), 'objective_id',
    (ph) => `SELECT so.*, a.name AS area_name FROM sub_objectives so LEFT JOIN areas a ON a.id = so.area_id WHERE so.objective_id IN (${ph}) ORDER BY so.id`);
  for (const p of periods) {
    for (const sub of (subsByPeriod.get(p.id) || [])) subRows.push([sub.id, p.period_label, sub.area_name || '', sub.name, sub.target || '', sub.actual || '']);
  }

  // Hoja 2: evaluaciones de Supervisor (Ger.Op -> Supervisor).
  let evalRows = [['ID', 'Supervisor', 'Período', 'Puntaje', 'Notas']];
  if (canSeeAll || user.role === 'supervisor') {
    const clauses = [];
    const params = [];
    if (user.role === 'supervisor') { clauses.push('e.supervisor_id = ?'); params.push(user.id); }
    if (isGerenteOps) {
      if (gerenteSucursales.length === 0) {
        clauses.push('1 = 0');
      } else {
        clauses.push(`EXISTS (SELECT 1 FROM user_sucursales us WHERE us.user_id = e.supervisor_id AND us.sucursal_id IN (${gerenteSucursales.map(() => '?').join(',')}))`);
        params.push(...gerenteSucursales);
      }
    }
    if (from) { clauses.push('e.created_at >= ?'); params.push(from); }
    if (to) { clauses.push('e.created_at <= ?'); params.push(`${to} 23:59:59`); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const evals = await db.all(
      `SELECT e.*, u.name AS supervisor_name FROM evaluations e JOIN users u ON u.id = e.supervisor_id ${where} ORDER BY e.id DESC`,
      params
    );
    for (const e of evals) evalRows.push([e.id, e.supervisor_name, e.period_label, e.score, e.notes || '']);
  }

  // Hoja 3: objetivos individuales (nueva lógica jerárquica).
  // Sección 13 (ronda 6): un objetivo puede tener varios asignados — la
  // visibilidad y el nombre que se exporta ya no pueden depender solo de la
  // columna assigned_to (que ahora solo refleja al primero), se resuelven
  // contra la tabla puente personal_objective_assignees.
  const objClauses = [];
  const objParams = [];
  if (!roles.isAdmin(user.role)) {
    if (user.role === 'gerente_operaciones') {
      // Ronda 15, punto 1: antes veía los objetivos de CUALQUIER
      // supervisor/staff (sin restricción de sucursal); ahora solo los de
      // sus propias sucursales — salvo los que él mismo asignó, que sigue
      // viendo siempre (igual que antes).
      if (gerenteSucursales.length === 0) {
        objClauses.push('po.assigned_by = ?');
        objParams.push(user.id);
      } else {
        objClauses.push(`(EXISTS (
          SELECT 1 FROM personal_objective_assignees poa
          JOIN users u ON u.id = poa.user_id
          JOIN user_sucursales us ON us.user_id = u.id
          WHERE poa.objective_id = po.id AND u.role IN ('supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario')
            AND us.sucursal_id IN (${gerenteSucursales.map(() => '?').join(',')})
        ) OR po.assigned_by = ?)`);
        objParams.push(...gerenteSucursales, user.id);
      }
    } else {
      objClauses.push(`(EXISTS (
        SELECT 1 FROM personal_objective_assignees poa WHERE poa.objective_id = po.id AND poa.user_id = ?
      ) OR po.assigned_by = ?)`);
      objParams.push(user.id, user.id);
    }
  }
  // Superposición de rangos: entra todo objetivo que estuvo ACTIVO en algún
  // momento del período pedido (empezó antes del "hasta" y terminó después
  // del "desde"). Antes se exigía que empezara Y terminara dentro del rango,
  // y un objetivo de noviembre a fin de diciembre no salía si el "hasta" era
  // hoy (ni uno que había arrancado en octubre).
  if (to) { objClauses.push('(po.start_date IS NULL OR po.start_date <= ?)'); objParams.push(to); }
  if (from) { objClauses.push('(po.end_date IS NULL OR po.end_date >= ?)'); objParams.push(from); }
  const objWhere = objClauses.length ? `WHERE ${objClauses.join(' AND ')}` : '';
  const objectives = await db.all(
    `SELECT po.*, ub.name AS assigned_by_name
     FROM personal_objectives po
     LEFT JOIN users ub ON ub.id = po.assigned_by
     ${objWhere} ORDER BY po.id DESC`,
    objParams
  );
  // Todo lo que cuelga de estos objetivos se trae agrupado (una consulta por
  // tabla), no una consulta por objetivo. Las fotos de las observaciones no
  // se leen: solo si tienen o no.
  const objIds = objectives.map((o) => o.id);
  const [assigneesByObj, subsByObj, itemsByObj, dvalsByObj, checkinsByObj] = await Promise.all([
    groupByIds(objIds, 'objective_id', (ph) => `SELECT poa.objective_id, u.id AS user_id, u.name FROM personal_objective_assignees poa
       JOIN users u ON u.id = poa.user_id WHERE poa.objective_id IN (${ph}) ORDER BY u.name`),
    groupByIds(objIds, 'objective_id', (ph) => `SELECT objective_id, id, title, completed FROM personal_objective_subtasks WHERE objective_id IN (${ph}) ORDER BY position, id`),
    groupByIds(objIds, 'objective_id', (ph) => `SELECT i.objective_id, i.id, i.text, i.status, i.status_changed_at, u.name AS changed_by_name FROM personal_objective_items i
       LEFT JOIN users u ON u.id = i.status_changed_by WHERE i.objective_id IN (${ph}) ORDER BY i.position, i.id`),
    groupByIds(objIds, 'objective_id', (ph) => `SELECT dv.objective_id, dv.value, dv.value_date, u.name AS created_by_name FROM personal_objective_daily_values dv
       LEFT JOIN users u ON u.id = dv.created_by WHERE dv.objective_id IN (${ph}) ORDER BY dv.value_date DESC`),
    groupByIds(objIds, 'objective_id', (ph) => `SELECT c.objective_id, c.id, c.note, c.value, c.created_at, CASE WHEN c.photo_data_url IS NULL THEN 0 ELSE 1 END AS has_photo, u.name AS created_by_name
       FROM personal_objective_checkins c LEFT JOIN users u ON u.id = c.created_by WHERE c.objective_id IN (${ph}) ORDER BY c.id`),
  ]);
  // Ronda 20, punto 2: se agregan los 4 niveles de meta + (para "Promedio
  // diario") el promedio actual y su estado -- deben verse "en la pantalla
  // de detalle, tablero de Objetivos, Tendencia Y exportación a Excel"
  // (pedido explícito). "Tipo" se suma porque ahora hay 3 tipos posibles.
  const objRows = [['ID', 'Título', 'Descripción', 'Tipo', 'Asignado a', 'Asignado por', 'Fecha inicio', 'Fecha fin', 'Link externo',
    'Subtareas hechas', 'Subtareas total', 'Observaciones/valores diarios cargados', 'Progreso (%)', 'Estado (estimado)',
    'Meta base', 'Meta', 'Meta buena', 'Meta destacada', 'Percap actual (último valor)', 'Estado (meta)']];
  const today = new Date().toISOString().slice(0, 10);
  const OBJ_TYPE_LABEL = { numeric: 'Numérico diario', list: 'Lista', promedio_diario: 'Percap' };
  // Filtro de estado. Sin nada tildado, o con los tres tildados ("todos"),
  // no se filtra. Un objetivo "vencido" (terminó sin llegar al 100%) no está
  // completado ni en curso: entra con "Pendientes". Antes no entraba con
  // ninguna opción y desaparecía apenas se tildaba cualquier estado.
  const ESTADOS_POR_FILTRO = { completadas: ['completado'], pendientes: ['pendiente', 'vencido'], en_curso: ['en_curso'] };
  const pedidos = statuses.filter((st) => ESTADOS_POR_FILTRO[st]);
  const estadosPedidos = pedidos.length > 0 && pedidos.length < 3 ? new Set(pedidos.flatMap((st) => ESTADOS_POR_FILTRO[st])) : null;
  const enRango = (day) => (!from || day >= from) && (!to || day <= to);
  const incluidos = [];
  for (const o of objectives) {
    const assignees = assigneesByObj.get(o.id) || [];
    o.assigned_to_name = assignees.map((a) => a.name).join(', ');
    const subs = subsByObj.get(o.id) || [];
    const totalDays = (() => {
      const a = new Date(`${o.start_date}T00:00:00Z`); const b = new Date(`${o.end_date}T00:00:00Z`);
      return isNaN(a) || isNaN(b) || b < a ? 0 : Math.round((b - a) / 86400000) + 1;
    })();
    // Ronda 20, punto 1: 'promedio_diario' no usa personal_objective_checkins
    // (esa tabla exige nota/foto) -- sus cargas viven en
    // personal_objective_daily_values, una fila por día.
    const dvRows = dvalsByObj.get(o.id) || [];
    const checkinRows = checkinsByObj.get(o.id) || [];
    let daysLoadedCount; let dailyAverage = null;
    if (o.obj_type === 'promedio_diario') {
      // Ronda 23, punto 4.2: el Percap vigente es el ÚLTIMO valor cargado
      // (fecha más reciente), nunca un promedio.
      daysLoadedCount = dvRows.length;
      dailyAverage = dvRows.length > 0 ? Number(dvRows[0].value) : null;
    } else {
      daysLoadedCount = new Set(checkinRows.map((r) => toDayStr(r.created_at))).size;
    }
    const progress = totalDays > 0 ? Math.min(100, Math.round((daysLoadedCount / totalDays) * 100)) : 0;
    // Estado estimado (no hay un campo de estado guardado para objetivos
    // individuales): antes de la fecha de inicio = "pendiente"; después de
    // la fecha de fin = "completado" si llegó a 100%, si no "vencido"; en
    // el medio = "en curso".
    let estado = 'en_curso';
    if (today < o.start_date) estado = 'pendiente';
    else if (today > o.end_date) estado = progress >= 100 ? 'completado' : 'vencido';
    if (estadosPedidos && !estadosPedidos.has(estado)) continue;
    const isMoney = !!o.target_is_money;
    // El estado de meta se calcula sobre el último valor para 'promedio_diario'
    // y sobre el acumulado real para 'numeric' -- en ambos casos, SOLO si hay
    // al menos un nivel base/buena/destacada cargado.
    const hasLevels = o.target_base != null || o.target_buena != null || o.target_destacada != null;
    let estadoMeta = '';
    if (o.obj_type === 'promedio_diario' && dailyAverage !== null) {
      estadoMeta = goalLevelStatusLabel(dailyAverage, o.target_base, o.target_buena, o.target_destacada);
    } else if (o.obj_type === 'numeric' && hasLevels) {
      // Ronda 21: se suman TODAS las cargas del objetivo, igual que en pantalla.
      let acc = 0; for (const r of checkinRows) if (r.value !== null && r.value !== undefined) acc += Number(r.value);
      estadoMeta = goalLevelStatusLabel(acc, o.target_base, o.target_buena, o.target_destacada);
    }
    objRows.push([
      o.id, o.title, o.description || '', OBJ_TYPE_LABEL[o.obj_type] || o.obj_type, o.assigned_to_name || '', o.assigned_by_name || '',
      o.start_date, o.end_date, o.external_link || '',
      subs.filter((sub) => sub.completed).length, subs.length, daysLoadedCount, progress, estado,
      fmtGoalNumber(o.target_base, isMoney), fmtGoalNumber(o.target_value, isMoney),
      fmtGoalNumber(o.target_buena, isMoney), fmtGoalNumber(o.target_destacada, isMoney),
      o.obj_type === 'promedio_diario' ? fmtGoalNumber(dailyAverage !== null ? Math.round(dailyAverage * 100) / 100 : null, isMoney) : '',
      estadoMeta,
    ]);
    incluidos.push({ o, assignees, subs, dvRows, checkinRows, progress, estadoMeta });
  }

  // Hoja "Cargas diarias": cada valor diario de Percap y cada carga u
  // observación de los demás objetivos, dentro del rango pedido.
  const cargas = [];
  for (const { o, dvRows, checkinRows } of incluidos) {
    const tipo = OBJ_TYPE_LABEL[o.obj_type] || o.obj_type;
    for (const d of dvRows) {
      if (enRango(d.value_date)) cargas.push([d.value_date, o.id, o.title, tipo, d.created_by_name || '', Number(d.value), '', '']);
    }
    for (const c of checkinRows) {
      const day = toDayStr(c.created_at);
      if (enRango(day)) cargas.push([day, o.id, o.title, tipo, c.created_by_name || '', c.value === null || c.value === undefined ? '' : Number(c.value), c.note || '', Number(c.has_photo) ? 'Sí' : 'No']);
    }
  }
  cargas.sort((a, b) => String(b[0]).localeCompare(String(a[0])) || b[1] - a[1]);
  const cargasRows = [['Fecha', 'ID objetivo', 'Objetivo', 'Tipo', 'Cargó', 'Valor', 'Nota', 'Foto'], ...cargas];

  // Hoja "Subtareas": los ítems de los objetivos de lista (con su estado y la
  // fecha en que se marcaron) y las subtareas de cualquier objetivo. Las
  // subtareas no guardan cuándo se completaron: esa fecha queda vacía.
  const ITEM_ESTADO = { pendiente: 'Pendiente', hecho: 'Hecho', volvio_a_pasar: 'Volvió a pasar' };
  const subtareasRows = [['ID objetivo', 'Objetivo', 'Tipo de objetivo', 'Asignado a', 'Clase', 'Subtarea', 'Estado', 'Completada el', 'Marcó el estado']];
  for (const { o, subs } of incluidos) {
    const tipo = OBJ_TYPE_LABEL[o.obj_type] || o.obj_type;
    for (const it of (itemsByObj.get(o.id) || [])) {
      subtareasRows.push([o.id, o.title, tipo, o.assigned_to_name || '', 'Ítem de lista', it.text, ITEM_ESTADO[it.status] || it.status,
        it.status === 'hecho' && it.status_changed_at ? toDayStr(it.status_changed_at) : '', it.changed_by_name || '']);
    }
    for (const sub of subs) subtareasRows.push([o.id, o.title, tipo, o.assigned_to_name || '', 'Subtarea', sub.title, sub.completed ? 'Hecha' : 'Pendiente', '', '']);
  }

  // Hoja "Tendencia": resumen por persona asignada. Un objetivo con varios
  // asignados cuenta para cada uno.
  const NIVELES = ['Debajo de la meta base', 'Meta cumplida', 'Meta buena', 'Meta destacada'];
  const porPersona = new Map();
  for (const { assignees, progress, estadoMeta } of incluidos) {
    for (const a of assignees) {
      if (!porPersona.has(a.user_id)) porPersona.set(a.user_id, { name: a.name, n: 0, suma: 0, niveles: [0, 0, 0, 0], sin: 0 });
      const pp = porPersona.get(a.user_id);
      pp.n += 1; pp.suma += progress;
      const k = NIVELES.indexOf(estadoMeta);
      if (k >= 0) pp.niveles[k] += 1; else pp.sin += 1;
    }
  }
  const tendenciaRows = [['Persona', 'Objetivos', 'Avance promedio (%)', ...NIVELES, 'Sin estado de meta'],
    ...[...porPersona.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')).map((pp) => [pp.name, pp.n, Math.round(pp.suma / pp.n), ...pp.niveles, pp.sin])];

  // Mensaje cuando no hay objetivos: dice el rango que se pidió.
  const dm = (d) => { const [y, m, dd] = d.split('-'); return from && to && from.slice(0, 4) !== to.slice(0, 4) ? `${dd}/${m}/${y}` : `${dd}/${m}`; };
  const sinObjetivos = from && to ? `No hay objetivos activos entre el ${dm(from)} y el ${dm(to)}.`
    : from ? `No hay objetivos activos desde el ${dm(from)}.`
      : to ? `No hay objetivos activos hasta el ${dm(to)}.` : 'No hay objetivos cargados.';
  const enPeriodo = from || to ? ' en ese período' : '';

  // Hoja 4: evaluaciones de Staff (Supervisor -> Staff de Operaciones).
  let staffEvalRows = [['ID', 'Staff', 'Evaluado por', 'Período', 'Puntaje', 'Notas']];
  if (canSeeAll || user.role === 'supervisor' || roles.isOpsStaff(user.role)) {
    const clauses = [];
    const params = [];
    if (user.role === 'supervisor') { clauses.push('se.evaluated_by = ?'); params.push(user.id); }
    if (roles.isOpsStaff(user.role)) { clauses.push('se.staff_id = ?'); params.push(user.id); }
    if (isGerenteOps) {
      if (gerenteSucursales.length === 0) {
        clauses.push('1 = 0');
      } else {
        clauses.push(`EXISTS (SELECT 1 FROM user_sucursales us WHERE us.user_id = se.staff_id AND us.sucursal_id IN (${gerenteSucursales.map(() => '?').join(',')}))`);
        params.push(...gerenteSucursales);
      }
    }
    if (from) { clauses.push('se.created_at >= ?'); params.push(from); }
    if (to) { clauses.push('se.created_at <= ?'); params.push(`${to} 23:59:59`); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const evs = await db.all(
      `SELECT se.*, us.name AS staff_name, ub.name AS evaluated_by_name FROM staff_evaluations se
       JOIN users us ON us.id = se.staff_id LEFT JOIN users ub ON ub.id = se.evaluated_by ${where} ORDER BY se.id DESC`,
      params
    );
    for (const e of evs) staffEvalRows.push([e.id, e.staff_name, e.evaluated_by_name || '', e.period_label, e.score, e.notes || '']);
  }

  return [
    { name: 'Objetivos individuales', rows: objRows, empty: sinObjetivos },
    { name: 'Cargas diarias', rows: cargasRows, empty: objRows.length > 1 ? `Esos objetivos no tienen cargas ni observaciones${enPeriodo}.` : sinObjetivos },
    { name: 'Subtareas', rows: subtareasRows, empty: objRows.length > 1 ? 'Esos objetivos no tienen subtareas ni ítems de lista.' : sinObjetivos },
    { name: 'Tendencia', rows: tendenciaRows, empty: sinObjetivos },
    { name: 'Eval. Supervisores', rows: evalRows, empty: `No hay evaluaciones de supervisores cargadas${enPeriodo}.` },
    { name: 'Eval. Staff', rows: staffEvalRows, empty: `No hay evaluaciones de staff cargadas${enPeriodo}.` },
    { name: 'Percap', rows: periodRows, empty: 'No hay períodos de Percap cargados.' },
    { name: 'Sub-objetivos', rows: subRows, empty: 'No hay sub-objetivos cargados.' },
  ];
}

// Ronda 21, punto 4: el acceso a cada reporte se valida acá (no solo
// ocultando la pestaña). Gerente de Mantenimiento ya no ve Operaciones ni
// Objetivos (roles.REPORTS_OPS_ROLES); sí Mi Tablero, Mantenimiento y los
// cuatro Controles. El resto de los roles conserva exactamente el acceso
// que tenía (Operaciones ya excluía a ese rol; Objetivos antes no tenía
// restricción y ahora es REPORTS_OPS_ROLES = la lista de Reportes sin
// Gerente de Mantenimiento).
const MODULES = {
  operaciones: { fetch: fetchOperacionesRows, toSheet: operacionesToSheetRows, sheetName: 'Operaciones', roles: roles.OPS_MANAGE_ROLES.filter((r) => roles.REPORTS_OPS_ROLES.includes(r)) },
  mitablero: { fetch: fetchMiTableroRows, toSheet: miTableroToSheetRows, sheetName: 'MiTablero', roles: roles.PERSONAL_TASK_ROLES },
  mantenimiento: { fetch: fetchMantenimientoRows, toSheet: mantenimientoToSheetRows, sheetName: 'Mantenimiento', roles: null },
  objetivos: { multi: fetchObjetivosSheets, roles: roles.REPORTS_OPS_ROLES },
  // Ronda 21, punto 2.8: los cuatro Controles (mismo alcance que la sección
  // Controles: quien puede verla, con sus sucursales).
  ctl_matafuegos: { multi: controlesReports.matafuegos, roles: roles.CONTROLES_VIEW_ROLES, label: 'Control de matafuegos' },
  ctl_handys: { multi: controlesReports.handys, roles: roles.CONTROLES_VIEW_ROLES, label: 'Control y entrega de handys' },
  ctl_maquinarias: { multi: controlesReports.maquinarias, roles: roles.CONTROLES_VIEW_ROLES, label: 'Control preventivo y correctivo de maquinarias' },
  ctl_luces: { multi: controlesReports.luces, roles: roles.CONTROLES_VIEW_ROLES, label: 'Control de sistemas de luces de emergencia' },
  // Ronda 22, punto 7.3: el reporte de Rutinas (antes "Exportar resumen
  // semanal" dentro de Rutinas) se genera desde acá. Mismo alcance que la
  // sección Rutinas; si no se elige período, toma la semana actual
  // (jueves a miércoles).
  rutinas: {
    multi: async (user, filters) => {
      const r = await require('./rutinas').buildRutinasReport(user, filters);
      if (r.error) return [{ name: 'Rutinas', rows: [['Aviso'], [r.error]] }];
      return r.sheets;
    },
    roles: roles.RUTINAS_MANAGE_INSTANCE_ROLES,
    label: 'Rutinas',
  },
  // Ronda 23, punto 2: los reportes del Ranking salen de la pantalla de
  // Ranking y se muestran acá, en la pestaña "Ranking". Tienen su propia
  // vista (por persona, con el detalle de cada punto) y sus propios datos y
  // exportación (/api/ranking/reportes y /api/ranking/reportes/export, que
  // validan permisos por tipo de ranking y sucursal). Acá solo se habilita
  // la pestaña, con los mismos roles de siempre: Supervisor, Gerente,
  // Admin y Directora. Staff no entra.
  ranking: { custom: true, roles: roles.RANKING_MANAGE_ROLES, label: 'Ranking' },
  // Proyección R2, punto 1: un reporte por área (src/proyeccion/reportes.js).
  // Mismo alcance que la sección Proyección: Dirección y Administración,
  // todos los complejos; Gerente, Supervisor y Proyeccionista, los suyos.
  // El Staff de Operaciones no entra.
  proy_equipos: { multi: proyReports.equipos, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: equipos' },
  proy_trailers: { multi: proyReports.trailers, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: trailers' },
  proy_publicidades: { multi: proyReports.publicidades, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: publicidades' },
  proy_discos: { multi: proyReports.discos, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: trailers por disco' },
  proy_servidores: { multi: proyReports.servidores, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: contenido de servidores' },
  proy_lamparas: { multi: proyReports.lamparas, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: horas de lámparas' },
  proy_limpieza: { multi: proyReports.limpieza, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: limpieza' },
  proy_anomalias: { multi: proyReports.anomalias, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: anomalías' },
  proy_posters: { multi: proyReports.posters, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: pósters y banners' },
  proy_dcp: { multi: proyReports.dcp, roles: roles.PROY_VIEW_ROLES, label: 'Proyección: carga de DCP' },
  // Módulo Inventario: solo los roles con acceso a Inventario (INV_ROLES),
  // cada uno con sus complejos (src/inventario/reportes.js).
  inv_planillas: { multi: invReports.planillas, roles: roles.INV_ROLES, label: 'Inventario: planillas' },
  inv_stock: { multi: invReports.stock, roles: roles.INV_ROLES, label: 'Inventario: stock general' },
  inv_desperdicios: { multi: invReports.desperdicios, roles: roles.INV_ROLES, label: 'Inventario: desperdicios' },
  inv_vencimientos: { multi: invReports.vencimientos, roles: roles.INV_ROLES, label: 'Inventario: vencimientos' },
  inv_notas: { multi: invReports.notas, roles: roles.INV_ROLES, label: 'Inventario: notas' },
  inv_pedidos: { multi: invReports.pedidos, roles: roles.INV_ROLES, label: 'Inventario: pedidos por proveedor y semana' },
  inv_cumplimiento: { multi: invReports.cumplimiento, roles: roles.INV_ROLES, label: 'Inventario: cumplimiento por proveedor' },
  inv_transferencias: { multi: invReports.transferencias, roles: roles.INV_ROLES, label: 'Inventario: transferencias entre planillas' },
  // Novedades: publicaciones del período con alcance, lecturas y comentarios.
  // Quienes publican: Dirección y Administración (todo) y Gerentes (sus
  // complejos). Ver src/novedades.js.
  novedades: { multi: (user, f) => require('../novedades').reporte(user, f), roles: roles.NOV_PUBLICA_ROLES, label: 'Novedades' },
};

function readFilters(req) {
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  return {
    from: date(req.query.from),
    to: date(req.query.to),
    statuses: parseStatusFilter(req),
    sucursal_id: Number(req.query.sucursal_id) || null,
    numero: req.query.numero ? String(req.query.numero).slice(0, 60) : null,
    codigo: req.query.codigo ? String(req.query.codigo).slice(0, 60) : null,
    maquina: req.query.maquina ? String(req.query.maquina).slice(0, 80) : null,
    q: req.query.q ? String(req.query.q).slice(0, 80) : null,
    categoria: req.query.categoria ? String(req.query.categoria).slice(0, 40) : null,
    proveedor: req.query.proveedor ? String(req.query.proveedor).slice(0, 80) : null,
    // Pósters y banners: Todos (vacío) · poster · banner.
    tipo: ['poster', 'banner'].includes(String(req.query.tipo || '')) ? String(req.query.tipo) : null,
  };
}

// Qué reportes puede pedir este rol (para armar las pestañas).
// Proyección R2: el Proyeccionista entra a Reportes solo por los reportes de
// Proyección. A los roles que no tenían Reportes (REPORTS_NAV_ROLES) no se
// les ofrecen los reportes sin lista de roles propia.
function modulesForRole(role) {
  const teniaReportes = roles.REPORTS_NAV_ROLES.includes(role);
  return Object.entries(MODULES).filter(([, m]) => (m.roles ? m.roles.includes(role) : teniaReportes)).map(([k]) => k);
}

function register(router) {
  router.get('/api/reports/modules', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json(modulesForRole(user.role));
  });

  router.get('/api/reports/data', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mod = MODULES[req.query.module];
    if (!mod) { res.json({ error: 'Módulo de reporte inválido' }, 400); return; }
    if (mod.roles && !mod.roles.includes(user.role)) { res.json({ error: 'No tenés acceso a este reporte' }, 403); return; }
    if (mod.custom) { res.json({ error: 'Este reporte se consulta desde su propia sección' }, 400); return; }
    const filters = readFilters(req);
    if (mod.multi) {
      const sheets = await mod.multi(user, filters);
      res.json({ sheets: sheets.map((s) => ({ name: s.name, header: s.rows[0] || [], rows: s.rows.slice(1), empty: s.empty || null })) });
      return;
    }
    const rows = await mod.fetch(user, filters);
    const sheetRows = mod.toSheet(rows);
    res.json({ header: sheetRows[0] || [], rows: sheetRows.slice(1) });
  });

  router.get('/api/reports/export', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const mod = MODULES[req.query.module];
    if (!mod) { res.json({ error: 'Módulo de reporte inválido' }, 400); return; }
    if (mod.roles && !mod.roles.includes(user.role)) { res.json({ error: 'No tenés acceso a este reporte' }, 403); return; }
    if (mod.custom) { res.json({ error: 'Este reporte se exporta desde su propia sección' }, 400); return; }
    const filters = readFilters(req);

    let sheets;
    if (mod.multi) {
      sheets = await mod.multi(user, filters);
    } else {
      const rows = await mod.fetch(user, filters);
      sheets = [{ name: mod.sheetName, rows: mod.toSheet(rows) }];
    }
    const buf = buildXlsxBuffer(sheets);
    await audit.log(req, { action: 'data_export', targetType: 'reporte', detail: `exportó el reporte "${req.query.module}" a Excel` });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="reporte-${req.query.module}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
  });
}

module.exports = { register };
