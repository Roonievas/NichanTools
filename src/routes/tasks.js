const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');
const { validateImageDataUrl } = require('../image-validate');

const PRIORITIES = ['baja', 'media', 'alta', 'urgente'];
const SHIFTS = ['mañana', 'tarde', 'noche'];
// Ronda 8, punto A4: se agrega 'quincenal' (cada 2 semanas).
const RECURRENCE_FREQS = ['diaria', 'semanal', 'quincenal', 'mensual', 'anual'];

// Ajuste post-Ronda 11: protección ante dos pedidos concurrentes generando
// la misma ocurrencia recurrente a la vez (ver ensureRecurrenceOccurrences
// más abajo y el índice tasks_recurrence_occurrence_uidx en schema.js).
// Misma función, a propósito duplicada acá (ver isUniqueViolation en
// routes/maintenance.js -- "módulos separados").
function isUniqueViolation(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23505' || /UNIQUE constraint failed/i.test(msg) || /duplicate key value/i.test(msg)));
}

async function userAreaIds(userId) {
  const rows = await db.all('SELECT area_id FROM user_areas WHERE user_id = ?', [userId]);
  return rows.map((r) => r.area_id);
}

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// Ronda 18, punto 1: a quién de Gerencia le llega un aviso atado a UNA
// sucursal puntual (hoy: "rutina terminada, pendiente de validar"). Antes,
// esta función no existía y cada lugar que generaba un aviso así hacía su
// propia consulta -- la de acá (notifyRutinaTerminadaFromTask) traía a
// TODOS los admin_general/directora_operaciones/gerente_operaciones del
// sistema, sin filtrar por sucursal, así que un gerente de otra sucursal
// recibía avisos que no eran suyos.
//
// Criterio único para toda la app (ver INFORME_RONDA_18.md, punto 1):
//   - gerente_operaciones: SOLO si tiene esa sucursal asignada en
//     user_sucursales -- mismo criterio que ya usa canAccessSucursal()
//     más abajo desde la Ronda 15 para decidir si puede siquiera VER la
//     tarea/rutina. Antes de esta ronda, acá no se aplicaba ese mismo
//     criterio -- quedó así desde antes de la Ronda 15, cuando se lo
//     restringió para todo lo demás.
//   - admin_general / directora_operaciones: mismo filtro SI tienen
//     alguna sucursal puntual asignada (por si alguna vez se usa para
//     alguien con alcance acotado); si no tienen NINGUNA sucursal
//     asignada -- el caso normal hoy, supervisión de toda la cadena --
//     "sin asignar" se interpreta como "todas", así que reciben el aviso
//     igual, sin filtrar. Esto es una decisión de negocio (preferencia de
//     Rocío), no algo que ya estuviera definido en otro lado del código.
//
// Se duplica (en vez de compartirse) en cada archivo que genera avisos,
// con el mismo criterio de "módulos separados" que ya usa el resto de la
// app (ver el comentario de notifyRutinaTerminadaFromTask más abajo).
async function sucursalScopedManagementIds(sucursalId, excludeUserId) {
  const rows = await db.all(
    `SELECT id FROM users WHERE role IN ('admin_general', 'directora_operaciones', 'gerente_operaciones') AND active = 1 AND id != ?`,
    [excludeUserId]
  );
  const out = [];
  for (const u of rows) {
    const assigned = await userSucursalIds(u.id);
    if (assigned.length === 0) { out.push(u.id); continue; }
    if (assigned.includes(Number(sucursalId))) out.push(u.id);
  }
  return out;
}

async function isAssignee(taskId, userId) {
  const row = await db.get('SELECT 1 FROM task_assignees WHERE task_id = ? AND user_id = ?', [taskId, userId]);
  return !!row;
}

// Ronda 7, punto 8: delegar una SUBtarea a otro Staff (campo
// "assigned_to" de subtasks) nunca agregaba a esa persona a
// task_assignees de la tarea PRINCIPAL — así que la tarea (y la subtarea
// delegada) directamente no le aparecía en su tablero/"Asignadas a mí"
// (GET /api/tasks, para Staff, filtra por task_assignees — ver más
// arriba). Se la agrega como asignada a la tarea principal al delegarle
// una subtarea, si todavía no lo estaba; nunca se la quita después (si se
// la re-delega a otra persona o se le quita la delegación), porque sacarle
// el acceso a una tarea en la que ya participó traería más problemas
// (perder historial/acceso) que dejarla con una asignación de más.
// Ronda 8, punto A1: la fila nueva queda marcada via_subtask=1 (agregada
// SOLO por esta delegación, no por una asignación directa) — si la persona
// YA estaba en task_assignees por otro motivo (asignación directa o ya
// tenía otra subtarea delegada), no se toca esa fila ni su via_subtask.
async function ensureAssignee(taskId, userId) {
  if (!userId) return;
  const row = await db.get('SELECT 1 FROM task_assignees WHERE task_id = ? AND user_id = ?', [taskId, userId]);
  if (!row) await db.run('INSERT INTO task_assignees (task_id, user_id, via_subtask) VALUES (?, ?, 1)', [taskId, userId]);
}

// Ronda 8, punto A1: al borrar una subtarea delegada, o redelegarla a otra
// persona, quien tenía esa delegación puede quedar sin ningún motivo para
// seguir en la tarea principal. Se la saca de task_assignees SOLO si (1)
// nunca fue agregada de forma DIRECTA (via_subtask = 0 — asignación
// explícita por "Asignados", delegación de la tarea completa, o una tarea
// recurrente que copia asignados) y (2) ya no le queda NINGUNA OTRA
// subtarea delegada en esa misma tarea. Los comentarios y fotos que haya
// dejado no se tocan (no dependen de task_assignees).
async function maybeRemoveAssignee(taskId, userId) {
  if (!userId) return;
  const row = await db.get('SELECT via_subtask FROM task_assignees WHERE task_id = ? AND user_id = ?', [taskId, userId]);
  if (!row || !row.via_subtask) return;
  const otherSubtask = await db.get(
    'SELECT 1 FROM subtasks WHERE task_id = ? AND assigned_to = ?',
    [taskId, userId]
  );
  if (otherSubtask) return;
  await db.run('DELETE FROM task_assignees WHERE task_id = ? AND user_id = ?', [taskId, userId]);
}

// Ronda 11, punto 3: ESTA función (notifySubtaskDelegate, "Te delegaron
// una subtarea") se ELIMINA a propósito -- delegar una subtarea ya no
// manda ninguna notificación al panel. El aviso de que hay algo nuevo lo
// sigue dando la tarjeta de la tarea en el tablero (queda marcada "Nueva"/
// sin leer hasta que la persona la abre, ver task_reads) -- eso no cambia.
// Las notificaciones ya mandadas con este título, de antes de este
// cambio, se borran una sola vez en schema.js
// (deleteExistingAssignmentNotifications). Ver INFORME_RONDA_11.md, punto 3.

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
  if (!target || !roles.isOpsStaff(target.role)) return 'Elegí un Staff de Operaciones válido';
  // Ronda 15, punto 1: área y sucursal se chequean por separado — Gerente de
  // Operaciones sigue sin restricción de ÁREA, pero ahora SÍ de sucursal.
  if (!roles.isAdmin(delegator.role) && !roles.isOpsUnrestricted(delegator.role)) {
    const okArea = await userHasAreaAccess(assignedTo, task.area_id);
    if (!okArea) return 'Ese Staff no pertenece a tu área';
  }
  if (!roles.isAdmin(delegator.role) && !roles.isSucursalUnrestricted(delegator.role)) {
    const okSucursal = await userHasSucursalAccess(assignedTo, task.sucursal_id);
    if (!okSucursal) return 'Ese Staff no pertenece a tu sucursal';
  }
  return null;
}

// Ronda 7, punto 7: un Supervisor que RECIBIÓ una tarea (está asignado,
// pero no la creó) puede delegarla COMPLETA a un Staff propio — mismo
// criterio de "a quién" que ya usa validateSubtaskDelegate (Staff de
// Operaciones de su misma área y sucursal), pero para la lista completa de
// asignados de la tarea principal en vez de un responsable de subtarea.
async function validateFullTaskDelegate(delegator, assigneeIds, task) {
  const ids = [...new Set((assigneeIds || []).map(Number).filter((n) => !Number.isNaN(n)))];
  if (ids.length === 0) return 'Elegí a quién le delegás la tarea';
  for (const uid of ids) {
    const target = await db.get('SELECT * FROM users WHERE id = ? AND active = 1', [uid]);
    if (!target || !roles.isOpsStaff(target.role)) return 'Solo podés delegar la tarea completa a un Staff de Operaciones';
    const okArea = await userHasAreaAccess(uid, task.area_id);
    const okSucursal = await userHasSucursalAccess(uid, task.sucursal_id);
    if (!okArea || !okSucursal) return 'Ese Staff no pertenece a tu área o sucursal';
  }
  return null;
}
// Nota: validateFullTaskDelegate se usa SOLO desde el camino de Supervisor
// (ver comentario de findRestrictedAssignee más abajo: "ya están
// condicionadas a user.role === 'supervisor'"), nunca desde Gerente de
// Operaciones, así que no necesitaba el mismo split área/sucursal que
// validateSubtaskDelegate — Supervisor ya estaba acotado en ambas de antes.

