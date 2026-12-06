const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');
const R = require('../controles_rules');
const { CATALOG_DEFS, ENUMS } = require('../controles_catalog');

// ---------------------------------------------------------------------
// Ronda 21, punto 2: Controles periódicos (dentro de Mantenimiento).
//
// Permisos (mismo esquema que Mantenimiento, ver roles.js):
//  - CONTROLES_VIEW_ROLES: ver y cargar registros. Gerente de Operaciones y
//    Supervisor (CONTROLES_SCOPED_ROLES) solo en SUS sucursales.
//  - CONTROLES_MANAGE_ROLES (Admin General, Directora, Gerente de
//    Mantenimiento): además editar, eliminar y administrar catálogos.
//  - Staff: sin acceso.
//
// Una tabla por control (no una por sucursal): la sucursal es un campo que
// se filtra. Todos los registros guardan creado/modificado por y cuándo.
// Borrado: definitivo con confirmación, igual que Mantenimiento.
// ---------------------------------------------------------------------

const PAGE_SIZE_DEFAULT = 25;

function isUniqueViolation(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23505' || /UNIQUE constraint failed/i.test(msg) || /duplicate key value/i.test(msg)));
}

class ValidationError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function fail(message, status) { throw new ValidationError(message, status); }

// Envuelve un handler: las ValidationError se devuelven como 400/403 con su
// mensaje; cualquier otro error sigue al manejador general (500).
function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof ValidationError) { res.json({ error: e.message }, e.status); return; }
      throw e;
    }
  };
}

function nowIso() { return new Date().toISOString(); }
function canManage(user) { return roles.CONTROLES_MANAGE_ROLES.includes(user.role); }

// null = todas las sucursales; array = solo esas.
async function scopeSucursalIds(user) {
  if (!roles.CONTROLES_SCOPED_ROLES.includes(user.role)) return null;
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [user.id]);
  return rows.map((r) => Number(r.sucursal_id));
}

async function listSucursales(user) {
  const scope = await scopeSucursalIds(user);
  const all = await db.all('SELECT id, name, display_order FROM sucursales WHERE is_system = 0 ORDER BY display_order, name');
  return scope === null ? all : all.filter((s) => scope.includes(Number(s.id)));
}

async function requireSucursal(user, sucursalId) {
  const id = Number(sucursalId);
  if (!id) fail('La sucursal es obligatoria');
  const suc = await db.get('SELECT id, name FROM sucursales WHERE id = ? AND is_system = 0', [id]);
  if (!suc) fail('Sucursal inválida');
  const scope = await scopeSucursalIds(user);
  if (scope !== null && !scope.includes(id)) fail('No podés cargar ni ver registros de esa sucursal', 403);
  return suc;
}

// Agrega "AND <col> IN (...)" para los roles acotados a sus sucursales.
async function applyScope(user, col, clauses, params) {
  const scope = await scopeSucursalIds(user);
  if (scope === null) return true;
  if (scope.length === 0) return false;
  clauses.push(`${col} IN (${scope.map(() => '?').join(',')})`);
  params.push(...scope);
  return true;
}

// ---------------------------------------------------------------------
// Catálogos
// ---------------------------------------------------------------------
async function catalogRows(catalog, { sucursalId = null, includeInactive = false } = {}) {
  const params = [catalog];
  let sql = 'SELECT id, catalog, value, scope_sucursal_id, active, sort_order FROM ctl_catalog_items WHERE catalog = ?';
  if (CATALOG_DEFS[catalog] && CATALOG_DEFS[catalog].perSucursal && sucursalId) {
    sql += ' AND scope_sucursal_id = ?';
    params.push(Number(sucursalId));
  }
  if (!includeInactive) sql += ' AND active = 1';
  sql += ' ORDER BY sort_order, value';
  return db.all(sql, params);
}

// Valida un valor contra su catálogo. Empata sin tildes/mayúsculas (devuelve
// el valor tal como está guardado). Un valor desactivado solo se acepta si
// es el que el registro YA tenía (para poder editar otros campos de un
// registro viejo sin que falle por un valor que ya no se ofrece).
async function resolveCatalog(catalog, value, { sucursalId = null, current = null, required = false, label }) {
  const v = R.textOrNull(value);
  if (!v) {
    if (required) fail(`${label} es obligatorio`);
    return null;
  }
  const rows = await catalogRows(catalog, { sucursalId, includeInactive: true });
  const match = rows.find((r) => R.key(r.value) === R.key(v));
  if (!match) fail(`${label}: "${v}" no está en la lista. Pedile a Gerencia de Mantenimiento que lo agregue al catálogo.`);
  if (!match.active && R.key(current) !== R.key(match.value)) fail(`${label}: "${match.value}" está desactivado en el catálogo`);
  return match.value;
}

function resolveEnum(enumName, value, { required = false, label }) {
  const v = R.textOrNull(value);
  if (!v) {
    if (required) fail(`${label} es obligatorio`);
    return null;
  }
  const opts = ENUMS[enumName];
  const match = opts.find((o) => R.key(o) === R.key(v));
  if (!match) fail(`${label} inválido`);
  return match;
}

function resolveDate(value, { required = false, label }) {
  if (R.emptyish(value)) {
    if (required) fail(`${label} es obligatoria`);
    return null;
  }
  const d = R.isoDate(value);
  if (!d) fail(`${label} no es una fecha válida`);
  return d;
}

function resolveMonth(value, { label }) {
  if (R.emptyish(value)) return null;
  const d = R.monthDate(value);
  if (!d) fail(`${label} no es un mes/año válido (MM/AAAA)`);
  return d;
}

function resolveNumber(value, { label, integer = false, min = 0 }) {
  if (R.emptyish(value)) return null;
  const n = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n)) fail(`${label} debe ser un número`);
  if (integer && !Number.isInteger(n)) fail(`${label} debe ser un número entero`);
  if (n < min) fail(`${label} no puede ser negativo`);
  return n;
}

function parseFlags(row) {
  if (!row) return row;
  if (row.import_flags) {
    try { row.import_flags = JSON.parse(row.import_flags); } catch { row.import_flags = [String(row.import_flags)]; }
  } else {
    row.import_flags = [];
  }
  return row;
}

function paginate(list, query) {
  const pageSize = Math.min(Math.max(Number(query.page_size) || PAGE_SIZE_DEFAULT, 5), 500);
  const page = Math.max(Number(query.page) || 1, 1);
  return { rows: list.slice((page - 1) * pageSize, page * pageSize), total: list.length, page, page_size: pageSize };
}

// Idempotencia contra doble clic: si el token ya creó un registro, se
// devuelve ese en vez de crear otro.
async function findByToken(table, token) {
  if (!token) return null;
  return db.get(`SELECT id FROM ${table} WHERE request_token = ?`, [token]);
}

// =====================================================================
// MATAFUEGOS
// =====================================================================
const MF_SELECT = `
  SELECT c.*, e.numero, e.tipo, e.capacidad, e.unidad, e.capacidad_original, e.fecha_fabricacion, s.name AS sucursal_name,
         cu.name AS created_by_name, uu.name AS updated_by_name
  FROM ctl_extinguisher_checks c
  JOIN ctl_extinguishers e ON e.id = c.extinguisher_id
  JOIN sucursales s ON s.id = c.sucursal_id
  LEFT JOIN users cu ON cu.id = c.created_by
  LEFT JOIN users uu ON uu.id = c.updated_by`;
