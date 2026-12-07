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
//
// Ronda 9, punto 2: Staff de Operaciones deja de tener pantalla de Rutinas
// (y de usar esta API directamente) — cuando se le ASIGNA una instancia de
// responsible_type='staff', en vez de que la haga desde /rutinas.html,
// esa asignación crea (una sola vez) una TAREA común en Operaciones
// vinculada a esa instancia (tasks.rutina_instance_id), y de ahí en más
// Staff hace su trabajo de campo con la tarea de siempre. La instancia
// sigue existiendo y es lo que ve Gerencia/Supervisor en el calendario de
// Rutinas (para medir cumplimiento), pero su estado de campo (empezar/
// terminar/foto/checklist) ahora lo decide lo que pasa con la tarea
// vinculada — ver createOrUpdateLinkedTask/syncInstanceAfterAssign acá, y
// el otro lado de la sincronización (completar la tarea -> instancia
// "terminada") en routes/tasks.js (buscar "rutina_instance_id" ahí).
// Mismo criterio de "módulos separados, sin requerir uno al otro" que ya
// declara el comentario de arriba: la sincronización se hace con SQL
// directo de cada lado, nunca llamando a funciones no exportadas del otro
// archivo.
// Una instancia de responsible_type='supervisor' NUNCA genera tarea — ésas
// siguen gestionándose 100% desde la pantalla de Rutinas, como siempre.

const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const roles = require('../roles');
const { buildXlsxBuffer } = require('../xlsx-writer');
const audit = require('../audit');
const { validateImageDataUrl } = require('../image-validate');
const {
  RUTINA_SECTORS, RUTINA_RESPONSIBLE_TYPES, RUTINA_FREQUENCIES, RUTINA_MOMENTS, RUTINA_INSTANCE_STATUSES,
} = require('../schema');

// Ronda 9, punto 5 (rendimiento): "sacar imágenes de los listados" (pedido
// explícito). photo_data_url puede pesar hasta ~3.5MB (una foto en base64,
// ver PATCH .../terminar) y SOLO lo usa la vista de detalle de UNA
// instancia (GET /api/rutinas/instances/:id, que sigue trayéndola
// completa) — nunca las tarjetas/filas de la grilla semanal, mensual, "hoy"
// o el export a Excel. Esta lista de columnas (todas menos photo_data_url)
// es la que usan esos tres listados.
const INSTANCE_LIST_COLUMNS = `
  id, template_id, occurrence_key, title, description, sucursal_id, sector, responsible_type, moment, shift,
  photo_required, version, week_start_date, scheduled_date, original_scheduled_date, backup_weekday, status,
  assigned_to, assigned_by, assigned_at, started_at, completed_at, completed_by, partial_note, validated_by,
  validated_at, supervisor_id, created_at
`;

// Ronda 14, punto 3: mismo criterio que nowSqlTimestamp() de routes/tasks.js
// (duplicado a propósito, ver cabecera de este archivo sobre módulos
// separados) — rutina_instance_reads.last_opened_at se compara con un
// simple ">" de texto contra rutina_instance_comments.created_at, así que
// tiene que guardarse en el mismo formato que usa datetime('now') de
// SQLite ("YYYY-MM-DD HH:MM:SS"), nunca new Date().toISOString().
function nowSqlTimestamp() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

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
// ---------------------------------------------------------------------
// Ronda 22, punto 7.7: "día operativo" de Rutinas.
//
// El turno noche termina a las 02:00, así que una rutina del lunes se puede
// completar hasta las 02:00 del martes y sigue contando como del LUNES
// operativo. Además, "hoy" se calcula en hora de ARGENTINA: antes se usaba
// la fecha UTC del servidor, que cambia de día a las 21:00 de Argentina —
// a partir de esa hora las rutinas del día ya se daban por vencidas (no
// hechas / pasadas al día de respaldo) aunque el turno siguiera abierto.
//
// Se usa en todo lo que en Rutinas significa "hoy": generación y cierre
// de instancias vencidas (settleStaleInstances), qué semana es "esta
// semana", y la validación de las acciones de campo. No afecta a otros
// módulos.
// ---------------------------------------------------------------------
const RUTINA_DAY_CLOSE_HOUR = 2;
const RUTINA_TZ = 'America/Argentina/Buenos_Aires';
function operationalTodayStr(now = new Date()) {
  const shifted = new Date(now.getTime() - RUTINA_DAY_CLOSE_HOUR * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: RUTINA_TZ }).format(shifted);
}
function isIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const d = parseDateUTC(str);
  return !!d && toDateStr(d) === str;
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
// ---------------------------------------------------------------------
// "Por número de día" (ajustes de diciembre 2026). Una plantilla Mensual o
// Quincenal puede caer en fechas fijas del mes en vez de en días de semana:
// monthly_mode = 'dia_mes' y month_days = días elegidos separados por coma
// (1 a 31, y "L" = último día del mes). Si el mes no tiene ese día (31 en
// abril, 30 en febrero) cae el último día de ese mes. Las plantillas sin
// monthly_mode (todas las anteriores) o con 'ordinal' siguen exactamente
// como antes.
// ---------------------------------------------------------------------
const RUTINA_MONTHLY_MODES = ['ordinal', 'dia_mes'];
const QUINCENAL_MONTH_DAYS_DEFAULT = '15,L';
// Acepta un array ([1, 15, 'L']) o un texto ("1,15,L"). Devuelve el texto
// canónico (números en orden y "L" al final, sin repetidos) o null si hay
// algún valor inválido o no queda ninguno.
function normalizeMonthDays(input) {
  const raw = Array.isArray(input) ? input : String(input === null || input === undefined ? '' : input).split(',');
  const nums = new Set();
  let last = false;
  for (const item of raw) {
    const t = String(item).trim().toUpperCase();
    if (!t) continue;
    if (t === 'L') { last = true; continue; }
    const n = Number(t);
    if (!Number.isInteger(n) || n < 1 || n > 31) return null;
    nums.add(n);
  }
  const out = [...nums].sort((a, b) => a - b).map(String);
  if (last) out.push('L');
  return out.length ? out.join(',') : null;
}
function usesMonthDays(tpl) {
  return (tpl.frequency_type === 'mensual' || tpl.frequency_type === 'quincenal') && tpl.monthly_mode === 'dia_mes';
}
// Fechas (Date UTC, en orden y sin repetir) de un mes para una lista de días.
function monthDayDates(year, month, monthDaysStr) {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const days = new Set();
  for (const t of String(monthDaysStr || '').split(',')) {
    if (!t) continue;
    days.add(t === 'L' ? lastDay : Math.min(Number(t), lastDay));
  }
  return [...days].filter((d) => Number.isInteger(d) && d >= 1).sort((a, b) => a - b).map((d) => new Date(Date.UTC(year, month - 1, d)));
}
// Texto resumen: "Todos los 1 y 15 del mes", "El 15 y el último día de cada mes".
function monthDaysSummary(monthDaysStr) {
  const parts = String(monthDaysStr || '').split(',').filter(Boolean);
  if (parts.length === 0) return '';
  const nums = parts.filter((p) => p !== 'L');
  const last = parts.includes('L');
  const join = (arr) => (arr.length <= 1 ? arr.join('') : `${arr.slice(0, -1).join(', ')} y ${arr[arr.length - 1]}`);
  if (!last) return nums.length === 1 ? `Todos los ${nums[0]} del mes` : `Todos los ${join(nums)} del mes`;
  if (nums.length === 0) return 'El último día de cada mes';
  return `${nums.length === 1 ? 'El' : 'Los'} ${join(nums)} y el último día de cada mes`;
}
function frequencySummary(tpl) {
  return usesMonthDays(tpl) ? monthDaysSummary(tpl.month_days) : null;
}

