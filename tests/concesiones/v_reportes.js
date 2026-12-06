// Ronda C7 (docs/concesiones/PLAN-2.md): reportes R1 a R4.
// Corre después de v_api.js, con el servidor de prueba levantado.
//
// 1. Carga, con "Pasar datos desde una copia", datos de prueba de varios
//    días y dos sucursales (003 Salsipuedes y 004 Alta Gracia, agosto y
//    septiembre de 2026), que v_api.js no usa.
// 2. Descarga cada reporte en Excel y compara con valores calculados A MANO
//    (ver los comentarios "a mano") y con el Excel del Resumen.
// 3. Corre los reportes con las muestras reales que cargó v_api.js.
require('./guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const BASE = process.env.BASE || 'http://localhost:3998';
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const { xlsxRowsToAoa } = require(path.join(REPO, 'src/concesiones-lectura'));

let pasa = 0, falla = 0;
const ok = (c, m, x) => { if (c) { pasa++; console.log('PASA ', m); } else { falla++; console.log('FALLA', m, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };
const cerca = (a, b, tol = 0.01) => typeof a === 'number' && Math.abs(a - b) <= tol;

async function login(username) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const call = async (method, p, data) => {
    const res = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: data !== undefined ? JSON.stringify(data) : undefined });
    const ct = res.headers.get('content-type') || '';
    let body = null;
    if (ct.includes('json')) { try { body = await res.json(); } catch {} } else body = Buffer.from(await res.arrayBuffer());
    return { status: res.status, body, headers: res.headers };
  };
  return { get: (p) => call('GET', p), post: (p, d) => call('POST', p, d ?? {}) };
}
// Hojas del Excel descargado como matrices de filas.
function hojas(buf) {
  const out = {};
  for (const s of readWorkbookBuffer(buf).sheets) out[s.name] = xlsxRowsToAoa(s.rows);
  return out;
}
const fila = (aoa, col, valor) => aoa.find((r) => r && r[col] === valor);

