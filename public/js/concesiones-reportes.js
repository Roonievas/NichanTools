// Módulo Concesiones, Ronda C7 (docs/concesiones/PLAN-2.md): reportes
// nuevos R1 a R4.
//
// Se arman ALREDEDOR del objeto L (public/js/concesiones-calculo.js), sin
// cambiar su lógica: los montos de diferencias, la venta perdida, el
// prorrateo de ventas por días y el precio de venta salen de L.compute,
// corrido una vez por sucursal (así el modo "variación" toma el conteo
// anterior de la MISMA sucursal) y sumado.
//
// Lo usan el navegador (pantalla Reportes de concesiones.js: queda la
// constante global CR) y el servidor (descargas a Excel en
// src/routes/concesiones.js, con require: module.exports al final).
//
// Entrada: el estado S con el formato que espera L.compute (counts, sales,
// catalog, costs, recipes, ajustes, settings), con la "sucursal" (cine) de
// cada conteo o venta como id numérico. No se inventan datos: lo que falta
// (receta, cantidad, costo, precio) se informa como faltante.
// ---------------------------------------------------------------------
const CR = (() => {
  // En el navegador L es la constante global de concesiones-calculo.js.
  const LL = typeof L !== 'undefined' ? L : require('./concesiones-calculo'); // eslint-disable-line no-undef
  const r6 = (x) => Math.round(x * 1e6) / 1e6;
  const nombre = (S, c, d) => (S.catalog[c] && S.catalog[c].d) || d || c;
  const grupoDe = (S, c) => ((S.catalog[c] && String(S.catalog[c].grupo || '').trim()) || '(sin grupo)');
  const unidadDe = (S, c) => (S.catalog[c] && S.catalog[c].unidad) || (S.costs[c] && S.costs[c].unidad) || '';
  function usedInMap(S) { const u = {}; for (const [p, R] of Object.entries(S.recipes || {})) for (const k of (R.comps || [])) if (k.c) (u[k.c] = u[k.c] || []).push(p); return u; }
  // Misma clasificación que Diferencias diarias.
  function tipoLabel(S, c, u) { if (u[c]) return 'Insumo'; const t = S.catalog[c] && S.catalog[c].tipo; return t === 'insumo' ? 'Insumo' : t === 'combo' ? 'Combo' : 'Reventa'; }
  const adjActive = (aj) => !!(aj && aj.valor !== null && aj.valor !== undefined && !Number.isNaN(Number(aj.valor)));
  const tieneReceta = (S, p) => !!(S.recipes[p] && (S.recipes[p].comps || []).some((k) => k.c));

  // ===================================================================
  // Ronda C8: justificaciones aprobadas
  // ===================================================================
  // S.justificaciones: las del período (sin foto), con estado, cantidad
  // (positiva), diferencia al justificar y efecto del motivo. Solo cuentan
  // las APROBADAS. Para cada ítem y día:
  //  - d = diferencia vigente (ajuste manual si hay; si no, la del reporte);
  //  - se toman las aprobadas del mismo sentido que d (faltante o sobrante);
  //  - primero las que DESCUENTAN, después las que CLASIFICAN, cada una hasta
  //    lo que quede de |d| (nunca más que la diferencia).
  const MARCA_JUST = 'Justificación aprobada';
  function repartoJustificaciones(S) {
    const out = new Map(); // clave sucursal|fecha|código -> {d, desc, clas: [{j, u}], resto}
    const aprob = (S.justificaciones || []).filter((j) => j.estado === 'aprobada');
    if (!aprob.length) return out;
    const porClave = new Map();
    for (const j of aprob) { const k = `${Number(j.sucursal_id)}|${j.fecha}|${j.codigo}`; (porClave.get(k) || porClave.set(k, []).get(k)).push(j); }
    const docs = new Map(S.counts.map((d) => [`${d.cine}|${d.fecha}`, d]));
    for (const [k, js] of porClave) {
      const [cine, fecha, c] = k.split('|');
      const doc = docs.get(`${cine}|${fecha}`); if (!doc) continue;
      const r = doc.rows.find((x) => x.c === c); if (!r) continue;
      const aj = S.ajustes[k]; const manual = adjActive(aj);
      if (!manual && (r.conteo === null || r.conteo === undefined)) continue;
      const d = manual ? Number(aj.valor) : Number(r.dif);
      if (!d) continue;
      const sg = Math.sign(d); let resto = Math.abs(d);
      const mismos = js.filter((j) => Math.sign(Number(j.diferencia)) === sg);
      let desc = 0; const descs = []; const clas = [];
      for (const j of mismos.filter((x) => x.efecto === 'descuenta')) { const u = Math.min(Number(j.cantidad), resto); if (u > 0) { desc += u; resto = r6(resto - u); descs.push({ j, u }); } }
      for (const j of mismos.filter((x) => x.efecto !== 'descuenta')) { const u = Math.min(Number(j.cantidad), resto); if (u > 0) { resto = r6(resto - u); clas.push({ j, u }); } }
      out.set(k, { cine: Number(cine), fecha, c, d, sg, manual, aj, desc: r6(desc), descs, clas, resto });
    }
    return out;
  }
  // Estado S con los descuentos aplicados, para pasarle a L.compute. No
  // toca el conteo ni los ajustes guardados: el descuento entra como un
  // ajuste calculado al leer (igual que hoy se aplican los ajustes), con el
  // motivo de la justificación en el texto.
  function conDescuentos(S) {
    const rep = repartoJustificaciones(S);
    let ajustes = null;
    for (const [k, x] of rep) {
      if (!x.desc) continue;
      ajustes = ajustes || { ...S.ajustes };
      const nuevo = r6(x.d - x.sg * x.desc);
      const texto = `${MARCA_JUST} que descuenta (${x.descs.map((e) => e.j.motivo_nombre).join(', ')}): ${x.desc} u`;
      ajustes[k] = x.manual
        ? { ...x.aj, valor: nuevo, motivo: `${x.aj.motivo} · ${texto}` }
        : { sucursal_id: x.cine, fecha: x.fecha, codigo: x.c, valor: nuevo, motivo: texto };
    }
    return ajustes ? { ...S, ajustes } : S;
  }
  // L.compute con los descuentos aplicados. Un día cuyo único "ajuste" es el
  // descuento de una justificación no se cuenta como ajuste manual: se
  // informa aparte en las observaciones del ítem.
  function compute(S, opt) {
    const R = LL.compute(conDescuentos(S), opt);
    for (const it of R.items) {
      const n = it.det.filter((x) => x.ajustado && typeof x.motivo === 'string' && x.motivo.startsWith(MARCA_JUST)).length;
      if (!n) continue;
      it.ajustes -= n;
      it.flags = it.flags.filter((f) => f.t !== 'a');
      if (it.ajustes) it.flags.unshift({ t: 'a', s: it.ajustes + ' ajuste(s) manual(es)' });
      it.flags.unshift({ t: 'a', s: n + ' día(s) con justificación que descuenta' });
    }
    return R;
  }
  // Bloque del Resumen: diferencias justificadas (aprobadas) por motivo y lo
  // que queda sin justificar, en unidades, $ a costo (costo vigente de cada
  // fecha) y $ a precio de venta (reventa: precio de venta del período;
  // insumo: costo × factor de L.compute). Unidades con signo (negativo =
  // faltante). sucs: ids de sucursal.
  function justificadasPorMotivo(S, { desde, hasta, sucs }) {
    const rep = repartoJustificaciones(S);
    const runs = new Map(sucs.map((cine) => [cine, compute(S, { desde, hasta, cine })]));
    const filas = new Map();
    const sinJ = { u: 0, costo: 0, venta: 0, sinCosto: 0, sinVenta: 0, n: 0 };
    const valorar = (acc, cine, c, fecha, u) => {
      acc.u = r6(acc.u + u); acc.n++;
      const cost = LL.costAt(S.costs, c, fecha);
      if (cost === null) { acc.sinCosto++; } else acc.costo += u * cost;
      const R = runs.get(cine); const it = R && R.items.find((x) => x.c === c);
      let pv = null;
      if (it && it.tipo === 'Insumo') pv = it.factor !== null && it.factor !== undefined && cost !== null ? cost * it.factor : null;
      else if (R) { const p = R.priceOf(c); pv = p > 0 ? p : null; }
      if (pv === null) acc.sinVenta++; else acc.venta += u * pv;
    };
    const fila = (j) => filas.get(j.motivo_id) || filas.set(j.motivo_id, { motivo_id: j.motivo_id, motivo: j.motivo_nombre, efecto: j.efecto, u: 0, costo: 0, venta: 0, sinCosto: 0, sinVenta: 0, n: 0 }).get(j.motivo_id);
    let pendientes = 0;
    for (const j of (S.justificaciones || [])) if (j.estado === 'pendiente' && j.fecha >= desde && j.fecha <= hasta && sucs.includes(Number(j.sucursal_id))) pendientes++;
    for (const doc of S.counts) {
      if (doc.fecha < desde || doc.fecha > hasta || !sucs.includes(doc.cine)) continue;
      for (const r of doc.rows) {
        const k = `${doc.cine}|${doc.fecha}|${r.c}`;
        const x = rep.get(k);
        if (x) {
          for (const e of [...x.descs, ...x.clas]) valorar(fila(e.j), doc.cine, r.c, doc.fecha, x.sg * e.u);
          if (x.resto) valorar(sinJ, doc.cine, r.c, doc.fecha, x.sg * x.resto);
          continue;
        }
        const aj = S.ajustes[k]; const manual = adjActive(aj);
        if (!manual && (r.conteo === null || r.conteo === undefined)) continue;
        const d = manual ? Number(aj.valor) : Number(r.dif);
        if (d) valorar(sinJ, doc.cine, r.c, doc.fecha, d);
      }
    }
    // Si ningún renglón se pudo valorizar, el monto queda vacío (no $ 0).
    const cerrar = (x) => ({ ...x, costo: x.n && x.sinCosto === x.n ? null : x.costo, venta: x.n && x.sinVenta === x.n ? null : x.venta });
    return { motivos: [...filas.values()].map(cerrar).sort((a, b) => a.motivo.localeCompare(b.motivo)), sinJustificar: cerrar(sinJ), pendientes };
  }

  // L.compute de cada sucursal elegida (Ronda C8: con los descuentos de las
  // justificaciones aprobadas).
  function porSucursal(S, sucs, desde, hasta) {
    return sucs.map((cine) => ({ cine, R: compute(S, { desde, hasta, cine }) }));
  }
  // Ventas del período (prorrateadas por L.compute), sumadas entre sucursales.
  function vendidos(runs) {
    const sold = {};
    for (const { R } of runs) for (const [p, x] of Object.entries(R.sold)) {
      const y = sold[p] || (sold[p] = { q: 0, v: 0, d: x.d });
      y.q += x.q; y.v += x.v;
    }
    return sold;
  }

  // ===================================================================
  // R1 · Stock del día por sucursal
  // ===================================================================
  // dato: 'conteo' (por defecto) | 'stock' | 'diferencia'. La diferencia es
  // la vigente: el último ajuste manual, si existe; si no, la del reporte.
  // Celda: {estado: 'ok'|'sc'|'no_figura'|'sin_conteo', v, ajustado}.
  // Conteo y Diferencia: "s/c" = el ítem está en el conteo pero no se contó
  // (conteo vacío y sin ajuste); el total suma solo lo contado y la fila se
  // marca si tiene s/c. Stock del sistema: se muestra el stock de todos los
  // ítems del conteo, contados o no, y todos suman en el total (ajuste C7).
  function stockDelDia(S, { fecha, sucs, dato = 'conteo' }) {
    const u = usedInMap(S);
    const docs = new Map();
    for (const d of S.counts) if (d.fecha === fecha && sucs.includes(d.cine)) docs.set(d.cine, d);
    const sucursales = sucs.map((id) => ({ id, conConteo: docs.has(id), responsable: docs.has(id) ? (docs.get(id).resp || null) : null }));
    const items = new Map();
    for (const doc of docs.values()) for (const r of doc.rows) if (!items.has(r.c)) items.set(r.c, { c: r.c, d: nombre(S, r.c, r.d) });
    const rows = [];
    for (const it of items.values()) {
      const cells = {}; let total = 0; let contadas = 0; let sc = false;
      for (const id of sucs) {
        const doc = docs.get(id);
        if (!doc) { cells[id] = { estado: 'sin_conteo', v: null }; continue; }
        const r = doc.rows.find((x) => x.c === it.c);
        if (!r) { cells[id] = { estado: 'no_figura', v: null }; continue; }
        const aj = S.ajustes[`${id}|${fecha}|${it.c}`];
        const ajustado = adjActive(aj);
        const contado = ajustado || (r.conteo !== null && r.conteo !== undefined);
        if (!contado && dato !== 'stock') { cells[id] = { estado: 'sc', v: null }; sc = true; continue; }
        const v = dato === 'stock' ? r.stock : dato === 'diferencia' ? (ajustado ? Number(aj.valor) : r.dif) : r.conteo;
        cells[id] = { estado: 'ok', v: v === undefined ? null : v, ajustado: dato === 'diferencia' && ajustado };
        if (v !== null && v !== undefined) { total += Number(v); contadas++; }
      }
      rows.push({ ...it, tipo: tipoLabel(S, it.c, u), cells, total: contadas ? r6(total) : null, sc });
    }
    rows.sort((a, b) => a.d.localeCompare(b.d));
    return { fecha, dato, sucursales, rows };
  }

  // ===================================================================
  // R2 · Insumos vendidos (consumo teórico por recetas)
  // ===================================================================
  // Expande la receta de un producto (o combo). Un componente que tiene
  // receta propia se expande con ella (combos que incluyen productos);
  // uno sin receta es una hoja (el insumo, o un producto que se entrega tal
  // cual). Un ciclo (A usa B y B usa A) corta la expansión con aviso.
  function expandir(S, p, cant, camino, out) {
    for (const k of (S.recipes[p].comps || [])) {
      if (!k.c) continue;
      const q = k.q === null || k.q === undefined || k.q === '' ? null : Number(k.q);
      if (q === null || Number.isNaN(q)) { out.faltan.push(`cantidad de ${nombre(S, k.c)} en la receta de ${nombre(S, p)}`); continue; }
      if (tieneReceta(S, k.c)) {
        if (camino.includes(k.c)) { out.ciclos.push([...camino, k.c].map((c) => nombre(S, c)).join(' → ')); continue; }
        expandir(S, k.c, cant * q, [...camino, k.c], out);
      } else {
        out.hojas.set(k.c, (out.hojas.get(k.c) || 0) + cant * q);
      }
    }
  }
  // contados: códigos que aparecen como ítem en algún conteo (los que
  // devuelve /cargas). Un producto vendido sin receta que se cuenta directo
  // en el stock y no es insumo "se vende tal cual": no necesita receta. El
  // resto de los vendidos sin receta queda en "Sin receta" (ajuste C7).
  function insumosVendidos(S, { desde, hasta, sucs, contados = [] }) {
    const runs = porSucursal(S, sucs, desde, hasta);
    const sold = vendidos(runs);
    const u = usedInMap(S);
    const enConteos = new Set([...contados].map((x) => (x && typeof x === 'object' ? x.c : x)));
    const ins = new Map(); const incompletos = []; const sinReceta = []; const talCual = []; const avisos = [];
    for (const [p, x] of Object.entries(sold)) {
      if (!(x.q > 0)) continue;
      if (!tieneReceta(S, p)) {
        const fila = { c: p, d: nombre(S, p, x.d), tipo: tipoLabel(S, p, u), q: x.q, v: x.v };
        if (enConteos.has(p) && fila.tipo !== 'Insumo') talCual.push(fila); else sinReceta.push(fila);
        continue;
      }
      const out = { hojas: new Map(), faltan: [], ciclos: [] };
      expandir(S, p, 1, [p], out);
      for (const c of out.ciclos) avisos.push(`Ciclo en recetas: ${c}. Se cortó la expansión de ${nombre(S, p, x.d)}.`);
      if (out.faltan.length || out.ciclos.length) {
        // Cantidad faltante o ciclo: no se estima nada de este producto.
        incompletos.push({ c: p, d: nombre(S, p, x.d), q: x.q, v: x.v, motivos: [...out.faltan.map((f) => 'falta ' + f), ...out.ciclos.map((c) => 'ciclo: ' + c)], estimado: false });
        continue;
      }
      const sinCosto = [];
      for (const [c, porUnidad] of out.hojas) {
        const costo = LL.costAt(S.costs, c, hasta);
        if (costo === null) sinCosto.push(nombre(S, c));
        const row = ins.get(c) || { c, d: nombre(S, c), tipo: tipoLabel(S, c, u), unidad: unidadDe(S, c), u: 0, costo, prods: [] };
        row.u += porUnidad * x.q;
        row.prods.push({ c: p, d: nombre(S, p, x.d), vendidos: x.q, u: porUnidad * x.q });
        ins.set(c, row);
      }
      // Costo faltante: las unidades se informan, el $ no se estima.
      if (sinCosto.length) incompletos.push({ c: p, d: nombre(S, p, x.d), q: x.q, v: x.v, motivos: sinCosto.map((n) => `falta el costo de ${n}`), estimado: true });
    }
    const rows = [...ins.values()].map((r) => ({ ...r, u: r6(r.u), monto: r.costo === null ? null : r.u * r.costo, prods: r.prods.sort((a, b) => b.u - a.u) }))
      .sort((a, b) => a.d.localeCompare(b.d));
    const total = rows.reduce((s, r) => s + (r.monto || 0), 0);
    return {
      desde, hasta, rows, total, parcial: rows.some((r) => r.monto === null) || incompletos.length > 0,
      incompletos: incompletos.sort((a, b) => a.d.localeCompare(b.d)), sinReceta: sinReceta.sort((a, b) => b.v - a.v), talCual: talCual.sort((a, b) => b.v - a.v),
      avisos, ventasUsadas: runs.flatMap(({ cine, R }) => R.salesUsed.map((s) => ({ ...s, cine }))),
    };
  }

  // ===================================================================
  // R3 · Composición de ventas y venta perdida
  // ===================================================================
  // La venta perdida es la de L.compute (it.ventaPerd, por faltantes).
  // Reventa: va a su propio grupo. Insumo: se reparte entre los grupos de
  // los productos que lo usan, con los mismos pesos con que L.compute arma
  // el factor: ventas × precio de cada producto (o precio de lista si el
  // factor salió de la lista, sin ventas). Solo los productos que entraron
  // en el factor (it.prods: receta completa, costo y precio > 0).
  function composicionVentas(S, { desde, hasta, sucs }) {
    const runs = porSucursal(S, sucs, desde, hasta);
    const sold = vendidos(runs);
    const grupos = new Map();
    const G = (g) => grupos.get(g) || (grupos.set(g, { grupo: g, q: 0, v: 0, ventaPerd: 0 }), grupos.get(g));
    const productos = [];
    let totalV = 0;
    for (const [p, x] of Object.entries(sold)) {
      const g = grupoDe(S, p);
      productos.push({ c: p, d: nombre(S, p, x.d), grupo: g, q: x.q, v: x.v });
      G(g).q += x.q; G(g).v += x.v; totalV += x.v;
    }
    const sinAsignar = [];
    let totalVP = 0;
    for (const { R } of runs) {
      for (const it of R.items) {
        if (it.ventaPerd === null || it.ventaPerd === undefined) { if (it.faltU) sinAsignar.push({ c: it.c, d: it.d, motivo: it.flags.map((f) => f.s).join('; ') || 'sin valorizar' }); continue; }
        if (!it.ventaPerd) continue;
        totalVP += it.ventaPerd;
        if (it.tipo !== 'Insumo') { G(grupoDe(S, it.c)).ventaPerd += it.ventaPerd; continue; }
        const pesos = (it.prods || []).map((p) => ({ p, w: it.factorFuente === 'ventas' ? (R.sold[p] ? R.sold[p].q : 0) * R.priceOf(p) : R.priceOf(p) }));
        const suma = pesos.reduce((s, x) => s + x.w, 0);
        if (!(suma > 0)) { G('(sin grupo)').ventaPerd += it.ventaPerd; continue; }
        for (const { p, w } of pesos) if (w > 0) G(grupoDe(S, p)).ventaPerd += it.ventaPerd * w / suma;
      }
    }
    const filasG = [...grupos.values()].map((g) => ({ ...g, pct: totalV > 0 ? g.v / totalV : null, pctVP: g.v > 0 ? g.ventaPerd / g.v : null }))
      .sort((a, b) => b.v - a.v);
    for (const p of productos) p.pct = totalV > 0 ? p.v / totalV : null;
    productos.sort((a, b) => b.v - a.v);
    // Un mismo ítem sin valorizar en varias sucursales se lista una vez.
    const vistos = new Set();
    return {
      desde, hasta, grupos: filasG, productos, totalV, totalVP, pctVP: totalV > 0 ? totalVP / totalV : null,
      sinAsignar: sinAsignar.filter((x) => (vistos.has(x.c) ? false : vistos.add(x.c))),
      sinVentas: !runs.some(({ R }) => R.salesUsed.length),
    };
  }

  // ===================================================================
  // R4 · Rendimiento por períodos
  // ===================================================================
  // Por ítem, la diferencia neta del período (L.compute: netoU, con los
  // ajustes y el modo de acumulación) valorizada: vendibles (Reventa) a
  // precio de venta (it.ventaNeta: precio promedio vendido o de lista) e
  // insumos a costo vigente de cada fecha (it.netoC), igual que el Resumen.
  function rendimientoPeriodos(S, { sucs, A, B }) {
    const items = new Map();
    const take = (key, runs) => {
      for (const { R } of runs) for (const it of R.items) {
        const row = items.get(it.c) || { c: it.c, d: it.d, tipo: it.tipo === 'Insumo' ? 'Insumo' : 'Vendible', A: null, B: null };
        if (it.tipo === 'Insumo') row.tipo = 'Insumo';
        const val = it.tipo === 'Insumo' ? (it.sinCostoU ? null : it.netoC) : it.ventaNeta;
        const cur = row[key] || { u: 0, v: 0, sinValor: false };
        cur.u = r6(cur.u + it.netoU);
        if (val === null || val === undefined) { if (it.netoU || it.faltU || it.sobrU) cur.sinValor = true; } else cur.v += val;
        row[key] = cur;
        items.set(it.c, row);
      }
    };
    take('A', porSucursal(S, sucs, A.desde, A.hasta));
    take('B', porSucursal(S, sucs, B.desde, B.hasta));
    const rows = [...items.values()].map((r) => {
      const a = r.A ? r.A.v : 0; const b = r.B ? r.B.v : 0;
      const sinValor = !!((r.A && r.A.sinValor) || (r.B && r.B.sinValor));
      return { ...r, varV: b - a, varPct: a !== 0 ? (b - a) / Math.abs(a) : null, sinValor };
    }).filter((r) => (r.A && (r.A.u || r.A.v)) || (r.B && (r.B.u || r.B.v)) || r.sinValor)
      .sort((x, y) => (x.tipo === y.tipo ? x.d.localeCompare(y.d) : x.tipo === 'Vendible' ? -1 : 1));
    const tot = (f) => {
      const t = { a: 0, b: 0 };
      for (const r of rows.filter(f)) { t.a += r.A ? r.A.v : 0; t.b += r.B ? r.B.v : 0; }
      t.varV = t.b - t.a; t.varPct = t.a !== 0 ? t.varV / Math.abs(t.a) : null;
      return t;
    };
    return {
      A, B, rows,
      totales: { vendibles: tot((r) => r.tipo === 'Vendible'), insumos: tot((r) => r.tipo === 'Insumo'), general: tot(() => true) },
      sinValor: rows.filter((r) => r.sinValor).length,
    };
  }

  return { stockDelDia, insumosVendidos, composicionVentas, rendimientoPeriodos, tipoLabel, usedInMap, compute, conDescuentos, repartoJustificaciones, justificadasPorMotivo };
})();
if (typeof module !== 'undefined') module.exports = CR;