const MAX_ITER_DAYS = 2000; // resguardo (~5 años) contra un bucle infinito
function computeOccurrenceDates(tpl, fromStr, toStrInclusive) {
  const start = parseDateUTC(tpl.start_date);
  const rangeTo = parseDateUTC(toStrInclusive);
  let from = parseDateUTC(fromStr);
  if (!start || !rangeTo || !from) return [];
  if (start > from) from = start;
  if (from > rangeTo) return [];
  const dates = [];

  if (usesMonthDays(tpl)) {
    // Fechas fijas del mes (mensual o quincenal "por fecha").
    let year = from.getUTCFullYear();
    let month = from.getUTCMonth() + 1;
    let iter = 0;
    while (iter < 240 && new Date(Date.UTC(year, month - 1, 1)) <= rangeTo) {
      iter += 1;
      for (const d of monthDayDates(year, month, tpl.month_days)) {
        if (d >= from && d <= rangeTo) dates.push(toDateStr(d));
      }
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
    return dates;
  }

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

// Ronda 9, punto 5 (rendimiento): partir un array en bloques, para mandar
// INSERT/UPDATE de varias filas por consulta en vez de una consulta por
// fila — y para no pasarnos del límite de parámetros por consulta de
// SQLite/Postgres cuando el lote es grande.
function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
const CHUNK_SIZE = 200;

// Genera, para UNA plantilla activa, las instancias que falten entre
// `fromStrOverride` (o su start_date si no se pasa) y `toStr` (inclusive) —
// idempotente: solo crea las fechas que todavía no existen (occurrence_key
// = la fecha). Copia el checklist de la versión A/B correspondiente (o el
// checklist único si ab_enabled=0).
// Ronda 9, punto 5: antes esto hacía 1 INSERT de instancia + 1 INSERT por
// ítem de checklist POR FECHA, en un loop secuencial — con una plantilla
// vieja (start_date de hace meses/años) eso eran miles de consultas una
// por una en cada corrida. Ahora inserta en LOTES (varias filas por
// consulta). `fromStrOverride` además permite acotar desde dónde se
// recalcula (ensureRutinasUpToDate ya no siempre arranca en start_date,
// ver más abajo) — "acotar el rango de fechas calculado" del pedido.
async function ensureInstancesForTemplate(tpl, toStr, fromStrOverride) {
  const fromStr = fromStrOverride && fromStrOverride > tpl.start_date ? fromStrOverride : tpl.start_date;
  const dates = computeOccurrenceDates(tpl, fromStr, toStr);
  if (dates.length === 0) return;
  const existingSet = new Set();
  for (const datesChunk of chunk(dates, CHUNK_SIZE)) {
    const existing = await db.all(
      `SELECT occurrence_key FROM rutina_instances WHERE template_id = ? AND occurrence_key IN (${datesChunk.map(() => '?').join(',')})`,
      [tpl.id, ...datesChunk]
    );
    for (const r of existing) existingSet.add(r.occurrence_key);
  }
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

  // 1) Insertar todas las instancias pendientes en lotes (INSERT multi-fila).
  for (const pendingChunk of chunk(pending, CHUNK_SIZE)) {
    const rowValuesSql = pendingChunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, \'pendiente\')').join(',');
    const params = [];
    for (const dateStr of pendingChunk) {
      const weekStart = toDateStr(startOfRutinaWeekUTC(parseDateUTC(dateStr)));
      const version = abVersionForDate(tpl, dateStr);
      const description = (version === 'B') ? tpl.description_b : tpl.description;
      params.push(
        tpl.id, dateStr, tpl.title, description, tpl.sucursal_id, tpl.sector, tpl.responsible_type, tpl.moment, tpl.shift,
        tpl.photo_required ? 1 : 0, version, weekStart, dateStr, dateStr, tpl.backup_weekday
      );
    }
    await db.run(
      `INSERT INTO rutina_instances
        (template_id, occurrence_key, title, description, sucursal_id, sector, responsible_type, moment, shift,
         photo_required, version, week_start_date, scheduled_date, original_scheduled_date, backup_weekday, status)
       VALUES ${rowValuesSql}`,
      params
    );
  }

  // 2) Traer los ids recién insertados (el motor no nos los devuelve de un
  // INSERT multi-fila) para poder insertar sus ítems de checklist.
  const newRows = [];
  for (const pendingChunk of chunk(pending, CHUNK_SIZE)) {
    const rows = await db.all(
      `SELECT id, occurrence_key, version FROM rutina_instances WHERE template_id = ? AND occurrence_key IN (${pendingChunk.map(() => '?').join(',')})`,
      [tpl.id, ...pendingChunk]
    );
    newRows.push(...rows);
  }

  // 3) Insertar TODOS los ítems de checklist de TODAS las instancias nuevas
  // en lotes, en vez de uno por ítem.
  const itemRows = [];
  for (const nr of newRows) {
    const items = await itemsFor(nr.version);
    for (const it of items) itemRows.push([nr.id, it.title, it.position]);
  }
  for (const itemsChunk of chunk(itemRows, CHUNK_SIZE)) {
    const valuesSql = itemsChunk.map(() => '(?, ?, ?)').join(',');
    await db.run(
      `INSERT INTO rutina_instance_items (instance_id, title, position) VALUES ${valuesSql}`,
      itemsChunk.flat()
    );
  }
}

// Ronda 9, punto 4 (ampliado después, a pedido explícito de Rocío): al
// editar una plantilla, propaga los datos nuevos a sus instancias futuras
// (scheduled_date de hoy en adelante) que todavía no están terminadas ni
// validadas — originalmente esto solo alcanzaba a 'pendiente' (nunca
// tocadas); ahora alcanza también a 'asignada', 'en_curso', 'reprogramada'
// y 'rehacer'. Rocío confirmó que prefiere esto a que el calendario quede
// desactualizado, aunque implique resetear los tildes del checklist de esa
// instancia (y, si corresponde, los de su tarea vinculada — ver abajo).
// Una instancia 'terminada'/'validada' (o ya en el pasado) NUNCA se toca
// por este camino — es el historial de cumplimiento que este módulo existe
// para medir, mismo criterio que ya se usa en el resto de la app.
//
// Dos campos quedan afuera del alcance ampliado, a propósito:
// sucursal_id y responsible_type. Cambiarlos en una instancia que YA está
// asignada/en curso rompería la lógica de acceso (quién la puede ver o
// gestionar depende de su sucursal) y, para 'staff', el vínculo con su
// tarea en Operaciones (que se creó para una sucursal/tipo de responsable
// que dejaría de coincidir con la instancia) — para esos dos campos, el
// cambio sigue aplicando solo a 'pendiente', igual que antes.
const FUTURE_UNFINISHED_STATUSES = ['pendiente', 'asignada', 'en_curso', 'reprogramada', 'rehacer'];

async function propagateTemplateEditToFutureInstances(templateId, tpl) {
  const todayStr = operationalTodayStr();
  const placeholders = FUTURE_UNFINISHED_STATUSES.map(() => '?').join(',');
  const futureInstances = await db.all(
    `SELECT * FROM rutina_instances WHERE template_id = ? AND scheduled_date >= ? AND status IN (${placeholders})`,
    [templateId, todayStr, ...FUTURE_UNFINISHED_STATUSES]
  );
  if (futureInstances.length === 0) return;
  const itemsByVersion = new Map();
  async function itemsFor(version) {
    const key = version || '__none__';
    if (itemsByVersion.has(key)) return itemsByVersion.get(key);
    const rows = version
      ? await db.all('SELECT title, position FROM rutina_template_items WHERE template_id = ? AND version = ? ORDER BY position, id', [templateId, version])
      : await db.all('SELECT title, position FROM rutina_template_items WHERE template_id = ? AND version IS NULL ORDER BY position, id', [templateId]);
    itemsByVersion.set(key, rows);
    return rows;
  }
  for (const inst of futureInstances) {
    // La versión A/B de CADA instancia no cambia (depende de en qué semana
    // cae, no de la plantilla) — lo que puede haber cambiado es el
    // CONTENIDO de esa versión.
    const version = tpl.ab_enabled ? inst.version : null;
    const title = tpl.title.trim();
    const description = version === 'B' ? (tpl.description_b || null) : (tpl.description || null);
    if (inst.status === 'pendiente') {
      await db.run(
        `UPDATE rutina_instances SET
          title = ?, description = ?, sucursal_id = ?, sector = ?, responsible_type = ?, moment = ?, shift = ?, photo_required = ?
         WHERE id = ?`,
        [title, description, Number(tpl.sucursal_id), tpl.sector, tpl.responsible_type, tpl.moment || 'durante_dia', tpl.shift || null, tpl.photo_required ? 1 : 0, inst.id]
      );
    } else {
      // Ya asignada/en curso/reprogramada/para rehacer: se actualiza el
      // contenido, pero NO sucursal_id ni responsible_type (ver comentario
      // de arriba, por qué esos dos quedan afuera).
      await db.run(
        `UPDATE rutina_instances SET
          title = ?, description = ?, sector = ?, moment = ?, shift = ?, photo_required = ?
         WHERE id = ?`,
        [title, description, tpl.sector, tpl.moment || 'durante_dia', tpl.shift || null, tpl.photo_required ? 1 : 0, inst.id]
      );
    }
    await db.run('DELETE FROM rutina_instance_items WHERE instance_id = ?', [inst.id]);
    const items = await itemsFor(version);
    for (const it of items) {
      await db.run('INSERT INTO rutina_instance_items (instance_id, title, position) VALUES (?, ?, ?)', [inst.id, it.title, it.position]);
    }
    // Si es de tipo Staff y ya tiene una tarea vinculada en Operaciones
    // (createOrUpdateLinkedTask la crea recién al asignar — una instancia
    // 'pendiente' nunca la tiene todavía), esa tarea es una COPIA aparte:
    // sin esto, quedaría con el título/checklist viejo mientras acá ya se
    // ve el nuevo — la misma clase de problema de "dos copias desincroni-
    // zadas" que ya se corrigió en otros puntos de esta app. Se actualiza
    // el título/descripción de la tarea, y se reemplazan SOLO las
    // subtareas que vinieron del checklist de la rutina (siempre con
    // created_by NULL — ver createOrUpdateLinkedTask); cualquier subtarea
    // agregada o delegada a mano después (siempre tiene created_by) se
    // deja intacta.
    if (inst.responsible_type === 'staff') {
      const linkedTask = await db.get('SELECT id FROM tasks WHERE rutina_instance_id = ?', [inst.id]);
      if (linkedTask) {
        await db.run('UPDATE tasks SET title = ?, description = ? WHERE id = ?', [title, description, linkedTask.id]);
        await db.run('DELETE FROM subtasks WHERE task_id = ? AND created_by IS NULL', [linkedTask.id]);
        const countRow = await db.get('SELECT COUNT(*) AS c FROM subtasks WHERE task_id = ?', [linkedTask.id]);
        let pos = countRow.c;
        for (const it of items) {
          await db.run('INSERT INTO subtasks (task_id, title, position, completed) VALUES (?, ?, ?, 0)', [linkedTask.id, it.title, pos]);
          pos += 1;
        }
      }
    }
  }
}

async function batchInsertHistory(rows) {
  if (rows.length === 0) return;
  for (const rowsChunk of chunk(rows, CHUNK_SIZE)) {
    const valuesSql = rowsChunk.map(() => '(?, ?, ?, ?, ?)').join(',');
    const params = rowsChunk.flatMap((r) => [r.instanceId, r.changedBy ?? null, r.oldStatus ?? null, r.newStatus, r.note ?? null]);
    await db.run(`INSERT INTO rutina_instance_history (instance_id, changed_by, old_status, new_status, note) VALUES ${valuesSql}`, params);
  }
}

// Ronda 22, punto 7.5: estados en los que una instancia sigue "abierta" para
// el trabajo de campo. 'reprogramada' faltaba en iniciar/terminar/checklist:
// una rutina reprogramada a otro día no se podía marcar como realizada en
// el día de destino.
const FIELD_ACTIVE_STATUSES = ['pendiente', 'asignada', 'en_curso', 'rehacer', 'reprogramada'];

// Antes de una acción de campo se aplica el cierre del día operativo (una
// sola vez por día, ver ensureRutinasUpToDate) y se vuelve a leer la
// instancia: así, pasadas las 02:00, una rutina del día anterior que nadie
// terminó ya está "no hecha" (o pasada a su día de respaldo) y no se puede
// marcar como realizada fuera de horario.
async function refreshInstanceForFieldAction(instId) {
  await ensureRutinasUpToDate(operationalTodayStr());
  return db.get('SELECT * FROM rutina_instances WHERE id = ?', [instId]);
}
function closedDayMessage(inst) {
  return inst.status === 'no_hecha'
    ? 'El plazo para esta rutina venció (se podía completar hasta las 02:00 del día siguiente). Quedó como "No hecha"; si hace falta, reprogramala.'
    : 'Esta rutina no se puede modificar en su estado actual';
}

// Punto B2: una instancia vencida (scheduled_date ya pasó) sin terminar se
// reprograma UNA vez al día de respaldo (si la plantilla tiene uno y
// todavía no se usó); si no tiene respaldo, o el respaldo TAMBIÉN venció,
// queda "no_hecha". Se llama dos veces seguidas desde ensureRutinasUpToDate
// para que ambos pasos (reprogramar y, si corresponde, no_hecha del
// respaldo) se resuelvan en la misma carga de página, sin esperar a la
// próxima vez que alguien entre.
// Ronda 9, punto 5: antes esto hacía (hasta) 2 consultas POR INSTANCIA
// vencida (un UPDATE + un INSERT de historial), una por una — con miles de
// instancias viejas sin tocar, un barrido entero de la tabla se traducía en
// miles de consultas secuenciales. Ahora junta todas las que van a
// "no_hecha" en un solo UPDATE (WHERE id IN (...)) + un solo INSERT de
// historial multi-fila, y todas las que se reprograman (cada una a una
// fecha distinta) en un solo UPDATE con CASE WHEN por id + su propio INSERT
// de historial multi-fila — "settleStaleInstances en una sola pasada con
// UPDATEs en lote" del pedido.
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
  if (rows.length === 0) return;

  const toNoHecha = [];
  const toReprogram = [];
  for (const inst of rows) {
    if (inst.backup_weekday != null && inst.scheduled_date === inst.original_scheduled_date) {
      const weekStart = parseDateUTC(inst.week_start_date);
      const backupDateStr = toDateStr(dateForWeekdayInWeek(weekStart, Number(inst.backup_weekday)));
      if (backupDateStr > inst.scheduled_date) {
        toReprogram.push({ id: inst.id, newDate: backupDateStr, oldStatus: inst.status });
        continue;
      }
    }
    toNoHecha.push({ id: inst.id, oldStatus: inst.status, hadBackup: inst.backup_weekday != null });
  }

  if (toNoHecha.length > 0) {
    for (const idsChunk of chunk(toNoHecha.map((r) => r.id), CHUNK_SIZE)) {
      await db.run(`UPDATE rutina_instances SET status = 'no_hecha' WHERE id IN (${idsChunk.map(() => '?').join(',')})`, idsChunk);
    }
    await batchInsertHistory(toNoHecha.map((r) => ({
      instanceId: r.id, changedBy: null, oldStatus: r.oldStatus, newStatus: 'no_hecha',
      note: r.hadBackup ? 'Vencida sin completar (el día de respaldo también venció)' : 'Vencida sin completar',
    })));
  }

  if (toReprogram.length > 0) {
    for (const batch of chunk(toReprogram, CHUNK_SIZE)) {
      const caseSql = batch.map(() => 'WHEN ? THEN ?').join(' ');
      const caseParams = batch.flatMap((r) => [r.id, r.newDate]);
      const ids = batch.map((r) => r.id);
      await db.run(
        `UPDATE rutina_instances SET status = 'reprogramada', scheduled_date = CASE id ${caseSql} END WHERE id IN (${ids.map(() => '?').join(',')})`,
        [...caseParams, ...ids]
      );
    }
    await batchInsertHistory(toReprogram.map((r) => ({
      instanceId: r.id, changedBy: null, oldStatus: r.oldStatus, newStatus: 'reprogramada',
      note: `Reprogramada automáticamente al día de respaldo (${r.newDate})`,
    })));
    // Ronda 9, punto 2: la reprogramación automática al día de respaldo
    // también actualiza la fecha de vencimiento de la tarea vinculada (si
    // la hay) — una sola consulta para traer todas las vinculadas del
    // lote, y un solo UPDATE con CASE WHEN para todas las que tengan tarea.
    for (const batch of chunk(toReprogram, CHUNK_SIZE)) {
      const ids = batch.map((r) => r.id);
      const linkedTasks = await db.all(`SELECT id, rutina_instance_id FROM tasks WHERE rutina_instance_id IN (${ids.map(() => '?').join(',')})`, ids);
      if (linkedTasks.length === 0) continue;
      const dateByInstance = new Map(batch.map((r) => [r.id, r.newDate]));
      const taskCaseSql = linkedTasks.map(() => 'WHEN ? THEN ?').join(' ');
      const taskCaseParams = linkedTasks.flatMap((t) => [t.id, dateByInstance.get(t.rutina_instance_id)]);
      const taskIds = linkedTasks.map((t) => t.id);
      await db.run(
        `UPDATE tasks SET due_date = CASE id ${taskCaseSql} END WHERE id IN (${taskIds.map(() => '?').join(',')})`,
        [...taskCaseParams, ...taskIds]
      );
    }
  }
}

// Ronda 9, punto 5: "disparador en alta/edición" (pedido explícito) —
// genera instancias para ESTA plantilla sola, ahora mismo, en vez de
// esperar al barrido diario de ensureRutinasUpToDate (que además no
// recorrería las demás plantillas solo porque una cambió). El horizonte
// usado es el mismo que ya esté generado globalmente (si es mayor) o, si
// todavía no se generó nada, un horizonte inicial razonable (2 meses) —
// así una plantilla recién creada/editada ya aparece en "Rutinas de hoy" y
// en el calendario sin esperar a mañana.
async function triggerInstanceGenerationForTemplate(tpl) {
  if (!tpl.active) return;
  const todayStr = operationalTodayStr();
  const state = await db.get('SELECT * FROM rutina_generation_state WHERE id = 1');
  const defaultHorizon = toDateStr(addDaysUTC(parseDateUTC(todayStr), 60));
  const horizon = state && state.horizon_to && state.horizon_to > defaultHorizon ? state.horizon_to : defaultHorizon;
  await ensureInstancesForTemplate(tpl, horizon);
}

