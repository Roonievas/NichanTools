const crypto = require('node:crypto');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');
const { buildXlsxBuffer } = require('../xlsx-writer');
const audit = require('../audit');

// ---------------------------------------------------------------------
// Ronda 17, punto 1: Ranking Mensual — Empleado del Mes.
//
// Ronda 19: además de la carga manual de puntos (de a uno, escribiendo
// cantidad y motivo a mano), se agrega una evaluación por CHECKLIST --
// un catálogo fijo de ítems (ranking_categories/ranking_items, cargado
// desde el Word que mandó Rocío) con puntos ya definidos, que el
// supervisor/gerente tilda y guarda de una sola vez (ranking_evaluations/
// ranking_evaluation_items). La carga manual se conserva como "Otro
// motivo" (pedido explícito: "no rompas nada de lo que ya funciona").
//
// Modelo de datos de puntos (sin cambios desde la Ronda 17): una fila de
// ranking_points por usuario+mes ('YYYY-MM') es el total vigente; cada
// suma/resta queda ADEMÁS como su propia fila en ranking_point_movements
// (nunca se edita ni se borra -- de ahí sale el historial con motivo,
// quién y cuándo). Una evaluación por checklist guardada deja TAMBIÉN una
// fila en ranking_point_movements (con evaluation_id apuntando a ella) --
// así el historial de una persona es SIEMPRE una sola lista mezclando
// ambos orígenes, nunca dos listas separadas.
//
// Ronda 19, punto 5 (alcance por sucursal): antes, Admin/Directora veían
// "todo el personal sin restricción" sin ningún selector, y
// Gerente/Supervisor veían la UNIÓN de todas sus sucursales asignadas
// mezcladas en un solo ranking. Ahora cada pantalla (Ranking, Evaluar,
// Reportes) trabaja sobre UNA sucursal elegida a la vez (con un selector
// de "Complejo" visible para quien tiene más de una opción), más la
// opción "Todos los complejos" (combinado) solo para Admin/Directora.
// Ver resolveSucursalSelection() más abajo. Un staff con más de una
// sucursal asignada aparece en el ranking de CADA una de ellas (el
// puntaje es uno solo, global por mes -- no por sucursal); documentado
// como criterio propio en el informe de la Ronda 19, tal como pide el
// pedido para este caso.
// ---------------------------------------------------------------------

function isValidMonth(m) {
  return typeof m === 'string' && /^\d{4}-\d{2}$/.test(m);
}
function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// Sucursales que puede ELEGIR quien pregunta, ya ordenadas (mismo criterio
// que GET /api/sucursales: sin restricción = todas; el resto, solo las
// asignadas). Se reimplementa acá en vez de llamar a ese endpoint porque
// ahí también entra Gerente de Mantenimiento (que no tiene nada que ver
// con Ranking) -- ver roles.js, isSucursalUnrestricted.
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