const MF_ORDER = 'ORDER BY (c.fecha_control IS NULL), c.fecha_control DESC, s.display_order, e.numero, c.id';

function decorateMf(row, today) {
  parseFlags(row);
  row.estado_carga = R.expiryStatus(row.venc_carga, today);
  row.estado_ph = R.expiryStatus(row.venc_prueba_hidr, today);
  // Ronda 23, punto 3.1: vencimiento por antigüedad desde la fabricación
  // (calculado, nunca guardado ni estimado: sin fecha o sin tipo con vida
  // útil definida queda vacío).
  row.venc_fabricacion = R.fabricationExpiry(row.fecha_fabricacion, row.tipo);
  row.estado_fabricacion = row.venc_fabricacion ? R.expiryStatus(row.venc_fabricacion, today) : null;
  return row;
}

async function queryMatafuegos(user, q = {}) {
  const clauses = [];
  const params = [];
  if (!(await applyScope(user, 'c.sucursal_id', clauses, params))) return [];
  if (q.sucursal_id) { clauses.push('c.sucursal_id = ?'); params.push(Number(q.sucursal_id)); }
  if (q.from) { clauses.push('c.fecha_control >= ?'); params.push(q.from); }
  if (q.to) { clauses.push('c.fecha_control <= ?'); params.push(q.to); }
  if (q.fecha) { clauses.push('c.fecha_control = ?'); params.push(q.fecha); }
  if (q.zona) { clauses.push('c.zona = ?'); params.push(q.zona); }
  if (q.tipo) { clauses.push('e.tipo = ?'); params.push(q.tipo); }
  if (q.situacion) { clauses.push('c.situacion = ?'); params.push(q.situacion); }
  if (q.numero) { clauses.push('UPPER(e.numero) LIKE ?'); params.push(`%${String(q.numero).trim().toUpperCase()}%`); }
  if (q.extinguisher_id) { clauses.push('c.extinguisher_id = ?'); params.push(Number(q.extinguisher_id)); }
  // Ronda 22, punto 5.6: filtro por fecha de fabricación (mes/año).
  if (q.fab_from && R.monthDate(q.fab_from)) { clauses.push('e.fecha_fabricacion >= ?'); params.push(R.monthDate(q.fab_from)); }
  if (q.fab_to && R.monthDate(q.fab_to)) { clauses.push('e.fecha_fabricacion <= ?'); params.push(R.monthDate(q.fab_to)); }
  if (q.sin_fabricacion === '1') clauses.push('e.fecha_fabricacion IS NULL');
  if (q.presion) { clauses.push('c.estado_presion = ?'); params.push(q.presion); }
  if (q.con_marcas === '1') clauses.push("c.import_flags IS NOT NULL AND c.import_flags != '[]'");
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const today = R.todayAR();
  let rows = (await db.all(`${MF_SELECT} ${where} ${MF_ORDER}`, params)).map((r) => decorateMf(r, today));
  if (q.estado_carga) rows = rows.filter((r) => r.estado_carga === q.estado_carga);
  if (q.estado_ph) rows = rows.filter((r) => r.estado_ph === q.estado_ph);
  if (q.estado_fabricacion) rows = rows.filter((r) => r.estado_fabricacion === q.estado_fabricacion);
  return rows;
}

// Lee y valida los campos de un control de matafuego (de un formulario o
// de una fila de "ronda"). `current` = registro existente al editar.
async function readMfPayload(body, sucursalId, current = null) {
  const numero = R.textOrNull(body.numero);
  if (!numero) fail('El número de matafuego es obligatorio');
  const situacion = resolveEnum('mf_situacion', body.situacion, { label: 'Situación' });
  const fecha_control = resolveDate(body.fecha_control, { label: 'La fecha de control', required: situacion !== 'FALTANTE' });
  const capacidad = resolveNumber(body.capacidad, { label: 'Capacidad' });
  const unidad = resolveEnum('mf_unidad', body.unidad, { label: 'Unidad' });
  if (capacidad !== null && !unidad) fail('Indicá la unidad de la capacidad (KG o LTS)');
  return {
    numero,
    tipo: await resolveCatalog('mf_tipo', body.tipo, { current: current && current.tipo, label: 'Tipo de matafuego' }),
    capacidad,
    unidad: capacidad === null ? null : unidad,
    fecha_control,
    zona: await resolveCatalog('mf_zona', body.zona, { current: current && current.zona, label: 'Zona' }),
    descripcion: R.textOrNull(body.descripcion),
    fecha_prueba_hidr: resolveMonth(body.fecha_prueba_hidr, { label: 'Fecha de prueba hidráulica' }),
    venc_prueba_hidr: resolveMonth(body.venc_prueba_hidr, { label: 'Vencimiento de prueba hidráulica' }),
    fecha_ultima_carga: resolveMonth(body.fecha_ultima_carga, { label: 'Fecha de última carga' }),
    venc_carga: resolveMonth(body.venc_carga, { label: 'Vencimiento de carga' }),
    situacion,
    estado_presion: resolveEnum('mf_presion', body.estado_presion, { label: 'Estado de presión' }),
    observaciones: R.textOrNull(body.observaciones),
    // Ronda 22, punto 5.6: dato del EQUIPO (no del control). Mes/año, igual
    // que el resto de las fechas de matafuegos. Vacío = no se modifica.
    fecha_fabricacion: resolveMonth(body.fecha_fabricacion, { label: 'Fecha de fabricación' }),
  };
}

// Ronda 22, punto 5.5: un mismo matafuego (número) no se puede controlar
// dos veces en la misma fecha y sucursal. Se valida contra lo YA guardado
// (además de dentro de una misma carga). `excludeCheckId` = el registro que
// se está editando. Devuelve los números repetidos.
async function findSavedDuplicates(q, sucursalId, fecha, numeros, excludeCheckId = null) {
  if (!fecha || numeros.length === 0) return [];
  const params = [sucursalId, fecha, ...numeros];
  let sql = `SELECT DISTINCT e.numero FROM ctl_extinguisher_checks c JOIN ctl_extinguishers e ON e.id = c.extinguisher_id
             WHERE c.sucursal_id = ? AND c.fecha_control = ? AND e.numero IN (${numeros.map(() => '?').join(',')})`;
  if (excludeCheckId) { sql += ' AND c.id != ?'; params.push(excludeCheckId); }
  return (await q.all(sql, params)).map((r) => r.numero);
}
function duplicateMessage(nums, sucName, fecha) {
  const [y, m, d] = String(fecha).split('-');
  const f = d ? `${d}/${m}/${y}` : fecha;
  return nums.length === 1
    ? `El matafuego N° ${nums[0]} ya fue registrado para ${sucName} el ${f}.`
    : `Los matafuegos N° ${nums.join(', ')} ya fueron registrados para ${sucName} el ${f}.`;
}