// Ronda 9, punto 5 (rendimiento) — CORRECCIÓN sobre el criterio de rondas
// anteriores: esto se llamaba al principio de CADA endpoint de
// lectura/escritura de Rutinas, sin importar si había algo nuevo para
// generar — con varias plantillas viejas, eso significaba recorrer TODAS
// las plantillas activas (recalculando sus fechas desde start_date) y
// barrer la tabla entera de instancias buscando vencidas, en cada carga de
// pantalla, la hiciera quien la hiciera (medido: ~47s la primera vez con
// datos de prueba representativos, ver INFORME_RONDA_9.md). El pedido es
// explícito: que esto corra, como mucho, una vez por día — más un
// disparador inmediato cuando se crea/edita una plantilla (ver
// POST/PATCH /api/rutinas/templates más abajo, que llaman a
// ensureInstancesForTemplate directo para ESA plantilla sola, sin pasar
// por acá) y cuando alguien pide ver un rango que todavía no está
// generado (si no, navegar varios meses adelante en el calendario
// mostraría vacío hasta el día siguiente).
// rutina_generation_state (fila única, id=1) guarda hasta cuándo ya se
// generó (horizon_to) y qué día se corrió la última vez (last_run_date).
// MAX_HORIZON_DAYS acota el rango calculado (pedido explícito: "acotar el
// rango de fechas calculado") para que un pedido con un `to` absurdo no
// dispare una generación de años hacia adelante.
const MAX_HORIZON_DAYS = 400;
async function ensureRutinasUpToDate(toStrAtLeast) {
  const todayStr = operationalTodayStr();
  const maxAllowed = toDateStr(addDaysUTC(parseDateUTC(todayStr), MAX_HORIZON_DAYS));
  const requestedTo = toStrAtLeast && toStrAtLeast > todayStr ? toStrAtLeast : todayStr;
  const boundedTo = requestedTo > maxAllowed ? maxAllowed : requestedTo;

  const state = await db.get('SELECT * FROM rutina_generation_state WHERE id = 1');
  const needsSweep = !state || state.last_run_date !== todayStr || !state.horizon_to || boundedTo > state.horizon_to;
  if (!needsSweep) return; // ya se corrió hoy y ya cubre el rango pedido: nada que hacer.

  // Solo recalculamos desde un poco antes del horizonte ya generado (no
  // desde start_date de cada plantilla de nuevo) — eso es lo que evita que
  // el rango a calcular crezca sin límite con el tiempo de vida de la
  // plantilla. Si nunca se corrió (primera vez en la vida de la base), se
  // usa start_date de cada plantilla (backfill completo, una sola vez).
  const sweepFrom = state && state.horizon_to ? toDateStr(addDaysUTC(parseDateUTC(state.horizon_to), -3)) : null;

  const templates = await db.all('SELECT * FROM rutina_templates WHERE active = 1');
  for (const tpl of templates) {
    await ensureInstancesForTemplate(tpl, boundedTo, sweepFrom);
  }
  await settleStaleInstances(todayStr);
  await settleStaleInstances(todayStr);

  const newHorizon = state && state.horizon_to && state.horizon_to > boundedTo ? state.horizon_to : boundedTo;
  if (state) {
    await db.run('UPDATE rutina_generation_state SET last_run_date = ?, horizon_to = ? WHERE id = 1', [todayStr, newHorizon]);
  } else {
    await db.run('INSERT INTO rutina_generation_state (id, last_run_date, horizon_to) VALUES (1, ?, ?)', [todayStr, newHorizon]);
  }
}

// ---------------------------------------------------------------------
// Permisos (punto B4).
// ---------------------------------------------------------------------
function isManager(role) { return roles.RUTINAS_MANAGE_INSTANCE_ROLES.includes(role); }
// "Gerencia" a los efectos de Rutinas (puede crear plantillas, asignar
// supervisor a cargo, etc.) — esto NO cambió en la Ronda 15: sigue siendo
// admin_general/directora_operaciones/gerente_operaciones, los tres por
// igual. Lo que cambió es que, de esos tres, ya no todos ven/actúan sobre
// TODAS las sucursales — ver canManagerAccessSucursal y
// sucursalAllowedForTemplates más abajo, que son los que ahora distinguen
// "Gerencia sin restricción de sucursal" (solo Admin/Directora) de
// "Gerencia acotada a sus sucursales" (Gerente de Operaciones).
function isUnrestricted(role) { return roles.isRutinasUnrestricted(role); }

// Ronda 15, punto 1: antes, CUALQUIER rol "unrestricted" (incluido Gerente
// de Operaciones) pasaba siempre acá, sin mirar sus sucursales asignadas.
// Ahora solo Admin/Directora (isSucursalUnrestricted) pasan sin chequeo;
// Gerente de Operaciones queda en la MISMA rama que Supervisor, con el
// mismo chequeo contra user_sucursales.
async function canManagerAccessSucursal(user, sucursalId) {
  if (roles.isSucursalUnrestricted(user.role)) return true;
  if (user.role === 'supervisor' || user.role === 'gerente_operaciones') {
    const ids = await userSucursalIds(user.id);
    return ids.includes(sucursalId);
  }
  return false;
}

// Mismo criterio que canManagerAccessSucursal, para decidir si una
// plantilla (rutina_templates, no una instancia puntual) es de una
// sucursal que esta Gerencia puede gestionar.
async function sucursalAllowedForTemplates(user, sucursalId) {
  if (roles.isSucursalUnrestricted(user.role)) return true;
  const ids = await userSucursalIds(user.id);
  return ids.includes(Number(sucursalId));
}