// Resuelve la sucursal elegida para Ranking/Evaluar/Reportes a partir de
// lo que pidió el front (req.query.sucursal_id -- un id, 'all', o nada) y
// el alcance real de quien pregunta. 'all' ("Todos los complejos") solo
// existe para roles sin restricción de sucursal (Admin/Directora) -- para
// ellos además es el valor por DEFECTO cuando no se pide ninguno en
// particular, porque antes de esta ronda veían "todo" sin selector y así
// no cambia lo que ven de entrada. Gerente de Operaciones/Supervisor
// nunca tienen 'all' -- si no piden ninguna, se usa la primera de las
// suyas (mismo comportamiento de siempre cuando solo tienen una).
async function resolveSucursalSelection(user, requestedRaw) {
  const unrestricted = roles.isSucursalUnrestricted(user.role);
  const options = await orderedAccessibleSucursales(user);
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

// Staff de Operaciones de UNA sucursal puntual (o 'all' para el
// combinado). A diferencia de la Ronda 17, ya no se junta "todas las
// sucursales de quien pregunta" en una sola lista -- eso ahora lo decide
// resolveSucursalSelection, y esta función solo lee la sucursal YA
// resuelta.
async function rankedStaffInScope(sucursalId) {
  if (sucursalId === 'all') {
    return db.all(
      `SELECT DISTINCT u.id, u.name FROM users u
       JOIN user_sucursales us ON us.user_id = u.id
       WHERE u.role = 'staff_operaciones' AND u.active = 1
       ORDER BY u.name`
    );
  }
  return db.all(
    `SELECT DISTINCT u.id, u.name FROM users u
     JOIN user_sucursales us ON us.user_id = u.id
     WHERE u.role = 'staff_operaciones' AND u.active = 1 AND us.sucursal_id = ?
     ORDER BY u.name`,
    [sucursalId]
  );
}

// Chequeo de ACCESO puro (¿puede esta persona tocar a ese staff, en
// CUALQUIERA de sus sucursales?) -- distinto del anterior, que es para
// armar la lista de UNA sucursal elegida. Se usa para autorizar
// movimientos/evaluaciones puntuales de una persona, no para decidir qué
// mostrar en la pantalla de ranking.
async function isStaffInScope(user, staffUserId) {
  if (roles.isSucursalUnrestricted(user.role)) {
    const row = await db.get(`SELECT id FROM users WHERE id = ? AND role = 'staff_operaciones' AND active = 1`, [staffUserId]);
    return !!row;
  }
  const accessible = await userSucursalIds(user.id);
  if (accessible.length === 0) return false;
  const row = await db.get(
    `SELECT DISTINCT u.id FROM users u JOIN user_sucursales us ON us.user_id = u.id
     WHERE u.id = ? AND u.role = 'staff_operaciones' AND u.active = 1 AND us.sucursal_id IN (${accessible.map(() => '?').join(',')})`,
    [staffUserId, ...accessible]
  );
  return !!row;
}

// Sucursal(es) en las que tiene sentido cargar un movimiento/evaluación
// para ESTE staff puntual, desde el punto de vista de quien lo carga: la
// intersección entre las sucursales del staff y las de quien pregunta (o
// todas las del staff si quien pregunta no tiene restricción). Hace
// falta porque un staff puede tener más de una sucursal asignada (Ronda
// 19, punto 5) -- en ese caso el front tiene que poder elegir en cuál se
// hizo la carga, y el default es la primera.
async function staffSucursalOptionsForActor(user, staffUserId) {
  const staffSucursales = await db.all(
    `SELECT s.id, s.name FROM sucursales s JOIN user_sucursales us ON us.sucursal_id = s.id
     WHERE us.user_id = ? ORDER BY s.display_order, s.name`,
    [staffUserId]
  );
  if (roles.isSucursalUnrestricted(user.role)) return staffSucursales;
  const accessible = await userSucursalIds(user.id);
  return staffSucursales.filter((s) => accessible.includes(s.id));
}

// Ronda 19, punto 3: "cada supervisor puede borrar SOLO lo que cargó él
// mismo; Gerencia (Gerente de Operaciones de esa sucursal, Admin General,
// Directora de Operaciones) puede anular cualquiera". El alcance de
// SUCURSAL ya se valida aparte (isStaffInScope) antes de llamar a esto --
// acá solo se decide, DADO que ya tiene acceso a la persona, si además
// puede anular ESTE movimiento/evaluación puntual en particular.
function canVoidRankingRecord(user, authorId) {
  if (roles.isSucursalUnrestricted(user.role)) return true;
  if (user.role === 'gerente_operaciones') return true;
  return authorId === user.id;
}

async function getInitialPoints() {
  const row = await db.get('SELECT ranking_initial_points FROM app_settings WHERE id = 1');
  return row && row.ranking_initial_points != null ? Number(row.ranking_initial_points) : 100;
}

// Congela el valor inicial del mes EN CURSO para TODO el personal de
// Operaciones de una sola vez, la primera vez que alguien (cualquiera, con
// cualquier alcance) mira o toca el ranking ese mes -- ver el comentario
// largo que tenía esta función en rondas anteriores (sigue aplicando tal
// cual, no cambió con la Ronda 19).
async function ensureCurrentMonthRowsForAllStaff(month) {
  const staff = await db.all(`SELECT id FROM users WHERE role = 'staff_operaciones' AND active = 1`);
  if (staff.length === 0) return;
  const initial = await getInitialPoints();
  for (const u of staff) {
    const existing = await db.get('SELECT id FROM ranking_points WHERE user_id = ? AND month = ?', [u.id, month]);
    if (existing) continue;
    await db.run('INSERT INTO ranking_points (user_id, month, points) VALUES (?, ?, ?)', [u.id, month, initial]);
  }
}

// Posición estilo "ranking deportivo": mismo puntaje = misma posición, la
// siguiente salta lo que corresponda (100, 100, 90 -> 1, 1, 3).
function withPositions(rows) {
  let lastPoints = null;
  let lastPosition = 0;
  rows.forEach((r, i) => {
    if (r.points !== lastPoints) {
      lastPosition = i + 1;
      lastPoints = r.points;
    }
    r.position = lastPosition;
  });
  return rows;
}

function sendErr(res, result) {
  res.json({ error: result.error }, result.status);
}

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
// Ronda 19, punto 4: Reportes. "month" (mes completo) o "from"/"to"
// (rango de fechas) -- mismo criterio de comparación por texto que ya usa
// routes/reports.js (created_at >= from / <= to + ' 23:59:59'), para que
// funcione igual en SQLite (created_at es TEXT) y Postgres (TIMESTAMP)
// sin tener que convertir nada a objetos Date de por medio.
// ---------------------------------------------------------------------
function monthDateRange(month) {
  const [y, m] = month.split('-').map(Number);
  const from = `${month}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const to = `${month}-${String(lastDay).padStart(2, '0')}`;
  return { from, to };
}
function resolveReportRange(query) {
  if (query && query.month && isValidMonth(query.month)) return monthDateRange(query.month);
  if (query && (query.from || query.to)) return { from: query.from || null, to: query.to || null };
  return monthDateRange(currentMonth());
}

// Arma las 4 vistas agregadas (+ una quinta, "evolución mensual", solo
// cuando se filtra por UN staff puntual -- ver nota más abajo) a partir
// del catálogo de ítems evaluados (ranking_evaluation_items), nunca de la
// carga manual ("Otro motivo"), porque esa no tiene categoría/ítem para
// desglosar -- sí entra en el puntaje total de la persona (ranking_points)
// pero no en estos reportes por ítem/categoría. Filtros: sucursal
// (selector igual que Ranking/Evaluar), mes o rango de fechas, staff,
// categoría, tipo (positivo/negativo) y supervisor que cargó. Las
// evaluaciones/ítems anulados NUNCA entran (pedido explícito).
async function buildRankingReportData(user, query) {
  const selection = await resolveSucursalSelection(user, query && query.sucursal_id);
  if (!selection.ok) return selection;
  const { from, to } = resolveReportRange(query);
  const clauses = ['ei.voided_at IS NULL', 'e.voided_at IS NULL'];
  const params = [];
  if (from) { clauses.push('e.created_at >= ?'); params.push(from); }
  if (to) { clauses.push('e.created_at <= ?'); params.push(`${to} 23:59:59`); }
  if (selection.sucursalId === 'all') {
    const ids = selection.options.map((o) => o.id);
    if (ids.length === 0) clauses.push('1 = 0');
    else { clauses.push(`e.sucursal_id IN (${ids.map(() => '?').join(',')})`); params.push(...ids); }
  } else {
    clauses.push('e.sucursal_id = ?');
    params.push(selection.sucursalId);
  }
  let filteredStaffId = null;
  if (query && query.user_id) {
    const n = Number(query.user_id);
    if (Number.isInteger(n)) {
      if (!(await isStaffInScope(user, n))) return { ok: false, status: 403, error: 'No tenés acceso a esa persona' };
      filteredStaffId = n;
      clauses.push('e.user_id = ?');
      params.push(n);
    }
  }
  if (query && query.created_by) {
    const n = Number(query.created_by);
    if (Number.isInteger(n)) { clauses.push('e.created_by = ?'); params.push(n); }
  }
  if (query && query.categoria) { clauses.push('ei.category_name = ?'); params.push(query.categoria); }
  if (query && (query.tipo === 'positivo' || query.tipo === 'negativo')) {
    clauses.push('ei.item_type = ?');
    params.push(query.tipo);
  }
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
     FROM ranking_evaluation_items ei
     JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     WHERE ${where}
     GROUP BY ei.item_text, ei.item_type, ei.category_name ORDER BY veces DESC`,
    params
  );

  const porCategoria = await db.all(
    `SELECT ei.category_name,
       SUM(CASE WHEN ei.item_type = 'positivo' THEN ei.points * ei.qty ELSE 0 END) AS positivos,
       SUM(CASE WHEN ei.item_type = 'negativo' THEN ei.points * ei.qty ELSE 0 END) AS negativos
     FROM ranking_evaluation_items ei
     JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     WHERE ${where}
     GROUP BY ei.category_name ORDER BY ei.category_name`,
    params
  );

  const porSupervisor = await db.all(
    `SELECT e.created_by, u.name, COUNT(DISTINCT e.id) AS evaluaciones_cargadas
     FROM ranking_evaluation_items ei
     JOIN ranking_evaluations e ON e.id = ei.evaluation_id
     LEFT JOIN users u ON u.id = e.created_by
     WHERE ${where}
     GROUP BY e.created_by, u.name ORDER BY evaluaciones_cargadas DESC`,
    params
  );

  // Evolución mensual y el desglose detallado "por staff" (categoría +
  // ítems más frecuentes) solo se calculan cuando se filtra por UN staff
  // puntual -- mezclar las series de mes a mes de mucha gente en una sola
  // respuesta no tiene una lectura clara en un reporte tabular, y el
  // pedido da el ejemplo pensando en "cada staff, mes a mes" (una
  // persona). Con varios staff a la vez, la tabla "por staff" de arriba
  // ya da el total del período para cada uno. Documentado como criterio
  // propio en el informe de la Ronda 19.
  let evolucionMensual = [];
  let porStaffDetalle = null;
  if (filteredStaffId) {
    evolucionMensual = await db.all('SELECT month, points FROM ranking_points WHERE user_id = ? ORDER BY month', [filteredStaffId]);
    const detalleCategoria = await db.all(
      `SELECT ei.category_name,
         SUM(CASE WHEN ei.item_type = 'positivo' THEN ei.points * ei.qty ELSE 0 END) AS positivos,
         SUM(CASE WHEN ei.item_type = 'negativo' THEN ei.points * ei.qty ELSE 0 END) AS negativos
       FROM ranking_evaluation_items ei JOIN ranking_evaluations e ON e.id = ei.evaluation_id
       WHERE ${where} AND e.user_id = ? GROUP BY ei.category_name ORDER BY ei.category_name`,
      [...params, filteredStaffId]
    );
    const topItems = await db.all(
      `SELECT ei.item_text, ei.item_type, COUNT(*) AS veces
       FROM ranking_evaluation_items ei JOIN ranking_evaluations e ON e.id = ei.evaluation_id
       WHERE ${where} AND e.user_id = ? GROUP BY ei.item_text, ei.item_type ORDER BY veces DESC LIMIT 10`,
      [...params, filteredStaffId]
    );
    porStaffDetalle = { porCategoria: detalleCategoria, topItems };
  }

  return {
    ok: true,
    sucursal_id: selection.sucursalId,
    sucursales: selection.options,
    from,
    to,
    porStaff,
    porItem,
    porCategoria,
    porSupervisor,
    evolucionMensual,
    porStaffDetalle,
  };
}

