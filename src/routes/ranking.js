const crypto = require('node:crypto');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const roles = require('../roles');
const { buildXlsxBuffer } = require('../xlsx-writer');
const audit = require('../audit');

// ---------------------------------------------------------------------
// Ranking Mensual (Ronda 17) + evaluación por checklist (Ronda 19).
//
// Modelo de puntos (sin cambios): una fila de ranking_points por persona +
// mes ('YYYY-MM') es el total vigente; cada suma/resta queda además en
// ranking_point_movements (nunca se edita ni se borra). Una evaluación por
// checklist (ranking_evaluations + ranking_evaluation_items) deja también
// su movimiento, así el historial es una sola lista.
//
// Ronda 23, punto 3: hay DOS rankings con la misma mecánica, distinguidos
// por la columna ranking_type ('staff' | 'supervisores') en categorías,
// puntos, evaluaciones y movimientos (ver schema_ronda23.js). Todo el código
// de abajo recibe el tipo y lo aplica en cada consulta, en vez de duplicar
// pantallas y rutas. El tipo llega como ?ranking=supervisores (o
// body.ranking_type); sin indicarlo es 'staff', así cualquier pantalla o
// integración vieja sigue funcionando igual que antes.
//
// Permisos por tipo (siempre validados acá, no solo en la interfaz):
//  - staff: ver = RANKING_VIEW_ROLES (Staff incluido); evaluar/historial/
//    reportes = RANKING_MANAGE_ROLES; catálogo = RANKING_ITEMS_MANAGE_ROLES.
//  - supervisores: todo = RANKING_SUP_MANAGE_ROLES (Gerencia y Dirección);
//    el Supervisor solo consulta SU puntaje y posición (sin detalle);
//    Staff, nada.
// ---------------------------------------------------------------------

const TYPES = {
  staff: {
    key: 'staff',
    personRole: 'staff_operaciones',
    // Módulo Proyección, punto 1: el Proyeccionista entra al ranking de staff.
    roleSql: "'staff_operaciones','proyeccionista','staff_inventario'",
    label: 'Staff',
    view: roles.RANKING_VIEW_ROLES,
    manage: roles.RANKING_MANAGE_ROLES,
    items: roles.RANKING_ITEMS_MANAGE_ROLES,
    initialCol: 'ranking_initial_points',
  },
  supervisores: {
    key: 'supervisores',
    personRole: 'supervisor',
    roleSql: "'supervisor'",
    label: 'Supervisores',
    view: [...roles.RANKING_SUP_MANAGE_ROLES, ...roles.RANKING_SUP_SELF_ROLES],
    manage: roles.RANKING_SUP_MANAGE_ROLES,
    items: roles.RANKING_SUP_MANAGE_ROLES,
    initialCol: 'ranking_initial_points_supervisores',
  },
};
function readType(raw) { return raw === 'supervisores' ? TYPES.supervisores : TYPES.staff; }
function typeFromReq(req) {
  const fromQuery = req.query && req.query.ranking;
  const fromBody = req.body && req.body.ranking_type;
  return readType(fromBody || fromQuery);
}
// ¿Puede este rol usar ESTE ranking en el nivel pedido? Devuelve el usuario o
// responde 401/403 (mismo contrato que requireRole).
function requireRankingRole(req, res, type, level) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (!type[level].includes(user.role)) {
    res.json({ error: type.key === 'supervisores' ? 'No tenés acceso al ranking de supervisores' : 'No tenés acceso a esta parte del ranking' }, 403);
    return null;
  }
  return user;
}
// Qué rankings puede ver cada rol (para el selector "Staff | Supervisores").
function rankingsForRole(role) {
  return Object.values(TYPES).filter((t) => t.view.includes(role)).map((t) => t.key);
}

function isValidMonth(m) { return typeof m === 'string' && /^\d{4}-\d{2}$/.test(m); }
function currentMonth() { return new Date().toISOString().slice(0, 7); }

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// Sucursales que puede elegir quien pregunta, ordenadas (sin restricción =
// todas; el resto, solo las asignadas).
async function orderedAccessibleSucursales(user) {
  if (roles.isSucursalUnrestricted(user.role)) {
    return db.all('SELECT id, name FROM sucursales WHERE is_system = 0 ORDER BY display_order, name');
  }
  return db.all(
    `SELECT s.id, s.name FROM sucursales s JOIN user_sucursales us ON us.sucursal_id = s.id
     WHERE us.user_id = ? ORDER BY s.display_order, s.name`,
    [user.id]
  );
}

// Resuelve el complejo pedido (id, 'all' o nada) contra el alcance real.
// 'all' solo para Admin/Directora (y es su valor por defecto).
async function resolveSucursalSelection(user, requestedRaw, preferredRaw) {
  const unrestricted = roles.isSucursalUnrestricted(user.role);
  const options = await orderedAccessibleSucursales(user);
  // Ronda 23: "preferido" = el último complejo que eligió la persona. A
  // diferencia de sucursal_id (un pedido explícito, que responde 403 si no
  // corresponde), una preferencia que ya no corresponde se ignora en
  // silencio y se usa el complejo por defecto. Nunca amplía acceso.
  if ((requestedRaw === undefined || requestedRaw === null || requestedRaw === '') && preferredRaw) {
    const pref = String(preferredRaw).trim();
    if (pref === 'all' && unrestricted) return { ok: true, sucursalId: 'all', options };
    const pn = Number(pref);
    if (Number.isInteger(pn) && options.some((o) => o.id === pn)) return { ok: true, sucursalId: pn, options };
  }
  if (!unrestricted && options.length === 0) {
    return { ok: false, status: 403, error: 'No tenés ninguna sucursal asignada' };
  }
  const requested = requestedRaw !== undefined && requestedRaw !== null && requestedRaw !== ''
    ? String(requestedRaw).trim()
    : null;
  if (requested === 'all') {
    if (!unrestricted) return { ok: false, status: 403, error: 'No tenés acceso a ver todos los complejos combinados' };
    return { ok: true, sucursalId: 'all', options };
  }
  if (requested) {
    const n = Number(requested);
    if (!Number.isInteger(n) || !options.some((o) => o.id === n)) {
      return { ok: false, status: 403, error: 'No tenés acceso a ese complejo' };
    }
    return { ok: true, sucursalId: n, options };
  }
  if (unrestricted) return { ok: true, sucursalId: 'all', options };
  return { ok: true, sucursalId: options[0].id, options };
}

// Personas rankeables de UN complejo ya resuelto (o 'all').
async function rankedPeopleInScope(sucursalId, type) {
  if (sucursalId === 'all') {
    return db.all(
      `SELECT DISTINCT u.id, u.name FROM users u
       JOIN user_sucursales us ON us.user_id = u.id
       WHERE u.role IN (${type.roleSql}) AND u.active = 1 ORDER BY u.name`,
      []
    );
  }
  return db.all(
    `SELECT DISTINCT u.id, u.name FROM users u
     JOIN user_sucursales us ON us.user_id = u.id
     WHERE u.role IN (${type.roleSql}) AND u.active = 1 AND us.sucursal_id = ? ORDER BY u.name`,
    [sucursalId]
  );
}

