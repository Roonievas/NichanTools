// Ronda 8, parte B: módulo "Rutinas" — obligaciones FIJAS de limpieza/
// control medidas por cumplimiento, separado de Tareas/Tablero y del
// Calendario de eventos. Dos niveles, igual patrón "raíz/ocurrencia" que
// ya usan las tareas recurrentes (ver tasks.js) pero en tablas propias:
//   - PLANTILLA (rutina_templates + rutina_template_items): la define
//     Gerencia una sola vez (título, sucursal, sector, frecuencia,
//     checklist, etc.).
//   - INSTANCIA (rutina_instances + rutina_instance_items +
//     rutina_instance_history): una fila por ocurrencia real (una fecha
//     puntual), con su propio checklist (copiado de la plantilla al
//     generarse) y su propio ciclo de vida (asignar, empezar, terminar,
//     validar, rehacer, parcial, reprogramar, no_hecha).
//
// La semana de Rutinas va de JUEVES a MIÉRCOLES (pedido explícito del
// usuario) — DISTINTO del lunes-a-domingo que usa 'quincenal' en las
// tareas normales (ver startOfWeekUTC en tasks.js). No se reutiliza nada
// de tasks.js a propósito: Rutinas es un módulo aparte, con su propia
// semana, sus propios estados y su propia tabla.
//
// IMPORTANTE (pedido explícito del usuario): ninguna rutina se carga desde
// el código. No hay seed de rutina_templates en ningún lado — todas las
// carga Gerencia a mano desde "Rutinas > Editar rutinas".

const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const roles = require('../roles');
const { buildXlsxBuffer } = require('../xlsx-writer');
const {
  RUTINA_SECTORS, RUTINA_RESPONSIBLE_TYPES, RUTINA_FREQUENCIES, RUTINA_MOMENTS, RUTINA_INSTANCE_STATUSES,
} = require('../schema');

// ---------------------------------------------------------------------
// Fechas, todo en UTC (igual criterio que tasks.js, para no depender de
// la zona horaria del servidor).
// ---------------------------------------------------------------------
function parseDateUTC(str) {
  if (!str) return null;
  const d = new Date(`${str}T00:00:00Z`);
  return isNaN(d) ? null : d;
}
function toDateStr(d) {
  return d.toISOString().slice(0, 10);
}
function addDaysUTC(d, n) {
  const copy = new Date(d);
  copy.setUTCDate(copy.getUTCDate() + n);
  return copy;
}
// Jueves (weekday 4) de la semana que contiene `d`. La semana de Rutinas
// va de jueves a miércoles.
function startOfRutinaWeekUTC(d) {
  const day = d.getUTCDay(); // 0=domingo..6=sábado
  const diff = (day - 4 + 7) % 7; // días desde el jueves más reciente
  return addDaysUTC(d, -diff);
}
// Fecha, dentro de la semana que empieza en `weekStartThu` (un jueves), que
// cae en el día de semana `weekday` (0=domingo..6=sábado).
function dateForWeekdayInWeek(weekStartThu, weekday) {
  const offset = (weekday - 4 + 7) % 7; // jueves=0, viernes=1, ..., miércoles=6
  return addDaysUTC(weekStartThu, offset);
}
// n-ésimo (1..4) o último (-1) día de semana `weekday` de un mes dado.
// Mismo algoritmo que tasks.js (duplicado a propósito: Rutinas es un
// módulo separado, sin dependencias cruzadas con tasks.js).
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

// ---------------------------------------------------------------------
// Alcance por sucursal (mismo patrón que reports.js/tasks.js): Gerencia
// (RUTINAS_UNRESTRICTED_ROLES) ve todas las sucursales; Supervisor solo
// las que tiene asignadas (user_sucursales); Staff de Operaciones no usa
// esto — solo ve SUS instancias asignadas (ver /api/rutinas/today).
// ---------------------------------------------------------------------
async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// ---------------------------------------------------------------------
// Ocurrencias: qué fechas le corresponden a una plantilla dentro de
// [fromStr, toStrInclusive] (ambos "YYYY-MM-DD"). Siempre ancladas a
// tpl.start_date (el día de semana, la paridad quincenal o el día del mes
// nunca dependen de qué instancia se haya generado último — mismo
// criterio que computeNextDueDate de tasks.js).
// ---------------------------------------------------------------------
const MAX_ITER_DAYS = 2000; // resguardo (~5 años) contra un bucle infinito
function computeOccurrenceDates(tpl, fromStr, toStrInclusive) {
  const start = parseDateUTC(tpl.start_date);
  const rangeTo = parseDateUTC(toStrInclusive);
  let from = parseDateUTC(fromStr);
  if (!start || !rangeTo || !from) return [];
  if (start > from) from = start;
  if (from > rangeTo) return [];
  const dates = [];

  if (tpl.frequency_type === 'semanal' || tpl.frequency_type === 'quincenal') {
    const weekdays = (tpl.weekdays || '').split(',').map((n) => Number(n)).filter((n) => !Number.isNaN(n));
    if (weekdays.length === 0) return [];
    const anchorWeekStart = startOfRutinaWeekUTC(start);
    const wantParity = tpl.quincenal_week === 'B' ? 1 : 0;
    let d = new Date(from);
    let iter = 0;
    while (d <= rangeTo && iter < MAX_ITER_DAYS) {
      iter += 1;
      if (weekdays.includes(d.getUTCDay())) {
        let ok = true;
        if (tpl.frequency_type === 'quincenal') {
          const weekStart = startOfRutinaWeekUTC(d);
          const weeksSince = Math.round((weekStart - anchorWeekStart) / (7 * 86400000));
          const parity = ((weeksSince % 2) + 2) % 2;
          ok = parity === wantParity;
        }
        if (ok) dates.push(toDateStr(d));
      }
      d = addDaysUTC(d, 1);
    }
  } else if (tpl.frequency_type === 'mensual') {
    let year = from.getUTCFullYear();
    let month = from.getUTCMonth() + 1;
    let iter = 0;
    while (iter < 240) { // 20 años de margen, sobra de lejos
      iter += 1;
      const found = nthWeekdayOfMonth(year, month, Number(tpl.monthly_weekday), Number(tpl.monthly_week_ordinal));
      if (found && found >= from && found <= rangeTo) dates.push(toDateStr(found));
      if (found && found > rangeTo) break;
      month += 1;
      if (month > 12) { month = 1; year += 1; }
      if (new Date(Date.UTC(year, month - 1, 1)) > rangeTo) break;
    }
  }
  return dates;
}

