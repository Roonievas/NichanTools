// ---------------------------------------------------------------------
// Módulo Proyección: piezas comunes a todas sus rutas.
//
// Permisos (siempre validados acá, en el servidor):
//  - PROY_VIEW_ROLES entran. Admin General y Directora, todos los complejos;
//    Gerente de Operaciones, Supervisor y Proyeccionista, solo sus
//    sucursales (user_sucursales). El Staff de Operaciones no entra.
//  - PROY_AUTORIZA_ROLES autorizan qué se borra de los servidores.
//  - PROY_CONFIG_ROLES cambian frecuencias, umbral y salas.
// ---------------------------------------------------------------------
const db = require('../db');
const roles = require('../roles');
const audit = require('../audit');
const { requireRole } = require('../middleware/auth');
const { todayAR } = require('../controles_rules');
const U = require('../../public/js/proyeccion-util');

class ValidationError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function fail(message, status) { throw new ValidationError(message, status); }

function isUniqueViolation(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23505' || /UNIQUE constraint failed/i.test(msg) || /duplicate key value/i.test(msg)));
}

function nowIso() { return new Date().toISOString(); }
const hoy = todayAR;

// Envuelve un handler con el rol exigido: 401/403 los resuelve requireRole;
// las ValidationError salen con su mensaje y su código.
// Rendimiento: el Inicio recalculaba los avisos (vencimientos, lámparas,
// limpiezas) en cada apertura. Lo que generan depende de la fecha y de los
// datos de Proyección, así que alcanza con recalcular una vez cada 2 minutos
// por complejo, y siempre después de cualquier cambio hecho en Proyección
// (toda ruta que no sea de lectura vacía este registro).
const AVISOS_CADA_MS = 2 * 60 * 1000;
const avisosRecientes = new Map(); // clave -> momento del último cálculo
function avisosAlDia(ids, dia) {
  const clave = `${dia}|${[...ids].sort((a, b) => a - b).join(',')}`;
  const t = avisosRecientes.get(clave);
  if (t && Date.now() - t < AVISOS_CADA_MS) return { alDia: true, clave };
  return { alDia: false, clave };
}
function marcarAvisos(clave) { avisosRecientes.set(clave, Date.now()); }

function ruta(rolesPermitidos, fn) {
  return async (req, res) => {
    const user = requireRole(req, res, rolesPermitidos);
    if (!user) return;
    const escribe = req.method !== 'GET' && req.method !== 'HEAD';
    if (escribe) avisosRecientes.clear();
    try {
      await fn(req, res, user);
      if (escribe) avisosRecientes.clear();
    } catch (e) {
      if (escribe) avisosRecientes.clear();
      if (e instanceof ValidationError) { res.json({ error: e.message }, e.status); return; }
      throw e;
    }
  };
}

// ---------- texto y números de entrada ----------
function texto(v, max = 300) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}
function textoLargo(v, max = 2000) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}
function entero(v) {
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}
// Número no negativo en formato argentino ("2.000" = 2000). null si viene
// vacío; falla si no es un número.
function numero(v, etiqueta, { max = 1e9, permitirVacio = true } = {}) {
  if (v === null || v === undefined || v === '') {
    if (permitirVacio) return null;
    fail(`${etiqueta}: falta el valor`);
  }
  const n = U.parseNumeroAR(v);
  if (n === null || n < 0 || n > max) fail(`${etiqueta}: "${v}" no es un número válido`);
  return n;
}
function fecha(v, etiqueta, { futuro = true } = {}) {
  const s = String(v || '').slice(0, 10);
  if (!U.esFecha(s) || s < '2000-01-01') fail(`${etiqueta}: la fecha no es válida`);
  if (!futuro && s > hoy()) fail(`${etiqueta}: la fecha no puede ser posterior a hoy`);
  return s;
}

// ---------- alcance por sucursal ----------
function esGlobal(user) { return roles.PROY_GLOBAL_ROLES.includes(user.role); }

