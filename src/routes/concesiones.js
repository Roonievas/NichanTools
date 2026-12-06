const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');
const audit = require('../audit');
const { todayAR } = require('../controles_rules');
const { readReportAoa } = require('../concesiones-lectura');
const { buildXlsxBuffer } = require('../xlsx-writer');
const EXP = require('../concesiones-export');
const { pasarCopia } = require('../concesiones-copia');
const { validateImageDataUrl } = require('../image-validate');
// Lectores de reportes y cálculos, compartidos con el navegador.
const L = require('../../public/js/concesiones-calculo');
// Ronda C7: reportes R1 a R4 (mismo módulo que la pantalla).
const CR = require('../../public/js/concesiones-reportes');

// ---------------------------------------------------------------------
// Módulo Concesiones (docs/concesiones/PLAN.md).
//
// Ronda C1: registro de rutas y GET /api/concesiones/meta mínimo.
// Ronda C2: POST /api/concesiones/importar (lector .xls propio + lógica
// compartida L). El resto de la API (ventas, costos, recetas, ajustes,
// papelera, exportaciones, paso de datos) se suma en las rondas C3 a C5.
//
// Permisos: todas las rutas con requireRole(CONC_ROLES). Por ahora
// CONC_ROLES = ADMIN_ROLES (Admin General y Directora); el resto recibe 403.
// ---------------------------------------------------------------------

class ValidationError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function fail(message, status) { throw new ValidationError(message, status); }

function isUniqueViolation(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23505' || /UNIQUE constraint failed/i.test(msg) || /duplicate key value/i.test(msg)));
}

function nowIso() { return new Date().toISOString(); }

// AAAA-MM-DD -> DD/MM/AAAA (para los mensajes).
function fechaCorta(iso) { const [y, m, d] = String(iso).split('-'); return `${d}/${m}/${y}`; }

// Misma regla que validDate() de la versión anterior: AAAA-MM-DD válido,
// desde 2020-01-01 y hasta 60 días después de hoy.
function fechaCostoValida(s, hoy) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const lim = new Date(hoy + 'T12:00:00Z');
  lim.setUTCDate(lim.getUTCDate() + 60);
  return s >= '2020-01-01' && s <= lim.toISOString().slice(0, 10);
}

// "001 - ALTO VERDE" / "2 - Ruta 20" -> "001". null si no empieza con número.
function codigoSucursal(cine) {
  const m = String(cine || '').match(/^\s*(\d{1,3})(?!\d)/);
  return m ? m[1].padStart(3, '0') : null;
}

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

// JSON guardado como texto: si está dañado se devuelve el valor por defecto
// en vez de romper toda la respuesta.
function parseJson(text, fallback) {
  if (text === null || text === undefined || text === '') return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

// =====================================================================
// Importación (POST /importar): un archivo por llamada.
// =====================================================================

// Corre un lector de L. Si el archivo pasó L.detect pero no tiene la forma
// que el lector espera (p. ej. falta la fila de encabezados), el lector
// tira un error de JavaScript: se informa como archivo con formato
// inesperado (400), no como error del servidor.
function parsear(nombre, fn) {
  try {
    return fn();
  } catch (e) {
    console.warn(`[concesiones] ${nombre}: el lector falló:`, e.message);
    fail(`${nombre}: el archivo no tiene el formato esperado (le faltan las columnas o encabezados del reporte).`);
  }
}

// Conteo diario: valida la sucursal por su código, suma al catálogo los
// códigos nuevos y reemplaza (sin borrar) el conteo vigente del mismo día.
async function importarConteo(req, user, aoa, nombre) {
  const c = parsear(nombre, () => L.parseConteo(aoa, nombre));
  if (!c.fecha) fail(`${nombre}: no encontré la fecha del conteo.`);
  const codigo = codigoSucursal(c.cine);
  if (!codigo) fail(`${nombre}: no reconozco la sucursal del reporte ("${c.cine}").`);
  const suc = await db.get(`
    SELECT s.id, s.name FROM conc_sucursal_codigos c JOIN sucursales s ON s.id = c.sucursal_id
     WHERE c.codigo = ?`, [codigo]);
  if (!suc) fail(`${nombre}: el código de sucursal ${codigo} ("${c.cine}") no está asociado a ninguna sucursal. Revisalo en "Cómo se calcula".`);
  // Ronda C8: el Supervisor solo importa conteos de sus sucursales.
  if (!enAlcance(await alcanceSucursales(user), suc.id)) fail(`${nombre}: el conteo es de ${suc.name} y no tenés esa sucursal asignada.`, 403);

  const items = c.rows.map((r) => ({ c: r.c, d: r.d, conteo: r.conteo, stock: r.stock, dif: r.dif }));
  const now = nowIso();
  let result;
  try {
    result = await db.transaction(async (tx) => {
      const prev = await tx.get('SELECT id FROM conc_conteos WHERE sucursal_id = ? AND fecha = ? AND reemplazado = 0', [suc.id, c.fecha]);
      if (prev) {
        await tx.run('UPDATE conc_conteos SET reemplazado = 1, updated_by = ?, updated_at = ? WHERE id = ?', [user.id, now, prev.id]);
      }
      const ins = await tx.run(
        `INSERT INTO conc_conteos (sucursal_id, fecha, responsable, archivo, items_json, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [suc.id, c.fecha, c.resp || null, nombre, JSON.stringify(items), user.id, now]
      );
      const id = Number(ins.lastInsertRowid);
      if (prev) await tx.run('UPDATE conc_conteos SET reemplazado_por = ? WHERE id = ?', [id, prev.id]);
      // Códigos que no están en el catálogo: se agregan con lo que trae el
      // conteo (descripción). Sin precio: no se inventa (queda vacío hasta
      // que se importe el catálogo).
      let nuevos = 0;
      const vistos = new Set();
      for (const r of items) {
        if (vistos.has(r.c)) continue;
        vistos.add(r.c);
        if (await tx.get('SELECT 1 FROM conc_productos WHERE codigo = ?', [r.c])) continue;
        await tx.run(
          'INSERT INTO conc_productos (codigo, descripcion, tipo, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
          [r.c, r.d || null, /^\(insumo/i.test(r.d) ? 'insumo' : 'producto', user.id, now]
        );
        nuevos++;
      }
      return { id, reemplazo: prev ? Number(prev.id) : null, nuevos };
    });
  } catch (e) {
    if (isUniqueViolation(e)) fail(`${nombre}: otra persona importó un conteo de ${suc.name} del ${fechaCorta(c.fecha)} al mismo tiempo. Volvé a intentarlo.`, 409);
    throw e;
  }
  const sinContar = items.filter((r) => r.conteo === null).length;
  await audit.log(req, {
    action: 'conc_importar_conteo', targetType: 'conc_conteo', targetId: result.id,
    detail: `${nombre}: conteo ${suc.name} ${c.fecha}, ${items.length} ítems${result.reemplazo ? `, reemplazó al #${result.reemplazo}` : ''}`,
  });
  return {
    tipo: 'conteo', archivo: nombre, id: result.id,
    sucursal: { id: suc.id, name: suc.name, codigo }, fecha: c.fecha, responsable: c.resp,
    items: items.length, sin_contar: sinContar, reemplazo: result.reemplazo, productos_nuevos: result.nuevos,
    mensaje: `Conteo del ${fechaCorta(c.fecha)} · ${suc.name} · ${items.length} ítems`
      + (sinContar ? ` (${sinContar} sin contar)` : '')
      + (result.reemplazo ? ' · reemplazó al anterior' : '')
      + (result.nuevos ? ` · ${result.nuevos} código(s) nuevo(s) en el catálogo` : ''),
  };
}

// Catálogo con precios: actualiza o agrega cada producto (la unidad, que se
// carga en Costos, se conserva).
async function importarCatalogo(req, user, aoa, nombre) {
  const items = parsear(nombre, () => L.parseCatalogo(aoa));
  const now = nowIso();
  const res = await db.transaction(async (tx) => {
    let nuevos = 0, actualizados = 0;
    for (const [codigo, it] of Object.entries(items)) {
      const vals = [it.d || null, it.precio, it.linea || null, it.grupo || null, it.tipo];
      if (await tx.get('SELECT 1 FROM conc_productos WHERE codigo = ?', [codigo])) {
        await tx.run(
          `UPDATE conc_productos SET descripcion = ?, precio_lista = ?, linea = ?, grupo = ?, tipo = ?, updated_by = ?, updated_at = ?
            WHERE codigo = ?`, [...vals, user.id, now, codigo]);
        actualizados++;
      } else {
        await tx.run(
          `INSERT INTO conc_productos (descripcion, precio_lista, linea, grupo, tipo, codigo, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [...vals, codigo, user.id, now]);
        nuevos++;
      }
    }
    return { nuevos, actualizados };
  });
  const total = Object.keys(items).length;
  await audit.log(req, { action: 'conc_importar_catalogo', targetType: 'conc_productos', detail: `${nombre}: ${total} productos (${res.nuevos} nuevos, ${res.actualizados} actualizados)` });
  return {
    tipo: 'catalogo', archivo: nombre, productos: total, nuevos: res.nuevos, actualizados: res.actualizados,
    mensaje: `Catálogo actualizado: ${total} productos con precio de venta (${res.nuevos} nuevos, ${res.actualizados} actualizados).`,
  };
}

// Agrega un costo al historial con la regla de setCost() de la versión
// anterior: si ya hay un costo activo con la misma fecha y el mismo valor,
// no se duplica ({igual: true}); si hay uno activo con la misma fecha y
// otro valor, queda anulado (sigue en el historial) y se agrega el nuevo.
async function agregarCosto(tx, userId, now, codigo, costo, desde) {
  const activos = await tx.all('SELECT id, costo FROM conc_costos WHERE codigo = ? AND vigente_desde = ? AND anulado = 0', [codigo, desde]);
  const igual = activos.find((e) => Number(e.costo) === Number(costo));
  if (igual) return { igual: true, id: Number(igual.id), anulados: 0 };
  for (const e of activos) {
    await tx.run(
      'UPDATE conc_costos SET anulado = 1, anulado_at = ?, motivo = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      [now, 'reemplazado por un costo nuevo con la misma fecha', userId, now, e.id]);
  }
  const ins = await tx.run(
    'INSERT INTO conc_costos (codigo, costo, vigente_desde, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
    [codigo, Number(costo), desde, userId, now]);
  return { igual: false, id: Number(ins.lastInsertRowid), anulados: activos.length };
}

// Planilla de costos: agrega costos al historial (nada se borra). Igual que
// setCost() de la versión anterior: si ya hay un costo activo con la misma
// fecha y el mismo valor, no se duplica; si el valor es otro, el anterior
// queda anulado y se agrega el nuevo. Fechas inválidas: vigentes desde hoy,
// informándolo.
async function importarCostos(req, user, aoa, nombre) {
  const hoy = todayAR();
  const list = parsear(nombre, () => L.parseCostos(aoa, hoy));
  const now = nowIso();
  const fechaInvalida = [];
  const res = await db.transaction(async (tx) => {
    let agregados = 0, iguales = 0, anulados = 0, unidades = 0;
    for (const x of list) {
      let desde = x.desde;
      if (!fechaCostoValida(desde, hoy)) { fechaInvalida.push({ codigo: x.c, fecha: desde }); desde = hoy; }
      if (x.unidad !== null && x.unidad !== undefined) {
        const prod = await tx.get('SELECT unidad FROM conc_productos WHERE codigo = ?', [x.c]);
        if (!prod) {
          await tx.run('INSERT INTO conc_productos (codigo, unidad, created_by, created_at) VALUES (?, ?, ?, ?)', [x.c, x.unidad, user.id, now]);
          unidades++;
        } else if (prod.unidad !== x.unidad) {
          await tx.run('UPDATE conc_productos SET unidad = ?, updated_by = ?, updated_at = ? WHERE codigo = ?', [x.unidad, user.id, now, x.c]);
          unidades++;
        }
      }
      const r = await agregarCosto(tx, user.id, now, x.c, x.costo, desde);
      if (r.igual) { iguales++; continue; }
      anulados += r.anulados;
      agregados++;
    }
    return { agregados, iguales, anulados, unidades };
  });
  await audit.log(req, {
    action: 'conc_importar_costos', targetType: 'conc_costos',
    detail: `${nombre}: ${list.length} ítems, ${res.agregados} costos agregados, ${res.iguales} sin cambios, ${res.anulados} anulados por reemplazo, ${fechaInvalida.length} con fecha inválida`,
  });
  return {
    tipo: 'costos', archivo: nombre, items: list.length, ...res, fecha_invalida: fechaInvalida,
    mensaje: `Costos cargados: ${list.length} ítems (${res.agregados} agregados, ${res.iguales} sin cambios).`
      + (fechaInvalida.length ? ` ${fechaInvalida.length} tenían una fecha inválida y quedaron vigentes desde hoy.` : ''),
  };
}

// Ventas: NO se guardan acá. Se devuelven los renglones leídos para que la
// pantalla pida el período y la sucursal (se guardan con POST /ventas).
function leerVentas(aoa, nombre) {
  const v = parsear(nombre, () => L.parseVentas(aoa));
  return {
    tipo: 'ventas', archivo: nombre, rows: v.rows, entradas: v.entradas,
    mensaje: `${nombre}: ventas leídas (${v.rows.length} renglones). Indicá el período para guardarlas.`,
  };
}

// =====================================================================
// Ronda C3: validaciones comunes
// =====================================================================

// AAAA-MM-DD de un día que existe.
function isoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function idParam(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) fail('Id inválido');
  return id;
}

// Número finito, o null si viene vacío. Rechaza textos no numéricos y
// booleanos (no se adivina qué quiso decir).
function numOrNull(v, campo) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') fail(`${campo}: tiene que ser un número`);
  const n = Number(v);
  if (!Number.isFinite(n)) fail(`${campo}: tiene que ser un número`);
  return n;
}