// Versión A/B de contenido (independiente de la frecuencia): alterna cada
// semana de Rutinas, anclada a ab_anchor_date (esa semana es "A").
function abVersionForDate(tpl, dateStr) {
  if (!tpl.ab_enabled) return null;
  const anchor = parseDateUTC(tpl.ab_anchor_date || tpl.start_date);
  const anchorWeekStart = startOfRutinaWeekUTC(anchor);
  const thisWeekStart = startOfRutinaWeekUTC(parseDateUTC(dateStr));
  const weeksSince = Math.round((thisWeekStart - anchorWeekStart) / (7 * 86400000));
  const parity = ((weeksSince % 2) + 2) % 2;
  return parity === 0 ? 'A' : 'B';
}

async function logHistory(instanceId, changedBy, oldStatus, newStatus, note) {
  await db.run(
    'INSERT INTO rutina_instance_history (instance_id, changed_by, old_status, new_status, note) VALUES (?, ?, ?, ?, ?)',
    [instanceId, changedBy || null, oldStatus || null, newStatus, note || null]
  );
}

// Genera, para UNA plantilla activa, las instancias que falten entre su
// start_date y `toStr` (inclusive) — idempotente: solo crea las fechas que
// todavía no existen (occurrence_key = la fecha). Copia el checklist de la
// versión A/B correspondiente (o el checklist único si ab_enabled=0).
async function ensureInstancesForTemplate(tpl, toStr) {
  const dates = computeOccurrenceDates(tpl, tpl.start_date, toStr);
  if (dates.length === 0) return;
  const existing = await db.all(
    `SELECT occurrence_key FROM rutina_instances WHERE template_id = ? AND occurrence_key IN (${dates.map(() => '?').join(',')})`,
    [tpl.id, ...dates]
  );
  const existingSet = new Set(existing.map((r) => r.occurrence_key));
  const pending = dates.filter((d) => !existingSet.has(d));
  if (pending.length === 0) return;

  // Checklist de cada versión, consultado una sola vez (no por fecha).
  const itemsByVersion = new Map();
  async function itemsFor(version) {
    const key = version || '__none__';
    if (itemsByVersion.has(key)) return itemsByVersion.get(key);
    const rows = version
      ? await db.all('SELECT title, position FROM rutina_template_items WHERE template_id = ? AND version = ? ORDER BY position, id', [tpl.id, version])
      : await db.all('SELECT title, position FROM rutina_template_items WHERE template_id = ? AND version IS NULL ORDER BY position, id', [tpl.id]);
    itemsByVersion.set(key, rows);
    return rows;
  }

  for (const dateStr of pending) {
    const weekStart = toDateStr(startOfRutinaWeekUTC(parseDateUTC(dateStr)));
    const version = abVersionForDate(tpl, dateStr);
    const title = tpl.title;
    const description = (version === 'B') ? tpl.description_b : tpl.description;
    const result = await db.run(
      `INSERT INTO rutina_instances
        (template_id, occurrence_key, title, description, sucursal_id, sector, responsible_type, moment, shift,
         photo_required, version, week_start_date, scheduled_date, original_scheduled_date, backup_weekday, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente')`,
      [tpl.id, dateStr, title, description, tpl.sucursal_id, tpl.sector, tpl.responsible_type, tpl.moment, tpl.shift,
        tpl.photo_required ? 1 : 0, version, weekStart, dateStr, dateStr, tpl.backup_weekday]
    );
    const instanceId = result.lastInsertRowid;
    const items = await itemsFor(version);
    for (const it of items) {
      await db.run('INSERT INTO rutina_instance_items (instance_id, title, position) VALUES (?, ?, ?)', [instanceId, it.title, it.position]);
    }
  }
}