// ---------------- Datos de prueba (formato de la copia del sistema anterior) ----------------
const SS = '003 - Salsipuedes', AG = '004 - Alta Gracia';
const prod = (d, precio, grupo, tipo = 'producto') => ({ d, precio, linea: '', grupo, tipo });
const copia = {
  catalogo: {
    TP1: prod('POCHOCLO GRANDE', 3000, 'POCHOCLO'), TP2: prod('POCHOCLO CHICO', 2000, 'SNACKS'),
    TP3: prod('POCHOCLO SALADO', 1000, 'POCHOCLO'), TP4: prod('POCHOCLO DULCE', 500, 'POCHOCLO'),
    TB1: prod('GASEOSA 500', 1500, 'BEBIDAS'), TB2: prod('AGUA', 1200, 'BEBIDAS'),
    TC1: prod('CBO PAREJA', 6000, 'COMBOS', 'combo'),
    TY1: prod('PRODUCTO CICLO A', 500, 'OTROS'), TY2: prod('PRODUCTO CICLO B', 500, 'OTROS'),
    TX1: prod('CHOCOLATE', 1000, 'GOLOSINAS'),
    TI1: prod('(INSUMO) MAIZ', 0, '', 'insumo'), TI2: prod('(INSUMO) ACEITE', 0, '', 'insumo'),
    TI3: prod('(INSUMO) BALDE GRANDE', 0, '', 'insumo'), TI4: prod('(INSUMO) SAL', 0, '', 'insumo'),
  },
  costos: {
    TI1: { unidad: 'kg', hist: [{ desde: '2026-08-01', costo: 1000 }, { desde: '2026-09-15', costo: 1100 }] },
    TI2: { unidad: 'lt', hist: [{ desde: '2026-08-01', costo: 2000 }] },
    TI3: { unidad: 'u', hist: [{ desde: '2026-08-01', costo: 300 }] },
    TB1: { unidad: 'u', hist: [{ desde: '2026-08-01', costo: 700 }] },
  },
  recetas: {
    TP1: { comps: [{ c: 'TI1', q: 0.2 }, { c: 'TI2', q: 0.05 }, { c: 'TI3', q: 1 }], revisada: true },
    TP2: { comps: [{ c: 'TI1', q: 0.1 }, { c: 'TI2', q: 0.02 }], revisada: true },
    TP3: { comps: [{ c: 'TI1', q: 0.1 }, { c: 'TI4', q: 0.01 }], revisada: true }, // TI4 sin costo
    TP4: { comps: [{ c: 'TI1', q: null }], revisada: false },                     // cantidad faltante
    TC1: { comps: [{ c: 'TP1', q: 1 }, { c: 'TB1', q: 2 }], revisada: true },      // combo con un producto que tiene receta
    TY1: { comps: [{ c: 'TY2', q: 1 }], revisada: true }, TY2: { comps: [{ c: 'TY1', q: 1 }], revisada: true }, // ciclo
  },
  conteos: [
    { cine: SS, fecha: '2026-08-10', rows: [r('TI1', 10, 11), r('TB1', 5, 8)] },
    { cine: SS, fecha: '2026-08-11', rows: [r('TI1', 10, 12), r('TB1', 5, 5)] },
    { cine: SS, fecha: '2026-09-01', rows: [r('TI1', 10, 12), r('TI2', 5, 5), r('TB2', 30, 32), r('TB1', 20, 22), r('TI4', null, 3, -3)] },
    { cine: SS, fecha: '2026-09-02', rows: [r('TI1', 9, 10), r('TI2', 4, 5), r('TB1', 18, 18), r('TI4', null, 3, -3)] },
    { cine: SS, fecha: '2026-09-20', rows: [r('TI1', 8, 8), r('TB2', 15, 16), r('TB1', 15, 16)] },
    { cine: AG, fecha: '2026-09-01', rows: [r('TI1', 7, 7), r('TB1', 10, 11)] },
    { cine: AG, fecha: '2026-09-02', rows: [r('TI1', 6, 8), r('TI3', 50, 50)] },
  ],
  ventas: [
    { cine: SS, desde: '2026-09-01', hasta: '2026-09-30', excluida: false, rows: [v('TP1', 30, 90000), v('TP2', 10, 20000), v('TB2', 40, 48000), v('TC1', 5, 30000), v('TY1', 2, 1000), v('TP3', 4, 4000), v('TP4', 1, 500), v('TX1', 3, 3000)] },
    { cine: AG, desde: '2026-09-01', hasta: '2026-09-15', excluida: false, rows: [v('TP1', 10, 30000)] },
  ],
  ajustes: [{ cine: SS, fecha: '2026-09-02', c: 'TB1', d: 'GASEOSA 500', conteo: 18, stock: 18, difReporte: 0, valor: -4, hist: [{ valor: -4, anterior: null, motivo: 'recuento del depósito confirmado', en: '2026-09-03T10:00:00Z' }] }],
};
function r(c, conteo, stock, dif) { return { c, d: '', conteo, stock, dif: dif !== undefined ? dif : conteo - stock }; }
function v(c, q, val) { return { c, d: '', q, pu: val / q, v: val, mg: null }; }