// Un Supervisor no puede asignar tareas a Gerente de Operaciones / Admin
// General, ni borrar una tarea que alguno de ellos creó. Devuelve el id del
// primer asignado "prohibido" encontrado, o null si la lista es válida.
// Las dos llamadas a esta función (más abajo) ya están condicionadas a
// "user.role === 'supervisor'" — así que esta función SOLO corre cuando
// quien asigna es un Supervisor. Ronda 7, punto 3: la jerarquía ahora dice
// que un Supervisor únicamente puede asignar a Staff (ni siquiera a otro
// Supervisor) — se agrega 'supervisor' a la lista de roles prohibidos
// ACÁ, en esta función puntual, en vez de tocar
// roles.OPS_SUPERVISOR_RESTRICTED_ROLES (esa constante se usa en otros
// lugares con un significado distinto — ej. quién creó una tarea — y
// agregarle 'supervisor' ahí ensancharía esas otras reglas sin que se haya
// pedido).
async function findRestrictedAssignee(assigneeIds) {
  const ids = [...new Set((assigneeIds || []).map(Number).filter((n) => !Number.isNaN(n)))];
  if (ids.length === 0) return null;
  const restrictedRoles = [...roles.OPS_SUPERVISOR_RESTRICTED_ROLES, 'supervisor'];
  // Ronda 6: OPS_SUPERVISOR_RESTRICTED_ROLES pasó a tener 3 roles (se sumó
  // directora_operaciones) — los placeholders de "role IN (...)" tienen que
  // generarse según su longitud real, nunca hardcodeados, o rompe con
  // "column index out of range" apenas la lista cambie de tamaño otra vez.
  const rows = await db.all(
    `SELECT id FROM users WHERE id IN (${ids.map(() => '?').join(',')}) AND role IN (${restrictedRoles.map(() => '?').join(',')})`,
    [...ids, ...restrictedRoles]
  );
  return rows.length > 0 ? rows[0].id : null;
}

// Admin General / Gerente de Operaciones: acceso total a ÁREAS (esto no
// cambió en la Ronda 15 — no se pidió restringir área, solo sucursal).
// Resto (Supervisor, Gerente de Mantenimiento sin áreas propias, Staff):
// solo dentro de sus áreas asignadas.
async function canAccessArea(user, areaId) {
  if (roles.isAdmin(user.role) || roles.isOpsUnrestricted(user.role)) return true;
  const allowed = await userAreaIds(user.id);
  return allowed.includes(Number(areaId));
}

// Igual que canAccessArea, pero para sucursales. Ronda 15, punto 1: ahora
// usa isSucursalUnrestricted (SOLO Admin/Directora) en vez de
// isOpsUnrestricted — Gerente de Operaciones deja de tener acceso total acá
// y pasa a necesitar la sucursal asignada en user_sucursales, igual que un
// Supervisor.
async function canAccessSucursal(user, sucursalId) {
  if (roles.isAdmin(user.role) || roles.isSucursalUnrestricted(user.role)) return true;
  if (!sucursalId) return true;
  const allowed = await userSucursalIds(user.id);
  return allowed.includes(Number(sucursalId));
}

// Ronda 22, punto 3.1: misma regla que GET /api/sucursales (la lista que
// ofrece el formulario de tarea personal).
async function canPickPersonalSucursal(user, sucursalId) {
  const suc = await db.get('SELECT id, is_system FROM sucursales WHERE id = ?', [sucursalId]);
  if (!suc || suc.is_system) return false;
  if (roles.isSucursalUnrestricted(user.role) || roles.MAINT_MANAGE_ROLES.includes(user.role)) return true;
  const allowed = await userSucursalIds(user.id);
  return allowed.includes(Number(sucursalId));
}

// Una tarea es accesible si el usuario tiene acceso a su área Y a su
// sucursal (así los tableros de cada sucursal quedan realmente separados).
// Las tareas personales (Mi Tablero) son 100% privadas de su dueño: ni
// siquiera Gerencia puede verlas, así se mantiene la misma privacidad que
// tenía el tablero personal antes de reusar la tabla de tareas normal.
// Ronda 15, punto 1: se saca el atajo "isOpsUnrestricted => true" que había
// acá — canAccessArea y canAccessSucursal ya resuelven cada uno su propio
// alcance (Admin/Directora pasan los dos sin restricción; Gerente de
// Operaciones pasa el de área pero ahora SÍ es evaluado en el de sucursal).
async function canAccessTask(user, task) {
  if (task.is_personal) return task.owner_id === user.id;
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
// Tareas recurrentes (Ronda 8, punto A4 — reemplaza por completo el
// mecanismo de la Ronda 4/5, que solo generaba la próxima ocurrencia al
// COMPLETAR la anterior). Ahora las ocurrencias se generan por FECHA,
// aunque la anterior haya quedado sin completar (queda "vencida", a la
// vista, en vez de tapar a la siguiente) — y de forma idempotente: se
// recalculan todas las fechas que debería tener la tarea raíz desde su
// due_date original hasta "hoy" (o hasta recurrence_until si es antes), y
// se crea una fila nueva solo para las que todavía no existen. Se corre
// cada vez que se abre un tablero (ver ensureAllRecurrencesUpToDate, GET
// /api/tasks) — no hace falta un cron porque alcanza con que alguien entre
// a mirar. Todo en UTC para no depender de la zona horaria del servidor.
// ---------------------------------------------------------------------
function parseDateUTC(str) {
  const d = new Date(`${str}T00:00:00Z`);
  return isNaN(d) ? null : d;
}
function toDateStr(d) {
  return d.toISOString().slice(0, 10);
}
// Ronda 8, puntos A2/A3: timestamp "ahora" en el MISMO formato que usa
// SQLite para sus columnas `created_at` (DEFAULT (datetime('now')), que
// da "YYYY-MM-DD HH:MM:SS" en UTC, sin milisegundos y con espacio en vez
// de "T"). task_reads.last_opened_at se compara contra task_comments
// .created_at con un simple ">" de texto (son columnas TEXT en SQLite):
// si acá se guardara new Date().toISOString() ("...T...Z"), la comparación
// de texto sale mal, porque el caracter "T" (0x54) es "mayor" que el
// espacio (0x20) en el mismo lugar de la fecha, así que CUALQUIER
// last_opened_at en formato ISO queda "después" de CUALQUIER created_at
// en formato sqlite aunque en realidad sea anterior — los comentarios
// nunca se marcarían como no leídos. Usando este mismo formato en los dos
// lados, la comparación de texto sí coincide con el orden cronológico
// real (además funciona igual de bien como TIMESTAMP en Postgres).
function nowSqlTimestamp() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}
// Lunes de la semana que contiene `d` (ancla arbitraria pero fija, para
// calcular paridad de semanas en 'quincenal' — no depende de en qué día de
// la semana caiga la fecha de referencia).
function startOfWeekUTC(d) {
  const copy = new Date(d);
  const day = copy.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setUTCDate(copy.getUTCDate() + diff);
  return copy;
}
// n-ésimo (1..4) o último (-1) día de la semana `weekday` (0=domingo) de un
// mes dado. Devuelve null si ese mes no tiene, por ejemplo, un "quinto
// lunes" (ordinal fuera de rango).
function nthWeekdayOfMonth(year, month, weekday, ordinal) {
  if (ordinal === -1) {
    const last = new Date(Date.UTC(year, month, 0));
    const diff = (last.getUTCDay() - weekday + 7) % 7;
    last.setUTCDate(last.getUTCDate() - diff);
    return last;
  }
  const first = new Date(Date.UTC(year, month - 1, 1));
  const diff = (weekday - first.getUTCDay() + 7) % 7;
  const day = 1 + diff + (ordinal - 1) * 7;
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > lastDayOfMonth) return null;
  return new Date(Date.UTC(year, month - 1, day));
}
function nextNthWeekdayOfMonth(fromDate, weekday, ordinal) {
  let year = fromDate.getUTCFullYear();
  let month = fromDate.getUTCMonth() + 1;
  for (let i = 0; i < 12; i++) {
    month += 1;
    if (month > 12) { month = 1; year += 1; }
    const found = nthWeekdayOfMonth(year, month, weekday, ordinal);
    if (found) return toDateStr(found);
  }
  return null;
}
// Próxima fecha después de `currentDueDate`, según la regla de `root`
// (recurrence_freq/weekdays/month_mode/weekday/week_ordinal) — SIEMPRE
// ancladas a root.due_date (el día del mes, el mes del año, o la paridad
// de semana de 'quincenal' nunca "derivan" de qué ocurrencia se haya
// generado último).
function computeNextDueDate(currentDueDate, root) {
  const d = parseDateUTC(currentDueDate);
  const anchor = parseDateUTC(root.due_date);
  if (!d || !anchor) return null;
  const freq = root.recurrence_freq;
  if (freq === 'diaria') {
    d.setUTCDate(d.getUTCDate() + 1);
    return toDateStr(d);
  }
  if (freq === 'semanal' || freq === 'quincenal') {
    let days = (root.recurrence_weekdays || '').split(',').map((n) => Number(n)).filter((n) => !Number.isNaN(n));
    if (days.length === 0) days = [anchor.getUTCDay()];
    const anchorWeekStart = startOfWeekUTC(anchor);
    for (let add = 1; add <= 21; add++) {
      const candidate = new Date(d);
      candidate.setUTCDate(candidate.getUTCDate() + add);
      if (!days.includes(candidate.getUTCDay())) continue;
      if (freq === 'quincenal') {
        const weeksSinceAnchor = Math.round((startOfWeekUTC(candidate) - anchorWeekStart) / (7 * 86400000));
        if (((weeksSinceAnchor % 2) + 2) % 2 !== 0) continue; // solo semanas "pares" desde la fecha ancla
      }
      return toDateStr(candidate);
    }
    return null;
  }
  if (freq === 'mensual') {
    if (root.recurrence_month_mode === 'nth_weekday' && root.recurrence_weekday != null && root.recurrence_week_ordinal != null) {
      return nextNthWeekdayOfMonth(d, Number(root.recurrence_weekday), Number(root.recurrence_week_ordinal));
    }
    const anchorDay = anchor.getUTCDate();
    const next = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    const lastDayNextMonth = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(anchorDay, lastDayNextMonth));
    return toDateStr(next);
  }
  if (freq === 'anual') {
    const next = new Date(Date.UTC(d.getUTCFullYear() + 1, anchor.getUTCMonth(), 1));
    const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(anchor.getUTCDate(), lastDay));
    return toDateStr(next);
  }
  return null;
}