// Punto B2: una instancia vencida (scheduled_date ya pasó) sin terminar se
// reprograma UNA vez al día de respaldo (si la plantilla tiene uno y
// todavía no se usó); si no tiene respaldo, o el respaldo TAMBIÉN venció,
// queda "no_hecha". Se llama dos veces seguidas desde ensureRutinasUpToDate
// para que ambos pasos (reprogramar y, si corresponde, no_hecha del
// respaldo) se resuelvan en la misma carga de página, sin esperar a la
// próxima vez que alguien entre.
async function settleStaleInstances(todayStr) {
  // 'reprogramada' tiene que entrar en este filtro también (no solo los
  // estados "nunca tocados") — si no, una instancia ya reprogramada al día
  // de respaldo nunca se vuelve a mirar, y si ESE día también vence queda
  // "reprogramada" para siempre en vez de pasar a "no_hecha". La rama de
  // abajo (scheduled_date === original_scheduled_date) sigue siendo la que
  // decide si todavía le queda el respaldo por usar o no.
  const unfinished = ['pendiente', 'asignada', 'en_curso', 'reprogramada'];
  const rows = await db.all(
    `SELECT * FROM rutina_instances WHERE status IN (${unfinished.map(() => '?').join(',')}) AND scheduled_date < ?`,
    [...unfinished, todayStr]
  );
  for (const inst of rows) {
    if (inst.backup_weekday != null && inst.scheduled_date === inst.original_scheduled_date) {
      const weekStart = parseDateUTC(inst.week_start_date);
      const backupDateStr = toDateStr(dateForWeekdayInWeek(weekStart, Number(inst.backup_weekday)));
      if (backupDateStr > inst.scheduled_date) {
        await db.run('UPDATE rutina_instances SET status = ?, scheduled_date = ? WHERE id = ?', ['reprogramada', backupDateStr, inst.id]);
        await logHistory(inst.id, null, inst.status, 'reprogramada', `Reprogramada automáticamente al día de respaldo (${backupDateStr})`);
        continue;
      }
    }
    await db.run('UPDATE rutina_instances SET status = ? WHERE id = ?', ['no_hecha', inst.id]);
    await logHistory(inst.id, null, inst.status, 'no_hecha', inst.backup_weekday != null ? 'Vencida sin completar (el día de respaldo también venció)' : 'Vencida sin completar');
  }
}

// Punto de entrada idempotente: se llama al principio de cada endpoint de
// lectura/escritura de Rutinas (igual criterio que ensureAllRecurrencesUpToDate
// de tasks.js — no hace falta un cron, alcanza con que alguien entre).
async function ensureRutinasUpToDate(toStrAtLeast) {
  const todayStr = toDateStr(new Date());
  const effectiveTo = toStrAtLeast && toStrAtLeast > todayStr ? toStrAtLeast : todayStr;
  const templates = await db.all('SELECT * FROM rutina_templates WHERE active = 1');
  for (const tpl of templates) {
    await ensureInstancesForTemplate(tpl, effectiveTo);
  }
  await settleStaleInstances(todayStr);
  await settleStaleInstances(todayStr);
}

// ---------------------------------------------------------------------
// Permisos (punto B4).
// ---------------------------------------------------------------------
function isManager(role) { return roles.RUTINAS_MANAGE_INSTANCE_ROLES.includes(role); }
function isUnrestricted(role) { return roles.isRutinasUnrestricted(role); }

async function canManagerAccessSucursal(user, sucursalId) {
  if (isUnrestricted(user.role)) return true;
  if (user.role === 'supervisor') {
    const ids = await userSucursalIds(user.id);
    return ids.includes(sucursalId);
  }
  return false;
}

// Quién puede hacer el trabajo DE LA RUTINA en sí (empezar/terminar): para
// responsible_type='staff', solo la persona asignada; para
// responsible_type='supervisor', cualquier Supervisor/Gerencia con acceso
// a esa sucursal (es "el supervisor de turno", no una persona fija).
async function canDoFieldWork(user, instance) {
  if (instance.responsible_type === 'staff') {
    return user.role === 'staff_operaciones' && instance.assigned_to === user.id;
  }
  // responsible_type === 'supervisor'
  return isManager(user.role) && (await canManagerAccessSucursal(user, instance.sucursal_id));
}

function attachItemsAndExtras(instances, itemsRows) {
  const itemsByInstance = new Map();
  for (const it of itemsRows) {
    if (!itemsByInstance.has(it.instance_id)) itemsByInstance.set(it.instance_id, []);
    itemsByInstance.get(it.instance_id).push(it);
  }
  for (const inst of instances) {
    const items = (itemsByInstance.get(inst.id) || []).sort((a, b) => a.position - b.position);
    inst.items = items.map((i) => ({ id: i.id, title: i.title, completed: !!i.completed }));
    inst.items_total = items.length;
    inst.items_done = items.filter((i) => i.completed).length;
  }
  return instances;
}

async function attachExtrasToInstances(instances) {
  if (instances.length === 0) return instances;
  const ids = instances.map((i) => i.id);
  const placeholders = ids.map(() => '?').join(',');
  const itemsRows = await db.all(`SELECT * FROM rutina_instance_items WHERE instance_id IN (${placeholders})`, ids);
  attachItemsAndExtras(instances, itemsRows);
  const userIds = [...new Set(instances.flatMap((i) => [i.assigned_to, i.assigned_by, i.completed_by, i.validated_by]).filter(Boolean))];
  if (userIds.length > 0) {
    const userRows = await db.all(`SELECT id, name FROM users WHERE id IN (${userIds.map(() => '?').join(',')})`, userIds);
    const nameById = new Map(userRows.map((u) => [u.id, u.name]));
    for (const inst of instances) {
      inst.assigned_to_name = inst.assigned_to ? nameById.get(inst.assigned_to) || null : null;
      inst.assigned_by_name = inst.assigned_by ? nameById.get(inst.assigned_by) || null : null;
      inst.completed_by_name = inst.completed_by ? nameById.get(inst.completed_by) || null : null;
      inst.validated_by_name = inst.validated_by ? nameById.get(inst.validated_by) || null : null;
    }
  }
  const sucursalIds = [...new Set(instances.map((i) => i.sucursal_id))];
  const sucRows = await db.all(`SELECT id, name FROM sucursales WHERE id IN (${sucursalIds.map(() => '?').join(',')})`, sucursalIds);
  const sucNameById = new Map(sucRows.map((s) => [s.id, s.name]));
  for (const inst of instances) inst.sucursal_name = sucNameById.get(inst.sucursal_id) || null;
  return instances;
}