// Busca el matafuego por (sucursal, número) o lo crea. Tipo/capacidad del
// equipo se actualizan solo si el control trae un valor.
async function upsertExtinguisher(q, sucursalId, p, userId) {
  const existing = await q.get('SELECT * FROM ctl_extinguishers WHERE sucursal_id = ? AND numero = ?', [sucursalId, p.numero]);
  if (existing) {
    const fields = [];
    const params = [];
    if (p.tipo && p.tipo !== existing.tipo) { fields.push('tipo = ?'); params.push(p.tipo); }
    if (p.capacidad !== null && (p.capacidad !== Number(existing.capacidad) || p.unidad !== existing.unidad)) {
      fields.push('capacidad = ?', 'unidad = ?'); params.push(p.capacidad, p.unidad);
    }
    if (p.fecha_fabricacion && p.fecha_fabricacion !== existing.fecha_fabricacion) {
      fields.push('fecha_fabricacion = ?'); params.push(p.fecha_fabricacion);
    }
    if (fields.length) {
      fields.push('updated_by = ?', 'updated_at = ?');
      params.push(userId, nowIso(), existing.id);
      await q.run(`UPDATE ctl_extinguishers SET ${fields.join(', ')} WHERE id = ?`, params);
    }
    return existing.id;
  }
  const r = await q.run(
    'INSERT INTO ctl_extinguishers (sucursal_id, numero, tipo, capacidad, unidad, fecha_fabricacion, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [sucursalId, p.numero, p.tipo, p.capacidad, p.unidad, p.fecha_fabricacion || null, userId]
  );
  return r.lastInsertRowid;
}

async function insertMfCheck(q, sucursalId, p, userId, token) {
  const extId = await upsertExtinguisher(q, sucursalId, p, userId);
  const r = await q.run(
    `INSERT INTO ctl_extinguisher_checks
       (extinguisher_id, sucursal_id, fecha_control, zona, descripcion, fecha_prueba_hidr, venc_prueba_hidr,
        fecha_ultima_carga, venc_carga, situacion, estado_presion, observaciones, created_by, request_token)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [extId, sucursalId, p.fecha_control, p.zona, p.descripcion, p.fecha_prueba_hidr, p.venc_prueba_hidr,
      p.fecha_ultima_carga, p.venc_carga, p.situacion, p.estado_presion, p.observaciones, userId, token || null]
  );
  return r.lastInsertRowid;
}

// =====================================================================
// HANDYS
// =====================================================================
// Último movimiento de cada ítem = estado y destino actuales.
const HD_LAST_MOV = `(SELECT m2.id FROM ctl_handy_movements m2 WHERE m2.item_id = i.id
                      ORDER BY (m2.fecha IS NULL), m2.fecha DESC, m2.id DESC LIMIT 1)`;

async function movementResponsables(movementIds) {
  if (movementIds.length === 0) return new Map();
  const rows = await db.all(
    `SELECT mu.movement_id, u.id, u.name FROM ctl_handy_movement_users mu JOIN users u ON u.id = mu.user_id
     WHERE mu.movement_id IN (${movementIds.map(() => '?').join(',')}) ORDER BY u.name`,
    movementIds
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.movement_id)) map.set(r.movement_id, []);
    map.get(r.movement_id).push({ id: r.id, name: r.name });
  }
  return map;
}

function decorateHandyMovement(m, respMap) {
  parseFlags(m);
  try { m.accesorios = m.accesorios ? JSON.parse(m.accesorios) : []; } catch { m.accesorios = []; }
  m.responsables = respMap.get(m.id) || [];
  m.responsables_label = [...m.responsables.map((u) => u.name), m.responsables_texto].filter(Boolean).join(', ');
  return m;
}

async function queryHandyItems(user, q = {}) {
  const clauses = [];
  const params = [];
  if (!(await applyScope(user, 'm.sucursal_id', clauses, params))) return [];
  if (q.destino) { clauses.push('m.destino = ?'); params.push(q.destino); }
  if (q.sucursal_id) { clauses.push('m.sucursal_id = ?'); params.push(Number(q.sucursal_id)); }
  if (q.tipo) { clauses.push('i.tipo = ?'); params.push(q.tipo); }
  if (q.estado) { clauses.push('m.estado = ?'); params.push(q.estado); }
  if (q.codigo) { clauses.push('UPPER(i.codigo) LIKE ?'); params.push(`%${String(q.codigo).trim().toUpperCase()}%`); }
  if (q.responsable_id) {
    clauses.push('m.id IN (SELECT movement_id FROM ctl_handy_movement_users WHERE user_id = ?)');
    params.push(Number(q.responsable_id));
  }
  const where = clauses.length ? `AND ${clauses.join(' AND ')}` : '';
  const rows = await db.all(
    `SELECT i.id AS item_id, i.codigo, i.tipo, i.marca_modelo, i.codigo_ilegible,
            m.id, m.tipo_movimiento, m.fecha, m.destino, m.sucursal_id, m.responsables_texto, m.estado, m.accesorios,
            m.observaciones, m.import_flags
     FROM ctl_handy_items i
     LEFT JOIN ctl_handy_movements m ON m.id = ${HD_LAST_MOV}
     WHERE 1 = 1 ${where}
     ORDER BY m.destino, i.codigo`,
    params
  );
  const respMap = await movementResponsables(rows.filter((r) => r.id).map((r) => r.id));
  return rows.map((r) => decorateHandyMovement(r, respMap));
}

async function queryHandyMovements(user, q = {}) {
  const clauses = [];
  const params = [];
  if (!(await applyScope(user, 'm.sucursal_id', clauses, params))) return [];
  if (q.destino) { clauses.push('m.destino = ?'); params.push(q.destino); }
  if (q.sucursal_id) { clauses.push('m.sucursal_id = ?'); params.push(Number(q.sucursal_id)); }
  if (q.tipo) { clauses.push('i.tipo = ?'); params.push(q.tipo); }
  if (q.estado) { clauses.push('m.estado = ?'); params.push(q.estado); }
  if (q.tipo_movimiento) { clauses.push('m.tipo_movimiento = ?'); params.push(q.tipo_movimiento); }
  if (q.from) { clauses.push('m.fecha >= ?'); params.push(q.from); }
  if (q.to) { clauses.push('m.fecha <= ?'); params.push(q.to); }
  if (q.codigo) { clauses.push('UPPER(i.codigo) LIKE ?'); params.push(`%${String(q.codigo).trim().toUpperCase()}%`); }
  if (q.item_id) { clauses.push('m.item_id = ?'); params.push(Number(q.item_id)); }
  if (q.responsable_id) {
    clauses.push('m.id IN (SELECT movement_id FROM ctl_handy_movement_users WHERE user_id = ?)');
    params.push(Number(q.responsable_id));
  }
  if (q.responsable) { clauses.push('UPPER(COALESCE(m.responsables_texto, \'\')) LIKE ?'); params.push(`%${String(q.responsable).trim().toUpperCase()}%`); }
  if (q.con_marcas === '1') clauses.push("m.import_flags IS NOT NULL AND m.import_flags != '[]'");
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.all(
    `SELECT m.*, i.codigo, i.tipo, i.marca_modelo, i.codigo_ilegible, cu.name AS created_by_name, uu.name AS updated_by_name
     FROM ctl_handy_movements m
     JOIN ctl_handy_items i ON i.id = m.item_id
     LEFT JOIN users cu ON cu.id = m.created_by
     LEFT JOIN users uu ON uu.id = m.updated_by
     ${where}
     ORDER BY (m.fecha IS NULL), m.fecha DESC, m.id DESC`,
    params
  );
  const respMap = await movementResponsables(rows.map((r) => r.id));
  return rows.map((r) => decorateHandyMovement(r, respMap));
}

// Destino -> sucursal_id (si el destino es una sucursal; GERENCIA y
// ADMINISTRACIÓN no tienen sucursal).
async function sucursalForDestino(destino) {
  const sucs = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  const found = sucs.find((s) => R.key(s.name) === R.key(destino));
  return found ? Number(found.id) : null;
}

async function readHandyPayload(user, body, current = null) {
  const codigo = R.textOrNull(body.codigo);
  if (!codigo) fail('El código interno es obligatorio');
  const tipo_movimiento = resolveEnum('hd_tipo_movimiento', body.tipo_movimiento, { required: true, label: 'El tipo de movimiento' });
  const fecha = resolveDate(body.fecha, { required: true, label: 'La fecha' });
  const destino = await resolveCatalog('hd_destino', body.destino, { required: true, current: current && current.destino, label: 'El destino' });
  const sucursal_id = await sucursalForDestino(destino);
  const scope = await scopeSucursalIds(user);
  if (scope !== null && !(sucursal_id && scope.includes(sucursal_id))) fail('Solo podés registrar movimientos de tus sucursales', 403);
  const estado = resolveEnum('hd_estado', body.estado, { label: 'Estado' });
  const accesoriosIn = Array.isArray(body.accesorios) ? body.accesorios : [];
  const accesorios = [];
  for (const a of accesoriosIn) {
    const v = await resolveCatalog('hd_accesorio', a, { label: 'Accesorio', current: (current && current.accesorios || []).find((x) => R.key(x) === R.key(a)) });
    if (v && !accesorios.includes(v)) accesorios.push(v);
  }
  const ids = [...new Set((Array.isArray(body.responsable_ids) ? body.responsable_ids : []).map(Number).filter(Boolean))];
  if (ids.length) {
    const found = await db.all(`SELECT id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    if (found.length !== ids.length) fail('Alguno de los responsables elegidos no existe');
  }
  const tipoIn = resolveEnum('hd_tipo_item', body.tipo, { label: 'Tipo de ítem' });
  return {
    codigo,
    tipo: tipoIn || R.handyTypeFromCode(codigo),
    marca_modelo: await resolveCatalog('hd_marca', body.marca_modelo, { current: current && current.marca_modelo, label: 'Marca / modelo' }),
    tipo_movimiento,
    fecha,
    destino,
    sucursal_id,
    estado,
    accesorios,
    responsable_ids: ids,
    responsables_texto: R.textOrNull(body.responsables_texto),
    observaciones: R.textOrNull(body.observaciones),
  };
}

