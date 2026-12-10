// ---------------------------------------------------------------------
// Módulo Inventario: piezas comunes a sus rutas.
//
// Permisos (validados en el servidor, en cada ruta de /api/inventario/*):
//  - INV_ROLES ven y modifican todo. Admin General y Directora, todos los
//    complejos; Gerente de Operaciones, Supervisor y Staff de operaciones e
//    inventario, solo sus sucursales (user_sucursales).
//  - Staff de Operaciones, Proyeccionista y Mantenimiento: 403.
// Reutiliza los ayudantes generales de Proyección (validación de entradas,
// alcance por sucursal, auditoría).
// ---------------------------------------------------------------------
const C = require('../proyeccion/core');
const { db, roles, U, fail } = C;

const INV = roles.INV_ROLES;
const ruta = (fn) => C.ruta(INV, fn);
const norm = (s) => U.normBusqueda(s);

const CATEGORIAS = ['Golosinas', 'Bebidas', 'Descartables', 'Insumos', 'Comida', 'Combos', 'Pochoclo', 'Limpieza', 'Otros'];
const UNIDADES = ['un.', 'kg', 'g', 'L', 'cajas', 'paquetes', 'bolsas'];
const MOTIVOS = ['Se quemó', 'Se cayó', 'Vencido', 'Mal estado', 'Otro'];

// Cantidad: número no negativo, con coma o punto ("2,86"). Hasta 3 decimales.
function cantidad(v, etiqueta = 'Cantidad', { vacioEsCero = false } = {}) {
  if (v === null || v === undefined || v === '') { if (vacioEsCero) return 0; fail(`${etiqueta}: falta el valor`); }
  const n = typeof v === 'number' ? v : U.parseNumeroAR(String(v).trim());
  if (n === null || !Number.isFinite(n) || n < 0 || n > 100000000) fail(`${etiqueta}: "${v}" no es una cantidad válida`);
  return Math.round(n * 1000) / 1000;
}
function categoria(v) {
  const t = C.texto(v, 40);
  if (!t) return 'Insumos';
  const igual = CATEGORIAS.find((c) => norm(c) === norm(t));
  return igual || (t.charAt(0).toUpperCase() + t.slice(1));
}

async function exigirPlanilla(user, rawId) {
  const p = await db.get('SELECT * FROM inv_planillas WHERE id = ?', [C.entero(rawId) || 0]);
  if (!p) fail('La planilla no existe', 404);
  await C.exigirSucursal(user, p.sucursal_id);
  return p;
}
async function exigirProducto(rawId) {
  const p = await db.get('SELECT * FROM inv_productos WHERE id = ?', [C.entero(rawId) || 0]);
  if (!p) fail('El producto no existe', 404);
  return p;
}