// ¿Puede quien pregunta tocar a esta persona (del tipo de ranking dado), en
// cualquiera de sus sucursales?
async function isPersonInScope(user, targetId, type) {
  if (roles.isSucursalUnrestricted(user.role)) {
    const row = await db.get(`SELECT id FROM users WHERE id = ? AND role IN (${type.roleSql}) AND active = 1`, [targetId]);
    return !!row;
  }
  const accessible = await userSucursalIds(user.id);
  if (accessible.length === 0) return false;
  const row = await db.get(
    `SELECT DISTINCT u.id FROM users u JOIN user_sucursales us ON us.user_id = u.id
     WHERE u.id = ? AND u.role IN (${type.roleSql}) AND u.active = 1 AND us.sucursal_id IN (${accessible.map(() => '?').join(',')})`,
    [targetId, ...accessible]
  );
  return !!row;
}

// Sucursales donde tiene sentido cargar algo para esta persona: la
// intersección entre las suyas y las de quien carga.
async function personSucursalOptionsForActor(user, targetId) {
  const own = await db.all(
    `SELECT s.id, s.name FROM sucursales s JOIN user_sucursales us ON us.sucursal_id = s.id
     WHERE us.user_id = ? ORDER BY s.display_order, s.name`,
    [targetId]
  );
  if (roles.isSucursalUnrestricted(user.role)) return own;
  const accessible = await userSucursalIds(user.id);
  return own.filter((s) => accessible.includes(s.id));
}

// Supervisor anula solo lo propio; Gerencia, cualquiera.
function canVoidRankingRecord(user, authorId) {
  if (roles.isSucursalUnrestricted(user.role)) return true;
  if (user.role === 'gerente_operaciones') return true;
  return authorId === user.id;
}

async function getInitialPoints(type) {
  const row = await db.get(`SELECT ${type.initialCol} AS v FROM app_settings WHERE id = 1`);
  return row && row.v != null ? Number(row.v) : 100;
}

// Congela el valor inicial del mes en curso para todas las personas de este
// ranking, la primera vez que alguien lo mira o lo toca ese mes.
async function ensureCurrentMonthRows(month, type) {
  const people = await db.all(`SELECT id FROM users WHERE role IN (${type.roleSql}) AND active = 1`);
  if (people.length === 0) return;
  const initial = await getInitialPoints(type);
  // Rendimiento: una sola consulta para saber quién ya tiene fila este mes
  // (antes era una consulta por persona en cada vista del ranking).
  const ya = new Set((await db.all('SELECT user_id FROM ranking_points WHERE month = ? AND ranking_type = ?', [month, type.key])).map((r) => Number(r.user_id)));
  for (const u of people) {
    if (ya.has(Number(u.id))) continue;
    await db.run('INSERT INTO ranking_points (user_id, month, points, ranking_type) VALUES (?, ?, ?, ?)', [u.id, month, initial, type.key]);
  }
}

async function getPoints(userId, month, type, tx = db) {
  const row = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ? AND ranking_type = ?', [userId, month, type.key]);
  return row ? row.points : null;
}

// Posición estilo deportivo: mismo puntaje = misma posición (100,100,90 -> 1,1,3).
function withPositions(rows) {
  let lastPoints = null;
  let lastPosition = 0;
  rows.forEach((r, i) => {
    if (r.points !== lastPoints) { lastPosition = i + 1; lastPoints = r.points; }
    r.position = lastPosition;
  });
  return rows;
}

function sendErr(res, result) { res.json({ error: result.error }, result.status); }

function parseEvalItems(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') return null;
    const itemId = Number(it.item_id);
    if (!Number.isInteger(itemId)) return null;
    const qtyRaw = it.qty === undefined || it.qty === null || it.qty === '' ? 1 : Number(it.qty);
    if (!Number.isInteger(qtyRaw) || qtyRaw < 1) return null;
    out.push({ itemId, qty: qtyRaw });
  }
  return out;
}

// ---------------------------------------------------------------------
// Reportes. "month" (mes completo) o "from"/"to" (rango). Comparación por
// texto contra created_at, igual que routes/reports.js (sirve en SQLite y
// Postgres).
// ---------------------------------------------------------------------
function monthDateRange(month) {
  const [y, m] = month.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
}
function isValidDate(d) { return typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d); }
function resolveReportRange(query) {
  if (query && query.month && isValidMonth(query.month)) return monthDateRange(query.month);
  const from = query && isValidDate(query.from) ? query.from : null;
  const to = query && isValidDate(query.to) ? query.to : null;
  if (from || to) return { from, to };
  return monthDateRange(currentMonth());
}
function toIsoDay(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return v ? String(v).slice(0, 10) : '';
}
const MANUAL_CATEGORY = 'Otro motivo';