// Notificaciones automáticas (mismo mecanismo genérico que ya usan
// notifications.js/tasks.js: una fila en notifications + una por destinatario).
async function notifyAssigned(instance, assignedByUser) {
  if (!instance.assigned_to) return;
  const result = await db.run(
    'INSERT INTO notifications (sender_id, title, body) VALUES (?, ?, ?)',
    [assignedByUser.id, `Rutina asignada: "${instance.title}"`, `Para el ${instance.scheduled_date}.`]
  );
  await db.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [result.lastInsertRowid, instance.assigned_to]);
}
async function notifyTerminada(instance, actingUser) {
  // Avisa a los Supervisores de esa sucursal + toda la Gerencia sin
  // restricción (mismo criterio de alcance que el resto del módulo).
  const supervisorRows = await db.all(
    `SELECT DISTINCT u.id FROM users u JOIN user_sucursales us ON us.user_id = u.id
     WHERE u.role = 'supervisor' AND us.sucursal_id = ? AND u.active = 1 AND u.id != ?`,
    [instance.sucursal_id, actingUser.id]
  );
  const gerenciaRows = await db.all(
    `SELECT id FROM users WHERE role IN ('admin_general','directora_operaciones','gerente_operaciones') AND active = 1 AND id != ?`,
    [actingUser.id]
  );
  const recipientIds = [...new Set([...supervisorRows.map((r) => r.id), ...gerenciaRows.map((r) => r.id)])];
  if (recipientIds.length === 0) return;
  const result = await db.run(
    'INSERT INTO notifications (sender_id, title, body) VALUES (?, ?, ?)',
    [actingUser.id, `Rutina terminada, pendiente de validar: "${instance.title}"`, `${instance.sucursal_name || ''} · ${instance.scheduled_date}`]
  );
  for (const uid of recipientIds) {
    await db.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [result.lastInsertRowid, uid]);
  }
}

// Punto B1 (aviso no bloqueante): si un día de la semana queda con más de 3
// rutinas de tipo "Staff" activas en la misma sucursal, se avisa (nunca se
// bloquea el guardado). Aproximado para frecuencia mensual (se cuenta el
// día de semana configurado, no cada fecha real del mes).
async function computeOverloadWarnings(sucursalId, excludeTemplateId) {
  const templates = await db.all(
    `SELECT * FROM rutina_templates WHERE sucursal_id = ? AND active = 1 AND responsible_type = 'staff' AND id != ?`,
    [sucursalId, excludeTemplateId || 0]
  );
  const countByWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const tpl of templates) {
    if (tpl.frequency_type === 'semanal' || tpl.frequency_type === 'quincenal') {
      const weekdays = (tpl.weekdays || '').split(',').map(Number).filter((n) => !Number.isNaN(n));
      for (const w of weekdays) countByWeekday[w] += 1;
    } else if (tpl.frequency_type === 'mensual' && tpl.monthly_weekday != null) {
      countByWeekday[Number(tpl.monthly_weekday)] += 1;
    }
  }
  const WEEKDAY_LABEL = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const warnings = [];
  countByWeekday.forEach((c, w) => {
    if (c + 1 > 3) warnings.push(`Con esta plantilla, el ${WEEKDAY_LABEL[w]} va a tener ${c + 1} rutinas de Staff en esta sucursal (más de 3).`);
  });
  return warnings;
}

function validateTemplatePayload(body) {
  const {
    title, sucursal_id, sector, responsible_type, frequency_type, weekdays, quincenal_week,
    monthly_week_ordinal, monthly_weekday, moment, start_date, ab_enabled,
  } = body;
  if (!title || !title.trim()) return 'El título es obligatorio';
  if (!sucursal_id) return 'Elegí una sucursal';
  if (!RUTINA_SECTORS.includes(sector)) return 'Elegí un sector válido';
  if (!RUTINA_RESPONSIBLE_TYPES.includes(responsible_type)) return 'Elegí quién es responsable (Staff o Supervisor)';
  if (!RUTINA_FREQUENCIES.includes(frequency_type)) return 'Elegí una frecuencia válida';
  if (!start_date) return 'La fecha de inicio es obligatoria';
  if (moment && !RUTINA_MOMENTS.includes(moment)) return 'Elegí un momento del día válido';
  if (frequency_type === 'semanal' || frequency_type === 'quincenal') {
    if (!Array.isArray(weekdays) || weekdays.length === 0) return 'Elegí al menos un día de la semana';
    if (frequency_type === 'quincenal' && !['A', 'B'].includes(quincenal_week)) return 'Elegí si esta rutina cae en la semana "A" o "B"';
  }
  if (frequency_type === 'mensual') {
    const ord = Number(monthly_week_ordinal);
    const wd = Number(monthly_weekday);
    if (![1, 2, 3, 4, -1].includes(ord)) return 'Elegí "primera/segunda/tercera/cuarta" o "última" semana del mes';
    if (Number.isNaN(wd) || wd < 0 || wd > 6) return 'Elegí un día de la semana válido';
  }
  if (ab_enabled && !body.ab_anchor_date) return 'Si activás contenido A/B, elegí la fecha que marca la primera "semana A"';
  return null;
}