async function upsertHandyItem(q, p, userId) {
  const existing = await q.get('SELECT * FROM ctl_handy_items WHERE codigo = ?', [p.codigo]);
  if (existing) {
    const fields = [];
    const params = [];
    if (p.tipo && p.tipo !== existing.tipo) { fields.push('tipo = ?'); params.push(p.tipo); }
    if (p.marca_modelo && p.marca_modelo !== existing.marca_modelo) { fields.push('marca_modelo = ?'); params.push(p.marca_modelo); }
    if (fields.length) { params.push(existing.id); await q.run(`UPDATE ctl_handy_items SET ${fields.join(', ')} WHERE id = ?`, params); }
    return existing.id;
  }
  const r = await q.run(
    'INSERT INTO ctl_handy_items (codigo, tipo, marca_modelo, created_by) VALUES (?, ?, ?, ?)',
    [p.codigo, p.tipo, p.marca_modelo, userId]
  );
  return r.lastInsertRowid;
}

async function setMovementUsers(q, movementId, ids) {
  await q.run('DELETE FROM ctl_handy_movement_users WHERE movement_id = ?', [movementId]);
  for (const uid of ids) {
    await q.run('INSERT INTO ctl_handy_movement_users (movement_id, user_id) VALUES (?, ?)', [movementId, uid]);
  }
}

// =====================================================================
// MAQUINARIAS
// =====================================================================
async function queryMaquinarias(user, q = {}) {
  const clauses = [];
  const params = [];
  if (!(await applyScope(user, 'x.sucursal_id', clauses, params))) return [];
  if (q.sucursal_id) { clauses.push('x.sucursal_id = ?'); params.push(Number(q.sucursal_id)); }
  if (q.from) { clauses.push('x.fecha >= ?'); params.push(q.from); }
  if (q.to) { clauses.push('x.fecha <= ?'); params.push(q.to); }
  if (q.maquina) { clauses.push('x.maquina = ?'); params.push(q.maquina); }
  if (q.motivo) { clauses.push('x.motivo = ?'); params.push(q.motivo); }
  if (q.estado) { clauses.push('x.estado = ?'); params.push(q.estado); }
  if (q.tercerizado === 'si') clauses.push("x.realizado_por = 'TERCERIZADO'");
  if (q.tercerizado === 'no') clauses.push("(x.realizado_por IS NULL OR x.realizado_por != 'TERCERIZADO')");
  if (q.q) { clauses.push('UPPER(COALESCE(x.descripcion, \'\')) LIKE ?'); params.push(`%${String(q.q).trim().toUpperCase()}%`); }
  if (q.con_marcas === '1') clauses.push("x.import_flags IS NOT NULL AND x.import_flags != '[]'");
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.all(
    `SELECT x.*, s.name AS sucursal_name, cu.name AS created_by_name, uu.name AS updated_by_name
     FROM ctl_machine_interventions x
     JOIN sucursales s ON s.id = x.sucursal_id
     LEFT JOIN users cu ON cu.id = x.created_by
     LEFT JOIN users uu ON uu.id = x.updated_by
     ${where}
     ORDER BY (x.fecha IS NULL), x.fecha DESC, x.id DESC`,
    params
  );
  return rows.map(parseFlags);
}

async function readMaquinariaPayload(body, current = null) {
  const realizado_por = resolveEnum('mq_realizado_por', body.realizado_por, { label: 'Realizado por' });
  const tercerizado = realizado_por === 'TERCERIZADO';
  const descripcion = R.textOrNull(body.descripcion);
  if (!descripcion) fail('La descripción es obligatoria');
  if (descripcion.length > 2000) fail('La descripción es demasiado larga (máximo 2000 caracteres)');
  return {
    fecha: resolveDate(body.fecha, { required: true, label: 'La fecha' }),
    maquina: await resolveCatalog('mq_maquina', body.maquina, { required: true, current: current && current.maquina, label: 'La máquina' }),
    motivo: resolveEnum('mq_motivo', body.motivo, { required: true, label: 'El motivo' }),
    descripcion,
    identificacion_equipo: R.textOrNull(body.identificacion_equipo),
    realizado_por,
    tecnico_proveedor: R.textOrNull(body.tecnico_proveedor),
    // Costo y facturación solo tienen sentido si fue tercerizado.
    costo: tercerizado ? resolveNumber(body.costo, { label: 'El costo' }) : null,
    datos_facturacion: tercerizado ? R.textOrNull(body.datos_facturacion) : null,
    estado: resolveEnum('mq_estado', body.estado, { label: 'Estado' }),
  };
}