async function buildRankingReportData(user, query, type) {
  const selection = await resolveSucursalSelection(user, query && query.sucursal_id, query && query.sucursal_pref);
  if (!selection.ok) return selection;
  const { from, to } = resolveReportRange(query);
  const showVoided = query && (query.anulados === '1' || query.anulados === 'true');

  // Filtros comunes a evaluaciones (e) y movimientos manuales (m).
  const sucIds = selection.sucursalId === 'all' ? selection.options.map((o) => o.id) : [selection.sucursalId];
  const base = (alias) => {
    const c = [`${alias}.ranking_type = ?`];
    const p = [type.key];
    if (from) { c.push(`${alias}.created_at >= ?`); p.push(from); }
    if (to) { c.push(`${alias}.created_at <= ?`); p.push(`${to} 23:59:59`); }
    if (sucIds.length === 0) c.push('1 = 0');
    else { c.push(`${alias}.sucursal_id IN (${sucIds.map(() => '?').join(',')})`); p.push(...sucIds); }
    return { c, p };
  };

  let filteredPersonId = null;
  if (query && query.user_id) {
    const n = Number(query.user_id);
    if (Number.isInteger(n)) {
      if (!(await isPersonInScope(user, n, type))) return { ok: false, status: 403, error: 'No tenés acceso a esa persona' };
      filteredPersonId = n;
    }
  }
  const createdBy = query && Number.isInteger(Number(query.created_by)) && query.created_by !== '' ? Number(query.created_by) : null;
  const categoria = query && query.categoria ? String(query.categoria) : null;
  const tipo = query && (query.tipo === 'positivo' || query.tipo === 'negativo') ? query.tipo : null;

  // --- Agregados (solo ítems vigentes del checklist, como siempre) ---
  const e = base('e');
  const clauses = ['ei.voided_at IS NULL', 'e.voided_at IS NULL', ...e.c];
  const params = [...e.p];
  if (filteredPersonId) { clauses.push('e.user_id = ?'); params.push(filteredPersonId); }
  if (createdBy) { clauses.push('e.created_by = ?'); params.push(createdBy); }
  if (categoria) { clauses.push('ei.category_name = ?'); params.push(categoria); }
  if (tipo) { clauses.push('ei.item_type = ?'); params.push(tipo); }
  const where = clauses.join(' AND ');

  const porStaff = await db.all(
    `SELECT e.user_id, u.name,
       SUM(CASE WHEN ei.item_type = 'positivo' THEN ei.points * ei.qty ELSE 0 END) AS positivos,
       SUM(CASE WHEN ei.item_type = 'negativo' THEN ei.points * ei.qty ELSE 0 END) AS negativos,
       SUM(ei.points * ei.qty) AS total
     FROM ranking_evaluation_items ei
     JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     JOIN users u ON u.id = e.user_id
     WHERE ${where}
     GROUP BY e.user_id, u.name ORDER BY total DESC, u.name`,
    params
  );
  const porItem = await db.all(
    `SELECT ei.item_text, ei.item_type, ei.category_name, COUNT(*) AS veces, SUM(ei.points * ei.qty) AS puntos_totales
     FROM ranking_evaluation_items ei JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     WHERE ${where} GROUP BY ei.item_text, ei.item_type, ei.category_name ORDER BY veces DESC`,
    params
  );
  const porCategoria = await db.all(
    `SELECT ei.category_name,
       SUM(CASE WHEN ei.item_type = 'positivo' THEN ei.points * ei.qty ELSE 0 END) AS positivos,
       SUM(CASE WHEN ei.item_type = 'negativo' THEN ei.points * ei.qty ELSE 0 END) AS negativos
     FROM ranking_evaluation_items ei JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     WHERE ${where} GROUP BY ei.category_name ORDER BY ei.category_name`,
    params
  );
  const porSupervisor = await db.all(
    `SELECT e.created_by, u.name, COUNT(DISTINCT e.id) AS evaluaciones_cargadas
     FROM ranking_evaluation_items ei JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     LEFT JOIN users u ON u.id = e.created_by
     WHERE ${where} GROUP BY e.created_by, u.name ORDER BY evaluaciones_cargadas DESC`,
    params
  );

  // --- Ronda 23, punto 2: detalle por persona, punto por punto ---
  // Ítems del checklist (vigentes y, si se pide, anulados) + cargas manuales
  // ("Otro motivo"). Las anulaciones de movimientos manuales (filas inversas)
  // no se listan como puntos: el movimiento original se marca anulado.
  const det = base('e');
  const dClauses = [...det.c];
  const dParams = [...det.p];
  if (!showVoided) dClauses.push('ei.voided_at IS NULL', 'e.voided_at IS NULL');
  if (filteredPersonId) { dClauses.push('e.user_id = ?'); dParams.push(filteredPersonId); }
  if (createdBy) { dClauses.push('e.created_by = ?'); dParams.push(createdBy); }
  if (categoria && categoria !== MANUAL_CATEGORY) { dClauses.push('ei.category_name = ?'); dParams.push(categoria); }
  if (tipo) { dClauses.push('ei.item_type = ?'); dParams.push(tipo); }
  const evalRows = categoria === MANUAL_CATEGORY ? [] : await db.all(
    `SELECT ei.id, e.user_id, e.created_at, ei.item_text AS motivo, ei.category_name AS categoria, ei.item_type AS tipo,
       ei.points * ei.qty AS puntos, ei.qty, c.name AS cargado_por, s.name AS complejo,
       COALESCE(ei.voided_at, e.voided_at) AS voided_at, COALESCE(ei.void_reason, e.void_reason) AS void_reason
     FROM ranking_evaluation_items ei
     JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     LEFT JOIN users c ON c.id = e.created_by
     LEFT JOIN sucursales s ON s.id = e.sucursal_id
     WHERE ${dClauses.join(' AND ')}
     ORDER BY e.created_at, ei.id`,
    dParams
  );
  let manualRows = [];
  if (!categoria || categoria === MANUAL_CATEGORY) {
    const m = base('m');
    const mClauses = ['m.evaluation_id IS NULL', 'm.voids_movement_id IS NULL', ...m.c];
    const mParams = [...m.p];
    if (!showVoided) mClauses.push('m.voided_at IS NULL');
    if (filteredPersonId) { mClauses.push('m.user_id = ?'); mParams.push(filteredPersonId); }
    if (createdBy) { mClauses.push('m.created_by = ?'); mParams.push(createdBy); }
    if (tipo === 'positivo') mClauses.push('m.delta > 0');
    if (tipo === 'negativo') mClauses.push('m.delta < 0');
    manualRows = await db.all(
      `SELECT m.id, m.user_id, m.created_at, m.reason AS motivo, m.delta AS puntos, c.name AS cargado_por,
         s.name AS complejo, m.voided_at, m.void_reason
       FROM ranking_point_movements m
       LEFT JOIN users c ON c.id = m.created_by
       LEFT JOIN sucursales s ON s.id = m.sucursal_id
       WHERE ${mClauses.join(' AND ')} ORDER BY m.created_at, m.id`,
      mParams
    );
  }

  const people = filteredPersonId
    ? await db.all('SELECT id, name FROM users WHERE id = ?', [filteredPersonId])
    : await rankedPeopleInScope(selection.sucursalId, type);
  const byPerson = new Map(people.map((p) => [p.id, { user_id: p.id, name: p.name, positivos: [], negativos: [] }]));
  const push = (row) => {
    if (!byPerson.has(row.user_id)) return; // persona fuera del complejo elegido (p.ej. ya inactiva)
    const target = byPerson.get(row.user_id);
    (row.tipo === 'positivo' ? target.positivos : target.negativos).push(row);
  };
  for (const r of evalRows) {
    push({ ...r, fecha: toIsoDay(r.created_at), origen: 'checklist', anulado: !!r.voided_at });
  }
  for (const r of manualRows) {
    push({
      ...r, fecha: toIsoDay(r.created_at), categoria: MANUAL_CATEGORY, tipo: r.puntos >= 0 ? 'positivo' : 'negativo',
      origen: 'manual', anulado: !!r.voided_at,
    });
  }
  const sumValid = (list) => list.filter((r) => !r.anulado).reduce((a, r) => a + Number(r.puntos), 0);
  const porPersona = [...byPerson.values()].map((p) => {
    const subtotalPositivos = sumValid(p.positivos);
    const subtotalNegativos = sumValid(p.negativos);
    return { ...p, subtotal_positivos: subtotalPositivos, subtotal_negativos: subtotalNegativos, total: subtotalPositivos + subtotalNegativos };
  });
  const hasAny = (p) => p.positivos.length + p.negativos.length > 0;
  porPersona.sort((a, b) => (hasAny(b) - hasAny(a)) || (b.total - a.total) || a.name.localeCompare(b.name, 'es'));

  // Evolución mensual: puntaje final de cada mes (de la persona filtrada, o
  // de todas las del complejo si no se filtra por una).
  const evoIds = filteredPersonId ? [filteredPersonId] : people.map((p) => p.id);
  const evolucionMensual = evoIds.length ? await db.all(
    `SELECT rp.month, rp.user_id, u.name, rp.points FROM ranking_points rp JOIN users u ON u.id = rp.user_id
     WHERE rp.ranking_type = ? AND rp.user_id IN (${evoIds.map(() => '?').join(',')}) ORDER BY rp.month, u.name`,
    [type.key, ...evoIds]
  ) : [];

  // Supervisores que evaluaron en este alcance (para el filtro).
  const evaluadores = await db.all(
    `SELECT DISTINCT u.id, u.name FROM ranking_evaluations e JOIN users u ON u.id = e.created_by
     WHERE e.ranking_type = ? ${sucIds.length ? `AND e.sucursal_id IN (${sucIds.map(() => '?').join(',')})` : 'AND 1 = 0'} ORDER BY u.name`,
    [type.key, ...sucIds]
  );
  const categorias = await db.all('SELECT name FROM ranking_categories WHERE ranking_type = ? ORDER BY display_order, name', [type.key]);

  return {
    ok: true,
    ranking_type: type.key,
    sucursal_id: selection.sucursalId,
    sucursales: selection.options,
    allow_all_sucursales: roles.isSucursalUnrestricted(user.role),
    from,
    to,
    mostrar_anulados: showVoided,
    personas: people,
    evaluadores,
    categorias: [...categorias.map((c) => c.name), MANUAL_CATEGORY],
    porPersona,
    porStaff,
    porItem,
    porCategoria,
    porSupervisor,
    evolucionMensual,
  };
}

