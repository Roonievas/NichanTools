// Módulo Concesiones: pantallas (docs/concesiones/PLAN.md, Ronda C4).
//
// Comportamiento tomado de la versión anterior "Diferencias Candy"
// (docs/concesiones/origen/index.html: vResumen, vDiarias, vImportar,
// vCostos, vRecetas, vMetodo, vEditor), con el estilo de NichanTools y los
// datos de la API /api/concesiones (src/routes/concesiones.js). Los
// cálculos son los del objeto L (public/js/concesiones-calculo.js), sin
// cambios.
//
// Depende de api.js (api, escapeHtml, showToast, confirmDialog,
// renderTopbar, requireSession, roleHome), roles.js (CONC_ROLES), ui-kit.js
// (renderComplejoPicker) y concesiones-calculo.js (L).
// ---------------------------------------------------------------------
(() => {
const VISTAS = [
  { key: 'resumen', label: 'Resumen' },
  { key: 'diarias', label: 'Diferencias diarias' },
  { key: 'reportes', label: 'Reportes' }, // Ronda C7
  { key: 'importar', label: 'Importar reportes' },
  { key: 'costos', label: 'Costos' },
  { key: 'recetas', label: 'Recetas' },
  { key: 'metodo', label: 'Cómo se calcula' },
];
const UI_KEY = 'cc_ui_v1';
const esc = (s) => escapeHtml(s === null || s === undefined ? '' : String(s));
const $ = (s, root = document) => root.querySelector(s);
const view = () => document.getElementById('concView');

// ---------------- Formatos (iguales a la versión anterior) ----------------
const fmt$ = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
// v === 0 también es true para -0: se muestra "$ 0" y no "-$ 0".
const m$ = (v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : fmt$.format(v === 0 ? 0 : v));
const fmtU = (v) => (v === null || v === undefined ? '—' : ((Math.round(v * 1000) / 1000) || 0).toLocaleString('es-AR'));
const pct = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : (v * 100).toLocaleString('es-AR', { maximumFractionDigits: 2 }) + '%');
const sgn = (v) => (v < 0 ? 'cc-neg' : v > 0 ? 'cc-pos' : '');
const fd = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '');
const hoy = () => L.toISO(new Date());
const short$ = (v) => {
  const a = Math.abs(v);
  const s = a >= 1e6 ? (a / 1e6).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' M'
    : a >= 1e3 ? (a / 1e3).toLocaleString('es-AR', { maximumFractionDigits: 1 }) + ' k'
      : Math.round(a).toLocaleString('es-AR');
  return (v < 0 ? '−$' : '$') + s;
};
function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const lim = new Date(); lim.setDate(lim.getDate() + 60);
  return s >= '2020-01-01' && s <= L.toISO(lim);
}

// ---------------- Estado ----------------
const UI = {
  vista: 'resumen', sucursal: null, desde: null, hasta: null, dSuc: null,
  sort: { k: 'netoC', dir: 1 }, showZero: false, onlyNoCost: false, filtro: '', dTipo: '', dOnly: true,
  histOpen: null, open: null, results: [], pendingSales: [], selDay: null, calAll: false, papeleraTodos: false,
  // Ronda C7: reportes (sub-vista, sucursales elegidas y filtros propios).
  rep: 'stock', rSucs: null, rFecha: null, rDato: 'conteo', rTipo: '', rA: null, rB: null,
};
function loadUi() {
  try { Object.assign(UI, JSON.parse(sessionStorage.getItem(UI_KEY) || '{}')); } catch { /* sin datos */ }
  UI.results = []; UI.pendingSales = []; UI.selDay = null; UI.histOpen = null; UI.filtro = '';
}
function saveUi() {
  const { sucursal, desde, hasta, dSuc, sort, showZero, onlyNoCost, dTipo, dOnly, rSucs, rFecha, rDato, rTipo, rA, rB } = UI;
  try { sessionStorage.setItem(UI_KEY, JSON.stringify({ sucursal, desde, hasta, dSuc, sort, showZero, onlyNoCost, dTipo, dOnly, rSucs, rFecha, rDato, rTipo, rA, rB })); } catch { /* no disponible */ }
}

let META = null;    // /meta
let CARGAS = null;  // /cargas
let DATOS = null;   // /datos del período y sucursal
let PAPELERA = null;
let USER = null;
let S = null;       // estado con el formato que espera L.compute

const sucName = (id) => { const s = META.sucursales.find((x) => Number(x.id) === Number(id)); return s ? s.name : `Sucursal #${id}`; };
const sucLabel = (id) => { const s = META.sucursales.find((x) => Number(x.id) === Number(id)); return s ? `${s.codigo} - ${s.name}` : sucName(id); };

async function loadMeta() { META = await api('/api/concesiones/meta'); }
async function loadCargas() { CARGAS = await api('/api/concesiones/cargas'); }
async function loadDatos(sucursal) {
  const p = new URLSearchParams();
  if (sucursal && sucursal !== 'all') p.set('sucursal_id', sucursal);
  if (UI.desde) p.set('desde', UI.desde);
  if (UI.hasta) p.set('hasta', UI.hasta);
  DATOS = await api('/api/concesiones/datos?' + p.toString());
}
async function loadPapelera() {
  PAPELERA = await api('/api/concesiones/papelera?estado=' + (UI.papeleraTodos ? 'todos' : 'pendientes'));
}

// Arma el estado S (formato de la versión anterior) a partir de la API.
// La "sucursal" de cada conteo/venta es su id numérico.
function buildS() {
  const catalog = {};
  for (const p of META.productos) catalog[p.codigo] = { d: p.descripcion || '', precio: p.precio_lista, linea: p.linea, grupo: p.grupo, tipo: p.tipo, unidad: p.unidad };
  const costs = {};
  for (const c of META.costos) {
    const it = costs[c.codigo] || (costs[c.codigo] = { unidad: (catalog[c.codigo] && catalog[c.codigo].unidad) || '', hist: [] });
    it.hist.push({ id: c.id, desde: c.vigente_desde, costo: Number(c.costo), anulado: c.anulado, motivo: c.motivo, original: c.original, cargado: c.created_at });
  }
  const recipes = {};
  for (const r of META.recetas) recipes[r.producto] = { comps: r.comps, revisada: r.revisada };
  const ajustes = {}; const ajusteHist = {};
  for (const a of (DATOS ? DATOS.ajustes : [])) {
    const k = `${a.sucursal_id}|${a.fecha}|${a.codigo}`;
    ajustes[k] = a; (ajusteHist[k] = ajusteHist[k] || []).push(a);
  }
  S = {
    catalog, costs, recipes, ajustes, ajusteHist, settings: { modo: META.modo },
    counts: (DATOS ? DATOS.conteos : []).map((c) => ({ id: c.id, cine: Number(c.sucursal_id), fecha: c.fecha, resp: c.responsable, archivo: c.archivo, rows: c.rows })),
    sales: (DATOS ? DATOS.ventas : []).map((v) => ({ id: v.id, cine: Number(v.sucursal_id), desde: v.desde, hasta: v.hasta, rows: v.rows, entradas: v.entradas, excluida: v.excluida })),
  };
}
const cineOf = (suc) => (suc && suc !== 'all' ? Number(suc) : '');
const compute = (suc) => L.compute(S, { desde: UI.desde, hasta: UI.hasta, cine: cineOf(suc) });

// ---------------- Período ----------------
function fechas(suc) {
  return [...new Set(CARGAS.conteos.filter((d) => !suc || suc === 'all' || Number(d.sucursal_id) === Number(suc)).map((d) => d.fecha))].sort();
}
function ensureSelection() {
  const ids = META.sucursales.map((s) => Number(s.id));
  if (UI.sucursal !== 'all' && !ids.includes(Number(UI.sucursal))) {
    const last = [...CARGAS.conteos].sort((a, b) => (a.fecha < b.fecha ? 1 : -1))[0];
    UI.sucursal = last && ids.includes(Number(last.sucursal_id)) ? Number(last.sucursal_id) : 'all';
  }
  if (!ids.includes(Number(UI.dSuc))) UI.dSuc = UI.sucursal !== 'all' ? Number(UI.sucursal) : (ids[0] || null);
  // Un período guardado inválido (fecha mal escrita o "desde" posterior a
  // "hasta") se descarta y se vuelve al período por defecto.
  const fechaOk = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false; const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
  if (UI.desde && UI.hasta && (!fechaOk(UI.desde) || !fechaOk(UI.hasta) || UI.desde > UI.hasta)) { UI.desde = null; UI.hasta = null; }
  if (!UI.desde || !UI.hasta) {
    const f = fechas(UI.sucursal);
    const last = f.length ? f[f.length - 1] : hoy();
    UI.hasta = last; UI.desde = last.slice(0, 8) + '01';
  }
  saveUi();
}
function quick(k, suc) {
  const f = fechas(suc);
  const last = f.length ? f[f.length - 1] : hoy();
  const d = new Date(last + 'T12:00:00');
  if (k === '7') { const a = new Date(d); a.setDate(a.getDate() - 6); UI.desde = L.toISO(a); UI.hasta = last; }
  if (k === 'mes') { UI.desde = last.slice(0, 8) + '01'; UI.hasta = last; }
  if (k === 'ant') { UI.desde = L.toISO(new Date(d.getFullYear(), d.getMonth() - 1, 1)); UI.hasta = L.toISO(new Date(d.getFullYear(), d.getMonth(), 0)); }
  if (k === 'todo') { UI.desde = f[0] || last; UI.hasta = last; }
}

function toolbarHtml(withAll, exportBtn = '') {
  return `<div class="cc-toolbar">
    <div id="ccSucPicker"></div>
    <div class="field"><label for="ccDesde">Desde</label><input type="date" id="ccDesde" value="${esc(UI.desde)}"></div>
    <div class="field"><label for="ccHasta">Hasta</label><input type="date" id="ccHasta" value="${esc(UI.hasta)}"></div>
    <div class="cc-chips" role="group" aria-label="Atajos de período">
      ${[['7', 'Últimos 7 días'], ['mes', 'Este mes'], ['ant', 'Mes anterior'], ['todo', 'Todo']].map(([k, l]) => `<button type="button" class="cc-chip" data-quick="${k}">${l}</button>`).join('')}
    </div>
    <span class="cc-spacer"></span>${exportBtn}
  </div>`;
}
function mountPicker(withAll) {
  const host = document.getElementById('ccSucPicker');
  if (!host) return;
  const key = withAll ? 'sucursal' : 'dSuc';
  const options = META.sucursales.map((s) => {
    const n = new Set(CARGAS.conteos.filter((d) => Number(d.sucursal_id) === Number(s.id)).map((d) => d.fecha)).size;
    return { id: s.id, name: `${s.codigo} - ${s.name} (${n ? n + (n === 1 ? ' día' : ' días') : 'sin conteos'})` };
  });
  renderComplejoPicker(host, {
    options, value: UI[key], allowAll: withAll, allLabel: 'Todas las sucursales', label: 'Sucursal', remember: false,
    onChange: (v) => { UI[key] = v; saveUi(); refresh(); },
  });
}