function textoOpcional(v, max, campo) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') fail(`${campo}: tiene que ser texto`);
  const t = v.trim();
  if (t.length > max) fail(`${campo}: máximo ${max} caracteres`);
  return t || null;
}

// Sucursal habilitada para Concesiones (tiene código de reporte).
async function sucursalHabilitada(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) fail('La sucursal es obligatoria');
  const s = await db.get(`
    SELECT s.id, s.name, c.codigo FROM sucursales s JOIN conc_sucursal_codigos c ON c.sucursal_id = s.id
     WHERE s.id = ? AND s.is_system = 0`, [n]);
  if (!s) fail('Sucursal inválida o sin código de reporte');
  return s;
}

async function productoExistente(codigo) {
  const c = typeof codigo === 'string' || typeof codigo === 'number' ? String(codigo).trim() : '';
  if (!c) fail('Falta el código del ítem');
  const p = await db.get('SELECT codigo, descripcion, unidad FROM conc_productos WHERE codigo = ?', [c]);
  if (!p) fail(`El ítem ${c} no está en el catálogo`, 404);
  return p;
}

const MSG_FECHA_COSTO = 'Revisá la fecha: tiene que ser una fecha completa entre 2020 y los próximos 60 días.';

// Renglones de ventas tal como los devuelve L.parseVentas (o la copia del
// sistema anterior): {c, d, q, pu, v, mg}.
function validarRenglonesVentas(rows) {
  if (!Array.isArray(rows) || !rows.length) fail('Las ventas no tienen renglones');
  if (rows.length > 5000) fail('Demasiados renglones de ventas (máximo 5000)');
  return rows.map((r, i) => {
    if (!r || typeof r !== 'object') fail(`Renglón ${i + 1} de ventas inválido`);
    const c = typeof r.c === 'string' || typeof r.c === 'number' ? String(r.c).trim() : '';
    if (!c) fail(`Renglón ${i + 1} de ventas sin código`);
    return {
      c,
      d: typeof r.d === 'string' ? r.d.trim() : '',
      q: numOrNull(r.q, `Renglón ${i + 1}: cantidad`) ?? 0,
      pu: numOrNull(r.pu, `Renglón ${i + 1}: precio unitario`) ?? 0,
      v: numOrNull(r.v, `Renglón ${i + 1}: valor`) ?? 0,
      mg: numOrNull(r.mg, `Renglón ${i + 1}: margen`),
    };
  });
}

// =====================================================================
// Papelera: eliminar = guardar la fila completa en conc_papelera + borrarla,
// en la misma transacción. Restaurar = reinsertarla tal cual (mismo id y
// mismas columnas) y marcar la entrada como restaurada.
// =====================================================================
const PAPELERA = {
  conc_costos: { pk: 'id', label: 'costo', cols: ['id', 'codigo', 'costo', 'vigente_desde', 'anulado', 'anulado_at', 'motivo', 'original_json', 'created_by', 'created_at', 'updated_by', 'updated_at'] },
  conc_conteos: { pk: 'id', label: 'conteo', cols: ['id', 'sucursal_id', 'fecha', 'responsable', 'archivo', 'items_json', 'reemplazado', 'reemplazado_por', 'created_by', 'created_at', 'updated_by', 'updated_at'] },
  conc_ventas: { pk: 'id', label: 'ventas', cols: ['id', 'sucursal_id', 'desde', 'hasta', 'archivo', 'items_json', 'entradas_json', 'excluida', 'reemplazado', 'created_by', 'created_at', 'updated_by', 'updated_at'] },
  conc_ajustes: { pk: 'id', label: 'ajuste', cols: ['id', 'sucursal_id', 'fecha', 'codigo', 'descripcion', 'conteo', 'stock', 'dif_reporte', 'valor', 'anterior', 'motivo', 'created_by', 'created_at'] },
  conc_sucursal_codigos: { pk: 'codigo', label: 'código de sucursal', cols: ['codigo', 'sucursal_id', 'created_by', 'created_at', 'updated_by', 'updated_at'] },
  // Línea de receta: no es una fila propia, es un elemento de comps_json.
  conc_recetas_linea: { label: 'línea de receta' },
  // Ronda C8: justificación pendiente retirada por quien la cargó.
  conc_justificaciones: { pk: 'id', label: 'justificación', cols: ['id', 'sucursal_id', 'fecha', 'codigo', 'descripcion', 'diferencia', 'cantidad', 'motivo_id', 'comentario', 'foto_data_url', 'estado', 'motivo_rechazo', 'request_token', 'created_by', 'created_at', 'resuelto_por', 'resuelto_at', 'efecto_aprobado'] },
};
const RUTA_A_TABLA = { costos: 'conc_costos', conteos: 'conc_conteos', ventas: 'conc_ventas', ajustes: 'conc_ajustes' };

async function guardarEnPapelera(tx, tabla, registroId, registro, userId, now) {
  const ins = await tx.run(
    'INSERT INTO conc_papelera (tabla, registro_id, registro_json, eliminado_por, eliminado_at) VALUES (?, ?, ?, ?, ?)',
    [tabla, String(registroId), JSON.stringify(registro), userId, now]);
  return Number(ins.lastInsertRowid);
}

async function moverAPapelera(tx, tabla, pkValue, userId, now) {
  const def = PAPELERA[tabla];
  const row = await tx.get(`SELECT * FROM ${tabla} WHERE ${def.pk} = ?`, [pkValue]);
  if (!row) return null;
  const registro = {};
  for (const c of def.cols) registro[c] = row[c] === undefined ? null : row[c];
  const papeleraId = await guardarEnPapelera(tx, tabla, pkValue, registro, userId, now);
  await tx.run(`DELETE FROM ${tabla} WHERE ${def.pk} = ?`, [pkValue]);
  return { papeleraId, registro };
}

function esErrorDeClaveForanea(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23503' || /FOREIGN KEY constraint failed/i.test(msg) || /violates foreign key/i.test(msg)));
}

// Chequeos antes de restaurar, para no dejar datos inconsistentes (p. ej.
// dos conteos vigentes del mismo día). Tira ValidationError 409.
async function chequearRestauracion(tx, tabla, reg) {
  const def = PAPELERA[tabla];
  if (await tx.get(`SELECT 1 FROM ${tabla} WHERE ${def.pk} = ?`, [reg[def.pk]])) {
    fail(`Ese ${def.label} ya existe; no hace falta restaurarlo.`, 409);
  }
  if (tabla === 'conc_conteos' && !Number(reg.reemplazado)
    && await tx.get('SELECT 1 FROM conc_conteos WHERE sucursal_id = ? AND fecha = ? AND reemplazado = 0', [reg.sucursal_id, reg.fecha])) {
    fail(`Ya hay otro conteo vigente del ${fechaCorta(reg.fecha)} en esa sucursal. Eliminá ese primero si querés recuperar este.`, 409);
  }
  if (tabla === 'conc_ventas' && !Number(reg.reemplazado)
    && await tx.get('SELECT 1 FROM conc_ventas WHERE sucursal_id = ? AND desde = ? AND hasta = ? AND reemplazado = 0', [reg.sucursal_id, reg.desde, reg.hasta])) {
    fail(`Ya hay otras ventas cargadas del ${fechaCorta(reg.desde)} al ${fechaCorta(reg.hasta)} en esa sucursal. Eliminá esas primero si querés recuperar estas.`, 409);
  }
  if (tabla === 'conc_sucursal_codigos') {
    const otro = await tx.get('SELECT codigo FROM conc_sucursal_codigos WHERE sucursal_id = ?', [reg.sucursal_id]);
    if (otro) fail(`Esa sucursal ya tiene el código ${otro.codigo}.`, 409);
  }
}