async function sucursalesPermitidas(user) {
  if (esGlobal(user)) {
    return db.all('SELECT id, name FROM sucursales WHERE is_system = 0 ORDER BY display_order, name');
  }
  return db.all(
    `SELECT s.id, s.name FROM sucursales s JOIN user_sucursales us ON us.sucursal_id = s.id
     WHERE us.user_id = ? AND s.is_system = 0 ORDER BY s.display_order, s.name`,
    [user.id]
  );
}

// Valida un id de sucursal contra lo que esta persona puede ver. 400 si no
// es un id, 404 si no existe, 403 si no es suya.
async function exigirSucursal(user, raw) {
  const id = entero(raw);
  if (!id || id <= 0) fail('Elegí un complejo');
  const s = await db.get('SELECT id, name FROM sucursales WHERE id = ? AND is_system = 0', [id]);
  if (!s) fail('El complejo no existe', 404);
  if (!esGlobal(user)) {
    const ok = await db.get('SELECT 1 FROM user_sucursales WHERE user_id = ? AND sucursal_id = ?', [user.id, id]);
    if (!ok) fail('No tenés acceso a ese complejo', 403);
  }
  return { id: Number(s.id), name: s.name };
}

// 'all' (solo Dirección y Admin) o un id propio. Devuelve { todas, ids, sucursal }.
async function exigirAlcance(user, raw) {
  if (raw === 'all' || raw === 'todos') {
    if (!esGlobal(user)) fail('Solo Dirección y Administración pueden ver todos los complejos', 403);
    const todas = await sucursalesPermitidas(user);
    return { todas: true, ids: todas.map((s) => Number(s.id)), sucursal: null };
  }
  const sucursal = await exigirSucursal(user, raw);
  return { todas: false, ids: [sucursal.id], sucursal };
}

async function complejo(sucursalId) {
  const row = await db.get('SELECT * FROM proy_complejos WHERE sucursal_id = ?', [sucursalId]);
  return {
    sucursal_id: Number(sucursalId),
    tamano: row ? row.tamano : 'chico',
    sigla: row ? row.sigla : null,
    umbral_lampara_h: row ? Number(row.umbral_lampara_h) : 100,
    limp_filtros_meses: row ? Number(row.limp_filtros_meses) : 1,
    limp_proyector_meses: row ? Number(row.limp_proyector_meses) : 6,
    configurado: !!row,
  };
}

// Configuración general de Proyección (vale para todos los complejos).
//  - pub_max_seg: duración máxima permitida de una publicidad, en segundos.
//    La cambia Dirección o Administración; por defecto, 15.
const CONFIG_DEFAULT = { pub_max_seg: 15 };
async function configGeneral() {
  const rows = await db.all('SELECT clave, valor FROM proy_config');
  const out = { ...CONFIG_DEFAULT };
  for (const r of rows) {
    if (r.clave === 'pub_max_seg') { const n = Number(r.valor); if (Number.isInteger(n) && n > 0) out.pub_max_seg = n; }
  }
  return out;
}

function marcas(n) { return Array.from({ length: n }, () => '?').join(','); }

// ---------- auditoría ----------
async function registrar(req, action, targetType, targetId, detail) {
  await audit.log(req, { action, targetType, targetId: targetId == null ? null : String(targetId), detail: detail ? String(detail).slice(0, 500) : null });
}

// ---------- notificaciones ----------
// Destinatarios activos de un complejo con alguno de los roles dados (mismo
// criterio de sucursal que la ronda 18: solo gente de ese complejo).
async function destinatarios(sucursalId, rolesDestino, excluirUserId = null) {
  const rows = await db.all(
    `SELECT DISTINCT u.id FROM users u JOIN user_sucursales us ON us.user_id = u.id
     WHERE us.sucursal_id = ? AND u.active = 1 AND u.role IN (${marcas(rolesDestino.length)})`,
    [sucursalId, ...rolesDestino]
  );
  return rows.map((r) => Number(r.id)).filter((id) => id !== excluirUserId);
}

