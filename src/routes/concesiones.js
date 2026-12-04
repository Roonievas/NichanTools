const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');
const audit = require('../audit');
const { todayAR } = require('../controles_rules');
const { readReportAoa } = require('../concesiones-lectura');
// Lectores de reportes y cálculos, compartidos con el navegador.
const L = require('../../public/js/concesiones-calculo');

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
      const activos = await tx.all('SELECT id, costo FROM conc_costos WHERE codigo = ? AND vigente_desde = ? AND anulado = 0', [x.c, desde]);
      if (activos.some((e) => Number(e.costo) === Number(x.costo))) { iguales++; continue; }
      for (const e of activos) {
        await tx.run(
          `UPDATE conc_costos SET anulado = 1, anulado_at = ?, motivo = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
          [now, 'reemplazado por un costo nuevo con la misma fecha', user.id, now, e.id]);
        anulados++;
      }
      await tx.run(
        'INSERT INTO conc_costos (codigo, costo, vigente_desde, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
        [x.c, Number(x.costo), desde, user.id, now]);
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

function register(router) {
  const CONC = roles.CONC_ROLES;

  // Importar un reporte: { nombre, contenido (base64) }. El tipo se detecta
  // por el contenido (L.detect), no por el nombre del archivo.
  router.post('/api/concesiones/importar', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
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

    res.json({
      sucursales: sucursales.map((s) => ({ id: s.id, name: s.name, codigo: s.codigo, display_order: s.display_order })),
      modo: parseJson(modoRow && modoRow.valor_json, 'sumar'),
      productos,
      costos: costos.map((c) => ({ ...c, anulado: !!Number(c.anulado), original: parseJson(c.original_json, null), original_json: undefined })),
      recetas: recetas.map((r) => ({ producto: r.producto, comps: parseJson(r.comps_json, []), revisada: !!Number(r.revisada) })),
    });
  }));
}

module.exports = { register, ValidationError, handle };