async function restaurarDePapelera(tx, entrada, userId, now) {
  const reg = parseJson(entrada.registro_json, null);
  if (!reg) fail('La entrada de la papelera está dañada', 500);
  if (entrada.tabla === 'conc_recetas_linea') {
    const receta = await tx.get('SELECT comps_json FROM conc_recetas WHERE producto = ?', [reg.producto]);
    const comps = receta ? parseJson(receta.comps_json, []) : [];
    if (comps.some((k) => k.c === reg.c)) fail(`La receta de ${reg.producto} ya tiene ese insumo.`, 409);
    comps.push({ c: reg.c, q: reg.q === undefined ? null : reg.q });
    if (receta) {
      await tx.run('UPDATE conc_recetas SET comps_json = ?, updated_by = ?, updated_at = ? WHERE producto = ?', [JSON.stringify(comps), userId, now, reg.producto]);
    } else {
      await tx.run('INSERT INTO conc_recetas (producto, comps_json, revisada, created_by, created_at) VALUES (?, ?, 1, ?, ?)', [reg.producto, JSON.stringify(comps), userId, now]);
    }
    return reg;
  }
  const def = PAPELERA[entrada.tabla];
  if (!def || !def.cols) fail('Tipo de registro desconocido en la papelera', 500);
  await chequearRestauracion(tx, entrada.tabla, reg);
  const cols = def.cols.filter((c) => Object.prototype.hasOwnProperty.call(reg, c));
  await tx.run(
    `INSERT INTO ${entrada.tabla} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    cols.map((c) => reg[c]));
  return reg;
}

// Texto corto para listar una entrada de la papelera.
function resumenPapelera(tabla, reg, sucName) {
  const suc = (id) => sucName.get(Number(id)) || `sucursal #${id}`;
  switch (tabla) {
    case 'conc_costos': return `Costo de ${reg.codigo}: ${reg.costo} desde ${fechaCorta(reg.vigente_desde)}${Number(reg.anulado) ? ' (anulado)' : ''}`;
    case 'conc_conteos': return `Conteo de ${suc(reg.sucursal_id)} del ${fechaCorta(reg.fecha)} (${parseJson(reg.items_json, []).length} ítems)${Number(reg.reemplazado) ? ' · reemplazado' : ''}`;
    case 'conc_ventas': return `Ventas de ${suc(reg.sucursal_id)} del ${fechaCorta(reg.desde)} al ${fechaCorta(reg.hasta)}${Number(reg.reemplazado) ? ' · reemplazadas' : ''}`;
    case 'conc_ajustes': return `Ajuste de ${suc(reg.sucursal_id)} del ${fechaCorta(reg.fecha)} · ${reg.codigo} ${reg.descripcion || ''} → ${reg.valor === null ? 'valor del reporte' : reg.valor}`;
    case 'conc_sucursal_codigos': return `Código ${reg.codigo} → ${suc(reg.sucursal_id)}`;
    case 'conc_recetas_linea': return `Receta de ${reg.producto}: ${reg.c} × ${reg.q === null || reg.q === undefined ? 'sin cantidad' : reg.q}`;
    case 'conc_justificaciones': return `Justificación retirada de ${suc(reg.sucursal_id)} del ${fechaCorta(reg.fecha)} · ${reg.codigo} ${reg.descripcion || ''}: ${reg.cantidad} u`;
    default: return tabla;
  }
}

// Ronda C5: validación de sucursal/período y lectura de los datos del
// período, compartidas por GET /datos y las exportaciones a Excel (misma
// información en pantalla y en el archivo).
async function validarPeriodo(q) {
  let sid = null;
  if (q.sucursal_id) {
    sid = Number(q.sucursal_id);
    if (!Number.isInteger(sid) || sid <= 0 || !(await db.get('SELECT 1 FROM sucursales WHERE id = ? AND is_system = 0', [sid]))) fail('Sucursal inválida');
  }
  const desde = q.desde || null;
  const hasta = q.hasta || null;
  if (desde && !isoDate(desde)) fail('La fecha "desde" no es válida (AAAA-MM-DD)');
  if (hasta && !isoDate(hasta)) fail('La fecha "hasta" no es válida (AAAA-MM-DD)');
  if (desde && hasta && desde > hasta) fail('"Desde" tiene que ser anterior o igual a "hasta"');
  return { sid, desde, hasta };
}

// =====================================================================
// Ronda C8 (docs/concesiones/PLAN-2.md): motivos y justificaciones
// =====================================================================
// efecto: el guardado al aprobar (ajuste C8); en las no aprobadas, el
// actual del motivo, solo como referencia (no cuentan en los números).
const JUST_COLS = `j.id, j.sucursal_id, j.fecha, j.codigo, j.descripcion, j.diferencia, j.cantidad, j.motivo_id,
  m.nombre AS motivo_nombre, CASE WHEN j.estado = 'aprobada' THEN COALESCE(j.efecto_aprobado, m.efecto) ELSE m.efecto END AS efecto,
  j.efecto_aprobado, m.efecto AS motivo_efecto, j.comentario, j.estado, j.motivo_rechazo, j.created_by, j.created_at,
  u.name AS created_by_name, j.resuelto_por, j.resuelto_at, ur.name AS resuelto_por_name`;
function justOut(j) {
  return {
    id: Number(j.id), sucursal_id: Number(j.sucursal_id), fecha: j.fecha, codigo: j.codigo, descripcion: j.descripcion,
    diferencia: Number(j.diferencia), cantidad: Number(j.cantidad), motivo_id: Number(j.motivo_id), motivo_nombre: j.motivo_nombre,
    efecto: j.efecto, efecto_aprobado: j.efecto_aprobado || null, motivo_efecto: j.motivo_efecto, comentario: j.comentario, estado: j.estado, motivo_rechazo: j.motivo_rechazo,
    created_by: j.created_by === null ? null : Number(j.created_by), created_at: j.created_at, created_by_name: j.created_by_name,
    resuelto_por: j.resuelto_por === null ? null : Number(j.resuelto_por), resuelto_at: j.resuelto_at, resuelto_por_name: j.resuelto_por_name,
  };
}
// Foto: mismo criterio que Mantenimiento (comprimida en el navegador,
// validada por contenido y tamaño, guardada como data URL).
const MAX_FOTO_JUST_BYTES = 2_800_000;

// Sucursales a las que el usuario tiene acceso en Concesiones: null = todas
// (Admin General y Directora); si no, las de user_sucursales.
async function alcanceSucursales(user) {
  if (!roles.CONC_SCOPED_ROLES.includes(user.role)) return null;
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [user.id]);
  return rows.map((r) => Number(r.sucursal_id));
}
function enAlcance(alcance, sid) { return alcance === null || alcance.includes(Number(sid)); }
async function exigirAlcance(user, sid) {
  const alcance = await alcanceSucursales(user);
  if (!enAlcance(alcance, sid)) fail('No tenés esa sucursal asignada.', 403);
  return alcance;
}

// Diferencia vigente de un ítem en el conteo vigente de un día: la del
// último ajuste manual si existe; si no, la del reporte (null = sin contar).
async function difVigente(sid, fecha, codigo, q = db) {
  const conteo = await q.get('SELECT id, items_json FROM conc_conteos WHERE sucursal_id = ? AND fecha = ? AND reemplazado = 0', [sid, fecha]);
  if (!conteo) return { conteo: null };
  const r = parseJson(conteo.items_json, []).find((x) => x.c === codigo);
  if (!r) return { conteo, row: null };
  const last = await q.get('SELECT valor FROM conc_ajustes WHERE sucursal_id = ? AND fecha = ? AND codigo = ? ORDER BY id DESC LIMIT 1', [sid, fecha, codigo]);
  const ajustada = !!(last && last.valor !== null && last.valor !== undefined);
  const contado = ajustada || (r.conteo !== null && r.conteo !== undefined);
  return { conteo, row: r, contado, ajustada, d: !contado ? null : (ajustada ? Number(last.valor) : Number(r.dif)) };
}

// Notificación del módulo (categoría 'concesiones', visible en la bandeja).
async function notificar(tx, { senderId, title, body, link, userIds }) {
  const ids = [...new Set(userIds.map(Number))].filter(Boolean);
  if (!ids.length) return null;
  const n = await tx.run("INSERT INTO notifications (sender_id, title, body, category, link_url) VALUES (?, ?, ?, 'concesiones', ?)", [senderId || null, title, body, link]);
  for (const uid of ids) await tx.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [n.lastInsertRowid, uid]);
  return Number(n.lastInsertRowid);
}
// Quiénes aprueban una justificación de esa sucursal: los Gerentes de
// Operaciones con la sucursal asignada y los Administradores Generales
// (activos).
async function aprobadoresDe(sid) {
  const rows = await db.all(`
    SELECT DISTINCT u.id FROM users u LEFT JOIN user_sucursales us ON us.user_id = u.id AND us.sucursal_id = ?
     WHERE u.active = 1 AND (u.role = 'admin_general' OR (u.role = 'gerente_operaciones' AND us.sucursal_id IS NOT NULL))`, [sid]);
  return rows.map((r) => Number(r.id));
}
function puedeAprobar(user, alcance, sid) {
  if (!roles.CONC_APRUEBA_ROLES.includes(user.role)) return false;
  return enAlcance(alcance, sid);
}
// Costo vigente a una fecha (mismo criterio que L.costAt), para los
// montos de la lista de justificaciones.
async function costosDe(codigos) {
  const out = {};
  if (!codigos.length) return out;
  const uniq = [...new Set(codigos)];
  const rows = await db.all(`SELECT id, codigo, costo, vigente_desde, anulado FROM conc_costos WHERE codigo IN (${uniq.map(() => '?').join(',')}) ORDER BY id`, uniq);
  for (const c of rows) (out[c.codigo] = out[c.codigo] || { hist: [] }).hist.push({ desde: c.vigente_desde, costo: Number(c.costo), anulado: !!Number(c.anulado) });
  return out;
}

async function leerDatos({ sid, desde, hasta }) {
  const conteoCols = `c.id, c.sucursal_id, c.fecha, c.responsable, c.archivo, c.items_json, c.created_at, u.name AS created_by_name
    FROM conc_conteos c LEFT JOIN users u ON u.id = c.created_by`;
  const w = ['c.reemplazado = 0'];
  const p = [];
  if (sid) { w.push('c.sucursal_id = ?'); p.push(sid); }
  if (desde) { w.push('c.fecha >= ?'); p.push(desde); }
  if (hasta) { w.push('c.fecha <= ?'); p.push(hasta); }
  const conteos = await db.all(`SELECT ${conteoCols} WHERE ${w.join(' AND ')} ORDER BY c.sucursal_id, c.fecha`, p);
  let anteriores = [];
  if (desde) {
    anteriores = await db.all(`SELECT ${conteoCols}
      WHERE c.reemplazado = 0 AND c.fecha < ?${sid ? ' AND c.sucursal_id = ?' : ''}
        AND c.fecha = (SELECT MAX(c2.fecha) FROM conc_conteos c2 WHERE c2.sucursal_id = c.sucursal_id AND c2.reemplazado = 0 AND c2.fecha < ?)
      ORDER BY c.sucursal_id`, sid ? [desde, sid, desde] : [desde, desde]);
  }

  const wv = ['v.reemplazado = 0'];
  const pv = [];
  if (sid) { wv.push('v.sucursal_id = ?'); pv.push(sid); }
  if (desde) { wv.push('v.hasta >= ?'); pv.push(desde); }
  if (hasta) { wv.push('v.desde <= ?'); pv.push(hasta); }
  const ventas = await db.all(`
    SELECT v.id, v.sucursal_id, v.desde, v.hasta, v.archivo, v.items_json, v.entradas_json, v.excluida, v.created_at, u.name AS created_by_name
      FROM conc_ventas v LEFT JOIN users u ON u.id = v.created_by
     WHERE ${wv.join(' AND ')} ORDER BY v.sucursal_id, v.desde, v.id`, pv);

  const desdeAjustes = anteriores.reduce((min, c) => (min === null || c.fecha < min ? c.fecha : min), desde);
  const wa = [];
  const pa = [];
  if (sid) { wa.push('a.sucursal_id = ?'); pa.push(sid); }
  if (desdeAjustes) { wa.push('a.fecha >= ?'); pa.push(desdeAjustes); }
  if (hasta) { wa.push('a.fecha <= ?'); pa.push(hasta); }
  const ajustes = await db.all(`
    SELECT a.id, a.sucursal_id, a.fecha, a.codigo, a.descripcion, a.conteo, a.stock, a.dif_reporte, a.valor, a.anterior, a.motivo,
           a.created_at, u.name AS created_by_name
      FROM conc_ajustes a LEFT JOIN users u ON u.id = a.created_by
     ${wa.length ? 'WHERE ' + wa.join(' AND ') : ''} ORDER BY a.id`, pa);

  // Ronda C8: justificaciones del mismo rango que los ajustes (sin la foto).
  // El efecto es el ACTUAL del motivo: si se cambia, cambian los números.
  const wj = [];
  const pj = [];
  if (sid) { wj.push('j.sucursal_id = ?'); pj.push(sid); }
  if (desdeAjustes) { wj.push('j.fecha >= ?'); pj.push(desdeAjustes); }
  if (hasta) { wj.push('j.fecha <= ?'); pj.push(hasta); }
  const justificaciones = await db.all(`
    SELECT ${JUST_COLS} FROM conc_justificaciones j
      JOIN conc_motivos m ON m.id = j.motivo_id
      LEFT JOIN users u ON u.id = j.created_by LEFT JOIN users ur ON ur.id = j.resuelto_por
     ${wj.length ? 'WHERE ' + wj.join(' AND ') : ''} ORDER BY j.id`, pj);

  const conteoOut = (c, anterior) => ({
    id: c.id, sucursal_id: c.sucursal_id, fecha: c.fecha, responsable: c.responsable, archivo: c.archivo,
    rows: parseJson(c.items_json, []), anterior, created_at: c.created_at, created_by_name: c.created_by_name,
  });
  return {
    sucursal_id: sid, desde, hasta,
    conteos: [...anteriores.map((c) => conteoOut(c, true)), ...conteos.map((c) => conteoOut(c, false))],
    ventas: ventas.map((v) => ({
      id: v.id, sucursal_id: v.sucursal_id, desde: v.desde, hasta: v.hasta, archivo: v.archivo,
      rows: parseJson(v.items_json, []), entradas: parseJson(v.entradas_json, null), excluida: !!Number(v.excluida),
      created_at: v.created_at, created_by_name: v.created_by_name,
    })),
    ajustes,
    justificaciones: justificaciones.map(justOut),
  };
}

// =====================================================================
// Ronda C5: exportaciones a Excel
// =====================================================================

// Catálogo, costos, recetas y modo (lo mismo que /meta, en crudo) + los
// códigos contados alguna vez (ítems que necesitan costo).
async function leerBaseExport() {
  const [productos, costos, recetas, modoRow, conteos] = await Promise.all([
    db.all('SELECT codigo, descripcion, precio_lista, linea, grupo, tipo, unidad FROM conc_productos'),
    db.all('SELECT id, codigo, costo, vigente_desde, anulado, motivo FROM conc_costos'),
    db.all('SELECT producto, comps_json, revisada FROM conc_recetas'),
    db.get("SELECT valor_json FROM conc_config WHERE clave = 'modo'"),
    db.all('SELECT items_json FROM conc_conteos WHERE reemplazado = 0 ORDER BY sucursal_id, fecha'),
  ]);
  const contados = new Map();
  for (const c of conteos) for (const r of parseJson(c.items_json, [])) if (r && r.c && !contados.has(r.c)) contados.set(r.c, r.d || '');
  return { productos, costos, recetas, modo: parseJson(modoRow && modoRow.valor_json, 'sumar'), contados: [...contados.entries()].map(([c, d]) => ({ c, d })) };
}