// Crea UNA notificación para la gente del complejo. Si se pasa "clave", el
// aviso queda registrado en proy_avisos y no se repite nunca más (aunque el
// trabajo periódico vuelva a pasar por el mismo evento). Devuelve true si
// la creó.
async function notificar({ sucursalId, rolesDestino, titulo, cuerpo, link, clave = null, senderId = null, excluirUserId = null }) {
  if (clave) {
    const ya = await db.get('SELECT 1 FROM proy_avisos WHERE clave = ?', [clave]);
    if (ya) return false;
  }
  const ids = await destinatarios(sucursalId, rolesDestino, excluirUserId);
  try {
    await db.transaction(async (tx) => {
      let notifId = null;
      if (ids.length) {
        const n = await tx.run(
          "INSERT INTO notifications (sender_id, title, body, category, link_url, sucursal_id) VALUES (?, ?, ?, 'proyeccion', ?, ?)",
          [senderId, titulo, cuerpo || null, link || null, sucursalId]
        );
        notifId = n.lastInsertRowid;
        for (const uid of ids) {
          await tx.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [notifId, uid]);
        }
      }
      // Sin destinatarios también queda registrado: no se reintenta cada vez.
      if (clave) await tx.run('INSERT INTO proy_avisos (clave, sucursal_id, notification_id) VALUES (?, ?, ?)', [clave, sucursalId, notifId]);
    });
  } catch (e) {
    if (clave && isUniqueViolation(e)) return false; // otro proceso lo registró recién
    throw e;
  }
  return ids.length > 0;
}

const ROLES_AVISO = {
  publicidad: ['proyeccionista', 'supervisor', 'gerente_operaciones'],
  lampara: ['proyeccionista', 'gerente_operaciones'],
  limpieza: ['proyeccionista', 'gerente_operaciones'],
  borrado: ['proyeccionista'],
};

// ---------- Excel subido (base64) ----------
function bufferExcel(body) {
  const data = body && typeof body.data === 'string' ? body.data.replace(/^data:[^,]*,/, '') : '';
  if (!data) fail('Falta el archivo');
  const buf = Buffer.from(data, 'base64');
  if (!buf.length) fail('El archivo está vacío');
  if (buf.length > 12 * 1024 * 1024) fail('El archivo es demasiado grande (máximo 12 MB)');
  return buf;
}
// Para los asistentes de importación: la primera hoja con datos, todas sus
// filas (con el número real de cada una) y las fechas como AAAA-MM-DD.
// Devuelve { hoja, filas, numeros, total }. Ver src/excel-import.js.
function leerExcelFilas(body, max = 8000) {
  const buf = bufferExcel(body);
  let r = null;
  try { r = require('../excel-import').leerParaImportar(buf, max); } catch (e) { fail(`No se pudo leer el archivo: ${e.message}`); }
  if (!r.filas.length) fail('El archivo no tiene filas con datos');
  return r;
}
function leerExcel(body) {
  const { readReportAoa } = require('../concesiones-lectura');
  const buf = bufferExcel(body);
  try {
    return readReportAoa(buf).aoa;
  } catch (e) {
    fail(`No se pudo leer el archivo: ${e.message}`);
  }
  return [];
}
// Encabezado -> clave comparable: "Nº DE SERVIDOR" -> "NDESERVIDOR".
function claveEncabezado(v) {
  return U.sinTildes(String(v == null ? '' : v)).toUpperCase().replace(/[^A-Z0-9]+/g, '');
}
function celdaTexto(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return String(v).replace(/\s+/g, ' ').trim();
}

module.exports = {
  db, roles, U, ValidationError, fail, ruta, avisosAlDia, marcarAvisos, isUniqueViolation, nowIso, hoy,
  texto, textoLargo, entero, numero, fecha, marcas,
  esGlobal, sucursalesPermitidas, exigirSucursal, exigirAlcance, complejo, configGeneral,
  registrar, destinatarios, notificar, ROLES_AVISO,
  leerExcel, leerExcelFilas, claveEncabezado, celdaTexto,
};
