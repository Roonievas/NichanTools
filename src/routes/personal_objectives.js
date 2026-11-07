const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');
const { validateImageDataUrl } = require('../image-validate');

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
async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}
// Ronda 15, punto 1: ¿el usuario objetivo comparte alguna sucursal con
// gerenteId? (gerente_operaciones ya no ve/asigna fuera de las suyas).
async function sharesSucursalWithGerente(gerenteId, targetUserId) {
  const gerenteSucursales = await userSucursalIds(gerenteId);
  if (gerenteSucursales.length === 0) return false;
  const targetSucursales = await userSucursalIds(targetUserId);
  return targetSucursales.some((s) => gerenteSucursales.includes(s));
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

// Sección 13 (ronda 6): un objetivo puede tener varios usuarios asignados.
// personal_objective_assignees es la fuente de verdad real; la columna
// assigned_to de personal_objectives se sigue completando (con el PRIMER
// asignado) solo por compatibilidad con el resto del sistema que todavía
// la lee directamente (ver migrateObjectiveAssigneesTable en schema.js).
async function objectiveAssigneeIds(objectiveId) {
  const rows = await db.all('SELECT user_id FROM personal_objective_assignees WHERE objective_id = ?', [objectiveId]);
  return rows.map((r) => r.user_id);
}
async function isObjectiveAssignee(objectiveId, userId) {
  const row = await db.get('SELECT 1 FROM personal_objective_assignees WHERE objective_id = ? AND user_id = ?', [objectiveId, userId]);
  return !!row;
}
async function setObjectiveAssignees(objectiveId, userIds) {
  const ids = [...new Set((userIds || []).map(Number).filter((n) => !Number.isNaN(n)))];
  await db.run('DELETE FROM personal_objective_assignees WHERE objective_id = ?', [objectiveId]);
  for (const uid of ids) {
    await db.run('INSERT INTO personal_objective_assignees (objective_id, user_id) VALUES (?, ?)', [objectiveId, uid]);
  }
  // assigned_to: el primero de la lista, solo por compatibilidad hacia atrás.
  await db.run('UPDATE personal_objectives SET assigned_to = ? WHERE id = ?', [ids[0] ?? null, objectiveId]);
  return ids;
}

// A quién puede asignarle un objetivo individual quien hace el pedido
// (Ronda 16, punto 1 — ver el comentario largo en roles.js sobre la
// aclaración de Rocío que prevalece sobre el ejemplo literal del PDF):
// - admin_general: sin restricción, cualquier rol.
// - directora_operaciones: Gerente, Supervisor O Staff de Operaciones
//   (cualquiera de los tres, sin restricción de sucursal — eso no cambió
//   para Directora en ningún lado de la app).
// - gerente_operaciones: Supervisor O Staff de Operaciones, pero SOLO de
//   sus propias sucursales (Ronda 15, punto 1), nunca otro Gerente.
// - supervisor: Staff de Operaciones de su(s) misma(s) área(s) (como ya
//   existía).
// Nunca de abajo para arriba — ningún otro caso vuelve true.
async function canAssignObjectiveTo(assigner, targetUser) {
  if (assigner.role === 'admin_general') return true;
  if (assigner.role === 'directora_operaciones') {
    return ['gerente_operaciones', 'supervisor', 'staff_operaciones'].includes(targetUser.role);
  }
  if (assigner.role === 'gerente_operaciones') {
    if (targetUser.role !== 'supervisor' && targetUser.role !== 'staff_operaciones') return false;
    return sharesSucursalWithGerente(assigner.id, targetUser.id);
  }
  if (assigner.role === 'supervisor') {
    return targetUser.role === 'staff_operaciones' && (await sharesAreaWithSupervisor(assigner.id, targetUser.id));
  }
  return false;
}

// Ronda 16, punto 1: "lo edita/gestiona quien lo asignó, o un rol por
// encima de él en la cascada" — se usa para TODO lo que antes chequeaba
// "isAdmin(user.role) || obj.assigned_by === user.id" (editar, borrar,
// subtareas, imágenes): admin_general sin restricción; si no, hace falta
// ser quien lo asignó, o tener un rol por encima del asignador original en
// la cascada de objetivos (Directora/Gerente/Supervisor).
async function canManageObjective(user, obj) {
  if (user.role === 'admin_general') return true;
  if (obj.assigned_by === user.id) return true;
  if (!obj.assigned_by) return false;
  const assignerRow = await db.get('SELECT role FROM users WHERE id = ?', [obj.assigned_by]);
  return !!assignerRow && roles.isAboveInObjectiveCascade(user.role, assignerRow.role);
}

// Ronda 17, punto 3 ("Edición y eliminación de objetivos"): el pedido achica
// el permiso de EDITAR/ELIMINAR el objetivo en sí (no sus subtareas,
// imágenes ni ítems -- eso sigue con canManageObjective de arriba, sin
// cambios, según "Mantener los permisos y roles actuales para el resto de
// las funcionalidades") a solamente quien lo creó. El pedido no menciona a
// Admin General en ningún momento, pero sacarle el acceso de "superusuario"
// que tiene en TODO el resto de la app (Rutinas, Operaciones, Mantenimiento,
// etc.) sería un cambio de criterio mucho más grande que lo pedido -- se
// documenta como interpretación en el informe, por si no era lo que
// Rocío tenía en mente.
function isObjectiveCreatorOrAdmin(user, obj) {
  return user.role === 'admin_general' || obj.assigned_by === user.id;
}

// Ronda 16, punto 2: semáforo automático. El pedido dice "con los mismos
// criterios que ya se usan en las planillas de percápita y reseñas" pero
// esos criterios no estaban escritos en ningún lado del código (son una
// convención manual de las planillas de Rocío); el propio pedido trae el
// mockup de referencia con la leyenda exacta del semáforo ("🔴 <50% 🟡
// 50-89% 🟢 ≥90%"), así que se adopta esa leyenda literal como el criterio:
// porcentaje = valor / meta, rojo por debajo de 50%, amarillo entre 50% y
// 89%, verde en 90% o más. Documentado también en el informe por si el
// criterio real de las planillas fuera distinto.
function semaphoreColor(value, target) {
  if (value === null || value === undefined) return null;
  const t = Number(target);
  if (!Number.isFinite(t) || t <= 0) return null; // sin meta cargada: no hay semáforo
  const pct = (Number(value) / t) * 100;
  if (pct >= 90) return 'green';
  if (pct >= 50) return 'yellow';
  return 'red';
}

// Estado "vencido sin cumplir" (sección 19): no es un estado guardado en la
// columna "status", se calcula al vuelo comparando la fecha de fin con hoy.
// Se aplica solo si el objetivo todavía no llegó a "finalizado".
function computeDisplayStatus(obj, todayStr) {
  if (obj.status !== 'finalizado' && obj.end_date && obj.end_date < todayStr) return 'sin_cumplir';
  return obj.status || 'pendiente';
}

// Ronda 17: causa real encontrada en vivo del bug "los objetivos no
// aparecen en Objetivos asignados" (pedido punto 3b) -- esta app corre
// contra SQLite en local y contra Postgres en producción (Render), y las
// consultas de este archivo venían usando substr(created_at, 1, 10) para
// sacar el "día" de una fecha guardada en la columna created_at. En SQLite
// esa columna es TEXT y substr() funciona sobre cualquier string sin
// problema -- pero en Postgres esa misma columna es TIMESTAMP, y
// substr() no admite un TIMESTAMP sin convertirlo antes a texto: la
// consulta tira un error de SQL ("function substr(timestamp...) does not
// exist"), lo que hacía explotar TODO el cálculo de progreso de CADA
// objetivo numérico -- nunca se veía en las pruebas locales (SQLite) y
// explotaba siempre en producción (Postgres). Esta función evita el
// problema de raíz: nunca le pide a la base que le saque el "día" de una
// fecha con una función de texto -- lee la fecha tal cual venga (string en
// SQLite, objeto Date en Postgres) y la normaliza acá mismo, en JS, donde
// ambos casos se manejan sin depender de ninguna función específica de un
// motor de base de datos en particular.
function toDayStr(createdAt) {
  if (createdAt instanceof Date) return createdAt.toISOString().slice(0, 10);
  return String(createdAt).slice(0, 10);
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
//
// Ronda 16, punto 3: para el tipo "Lista de ítems" el pedido SÍ trae una
// fórmula explícita ("El avance del objetivo es ítems en 'hecho' ÷ ítems
// totales") — se usa esa, en vez de la de días-con-observación, solo para
// ese tipo.
async function computeObjectiveProgress(objective) {
  if (objective.obj_type === 'list') {
    const items = await db.all('SELECT status FROM personal_objective_items WHERE objective_id = ?', [objective.id]);
    if (items.length === 0) return 0;
    const done = items.filter((i) => i.status === 'hecho').length;
    return Math.min(100, Math.round((done / items.length) * 100));
  }
  if (!objective.start_date || !objective.end_date) return 0;
  const totalDays = daysBetweenInclusive(objective.start_date, objective.end_date);
  if (totalDays <= 0) return 0;
  const checkins = await db.all(
    'SELECT created_at FROM personal_objective_checkins WHERE objective_id = ?',
    [objective.id]
  );
  const distinctDays = new Set(checkins.map((c) => toDayStr(c.created_at)));
  return Math.min(100, Math.round((distinctDays.size / totalDays) * 100));
}

// Ronda 16, punto 2: valor del check-in de HOY (el más reciente cargado
// hoy, si hay más de uno) y su color de semáforo contra la meta. Solo
// tiene sentido para objetivos 'numeric'.
async function computeTodayValue(objective) {
  if (objective.obj_type !== 'numeric') return { today_value: null, semaphore: null };
  const todayStr = new Date().toISOString().slice(0, 10);
  // Ronda 17: se trae todo (nunca son muchas filas por objetivo) y se
  // filtra el día en JS con toDayStr -- ver el comentario largo ahí sobre
  // por qué ya no se usa substr(created_at, ...) en el SQL.
  const rows = await db.all(
    `SELECT value, created_at FROM personal_objective_checkins
     WHERE objective_id = ? AND value IS NOT NULL ORDER BY id DESC`,
    [objective.id]
  );
  const row = rows.find((r) => toDayStr(r.created_at) === todayStr);
  const todayValue = row ? row.value : null;
  return { today_value: todayValue, semaphore: semaphoreColor(todayValue, objective.target_value) };
}

// Ronda 16, punto 2: "el acumulado del período se calcula automáticamente
// a partir de los valores diarios cargados" — suma de todos los "value"
// de check-ins de este objetivo (usado también en la Tendencia, punto 4).
async function computeAccumulatedValue(objective) {
  if (objective.obj_type !== 'numeric') return null;
  const rows = await db.all(
    'SELECT value, created_at FROM personal_objective_checkins WHERE objective_id = ? AND value IS NOT NULL ORDER BY id DESC',
    [objective.id]
  );
  const latestPerDay = new Map();
  for (const r of rows) {
    const day = toDayStr(r.created_at);
    if (!latestPerDay.has(day)) latestPerDay.set(day, Number(r.value));
  }
  let total = 0;
  for (const v of latestPerDay.values()) total += v;
  return total;
}

// Ronda 16, punto 4: "meta progresiva" = el ritmo necesario para llegar a
// la meta del período, evaluado a hoy — target_value repartido linealmente
// entre start_date y end_date. Antes de que arranque el período, la meta
// progresiva es 0 (todavía no se esperaba nada); una vez que termina, es
// el 100% de la meta (ya se debería haber llegado). No hay ninguna
// fórmula de "ritmo" previa en el sistema para adaptar, así que se adopta
// esta lineal simple — se documenta también en el informe.
function computeProgressiveTarget(objective, todayStr) {
  if (objective.obj_type !== 'numeric' || !objective.target_value) return null;
  const totalDays = daysBetweenInclusive(objective.start_date, objective.end_date);
  if (totalDays <= 0) return null;
  if (todayStr < objective.start_date) return 0;
  const elapsedDays = todayStr > objective.end_date
    ? totalDays
    : daysBetweenInclusive(objective.start_date, todayStr);
  return Number(objective.target_value) * (elapsedDays / totalDays);
}

async function attachExtras(obj) {
  obj.subtasks = await db.all('SELECT * FROM personal_objective_subtasks WHERE objective_id = ? ORDER BY position, id', [obj.id]);
  obj.images = await db.all('SELECT * FROM personal_objective_images WHERE objective_id = ? ORDER BY id', [obj.id]);
  obj.checkins = await db.all(
    `SELECT c.*, u.name AS created_by_name FROM personal_objective_checkins c
     LEFT JOIN users u ON u.id = c.created_by WHERE c.objective_id = ? ORDER BY c.created_at DESC, c.id DESC`,
    [obj.id]
  );
  // Ronda 16, punto 3: ítems de la lista (solo relevantes si obj_type ===
  // 'list', pero se traen siempre vacíos para 'numeric' sin problema).
  obj.items = await db.all('SELECT * FROM personal_objective_items WHERE objective_id = ? ORDER BY position, id', [obj.id]);
  obj.progress = await computeObjectiveProgress(obj);
  // Ronda 16, punto 2: valor de hoy + semáforo (solo 'numeric'), y
  // acumulado del período (para la Tendencia, punto 4).
  const todayInfo = await computeTodayValue(obj);
  obj.today_value = todayInfo.today_value;
  obj.semaphore = todayInfo.semaphore;
  obj.accumulated_value = await computeAccumulatedValue(obj);
  // Sección 13: la lista real de asignados (puede ser más de uno) sale de
  // la tabla puente, no de la columna assigned_to (que solo refleja al
  // primero, por compatibilidad). El detalle (GET /:id) no traía nombres/rol
  // de asignado ni asignador (solo el listado los agregaba aparte): se
  // completan acá para que el drawer de detalle siempre los tenga, y de paso
  // quedan disponibles para las secciones 17 (foto opcional si TODOS los
  // asignados son Staff) y 19 (estado visible, que necesita status/end_date,
  // ya presentes en obj).
  obj.assignees = await db.all(
    `SELECT u.id, u.name, u.role FROM personal_objective_assignees poa
     JOIN users u ON u.id = poa.user_id WHERE poa.objective_id = ? ORDER BY u.name`,
    [obj.id]
  );
  // Ronda 16, punto 1: se agrega el ROL de quien asignó (no solo el
  // nombre) para que el frontend pueda mostrar/ocultar "Editar"/"Eliminar"
  // con el mismo criterio de cascada que ya aplica el backend
  // (canManageObjective) — nunca como único control de permisos, el
  // backend lo vuelve a validar en cada request igual.
  const ub = obj.assigned_by ? await db.get('SELECT name, role FROM users WHERE id = ?', [obj.assigned_by]) : null;
  // Campos "assigned_to_*" en singular se mantienen (primer asignado) solo
  // para no romper ninguna pantalla vieja que todavía los lea directo.
  obj.assigned_to_name = obj.assignees[0] ? obj.assignees[0].name : null;
  obj.assigned_to_role = obj.assignees[0] ? obj.assignees[0].role : null;
  obj.assigned_by_name = ub ? ub.name : null;
  obj.assigned_by_role = ub ? ub.role : null;
  obj.display_status = computeDisplayStatus(obj, new Date().toISOString().slice(0, 10));
  // Sección 14: tareas de Operaciones vinculadas a este objetivo (creadas
  // desde su detalle) — se ven y se editan igual desde Operaciones/Mi
  // Tablero (es el mismo registro, ver tasks.objective_id).
  obj.tasks = await db.all(
    `SELECT t.id, t.title, t.status, t.priority, t.due_date,
            (SELECT COUNT(*) FROM subtasks st WHERE st.task_id = t.id) AS subtask_total,
            (SELECT COUNT(*) FROM subtasks st WHERE st.task_id = t.id AND st.completed = 1) AS subtask_done
     FROM tasks t WHERE t.objective_id = ? ORDER BY t.id DESC`,
    [obj.id]
  );
  const taskIds = obj.tasks.map((t) => t.id);
  if (taskIds.length > 0) {
    const assigneeRows = await db.all(
      `SELECT ta.task_id, u.name FROM task_assignees ta JOIN users u ON u.id = ta.user_id
       WHERE ta.task_id IN (${taskIds.map(() => '?').join(',')}) ORDER BY u.name`,
      taskIds
    );
    const byTask = new Map();
    for (const r of assigneeRows) {
      if (!byTask.has(r.task_id)) byTask.set(r.task_id, []);
      byTask.get(r.task_id).push(r.name);
    }
    for (const t of obj.tasks) t.assignee_names = byTask.get(t.id) || [];
  }
  // Sección 16: evaluaciones DEL OBJETIVO (no de la persona) — ver
  // migrateObjectiveReviewsTable en schema.js.
  obj.reviews = await db.all(
    `SELECT r.*, u.name AS reviewed_by_name FROM personal_objective_reviews r
     LEFT JOIN users u ON u.id = r.reviewed_by WHERE r.objective_id = ? ORDER BY r.created_at DESC, r.id DESC`,
    [obj.id]
  );
  return obj;
}

// Ronda 15, punto 1: antes alcanzaba con que CUALQUIERA de los asignados
// fuera Supervisor/Staff (sin mirar sucursal); ahora además tiene que
// compartir sucursal con el gerente que pregunta.
async function hasGerenteScopedAssignee(gerenteId, objId) {
  const ids = await objectiveAssigneeIds(objId);
  if (ids.length === 0) return false;
  const gerenteSucursales = await userSucursalIds(gerenteId);
  if (gerenteSucursales.length === 0) return false;
  const rows = await db.all(
    `SELECT 1 FROM users u
     JOIN user_sucursales us ON us.user_id = u.id
     WHERE u.id IN (${ids.map(() => '?').join(',')}) AND u.role IN ('supervisor', 'staff_operaciones')
       AND us.sucursal_id IN (${gerenteSucursales.map(() => '?').join(',')}) LIMIT 1`,
    [...ids, ...gerenteSucursales]
  );
  return rows.length > 0;
}

async function canAccessObjective(user, obj) {
  if (roles.isAdmin(user.role)) return true;
  if (obj.assigned_by === user.id) return true;
  if (await isObjectiveAssignee(obj.id, user.id)) return true;
  // Un Gerente de Operaciones ve los objetivos de Supervisores Y de Staff
  // de Operaciones de SUS sucursales (antes: sin restricción de
  // área/sucursal — ver hasGerenteScopedAssignee).
  if (user.role === 'gerente_operaciones') {
    return hasGerenteScopedAssignee(user.id, obj.id);
  }
  return false;
}

// Sección 16: quién puede evaluar (reseñar) un objetivo ya existente — el
// mismo criterio de "quién gestiona este objetivo" que ya se usa para
// editarlo completo (PATCH) o para la visibilidad de Gerente de
// Operaciones, nunca la persona asignada (eso sería autoevaluarse).
async function canReviewObjective(user, obj) {
  if (roles.isAdmin(user.role)) return true;
  if (obj.assigned_by === user.id) return true;
  if (user.role === 'gerente_operaciones') {
    return hasGerenteScopedAssignee(user.id, obj.id);
  }
  return false;
}

// Un objetivo se puede evaluar (sección 16) cuando ya terminó su recorrido:
// o fue marcado "finalizado" a mano, o venció su fecha de fin sin haberlo
// marcado (display_status "sin_cumplir") — nunca mientras sigue en curso.
function isObjectiveEvaluable(obj, todayStr) {
  if (obj.status === 'finalizado') return true;
  return !!obj.end_date && obj.end_date < todayStr;
}

function register(router) {
  router.get('/api/personal-objectives', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    // Ronda 17: todo el cuerpo del endpoint queda envuelto en un try/catch
    // -- antes, si algo fallaba ACÁ (antes de llegar al try/catch por
    // objetivo de más abajo, que solo cubre el cálculo de progreso),
    // el error genérico "Error interno del servidor" no decía nada útil
    // ni a quien usa la pantalla ni a quien tiene que diagnosticarlo. Para
    // un panel interno de uso del propio personal (no público), devolver
    // el mensaje puntual del error es el trade-off correcto: ayuda a
    // resolverlo rápido sin tener que ir a buscar los logs del servidor.
    try {
    let rows;
    if (roles.isAdmin(user.role)) {
      rows = await db.all('SELECT * FROM personal_objectives ORDER BY id DESC');
    } else if (user.role === 'gerente_operaciones') {
      // Sección 16: ve los objetivos dentro de su alcance (Supervisores Y
      // Staff de Operaciones), más los que él mismo asignó. Ronda 15, punto
      // 1: ahora acotado a SUS sucursales (antes sin restricción). Sección
      // 13: "de quién es" se decide por CUALQUIERA de sus asignados (tabla
      // puente), no solo por un único assigned_to. Ronda 16, punto 1: un
      // Gerente ahora también puede SER el asignado (Directora/Admin le
      // pueden asignar un objetivo a él), así que además de lo de siempre
      // tiene que ver los objetivos donde él mismo es uno de los asignados
      // (poa.user_id = su propio id), igual que ya hacían Supervisor/Staff.
      const gerenteSucursales = await userSucursalIds(user.id);
      if (gerenteSucursales.length === 0) {
        rows = await db.all(
          `SELECT DISTINCT po.* FROM personal_objectives po
           LEFT JOIN personal_objective_assignees poa ON poa.objective_id = po.id
           WHERE po.assigned_by = ? OR poa.user_id = ? ORDER BY po.id DESC`,
          [user.id, user.id]
        );
      } else {
        rows = await db.all(
          `SELECT DISTINCT po.* FROM personal_objectives po
           LEFT JOIN personal_objective_assignees poa ON poa.objective_id = po.id
           LEFT JOIN users u ON u.id = poa.user_id
           LEFT JOIN user_sucursales us ON us.user_id = u.id
           WHERE (u.role IN ('supervisor', 'staff_operaciones') AND us.sucursal_id IN (${gerenteSucursales.map(() => '?').join(',')}))
              OR po.assigned_by = ?
              OR poa.user_id = ?
           ORDER BY po.id DESC`,
          [...gerenteSucursales, user.id, user.id]
        );
      }
    } else if (user.role === 'supervisor' || user.role === 'staff_operaciones') {
      rows = await db.all(
        `SELECT DISTINCT po.* FROM personal_objectives po
         LEFT JOIN personal_objective_assignees poa ON poa.objective_id = po.id
         WHERE poa.user_id = ? OR po.assigned_by = ? ORDER BY po.id DESC`,
        [user.id, user.id]
      );
    } else {
      rows = [];
    }
    // Sección 13: nombres de TODOS los asignados (no solo el primero) para
    // el listado — se trae en una sola consulta en vez de una por objetivo.
    const ids = rows.map((o) => o.id);
    const assigneesByObj = new Map();
    if (ids.length > 0) {
      const assigneeRows = await db.all(
        `SELECT poa.objective_id, u.id, u.name, u.role FROM personal_objective_assignees poa
         JOIN users u ON u.id = poa.user_id WHERE poa.objective_id IN (${ids.map(() => '?').join(',')}) ORDER BY u.name`,
        ids
      );
      for (const r of assigneeRows) {
        if (!assigneesByObj.has(r.objective_id)) assigneesByObj.set(r.objective_id, []);
        assigneesByObj.get(r.objective_id).push({ id: r.id, name: r.name, role: r.role });
      }
    }
    const byByRows = await db.all('SELECT id, name FROM users');
    const byNameMap = new Map(byByRows.map((u) => [u.id, u.name]));
    const todayStr = new Date().toISOString().slice(0, 10);
    // Ronda 17: cada objetivo se enriquece en su propio try/catch -- antes,
    // si UN SOLO objetivo tenía un dato raro que hacía fallar alguno de
    // estos cálculos, la excepción tiraba abajo TODA la respuesta (la
    // pantalla terminaba mostrando la tabla completamente vacía, sin ningún
    // aviso, aunque los demás objetivos estuvieran perfectamente bien). Si
    // un objetivo puntual falla, ahora se lo sigue devolviendo con los
    // campos nuevos en null (no desaparece de la lista) y se deja
    // constancia en el log del servidor con su id, para poder diagnosticar
    // ese caso puntual sin que le tape la pantalla a nadie más.
    for (const o of rows) {
      const assignees = assigneesByObj.get(o.id) || [];
      o.assignees = assignees;
      o.assigned_to_name = assignees[0] ? assignees[0].name : null;
      o.assigned_to_role = assignees[0] ? assignees[0].role : null;
      o.assigned_by_name = o.assigned_by ? (byNameMap.get(o.assigned_by) || null) : null;
      try {
        o.progress = await computeObjectiveProgress(o);
        o.display_status = computeDisplayStatus(o, todayStr);
        // Ronda 16, punto 2: el listado también necesita tipo/meta/valor de
        // hoy/semáforo para mostrar las nuevas columnas de la tabla, sin
        // tener que abrir el detalle de cada objetivo.
        const todayInfo = await computeTodayValue(o);
        o.today_value = todayInfo.today_value;
        o.semaphore = todayInfo.semaphore;
        // Ronda 17, punto 3 ("Visualización de objetivos asignados"): el
        // pedido pide mostrar "progreso actual" y "porcentaje de
        // cumplimiento" directo en esta tabla, sin tener que abrir cada
        // objetivo. Para "numérico diario" con meta cargada, el % real es
        // acumulado/meta (no o.progress, que mide otra cosa: días con
        // observación cargada) -- mismo acumulado que ya usa Tendencia.
        if (o.obj_type === 'numeric' && o.target_value) {
          o.accumulated_value = await computeAccumulatedValue(o);
          o.completion_pct = Math.min(100, Math.round((o.accumulated_value / o.target_value) * 100));
        } else {
          o.completion_pct = o.progress;
        }
      } catch (err) {
        console.error(`GET /api/personal-objectives: falló el cálculo de progreso del objetivo #${o.id} ("${o.title}") -- se lo muestra igual, sin esos datos. Detalle:`, err);
        o.progress = o.progress ?? null;
        o.display_status = o.display_status ?? (o.status || 'pendiente');
        o.today_value = null;
        o.semaphore = null;
        o.accumulated_value = null;
        o.completion_pct = null;
      }
    }
    res.json(rows);
    } catch (err) {
      console.error('GET /api/personal-objectives: error inesperado al armar el listado. Detalle:', err);
      res.json({ error: `No se pudo armar el listado de objetivos: ${err.message}` }, 500);
    }
  });

  // Ronda 16, punto 4: pantalla "Tendencia" — evolución de los objetivos en
  // el tiempo. Tiene que registrarse ANTES de GET /api/personal-objectives/:id
  // (mismo largo de segmentos: "tendencia" si no, matchearía como :id).
  // Accesible para Directora de Operaciones, Administrador General y
  // Gerente de Operaciones (roles.OBJ_TENDENCIA_ROLES) — nunca Supervisor
  // ni Staff.
  router.get('/api/personal-objectives/tendencia', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.OBJ_TENDENCIA_ROLES.includes(user.role)) { res.json({ error: 'No tenés acceso a esta pantalla' }, 403); return; }
    // Filtro por período (mes) — YYYY-MM, default el mes actual. Se
    // incluyen los objetivos cuyo rango [start_date, end_date] SE SOLAPA
    // con ese mes (no solo los que arrancan ahí), para no perder de vista
    // uno que sigue en curso de un mes anterior.
    const todayStr = new Date().toISOString().slice(0, 10);
    const month = /^\d{4}-\d{2}$/.test(req.query && req.query.month) ? req.query.month : todayStr.slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const monthStart = `${month}-01`;
    const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // último día del mes

    let allInScope;
    if (roles.isAdmin(user.role)) {
      allInScope = await db.all(
        `SELECT * FROM personal_objectives WHERE start_date <= ? AND end_date >= ? ORDER BY id`,
        [monthEnd, monthStart]
      );
    } else if (user.role === 'gerente_operaciones') {
      // Mismo criterio de alcance que ya usa el listado general (GET
      // /api/personal-objectives) para este rol: objetivos de Supervisor o
      // Staff de SUS sucursales, más los que él mismo asignó o donde él
      // mismo es uno de los asignados.
      const gerenteSucursales = await userSucursalIds(user.id);
      if (gerenteSucursales.length === 0) {
        allInScope = await db.all(
          `SELECT DISTINCT po.* FROM personal_objectives po
           LEFT JOIN personal_objective_assignees poa ON poa.objective_id = po.id
           WHERE (po.assigned_by = ? OR poa.user_id = ?) AND po.start_date <= ? AND po.end_date >= ?
           ORDER BY po.id`,
          [user.id, user.id, monthEnd, monthStart]
        );
      } else {
        allInScope = await db.all(
          `SELECT DISTINCT po.* FROM personal_objectives po
           LEFT JOIN personal_objective_assignees poa ON poa.objective_id = po.id
           LEFT JOIN users u ON u.id = poa.user_id
           LEFT JOIN user_sucursales us ON us.user_id = u.id
           WHERE ((u.role IN ('supervisor', 'staff_operaciones') AND us.sucursal_id IN (${gerenteSucursales.map(() => '?').join(',')}))
              OR po.assigned_by = ?
              OR poa.user_id = ?)
             AND po.start_date <= ? AND po.end_date >= ?
           ORDER BY po.id`,
          [...gerenteSucursales, user.id, user.id, monthEnd, monthStart]
        );
      }
    } else {
      allInScope = [];
    }

    // Asignados de cada objetivo (para el desglose por supervisor y para
    // mostrar a quién corresponde cada gráfico).
    const ids = allInScope.map((o) => o.id);
    const assigneesByObj = new Map();
    if (ids.length > 0) {
      const assigneeRows = await db.all(
        `SELECT poa.objective_id, u.id, u.name, u.role FROM personal_objective_assignees poa
         JOIN users u ON u.id = poa.user_id WHERE poa.objective_id IN (${ids.map(() => '?').join(',')}) ORDER BY u.name`,
        ids
      );
      for (const r of assigneeRows) {
        if (!assigneesByObj.has(r.objective_id)) assigneesByObj.set(r.objective_id, []);
        assigneesByObj.get(r.objective_id).push({ id: r.id, name: r.name, role: r.role });
      }
    }
    for (const o of allInScope) { o.assignees = assigneesByObj.get(o.id) || []; }

    // Un gráfico por objetivo NUMÉRICO: acumulado real contra meta
    // progresiva, con los mismos tres colores del semáforo.
    const numericObjectives = allInScope.filter((o) => o.obj_type === 'numeric' && o.target_value);
    const objectives = [];
    for (const o of numericObjectives) {
      // Ronda 17: mismo criterio que en GET /api/personal-objectives -- un
      // objetivo puntual que falle no tiene que tirar abajo toda la
      // pantalla de Tendencia para el resto.
      try {
        const accumulated = await computeAccumulatedValue(o);
        const progressiveTarget = computeProgressiveTarget(o, todayStr);
        objectives.push({
          id: o.id,
          title: o.title,
          start_date: o.start_date,
          end_date: o.end_date,
          target_value: o.target_value,
          target_unit: o.target_unit,
          assignees: o.assignees,
          accumulated_value: accumulated,
          progressive_target: progressiveTarget != null ? Math.round(progressiveTarget * 100) / 100 : null,
          semaphore: progressiveTarget != null ? semaphoreColor(accumulated, progressiveTarget) : null,
        });
      } catch (err) {
        console.error(`GET /api/personal-objectives/tendencia: falló el objetivo #${o.id} ("${o.title}") -- se lo omite de este gráfico. Detalle:`, err);
      }
    }

    // Desglose por supervisor: el % de avance de cada uno de SUS objetivos
    // asignados (cualquier tipo — numérico o lista), agrupado por
    // supervisor. Usa el progreso general del objetivo (computeObjectiveProgress,
    // el mismo que ya se ve en el tablero de Objetivos), no el acumulado-vs-
    // meta-progresiva de arriba (ese es específico del gráfico numérico).
    const bySupervisorMap = new Map();
    for (const o of allInScope) {
      const supervisorAssignees = (o.assignees || []).filter((a) => a.role === 'supervisor');
      if (supervisorAssignees.length === 0) continue;
      try {
        const progress = await computeObjectiveProgress(o);
        for (const sup of supervisorAssignees) {
          if (!bySupervisorMap.has(sup.id)) bySupervisorMap.set(sup.id, { supervisor_id: sup.id, supervisor_name: sup.name, objectives: [] });
          bySupervisorMap.get(sup.id).objectives.push({ id: o.id, title: o.title, obj_type: o.obj_type, progress });
        }
      } catch (err) {
        console.error(`GET /api/personal-objectives/tendencia: falló el desglose por supervisor del objetivo #${o.id} ("${o.title}") -- se lo omite. Detalle:`, err);
      }
    }
    const bySupervisor = [...bySupervisorMap.values()].map((s) => ({
      ...s,
      avg_progress: s.objectives.length ? Math.round(s.objectives.reduce((sum, ob) => sum + ob.progress, 0) / s.objectives.length) : 0,
    }));

    res.json({ month, objectives, by_supervisor: bySupervisor });
  });

  router.get('/api/personal-objectives/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!(await canAccessObjective(user, obj))) { res.json({ error: 'No tenés acceso a este objetivo' }, 403); return; }
    try {
      await attachExtras(obj);
      res.json(obj);
    } catch (err) {
      console.error(`GET /api/personal-objectives/${obj.id}: error inesperado al armar el detalle. Detalle:`, err);
      res.json({ error: `No se pudo abrir el detalle del objetivo: ${err.message}` }, 500);
    }
  });

  router.post('/api/personal-objectives', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    // Ronda 16, punto 1: quién puede asignar objetivos en general (el
    // detalle de A QUIÉN puede asignarle cada uno se valida más abajo,
    // persona por persona, con canAssignObjectiveTo).
    if (!roles.OBJ_ASSIGN_ROLES.includes(user.role)) { res.json({ error: 'No tenés permiso para asignar objetivos' }, 403); return; }
    const { title, description, start_date, end_date, assigned_to, assignee_ids, external_link, images, obj_type, target_value, target_unit, items } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    if (!start_date || !end_date) { res.json({ error: 'La fecha de inicio y de fin son obligatorias' }, 400); return; }
    if (end_date < start_date) { res.json({ error: 'La fecha de fin no puede ser anterior a la de inicio' }, 400); return; }
    // Ronda 16, punto 2/3: el tipo se elige al asignar y queda fijo (no se
    // puede editar después — ver PATCH más abajo, que a propósito no lo
    // acepta como campo editable). "numeric" es el default por compatibilidad
    // con objetivos de rondas anteriores (que no tenían tipo).
    const objType = obj_type === 'list' ? 'list' : 'numeric';
    let targetValueNum = null;
    if (objType === 'numeric' && target_value !== undefined && target_value !== null && target_value !== '') {
      targetValueNum = Number(target_value);
      if (!Number.isFinite(targetValueNum) || targetValueNum <= 0) {
        res.json({ error: 'La meta debe ser un número mayor a cero' }, 400); return;
      }
    }
    // Ronda 16, punto 3: la lista de ítems llega como array de strings (una
    // línea por ítem); se descartan líneas vacías.
    const itemTexts = objType === 'list' && Array.isArray(items)
      ? items.map((t) => String(t || '').trim()).filter((t) => t.length > 0)
      : [];
    // Sección 13: ahora se puede elegir a más de una persona. Se acepta
    // "assignee_ids" (array, lo nuevo) o el viejo "assigned_to" singular
    // (compatibilidad), pero siempre termina validándose y guardándose
    // igual, por la tabla puente — un solo registro de objetivo, nunca uno
    // por persona.
    const rawIds = Array.isArray(assignee_ids) ? assignee_ids : (assigned_to ? [assigned_to] : []);
    const ids = [...new Set(rawIds.map(Number).filter((n) => !Number.isNaN(n)))];
    if (ids.length === 0) { res.json({ error: 'Elegí a quién se lo asignás' }, 400); return; }
    for (const uid of ids) {
      const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [uid]);
      if (!target) { res.json({ error: 'Persona asignada inválida' }, 400); return; }
      if (!(await canAssignObjectiveTo(user, target))) {
        res.json({ error: 'No podés asignarle un objetivo a esa persona' }, 403); return;
      }
    }
    const result = await db.run(
      `INSERT INTO personal_objectives (title, description, start_date, end_date, assigned_to, assigned_by, external_link, obj_type, target_value, target_unit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [title.trim(), description || null, start_date, end_date, ids[0], user.id, (external_link || '').trim() || null,
        objType, targetValueNum, objType === 'numeric' ? ((target_unit || '').trim() || null) : null]
    );
    const objId = result.lastInsertRowid;
    await setObjectiveAssignees(objId, ids);
    for (const dataUrl of (images || [])) {
      if (typeof dataUrl === 'string' && !validateImageDataUrl(dataUrl)) {
        await db.run('INSERT INTO personal_objective_images (objective_id, data_url) VALUES (?, ?)', [objId, dataUrl]);
      }
    }
    for (let i = 0; i < itemTexts.length; i++) {
      await db.run(
        'INSERT INTO personal_objective_items (objective_id, text, position) VALUES (?, ?, ?)',
        [objId, itemTexts[i], i]
      );
    }
    res.json({ id: objId });
  });

  const OBJ_STATUSES = ['pendiente', 'en_proceso', 'finalizado'];

  // Sección 18 (estados explícitos) + sección 20 (los plazos SOLO los edita
  // quien creó el objetivo), angostado en Ronda 17 punto 3: la INFORMACIÓN
  // del objetivo (título, fechas, descripción, link, meta) la edita
  // exclusivamente quien lo creó (o Admin General) — ver isCreatorOrAdmin.
  // Reasignar personas sigue con la cascada de siempre (canManageAssignees,
  // sin cambios). La persona asignada (que no gestiona el objetivo)
  // únicamente puede cambiar el "status" — y el backend lo rechaza si
  // intenta mandar cualquier otro campo (nunca confiar solo en que el
  // frontend no muestre esos campos).
  router.patch('/api/personal-objectives/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    // Ronda 17, punto 3: "solo quien CREÓ el objetivo (o Admin General)
    // puede editarlo o eliminarlo" -- se aplica a la INFORMACIÓN del
    // objetivo (título, fechas, descripción, link, meta). El pedido no
    // menciona reasignar personas ni el resto de las funcionalidades, así
    // que ESO sigue con el criterio de cascada de siempre (canManageObjective
    // / canManageAssignees acá abajo), tal cual pide "mantener los permisos
    // actuales para el resto de las funcionalidades".
    const isCreatorOrAdmin = isObjectiveCreatorOrAdmin(user, obj);
    const canManageAssignees = await canManageObjective(user, obj); // cascada completa, sin cambios
    const isAssignee = await isObjectiveAssignee(obj.id, user.id);
    if (!isCreatorOrAdmin && !canManageAssignees && !isAssignee) {
      res.json({ error: 'No tenés acceso a este objetivo' }, 403); return;
    }

    const bodyKeys = Object.keys(req.body || {});
    const infoKeys = ['title', 'description', 'start_date', 'end_date', 'external_link', 'target_value', 'target_unit'];
    if (!isCreatorOrAdmin && bodyKeys.some((k) => infoKeys.includes(k))) {
      res.json({ error: 'Solo quien creó el objetivo puede editar su información' }, 403); return;
    }
    if (!isCreatorOrAdmin && !canManageAssignees && bodyKeys.includes('assignee_ids')) {
      res.json({ error: 'No tenés permiso para reasignar este objetivo' }, 403); return;
    }
    if (!isCreatorOrAdmin && !canManageAssignees && isAssignee && bodyKeys.some((k) => k !== 'status')) {
      res.json({ error: 'Solo podés cambiar el estado de este objetivo' }, 403); return;
    }

    const { title, description, start_date, end_date, external_link, status, assignee_ids, target_value, target_unit } = req.body || {};
    if (status !== undefined && !OBJ_STATUSES.includes(status)) {
      res.json({ error: 'Estado inválido' }, 400); return;
    }
    // Ronda 16, punto 2: la meta/unidad se puede ajustar después de asignado
    // (ej. corregir un número mal cargado), pero solo en objetivos
    // 'numeric' — el chequeo de arriba ya garantiza que llegar hasta acá
    // con este campo implica ser isCreatorOrAdmin. El TIPO ('obj_type') a
    // propósito no es editable: cambiarlo a mitad de período invalidaría el
    // historial de check-ins/ítems ya cargado.
    let targetValueNum;
    if (target_value !== undefined) {
      if (obj.obj_type !== 'numeric') { res.json({ error: 'La meta solo aplica a objetivos de tipo numérico' }, 400); return; }
      if (target_value === null || target_value === '') {
        targetValueNum = null;
      } else {
        targetValueNum = Number(target_value);
        if (!Number.isFinite(targetValueNum) || targetValueNum <= 0) {
          res.json({ error: 'La meta debe ser un número mayor a cero' }, 400); return;
        }
      }
    }
    // Reasignar quiénes están a cargo: quien creó el objetivo, o (sin
    // cambios respecto de antes) un rol por encima del asignador original
    // en la cascada -- ver canManageAssignees más arriba.
    if (assignee_ids !== undefined) {
      const ids = [...new Set((assignee_ids || []).map(Number).filter((n) => !Number.isNaN(n)))];
      if (ids.length === 0) { res.json({ error: 'El objetivo necesita al menos una persona asignada' }, 400); return; }
      for (const uid of ids) {
        const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [uid]);
        if (!target) { res.json({ error: 'Persona asignada inválida' }, 400); return; }
        if (!(await canAssignObjectiveTo(user, target))) {
          res.json({ error: 'No podés asignarle este objetivo a esa persona' }, 403); return;
        }
      }
      await setObjectiveAssignees(obj.id, ids);
    }
    const fields = [];
    const params = [];
    if (title !== undefined) { fields.push('title = ?'); params.push(title.trim()); }
    if (description !== undefined) { fields.push('description = ?'); params.push(description || null); }
    if (start_date !== undefined) { fields.push('start_date = ?'); params.push(start_date); }
    if (end_date !== undefined) { fields.push('end_date = ?'); params.push(end_date); }
    if (external_link !== undefined) { fields.push('external_link = ?'); params.push((external_link || '').trim() || null); }
    if (status !== undefined) { fields.push('status = ?'); params.push(status); }
    if (target_value !== undefined) { fields.push('target_value = ?'); params.push(targetValueNum); }
    if (target_unit !== undefined) { fields.push('target_unit = ?'); params.push((target_unit || '').trim() || null); }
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
    // Ronda 17, punto 3: mismo criterio que la edición -- solo quien creó
    // el objetivo (o Admin General) puede eliminarlo.
    if (!isObjectiveCreatorOrAdmin(user, obj)) {
      res.json({ error: 'Solo quien creó el objetivo puede eliminarlo' }, 403); return;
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
    if (!(await canManageObjective(user, obj))) { res.json({ error: 'No tenés permiso' }, 403); return; }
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
    const canToggle = (await canManageObjective(user, obj)) || (await isObjectiveAssignee(obj.id, user.id));
    if (!canToggle) { res.json({ error: 'No tenés acceso a este objetivo' }, 403); return; }
    const { completed, title } = req.body || {};
    const fields = [];
    const params = [];
    if (completed !== undefined) { fields.push('completed = ?'); params.push(completed ? 1 : 0); }
    if (title !== undefined && (await canManageObjective(user, obj))) { fields.push('title = ?'); params.push(title); }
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
    if (!(await canManageObjective(user, obj))) { res.json({ error: 'No tenés permiso' }, 403); return; }
    await db.run('DELETE FROM personal_objective_subtasks WHERE id = ?', [sub.id]);
    res.json({ ok: true });
  });

  // Imágenes de referencia del objetivo (adjuntas por quien lo asigna).
  router.post('/api/personal-objectives/:id/images', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!(await canManageObjective(user, obj))) { res.json({ error: 'No tenés permiso' }, 403); return; }
    const { data_url } = req.body || {};
    const imgErr = validateImageDataUrl(data_url, { maxBytes: 3_500_000 });
    if (imgErr) { res.json({ error: imgErr }, 400); return; }
    const result = await db.run('INSERT INTO personal_objective_images (objective_id, data_url) VALUES (?, ?)', [obj.id, data_url]);
    res.json({ id: result.lastInsertRowid });
  });

  router.delete('/api/personal-objective-images/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const img = await db.get('SELECT * FROM personal_objective_images WHERE id = ?', [req.params.id]);
    if (!img) { res.json({ error: 'Imagen no encontrada' }, 404); return; }
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [img.objective_id]);
    if (!(await canManageObjective(user, obj))) { res.json({ error: 'No tenés permiso' }, 403); return; }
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
    // Sección 13: cualquiera de los asignados puede cargar SU seguimiento
    // diario (antes era un único assigned_to).
    if (!(await isObjectiveAssignee(obj.id, user.id))) { res.json({ error: 'Solo una persona asignada puede cargar su seguimiento diario' }, 403); return; }
    const { note, photo_data_url, value } = req.body || {};
    if (!note || note.trim().length < 30) { res.json({ error: 'La observación debe tener al menos 30 caracteres' }, 400); return; }
    // Ronda 16, punto 2: "valor del día (numérico)" además de nota y foto —
    // obligatorio solo para objetivos 'numeric' (los 'list' siguen su propio
    // seguimiento por ítems, ver endpoints de abajo).
    let valueNum = null;
    if (obj.obj_type === 'numeric') {
      if (value === undefined || value === null || value === '') {
        res.json({ error: 'El valor de hoy es obligatorio' }, 400); return;
      }
      valueNum = Number(value);
      if (!Number.isFinite(valueNum)) { res.json({ error: 'El valor de hoy debe ser un número' }, 400); return; }
    }
    // Sección 17: la foto de evidencia sigue siendo obligatoria para
    // objetivos asignados a un Supervisor (los de mayor responsabilidad,
    // asignados por Gerencia/Admin), pero es OPCIONAL cuando la persona
    // asignada es Staff de Operaciones — para no exigirle todos los días una
    // foto en su seguimiento diario. Se evalúa según el ROL DE QUIEN CARGA
    // este seguimiento puntual (no un único "el asignado", ahora que puede
    // haber varios con roles distintos).
    const photoRequired = user.role !== 'staff_operaciones';
    if (photoRequired && !photo_data_url) {
      res.json({ error: 'La foto de evidencia es obligatoria' }, 400); return;
    }
    if (photo_data_url) {
      const imgErr = validateImageDataUrl(photo_data_url, { maxBytes: 3_500_000 });
      if (imgErr) { res.json({ error: imgErr }, 400); return; }
    }
    const result = await db.run(
      'INSERT INTO personal_objective_checkins (objective_id, note, photo_data_url, created_by, value) VALUES (?, ?, ?, ?, ?)',
      [obj.id, note.trim(), photo_data_url || null, user.id, valueNum]
    );
    const todayInfo = await computeTodayValue(obj);
    res.json({
      id: result.lastInsertRowid,
      progress: await computeObjectiveProgress(obj),
      today_value: todayInfo.today_value,
      semaphore: todayInfo.semaphore,
    });
  });

  // Ronda 16, punto 3: ítems de la lista de un objetivo 'list' — se agregan
  // (quien gestiona el objetivo, igual que subtareas) y se marcan
  // pendiente/hecho/volvió a pasar (quien gestiona O cualquiera de los
  // asignados, igual criterio que las subtareas: es su propio trabajo).
  router.post('/api/personal-objectives/:id/items', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (obj.obj_type !== 'list') { res.json({ error: 'Este objetivo no es de tipo "Lista de ítems"' }, 400); return; }
    if (!(await canManageObjective(user, obj))) { res.json({ error: 'No tenés permiso' }, 403); return; }
    const { text } = req.body || {};
    if (!text || !text.trim()) { res.json({ error: 'Falta el texto del ítem' }, 400); return; }
    const countRow = await db.get('SELECT COUNT(*) AS c FROM personal_objective_items WHERE objective_id = ?', [obj.id]);
    const result = await db.run(
      'INSERT INTO personal_objective_items (objective_id, text, position) VALUES (?, ?, ?)',
      [obj.id, text.trim(), Number(countRow.c)]
    );
    res.json({ id: result.lastInsertRowid });
  });

  const OBJ_ITEM_STATUSES = ['pendiente', 'hecho', 'volvio_a_pasar'];

  router.patch('/api/personal-objective-items/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const item = await db.get('SELECT * FROM personal_objective_items WHERE id = ?', [req.params.id]);
    if (!item) { res.json({ error: 'Ítem no encontrado' }, 404); return; }
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [item.objective_id]);
    const canToggle = (await canManageObjective(user, obj)) || (await isObjectiveAssignee(obj.id, user.id));
    if (!canToggle) { res.json({ error: 'No tenés acceso a este objetivo' }, 403); return; }
    const { status, text } = req.body || {};
    const fields = [];
    const params = [];
    if (status !== undefined) {
      if (!OBJ_ITEM_STATUSES.includes(status)) { res.json({ error: 'Estado de ítem inválido' }, 400); return; }
      fields.push('status = ?'); params.push(status);
    }
    if (text !== undefined && (await canManageObjective(user, obj))) { fields.push('text = ?'); params.push(text); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(item.id);
    await db.run(`UPDATE personal_objective_items SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/personal-objective-items/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const item = await db.get('SELECT * FROM personal_objective_items WHERE id = ?', [req.params.id]);
    if (!item) { res.json({ error: 'Ítem no encontrado' }, 404); return; }
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [item.objective_id]);
    if (!(await canManageObjective(user, obj))) { res.json({ error: 'No tenés permiso' }, 403); return; }
    await db.run('DELETE FROM personal_objective_items WHERE id = ?', [item.id]);
    res.json({ ok: true });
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

  // ---------------------------------------------------------------------
  // Sección 13/14 (ronda 4): pill "EVALUACIÓN" única para Objetivos, con un
  // único flujo Rol -> Usuario en vez de dos formularios separados. En vez
  // de migrar/fusionar las tablas "evaluations" (Ger.Op/Admin -> Supervisor)
  // y "staff_evaluations" (Supervisor/Admin -> Staff) — lo que arriesgaría
  // datos históricos con period_label ya cargado — este endpoint unificado
  // LEE de ambas (con un solo GET) y ESCRIBE en la que corresponda según el
  // rol elegido, reutilizando toda la lógica de permisos ya existente
  // (EVAL_SUPERVISOR_ROLES / EVAL_STAFF_ROLES / sharesAreaWithSupervisor).
  // "Fecha de evaluación" = la fecha real en la que se cargó (created_at),
  // no un campo a elegir; period_label ya no lo pide el formulario nuevo,
  // así que a las filas nuevas se les guarda la fecha del día en ese campo
  // (las tablas lo tienen NOT NULL), sin afectar el texto de período de las
  // filas viejas (que Reportes sigue mostrando tal cual, sin cambios).
  router.get('/api/objective-evaluations', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    // Ronda 15, punto 1: gerente_operaciones ya no ve evaluaciones de
    // CUALQUIER supervisor — solo las de los suyos (admin/directora siguen
    // sin restricción).
    let supRows;
    if (roles.isAdmin(user.role)) {
      supRows = await db.all(`SELECT e.*, u.name AS user_name, cb.name AS evaluated_by_name FROM evaluations e
                       JOIN users u ON u.id = e.supervisor_id LEFT JOIN users cb ON cb.id = e.created_by ORDER BY e.id DESC`);
    } else if (user.role === 'gerente_operaciones') {
      const allowed = await userSucursalIds(user.id);
      supRows = allowed.length === 0 ? [] : await db.all(
        `SELECT e.*, u.name AS user_name, cb.name AS evaluated_by_name FROM evaluations e
         JOIN users u ON u.id = e.supervisor_id LEFT JOIN users cb ON cb.id = e.created_by
         WHERE EXISTS (SELECT 1 FROM user_sucursales us WHERE us.user_id = e.supervisor_id AND us.sucursal_id IN (${allowed.map(() => '?').join(',')}))
         ORDER BY e.id DESC`,
        allowed
      );
    } else if (user.role === 'supervisor') {
      supRows = await db.all(`SELECT e.*, u.name AS user_name, cb.name AS evaluated_by_name FROM evaluations e
                         JOIN users u ON u.id = e.supervisor_id LEFT JOIN users cb ON cb.id = e.created_by
                         WHERE e.supervisor_id = ? ORDER BY e.id DESC`, [user.id]);
    } else {
      supRows = [];
    }
    const staffRows = (roles.isAdmin(user.role) || user.role === 'supervisor' || user.role === 'staff_operaciones')
      ? await db.all(`SELECT se.*, u.name AS user_name, cb.name AS evaluated_by_name FROM staff_evaluations se
                       JOIN users u ON u.id = se.staff_id LEFT JOIN users cb ON cb.id = se.evaluated_by
                       ${user.role === 'supervisor' ? 'WHERE se.evaluated_by = ?' : (user.role === 'staff_operaciones' ? 'WHERE se.staff_id = ?' : '')}
                       ORDER BY se.id DESC`, user.role === 'supervisor' ? [user.id] : (user.role === 'staff_operaciones' ? [user.id] : []))
      : [];

    const merged = [
      ...supRows.map((r) => ({ id: `sup-${r.id}`, role: 'supervisor', user_id: r.supervisor_id, user_name: r.user_name, evaluated_by_name: r.evaluated_by_name, date: r.created_at, score: r.score, notes: r.notes })),
      ...staffRows.map((r) => ({ id: `staff-${r.id}`, role: 'staff_operaciones', user_id: r.staff_id, user_name: r.user_name, evaluated_by_name: r.evaluated_by_name, date: r.created_at, score: r.score, notes: r.notes })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    res.json(merged);
  });

  router.post('/api/objective-evaluations', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { role, user_id, score, notes } = req.body || {};
    if (!role || !user_id || score === undefined) {
      res.json({ error: 'Faltan datos (rol, persona, puntaje)' }, 400); return;
    }
    if (!['supervisor', 'staff_operaciones'].includes(role)) { res.json({ error: 'Rol inválido' }, 400); return; }
    // Sección 13: "Puntaje 1-10" (antes 0-10 en la tabla vieja de
    // Supervisores, que no tenía validación alguna). Se unifica en 1-10
    // para ambos, en frontend y acá en backend.
    const scoreNum = Number(score);
    if (!Number.isFinite(scoreNum) || scoreNum < 1 || scoreNum > 10) {
      res.json({ error: 'El puntaje debe ser un número entre 1 y 10' }, 400); return;
    }
    const today = new Date().toISOString().slice(0, 10);

    if (role === 'supervisor') {
      if (!roles.EVAL_SUPERVISOR_ROLES.includes(user.role)) { res.json({ error: 'No tenés permiso para evaluar Supervisores' }, 403); return; }
      const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [user_id]);
      if (!target || target.role !== 'supervisor') { res.json({ error: 'Elegí un Supervisor válido' }, 400); return; }
      if (user.role === 'gerente_operaciones' && !(await sharesSucursalWithGerente(user.id, target.id))) {
        res.json({ error: 'Ese Supervisor no pertenece a tu sucursal' }, 403); return;
      }
      const result = await db.run(
        `INSERT INTO evaluations (supervisor_id, period_label, score, notes, created_by) VALUES (?, ?, ?, ?, ?)`,
        [user_id, today, scoreNum, notes || null, user.id]
      );
      res.json({ id: `sup-${result.lastInsertRowid}` });
      return;
    }

    // role === 'staff_operaciones'
    if (!roles.EVAL_STAFF_ROLES.includes(user.role)) { res.json({ error: 'No tenés permiso para evaluar Staff de Operaciones' }, 403); return; }
    const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [user_id]);
    if (!target || target.role !== 'staff_operaciones') { res.json({ error: 'Elegí un Staff de Operaciones válido' }, 400); return; }
    if (user.role === 'supervisor' && !(await sharesAreaWithSupervisor(user.id, target.id))) {
      res.json({ error: 'Ese Staff no pertenece a tu área' }, 403); return;
    }
    const result = await db.run(
      `INSERT INTO staff_evaluations (staff_id, evaluated_by, period_label, score, notes) VALUES (?, ?, ?, ?, ?)`,
      [user_id, user.id, today, scoreNum, notes || null]
    );
    res.json({ id: `staff-${result.lastInsertRowid}` });
  });

  // ---------------------------------------------------------------------
  // Sección 16 (ronda 6): evaluar un objetivo YA EXISTENTE (finalizado, o
  // vencido sin cumplir aunque siga abierto) — una evaluación DEL OBJETIVO
  // (qué tan bien se cumplió, con su detalle/asignados/tareas a la vista),
  // totalmente separada del sistema general de evaluación de desempeño de
  // personas (evaluations/staff_evaluations, flujo "Nueva evaluación" de
  // arriba, que sigue intacto). El listado de evaluaciones ya cargadas de
  // un objetivo viaja en attachExtras (obj.reviews) dentro de GET /:id.
  // ---------------------------------------------------------------------
  router.post('/api/personal-objectives/:id/reviews', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const obj = await db.get('SELECT * FROM personal_objectives WHERE id = ?', [req.params.id]);
    if (!obj) { res.json({ error: 'Objetivo no encontrado' }, 404); return; }
    if (!(await canReviewObjective(user, obj))) { res.json({ error: 'No tenés permiso para evaluar este objetivo' }, 403); return; }
    const todayStr = new Date().toISOString().slice(0, 10);
    if (!isObjectiveEvaluable(obj, todayStr)) {
      res.json({ error: 'Solo se puede evaluar un objetivo ya finalizado o vencido' }, 400); return;
    }
    const { score, notes } = req.body || {};
    const scoreNum = Number(score);
    if (!Number.isFinite(scoreNum) || scoreNum < 1 || scoreNum > 10) {
      res.json({ error: 'El puntaje debe ser un número entre 1 y 10' }, 400); return;
    }
    const result = await db.run(
      'INSERT INTO personal_objective_reviews (objective_id, reviewed_by, score, notes) VALUES (?, ?, ?, ?)',
      [obj.id, user.id, scoreNum, (notes || '').trim() || null]
    );
    res.json({ id: result.lastInsertRowid });
  });
}

module.exports = { register };