function register(router) {
  // =====================================================================
  // Plantillas (punto B1) — exclusivo de Gerencia.
  // =====================================================================
  router.get('/api/rutinas/templates', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const { sucursal_id } = req.query;
    const clauses = [];
    const params = [];
    if (sucursal_id) { clauses.push('sucursal_id = ?'); params.push(Number(sucursal_id)); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const templates = await db.all(`SELECT * FROM rutina_templates ${where} ORDER BY active DESC, title`, params);
    if (templates.length > 0) {
      const ids = templates.map((t) => t.id);
      const items = await db.all(`SELECT * FROM rutina_template_items WHERE template_id IN (${ids.map(() => '?').join(',')}) ORDER BY position, id`, ids);
      const itemsByTemplate = new Map();
      for (const it of items) {
        if (!itemsByTemplate.has(it.template_id)) itemsByTemplate.set(it.template_id, []);
        itemsByTemplate.get(it.template_id).push(it);
      }
      for (const t of templates) {
        const all = itemsByTemplate.get(t.id) || [];
        t.items = all.filter((i) => !t.ab_enabled || i.version === 'A' || i.version == null).map((i) => ({ id: i.id, title: i.title }));
        t.items_b = t.ab_enabled ? all.filter((i) => i.version === 'B').map((i) => ({ id: i.id, title: i.title })) : [];
      }
    }
    res.json(templates);
  });

  router.get('/api/rutinas/templates/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const tpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [req.params.id]);
    if (!tpl) { res.json({ error: 'Plantilla no encontrada' }, 404); return; }
    const allItems = await db.all('SELECT * FROM rutina_template_items WHERE template_id = ? ORDER BY position, id', [tpl.id]);
    tpl.items = allItems.filter((i) => i.version === 'A' || i.version == null).map((i) => ({ id: i.id, title: i.title }));
    tpl.items_b = allItems.filter((i) => i.version === 'B').map((i) => ({ id: i.id, title: i.title }));
    res.json(tpl);
  });

  async function saveTemplateItems(templateId, items, version) {
    // Reemplazo completo (igual criterio simple que usa task-form.js para
    // listas chicas): se borran los de esa versión y se insertan de nuevo
    // en el orden recibido. No afecta instancias ya generadas (tienen su
    // propio checklist copiado — ver ensureInstancesForTemplate).
    await db.run(
      version ? 'DELETE FROM rutina_template_items WHERE template_id = ? AND version = ?' : 'DELETE FROM rutina_template_items WHERE template_id = ? AND version IS NULL',
      version ? [templateId, version] : [templateId]
    );
    let position = 0;
    for (const it of (items || [])) {
      const title = (typeof it === 'string' ? it : it.title || '').trim();
      if (!title) continue;
      await db.run('INSERT INTO rutina_template_items (template_id, version, title, position) VALUES (?, ?, ?, ?)', [templateId, version || null, title, position]);
      position += 1;
    }
  }

  router.post('/api/rutinas/templates', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const body = req.body || {};
    const err = validateTemplatePayload(body);
    if (err) { res.json({ error: err }, 400); return; }
    const sucursal = await db.get('SELECT id FROM sucursales WHERE id = ?', [body.sucursal_id]);
    if (!sucursal) { res.json({ error: 'La sucursal elegida no existe' }, 400); return; }
    const result = await db.run(
      `INSERT INTO rutina_templates
        (title, description, sucursal_id, sector, responsible_type, frequency_type, weekdays, quincenal_week,
         monthly_week_ordinal, monthly_weekday, ab_enabled, ab_anchor_date, description_b, backup_weekday,
         moment, shift, photo_required, active, start_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        body.title.trim(), body.description || null, Number(body.sucursal_id), body.sector, body.responsible_type, body.frequency_type,
        Array.isArray(body.weekdays) ? body.weekdays.join(',') : null, body.frequency_type === 'quincenal' ? body.quincenal_week : null,
        body.frequency_type === 'mensual' ? Number(body.monthly_week_ordinal) : null, body.frequency_type === 'mensual' ? Number(body.monthly_weekday) : null,
        body.ab_enabled ? 1 : 0, body.ab_enabled ? body.ab_anchor_date : null, body.ab_enabled ? (body.description_b || null) : null,
        body.backup_weekday !== undefined && body.backup_weekday !== null && body.backup_weekday !== '' ? Number(body.backup_weekday) : null,
        body.moment || 'durante_dia', body.shift || null, body.photo_required ? 1 : 0, body.active === false ? 0 : 1, body.start_date, user.id,
      ]
    );
    const templateId = result.lastInsertRowid;
    await saveTemplateItems(templateId, body.items, body.ab_enabled ? 'A' : null);
    if (body.ab_enabled) await saveTemplateItems(templateId, body.items_b, 'B');
    const warnings = await computeOverloadWarnings(Number(body.sucursal_id), templateId);
    res.json({ id: templateId, warnings });
  });

  router.patch('/api/rutinas/templates/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const tpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [req.params.id]);
    if (!tpl) { res.json({ error: 'Plantilla no encontrada' }, 404); return; }
    const body = req.body || {};
    const merged = { ...tpl, ...body };
    merged.weekdays = body.weekdays !== undefined ? body.weekdays : (tpl.weekdays || '').split(',').filter(Boolean).map(Number);
    const err = validateTemplatePayload(merged);
    if (err) { res.json({ error: err }, 400); return; }
    const sucursal = await db.get('SELECT id FROM sucursales WHERE id = ?', [merged.sucursal_id]);
    if (!sucursal) { res.json({ error: 'La sucursal elegida no existe' }, 400); return; }
    // Ronda 8, punto B2: editar la plantilla (cualquier campo, incluida la
    // frecuencia) solo afecta a las instancias FUTURAS que se generen de
    // acá en más — las ya generadas guardan su propia copia (título,
    // descripción, sector, checklist, etc.) tomada al momento de crearse,
    // así que no se tocan. Desactivarla (active=0) solo detiene la
    // generación de instancias NUEVAS; las ya generadas (incluidas futuras
    // que ya se hayan generado por haberse mirado esa semana) se dejan
    // como están, en vez de borrarlas o cancelarlas — una decisión
    // documentada en el informe, igual criterio conservador que el resto
    // de la app ante datos que alguien ya puede tener asignados/en curso.
    await db.run(
      `UPDATE rutina_templates SET
        title = ?, description = ?, sucursal_id = ?, sector = ?, responsible_type = ?, frequency_type = ?, weekdays = ?,
        quincenal_week = ?, monthly_week_ordinal = ?, monthly_weekday = ?, ab_enabled = ?, ab_anchor_date = ?,
        description_b = ?, backup_weekday = ?, moment = ?, shift = ?, photo_required = ?, active = ?, start_date = ?
       WHERE id = ?`,
      [
        merged.title.trim(), merged.description || null, Number(merged.sucursal_id), merged.sector, merged.responsible_type, merged.frequency_type,
        Array.isArray(merged.weekdays) ? merged.weekdays.join(',') : (merged.weekdays || null),
        merged.frequency_type === 'quincenal' ? merged.quincenal_week : null,
        merged.frequency_type === 'mensual' ? Number(merged.monthly_week_ordinal) : null, merged.frequency_type === 'mensual' ? Number(merged.monthly_weekday) : null,
        merged.ab_enabled ? 1 : 0, merged.ab_enabled ? merged.ab_anchor_date : null, merged.ab_enabled ? (merged.description_b || null) : null,
        merged.backup_weekday !== undefined && merged.backup_weekday !== null && merged.backup_weekday !== '' ? Number(merged.backup_weekday) : null,
        merged.moment || 'durante_dia', merged.shift || null, merged.photo_required ? 1 : 0, merged.active === false ? 0 : 1, merged.start_date, tpl.id,
      ]
    );
    if (body.items !== undefined) await saveTemplateItems(tpl.id, body.items, merged.ab_enabled ? 'A' : null);
    if (merged.ab_enabled && body.items_b !== undefined) await saveTemplateItems(tpl.id, body.items_b, 'B');
    const warnings = await computeOverloadWarnings(Number(merged.sucursal_id), tpl.id);
    res.json({ ok: true, warnings });
  });

  router.delete('/api/rutinas/templates/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const tpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [req.params.id]);
    if (!tpl) { res.json({ error: 'Plantilla no encontrada' }, 404); return; }
    // No se borra si ya generó instancias (se perdería el historial de
    // cumplimiento, que es el objetivo del módulo) — para eso está
    // desactivarla (PATCH active:false), no borrarla.
    const count = await db.get('SELECT COUNT(*) AS c FROM rutina_instances WHERE template_id = ?', [tpl.id]);
    if (Number(count.c) > 0) {
      res.json({ error: 'Esta plantilla ya generó instancias (historial de cumplimiento) — desactivala en vez de borrarla.' }, 400);
      return;
    }
    await db.run('DELETE FROM rutina_templates WHERE id = ?', [tpl.id]);
    res.json({ ok: true });
  });

  // =====================================================================
  // Instancias (puntos B2/B3) — calendario semanal (Gerencia+Supervisor).
  // =====================================================================
  router.get('/api/rutinas/instances', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isManager(user.role)) { res.json({ error: 'No tenés acceso a Rutinas' }, 403); return; }
    const todayStr = toDateStr(new Date());
    const from = req.query.from || toDateStr(startOfRutinaWeekUTC(new Date()));
    const to = req.query.to || toDateStr(addDaysUTC(parseDateUTC(from), 6));
    await ensureRutinasUpToDate(to > todayStr ? to : todayStr);

    const clauses = ['scheduled_date >= ?', 'scheduled_date <= ?'];
    const params = [from, to];
    if (!isUnrestricted(user.role)) {
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { res.json([]); return; }
      clauses.push(`sucursal_id IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    } else if (req.query.sucursal_id) {
      clauses.push('sucursal_id = ?'); params.push(Number(req.query.sucursal_id));
    }
    if (req.query.responsible_type && RUTINA_RESPONSIBLE_TYPES.includes(req.query.responsible_type)) {
      clauses.push('responsible_type = ?'); params.push(req.query.responsible_type);
    }
    if (req.query.sector && RUTINA_SECTORS.includes(req.query.sector)) {
      clauses.push('sector = ?'); params.push(req.query.sector);
    }
    const instances = await db.all(`SELECT * FROM rutina_instances WHERE ${clauses.join(' AND ')} ORDER BY scheduled_date, sucursal_id`, params);
    await attachExtrasToInstances(instances);
    res.json(instances);
  });

  // Punto B3b/B3c: "hoy" — Supervisor/Gerencia ven el cronograma del día a
  // hacer cumplir en sus sucursales; Staff ve solo lo suyo.
  router.get('/api/rutinas/today', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isManager(user.role) && user.role !== 'staff_operaciones') { res.json({ error: 'No tenés acceso a Rutinas' }, 403); return; }
    const todayStr = toDateStr(new Date());
    await ensureRutinasUpToDate(todayStr);
    const clauses = ['scheduled_date = ?'];
    const params = [todayStr];
    if (user.role === 'staff_operaciones') {
      clauses.push('assigned_to = ?'); params.push(user.id);
    } else if (!isUnrestricted(user.role)) {
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { res.json([]); return; }
      clauses.push(`sucursal_id IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    } else if (req.query.sucursal_id) {
      clauses.push('sucursal_id = ?'); params.push(Number(req.query.sucursal_id));
    }
    const instances = await db.all(`SELECT * FROM rutina_instances WHERE ${clauses.join(' AND ')} ORDER BY sucursal_id, moment`, params);
    await attachExtrasToInstances(instances);
    res.json(instances);
  });

  router.get('/api/rutinas/instances/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    const allowed = isManager(user.role) ? await canManagerAccessSucursal(user, inst.sucursal_id) : await canDoFieldWork(user, inst);
    if (!allowed) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    await attachExtrasToInstances([inst]);
    inst.history = await db.all(
      `SELECT h.*, u.name AS changed_by_name FROM rutina_instance_history h LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.instance_id = ? ORDER BY h.created_at, h.id`,
      [inst.id]
    );
    res.json(inst);
  });

  // Asignar (Gerencia/Supervisor con acceso a esa sucursal).
  router.patch('/api/rutinas/instances/:id/asignar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!isManager(user.role) || !(await canManagerAccessSucursal(user, inst.sucursal_id))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    if (['terminada', 'validada'].includes(inst.status)) { res.json({ error: 'Ya fue completada/validada — usá "Rehacer" si hace falta repetirla' }, 400); return; }
    const { assigned_to } = req.body || {};
    if (!assigned_to) { res.json({ error: 'Elegí a quién asignarla' }, 400); return; }
    if (inst.responsible_type === 'staff') {
      const target = await db.get('SELECT * FROM users WHERE id = ?', [assigned_to]);
      if (!target || target.role !== 'staff_operaciones') { res.json({ error: 'Elegí un Staff de Operaciones válido' }, 400); return; }
    }
    await db.run('UPDATE rutina_instances SET assigned_to = ?, assigned_by = ?, assigned_at = ?, status = ? WHERE id = ?', [Number(assigned_to), user.id, new Date().toISOString(), 'asignada', inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'asignada', null);
    const updated = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [inst.id]);
    await notifyAssigned(updated, user);
    res.json({ ok: true });
  });

  // Empezar (quien hace el trabajo de campo: Staff asignado, o cualquier
  // Supervisor/Gerencia de la sucursal si responsible_type='supervisor').
  router.patch('/api/rutinas/instances/:id/iniciar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!(await canDoFieldWork(user, inst))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    if (!['asignada', 'rehacer', 'pendiente'].includes(inst.status)) { res.json({ error: 'Esta rutina no se puede empezar en su estado actual' }, 400); return; }
    await db.run('UPDATE rutina_instances SET status = ?, started_at = ? WHERE id = ?', ['en_curso', new Date().toISOString(), inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'en_curso', null);
    res.json({ ok: true });
  });

  // Terminar: valida checklist completo + foto si es obligatoria.
  router.patch('/api/rutinas/instances/:id/terminar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!(await canDoFieldWork(user, inst))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    if (!['asignada', 'en_curso', 'rehacer', 'pendiente'].includes(inst.status)) { res.json({ error: 'Esta rutina no se puede marcar terminada en su estado actual' }, 400); return; }
    const items = await db.all('SELECT * FROM rutina_instance_items WHERE instance_id = ?', [inst.id]);
    if (items.length > 0 && items.some((i) => !i.completed)) { res.json({ error: 'Todavía hay ítems del checklist sin marcar' }, 400); return; }
    const { photo_data_url } = req.body || {};
    if (inst.photo_required) {
      const photo = photo_data_url || inst.photo_data_url;
      if (!photo) { res.json({ error: 'Esta rutina necesita una foto para marcarse como terminada' }, 400); return; }
      if (photo_data_url) {
        if (!photo_data_url.startsWith('data:image/')) { res.json({ error: 'Imagen inválida' }, 400); return; }
        if (photo_data_url.length > 3_500_000) { res.json({ error: 'La imagen es muy pesada, probá con otra' }, 400); return; }
      }
    }
    await db.run(
      'UPDATE rutina_instances SET status = ?, completed_at = ?, completed_by = ?, photo_data_url = COALESCE(?, photo_data_url) WHERE id = ?',
      ['terminada', new Date().toISOString(), user.id, photo_data_url || null, inst.id]
    );
    await logHistory(inst.id, user.id, inst.status, 'terminada', null);
    const updated = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [inst.id]);
    await attachExtrasToInstances([updated]);
    await notifyTerminada(updated, user);
    res.json({ ok: true });
  });

  // Validar (Gerencia/Supervisor).
  router.patch('/api/rutinas/instances/:id/validar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!isManager(user.role) || !(await canManagerAccessSucursal(user, inst.sucursal_id))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    if (inst.status !== 'terminada') { res.json({ error: 'Solo se puede validar una rutina ya terminada' }, 400); return; }
    await db.run('UPDATE rutina_instances SET status = ?, validated_by = ?, validated_at = ? WHERE id = ?', ['validada', user.id, new Date().toISOString(), inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'validada', null);
    res.json({ ok: true });
  });

  // Rehacer (Gerencia/Supervisor) — reabre el checklist y la foto, para que
  // la persona asignada la vuelva a hacer.
  router.patch('/api/rutinas/instances/:id/rehacer', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!isManager(user.role) || !(await canManagerAccessSucursal(user, inst.sucursal_id))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    if (inst.status !== 'terminada') { res.json({ error: 'Solo se puede pedir "rehacer" de una rutina ya terminada' }, 400); return; }
    const { note } = req.body || {};
    await db.run('UPDATE rutina_instances SET status = ?, completed_at = NULL, completed_by = NULL, photo_data_url = NULL WHERE id = ?', ['rehacer', inst.id]);
    await db.run('UPDATE rutina_instance_items SET completed = 0 WHERE instance_id = ?', [inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'rehacer', note || null);
    res.json({ ok: true });
  });

  // Parcial (quien hace el trabajo de campo, o Gerencia/Supervisor) — se
  // hizo una parte, no se puede terminar hoy; requiere nota.
  router.patch('/api/rutinas/instances/:id/parcial', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    const canManage = isManager(user.role) && (await canManagerAccessSucursal(user, inst.sucursal_id));
    if (!canManage && !(await canDoFieldWork(user, inst))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    const { note } = req.body || {};
    if (!note || !note.trim()) { res.json({ error: 'Contá qué parte quedó pendiente' }, 400); return; }
    await db.run('UPDATE rutina_instances SET status = ?, partial_note = ? WHERE id = ?', ['parcial', note.trim(), inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'parcial', note.trim());
    res.json({ ok: true });
  });

  // Reprogramar manualmente (Gerencia/Supervisor) — además de la
  // reprogramación automática al día de respaldo (ver settleStaleInstances).
  router.patch('/api/rutinas/instances/:id/reprogramar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!isManager(user.role) || !(await canManagerAccessSucursal(user, inst.sucursal_id))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    const { new_date, note } = req.body || {};
    if (!new_date) { res.json({ error: 'Elegí la nueva fecha' }, 400); return; }
    await db.run('UPDATE rutina_instances SET status = ?, scheduled_date = ? WHERE id = ?', ['reprogramada', new_date, inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'reprogramada', note || null);
    res.json({ ok: true });
  });

  // Checklist de una instancia (igual patrón que PATCH /api/subtasks/:id).
  router.patch('/api/rutinas/instance-items/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const item = await db.get('SELECT * FROM rutina_instance_items WHERE id = ?', [req.params.id]);
    if (!item) { res.json({ error: 'Ítem no encontrado' }, 404); return; }
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [item.instance_id]);
    if (!(await canDoFieldWork(user, inst))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    if (!['asignada', 'en_curso', 'rehacer', 'pendiente'].includes(inst.status)) { res.json({ error: 'Esta rutina ya no se puede modificar' }, 400); return; }
    const { completed } = req.body || {};
    await db.run('UPDATE rutina_instance_items SET completed = ? WHERE id = ?', [completed ? 1 : 0, item.id]);
    res.json({ ok: true });
  });

  // =====================================================================
  // Exportar resumen semanal a Excel (punto B3, reutiliza xlsx-writer.js).
  // =====================================================================
  router.get('/api/rutinas/export', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isManager(user.role)) { res.json({ error: 'No tenés acceso a Rutinas' }, 403); return; }
    const from = req.query.from || toDateStr(startOfRutinaWeekUTC(new Date()));
    const to = req.query.to || toDateStr(addDaysUTC(parseDateUTC(from), 6));
    await ensureRutinasUpToDate(to);
    const clauses = ['scheduled_date >= ?', 'scheduled_date <= ?'];
    const params = [from, to];
    if (!isUnrestricted(user.role)) {
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { res.json({ error: 'No tenés sucursales asignadas' }, 400); return; }
      clauses.push(`sucursal_id IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    } else if (req.query.sucursal_id) {
      clauses.push('sucursal_id = ?'); params.push(Number(req.query.sucursal_id));
    }
    const instances = await db.all(`SELECT * FROM rutina_instances WHERE ${clauses.join(' AND ')} ORDER BY scheduled_date, sucursal_id`, params);
    await attachExtrasToInstances(instances);
    const header = ['Fecha', 'Sucursal', 'Sector', 'Título', 'Responsable', 'Asignado a', 'Estado', 'Checklist', 'Validado por', 'Nota'];
    const rows = [header, ...instances.map((i) => [
      i.scheduled_date, i.sucursal_name || '', i.sector, i.title,
      i.responsible_type === 'staff' ? 'Staff' : 'Supervisor',
      i.assigned_to_name || '', i.status, `${i.items_done}/${i.items_total}`,
      i.validated_by_name || '', i.partial_note || '',
    ])];
    const buf = buildXlsxBuffer([{ name: 'Rutinas', rows }]);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="rutinas-${from}-a-${to}.xlsx"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
  });
}

module.exports = { register };