// ---------------- Gráficos SVG (de la versión anterior) ----------------
function niceTicks(mn, mx) {
  const r = mx - mn; const p = Math.pow(10, Math.floor(Math.log10(r / 3)));
  const st = [1, 2, 5, 10].map((k) => k * p).find((k) => r / k <= 4) || p * 10;
  const out = []; for (let t = Math.ceil(mn / st) * st; t <= mx + 1e-9; t += st) out.push(Math.round(t));
  return out;
}
function chartWidth() {
  const cw = view().clientWidth || 600;
  return Math.round(Math.max(300, Math.min(620, window.innerWidth <= 900 ? cw - 40 : (cw - 14) / 2 - 40)));
}
function chartDaily(daily) {
  if (!daily.length) return '<p class="muted cc-small">No hay conteos en el período.</p>';
  const W = chartWidth(), H = 210, pl = 60, pr = 8, pt = 10, pb = 26;
  const vals = daily.map((d) => d.sobrC - d.faltC);
  let mx = Math.max(0, ...vals); const mn = Math.min(0, ...vals); if (mx === mn) mx = 1;
  const y = (v) => pt + (mx - v) / (mx - mn) * (H - pt - pb);
  const bw = (W - pl - pr) / daily.length; const g = Math.min(4, bw * 0.25);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Resultado neto por día a costo">`;
  for (const t of niceTicks(mn, mx)) s += `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}"/><text x="${pl - 6}" y="${y(t) + 4}" text-anchor="end">${short$(t)}</text>`;
  daily.forEach((d, i) => {
    // Con pocos días la barra no ocupa todo el ancho (máximo 48 px, centrada).
    const barW = Math.max(1, Math.min(48, bw - g)); const x = pl + i * bw + (bw - barW) / 2;
    const v = vals[i]; const y0 = y(0), y1 = y(v); const h = Math.max(1, Math.abs(y1 - y0));
    s += `<rect class="${v < 0 ? 'bar-loss' : 'bar-gain'}" x="${x}" y="${Math.min(y0, y1)}" width="${barW}" height="${h}" rx="2"/>`;
    s += `<rect class="hit" x="${pl + i * bw}" y="${pt}" width="${bw}" height="${H - pt - pb}" fill="transparent" data-tip="${esc(fd(d.fecha) + ' · Neto ' + m$(v) + ' · Faltantes ' + m$(-d.faltC) + ' · Sobrantes ' + m$(d.sobrC))}"><title>${esc(fd(d.fecha) + ': neto ' + m$(v))}</title></rect>`;
  });
  s += `<line class="axis" x1="${pl}" x2="${W - pr}" y1="${y(0)}" y2="${y(0)}"/>`;
  const step = Math.ceil(daily.length / Math.max(3, Math.floor(W / 70)));
  daily.forEach((d, i) => { if (i % step === 0 || i === daily.length - 1) s += `<text x="${pl + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle">${d.fecha.slice(8, 10)}/${d.fecha.slice(5, 7)}</text>`; });
  return s + '</svg>';
}
function chartTop(items) {
  const top = items.filter((i) => i.netoC !== 0).sort((a, b) => Math.abs(b.netoC) - Math.abs(a.netoC)).slice(0, 10);
  if (!top.length) return '<p class="muted cc-small">Sin diferencias valorizadas en el período. Si hay diferencias, revisá que los ítems tengan costo.</p>';
  const W = chartWidth(), rh = 26, pl = Math.round(Math.min(190, W * 0.4)), pr = 62, H = top.length * rh + 8;
  const chars = Math.max(12, Math.floor(pl / 7));
  const mx = Math.max(...top.map((i) => Math.abs(i.netoC)));
  const hasNeg = top.some((i) => i.netoC < 0), hasPos = top.some((i) => i.netoC > 0);
  const zero = hasNeg && hasPos ? pl + (W - pl - pr) / 2 : (hasNeg ? W - pr : pl);
  const span = hasNeg && hasPos ? (W - pl - pr) / 2 : (W - pl - pr);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Ítems con mayor diferencia a costo">`;
  top.forEach((it, i) => {
    const yy = 4 + i * rh; const w = Math.max(2, Math.abs(it.netoC) / mx * span); const x = it.netoC < 0 ? zero - w : zero;
    const name = it.d.replace(/^\((insumos?)\)\s*/i, '').slice(0, chars);
    s += `<text class="lbl" x="${pl - 8}" y="${yy + rh / 2 + 4}" text-anchor="end">${esc(name)}</text>`;
    s += `<rect class="${it.netoC < 0 ? 'bar-loss' : 'bar-gain'}" x="${x}" y="${yy + 5}" width="${w}" height="${rh - 10}" rx="2"/>`;
    const inside = it.netoC < 0 && x - 4 < pl + 10;
    s += `<text x="${inside ? x + w + 4 : (it.netoC < 0 ? x - 4 : x + w + 4)}" y="${yy + rh / 2 + 4}" text-anchor="${inside || it.netoC >= 0 ? 'start' : 'end'}">${short$(it.netoC)}</text>`;
    s += `<rect class="hit" x="0" y="${yy}" width="${W}" height="${rh}" fill="transparent" data-tip="${esc(it.d + ' · Neto ' + m$(it.netoC) + ' · ' + fmtU(it.netoU) + ' u')}"><title>${esc(it.d + ': ' + m$(it.netoC))}</title></rect>`;
  });
  s += `<line class="axis" x1="${zero}" x2="${zero}" y1="0" y2="${H}"/>`;
  return s + '</svg>';
}
function bindTips(root) {
  root.querySelectorAll('.cc-chart').forEach((ch) => {
    const tip = ch.querySelector('.cc-tip');
    const show = (e) => {
      const h = e.target.closest && e.target.closest('.hit'); if (!h) { tip.hidden = true; return; }
      const r = ch.getBoundingClientRect(); tip.textContent = h.dataset.tip; tip.hidden = false;
      const px = e.touches ? e.touches[0].clientX : e.clientX; const py = e.touches ? e.touches[0].clientY : e.clientY;
      let x = px - r.left; x = Math.max(tip.offsetWidth / 2, Math.min(r.width - tip.offsetWidth / 2, x));
      tip.style.left = x + 'px'; tip.style.top = (py - r.top) + 'px';
    };
    ch.addEventListener('mousemove', show);
    ch.addEventListener('click', show);
    ch.addEventListener('mouseleave', () => { tip.hidden = true; });
  });
}

// ---------------- Vistas ----------------
const FLAG_CLASS = { a: 'info', w: 'warn', l: 'bad' };
function emptyNoCounts() {
  return `<div class="card-panel"><div class="empty-state"><strong>Todavía no hay conteos cargados</strong>
    Andá a <b>Importar reportes</b> y subí el conteo de stock del día, la consulta de productos (para precios) y el dashboard de ventas. Después cargá los costos.
    <div style="margin-top:14px"><a class="btn" href="/concesiones.html?vista=importar">Importar reportes</a></div></div></div>`;
}

function vResumen() {
  if (!CARGAS.conteos.length) return emptyNoCounts();
  const R = compute(UI.sucursal); const T = R.totals;
  const items = UI.showZero ? R.items.slice() : R.items.filter((i) => i.faltU || i.sobrU);
  const { k, dir } = UI.sort;
  items.sort((a, b) => { const x = a[k], y = b[k]; if (typeof x === 'string') return x.localeCompare(y) * dir; return ((x ?? -Infinity) - (y ?? -Infinity)) * dir; });
  const notes = [];
  if (T.sinCosto) notes.push(`<div class="callout warn"><b>Faltan costos.</b>${T.sinCosto} ítem(s) con diferencias no tienen costo cargado y no suman en los montos. <a href="/concesiones.html?vista=costos">Cargar costos</a></div>`);
  if (T.sinVenta) notes.push(`<div class="callout warn"><b>Venta perdida incompleta.</b>${T.sinVenta} ítem(s) no tienen precio o receta completa, así que no se valoriza su venta perdida. <a href="/concesiones.html?vista=recetas">Revisar recetas</a></div>`);
  if (T.noContados) notes.push(`<div class="callout warn"><b>Ítems sin contar.</b>${T.noContados} ítem(s) aparecen en el reporte pero nunca se contaron en el período (por ejemplo maíz, aceite o jarabe a granel). No se toman como faltante.</div>`);
  if (!R.salesUsed.length) notes.push('<div class="callout info"><b>Sin ventas del período.</b>Importá el dashboard de ventas de estas fechas para calcular el % sobre ventas y ponderar la venta perdida según lo que realmente se vendió. Mientras tanto se usan los precios de lista.</div>');
  else notes.push(`<div class="callout info"><b>Ventas usadas.</b>${R.salesUsed.map((s) => fd(s.desde) + '–' + fd(s.hasta) + (s.f < 1 ? ' (' + Math.round(s.f * 100) + '% prorrateado)' : '')).join(', ')}.</div>`);
  if (T.cmvParcial && R.salesUsed.length) notes.push('<div class="callout warn"><b>Costo de lo vendido parcial.</b>Algunos productos vendidos no tienen receta o costo completo, así que el % sobre costo de lo vendido puede estar inflado.</div>');
  const th = (key, label, n) => `<th class="sortable${n ? ' num' : ''}" data-sort="${key}"${UI.sort.k === key ? ` aria-sort="${UI.sort.dir > 0 ? 'ascending' : 'descending'}"` : ''} tabindex="0">${label}</th>`;
  return `${toolbarHtml(true, '<button type="button" class="btn secondary" data-export="resumen">' + uiIcon('download') + 'Descargar Excel</button>')}
  <p class="cc-meta">${T.dias} día(s) con conteo en el período · ${T.modo === 'sumar' ? 'se suman las diferencias de cada día' : 'se toma la variación entre conteos'} · montos a costo vigente de cada fecha</p>
  <div class="cc-kpis">
    <div class="cc-kpi loss"><span class="k">Pérdida en insumos</span><span class="v">${m$(-T.faltC)}</span><span class="d">Faltantes valorizados a costo</span></div>
    <div class="cc-kpi loss"><span class="k">Venta perdida</span><span class="v">${m$(-T.ventaPerd)}</span><span class="d">Lo que se dejó de vender por esos faltantes · ganancia no obtenida ${m$(-T.ganPerd)}</span></div>
    <div class="cc-kpi ${T.netoC < 0 ? 'loss' : 'gain'}"><span class="k">Resultado neto</span><span class="v">${m$(T.netoC)}</span><span class="d">Sobrantes ${m$(T.sobrC)} menos faltantes · a precio de venta ${m$(T.ventaNeta)}</span></div>
    <div class="cc-kpi"><span class="k">% de pérdida</span><span class="v">${pct(T.pctCMV)}</span><span class="d">Neto sobre costo de lo vendido (${m$(T.cmv)}) · ${pct(T.pctVentas)} sobre ventas candy (${m$(T.ventasTot)})</span></div>
  </div>
  <div class="cc-notes">${notes.join('')}</div>
  <div class="cc-charts">
    <div class="card-panel cc-chart"><h2>Resultado neto por día</h2>${chartDaily(R.daily)}<div class="cc-legend"><span><i class="loss"></i>Pérdida</span><span><i class="gain"></i>Sobrante</span></div><div class="cc-tip" hidden></div></div>
    <div class="card-panel cc-chart"><h2>Ítems con mayor diferencia a costo</h2>${chartTop(R.items)}<div class="cc-legend"><span><i class="loss"></i>Faltante neto</span><span><i class="gain"></i>Sobrante neto</span></div><div class="cc-tip" hidden></div></div>
  </div>
  <div class="card-panel">
    <div class="cc-head"><h2>Detalle por ítem</h2><label class="cc-check"><input type="checkbox" id="ccShowZero" ${UI.showZero ? 'checked' : ''}> Mostrar ítems sin diferencia</label></div>
    <div class="table-scroll"><table class="list-table cc-table table-sticky-first">
      <thead><tr>${th('d', 'Ítem')}${th('tipo', 'Tipo')}${th('dias', 'Días', 1)}${th('faltU', 'Faltante u', 1)}${th('sobrU', 'Sobrante u', 1)}${th('costo', 'Costo u', 1)}${th('faltC', 'Faltante $', 1)}${th('netoC', 'Neto $ costo', 1)}${th('ventaPerd', 'Venta perdida', 1)}${th('ganPerd', 'Ganancia no obtenida', 1)}${th('pct', '% s/ consumo', 1)}<th>Observaciones</th></tr></thead>
      <tbody>${items.map((it) => `<tr>
        <td class="desc"><span class="cc-code">${esc(it.c)}</span>${esc(it.d)}</td><td>${it.tipo}</td><td class="cc-num">${it.dias}</td>
        <td class="cc-num ${it.faltU ? 'cc-neg' : ''}">${it.faltU ? fmtU(-it.faltU) : '—'}</td><td class="cc-num ${it.sobrU ? 'cc-pos' : ''}">${it.sobrU ? fmtU(it.sobrU) : '—'}</td>
        <td class="cc-num">${m$(it.costo)}</td><td class="cc-num ${it.faltC ? 'cc-neg' : ''}">${it.faltC ? m$(-it.faltC) : '—'}</td>
        <td class="cc-num ${sgn(it.netoC)}">${m$(it.netoC)}</td><td class="cc-num ${it.ventaPerd ? 'cc-neg' : ''}">${it.ventaPerd ? m$(-it.ventaPerd) : '—'}</td>
        <td class="cc-num">${it.ganPerd ? m$(-it.ganPerd) : '—'}</td><td class="cc-num">${pct(it.pct)}</td>
        <td><span class="cc-flags">${it.flags.map((f) => `<span class="tag ${FLAG_CLASS[f.t] || 'neutral'}">${esc(f.s)}</span>`).join('')}</span></td></tr>`).join('') || '<tr><td colspan="12" class="muted">No hay diferencias en el período.</td></tr>'}</tbody>
    </table></div>
  </div>`;
}

