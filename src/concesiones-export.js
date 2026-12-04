// Módulo Concesiones, Ronda C5: contenido de las descargas a Excel.
//
// Mismo contenido que las descargas de la versión anterior
// (docs/concesiones/origen/index.html: exportXlsx, costSheet y
// exportDiarias), pero armado en el servidor: acá se arman las hojas (filas
// y columnas) y la ruta las escribe con src/xlsx-writer.js. Los cálculos son
// los del objeto L (public/js/concesiones-calculo.js), sin cambios.
const L = require('../public/js/concesiones-calculo');

const fd = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '');
function parseJson(text, fallback) {
  if (text === null || text === undefined || text === '') return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

// Estado con el formato de la versión anterior (el que espera L.compute).
// La "sucursal" (cine) de cada conteo o venta es su id numérico. El
// historial de costos queda en orden de carga (id), como en la versión
// anterior.
function buildState({ productos, costos, recetas, modo, datos }) {
  const catalog = {};
  for (const p of productos) catalog[p.codigo] = { d: p.descripcion || '', precio: p.precio_lista, linea: p.linea, grupo: p.grupo, tipo: p.tipo, unidad: p.unidad };
  const costs = {};
  for (const c of [...costos].sort((a, b) => Number(a.id) - Number(b.id))) {
    const it = costs[c.codigo] || (costs[c.codigo] = { unidad: (catalog[c.codigo] && catalog[c.codigo].unidad) || '', hist: [] });
    it.hist.push({ id: Number(c.id), desde: c.vigente_desde, costo: Number(c.costo), anulado: !!Number(c.anulado), motivo: c.motivo });
  }
  const recipes = {};
  for (const r of recetas) recipes[r.producto] = { comps: parseJson(r.comps_json, []), revisada: !!Number(r.revisada) };
  const ajustes = {};
  for (const a of datos.ajustes) ajustes[`${a.sucursal_id}|${a.fecha}|${a.codigo}`] = a; // vigente = último (orden por id)
  return {
    catalog, costs, recipes, ajustes, settings: { modo },
    counts: datos.conteos.map((c) => ({ id: c.id, cine: Number(c.sucursal_id), fecha: c.fecha, rows: c.rows })),
    sales: datos.ventas.map((v) => ({ id: v.id, cine: Number(v.sucursal_id), desde: v.desde, hasta: v.hasta, rows: v.rows, excluida: v.excluida })),
  };
}

function usedInMap(S) { const u = {}; for (const [p, R] of Object.entries(S.recipes)) for (const k of (R.comps || [])) if (k.c) (u[k.c] = u[k.c] || []).push(p); return u; }
function tipoLabel(S, c, u = usedInMap(S)) { if (u[c]) return 'Insumo'; const t = S.catalog[c] && S.catalog[c].tipo; return t === 'insumo' ? 'Insumo' : t === 'combo' ? 'Combo' : 'Reventa'; }

// Ítems que necesitan costo: los contados alguna vez + los usados en recetas.
function itemsUniverse(S, contados) {
  const set = new Map();
  const add = (c, d) => { if (!set.has(c)) set.set(c, d || (S.catalog[c] && S.catalog[c].d) || c); };
  for (const x of contados) add(x.c, (S.catalog[x.c] && S.catalog[x.c].d) || x.d);
  for (const R of Object.values(S.recipes)) for (const k of (R.comps || [])) if (k.c) add(k.c);
  const u = usedInMap(S);
  return [...set.entries()].map(([c, d]) => ({ c, d, tipo: tipoLabel(S, c, u) })).sort((a, b) => a.d.localeCompare(b.d));
}

// Planilla de costos (costSheet de la versión anterior): por ítem, la
// unidad y el costo. Se puede completar y volver a subir en Importar
// reportes (se reconoce como planilla de costos).
//
// Diferencia deliberada con la versión anterior: allá iba "el último costo
// cargado", aunque estuviera anulado o tuviera fecha inválida, y al volver
// a subir la planilla sin cambios ese costo volvía a quedar activo (en
// NichanTools, uno de fecha inválida reaparecería vigente desde 2020-01-01,
// una fecha inventada). Acá va el costo VIGENTE HOY (solo costos válidos y
// no anulados), el mismo que muestra la pantalla Costos; subirla sin
// cambios no agrega nada.
function costosRows(S, contados, hoy) {
  const vigente = (c) => {
    const it = S.costs[c]; if (!it) return null;
    const h = it.hist.filter(L.validCost).sort((a, b) => (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : a.id - b.id));
    let cur = null; for (const e of h) if (e.desde <= hoy) cur = e;
    return cur || h[0] || null;
  };
  const rows = [['Código', 'Descripción', 'Tipo', 'Unidad', 'Costo', 'Vigente desde']];
  for (const it of itemsUniverse(S, contados)) {
    const v = vigente(it.c);
    const unidad = (S.catalog[it.c] && S.catalog[it.c].unidad) || (S.costs[it.c] ? S.costs[it.c].unidad : '') || '';
    rows.push([it.c, it.d, it.tipo, unidad, v ? v.costo : null, v ? v.desde : null]);
  }
  return rows;
}

// Descarga del Resumen (exportXlsx de la versión anterior).
function resumenSheets(S, { desde, hasta, cine, sucursalLabel, contados, hoy }) {
  const R = L.compute(S, { desde, hasta, cine });
  const T = R.totals;
  const res = [
    ['Control de diferencias candy'], ['Cine', sucursalLabel || 'Todos'], ['Período', fd(desde) + ' al ' + fd(hasta)], ['Días con conteo', T.dias],
    ['Modo de acumulación', T.modo === 'sumar' ? 'Suma de diferencias diarias' : 'Variación entre conteos'], [],
    ['Indicador', 'Valor'],
    ['Faltantes a costo (pérdida en insumos)', -T.faltC], ['Sobrantes a costo', T.sobrC], ['Resultado neto a costo', T.netoC],
    ['Venta perdida por faltantes', -T.ventaPerd], ['Venta equivalente de sobrantes', T.ventaSobr], ['Resultado neto a precio de venta', T.ventaNeta],
    ['Ganancia que se dejó de obtener', -T.ganPerd],
    ['Ventas candy del período', T.ventasTot], ['Costo teórico de lo vendido', T.cmv],
    ['% pérdida neta sobre costo de lo vendido', T.pctCMV], ['% pérdida neta sobre ventas', T.pctVentas],
  ];
  const det = [['Código', 'Descripción', 'Tipo', 'Días contados', 'Días sin contar', 'Faltante (u)', 'Sobrante (u)', 'Neto (u)', 'Costo unitario', 'Faltante $ costo', 'Sobrante $ costo', 'Neto $ costo', 'Factor venta/costo', 'Venta perdida $', 'Neto $ venta', 'Ganancia no obtenida $', 'Consumo/venta teórica (u)', '% dif. s/ consumo', 'Observaciones']];
  for (const it of R.items) det.push([it.c, it.d, it.tipo, it.dias, it.noContado, it.faltU, it.sobrU, it.netoU, it.costo, it.faltC, it.sobrC, it.netoC, it.factor, it.ventaPerd, it.ventaNeta, it.ganPerd, it.consumo, it.pct, it.flags.map((f) => f.s).join('; ')]);
  const dia = [['Fecha', 'Código', 'Descripción', 'Conteo', 'Stock sistema', 'Diferencia reporte', 'Ajuste manual', 'Diferencia tomada', 'Costo unitario', '$ a costo', 'Justificación del ajuste']];
  for (const it of R.items) for (const x of it.det) dia.push([x.fecha, it.c, it.d, x.conteo, x.stock, x.difOrig, x.ajustado ? x.dif : null, x.inc, x.cost, x.cost === null ? null : x.inc * x.cost, x.motivo]);
  dia.splice(1, dia.length, ...dia.slice(1).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : String(a[2]).localeCompare(String(b[2])))));
  const dd = [['Fecha', 'Faltantes $ costo', 'Sobrantes $ costo', 'Neto $ costo']];
  for (const d of R.daily) dd.push([d.fecha, -d.faltC, d.sobrC, d.sobrC - d.faltC]);
  const rc = [['Producto (código)', 'Producto', 'Insumo (código)', 'Insumo', 'Cantidad por unidad vendida']];
  for (const [p, Rr] of Object.entries(S.recipes)) for (const k of Rr.comps) rc.push([p, (S.catalog[p] || {}).d || p, k.c, (S.catalog[k.c] || {}).d || k.c, k.q]);
  return {
    totals: T,
    sheets: [
      { name: 'Resumen', rows: res },
      { name: 'Detalle por ítem', rows: det },
      { name: 'Diferencias diarias', rows: dia },
      { name: 'Evolución diaria', rows: dd },
      { name: 'Costos', rows: costosRows(S, contados, hoy) },
      { name: 'Recetas', rows: rc },
    ],
  };
}