// Todas las fechas de ocurrencia (estrictamente posteriores a root.due_date)
// hasta `horizon` (inclusive) o recurrence_until, lo que sea antes.
function computeOccurrenceDates(root, horizon) {
  const dates = [];
  let current = root.due_date;
  let guard = 0;
  const limit = root.recurrence_until && root.recurrence_until < horizon ? root.recurrence_until : horizon;
  while (guard++ < 1000) {
    const next = computeNextDueDate(current, root);
    if (!next || next > limit) break;
    dates.push(next);
    current = next;
  }
  return dates;
}

// Crea la ocurrencia de la fecha `date` para la tarea raíz `root`: copia
// título/descripción/prioridad/turno/área/sucursal (o is_personal/owner_id
// si es una tarea personal) y:
//  - Ronda 13, punto 3: copia SIEMPRE los asignados ACTUALES de la raíz (ya
//    no depende de recurrence_copy_assignees). Antes, por default, una
//    ocurrencia nueva quedaba "Sin asignar" a propósito -- eso era
//    justamente lo que, con generación de muchos días atrasados a la vez
//    (ver ensureRecurrenceOccurrences), inundaba esa columna de copias de
//    la misma tarea. recurrence_copy_assignees se deja en el esquema por
//    compatibilidad con datos existentes, pero ya no se usa para decidir
//    esto.
//  - SIEMPRE copia el checklist (subtareas) de la raíz, sin marcar.
// Devuelve false (y no crea nada) si ya existe una ocurrencia para esa
// fecha -- ajuste post-Ronda 11: dos pedidos concurrentes pueden llegar
// hasta acá los dos pensando que falta (ver ensureRecurrenceOccurrences),
// así que el índice tasks_recurrence_occurrence_uidx (schema.js) es la
// única garantía real; esto solo evita que el segundo pedido explote con
// un error 500 en vez de simplemente no duplicar nada.
async function createRecurrenceOccurrence(root, date) {
  let result;
  try {
    result = await db.run(
      `INSERT INTO tasks (area_id, sucursal_id, title, description, priority, shift, created_by,
         recurrence_freq, recurrence_weekdays, recurrence_until, recurrence_root_id,
         recurrence_month_mode, recurrence_weekday, recurrence_week_ordinal, recurrence_copy_assignees,
         is_personal, owner_id, objective_id, due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        root.area_id, root.sucursal_id, root.title, root.description, root.priority, root.shift, root.created_by,
        root.recurrence_freq, root.recurrence_weekdays, root.recurrence_until, root.id,
        root.recurrence_month_mode, root.recurrence_weekday, root.recurrence_week_ordinal, root.recurrence_copy_assignees ? 1 : 0,
        root.is_personal, root.owner_id, root.objective_id, date,
      ]
    );
  } catch (e) {
    if (isUniqueViolation(e)) return false;
    throw e;
  }
  const newId = result.lastInsertRowid;
  // setAssignees (no una inserción manual) para que, además de
  // task_assignees, quede sincronizado assignee_id -- el mismo campo que
  // la Ronda 10 ya tuvo que reparar porque algo lo dejaba desactualizado.
  const assignees = await db.all('SELECT user_id FROM task_assignees WHERE task_id = ?', [root.id]);
  await setAssignees(newId, assignees.map((a) => a.user_id));
  const subtasks = await db.all('SELECT title, position FROM subtasks WHERE task_id = ? ORDER BY position, id', [root.id]);
  for (const s of subtasks) {
    await db.run('INSERT INTO subtasks (task_id, title, position, created_by) VALUES (?, ?, ?, ?)', [newId, s.title, s.position, root.created_by]);
  }
  // Mismo criterio que al crear una tarea a mano (ver POST /api/tasks): el
  // creador "ya la conoce" apenas se genera, no hace falta que le aparezca
  // como "Nueva" (ver A2) una tarea que es, en rigor, su propia recurrencia.
  if (root.created_by) {
    const now = nowSqlTimestamp();
    // Ronda 13, punto 1 (auditoría de catches silenciosos): esto es
    // cosmético (como mucho, al creador le aparece "Nueva" en su propia
    // ocurrencia recurrente) así que una falla acá no debe frenar la
    // creación de la ocurrencia -- pero antes el catch vacío no dejaba
    // ningún rastro. Ahora, si falla, se loguea (nunca en silencio).
    await db.run(
      'INSERT INTO task_reads (task_id, user_id, read_at, last_opened_at) VALUES (?, ?, ?, ?)',
      [newId, root.created_by, now, now]
    ).catch((e) => console.error('createRecurrenceOccurrence: no se pudo marcar como leída para el creador', e.message));
  }
  return true;
}

// Para UNA tarea raíz: genera la ocurrencia de HOY si falta (nunca fechas
// pasadas -- ver nota de Ronda 13, punto 3 más abajo).
async function ensureRecurrenceOccurrences(root) {
  if (!root.recurrence_freq || !root.due_date) return;
  const today = toDateStr(new Date());
  const dates = computeOccurrenceDates(root, today);
  if (dates.length === 0) return;
  const existing = await db.all(
    'SELECT due_date FROM tasks WHERE (recurrence_root_id = ? OR id = ?)',
    [root.id, root.id]
  );
  const existingSet = new Set(existing.map((r) => r.due_date));
  // Ronda 13, punto 3: fechas que alguien borró a propósito (ver
  // recordRecurrenceException/DELETE /api/tasks/:id?scope=occurrence) nunca
  // se vuelven a generar.
  const exceptions = await db.all(
    'SELECT excluded_date FROM recurrence_exceptions WHERE root_id = ?',
    [root.id]
  );
  const exceptionSet = new Set(exceptions.map((r) => r.excluded_date));
  for (const date of dates) {
    if (existingSet.has(date)) continue;
    if (exceptionSet.has(date)) continue;
    // Ronda 13, punto 3: antes, computeOccurrenceDates(root, today) podía
    // devolver MUCHAS fechas pasadas (si nadie abrió el tablero/calendario
    // en varios días, o si la tarea recurrente se creó con una fecha de
    // inicio vieja) y este loop las creaba TODAS de una -- eso era
    // exactamente lo que llenaba "Sin asignar" de copias de "Reseñas de
    // Google" con fechas distintas. De ahora en más, una fecha pasada nunca
    // se materializa: se saltea en silencio (no hace falta "la tarea de
    // ayer que nadie hizo", ya pasó) y solo se genera la ocurrencia de HOY.
    if (date < today) continue;
    await createRecurrenceOccurrence(root, date);
    existingSet.add(date);
  }
}

// Ronda 13, punto 3: registra que una fecha de una serie recurrente fue
// borrada a propósito, para que ensureRecurrenceOccurrences nunca la vuelva
// a crear.
async function recordRecurrenceException(rootId, date) {
  if (!date) return;
  await db.run(
    'INSERT INTO recurrence_exceptions (root_id, excluded_date) VALUES (?, ?)',
    [rootId, date]
  ).catch((e) => {
    if (!isUniqueViolation(e)) throw e; // ya estaba registrada, no es un problema
  });
}

// Ronda 13, punto 3: borra SOLO una fecha puntual de una serie recurrente,
// dejando el resto de la serie viva y generando las próximas repeticiones
// con normalidad.
//  - Si `task` es una ocurrencia ya generada (tiene recurrence_root_id):
//    caso simple, se borra esa fila y se registra la excepción bajo su raíz.
//  - Si `task` es la RAÍZ (tiene la config de recurrencia encima), borrarla
//    sin más rompería la serie entera (la config de recurrencia vive en esa
//    fila). En ese caso, se "asciende" la ocurrencia ya generada más
//    próxima a nueva raíz (copiándole la config de recurrencia) antes de
//    borrar la fila vieja, para que la serie siga generando las próximas
//    fechas igual que antes. Si todavía no había ninguna otra ocurrencia
//    generada, no hay nada para ascender -- en ese caso "borrar solo esta"
//    es, en los hechos, borrar la serie completa (todavía no generó ninguna
//    otra fecha para seguir viva).
async function deleteSingleRecurrenceOccurrence(task) {
  if (task.recurrence_root_id) {
    await recordRecurrenceException(task.recurrence_root_id, task.due_date);
    await db.run('DELETE FROM tasks WHERE id = ?', [task.id]);
    return;
  }
  const nextOccurrence = await db.get(
    'SELECT * FROM tasks WHERE recurrence_root_id = ? ORDER BY due_date ASC LIMIT 1',
    [task.id]
  );
  await recordRecurrenceException(task.id, task.due_date);
  if (!nextOccurrence) {
    await db.run('DELETE FROM tasks WHERE id = ?', [task.id]);
    return;
  }
  await db.run(
    `UPDATE tasks SET recurrence_freq = ?, recurrence_weekdays = ?, recurrence_until = ?,
       recurrence_month_mode = ?, recurrence_weekday = ?, recurrence_week_ordinal = ?,
       recurrence_copy_assignees = ?, recurrence_root_id = NULL
     WHERE id = ?`,
    [
      task.recurrence_freq, task.recurrence_weekdays, task.recurrence_until,
      task.recurrence_month_mode, task.recurrence_weekday, task.recurrence_week_ordinal,
      task.recurrence_copy_assignees, nextOccurrence.id,
    ]
  );
  // El resto de las ocurrencias (y las excepciones ya registradas) de la
  // raíz vieja pasan a depender de la nueva -- en ese orden, DESPUÉS de
  // haber dejado a nextOccurrence con recurrence_root_id = NULL arriba, así
  // que este UPDATE masivo no la vuelve a tocar a ella.
  await db.run('UPDATE tasks SET recurrence_root_id = ? WHERE recurrence_root_id = ?', [nextOccurrence.id, task.id]);
  await db.run('UPDATE recurrence_exceptions SET root_id = ? WHERE root_id = ?', [nextOccurrence.id, task.id]);
  await db.run('DELETE FROM tasks WHERE id = ?', [task.id]);
}

// Se corre cada vez que se pide la lista de tareas (board/Mi Tablero): mira
// TODAS las tareas raíz recurrentes del sistema (son pocas — una app de un
// solo cine) y genera lo que les falte. Idempotente: si ya estaban todas
// generadas, no hace nada.
// Chequeo de rendimiento: este barrido corría en CADA apertura de un tablero
// y hacía 2 consultas por cada serie recurrente. Lo que genera depende solo
// de las series y de la fecha de hoy, así que alcanza con correrlo una vez
// por día y volver a correrlo cuando cambia algo de tareas (cualquier
// POST/PATCH/DELETE de este archivo llama a invalidateRecurrenceSweep). El
// resultado es el mismo que antes.
let recurrenceSweptDay = null;
// Cuenta los cambios: si entra uno mientras un barrido está corriendo, ese
// barrido no se da por bueno y el próximo pedido lo repite.
let recurrenceSweepGen = 0;
function invalidateRecurrenceSweep() { recurrenceSweptDay = null; recurrenceSweepGen += 1; }
async function ensureAllRecurrencesUpToDate() {
  const today = toDateStr(new Date());
  if (recurrenceSweptDay === today) return;
  const gen = recurrenceSweepGen;
  const roots = await db.all(
    `SELECT * FROM tasks WHERE recurrence_freq IS NOT NULL AND recurrence_root_id IS NULL AND due_date IS NOT NULL`
  );
  for (const root of roots) {
    await ensureRecurrenceOccurrences(root);
  }
  if (gen === recurrenceSweepGen) recurrenceSweptDay = today;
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
// Ronda 8, puntos A2/A3: `viewerId` agrega dos campos más por tarea, sin
// queries por tarea (mismo criterio de la Ronda 5 de arriba): "unread"
// (todavía no la leyó ESTE usuario — para la marca "Nueva" de las
// tarjetas) y "unread_comments" (cuántos comentarios hay después de la
// última vez que ESTE usuario abrió el detalle, sin contar los que escribió
// él mismo).
async function attachExtras(tasks, viewerId) {
  if (tasks.length === 0) return tasks;
  const ids = tasks.map((t) => t.id);
  const placeholders = ids.map(() => '?').join(',');
  // Ronda 10, punto 3: se agrega `assigneeReadRows` — a diferencia de
  // `readRows` (de abajo, que solo dice si EL VIEWER leyó, para la marca
  // "Nueva"), esto trae el read_at de TODOS los asignados de estas tareas,
  // sin filtrar por viewer, para poder armar el indicador azul/verde "por
  // asignado" en la tarjeta sin una query por tarea (mismo criterio de
  // "agrupado, una sola consulta" que ya usa el resto de esta función).
  const [assigneeRows, subtaskRows, imgRows, cmRows, readRows, unreadCommentRows, assigneeReadRows] = await Promise.all([
    db.all(
      `SELECT ta.task_id AS task_id, u.id AS id, u.name AS name
       FROM task_assignees ta JOIN users u ON u.id = ta.user_id
       WHERE ta.task_id IN (${placeholders}) ORDER BY u.name`,
      ids
    ),
    db.all(`SELECT task_id, completed FROM subtasks WHERE task_id IN (${placeholders})`, ids),
    db.all(`SELECT task_id, COUNT(*) AS c FROM task_images WHERE task_id IN (${placeholders}) GROUP BY task_id`, ids),
    db.all(`SELECT task_id, COUNT(*) AS c FROM task_comments WHERE task_id IN (${placeholders}) GROUP BY task_id`, ids),
    viewerId
      ? db.all(`SELECT task_id FROM task_reads WHERE task_id IN (${placeholders}) AND user_id = ?`, [...ids, viewerId])
      : Promise.resolve([]),
    viewerId
      ? db.all(
          `SELECT tc.task_id, COUNT(*) AS c FROM task_comments tc
           LEFT JOIN task_reads tr ON tr.task_id = tc.task_id AND tr.user_id = ?
           WHERE tc.task_id IN (${placeholders}) AND tc.user_id != ?
             AND (tr.last_opened_at IS NULL OR tc.created_at > tr.last_opened_at)
           GROUP BY tc.task_id`,
          [viewerId, ...ids, viewerId]
        )
      : Promise.resolve([]),
    db.all(`SELECT task_id, user_id, read_at FROM task_reads WHERE task_id IN (${placeholders})`, ids),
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
  const readSet = new Set(readRows.map((r) => r.task_id));
  const unreadCommentsByTask = new Map(unreadCommentRows.map((r) => [r.task_id, Number(r.c)]));
  const readAtByTaskUser = new Map(assigneeReadRows.map((r) => [`${r.task_id}:${r.user_id}`, r.read_at]));

  for (const t of tasks) {
    const assignees = (assigneesByTask.get(t.id) || []).map((r) => ({ id: r.id, name: r.name }));
    t.assignees = assignees;
    const subtasks = subtasksByTask.get(t.id) || [];
    t.subtask_total = subtasks.length;
    t.subtask_done = subtasks.filter((s) => s.completed).length;
    t.progress = computeProgress(t.status, subtasks);
    t.image_count = imgByTask.get(t.id) || 0;
    t.comment_count = cmByTask.get(t.id) || 0;
    t.unread = viewerId ? !readSet.has(t.id) : false;
    t.unread_comments = viewerId ? (unreadCommentsByTask.get(t.id) || 0) : 0;
    // Ronda 10, punto 3: indicador de lectura POR ASIGNADO — se basa
    // únicamente en read_at de los ASIGNADOS (pedido explícito: que el
    // creador, un supervisor o un gerente la abran no cuenta). "all_read"
    // es true solo cuando TODOS los asignados ya la leyeron, para el
    // círculo verde; si hay al menos uno sin leer, el frontend usa
    // "read/total" para mostrar "2/3".
    const details = assignees.map((a) => ({ id: a.id, name: a.name, read_at: readAtByTaskUser.get(`${t.id}:${a.id}`) || null }));
    const readCount = details.filter((d) => d.read_at).length;
    t.assignee_reads = { total: details.length, read: readCount, all_read: details.length > 0 && readCount === details.length, details };
  }
  return tasks;
}

async function setAssignees(taskId, assigneeIds) {
  await db.run('DELETE FROM task_assignees WHERE task_id = ?', [taskId]);
  const ids = [...new Set((assigneeIds || []).map(Number).filter((n) => !Number.isNaN(n)))];
  // Ronda 8, punto A1: esto es siempre una asignación DIRECTA (alguien con
  // gestión guardó "Asignados", delegó la tarea completa, o una tarea
  // recurrente copió sus asignados) — via_subtask=0, para que borrar una
  // subtarea delegada después nunca le toque el acceso a esta gente.
  for (const uid of ids) {
    await db.run('INSERT INTO task_assignees (task_id, user_id, via_subtask) VALUES (?, ?, 0)', [taskId, uid]);
  }
  // Mantenemos assignee_id (el primero) solo por compatibilidad con datos viejos.
  await db.run('UPDATE tasks SET assignee_id = ? WHERE id = ?', [ids[0] ?? null, taskId]);
}

// Ronda 8, punto A3: esto mandaba una notificación al módulo de
// Notificaciones cada vez que alguien comentaba una tarea.
// Ronda 10, punto 4 — CORRECCIÓN (pedido explícito: "sacar la notificación
// por comentario nuevo... los comentarios NO van al módulo de
// Notificaciones"): se reemplaza por el globito de "sin leer" en la propia
// tarjeta (ver unread_comments en attachExtras, más arriba, que ya existía
// desde la Ronda 8 para la marca de "Nueva" y ahora además alimenta ese
// globito) — esta función queda sin uso y SIN llamarse desde ningún lado;
// se deja el nombre comentado acá, no una función viva, para que quien
// busque "notifyNewComment" en el código encuentre esta nota en vez de
// código muerto.

// Ronda 8, punto A2: registra que `userId` leyó la tarea `taskId` — primera
// vez (read_at, nunca se pisa después, es "cuándo la leyó por primera
// vez") y "última apertura" (last_opened_at, se actualiza siempre: de ahí
// sale qué comentarios son "nuevos" para cada quien).
// Ronda 9, punto 1: devuelve si esta llamada fue la PRIMERA lectura (hubo
// que insertar, no solo actualizar). Ronda 10, punto 3: ya no dispara
// ninguna notificación (ver nota donde antes estaba notifyTaskFirstRead) —
// el valor de retorno queda sin usar en el caller, se mantiene por si hace
// falta más adelante y porque no cuesta nada mantenerlo.
async function markTaskRead(taskId, userId) {
  const now = nowSqlTimestamp();
  const existing = await db.get('SELECT 1 FROM task_reads WHERE task_id = ? AND user_id = ?', [taskId, userId]);
  if (existing) {
    await db.run('UPDATE task_reads SET last_opened_at = ? WHERE task_id = ? AND user_id = ?', [now, taskId, userId]);
    return false;
  }
  await db.run(
    'INSERT INTO task_reads (task_id, user_id, read_at, last_opened_at) VALUES (?, ?, ?, ?)',
    [taskId, userId, now, now]
  );
  return true;
}

// Ronda 9, punto 1: esto mandaba, la primera vez que un asignado abría la
// tarea, una notificación "[Nombre] leyó la tarea" al módulo de
// Notificaciones.
// Ronda 10, punto 3 — CORRECCIÓN (pedido explícito: "sacar la notificación
// '[Nombre] leyó la tarea'... este aviso NO va al módulo de
// Notificaciones"): se reemplaza por el indicador azul/verde por asignado
// en la propia tarjeta (ver reads_summary en attachExtras, más arriba) —
// se puede ver de un vistazo quién leyó sin generar una notificación por
// cada apertura. markTaskRead() sigue registrando read_at/last_opened_at
// como siempre (eso alimenta tanto el indicador de la tarjeta como el
// "Leída por" del detalle, con fecha y hora de Argentina) — lo único que
// se saca es el aviso al módulo de Notificaciones.

// Ronda 8, punto A4: valida también el modo mensual nuevo ("primer/último X
// del mes" — recurrence_month_mode = 'nth_weekday'), que necesita día de la
// semana (0-6) y el ordinal (1..4, o -1 = "última"). El modo 'dia' (default,
// el de siempre) no necesita nada más que due_date, como antes.
function validateRecurrence({ recurrence_freq, due_date, recurrence_until, recurrence_month_mode, recurrence_weekday, recurrence_week_ordinal }) {
  if (!recurrence_freq) return null;
  if (!RECURRENCE_FREQS.includes(recurrence_freq)) return 'Frecuencia de repetición inválida';
  if (!due_date) return 'Una tarea recurrente necesita una fecha límite inicial';
  if (!recurrence_until) return 'Una tarea recurrente necesita fecha de fin ("hasta")';
  if (recurrence_until < due_date) return 'La fecha de fin no puede ser anterior a la fecha límite';
  if (recurrence_freq === 'mensual' && recurrence_month_mode === 'nth_weekday') {
    const weekday = Number(recurrence_weekday);
    const ordinal = Number(recurrence_week_ordinal);
    if (Number.isNaN(weekday) || weekday < 0 || weekday > 6) return 'Elegí un día de la semana válido';
    if (![1, 2, 3, 4, -1].includes(ordinal)) return 'Elegí "primera/segunda/tercera/cuarta" o "última" semana del mes';
  }
  return null;
}

// ---------------------------------------------------------------------
// Ronda 9, punto 2: cuando una tarea tiene rutina_instance_id (la creó una
// asignación de rutina de Staff — ver routes/rutinas.js), completarla
// tiene que respetar las mismas dos reglas que ya tenía el botón
// "Terminar" de Rutinas antes de que Staff dejara de usar esa pantalla:
// checklist completo (ahora son las subtareas de esta misma tarea) y foto
// si la rutina la exige. OJO: POST /api/tasks/:id/images está vedado para
// cualquier Staff (ver ese endpoint) — la única forma que Staff tiene de
// adjuntar una foto a SU tarea es un comentario con imagen (sección 9,
// ronda 7: task_comments.image_data_url), así que la foto obligatoria se
// busca en los DOS lugares. Solo se exige al completar, nunca para
// pendiente/en_progreso.
// ---------------------------------------------------------------------
async function findLatestTaskPhoto(taskId) {
  const fromComment = await db.get(
    'SELECT image_data_url AS data_url FROM task_comments WHERE task_id = ? AND image_data_url IS NOT NULL ORDER BY id DESC LIMIT 1',
    [taskId]
  );
  if (fromComment) return fromComment.data_url;
  const fromImage = await db.get('SELECT data_url FROM task_images WHERE task_id = ? ORDER BY id DESC LIMIT 1', [taskId]);
  return fromImage ? fromImage.data_url : null;
}
async function validateRutinaLinkedCompletion(task, newStatus) {
  if (newStatus !== 'completada') return null;
  const subtasks = await db.all('SELECT completed FROM subtasks WHERE task_id = ?', [task.id]);
  if (subtasks.length > 0 && subtasks.some((s) => !s.completed)) {
    return 'Todavía hay ítems del checklist sin marcar';
  }
  const inst = await db.get('SELECT photo_required FROM rutina_instances WHERE id = ?', [task.rutina_instance_id]);
  if (inst && inst.photo_required) {
    const photo = await findLatestTaskPhoto(task.id);
    if (!photo) return 'Esta rutina necesita una foto para completarse — subila en un comentario (📷) antes de marcarla como terminada';
  }
  return null;
}

// Sincroniza rutina_instances cuando cambia el estado de la tarea
// vinculada: en_progreso -> "en_curso" (para que Gerencia/Supervisor vean
// el progreso real en el calendario de Rutinas, no solo "asignada" hasta
// que termine), completada -> "terminada" (con checklist/foto ya
// validados por validateRutinaLinkedCompletion). Nunca al revés desde
// acá: asignar/reasignar/reprogramar/"rehacer" son decisiones de
// Gerencia/Supervisor y viven exclusivamente en routes/rutinas.js. Usa SQL
// directo en vez de requerir routes/rutinas.js a propósito — mismo
// criterio de "módulos separados" que ese archivo documenta en su
// cabecera.
async function syncRutinaInstanceFromTask(task, newStatus, actingUser) {
  const TASK_TO_INSTANCE_STATUS = { en_progreso: 'en_curso', completada: 'terminada' };
  const newInstStatus = TASK_TO_INSTANCE_STATUS[newStatus];
  if (!newInstStatus) return;
  const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [task.rutina_instance_id]);
  // Nunca "revive" una instancia que Gerencia/Supervisor ya movió a un
  // estado que esta tarea no controla (validada, rehacer, parcial,
  // reprogramada, no_hecha) — la sincronización solo acompaña el avance
  // normal (pendiente/asignada -> en_curso -> terminada).
  // Ronda 22, punto 7.5: 'reprogramada' también acompaña el avance de la
  // tarea vinculada (antes, si Staff completaba la tarea de una rutina
  // reprogramada, la rutina no se enteraba y terminaba como "No hecha").
  if (!inst || newInstStatus === inst.status || !['pendiente', 'asignada', 'en_curso', 'reprogramada'].includes(inst.status)) return;
  // Ronda 22, punto 7.7: mismo cierre de día operativo que Rutinas (hasta
  // las 02:00 del día siguiente, hora Argentina). Pasado ese plazo la
  // instancia ya no se da por realizada desde la tarea (la tarea sí se
  // completa normalmente); queda como "No hecha" al cerrarse el día.
  const opToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
    .format(new Date(Date.now() - 2 * 60 * 60 * 1000));
  if (inst.scheduled_date && inst.scheduled_date < opToday) return;
  const now = new Date().toISOString();
  if (newInstStatus === 'en_curso') {
    await db.run('UPDATE rutina_instances SET status = ?, started_at = COALESCE(started_at, ?) WHERE id = ?', ['en_curso', now, inst.id]);
  } else {
    await db.run('UPDATE rutina_instance_items SET completed = 1 WHERE instance_id = ?', [inst.id]);
    const lastPhoto = await findLatestTaskPhoto(task.id);
    await db.run(
      'UPDATE rutina_instances SET status = ?, completed_at = ?, completed_by = ?, photo_data_url = COALESCE(?, photo_data_url) WHERE id = ?',
      ['terminada', now, actingUser.id, lastPhoto || null, inst.id]
    );
    // Ronda 21, punto 6: Notificaciones queda solo para Newsletter y
    // Calendario, así que esta sección ya no genera avisos. El estado
    // "Realizada (falta validar)" se sigue viendo en Rutinas, como siempre.
  }
  await db.run(
    'INSERT INTO rutina_instance_history (instance_id, changed_by, old_status, new_status, note) VALUES (?, ?, ?, ?, ?)',
    [inst.id, actingUser.id, inst.status, newInstStatus, newInstStatus === 'terminada' ? 'Completada desde la tarea de Operaciones vinculada' : null]
  );
}

// Ronda 14, punto 4: routes/rutinas.js eliminó su propia notifyTerminada
// (el camino de "un manager la marca directo" ya no pasa por "terminada,
// pendiente de validar" -- va derecho a "validada", ver ese archivo) pero
// ESTA función se mantiene intacta -- el camino de "Staff la completa a
// través de su tarea vinculada" sigue dejando la instancia en "terminada,
// pendiente de validar" exactamente como siempre, y ese aviso sigue
// teniendo sentido ahí. Duplicada a propósito en vez de requerir
// routes/rutinas.js desde acá (mismo criterio de "módulos separados" de
// siempre).
// eslint-disable-next-line no-unused-vars -- se conserva por si se vuelve a habilitar
async function notifyRutinaTerminadaFromTask(inst, actingUser) {
  const supervisorRows = await db.all(
    `SELECT DISTINCT u.id FROM users u JOIN user_sucursales us ON us.user_id = u.id
     WHERE u.role = 'supervisor' AND us.sucursal_id = ? AND u.active = 1 AND u.id != ?`,
    [inst.sucursal_id, actingUser.id]
  );
  // Ronda 18, punto 1: antes acá se traía a TODA la gerencia del sistema
  // sin filtrar por sucursal (ver sucursalScopedManagementIds más arriba
  // para el criterio completo y por qué).
  const gerenciaIds = await sucursalScopedManagementIds(inst.sucursal_id, actingUser.id);
  const recipientIds = [...new Set([...supervisorRows.map((r) => r.id), ...gerenciaIds])];
  if (recipientIds.length === 0) return;
  // Ronda 18, punto 1: se guarda sucursal_id en la notificación (columna
  // nueva, ver schema.js) para que quede registrado de qué sucursal es
  // este aviso -- antes no había forma de saberlo sin adivinarlo del
  // título/cuerpo.
  const result = await db.run(
    'INSERT INTO notifications (sender_id, title, body, sucursal_id) VALUES (?, ?, ?, ?)',
    [actingUser.id, `Rutina terminada, pendiente de validar: "${inst.title}"`, `Vencía el ${inst.scheduled_date}.`, inst.sucursal_id]
  );
  for (const uid of recipientIds) {
    await db.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [result.lastInsertRowid, uid]);
  }
}

function register(realRouter) {
  // Toda ruta que modifica tareas invalida el barrido diario de recurrencias
  // (ver ensureAllRecurrencesUpToDate): la próxima lectura lo vuelve a correr.
  const mutating = (h) => async (req, res) => { invalidateRecurrenceSweep(); try { return await h(req, res); } finally { invalidateRecurrenceSweep(); } };
  const router = {
    get: (p, h) => realRouter.get(p, h),
    post: (p, h) => realRouter.post(p, mutating(h)),
    patch: (p, h) => realRouter.patch(p, mutating(h)),
    put: (p, h) => realRouter.put(p, mutating(h)),
    delete: (p, h) => realRouter.delete(p, mutating(h)),
  };
  // ---------------------------------------------------------------------
  // Tareas
  // ---------------------------------------------------------------------
  router.get('/api/tasks', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const { area_id, sucursal_id, status, priority, shift, assignee_id, assigned_to_me, personal, objective_id } = req.query;

    // Ronda 8, punto A4: antes de armar el listado, se generan las
    // ocurrencias de recurrencia que falten hasta hoy (idempotente).
    await ensureAllRecurrencesUpToDate();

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
      // Ronda 15, punto 1: área y sucursal se filtran por separado. Gerente
      // de Operaciones sigue sin restricción de área (isOpsUnrestricted)
      // pero ahora SÍ de sucursal (isSucursalUnrestricted, solo
      // Admin/Directora) — antes un solo chequeo combinado dejaba pasar los
      // dos juntos para Gerente de Operaciones.
      if (!roles.isAdmin(user.role) && !roles.isOpsUnrestricted(user.role)) {
        const allowedAreas = await userAreaIds(user.id);
        if (allowedAreas.length === 0) { res.json([]); return; }
        clauses.push(`t.area_id IN (${allowedAreas.map(() => '?').join(',')})`);
        params.push(...allowedAreas);
      }
      if (!roles.isAdmin(user.role) && !roles.isSucursalUnrestricted(user.role)) {
        const allowedSucursales = await userSucursalIds(user.id);
        if (allowedSucursales.length === 0) { res.json([]); return; }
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
       ORDER BY (t.priority = 'urgente') DESC, (t.due_date IS NULL), t.due_date ASC, t.id DESC`,
      params
    );
    await attachExtras(tasks, user.id);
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

    // Ronda 8, punto A2 / Ronda 9, punto 1: abrir el detalle marca la tarea
    // como leída para quien la abre; si es la PRIMERA vez que la abre y es
    // un asignado (no quien la creó), se le avisa a quien la creó. El
    // listado de "Leída por" que se adjunta (el frontend decide quién lo
    // muestra) es por ASIGNADO — cada asignado actual, con su fecha de
    // primera lectura si ya la abrió o null si todavía no ("Sin leer") —
    // no "cualquiera que haya tocado task_reads alguna vez", que incluiría
    // también a Gerencia/Supervisor solo de paso.
    await markTaskRead(task.id, user.id);
    task.read_by = await db.all(
      `SELECT u.id, u.name, tr.read_at FROM task_assignees ta
       JOIN users u ON u.id = ta.user_id
       LEFT JOIN task_reads tr ON tr.task_id = ta.task_id AND tr.user_id = ta.user_id
       WHERE ta.task_id = ? ORDER BY u.name`,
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
      recurrence_month_mode, recurrence_weekday, recurrence_week_ordinal, recurrence_copy_assignees,
      request_token,
    } = req.body || {};
    // Ronda 22, punto 3.1: idempotencia. Si este mismo envío ya se procesó
    // (doble clic, reintento por red), se devuelve la tarea ya creada.
    const requestToken = request_token ? String(request_token).slice(0, 80) : null;
    if (requestToken) {
      const already = await db.get('SELECT id, created_by FROM tasks WHERE request_token = ?', [requestToken]);
      if (already && already.created_by === user.id) { res.json({ id: already.id, duplicate: true }); return; }
    }
    // Mi Tablero (is_personal) y las tareas de Operaciones tienen distintos
    // roles habilitados para crearlas (Gerente de Mantenimiento puede tener
    // Mi Tablero pero no crea tareas de Operaciones).
    const allowedRoles = is_personal ? roles.PERSONAL_TASK_ROLES : roles.OPS_MANAGE_ROLES;
    if (!allowedRoles.includes(user.role)) { res.json({ error: 'No tenés permiso para crear esta tarea' }, 403); return; }
    if (!title || !title.trim()) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    if (priority && !PRIORITIES.includes(priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
    if (shift && !SHIFTS.includes(shift)) { res.json({ error: 'Turno inválido' }, 400); return; }
    const recError = validateRecurrence({
      recurrence_freq, due_date, recurrence_until, recurrence_month_mode, recurrence_weekday, recurrence_week_ordinal,
    });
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
      // Ronda 22, punto 3.1: la sucursal de una tarea PERSONAL es solo un
      // dato de referencia (la tarea es privada y no entra en ningún
      // tablero de sucursal). Antes se validaba con canAccessSucursal, que
      // no coincide con la lista que el formulario ofrece (/api/sucursales):
      // p.ej. el Gerente de Mantenimiento veía todas las sucursales pero
      // cualquier elección le devolvía 403 y la tarea no se creaba. Ahora se
      // valida contra exactamente la misma regla que arma esa lista.
      if (finalSucursalId && !(await canPickPersonalSucursal(user, finalSucursalId))) {
        res.json({ error: 'No podés elegir una sucursal fuera de tu acceso' }, 403); return;
      }
    } else {
      if (!area_id) { res.json({ error: 'El área es obligatoria' }, 400); return; }
      if (!(await canAccessArea(user, area_id))) { res.json({ error: 'No podés crear tareas fuera de tu área' }, 403); return; }
      if (finalSucursalId && !(await canAccessSucursal(user, finalSucursalId))) { res.json({ error: 'No podés crear tareas fuera de tu sucursal' }, 403); return; }
      if (user.role === 'supervisor' && (await findRestrictedAssignee(assignee_ids))) {
        res.json({ error: 'Un Supervisor solo puede asignar tareas a Staff de Operaciones' }, 403); return;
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

    if (!finalAreaId) { res.json({ error: 'No se pudo determinar el área de la tarea' }, 500); return; }
    let result;
    try {
    result = await db.run(
      `INSERT INTO tasks (area_id, sucursal_id, title, description, source, due_date, priority, shift, created_by,
         recurrence_freq, recurrence_weekdays, recurrence_until, is_personal, owner_id, objective_id,
         recurrence_month_mode, recurrence_weekday, recurrence_week_ordinal, recurrence_copy_assignees, request_token)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        finalAreaId, finalSucursalId, title.trim(), description || null, source || null, due_date || null, priority || 'media',
        shift || null, user.id,
        recurrence_freq || null, (recurrence_weekdays || []).join(',') || null, recurrence_until || null,
        is_personal ? 1 : 0, ownerId, finalObjectiveId,
        recurrence_freq ? (recurrence_month_mode || 'dia') : null,
        recurrence_freq && recurrence_weekday !== undefined && recurrence_weekday !== null ? Number(recurrence_weekday) : null,
        recurrence_freq && recurrence_week_ordinal !== undefined && recurrence_week_ordinal !== null ? Number(recurrence_week_ordinal) : null,
        recurrence_freq && recurrence_copy_assignees ? 1 : 0,
        requestToken,
      ]
    );
    } catch (err) {
      // Dos requests simultáneas con el mismo token: la segunda choca con
      // el índice UNIQUE -> se devuelve la que ganó.
      if (requestToken && /unique|duplicate/i.test(String(err && err.message))) {
        const again = await db.get('SELECT id FROM tasks WHERE request_token = ?', [requestToken]);
        if (again) { res.json({ id: again.id, duplicate: true }); return; }
      }
      throw err;
    }
    const taskId = result.lastInsertRowid;
    if (!is_personal) await setAssignees(taskId, assignee_ids);
    // Ronda 8, punto A2: quien crea la tarea ya "la conoce" — no hace falta
    // que le aparezca como "Nueva" apenas creada.
    await markTaskRead(taskId, user.id);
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
      // Ronda 9, punto 2: tarea vinculada a una rutina — mismas reglas que
      // tenía el "Terminar" de Rutinas (checklist completo + foto si hace
      // falta) antes de que Staff dejara de usar esa pantalla directamente.
      if (task.rutina_instance_id) {
        const rutinaErr = await validateRutinaLinkedCompletion(task, status);
        if (rutinaErr) { res.json({ error: rutinaErr }, 400); return; }
      }
      const completedAt = status === 'completada' ? new Date().toISOString() : null;
      await db.run('UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?', [status, completedAt, id]);
      // Ronda 8, punto A4: las ocurrencias ya no se generan al completar
      // (eso las "tapaba" cuando no se llegaba a completar a tiempo) — se
      // generan por fecha, en GET /api/tasks (ensureAllRecurrencesUpToDate).
      if (task.rutina_instance_id) await syncRutinaInstanceFromTask(task, status, user);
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
    // Ronda 7, punto 7: delegación de la tarea COMPLETA (no solo
    // subtareas) — igual que isPureProgressControl, se detecta porque el
    // PATCH manda ÚNICAMENTE {assignee_ids}, y es exclusiva de un
    // Supervisor que ya tiene la tarea asignada (la "recibió") pero no la
    // creó; si la creó, ya puede editar todo por la vía normal, sin pasar
    // por esta excepción puntual.
    const isPureFullDelegation = bodyKeys.length === 1 && bodyKeys[0] === 'assignee_ids'
      && user.role === 'supervisor' && !task.is_personal && task.created_by !== user.id;
    if (isPureProgressControl) {
      // Ronda 7, punto 10: una tarea PERSONAL no tiene fila en
      // task_assignees (usa owner_id, no assignee_ids — ver POST de más
      // abajo, que solo llama a setAssignees si !is_personal), así que
      // isAssignee() siempre daba falso para ellas y esto bloqueaba el
      // cambio de estado incluso para la propia dueña de la tarea ("Mover
      // a:" en Mi Tablero y el botón de estado del detalle no hacían nada).
      // Para una tarea personal, "la persona asignada" es su owner_id.
      const isOwnerOfPersonalTask = task.is_personal && task.owner_id === user.id;
      if (!isOwnerOfPersonalTask && !(await isAssignee(id, user.id))) {
        res.json({ error: 'Solo la persona asignada a esta tarea puede cambiar su progreso' }, 403); return;
      }
    } else if (isPureFullDelegation) {
      // Ronda 10, punto 5 (d): esto exigía que el Supervisor YA estuviera
      // asignado para poder "delegar" — pensado para el caso de la sección
      // 7 (recibió la tarea, se la pasa a un Staff). Pero una ocurrencia de
      // rutina recurrente sin asignar (creada por Gerencia) no tiene a
      // NADIE asignado todavía, así que esto bloqueaba también la
      // asignación inicial desde la columna "Sin asignar" (confirmado:
      // board.html arrastra una tarjeta mandando únicamente
      // {assignee_ids}, cayendo en esta misma rama) — un Supervisor nunca
      // podía poblarla, aunque el pedido es que SÍ pueda asignarla (solo no
      // pueda borrarla). Si la tarea está genuinamente sin asignar todavía,
      // se trata como asignación inicial, no como "redelegación", y no se
      // exige ser ya asignado.
      const currentAssignees = await db.all('SELECT user_id FROM task_assignees WHERE task_id = ?', [id]);
      const isGenuinelyUnassigned = currentAssignees.length === 0;
      if (!isGenuinelyUnassigned && !(await isAssignee(id, user.id))) {
        res.json({ error: 'Solo podés delegar una tarea que tengas asignada' }, 403); return;
      }
      const delegateError = await validateFullTaskDelegate(user, req.body.assignee_ids, task);
      if (delegateError) { res.json({ error: delegateError }, 400); return; }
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
      recurrence_month_mode, recurrence_weekday, recurrence_week_ordinal, recurrence_copy_assignees,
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
      res.json({ error: 'Un Supervisor solo puede asignar tareas a Staff de Operaciones' }, 403); return;
    }
    if (recurrence_freq !== undefined) {
      const recError = validateRecurrence({
        recurrence_freq,
        due_date: due_date !== undefined ? due_date : task.due_date,
        recurrence_until: recurrence_until !== undefined ? recurrence_until : task.recurrence_until,
        recurrence_month_mode: recurrence_month_mode !== undefined ? recurrence_month_mode : task.recurrence_month_mode,
        recurrence_weekday: recurrence_weekday !== undefined ? recurrence_weekday : task.recurrence_weekday,
        recurrence_week_ordinal: recurrence_week_ordinal !== undefined ? recurrence_week_ordinal : task.recurrence_week_ordinal,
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
    // Ronda 8, punto A4: igual que el resto de los campos de recurrencia,
    // solo se tocan si vienen en el PATCH — así, al editar una tarea
    // recurrente YA existente, las ocurrencias futuras que ya se habían
    // generado con la regla anterior no se alteran (cada una tiene su
    // propia copia de estos campos, ver createRecurrenceOccurrence): la
    // edición solo cambia la regla de la tarea RAÍZ, que es la que decide
    // qué se genera de ahí en más.
    if (recurrence_month_mode !== undefined) { fields.push('recurrence_month_mode = ?'); params.push(recurrence_freq === null ? null : (recurrence_month_mode || 'dia')); }
    if (recurrence_weekday !== undefined) { fields.push('recurrence_weekday = ?'); params.push(recurrence_weekday === null || recurrence_weekday === '' ? null : Number(recurrence_weekday)); }
    if (recurrence_week_ordinal !== undefined) { fields.push('recurrence_week_ordinal = ?'); params.push(recurrence_week_ordinal === null || recurrence_week_ordinal === '' ? null : Number(recurrence_week_ordinal)); }
    if (recurrence_copy_assignees !== undefined) { fields.push('recurrence_copy_assignees = ?'); params.push(recurrence_copy_assignees ? 1 : 0); }
    if (status !== undefined) {
      fields.push('status = ?'); params.push(status);
      fields.push('completed_at = ?'); params.push(status === 'completada' ? new Date().toISOString() : null);
    }
    if (fields.length > 0) {
      params.push(id);
      await db.run(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ?`, params);
    }
    if (assignee_ids !== undefined) await setAssignees(id, assignee_ids);
    // Ronda 8, punto A4: las ocurrencias ya no se generan al completar (ver
    // nota en la rama de Staff más arriba) — se generan por fecha, en GET
    // /api/tasks.
    // Ronda 9, punto 2: si Gerencia/Supervisor edita directamente el
    // estado de una tarea vinculada a una rutina (en vez de que Staff lo
    // haga desde la suya), igual se sincroniza la instancia — sin la
    // validación de checklist/foto, que es exclusiva de quien hace el
    // trabajo de campo (mismo criterio que ya tenía Rutinas: Gerencia
    // puede moverla aunque falte un ítem).
    if (status !== undefined && task.rutina_instance_id) await syncRutinaInstanceFromTask(task, status, user);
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
      // Ronda 10, punto 5: el mensaje genérico anterior no decía por qué,
      // así que un supervisor nunca sabía si el problema era la tarea en sí
      // o si directamente le faltaba permiso. Ahora se nombra a quien la
      // creó (dato que ya teníamos: task.created_by) para que el mensaje
      // explique la regla en vez de solo bloquear.
      const creator = await db.get('SELECT name FROM users WHERE id = ?', [task.created_by]);
      const creatorName = creator ? creator.name : 'otra persona';
      res.json({ error: `La creó ${creatorName}; solo quien la creó o Gerencia puede borrarla` }, 403); return;
    }
    // Ronda 10, punto 5 (hallazgo adicional, no uno de los 4 candidatos
    // pedidos, pero en el mismo endpoint y mismo tema de "no fallar en
    // silencio"): recurrence_root_id (en las ocurrencias generadas de una
    // tarea recurrente) referencia tasks(id) SIN ON DELETE CASCADE/SET
    // NULL. Confirmado con datos reales: borrar la tarea RAÍZ de una
    // recurrente mientras todavía existan ocurrencias generadas tira
    // "FOREIGN KEY constraint failed" — un error 500 genérico, sin ningún
    // mensaje para quien borra, en vez de completar el borrado o explicar
    // el problema. El resto de las relaciones de cada fila (subtareas,
    // asignados, comentarios, fotos) ya se limpian solas vía sus propios ON
    // DELETE CASCADE.
    //
    // Ronda 13, punto 3: antes, borrar CUALQUIER tarea de una serie
    // recurrente (la raíz o una ocurrencia ya generada) borraba SIEMPRE
    // toda la serie, sin preguntar y sin que la fecha borrada quedara
    // registrada en ningún lado -- así que una ocurrencia puntual
    // "borrada" volvía a aparecer sola en el próximo load (porque
    // ensureRecurrenceOccurrences la seguía viendo como "faltante"). Ahora,
    // si la tarea es parte de una serie (recurrence_freq o
    // recurrence_root_id), el frontend tiene que elegir el alcance con
    // ?scope=occurrence|series; si no manda nada (u otro valor), se asume
    // "series" -- mismo comportamiento que había antes de este punto, para
    // no romper ningún otro llamador que no conozca este parámetro nuevo.
    const isPartOfSeries = !!task.recurrence_freq || !!task.recurrence_root_id;
    if (isPartOfSeries && req.query.scope === 'occurrence') {
      await deleteSingleRecurrenceOccurrence(task);
    } else {
      const rootId = task.recurrence_root_id || task.id;
      await db.run('DELETE FROM tasks WHERE id = ? OR recurrence_root_id = ?', [rootId, rootId]);
    }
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
    if (assigned_to) {
      await ensureAssignee(task.id, assigned_to);
    }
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
    // Ronda 8, punto A1: si cambió el delegado (a otra persona, o a nadie),
    // a quien TENÍA la delegación puede que ya no le quede ningún motivo
    // para seguir en la tarea principal (ver maybeRemoveAssignee: no se la
    // saca si fue asignada de forma directa, o si le queda otra subtarea
    // delegada ahí).
    if (assigned_to !== undefined && sub.assigned_to && assigned_to !== sub.assigned_to) {
      await maybeRemoveAssignee(task.id, sub.assigned_to);
    }
    // Ronda 7, punto 8 / Ronda 11, punto 3: si se (re)delega a alguien
    // nuevo, se la sigue agregando a la tarea principal -- el aviso por
    // notificación que esto mandaba se eliminó (ver notifySubtaskDelegate,
    // más arriba).
    if (assigned_to && assigned_to !== sub.assigned_to) {
      await ensureAssignee(task.id, assigned_to);
    }

    // Ronda 17, punto 2 ("Finalización automática"): si el checklist de la
    // tarea queda 100% tildado, no hace falta un clic aparte en el botón de
    // estado -- se completa sola. Mismo criterio para una tarea vinculada a
    // una rutina: se valida igual que el completado manual (checklist +
    // foto si corresponde, ver validateRutinaLinkedCompletion) para no
    // saltarse esa regla por la puerta de atrás; si falta la foto, no se
    // autocompleta y queda esperando a que la persona la suba (igual que
    // siempre). Si en cambio queda algo sin tildar y la tarea todavía no
    // había arrancado, pasa a "en progreso" -- nunca al revés: destildar un
    // ítem de una tarea ya completada no la reabre sola.
    let newTaskStatus = task.status;
    let newCompletedAt = task.completed_at;
    if (completed !== undefined) {
      const siblings = await db.all('SELECT completed FROM subtasks WHERE task_id = ?', [task.id]);
      if (siblings.length > 0) {
        const allDone = siblings.every((s) => s.completed);
        if (allDone && task.status !== 'completada') {
          const rutinaErr = task.rutina_instance_id ? await validateRutinaLinkedCompletion(task, 'completada') : null;
          if (!rutinaErr) {
            newTaskStatus = 'completada';
            newCompletedAt = new Date().toISOString();
            await db.run('UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?', [newTaskStatus, newCompletedAt, task.id]);
            if (task.rutina_instance_id) await syncRutinaInstanceFromTask(task, 'completada', user);
          }
        } else if (!allDone && task.status === 'pendiente' && siblings.some((s) => s.completed)) {
          newTaskStatus = 'en_progreso';
          await db.run('UPDATE tasks SET status = ? WHERE id = ?', [newTaskStatus, task.id]);
          if (task.rutina_instance_id) await syncRutinaInstanceFromTask(task, 'en_progreso', user);
        }
      }
    }
    res.json({ ok: true, task_status: newTaskStatus, task_completed_at: newCompletedAt });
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
    // Ronda 8, punto A1: bug real — borrar una subtarea delegada dejaba a
    // esa persona asignada a la tarea principal para siempre, aunque esa
    // fuera la única razón por la que estaba ahí.
    if (sub.assigned_to) await maybeRemoveAssignee(task.id, sub.assigned_to);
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
    const imgErr = validateImageDataUrl(data_url, { maxBytes: 3_500_000 });
    if (imgErr) { res.json({ error: imgErr }, 400); return; }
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

    const { body, image_data_url } = req.body || {};
    if (!body || !body.trim()) { res.json({ error: 'El comentario no puede estar vacío' }, 400); return; }
    // Ronda 7, punto 9: foto opcional adjunta al comentario (además del
    // texto, que sigue siendo obligatorio como siempre — esto no cambia
    // los comentarios de solo texto que ya existen). Misma validación que
    // ya usa POST /api/tasks/:id/images para cualquier otra foto de la app.
    if (image_data_url !== undefined && image_data_url !== null) {
      const imgErr = validateImageDataUrl(image_data_url, { maxBytes: 3_500_000 });
      if (imgErr) { res.json({ error: imgErr }, 400); return; }
    }
    const result = await db.run(
      'INSERT INTO task_comments (task_id, user_id, body, image_data_url) VALUES (?, ?, ?, ?)',
      [task.id, user.id, body.trim(), image_data_url || null]
    );
    // Ronda 10, punto 4: ya no se manda notificación por comentario nuevo
    // (ver nota donde antes estaba notifyNewComment, más arriba) — queda
    // reflejado como globito de "sin leer" en la tarjeta (unread_comments,
    // calculado en attachExtras), que se limpia solo al abrir la tarea
    // (markTaskRead actualiza last_opened_at).
    res.json({ id: result.lastInsertRowid });
  });
}

module.exports = { register };