// Quién puede hacer el trabajo DE LA RUTINA en sí (empezar/terminar/
// checklist/parcial) A TRAVÉS DE ESTA API: cualquier Supervisor/Gerencia
// con acceso a esa sucursal — "el supervisor a cargo, cualquier supervisor
// de la sucursal, o Gerencia", sin que importe quién sea el supervisor a
// cargo (supervisor_id) ni si la instancia es de tipo 'staff' o
// 'supervisor' (Ronda 14, punto 4 — ver tabla final en
// INFORME_RONDA_14.md).
//
// Ronda 9, punto 2 (YA NO aplica tal cual): hasta la Ronda 13, esto
// devolvía SIEMPRE false para responsible_type='staff' — Staff de
// Operaciones no tiene pantalla de Rutinas, así que esto nunca habilitaba
// a Staff (su trabajo de campo normal sigue pasando por la tarea de
// Operaciones vinculada, ver tasks.rutina_instance_id y la nota grande al
// principio del archivo) — lo que bloqueaba sin querer era que un
// Supervisor/Gerencia pudiera marcar DIRECTAMENTE una rutina de Staff
// desde esta pantalla (el bug que Rocío encontró leyendo el código: el
// botón "Terminar" no aparecía para una rutina de Staff, solo "Parcial con
// nota", porque /parcial ya tenía un fallback a canManage pero /iniciar,
// /terminar e /instance-items llamaban a canDoFieldWork solos). Ronda 14,
// punto 4 pide exactamente lo contrario: que un manager SÍ pueda marcarla
// directamente — ver PATCH .../terminar más abajo, que distingue "la
// completó el Staff por su tarea" (sigue en 'terminada', sin tocar) de "un
// manager la marcó acá directo" (pasa a 'validada' de una, y cierra la
// tarea vinculada si la hay).
async function canDoFieldWork(user, instance) {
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

// Ronda 14: `viewerUserId` (opcional) agrega comment_count/unread_count
// PARA ESE usuario — se omite en contextos sin un usuario puntual (no
// hace falta hoy, pero se deja preparado). Todo lo demás (checklist,
// nombres, sucursal, tarea vinculada) no depende del viewer, como antes.
async function attachExtrasToInstances(instances, viewerUserId) {
  if (instances.length === 0) return instances;
  const ids = instances.map((i) => i.id);
  const placeholders = ids.map(() => '?').join(',');
  const itemsRows = await db.all(`SELECT * FROM rutina_instance_items WHERE instance_id IN (${placeholders})`, ids);
  attachItemsAndExtras(instances, itemsRows);
  const userIds = [...new Set(instances.flatMap((i) => [i.assigned_to, i.assigned_by, i.completed_by, i.validated_by, i.supervisor_id]).filter(Boolean))];
  if (userIds.length > 0) {
    const userRows = await db.all(`SELECT id, name FROM users WHERE id IN (${userIds.map(() => '?').join(',')})`, userIds);
    const nameById = new Map(userRows.map((u) => [u.id, u.name]));
    for (const inst of instances) {
      inst.assigned_to_name = inst.assigned_to ? nameById.get(inst.assigned_to) || null : null;
      inst.assigned_by_name = inst.assigned_by ? nameById.get(inst.assigned_by) || null : null;
      inst.completed_by_name = inst.completed_by ? nameById.get(inst.completed_by) || null : null;
      inst.validated_by_name = inst.validated_by ? nameById.get(inst.validated_by) || null : null;
      // Ronda 14, punto 1: "supervisor a cargo" — distinto de assigned_to
      // (ver cabecera del archivo y migrateRutinaSupervisorColumn).
      inst.supervisor_name = inst.supervisor_id ? nameById.get(inst.supervisor_id) || null : null;
    }
  } else {
    for (const inst of instances) inst.supervisor_name = null;
  }
  const sucursalIds = [...new Set(instances.map((i) => i.sucursal_id))];
  const sucRows = await db.all(`SELECT id, name FROM sucursales WHERE id IN (${sucursalIds.map(() => '?').join(',')})`, sucursalIds);
  const sucNameById = new Map(sucRows.map((s) => [s.id, s.name]));
  for (const inst of instances) inst.sucursal_name = sucNameById.get(inst.sucursal_id) || null;
  // Ronda 9, punto 2: id de la tarea de Operaciones vinculada (solo existe
  // para responsible_type='staff' ya asignada) — lo usa el frontend para
  // mostrar "Ver tarea" en vez de los botones de campo que Staff ya no usa.
  const taskRows = await db.all(`SELECT id, rutina_instance_id FROM tasks WHERE rutina_instance_id IN (${placeholders})`, ids);
  const taskIdByInstance = new Map(taskRows.map((t) => [t.rutina_instance_id, t.id]));
  for (const inst of instances) inst.linked_task_id = taskIdByInstance.get(inst.id) || null;

  // Ronda 14, punto 3: cantidad de comentarios (todos) + "sin leer" PARA
  // ESTE viewer — mismo patrón exacto que ya usa unreadCommentRows en
  // routes/tasks.js (ver attachExtras ahí) con rutina_instance_reads en
  // vez de task_reads. Un comentario propio del viewer nunca cuenta como
  // "sin leer" (excluido con user_id != ?, igual que tasks.js).
  const [countRows, unreadRows] = await Promise.all([
    db.all(`SELECT instance_id, COUNT(*) AS c FROM rutina_instance_comments WHERE instance_id IN (${placeholders}) GROUP BY instance_id`, ids),
    viewerUserId
      ? db.all(
          `SELECT ric.instance_id, COUNT(*) AS c FROM rutina_instance_comments ric
           LEFT JOIN rutina_instance_reads rir ON rir.instance_id = ric.instance_id AND rir.user_id = ?
           WHERE ric.instance_id IN (${placeholders}) AND (ric.user_id IS NULL OR ric.user_id != ?)
             AND (rir.last_opened_at IS NULL OR ric.created_at > rir.last_opened_at)
           GROUP BY ric.instance_id`,
          [viewerUserId, ...ids, viewerUserId]
        )
      : Promise.resolve([]),
  ]);
  const countByInstance = new Map(countRows.map((r) => [r.instance_id, r.c]));
  const unreadByInstance = new Map(unreadRows.map((r) => [r.instance_id, r.c]));
  for (const inst of instances) {
    inst.comment_count = Number(countByInstance.get(inst.id) || 0);
    inst.unread_comment_count = Number(unreadByInstance.get(inst.id) || 0);
  }
  return instances;
}

// Ronda 11, punto 3: ESTA función (notifyAssigned, "Rutina asignada: ...")
// se ELIMINA a propósito -- asignar o reasignar una rutina ya no manda
// ninguna notificación al panel. El aviso de que hay algo nuevo lo sigue
// dando la tarea vinculada en el tablero (queda marcada "Nueva"/sin leer
// hasta que la persona la abre, ver task_reads) -- eso no cambia. Las
// notificaciones ya mandadas con este título, de antes de este cambio, se
// borran una sola vez en schema.js (deleteExistingAssignmentNotifications).
// Hasta la Ronda 13 había, un poco más abajo, una función notifyTerminada
// -- un aviso DISTINTO (que una rutina quedó terminada, pendiente de
// validar, a Supervisor/Gerencia) que no se tocó en la Ronda 11 (ver
// INFORME_RONDA_11.md, punto 3). Ronda 14, punto 4: esa función SE ELIMINA
// -- PATCH .../terminar más abajo ya no deja una instancia en "terminada,
// pendiente de validar" cuando la marca un manager por esta vía (pasa
// derecho a 'validada', ver ese endpoint), así que ese aviso ya no tiene
// ningún momento en el que mandarse desde ACÁ. El aviso equivalente para
// cuando la completa el STAFF a través de su tarea vinculada sigue
// existiendo tal cual, duplicado en routes/tasks.js como
// notifyRutinaTerminadaFromTask -- ese camino no cambió en nada.

// ---------------------------------------------------------------------
// Ronda 9, punto 2: tarea de Operaciones vinculada a una instancia de
// responsible_type='staff'. Ver nota grande al principio del archivo.
// ---------------------------------------------------------------------

// Ronda 10, punto 1 — CORRECCIÓN: lo de arriba (ver comentario viejo que
// describía "primera área por id") era el bug reportado en producción: la
// tarea vinculada caía en la PRIMERA área (por id) que tuviera la persona
// asignada, no necesariamente Operaciones — si alguien tenía además
// Mantenimiento con un id menor, la tarea quedaba en Mantenimiento y
// desaparecía del tablero de Operaciones (que filtra por area_id), aunque
// la notificación sí le llegara. El pedido es explícito: la tarea vinculada
// a una rutina SIEMPRE va al área "Operaciones" (la que ya usa el resto de
// Operaciones/Mi Tablero) y a la sucursal DE LA RUTINA — nunca a un área
// "Rutinas" aparte (esa idea se descarta de punta a punta: ver migración
// `removeRutinasAreaIfPresent` en schema.js, que además limpia cualquier
// área "Rutinas" que haya quedado de la Ronda 9).
async function getOperacionesAreaId() {
  const area = await db.get(`SELECT id FROM areas WHERE name = 'Operaciones'`);
  if (!area) {
    // No debería pasar (seed.js siempre crea esta área), pero si alguien la
    // renombró o borró desde Administración, mejor un error claro acá que
    // una tarea cayendo en cualquier lado.
    throw new Error('No existe un área llamada "Operaciones" — revisá Administración > Áreas.');
  }
  return area.id;
}

// Valida, ANTES de asignar, que la persona elegida realmente tenga acceso a
// Operaciones y a la sucursal de la rutina — si no, antes se creaba la
// tarea igual (en la primera área que tuviera, ver comentario de arriba);
// ahora se avisa en la asignación en vez de fallar en silencio.
async function validateStaffForRutinaTask(assignedToUserId, sucursalId) {
  const operacionesAreaId = await getOperacionesAreaId();
  const hasArea = await db.get('SELECT 1 FROM user_areas WHERE user_id = ? AND area_id = ?', [assignedToUserId, operacionesAreaId]);
  const hasSucursal = await db.get('SELECT 1 FROM user_sucursales WHERE user_id = ? AND sucursal_id = ?', [assignedToUserId, sucursalId]);
  if (!hasArea && !hasSucursal) return 'Esa persona no tiene asignada el área Operaciones ni esta sucursal — asignáselas primero desde Administración.';
  if (!hasArea) return 'Esa persona no tiene asignada el área Operaciones — asignásela primero desde Administración.';
  if (!hasSucursal) return 'Esa persona no tiene asignada esta sucursal — asignásela primero desde Administración.';
  return null;
}

async function getLinkedTask(instanceId) {
  return db.get('SELECT * FROM tasks WHERE rutina_instance_id = ?', [instanceId]);
}

// Crea (primera asignación) o actualiza (reasignación/reprogramación) la
// tarea vinculada a una instancia "staff". Nunca duplica: si ya existe una
// tarea con ese rutina_instance_id, la reusa.
async function createOrUpdateLinkedTask(instance, assignedToUserId, actingUser) {
  const existing = await getLinkedTask(instance.id);
  if (existing) {
    // Reasignación: cambia el asignado de la MISMA tarea (no crea otra) y
    // re-sincroniza fecha/sucursal/turno por si cambiaron desde que se creó.
    await db.run('DELETE FROM task_assignees WHERE task_id = ?', [existing.id]);
    await db.run('INSERT INTO task_assignees (task_id, user_id, via_subtask) VALUES (?, ?, 0)', [existing.id, assignedToUserId]);
    await db.run(
      'UPDATE tasks SET assignee_id = ?, due_date = ?, sucursal_id = ?, shift = ? WHERE id = ?',
      [assignedToUserId, instance.scheduled_date, instance.sucursal_id, instance.shift, existing.id]
    );
    return existing.id;
  }
  const areaId = await getOperacionesAreaId();
  const result = await db.run(
    `INSERT INTO tasks (area_id, sucursal_id, title, description, source, due_date, priority, shift, created_by, rutina_instance_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [areaId, instance.sucursal_id, instance.title, instance.description || null, 'rutina', instance.scheduled_date, 'media', instance.shift, actingUser.id, instance.id]
  );
  const taskId = result.lastInsertRowid;
  await db.run('INSERT INTO task_assignees (task_id, user_id, via_subtask) VALUES (?, ?, 0)', [taskId, assignedToUserId]);
  await db.run('UPDATE tasks SET assignee_id = ? WHERE id = ?', [assignedToUserId, taskId]);
  // Checklist -> subtareas, una sola vez (copia de lo que ya tenía la
  // instancia, que a su vez lo copió de la plantilla al generarse).
  const items = await db.all('SELECT title, position FROM rutina_instance_items WHERE instance_id = ? ORDER BY position, id', [instance.id]);
  for (const it of items) {
    await db.run('INSERT INTO subtasks (task_id, title, position, completed) VALUES (?, ?, ?, 0)', [taskId, it.title, it.position]);
  }
  // Quien asigna ya "la conoce" (igual criterio que markTaskRead al crear
  // una tarea normal en tasks.js) — evita que le aparezca "Nueva" a quien
  // acaba de asignarla.
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  await db.run('INSERT INTO task_reads (task_id, user_id, read_at, last_opened_at) VALUES (?, ?, ?, ?)', [taskId, actingUser.id, now, now]);
  return taskId;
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
    // Las rutinas "por número de día" no tienen un día de semana fijo (el 15
    // cae cada mes en un día distinto): no entran en este conteo.
    if (usesMonthDays(tpl)) continue;
    if (tpl.frequency_type === 'semanal' || tpl.frequency_type === 'quincenal') {
      const weekdays = (tpl.weekdays || '').split(',').filter(Boolean).map(Number).filter((n) => !Number.isNaN(n));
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

// Ronda 10, punto 2 — CORRECCIÓN: la comparación de abajo ahora siempre
// compara NÚMEROS, nunca el tipo que haya devuelto el motor de base de
// datos para cada lado (pedido explícito, como defensa adicional —
// ver nota larga donde se usa el resultado de esta función sobre lo que
// se pudo y no se pudo confirmar contra Postgres en esta ronda).
// Además, ahora admin_general SIEMPRE puede editar/eliminar cualquier
// rutina, sea quien sea el creador (pedido explícito: "como respaldo si
// quien la creó ya no está"). El resto de los roles de Gerencia
// (directora_operaciones, gerente_operaciones) siguen en solo lectura si
// no son quien la creó — se interpreta el pedido literal ("admin_general
// también puede...El RESTO sigue en solo lectura"), distinto del criterio
// que se usa en roles.js para ADMIN_ROLES (que sí trata a
// directora_operaciones igual que admin_general en todo lo demás de la
// app) — queda documentado acá y en el informe como una interpretación
// explícita de este punto puntual, no un error ni un olvido.
function canEditTemplate(tpl, user) {
  if (user.role === 'admin_general') return true;
  return Number(tpl.created_by) === Number(user.id);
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
  if (body.monthly_mode !== undefined && body.monthly_mode !== null && body.monthly_mode !== '' && !RUTINA_MONTHLY_MODES.includes(body.monthly_mode)) {
    return 'Elegí "Por día de la semana" o "Por número de día"';
  }
  if (usesMonthDays(body)) {
    const days = normalizeMonthDays(body.month_days);
    if (!days) return 'Elegí al menos un día del mes (del 1 al 31, o "Último día del mes")';
    if (frequency_type === 'quincenal' && days.split(',').length !== 2) return 'Una rutina quincenal por fecha lleva exactamente dos días del mes (por defecto, el 15 y el último día)';
    if (ab_enabled && !body.ab_anchor_date) return 'Si activás contenido A/B, elegí la fecha que marca la primera "semana A"';
    return null;
  }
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

// Valores de las columnas que definen el calendario de una plantilla, en el
// orden: weekdays, quincenal_week, monthly_week_ordinal, monthly_weekday,
// monthly_mode, month_days. En modo "por número de día" solo quedan cargados
// monthly_mode y month_days; en los modos de siempre, lo mismo que antes
// (monthly_mode 'ordinal' para mensual/quincenal, vacío para semanal).
function scheduleColumns(t) {
  if (usesMonthDays(t)) return [null, null, null, null, 'dia_mes', normalizeMonthDays(t.month_days)];
  const weekdays = Array.isArray(t.weekdays) ? (t.weekdays.join(',') || null) : (t.weekdays || null);
  return [
    weekdays,
    t.frequency_type === 'quincenal' ? t.quincenal_week : null,
    t.frequency_type === 'mensual' ? Number(t.monthly_week_ordinal) : null,
    t.frequency_type === 'mensual' ? Number(t.monthly_weekday) : null,
    t.frequency_type === 'semanal' ? null : 'ordinal',
    null,
  ];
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
    // Ronda 15, punto 1: si pide una sucursal puntual que no es suya, 403 en
    // vez de devolverle igual la lista (antes no se chequeaba nada acá).
    if (sucursal_id && !(await sucursalAllowedForTemplates(user, sucursal_id))) {
      res.json({ error: 'No tenés acceso a esa sucursal' }, 403); return;
    }
    // Ronda 9 (punto 4): las plantillas eliminadas (soft-delete) nunca
    // aparecen en el listado, aunque su historial de instancias pasadas siga
    // existiendo en la base para no perder el registro.
    const clauses = ['(deleted IS NULL OR deleted = 0)'];
    const params = [];
    if (sucursal_id) {
      clauses.push('sucursal_id = ?'); params.push(Number(sucursal_id));
    } else if (!roles.isSucursalUnrestricted(user.role)) {
      // Ronda 15, punto 1: sin filtro puntual, Gerente de Operaciones ve
      // solo las plantillas de SUS sucursales (antes veía todas, de
      // cualquier sucursal, igual que Admin/Directora).
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { res.json([]); return; }
      clauses.push(`sucursal_id IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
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
        t.frequency_summary = frequencySummary(t);
        t.items = all.filter((i) => !t.ab_enabled || i.version === 'A' || i.version == null).map((i) => ({ id: i.id, title: i.title }));
        t.items_b = t.ab_enabled ? all.filter((i) => i.version === 'B').map((i) => ({ id: i.id, title: i.title })) : [];
      }
      // Ronda 9, punto 6: "solo quien creó una rutina puede editarla" — el
      // frontend necesita saber quién la creó (para mostrar "Creada por
      // [nombre]") y si ESTE usuario puede tocarla (`can_edit`), para
      // deshabilitar Editar/Desactivar/Eliminar en las que no son suyas sin
      // tener que adivinarlo comparando ids a mano del lado del cliente.
      const creatorIds = [...new Set(templates.map((t) => t.created_by).filter(Boolean))];
      if (creatorIds.length > 0) {
        const creatorRows = await db.all(`SELECT id, name FROM users WHERE id IN (${creatorIds.map(() => '?').join(',')})`, creatorIds);
        const nameById = new Map(creatorRows.map((u) => [u.id, u.name]));
        for (const t of templates) {
          t.created_by_name = t.created_by ? (nameById.get(t.created_by) || null) : null;
          t.can_edit = canEditTemplate(t, user);
        }
      } else {
        for (const t of templates) { t.created_by_name = null; t.can_edit = true; }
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
    if (!(await sucursalAllowedForTemplates(user, tpl.sucursal_id))) { res.json({ error: 'No tenés acceso a esta plantilla' }, 403); return; }
    const allItems = await db.all('SELECT * FROM rutina_template_items WHERE template_id = ? ORDER BY position, id', [tpl.id]);
    tpl.items = allItems.filter((i) => i.version === 'A' || i.version == null).map((i) => ({ id: i.id, title: i.title }));
    tpl.items_b = allItems.filter((i) => i.version === 'B').map((i) => ({ id: i.id, title: i.title }));
    if (tpl.created_by) {
      const creator = await db.get('SELECT name FROM users WHERE id = ?', [tpl.created_by]);
      tpl.created_by_name = creator ? creator.name : null;
    } else {
      tpl.created_by_name = null;
    }
    tpl.can_edit = canEditTemplate(tpl, user);
    tpl.frequency_summary = frequencySummary(tpl);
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
    // Ronda 15, punto 1: Gerente de Operaciones solo puede crear plantillas
    // para SU sucursal (antes podía elegir cualquiera).
    if (!(await sucursalAllowedForTemplates(user, body.sucursal_id))) { res.json({ error: 'No tenés acceso a esa sucursal' }, 403); return; }
    const result = await db.run(
      `INSERT INTO rutina_templates
        (title, description, sucursal_id, sector, responsible_type, frequency_type, weekdays, quincenal_week,
         monthly_week_ordinal, monthly_weekday, monthly_mode, month_days, ab_enabled, ab_anchor_date, description_b, backup_weekday,
         moment, shift, photo_required, active, start_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        body.title.trim(), body.description || null, Number(body.sucursal_id), body.sector, body.responsible_type, body.frequency_type,
        ...scheduleColumns(body),
        body.ab_enabled ? 1 : 0, body.ab_enabled ? body.ab_anchor_date : null, body.ab_enabled ? (body.description_b || null) : null,
        body.backup_weekday !== undefined && body.backup_weekday !== null && body.backup_weekday !== '' ? Number(body.backup_weekday) : null,
        body.moment || 'durante_dia', body.shift || null, body.photo_required ? 1 : 0, body.active === false ? 0 : 1, body.start_date, user.id,
      ]
    );
    const templateId = result.lastInsertRowid;
    await saveTemplateItems(templateId, body.items, body.ab_enabled ? 'A' : null);
    if (body.ab_enabled) await saveTemplateItems(templateId, body.items_b, 'B');
    // Ronda 9, punto 5: generar sus instancias AHORA (disparador en alta),
    // en vez de esperar al barrido diario — si no, una plantilla recién
    // creada no aparecería en el calendario hasta el día siguiente.
    const newTpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [templateId]);
    await triggerInstanceGenerationForTemplate(newTpl);
    const warnings = await computeOverloadWarnings(Number(body.sucursal_id), templateId);
    res.json({ id: templateId, warnings });
  });

  router.patch('/api/rutinas/templates/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const tpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [req.params.id]);
    if (!tpl) { res.json({ error: 'Plantilla no encontrada' }, 404); return; }
    // Ronda 15, punto 1: no puede ni ver/editar una plantilla de una
    // sucursal que no es la suya, aunque la haya creado él mismo (no
    // debería poder pasar de ahora en más, pero cubre el caso de una
    // plantilla vieja o de una sucursal que le sacaron después).
    if (!(await sucursalAllowedForTemplates(user, tpl.sucursal_id))) { res.json({ error: 'No tenés acceso a esta plantilla' }, 403); return; }
    // Ronda 10, punto 2: ver canEditTemplate() — quien la creó, o
    // admin_general como respaldo, siempre puede. El resto, no.
    if (!canEditTemplate(tpl, user)) { res.json({ error: 'Solo quien creó esta rutina (o Administración General) puede modificarla' }, 403); return; }
    const body = req.body || {};
    const merged = { ...tpl, ...body };
    merged.weekdays = body.weekdays !== undefined ? body.weekdays : (tpl.weekdays || '').split(',').filter(Boolean).map(Number);
    const err = validateTemplatePayload(merged);
    if (err) { res.json({ error: err }, 400); return; }
    const sucursal = await db.get('SELECT id FROM sucursales WHERE id = ?', [merged.sucursal_id]);
    if (!sucursal) { res.json({ error: 'La sucursal elegida no existe' }, 400); return; }
    // Ronda 15, punto 1: tampoco puede MOVER una plantilla a una sucursal
    // ajena.
    if (!(await sucursalAllowedForTemplates(user, merged.sucursal_id))) { res.json({ error: 'No tenés acceso a esa sucursal' }, 403); return; }
    // Ronda 9, punto 4 — CORRECCIÓN sobre el criterio de la ronda 8: antes,
    // editar la plantilla solo afectaba a las instancias que se generaran
    // de ahí en más; una instancia FUTURA que ya se había generado (porque
    // alguien ya había mirado esa semana en el calendario) se quedaba
    // para siempre con la copia vieja, aunque todavía no la hubiera tocado
    // nadie — el pedido es explícito: el cambio tiene que propagarse a esas.
    // Alcance ampliado después (ver propagateTemplateEditToFutureInstances,
    // más arriba en este archivo, para el detalle completo): al principio
    // esto solo alcanzaba a 'pendiente' (nunca tocada); Rocío pidió
    // explícitamente que el cambio llegue también a una instancia ya
    // asignada/en curso/reprogramada/para rehacer, aceptando que eso
    // resetea los tildes de su checklist (y los de su tarea vinculada en
    // Operaciones, si la tiene). Desactivarla (active=0) sigue sin tocar
    // ninguna instancia ya generada, sea cual sea su estado — solo detiene
    // la generación de instancias NUEVAS, como ya documentaba la ronda 8.
    await db.run(
      `UPDATE rutina_templates SET
        title = ?, description = ?, sucursal_id = ?, sector = ?, responsible_type = ?, frequency_type = ?, weekdays = ?,
        quincenal_week = ?, monthly_week_ordinal = ?, monthly_weekday = ?, monthly_mode = ?, month_days = ?, ab_enabled = ?, ab_anchor_date = ?,
        description_b = ?, backup_weekday = ?, moment = ?, shift = ?, photo_required = ?, active = ?, start_date = ?
       WHERE id = ?`,
      [
        merged.title.trim(), merged.description || null, Number(merged.sucursal_id), merged.sector, merged.responsible_type, merged.frequency_type,
        ...scheduleColumns(merged),
        merged.ab_enabled ? 1 : 0, merged.ab_enabled ? merged.ab_anchor_date : null, merged.ab_enabled ? (merged.description_b || null) : null,
        merged.backup_weekday !== undefined && merged.backup_weekday !== null && merged.backup_weekday !== '' ? Number(merged.backup_weekday) : null,
        merged.moment || 'durante_dia', merged.shift || null, merged.photo_required ? 1 : 0, merged.active === false ? 0 : 1, merged.start_date, tpl.id,
      ]
    );
    if (body.items !== undefined) await saveTemplateItems(tpl.id, body.items, merged.ab_enabled ? 'A' : null);
    if (merged.ab_enabled && body.items_b !== undefined) {
      await saveTemplateItems(tpl.id, body.items_b, 'B');
    } else if (!merged.ab_enabled) {
      // Si se desactiva A/B, los ítems de la versión "B" quedan huérfanos
      // (invisibles, porque ab_enabled=0 ya no los muestra) — se borran
      // directamente para no dejar basura en la tabla.
      await db.run('DELETE FROM rutina_template_items WHERE template_id = ? AND version = ?', [tpl.id, 'B']);
    }
    const savedTpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [tpl.id]);
    const todayStr = operationalTodayStr();
    // Ronda 13, punto 4: ORDEN importa --
    //  1) recalcular primero: borra las instancias futuras no terminadas
    //     que la plantilla GUARDADA (frecuencia/días/paridad/fecha de
    //     inicio/activo nuevos) ya no genera -- incluye desactivar (ningún
    //     futuro queda "válido", así que esto por sí solo cubre ese caso).
    //  2) propagar CONTENIDO a las que sobrevivieron al paso 1 (título,
    //     descripción, checklist, etc. -- ver propagateTemplateEditToFutureInstances).
    //  3) generar lo que la nueva regla pide y todavía no existe (incluye
    //     reactivar: si se reactivó, vuelve a generar su futuro).
    const { removedInstances, removedLinkedTasks } = await recalculateFutureInstancesForScheduleChange(savedTpl, todayStr);
    await propagateTemplateEditToFutureInstances(tpl.id, merged);
    await triggerInstanceGenerationForTemplate(savedTpl);
    const warnings = await computeOverloadWarnings(Number(merged.sucursal_id), tpl.id);
    res.json({ ok: true, warnings, removed_future_instances: removedInstances, removed_linked_tasks: removedLinkedTasks });
  });

  // Ronda 9, punto 4 — CORRECCIÓN: antes, borrar una plantilla era
  // imposible en cuanto tenía UNA sola instancia generada (bastaba con que
  // alguien hubiera mirado esa semana en el calendario), así que en la
  // práctica "Eliminar" casi nunca funcionaba — el pedido es explícito:
  // eliminar tiene que funcionar SIEMPRE (con confirmación, que hace el
  // frontend). Ahora es un soft-delete (deleted=1, también active=0): la
  // plantilla desaparece del listado y deja de generar instancias nuevas.
  //
  // Ronda 11, punto 1 — CORRECCIÓN: lo de arriba solo borraba instancias
  // en 'pendiente' (nunca tocadas) con fecha de hoy en adelante. El pedido
  // es más amplio: CUALQUIER instancia futura que no esté terminada ni
  // validada (pendiente, asignada, en_curso, reprogramada o rehacer) tiene
  // que borrarse al eliminar la rutina, junto con su tarea vinculada en
  // Operaciones si la tiene (para que tampoco le quede al Staff en el
  // tablero) — antes, una instancia ya asignada (con tarea vinculada
  // activa) quedaba huérfana de su plantilla pero seguía viva en el
  // calendario y en el tablero del Staff, que es justo el bug reportado.
  // Las instancias pasadas o ya terminadas/validadas (cualquier fecha) se
  // CONSERVAN intactas -- es el historial de cumplimiento que este módulo
  // existe para medir -- y se ocultan del calendario del otro lado (ver
  // GET /instances y /today, filtro por rutina_templates.deleted).
  const FUTURE_DELETABLE_INSTANCE_STATUSES = ['pendiente', 'asignada', 'en_curso', 'reprogramada', 'rehacer'];

  async function futureUnfinishedInstancesFor(templateId, todayStr) {
    const placeholders = FUTURE_DELETABLE_INSTANCE_STATUSES.map(() => '?').join(',');
    return db.all(
      `SELECT id FROM rutina_instances WHERE template_id = ? AND scheduled_date >= ? AND status IN (${placeholders})`,
      [templateId, todayStr, ...FUTURE_DELETABLE_INSTANCE_STATUSES]
    );
  }

  async function linkedTasksForInstances(instanceIds) {
    if (instanceIds.length === 0) return [];
    const placeholders = instanceIds.map(() => '?').join(',');
    return db.all(`SELECT id FROM tasks WHERE rutina_instance_id IN (${placeholders})`, instanceIds);
  }

  // Borra tareas vinculadas a rutinas de forma segura. El resto de lo que
  // cuelga de una tarea (asignados, subtareas, fotos, comentarios,
  // lecturas) ya se limpia solo vía ON DELETE CASCADE -- notifications.
  // task_id es la única relación sin cascada (ver migrateNotificationTaskLink
  // en schema.js): en teoría nunca debería quedar una fila apuntando a
  // estas tareas después del punto 3 (notifyAssigned, la única que la
  // usaba, se elimina ahí), pero se limpia de todos modos antes de borrar
  // -- mismo criterio defensivo que ya se usó con recurrence_root_id
  // (Ronda 10, punto 5: borrar sin esto tira "FOREIGN KEY constraint failed").
  async function deleteTasksSafely(taskIds) {
    if (taskIds.length === 0) return;
    const placeholders = taskIds.map(() => '?').join(',');
    await db.run(`UPDATE notifications SET task_id = NULL WHERE task_id IN (${placeholders})`, taskIds);
    await db.run(`DELETE FROM tasks WHERE id IN (${placeholders})`, taskIds);
  }

  // Ronda 13, punto 4: se separa el borrado en sí (removeInstancesByIds) de
  // "qué instancias hay que borrar" -- antes esto solo se usaba desde
  // eliminar/desactivar una plantilla entera; ahora también lo usa
  // recalculateFutureInstancesForScheduleChange (más abajo) para borrar
  // SOLO las instancias puntuales que la nueva frecuencia/días ya no
  // generan, sin tocar el resto.
  async function removeInstancesByIds(ids) {
    if (ids.length === 0) return { removedInstances: 0, removedLinkedTasks: 0 };
    const linkedTasks = await linkedTasksForInstances(ids);
    const taskIds = linkedTasks.map((t) => t.id);
    await deleteTasksSafely(taskIds);
    const placeholders = ids.map(() => '?').join(',');
    await db.run(`DELETE FROM rutina_instance_items WHERE instance_id IN (${placeholders})`, ids);
    await db.run(`DELETE FROM rutina_instance_history WHERE instance_id IN (${placeholders})`, ids);
    await db.run(`DELETE FROM rutina_instances WHERE id IN (${placeholders})`, ids);
    return { removedInstances: ids.length, removedLinkedTasks: taskIds.length };
  }

  async function removeFutureUnfinishedInstances(templateId, todayStr) {
    const toRemove = await futureUnfinishedInstancesFor(templateId, todayStr);
    return removeInstancesByIds(toRemove.map((r) => r.id));
  }

  // Ronda 13, punto 4: al editar una plantilla y cambiar algo que decide QUÉ
  // FECHAS le corresponden (frecuencia, días de semana, paridad quincenal,
  // día/semana del mes, fecha de inicio) -- o al desactivarla -- las
  // instancias futuras no terminadas que ya estaban generadas para una
  // fecha que la regla NUEVA ya no produce quedaban "huérfanas" del
  // calendario para siempre (antes, editar una plantilla solo actualizaba
  // CONTENIDO de las instancias existentes -- ver
  // propagateTemplateEditToFutureInstances -- nunca recalculaba qué fechas
  // debían existir). Esta función las borra (instancia + tarea vinculada si
  // la tiene); las fechas que la regla nueva SÍ pide y todavía no existen
  // las genera triggerInstanceGenerationForTemplate, que ya se llama
  // después en el mismo PATCH. Si la plantilla quedó desactivada, el
  // conjunto de fechas válidas es vacío -- equivale a
  // removeFutureUnfinishedInstances, que es exactamente lo que se pide al
  // desactivar.  Nunca toca el pasado ni terminada/validada -- mismo
  // alcance que futureUnfinishedInstancesFor.
  async function recalculateFutureInstancesForScheduleChange(tpl, todayStr) {
    const current = await futureUnfinishedInstancesFor(tpl.id, todayStr);
    if (current.length === 0) return { removedInstances: 0, removedLinkedTasks: 0 };
    let validDates = new Set();
    if (tpl.active) {
      const state = await db.get('SELECT * FROM rutina_generation_state WHERE id = 1');
      const defaultHorizon = toDateStr(addDaysUTC(parseDateUTC(todayStr), 60));
      const horizon = state && state.horizon_to && state.horizon_to > defaultHorizon ? state.horizon_to : defaultHorizon;
      validDates = new Set(computeOccurrenceDates(tpl, todayStr, horizon));
    }
    const ids = current.map((r) => r.id);
    const rows = await db.all(
      `SELECT id, original_scheduled_date FROM rutina_instances WHERE id IN (${ids.map(() => '?').join(',')})`,
      ids
    );
    // Se compara contra original_scheduled_date (no scheduled_date): una
    // instancia reprogramada a su día de respaldo sigue representando la
    // ocurrencia ORIGINAL que la generó -- lo que hay que preguntar es si
    // esa fecha original sigue siendo una ocurrencia válida de la regla
    // nueva, no si coincide con la fecha donde quedó reprogramada.
    const obsoleteIds = rows.filter((r) => !validDates.has(r.original_scheduled_date)).map((r) => r.id);
    return removeInstancesByIds(obsoleteIds);
  }

  // Ronda 11, punto 1: para que el cartel de confirmación del frontend diga
  // cuántas instancias y tareas se van a borrar ANTES de que la persona
  // confirme (mismo patrón que GET /api/users/:id/deletion-impact, Ronda 10).
  router.get('/api/rutinas/templates/:id/deletion-impact', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const tpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [req.params.id]);
    if (!tpl) { res.json({ error: 'Plantilla no encontrada' }, 404); return; }
    if (!(await sucursalAllowedForTemplates(user, tpl.sucursal_id))) { res.json({ error: 'No tenés acceso a esta plantilla' }, 403); return; }
    const todayStr = operationalTodayStr();
    const toRemove = await futureUnfinishedInstancesFor(tpl.id, todayStr);
    const ids = toRemove.map((r) => r.id);
    const linkedTasks = await linkedTasksForInstances(ids);
    res.json({ future_instances: ids.length, linked_tasks: linkedTasks.length });
  });

  router.delete('/api/rutinas/templates/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.canManageRutinaTemplates(user.role)) { res.json({ error: 'No tenés acceso a las plantillas de Rutinas' }, 403); return; }
    const tpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [req.params.id]);
    if (!tpl) { res.json({ error: 'Plantilla no encontrada' }, 404); return; }
    if (!(await sucursalAllowedForTemplates(user, tpl.sucursal_id))) { res.json({ error: 'No tenés acceso a esta plantilla' }, 403); return; }
    // Ronda 10, punto 2: mismo criterio que PATCH, más arriba.
    if (!canEditTemplate(tpl, user)) { res.json({ error: 'Solo quien creó esta rutina (o Administración General) puede eliminarla' }, 403); return; }
    const todayStr = operationalTodayStr();
    const { removedInstances, removedLinkedTasks } = await removeFutureUnfinishedInstances(tpl.id, todayStr);
    await db.run('UPDATE rutina_templates SET deleted = 1, active = 0 WHERE id = ?', [tpl.id]);
    res.json({ ok: true, removed_future_instances: removedInstances, removed_linked_tasks: removedLinkedTasks });
  });

  // Ronda 10, punto 2: "si no se puede saber [quién la creó de verdad],
  // que admin_general pueda tomarlas". La migración de la Ronda 9
  // (backfillRutinaTemplateOwnership, en schema.js) le puso created_by al
  // primer admin_general por id a TODA plantilla que no tuviera dueño
  // todavía — un dato inventado, no el creador real, que no se puede
  // reconstruir de los datos que quedaron. En vez de adivinar una
  // reasignación automática (que sería igual de arbitraria), se deja que
  // cualquier admin_general la "tome" a mano, una por una, cuando
  // corresponda — por ejemplo, para que quede atribuida a quien
  // realmente la usa/mantiene de ahí en más.
  router.patch('/api/rutinas/templates/:id/tomar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (user.role !== 'admin_general') { res.json({ error: 'Solo Administración General puede tomar una rutina' }, 403); return; }
    const tpl = await db.get('SELECT * FROM rutina_templates WHERE id = ?', [req.params.id]);
    if (!tpl) { res.json({ error: 'Plantilla no encontrada' }, 404); return; }
    await db.run('UPDATE rutina_templates SET created_by = ? WHERE id = ?', [user.id, tpl.id]);
    res.json({ ok: true });
  });

  // =====================================================================
  // Instancias (puntos B2/B3) — calendario semanal (Gerencia+Supervisor).
  // =====================================================================
  router.get('/api/rutinas/instances', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isManager(user.role)) { res.json({ error: 'No tenés acceso a Rutinas' }, 403); return; }
    const todayStr = operationalTodayStr();
    const from = req.query.from || toDateStr(startOfRutinaWeekUTC(parseDateUTC(operationalTodayStr())));
    const to = req.query.to || toDateStr(addDaysUTC(parseDateUTC(from), 6));
    await ensureRutinasUpToDate(to > todayStr ? to : todayStr);

    // Ronda 11, punto 1: el calendario (semanal/mensual acá, "hoy" más
    // abajo) nunca debe mostrar instancias de una rutina eliminada --
    // antes este endpoint no filtraba por rutina_templates.deleted, así
    // que una instancia pasada o ya terminada/validada (que el DELETE
    // conserva a propósito, ver más arriba) seguía viéndose en el
    // calendario como si la rutina siguiera existiendo. El historial sigue
    // intacto en la base para reportes/Excel -- esto solo oculta la vista.
    const clauses = [
      'scheduled_date >= ?', 'scheduled_date <= ?',
      'template_id NOT IN (SELECT id FROM rutina_templates WHERE deleted = 1)',
    ];
    const params = [from, to];
    // Ronda 15, punto 1: antes era isUnrestricted() (dejaba pasar a Gerente
    // de Operaciones sin filtro). Ahora isSucursalUnrestricted() -- solo
    // Admin/Directora ven todas las sucursales acá; Gerente de Operaciones
    // cae en la misma rama acotada que Supervisor.
    if (!roles.isSucursalUnrestricted(user.role)) {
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
    const instances = await db.all(`SELECT ${INSTANCE_LIST_COLUMNS} FROM rutina_instances WHERE ${clauses.join(' AND ')} ORDER BY scheduled_date, sucursal_id`, params);
    // Ronda 14, punto 1: filtro opcional por "supervisor a cargo" en la
    // vista semanal (además de los filtros de responsable/sector que ya
    // había) -- se filtra en JS, no en SQL, porque ya se trajeron todas las
    // instancias del rango/sucursal y es un conjunto chico (una semana).
    const filtered = req.query.supervisor_id
      ? instances.filter((i) => Number(i.supervisor_id) === Number(req.query.supervisor_id))
      : instances;
    await attachExtrasToInstances(filtered, user.id);
    res.json(filtered);
  });

  // Punto B3b: "hoy" — Supervisor/Gerencia ven el cronograma del día a
  // hacer cumplir en sus sucursales. Ronda 9, punto 2: Staff ya NO tiene
  // acceso a este endpoint (antes veía solo lo suyo) — sus rutinas
  // asignadas le llegan como tarea de Operaciones (ver nota grande al
  // principio del archivo), así que no necesita este listado.
  router.get('/api/rutinas/today', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isManager(user.role)) { res.json({ error: 'No tenés acceso a Rutinas' }, 403); return; }
    const todayStr = operationalTodayStr();
    await ensureRutinasUpToDate(todayStr);
    // Ronda 11, punto 1: mismo filtro que GET /instances, ver comentario ahí.
    const clauses = ['scheduled_date = ?', 'template_id NOT IN (SELECT id FROM rutina_templates WHERE deleted = 1)'];
    const params = [todayStr];
    // Ronda 15, punto 1: antes era isUnrestricted() (dejaba pasar a Gerente
    // de Operaciones sin filtro). Ahora isSucursalUnrestricted() -- solo
    // Admin/Directora ven todas las sucursales acá; Gerente de Operaciones
    // cae en la misma rama acotada que Supervisor.
    if (!roles.isSucursalUnrestricted(user.role)) {
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { res.json([]); return; }
      clauses.push(`sucursal_id IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    } else if (req.query.sucursal_id) {
      clauses.push('sucursal_id = ?'); params.push(Number(req.query.sucursal_id));
    }
    const instances = await db.all(`SELECT ${INSTANCE_LIST_COLUMNS} FROM rutina_instances WHERE ${clauses.join(' AND ')} ORDER BY sucursal_id, moment`, params);
    await attachExtrasToInstances(instances, user.id);
    res.json(instances);
  });

  router.get('/api/rutinas/instances/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    const allowed = isManager(user.role) ? await canManagerAccessSucursal(user, inst.sucursal_id) : await canDoFieldWork(user, inst);
    if (!allowed) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    await attachExtrasToInstances([inst], user.id);
    inst.history = await db.all(
      `SELECT h.*, u.name AS changed_by_name FROM rutina_instance_history h LEFT JOIN users u ON u.id = h.changed_by
       WHERE h.instance_id = ? ORDER BY h.created_at, h.id`,
      [inst.id]
    );
    // Ronda 14, punto 3: comentarios de la instancia (incluye las notas de
    // Parcial/Rehacer, insertadas acá mismo con kind correspondiente — ver
    // PATCH .../parcial y .../rehacer más abajo), más viejo primero (igual
    // orden que ya usa el historial).
    inst.comments = await db.all(
      `SELECT c.*, u.name AS user_name FROM rutina_instance_comments c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.instance_id = ? ORDER BY c.created_at, c.id`,
      [inst.id]
    );
    // Se marca como "abierta ahora" DESPUÉS de calcular unread_comment_count
    // (más arriba, en attachExtrasToInstances) -- si no, esta misma apertura
    // se contaría a sí misma como ya leída y el número que se mandó recién
    // sería inconsistente con lo que WithExtras() ya calculó un instante
    // antes para esta respuesta.
    const nowTs = nowSqlTimestamp();
    if (await db.get('SELECT 1 FROM rutina_instance_reads WHERE instance_id = ? AND user_id = ?', [inst.id, user.id])) {
      await db.run('UPDATE rutina_instance_reads SET last_opened_at = ? WHERE instance_id = ? AND user_id = ?', [nowTs, inst.id, user.id]);
    } else {
      await db.run('INSERT INTO rutina_instance_reads (instance_id, user_id, last_opened_at) VALUES (?, ?, ?)', [inst.id, user.id, nowTs]);
    }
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
    // Correcciones 2026-12 (pendiente 1): nunca a un usuario desactivado,
    // para rutinas de Staff y de Supervisor. La pantalla ya no los ofrece;
    // esto lo valida en el servidor.
    const elegido = await db.get('SELECT id, name, active FROM users WHERE id = ?', [assigned_to]);
    if (elegido && !Number(elegido.active)) {
      res.json({ error: `${elegido.name} está desactivado: no se le pueden asignar rutinas. Elegí a otra persona.` }, 400);
      return;
    }
    if (inst.responsible_type === 'staff') {
      const target = await db.get('SELECT * FROM users WHERE id = ?', [assigned_to]);
      if (!target || !roles.isOpsStaff(target.role)) { res.json({ error: 'Elegí un Staff de Operaciones válido' }, 400); return; }
      // Ronda 10, punto 1: antes de crear/actualizar la tarea vinculada, hay
      // que confirmar que esta persona realmente va a poder verla en su
      // tablero (Operaciones + la sucursal de la rutina) — si no, se avisa
      // acá en vez de crear la tarea en un área donde nadie la va a ver.
      const problem = await validateStaffForRutinaTask(Number(assigned_to), inst.sucursal_id);
      if (problem) { res.json({ error: problem }, 400); return; }
    }
    await db.run('UPDATE rutina_instances SET assigned_to = ?, assigned_by = ?, assigned_at = ?, status = ? WHERE id = ?', [Number(assigned_to), user.id, new Date().toISOString(), 'asignada', inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'asignada', null);
    const updated = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [inst.id]);
    // Ronda 9, punto 2: para una instancia "staff", la asignación (primera
    // vez o reasignación) crea/actualiza la tarea de Operaciones vinculada
    // — de ahí en más, Staff hace el trabajo de campo con esa tarea, nunca
    // con esta API. Una instancia "supervisor" nunca genera tarea (sigue
    // gestionándose 100% desde Rutinas, como siempre).
    if (updated.responsible_type === 'staff') {
      await createOrUpdateLinkedTask(updated, Number(assigned_to), user);
    }
    // Ronda 11, punto 3: ya no se notifica la asignación (ver notifyAssigned,
    // eliminada más arriba) -- el aviso queda en la tarjeta de la tarea
    // vinculada en el tablero ("Nueva"/sin leer hasta que la persona la abre).
    res.json({ ok: true });
  });

  // Ronda 14, punto 1: "supervisor a cargo" de UNA instancia -- exclusivo de
  // Gerencia (asignar/reasignar/quitar). Es un campo totalmente separado de
  // assigned_to (de arriba, "quién de Staff hace el trabajo") y nunca crea
  // ni toca la tarea vinculada -- solo dice quién es responsable de que la
  // rutina avance. supervisor_id = null lo deja "sin asignar" (punto 2:
  // cualquier supervisor de la sucursal puede seguir actuando igual).
  router.patch('/api/rutinas/instances/:id/supervisor', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isUnrestricted(user.role)) { res.json({ error: 'Solo Gerencia puede asignar el supervisor a cargo' }, 403); return; }
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    // Ronda 15, punto 1: Gerente de Operaciones es "Gerencia" (pasó el
    // chequeo de arriba) pero ahora solo sobre SU sucursal -- antes no
    // había ningún chequeo acá, así que (en teoría) hasta podía reasignar
    // el supervisor a cargo de una instancia de una sucursal ajena.
    if (!(await canManagerAccessSucursal(user, inst.sucursal_id))) { res.json({ error: 'No tenés acceso a esta sucursal' }, 403); return; }
    const { supervisor_id } = req.body || {};
    if (supervisor_id) {
      const target = await db.get('SELECT * FROM users WHERE id = ? AND role = ? AND active = 1', [Number(supervisor_id), 'supervisor']);
      if (!target) { res.json({ error: 'Elegí un supervisor activo válido' }, 400); return; }
      const sucIds = await userSucursalIds(target.id);
      if (!sucIds.includes(inst.sucursal_id)) { res.json({ error: 'Ese supervisor no tiene esta sucursal asignada' }, 400); return; }
    }
    await db.run('UPDATE rutina_instances SET supervisor_id = ? WHERE id = ?', [supervisor_id ? Number(supervisor_id) : null, inst.id]);
    res.json({ ok: true });
  });

  // Ronda 14, punto 1: lo mismo que arriba, pero para varias instancias de
  // una sola vez (multi-selección en el calendario semanal o "Rutinas de
  // hoy", y la opción "asignar para toda la semana/el día" -- el frontend
  // resuelve esas dos juntando los ids de todas las instancias de ese rango
  // y mandándolos todos acá).
  router.patch('/api/rutinas/instances/bulk-supervisor', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isUnrestricted(user.role)) { res.json({ error: 'Solo Gerencia puede asignar el supervisor a cargo' }, 403); return; }
    const { ids, supervisor_id } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) { res.json({ error: 'Elegí al menos una rutina' }, 400); return; }
    const numericIds = ids.map(Number).filter((n) => !Number.isNaN(n));
    if (numericIds.length === 0) { res.json({ error: 'Elegí al menos una rutina' }, 400); return; }
    let supervisorRow = null;
    if (supervisor_id) {
      supervisorRow = await db.get('SELECT * FROM users WHERE id = ? AND role = ? AND active = 1', [Number(supervisor_id), 'supervisor']);
      if (!supervisorRow) { res.json({ error: 'Elegí un supervisor activo válido' }, 400); return; }
    }
    const instances = await db.all(`SELECT id, sucursal_id FROM rutina_instances WHERE id IN (${numericIds.map(() => '?').join(',')})`, numericIds);
    // Ronda 15, punto 1: mismo chequeo que la versión individual de arriba
    // -- Gerente de Operaciones no puede tocar instancias de una sucursal
    // que no tiene asignada, ni siquiera en el bulk.
    if (!roles.isSucursalUnrestricted(user.role)) {
      const allowedSucursales = await userSucursalIds(user.id);
      if (instances.some((i) => !allowedSucursales.includes(i.sucursal_id))) {
        res.json({ error: 'No tenés acceso a alguna de las sucursales elegidas' }, 403);
        return;
      }
    }
    if (supervisorRow) {
      const sucIds = await userSucursalIds(supervisorRow.id);
      if (instances.some((i) => !sucIds.includes(i.sucursal_id))) {
        res.json({ error: 'Ese supervisor no tiene asignadas todas las sucursales de las rutinas elegidas' }, 400);
        return;
      }
    }
    for (const idsChunk of chunk(numericIds, CHUNK_SIZE)) {
      await db.run(
        `UPDATE rutina_instances SET supervisor_id = ? WHERE id IN (${idsChunk.map(() => '?').join(',')})`,
        [supervisor_id ? Number(supervisor_id) : null, ...idsChunk]
      );
    }
    res.json({ ok: true, updated: instances.length });
  });

  // Ronda 14, punto 2: "Me hago cargo" -- cualquier Supervisor/Gerencia con
  // acceso a la sucursal puede tomar una instancia que TODAVÍA no tiene
  // supervisor a cargo (si ya tiene uno, esto no la "roba" -- reasignarla
  // es cosa de Gerencia, con el endpoint de arriba).
  router.patch('/api/rutinas/instances/:id/tomar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!isManager(user.role) || !(await canManagerAccessSucursal(user, inst.sucursal_id))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    if (inst.supervisor_id) { res.json({ error: 'Esta rutina ya tiene un supervisor a cargo' }, 400); return; }
    await db.run('UPDATE rutina_instances SET supervisor_id = ? WHERE id = ?', [user.id, inst.id]);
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
    const fresh = await refreshInstanceForFieldAction(inst.id);
    if (!['asignada', 'rehacer', 'pendiente', 'reprogramada'].includes(fresh.status)) { res.json({ error: fresh.status === 'no_hecha' ? closedDayMessage(fresh) : 'Esta rutina no se puede empezar en su estado actual' }, 400); return; }
    Object.assign(inst, fresh);
    await db.run('UPDATE rutina_instances SET status = ?, started_at = ? WHERE id = ?', ['en_curso', new Date().toISOString(), inst.id]);
    await logHistory(inst.id, user.id, inst.status, 'en_curso', null);
    res.json({ ok: true });
  });

  // Ronda 14, punto 4: "Marcar como realizada" — quien la marca por esta vía
  // (supervisor a cargo, cualquier supervisor de la sucursal, o Gerencia:
  // ver canDoFieldWork) YA tiene autoridad para validar, así que la
  // instancia pasa DIRECTO a 'validada' (no queda un paso intermedio de
  // "terminada, pendiente de validar" -- ese paso queda EXCLUSIVO para
  // cuando la completa el Staff a través de su tarea vinculada, ver
  // syncRutinaInstanceFromTask en routes/tasks.js, que esto no toca). Si la
  // instancia es de tipo 'staff' y tiene una tarea vinculada, esa tarea se
  // cierra como completada también -- para que no quede abierta en el
  // tablero de Operaciones mientras la rutina ya se dio por hecha acá.
  //
  // Checklist: ya NO es obligatorio completarlo para marcar como
  // realizada (antes sí) -- pero si queda algo sin tildar, pide un
  // comentario contando qué faltó (obligatorio solo en ese caso; si el
  // checklist está completo, el comentario sigue siendo opcional).
  // Hace lo que antes era el cuerpo entero de PATCH .../terminar -- se
  // separó en Ronda 17 para poder llamarlo también sola, sin que la
  // persona tenga que apretar el botón "Marcar como realizada": cuando se
  // tilda el último ítem del checklist, se llama acá mismo con
  // hasIncompleteItems ya en false (ver PATCH /instance-items/:id, más
  // abajo). Misma validación, mismo UPDATE, mismo historial, misma
  // sincronización con la tarea vinculada -- cero comportamiento nuevo,
  // solo que ahora tiene dos puertas de entrada.
  async function marcarInstanciaRealizada(inst, user, { photoDataUrl, comment } = {}) {
    const items = await db.all('SELECT * FROM rutina_instance_items WHERE instance_id = ?', [inst.id]);
    const hasIncompleteItems = items.length > 0 && items.some((i) => !i.completed);
    if (hasIncompleteItems && (!comment || !comment.trim())) {
      return { error: 'El checklist quedó incompleto -- contá qué faltó en un comentario para poder marcarla como realizada' };
    }
    if (inst.photo_required) {
      const photo = photoDataUrl || inst.photo_data_url;
      if (!photo) return { error: 'Esta rutina necesita una foto para marcarse como realizada' };
      if (photoDataUrl) {
        const imgErr = validateImageDataUrl(photoDataUrl, { maxBytes: 3_500_000 });
        if (imgErr) return { error: imgErr };
      }
    }
    const now = new Date().toISOString();
    await db.run(
      `UPDATE rutina_instances SET status = 'validada', completed_at = ?, completed_by = ?, validated_by = ?, validated_at = ?,
        photo_data_url = COALESCE(?, photo_data_url) WHERE id = ?`,
      [now, user.id, user.id, now, photoDataUrl || null, inst.id]
    );
    await logHistory(inst.id, user.id, inst.status, 'validada', comment && comment.trim() ? comment.trim() : null);
    if (comment && comment.trim()) {
      await db.run('INSERT INTO rutina_instance_comments (instance_id, user_id, body) VALUES (?, ?, ?)', [inst.id, user.id, comment.trim()]);
    }
    const linkedTask = await getLinkedTask(inst.id);
    if (linkedTask && linkedTask.status !== 'completada') {
      await db.run('UPDATE tasks SET status = ?, completed_at = ? WHERE id = ?', ['completada', now, linkedTask.id]);
      await db.run('UPDATE subtasks SET completed = 1 WHERE task_id = ?', [linkedTask.id]);
    }
    return { ok: true };
  }

  router.patch('/api/rutinas/instances/:id/terminar', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!(await canDoFieldWork(user, inst))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    const fresh = await refreshInstanceForFieldAction(inst.id);
    if (!FIELD_ACTIVE_STATUSES.includes(fresh.status)) { res.json({ error: fresh.status === 'no_hecha' ? closedDayMessage(fresh) : 'Esta rutina no se puede marcar como realizada en su estado actual' }, 400); return; }
    Object.assign(inst, fresh);
    const { photo_data_url, comment } = req.body || {};
    const result = await marcarInstanciaRealizada(inst, user, { photoDataUrl: photo_data_url, comment });
    if (result.error) { res.json({ error: result.error }, 400); return; }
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
    // Ronda 14, punto 3: la nota de "rehacer" también queda en la lista de
    // comentarios de la instancia (marcada kind='rehacer'), además de en el
    // historial de arriba -- así cualquier supervisor de la sucursal o
    // Gerencia la ve sin tener que abrir el historial aparte.
    await db.run(
      'INSERT INTO rutina_instance_comments (instance_id, user_id, body, kind) VALUES (?, ?, ?, ?)',
      [inst.id, user.id, note && note.trim() ? note.trim() : 'Se pidió rehacer esta rutina.', 'rehacer']
    );
    // Ronda 9, punto 2: si esta instancia tiene una tarea de Operaciones
    // vinculada (responsible_type='staff'), "rehacer" la reabre también:
    // vuelve a pendiente, se limpia el checklist (subtareas) y la foto ya
    // subida (si no, el chequeo de "foto obligatoria" de la próxima
    // finalización la daría por cumplida con la foto vieja, y "rehacer"
    // dejaría de significar "hacerla de nuevo") y se deja un comentario
    // automático explicando por qué, para que quien la tiene asignada lo
    // vea apenas abra la tarea (mismo indicador de "comentario sin leer"
    // que ya tiene cualquier tarea).
    const linkedTask = await getLinkedTask(inst.id);
    if (linkedTask) {
      await db.run('UPDATE tasks SET status = ?, completed_at = NULL WHERE id = ?', ['pendiente', linkedTask.id]);
      await db.run('UPDATE subtasks SET completed = 0 WHERE task_id = ?', [linkedTask.id]);
      await db.run('DELETE FROM task_images WHERE task_id = ?', [linkedTask.id]);
      // Staff no puede usar POST /api/tasks/:id/images (vedado para
      // cualquier Staff) — su única forma de adjuntar la foto obligatoria
      // es un comentario con imagen, así que también hay que limpiar esas
      // imágenes (el texto del comentario se conserva, solo se le saca la
      // foto) para que la próxima finalización no la dé por cumplida con
      // la foto vieja.
      await db.run('UPDATE task_comments SET image_data_url = NULL WHERE task_id = ?', [linkedTask.id]);
      const body = note && note.trim()
        ? `${user.name} pidió rehacer esta rutina: ${note.trim()}`
        : `${user.name} pidió rehacer esta rutina.`;
      await db.run('INSERT INTO task_comments (task_id, user_id, body) VALUES (?, ?, ?)', [linkedTask.id, user.id, body]);
    }
    res.json({ ok: true });
  });

  // Ronda 22, punto 7.6: se ELIMINA la opción "Parcial con nota". El
  // endpoint queda respondiendo 410 para que ningún cliente viejo (o una
  // llamada directa a la API) pueda volver a usarla. Las instancias que ya
  // quedaron en estado 'parcial' se conservan tal cual (historial) y se
  // siguen mostrando y contando como antes.
  router.patch('/api/rutinas/instances/:id/parcial', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ error: 'La opción "Parcial con nota" ya no existe. Marcala como realizada (con un comentario si quedó algo pendiente) o reprogramala.' }, 410);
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
    // Ronda 22, punto 7.5: la fecha se valida (antes se guardaba cualquier
    // texto, p.ej. "15/12/2026", y la rutina desaparecía del calendario
    // porque ninguna celda coincidía con esa "fecha").
    if (!new_date) { res.json({ error: 'Elegí la nueva fecha' }, 400); return; }
    if (!isIsoDate(new_date)) { res.json({ error: 'La nueva fecha no es válida' }, 400); return; }
    const todayOp = operationalTodayStr();
    if (new_date < todayOp) { res.json({ error: 'No se puede reprogramar a una fecha que ya pasó' }, 400); return; }
    if (new_date === inst.scheduled_date) { res.json({ error: 'La rutina ya está programada para ese día' }, 400); return; }
    const REPROGRAMMABLE = ['pendiente', 'asignada', 'en_curso', 'rehacer', 'reprogramada', 'no_hecha'];
    if (!REPROGRAMMABLE.includes(inst.status)) { res.json({ error: 'Esta rutina ya fue completada: no se puede reprogramar' }, 400); return; }
    // Se actualiza la MISMA instancia (no se duplica): conserva su id,
    // plantilla, checklist, asignación, comentarios e historial. La fecha
    // original sigue guardada en original_scheduled_date.
    await db.run('UPDATE rutina_instances SET status = ?, scheduled_date = ? WHERE id = ?', ['reprogramada', new_date, inst.id]);
    const moveNote = `Reprogramada del ${inst.scheduled_date} al ${new_date}${note && String(note).trim() ? ` — ${String(note).trim()}` : ''}`;
    await logHistory(inst.id, user.id, inst.status, 'reprogramada', moveNote);
    // Ronda 9, punto 2: reprogramar actualiza la fecha de vencimiento de la
    // tarea vinculada (si tiene una) — nunca crea ni borra la tarea.
    const linkedTask = await getLinkedTask(inst.id);
    if (linkedTask) {
      await db.run('UPDATE tasks SET due_date = ? WHERE id = ?', [new_date, linkedTask.id]);
    }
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
    const fresh = await refreshInstanceForFieldAction(inst.id);
    if (!FIELD_ACTIVE_STATUSES.includes(fresh.status)) { res.json({ error: closedDayMessage(fresh) }, 400); return; }
    Object.assign(inst, fresh);
    const { completed } = req.body || {};
    await db.run('UPDATE rutina_instance_items SET completed = ? WHERE id = ?', [completed ? 1 : 0, item.id]);

    // Ronda 17, punto 2: si con este tilde quedó el checklist 100% hecho,
    // se marca sola como realizada -- no hace falta pasar por el botón
    // "Marcar como realizada" aparte. Si falta la foto obligatoria (o
    // cualquier otra condición de marcarInstanciaRealizada), no se fuerza
    // nada acá: la rutina sigue como estaba y la persona la termina a mano
    // cuando pueda cumplir lo que falte.
    let instStatus = inst.status;
    if (completed) {
      const siblings = await db.all('SELECT completed FROM rutina_instance_items WHERE instance_id = ?', [inst.id]);
      if (siblings.length > 0 && siblings.every((i) => i.completed)) {
        const result = await marcarInstanciaRealizada(inst, user, {});
        if (result.ok) instStatus = 'validada';
      }
    }
    res.json({ ok: true, instance_status: instStatus });
  });

  // =====================================================================
  // Comentarios (punto 3) — visibles para cualquier Supervisor/Gerencia con
  // acceso a la sucursal de la instancia (mismo alcance que ya usa
  // canManagerAccessSucursal en el resto del módulo). Foto opcional, mismo
  // criterio de validación que ya usa POST /api/tasks/:id/comments.
  // =====================================================================
  router.post('/api/rutinas/instances/:id/comments', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const inst = await db.get('SELECT * FROM rutina_instances WHERE id = ?', [req.params.id]);
    if (!inst) { res.json({ error: 'Instancia no encontrada' }, 404); return; }
    if (!isManager(user.role) || !(await canManagerAccessSucursal(user, inst.sucursal_id))) { res.json({ error: 'No tenés acceso a esta rutina' }, 403); return; }
    const { body, image_data_url } = req.body || {};
    if (!body || !body.trim()) { res.json({ error: 'El comentario no puede estar vacío' }, 400); return; }
    if (image_data_url !== undefined && image_data_url !== null) {
      const imgErr = validateImageDataUrl(image_data_url, { maxBytes: 3_500_000 });
      if (imgErr) { res.json({ error: imgErr }, 400); return; }
    }
    // Ronda 14, punto 3: comentar NO cuenta como "notificación al panel" (el
    // pedido es explícito: "sin notificaciones de panel") -- solo queda
    // reflejado en el globito de comentarios de la tarjeta (comment_count/
    // unread_comment_count, ver attachExtrasToInstances).
    await db.run(
      'INSERT INTO rutina_instance_comments (instance_id, user_id, body, image_data_url) VALUES (?, ?, ?, ?)',
      [inst.id, user.id, body.trim(), image_data_url || null]
    );
    res.json({ ok: true });
  });

  // =====================================================================
  // Exportar resumen semanal a Excel (punto B3, reutiliza xlsx-writer.js).
  // =====================================================================
  // Ronda 22, punto 7.3: la descarga se centralizó en Reportes (módulo
  // "rutinas", ver routes/reports.js). Este endpoint se conserva por
  // compatibilidad y usa exactamente el mismo armado de hojas.
  router.get('/api/rutinas/export', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!isManager(user.role)) { res.json({ error: 'No tenés acceso a Rutinas' }, 403); return; }
    const result = await buildRutinasReport(user, { from: req.query.from, to: req.query.to, sucursal_id: req.query.sucursal_id });
    if (result.error) { res.json({ error: result.error }, 400); return; }
    const buf = buildXlsxBuffer(result.sheets);
    await audit.log(req, { action: 'data_export', targetType: 'rutinas', detail: `exportó Rutinas a Excel (${result.from} a ${result.to})` });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="rutinas-${result.from}-a-${result.to}.xlsx"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
  });
}