// Descarga de Diferencias diarias de una sucursal (exportDiarias de la
// versión anterior): matriz, detalle día por día y ajustes manuales.
function diariasSheets(S, { desde, hasta, cine, sucursalLabel, ajustesPeriodo }) {
  const adjActive = (aj) => !!(aj && aj.valor !== null && aj.valor !== undefined);
  const cellOf = (doc, r) => {
    const aj = S.ajustes[`${doc.cine}|${doc.fecha}|${r.c}`];
    if (adjActive(aj)) return { v: Number(aj.valor), aj };
    if (r.conteo === null || r.conteo === undefined) return { v: null, aj };
    return { v: r.dif, aj };
  };
  const docs = S.counts.filter((d) => d.cine === cine && d.fecha >= desde && d.fecha <= hasta).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  const idx = new Map(docs.map((doc) => [doc, Object.fromEntries(doc.rows.map((r) => [r.c, r]))]));
  const u = usedInMap(S);
  const map = new Map();
  for (const doc of docs) for (const r of doc.rows) if (!map.has(r.c)) map.set(r.c, { c: r.c, d: (S.catalog[r.c] && S.catalog[r.c].d) || r.d, tipo: tipoLabel(S, r.c, u) });
  const items = [...map.values()].sort((a, b) => a.d.localeCompare(b.d));
  const R = L.compute(S, { desde, hasta, cine });
  const byC = Object.fromEntries(R.items.map((i) => [i.c, i]));

  const mx = [['Sucursal', sucursalLabel], ['Período', fd(desde) + ' al ' + fd(hasta)], ['Diferencia = conteo − stock del sistema. Valores ajustados a mano marcados en la hoja Detalle diario.'], [], ['Código', 'Descripción', 'Tipo', ...docs.map((d) => fd(d.fecha)), 'Total u', 'Total $ costo']];
  for (const i of items) {
    const it = byC[i.c];
    mx.push([i.c, i.d, i.tipo, ...docs.map((doc) => { const r = idx.get(doc)[i.c]; if (!r) return null; const x = cellOf(doc, r); return x.v === null ? 's/c' : x.v; }), it ? it.netoU : null, it ? it.netoC : null]);
  }
  const det = [['Fecha', 'Código', 'Descripción', 'Tipo', 'Conteo', 'Stock sistema', 'Diferencia del reporte', 'Diferencia ajustada', 'Diferencia usada', 'Costo unitario', '$ a costo', 'Justificación del ajuste', 'Ajustado el']];
  for (const doc of docs) {
    for (const r of doc.rows) {
      const x = cellOf(doc, r); const adj = adjActive(x.aj); const cu = L.costAt(S.costs, r.c, doc.fecha);
      det.push([fd(doc.fecha), r.c, (S.catalog[r.c] && S.catalog[r.c].d) || r.d, tipoLabel(S, r.c, u), r.conteo, r.stock, r.conteo === null ? null : r.dif, adj ? x.v : null, x.v, cu, (x.v === null || cu === null) ? null : x.v * cu, adj ? x.aj.motivo : null, adj ? fd(String(x.aj.created_at || '').slice(0, 10)) : null]);
    }
  }
  const au = [['Fecha del conteo', 'Código', 'Descripción', 'Valor anterior', 'Valor nuevo', 'Justificación', 'Registrado']];
  const lista = ajustesPeriodo.filter((a) => Number(a.sucursal_id) === cine && a.fecha >= desde && a.fecha <= hasta)
    .map((a, i) => ({ a, i })).sort((x, y) => (x.a.fecha < y.a.fecha ? -1 : x.a.fecha > y.a.fecha ? 1 : x.i - y.i)).map((x) => x.a);
  for (const a of lista) {
    au.push([fd(a.fecha), a.codigo, a.descripcion, a.anterior === null || a.anterior === undefined ? 'valor del reporte' : Number(a.anterior),
      a.valor === null || a.valor === undefined ? 'valor del reporte' : Number(a.valor), a.motivo, String(a.created_at || '').replace('T', ' ').slice(0, 16)]);
  }
  return {
    dias: docs.length, items: items.length,
    sheets: [{ name: 'Matriz diaria', rows: mx }, { name: 'Detalle diario', rows: det }, { name: 'Ajustes manuales', rows: au }],
  };
}

module.exports = { buildState, costosRows, resumenSheets, diariasSheets, itemsUniverse };