// Busca un producto por nombre (sin distinguir mayúsculas ni acentos) o, si
// se pasa, por código externo.
async function buscarProducto(tx, nombre, codigo) {
  const n = norm(nombre);
  if (n) { const p = await tx.get('SELECT * FROM inv_productos WHERE nombre_norm = ?', [n]); if (p) return p; }
  if (codigo) { const p = await tx.get('SELECT * FROM inv_productos WHERE codigo_externo = ?', [codigo]); if (p) return p; }
  return null;
}
async function crearProducto(tx, d, userId) {
  const r = await tx.run('INSERT INTO inv_productos (nombre, nombre_norm, categoria, unidad, codigo_externo, minimo, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [d.nombre, norm(d.nombre), d.categoria, d.unidad || 'un.', d.codigo_externo || null, d.minimo ?? null, userId]);
  return Number(r.lastInsertRowid);
}
async function registrarCambio(tx, { planilla, productoId, tipo, antes = null, despues = null, motivo = null, userId }) {
  await tx.run('INSERT INTO inv_cambios (planilla_id, sucursal_id, producto_id, tipo, antes, despues, motivo, fecha, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [planilla.id, planilla.sucursal_id, productoId, tipo, antes, despues, motivo, C.hoy(), userId]);
}

// Productos por planilla: asigna un producto a una planilla (al final del
// orden) si todavía no estaba. Deja también su fila de cantidad en 0.
// Devuelve true si lo asignó ahora.
async function asignar(tx, planilla, productoId, userId) {
  const ya = await tx.get('SELECT 1 AS x FROM inv_planilla_productos WHERE planilla_id = ? AND producto_id = ?', [planilla.id, productoId]);
  const fila = await tx.get('SELECT 1 AS x FROM inv_planilla_items WHERE planilla_id = ? AND producto_id = ?', [planilla.id, productoId]);
  if (!fila) await tx.run('INSERT INTO inv_planilla_items (planilla_id, producto_id, cantidad, actualizado_por, actualizado_en) VALUES (?, ?, 0, ?, ?)', [planilla.id, productoId, userId, C.nowIso()]);
  if (ya) return false;
  const mx = await tx.get('SELECT MAX(orden) AS m FROM inv_planilla_productos WHERE planilla_id = ?', [planilla.id]);
  await tx.run('INSERT INTO inv_planilla_productos (planilla_id, producto_id, orden, created_by) VALUES (?, ?, ?, ?)', [planilla.id, productoId, Number((mx && mx.m) || 0) + 1, userId]);
  return true;
}
// Stock disponible de cada producto en una planilla.
//  - persistente: lo guardado;
//  - diaria (Candy): último conteo guardado + lo que ingresó desde entonces.
async function disponibles(tx, planilla) {
  const out = new Map();
  if (planilla.tipo === 'persistente') {
    for (const r of await tx.all('SELECT producto_id, cantidad FROM inv_planilla_items WHERE planilla_id = ?', [planilla.id])) out.set(Number(r.producto_id), Number(r.cantidad));
    return out;
  }
  const ult = await tx.get('SELECT id FROM inv_conteos WHERE planilla_id = ? ORDER BY fecha DESC LIMIT 1', [planilla.id]);
  if (ult) for (const r of await tx.all('SELECT producto_id, cantidad FROM inv_conteo_items WHERE conteo_id = ?', [ult.id])) out.set(Number(r.producto_id), Number(r.cantidad));
  for (const r of await tx.all('SELECT producto_id, cantidad FROM inv_planilla_ingresos WHERE planilla_id = ?', [planilla.id])) out.set(Number(r.producto_id), Math.round(((out.get(Number(r.producto_id)) || 0) + Number(r.cantidad)) * 1000) / 1000);
  return out;
}
// El código no se puede repetir entre productos.
async function exigirCodigoLibre(tx, codigo, salvoId = null) {
  if (!codigo) return;
  const otro = await tx.get('SELECT id, nombre FROM inv_productos WHERE codigo_externo = ? AND id != ?', [codigo, salvoId || 0]);
  if (otro) fail(`El código "${codigo}" ya lo tiene el producto "${otro.nombre}"`, 409);
}

// Días de cada nivel de vencimiento. Se cambian desde Vencimientos →
// "Días de aviso" (tabla inv_config); estos son los valores de fábrica.
const VENC_DEFAULT = Object.freeze({ proximo: 60, atencion: 30, critico: 15 });
let vencCache = null; let vencCacheEn = 0;
async function configVenc() {
  if (vencCache && Date.now() - vencCacheEn < 60 * 1000) return vencCache;
  const out = { ...VENC_DEFAULT };
  try {
    const rows = await db.all("SELECT clave, valor FROM inv_config WHERE clave IN ('venc_proximo', 'venc_atencion', 'venc_critico')");
    for (const r of rows) { const n = Number(r.valor); if (Number.isInteger(n) && n > 0) out[r.clave.slice(5)] = n; }
  } catch { /* tabla todavía no creada: valores de fábrica */ }
  if (!(out.critico < out.atencion && out.atencion < out.proximo)) Object.assign(out, VENC_DEFAULT);
  vencCache = out; vencCacheEn = Date.now();
  return out;
}
function olvidarConfigVenc() { vencCache = null; }

// Estado de un lote según los días que faltan para su vencimiento (hora de
// Argentina), con los días configurados (de fábrica 60 / 30 / 15):
//   vencido · crítico (15 o menos) · atención (16 a 30) · próximo (31 a 60) · ok.
function estadoLote(fechaVenc, hoy, cfg = VENC_DEFAULT) {
  const dias = U.diasEntre(hoy, fechaVenc);
  if (dias < 0) return { estado: 'vencido', dias, texto: dias === -1 ? 'Venció ayer' : `Venció hace ${-dias} días` };
  if (dias <= cfg.critico) return { estado: 'critico', dias, texto: dias === 0 ? 'Crítico · vence hoy' : `Crítico · ${dias} d` };
  if (dias <= cfg.atencion) return { estado: 'atencion', dias, texto: `${dias} días` };
  if (dias <= cfg.proximo) return { estado: 'proximo', dias, texto: `Próximo · ${dias} días` };
  return { estado: 'ok', dias, texto: `${dias} días` };
}

// Hora de Argentina "HH:MM" de este momento.
function horaAR() {
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
}

module.exports = { VENC_DEFAULT, configVenc, olvidarConfigVenc, C, db, roles, U, fail, INV, ruta, norm, CATEGORIAS, UNIDADES, MOTIVOS, cantidad, categoria, exigirPlanilla, exigirProducto, buscarProducto, crearProducto, registrarCambio, asignar, disponibles, exigirCodigoLibre, estadoLote, horaAR };
