// Módulo Concesiones: lectores de reportes y cálculos (objeto L).
//
// Copiado SIN CAMBIOS de la lógica del sistema anterior "Diferencias Candy"
// (docs/concesiones/origen/index.html, bloque entre __LOGIC_START__ y
// __LOGIC_END__). No modificar la lógica acá: si hiciera falta, se decide y
// documenta aparte (docs/concesiones/PLAN.md, punto 6).
//
// Lo usan el navegador (pantallas de public/concesiones.html, como script
// común: queda la constante global L) y el servidor (src/routes/
// concesiones.js, con require: module.exports de la última línea).
//
// Formato de entrada de los lectores (parseConteo, parseCatalogo,
// parseVentas, parseCostos, detect): matriz de filas como la de
// sheet_to_json(ws, {header:1, raw:true, defval:null}); en NichanTools la
// arman src/xls-reader.js y src/xlsx-reader.js (ver src/concesiones-lectura.js).
/*__LOGIC_START__*/
const L = (() => {
  const isBlank = v => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  function num(v){
    if (typeof v === 'number') return v;
    if (isBlank(v)) return null;
    let s = String(v).trim().replace(/\s|\$/g,'');
    if (s.includes(',')) s = s.replace(/\./g,'').replace(',', '.');
    const n = parseFloat(s);
    return isNaN(n) ? null : n;
  }
  const pad = n => String(n).padStart(2,'0');
  function toISO(v){
    if (v instanceof Date && !isNaN(v)) return v.getFullYear()+'-'+pad(v.getMonth()+1)+'-'+pad(v.getDate());
    if (typeof v === 'number' && v > 20000 && v < 80000){ const d = new Date(Math.round((v-25569)*864e5)); return d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate()); }
    if (typeof v === 'string'){
      let m = v.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/); if (m) return m[3]+'-'+pad(m[2])+'-'+pad(m[1]);
      m = v.match(/(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1]+'-'+m[2]+'-'+m[3];
    }
    return null;
  }
  const norm = s => String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');
  function findRow(aoa, pred, from=0){ for (let i=from;i<aoa.length;i++){ const r=(aoa[i]||[]).map(norm); if (pred(r)) return i; } return -1; }
  function detect(aoa){
    if (findRow(aoa, r => r.includes('conteo') && r.includes('diferencia')) >= 0) return 'conteo';
    if (findRow(aoa, r => r.includes('loja') || r.includes('quantidade venda')) >= 0) return 'ventas';
    if (findRow(aoa, r => r.includes('codigo') && r.includes('precio') && (r.includes('linea') || r.includes('cod.lin'))) >= 0) return 'catalogo';
    if (findRow(aoa, r => r.includes('codigo') && r.some(c => c.startsWith('costo'))) >= 0) return 'costos';
    return null;
  }
  function tipoCat(desc, linea, grupo){
    const d = norm(desc), l = norm(linea), g = norm(grupo);
    if (l === 'insumos' || /^\(insumo/.test(d)) return 'insumo';
    if (l === 'combos' || g === 'combos' || /^cbo/.test(d)) return 'combo';
    return 'producto';
  }
  function parseConteo(aoa, filename){
    const val = key => { const i = findRow(aoa, r => r[0] && r[0].startsWith(key)); return i>=0 ? aoa[i][1] : null; };
    const cine = String(val('cine') ?? 'Sin cine').trim();
    const resp = val('persona') ?? '';
    let fecha = toISO(val('fecha'));
    if (!fecha && filename) fecha = toISO(filename);
    const h = findRow(aoa, r => r.includes('conteo') && r.includes('diferencia'));
    const hdr = aoa[h].map(norm);
    const ix = n => hdr.indexOf(n);
    const iC=ix('codigo'), iD=ix('descripcion'), iK=ix('conteo'), iS=ix('stock'), iF=ix('diferencia');
    const rows = [];
    for (let i=h+1;i<aoa.length;i++){
      const r = aoa[i]||[]; if (isBlank(r[iC])) continue;
      const conteo = num(r[iK]); const stock = num(r[iS]);
      let dif = num(r[iF]); if (dif === null && conteo !== null && stock !== null) dif = conteo - stock;
      rows.push({c:String(r[iC]).trim(), d:String(r[iD]??'').trim(), conteo, stock, dif: dif ?? 0});
    }
    return {cine, resp:String(resp), fecha, rows};
  }
  function parseCatalogo(aoa){
    const h = findRow(aoa, r => r.includes('codigo') && r.includes('precio'));
    const hdr = aoa[h].map(norm); const ix = n => hdr.indexOf(n);
    const iC=ix('codigo'), iD=ix('descripcion'), iP=ix('precio'), iL=ix('linea'), iG=ix('grupo');
    const items = {};
    for (let i=h+1;i<aoa.length;i++){
      const r = aoa[i]||[]; if (isBlank(r[iC])) continue;
      const c = String(r[iC]).trim(); const d = String(r[iD]??'').trim();
      const linea = String(r[iL]??'').trim(), grupo = String(r[iG]??'').trim();
      items[c] = {d, precio:num(r[iP]) ?? 0, linea, grupo, tipo:tipoCat(d, linea, grupo)};
    }
    return items;
  }
  function parseVentas(aoa){
    const lj = findRow(aoa, r => r[0] === 'loja');
    const h = findRow(aoa, r => r.includes('codigo') && r.includes('quantidade venda'), Math.max(0,lj));
    const hdr = aoa[h].map(norm); const ix = n => hdr.indexOf(n);
    const iC=ix('codigo'), iD=ix('descricao'), iQ=ix('quantidade venda'), iU=ix('unitario'), iV=ix('valor venda'), iM=ix('% margem');
    const rows = [];
    for (let i=h+1;i<aoa.length;i++){
      const r = aoa[i]||[]; if (isBlank(r[iC])) break;
      rows.push({c:String(r[iC]).trim(), d:String(r[iD]??'').trim(), q:num(r[iQ])||0, pu:num(r[iU])||0, v:num(r[iV])||0, mg: iM>=0 ? num(r[iM]) : null});
    }
    let entradas = null;
    const ti = findRow(aoa, r => r.includes('totais:'));
    if (ti >= 0 && ti < h){ const r = aoa[ti]; entradas = {q:num(r[3]), v:num(r[4])}; }
    return {rows, entradas};
  }
  function parseCostos(aoa, hoy){
    const h = findRow(aoa, r => r.includes('codigo') && r.some(c => c.startsWith('costo')));
    const hdr = aoa[h].map(norm);
    const iC = hdr.indexOf('codigo'), iK = hdr.findIndex(c => c.startsWith('costo')), iU = hdr.findIndex(c => c.startsWith('unidad')), iF = hdr.findIndex(c => c.startsWith('vigente'));
    const out = [];
    for (let i=h+1;i<aoa.length;i++){
      const r = aoa[i]||[]; if (isBlank(r[iC])) continue; const costo = num(r[iK]); if (costo === null) continue;
      out.push({c:String(r[iC]).trim(), costo, unidad: iU>=0 && !isBlank(r[iU]) ? String(r[iU]).trim() : null, desde: (iF>=0 && toISO(r[iF])) || hoy});
    }
    return out;
  }
  const validCost = e => !!e && !e.anulado && typeof e.desde === 'string' && e.desde >= '2000-01-01' && e.costo !== null && e.costo !== undefined && !isNaN(e.costo);
  function costAt(costs, c, fecha){
    const it = costs && costs[c]; if (!it || !it.hist || !it.hist.length) return null;
    const h = it.hist.filter(validCost).sort((a,b) => a.desde < b.desde ? -1 : 1); if (!h.length) return null;
    let cur = null; for (const e of h){ if (e.desde <= fecha) cur = e.costo; }
    return cur === null ? h[0].costo : cur;
  }
  const dayN = s => Math.round(Date.parse(s+'T00:00:00Z')/864e5);
  const r6 = x => Math.round(x*1e6)/1e6;
  function compute(S, opt){
    const {desde, hasta, cine} = opt;
    const modo = (S.settings && S.settings.modo) || 'sumar';
    const cat = S.catalog || {}; const costs = S.costs || {}; const rec = S.recipes || {}; const adj = S.ajustes || {};
    const docs = (S.counts||[]).filter(d => !cine || d.cine === cine).sort((a,b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);
    const items = {}, prev = {}, daily = {};
    const getIt = (c, d) => items[c] || (items[c] = {c, d: (cat[c] && cat[c].d) || d, dias:0, noContado:0, ajustes:0, faltU:0, sobrU:0, faltC:0, sobrC:0, sinCostoU:0, det:[]});
    let diasP = 0;
    for (const doc of docs){
      if (doc.fecha > hasta) break;
      const inside = doc.fecha >= desde;
      if (inside){ diasP++; daily[doc.fecha] = daily[doc.fecha] || {fecha:doc.fecha, faltC:0, sobrC:0}; }
      for (const r0 of doc.rows){
        const aj = adj[doc.cine+'|'+doc.fecha+'|'+r0.c]; const isAdj = !!(aj && aj.valor !== null && aj.valor !== undefined && !isNaN(aj.valor));
        const r = isAdj ? Object.assign({}, r0, {dif: Number(aj.valor)}) : r0;
        if (!isAdj && (r.conteo === null || r.conteo === undefined)){ if (inside) getIt(r.c, r.d).noContado++; continue; }
        const base = modo === 'variacion' ? (prev[r.c] ?? 0) : 0;
        const inc = r6(r.dif - base); prev[r.c] = r.dif;
        if (!inside) continue;
        const it = getIt(r.c, r.d); it.dias++;
        const cost = costAt(costs, r.c, doc.fecha);
        if (inc < 0){ it.faltU += -inc; if (cost !== null){ it.faltC += -inc*cost; daily[doc.fecha].faltC += -inc*cost; } else it.sinCostoU += -inc; }
        else if (inc > 0){ it.sobrU += inc; if (cost !== null){ it.sobrC += inc*cost; daily[doc.fecha].sobrC += inc*cost; } else it.sinCostoU += inc; }
        if (isAdj) it.ajustes++;
        it.det.push({fecha:doc.fecha, conteo:r.conteo, stock:r.stock, dif:r.dif, difOrig:r0.dif, ajustado:isAdj, motivo: isAdj ? aj.motivo : null, inc, cost});
      }
    }
    // ventas del período (prorrateadas por días superpuestos)
    const sold = {}; let ventasTot = 0; const salesUsed = [];
    const dA = dayN(desde), dB = dayN(hasta);
    for (const s of (S.sales||[])){
      if (s.excluida) continue;
      if (cine && s.cine && s.cine !== cine) continue;
      const a = dayN(s.desde), b = dayN(s.hasta);
      const ov = Math.min(b, dB) - Math.max(a, dA) + 1; if (ov <= 0) continue;
      const f = ov / (b - a + 1); salesUsed.push({id:s.id, desde:s.desde, hasta:s.hasta, f});
      for (const r of s.rows){ const x = sold[r.c] || (sold[r.c] = {q:0, v:0, d:r.d}); x.q += r.q*f; x.v += r.v*f; ventasTot += r.v*f; }
    }
    const usedIn = {};
    for (const [p, R] of Object.entries(rec)) for (const k of (R.comps||[])) { if (!k.c) continue; (usedIn[k.c] = usedIn[k.c] || []).push({p, q: (k.q === null || k.q === undefined || k.q === '') ? null : Number(k.q)}); }
    const recipeCost = p => { const R = rec[p]; if (!R || !R.comps || !R.comps.length) return {cost:null, complete:false, missing:['sin receta']};
      let c = 0; const missing = [];
      for (const k of R.comps){ if (!k.c) continue; const q = (k.q === null || k.q === undefined || k.q === '') ? null : Number(k.q); const u = costAt(costs, k.c, hasta);
        if (q === null) missing.push('cantidad de '+((cat[k.c]&&cat[k.c].d)||k.c)); else if (u === null) missing.push('costo de '+((cat[k.c]&&cat[k.c].d)||k.c)); else c += q*u; }
      return {cost:c, complete: missing.length === 0, missing}; };
    const priceOf = p => sold[p] && sold[p].q > 0 ? sold[p].v / sold[p].q : (cat[p] ? cat[p].precio : 0);
    const out = [];
    for (const it of Object.values(items)){
      const cost = costAt(costs, it.c, hasta);
      it.costo = cost; it.netoU = r6(it.sobrU - it.faltU); it.netoC = it.sobrC - it.faltC;
      it.flags = [];
      if (it.ajustes) it.flags.push({t:'a', s: it.ajustes+' ajuste(s) manual(es)'});
      if (it.noContado) it.flags.push({t:'w', s: it.dias ? 'sin contar '+it.noContado+' día(s)' : 'no se contó'});
      if (cost === null && (it.faltU || it.sobrU)) it.flags.push({t:'l', s:'sin costo'});
      if (usedIn[it.c]){
        it.tipo = 'Insumo';
        let n=0, dn=0, nl=0, dl=0, consumo=0; const prods = [];
        for (const {p, q} of usedIn[it.c]){
          const rc = recipeCost(p); const pr = priceOf(p); const w = sold[p] ? sold[p].q : 0;
          if (q !== null) consumo += w*q;
          if (rc.complete && rc.cost > 0 && pr > 0){ n += w*pr; dn += w*rc.cost; nl += pr; dl += rc.cost; prods.push(p); }
        }
        it.factor = dn > 0 ? n/dn : (dl > 0 ? nl/dl : null);
        it.factorFuente = dn > 0 ? 'ventas' : (dl > 0 ? 'lista' : null);
        it.consumo = consumo; it.prods = prods;
        if (it.factor === null && (it.faltU || it.sobrU)) it.flags.push({t:'w', s:'receta incompleta'});
        it.ventaPerd = it.factor !== null ? it.faltC*it.factor : null;
        it.ventaSobr = it.factor !== null ? it.sobrC*it.factor : null;
      } else if (cat[it.c] && cat[it.c].tipo === 'insumo'){
        it.tipo = 'Insumo'; it.factor = null; it.consumo = null; it.ventaPerd = null; it.ventaSobr = null;
        if (it.faltU || it.sobrU) it.flags.push({t:'w', s:'no está en ninguna receta'});
      } else {
        it.tipo = 'Reventa';
        const pr = priceOf(it.c); it.precio = pr; it.consumo = sold[it.c] ? sold[it.c].q : 0;
        it.ventaPerd = pr > 0 ? it.faltU*pr : null; it.ventaSobr = pr > 0 ? it.sobrU*pr : null;
        if (!(pr > 0) && (it.faltU || it.sobrU)) it.flags.push({t:'w', s:'sin precio de venta'});
      }
      it.ventaNeta = it.ventaPerd === null ? null : it.ventaSobr - it.ventaPerd;
      it.ganPerd = (it.ventaPerd !== null && cost !== null) ? it.ventaPerd - it.faltC : null;
      it.pct = it.consumo > 0 ? -it.netoU / it.consumo : null;
      out.push(it);
    }
    // costo de lo vendido (teórico)
    let cmv = 0, cmvParcial = false;
    for (const [p, x] of Object.entries(sold)){
      if (rec[p]){ const rc = recipeCost(p); if (rc.complete) cmv += x.q*rc.cost; else cmvParcial = true; }
      else { const u = costAt(costs, p, hasta); if (u !== null) cmv += x.q*u; else cmvParcial = true; }
    }
    const T = {faltC:0, sobrC:0, ventaPerd:0, ventaSobr:0, ganPerd:0, sinCosto:0, sinVenta:0, noContados:0};
    for (const it of out){
      T.faltC += it.faltC; T.sobrC += it.sobrC;
      if (it.ventaPerd !== null){ T.ventaPerd += it.ventaPerd; T.ventaSobr += it.ventaSobr; } else if (it.faltU || it.sobrU) T.sinVenta++;
      if (it.ganPerd !== null) T.ganPerd += it.ganPerd;
      if (it.costo === null && (it.faltU || it.sobrU)) T.sinCosto++;
      if (it.noContado && !it.dias) T.noContados++;
    }
    T.netoC = T.sobrC - T.faltC; T.ventaNeta = T.ventaSobr - T.ventaPerd;
    T.cmv = cmv; T.cmvParcial = cmvParcial; T.ventasTot = ventasTot;
    T.pctCMV = cmv > 0 ? -T.netoC / cmv : null;
    T.pctVentas = ventasTot > 0 ? -T.ventaNeta / ventasTot : null;
    T.dias = diasP; T.modo = modo;
    return {items: out, totals: T, daily: Object.values(daily).sort((a,b)=>a.fecha<b.fecha?-1:1), salesUsed, sold, recipeCost, priceOf, usedIn};
  }
  return {num, toISO, norm, detect, parseConteo, parseCatalogo, parseVentas, parseCostos, costAt, validCost, compute, dayN};
})();
/*__LOGIC_END__*/
if (typeof module !== 'undefined') module.exports = L;