function reportFiltersText(data, query) {
  const parts = [];
  const suc = data.sucursal_id === 'all' ? 'Todos los complejos' : (data.sucursales.find((s) => s.id === data.sucursal_id) || {}).name;
  parts.push(`Ranking: ${data.ranking_type === 'supervisores' ? 'Supervisores' : 'Staff'}`);
  parts.push(`Complejo: ${suc || '—'}`);
  parts.push(`Período: ${data.from || '…'} a ${data.to || '…'}`);
  if (query.user_id) parts.push(`Persona: ${(data.personas.find((p) => String(p.id) === String(query.user_id)) || {}).name || query.user_id}`);
  if (query.categoria) parts.push(`Categoría: ${query.categoria}`);
  if (query.tipo) parts.push(`Tipo: ${query.tipo === 'positivo' ? 'Positivos' : 'Negativos'}`);
  if (query.created_by) parts.push(`Cargado por: ${(data.evaluadores.find((p) => String(p.id) === String(query.created_by)) || {}).name || query.created_by}`);
  parts.push(data.mostrar_anulados ? 'Incluye anulados' : 'Sin anulados');
  return parts.join(' | ');
}

function register(router) {
  // Qué rankings ve este rol (selector "Staff | Supervisores").
  router.get('/api/ranking/types', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({
      rankings: rankingsForRole(user.role),
      manage: Object.values(TYPES).filter((t) => t.manage.includes(user.role)).map((t) => t.key),
      items: Object.values(TYPES).filter((t) => t.items.includes(user.role)).map((t) => t.key),
    });
  });

  router.get('/api/ranking', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'view');
    if (!user) return;
    const month = isValidMonth(req.query && req.query.month) ? req.query.month : currentMonth();
    const initial = await getInitialPoints(type);
    if (month === currentMonth()) await ensureCurrentMonthRows(month, type);

    // Supervisor en el ranking de supervisores: SOLO su puntaje y posición.
    // Nunca la lista de los demás ni el detalle (eso se lo pide al gerente).
    if (type.key === 'supervisores' && !type.manage.includes(user.role)) {
      const own = await getPoints(user.id, month, type);
      const mySucs = await userSucursalIds(user.id);
      let position = null;
      let total = 0;
      if (own !== null && mySucs.length) {
        const peers = await db.all(
          `SELECT DISTINCT rp.user_id, rp.points FROM ranking_points rp
           JOIN users u ON u.id = rp.user_id JOIN user_sucursales us ON us.user_id = u.id
           WHERE rp.month = ? AND rp.ranking_type = ? AND u.role = 'supervisor' AND u.active = 1
             AND us.sucursal_id IN (${mySucs.map(() => '?').join(',')})`,
          [month, type.key, ...mySucs]
        );
        total = peers.length;
        position = peers.filter((p) => p.points > own).length + 1;
      }
      res.json({ ranking_type: 'supervisores', self_only: true, month, initial_points: initial, me: { user_id: user.id, name: user.name, points: own, position, total } });
      return;
    }

    const selection = await resolveSucursalSelection(user, req.query && req.query.sucursal_id, req.query && req.query.sucursal_pref);
    if (!selection.ok) { sendErr(res, selection); return; }
    const scope = await rankedPeopleInScope(selection.sucursalId, type);
    const rows = [];
    // Rendimiento: los puntos del mes de todo el ranking en una sola consulta.
    const ptsByUser = new Map((await db.all('SELECT user_id, points FROM ranking_points WHERE month = ? AND ranking_type = ?', [month, type.key])).map((r) => [Number(r.user_id), r.points]));
    for (const u of scope) {
      if (!ptsByUser.has(Number(u.id))) continue;
      rows.push({ user_id: u.id, name: u.name, points: ptsByUser.get(Number(u.id)) });
    }
    rows.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
    withPositions(rows);
    res.json({
      ranking_type: type.key,
      month,
      initial_points: initial,
      can_manage: type.manage.includes(user.role),
      can_manage_items: type.items.includes(user.role),
      sucursal_id: selection.sucursalId,
      sucursales: selection.options,
      allow_all_sucursales: roles.isSucursalUnrestricted(user.role),
      ranking: rows,
    });
  });

  router.patch('/api/ranking/settings', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const n = Number((req.body || {}).initial_points);
    if (!Number.isInteger(n) || n < 0) { res.json({ error: 'Los puntos iniciales deben ser un número entero mayor o igual a cero' }, 400); return; }
    await db.run(`UPDATE app_settings SET ${type.initialCol} = ? WHERE id = 1`, [n]);
    res.json({ ok: true });
  });

  // ---------------- Catálogo ----------------
  async function catalogFor(type, onlyActive) {
    const categories = await db.all(
      `SELECT ${onlyActive ? 'id, name, display_order' : '*'} FROM ranking_categories WHERE ranking_type = ? ${onlyActive ? 'AND active = 1' : ''} ORDER BY display_order, name`,
      [type.key]
    );
    const catIds = categories.map((c) => c.id);
    const items = catIds.length ? await db.all(
      `SELECT ${onlyActive ? 'id, category_id, subgroup, text, item_type, points, display_order' : '*'} FROM ranking_items
       WHERE category_id IN (${catIds.map(() => '?').join(',')}) ${onlyActive ? 'AND active = 1' : ''} ORDER BY display_order, id`,
      catIds
    ) : [];
    const byCategory = new Map(categories.map((c) => [c.id, { ...c, items: [] }]));
    for (const it of items) { const cat = byCategory.get(it.category_id); if (cat) cat.items.push(it); }
    return Array.from(byCategory.values());
  }

  router.get('/api/ranking/catalog', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    res.json({ ranking: type.key, categories: await catalogFor(type, true) });
  });

  router.get('/api/ranking/items', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'items');
    if (!user) return;
    res.json({ ranking: type.key, categories: await catalogFor(type, false) });
  });

  async function categoryTypeOf(categoryId) {
    const row = await db.get('SELECT id, ranking_type FROM ranking_categories WHERE id = ?', [categoryId]);
    return row ? readType(row.ranking_type) : null;
  }

  router.post('/api/ranking/categories', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'items');
    if (!user) return;
    const { name, display_order } = req.body || {};
    const nameTrim = name && name.trim();
    if (!nameTrim) { res.json({ error: 'El nombre de la categoría es obligatorio' }, 400); return; }
    const order = Number.isInteger(Number(display_order)) ? Number(display_order) : 999;
    try {
      const result = await db.run('INSERT INTO ranking_categories (name, display_order, ranking_type) VALUES (?, ?, ?)', [nameTrim, order, type.key]);
      res.json({ id: result.lastInsertRowid, name: nameTrim, display_order: order });
    } catch (e) {
      res.json({ error: 'Ya existe una categoría con ese nombre (en el catálogo de staff o en el de supervisores)' }, 400);
    }
  });

  router.patch('/api/ranking/categories/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) { requireAuth(req, res) && res.json({ error: 'Categoría inválida' }, 400); return; }
    const existing = await db.get('SELECT * FROM ranking_categories WHERE id = ?', [id]);
    const type = existing ? readType(existing.ranking_type) : TYPES.staff;
    const user = requireRankingRole(req, res, type, 'items');
    if (!user) return;
    if (!existing) { res.json({ error: 'No se encontró esa categoría' }, 404); return; }
    const body = req.body || {};
    const newName = body.name !== undefined ? (body.name && body.name.trim()) : existing.name;
    if (!newName) { res.json({ error: 'El nombre de la categoría es obligatorio' }, 400); return; }
    const newOrder = body.display_order !== undefined && Number.isInteger(Number(body.display_order)) ? Number(body.display_order) : existing.display_order;
    const newActive = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;
    try {
      await db.run('UPDATE ranking_categories SET name = ?, display_order = ?, active = ? WHERE id = ?', [newName, newOrder, newActive, id]);
      res.json({ ok: true });
    } catch (e) {
      res.json({ error: 'Ya existe una categoría con ese nombre' }, 400);
    }
  });

  router.post('/api/ranking/items', async (req, res) => {
    const { category_id, subgroup, text, item_type, points, display_order } = req.body || {};
    const categoryId = Number(category_id);
    const type = Number.isInteger(categoryId) ? (await categoryTypeOf(categoryId)) : null;
    const user = requireRankingRole(req, res, type || TYPES.staff, 'items');
    if (!user) return;
    if (!Number.isInteger(categoryId)) { res.json({ error: 'Elegí a qué categoría pertenece' }, 400); return; }
    if (!type) { res.json({ error: 'No se encontró esa categoría' }, 404); return; }
    const textTrim = text && text.trim();
    if (!textTrim) { res.json({ error: 'El texto del ítem es obligatorio' }, 400); return; }
    if (item_type !== 'positivo' && item_type !== 'negativo') { res.json({ error: 'El tipo tiene que ser "positivo" o "negativo"' }, 400); return; }
    let pts = null;
    if (points !== undefined && points !== null && points !== '') {
      pts = Number(points);
      if (!Number.isInteger(pts)) { res.json({ error: 'Los puntos tienen que ser un número entero' }, 400); return; }
    }
    // Un ítem sin puntos no se puede activar.
    const active = pts !== null ? 1 : 0;
    const order = Number.isInteger(Number(display_order)) ? Number(display_order) : 999;
    const result = await db.run(
      'INSERT INTO ranking_items (category_id, subgroup, text, item_type, points, active, display_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [categoryId, subgroup && subgroup.trim() ? subgroup.trim() : null, textTrim, item_type, pts, active, order]
    );
    res.json({ id: result.lastInsertRowid, active: !!active });
  });

  router.patch('/api/ranking/items/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = Number.isInteger(id) ? await db.get('SELECT * FROM ranking_items WHERE id = ?', [id]) : null;
    const type = existing ? await categoryTypeOf(existing.category_id) : null;
    const user = requireRankingRole(req, res, type || TYPES.staff, 'items');
    if (!user) return;
    if (!existing) { res.json({ error: 'No se encontró ese ítem' }, 404); return; }
    const body = req.body || {};
    const textTrim = body.text !== undefined ? (body.text && body.text.trim()) : existing.text;
    if (!textTrim) { res.json({ error: 'El texto del ítem es obligatorio' }, 400); return; }
    const itemType = body.item_type !== undefined ? body.item_type : existing.item_type;
    if (itemType !== 'positivo' && itemType !== 'negativo') { res.json({ error: 'El tipo tiene que ser "positivo" o "negativo"' }, 400); return; }
    let pts = existing.points;
    if ('points' in body) {
      pts = body.points === null || body.points === '' ? null : Number(body.points);
      if (pts !== null && !Number.isInteger(pts)) { res.json({ error: 'Los puntos tienen que ser un número entero' }, 400); return; }
    }
    let active = existing.active;
    if (body.active !== undefined) active = body.active ? 1 : 0;
    if (active && pts === null) { res.json({ error: 'No se puede activar un ítem sin puntos asignados -- asignale puntos primero' }, 400); return; }
    let categoryId = existing.category_id;
    if (body.category_id !== undefined) {
      categoryId = Number(body.category_id);
      const newType = await categoryTypeOf(categoryId);
      if (!newType) { res.json({ error: 'No se encontró esa categoría' }, 404); return; }
      // Un ítem no puede pasar del catálogo de staff al de supervisores ni al revés.
      if (newType.key !== type.key) { res.json({ error: 'No se puede mover un ítem a una categoría del otro ranking' }, 400); return; }
    }
    const subgroup = body.subgroup !== undefined ? (body.subgroup && body.subgroup.trim() ? body.subgroup.trim() : null) : existing.subgroup;
    const displayOrder = body.display_order !== undefined && Number.isInteger(Number(body.display_order)) ? Number(body.display_order) : existing.display_order;
    // Editar un ítem nunca toca evaluaciones ya guardadas (copiaron su texto/puntos).
    await db.run(
      'UPDATE ranking_items SET category_id = ?, subgroup = ?, text = ?, item_type = ?, points = ?, active = ?, display_order = ? WHERE id = ?',
      [categoryId, subgroup, textTrim, itemType, pts, active, displayOrder, id]
    );
    res.json({ ok: true });
  });

  // ---------------- Evaluación por checklist ----------------
  router.post('/api/ranking/evaluations', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const body = req.body || {};
    const targetId = Number(body.user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Elegí a quién evaluar' }, 400); return; }
    if (targetId === user.id) { res.json({ error: 'No podés evaluarte a vos mismo' }, 403); return; }
    if (!(await isPersonInScope(user, targetId, type))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const items = parseEvalItems(body.items);
    if (!items) { res.json({ error: 'Tildá al menos un ítem para guardar la evaluación' }, 400); return; }

    const options = await personSucursalOptionsForActor(user, targetId);
    if (options.length === 0) { res.json({ error: 'No se pudo determinar el complejo de esta persona' }, 400); return; }
    let resolvedSucursalId;
    if (body.sucursal_id !== undefined && body.sucursal_id !== null && body.sucursal_id !== '') {
      const n = Number(body.sucursal_id);
      if (Number.isInteger(n) && options.some((s) => s.id === n)) resolvedSucursalId = n;
      else { res.json({ error: 'Ese complejo no corresponde a esta persona' }, 400); return; }
    } else {
      resolvedSucursalId = options[0].id;
    }

    const m = currentMonth();
    // Solo ítems ACTIVOS y del catálogo de ESTE ranking.
    const ids = items.map((i) => i.itemId);
    const catalogItems = await db.all(
      `SELECT i.id, i.text, i.item_type, i.points, i.category_id, c.name AS category_name
       FROM ranking_items i JOIN ranking_categories c ON c.id = i.category_id
       WHERE i.id IN (${ids.map(() => '?').join(',')}) AND i.active = 1 AND c.ranking_type = ?`,
      [...ids, type.key]
    );
    const catalogById = new Map(catalogItems.map((c) => [c.id, c]));
    const resolvedItems = [];
    for (const { itemId, qty } of items) {
      const cat = catalogById.get(itemId);
      if (!cat || cat.points === null || cat.points === undefined) {
        res.json({ error: 'Alguno de los ítems elegidos ya no está disponible -- recargá la pantalla e intentá de nuevo' }, 400);
        return;
      }
      resolvedItems.push({ ...cat, qty });
    }
    const total = resolvedItems.reduce((acc, it) => acc + it.points * it.qty, 0);
    const positivos = resolvedItems.filter((i) => i.item_type === 'positivo').reduce((a, i) => a + i.points * i.qty, 0);
    const negativos = resolvedItems.filter((i) => i.item_type === 'negativo').reduce((a, i) => a + i.points * i.qty, 0);
    const commentTrim = body.comment && String(body.comment).trim() ? String(body.comment).trim() : null;

    // Idempotencia en 3 capas (ver Ronda 18).
    const contentForKey = JSON.stringify({ t: type.key, targetId, resolvedSucursalId, items: resolvedItems.map((i) => [i.id, i.qty]), commentTrim });
    const key = body.idempotency_key && String(body.idempotency_key).trim()
      ? String(body.idempotency_key).trim()
      : `auto-eval:${targetId}:${user.id}:${crypto.createHash('sha256').update(contentForKey).digest('hex').slice(0, 16)}:${Math.floor(Date.now() / 10000)}`;
    const already = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
    if (already) {
      res.json({ ok: true, points: await getPoints(already.user_id, already.month, type), evaluation_id: already.evaluation_id, duplicate: true });
      return;
    }
    await ensureCurrentMonthRows(m, type);
    const reasonSummary = `Evaluación por checklist: ${resolvedItems.length} ítem(s) (positivos +${positivos}, negativos ${negativos})`;

    let result;
    try {
      result = await db.transaction(async (tx) => {
        const evalResult = await tx.run(
          'INSERT INTO ranking_evaluations (user_id, month, sucursal_id, created_by, comment, total, ranking_type) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [targetId, m, resolvedSucursalId, user.id, commentTrim, total, type.key]
        );
        const evaluationId = evalResult.lastInsertRowid;
        for (const it of resolvedItems) {
          await tx.run(
            `INSERT INTO ranking_evaluation_items (evaluation_id, item_id, category_id, category_name, item_text, item_type, points, qty)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [evaluationId, it.id, it.category_id, it.category_name, it.text, it.item_type, it.points, it.qty]
          );
        }
        await tx.run(
          'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ? AND ranking_type = ?',
          [total, new Date().toISOString(), targetId, m, type.key]
        );
        await tx.run(
          `INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, idempotency_key, evaluation_id, sucursal_id, ranking_type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [targetId, m, total, reasonSummary, user.id, key, evaluationId, resolvedSucursalId, type.key]
        );
        return { points: await getPoints(targetId, m, type, tx), evaluationId };
      });
    } catch (err) {
      if (key && /unique|duplicate/i.test(err.message || '')) {
        const existing = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
        if (existing) {
          res.json({ ok: true, points: await getPoints(existing.user_id, existing.month, type), evaluation_id: existing.evaluation_id, duplicate: true });
          return;
        }
      }
      throw err;
    }
    res.json({ ok: true, points: result.points, evaluation_id: result.evaluationId, total });
  });

  // El tipo de una evaluación/movimiento sale de la propia fila (no de lo
  // que mande el cliente): así nadie puede ver o anular un registro del
  // ranking de supervisores pidiéndolo como si fuera de staff.
  async function loadEvaluationWithType(id) {
    const ev = await db.get('SELECT * FROM ranking_evaluations WHERE id = ?', [id]);
    return { ev, type: ev ? readType(ev.ranking_type) : TYPES.staff };
  }

  router.get('/api/ranking/evaluations/:id', async (req, res) => {
    const id = Number(req.params.id);
    const { ev: raw, type } = Number.isInteger(id) ? await loadEvaluationWithType(id) : { ev: null, type: TYPES.staff };
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    if (!raw) { res.json({ error: 'No se encontró esa evaluación' }, 404); return; }
    if (!(await isPersonInScope(user, raw.user_id, type))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const evaluation = await db.get(
      `SELECT e.*, u.name AS staff_name, c.name AS created_by_name, v.name AS voided_by_name, s.name AS sucursal_name
       FROM ranking_evaluations e JOIN users u ON u.id = e.user_id
       LEFT JOIN users c ON c.id = e.created_by LEFT JOIN users v ON v.id = e.voided_by
       LEFT JOIN sucursales s ON s.id = e.sucursal_id WHERE e.id = ?`,
      [id]
    );
    const items = await db.all(
      `SELECT i.*, v.name AS voided_by_name FROM ranking_evaluation_items i
       LEFT JOIN users v ON v.id = i.voided_by WHERE i.evaluation_id = ? ORDER BY i.id`,
      [id]
    );
    res.json({ ...evaluation, items });
  });

  router.post('/api/ranking/evaluations/:id/void', async (req, res) => {
    const id = Number(req.params.id);
    const { ev: evaluation, type } = Number.isInteger(id) ? await loadEvaluationWithType(id) : { ev: null, type: TYPES.staff };
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const reasonTrim = ((req.body || {}).reason || '').trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de la anulación' }, 400); return; }
    if (!evaluation) { res.json({ error: 'No se encontró esa evaluación' }, 404); return; }
    if (!(await isPersonInScope(user, evaluation.user_id, type))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    if (evaluation.voided_at) { res.json({ error: 'Esa evaluación ya estaba anulada' }, 400); return; }
    if (evaluation.month !== currentMonth()) { res.json({ error: 'Solo se pueden anular evaluaciones del mes en curso' }, 400); return; }
    if (!canVoidRankingRecord(user, evaluation.created_by)) { res.json({ error: 'Solo quien cargó esta evaluación, o Gerencia, puede anularla' }, 403); return; }

    const originalMovement = await db.get(
      'SELECT * FROM ranking_point_movements WHERE evaluation_id = ? AND voids_movement_id IS NULL ORDER BY id LIMIT 1', [id]
    );
    const nowIso = new Date().toISOString();
    // Se anula lo que QUEDE del total (ya refleja ítems anulados antes).
    const inverseDelta = -evaluation.total;
    const result = await db.transaction(async (tx) => {
      await tx.run('UPDATE ranking_evaluations SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?', [nowIso, user.id, reasonTrim, id]);
      await tx.run(
        'UPDATE ranking_evaluation_items SET voided_at = ?, voided_by = ?, void_reason = ? WHERE evaluation_id = ? AND voided_at IS NULL',
        [nowIso, user.id, 'Anulación de toda la evaluación', id]
      );
      if (originalMovement) {
        await tx.run('UPDATE ranking_point_movements SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?', [nowIso, user.id, reasonTrim, originalMovement.id]);
      }
      await tx.run(
        `INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, voids_movement_id, evaluation_id, sucursal_id, ranking_type)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [evaluation.user_id, evaluation.month, inverseDelta, `Anulación de evaluación: ${reasonTrim}`, user.id, originalMovement ? originalMovement.id : null, id, evaluation.sucursal_id, type.key]
      );
      await tx.run(
        'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ? AND ranking_type = ?',
        [inverseDelta, nowIso, evaluation.user_id, evaluation.month, type.key]
      );
      return { points: await getPoints(evaluation.user_id, evaluation.month, type, tx) };
    });
    res.json({ ok: true, points: result.points });
  });

  router.post('/api/ranking/evaluations/:id/items/:itemId/void', async (req, res) => {
    const id = Number(req.params.id);
    const itemRowId = Number(req.params.itemId);
    const { ev: evaluation, type } = Number.isInteger(id) ? await loadEvaluationWithType(id) : { ev: null, type: TYPES.staff };
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    if (!Number.isInteger(itemRowId)) { res.json({ error: 'Datos inválidos' }, 400); return; }
    const reasonTrim = ((req.body || {}).reason || '').trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de la anulación' }, 400); return; }
    if (!evaluation) { res.json({ error: 'No se encontró esa evaluación' }, 404); return; }
    if (!(await isPersonInScope(user, evaluation.user_id, type))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    if (evaluation.voided_at) { res.json({ error: 'Esa evaluación ya está anulada por completo' }, 400); return; }
    if (evaluation.month !== currentMonth()) { res.json({ error: 'Solo se pueden anular cargas del mes en curso' }, 400); return; }
    if (!canVoidRankingRecord(user, evaluation.created_by)) { res.json({ error: 'Solo quien cargó esta evaluación, o Gerencia, puede anular sus ítems' }, 403); return; }
    const item = await db.get('SELECT * FROM ranking_evaluation_items WHERE id = ? AND evaluation_id = ?', [itemRowId, id]);
    if (!item) { res.json({ error: 'No se encontró ese ítem' }, 404); return; }
    if (item.voided_at) { res.json({ error: 'Ese ítem ya estaba anulado' }, 400); return; }

    const nowIso = new Date().toISOString();
    const delta = -(item.points * item.qty);
    const result = await db.transaction(async (tx) => {
      await tx.run('UPDATE ranking_evaluation_items SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?', [nowIso, user.id, reasonTrim, item.id]);
      await tx.run('UPDATE ranking_evaluations SET total = total + ? WHERE id = ?', [delta, id]);
      await tx.run(
        `INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, evaluation_id, sucursal_id, ranking_type)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [evaluation.user_id, evaluation.month, delta, `Corrección de evaluación: se sacó "${item.item_text}" -- ${reasonTrim}`, user.id, id, evaluation.sucursal_id, type.key]
      );
      await tx.run(
        'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ? AND ranking_type = ?',
        [delta, nowIso, evaluation.user_id, evaluation.month, type.key]
      );
      return { points: await getPoints(evaluation.user_id, evaluation.month, type, tx) };
    });
    res.json({ ok: true, points: result.points });
  });

  // ---------------- Carga manual ("Otro motivo") ----------------
  router.post('/api/ranking/movements', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const { user_id, month, delta, reason, idempotency_key, sucursal_id } = req.body || {};
    const targetId = Number(user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Elegí a quién sumarle o restarle puntos' }, 400); return; }
    if (targetId === user.id) { res.json({ error: 'No podés cargarte puntos a vos mismo' }, 403); return; }
    const m = currentMonth();
    if (isValidMonth(month) && month !== m) { res.json({ error: 'Solo se pueden cargar movimientos del mes en curso' }, 400); return; }
    const d = Number(delta);
    if (!Number.isInteger(d) || d === 0) { res.json({ error: 'La cantidad de puntos a sumar o restar tiene que ser un número entero distinto de cero' }, 400); return; }
    const reasonTrim = reason && reason.trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de este cambio de puntos' }, 400); return; }
    if (!(await isPersonInScope(user, targetId, type))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }

    const options = await personSucursalOptionsForActor(user, targetId);
    let resolvedSucursalId = null;
    if (options.length > 0) {
      if (sucursal_id !== undefined && sucursal_id !== null && sucursal_id !== '') {
        const n = Number(sucursal_id);
        if (Number.isInteger(n) && options.some((s) => s.id === n)) resolvedSucursalId = n;
      }
      if (resolvedSucursalId === null) resolvedSucursalId = options[0].id;
    }
    const key = idempotency_key && String(idempotency_key).trim()
      ? String(idempotency_key).trim()
      : `auto:${type.key}:${targetId}:${user.id}:${d}:${crypto.createHash('sha256').update(reasonTrim).digest('hex').slice(0, 16)}:${Math.floor(Date.now() / 10000)}`;
    const already = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
    if (already) { res.json({ ok: true, points: await getPoints(already.user_id, already.month, type), duplicate: true }); return; }
    await ensureCurrentMonthRows(m, type);

    let newTotal;
    try {
      newTotal = await db.transaction(async (tx) => {
        if ((await getPoints(targetId, m, type, tx)) === null) throw new Error(`No se encontró la fila de puntos de ${targetId} para ${m}`);
        await tx.run(
          'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ? AND ranking_type = ?',
          [d, new Date().toISOString(), targetId, m, type.key]
        );
        await tx.run(
          'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, idempotency_key, sucursal_id, ranking_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [targetId, m, d, reasonTrim, user.id, key, resolvedSucursalId, type.key]
        );
        return getPoints(targetId, m, type, tx);
      });
    } catch (err) {
      if (key && /unique|duplicate/i.test(err.message || '')) {
        const again = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
        if (again) { res.json({ ok: true, points: await getPoints(again.user_id, again.month, type), duplicate: true }); return; }
      }
      throw err;
    }
    res.json({ ok: true, points: newTotal });
  });

  router.post('/api/ranking/movements/:id/void', async (req, res) => {
    const movementId = Number(req.params.id);
    const original = Number.isInteger(movementId) ? await db.get('SELECT * FROM ranking_point_movements WHERE id = ?', [movementId]) : null;
    const type = original ? readType(original.ranking_type) : TYPES.staff;
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const reasonTrim = ((req.body || {}).reason || '').trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de la anulación' }, 400); return; }
    if (!original) { res.json({ error: 'No se encontró ese movimiento' }, 404); return; }
    if (!(await isPersonInScope(user, original.user_id, type))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    if (original.voided_at) { res.json({ error: 'Ese movimiento ya estaba anulado' }, 400); return; }
    if (original.voids_movement_id) { res.json({ error: 'Ese movimiento ya es la anulación de otro -- no se puede volver a anular' }, 400); return; }
    if (original.evaluation_id) { res.json({ error: 'Este movimiento viene de una evaluación por checklist -- anulala desde el historial de esa evaluación' }, 400); return; }
    if (!canVoidRankingRecord(user, original.created_by)) { res.json({ error: 'Solo quien cargó este movimiento, o Gerencia, puede anularlo' }, 403); return; }
    if (original.month !== currentMonth()) { res.json({ error: 'Solo se pueden anular movimientos del mes en curso' }, 400); return; }

    const nowIso = new Date().toISOString();
    const result = await db.transaction(async (tx) => {
      await tx.run('UPDATE ranking_point_movements SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?', [nowIso, user.id, reasonTrim, original.id]);
      const inverseDelta = -original.delta;
      await tx.run(
        'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, voids_movement_id, sucursal_id, ranking_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [original.user_id, original.month, inverseDelta, `Anulación de "${original.reason || 'sin motivo'}": ${reasonTrim}`, user.id, original.id, original.sucursal_id, type.key]
      );
      await tx.run(
        'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ? AND ranking_type = ?',
        [inverseDelta, nowIso, original.user_id, original.month, type.key]
      );
      return { points: await getPoints(original.user_id, original.month, type, tx) };
    });
    res.json({ ok: true, points: result.points });
  });

  router.get('/api/ranking/movements', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const targetId = Number(req.query && req.query.user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Falta indicar de quién' }, 400); return; }
    const month = isValidMonth(req.query && req.query.month) ? req.query.month : currentMonth();
    if (!(await isPersonInScope(user, targetId, type))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const movements = await db.all(
      `SELECT m.*, u.name AS created_by_name, v.name AS voided_by_name FROM ranking_point_movements m
       LEFT JOIN users u ON u.id = m.created_by LEFT JOIN users v ON v.id = m.voided_by
       WHERE m.user_id = ? AND m.month = ? AND m.ranking_type = ? ORDER BY m.created_at DESC, m.id DESC`,
      [targetId, month, type.key]
    );
    res.json(movements);
  });

  // ---------------- Reportes (ahora se muestran en Reportes > Ranking) ----------------
  router.get('/api/ranking/reportes', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const data = await buildRankingReportData(user, req.query || {}, type);
    if (!data.ok) { sendErr(res, data); return; }
    res.json(data);
  });

  router.get('/api/ranking/reportes/export', async (req, res) => {
    const type = typeFromReq(req);
    const user = requireRankingRole(req, res, type, 'manage');
    if (!user) return;
    const query = req.query || {};
    const data = await buildRankingReportData(user, query, type);
    if (!data.ok) { sendErr(res, data); return; }
    const filtros = reportFiltersText(data, query);
    const who = type.key === 'supervisores' ? 'Supervisor' : 'Staff';
    const detalle = [['Filtros aplicados', filtros], [], [who, 'Fecha', 'Tipo', 'Ítem o motivo', 'Categoría', 'Puntos', 'Cargado por', 'Complejo', 'Estado', 'Motivo de anulación']];
    const resumen = [['Filtros aplicados', filtros], [], [who, 'Positivos', 'Negativos', 'Total del período', 'Cantidad de puntos']];
    for (const p of data.porPersona) {
      const rows = [...p.positivos, ...p.negativos].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      for (const r of rows) {
        detalle.push([
          p.name, r.fecha, r.tipo === 'positivo' ? 'Positivo' : 'Negativo', r.motivo || '', r.categoria || '', Number(r.puntos),
          r.cargado_por || '', r.complejo || '', r.anulado ? 'Anulado' : 'Vigente', r.void_reason || '',
        ]);
      }
      resumen.push([p.name, p.subtotal_positivos, p.subtotal_negativos, p.total, rows.filter((r) => !r.anulado).length]);
    }
    const sheets = [
      { name: `Detalle por ${who.toLowerCase()}`, rows: detalle },
      { name: `Resumen por ${who.toLowerCase()}`, rows: resumen },
      { name: 'Por item', rows: [['Item', 'Tipo', 'Categoria', 'Veces', 'Puntos totales'], ...data.porItem.map((r) => [r.item_text, r.item_type, r.category_name, r.veces, r.puntos_totales])] },
      { name: 'Por categoria', rows: [['Categoria', 'Positivos', 'Negativos'], ...data.porCategoria.map((r) => [r.category_name, r.positivos, r.negativos])] },
      { name: 'Por evaluador', rows: [['Evaluó', 'Evaluaciones cargadas'], ...data.porSupervisor.map((r) => [r.name || '(sin autor)', r.evaluaciones_cargadas])] },
    ];
    if (data.evolucionMensual.length) {
      sheets.push({ name: 'Evolucion mensual', rows: [['Mes', who, 'Puntos'], ...data.evolucionMensual.map((r) => [r.month, r.name, r.points])] });
    }
    const buf = buildXlsxBuffer(sheets);
    await audit.log(req, { action: 'data_export', targetType: 'ranking_reportes', detail: `exportó el reporte de Ranking (${type.label}) a Excel` });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="ranking-${type.key}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
  });
}

module.exports = { register, rankingsForRole };
