// Verificación C6 del módulo Concesiones contra el servidor de prueba (SQLite).
// Corre después de setup-db.js, con el servidor levantado sobre esa base.
// Lee audit_log directamente de la base de prueba (por eso usa guard).
require('./guard');
const path = require('node:path');
const fs = require('node:fs');
const REPO = path.resolve(__dirname, '../..');
const BASE = process.env.BASE || 'http://localhost:3998';
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
const MUE = path.join(REPO, 'docs/concesiones/muestras');
const { readXls } = require(path.join(REPO, 'src/xls-reader'));
const { readReportAoa } = require(path.join(REPO, 'src/concesiones-lectura'));
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const L = require(path.join(REPO, 'public/js/concesiones-calculo'));

let pasa = 0, falla = 0;
const ok = (cond, msg, extra) => { if (cond) { pasa++; console.log('PASA ', msg); } else { falla++; console.log('FALLA', msg, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };

async function login(username) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if (!r.ok) throw new Error('login ' + username);
  const call = async (method, p, data) => {
    const res = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: data !== undefined ? JSON.stringify(data) : undefined });
    const ct = res.headers.get('content-type') || '';
    let body = null;
    if (ct.includes('json')) { try { body = await res.json(); } catch {} } else body = Buffer.from(await res.arrayBuffer());
    return { status: res.status, body, headers: res.headers };
  };
  return { get: (p) => call('GET', p), post: (p, d) => call('POST', p, d ?? {}), put: (p, d) => call('PUT', p, d), patch: (p, d) => call('PATCH', p, d), del: (p) => call('DELETE', p) };
}
const b64 = (f) => fs.readFileSync(path.join(MUE, f)).toString('base64');
const F_CONTEO = 'contagem_estoque_-_2026-10-29T144317.895.xls';
const F_CAT = 'consulta_produtos_anto_2.xls';
const F_VENTAS = 'dashboard_vendas_15.xlsx';