async function etiquetaSucursal(sid) {
  if (!sid) return null;
  const s = await db.get(`SELECT s.name, c.codigo FROM sucursales s LEFT JOIN conc_sucursal_codigos c ON c.sucursal_id = s.id WHERE s.id = ?`, [sid]);
  return s ? (s.codigo ? `${s.codigo} - ${s.name}` : s.name) : null;
}

function enviarXlsx(res, filename, sheets) {
  const buf = buildXlsxBuffer(sheets);
  res.writeHead(200, {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': buf.length,
  });
  res.end(buf);
}

function register(router) {
  const CONC = roles.CONC_ROLES;

  // Descarga del Resumen: ?sucursal_id= (vacío = todas) &desde= &hasta=.
  router.get('/api/concesiones/export/resumen', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const per = await validarPeriodo(req.query || {});
    if (!per.desde || !per.hasta) fail('Indicá el período (desde y hasta)');
    const [base, datos, label] = await Promise.all([leerBaseExport(), leerDatos(per), etiquetaSucursal(per.sid)]);
    const S = EXP.buildState({ ...base, datos });
    const sucsRes = per.sid ? [per.sid] : (await db.all('SELECT sucursal_id FROM conc_sucursal_codigos')).map((x) => Number(x.sucursal_id));
    const out = EXP.resumenSheets(S, { desde: per.desde, hasta: per.hasta, cine: per.sid || '', sucursalLabel: label, contados: base.contados, hoy: todayAR(), sucs: sucsRes });
    await audit.log(req, { action: 'data_export', targetType: 'conc_resumen', detail: `exportó el resumen de Concesiones (${label || 'todas las sucursales'}, ${per.desde} a ${per.hasta})` });
    enviarXlsx(res, `diferencias_candy_${per.desde}_a_${per.hasta}.xlsx`, out.sheets);
  }));

  // Descarga de Diferencias diarias: ?sucursal_id= (obligatoria) &desde= &hasta=.
  router.get('/api/concesiones/export/diarias', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const per = await validarPeriodo(req.query || {});
    if (!per.sid) fail('Elegí una sucursal');
    if (!per.desde || !per.hasta) fail('Indicá el período (desde y hasta)');
    const [base, datos, label] = await Promise.all([leerBaseExport(), leerDatos(per), etiquetaSucursal(per.sid)]);
    const S = EXP.buildState({ ...base, datos });
    const out = EXP.diariasSheets(S, { desde: per.desde, hasta: per.hasta, cine: per.sid, sucursalLabel: label, ajustesPeriodo: datos.ajustes });
    const cod = (label && /^\d{3}/.test(label)) ? label.slice(0, 3) : String(per.sid);
    await audit.log(req, { action: 'data_export', targetType: 'conc_diarias', detail: `exportó las diferencias diarias de Concesiones (${label}, ${per.desde} a ${per.hasta})` });
    enviarXlsx(res, `diferencias_diarias_${cod}_${per.desde}_a_${per.hasta}.xlsx`, out.sheets);
  }));

  // Ronda C7 (docs/concesiones/PLAN-2.md): descarga de los reportes R1 a R4.
  // ?r=stock|insumos|composicion|rendimiento &sucursales=1,2 (una o más) y:
  //  - stock: &fecha= &dato=conteo|stock|diferencia [&tipo= &q=]
  //  - insumos, composicion: &desde= &hasta=
  //  - rendimiento: &a_desde= &a_hasta= &b_desde= &b_hasta=
  // Mismo cálculo que la pantalla (public/js/concesiones-reportes.js).
  router.get('/api/concesiones/export/reporte', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const q = req.query || {};
    const r = q.r;
    if (!['stock', 'insumos', 'composicion', 'rendimiento'].includes(r)) fail('Reporte desconocido');
    const ids = String(q.sucursales || '').split(',').map((s) => s.trim()).filter(Boolean).map(Number);
    if (!ids.length) fail('Elegí al menos una sucursal');
    if (ids.length > 50 || ids.some((n) => !Number.isInteger(n) || n <= 0)) fail('Sucursales inválidas');
    const sucs = [...new Set(ids)];
    for (const id of sucs) await sucursalHabilitada(id);
    const fechaOk = (s, campo) => { if (!isoDate(s)) fail(`${campo}: la fecha no es válida (AAAA-MM-DD)`); return s; };
    const periodo = (d, h, nombre) => {
      fechaOk(d, `${nombre} desde`); fechaOk(h, `${nombre} hasta`);
      if (d > h) fail(`${nombre}: "desde" tiene que ser anterior o igual a "hasta"`);
      return { desde: d, hasta: h };
    };
    let rango; let A; let B; let P;
    if (r === 'stock') { fechaOk(q.fecha, 'Fecha'); rango = { desde: q.fecha, hasta: q.fecha }; }
    else if (r === 'rendimiento') {
      A = periodo(q.a_desde, q.a_hasta, 'Período A'); B = periodo(q.b_desde, q.b_hasta, 'Período B');
      rango = { desde: A.desde < B.desde ? A.desde : B.desde, hasta: A.hasta > B.hasta ? A.hasta : B.hasta };
    } else { P = periodo(q.desde, q.hasta, 'Período'); rango = P; }
    const dato = q.dato || 'conteo';
    if (r === 'stock' && !['conteo', 'stock', 'diferencia'].includes(dato)) fail('Dato inválido');
    const [base, datos, sucRows] = await Promise.all([
      leerBaseExport(), leerDatos({ sid: null, desde: rango.desde, hasta: rango.hasta }),
      db.all('SELECT s.id, s.name, c.codigo FROM sucursales s LEFT JOIN conc_sucursal_codigos c ON c.sucursal_id = s.id'),
    ]);
    const S = EXP.buildState({ ...base, datos });
    const labelMap = new Map(sucRows.map((s) => [Number(s.id), s.codigo ? `${s.codigo} - ${s.name}` : s.name]));
    const sucursalLabel = (id) => labelMap.get(Number(id)) || `Sucursal #${id}`;
    const sucursalesTxt = sucs.map(sucursalLabel).join(', ');
    let sheets; let nombre;
    if (r === 'stock') {
      const out = CR.stockDelDia(S, { fecha: q.fecha, sucs, dato });
      const tipo = ['Insumo', 'Reventa', 'Combo'].includes(q.tipo) ? q.tipo : '';
      const busca = typeof q.q === 'string' ? q.q.trim().slice(0, 100) : '';
      const nq = L.norm(busca);
      out.rows = out.rows.filter((x) => (!tipo || x.tipo === tipo) && (!nq || L.norm(x.d).includes(nq) || L.norm(x.c).includes(nq)));
      sheets = EXP.stockSheets(out, { sucursalLabel, tipo, q: busca });
      nombre = `stock_del_dia_${q.fecha}.xlsx`;
    } else if (r === 'insumos') {
      sheets = EXP.insumosSheets(CR.insumosVendidos(S, { ...P, sucs, contados: base.contados }), { sucursalesTxt });
      nombre = `insumos_vendidos_${P.desde}_a_${P.hasta}.xlsx`;
    } else if (r === 'composicion') {
      sheets = EXP.composicionSheets(CR.composicionVentas(S, { ...P, sucs }), { sucursalesTxt });
      nombre = `composicion_ventas_${P.desde}_a_${P.hasta}.xlsx`;
    } else {
      sheets = EXP.rendimientoSheets(CR.rendimientoPeriodos(S, { sucs, A, B }), { sucursalesTxt });
      nombre = `rendimiento_${A.desde}_${A.hasta}_vs_${B.desde}_${B.hasta}.xlsx`;
    }
    await audit.log(req, { action: 'data_export', targetType: 'conc_reporte', detail: `exportó el reporte "${r}" de Concesiones (${sucursalesTxt}, ${rango.desde} a ${rango.hasta})` });
    enviarXlsx(res, nombre, sheets);
  }));

  // Planilla de costos para completar y volver a subir en Importar.
  router.get('/api/concesiones/export/costos', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const base = await leerBaseExport();
    const S = EXP.buildState({ ...base, datos: { conteos: [], ventas: [], ajustes: [] } });
    await audit.log(req, { action: 'data_export', targetType: 'conc_costos', detail: 'descargó la planilla de costos de Concesiones' });
    enviarXlsx(res, 'costos_candy.xlsx', [{ name: 'Costos', rows: EXP.costosRows(S, base.contados, todayAR()) }]);
  }));

  // Pasar los datos de una copia (.json) del sistema anterior. Solo
  // Administrador General. Body: { nombre, copia: {...} }. Todo en una
  // transacción; se puede correr de nuevo sin duplicar nada.
  router.post('/api/concesiones/restaurar-copia', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_COPIA_ROLES);
    if (!user) return;
    const b = req.body || {};
    const nombre = typeof b.nombre === 'string' ? b.nombre.trim().slice(0, 255) : 'copia.json';
    let informe;
    try {
      informe = await db.transaction((tx) => pasarCopia(tx, b.copia, user.id));
    } catch (e) {
      if (e instanceof ValidationError) throw e;
      // Errores de formato de la copia (validarCopia) o datos que la base
      // rechaza: no se pasó nada (la transacción se deshizo).
      fail(`${nombre}: no se pasó ningún dato (${e.message})`);
    }
    const r = informe;
    await audit.log(req, {
      action: 'conc_restaurar_copia', targetType: 'conc_copia',
      detail: `${nombre}: conteos ${r.conteos.pasados}, ventas ${r.ventas.pasados}, costos ${r.costos.registros_pasados} (${r.costos.items_pasados} ítems), recetas ${r.recetas.pasados}, ajustes ${r.ajustes.registros_pasados}, productos ${r.productos.pasados}, códigos ${r.codigos.pasados}`,
    });
    res.json({ ok: true, archivo: nombre, informe });
  }));

  // Importar un reporte: { nombre, contenido (base64) }. El tipo se detecta
  // por el contenido (L.detect), no por el nombre del archivo.
  router.post('/api/concesiones/importar', handle(async (req, res) => {
    // Ronda C8: también el Supervisor, pero solo el conteo diario de sus
    // sucursales (el resto de los reportes, 403).
    const user = requireRole(req, res, roles.CONC_CONTEO_ROLES);
    if (!user) return;
    const body = req.body || {};
    const nombre = typeof body.nombre === 'string' ? body.nombre.trim().slice(0, 255) : '';
    if (!nombre) fail('Falta el nombre del archivo');
    if (typeof body.contenido !== 'string' || !body.contenido) fail(`${nombre}: el archivo está vacío.`);
    const buf = Buffer.from(body.contenido, 'base64');
    if (!buf.length) fail(`${nombre}: el archivo está vacío.`);

    let aoa;
    try {
      aoa = readReportAoa(buf).aoa;
    } catch (e) {
      fail(`${nombre}: no se pudo leer el archivo (${e.message}).`);
    }
    const tipo = L.detect(aoa);
    if (!CONC.includes(user.role) && tipo !== 'conteo') fail(`${nombre}: solo podés importar el conteo diario.`, 403);
    let out;
    if (tipo === 'conteo') out = await importarConteo(req, user, aoa, nombre);
    else if (tipo === 'catalogo') out = await importarCatalogo(req, user, aoa, nombre);
    else if (tipo === 'costos') out = await importarCostos(req, user, aoa, nombre);
    else if (tipo === 'ventas') out = leerVentas(aoa, nombre);
    else fail(`${nombre}: no reconozco este reporte. Subí el conteo de stock, la consulta de productos, el dashboard de ventas o la planilla de costos.`);
    res.json(out);
  }));

  // Datos base para armar la pantalla: sucursales habilitadas (las que
  // tienen código de reporte) con su código, modo de cálculo, catálogo,
  // costos y recetas.
  router.get('/api/concesiones/meta', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;

    const sucursales = await db.all(`
      SELECT c.codigo, s.id, s.name, s.display_order
        FROM conc_sucursal_codigos c
        JOIN sucursales s ON s.id = c.sucursal_id
       WHERE s.is_system = 0
       ORDER BY c.codigo`);
    const modoRow = await db.get("SELECT valor_json FROM conc_config WHERE clave = 'modo'");
    const productos = await db.all('SELECT codigo, descripcion, precio_lista, linea, grupo, tipo, unidad FROM conc_productos ORDER BY codigo');
    const costos = await db.all(`
      SELECT id, codigo, costo, vigente_desde, anulado, anulado_at, motivo, original_json, created_at
        FROM conc_costos ORDER BY codigo, vigente_desde, id`);
    const recetas = await db.all('SELECT producto, comps_json, revisada FROM conc_recetas ORDER BY producto');

    // Ronda C3: todas las sucursales (para asociar códigos de reporte en
    // "Cómo se calcula").
    const disponibles = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0 ORDER BY display_order, name');

    res.json({
      sucursales: sucursales.map((s) => ({ id: s.id, name: s.name, codigo: s.codigo, display_order: s.display_order })),
      sucursales_disponibles: disponibles,
      modo: parseJson(modoRow && modoRow.valor_json, 'sumar'),
      productos,
      costos: costos.map((c) => ({ ...c, anulado: !!Number(c.anulado), original: parseJson(c.original_json, null), original_json: undefined })),
      recetas: recetas.map((r) => ({ producto: r.producto, comps: parseJson(r.comps_json, []), revisada: !!Number(r.revisada) })),
    });
  }));

  // ---------------- Datos del período ----------------
  // Conteos vigentes del período + el último conteo anterior al período de
  // cada sucursal (lo necesita el modo "variación"; viene con anterior:true),
  // ventas que se superponen con el período y ajustes (todo el historial)
  // desde el primer conteo devuelto. Sin sucursal_id = todas. Sin desde/hasta
  // = sin límite por ese lado.
  router.get('/api/concesiones/datos', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    res.json(await leerDatos(await validarPeriodo(req.query || {})));
  }));

  // ---------------- Lo cargado (Ronda C4) ----------------
  // Lista liviana para las pantallas: conteos vigentes SIN el detalle de
  // ítems (solo cantidades), los códigos que se contaron alguna vez (ítems
  // que necesitan costo) y las ventas vigentes con sus renglones (son pocas:
  // una por semana o mes; las usan el listado de Importar y el costo sugerido
  // de Costos).
  router.get('/api/concesiones/cargas', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const conteos = await db.all(`
      SELECT c.id, c.sucursal_id, c.fecha, c.responsable, c.archivo, c.items_json, c.created_at, u.name AS created_by_name
        FROM conc_conteos c LEFT JOIN users u ON u.id = c.created_by
       WHERE c.reemplazado = 0 ORDER BY c.sucursal_id, c.fecha`);
    const contados = new Map();
    const conteosOut = conteos.map((c) => {
      const rows = parseJson(c.items_json, []);
      for (const r of rows) if (r && r.c && !contados.has(r.c)) contados.set(r.c, r.d || '');
      return {
        id: c.id, sucursal_id: c.sucursal_id, fecha: c.fecha, responsable: c.responsable, archivo: c.archivo,
        items: rows.length,
        con_diferencia: rows.filter((r) => r.conteo !== null && r.conteo !== undefined && r.dif).length,
        sin_contar: rows.filter((r) => r.conteo === null || r.conteo === undefined).length,
        created_at: c.created_at, created_by_name: c.created_by_name,
      };
    });
    const ventas = await db.all(`
      SELECT v.id, v.sucursal_id, v.desde, v.hasta, v.archivo, v.items_json, v.entradas_json, v.excluida, v.created_at, u.name AS created_by_name
        FROM conc_ventas v LEFT JOIN users u ON u.id = v.created_by
       WHERE v.reemplazado = 0 ORDER BY v.desde DESC, v.id DESC`);
    res.json({
      conteos: conteosOut,
      contados: [...contados.entries()].map(([c, d]) => ({ c, d })),
      ventas: ventas.map((v) => ({
        id: v.id, sucursal_id: v.sucursal_id, desde: v.desde, hasta: v.hasta, archivo: v.archivo,
        rows: parseJson(v.items_json, []), entradas: parseJson(v.entradas_json, null), excluida: !!Number(v.excluida),
        created_at: v.created_at, created_by_name: v.created_by_name,
      })),
    });
  }));

  // ---------------- Ventas ----------------
  // Guarda las ventas leídas por /importar con su período y sucursal. Si ya
  // había ventas de la misma sucursal y el mismo período, quedan marcadas
  // como reemplazadas (no se borran).
  router.post('/api/concesiones/ventas', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const b = req.body || {};
    const suc = await sucursalHabilitada(b.sucursal_id);
    if (!isoDate(b.desde) || !isoDate(b.hasta)) fail('Indicá el período completo (desde y hasta).');
    if (b.desde > b.hasta) fail('Revisá las fechas: "desde" tiene que ser anterior a "hasta".');
    const rows = validarRenglonesVentas(b.rows);
    let entradas = null;
    if (b.entradas !== null && b.entradas !== undefined) {
      if (typeof b.entradas !== 'object') fail('Entradas inválidas');
      entradas = { q: numOrNull(b.entradas.q, 'Entradas: cantidad'), v: numOrNull(b.entradas.v, 'Entradas: valor') };
    }
    const archivo = textoOpcional(b.archivo, 255, 'Archivo');
    const now = nowIso();
    const out = await db.transaction(async (tx) => {
      const prev = await tx.all('SELECT id FROM conc_ventas WHERE sucursal_id = ? AND desde = ? AND hasta = ? AND reemplazado = 0', [suc.id, b.desde, b.hasta]);
      for (const x of prev) await tx.run('UPDATE conc_ventas SET reemplazado = 1, updated_by = ?, updated_at = ? WHERE id = ?', [user.id, now, x.id]);
      const ins = await tx.run(
        `INSERT INTO conc_ventas (sucursal_id, desde, hasta, archivo, items_json, entradas_json, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [suc.id, b.desde, b.hasta, archivo, JSON.stringify(rows), entradas ? JSON.stringify(entradas) : null, user.id, now]);
      return { id: Number(ins.lastInsertRowid), reemplazadas: prev.map((x) => Number(x.id)) };
    });
    await audit.log(req, {
      action: 'conc_ventas_guardar', targetType: 'conc_ventas', targetId: out.id,
      detail: `${suc.name} ${b.desde} a ${b.hasta}: ${rows.length} renglones${out.reemplazadas.length ? `, reemplazó #${out.reemplazadas.join(', #')}` : ''}`,
    });
    res.json({ ok: true, ...out, mensaje: 'Ventas guardadas' + (out.reemplazadas.length ? ' (reemplazaron a las del mismo período)' : '') });
  }));

  // Excluir / volver a incluir unas ventas en el cálculo.
  router.patch('/api/concesiones/ventas/:id', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const id = idParam(req);
    const b = req.body || {};
    if (typeof b.excluida !== 'boolean') fail('Indicá excluida: true o false');
    const row = await db.get('SELECT id FROM conc_ventas WHERE id = ?', [id]);
    if (!row) fail('No existen esas ventas', 404);
    await db.run('UPDATE conc_ventas SET excluida = ?, updated_by = ?, updated_at = ? WHERE id = ?', [b.excluida ? 1 : 0, user.id, nowIso(), id]);
    await audit.log(req, { action: b.excluida ? 'conc_ventas_excluir' : 'conc_ventas_incluir', targetType: 'conc_ventas', targetId: id });
    res.json({ ok: true, mensaje: b.excluida ? 'Ventas excluidas del cálculo' : 'Ventas incluidas' });
  }));

  // ---------------- Costos ----------------
  router.post('/api/concesiones/costos', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const b = req.body || {};
    const prod = await productoExistente(b.codigo);
    const costo = numOrNull(b.costo, 'Costo');
    if (costo === null || costo < 0) fail('Escribí un costo válido.');
    if (!fechaCostoValida(b.vigente_desde, todayAR())) fail(MSG_FECHA_COSTO);
    const now = nowIso();
    const r = await db.transaction((tx) => agregarCosto(tx, user.id, now, prod.codigo, costo, b.vigente_desde));
    if (!r.igual) {
      await audit.log(req, {
        action: 'conc_costo_agregar', targetType: 'conc_costos', targetId: r.id,
        detail: `${prod.codigo}: ${costo} desde ${b.vigente_desde}${r.anulados ? ` (anuló ${r.anulados} con la misma fecha)` : ''}`,
      });
    }
    res.json({ ok: true, ...r, mensaje: r.igual ? 'Ese costo ya estaba cargado con esa fecha' : `Costo guardado desde el ${fechaCorta(b.vigente_desde)}` });
  }));

  // Corregir ({costo, vigente_desde}: guarda el valor original la primera
  // vez) o anular/reactivar ({anulado: true|false, motivo?}).
  router.patch('/api/concesiones/costos/:id', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const id = idParam(req);
    const b = req.body || {};
    const row = await db.get('SELECT * FROM conc_costos WHERE id = ?', [id]);
    if (!row) fail('No existe ese costo', 404);
    const now = nowIso();
    const corrige = b.costo !== undefined || b.vigente_desde !== undefined;
    const anula = b.anulado !== undefined;
    if (corrige === anula) fail('Indicá una corrección (costo y fecha) o anulado: true/false, no las dos cosas.');

    if (corrige) {
      const costo = numOrNull(b.costo, 'Costo');
      if (costo === null || costo < 0) fail('Escribí un costo válido.');
      if (!fechaCostoValida(b.vigente_desde, todayAR())) fail(MSG_FECHA_COSTO);
      const original = row.original_json || JSON.stringify({ desde: row.vigente_desde, costo: row.costo });
      await db.run(
        'UPDATE conc_costos SET costo = ?, vigente_desde = ?, original_json = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [costo, b.vigente_desde, original, user.id, now, id]);
      await audit.log(req, {
        action: 'conc_costo_corregir', targetType: 'conc_costos', targetId: id,
        detail: `${row.codigo}: ${row.costo} desde ${row.vigente_desde} → ${costo} desde ${b.vigente_desde}`,
      });
      res.json({ ok: true, mensaje: 'Corrección guardada' });
      return;
    }

    if (typeof b.anulado !== 'boolean') fail('Indicá anulado: true o false');
    if (b.anulado) {
      const motivo = textoOpcional(b.motivo, 300, 'Motivo');
      await db.run('UPDATE conc_costos SET anulado = 1, anulado_at = ?, motivo = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [now, motivo, user.id, now, id]);
    } else {
      // Un costo que vino anulado por fecha inválida del sistema anterior
      // (vigente_desde puesto en 2020-01-01) no se puede reactivar sin antes
      // corregirle la fecha: si no, regiría desde una fecha inventada.
      if (/^fecha inválida/i.test(row.motivo || '') && !row.original_json) {
        fail('Ese costo tenía una fecha inválida: corregí la fecha antes de reactivarlo.');
      }
      await db.run('UPDATE conc_costos SET anulado = 0, anulado_at = NULL, motivo = NULL, updated_by = ?, updated_at = ? WHERE id = ?',
        [user.id, now, id]);
    }
    await audit.log(req, {
      action: b.anulado ? 'conc_costo_anular' : 'conc_costo_reactivar', targetType: 'conc_costos', targetId: id,
      detail: `${row.codigo}: ${row.costo} desde ${row.vigente_desde}${row.motivo && !b.anulado ? ` (motivo anterior: ${row.motivo})` : ''}`,
    });
    res.json({ ok: true, mensaje: b.anulado ? 'Costo anulado: queda en el historial pero no se usa' : 'Costo reactivado' });
  }));

  // Unidad de un ítem (u, kg, lt...).
  router.patch('/api/concesiones/productos/:codigo', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const prod = await productoExistente(req.params.codigo);
    const unidad = textoOpcional((req.body || {}).unidad, 20, 'Unidad');
    await db.run('UPDATE conc_productos SET unidad = ?, updated_by = ?, updated_at = ? WHERE codigo = ?', [unidad, user.id, nowIso(), prod.codigo]);
    await audit.log(req, { action: 'conc_producto_unidad', targetType: 'conc_productos', detail: `${prod.codigo}: "${prod.unidad || ''}" → "${unidad || ''}"` });
    res.json({ ok: true, unidad });
  }));

  // ---------------- Recetas ----------------
  // Guarda la receta completa de un producto: { comps: [{c, q}], revisada }.
  // Una línea vacía ({c:''}) se permite (es la que se agrega antes de elegir
  // el insumo). Los insumos que estaban y ya no están pasan a la papelera,
  // uno por línea, y se pueden restaurar.
  router.put('/api/concesiones/recetas/:producto', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const prod = await productoExistente(req.params.producto);
    const b = req.body || {};
    if (!Array.isArray(b.comps)) fail('La receta tiene que traer la lista de insumos (comps)');
    if (b.comps.length > 100) fail('Demasiados insumos en la receta');
    if (b.revisada !== undefined && typeof b.revisada !== 'boolean') fail('revisada tiene que ser true o false');
    const vistos = new Set();
    const comps = [];
    for (const [i, k] of b.comps.entries()) {
      if (!k || typeof k !== 'object') fail(`Línea ${i + 1} de la receta inválida`);
      const c = typeof k.c === 'string' || typeof k.c === 'number' ? String(k.c).trim() : '';
      const q = numOrNull(k.q, `Línea ${i + 1}: cantidad`);
      if (q !== null && q < 0) fail(`Línea ${i + 1}: la cantidad no puede ser negativa`);
      if (c) {
        if (c === prod.codigo) fail('Un producto no puede ser insumo de sí mismo');
        if (vistos.has(c)) fail(`El insumo ${c} está repetido en la receta`);
        vistos.add(c);
        if (!(await db.get('SELECT 1 FROM conc_productos WHERE codigo = ?', [c]))) fail(`El insumo ${c} no está en el catálogo`);
      }
      comps.push({ c, q });
    }
    const now = nowIso();
    const out = await db.transaction(async (tx) => {
      const actual = await tx.get('SELECT comps_json, revisada FROM conc_recetas WHERE producto = ?', [prod.codigo]);
      const antes = actual ? parseJson(actual.comps_json, []) : [];
      const quitadas = antes.filter((k) => k && k.c && !vistos.has(k.c));
      for (const k of quitadas) {
        await guardarEnPapelera(tx, 'conc_recetas_linea', prod.codigo, { producto: prod.codigo, c: k.c, q: k.q === undefined ? null : k.q }, user.id, now);
      }
      const revisada = b.revisada !== undefined ? b.revisada : (actual ? !!Number(actual.revisada) : true);
      if (actual) {
        await tx.run('UPDATE conc_recetas SET comps_json = ?, revisada = ?, updated_by = ?, updated_at = ? WHERE producto = ?',
          [JSON.stringify(comps), revisada ? 1 : 0, user.id, now, prod.codigo]);
      } else {
        await tx.run('INSERT INTO conc_recetas (producto, comps_json, revisada, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
          [prod.codigo, JSON.stringify(comps), revisada ? 1 : 0, user.id, now]);
      }
      return { revisada, quitadas: quitadas.length };
    });
    await audit.log(req, {
      action: 'conc_receta_guardar', targetType: 'conc_recetas',
      detail: `${prod.codigo}: ${comps.filter((k) => k.c).length} insumo(s)${out.quitadas ? `, ${out.quitadas} quitado(s) a la papelera` : ''}${out.revisada ? '' : ', sin revisar'}`,
    });
    res.json({ ok: true, producto: prod.codigo, comps, ...out });
  }));

  // ---------------- Ajustes de diferencias diarias ----------------
  // Siempre un registro nuevo (nunca se modifica el reporte ni un ajuste
  // anterior). valor: número = nueva diferencia; null = volver al valor del
  // reporte. Justificación obligatoria de al menos 10 caracteres.
  router.post('/api/concesiones/ajustes', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const b = req.body || {};
    const sid = Number(b.sucursal_id);
    if (!Number.isInteger(sid) || sid <= 0) fail('La sucursal es obligatoria');
    if (!isoDate(b.fecha)) fail('La fecha no es válida');
    const codigo = typeof b.codigo === 'string' || typeof b.codigo === 'number' ? String(b.codigo).trim() : '';
    if (!codigo) fail('Falta el código del ítem');
    const motivo = typeof b.motivo === 'string' ? b.motivo.trim() : '';
    if (motivo.length < 10) fail('Escribí una justificación de al menos 10 caracteres que explique el motivo.');
    if (motivo.length > 1000) fail('La justificación es demasiado larga (máximo 1000 caracteres).');
    if (!('valor' in b)) fail('Indicá la nueva diferencia (o null para volver al valor del reporte).');
    const revert = b.valor === null;
    const valor = revert ? null : numOrNull(b.valor, 'Nueva diferencia');
    if (!revert && valor === null) fail('Escribí la nueva diferencia como número (negativo si es faltante).');

    const conteo = await db.get('SELECT id, items_json FROM conc_conteos WHERE sucursal_id = ? AND fecha = ? AND reemplazado = 0', [sid, b.fecha]);
    if (!conteo) fail('No hay un conteo de esa sucursal en esa fecha', 404);
    const r = parseJson(conteo.items_json, []).find((x) => x.c === codigo);
    if (!r) fail(`El conteo de ese día no tiene el ítem ${codigo}`);
    const last = await db.get('SELECT valor FROM conc_ajustes WHERE sucursal_id = ? AND fecha = ? AND codigo = ? ORDER BY id DESC LIMIT 1', [sid, b.fecha, codigo]);
    const anterior = last ? (last.valor === null || last.valor === undefined ? null : Number(last.valor)) : null;
    if (revert && anterior === null) fail('Esa diferencia no está ajustada: ya tiene el valor del reporte.');
    const prod = await db.get('SELECT descripcion FROM conc_productos WHERE codigo = ?', [codigo]);
    const now = nowIso();
    const ins = await db.run(
      `INSERT INTO conc_ajustes (sucursal_id, fecha, codigo, descripcion, conteo, stock, dif_reporte, valor, anterior, motivo, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [sid, b.fecha, codigo, (prod && prod.descripcion) || r.d || null, r.conteo, r.stock, r.dif, valor, anterior, motivo, user.id, now]);
    const id = Number(ins.lastInsertRowid);
    await audit.log(req, {
      action: 'conc_ajuste', targetType: 'conc_ajustes', targetId: id,
      detail: `sucursal #${sid} ${b.fecha} ${codigo}: ${anterior === null ? 'reporte' : anterior} → ${revert ? 'valor del reporte' : valor}. ${motivo}`,
    });
    res.json({ ok: true, id, anterior, valor, mensaje: revert ? 'Volvió al valor del reporte' : 'Ajuste guardado' });
  }));

  // ---------------- Configuración ----------------
  router.put('/api/concesiones/config/modo', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const modo = (req.body || {}).modo;
    if (modo !== 'sumar' && modo !== 'variacion') fail('El modo tiene que ser "sumar" o "variacion"');
    const now = nowIso();
    const prev = await db.get("SELECT valor_json FROM conc_config WHERE clave = 'modo'");
    if (prev) await db.run("UPDATE conc_config SET valor_json = ?, updated_by = ?, updated_at = ? WHERE clave = 'modo'", [JSON.stringify(modo), user.id, now]);
    else await db.run("INSERT INTO conc_config (clave, valor_json, updated_by, updated_at) VALUES ('modo', ?, ?, ?)", [JSON.stringify(modo), user.id, now]);
    await audit.log(req, { action: 'conc_config_modo', targetType: 'conc_config', detail: `${parseJson(prev && prev.valor_json, 'sumar')} → ${modo}` });
    res.json({ ok: true, modo, mensaje: 'Método actualizado' });
  }));

  // Asociar un código de reporte (3 dígitos) a una sucursal.
  router.put('/api/concesiones/sucursal-codigos/:codigo', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const raw = String(req.params.codigo || '').trim();
    if (!/^\d{1,3}$/.test(raw)) fail('El código tiene que tener hasta 3 dígitos');
    const codigo = raw.padStart(3, '0');
    const sid = Number((req.body || {}).sucursal_id);
    if (!Number.isInteger(sid) || sid <= 0) fail('La sucursal es obligatoria');
    const suc = await db.get('SELECT id, name FROM sucursales WHERE id = ? AND is_system = 0', [sid]);
    if (!suc) fail('Sucursal inválida');
    const otro = await db.get('SELECT codigo FROM conc_sucursal_codigos WHERE sucursal_id = ? AND codigo <> ?', [sid, codigo]);
    if (otro) fail(`${suc.name} ya tiene el código ${otro.codigo}. Quitale ese código primero.`);
    const now = nowIso();
    const actual = await db.get('SELECT sucursal_id FROM conc_sucursal_codigos WHERE codigo = ?', [codigo]);
    if (actual) {
      await db.run('UPDATE conc_sucursal_codigos SET sucursal_id = ?, updated_by = ?, updated_at = ? WHERE codigo = ?', [sid, user.id, now, codigo]);
    } else {
      await db.run('INSERT INTO conc_sucursal_codigos (codigo, sucursal_id, created_by, created_at) VALUES (?, ?, ?, ?)', [codigo, sid, user.id, now]);
    }
    await audit.log(req, {
      action: 'conc_codigo_sucursal', targetType: 'conc_sucursal_codigos',
      detail: `${codigo} → ${suc.name}${actual ? ` (antes sucursal #${actual.sucursal_id})` : ' (nuevo)'}`,
    });
    res.json({ ok: true, codigo, sucursal: suc });
  }));

  // Quitar un código de reporte (va a la papelera, se puede restaurar).
  router.delete('/api/concesiones/sucursal-codigos/:codigo', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const raw = String(req.params.codigo || '').trim();
    if (!/^\d{1,3}$/.test(raw)) fail('El código tiene que tener hasta 3 dígitos');
    const codigo = raw.padStart(3, '0');
    const out = await db.transaction((tx) => moverAPapelera(tx, 'conc_sucursal_codigos', codigo, user.id, nowIso()));
    if (!out) fail('Ese código no existe', 404);
    await audit.log(req, { action: 'conc_eliminar', targetType: 'conc_sucursal_codigos', detail: `código ${codigo} (papelera #${out.papeleraId})` });
    res.json({ ok: true, papelera_id: out.papeleraId, mensaje: 'Código quitado (está en la papelera)' });
  }));

  // ---------------- Papelera ----------------
  // Eliminar costos, conteos, ventas o ajustes: pasan a la papelera.
  for (const [ruta, tabla] of Object.entries(RUTA_A_TABLA)) {
    router.delete(`/api/concesiones/${ruta}/:id`, handle(async (req, res) => {
      const user = requireRole(req, res, CONC);
      if (!user) return;
      const id = idParam(req);
      const out = await db.transaction((tx) => moverAPapelera(tx, tabla, id, user.id, nowIso()));
      if (!out) fail(`No existe ese ${PAPELERA[tabla].label}`, 404);
      await audit.log(req, { action: 'conc_eliminar', targetType: tabla, targetId: id, detail: `papelera #${out.papeleraId}` });
      res.json({ ok: true, papelera_id: out.papeleraId, mensaje: `Se movió a la papelera: se puede restaurar.` });
    }));
  }

  // Lista: ?estado=pendientes (por defecto) | restaurados | todos; ?tabla=.
  router.get('/api/concesiones/papelera', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const q = req.query || {};
    const w = [];
    const p = [];
    const estado = q.estado || 'pendientes';
    if (estado === 'pendientes') w.push('pa.restaurado_at IS NULL');
    else if (estado === 'restaurados') w.push('pa.restaurado_at IS NOT NULL');
    else if (estado !== 'todos') fail('estado tiene que ser pendientes, restaurados o todos');
    if (q.tabla) {
      if (!PAPELERA[q.tabla]) fail('Tabla desconocida');
      w.push('pa.tabla = ?'); p.push(q.tabla);
    }
    const rows = await db.all(`
      SELECT pa.id, pa.tabla, pa.registro_id, pa.registro_json, pa.eliminado_at, pa.restaurado_at,
             ue.name AS eliminado_por_name, ur.name AS restaurado_por_name
        FROM conc_papelera pa
        LEFT JOIN users ue ON ue.id = pa.eliminado_por
        LEFT JOIN users ur ON ur.id = pa.restaurado_por
       ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
       ORDER BY pa.eliminado_at DESC, pa.id DESC LIMIT 500`, p);
    const sucName = new Map((await db.all('SELECT id, name FROM sucursales')).map((s) => [Number(s.id), s.name]));
    res.json({
      items: rows.map((r) => {
        const registro = parseJson(r.registro_json, null);
        return {
          id: r.id, tabla: r.tabla, tipo: (PAPELERA[r.tabla] || {}).label || r.tabla, registro_id: r.registro_id,
          resumen: registro ? resumenPapelera(r.tabla, registro, sucName) : '(registro dañado)',
          registro, eliminado_at: r.eliminado_at, eliminado_por_name: r.eliminado_por_name,
          restaurado_at: r.restaurado_at, restaurado_por_name: r.restaurado_por_name,
        };
      }),
    });
  }));

  router.post('/api/concesiones/papelera/:id/restaurar', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;
    const id = idParam(req);
    const now = nowIso();
    let reg;
    let entrada;
    try {
      ({ reg, entrada } = await db.transaction(async (tx) => {
        const e = await tx.get('SELECT * FROM conc_papelera WHERE id = ?', [id]);
        if (!e) fail('No existe esa entrada de la papelera', 404);
        if (e.restaurado_at) fail('Eso ya se restauró', 409);
        const r = await restaurarDePapelera(tx, e, user.id, now);
        await tx.run('UPDATE conc_papelera SET restaurado_por = ?, restaurado_at = ? WHERE id = ?', [user.id, now, id]);
        return { reg: r, entrada: e };
      }));
    } catch (e) {
      if (esErrorDeClaveForanea(e)) fail('No se puede restaurar: la sucursal o el usuario al que pertenecía ya no existen.', 409);
      if (isUniqueViolation(e)) fail('No se puede restaurar: ya existe un registro igual vigente.', 409);
      throw e;
    }
    const conId = (PAPELERA[entrada.tabla] || {}).pk === 'id';
    await audit.log(req, {
      action: 'conc_restaurar', targetType: entrada.tabla, targetId: conId ? Number(entrada.registro_id) : null,
      detail: `papelera #${id}${conId ? '' : ` (${entrada.registro_id})`}`,
    });
    res.json({ ok: true, tabla: entrada.tabla, registro: reg, mensaje: 'Restaurado' });
  }));

  // =====================================================================
  // Ronda C8: motivos, justificaciones y aprobación
  // =====================================================================

  // Qué puede hacer quien pregunta, sus sucursales, los motivos y los días
  // con conteo de sus sucursales. Sin costos ni recetas (el Supervisor y el
  // Gerente de Operaciones no los ven).
  router.get('/api/concesiones/just/meta', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_ACCESS_ROLES);
    if (!user) return;
    const alcance = await alcanceSucursales(user);
    const sucursales = (await db.all(`
      SELECT s.id, s.name, c.codigo FROM conc_sucursal_codigos c JOIN sucursales s ON s.id = c.sucursal_id
       WHERE s.is_system = 0 ORDER BY c.codigo`)).filter((x) => enAlcance(alcance, x.id))
      .map((x) => ({ id: Number(x.id), name: x.name, codigo: x.codigo }));
    const admMotivos = roles.CONC_MOTIVOS_ROLES.includes(user.role);
    const motivos = (await db.all('SELECT id, nombre, efecto, activo, orden FROM conc_motivos ORDER BY orden, nombre'))
      .filter((m) => admMotivos || Number(m.activo)).map((m) => ({ id: Number(m.id), nombre: m.nombre, efecto: m.efecto, activo: !!Number(m.activo), orden: Number(m.orden) }));
    const ids = sucursales.map((x) => x.id);
    const conteos = ids.length ? (await db.all(`SELECT sucursal_id, fecha FROM conc_conteos WHERE reemplazado = 0 AND sucursal_id IN (${ids.map(() => '?').join(',')}) ORDER BY fecha DESC`, ids))
      .map((x) => ({ sucursal_id: Number(x.sucursal_id), fecha: x.fecha })) : [];
    res.json({
      permisos: {
        completo: CONC.includes(user.role),
        importar: roles.CONC_CONTEO_ROLES.includes(user.role),
        justificar: roles.CONC_JUSTIFICAR_ROLES.includes(user.role),
        aprobar: roles.CONC_APRUEBA_ROLES.includes(user.role),
        motivos: admMotivos,
        montos: !roles.CONC_SCOPED_ROLES.includes(user.role) || user.role === 'gerente_operaciones',
      },
      sucursales, motivos, conteos,
    });
  }));

  // Ítems contados con diferencia distinta de 0 en el conteo vigente de un
  // día, con sus justificaciones (para justificar después de importar).
  router.get('/api/concesiones/just/conteo', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_ACCESS_ROLES);
    if (!user) return;
    const q = req.query || {};
    const sid = Number(q.sucursal_id);
    if (!Number.isInteger(sid) || sid <= 0) fail('La sucursal es obligatoria');
    if (!isoDate(q.fecha)) fail('La fecha no es válida');
    await exigirAlcance(user, sid);
    const conteo = await db.get('SELECT id, responsable, archivo, items_json FROM conc_conteos WHERE sucursal_id = ? AND fecha = ? AND reemplazado = 0', [sid, q.fecha]);
    if (!conteo) fail('No hay un conteo de esa sucursal en esa fecha', 404);
    const ajustes = await db.all('SELECT codigo, valor FROM conc_ajustes WHERE sucursal_id = ? AND fecha = ? ORDER BY id', [sid, q.fecha]);
    const ultimo = new Map(); for (const a of ajustes) ultimo.set(a.codigo, a.valor);
    const just = (await db.all(`SELECT ${JUST_COLS} FROM conc_justificaciones j JOIN conc_motivos m ON m.id = j.motivo_id
      LEFT JOIN users u ON u.id = j.created_by LEFT JOIN users ur ON ur.id = j.resuelto_por
      WHERE j.sucursal_id = ? AND j.fecha = ? ORDER BY j.id`, [sid, q.fecha])).map(justOut);
    const items = [];
    for (const r of parseJson(conteo.items_json, [])) {
      const v = ultimo.has(r.c) ? ultimo.get(r.c) : undefined;
      const ajustada = v !== undefined && v !== null;
      if (!ajustada && (r.conteo === null || r.conteo === undefined)) continue;
      const d = ajustada ? Number(v) : Number(r.dif);
      const js = just.filter((j) => j.codigo === r.c);
      if (!d && !js.length) continue;
      const usado = js.filter((j) => j.estado !== 'rechazada' && Math.sign(j.diferencia) === Math.sign(d)).reduce((a, j) => a + j.cantidad, 0);
      items.push({ c: r.c, d: r.d, conteo: r.conteo, stock: r.stock, dif: d, ajustada, disponible: Math.max(0, Math.round((Math.abs(d) - usado) * 1e6) / 1e6), justificaciones: js });
    }
    res.json({ sucursal_id: sid, fecha: q.fecha, responsable: conteo.responsable, archivo: conteo.archivo, items });
  }));

  // Cargar una justificación: motivo, cantidad (por defecto, toda la
  // diferencia; nunca más que lo que queda sin justificar), comentario y
  // foto obligatoria. Notifica a quienes aprueban.
  router.post('/api/concesiones/justificaciones', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_JUSTIFICAR_ROLES);
    if (!user) return;
    const b = req.body || {};
    const suc = await sucursalHabilitada(b.sucursal_id);
    await exigirAlcance(user, suc.id);
    if (!isoDate(b.fecha)) fail('La fecha no es válida');
    const codigo = typeof b.codigo === 'string' || typeof b.codigo === 'number' ? String(b.codigo).trim() : '';
    if (!codigo) fail('Falta el código del ítem');
    const motivo = await db.get('SELECT id, nombre, efecto, activo FROM conc_motivos WHERE id = ?', [Number(b.motivo_id)]);
    if (!motivo || !Number(motivo.activo)) fail('Elegí un motivo de la lista.');
    const cantidad = numOrNull(b.cantidad, 'Cantidad');
    if (cantidad === null || !(cantidad > 0)) fail('La cantidad justificada tiene que ser mayor que 0.');
    const comentario = textoOpcional(b.comentario, 500, 'Comentario');
    if (!b.foto) fail('La foto de prueba es obligatoria.');
    const errFoto = validateImageDataUrl(b.foto, { maxBytes: MAX_FOTO_JUST_BYTES });
    if (errFoto) fail(errFoto);
    const token = typeof b.request_token === 'string' && b.request_token ? b.request_token.slice(0, 100) : null;
    if (token) {
      const ya = await db.get('SELECT id FROM conc_justificaciones WHERE request_token = ?', [token]);
      if (ya) { res.json({ ok: true, id: Number(ya.id), idempotente: true }); return; }
    }
    const now = nowIso();
    let id;
    try {
      id = await db.transaction(async (tx) => {
        const v = await difVigente(suc.id, b.fecha, codigo, tx);
        if (!v.conteo) fail('No hay un conteo de esa sucursal en esa fecha', 404);
        if (!v.row) fail(`El conteo de ese día no tiene el ítem ${codigo}`);
        if (!v.contado) fail('Ese ítem no se contó ese día: no tiene diferencia para justificar.');
        if (!v.d) fail('Ese ítem no tiene diferencia ese día.');
        const previas = await tx.all("SELECT diferencia, cantidad FROM conc_justificaciones WHERE sucursal_id = ? AND fecha = ? AND codigo = ? AND estado <> 'rechazada'", [suc.id, b.fecha, codigo]);
        const usado = previas.filter((p) => Math.sign(Number(p.diferencia)) === Math.sign(v.d)).reduce((a, p) => a + Number(p.cantidad), 0);
        const disponible = Math.round((Math.abs(v.d) - usado) * 1e6) / 1e6;
        if (cantidad > disponible + 1e-9) fail(disponible > 0 ? `La cantidad no puede ser mayor que la diferencia sin justificar (${disponible}).` : 'Esa diferencia ya está justificada por completo.');
        const prod = await tx.get('SELECT descripcion FROM conc_productos WHERE codigo = ?', [codigo]);
        const desc = (prod && prod.descripcion) || v.row.d || null;
        const ins = await tx.run(
          `INSERT INTO conc_justificaciones (sucursal_id, fecha, codigo, descripcion, diferencia, cantidad, motivo_id, comentario, foto_data_url, request_token, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [suc.id, b.fecha, codigo, desc, v.d, cantidad, motivo.id, comentario, b.foto, token, user.id, now]);
        const nid = Number(ins.lastInsertRowid);
        const destinatarios = (await aprobadoresDe(suc.id)).filter((x) => x !== user.id);
        await notificar(tx, {
          senderId: user.id, userIds: destinatarios,
          title: `Justificación para revisar · ${suc.name}`,
          body: `${user.name} justificó ${cantidad} u de ${desc || codigo} (diferencia ${v.d}) del ${fechaCorta(b.fecha)} con el motivo "${motivo.nombre}".${comentario ? ' Comentario: ' + comentario : ''}`,
          link: '/concesiones.html?vista=justificaciones',
        });
        return nid;
      });
    } catch (e) {
      if (token && isUniqueViolation(e)) {
        const ya = await db.get('SELECT id FROM conc_justificaciones WHERE request_token = ?', [token]);
        if (ya) { res.json({ ok: true, id: Number(ya.id), idempotente: true }); return; }
      }
      throw e;
    }
    await audit.log(req, { action: 'conc_justificacion_cargar', targetType: 'conc_justificaciones', targetId: id, detail: `${suc.name} ${b.fecha} ${codigo}: ${cantidad} u, motivo "${motivo.nombre}"` });
    res.json({ ok: true, id, mensaje: 'Justificación cargada: queda pendiente de aprobación' });
  }));

  // Lista con filtros: sucursal_id, desde, hasta, motivo_id, estado, codigo
  // (código o descripción), created_by. Cada uno ve solo sus sucursales. Los
  // montos ($ a costo) no se mandan al Supervisor (no ve costos).
  async function listarJustificaciones(user, q) {
    const alcance = await alcanceSucursales(user);
    const w = []; const p = [];
    if (q.sucursal_id) { const sid = Number(q.sucursal_id); if (!enAlcance(alcance, sid)) fail('No tenés esa sucursal asignada.', 403); w.push('j.sucursal_id = ?'); p.push(sid); }
    else if (alcance !== null) { if (!alcance.length) return { items: [], montos: false }; w.push(`j.sucursal_id IN (${alcance.map(() => '?').join(',')})`); p.push(...alcance); }
    if (q.desde) { if (!isoDate(q.desde)) fail('La fecha "desde" no es válida'); w.push('j.fecha >= ?'); p.push(q.desde); }
    if (q.hasta) { if (!isoDate(q.hasta)) fail('La fecha "hasta" no es válida'); w.push('j.fecha <= ?'); p.push(q.hasta); }
    if (q.motivo_id) { w.push('j.motivo_id = ?'); p.push(Number(q.motivo_id)); }
    if (q.estado) { if (!['pendiente', 'aprobada', 'rechazada'].includes(q.estado)) fail('Estado inválido'); w.push('j.estado = ?'); p.push(q.estado); }
    if (q.created_by) { w.push('j.created_by = ?'); p.push(Number(q.created_by)); }
    let items = (await db.all(`SELECT ${JUST_COLS} FROM conc_justificaciones j JOIN conc_motivos m ON m.id = j.motivo_id
      LEFT JOIN users u ON u.id = j.created_by LEFT JOIN users ur ON ur.id = j.resuelto_por
      ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY j.fecha DESC, j.id DESC LIMIT 2000`, p)).map(justOut);
    if (q.codigo) { const n = L.norm(q.codigo); items = items.filter((j) => L.norm(j.codigo).includes(n) || L.norm(j.descripcion).includes(n)); }
    const montos = !roles.CONC_SCOPED_ROLES.includes(user.role) || user.role === 'gerente_operaciones';
    const costs = montos ? await costosDe(items.map((j) => j.codigo)) : {};
    const sucName = new Map((await db.all('SELECT id, name FROM sucursales')).map((x) => [Number(x.id), x.name]));
    for (const j of items) {
      j.sucursal = sucName.get(j.sucursal_id) || `#${j.sucursal_id}`;
      j.unidades = Math.sign(j.diferencia) * j.cantidad; // con signo: negativo = faltante
      if (montos) { const c = L.costAt(costs, j.codigo, j.fecha); j.costo_unit = c; j.monto_costo = c === null ? null : j.unidades * c; }
      j.puede_resolver = j.estado === 'pendiente' && puedeAprobar(user, alcance, j.sucursal_id) && j.created_by !== user.id; // ajuste C8: nunca la propia
      j.puede_retirar = j.estado === 'pendiente' && j.created_by === user.id;
    }
    return { items, montos };
  }
  router.get('/api/concesiones/justificaciones', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_JUST_VIEW_ROLES);
    if (!user) return;
    res.json(await listarJustificaciones(user, req.query || {}));
  }));

  router.get('/api/concesiones/justificaciones/:id/foto', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_JUST_VIEW_ROLES);
    if (!user) return;
    const j = await db.get('SELECT sucursal_id, foto_data_url FROM conc_justificaciones WHERE id = ?', [idParam(req)]);
    if (!j) fail('No existe esa justificación', 404);
    if (!enAlcance(await alcanceSucursales(user), j.sucursal_id)) fail('No tenés esa sucursal asignada.', 403);
    res.json({ data_url: j.foto_data_url });
  }));

  // Aprobar o rechazar: Gerente de Operaciones (sus sucursales) y Admin
  // General. Rechazar exige el motivo. Avisa a quien la cargó.
  router.post('/api/concesiones/justificaciones/:id/resolver', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_APRUEBA_ROLES);
    if (!user) return;
    const id = idParam(req);
    const b = req.body || {};
    if (!['aprobada', 'rechazada'].includes(b.estado)) fail('Indicá estado: aprobada o rechazada');
    const motivoRechazo = b.estado === 'rechazada' ? (typeof b.motivo_rechazo === 'string' ? b.motivo_rechazo.trim() : '') : null;
    if (b.estado === 'rechazada' && motivoRechazo.length < 5) fail('Escribí el motivo del rechazo (al menos 5 caracteres).');
    if (motivoRechazo && motivoRechazo.length > 500) fail('El motivo del rechazo es demasiado largo (máximo 500 caracteres).');
    const j = await db.get(`SELECT j.*, m.nombre AS motivo_nombre, s.name AS sucursal FROM conc_justificaciones j JOIN conc_motivos m ON m.id = j.motivo_id JOIN sucursales s ON s.id = j.sucursal_id WHERE j.id = ?`, [id]);
    const alcance = await alcanceSucursales(user);
    if (!j) fail('No existe esa justificación', 404);
    if (!enAlcance(alcance, j.sucursal_id)) fail('No tenés esa sucursal asignada.', 403);
    // Ajuste C8: nadie resuelve una justificación cargada por sí mismo.
    if (Number(j.created_by) === user.id) fail('No podés aprobar ni rechazar una justificación que cargaste vos: la tiene que resolver otra persona.', 403);
    const now = nowIso();
    await db.transaction(async (tx) => {
      // Ajuste C8: al aprobar se guarda el efecto que tiene el motivo en ese
      // momento; los cálculos usan ese valor aunque después cambie el motivo.
      const ef = b.estado === 'aprobada' ? (await tx.get('SELECT efecto FROM conc_motivos WHERE id = ?', [j.motivo_id])).efecto : null;
      const r = await tx.run("UPDATE conc_justificaciones SET estado = ?, motivo_rechazo = ?, resuelto_por = ?, resuelto_at = ?, efecto_aprobado = ? WHERE id = ? AND estado = 'pendiente'", [b.estado, motivoRechazo, user.id, now, ef, id]);
      if (!Number(r.changes)) fail('Esa justificación ya estaba resuelta.', 409);
      const autor = j.created_by ? await tx.get('SELECT id, active FROM users WHERE id = ?', [j.created_by]) : null;
      if (autor && Number(autor.active) && Number(autor.id) !== user.id) {
        await notificar(tx, {
          senderId: user.id, userIds: [autor.id],
          title: `Justificación ${b.estado} · ${j.sucursal}`,
          body: `${user.name} ${b.estado === 'aprobada' ? 'aprobó' : 'rechazó'} tu justificación de ${Number(j.cantidad)} u de ${j.descripcion || j.codigo} del ${fechaCorta(j.fecha)} ("${j.motivo_nombre}").${motivoRechazo ? ' Motivo: ' + motivoRechazo : ''}`,
          link: '/concesiones.html?vista=justificaciones',
        });
      }
    });
    await audit.log(req, { action: b.estado === 'aprobada' ? 'conc_justificacion_aprobar' : 'conc_justificacion_rechazar', targetType: 'conc_justificaciones', targetId: id, detail: `${j.sucursal} ${j.fecha} ${j.codigo}${motivoRechazo ? ': ' + motivoRechazo : ''}` });
    res.json({ ok: true, mensaje: b.estado === 'aprobada' ? 'Justificación aprobada' : 'Justificación rechazada' });
  }));

  // Retirar: solo quien la cargó y solo si está pendiente. Va a la papelera.
  router.delete('/api/concesiones/justificaciones/:id', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_JUSTIFICAR_ROLES);
    if (!user) return;
    const id = idParam(req);
    const j = await db.get('SELECT id, estado, created_by, sucursal_id FROM conc_justificaciones WHERE id = ?', [id]);
    if (!j) fail('No existe esa justificación', 404);
    if (!enAlcance(await alcanceSucursales(user), j.sucursal_id)) fail('No tenés esa sucursal asignada.', 403);
    if (Number(j.created_by) !== user.id) fail('Solo quien cargó la justificación puede retirarla.', 403);
    if (j.estado !== 'pendiente') fail('Una justificación resuelta no se puede retirar.', 409);
    const out = await db.transaction(async (tx) => {
      const again = await tx.get("SELECT 1 FROM conc_justificaciones WHERE id = ? AND estado = 'pendiente'", [id]);
      if (!again) fail('Una justificación resuelta no se puede retirar.', 409);
      return moverAPapelera(tx, 'conc_justificaciones', id, user.id, nowIso());
    });
    await audit.log(req, { action: 'conc_justificacion_retirar', targetType: 'conc_justificaciones', targetId: id, detail: `papelera #${out.papeleraId}` });
    res.json({ ok: true, papelera_id: out.papeleraId, mensaje: 'Justificación retirada (está en la papelera)' });
  }));

  // Descarga a Excel de la lista, con los mismos filtros.
  router.get('/api/concesiones/export/justificaciones', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_JUST_VIEW_ROLES);
    if (!user) return;
    const { items, montos } = await listarJustificaciones(user, req.query || {});
    const head = ['Fecha', 'Sucursal', 'Código', 'Descripción', 'Diferencia al justificar', 'Cantidad justificada', 'Unidades (con signo)', 'Motivo', 'Efecto', ...(montos ? ['Costo unitario', '$ a costo'] : []), 'Comentario', 'Estado', 'Cargó', 'Cargada', 'Resolvió', 'Resuelta', 'Motivo del rechazo'];
    const rows = [head, ...items.map((j) => [j.fecha, j.sucursal, j.codigo, j.descripcion, j.diferencia, j.cantidad, j.unidades, j.motivo_nombre, j.efecto === 'descuenta' ? 'Descuenta' : 'Clasifica',
      ...(montos ? [j.costo_unit, j.monto_costo] : []), j.comentario, j.estado, j.created_by_name, String(j.created_at || '').replace('T', ' ').slice(0, 16), j.resuelto_por_name, String(j.resuelto_at || '').replace('T', ' ').slice(0, 16), j.motivo_rechazo])];
    const porMotivo = new Map();
    for (const j of items) { const x = porMotivo.get(j.motivo_nombre) || { u: 0, c: 0, n: 0 }; x.u += j.unidades; x.c += j.monto_costo || 0; x.n++; porMotivo.set(j.motivo_nombre, x); }
    const tot = [['Motivo', 'Justificaciones', 'Unidades', ...(montos ? ['$ a costo'] : [])], ...[...porMotivo.entries()].map(([m, x]) => [m, x.n, x.u, ...(montos ? [x.c] : [])])];
    await audit.log(req, { action: 'data_export', targetType: 'conc_justificaciones', detail: `exportó ${items.length} justificación(es) de Concesiones` });
    enviarXlsx(res, `justificaciones_${todayAR()}.xlsx`, [{ name: 'Justificaciones', rows }, { name: 'Por motivo', rows: tot }]);
  }));

  // ---------------- Motivos (solo Administrador General) ----------------
  // Se desactivan, nunca se borran.
  async function validarMotivo(b, id = null) {
    const nombre = typeof b.nombre === 'string' ? b.nombre.trim() : '';
    if (nombre.length < 3 || nombre.length > 60) fail('El nombre del motivo tiene que tener entre 3 y 60 caracteres.');
    if (!['descuenta', 'clasifica'].includes(b.efecto)) fail('El efecto tiene que ser "descuenta" o "clasifica".');
    const otro = await db.get('SELECT id FROM conc_motivos WHERE LOWER(nombre) = LOWER(?)', [nombre]);
    if (otro && Number(otro.id) !== id) fail('Ya hay un motivo con ese nombre.');
    const orden = b.orden === undefined || b.orden === null || b.orden === '' ? null : Number(b.orden);
    if (orden !== null && !Number.isInteger(orden)) fail('El orden tiene que ser un número entero.');
    return { nombre, efecto: b.efecto, orden };
  }
  router.post('/api/concesiones/motivos', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_MOTIVOS_ROLES);
    if (!user) return;
    const m = await validarMotivo(req.body || {});
    const orden = m.orden !== null ? m.orden : Number(((await db.get('SELECT MAX(orden) AS o FROM conc_motivos')) || {}).o || 0) + 1;
    const r = await db.run('INSERT INTO conc_motivos (nombre, efecto, activo, orden, created_by, created_at) VALUES (?, ?, 1, ?, ?, ?)', [m.nombre, m.efecto, orden, user.id, nowIso()]);
    await audit.log(req, { action: 'conc_motivo_crear', targetType: 'conc_motivos', targetId: Number(r.lastInsertRowid), detail: `${m.nombre} (${m.efecto})` });
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));
  router.patch('/api/concesiones/motivos/:id', handle(async (req, res) => {
    const user = requireRole(req, res, roles.CONC_MOTIVOS_ROLES);
    if (!user) return;
    const id = idParam(req);
    const actual = await db.get('SELECT * FROM conc_motivos WHERE id = ?', [id]);
    if (!actual) fail('No existe ese motivo', 404);
    const b = req.body || {};
    const m = await validarMotivo({ nombre: b.nombre ?? actual.nombre, efecto: b.efecto ?? actual.efecto, orden: b.orden ?? actual.orden }, id);
    let activo = Number(actual.activo);
    if (b.activo !== undefined) { if (typeof b.activo !== 'boolean') fail('activo tiene que ser true o false'); activo = b.activo ? 1 : 0; }
    await db.run('UPDATE conc_motivos SET nombre = ?, efecto = ?, orden = ?, activo = ?, updated_by = ?, updated_at = ? WHERE id = ?', [m.nombre, m.efecto, m.orden ?? actual.orden, activo, user.id, nowIso(), id]);
    const cambios = [actual.nombre !== m.nombre ? `nombre "${actual.nombre}" → "${m.nombre}"` : '', actual.efecto !== m.efecto ? `efecto ${actual.efecto} → ${m.efecto}` : '', Number(actual.activo) !== activo ? (activo ? 'reactivado' : 'desactivado') : ''].filter(Boolean).join(', ');
    await audit.log(req, { action: 'conc_motivo_editar', targetType: 'conc_motivos', targetId: id, detail: `${m.nombre}: ${cambios || 'sin cambios'}` });
    res.json({ ok: true });
  }));
}

module.exports = { register, ValidationError, handle };