// =====================================================================
// LUCES DE EMERGENCIA
// =====================================================================
const LIGHT_STATE_FIELDS = {
  autonomo: ['estado_placa', 'estado_fusibles'],
  central: ['estado_fuente', 'estado_reles'],
};
const ALL_LIGHT_STATE_FIELDS = ['estado_bateria', 'estado_luces', 'estado_placa', 'estado_fusibles', 'estado_fuente', 'estado_reles'];

async function lucesConfig() {
  const rows = await db.all('SELECT sucursal_id, luces_sistema FROM ctl_sucursal_config');
  const map = {};
  for (const r of rows) map[r.sucursal_id] = r.luces_sistema;
  return map;
}

function lightHasFailure(r) {
  return ALL_LIGHT_STATE_FIELDS.some((f) => r[f] === 'NO FUNCIONA') || Number(r.cantidad_falla) > 0;
}

async function queryLuces(user, q = {}) {
  const clauses = [];
  const params = [];
  if (!(await applyScope(user, 'x.sucursal_id', clauses, params))) return [];
  if (q.sucursal_id) { clauses.push('x.sucursal_id = ?'); params.push(Number(q.sucursal_id)); }
  if (q.fecha) { clauses.push('x.fecha_control = ?'); params.push(q.fecha); }
  if (q.from) { clauses.push('x.fecha_control >= ?'); params.push(q.from); }
  if (q.to) { clauses.push('x.fecha_control <= ?'); params.push(q.to); }
  if (q.zona) { clauses.push('x.zona = ?'); params.push(q.zona); }
  if (q.sala) { clauses.push('x.sala = ?'); params.push(q.sala); }
  if (q.tipo_equipo) { clauses.push('x.tipo_equipo = ?'); params.push(q.tipo_equipo); }
  if (q.con_marcas === '1') clauses.push("x.import_flags IS NOT NULL AND x.import_flags != '[]'");
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  let rows = (await db.all(
    `SELECT x.*, s.name AS sucursal_name, cu.name AS created_by_name, uu.name AS updated_by_name
     FROM ctl_emergency_light_checks x
     JOIN sucursales s ON s.id = x.sucursal_id
     LEFT JOIN users cu ON cu.id = x.created_by
     LEFT JOIN users uu ON uu.id = x.updated_by
     ${where}
     ORDER BY (x.fecha_control IS NULL), x.fecha_control DESC, s.display_order, x.zona, x.sala, x.tipo_equipo, x.id`,
    params
  )).map(parseFlags);
  for (const r of rows) r.con_falla = lightHasFailure(r);
  if (q.solo_fallas === '1') rows = rows.filter((r) => r.con_falla);
  return rows;
}

async function readLucesPayload(body, sucursalId, sistema, current = null) {
  const cantidad = resolveNumber(body.cantidad, { label: 'La cantidad', integer: true });
  const cantidad_falla = resolveNumber(body.cantidad_falla, { label: 'La cantidad con falla', integer: true });
  if (cantidad !== null && cantidad_falla !== null && cantidad_falla > cantidad) fail('La cantidad con falla no puede ser mayor que la cantidad');
  const p = {
    fecha_control: resolveDate(body.fecha_control, { required: true, label: 'La fecha de control' }),
    zona: await resolveCatalog('le_zona', body.zona, { required: true, current: current && current.zona, label: 'La zona' }),
    sala: await resolveCatalog('le_sala', body.sala, { sucursalId, current: current && current.sala, label: 'La sala' }),
    tipo_equipo: await resolveCatalog('le_tipo_equipo', body.tipo_equipo, { required: true, current: current && current.tipo_equipo, label: 'El tipo de equipo' }),
    cantidad,
    cantidad_falla,
    estado_bateria: resolveEnum('le_estado', body.estado_bateria, { label: 'Estado de batería' }),
    estado_luces: resolveEnum('le_estado', body.estado_luces, { label: 'Estado de luces' }),
    observaciones: R.textOrNull(body.observaciones),
  };
  // Solo se cargan los dos estados que corresponden al sistema de esa
  // sucursal (placa/fusibles o fuente/relés). Los otros dos, al editar un
  // registro viejo, conservan lo que ya tenían (no se pisan ni se mezclan).
  const applicable = LIGHT_STATE_FIELDS[sistema] || [];
  const labels = { estado_placa: 'Estado de placa', estado_fusibles: 'Estado de fusibles', estado_fuente: 'Estado de fuente', estado_reles: 'Estado de relés' };
  for (const f of ['estado_placa', 'estado_fusibles', 'estado_fuente', 'estado_reles']) {
    p[f] = applicable.includes(f) ? resolveEnum('le_estado', body[f], { label: labels[f] }) : (current ? current[f] : null);
  }
  return p;
}

const LUCES_COLS = ['fecha_control', 'zona', 'sala', 'tipo_equipo', 'cantidad', 'cantidad_falla', 'estado_bateria', 'estado_luces',
  'estado_placa', 'estado_fusibles', 'estado_fuente', 'estado_reles', 'observaciones'];
async function insertLuz(q, sucursalId, p, userId, token) {
  const r = await q.run(
    `INSERT INTO ctl_emergency_light_checks (sucursal_id, ${LUCES_COLS.join(', ')}, created_by, request_token)
     VALUES (?, ${LUCES_COLS.map(() => '?').join(', ')}, ?, ?)`,
    [sucursalId, ...LUCES_COLS.map((c) => p[c]), userId, token || null]
  );
  return r.lastInsertRowid;
}