const RUTINA_STATUS_LABEL_ES = {
  pendiente: 'Sin asignar', asignada: 'Asignada', en_curso: 'En curso', terminada: 'Realizada (falta validar)',
  validada: 'Validada', rehacer: 'Rehacer', parcial: 'Parcial (histórico)', reprogramada: 'Reprogramada', no_hecha: 'No hecha',
};

// Hojas del reporte de Rutinas (detalle + cumplimiento por supervisor).
// Lo usan Reportes (vista en pantalla y Excel) y el endpoint de arriba.
// Mismo alcance por sucursal que el calendario de Rutinas.
async function buildRutinasReport(user, { from: fromIn, to: toIn, sucursal_id } = {}) {
  const valid = (v) => (typeof v === 'string' && isIsoDate(v) ? v : null);
  const from = valid(fromIn) || toDateStr(startOfRutinaWeekUTC(parseDateUTC(operationalTodayStr())));
  const to = valid(toIn) || toDateStr(addDaysUTC(parseDateUTC(from), 6));
  if (to < from) return { error: 'La fecha "hasta" es anterior a "desde"' };
  await ensureRutinasUpToDate(to);
  const clauses = ['scheduled_date >= ?', 'scheduled_date <= ?'];
  const params = [from, to];
  // Ronda 15, punto 1: isSucursalUnrestricted() en vez de isUnrestricted()
  // -- Gerente de Operaciones exporta solo sus sucursales.
  if (!roles.isSucursalUnrestricted(user.role)) {
    const allowed = await userSucursalIds(user.id);
    if (allowed.length === 0) return { error: 'No tenés sucursales asignadas' };
    clauses.push(`sucursal_id IN (${allowed.map(() => '?').join(',')})`);
    params.push(...allowed);
    if (sucursal_id && allowed.includes(Number(sucursal_id))) { clauses.push('sucursal_id = ?'); params.push(Number(sucursal_id)); }
  } else if (sucursal_id) {
    clauses.push('sucursal_id = ?'); params.push(Number(sucursal_id));
  }
  const instances = await db.all(`SELECT ${INSTANCE_LIST_COLUMNS} FROM rutina_instances WHERE ${clauses.join(' AND ')} ORDER BY scheduled_date, sucursal_id`, params);
  await attachExtrasToInstances(instances, user.id);
  // Ronda 11, punto 1: a diferencia del calendario (GET /instances y
  // /today, que ocultan toda instancia de una rutina eliminada), el
  // Excel de resumen semanal SIGUE mostrando las de semanas pasadas tal
  // cual ya lo hacía -- es el historial de cumplimiento. El único cambio
  // es marcar con "(eliminada)" el título de las que vienen de una
  // plantilla ya borrada, para que no parezca que esa rutina sigue vigente.
  const templateIds = [...new Set(instances.map((i) => i.template_id))];
  const deletedTemplateIds = new Set();
  if (templateIds.length > 0) {
    const deletedRows = await db.all(
      `SELECT id FROM rutina_templates WHERE deleted = 1 AND id IN (${templateIds.map(() => '?').join(',')})`,
      templateIds
    );
    for (const r of deletedRows) deletedTemplateIds.add(r.id);
  }
  // Ronda 14, punto 1: columna "Supervisor a cargo" + una segunda hoja con
  // el cumplimiento (% validadas) agrupado por ese mismo supervisor.
  // Ronda 22: + "Fecha original" (trazabilidad de las reprogramadas) y el
  // estado en palabras.
  const header = ['Fecha', 'Fecha original', 'Sucursal', 'Sector', 'Título', 'Responsable', 'Supervisor a cargo', 'Asignado a', 'Estado', 'Checklist', 'Validado por', 'Nota'];
  const rows = [header, ...instances.map((i) => [
    i.scheduled_date, i.original_scheduled_date && i.original_scheduled_date !== i.scheduled_date ? i.original_scheduled_date : '',
    i.sucursal_name || '', i.sector,
    deletedTemplateIds.has(i.template_id) ? `${i.title} (eliminada)` : i.title,
    i.responsible_type === 'staff' ? 'Staff' : 'Supervisor',
    i.supervisor_name || '',
    i.assigned_to_name || '', RUTINA_STATUS_LABEL_ES[i.status] || i.status, `${i.items_done}/${i.items_total}`,
    i.validated_by_name || '', i.partial_note || '',
  ])];
  const bySupervisor = new Map(); // nombre -> { total, validadas }
  for (const i of instances) {
    const key = i.supervisor_name || 'Sin asignar';
    if (!bySupervisor.has(key)) bySupervisor.set(key, { total: 0, validadas: 0 });
    const entry = bySupervisor.get(key);
    entry.total += 1;
    if (i.status === 'validada') entry.validadas += 1;
  }
  const complianceHeader = ['Supervisor a cargo', 'Total', 'Validadas', 'Cumplimiento %'];
  const complianceRows = [complianceHeader, ...[...bySupervisor.entries()]
    .sort((x, y) => x[0].localeCompare(y[0]))
    .map(([name, entry]) => [
      name, entry.total, entry.validadas,
      entry.total > 0 ? Math.round((entry.validadas / entry.total) * 100) : 0,
    ])];
  return {
    from, to,
    sheets: [
      { name: 'Rutinas', rows, empty: 'No hay rutinas en ese período.' },
      { name: 'Cumplimiento por supervisor', rows: complianceRows, empty: 'Sin datos de cumplimiento.' },
    ],
  };
}

module.exports = { register, buildRutinasReport, operationalTodayStr, computeOccurrenceDates, normalizeMonthDays, monthDaysSummary };

