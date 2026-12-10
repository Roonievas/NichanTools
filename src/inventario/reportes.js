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
const { lunesDe, resumen: resumenPedido, ESTADO } = require('./pedidos');

const porCat = (rows, f, idx) => (f.categoria ? rows.filter((r) => r[idx] === f.categoria) : rows);
const horaDe = (ts) => {
  if (!ts) return '';
  const d = ts instanceof Date ? ts : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(ts)) ? String(ts) : `${String(ts).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
};
const TIPO_CAMBIO = { transferencia: 'Transferencia', recepcion: 'Recepción de pedido', edicion: 'Edición', alta: 'Producto agregado', baja: 'Producto quitado', importacion: 'Importación', correccion: 'Corrección de conteo', deshacer: 'Deshacer' };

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
    `SELECT c.sucursal_id, c.planilla_id, c.fecha, c.guardado_en, pl.nombre AS planilla, ci.producto_id, pr.nombre AS producto, pr.categoria, pr.unidad, ci.cantidad, ci.ingreso, u.name AS por
     FROM inv_conteos c JOIN inv_conteo_items ci ON ci.conteo_id = c.id JOIN inv_planillas pl ON pl.id = c.planilla_id JOIN inv_productos pr ON pr.id = ci.producto_id
     LEFT JOIN users u ON u.id = COALESCE(c.corregido_por, c.guardado_por) WHERE c.sucursal_id IN (${m}) ORDER BY c.fecha DESC, pl.orden, pr.categoria, pr.nombre_norm LIMIT 20000`, a.ids);
  // Salida (lo que se usó o vendió) = conteo anterior + ingresó - conteo.
  // Solo se calcula si existe el conteo anterior y se sabe cuánto ingresó
  // (los conteos previos a las transferencias no lo tienen).
  const fechasPl = new Map(); const cantDe = new Map();
  for (const c of cont) {
    const pl = Number(c.planilla_id);
    if (!fechasPl.has(pl)) fechasPl.set(pl, []);
    if (!fechasPl.get(pl).includes(c.fecha)) fechasPl.get(pl).push(c.fecha); // vienen de la más nueva a la más vieja
    cantDe.set(`${pl}|${c.fecha}|${c.producto_id}`, Number(c.cantidad));
  }
  const salidaDe = (c) => {
    const fs = fechasPl.get(Number(c.planilla_id)); const previa = fs[fs.indexOf(c.fecha) + 1];
    if (!previa || c.ingreso == null) return '';
    const ant = cantDe.get(`${c.planilla_id}|${previa}|${c.producto_id}`);
    return ant === undefined ? '' : Math.round((ant + Number(c.ingreso) - Number(c.cantidad)) * 1000) / 1000;
  };
  const conteo = cont.filter((c) => enRango(c.fecha, { from: desde, to: f.to })).map((c) => [a.nombre(c.sucursal_id), c.planilla, dia(c.fecha), c.producto, c.categoria, Number(c.cantidad), c.unidad, c.por || '', horaDe(c.guardado_en), c.ingreso == null ? '' : Number(c.ingreso), salidaDe(c)]);
  return [
    hoja('Estado actual', ['Complejo', 'Planilla', 'Tipo', 'Producto', 'Categoría', 'Cantidad', 'Unidad', 'Último conteo'], buscar(porCat(actual.map((x) => x.r), f, 4), f.q), 'No hay productos cargados para estos filtros.'),
    hoja('Historial de cambios', ['Complejo', 'Planilla', 'Fecha', 'Hora', 'Producto', 'Categoría', 'Tipo', 'Antes', 'Después', 'Diferencia', 'Motivo', 'Quién'], buscar(porCat(hist, f, 5), f.q), 'No hay cambios en ese período.'),
    hoja('Conteos diarios', ['Complejo', 'Planilla', 'Fecha', 'Producto', 'Categoría', 'Cantidad', 'Unidad', 'Guardó', 'Hora', 'Ingresó', 'Salida'], buscar(porCat(conteo, f, 4), f.q), 'No hay conteos guardados en ese período.'),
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
// Las etiquetas llevan los días configurados (de fábrica 15 / 30 / 60).
const ESTADOS_ORDEN = ['vencido', 'critico', 'atencion', 'proximo', 'ok'];
function etiquetasLote(c) {
  return { vencido: 'Vencido', critico: `Crítico (${c.critico} días o menos)`, atencion: `Atención (${c.critico + 1} a ${c.atencion} días)`, proximo: `Próximo (${c.atencion + 1} a ${c.proximo} días)`, ok: `Sin apuro (más de ${c.proximo} días)` };
}
async function vencimientos(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Vencimientos', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const ESTADO_LOTE = etiquetasLote(await B.configVenc());
  const lotes = await lotesActivos(a.ids);
  const filas = lotes.map((l) => [a.nombre(l.sucursal_id), l.producto, l.categoria, dia(l.fecha_venc), l.cantidad, l.unidad, ESTADO_LOTE[l.estado], l.dias, l.planilla || '', l.nota || '', l.lote || '']);
  const pasados = await db.all(
    `SELECT l.sucursal_id, l.fecha_venc, l.cantidad, l.cerrado_en, p.nombre AS producto, p.categoria, p.unidad, u.name AS por FROM inv_lotes l JOIN inv_productos p ON p.id = l.producto_id LEFT JOIN users u ON u.id = l.cerrado_por
     WHERE l.estado = 'desperdicio' AND l.sucursal_id IN (${C.marcas(a.ids.length)}) ORDER BY l.id DESC`, a.ids);
  const pas = pasados.filter((l) => enRango(diaDe(l.cerrado_en), f)).map((l) => [a.nombre(l.sucursal_id), l.producto, l.categoria, dia(l.fecha_venc), Number(l.cantidad), l.unidad, dia(diaDe(l.cerrado_en)), l.por || '']);
  return [
    hoja('Lotes', ['Complejo', 'Producto', 'Categoría', 'Vence', 'Cantidad', 'Unidad', 'Estado', 'Días que faltan', 'Planilla', 'Nota', 'Lote'], buscar(porCat(filas, f, 2), f.q), 'No hay lotes cargados para estos filtros.'),
    hoja('Vencidos pasados a desperdicio', ['Complejo', 'Producto', 'Categoría', 'Vencía', 'Cantidad', 'Unidad', 'Pasado el', 'Quién'], buscar(porCat(pas, f, 2), f.q), 'No hay lotes pasados a desperdicio en ese período.'),
    hoja('Por estado', ['Estado', 'Lotes', 'Productos'], ESTADOS_ORDEN.map((e) => { const ls = buscar(porCat(filas, f, 2), f.q).filter((r) => r[6] === ESTADO_LOTE[e]); return [ESTADO_LOTE[e], ls.length, new Set(ls.map((r) => `${r[0]}|${r[1]}`)).size]; }), 'Sin lotes.'),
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

// ---------------- Pedidos: vendido vs. pedido vs. recibido ----------------
// Fechas: semana del pedido (se toma el lunes). Proveedor: por nombre.
async function pedidosBase(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return { a, peds: [], items: [] };
  const m = C.marcas(a.ids.length);
  const desde = f.from ? lunesDe(String(f.from).slice(0, 10)) : null;
  let peds = await db.all(
    `SELECT p.*, pr.nombre AS proveedor, pr.nombre_norm AS proveedor_norm, ue.name AS envio, ur.name AS recibio
     FROM inv_pedidos p JOIN inv_proveedores pr ON pr.id = p.proveedor_id
     LEFT JOIN users ue ON ue.id = p.enviado_por LEFT JOIN users ur ON ur.id = p.recibido_por
     WHERE p.sucursal_id IN (${m}) ORDER BY p.semana DESC, pr.nombre_norm`, a.ids);
  peds = peds.filter((p) => (!desde || p.semana >= desde) && (!f.to || p.semana <= String(f.to).slice(0, 10)) && (!f.proveedor || p.proveedor_norm.includes(B.norm(f.proveedor))));
  const items = peds.length ? await db.all(
    `SELECT i.*, pr.nombre, pr.categoria FROM inv_pedido_items i JOIN inv_productos pr ON pr.id = i.producto_id WHERE i.pedido_id IN (${C.marcas(peds.length)}) ORDER BY pr.nombre_norm`, peds.map((p) => p.id)) : [];
  return { a, peds, items };
}
const semanaTxt = (s) => `${dia(s)} al ${dia(U.sumarDias(s, 6))}`;
const DIF = (i) => (i.recibido == null ? '' : (Number(i.recibido) === Number(i.pedido || 0) ? 'OK' : Number(i.recibido) < Number(i.pedido || 0) ? 'Faltan' : 'De más'));

async function pedidos(user, f) {
  const { a, peds, items } = await pedidosBase(user, f);
  if (!a.ids.length) return [hoja('Pedidos', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const porPedido = new Map(); for (const i of items) { const k = Number(i.pedido_id); if (!porPedido.has(k)) porPedido.set(k, []); porPedido.get(k).push(i); }
  const n = (v) => (v == null ? '' : Number(v));
  const cab = peds.map((p) => {
    const r = resumenPedido((porPedido.get(Number(p.id)) || []).map((i) => ({ vendido: i.vendido == null ? null : Number(i.vendido), pedido: i.pedido == null ? null : Number(i.pedido), recibido: i.recibido == null ? null : Number(i.recibido) })));
    return [a.nombre(p.sucursal_id), p.proveedor, semanaTxt(p.semana), ESTADO[p.estado], r.productos, r.vendido, r.pedido, r.recibido == null ? '' : r.recibido, r.cumplimiento == null ? '' : `${r.cumplimiento}%`, r.faltan, r.de_mas, diaDe(p.enviado_en), p.envio || '', diaDe(p.recibido_en), p.recibio || ''];
  });
  const det = peds.flatMap((p) => (porPedido.get(Number(p.id)) || []).map((i) => {
    const fc = i.factor_compra == null ? null : Number(i.factor_compra);
    return [a.nombre(p.sucursal_id), p.proveedor, semanaTxt(p.semana), i.nombre, n(i.vendido), i.unidad_compra || '', fc == null ? 'Falta cargar' : fc, n(i.sugerido), n(i.pedido), n(i.recibido), i.recibido == null ? '' : Number(i.recibido) - Number(i.pedido || 0), DIF(i), i.recibido != null && fc ? Number(i.recibido) * fc : ''];
  }));
  return [
    hoja('Pedidos por proveedor y semana', ['Complejo', 'Proveedor', 'Semana', 'Estado', 'Productos', 'Vendido (sistema)', 'Pedido', 'Recibido', 'Cumplimiento', 'Productos con faltante', 'Productos de más', 'Enviado el', 'Lo envió', 'Recibido el', 'Lo recibió'], buscar(cab, f.q), 'No hay pedidos para estos filtros.'),
    hoja('Detalle por producto', ['Complejo', 'Proveedor', 'Semana', 'Producto', 'Vendido (sistema)', 'Se pide por', 'Unidades por caja', 'Sugerido', 'Pedido', 'Recibido', 'Diferencia', 'Resultado', 'Sumado al stock (unidades)'], buscar(det, f.q), 'No hay productos para estos filtros.'),
  ];
}

// Cumplimiento por proveedor y faltantes que se repiten. Solo cuentan los
// pedidos que ya tienen una recepción cargada.
async function cumplimiento(user, f) {
  const { a, peds, items } = await pedidosBase(user, f);
  if (!a.ids.length) return [hoja('Cumplimiento', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const recibidos = peds.filter((p) => p.estado === 'recibido' || p.estado === 'parcial');
  const pedDe = new Map(recibidos.map((p) => [Number(p.id), p]));
  const prov = new Map(); const falt = new Map();
  for (const p of recibidos) { const k = `${p.sucursal_id}:${p.proveedor_id}`; if (!prov.has(k)) prov.set(k, { suc: p.sucursal_id, nombre: p.proveedor, pedidos: 0, parciales: 0, pedido: 0, llego: 0, recibido: 0 }); const x = prov.get(k); x.pedidos += 1; if (p.estado === 'parcial') x.parciales += 1; }
  for (const i of items) {
    const p = pedDe.get(Number(i.pedido_id)); if (!p || i.recibido == null) continue;
    const x = prov.get(`${p.sucursal_id}:${p.proveedor_id}`); const ped = Number(i.pedido || 0); const rec = Number(i.recibido);
    x.pedido += ped; x.recibido += rec; x.llego += Math.min(rec, ped);
    if (rec < ped) {
      const k = `${p.sucursal_id}:${p.proveedor_id}:${i.producto_id}`;
      if (!falt.has(k)) falt.set(k, { suc: p.sucursal_id, proveedor: p.proveedor, producto: i.nombre, veces: 0, faltaron: 0, unidad: i.unidad_compra || '', ultima: p.semana });
      const y = falt.get(k); y.veces += 1; y.faltaron += ped - rec; if (p.semana > y.ultima) y.ultima = p.semana;
    }
  }
  const filas = [...prov.values()].sort((x, y) => (a.orden(x.suc) - a.orden(y.suc)) || x.nombre.localeCompare(y.nombre, 'es'))
    .map((x) => [a.nombre(x.suc), x.nombre, x.pedidos, x.parciales, x.pedido, x.recibido, x.pedido ? `${Math.round((x.llego / x.pedido) * 100)}%` : '']);
  const rec = [...falt.values()].sort((x, y) => (y.veces - x.veces) || (y.faltaron - x.faltaron))
    .map((y) => [a.nombre(y.suc), y.proveedor, y.producto, y.veces, y.faltaron, y.unidad, semanaTxt(y.ultima)]);
  return [
    hoja('Cumplimiento por proveedor', ['Complejo', 'Proveedor', 'Pedidos recibidos', 'Con faltantes', 'Pedido', 'Recibido', 'Cumplimiento'], buscar(filas, f.q), 'No hay pedidos recibidos para estos filtros.'),
    hoja('Faltantes recurrentes', ['Complejo', 'Proveedor', 'Producto', 'Veces que faltó', 'Total que faltó', 'Se pide por', 'Última semana'], buscar(rec, f.q), 'Ningún producto llegó de menos en este período.'),
  ];
}

// ---------------- Transferencias entre planillas ----------------
// Fechas: día de la transferencia (sin fechas, los últimos 30 días). La
// búsqueda filtra por planilla, producto o código.
async function transferencias(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Transferencias', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const hoy = C.hoy();
  const rango = { from: f.from || (f.to ? null : U.sumarDias(hoy, -29)), to: f.to };
  const rows = (await db.all(
    `SELECT t.id, t.sucursal_id, t.fecha, t.hora, t.nota, t.anula_id, t.anulada_por_id, pd.nombre AS desde, ph.nombre AS hacia, u.name AS por,
            ti.cantidad, pr.nombre AS producto, pr.codigo_externo, pr.categoria, pr.unidad
     FROM inv_transferencias t JOIN inv_transferencia_items ti ON ti.transferencia_id = t.id JOIN inv_productos pr ON pr.id = ti.producto_id
     JOIN inv_planillas pd ON pd.id = t.desde_planilla_id JOIN inv_planillas ph ON ph.id = t.hacia_planilla_id LEFT JOIN users u ON u.id = t.usuario_id
     WHERE t.sucursal_id IN (${C.marcas(a.ids.length)}) ORDER BY t.id DESC, ti.id LIMIT 30000`, a.ids))
    .filter((t) => enRango(t.fecha, rango) && (!f.categoria || t.categoria === f.categoria));
  const estado = (t) => (t.anula_id != null ? 'Anulación' : t.anulada_por_id != null ? 'Anulada' : 'Vigente');
  const det = buscar(rows.map((t) => [a.nombre(t.sucursal_id), dia(t.fecha), t.hora || '', t.desde, t.hacia, t.producto, t.codigo_externo || '', Number(t.cantidad), t.unidad, t.por || '', estado(t), t.nota || '']), f.q);
  // Totales: no cuentan las anuladas ni sus anulaciones (se compensan).
  const vigentes = det.filter((r) => r[10] === 'Vigente');
  const porPl = new Map();
  const pl = (suc, nombre) => { const k = `${suc}|${nombre}`; if (!porPl.has(k)) porPl.set(k, { suc, nombre, salio: 0, entro: 0, n: new Set() }); return porPl.get(k); };
  const porProd = new Map();
  for (const r of vigentes) {
    const o = pl(r[0], r[3]); o.salio += r[7]; const d = pl(r[0], r[4]); d.entro += r[7];
    const k = `${r[0]}|${r[5]}|${r[3]}|${r[4]}`;
    if (!porProd.has(k)) porProd.set(k, { r: [r[0], r[5], r[6], r[3], r[4]], total: 0, veces: 0, unidad: r[8] });
    const x = porProd.get(k); x.total += r[7]; x.veces += 1;
  }
  const red = (n) => Math.round(n * 1000) / 1000;
  return [
    hoja('Transferencias', ['Complejo', 'Fecha', 'Hora', 'Desde', 'Hacia', 'Producto', 'Código', 'Cantidad', 'Unidad', 'Quién', 'Estado', 'Nota'], det, 'No hay transferencias en ese período.'),
    hoja('Por planilla', ['Complejo', 'Planilla', 'Salió', 'Entró', 'Diferencia'], [...porPl.values()].map((x) => [x.suc, x.nombre, red(x.salio), red(x.entro), red(x.entro - x.salio)]), 'No hay transferencias vigentes en ese período.'),
    hoja('Por producto', ['Complejo', 'Producto', 'Código', 'Desde', 'Hacia', 'Total transferido', 'Unidad', 'Veces'], [...porProd.values()].sort((x, y) => String(x.r[1]).localeCompare(String(y.r[1]), 'es')).map((x) => [...x.r, red(x.total), x.unidad, x.veces]), 'No hay transferencias vigentes en ese período.'),
  ];
}

module.exports = { planillas, stock, desperdicios, vencimientos, notas, pedidos, cumplimiento, transferencias };