// =====================================================================
// Rutas
// =====================================================================
function register(router) {
  const VIEW = roles.CONTROLES_VIEW_ROLES;
  const MANAGE = roles.CONTROLES_MANAGE_ROLES;
  // Correcciones 2026-12, punto 2: cargar registros nuevos (los 6 POST de
  // carga). Es VIEW sin Supervisor, que queda solo con consulta.
  const CREATE = roles.CONTROLES_CREATE_ROLES;

  // Datos para armar pantallas y formularios.
  router.get('/api/controles/meta', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    const manage = canManage(user);
    const catalogs = {};
    for (const catalog of Object.keys(CATALOG_DEFS)) {
      catalogs[catalog] = await catalogRows(catalog, { includeInactive: manage });
    }
    const users = await db.all('SELECT id, name, active FROM users ORDER BY name');
    res.json({
      can_manage: manage,
      sucursales: await listSucursales(user),
      catalogs,
      catalog_defs: CATALOG_DEFS,
      enums: ENUMS,
      luces_config: await lucesConfig(),
      users: users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name })),
      today: R.todayAR(),
      expiry_window_days: R.EXPIRY_WINDOW_DAYS,
    });
  }));

  // ---------------- Catálogos (solo gestión) ----------------
  router.post('/api/controles/catalog', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const { catalog, value, scope_sucursal_id } = req.body || {};
    const def = CATALOG_DEFS[catalog];
    if (!def) fail('Catálogo inválido');
    const v = R.textOrNull(value);
    if (!v) fail('Escribí el valor a agregar');
    if (v.length > 120) fail('El valor es demasiado largo');
    let scope = 0;
    if (def.perSucursal) {
      scope = Number(scope_sucursal_id);
      if (!scope) fail('Elegí la sucursal');
      await requireSucursal(user, scope);
    }
    const existing = (await catalogRows(catalog, { sucursalId: scope || null, includeInactive: true }))
      .find((r) => R.key(r.value) === R.key(v) && Number(r.scope_sucursal_id) === scope);
    if (existing) {
      if (!existing.active) {
        await db.run('UPDATE ctl_catalog_items SET active = 1 WHERE id = ?', [existing.id]);
        res.json({ id: existing.id, reactivated: true }); return;
      }
      fail(`"${existing.value}" ya está en la lista`);
    }
    const maxRow = await db.get('SELECT MAX(sort_order) AS m FROM ctl_catalog_items WHERE catalog = ? AND scope_sucursal_id = ?', [catalog, scope]);
    const r = await db.run(
      'INSERT INTO ctl_catalog_items (catalog, value, scope_sucursal_id, sort_order, created_by) VALUES (?, ?, ?, ?, ?)',
      [catalog, v, scope, (Number(maxRow && maxRow.m) || 0) + 1, user.id]
    );
    res.json({ id: r.lastInsertRowid });
  }));

  // Activar / desactivar. Nunca se borra un valor de catálogo: los
  // registros que ya lo usan lo siguen mostrando tal cual.
  router.patch('/api/controles/catalog/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const item = await db.get('SELECT * FROM ctl_catalog_items WHERE id = ?', [req.params.id]);
    if (!item) fail('Valor no encontrado', 404);
    const { active } = req.body || {};
    if (active === undefined) fail('Nada para cambiar');
    await db.run('UPDATE ctl_catalog_items SET active = ? WHERE id = ?', [active ? 1 : 0, item.id]);
    res.json({ ok: true });
  }));

  router.patch('/api/controles/luces-config/:sucursalId', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const suc = await requireSucursal(user, req.params.sucursalId);
    const sistema = (req.body || {}).luces_sistema;
    if (!ENUMS.le_sistema.includes(sistema)) fail('Sistema inválido');
    const existing = await db.get('SELECT 1 FROM ctl_sucursal_config WHERE sucursal_id = ?', [suc.id]);
    if (existing) {
      await db.run('UPDATE ctl_sucursal_config SET luces_sistema = ?, updated_by = ?, updated_at = ? WHERE sucursal_id = ?', [sistema, user.id, nowIso(), suc.id]);
    } else {
      await db.run('INSERT INTO ctl_sucursal_config (sucursal_id, luces_sistema, updated_by, updated_at) VALUES (?, ?, ?, ?)', [suc.id, sistema, user.id, nowIso()]);
    }
    res.json({ ok: true });
  }));

  // ---------------- Matafuegos ----------------
  router.get('/api/controles/matafuegos', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    res.json(paginate(await queryMatafuegos(user, req.query), req.query));
  }));

  // Último control de una sucursal, para precargar un "Nuevo control de
  // sucursal". No crea nada: solo devuelve la lista para editar.
  router.get('/api/controles/matafuegos/ronda-base', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    const suc = await requireSucursal(user, req.query.sucursal_id);
    const last = await db.get('SELECT MAX(fecha_control) AS f FROM ctl_extinguisher_checks WHERE sucursal_id = ?', [suc.id]);
    if (!last || !last.f) { res.json({ fecha_base: null, rows: [] }); return; }
    const rows = await queryMatafuegos(user, { sucursal_id: suc.id, fecha: last.f });
    res.json({ fecha_base: last.f, rows });
  }));

  router.get('/api/controles/matafuegos/:id', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    const row = await db.get(`${MF_SELECT} WHERE c.id = ?`, [req.params.id]);
    if (!row) fail('Registro no encontrado', 404);
    await requireSucursal(user, row.sucursal_id);
    const today = R.todayAR();
    decorateMf(row, today);
    row.historial = await queryMatafuegos(user, { extinguisher_id: row.extinguisher_id });
    res.json(row);
  }));

  router.post('/api/controles/matafuegos', handle(async (req, res) => {
    const user = requireRole(req, res, CREATE);
    if (!user) return;
    const body = req.body || {};
    const suc = await requireSucursal(user, body.sucursal_id);
    const p = await readMfPayload(body, suc.id);
    const existing = await findByToken('ctl_extinguisher_checks', body.request_token);
    if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
    const dups = await findSavedDuplicates(db, suc.id, p.fecha_control, [p.numero]);
    if (dups.length) fail(duplicateMessage(dups, suc.name, p.fecha_control), 409);
    try {
      const id = await db.transaction((tx) => insertMfCheck(tx, suc.id, p, user.id, body.request_token));
      res.json({ id });
    } catch (e) {
      if (body.request_token && isUniqueViolation(e)) {
        const again = await findByToken('ctl_extinguisher_checks', body.request_token);
        if (again) { res.json({ id: again.id, idempotent: true }); return; }
      }
      if (isUniqueViolation(e)) fail(duplicateMessage([p.numero], suc.name, p.fecha_control), 409);
      throw e;
    }
  }));

  // "Nuevo control de sucursal": todas las filas juntas, en una sola
  // transacción (o se guardan todas o ninguna). Cada fila queda como un
  // registro real. El token de idempotencia se deriva por fila.
  router.post('/api/controles/matafuegos/ronda', handle(async (req, res) => {
    const user = requireRole(req, res, CREATE);
    if (!user) return;
    const body = req.body || {};
    const suc = await requireSucursal(user, body.sucursal_id);
    const fecha = resolveDate(body.fecha_control, { required: true, label: 'La fecha de control' });
    const rowsIn = Array.isArray(body.rows) ? body.rows : [];
    if (rowsIn.length === 0) fail('Agregá al menos un matafuego');
    if (rowsIn.length > 300) fail('Demasiadas filas en un solo control (máximo 300)');
    const token = body.request_token ? String(body.request_token) : null;
    if (token && (await findByToken('ctl_extinguisher_checks', `${token}:0`))) { res.json({ ok: true, idempotent: true }); return; }
    const parsed = [];
    const seen = new Set();
    for (let i = 0; i < rowsIn.length; i++) {
      try {
        // Todas las filas de la ronda llevan la fecha del control (incluido
        // un matafuego que en esta ronda se encontró FALTANTE).
        const p = await readMfPayload({ ...rowsIn[i], fecha_control: fecha }, suc.id);
        if (seen.has(p.numero)) fail(`El matafuego N° ${p.numero} está cargado más de una vez en este control`);
        seen.add(p.numero);
        parsed.push(p);
      } catch (e) {
        if (e instanceof ValidationError) fail(`Fila ${i + 1}: ${e.message}`, e.status);
        throw e;
      }
    }
    const dups = await findSavedDuplicates(db, suc.id, fecha, parsed.map((p) => p.numero));
    if (dups.length) fail(duplicateMessage(dups, suc.name, fecha), 409);
    try {
      await db.transaction(async (tx) => {
        for (let i = 0; i < parsed.length; i++) await insertMfCheck(tx, suc.id, parsed[i], user.id, token ? `${token}:${i}` : null);
      });
    } catch (e) {
      if (token && isUniqueViolation(e) && (await findByToken('ctl_extinguisher_checks', `${token}:0`))) { res.json({ ok: true, idempotent: true }); return; }
      // Índice único (extinguisher_id, fecha_control): otro usuario guardó
      // el mismo matafuego para esa fecha mientras tanto.
      if (isUniqueViolation(e)) {
        const again = await findSavedDuplicates(db, suc.id, fecha, parsed.map((p) => p.numero));
        fail(duplicateMessage(again.length ? again : ['(uno de los cargados)'], suc.name, fecha), 409);
      }
      throw e;
    }
    res.json({ ok: true, created: parsed.length });
  }));

  router.patch('/api/controles/matafuegos/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const current = await db.get(
      'SELECT c.*, e.numero, e.tipo FROM ctl_extinguisher_checks c JOIN ctl_extinguishers e ON e.id = c.extinguisher_id WHERE c.id = ?',
      [req.params.id]
    );
    if (!current) fail('Registro no encontrado', 404);
    const suc = await requireSucursal(user, current.sucursal_id);
    const p = await readMfPayload(req.body || {}, suc.id, current);
    const dups = await findSavedDuplicates(db, suc.id, p.fecha_control, [p.numero], current.id);
    if (dups.length) fail(duplicateMessage(dups, suc.name, p.fecha_control), 409);
    await db.transaction(async (tx) => {
      // Si cambió el número, el control pasa al matafuego con ese número
      // (se crea si no existe). El matafuego anterior se conserva si tiene
      // otros controles; si queda sin ninguno, se elimina.
      const extId = await upsertExtinguisher(tx, suc.id, p, user.id);
      await tx.run(
        `UPDATE ctl_extinguisher_checks SET extinguisher_id = ?, fecha_control = ?, zona = ?, descripcion = ?,
           fecha_prueba_hidr = ?, venc_prueba_hidr = ?, fecha_ultima_carga = ?, venc_carga = ?, situacion = ?,
           estado_presion = ?, observaciones = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
        [extId, p.fecha_control, p.zona, p.descripcion, p.fecha_prueba_hidr, p.venc_prueba_hidr, p.fecha_ultima_carga,
          p.venc_carga, p.situacion, p.estado_presion, p.observaciones, user.id, nowIso(), current.id]
      );
      if (Number(extId) !== Number(current.extinguisher_id)) {
        const left = await tx.get('SELECT COUNT(*) AS c FROM ctl_extinguisher_checks WHERE extinguisher_id = ?', [current.extinguisher_id]);
        if (Number(left.c) === 0) await tx.run('DELETE FROM ctl_extinguishers WHERE id = ?', [current.extinguisher_id]);
      }
    });
    res.json({ ok: true });
  }));

  router.delete('/api/controles/matafuegos/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const current = await db.get('SELECT * FROM ctl_extinguisher_checks WHERE id = ?', [req.params.id]);
    if (!current) fail('Registro no encontrado', 404);
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM ctl_extinguisher_checks WHERE id = ?', [current.id]);
      const left = await tx.get('SELECT COUNT(*) AS c FROM ctl_extinguisher_checks WHERE extinguisher_id = ?', [current.extinguisher_id]);
      if (Number(left.c) === 0) await tx.run('DELETE FROM ctl_extinguishers WHERE id = ?', [current.extinguisher_id]);
    });
    res.json({ ok: true });
  }));

  // ---------------- Handys ----------------
  router.get('/api/controles/handys/items', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    res.json(paginate(await queryHandyItems(user, req.query), req.query));
  }));

  router.get('/api/controles/handys/movimientos', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    res.json(paginate(await queryHandyMovements(user, req.query), req.query));
  }));

  router.get('/api/controles/handys/items/:id', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    const item = await db.get('SELECT * FROM ctl_handy_items WHERE id = ?', [req.params.id]);
    if (!item) fail('Ítem no encontrado', 404);
    const movimientos = await queryHandyMovements(user, { item_id: item.id });
    if (movimientos.length === 0 && roles.CONTROLES_SCOPED_ROLES.includes(user.role)) fail('Ítem no encontrado', 404);
    res.json({ ...item, movimientos });
  }));

  router.post('/api/controles/handys/movimientos', handle(async (req, res) => {
    const user = requireRole(req, res, CREATE);
    if (!user) return;
    const body = req.body || {};
    const p = await readHandyPayload(user, body);
    const existing = await findByToken('ctl_handy_movements', body.request_token);
    if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
    try {
      const id = await db.transaction(async (tx) => {
        const itemId = await upsertHandyItem(tx, p, user.id);
        const r = await tx.run(
          `INSERT INTO ctl_handy_movements
             (item_id, tipo_movimiento, fecha, destino, sucursal_id, responsables_texto, estado, accesorios, observaciones, created_by, request_token)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [itemId, p.tipo_movimiento, p.fecha, p.destino, p.sucursal_id, p.responsables_texto, p.estado,
            JSON.stringify(p.accesorios), p.observaciones, user.id, body.request_token || null]
        );
        await setMovementUsers(tx, r.lastInsertRowid, p.responsable_ids);
        return r.lastInsertRowid;
      });
      res.json({ id });
    } catch (e) {
      if (body.request_token && isUniqueViolation(e)) {
        const again = await findByToken('ctl_handy_movements', body.request_token);
        if (again) { res.json({ id: again.id, idempotent: true }); return; }
      }
      throw e;
    }
  }));

  router.patch('/api/controles/handys/movimientos/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const current = await db.get(
      'SELECT m.*, i.codigo, i.marca_modelo FROM ctl_handy_movements m JOIN ctl_handy_items i ON i.id = m.item_id WHERE m.id = ?',
      [req.params.id]
    );
    if (!current) fail('Movimiento no encontrado', 404);
    try { current.accesorios = JSON.parse(current.accesorios || '[]'); } catch { current.accesorios = []; }
    const p = await readHandyPayload(user, req.body || {}, current);
    await db.transaction(async (tx) => {
      const itemId = await upsertHandyItem(tx, p, user.id);
      await tx.run(
        `UPDATE ctl_handy_movements SET item_id = ?, tipo_movimiento = ?, fecha = ?, destino = ?, sucursal_id = ?,
           responsables_texto = ?, estado = ?, accesorios = ?, observaciones = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
        [itemId, p.tipo_movimiento, p.fecha, p.destino, p.sucursal_id, p.responsables_texto, p.estado,
          JSON.stringify(p.accesorios), p.observaciones, user.id, nowIso(), current.id]
      );
      await setMovementUsers(tx, current.id, p.responsable_ids);
      if (Number(itemId) !== Number(current.item_id)) {
        const left = await tx.get('SELECT COUNT(*) AS c FROM ctl_handy_movements WHERE item_id = ?', [current.item_id]);
        if (Number(left.c) === 0) await tx.run('DELETE FROM ctl_handy_items WHERE id = ?', [current.item_id]);
      }
    });
    res.json({ ok: true });
  }));

  router.delete('/api/controles/handys/movimientos/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const current = await db.get('SELECT * FROM ctl_handy_movements WHERE id = ?', [req.params.id]);
    if (!current) fail('Movimiento no encontrado', 404);
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM ctl_handy_movement_users WHERE movement_id = ?', [current.id]);
      await tx.run('DELETE FROM ctl_handy_movements WHERE id = ?', [current.id]);
      const left = await tx.get('SELECT COUNT(*) AS c FROM ctl_handy_movements WHERE item_id = ?', [current.item_id]);
      if (Number(left.c) === 0) await tx.run('DELETE FROM ctl_handy_items WHERE id = ?', [current.item_id]);
    });
    res.json({ ok: true });
  }));

  // ---------------- Maquinarias ----------------
  router.get('/api/controles/maquinarias', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    res.json(paginate(await queryMaquinarias(user, req.query), req.query));
  }));

  router.post('/api/controles/maquinarias', handle(async (req, res) => {
    const user = requireRole(req, res, CREATE);
    if (!user) return;
    const body = req.body || {};
    const suc = await requireSucursal(user, body.sucursal_id);
    const p = await readMaquinariaPayload(body);
    const existing = await findByToken('ctl_machine_interventions', body.request_token);
    if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
    const cols = Object.keys(p);
    try {
      const r = await db.run(
        `INSERT INTO ctl_machine_interventions (sucursal_id, ${cols.join(', ')}, created_by, request_token)
         VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?)`,
        [suc.id, ...cols.map((c) => p[c]), user.id, body.request_token || null]
      );
      res.json({ id: r.lastInsertRowid });
    } catch (e) {
      if (body.request_token && isUniqueViolation(e)) {
        const again = await findByToken('ctl_machine_interventions', body.request_token);
        if (again) { res.json({ id: again.id, idempotent: true }); return; }
      }
      throw e;
    }
  }));

  router.patch('/api/controles/maquinarias/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const current = await db.get('SELECT * FROM ctl_machine_interventions WHERE id = ?', [req.params.id]);
    if (!current) fail('Registro no encontrado', 404);
    const body = req.body || {};
    const suc = await requireSucursal(user, body.sucursal_id || current.sucursal_id);
    const p = await readMaquinariaPayload(body, current);
    const cols = Object.keys(p);
    await db.run(
      `UPDATE ctl_machine_interventions SET sucursal_id = ?, ${cols.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`,
      [suc.id, ...cols.map((c) => p[c]), user.id, nowIso(), current.id]
    );
    res.json({ ok: true });
  }));

  router.delete('/api/controles/maquinarias/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const r = await db.run('DELETE FROM ctl_machine_interventions WHERE id = ?', [req.params.id]);
    if (!r.changes) fail('Registro no encontrado', 404);
    res.json({ ok: true });
  }));

  // ---------------- Luces de emergencia ----------------
  router.get('/api/controles/luces', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    res.json(paginate(await queryLuces(user, req.query), req.query));
  }));

  router.get('/api/controles/luces/rondas', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    const clauses = ['fecha_control IS NOT NULL'];
    const params = [];
    if (!(await applyScope(user, 'sucursal_id', clauses, params))) { res.json([]); return; }
    if (req.query.sucursal_id) { clauses.push('sucursal_id = ?'); params.push(Number(req.query.sucursal_id)); }
    const rows = await db.all(
      `SELECT sucursal_id, fecha_control, COUNT(*) AS filas FROM ctl_emergency_light_checks
       WHERE ${clauses.join(' AND ')} GROUP BY sucursal_id, fecha_control ORDER BY fecha_control DESC`,
      params
    );
    res.json(rows);
  }));

  router.get('/api/controles/luces/ronda-base', handle(async (req, res) => {
    const user = requireRole(req, res, VIEW);
    if (!user) return;
    const suc = await requireSucursal(user, req.query.sucursal_id);
    const last = await db.get('SELECT MAX(fecha_control) AS f FROM ctl_emergency_light_checks WHERE sucursal_id = ?', [suc.id]);
    if (!last || !last.f) { res.json({ fecha_base: null, rows: [] }); return; }
    res.json({ fecha_base: last.f, rows: await queryLuces(user, { sucursal_id: suc.id, fecha: last.f }) });
  }));

  router.post('/api/controles/luces', handle(async (req, res) => {
    const user = requireRole(req, res, CREATE);
    if (!user) return;
    const body = req.body || {};
    const suc = await requireSucursal(user, body.sucursal_id);
    const sistema = (await lucesConfig())[suc.id] || null;
    const p = await readLucesPayload(body, suc.id, sistema);
    const existing = await findByToken('ctl_emergency_light_checks', body.request_token);
    if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
    try {
      res.json({ id: await insertLuz(db, suc.id, p, user.id, body.request_token) });
    } catch (e) {
      if (body.request_token && isUniqueViolation(e)) {
        const again = await findByToken('ctl_emergency_light_checks', body.request_token);
        if (again) { res.json({ id: again.id, idempotent: true }); return; }
      }
      throw e;
    }
  }));

  router.post('/api/controles/luces/ronda', handle(async (req, res) => {
    const user = requireRole(req, res, CREATE);
    if (!user) return;
    const body = req.body || {};
    const suc = await requireSucursal(user, body.sucursal_id);
    const fecha = resolveDate(body.fecha_control, { required: true, label: 'La fecha de control' });
    const sistema = (await lucesConfig())[suc.id] || null;
    const rowsIn = Array.isArray(body.rows) ? body.rows : [];
    if (rowsIn.length === 0) fail('Agregá al menos una fila');
    if (rowsIn.length > 300) fail('Demasiadas filas en un solo control (máximo 300)');
    const token = body.request_token ? String(body.request_token) : null;
    if (token && (await findByToken('ctl_emergency_light_checks', `${token}:0`))) { res.json({ ok: true, idempotent: true }); return; }
    const parsed = [];
    for (let i = 0; i < rowsIn.length; i++) {
      try {
        parsed.push(await readLucesPayload({ ...rowsIn[i], fecha_control: fecha }, suc.id, sistema));
      } catch (e) {
        if (e instanceof ValidationError) fail(`Fila ${i + 1}: ${e.message}`, e.status);
        throw e;
      }
    }
    try {
      await db.transaction(async (tx) => {
        for (let i = 0; i < parsed.length; i++) await insertLuz(tx, suc.id, parsed[i], user.id, token ? `${token}:${i}` : null);
      });
    } catch (e) {
      if (token && isUniqueViolation(e) && (await findByToken('ctl_emergency_light_checks', `${token}:0`))) { res.json({ ok: true, idempotent: true }); return; }
      throw e;
    }
    res.json({ ok: true, created: parsed.length });
  }));

  router.patch('/api/controles/luces/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const current = await db.get('SELECT * FROM ctl_emergency_light_checks WHERE id = ?', [req.params.id]);
    if (!current) fail('Registro no encontrado', 404);
    const suc = await requireSucursal(user, current.sucursal_id);
    const sistema = (await lucesConfig())[suc.id] || null;
    const p = await readLucesPayload(req.body || {}, suc.id, sistema, current);
    await db.run(
      `UPDATE ctl_emergency_light_checks SET ${LUCES_COLS.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`,
      [...LUCES_COLS.map((c) => p[c]), user.id, nowIso(), current.id]
    );
    res.json({ ok: true });
  }));

  router.delete('/api/controles/luces/:id', handle(async (req, res) => {
    const user = requireRole(req, res, MANAGE);
    if (!user) return;
    const r = await db.run('DELETE FROM ctl_emergency_light_checks WHERE id = ?', [req.params.id]);
    if (!r.changes) fail('Registro no encontrado', 404);
    res.json({ ok: true });
  }));
}

module.exports = {
  register,
  // Para Reportes (src/routes/reports.js).
  queryMatafuegos, queryHandyItems, queryHandyMovements, queryMaquinarias, queryLuces, lucesConfig, lightHasFailure,
  scopeSucursalIds,
};