(async () => {
  // ---------------- 1. Lectores (sin servidor) ----------------
  console.log('== Lectores');
  const conteoAoa = readXls(fs.readFileSync(path.join(MUE, F_CONTEO))).rows;
  const flat = conteoAoa.map((r) => (r || []).filter((v) => v !== null).join(' '));
  ok(flat.some((s) => s.includes('Cine: 001 - ALTO VERDE')), 'xls conteo: "Cine: 001 - ALTO VERDE"');
  ok(flat.some((s) => s.includes('Persona responsable: malano')), 'xls conteo: "Persona responsable: malano"');
  ok(flat.some((s) => s.includes('Fecha: 29/10/2026')), 'xls conteo: "Fecha: 29/10/2026" como texto');
  const hIdx = conteoAoa.findIndex((r) => r && r[0] === 'Código');
  ok(hIdx >= 0 && JSON.stringify(conteoAoa[hIdx].filter((x) => x !== null)) === JSON.stringify(['Código', 'Descripción', 'Conteo', 'Stock', 'Diferencia']), 'xls conteo: encabezado con acentos', conteoAoa[hIdx]);
  const pc = L.parseConteo(conteoAoa, F_CONTEO);
  ok(pc.rows.length === 43, 'L.parseConteo: 43 renglones', pc.rows.length);
  ok(pc.rows.filter((r) => r.conteo === null).length === 12, 'L.parseConteo: 12 sin contar (conteo null)');
  ok(pc.fecha === '2026-10-29', 'L.parseConteo: fecha 2026-10-29', pc.fecha);
  const catAoa = readXls(fs.readFileSync(path.join(MUE, F_CAT))).rows;
  const ch = catAoa.find((r) => r && r[0] === 'Código');
  ok(ch && JSON.stringify(ch.filter((x) => x !== null)) === JSON.stringify(['Código', 'Descripción', 'Referencia', 'Precio', 'Color', 'Tam.', 'Est.Fil.', 'Est.Tot.', 'Cod.Lin', 'Línea', 'Cod.Grupo', 'Grupo', 'Sub Grupo']), 'xls catálogo: 13 encabezados con acentos', ch);
  ok(Object.keys(L.parseCatalogo(catAoa)).length === 95, 'L.parseCatalogo: 95 productos', Object.keys(L.parseCatalogo(catAoa)).length);
  const venAoa = readReportAoa(fs.readFileSync(path.join(MUE, F_VENTAS))).aoa;
  ok(venAoa.flat().some((v) => typeof v === 'string' && /^\d{1,3}(\.\d{3})*,\d{2}$/.test(v) && v.includes('.')), 'xlsx ventas: importes como texto "3.500,00"');
  ok(L.detect(conteoAoa) === 'conteo' && L.detect(catAoa) === 'catalogo' && L.detect(venAoa) === 'ventas', 'L.detect reconoce los 3 reportes');

  // ---------------- 2. Permisos ----------------
  console.log('== Permisos');
  const admin = await login('t_admin_general');
  const dir = await login('t_directora_operaciones');
  const otros = {};
  for (const r of ['gerente_operaciones', 'gerente_mantenimiento', 'supervisor', 'staff_operaciones', 'staff_mantenimiento']) otros[r] = await login('t_' + r);
  const meta = await admin.get('/api/concesiones/meta');
  ok(meta.status === 200, 'admin_general: GET /meta 200');
  ok((await dir.get('/api/concesiones/meta')).status === 200, 'directora_operaciones: GET /meta 200');
  ok(meta.body.sucursales.length === 5 && meta.body.sucursales.map((s) => s.codigo).join() === '001,002,003,004,005', 'códigos 001-005 cargados al arrancar', meta.body.sucursales);
  ok(meta.body.modo === 'sumar', 'modo por defecto "sumar"');
  const rutasProbe = [['get', '/api/concesiones/meta'], ['get', '/api/concesiones/datos'], ['get', '/api/concesiones/cargas'], ['post', '/api/concesiones/importar'], ['get', '/api/concesiones/papelera'], ['delete', '/api/concesiones/conteos/1'], ['get', '/api/concesiones/export/costos'], ['post', '/api/concesiones/restaurar-copia'], ['put', '/api/concesiones/config/modo']];
  for (const [r, c] of Object.entries(otros)) {
    let todos403 = true; const det = [];
    // Ronda C8: el Supervisor puede importar el conteo diario de sus sucursales (se prueba en v_justificaciones.js).
    const probe = r === 'supervisor' ? rutasProbe.filter(([, p]) => p !== '/api/concesiones/importar') : rutasProbe;
    for (const [m, p] of probe) { const x = await c[m === 'delete' ? 'del' : m](p, m === 'get' || m === 'delete' ? undefined : {}); if (x.status !== 403) { todos403 = false; det.push([p, x.status]); } }
    ok(todos403, `${r}: 403 en las ${probe.length} rutas probadas`, det);
  }
  const anon = await fetch(BASE + '/api/concesiones/meta');
  ok(anon.status === 401, 'sin sesión: 401', anon.status);
  const copiaDir = await dir.post('/api/concesiones/restaurar-copia', { nombre: 'x.json', copia: { catalogo: {} } });
  ok(copiaDir.status === 403, 'directora: POST /restaurar-copia 403 (solo admin_general)', copiaDir.status);

  // ---------------- 3. Importar ----------------
  console.log('== Importar');
  const sAV = meta.body.sucursales.find((s) => s.codigo === '001').id;
  let r = await admin.post('/api/concesiones/importar', { nombre: F_CONTEO, contenido: b64(F_CONTEO) });
  ok(r.status === 200 && r.body.tipo === 'conteo' && r.body.items === 43 && r.body.sin_contar === 12 && r.body.fecha === '2026-10-29' && r.body.sucursal.id === sAV, 'importar conteo: 43 ítems, 12 sin contar, Alto Verde 29/10', r.body);
  ok(r.body.productos_nuevos === 43 || r.body.productos_nuevos > 0, 'importar conteo: suma códigos nuevos al catálogo', r.body.productos_nuevos);
  const conteo1 = r.body.id;
  r = await admin.post('/api/concesiones/importar', { nombre: F_CONTEO, contenido: b64(F_CONTEO) });
  ok(r.status === 200 && r.body.reemplazo === conteo1, 'reimportar el mismo día: reemplaza al anterior', r.body);
  const conteo2 = r.body.id;
  r = await admin.post('/api/concesiones/importar', { nombre: F_CAT, contenido: b64(F_CAT) });
  ok(r.status === 200 && r.body.tipo === 'catalogo' && r.body.productos === 95, 'importar catálogo: 95 productos', r.body);
  r = await admin.post('/api/concesiones/importar', { nombre: F_VENTAS, contenido: b64(F_VENTAS) });
  ok(r.status === 200 && r.body.tipo === 'ventas' && r.body.rows.length > 0, 'importar ventas: devuelve renglones sin guardar', r.body && r.body.rows && r.body.rows.length);
  const ventasRows = r.body.rows; const ventasEnt = r.body.entradas;
  ok((await admin.get('/api/concesiones/cargas')).body.ventas.length === 0, 'importar ventas: no quedó nada guardado');
  r = await admin.post('/api/concesiones/importar', { nombre: 'x.txt', contenido: Buffer.from('hola').toString('base64') });
  ok(r.status === 400, 'archivo que no es Excel: 400 con mensaje', r.body);
  const cargas = (await admin.get('/api/concesiones/cargas')).body;
  ok(cargas.conteos.length === 1 && cargas.conteos[0].id === conteo2, 'cargas: un solo conteo vigente (el nuevo)');

  // ---------------- 4. Ventas ----------------
  console.log('== Ventas');
  r = await admin.post('/api/concesiones/ventas', { sucursal_id: sAV, desde: '2026-10-01', hasta: '2026-10-31', archivo: F_VENTAS, rows: ventasRows, entradas: ventasEnt });
  ok(r.status === 200 && r.body.id, 'guardar ventas con período', r.body);
  const v1 = r.body.id;
  r = await admin.post('/api/concesiones/ventas', { sucursal_id: sAV, desde: '2026-10-01', hasta: '2026-10-31', archivo: F_VENTAS, rows: ventasRows, entradas: ventasEnt });
  ok(r.status === 200 && r.body.reemplazadas.includes(v1), 'mismo período: reemplaza (no borra)', r.body);
  const v2 = r.body.id;
  ok((await admin.post('/api/concesiones/ventas', { sucursal_id: sAV, desde: '2026-10-31', hasta: '2026-10-01', rows: ventasRows })).status === 400, 'ventas con desde > hasta: 400');
  ok((await admin.patch(`/api/concesiones/ventas/${v2}`, { excluida: true })).status === 200, 'excluir ventas');
  ok((await admin.get('/api/concesiones/cargas')).body.ventas[0].excluida === true, 'ventas quedan excluidas');
  await admin.patch(`/api/concesiones/ventas/${v2}`, { excluida: false });

  // ---------------- 5. Costos ----------------
  console.log('== Costos');
  const cod = pc.rows.find((x) => x.conteo !== null && x.dif).c;
  r = await admin.post('/api/concesiones/costos', { codigo: cod, costo: 100, vigente_desde: '2026-10-01' });
  ok(r.status === 200 && !r.body.igual, 'agregar costo', r.body);
  const c1 = r.body.id;
  r = await admin.post('/api/concesiones/costos', { codigo: cod, costo: 100, vigente_desde: '2026-10-01' });
  ok(r.body.igual === true, 'mismo costo y fecha: no se duplica');
  r = await admin.post('/api/concesiones/costos', { codigo: cod, costo: 120, vigente_desde: '2026-10-01' });
  ok(r.body.anulados === 1, 'otro valor con la misma fecha: anula el anterior', r.body);
  const c2 = r.body.id;
  ok((await admin.post('/api/concesiones/costos', { codigo: cod, costo: 1, vigente_desde: '2019-12-31' })).status === 400, 'costo con fecha anterior a 2020: 400');
  ok((await admin.post('/api/concesiones/costos', { codigo: cod, costo: -1, vigente_desde: '2026-10-01' })).status === 400, 'costo negativo: 400');
  r = await admin.patch(`/api/concesiones/costos/${c2}`, { costo: 125, vigente_desde: '2026-10-02' });
  let m2 = (await admin.get('/api/concesiones/meta')).body.costos.find((x) => x.id === c2);
  ok(r.status === 200 && m2.costo === 125 && m2.original && m2.original.costo === 120, 'corregir costo guarda el original', m2);
  ok((await admin.patch(`/api/concesiones/costos/${c2}`, { anulado: true, motivo: 'prueba' })).status === 200, 'anular costo');
  ok((await admin.patch(`/api/concesiones/costos/${c2}`, { anulado: false })).status === 200, 'reactivar costo');
  ok((await admin.patch(`/api/concesiones/productos/${encodeURIComponent(cod)}`, { unidad: 'u' })).body.unidad === 'u', 'unidad del ítem');

  // ---------------- 6. Recetas ----------------
  console.log('== Recetas');
  const insumos = pc.rows.filter((x) => x.conteo === null).map((x) => x.c);
  const prod = pc.rows.find((x) => x.conteo !== null && !insumos.includes(x.c)).c;
  r = await admin.put(`/api/concesiones/recetas/${encodeURIComponent(prod)}`, { comps: [{ c: insumos[0], q: 0.1 }, { c: insumos[1], q: 0.2 }], revisada: true });
  ok(r.status === 200, 'guardar receta', r.body);
  r = await admin.put(`/api/concesiones/recetas/${encodeURIComponent(prod)}`, { comps: [{ c: insumos[0], q: 0.1 }] });
  ok(r.body.quitadas === 1, 'quitar línea de receta: va a la papelera', r.body);
  ok((await admin.put(`/api/concesiones/recetas/${encodeURIComponent(prod)}`, { comps: [{ c: prod, q: 1 }] })).status === 400, 'producto insumo de sí mismo: 400');

  // ---------------- 7. Ajustes ----------------
  console.log('== Ajustes');
  const base = { sucursal_id: sAV, fecha: '2026-10-29', codigo: cod };
  ok((await admin.post('/api/concesiones/ajustes', { ...base, valor: 0, motivo: '   corto    ' })).status === 400, 'justificación < 10 caracteres (con espacios): 400');
  ok((await admin.post('/api/concesiones/ajustes', { ...base, valor: null, motivo: 'volver al reporte sin ajuste' })).status === 400, 'volver al reporte sin ajuste previo: 400');
  r = await admin.post('/api/concesiones/ajustes', { ...base, valor: 0, motivo: 'se recontó y estaba bien' });
  ok(r.status === 200 && r.body.anterior === null, 'ajuste guardado', r.body);
  r = await admin.post('/api/concesiones/ajustes', { ...base, valor: null, motivo: 'se vuelve al valor del reporte' });
  ok(r.status === 200 && r.body.anterior === 0, 'volver al valor del reporte (registro nuevo)', r.body);
  r = await admin.post('/api/concesiones/ajustes', { ...base, valor: -2, motivo: 'faltante confirmado por el gerente' });
  const aj3 = r.body.id;
  const datos = (await admin.get(`/api/concesiones/datos?sucursal_id=${sAV}&desde=2026-10-29&hasta=2026-10-29`)).body;
  ok(datos.ajustes.length === 3 && datos.conteos.length === 1 && datos.ventas.length === 1, 'GET /datos: 1 conteo, 1 ventas, 3 ajustes (historial)', { c: datos.conteos.length, v: datos.ventas.length, a: datos.ajustes.length });
  const datos2 = (await admin.get(`/api/concesiones/datos?sucursal_id=${sAV}&desde=2026-10-30&hasta=2026-10-31`)).body;
  ok(datos2.conteos.length === 1 && datos2.conteos[0].anterior === true, 'GET /datos: trae el último conteo anterior al período (anterior:true)');
  ok((await admin.get('/api/concesiones/datos?desde=2026-10-31&hasta=2026-10-01')).status === 400, 'GET /datos con desde > hasta: 400');

  // ---------------- 8. Config y códigos ----------------
  console.log('== Config y códigos');
  ok((await admin.put('/api/concesiones/config/modo', { modo: 'variacion' })).status === 200, 'modo variación');
  ok((await admin.put('/api/concesiones/config/modo', { modo: 'otro' })).status === 400, 'modo inválido: 400');
  await admin.put('/api/concesiones/config/modo', { modo: 'sumar' });
  r = await admin.del('/api/concesiones/sucursal-codigos/005');
  ok(r.status === 200, 'quitar código 005 (a la papelera)');
  const papCod = r.body.papelera_id;
  const s60 = meta.body.sucursales.find((s) => s.codigo === '005').id;
  ok((await admin.put('/api/concesiones/sucursal-codigos/002', { sucursal_id: sAV })).status === 400, 'asignar 002 a una sucursal que ya tiene otro código: 400');
  ok((await admin.put('/api/concesiones/sucursal-codigos/001', { sucursal_id: s60 })).status === 200, 'reasignar 001 a una sucursal sin código: 200');
  // devolver 001 a Alto Verde
  await admin.put('/api/concesiones/sucursal-codigos/001', { sucursal_id: sAV });
  ok((await admin.post(`/api/concesiones/papelera/${papCod}/restaurar`)).status === 200, 'restaurar código 005');
  ok((await admin.get('/api/concesiones/meta')).body.sucursales.length === 5, 'vuelven a estar los 5 códigos');

  // ---------------- 9. Papelera ----------------
  console.log('== Papelera');
  r = await admin.del(`/api/concesiones/conteos/${conteo2}`);
  ok(r.status === 200, 'eliminar conteo: a la papelera');
  const papConteo = r.body.papelera_id;
  ok((await admin.get('/api/concesiones/cargas')).body.conteos.length === 0, 'el conteo ya no aparece');
  r = await admin.post('/api/concesiones/importar', { nombre: F_CONTEO, contenido: b64(F_CONTEO) });
  const conteo3 = r.body.id;
  r = await admin.post(`/api/concesiones/papelera/${papConteo}/restaurar`);
  ok(r.status === 409, 'restaurar conteo con otro vigente del mismo día: 409', r.body);
  await admin.del(`/api/concesiones/conteos/${conteo3}`);
  r = await admin.post(`/api/concesiones/papelera/${papConteo}/restaurar`);
  ok(r.status === 200, 'restaurar conteo (mismo id)', r.body);
  ok((await admin.get('/api/concesiones/cargas')).body.conteos[0].id === conteo2, 'el conteo restaurado conserva su id');
  ok((await admin.post(`/api/concesiones/papelera/${papConteo}/restaurar`)).status === 409, 'restaurar dos veces: 409');
  for (const [ruta, id] of [['costos', c1], ['ventas', v2], ['ajustes', aj3]]) {
    const d = await admin.del(`/api/concesiones/${ruta}/${id}`);
    const rr = await admin.post(`/api/concesiones/papelera/${d.body.papelera_id}/restaurar`);
    ok(d.status === 200 && rr.status === 200, `eliminar y restaurar ${ruta}`, [d.body, rr.body]);
  }
  const pap = (await admin.get('/api/concesiones/papelera?estado=todos')).body.items;
  const lineaRec = pap.find((x) => x.tabla === 'conc_recetas_linea' && !x.restaurado_at);
  ok(!!lineaRec, 'la línea de receta quitada está en la papelera');
  ok((await admin.post(`/api/concesiones/papelera/${lineaRec.id}/restaurar`)).status === 200, 'restaurar línea de receta');
  const rec = (await admin.get('/api/concesiones/meta')).body.recetas.find((x) => x.producto === prod);
  ok(rec.comps.length === 2, 'la receta vuelve a tener 2 insumos', rec);
  ok((await admin.del('/api/concesiones/conteos/999999')).status === 404, 'eliminar algo que no existe: 404');

  // ---------------- 10. Exportaciones ----------------
  console.log('== Exportaciones');
  const sheetNames = (buf) => readWorkbookBuffer(buf).sheets.map((s) => s.name);
  r = await admin.get(`/api/concesiones/export/resumen?desde=2026-10-01&hasta=2026-10-31`);
  ok(r.status === 200 && /spreadsheetml/.test(r.headers.get('content-type')), 'export resumen: .xlsx');
  ok(r.status === 200 && sheetNames(r.body).join('|') === 'Resumen|Detalle por ítem|Diferencias diarias|Evolución diaria|Costos|Recetas', 'export resumen: 6 hojas', r.status === 200 ? sheetNames(r.body) : r.body);
  r = await admin.get(`/api/concesiones/export/diarias?sucursal_id=${sAV}&desde=2026-10-01&hasta=2026-10-31`);
  ok(r.status === 200 && sheetNames(r.body).join('|') === 'Matriz diaria|Detalle diario|Ajustes manuales', 'export diarias: 3 hojas', r.status === 200 ? sheetNames(r.body) : r.body);
  ok((await admin.get('/api/concesiones/export/diarias?desde=2026-10-01&hasta=2026-10-31')).status === 400, 'export diarias sin sucursal: 400');
  r = await admin.get('/api/concesiones/export/costos');
  ok(r.status === 200 && sheetNames(r.body)[0] === 'Costos', 'export planilla de costos');
  const rimp = await admin.post('/api/concesiones/importar', { nombre: 'costos_candy.xlsx', contenido: r.body.toString('base64') });
  ok(rimp.status === 200 && rimp.body.tipo === 'costos', 'la planilla descargada se reconoce como "costos" al subirla', rimp.body);

  // ---------------- 11. Pasar datos de una copia ----------------
  console.log('== Copia del sistema anterior');
  const copia = {
    exportado: '2026-11-30T12:00:00Z',
    catalogo: { 'ZZ1': { d: 'PRODUCTO COPIA', precio: 1500, linea: 'L', grupo: 'G', tipo: 'producto' } },
    conteos: [
      { cine: '002 - Ruta 20', fecha: '2026-11-01', resp: 'x', archivo: 'a.xls', rows: [{ c: 'ZZ1', d: 'PRODUCTO COPIA', conteo: 5, stock: 6, dif: -1 }] },
      { cine: '009 - NO EXISTE', fecha: '2026-11-01', rows: [] },
    ],
    ventas: [{ cine: '002 - Ruta 20', desde: '2026-11-01', hasta: '2026-11-07', rows: [{ c: 'ZZ1', d: 'PRODUCTO COPIA', q: 3, pu: 1500, v: 4500, mg: null }], entradas: { q: 10, v: 1000 }, excluida: false }],
    costos: { 'ZZ1': { unidad: 'u', hist: [{ desde: '2026-10-01', costo: 500 }, { desde: '0202-10-01', costo: 400 }] } },
    recetas: { 'ZZ1': { comps: [], revisada: false } },
    ajustes: [{ cine: '002 - Ruta 20', fecha: '2026-11-01', c: 'ZZ1', d: 'PRODUCTO COPIA', conteo: 5, stock: 6, difReporte: -1, valor: 0, hist: [{ valor: 0, anterior: null, motivo: 'ok', en: '2026-11-02T10:00:00Z' }, { valor: -1, anterior: 0, motivo: 'se revisó de nuevo el depósito', en: '2026-11-03T10:00:00Z' }] }],
    configuracion: { modo: 'sumar', sucursales: [{ cod: '002', nom: 'Ruta 20' }] },
  };
  r = await admin.post('/api/concesiones/restaurar-copia', { nombre: 'copia.json', copia });
  const inf = r.body && r.body.informe;
  ok(r.status === 200 && inf.conteos.pasados === 1 && inf.conteos.sin_sucursal === 1 && inf.ventas.pasados === 1 && inf.ajustes.registros_pasados === 2 && inf.ajustes.motivo_completado === 1 && inf.costos.registros_pasados === 2 && inf.costos.fecha_invalida === 1 && inf.recetas.pasados === 1, 'copia: pasa conteo, ventas, 2 ajustes, 2 costos (1 fecha inválida), receta; informa la sucursal desconocida', inf);
  const mc = (await admin.get('/api/concesiones/meta')).body.costos.filter((x) => x.codigo === 'ZZ1');
  const inval = mc.find((x) => /fecha inválida/.test(x.motivo || ''));
  ok(inval && inval.anulado && inval.vigente_desde === '2020-01-01' && /0202-10-01/.test(inval.motivo), 'costo con fecha inválida: anulado, desde 2020-01-01, motivo con la fecha original', inval);
  ok((await admin.patch(`/api/concesiones/costos/${inval.id}`, { anulado: false })).status === 400, 'no se puede reactivar sin corregir la fecha');
  const ajZ = (await admin.get('/api/concesiones/datos?desde=2026-11-01&hasta=2026-11-01')).body.ajustes.filter((a) => a.codigo === 'ZZ1');
  ok(ajZ.some((a) => a.motivo === '(sistema anterior) ok') && ajZ.some((a) => a.created_at.startsWith('2026-11-03')), 'ajustes: motivo corto completado y fecha original conservada', ajZ);
  r = await admin.post('/api/concesiones/restaurar-copia', { nombre: 'copia.json', copia });
  const inf2 = r.body.informe;
  ok(r.status === 200 && inf2.conteos.pasados === 0 && inf2.ventas.pasados === 0 && inf2.ajustes.registros_pasados === 0 && inf2.costos.registros_pasados === 0 && inf2.recetas.pasados === 0, 'copia corrida dos veces: no duplica nada', inf2);
  r = await admin.post('/api/concesiones/restaurar-copia', { nombre: 'mala.json', copia: [1, 2] });
  ok(r.status === 400, 'copia con formato inválido: 400 y no pasa nada', r.body);

  // ---------------- 12. Auditoría y respaldo ----------------
  console.log('== Auditoría');
  const dbm = require(path.join(REPO, 'src/db'));
  const acts = (await dbm.all("SELECT action, COUNT(*) n FROM audit_log WHERE action LIKE 'conc_%' OR (action = 'data_export' AND target_type LIKE 'conc_%') GROUP BY action")).map((x) => x.action);
  for (const a of ['conc_importar_conteo', 'conc_importar_catalogo', 'conc_importar_costos', 'conc_ventas_guardar', 'conc_costo_agregar', 'conc_ajuste', 'conc_eliminar', 'conc_restaurar', 'conc_restaurar_copia', 'data_export']) ok(acts.includes(a), `auditoría: ${a}`);

  console.log(`\nTOTAL: ${pasa} PASA, ${falla} FALLA`);
  process.exit(falla ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