function register(router) {
  router.get('/api/ranking', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.RANKING_VIEW_ROLES.includes(user.role)) { res.json({ error: 'No tenés acceso al ranking' }, 403); return; }
    const month = isValidMonth(req.query && req.query.month) ? req.query.month : currentMonth();
    const selection = await resolveSucursalSelection(user, req.query && req.query.sucursal_id);
    if (!selection.ok) { sendErr(res, selection); return; }
    const scope = await rankedStaffInScope(selection.sucursalId);
    const initial = await getInitialPoints();
    const isCurrentMonth = month === currentMonth();
    if (isCurrentMonth) {
      // Ronda 17: al mirar el MES EN CURSO, antes de leer a cada persona
      // del alcance elegido, se congela de una sola vez a TODO el
      // personal de Operaciones (no solo a los de esta sucursal) -- ver
      // el comentario largo en ensureCurrentMonthRowsForAllStaff.
      await ensureCurrentMonthRowsForAllStaff(month);
    }
    const rows = [];
    for (const u of scope) {
      const row = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [u.id, month]);
      if (!row) continue;
      rows.push({ user_id: u.id, name: u.name, points: row.points });
    }
    rows.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
    withPositions(rows);
    res.json({
      month,
      initial_points: initial,
      can_manage: roles.RANKING_MANAGE_ROLES.includes(user.role),
      can_manage_items: roles.RANKING_ITEMS_MANAGE_ROLES.includes(user.role),
      sucursal_id: selection.sucursalId,
      sucursales: selection.options,
      allow_all_sucursales: roles.isSucursalUnrestricted(user.role),
      ranking: rows,
    });
  });

  router.patch('/api/ranking/settings', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const { initial_points } = req.body || {};
    const n = Number(initial_points);
    if (!Number.isInteger(n) || n < 0) { res.json({ error: 'Los puntos iniciales deben ser un número entero mayor o igual a cero' }, 400); return; }
    await db.run('UPDATE app_settings SET ranking_initial_points = ? WHERE id = 1', [n]);
    res.json({ ok: true });
  });

  // -----------------------------------------------------------------
  // Ronda 19, punto 1: catálogo de ítems.
  // -----------------------------------------------------------------

  // Catálogo para EVALUAR (solo categorías/ítems activos) -- cualquiera
  // de RANKING_MANAGE_ROLES, porque evaluar no requiere poder editar el
  // catálogo.
  router.get('/api/ranking/catalog', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const categories = await db.all('SELECT id, name, display_order FROM ranking_categories WHERE active = 1 ORDER BY display_order, name');
    const items = await db.all(
      'SELECT id, category_id, subgroup, text, item_type, points, display_order FROM ranking_items WHERE active = 1 ORDER BY display_order, id'
    );
    const byCategory = new Map(categories.map((c) => [c.id, { ...c, items: [] }]));
    for (const it of items) {
      const cat = byCategory.get(it.category_id);
      if (cat) cat.items.push(it);
    }
    res.json({ categories: Array.from(byCategory.values()) });
  });

  // Catálogo completo (incluye inactivos) -- solo administración del
  // catálogo, pantalla "Ranking > Ítems".
  router.get('/api/ranking/items', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_ITEMS_MANAGE_ROLES);
    if (!user) return;
    const categories = await db.all('SELECT * FROM ranking_categories ORDER BY display_order, name');
    const items = await db.all('SELECT * FROM ranking_items ORDER BY display_order, id');
    const byCategory = new Map(categories.map((c) => [c.id, { ...c, items: [] }]));
    for (const it of items) {
      const cat = byCategory.get(it.category_id);
      if (cat) cat.items.push(it);
    }
    res.json({ categories: Array.from(byCategory.values()) });
  });

  router.post('/api/ranking/categories', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_ITEMS_MANAGE_ROLES);
    if (!user) return;
    const { name, display_order } = req.body || {};
    const nameTrim = name && name.trim();
    if (!nameTrim) { res.json({ error: 'El nombre de la categoría es obligatorio' }, 400); return; }
    const order = Number.isInteger(Number(display_order)) ? Number(display_order) : 999;
    try {
      const result = await db.run('INSERT INTO ranking_categories (name, display_order) VALUES (?, ?)', [nameTrim, order]);
      res.json({ id: result.lastInsertRowid, name: nameTrim, display_order: order });
    } catch (e) {
      res.json({ error: 'Ya existe una categoría con ese nombre' }, 400);
    }
  });

  router.patch('/api/ranking/categories/:id', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_ITEMS_MANAGE_ROLES);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) { res.json({ error: 'Categoría inválida' }, 400); return; }
    const existing = await db.get('SELECT * FROM ranking_categories WHERE id = ?', [id]);
    if (!existing) { res.json({ error: 'No se encontró esa categoría' }, 404); return; }
    const body = req.body || {};
    const newName = body.name !== undefined ? (body.name && body.name.trim()) : existing.name;
    if (!newName) { res.json({ error: 'El nombre de la categoría es obligatorio' }, 400); return; }
    const newOrder = body.display_order !== undefined && Number.isInteger(Number(body.display_order))
      ? Number(body.display_order) : existing.display_order;
    const newActive = body.active !== undefined ? (body.active ? 1 : 0) : existing.active;
    try {
      await db.run('UPDATE ranking_categories SET name = ?, display_order = ?, active = ? WHERE id = ?', [newName, newOrder, newActive, id]);
      res.json({ ok: true });
    } catch (e) {
      res.json({ error: 'Ya existe una categoría con ese nombre' }, 400);
    }
  });

  router.post('/api/ranking/items', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_ITEMS_MANAGE_ROLES);
    if (!user) return;
    const { category_id, subgroup, text, item_type, points, display_order } = req.body || {};
    const categoryId = Number(category_id);
    if (!Number.isInteger(categoryId)) { res.json({ error: 'Elegí a qué categoría pertenece' }, 400); return; }
    const category = await db.get('SELECT id FROM ranking_categories WHERE id = ?', [categoryId]);
    if (!category) { res.json({ error: 'No se encontró esa categoría' }, 404); return; }
    const textTrim = text && text.trim();
    if (!textTrim) { res.json({ error: 'El texto del ítem es obligatorio' }, 400); return; }
    if (item_type !== 'positivo' && item_type !== 'negativo') { res.json({ error: 'El tipo tiene que ser "positivo" o "negativo"' }, 400); return; }
    let pts = null;
    if (points !== undefined && points !== null && points !== '') {
      pts = Number(points);
      if (!Number.isInteger(pts)) { res.json({ error: 'Los puntos tienen que ser un número entero' }, 400); return; }
    }
    // Ronda 19, punto 1: un ítem SIN puntos no se puede activar -- mismo
    // criterio que la carga inicial (ver seedRankingChecklistCatalog en
    // schema.js, caso del apagado de lámpara).
    const active = pts !== null ? 1 : 0;
    const order = Number.isInteger(Number(display_order)) ? Number(display_order) : 999;
    const result = await db.run(
      'INSERT INTO ranking_items (category_id, subgroup, text, item_type, points, active, display_order) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [categoryId, subgroup && subgroup.trim() ? subgroup.trim() : null, textTrim, item_type, pts, active, order]
    );
    res.json({ id: result.lastInsertRowid, active: !!active });
  });

  router.patch('/api/ranking/items/:id', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_ITEMS_MANAGE_ROLES);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) { res.json({ error: 'Ítem inválido' }, 400); return; }
    const existing = await db.get('SELECT * FROM ranking_items WHERE id = ?', [id]);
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
    if (active && pts === null) {
      res.json({ error: 'No se puede activar un ítem sin puntos asignados -- asignale puntos primero' }, 400);
      return;
    }
    let categoryId = existing.category_id;
    if (body.category_id !== undefined) {
      categoryId = Number(body.category_id);
      const category = await db.get('SELECT id FROM ranking_categories WHERE id = ?', [categoryId]);
      if (!category) { res.json({ error: 'No se encontró esa categoría' }, 404); return; }
    }
    const subgroup = body.subgroup !== undefined
      ? (body.subgroup && body.subgroup.trim() ? body.subgroup.trim() : null)
      : existing.subgroup;
    const displayOrder = body.display_order !== undefined && Number.isInteger(Number(body.display_order))
      ? Number(body.display_order) : existing.display_order;
    // Ronda 19, punto 1: editar texto/puntos de un ítem NUNCA toca
    // evaluaciones ya guardadas -- esas copiaron su propio texto/puntos al
    // momento de guardarse (ranking_evaluation_items), así que no hace
    // falta (ni se debe) actualizar nada más acá.
    await db.run(
      'UPDATE ranking_items SET category_id = ?, subgroup = ?, text = ?, item_type = ?, points = ?, active = ?, display_order = ? WHERE id = ?',
      [categoryId, subgroup, textTrim, itemType, pts, active, displayOrder, id]
    );
    res.json({ ok: true });
  });

  // -----------------------------------------------------------------
  // Ronda 19, punto 2: carga de evaluación por checklist.
  // -----------------------------------------------------------------
  router.post('/api/ranking/evaluations', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const body = req.body || {};
    const targetId = Number(body.user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Elegí a quién evaluar' }, 400); return; }
    if (!(await isStaffInScope(user, targetId))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const items = parseEvalItems(body.items);
    if (!items) { res.json({ error: 'Tildá al menos un ítem para guardar la evaluación' }, 400); return; }

    const staffOptions = await staffSucursalOptionsForActor(user, targetId);
    if (staffOptions.length === 0) { res.json({ error: 'No se pudo determinar el complejo de esta persona' }, 400); return; }
    let resolvedSucursalId = null;
    if (body.sucursal_id !== undefined && body.sucursal_id !== null && body.sucursal_id !== '') {
      const n = Number(body.sucursal_id);
      if (Number.isInteger(n) && staffOptions.some((s) => s.id === n)) resolvedSucursalId = n;
      else { res.json({ error: 'Ese complejo no corresponde a esta persona' }, 400); return; }
    } else {
      resolvedSucursalId = staffOptions[0].id;
    }

    const m = currentMonth();
    // Solo ítems ACTIVOS: si alguno se desactivó entre que se abrió la
    // pantalla y que se guardó, se rechaza toda la carga en vez de
    // guardar una evaluación incompleta sin que el supervisor se dé
    // cuenta.
    const ids = items.map((i) => i.itemId);
    const catalogItems = await db.all(
      `SELECT i.id, i.text, i.item_type, i.points, i.category_id, c.name AS category_name
       FROM ranking_items i JOIN ranking_categories c ON c.id = i.category_id
       WHERE i.id IN (${ids.map(() => '?').join(',')}) AND i.active = 1`,
      ids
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

    // Mismo esquema de idempotencia de 3 capas que ya usa POST
    // /api/ranking/movements desde la Ronda 18 -- ver el comentario largo
    // ahí para el detalle completo de por qué.
    const contentForKey = JSON.stringify({ targetId, resolvedSucursalId, items: resolvedItems.map((i) => [i.id, i.qty]), commentTrim });
    const key = body.idempotency_key && String(body.idempotency_key).trim()
      ? String(body.idempotency_key).trim()
      : `auto-eval:${targetId}:${user.id}:${crypto.createHash('sha256').update(contentForKey).digest('hex').slice(0, 16)}:${Math.floor(Date.now() / 10000)}`;

    const already = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
    if (already) {
      const current = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [already.user_id, already.month]);
      res.json({ ok: true, points: current ? current.points : null, evaluation_id: already.evaluation_id, duplicate: true });
      return;
    }

    await ensureCurrentMonthRowsForAllStaff(m);

    const reasonSummary = `Evaluación por checklist: ${resolvedItems.length} ítem(s) (positivos +${positivos}, negativos ${negativos})`;

    let result;
    try {
      result = await db.transaction(async (tx) => {
        const evalResult = await tx.run(
          'INSERT INTO ranking_evaluations (user_id, month, sucursal_id, created_by, comment, total) VALUES (?, ?, ?, ?, ?, ?)',
          [targetId, m, resolvedSucursalId, user.id, commentTrim, total]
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
          'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
          [total, new Date().toISOString(), targetId, m]
        );
        await tx.run(
          `INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, idempotency_key, evaluation_id, sucursal_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [targetId, m, total, reasonSummary, user.id, key, evaluationId, resolvedSucursalId]
        );
        const updated = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [targetId, m]);
        return { points: updated.points, evaluationId };
      });
    } catch (err) {
      if (key && /unique|duplicate/i.test(err.message || '')) {
        const existing = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
        if (existing) {
          const current = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [existing.user_id, existing.month]);
          res.json({ ok: true, points: current ? current.points : null, evaluation_id: existing.evaluation_id, duplicate: true });
          return;
        }
      }
      throw err;
    }
    res.json({ ok: true, points: result.points, evaluation_id: result.evaluationId, total });
  });

  router.get('/api/ranking/evaluations/:id', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) { res.json({ error: 'Evaluación inválida' }, 400); return; }
    const evaluation = await db.get(
      `SELECT e.*, u.name AS staff_name, c.name AS created_by_name, v.name AS voided_by_name, s.name AS sucursal_name
       FROM ranking_evaluations e
       JOIN users u ON u.id = e.user_id
       LEFT JOIN users c ON c.id = e.created_by
       LEFT JOIN users v ON v.id = e.voided_by
       LEFT JOIN sucursales s ON s.id = e.sucursal_id
       WHERE e.id = ?`,
      [id]
    );
    if (!evaluation) { res.json({ error: 'No se encontró esa evaluación' }, 404); return; }
    if (!(await isStaffInScope(user, evaluation.user_id))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const items = await db.all(
      `SELECT i.*, v.name AS voided_by_name FROM ranking_evaluation_items i
       LEFT JOIN users v ON v.id = i.voided_by
       WHERE i.evaluation_id = ? ORDER BY i.id`,
      [id]
    );
    res.json({ ...evaluation, items });
  });

  // -----------------------------------------------------------------
  // Ronda 19, punto 3: anular evaluación completa o un ítem puntual.
  // -----------------------------------------------------------------
  router.post('/api/ranking/evaluations/:id/void', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) { res.json({ error: 'Evaluación inválida' }, 400); return; }
    const { reason } = req.body || {};
    const reasonTrim = reason && reason.trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de la anulación' }, 400); return; }
    const evaluation = await db.get('SELECT * FROM ranking_evaluations WHERE id = ?', [id]);
    if (!evaluation) { res.json({ error: 'No se encontró esa evaluación' }, 404); return; }
    if (!(await isStaffInScope(user, evaluation.user_id))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    if (evaluation.voided_at) { res.json({ error: 'Esa evaluación ya estaba anulada' }, 400); return; }
    if (evaluation.month !== currentMonth()) { res.json({ error: 'Solo se pueden anular evaluaciones del mes en curso' }, 400); return; }
    if (!canVoidRankingRecord(user, evaluation.created_by)) {
      res.json({ error: 'Solo quien cargó esta evaluación, o Gerencia, puede anularla' }, 403);
      return;
    }

    const originalMovement = await db.get(
      'SELECT * FROM ranking_point_movements WHERE evaluation_id = ? AND voids_movement_id IS NULL ORDER BY id LIMIT 1',
      [id]
    );
    const nowIso = new Date().toISOString();
    // Se anula lo que QUEDE del total (evaluation.total ya refleja
    // cualquier corrección de ítems puntuales anulados antes que esta
    // anulación completa -- ver POST .../items/:itemId/void), no el
    // delta original del movimiento, para no restar dos veces lo mismo.
    const inverseDelta = -evaluation.total;
    const result = await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE ranking_evaluations SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?',
        [nowIso, user.id, reasonTrim, id]
      );
      await tx.run(
        'UPDATE ranking_evaluation_items SET voided_at = ?, voided_by = ?, void_reason = ? WHERE evaluation_id = ? AND voided_at IS NULL',
        [nowIso, user.id, 'Anulación de toda la evaluación', id]
      );
      if (originalMovement) {
        await tx.run(
          'UPDATE ranking_point_movements SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?',
          [nowIso, user.id, reasonTrim, originalMovement.id]
        );
      }
      await tx.run(
        `INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, voids_movement_id, evaluation_id, sucursal_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          evaluation.user_id, evaluation.month, inverseDelta, `Anulación de evaluación: ${reasonTrim}`,
          user.id, originalMovement ? originalMovement.id : null, id, evaluation.sucursal_id,
        ]
      );
      await tx.run(
        'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
        [inverseDelta, nowIso, evaluation.user_id, evaluation.month]
      );
      const updated = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [evaluation.user_id, evaluation.month]);
      return { points: updated ? updated.points : null };
    });
    res.json({ ok: true, points: result.points });
  });

  router.post('/api/ranking/evaluations/:id/items/:itemId/void', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const id = Number(req.params.id);
    const itemRowId = Number(req.params.itemId);
    if (!Number.isInteger(id) || !Number.isInteger(itemRowId)) { res.json({ error: 'Datos inválidos' }, 400); return; }
    const { reason } = req.body || {};
    const reasonTrim = reason && reason.trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de la anulación' }, 400); return; }
    const evaluation = await db.get('SELECT * FROM ranking_evaluations WHERE id = ?', [id]);
    if (!evaluation) { res.json({ error: 'No se encontró esa evaluación' }, 404); return; }
    if (!(await isStaffInScope(user, evaluation.user_id))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    if (evaluation.voided_at) { res.json({ error: 'Esa evaluación ya está anulada por completo' }, 400); return; }
    if (evaluation.month !== currentMonth()) { res.json({ error: 'Solo se pueden anular cargas del mes en curso' }, 400); return; }
    if (!canVoidRankingRecord(user, evaluation.created_by)) {
      res.json({ error: 'Solo quien cargó esta evaluación, o Gerencia, puede anular sus ítems' }, 403);
      return;
    }
    const item = await db.get('SELECT * FROM ranking_evaluation_items WHERE id = ? AND evaluation_id = ?', [itemRowId, id]);
    if (!item) { res.json({ error: 'No se encontró ese ítem' }, 404); return; }
    if (item.voided_at) { res.json({ error: 'Ese ítem ya estaba anulado' }, 400); return; }

    const nowIso = new Date().toISOString();
    const delta = -(item.points * item.qty);
    const result = await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE ranking_evaluation_items SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?',
        [nowIso, user.id, reasonTrim, item.id]
      );
      await tx.run('UPDATE ranking_evaluations SET total = total + ? WHERE id = ?', [delta, id]);
      await tx.run(
        `INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, evaluation_id, sucursal_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [evaluation.user_id, evaluation.month, delta, `Corrección de evaluación: se sacó "${item.item_text}" -- ${reasonTrim}`, user.id, id, evaluation.sucursal_id]
      );
      await tx.run(
        'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
        [delta, nowIso, evaluation.user_id, evaluation.month]
      );
      const updated = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [evaluation.user_id, evaluation.month]);
      return { points: updated ? updated.points : null };
    });
    res.json({ ok: true, points: result.points });
  });

  // Ronda 18, punto 2 (carga manual "Otro motivo" -- se conserva igual):
  // causa real del doble cargado, 3 capas de protección. Ver
  // INFORME_RONDA_18.md para el detalle completo; la única novedad de la
  // Ronda 19 es que ahora también se guarda sucursal_id.
  router.post('/api/ranking/movements', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const { user_id, month, delta, reason, idempotency_key, sucursal_id } = req.body || {};
    const targetId = Number(user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Elegí a quién sumarle o restarle puntos' }, 400); return; }
    const m = currentMonth();
    if (isValidMonth(month) && month !== m) {
      res.json({ error: 'Solo se pueden cargar movimientos del mes en curso' }, 400); return;
    }
    const d = Number(delta);
    if (!Number.isInteger(d) || d === 0) { res.json({ error: 'La cantidad de puntos a sumar o restar tiene que ser un número entero distinto de cero' }, 400); return; }
    const reasonTrim = reason && reason.trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de este cambio de puntos' }, 400); return; }
    if (!(await isStaffInScope(user, targetId))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }

    const staffOptions = await staffSucursalOptionsForActor(user, targetId);
    let resolvedSucursalId = null;
    if (staffOptions.length > 0) {
      if (sucursal_id !== undefined && sucursal_id !== null && sucursal_id !== '') {
        const n = Number(sucursal_id);
        if (Number.isInteger(n) && staffOptions.some((s) => s.id === n)) resolvedSucursalId = n;
      }
      if (resolvedSucursalId === null) resolvedSucursalId = staffOptions[0].id;
    }

    const key = idempotency_key && String(idempotency_key).trim()
      ? String(idempotency_key).trim()
      : `auto:${targetId}:${user.id}:${d}:${crypto.createHash('sha256').update(reasonTrim).digest('hex').slice(0, 16)}:${Math.floor(Date.now() / 10000)}`;

    const already = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
    if (already) {
      const current = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [already.user_id, already.month]);
      res.json({ ok: true, points: current ? current.points : null, duplicate: true });
      return;
    }

    await ensureCurrentMonthRowsForAllStaff(m);

    let newTotal;
    try {
      newTotal = await db.transaction(async (tx) => {
        const row = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [targetId, m]);
        if (!row) throw new Error(`No se encontró la fila de puntos de ${targetId} para ${m}`);
        await tx.run(
          'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
          [d, new Date().toISOString(), targetId, m]
        );
        await tx.run(
          'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, idempotency_key, sucursal_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [targetId, m, d, reasonTrim, user.id, key, resolvedSucursalId]
        );
        const updated = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [targetId, m]);
        return updated.points;
      });
    } catch (err) {
      if (key && /unique|duplicate/i.test(err.message || '')) {
        const already2 = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
        if (already2) {
          const current = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [already2.user_id, already2.month]);
          res.json({ ok: true, points: current ? current.points : null, duplicate: true });
          return;
        }
      }
      throw err;
    }
    res.json({ ok: true, points: newTotal });
  });

  // Ronda 18, punto 2 / Ronda 19, punto 3: anular un movimiento manual.
  // Cambio de comportamiento respecto de la Ronda 18 (documentado en el
  // informe): antes, cualquiera de RANKING_MANAGE_ROLES con acceso a la
  // persona podía anular CUALQUIER movimiento; ahora, Supervisor solo
  // puede anular lo que cargó ÉL MISMO -- Gerencia (Gerente de
  // Operaciones, Admin General, Directora de Operaciones) puede anular
  // cualquiera, igual que para las evaluaciones nuevas. Además, ahora
  // solo se puede anular dentro del mes en curso (antes no tenía esa
  // restricción explícita).
  router.post('/api/ranking/movements/:id/void', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const movementId = Number(req.params.id);
    if (!Number.isInteger(movementId)) { res.json({ error: 'Movimiento inválido' }, 400); return; }
    const { reason } = req.body || {};
    const reasonTrim = reason && reason.trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de la anulación' }, 400); return; }
    const original = await db.get('SELECT * FROM ranking_point_movements WHERE id = ?', [movementId]);
    if (!original) { res.json({ error: 'No se encontró ese movimiento' }, 404); return; }
    if (!(await isStaffInScope(user, original.user_id))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    if (original.voided_at) { res.json({ error: 'Ese movimiento ya estaba anulado' }, 400); return; }
    if (original.voids_movement_id) { res.json({ error: 'Ese movimiento ya es la anulación de otro -- no se puede volver a anular' }, 400); return; }
    if (original.evaluation_id) {
      res.json({ error: 'Este movimiento viene de una evaluación por checklist -- anulala desde el historial de esa evaluación' }, 400);
      return;
    }
    if (!canVoidRankingRecord(user, original.created_by)) {
      res.json({ error: 'Solo quien cargó este movimiento, o Gerencia, puede anularlo' }, 403);
      return;
    }
    if (original.month !== currentMonth()) { res.json({ error: 'Solo se pueden anular movimientos del mes en curso' }, 400); return; }

    const nowIso = new Date().toISOString();
    const result = await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE ranking_point_movements SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?',
        [nowIso, user.id, reasonTrim, original.id]
      );
      const inverseDelta = -original.delta;
      await tx.run(
        'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, voids_movement_id, sucursal_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [original.user_id, original.month, inverseDelta, `Anulación de "${original.reason || 'sin motivo'}": ${reasonTrim}`, user.id, original.id, original.sucursal_id]
      );
      await tx.run(
        'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
        [inverseDelta, nowIso, original.user_id, original.month]
      );
      const updated = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [original.user_id, original.month]);
      return { points: updated ? updated.points : null };
    });
    res.json({ ok: true, points: result.points });
  });

  router.get('/api/ranking/movements', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const targetId = Number(req.query && req.query.user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Falta indicar de quién' }, 400); return; }
    const month = isValidMonth(req.query && req.query.month) ? req.query.month : currentMonth();
    if (!(await isStaffInScope(user, targetId))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const movements = await db.all(
      `SELECT m.*, u.name AS created_by_name, v.name AS voided_by_name FROM ranking_point_movements m
       LEFT JOIN users u ON u.id = m.created_by
       LEFT JOIN users v ON v.id = m.voided_by
       WHERE m.user_id = ? AND m.month = ? ORDER BY m.created_at DESC, m.id DESC`,
      [targetId, month]
    );
    res.json(movements);
  });

  // -----------------------------------------------------------------
  // Ronda 19, punto 4: reportes + exportación a Excel.
  // -----------------------------------------------------------------
  router.get('/api/ranking/reportes', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const data = await buildRankingReportData(user, req.query || {});
    if (!data.ok) { sendErr(res, data); return; }
    res.json(data);
  });

  router.get('/api/ranking/reportes/export', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const data = await buildRankingReportData(user, req.query || {});
    if (!data.ok) { sendErr(res, data); return; }
    const sheets = [
      { name: 'Por staff', rows: [['Staff', 'Positivos', 'Negativos', 'Total'], ...data.porStaff.map((r) => [r.name, r.positivos, r.negativos, r.total])] },
      { name: 'Por item', rows: [['Item', 'Tipo', 'Categoria', 'Veces', 'Puntos totales'], ...data.porItem.map((r) => [r.item_text, r.item_type, r.category_name, r.veces, r.puntos_totales])] },
      { name: 'Por categoria', rows: [['Categoria', 'Positivos', 'Negativos'], ...data.porCategoria.map((r) => [r.category_name, r.positivos, r.negativos])] },
      { name: 'Por supervisor', rows: [['Supervisor', 'Evaluaciones cargadas'], ...data.porSupervisor.map((r) => [r.name || '(sin autor)', r.evaluaciones_cargadas])] },
    ];
    if (data.evolucionMensual.length) {
      sheets.push({ name: 'Evolucion mensual', rows: [['Mes', 'Puntos'], ...data.evolucionMensual.map((r) => [r.month, r.points])] });
    }
    const buf = buildXlsxBuffer(sheets);
    await audit.log(req, { action: 'data_export', targetType: 'ranking_reportes', detail: 'exportó el reporte de Ranking a Excel' });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="ranking-reportes-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
  });
}

module.exports = { register };