(async () => {
  const admin = await login('t_admin_general');
  const meta = (await admin.get('/api/concesiones/meta')).body;
  const id = (cod) => meta.sucursales.find((s) => s.codigo === cod).id;
  const ss = id('003'), ag = id('004'), av = id('001');
  // descripción en los renglones (la copia la necesita para el catálogo)
  for (const c of copia.conteos) for (const x of c.rows) x.d = copia.catalogo[x.c].d;
  for (const s of copia.ventas) for (const x of s.rows) x.d = copia.catalogo[x.c].d;
  let rr = await admin.post('/api/concesiones/restaurar-copia', { nombre: 'datos-c7.json', copia });
  ok(rr.status === 200 && rr.body.informe.conteos.pasados === 7 && rr.body.informe.ventas.pasados === 2, 'datos de prueba cargados (7 conteos, 2 ventas)', rr.body && rr.body.informe);
  const rep = async (qs) => { const x = await admin.get('/api/concesiones/export/reporte?' + new URLSearchParams(qs).toString()); return x.status === 200 ? hojas(x.body) : x; };
  const resumen = async (sid, desde, hasta) => hojas((await admin.get(`/api/concesiones/export/resumen?sucursal_id=${sid}&desde=${desde}&hasta=${hasta}`)).body);

  // ======================= R1 · Stock del día =======================
  console.log('== R1 Stock del día');
  let h = await rep({ r: 'stock', sucursales: `${ss},${ag}`, fecha: '2026-09-02', dato: 'diferencia' });
  let t = h['Stock del día']; let head = t.findIndex((x) => x && x[0] === 'Código');
  const col = (name) => t[head].indexOf(name);
  const cSS = col('003 - Salsipuedes'), cAG = col('004 - Alta Gracia'), cT = col('Total'), cSC = col('Con s/c');
  // a mano: TB1 SS = -4 (ajuste vigente; el reporte decía 0), AG no figura → total -4
  let f = fila(t, 0, 'TB1'); ok(f && f[cSS] === -4 && f[cAG] === 'no figura' && f[cT] === -4, 'R1 diferencia: TB1 usa el ajuste (-4), AG "no figura", total -4', f);
  f = fila(t, 0, 'TI1'); ok(f && f[cSS] === -1 && f[cAG] === -2 && f[cT] === -3, 'R1 diferencia: TI1 -1 y -2, total -3', f);
  f = fila(t, 0, 'TI4'); ok(f && f[cSS] === 's/c' && f[cT] === null && f[cSC] === 'sí', 'R1: TI4 sin contar → "s/c", no suma y la fila queda marcada', f);
  f = fila(t, 0, 'TI3'); ok(f && f[cSS] === 'no figura' && f[cAG] === 0 && f[cT] === 0, 'R1: TI3 solo en AG (0)', f);
  // contra Diferencias diarias: la matriz de SS del 02/09 da lo mismo (TB1 -4, TI1 -1)
  const dia = hojas((await admin.get(`/api/concesiones/export/diarias?sucursal_id=${ss}&desde=2026-09-02&hasta=2026-09-02`)).body)['Matriz diaria'];
  ok(fila(dia, 0, 'TB1')[3] === -4 && fila(dia, 0, 'TI1')[3] === -1, 'R1 coincide con la matriz de Diferencias diarias (TB1 -4, TI1 -1)');
  h = await rep({ r: 'stock', sucursales: `${ss},${ag}`, fecha: '2026-09-02', dato: 'conteo' }); t = h['Stock del día'];
  f = fila(t, 0, 'TI1'); ok(f && f[cT] === 15, 'R1 conteo: TI1 9 + 6 = 15', f);
  h = await rep({ r: 'stock', sucursales: `${ss},${ag}`, fecha: '2026-09-02', dato: 'stock' }); t = h['Stock del día'];
  f = fila(t, 0, 'TI1'); ok(f && f[cT] === 18, 'R1 stock: TI1 10 + 8 = 18', f);
  // ajuste C7: en modo Stock, un ítem sin contar muestra su stock y suma (TI4: stock 3 en SS, no figura en AG)
  f = fila(t, 0, 'TI4'); ok(f && f[cSS] === 3 && f[cT] === 3 && !f[cSC], 'R1 stock: TI4 sin contar muestra su stock (3), suma en el total y sin "s/c"', f);
  ok(!t.some((x) => x && x.includes('s/c')), 'R1 stock: ninguna celda "s/c"');
  h = await rep({ r: 'stock', sucursales: `${ss},${ag}`, fecha: '2026-09-20', dato: 'conteo' }); t = h['Stock del día'];
  ok(t.some((x) => x && String(x[0]).includes('004 - Alta Gracia: sin conteo')) && fila(t, 0, 'TI1')[cAG] === 'sin conteo', 'R1: sucursal sin conteo ese día lo dice (encabezado y columna)');
  h = await rep({ r: 'stock', sucursales: `${ss},${ag}`, fecha: '2026-09-02', dato: 'conteo', tipo: 'Insumo', q: 'maiz' }); t = h['Stock del día'];
  ok(t.filter((x) => x && /^T/.test(String(x[0]))).map((x) => x[0]).join() === 'TI1', 'R1: filtro por tipo y búsqueda (solo TI1)');

  // ======================= R2 · Insumos vendidos =======================
  console.log('== R2 Insumos vendidos');
  h = await rep({ r: 'insumos', sucursales: `${ss}`, desde: '2026-09-01', hasta: '2026-09-30' });
  t = h.Insumos;
  // a mano (SS, septiembre completo):
  //  TI1 = TP1 30×0,2 + TP2 10×0,1 + combo TC1 5×(TP1 1×0,2) + TP3 4×0,1 = 8,4 kg × 1100 (vigente al 30/09) = 9240
  //  TI2 = 1,5 + 0,2 + 0,25 = 1,95 × 2000 = 3900 · TI3 = 30 + 5 = 35 × 300 = 10500 · TB1 (en el combo) = 5×2 = 10 × 700 = 7000
  //  TI4 = 4×0,01 = 0,04, sin costo → sin $. Total 30640 (parcial).
  const ins = (c) => fila(t, 0, c);
  ok(cerca(ins('TI1')[4], 8.4) && ins('TI1')[5] === 1100 && cerca(ins('TI1')[6], 9240), 'R2: TI1 8,4 u × 1100 (costo vigente al 30/09) = 9240', ins('TI1'));
  ok(cerca(ins('TI2')[4], 1.95) && cerca(ins('TI2')[6], 3900), 'R2: TI2 1,95 u = 3900', ins('TI2'));
  ok(cerca(ins('TI3')[4], 35) && cerca(ins('TI3')[6], 10500), 'R2: TI3 35 u (30 + 5 del combo) = 10500', ins('TI3'));
  ok(cerca(ins('TB1')[4], 10) && cerca(ins('TB1')[6], 7000), 'R2: TB1 dentro del combo 10 u = 7000', ins('TB1'));
  ok(cerca(ins('TI4')[4], 0.04) && ins('TI4')[5] === null && ins('TI4')[6] === null, 'R2: TI4 0,04 u sin costo → sin $', ins('TI4'));
  ok(cerca(fila(t, 0, 'Total $ a costo')[6], 30640), 'R2: total 30640', fila(t, 0, 'Total $ a costo'));
  const inc = h['Recetas incompletas'];
  ok(/cantidad/.test(fila(inc, 0, 'TP4')[4]) && fila(inc, 0, 'TP4')[5] === 'no', 'R2: TP4 con cantidad faltante no se estima', fila(inc, 0, 'TP4'));
  ok(/ciclo/.test(fila(inc, 0, 'TY1')[4]) && h.Avisos && h.Avisos.some((x) => /Ciclo/.test(x[0])), 'R2: ciclo TY1 → TY2 → TY1 cortado con aviso', fila(inc, 0, 'TY1'));
  ok(/costo de \(INSUMO\) SAL/.test(fila(inc, 0, 'TP3')[4]), 'R2: TP3 listado por costo faltante de SAL');
  // ajuste C7: TB2 (AGUA) figura en los conteos y no es insumo → "Se venden tal cual"; TX1 (CHOCOLATE) no figura → "Sin receta"
  const tc = h['Se venden tal cual'].map((x) => x[0]); const sr = h['Sin receta'].map((x) => x[0]);
  ok(tc.includes('TB2') && !tc.includes('TX1'), 'R2: "Se venden tal cual" tiene a TB2 (se cuenta en el stock)', tc);
  ok(sr.includes('TX1') && !sr.includes('TB2') && !sr.includes('TP1'), 'R2: "Sin receta" queda solo con TX1', sr);
  const det = h['Detalle por producto'];
  ok(det.some((x) => x[0] === 'TI3' && x[2] === 'TC1' && cerca(x[5], 5)), 'R2: el detalle atribuye al combo TC1 5 u de TI3');
  // contra el Resumen: "Consumo/venta teórica" de TI2 = R2 sin la parte del combo (el Resumen no expande combos): 1,95 − 0,25 = 1,7
  const resSep = await resumen(ss, '2026-09-01', '2026-09-30');
  const dres = resSep['Detalle por ítem']; const cCons = dres[0].indexOf('Consumo/venta teórica (u)');
  ok(cerca(fila(dres, 0, 'TI2')[cCons], 1.7) && cerca(fila(dres, 0, 'TI1')[cCons], 7.4), 'R2 vs Resumen: consumo directo igual (TI2 1,7 y TI1 7,4; la diferencia es solo el combo)', [fila(dres, 0, 'TI2')[cCons], fila(dres, 0, 'TI1')[cCons]]);
  // prorrateo por días: 1 al 15 de septiembre = la mitad de las ventas de SS (30 días)
  h = await rep({ r: 'insumos', sucursales: `${ss}`, desde: '2026-09-01', hasta: '2026-09-15' });
  ok(cerca(fila(h.Insumos, 0, 'TI3')[4], 17.5), 'R2: prorrateo por días (1–15/09: 35 × 15/30 = 17,5)', fila(h.Insumos, 0, 'TI3'));
  h = await rep({ r: 'insumos', sucursales: `${ss},${ag}`, desde: '2026-09-01', hasta: '2026-09-30' });
  ok(cerca(fila(h.Insumos, 0, 'TI3')[4], 45), 'R2: dos sucursales suman (35 + 10 de AG = 45)', fila(h.Insumos, 0, 'TI3'));

  // ======================= R3 · Composición y venta perdida =======================
  console.log('== R3 Composición de ventas');
  h = await rep({ r: 'composicion', sucursales: `${ss}`, desde: '2026-09-01', hasta: '2026-09-30' });
  t = h['Por grupo'];
  // a mano: vendido total 196500. POCHOCLO 90000 + 4000 + 500 = 94500.
  //  Venta perdida (L.compute, modo sumar): factor de TI1 y TI2 = (30×3000 + 10×2000) / (30×620 + 10×150) = 110000/20100.
  //  TI1: 3000 × 5,4726 = 16417,91 · TI2: 2000 × 5,4726 = 10945,27 → 90000:20000 entre POCHOCLO y SNACKS.
  //  TB2 (reventa): 3 u × 1200 = 3600 → BEBIDAS. TB1 queda sin valorizar (receta del combo sin costo de TP1).
  const fac = 110000 / 20100;
  const vpPoch = (3000 + 2000) * fac * 90 / 110, vpSnack = (3000 + 2000) * fac * 20 / 110;
  const g = (n) => fila(t, 0, n);
  ok(cerca(fila(t, 0, 'Total')[2], 196500), 'R3: total vendido 196500', fila(t, 0, 'Total'));
  ok(cerca(g('POCHOCLO')[2], 94500) && cerca(g('POCHOCLO')[3], 94500 / 196500, 1e-6), 'R3: POCHOCLO 94500 (48,09 %)', g('POCHOCLO'));
  ok(cerca(-g('POCHOCLO')[4], vpPoch) && cerca(-g('SNACKS')[4], vpSnack) && cerca(-g('BEBIDAS')[4], 3600), 'R3: venta perdida repartida (POCHOCLO 22388,06 · SNACKS 4975,12 · BEBIDAS 3600)', [g('POCHOCLO')[4], g('SNACKS')[4], g('BEBIDAS')[4]]);
  ok(cerca(g('BEBIDAS')[5], 3600 / 48000, 1e-6), 'R3: venta perdida % de lo vendido en BEBIDAS = 7,5 %', g('BEBIDAS'));
  const resIdx = (x) => fila(resSep.Resumen, 0, x)[1];
  ok(cerca(fila(t, 0, 'Total')[4], resIdx('Venta perdida por faltantes')) && cerca(fila(t, 0, 'Total')[2], resIdx('Ventas candy del período')), 'R3 vs Resumen: total de venta perdida y de ventas iguales', [fila(t, 0, 'Total'), resIdx('Venta perdida por faltantes')]);
  ok(h['Venta perdida sin valorizar'] && h['Venta perdida sin valorizar'].some((x) => x[0] === 'TB1'), 'R3: TB1 informado como sin valorizar');

  // ======================= R4 · Rendimiento por períodos =======================
  console.log('== R4 Rendimiento por períodos');
  h = await rep({ r: 'rendimiento', sucursales: `${ss}`, a_desde: '2026-08-01', a_hasta: '2026-08-31', b_desde: '2026-09-01', b_hasta: '2026-09-30' });
  t = h.Rendimiento;
  // a mano: A (agosto): TI1 −3 u × 1000 = −3000 · TB1 −3 u × 700 = −2100 (TB1 es insumo del combo).
  //  B (septiembre): TI1 −3000 (costo de esas fechas, 1000) · TI2 −2000 · TB1 −7 u (−2, −4 ajustado, −1) × 700 = −4900 · TB2 vendible −3 u × 1200 = −3600.
  const it = (c) => fila(t, 0, c);
  ok(it('TI1')[3] === -3 && it('TI1')[4] === -3000 && it('TI1')[6] === -3000 && it('TI1')[7] === 0, 'R4: TI1 −3000 en A y en B, variación 0', it('TI1'));
  ok(it('TB1')[4] === -2100 && it('TB1')[5] === -7 && it('TB1')[6] === -4900 && it('TB1')[7] === -2800 && cerca(it('TB1')[8], -2800 / 2100, 1e-6), 'R4: TB1 −2100 → −4900 (−2800, −133 %)', it('TB1'));
  ok(it('TB2')[2] === 'Vendible' && it('TB2')[3] === null && it('TB2')[6] === -3600, 'R4: TB2 vendible a precio de venta (−3 × 1200) solo en B', it('TB2'));
  const tot = (n) => fila(t, 0, n);
  ok(tot('Vendibles')[4] === 0 && tot('Vendibles')[6] === -3600, 'R4: total vendibles 0 → −3600', tot('Vendibles'));
  ok(tot('Insumos')[4] === -5100 && tot('Insumos')[6] === -9900 && tot('Insumos')[7] === -4800, 'R4: total insumos −5100 → −9900 (−4800)', tot('Insumos'));
  ok(tot('Total general')[4] === -5100 && tot('Total general')[6] === -13500, 'R4: total general −5100 → −13500', tot('Total general'));
  // contra el Resumen de septiembre: insumos = Neto $ costo de los insumos; TB2 = Neto $ venta
  const cTipo = dres[0].indexOf('Tipo'), cNetoC = dres[0].indexOf('Neto $ costo'), cNetoV = dres[0].indexOf('Neto $ venta');
  const insRes = dres.slice(1).filter((x) => x[cTipo] === 'Insumo').reduce((s, x) => s + (x[cNetoC] || 0), 0);
  ok(cerca(insRes, -9900) && fila(dres, 0, 'TB2')[cNetoV] === -3600, 'R4 vs Resumen: insumos −9900 y TB2 −3600 iguales al Resumen de septiembre', [insRes, fila(dres, 0, 'TB2')[cNetoV]]);
  const resAgo = await resumen(ss, '2026-08-01', '2026-08-31');
  ok(cerca(fila(resAgo.Resumen, 0, 'Resultado neto a costo')[1], -5100), 'R4 vs Resumen: agosto −5100 igual al Resumen de agosto');

  // ======================= Validaciones y permisos =======================
  console.log('== Validaciones y permisos');
  const sup = await login('t_supervisor');
  ok((await sup.get(`/api/concesiones/export/reporte?r=stock&sucursales=${ss}&fecha=2026-09-02`)).status === 403, 'supervisor: 403');
  ok((await admin.get('/api/concesiones/export/reporte?r=stock&sucursales=&fecha=2026-09-02')).status === 400, 'sin sucursales: 400');
  ok((await admin.get(`/api/concesiones/export/reporte?r=stock&sucursales=${ss}&fecha=2026-02-30`)).status === 400, 'fecha inexistente: 400');
  ok((await admin.get(`/api/concesiones/export/reporte?r=insumos&sucursales=${ss}&desde=2026-09-30&hasta=2026-09-01`)).status === 400, 'período invertido: 400');
  ok((await admin.get(`/api/concesiones/export/reporte?r=otro&sucursales=${ss}`)).status === 400, 'reporte desconocido: 400');
  ok((await admin.get('/api/concesiones/export/reporte?r=stock&sucursales=99999&fecha=2026-09-02')).status === 400, 'sucursal inexistente: 400');

  // ======================= Con las muestras reales =======================
  console.log('== Con las muestras (cargadas por v_api.js)');
  h = await rep({ r: 'stock', sucursales: `${av}`, fecha: '2026-10-29', dato: 'conteo' }); t = h['Stock del día'];
  const filasAv = t.slice(t.findIndex((x) => x && x[0] === 'Código') + 1);
  ok(filasAv.length === 43 && filasAv.filter((x) => x[3] === 's/c').length === 12, 'muestras R1: conteo de Alto Verde 29/10 → 43 ítems, 12 "s/c"', [filasAv.length, filasAv.filter((x) => x[3] === 's/c').length]);
  h = await rep({ r: 'stock', sucursales: `${av}`, fecha: '2026-10-29', dato: 'stock' }); t = h['Stock del día'];
  const filasAvS = t.slice(t.findIndex((x) => x && x[0] === 'Código') + 1);
  ok(filasAvS.length === 43 && filasAvS.every((x) => typeof x[3] === 'number') && filasAvS.every((x) => x[4] === x[3]), 'muestras R1 stock: los 43 ítems con su stock (también los 12 sin contar) y suman en el total', filasAvS.filter((x) => typeof x[3] !== 'number').slice(0, 3));
  for (const r0 of ['insumos', 'composicion']) {
    const x = await admin.get(`/api/concesiones/export/reporte?r=${r0}&sucursales=${av}&desde=2026-10-01&hasta=2026-10-31`);
    ok(x.status === 200, `muestras ${r0}: se descarga (200)`, x.status);
  }
  h = await rep({ r: 'composicion', sucursales: `${av}`, desde: '2026-10-01', hasta: '2026-10-31' });
  const resAv = await resumen(av, '2026-10-01', '2026-10-31');
  ok(cerca(fila(h['Por grupo'], 0, 'Total')[2], fila(resAv.Resumen, 0, 'Ventas candy del período')[1]) && cerca(fila(h['Por grupo'], 0, 'Total')[4], fila(resAv.Resumen, 0, 'Venta perdida por faltantes')[1]),
    'muestras R3 vs Resumen de Alto Verde (octubre): ventas y venta perdida iguales');
  const x4 = await admin.get(`/api/concesiones/export/reporte?r=rendimiento&sucursales=${av}&a_desde=2026-09-01&a_hasta=2026-09-30&b_desde=2026-10-01&b_hasta=2026-10-31`);
  ok(x4.status === 200, 'muestras R4: se descarga (200)');

  console.log(`\nTOTAL: ${pasa} PASA, ${falla} FALLA`);
  process.exit(falla ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