// ----- Diferencias diarias -----
function usedInMap() { const u = {}; for (const [p, R] of Object.entries(S.recipes)) for (const k of (R.comps || [])) if (k.c) (u[k.c] = u[k.c] || []).push(p); return u; }
function tipoLabel(c, u = usedInMap()) { if (u[c]) return 'Insumo'; const t = S.catalog[c] && S.catalog[c].tipo; return t === 'insumo' ? 'Insumo' : t === 'combo' ? 'Combo' : 'Reventa'; }
const adjKey = (suc, fecha, c) => `${suc}|${fecha}|${c}`;
function adjActive(aj) { return !!(aj && aj.valor !== null && aj.valor !== undefined); }
function cellOf(doc, r) {
  const aj = S.ajustes[adjKey(doc.cine, doc.fecha, r.c)];
  if (adjActive(aj)) return { v: Number(aj.valor), aj, counted: true };
  if (r.conteo === null || r.conteo === undefined) return { v: null, aj, counted: false };
  return { v: r.dif, aj, counted: true };
}
function diariasData() {
  const suc = Number(UI.dSuc);
  const docs = S.counts.filter((d) => d.cine === suc && d.fecha >= UI.desde && d.fecha <= UI.hasta).sort((a, b) => (a.fecha < b.fecha ? -1 : 1));
  for (const doc of docs) doc._idx = Object.fromEntries(doc.rows.map((r) => [r.c, r]));
  const u = usedInMap();
  const map = new Map();
  for (const doc of docs) for (const r of doc.rows) if (!map.has(r.c)) map.set(r.c, { c: r.c, d: (S.catalog[r.c] && S.catalog[r.c].d) || r.d, tipo: tipoLabel(r.c, u) });
  const R = L.compute(S, { desde: UI.desde, hasta: UI.hasta, cine: suc });
  const byC = Object.fromEntries(R.items.map((i) => [i.c, i]));
  return { docs, items: [...map.values()].sort((a, b) => a.d.localeCompare(b.d)), byC };
}
function vDiarias() {
  if (!CARGAS.conteos.length) return emptyNoCounts();
  const D = diariasData(); const { docs, byC } = D; let items = D.items;
  const q = L.norm(UI.filtro);
  if (q) items = items.filter((i) => L.norm(i.d).includes(q) || i.c === UI.filtro);
  if (UI.dTipo) items = items.filter((i) => i.tipo === UI.dTipo);
  if (UI.dOnly !== false) items = items.filter((i) => docs.some((doc) => { const r = doc._idx[i.c]; if (!r) return false; const x = cellOf(doc, r); return (x.v !== null && x.v !== 0) || x.aj; }));
  // Ajustes vigentes (el último registro de cada ítem y día) de la sucursal en el período.
  const nAdj = Object.values(S.ajustes).filter((a) => Number(a.sucursal_id) === Number(UI.dSuc) && a.fecha >= UI.desde && a.fecha <= UI.hasta && adjActive(a)).length;
  const head = docs.map((doc) => `<th class="num">${doc.fecha.slice(8, 10)}/${doc.fecha.slice(5, 7)}</th>`).join('');
  const body = items.map((i) => {
    const it = byC[i.c];
    const cells = docs.map((doc) => {
      const r = doc._idx[i.c]; if (!r) return '<td></td>';
      const x = cellOf(doc, r); const txt = x.v === null ? 's/c' : x.v === 0 ? '·' : fmtU(x.v);
      const cls = 'cc-cell ' + (x.v === null ? 'sc' : x.v < 0 ? 'neg' : x.v > 0 ? 'pos' : 'zero') + (adjActive(x.aj) ? ' adj' : '');
      const title = fd(doc.fecha) + ' · ' + i.d + (x.v === null ? ' · sin contar' : '') + (adjActive(x.aj) ? ' · ajustado: ' + x.aj.motivo : '');
      return `<td class="num"><button type="button" class="${cls}" data-cell="${doc.fecha}|${esc(i.c)}" title="${esc(title)}" aria-label="${esc(title + ' · ' + txt)}">${txt}</button></td>`;
    }).join('');
    return `<tr><td class="first"><span class="cc-code">${esc(i.c)}</span>${esc(i.d)}</td>${cells}<td class="cc-num ${it ? sgn(it.netoU) : ''}"><b>${it ? fmtU(it.netoU) : '—'}</b></td><td class="cc-num ${it ? sgn(it.netoC) : ''}">${it ? m$(it.netoC) : '—'}</td></tr>`;
  }).join('');
  return `${toolbarHtml(false, '<button type="button" class="btn secondary" data-export="diarias">' + uiIcon('download') + 'Descargar diferencias diarias</button>')}
  <div class="cc-toolbar">
    <div class="field" style="flex:1 1 220px"><label for="ccFiltro">Buscar ítem</label><input id="ccFiltro" type="search" value="${esc(UI.filtro)}" placeholder="Nombre o código"></div>
    <div class="field"><label for="ccTipo">Tipo</label><select id="ccTipo"><option value="">Todos</option>${['Insumo', 'Reventa'].map((t) => `<option${UI.dTipo === t ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
    <label class="cc-check"><input type="checkbox" id="ccOnly" ${UI.dOnly !== false ? 'checked' : ''}> Solo ítems con alguna diferencia</label>
  </div>
  <p class="cc-meta">${docs.length} día(s) · ${nAdj} ajuste(s) manual(es) vigentes en el período. Diferencia = conteo − stock del sistema. Tocá un valor para corregirlo: te va a pedir una justificación. <span class="cc-neg">Negativo</span> es faltante, <span class="cc-pos">positivo</span> sobrante, “s/c” sin contar. Los valores con borde naranja fueron ajustados a mano.</p>
  ${docs.length ? `<div class="cc-matrix-wrap"><table class="cc-matrix"><thead><tr><th class="first">Ítem</th>${head}<th class="num">Total u</th><th class="num">Total $ costo</th></tr></thead>
    <tbody>${body || `<tr><td class="first muted" colspan="${docs.length + 3}">No hay ítems para mostrar con estos filtros.</td></tr>`}</tbody></table></div>`
    : '<div class="card-panel"><div class="empty-state"><strong>No hay conteos de esta sucursal en el período</strong>Elegí otra sucursal o cambiá las fechas.</div></div>'}`;
}

// Editor de ajuste (modal).
function openEditor(fecha, c) {
  const suc = Number(UI.dSuc);
  const doc = S.counts.find((d) => d.cine === suc && d.fecha === fecha); if (!doc) return;
  const r = doc.rows.find((x) => x.c === c); if (!r) return;
  const key = adjKey(suc, fecha, c); const aj = S.ajustes[key]; const active = adjActive(aj);
  const name = (S.catalog[c] && S.catalog[c].d) || r.d;
  const hist = [...(S.ajusteHist[key] || [])].reverse();
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  back.innerHTML = `<div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="ccAdjT">
    <h3 id="ccAdjT">${esc(name)}</h3>
    <p class="cc-meta">${esc(sucLabel(suc))} · conteo del ${fd(fecha)}</p>
    <div class="cc-kv"><div><span>Conteo</span><b>${r.conteo === null ? 's/c' : fmtU(r.conteo)}</b></div><div><span>Stock sistema</span><b>${fmtU(r.stock)}</b></div><div><span>Dif. del reporte</span><b class="${r.conteo === null ? '' : sgn(r.dif)}">${r.conteo === null ? 's/c' : fmtU(r.dif)}</b></div></div>
    ${active ? `<div class="callout warn"><b>Ajustada a ${fmtU(Number(aj.valor))}.</b> ${esc(aj.motivo)}</div>` : ''}
    <div class="field"><label for="ccAdjVal">Nueva diferencia (en unidades del stock)</label><input type="number" step="any" id="ccAdjVal" inputmode="decimal" value="${active ? esc(aj.valor) : (r.conteo === null ? '' : esc(r.dif))}"></div>
    <div class="field"><label for="ccAdjMot">Justificación <span class="req">*</span></label><textarea id="ccAdjMot" rows="3" placeholder="Ej.: se contaron 10 vasos que estaban en depósito y no se sumaron al conteo"></textarea><span class="hint">Obligatoria, al menos 10 caracteres.</span></div>
    <p class="error-msg" id="ccAdjErr" role="alert"></p>
    <div class="modal-actions">
      ${active ? '<button type="button" class="btn secondary" data-adj="revert">Volver al valor del reporte</button><span class="spacer"></span>' : ''}
      <button type="button" class="btn secondary" data-adj="close">Cancelar</button>
      <button type="button" class="btn" data-adj="save">Guardar ajuste</button>
    </div>
    ${hist.length ? `<h3 style="margin-top:20px;font-size:16px">Historial de cambios</h3><div class="cc-history">${hist.map((h) => `<div><span>${esc(fd((h.created_at || '').slice(0, 10)))} ${esc(String(h.created_at || '').slice(11, 16))} · ${h.anterior === null ? 'reporte' : fmtU(Number(h.anterior))} → ${h.valor === null ? 'valor del reporte' : fmtU(Number(h.valor))}${h.created_by_name ? ' · ' + esc(h.created_by_name) : ''}</span><span class="muted">${esc(h.motivo)}</span></div>`).join('')}</div>` : ''}
  </div>`;
  const prevFocus = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); if (prevFocus && prevFocus.focus) prevFocus.focus(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('input', () => { $('#ccAdjErr', back).textContent = ''; });
  back.addEventListener('click', async (e) => {
    if (e.target === back) { close(); return; }
    const b = e.target.closest('[data-adj]'); if (!b) return;
    if (b.dataset.adj === 'close') { close(); return; }
    const revert = b.dataset.adj === 'revert';
    const mot = $('#ccAdjMot', back).value.trim(); const raw = $('#ccAdjVal', back).value;
    const err = $('#ccAdjErr', back);
    if (mot.length < 10) { err.textContent = 'Escribí una justificación de al menos 10 caracteres que explique el motivo.'; $('#ccAdjMot', back).focus(); return; }
    if (!revert && (raw === '' || Number.isNaN(Number(raw)))) { err.textContent = 'Escribí la nueva diferencia como número (negativo si es faltante).'; $('#ccAdjVal', back).focus(); return; }
    b.disabled = true;
    try {
      await api('/api/concesiones/ajustes', { method: 'POST', body: JSON.stringify({ sucursal_id: suc, fecha, codigo: c, valor: revert ? null : Number(raw), motivo: mot }) });
      close();
      showToast(revert ? 'Volvió al valor del reporte' : 'Ajuste guardado', 'success');
      await refresh();
    } catch (ex) { err.textContent = ex.message; b.disabled = false; }
  });
  document.body.appendChild(back);
  setTimeout(() => { const n = $('#ccAdjVal', back); if (n) n.focus(); }, 30);
}

// ----- Importar -----
function calendarHtml(suc) {
  const fs = CARGAS.conteos.filter((d) => Number(d.sucursal_id) === Number(suc.id));
  const byFecha = Object.fromEntries(fs.map((d) => [d.fecha, d]));
  let months = [...new Set(fs.map((f) => f.fecha.slice(0, 7)))].sort().reverse();
  const more = months.length > 3 && !UI.calAll;
  if (more) months = months.slice(0, 3);
  const dows = ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => `<span class="dow" aria-hidden="true">${d}</span>`).join('');
  return `<div class="card-panel"><div class="cc-head"><h2>${esc(suc.codigo + ' - ' + suc.name)}</h2><span class="muted cc-small">${fs.length} día(s) cargados</span></div>
    ${months.map((m) => {
      const [y, mo] = m.split('-').map(Number); const n = new Date(y, mo, 0).getDate(); const first = (new Date(y, mo - 1, 1).getDay() + 6) % 7;
      let cells = ''; for (let i = 0; i < first; i++) cells += '<span class="cc-day blank"></span>';
      for (let d = 1; d <= n; d++) {
        const iso = m + '-' + String(d).padStart(2, '0'); const doc = byFecha[iso];
        const sel = UI.selDay && UI.selDay.id === (doc && doc.id);
        cells += doc ? `<button type="button" class="cc-day" data-day="${doc.id}" aria-pressed="${sel}" title="Conteo del ${fd(iso)}">${d}</button>` : `<span class="cc-day">${d}</span>`;
      }
      const mes = new Date(y, mo - 1, 1).toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });
      return `<p class="cc-month">${mes.charAt(0).toUpperCase() + mes.slice(1)}</p><div class="cc-cal">${dows}${cells}</div>`;
    }).join('') || '<p class="muted cc-small">Todavía no hay conteos de esta sucursal.</p>'}
    ${more ? '<button type="button" class="link-toggle" data-calall="1">Ver meses anteriores</button>' : ''}
  </div>`;
}
function vImportar() {
  const sel = UI.selDay ? CARGAS.conteos.find((d) => d.id === UI.selDay.id) : null;
  const sucs = META.sucursales;
  const pend = UI.pendingSales.map((p) => `<div class="card-panel cc-pending"><h2>Ventas: ${esc(p.archivo)}</h2>
    <p class="cc-meta">${p.rows.length} renglones · ${m$(p.rows.reduce((a, r) => a + r.v, 0))} en candy. El reporte no trae fechas: indicá qué período cubre.</p>
    <div class="cc-row">
      <div class="field"><label for="ps-d-${p.tmp}">Desde</label><input type="date" id="ps-d-${p.tmp}" data-ps="${p.tmp}" data-k="desde" value="${esc(p.desde)}"></div>
      <div class="field"><label for="ps-h-${p.tmp}">Hasta</label><input type="date" id="ps-h-${p.tmp}" data-ps="${p.tmp}" data-k="hasta" value="${esc(p.hasta)}"></div>
      <div class="field"><label for="ps-s-${p.tmp}">Sucursal</label><select id="ps-s-${p.tmp}" data-ps="${p.tmp}" data-k="sucursal">${sucs.map((s) => `<option value="${s.id}"${Number(s.id) === Number(p.sucursal) ? ' selected' : ''}>${esc(s.codigo + ' - ' + s.name)}</option>`).join('')}</select></div>
      <button type="button" class="btn" data-savesales="${p.tmp}">Guardar ventas</button><button type="button" class="btn secondary" data-dropsales="${p.tmp}">Descartar</button>
    </div></div>`).join('');
  const ventas = CARGAS.ventas;
  const pap = PAPELERA ? PAPELERA.items : [];
  return `<div class="cc-drop" id="ccDrop" tabindex="0" role="button" aria-label="Elegir archivos para importar">
      <strong>Soltá acá los reportes descargados del sistema</strong>
      <span class="muted cc-small">Podés subir varios a la vez: conteos diarios (.xls), consulta de productos, dashboard de ventas o tu planilla de costos. El tipo se reconoce solo.</span>
      <span class="btn">Elegir archivos</span>
    </div>
    ${UI.results.length ? `<div class="cc-results">${UI.results.map((r) => `<div class="cc-result${r.err ? ' err' : r.busy ? ' busy' : ''}">${esc(r.s)}</div>`).join('')}</div>` : ''}
    ${pend}
    <div class="grid-2">
      <div>
        <h2>Conteos cargados</h2>
        ${sel ? `<div class="card-panel"><div class="cc-head"><h2>Conteo del ${fd(sel.fecha)}</h2><button type="button" class="link-toggle" data-closeday="1">Cerrar</button></div>
          <p class="cc-meta">${esc(sucLabel(sel.sucursal_id))} · responsable ${esc(sel.responsable || '—')} · ${sel.items} ítems · ${sel.con_diferencia} con diferencia · ${sel.sin_contar} sin contar · archivo ${esc(sel.archivo || '')}${sel.created_by_name ? ' · importó ' + esc(sel.created_by_name) : ''}</p>
          <p class="cc-small muted">Para corregir una diferencia de este día usá <a href="/concesiones.html?vista=diarias">Diferencias diarias</a>. Si volvés a subir el reporte de este día, el anterior queda guardado como reemplazado.</p>
          <div style="margin-top:10px"><button type="button" class="btn danger secondary small" data-delconteo="${sel.id}">Eliminar este conteo</button></div></div>` : ''}
        ${sucs.map(calendarHtml).join('')}
      </div>
      <div>
        <h2>Ventas cargadas</h2>
        <div class="card-panel"><div class="cc-list">${ventas.map((s) => `<div class="cc-li"><div><b>${fd(s.desde)} al ${fd(s.hasta)}</b> <span class="muted cc-small">· ${esc(sucName(s.sucursal_id))} · ${m$(s.rows.reduce((a, r) => a + r.v, 0))}</span></div>
          <span class="acts">${s.excluida ? '<span class="tag warn">excluida del cálculo</span>' : ''}<button type="button" class="link-toggle" data-togsale="${s.id}" data-excl="${s.excluida ? 0 : 1}">${s.excluida ? 'Volver a incluir' : 'Excluir del cálculo'}</button><button type="button" class="link-toggle" style="color:var(--danger)" data-delventa="${s.id}">Eliminar</button></span></div>`).join('') || '<p class="muted">Todavía no hay ventas.</p>'}</div></div>
        ${CONC_COPIA_ROLES.includes(USER.role) ? `<h2>Pasar datos del sistema anterior</h2>
        <div class="card-panel"><p class="muted cc-small" style="margin:0 0 10px">Pasa a NichanTools una copia de seguridad (.json) descargada de "Diferencias Candy": catálogo, conteos, ventas, costos con su historial, recetas y ajustes. Se puede correr más de una vez: lo que ya está cargado no se duplica.</p>
          <button type="button" class="btn secondary" data-copia="1">Pasar datos desde una copia (.json)</button>
          ${UI.copiaInforme ? informeCopiaHtml(UI.copiaInforme) : ''}</div>` : ''}
        <h2>Catálogo</h2>
        <div class="card-panel"><p style="margin:0">${META.productos.length} productos e insumos.</p><p class="muted cc-small" style="margin:4px 0 0">Se actualiza cada vez que subís la consulta de productos. De ahí salen los precios de venta de lista.</p></div>
        <div class="cc-head"><h2>Papelera</h2><label class="cc-check"><input type="checkbox" id="ccPapTodos" ${UI.papeleraTodos ? 'checked' : ''}> Ver también lo restaurado</label></div>
        <div class="card-panel"><p class="muted cc-small" style="margin:0 0 6px">Lo que se elimina (conteos, ventas, costos, ajustes, líneas de receta, códigos de sucursal) queda acá completo y se puede restaurar.</p>
          <div class="cc-list">${pap.map((p) => `<div class="cc-li"><div><span class="tag neutral">${esc(p.tipo)}</span> ${esc(p.resumen)}<span class="cell-sub">Eliminado ${esc(fmtDateTime(p.eliminado_at))}${p.eliminado_por_name ? ' por ' + esc(p.eliminado_por_name) : ''}${p.restaurado_at ? ` · restaurado ${esc(fmtDateTime(p.restaurado_at))}${p.restaurado_por_name ? ' por ' + esc(p.restaurado_por_name) : ''}` : ''}</span></div>
            <span class="acts">${p.restaurado_at ? '<span class="tag ok">restaurado</span>' : `<button type="button" class="btn secondary small" data-restaurar="${p.id}">Restaurar</button>`}</span></div>`).join('') || '<p class="muted cc-small" style="margin:0">La papelera está vacía.</p>'}</div></div>
      </div>
    </div>`;
}
function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(new Error('no se pudo leer el archivo'));
    fr.readAsDataURL(file);
  });
}
async function handleFiles(files) {
  if (!files.length) return;
  UI.results = files.map((f) => ({ s: `${f.name}: importando…`, busy: true }));
  render();
  const f0 = fechas(UI.sucursal); const last = f0.length ? f0[f0.length - 1] : hoy();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      const contenido = await readAsBase64(f);
      const r = await api('/api/concesiones/importar', { method: 'POST', body: JSON.stringify({ nombre: f.name, contenido }) });
      UI.results[i] = { s: r.mensaje };
      if (r.tipo === 'ventas') {
        UI.pendingSales.push({ tmp: Math.random().toString(36).slice(2), archivo: f.name, rows: r.rows, entradas: r.entradas, desde: last.slice(0, 8) + '01', hasta: last, sucursal: UI.sucursal !== 'all' ? UI.sucursal : (META.sucursales[0] && META.sucursales[0].id) });
      }
      if (r.tipo === 'conteo') { UI.sucursal = r.sucursal.id; UI.desde = null; UI.hasta = null; }
    } catch (e) {
      UI.results[i] = { err: true, s: e.message.startsWith(f.name) ? e.message : `${f.name}: ${e.message}` };
    }
    render();
  }
  await Promise.all([loadMeta(), loadCargas()]);
  ensureSelection();
  render();
}

// ----- Costos -----
function itemsUniverse() {
  const set = new Map();
  const add = (c, d) => { if (!set.has(c)) set.set(c, d || (S.catalog[c] && S.catalog[c].d) || c); };
  for (const x of CARGAS.contados) add(x.c, (S.catalog[x.c] && S.catalog[x.c].d) || x.d);
  for (const R of Object.values(S.recipes)) for (const k of (R.comps || [])) if (k.c) add(k.c);
  const u = usedInMap();
  return [...set.entries()].map(([c, d]) => ({ c, d, tipo: tipoLabel(c, u) })).sort((a, b) => a.d.localeCompare(b.d));
}
function histSorted(c) { const it = S.costs[c]; return it ? it.hist.slice().sort((a, b) => (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : a.id - b.id)) : []; }
function suggestedCost(c) {
  const ss = [...CARGAS.ventas].sort((a, b) => (a.hasta < b.hasta ? 1 : -1));
  for (const s of ss) { const r = s.rows.filter((x) => x.c === c && x.mg && x.pu > 0); if (r.length) { const x = r[0]; return { costo: x.pu / (1 + x.mg / 100), mg: x.mg, pu: x.pu }; } }
  return null;
}
function vCostos() {
  const today = hoy();
  const noCost = (c) => L.costAt(S.costs, c, today) === null;
  const all = itemsUniverse();
  let list = all;
  if (UI.onlyNoCost) list = list.filter((i) => noCost(i.c));
  if (UI.filtro) list = list.filter((i) => L.norm(i.d).includes(L.norm(UI.filtro)) || i.c === UI.filtro);
  const sin = all.filter((i) => noCost(i.c)).length;
  const vig = (c) => { const h = histSorted(c).filter(L.validCost); let cur = null; for (const e of h) if (e.desde <= today) cur = e; return cur || h[0] || null; };
  const histRows = (c) => {
    let prev = null;
    return histSorted(c).map((e) => {
      const valid = L.validCost(e); const rep = valid && prev !== null && Number(prev) === Number(e.costo); if (valid) prev = e.costo;
      const bad = /^fecha inválida/i.test(e.motivo || '') && !e.original;
      const st = bad ? '<span class="tag bad">fecha inválida · no se usa</span>' : e.anulado ? '<span class="tag neutral">anulado · no se usa</span>' : rep ? '<span class="tag neutral">repite el costo anterior</span>' : '<span class="tag ok">activo</span>';
      return `<tr class="cc-hist"><td colspan="3"><span class="cell-sub" style="margin:0">${e.original ? `corregido (antes ${fd(e.original.desde)} · ${m$(e.original.costo)})` : (e.cargado ? 'cargado el ' + fd(String(e.cargado).slice(0, 10)) : '')}${e.motivo ? ' · ' + esc(e.motivo) : ''}</span></td>
        <td colspan="2"><span class="cc-inline"><input type="number" step="any" min="0" data-hc="${e.id}" value="${e.costo}" aria-label="Costo"><input type="date" data-hd="${e.id}" value="${bad ? '' : esc(e.desde)}" aria-label="Vigente desde"></span></td>
        <td><button type="button" class="btn secondary small" data-fixcost="${e.id}">Guardar corrección</button></td>
        <td colspan="2"><span class="cc-inline" style="flex-wrap:wrap">${st}<button type="button" class="link-toggle" data-voidcost="${e.id}" data-anular="${e.anulado ? 0 : 1}">${e.anulado ? 'Reactivar' : 'Anular'}</button><button type="button" class="link-toggle" style="color:var(--danger)" data-delcost="${e.id}">Eliminar</button></span></td></tr>`;
    }).join('');
  };
  return `<div class="card-panel"><div class="cc-head"><div><h2>Costos de compra</h2>
    <p class="cc-meta" style="margin:4px 0 0">Para cargar un costo escribí el valor y la fecha desde la que rige, y tocá Guardar. Los conteos anteriores a esa fecha siguen con el costo viejo. Un costo mal cargado se corrige, se anula o se elimina (va a la papelera) desde su historial. <b>${sin} ítem(s) sin costo.</b></p></div>
    <span class="cc-inline" style="flex-wrap:wrap"><button type="button" class="btn secondary" data-export="costos">${uiIcon('download')}Descargar planilla de costos</button><a class="btn secondary" href="/concesiones.html?vista=importar">Subir planilla completada</a></span></div></div>
  <div class="cc-toolbar"><div class="field" style="flex:1 1 220px"><label for="ccFiltro">Buscar ítem</label><input id="ccFiltro" type="search" value="${esc(UI.filtro)}" placeholder="Nombre o código"></div>
    <label class="cc-check"><input type="checkbox" id="ccOnlyNo" ${UI.onlyNoCost ? 'checked' : ''}> Solo sin costo</label></div>
  <div class="card-panel"><div class="table-scroll"><table class="list-table cc-table table-sticky-first"><thead><tr><th>Ítem</th><th>Tipo</th><th>Unidad</th><th class="num">Costo vigente hoy</th><th>Nuevo costo · desde</th><th></th><th class="num">Sugerido del sistema</th><th>Historial</th></tr></thead><tbody>
  ${list.map((i) => {
    const v = vig(i.c); const sg = suggestedCost(i.c); const n = (S.costs[i.c] || { hist: [] }).hist.length; const open = UI.histOpen === i.c;
    const unidad = (S.catalog[i.c] && S.catalog[i.c].unidad) || '';
    return `<tr><td class="desc"><span class="cc-code">${esc(i.c)}</span>${esc(i.d)}</td><td>${i.tipo}</td>
      <td>${S.catalog[i.c] ? `<input class="cc-unit" data-cu="${esc(i.c)}" value="${esc(unidad)}" placeholder="u, kg, lt" aria-label="Unidad de ${esc(i.d)}">` : '<span class="muted">—</span>'}</td>
      <td class="cc-num">${v ? m$(v.costo) + `<span class="cell-sub">desde ${fd(v.desde)}</span>` : '<span class="tag bad">sin costo</span>'}</td>
      <td><span class="cc-inline"><input type="number" step="any" min="0" data-nc="${esc(i.c)}" placeholder="costo" aria-label="Nuevo costo de ${esc(i.d)}"><input type="date" data-nd="${esc(i.c)}" value="${today}" aria-label="Vigente desde"></span></td>
      <td><button type="button" class="btn small" data-savecost="${esc(i.c)}">Guardar</button></td>
      <td class="cc-num">${sg ? m$(sg.costo) + ` <button type="button" class="link-toggle" data-usesg="${esc(i.c)}|${sg.costo.toFixed(2)}" title="Calculado con el margen ${sg.mg}% del dashboard de ventas">Usar</button>` : '<span class="muted">—</span>'}</td>
      <td>${n ? `<button type="button" class="link-toggle" data-histtoggle="${esc(i.c)}" aria-expanded="${open}">${open ? 'Ocultar' : 'Ver'} (${n})</button>` : '<span class="muted cc-small">—</span>'}</td></tr>${open ? histRows(i.c) : ''}`;
  }).join('') || '<tr><td colspan="8" class="muted">No hay ítems para mostrar.</td></tr>'}
  </tbody></table></div></div>`;
}

// ----- Recetas -----
function vRecetas() {
  const u = usedInMap();
  const insumos = Object.entries(S.catalog).filter(([c, x]) => x.tipo === 'insumo' || u[c] || (/quento|nacho/i.test(x.d) && x.precio === 0)).map(([c, x]) => ({ c, d: x.d || c })).sort((a, b) => a.d.localeCompare(b.d));
  const counted = new Set(CARGAS.contados.map((x) => x.c));
  const prods = Object.entries(S.catalog).filter(([c, x]) => x.tipo === 'producto' && !u[c] && (!counted.has(c) || S.recipes[c])).map(([c, x]) => ({ c, d: x.d || c, precio: x.precio })).sort((a, b) => a.d.localeCompare(b.d));
  const R = compute(UI.sucursal);
  const q = L.norm(UI.filtro);
  const shown = prods.filter((p) => !q || L.norm(p.d).includes(q));
  const pend = prods.filter((p) => S.recipes[p.c] && !S.recipes[p.c].revisada).length;
  const costHasta = UI.hasta || hoy();
  return `<div class="card-panel"><h2>Recetas: de qué insumos se arma cada producto</h2>
    <p class="cc-meta" style="margin:0">Las ventas vienen por producto (los combos ya llegan desarmados en productos), y cada producto consume insumos. Con esto se calcula cuánto se dejó de vender por cada insumo faltante y el consumo teórico. Cargá la cantidad de cada insumo por unidad vendida, en la misma unidad en la que se cuenta el stock. ${pend ? `<b>${pend} receta(s) sugerida(s) sin revisar.</b>` : ''}</p>
    <p class="cc-meta" style="margin:6px 0 0">Precios y vendidos del período ${fd(UI.desde)} al ${fd(UI.hasta)} · ${UI.sucursal === 'all' ? 'todas las sucursales' : esc(sucLabel(UI.sucursal))} (se cambia en <a href="/concesiones.html?vista=resumen">Resumen</a>).</p></div>
  <div class="cc-toolbar"><div class="field" style="flex:1 1 220px"><label for="ccFiltro">Buscar producto</label><input id="ccFiltro" type="search" value="${esc(UI.filtro)}" placeholder="Nombre del producto"></div></div>
  ${shown.map((p) => {
    const r = S.recipes[p.c]; const rc = R.recipeCost(p.c); const pr = R.priceOf(p.c); const sold = R.sold[p.c];
    const st = !r ? '<span class="tag neutral">sin receta</span>' : !r.revisada ? '<span class="tag warn">sugerida · revisar</span>' : rc.complete ? '<span class="tag ok">completa</span>' : '<span class="tag warn">incompleta</span>';
    return `<details class="cc-rec" ${UI.open === p.c ? 'open' : ''} data-rec="${esc(p.c)}"><summary><span class="name"><b>${esc(p.d)}</b> <span class="cc-code">${esc(p.c)}</span></span>
      <span class="cc-inline cc-small" style="flex-wrap:wrap">${st}<span class="muted">Costo receta ${rc.cost !== null && rc.complete ? m$(rc.cost) : '—'} · precio ${m$(pr)}${rc.complete && rc.cost > 0 && pr > 0 ? ' · cada $1 de insumo vende ' + m$(pr / rc.cost) : ''}${sold ? ' · ' + fmtU(sold.q) + ' vendidos' : ''}</span></span></summary>
      <div class="body">${r && r.comps.length ? '<div class="cc-comp head"><span>Insumo</span><span>Cantidad</span><span>Unidad</span><span>Costo x unidad</span><span style="text-align:right">Subtotal</span><span></span></div>' : ''}
      ${(r ? r.comps : []).map((k, ix) => {
        const cu = k.c ? L.costAt(S.costs, k.c, costHasta) : null; const un = k.c && S.catalog[k.c] ? (S.catalog[k.c].unidad || '') : '';
        // Cada campo con su rótulo: en escritorio lo da el encabezado de
        // columnas; en celular (sin encabezado) se ve el rótulo del campo.
        return `<div class="cc-comp"><label class="cc-f cc-f-ins"><span>Insumo</span><select data-rc="${esc(p.c)}" data-ix="${ix}" data-f="c"><option value="">Elegí un insumo</option>${insumos.map((i) => `<option value="${esc(i.c)}"${i.c === k.c ? ' selected' : ''}>${esc(i.d)}</option>`).join('')}</select></label>
          <label class="cc-f"><span>Cantidad</span><input type="number" step="any" min="0" inputmode="decimal" placeholder="cantidad" data-rc="${esc(p.c)}" data-ix="${ix}" data-f="q" value="${k.q ?? ''}"></label>
          <label class="cc-f"><span>Unidad</span><input data-ru="${esc(k.c)}" value="${esc(un)}" placeholder="u, kg, lt" ${k.c ? '' : 'disabled'}></label>
          <label class="cc-f"><span>Costo x unidad</span><input type="number" step="any" min="0" inputmode="decimal" data-rcost="${esc(k.c)}" value="${cu ?? ''}" placeholder="costo x unidad" ${k.c ? '' : 'disabled'}></label>
          <span class="sub"><span class="cc-f-lbl">Subtotal </span>${cu !== null && k.q !== null && k.q !== '' ? m$(cu * k.q) : (k.c && cu === null ? 'sin costo' : '—')}</span>
          <button type="button" class="icon-btn" title="Quitar" aria-label="Quitar insumo" data-rmcomp="${esc(p.c)}|${ix}">×</button></div>`;
      }).join('')}
      ${rc.missing && rc.missing.length && r ? `<p class="cc-small" style="color:var(--warn)">Falta: ${esc(rc.missing.join(', '))}</p>` : ''}
      <div class="cc-row" style="margin-top:8px"><button type="button" class="btn secondary small" data-addcomp="${esc(p.c)}">Agregar insumo</button>${r && !r.revisada ? `<button type="button" class="btn small" data-okrec="${esc(p.c)}">Marcar como revisada</button>` : ''}</div></div></details>`;
  }).join('') || '<div class="card-panel"><p class="muted" style="margin:0">No hay productos para mostrar. Importá la consulta de productos para tener el catálogo.</p></div>'}`;
}
async function saveRecipe(p, comps, revisada) {
  const body = { comps: comps.map((k) => ({ c: k.c || '', q: k.q === '' || k.q === undefined ? null : k.q })) };
  if (revisada !== undefined) body.revisada = revisada;
  const r = await api(`/api/concesiones/recetas/${encodeURIComponent(p)}`, { method: 'PUT', body: JSON.stringify(body) });
  UI.open = p;
  await loadMeta(); buildS(); render();
  return r;
}

// ----- Cómo se calcula -----
function vMetodo() {
  const modo = META.modo || 'sumar';
  const conCodigo = new Set(META.sucursales.map((s) => Number(s.id)));
  const libres = META.sucursales_disponibles.filter((s) => !conCodigo.has(Number(s.id)));
  return `<div class="card-panel cc-method">
  <h2>Cómo se calcula</h2>
  <p>Cada conteo diario trae, por ítem, <code>Diferencia = Conteo − Stock del sistema</code>. Negativo es faltante, positivo es sobrante.</p>
  <h3>Sucursales</h3>
  <p class="cc-small">Cada conteo se asigna a su sucursal por el código que trae el reporte (por ejemplo “001 - ALTO VERDE” va a 001).</p>
  <div class="cc-codes">${META.sucursales.map((s) => `<div class="cc-row"><span class="pill" style="min-width:56px;justify-content:center">${esc(s.codigo)}</span>
      <select data-codsuc="${esc(s.codigo)}" aria-label="Sucursal del código ${esc(s.codigo)}">${META.sucursales_disponibles.map((d) => `<option value="${d.id}"${Number(d.id) === Number(s.id) ? ' selected' : ''}${Number(d.id) !== Number(s.id) && conCodigo.has(Number(d.id)) ? ' disabled' : ''}>${esc(d.name)}</option>`).join('')}</select>
      <button type="button" class="link-toggle" style="color:var(--danger)" data-delcod="${esc(s.codigo)}">Quitar</button></div>`).join('')}
    ${libres.length ? `<div class="cc-row"><input id="ccNewCod" inputmode="numeric" maxlength="3" placeholder="006" aria-label="Código nuevo"><select id="ccNewCodSuc" aria-label="Sucursal del código nuevo">${libres.map((d) => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select><button type="button" class="btn secondary small" data-addcod="1">Agregar código</button></div>` : ''}
  </div>
  <h3>Cómo se acumulan los días</h3>
  <label class="cc-radio"><input type="radio" name="ccModo" value="sumar" ${modo === 'sumar' ? 'checked' : ''}><span><b>Sumar las diferencias de cada día</b> (recomendado)<br><span class="cc-small muted">Para cuando el sistema ajusta el stock al conteo después de cargarlo. En tus reportes pasa eso: en la consulta de productos, el stock del agua mineral quedó en 246, igual a lo contado.</span></span></label>
  <label class="cc-radio"><input type="radio" name="ccModo" value="variacion" ${modo === 'variacion' ? 'checked' : ''}><span><b>Tomar la variación entre conteos</b><br><span class="cc-small muted">Para cuando el sistema no ajusta y la diferencia se arrastra de un día a otro. Se toma lo que cambió la diferencia respecto del conteo anterior.</span></span></label>
  <h3>Qué no se toma como faltante</h3>
  <p>Un renglón con el conteo vacío (típico de maíz, aceite, azúcar o jarabe a granel) significa que no se contó, aunque el reporte muestre toda la existencia como diferencia. Se ignora y queda marcado como “sin contar”.</p>
  <h3>Los indicadores</h3>
  <ul>
    <li><b>Pérdida en insumos:</b> unidades faltantes × costo vigente en la fecha del conteo.</li>
    <li><b>Venta perdida, productos de reventa</b> (agua, golosinas, chocolates): unidades faltantes × precio de venta promedio del período (o de lista si no hay ventas cargadas).</li>
    <li><b>Venta perdida, insumos:</b> pérdida a costo × cuánto se vende por cada $1 de insumo en los productos donde se usa (precio de venta ÷ costo de receta), ponderado por las ventas de cada producto. Así un vaso de 24oz que falta se valoriza como la gaseosa que no se pudo vender, sin contar dos veces el mismo producto.</li>
    <li><b>Ganancia no obtenida:</b> venta perdida − pérdida a costo.</li>
    <li><b>Resultado neto:</b> sobrantes − faltantes. Se muestra a costo y a precio de venta.</li>
    <li><b>% de pérdida:</b> resultado neto a costo ÷ costo teórico de lo vendido (ventas del período × costo de receta). También se muestra sobre las ventas de candy. Por ítem, <b>% s/ consumo</b> es la diferencia neta ÷ lo que se tendría que haber consumido según ventas y recetas.</li>
  </ul>
  <h3>Ventas</h3>
  <p>El dashboard de ventas no trae fechas, por eso se pide el período al importarlo. Si un reporte de ventas cubre más días que el período elegido, se prorratea por días.</p>
  <h3>Lo que se elimina</h3>
  <p>Conteos, ventas, costos, ajustes, líneas de receta y códigos de sucursal que se eliminan quedan completos en la <a href="/concesiones.html?vista=importar">papelera (en Importar reportes)</a> y se pueden restaurar.</p>
  <h3>Rutina diaria</h3>
  <ul><li>Descargar el conteo de stock del día y soltarlo en Importar.</li><li>Una vez por semana o por mes: subir el dashboard de ventas con su período y la consulta de productos si cambiaron precios.</li><li>Cuando llega una compra con precio nuevo: actualizar el costo con su fecha.</li></ul>
  </div>`;
}

// ---------------- Reportes (Ronda C7, docs/concesiones/PLAN-2.md) ----------------
// Cálculo en public/js/concesiones-reportes.js (CR), el mismo que usa la
// descarga a Excel del servidor. Una sola pestaña "Reportes" con cuatro
// sub-vistas (?vista=reportes&r=...), para no sumar cuatro pestañas más.
const REPORTES = [
  { key: 'stock', label: 'Stock del día' },
  { key: 'insumos', label: 'Insumos vendidos' },
  { key: 'composicion', label: 'Composición de ventas' },
  { key: 'rendimiento', label: 'Rendimiento por períodos' },
];
const finDeMes = (iso) => { const d = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0); return L.toISO(d); };
const mesDe = (iso, delta) => { const d = new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + delta, 1); const a = L.toISO(d); return { desde: a, hasta: finDeMes(a) }; };
const ultimaFecha = () => { const f = fechas('all'); return f.length ? f[f.length - 1] : hoy(); };
function ensureReportes() {
  const ids = META.sucursales.map((s) => Number(s.id));
  UI.rSucs = Array.isArray(UI.rSucs) ? UI.rSucs.map(Number).filter((id) => ids.includes(id)) : [];
  if (!UI.rSucs.length) UI.rSucs = ids.slice();
  const ok = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  if (!ok(UI.rFecha)) UI.rFecha = ultimaFecha();
  if (!['conteo', 'stock', 'diferencia'].includes(UI.rDato)) UI.rDato = 'conteo';
  const per = (P) => P && ok(P.desde) && ok(P.hasta) && P.desde <= P.hasta;
  if (!per(UI.rB) || !per(UI.rA)) { const ref = ultimaFecha(); UI.rB = mesDe(ref, 0); UI.rA = mesDe(ref, -1); }
}
function reportRango() {
  if (UI.rep === 'stock') return { desde: UI.rFecha, hasta: UI.rFecha };
  if (UI.rep === 'rendimiento') return { desde: UI.rA.desde < UI.rB.desde ? UI.rA.desde : UI.rB.desde, hasta: UI.rA.hasta > UI.rB.hasta ? UI.rA.hasta : UI.rB.hasta };
  return { desde: UI.desde, hasta: UI.hasta };
}
async function loadDatosReporte() {
  const r = reportRango();
  DATOS = await api('/api/concesiones/datos?' + new URLSearchParams({ desde: r.desde, hasta: r.hasta }).toString());
}
function sucChipsHtml() {
  return `<div class="field cc-rsucs"><span class="cc-lbl">Sucursales</span><div class="cc-chips" role="group" aria-label="Sucursales del reporte">
    ${META.sucursales.map((s) => { const on = UI.rSucs.includes(Number(s.id)); return `<button type="button" class="cc-chip${on ? ' on' : ''}" data-rsuc="${s.id}" aria-pressed="${on}">${esc(s.codigo + ' - ' + s.name)}</button>`; }).join('')}
    <button type="button" class="cc-chip" data-rsuc="todas">Todas</button></div></div>`;
}
const expBtn = () => `<button type="button" class="btn secondary" data-export="reporte"${UI.rSucs.length ? '' : ' disabled'}>${uiIcon('download')}Descargar Excel</button>`;
function repTabsHtml() {
  return `<nav class="cc-subtabs" aria-label="Reportes">${REPORTES.map((r) => `<a href="/concesiones.html?vista=reportes&r=${r.key}"${r.key === UI.rep ? ' class="active" aria-current="page"' : ''}>${esc(r.label)}</a>`).join('')}</nav>`;
}
const sinSucursales = '<div class="callout warn">Elegí al menos una sucursal.</div>';

function vRepStock() {
  const res = CR.stockDelDia(S, { fecha: UI.rFecha, sucs: UI.rSucs, dato: UI.rDato });
  const nq = L.norm(UI.filtro || '');
  const rows = res.rows.filter((r) => (!UI.rTipo || r.tipo === UI.rTipo) && (!nq || L.norm(r.d).includes(nq) || L.norm(r.c).includes(nq)));
  const sinConteo = res.sucursales.filter((s) => !s.conConteo);
  const cell = (x) => {
    if (x.estado === 'sc') return '<td class="cc-num"><span class="tag warn" title="En el conteo, pero no se contó">s/c</span></td>';
    if (x.estado === 'no_figura') return '<td class="cc-num muted" title="El ítem no está en el conteo de esta sucursal">—</td>';
    if (x.estado === 'sin_conteo') return '<td class="cc-num muted" title="Sin conteo ese día">sin conteo</td>';
    const cls = UI.rDato === 'diferencia' ? sgn(x.v) : '';
    return `<td class="cc-num ${cls}"${x.ajustado ? ' title="Ajustado a mano"' : ''}>${fmtU(x.v)}${x.ajustado ? ' <span class="tag info">aj.</span>' : ''}</td>`;
  };
  return `<div class="cc-toolbar">
    ${sucChipsHtml()}
    <div class="field"><label for="ccRFecha">Fecha</label><input type="date" id="ccRFecha" value="${esc(UI.rFecha)}"></div>
    <div class="field"><label for="ccRDato">Dato</label><select id="ccRDato">${[['conteo', 'Conteo'], ['stock', 'Stock del sistema'], ['diferencia', 'Diferencia (vigente)']].map(([k, l]) => `<option value="${k}"${UI.rDato === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label for="ccRTipo">Tipo</label><select id="ccRTipo"><option value="">Todos</option>${['Insumo', 'Reventa', 'Combo'].map((t) => `<option${UI.rTipo === t ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
    <div class="field"><label for="ccFiltro">Buscar ítem</label><input type="search" id="ccFiltro" value="${esc(UI.filtro)}" placeholder="Código o descripción"></div>
    <span class="cc-spacer"></span>${expBtn()}
  </div>
  ${!UI.rSucs.length ? sinSucursales : `
  <p class="cc-meta">${fd(res.fecha)} · ${rows.length} ítem(s) · ${UI.rDato === 'stock' ? 'stock del sistema de todos los ítems del conteo, contados o no (todos suman en el total)' : '"s/c" = en el conteo pero sin contar (no suma en el total)'} · "—" = el ítem no figura en el conteo de esa sucursal${UI.rDato === 'diferencia' ? ' · diferencia vigente: si hay un ajuste manual, se usa ese valor (aj.)' : ''}</p>
  ${sinConteo.length ? `<div class="callout warn"><b>Sin conteo ese día:</b> ${sinConteo.map((s) => esc(sucLabel(s.id))).join(', ')}.</div>` : ''}
  <div class="card-panel"><div class="table-scroll"><table class="list-table cc-table table-sticky-first">
    <thead><tr><th>Ítem</th><th>Tipo</th>${res.sucursales.map((s) => `<th class="num">${esc(sucLabel(s.id))}${s.conConteo ? '' : '<br><span class="cc-small muted">sin conteo</span>'}</th>`).join('')}<th class="num">Total</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td class="desc"><span class="cc-code">${esc(r.c)}</span>${esc(r.d)}</td><td>${r.tipo}</td>${res.sucursales.map((s) => cell(r.cells[s.id])).join('')}
      <td class="cc-num"><b>${fmtU(r.total)}</b>${r.sc ? ' <span class="tag warn" title="Alguna sucursal no lo contó: el total suma solo lo contado">con s/c</span>' : ''}</td></tr>`).join('')
      || `<tr><td colspan="${res.sucursales.length + 3}" class="muted">${res.sucursales.some((s) => s.conConteo) ? 'Ningún ítem coincide con los filtros.' : 'No hay conteos de las sucursales elegidas en esa fecha.'}</td></tr>`}</tbody>
  </table></div></div>`}`;
}

function vRepInsumos() {
  const top = `${toolbarHtml(false, expBtn())}<div class="cc-toolbar">${sucChipsHtml()}</div>`;
  if (!UI.rSucs.length) return top + sinSucursales;
  const res = CR.insumosVendidos(S, { desde: UI.desde, hasta: UI.hasta, sucs: UI.rSucs, contados: CARGAS.contados });
  const sinVentas = !res.ventasUsadas.length;
  return `${top}
  <p class="cc-meta">Consumo teórico: unidades vendidas de cada producto × cantidad de cada insumo de su receta (los combos y productos con receta se expanden). Ventas prorrateadas por días, igual que el Resumen. Costo vigente al ${fd(UI.hasta)}.</p>
  ${sinVentas ? '<div class="callout info"><b>Sin ventas del período.</b>Importá el dashboard de ventas de estas fechas.</div>' : ''}
  ${res.avisos.map((a) => `<div class="callout warn">${esc(a)}</div>`).join('')}
  <div class="cc-kpis"><div class="cc-kpi"><span class="k">Insumos a costo</span><span class="v">${m$(res.total)}</span><span class="d">${res.rows.length} insumo(s)${res.parcial ? ' · parcial: hay faltantes (ver abajo)' : ''}</span></div></div>
  <div class="card-panel"><h2>Consumo por insumo</h2><div class="table-scroll"><table class="list-table cc-table table-sticky-first">
    <thead><tr><th>Insumo</th><th class="num">Unidades</th><th>Unidad</th><th class="num">Costo vigente</th><th class="num">$ a costo</th><th>Lo consumieron</th></tr></thead>
    <tbody>${res.rows.map((r) => `<tr><td class="desc"><span class="cc-code">${esc(r.c)}</span>${esc(r.d)}</td><td class="cc-num">${fmtU(r.u)}</td><td>${esc(r.unidad || '—')}</td>
      <td class="cc-num">${r.costo === null ? '<span class="tag bad">sin costo</span>' : m$(r.costo)}</td><td class="cc-num">${m$(r.monto)}</td>
      <td><details><summary>${r.prods.length} producto(s)</summary><ul class="cc-small">${r.prods.map((p) => `<li>${esc(p.d)}: ${fmtU(p.u)} (${fmtU(p.vendidos)} vendidos)</li>`).join('')}</ul></details></td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">No hay consumo calculable en el período.</td></tr>'}</tbody>
  </table></div></div>
  <div class="card-panel"><h2>Recetas incompletas</h2><p class="cc-small muted">No se estiman: falta una cantidad o hay un ciclo (no se suma nada del producto), o falta el costo de un insumo (las unidades se suman, el $ de ese insumo no).</p>
    ${res.incompletos.length ? `<div class="table-scroll"><table class="list-table cc-table"><thead><tr><th>Producto</th><th class="num">Vendidos</th><th>Qué falta</th><th>¿Suma unidades?</th></tr></thead><tbody>
    ${res.incompletos.map((x) => `<tr><td class="desc"><span class="cc-code">${esc(x.c)}</span>${esc(x.d)}</td><td class="cc-num">${fmtU(x.q)}</td><td>${x.motivos.map(esc).join('<br>')}</td><td>${x.estimado ? 'sí' : 'no'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted cc-small">Ninguna.</p>'}
    <p class="cc-small"><a href="/concesiones.html?vista=recetas">Revisar recetas</a></p></div>
  ${vendidosTabla('Se venden tal cual', 'Se cuentan directo en el stock (figuran en los conteos y no son insumos): no necesitan receta.', res.talCual)}
  ${vendidosTabla('Sin receta', 'Vendidos sin receta que no figuran en los conteos: falta cargar la receta (o el producto no se cuenta). No consumen insumos en este cálculo.', res.sinReceta)}`;
}

function vendidosTabla(titulo, ayuda, lista) {
  return `<div class="card-panel"><h2>${titulo}</h2><p class="cc-small muted">${ayuda}</p>
    ${lista.length ? `<div class="table-scroll"><table class="list-table cc-table"><thead><tr><th>Producto</th><th>Tipo</th><th class="num">Vendidos</th><th class="num">$ vendido</th></tr></thead><tbody>
    ${lista.map((x) => `<tr><td class="desc"><span class="cc-code">${esc(x.c)}</span>${esc(x.d)}</td><td>${x.tipo}</td><td class="cc-num">${fmtU(x.q)}</td><td class="cc-num">${m$(x.v)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted cc-small">Ninguno.</p>'}</div>`;
}

function vRepComposicion() {
  const top = `${toolbarHtml(false, expBtn())}<div class="cc-toolbar">${sucChipsHtml()}</div>`;
  if (!UI.rSucs.length) return top + sinSucursales;
  const res = CR.composicionVentas(S, { desde: UI.desde, hasta: UI.hasta, sucs: UI.rSucs });
  return `${top}
  <p class="cc-meta">Venta perdida = la del Resumen (faltantes a precio de venta). La de un insumo se reparte entre los grupos de los productos que lo usan, en proporción a ventas × precio, como el factor del Resumen.</p>
  ${res.sinVentas ? '<div class="callout info"><b>Sin ventas del período.</b>Importá el dashboard de ventas de estas fechas.</div>' : ''}
  ${res.sinAsignar.length ? `<div class="callout warn"><b>Venta perdida sin valorizar.</b>${res.sinAsignar.length} ítem(s) con faltantes no tienen precio, costo o receta completa y no suman: ${res.sinAsignar.slice(0, 8).map((x) => esc(x.d)).join(', ')}${res.sinAsignar.length > 8 ? '…' : ''}.</div>` : ''}
  <div class="cc-kpis">
    <div class="cc-kpi"><span class="k">Vendido</span><span class="v">${m$(res.totalV)}</span><span class="d">${res.productos.length} producto(s)</span></div>
    <div class="cc-kpi loss"><span class="k">Venta perdida</span><span class="v">${m$(-res.totalVP)}</span><span class="d">${pct(res.pctVP)} de lo vendido</span></div>
  </div>
  <div class="card-panel"><h2>Por grupo</h2><div class="table-scroll"><table class="list-table cc-table table-sticky-first">
    <thead><tr><th>Grupo</th><th class="num">Unidades</th><th class="num">$ vendido</th><th class="num">% del total</th><th class="num">Venta perdida</th><th class="num">V. perdida % de lo vendido</th></tr></thead>
    <tbody>${res.grupos.map((g) => `<tr><td>${esc(g.grupo)}</td><td class="cc-num">${fmtU(g.q)}</td><td class="cc-num">${m$(g.v)}</td><td class="cc-num">${pct(g.pct)}</td><td class="cc-num ${g.ventaPerd ? 'cc-neg' : ''}">${g.ventaPerd ? m$(-g.ventaPerd) : '—'}</td><td class="cc-num">${pct(g.pctVP)}</td></tr>`).join('')
      || '<tr><td colspan="6" class="muted">Sin ventas ni venta perdida en el período.</td></tr>'}
    ${res.grupos.length ? `<tr class="cc-total"><td><b>Total</b></td><td></td><td class="cc-num"><b>${m$(res.totalV)}</b></td><td class="cc-num">${res.totalV > 0 ? '100%' : '—'}</td><td class="cc-num"><b>${m$(-res.totalVP)}</b></td><td class="cc-num">${pct(res.pctVP)}</td></tr>` : ''}</tbody>
  </table></div></div>
  <div class="card-panel"><details><summary><b>Por producto</b> (${res.productos.length})</summary><div class="table-scroll"><table class="list-table cc-table table-sticky-first">
    <thead><tr><th>Producto</th><th>Grupo</th><th class="num">Unidades</th><th class="num">$ vendido</th><th class="num">% del total</th></tr></thead>
    <tbody>${res.productos.map((x) => `<tr><td class="desc"><span class="cc-code">${esc(x.c)}</span>${esc(x.d)}</td><td>${esc(x.grupo)}</td><td class="cc-num">${fmtU(x.q)}</td><td class="cc-num">${m$(x.v)}</td><td class="cc-num">${pct(x.pct)}</td></tr>`).join('')}</tbody>
  </table></div></details></div>`;
}

function vRepRendimiento() {
  const P = (k, P) => `<fieldset class="cc-period"><legend>Período ${k}</legend>
    <div class="field"><label for="cc${k}Desde">Desde</label><input type="date" id="cc${k}Desde" value="${esc(P.desde)}"></div>
    <div class="field"><label for="cc${k}Hasta">Hasta</label><input type="date" id="cc${k}Hasta" value="${esc(P.hasta)}"></div></fieldset>`;
  const top = `<div class="cc-toolbar">${sucChipsHtml()}</div><div class="cc-toolbar">${P('A', UI.rA)}${P('B', UI.rB)}
    <div class="cc-chips" role="group" aria-label="Atajos de períodos"><button type="button" class="cc-chip" data-rquick="mes">Mes actual vs. anterior</button><button type="button" class="cc-chip" data-rquick="anio">Mismo mes del año anterior</button></div>
    <span class="cc-spacer"></span>${expBtn()}</div>`;
  if (!UI.rSucs.length) return top + sinSucursales;
  const res = CR.rendimientoPeriodos(S, { sucs: UI.rSucs, A: UI.rA, B: UI.rB });
  const t = res.totales;
  const tv = (x, lbl) => `<div class="cc-kpi ${x.varV < 0 ? 'loss' : x.varV > 0 ? 'gain' : ''}"><span class="k">${lbl}</span><span class="v">${m$(x.varV)}</span><span class="d">A ${m$(x.a)} → B ${m$(x.b)} · ${pct(x.varPct)}</span></div>`;
  const u = (p) => (p ? fmtU(p.u) : '—');
  const v = (p) => (p ? m$(p.v) : '—');
  return `${top}
  <p class="cc-meta">Diferencia neta de cada período completo (con ajustes y el modo de acumulación del Resumen). Vendibles a precio de venta (promedio vendido o de lista); insumos a costo vigente de cada fecha. Variación = B − A.</p>
  ${res.sinValor ? `<div class="callout warn"><b>Sin valorizar.</b>${res.sinValor} ítem(s) no tienen costo o precio de venta en algún período: su $ no suma. <a href="/concesiones.html?vista=costos">Cargar costos</a></div>` : ''}
  <div class="cc-kpis">${tv(t.vendibles, 'Vendibles (a precio de venta)')}${tv(t.insumos, 'Insumos (a costo)')}${tv(t.general, 'Total general')}</div>
  <div class="card-panel"><div class="table-scroll"><table class="list-table cc-table table-sticky-first">
    <thead><tr><th>Ítem</th><th>Tipo</th><th class="num">Neto A (u)</th><th class="num">Neto A $</th><th class="num">Neto B (u)</th><th class="num">Neto B $</th><th class="num">Variación $</th><th class="num">Variación %</th></tr></thead>
    <tbody>${res.rows.map((r) => `<tr><td class="desc"><span class="cc-code">${esc(r.c)}</span>${esc(r.d)}${r.sinValor ? ' <span class="tag warn">sin valorizar</span>' : ''}</td><td>${r.tipo}</td>
      <td class="cc-num ${r.A ? sgn(r.A.u) : ''}">${u(r.A)}</td><td class="cc-num ${r.A ? sgn(r.A.v) : ''}">${v(r.A)}</td><td class="cc-num ${r.B ? sgn(r.B.u) : ''}">${u(r.B)}</td><td class="cc-num ${r.B ? sgn(r.B.v) : ''}">${v(r.B)}</td>
      <td class="cc-num ${sgn(r.varV)}">${m$(r.varV)}</td><td class="cc-num">${pct(r.varPct)}</td></tr>`).join('')
      || '<tr><td colspan="8" class="muted">No hay diferencias en ninguno de los dos períodos.</td></tr>'}</tbody>
  </table></div></div>`;
}

function vReportes() {
  if (!CARGAS.conteos.length) return emptyNoCounts();
  const R = { stock: vRepStock, insumos: vRepInsumos, composicion: vRepComposicion, rendimiento: vRepRendimiento };
  return repTabsHtml() + R[UI.rep]();
}

// ---------------- Descargas a Excel (Ronda C5) ----------------
// El archivo se arma en el servidor. Se pide con fetch (y no navegando a la
// URL) para que, si el servidor responde con un error, se vea como aviso.
async function descargar(tipo) {
  const p = new URLSearchParams();
  if (tipo === 'resumen') { if (UI.sucursal !== 'all') p.set('sucursal_id', UI.sucursal); p.set('desde', UI.desde); p.set('hasta', UI.hasta); }
  if (tipo === 'diarias') { p.set('sucursal_id', UI.dSuc); p.set('desde', UI.desde); p.set('hasta', UI.hasta); }
  if (tipo === 'reporte') {
    p.set('r', UI.rep); p.set('sucursales', UI.rSucs.join(','));
    if (UI.rep === 'stock') { p.set('fecha', UI.rFecha); p.set('dato', UI.rDato); if (UI.rTipo) p.set('tipo', UI.rTipo); if (UI.filtro) p.set('q', UI.filtro); }
    else if (UI.rep === 'rendimiento') { p.set('a_desde', UI.rA.desde); p.set('a_hasta', UI.rA.hasta); p.set('b_desde', UI.rB.desde); p.set('b_hasta', UI.rB.hasta); }
    else { p.set('desde', UI.desde); p.set('hasta', UI.hasta); }
  }
  const res = await fetch(`/api/concesiones/export/${tipo}?${p.toString()}`, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    try { msg = (await res.json()).error || msg; } catch { /* sin cuerpo JSON */ }
    if (res.status === 401) { window.location.href = '/login.html?motivo=sesion'; return; }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const m = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = m ? m[1] : `concesiones_${tipo}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------------- Pasar datos desde una copia (Ronda C5) ----------------
function informeCopiaHtml(inf) {
  const fila = (label, pasados, extra) => `<li><b>${label}:</b> ${pasados} pasado(s)${extra ? ' · ' + extra : ''}</li>`;
  const r = inf.informe;
  return `<div class="callout info" style="margin:12px 0 0"><b>${esc(inf.archivo)}</b>
    <ul style="margin:6px 0 0;padding-left:18px">
      ${fila('Conteos', r.conteos.pasados, `${r.conteos.ya_estaban} ya estaban${r.conteos.sin_sucursal ? `, ${r.conteos.sin_sucursal} sin sucursal` : ''}${r.conteos.invalidos ? `, ${r.conteos.invalidos} inválidos` : ''}`)}
      ${fila('Ventas', r.ventas.pasados, `${r.ventas.ya_estaban} ya estaban${r.ventas.sin_sucursal ? `, ${r.ventas.sin_sucursal} sin sucursal` : ''}${r.ventas.invalidos ? `, ${r.ventas.invalidos} inválidas` : ''}`)}
      ${fila('Costos', `${r.costos.registros_pasados} registro(s) de ${r.costos.items_pasados} ítem(s)`, `${r.costos.items_ya_tenian} ítem(s) ya tenían costos${r.costos.fecha_invalida ? `, ${r.costos.fecha_invalida} con fecha inválida (quedaron anulados)` : ''}${r.costos.invalidos ? `, ${r.costos.invalidos} sin valor` : ''}`)}
      ${fila('Recetas', r.recetas.pasados, `${r.recetas.ya_estaban} ya estaban`)}
      ${fila('Ajustes', `${r.ajustes.pasados} (${r.ajustes.registros_pasados} registro(s) de historial)`, `${r.ajustes.ya_estaban} ya estaban${r.ajustes.sin_sucursal ? `, ${r.ajustes.sin_sucursal} sin sucursal` : ''}${r.ajustes.motivo_completado ? `, ${r.ajustes.motivo_completado} justificación(es) completada(s) con "(sistema anterior)"` : ''}`)}
      ${fila('Productos', r.productos.pasados, `${r.productos.ya_estaban} ya estaban${r.productos.unidades ? `, ${r.productos.unidades} unidad(es)` : ''}`)}
      ${fila('Códigos de sucursal', r.codigos.pasados, `${r.codigos.ya_estaban} ya estaban${r.codigos.sin_sucursal ? `, ${r.codigos.sin_sucursal} sin sucursal` : ''}`)}
      ${r.configuracion.modo ? `<li><b>Modo de cálculo:</b> ${esc(r.configuracion.modo)}</li>` : ''}
    </ul>
    ${r.avisos.length ? `<details style="margin-top:8px"><summary>${r.avisos.length} aviso(s)</summary><ul style="margin:6px 0 0;padding-left:18px">${r.avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></details>` : ''}
  </div>`;
}
async function pasarCopiaDesdeArchivo(file) {
  let copia;
  try { copia = JSON.parse(await file.text()); } catch { showToast(`${file.name}: no es un archivo JSON válido.`, 'error'); return; }
  const ok = await confirmDialog({
    title: '¿Pasar los datos de esta copia?',
    message: `Se van a agregar los datos de "${file.name}" que todavía no estén cargados. Lo que ya existe no se modifica ni se duplica.`,
    confirmText: 'Pasar datos',
  });
  if (!ok) return;
  const btn = document.querySelector('[data-copia]');
  await run(btn, async () => {
    const r = await api('/api/concesiones/restaurar-copia', { method: 'POST', body: JSON.stringify({ nombre: file.name, copia }) });
    UI.copiaInforme = r;
    await reloadAll();
  }, 'Copia procesada');
}

// ---------------- Render y datos por vista ----------------
const RENDER = { resumen: vResumen, diarias: vDiarias, reportes: vReportes, importar: vImportar, costos: vCostos, recetas: vRecetas, metodo: vMetodo };
function render() {
  const el = view();
  const active = document.activeElement;
  const keep = active && el.contains(active) && active.id === 'ccFiltro' ? { id: active.id, pos: active.selectionStart } : null;
  el.innerHTML = RENDER[UI.vista]();
  if (UI.vista === 'resumen') mountPicker(true);
  if (UI.vista === 'diarias') mountPicker(false);
  bindTips(el);
  if (keep) { const n = document.getElementById(keep.id); if (n) { n.focus(); try { n.setSelectionRange(keep.pos, keep.pos); } catch { /* type=search */ } } }
}
async function refresh() {
  try {
    if (['resumen', 'recetas'].includes(UI.vista)) await loadDatos(UI.sucursal);
    else if (UI.vista === 'diarias') await loadDatos(UI.dSuc);
    else if (UI.vista === 'reportes') { ensureReportes(); await loadDatosReporte(); }
    else DATOS = null;
    if (UI.vista === 'importar') await loadPapelera();
    buildS();
    render();
  } catch (e) {
    view().innerHTML = `<div class="callout warn">${esc(e.message)}</div>`;
  }
}
async function reloadAll() {
  await Promise.all([loadMeta(), loadCargas()]);
  ensureSelection();
  await refresh();
}

// ---------------- Eventos ----------------
async function run(btn, fn, okMsg) {
  if (btn) btn.disabled = true;
  try { await fn(); if (okMsg) showToast(okMsg, 'success'); } catch (e) { showToast(e.message, 'error'); } finally { if (btn && btn.isConnected) btn.disabled = false; }
}
function bindEvents() {
  const el = view();
  const fileIn = document.getElementById('ccFileIn');
  fileIn.addEventListener('change', (e) => { handleFiles([...e.target.files]); e.target.value = ''; });
  const copiaIn = document.getElementById('ccCopiaIn');
  copiaIn.addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) pasarCopiaDesdeArchivo(f); });

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button, #ccDrop, th.sortable'); if (!t) return;
    const d = t.dataset;
    if (t.id === 'ccDrop') { fileIn.click(); return; }
    if (t.matches('th.sortable')) { sortBy(d.sort); return; }
    if (d.export) { await run(t, () => descargar(d.export)); return; }
    if (d.copia) { document.getElementById('ccCopiaIn').click(); return; }
    if (d.quick) { quick(d.quick, UI.vista === 'diarias' ? UI.dSuc : UI.vista === 'reportes' ? 'all' : UI.sucursal); saveUi(); await refresh(); return; }
    if (d.rsuc) {
      const id = Number(d.rsuc);
      if (d.rsuc === 'todas') UI.rSucs = META.sucursales.map((s) => Number(s.id));
      else UI.rSucs = UI.rSucs.includes(id) ? UI.rSucs.filter((x) => x !== id) : [...UI.rSucs, id];
      saveUi(); render(); return;
    }
    if (d.rquick) {
      // Atajos de R4 (PLAN-2): mes calendario actual contra el anterior, o
      // contra el mismo mes del año anterior. Al abrir la vista por primera
      // vez se propone el mes del último conteo (ensureReportes).
      const ref = hoy();
      UI.rB = mesDe(ref, 0); UI.rA = mesDe(ref, d.rquick === 'anio' ? -12 : -1);
      saveUi(); await refresh(); return;
    }
    if (d.cell) { const [fecha, c] = d.cell.split('|'); openEditor(fecha, c); return; }
    if (d.day) { UI.selDay = { id: Number(d.day) }; render(); return; }
    if (d.closeday) { UI.selDay = null; render(); return; }
    if (d.calall) { UI.calAll = true; render(); return; }
    if (d.histtoggle) { UI.histOpen = UI.histOpen === d.histtoggle ? null : d.histtoggle; render(); return; }
    if (d.dropsales) { UI.pendingSales = UI.pendingSales.filter((x) => x.tmp !== d.dropsales); render(); return; }
    if (d.savesales) {
      const p = UI.pendingSales.find((x) => x.tmp === d.savesales); if (!p) return;
      if (!p.desde || !p.hasta || p.desde > p.hasta) { showToast('Revisá las fechas: "desde" tiene que ser anterior a "hasta".', 'error'); return; }
      await run(t, async () => {
        await api('/api/concesiones/ventas', { method: 'POST', body: JSON.stringify({ sucursal_id: Number(p.sucursal), desde: p.desde, hasta: p.hasta, archivo: p.archivo, rows: p.rows, entradas: p.entradas }) });
        UI.pendingSales = UI.pendingSales.filter((x) => x !== p);
        await reloadAll();
      }, 'Ventas guardadas');
      return;
    }
    if (d.togsale) { await run(t, async () => { await api(`/api/concesiones/ventas/${d.togsale}`, { method: 'PATCH', body: JSON.stringify({ excluida: d.excl === '1' }) }); await reloadAll(); }, d.excl === '1' ? 'Ventas excluidas del cálculo' : 'Ventas incluidas'); return; }
    if (d.delventa || d.delconteo || d.delcost) {
      const [ruta, id, que] = d.delventa ? ['ventas', d.delventa, 'estas ventas'] : d.delconteo ? ['conteos', d.delconteo, 'este conteo'] : ['costos', d.delcost, 'este costo'];
      const ok = await confirmDialog({ title: `¿Eliminar ${que}?`, message: 'Va a la papelera (en Importar reportes) con todos sus datos y se puede restaurar.', confirmText: 'Eliminar', danger: true });
      if (!ok) return;
      await run(null, async () => { await api(`/api/concesiones/${ruta}/${id}`, { method: 'DELETE' }); if (d.delconteo) UI.selDay = null; await reloadAll(); }, 'Se movió a la papelera');
      return;
    }
    if (d.restaurar) { await run(t, async () => { await api(`/api/concesiones/papelera/${d.restaurar}/restaurar`, { method: 'POST' }); await reloadAll(); }, 'Restaurado'); return; }
    if (d.savecost || d.usesg) {
      let c, costo, desde;
      if (d.usesg) { [c, costo] = d.usesg.split('|'); desde = hoy(); } else {
        c = d.savecost; costo = el.querySelector(`[data-nc="${CSS.escape(c)}"]`).value; desde = el.querySelector(`[data-nd="${CSS.escape(c)}"]`).value;
        if (costo === '' || Number.isNaN(Number(costo)) || Number(costo) < 0) { showToast('Escribí un costo válido.', 'error'); return; }
        if (!validDate(desde)) { showToast('Revisá la fecha: tiene que ser una fecha completa entre 2020 y los próximos 60 días.', 'error'); return; }
      }
      await run(t, async () => { const r = await api('/api/concesiones/costos', { method: 'POST', body: JSON.stringify({ codigo: c, costo: Number(costo), vigente_desde: desde }) }); showToast(r.mensaje, 'success'); await loadMeta(); buildS(); render(); });
      return;
    }
    if (d.fixcost) {
      const v = el.querySelector(`[data-hc="${d.fixcost}"]`).value; const f = el.querySelector(`[data-hd="${d.fixcost}"]`).value;
      if (!validDate(f)) { showToast('Revisá la fecha: tiene que ser una fecha completa entre 2020 y los próximos 60 días.', 'error'); return; }
      if (v === '' || Number.isNaN(Number(v)) || Number(v) < 0) { showToast('Escribí un costo válido.', 'error'); return; }
      await run(t, async () => { await api(`/api/concesiones/costos/${d.fixcost}`, { method: 'PATCH', body: JSON.stringify({ costo: Number(v), vigente_desde: f }) }); await loadMeta(); buildS(); render(); }, 'Corrección guardada');
      return;
    }
    if (d.voidcost) {
      const anular = d.anular === '1';
      await run(t, async () => { await api(`/api/concesiones/costos/${d.voidcost}`, { method: 'PATCH', body: JSON.stringify({ anulado: anular }) }); await loadMeta(); buildS(); render(); }, anular ? 'Costo anulado: queda en el historial pero no se usa' : 'Costo reactivado');
      return;
    }
    if (d.addcomp) { const r = S.recipes[d.addcomp] || { comps: [] }; await run(t, () => saveRecipe(d.addcomp, [...r.comps, { c: '', q: null }])); return; }
    if (d.rmcomp) {
      const [p, ix] = d.rmcomp.split('|'); const r = S.recipes[p]; const quitado = r.comps[Number(ix)];
      await run(t, () => saveRecipe(p, r.comps.filter((_, i) => i !== Number(ix))), quitado && quitado.c ? 'Insumo quitado (queda en la papelera)' : null);
      return;
    }
    if (d.okrec) { await run(t, () => saveRecipe(d.okrec, S.recipes[d.okrec].comps, true), 'Receta revisada'); return; }
    if (d.delcod) {
      const ok = await confirmDialog({ title: `¿Quitar el código ${d.delcod}?`, message: 'Los conteos con ese código no se van a poder importar hasta asociarlo de nuevo. Queda en la papelera y se puede restaurar. Los datos ya cargados no cambian.', confirmText: 'Quitar', danger: true });
      if (!ok) return;
      await run(null, async () => { await api(`/api/concesiones/sucursal-codigos/${encodeURIComponent(d.delcod)}`, { method: 'DELETE' }); await reloadAll(); }, 'Código quitado');
      return;
    }
    if (d.addcod) {
      const cod = $('#ccNewCod').value.trim(); const suc = $('#ccNewCodSuc').value;
      if (!/^\d{1,3}$/.test(cod)) { showToast('El código tiene que tener hasta 3 dígitos.', 'error'); return; }
      await run(t, async () => { await api(`/api/concesiones/sucursal-codigos/${cod}`, { method: 'PUT', body: JSON.stringify({ sucursal_id: Number(suc) }) }); await reloadAll(); }, 'Sucursales actualizadas');
    }
  });

  el.addEventListener('keydown', (e) => {
    if (e.target.id === 'ccDrop' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fileIn.click(); }
    if (e.target.matches && e.target.matches('th.sortable') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); sortBy(e.target.dataset.sort); }
  });
  el.addEventListener('toggle', (e) => { const x = e.target; if (x.matches && x.matches('details[data-rec]') && x.open) UI.open = x.dataset.rec; }, true);

  el.addEventListener('change', async (e) => {
    const t = e.target, d = t.dataset;
    if (t.id === 'ccDesde' || t.id === 'ccHasta') {
      const desde = $('#ccDesde').value, hasta = $('#ccHasta').value;
      if (!desde || !hasta) return;
      if (desde > hasta) { showToast('"Desde" tiene que ser anterior o igual a "hasta".', 'error'); return; }
      UI.desde = desde; UI.hasta = hasta; saveUi(); await refresh(); return;
    }
    if (t.id === 'ccShowZero') { UI.showZero = t.checked; saveUi(); render(); return; }
    if (t.id === 'ccRFecha') { if (!t.value) return; UI.rFecha = t.value; saveUi(); await refresh(); return; }
    if (t.id === 'ccRDato') { UI.rDato = t.value; saveUi(); render(); return; }
    if (t.id === 'ccRTipo') { UI.rTipo = t.value; saveUi(); render(); return; }
    if (['ccADesde', 'ccAHasta', 'ccBDesde', 'ccBHasta'].includes(t.id)) {
      const A = { desde: $('#ccADesde').value, hasta: $('#ccAHasta').value }; const B = { desde: $('#ccBDesde').value, hasta: $('#ccBHasta').value };
      if (!A.desde || !A.hasta || !B.desde || !B.hasta) return;
      if (A.desde > A.hasta || B.desde > B.hasta) { showToast('En cada período, "desde" tiene que ser anterior o igual a "hasta".', 'error'); return; }
      UI.rA = A; UI.rB = B; saveUi(); await refresh(); return;
    }
    if (t.id === 'ccOnlyNo') { UI.onlyNoCost = t.checked; saveUi(); render(); return; }
    if (t.id === 'ccTipo') { UI.dTipo = t.value; saveUi(); render(); return; }
    if (t.id === 'ccOnly') { UI.dOnly = t.checked; saveUi(); render(); return; }
    if (t.id === 'ccPapTodos') { UI.papeleraTodos = t.checked; await loadPapelera(); render(); return; }
    if (t.name === 'ccModo') { await run(null, async () => { await api('/api/concesiones/config/modo', { method: 'PUT', body: JSON.stringify({ modo: t.value }) }); await loadMeta(); }, 'Método actualizado'); return; }
    if (d.ps) { const p = UI.pendingSales.find((x) => x.tmp === d.ps); if (p) p[d.k] = t.value; return; }
    if (d.cu !== undefined) { await run(null, async () => { await api(`/api/concesiones/productos/${encodeURIComponent(d.cu)}`, { method: 'PATCH', body: JSON.stringify({ unidad: t.value }) }); await loadMeta(); buildS(); }, 'Unidad guardada'); return; }
    if (d.codsuc) { await run(null, async () => { await api(`/api/concesiones/sucursal-codigos/${encodeURIComponent(d.codsuc)}`, { method: 'PUT', body: JSON.stringify({ sucursal_id: Number(t.value) }) }); await reloadAll(); }, 'Sucursales actualizadas'); return; }
    if (d.rc) {
      const r = S.recipes[d.rc]; const comps = r.comps.map((k) => ({ ...k })); const k = comps[Number(d.ix)];
      if (d.f === 'q') k.q = t.value === '' ? null : Number(t.value); else k.c = t.value;
      await run(null, () => saveRecipe(d.rc, comps));
      return;
    }
    if (d.ru !== undefined && d.ru) { UI.open = t.closest('details') && t.closest('details').dataset.rec; await run(null, async () => { await api(`/api/concesiones/productos/${encodeURIComponent(d.ru)}`, { method: 'PATCH', body: JSON.stringify({ unidad: t.value }) }); await loadMeta(); buildS(); render(); }, 'Unidad guardada'); return; }
    if (d.rcost !== undefined && d.rcost) {
      if (t.value === '') return;
      UI.open = t.closest('details') && t.closest('details').dataset.rec;
      await run(null, async () => { await api('/api/concesiones/costos', { method: 'POST', body: JSON.stringify({ codigo: d.rcost, costo: Number(t.value), vigente_desde: hoy() }) }); await loadMeta(); buildS(); render(); }, 'Costo actualizado desde hoy');
    }
  });

  el.addEventListener('input', (e) => {
    if (e.target.id !== 'ccFiltro') return;
    UI.filtro = e.target.value;
    clearTimeout(el._q); el._q = setTimeout(render, 250);
  });

  ['dragenter', 'dragover'].forEach((ev) => el.addEventListener(ev, (e) => { const dz = e.target.closest && e.target.closest('#ccDrop'); if (dz) { e.preventDefault(); dz.classList.add('over'); } }));
  el.addEventListener('dragleave', (e) => { const dz = e.target.closest && e.target.closest('#ccDrop'); if (dz) dz.classList.remove('over'); });
  el.addEventListener('drop', (e) => { const dz = e.target.closest && e.target.closest('#ccDrop'); if (!dz) return; e.preventDefault(); dz.classList.remove('over'); handleFiles([...e.dataTransfer.files]); });

  let rt = null;
  window.addEventListener('resize', () => { if (UI.vista !== 'resumen') return; clearTimeout(rt); rt = setTimeout(render, 200); });
}
function sortBy(key) {
  if (UI.sort.k === key) UI.sort.dir *= -1;
  else UI.sort = { k: key, dir: ['d', 'tipo'].includes(key) ? 1 : (key === 'netoC' ? 1 : -1) };
  saveUi(); render();
}

// ---------------- Inicio ----------------
function currentVista() {
  const params = new URLSearchParams(window.location.search);
  const wanted = params.get('vista');
  const vista = VISTAS.find((v) => v.key === wanted) || VISTAS[0];
  if (wanted !== vista.key) {
    params.set('vista', vista.key);
    history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
  }
  return vista;
}
function renderTabs(active) {
  document.getElementById('concTabs').innerHTML = VISTAS.map((v) => {
    const on = v.key === active.key;
    return `<a href="/concesiones.html?vista=${v.key}"${on ? ' class="active" aria-current="page"' : ''}>${esc(v.label)}</a>`;
  }).join('');
  // En celular la tira de pestañas se desplaza: se lleva la activa a la vista.
  const act = document.querySelector('#concTabs a.active');
  if (act) { const nav = act.parentElement; nav.scrollLeft = act.offsetLeft - (nav.clientWidth - act.offsetWidth) / 2; }
}

(async () => {
  const user = await requireSession();
  USER = user;
  if (!user) return;
  if (!CONC_ROLES.includes(user.role)) { window.location.href = roleHome(user.role); return; }
  const vista = currentVista();
  UI.vista = vista.key;
  if (vista.key === 'reportes') {
    const r = new URLSearchParams(window.location.search).get('r');
    UI.rep = REPORTES.some((x) => x.key === r) ? r : 'stock';
  }
  document.title = `${vista.label} · Concesiones · Cine Gestión`;
  document.body.classList.add('ready');
  renderTopbar(user, '/concesiones.html');
  renderTabs(vista);
  loadUi();
  bindEvents();
  try {
    await reloadAll();
  } catch (e) {
    view().innerHTML = `<div class="callout warn">No se pudieron cargar los datos de Concesiones: ${esc(e.message)}</div>`;
  }
})();
})();
