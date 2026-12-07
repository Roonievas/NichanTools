// ---------------------------------------------------------------------
// Módulo Inventario: reportes para Reportes > Inventario. Cada función
// recibe (user, filtros) y devuelve hojas, igual que los demás reportes.
// Alcance: el de Inventario (Dirección y Administración, todos los
// complejos; el resto, sus sucursales). Filtros: sucursal_id, from / to,
// categoria y q (búsqueda).
// ---------------------------------------------------------------------
const B = require('./base');
const { C, db, U } = B;
const R = require('../proyeccion/reportes');
const { hoja, enRango, dia, diaDe, buscar, alcance } = R;
const { cantidadesVigentes } = require('./planillas');
const { lotesActivos } = require('./otros');

const porCat = (rows, f, idx) => (f.categoria ? rows.filter((r) => r[idx] === f.categoria) : rows);
const horaDe = (ts) => {
  if (!ts) return '';
  const d = ts instanceof Date ? ts : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(ts)) ? String(ts) : `${String(ts).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
};
const TIPO_CAMBIO = { edicion: 'Edición', alta: 'Producto agregado', baja: 'Producto quitado', importacion: 'Importación', correccion: 'Corrección de conteo', deshacer: 'Deshacer' };

// Planillas: estado actual, historial de cambios y conteos diarios (Candy).
async function planillas(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Planillas', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const m = C.marcas(a.ids.length);
  const { planillas: pls, items, conteos } = await cantidadesVigentes(a.ids);
  const prods = new Map((await db.all('SELECT id, nombre, categoria, unidad FROM inv_productos')).map((p) => [Number(p.id), p]));
  const actual = [];
  for (const p of pls) {
    const c = conteos.get(Number(p.id));
    for (const [pid, cant] of items.get(Number(p.id))) {
      const pr = prods.get(pid); if (!pr) continue;
      actual.push({ o: [a.orden(p.sucursal_id), Number(p.orden), pr.categoria, pr.nombre], r: [a.nombre(p.sucursal_id), p.nombre, p.tipo === 'diaria' ? 'Diaria' : 'Se mantiene', pr.nombre, pr.categoria, cant, pr.unidad, p.tipo === 'diaria' && c ? dia(c.fecha) : ''] });
    }
  }
  actual.sort((x, y) => (x.o[0] - y.o[0]) || (x.o[1] - y.o[1]) || String(x.o[2]).localeCompare(String(y.o[2])) || String(x.o[3]).localeCompare(String(y.o[3]), 'es'));
  const cambios = await db.all(
    `SELECT c.*, pl.nombre AS planilla, pr.nombre AS producto, pr.categoria, u.name AS por FROM inv_cambios c JOIN inv_planillas pl ON pl.id = c.planilla_id
     LEFT JOIN inv_productos pr ON pr.id = c.producto_id LEFT JOIN users u ON u.id = c.created_by WHERE c.sucursal_id IN (${m}) ORDER BY c.id DESC LIMIT 5000`, a.ids);
  const hist = cambios.filter((c) => enRango(c.fecha, f)).map((c) => {
    const antes = c.antes == null ? '' : Number(c.antes); const despues = c.despues == null ? '' : Number(c.despues);
    return [a.nombre(c.sucursal_id), c.planilla, dia(c.fecha), horaDe(c.created_at), c.producto || '', c.categoria || '', TIPO_CAMBIO[c.tipo] || c.tipo, antes, despues, antes !== '' && despues !== '' ? Math.round((despues - antes) * 1000) / 1000 : '', c.motivo || '', c.por || ''];
  });
  // Conteos diarios: el rango pedido o, sin fechas, los últimos 7 días.
  const hoy = C.hoy();
  const desde = f.from || (f.to ? null : U.sumarDias(hoy, -6));
  const cont = await db.all(
    `SELECT c.sucursal_id, c.fecha, c.guardado_en, pl.nombre AS planilla, pr.nombre AS producto, pr.categoria, pr.unidad, ci.cantidad, u.name AS por
     FROM inv_conteos c JOIN inv_conteo_items ci ON ci.conteo_id = c.id JOIN inv_planillas pl ON pl.id = c.planilla_id JOIN inv_productos pr ON pr.id = ci.producto_id
     LEFT JOIN users u ON u.id = COALESCE(c.corregido_por, c.guardado_por) WHERE c.sucursal_id IN (${m}) ORDER BY c.fecha DESC, pl.orden, pr.categoria, pr.nombre_norm LIMIT 20000`, a.ids);
  const conteo = cont.filter((c) => enRango(c.fecha, { from: desde, to: f.to })).map((c) => [a.nombre(c.sucursal_id), c.planilla, dia(c.fecha), c.producto, c.categoria, Number(c.cantidad), c.unidad, c.por || '', horaDe(c.guardado_en)]);
  return [
    hoja('Estado actual', ['Complejo', 'Planilla', 'Tipo', 'Producto', 'Categoría', 'Cantidad', 'Unidad', 'Último conteo'], buscar(porCat(actual.map((x) => x.r), f, 4), f.q), 'No hay productos cargados para estos filtros.'),
    hoja('Historial de cambios', ['Complejo', 'Planilla', 'Fecha', 'Hora', 'Producto', 'Categoría', 'Tipo', 'Antes', 'Después', 'Diferencia', 'Motivo', 'Quién'], buscar(porCat(hist, f, 5), f.q), 'No hay cambios en ese período.'),
    hoja('Conteos diarios', ['Complejo', 'Planilla', 'Fecha', 'Producto', 'Categoría', 'Cantidad', 'Unidad', 'Guardó', 'Hora'], buscar(porCat(conteo, f, 4), f.q), 'No hay conteos guardados en ese período.'),
  ];
}

// Stock general: por complejo (una columna por planilla) y consolidado.
async function stock(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Stock', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const { planillas: pls, items } = await cantidadesVigentes(a.ids);
  const prods = new Map((await db.all('SELECT id, nombre, categoria, unidad, minimo FROM inv_productos')).map((p) => [Number(p.id), p]));
  const hojas = [];
  const armar = (columnas, clave) => {
    const filas = new Map();
    for (const p of pls) { const col = clave(p); if (col === null) continue; for (const [pid, cant] of items.get(Number(p.id))) { if (!filas.has(pid)) filas.set(pid, {}); filas.get(pid)[col] = (filas.get(pid)[col] || 0) + cant; } }
    const out = [];
    for (const [pid, por] of filas) {
      const pr = prods.get(pid); if (!pr) continue;
      const total = Math.round(columnas.reduce((t, c) => t + (por[c.id] || 0), 0) * 1000) / 1000;
      out.push([pr.nombre, pr.categoria, pr.unidad, ...columnas.map((c) => (c.id in por ? por[c.id] : '')), total, pr.minimo == null ? '' : (total < Number(pr.minimo) ? 'Stock bajo' : 'En orden')]);
    }
    return out.sort((x, y) => String(x[0]).localeCompare(String(y[0]), 'es'));
  };
  for (const sid of a.ids) {
    const cols = pls.filter((p) => Number(p.sucursal_id) === sid).map((p) => ({ id: Number(p.id), nombre: p.nombre }));
    const filas = armar(cols, (p) => (Number(p.sucursal_id) === sid ? Number(p.id) : null));
    hojas.push(hoja(`Stock ${a.nombre(sid)}`, ['Producto', 'Categoría', 'Unidad', ...cols.map((c) => c.nombre), 'Total', 'Mínimo'], buscar(porCat(filas, f, 1), f.q), 'No hay stock cargado para estos filtros.'));
  }
  if (a.ids.length > 1) {
    const cols = a.ids.map((sid) => ({ id: sid, nombre: a.nombre(sid) }));
    hojas.unshift(hoja('Consolidado', ['Producto', 'Categoría', 'Unidad', ...cols.map((c) => c.nombre), 'Total', 'Mínimo'], buscar(porCat(armar(cols, (p) => Number(p.sucursal_id)), f, 1), f.q), 'No hay stock cargado para estos filtros.'));
  }
  return hojas;
}

// Desperdicios: registros y totales por día, categoría, motivo y usuario.
const CLASIF = { insumo: 'Insumo', insumo_contenido: 'Insumo y contenido' };
async function desperdicios(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Desperdicios', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const hoy = C.hoy();
  const rango = { from: f.from || (f.to ? null : U.sumarDias(hoy, -29)), to: f.to };
  const rows = (await db.all(`SELECT d.*, u.name AS por FROM inv_desperdicios d LEFT JOIN users u ON u.id = d.cargado_por WHERE d.sucursal_id IN (${C.marcas(a.ids.length)}) ORDER BY d.fecha DESC, d.id DESC LIMIT 20000`, a.ids))
    .filter((d) => enRango(d.fecha, rango) && (!f.categoria || d.categoria === f.categoria));
  const reg = buscar(rows.map((d) => [a.nombre(d.sucursal_id), dia(d.fecha), d.hora || '', d.producto_texto, Number(d.cantidad), d.unidad, d.categoria || '', CLASIF[d.clasificacion] || '', d.motivo, d.nota || '', Number(d.en_planilla_fisica) ? 'Sí' : 'Falta pasar', d.por || '']), f.q);
  const agrupar = (idx, titulo) => {
    const g = new Map();
    for (const r of reg) { const k = r[idx] || 'Sin dato'; if (!g.has(k)) g.set(k, { n: 0, un: 0 }); const x = g.get(k); x.n += 1; if (r[5] === 'un.') x.un += r[4]; }
    return hoja(titulo.nombre, [titulo.col, 'Registros', 'Unidades (un.)'], [...g.entries()].map(([k, v]) => [k, v.n, Math.round(v.un * 1000) / 1000]).sort((x, y) => (titulo.porFecha ? 0 : y[1] - x[1])), 'Sin datos.');
  };
  return [
    hoja('Desperdicios', ['Complejo', 'Fecha', 'Hora', 'Producto', 'Cantidad', 'Unidad', 'Categoría', 'Clasificación', 'Motivo', 'Nota', 'En planilla física', 'Cargó'], reg, 'No hay desperdicios en ese período.'),
    agrupar(1, { nombre: 'Por día', col: 'Fecha', porFecha: true }), agrupar(6, { nombre: 'Por categoría', col: 'Categoría' }), agrupar(8, { nombre: 'Por motivo', col: 'Motivo' }), agrupar(11, { nombre: 'Por usuario', col: 'Cargó' }),
  ];
}

// Vencimientos: lotes activos por estado y vencidos pasados a desperdicio.
const ESTADO_LOTE = { vencido: 'Vencido', critico: 'Crítico (15 días o menos)', atencion: 'Atención (16 a 30 días)', ok: 'Sin apuro' };
async function vencimientos(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Vencimientos', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const lotes = await lotesActivos(a.ids);
  const filas = lotes.map((l) => [a.nombre(l.sucursal_id), l.producto, l.categoria, dia(l.fecha_venc), l.cantidad, l.unidad, ESTADO_LOTE[l.estado], l.dias, l.planilla || '', l.nota || '']);
  const pasados = await db.all(
    `SELECT l.sucursal_id, l.fecha_venc, l.cantidad, l.cerrado_en, p.nombre AS producto, p.categoria, p.unidad, u.name AS por FROM inv_lotes l JOIN inv_productos p ON p.id = l.producto_id LEFT JOIN users u ON u.id = l.cerrado_por
     WHERE l.estado = 'desperdicio' AND l.sucursal_id IN (${C.marcas(a.ids.length)}) ORDER BY l.id DESC`, a.ids);
  const pas = pasados.filter((l) => enRango(diaDe(l.cerrado_en), f)).map((l) => [a.nombre(l.sucursal_id), l.producto, l.categoria, dia(l.fecha_venc), Number(l.cantidad), l.unidad, dia(diaDe(l.cerrado_en)), l.por || '']);
  return [
    hoja('Lotes', ['Complejo', 'Producto', 'Categoría', 'Vence', 'Cantidad', 'Unidad', 'Estado', 'Días que faltan', 'Planilla', 'Nota'], buscar(porCat(filas, f, 2), f.q), 'No hay lotes cargados para estos filtros.'),
    hoja('Vencidos pasados a desperdicio', ['Complejo', 'Producto', 'Categoría', 'Vencía', 'Cantidad', 'Unidad', 'Pasado el', 'Quién'], buscar(porCat(pas, f, 2), f.q), 'No hay lotes pasados a desperdicio en ese período.'),
  ];
}

// Notas del equipo, por carpeta.
async function notas(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Notas', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const rows = await db.all(
    `SELECT n.sucursal_id, n.titulo, n.texto, n.fijada, n.created_at, n.adjunto_nombre, c.nombre AS carpeta, u.name AS autor FROM inv_notas n LEFT JOIN inv_carpetas c ON c.id = n.carpeta_id LEFT JOIN users u ON u.id = n.autor_id
     WHERE n.sucursal_id IN (${C.marcas(a.ids.length)}) ORDER BY c.nombre, n.id DESC`, a.ids);
  const filas = rows.filter((n) => enRango(diaDe(n.created_at), f)).map((n) => [a.nombre(n.sucursal_id), n.carpeta || 'Sin carpeta', n.titulo, n.texto || '', n.autor || '', dia(diaDe(n.created_at)), Number(n.fijada) ? 'Sí' : 'No', n.adjunto_nombre ? 'Sí' : 'No']);
  return [hoja('Notas', ['Complejo', 'Carpeta', 'Título', 'Texto', 'Autor', 'Fecha', 'Fijada', 'Con adjunto'], buscar(filas, f.q), 'No hay notas para estos filtros.')];
}

module.exports = { planillas, stock, desperdicios, vencimientos, notas };
