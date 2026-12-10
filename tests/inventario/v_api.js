// Pruebas de la API de Inventario y de Anomalías / Pósters de Proyección,
// contra un servidor de prueba (base SQLite nueva, preparada con
// setup-db.js). Uso: BASE=http://localhost:PUERTO node v_api.js
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { login, BASE } = require('./client');
const { alta, asignar } = require('./productos');
const { buildXlsxBuffer } = require(path.join(REPO, 'src/xlsx-writer'));
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const U = require(path.join(REPO, 'public/js/proyeccion-util'));
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const HOY = todayAR();
const dia = (n) => U.sumarDias(HOY, n);
const I = '/api/inventario'; const P = '/api/proyeccion';
async function call(u, method, ruta, data) {
  const res = await fetch(BASE + ruta, { method, headers: { 'Content-Type': 'application/json', Cookie: u.cookie }, body: data ? JSON.stringify(data) : undefined });
  let j = null; try { j = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, body: j };
}
const put = (u, r, d) => call(u, 'PUT', r, d);
async function excel(u, query) {
  const res = await fetch(`${BASE}/api/reports/export?${query}`, { headers: { Cookie: u.cookie } });
  return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

(async () => {
  const adm = await login('t_admin_general'); const dir = await login('t_directora_operaciones');
  const ger = await login('t_gerente_operaciones'); const sup = await login('t_supervisor');
  const inv = await login('t_staff_inventario'); const invR20 = await login('t_inv_r20');
  const staff = await login('t_staff_operaciones'); const proy = await login('t_proyeccionista');
  const gmant = await login('t_gerente_mantenimiento'); const smant = await login('t_staff_mantenimiento');
  const meta = (await adm.get(I + '/meta')).body;
  const suc = (n) => meta.complejos.find((c) => c.name === n);
  const AV = suc('Alto Verde'); const R20 = suc('Ruta 20'); const AG = suc('Alta Gracia');
  const pl = (c, n) => c.planillas.find((p) => p.nombre === n);
  const areas = (await adm.get('/api/areas')).body.filter((a) => !a.is_system);

  // -------------------------------------------------------------------
  titulo('1. Rol "Staff de operaciones e inventario" y permisos');
  const rutas = ['/meta', '/menu', `/inicio?sucursal_id=${AV.id}`, `/planillas/${pl(AV, 'Candy').id}`, '/productos', `/stock?sucursal_id=${AV.id}`, `/desperdicios?sucursal_id=${AV.id}`, `/lotes?sucursal_id=${AV.id}`, `/notas?sucursal_id=${AV.id}`];
  for (const [nombre, u] of [['Staff de Operaciones', staff], ['Proyeccionista', proy], ['Gerente de Mantenimiento', gmant], ['Staff de Mantenimiento', smant]]) {
    const st = []; for (const r of rutas) st.push((await u.get(I + r)).status);
    st.push((await u.post(I + '/productos', { nombre: 'x' })).status, (await u.post(I + '/desperdicios', { sucursal_id: AV.id, producto: 'x', cantidad: 1 })).status, (await put(u, I + `/planillas/${pl(AV, 'Candy').id}/conteo`, { items: [] })).status);
    check(`${nombre}: 403 en las ${st.length} rutas de Inventario probadas`, st.every((s) => s === 403), st.join(','));
  }
  check('sin sesión: 401', (await fetch(BASE + I + '/meta')).status === 401);
  const mInv = (await inv.get(I + '/meta')).body; const mGer = (await ger.get(I + '/meta')).body;
  check('Staff de inventario: ve solo su complejo; Gerente: los suyos; Admin y Directora: los 5', mInv.complejos.length === 1 && mInv.complejos[0].name === 'Alto Verde' && mGer.complejos.length === 2 && meta.complejos.length === 5 && (await dir.get(I + '/meta')).body.puede.global === true && mInv.puede.global === false);
  const st2 = []; for (const r of rutas.slice(2).filter((r) => /sucursal_id/.test(r))) st2.push((await inv.get(I + r.replace(`=${AV.id}`, `=${R20.id}`))).status);
  st2.push((await inv.get(I + `/planillas/${pl(R20, 'Depósito').id}`)).status);
  check('Staff de inventario de Alto Verde: 403 al pedir datos de Ruta 20', st2.every((s) => s === 403), st2.join(','));
  check('el rol nuevo tiene todo lo del Staff de Operaciones: entra a Operaciones y al ranking, y no a Proyección', (await inv.get('/api/ranking')).status === 200 && (await inv.get('/api/tasks?assigned_to_me=1')).status === 200 && (await inv.get(P + '/meta')).status === 403);
  const nuevo = (username, sucs) => ({ username, first_name: 'Iris', last_name: 'Inventario ' + username, birth_date: '1996-06-06', password: 'PruebaSegura2026', role: 'staff_inventario', area_ids: areas.map((a) => a.id), sucursal_ids: sucs });
  check('Admin y Gerente pueden crear usuarios con el rol nuevo; el Gerente no en otra sucursal', (await adm.post('/api/users', nuevo('i_admin', [AV.id]))).status === 200 && (await ger.post('/api/users', nuevo('i_ger', [AV.id]))).status === 200 && (await ger.post('/api/users', nuevo('i_ger_ag', [AG.id]))).status === 403);
  const tarea = await sup.post('/api/tasks', { area_id: areas[0].id, sucursal_id: AV.id, title: 'Recuento de gavetas', assignee_ids: [inv.user.id] });
  check('se le pueden asignar tareas y aparece en el ranking de staff', tarea.status === 200 && (await inv.get('/api/tasks?assigned_to_me=1')).body.some((t) => t.id === tarea.body.id) && JSON.stringify((await adm.get(`/api/ranking?sucursal_id=${AV.id}`)).body).includes(inv.user.name));

  // -------------------------------------------------------------------
  titulo('2. Planillas por complejo');
  const nombres = (c) => c.planillas.map((p) => p.nombre).join(', ');
  check('Alto Verde: Proyección, Gaveta 1 a 4, Cocina y Candy', nombres(AV) === 'Proyección, Gaveta 1, Gaveta 2, Gaveta 3, Gaveta 4, Cocina, Candy', nombres(AV));
  check('Ruta 20: Candy arriba, Candy abajo, Gaveta 1 a 4 y Depósito', nombres(R20) === 'Candy arriba, Candy abajo, Gaveta 1, Gaveta 2, Gaveta 3, Gaveta 4, Depósito', nombres(R20));
  check('Alta Gracia, 60 Cuadras y Salsipuedes: Depósito, Gaveta 1 a 4 y Candy', ['Alta Gracia', '60 Cuadras', 'Salsipuedes'].every((n) => nombres(suc(n)) === 'Depósito, Gaveta 1, Gaveta 2, Gaveta 3, Gaveta 4, Candy'));
  check('todas las Candy son diarias y el resto se mantiene', meta.complejos.every((c) => c.planillas.every((p) => (/^Candy/.test(p.nombre) ? p.tipo === 'diaria' : p.tipo === 'persistente'))));
  check('con 4 gavetas no deja agregar otra (409)', (await inv.post(I + '/planillas', { sucursal_id: AV.id, clase: 'gaveta' })).status === 409);
  const g4 = pl(AV, 'Gaveta 4');
  const des = await inv.patch(I + `/planillas/${g4.id}`, { activa: false });
  const re = await inv.post(I + '/planillas', { sucursal_id: AV.id, clase: 'gaveta' });
  check('se puede desactivar una gaveta y "+ Agregar gaveta" la vuelve a activar (sin crear una quinta)', des.status === 200 && re.status === 200 && re.body.reactivada === true && re.body.id === g4.id && (await inv.get(I + '/meta')).body.complejos[0].planillas.filter((p) => p.clase === 'gaveta' && p.activa).length === 4, re.body);
  const sector = await inv.post(I + '/planillas', { sucursal_id: AV.id, clase: 'sector', nombre: 'Heladera' });
  check('se puede agregar otro sector; con nombre repetido da 409', sector.status === 200 && (await inv.post(I + '/planillas', { sucursal_id: AV.id, clase: 'sector', nombre: 'heladera' })).status === 409);

  // -------------------------------------------------------------------
  titulo('3. Productos: entran con "Importar Excel" y se asignan a las planillas');
  const candy = pl(AV, 'Candy'); const gav2 = pl(AV, 'Gaveta 2'); const proyP = pl(AV, 'Proyección'); const gav1 = pl(AV, 'Gaveta 1');
  const mk = async (nombre, categoria, planillas, extra = {}) => (await alta(sup, inv, { nombre, categoria, planilla_ids: planillas, ...extra })).body;
  const tapas = await mk('Tapas 32 oz', 'Descartables', [candy.id, gav2.id, proyP.id]);
  const vasos = await mk('Vasos 21 oz', 'Descartables', [candy.id, gav2.id, proyP.id]);
  const mogul = await mk('Mogul 100 gr', 'Golosinas', [candy.id, gav2.id]);
  const agua = await mk('Agua mineral PET 500', 'Bebidas', [candy.id], { minimo: 100 });
  check('el producto entra por el Excel y se asigna a las planillas elegidas', tapas.creado === true && tapas.sumadas === 3 && agua.sumadas === 1, tapas);
  const dup = await inv.post(I + '/productos', { nombre: '  TAPAS 32 OZ ', categoria: 'Otros', planilla_ids: [gav1.id] });
  check('ya no se crean productos a mano: POST /productos responde 410', dup.status === 410, dup.status);
  const usar = await asignar(inv, gav1.id, tapas.id); const usar2 = await asignar(inv, gav2.id, tapas.id);
  check('un producto que ya existe se asigna a otra planilla sin duplicarlo', usar.status === 200 && usar.body.agregados === 1 && usar2.body.agregados === 0 && (await inv.get(I + '/productos?q=tapas')).body.items.length === 1, usar.body);
  check('no se puede asignar a una planilla de otro complejo (403); el Staff de inventario no importa productos (403)', (await asignar(inv, pl(R20, 'Depósito').id, tapas.id)).status === 403 && (await inv.post(I + '/productos/importar', { sucursal_id: AV.id, filas: [{ codigo: 'Z1', descripcion: 'Otro' }], confirmar: true })).status === 403);
  check('el buscador de productos ignora tildes y mayúsculas', (await inv.get(I + '/productos?q=MINERÁL')).body.items.length === 1);

  // -------------------------------------------------------------------
  titulo('4. Planilla diaria (Candy)');
  let c0 = (await inv.get(I + `/planillas/${candy.id}`)).body;
  check('arranca en 0 (sin conteo de hoy), editable, con sus 4 productos agrupables por categoría', c0.conteo === null && c0.editable && c0.items.length === 4 && c0.items.every((i) => i.cantidad === null) && new Set(c0.items.map((i) => i.categoria)).size === 3, c0.items);
  // Un conteo de ayer para la pista "Ayer: X" (se carga directo en la base de prueba).
  // Con la capa src/db, así la misma prueba corre en SQLite y en Postgres.
  const db = require(path.join(REPO, 'src/db'));
  const ins = await db.run('INSERT INTO inv_conteos (planilla_id, sucursal_id, fecha, guardado_por, guardado_en) VALUES (?, ?, ?, ?, ?)', [candy.id, AV.id, dia(-1), sup.user.id, new Date(Date.now() - 86400000).toISOString()]);
  for (const [pid, c] of [[tapas.id, 75], [vasos.id, 280], [mogul.id, 30], [agua.id, 48]]) await db.run('INSERT INTO inv_conteo_items (conteo_id, producto_id, cantidad) VALUES (?, ?, ?)', [ins.lastInsertRowid, pid, c]);
  c0 = (await inv.get(I + `/planillas/${candy.id}`)).body;
  check('cada fila muestra la pista del conteo anterior ("Ayer: 75")', c0.anterior.es_ayer === true && c0.items.find((i) => i.producto_id === tapas.id).anterior === 75 && c0.items.find((i) => i.producto_id === tapas.id).cantidad === null);
  const g1 = await put(inv, I + `/planillas/${candy.id}/conteo`, { items: [{ producto_id: tapas.id, cantidad: 61 }, { producto_id: vasos.id, cantidad: '254' }, { producto_id: mogul.id, cantidad: 24 }] });
  let c1 = (await inv.get(I + `/planillas/${candy.id}`)).body;
  check('"Guardar conteo de hoy": queda como foto del día, con quién y a qué hora', g1.status === 200 && g1.body.corregido === false && c1.conteo.fecha === HOY && c1.conteo.guardado_por === inv.user.name && !!c1.conteo.guardado_en && c1.items.find((i) => i.producto_id === tapas.id).cantidad === 61 && c1.items.find((i) => i.producto_id === agua.id).cantidad === 0);
  const g2 = await put(inv, I + `/planillas/${candy.id}/conteo`, { items: [{ producto_id: tapas.id, cantidad: 60 }, { producto_id: vasos.id, cantidad: 254 }, { producto_id: mogul.id, cantidad: 24 }] });
  c1 = (await inv.get(I + `/planillas/${candy.id}`)).body;
  check('si ya se guardó hoy se puede corregir: no crea otro conteo y queda quién corrigió', g2.body.corregido === true && g2.body.cambios === 1 && c1.items.find((i) => i.producto_id === tapas.id).cantidad === 60 && c1.conteo.corregido_por === inv.user.name && c1.fechas.length === 2, [g2.body, c1.fechas]);
  const ayer = (await inv.get(I + `/planillas/${candy.id}?fecha=${dia(-1)}`)).body;
  check('"Ver planilla del día": la de ayer se ve en solo lectura, con quién la guardó', ayer.editable === false && ayer.conteo.guardado_por === sup.user.name && ayer.items.find((i) => i.producto_id === tapas.id).cantidad === 75 && ayer.fecha === dia(-1));
  check('no se puede guardar ni corregir el conteo de otro día (400)', (await put(inv, I + `/planillas/${candy.id}/conteo`, { fecha: dia(-1), items: [{ producto_id: tapas.id, cantidad: 1 }] })).status === 400);
  check('cantidad inválida o producto ajeno a la planilla: 400', (await put(inv, I + `/planillas/${candy.id}/conteo`, { items: [{ producto_id: tapas.id, cantidad: 'muchas' }] })).status === 400 && (await put(inv, I + `/planillas/${candy.id}/conteo`, { items: [{ producto_id: 99999, cantidad: 1 }] })).status === 400 && (await put(inv, I + `/planillas/${candy.id}/conteo`, { items: [{ producto_id: tapas.id, cantidad: -3 }] })).status === 400);
  const manana = (await inv.get(I + `/planillas/${candy.id}?fecha=${dia(-2)}`)).body;
  check('un día sin conteo no muestra cantidades', manana.conteo === null && manana.editable === false);
  check('una planilla diaria no se guarda como persistente (400)', (await put(inv, I + `/planillas/${candy.id}/items`, { cambios: [] })).status === 400);

  // -------------------------------------------------------------------
  titulo('5. Planilla persistente (Gaveta 2)');
  const s1 = await put(inv, I + `/planillas/${gav2.id}/items`, { cambios: [{ producto_id: tapas.id, cantidad: 244 }, { producto_id: vasos.id, cantidad: '660' }, { producto_id: mogul.id, cantidad: 36 }] });
  const s2 = await put(sup, I + `/planillas/${gav2.id}/items`, { cambios: [{ producto_id: tapas.id, cantidad: 242, motivo: 'se sacaron para candy' }, { producto_id: vasos.id, cantidad: 660 }] });
  let gv = (await inv.get(I + `/planillas/${gav2.id}`)).body;
  check('al guardar, los valores quedan (se ven iguales en la consulta siguiente)', s1.status === 200 && s1.body.cambios === 3 && gv.items.find((i) => i.producto_id === tapas.id).cantidad === 242 && gv.items.find((i) => i.producto_id === vasos.id).cantidad === 660);
  const h = gv.cambios[0];
  check('solo se registra lo que cambió: quién, cuándo, producto, antes → después y el motivo', s2.body.cambios === 1 && h.tipo === 'edicion' && h.producto === 'Tapas 32 oz' && h.antes === 244 && h.despues === 242 && h.por === sup.user.name && h.motivo === 'se sacaron para candy' && h.fecha === HOY, h);
  check('el historial incluye el alta de cada producto', gv.cambios.some((c) => c.tipo === 'alta' && c.producto === 'Mogul 100 gr'));
  check('deshacer: solo quien hizo el último cambio, hoy', (await inv.post(I + `/planillas/${gav2.id}/deshacer`, {})).status === 409 && (await sup.post(I + `/planillas/${gav2.id}/deshacer`, {})).status === 200 && (await inv.get(I + `/planillas/${gav2.id}`)).body.items.find((i) => i.producto_id === tapas.id).cantidad === 244);
  await put(inv, I + `/planillas/${proyP.id}/items`, { cambios: [{ producto_id: tapas.id, cantidad: 500 }, { producto_id: vasos.id, cantidad: '51.480' }] });
  check('"51.480" se guarda como 51480 (formato argentino)', (await inv.get(I + `/planillas/${proyP.id}`)).body.items.find((i) => i.producto_id === vasos.id).cantidad === 51480);
  check('una planilla persistente no acepta "guardar conteo" (400)', (await put(inv, I + `/planillas/${gav2.id}/conteo`, { items: [] })).status === 400);
  const quita = await call(inv, 'DELETE', I + `/planillas/${gav1.id}/productos/${tapas.id}`);
  check('quitar un producto de una planilla queda en el historial', quita.status === 200 && (await inv.get(I + `/planillas/${gav1.id}`)).body.cambios.some((c) => c.tipo === 'baja'));

  // -------------------------------------------------------------------
  titulo('6. Importar desde Excel');
  const xlsx = buildXlsxBuffer([{ name: 'Insumos', rows: [['Código', 'Producto', 'Categoría', 'Cantidad', 'Vencimiento'], ['A-1', 'Tapas 32 oz', 'Descartables', 10, ''], ['A-2', 'Pop hexagonal', 'Descartables', '2.750', ''], ['A-3', 'Block 38 gr', 'Golosinas', 40, dia(40).split('-').reverse().join('/')], ['', '', '', 5, ''], ['A-5', 'Rocklets x20 gr', 'Golosinas', 'muchos', ''], ['A-6', 'tapas 32 oz', '', 3, '']] }]).toString('base64');
  const leido = await inv.post(I + '/importar/leer', { nombre: 'insumos.xlsx', data: xlsx });
  check('paso 1: el Excel se lee y devuelve sus filas (el archivo no se guarda)', leido.status === 200 && leido.body.filas.length === 7 && leido.body.filas[0].join('|') === 'Código|Producto|Categoría|Cantidad|Vencimiento', leido.body.filas && leido.body.filas[0]);
  check('un archivo que no es Excel: 400', (await inv.post(I + '/importar/leer', { data: Buffer.from('hola').toString('base64') })).status === 400);
  const filasImp = leido.body.filas.slice(1).map((r) => ({ codigo: r[0], producto: r[1], categoria: r[2], cantidad: r[3], vencimiento: r[4] }));
  // El Excel de una planilla carga cantidades: los productos tienen que estar en el catálogo.
  await alta(sup, inv, { nombre: 'Pop hexagonal', categoria: 'Descartables' }); await alta(sup, inv, { nombre: 'Block 38 gr', categoria: 'Golosinas' });
  const prev = await inv.post(I + '/importar', { sucursal_id: AV.id, planilla_id: gav2.id, modo: 'sumar', filas: filasImp });
  const est = prev.body.filas.map((f) => f.estado).join(',');
  check('paso 3, vista previa: actualiza, nueva, nueva, error, error, error (repetida); sin guardar nada', prev.status === 200 && prev.body.vistaPrevia && est === 'actualiza,nueva,nueva,error,error,error' && prev.body.resumen.nuevas === 2 && prev.body.resumen.actualizan === 1 && prev.body.resumen.errores === 3 && !(await inv.get(I + `/planillas/${gav2.id}`)).body.items.some((i) => i.nombre === 'Pop hexagonal'), [est, prev.body.resumen]);
  check('la vista previa muestra el cambio ("244 → 254") al sumar', /244 → 254/.test(prev.body.filas[0].detalle) && /Falta el nombre/.test(prev.body.filas[3].detalle) && /no es un número/.test(prev.body.filas[4].detalle) && /repetido/i.test(prev.body.filas[5].detalle), prev.body.filas.map((f) => f.detalle));
  const conf = await inv.post(I + '/importar', { sucursal_id: AV.id, planilla_id: gav2.id, modo: 'sumar', filas: filasImp, confirmar: true });
  gv = (await inv.get(I + `/planillas/${gav2.id}`)).body;
  const cant = (n) => (gv.items.find((i) => i.nombre === n) || {}).cantidad;
  check('paso 4, "Sumar a las actuales": 244 + 10 = 254; los nuevos entran con su cantidad', conf.status === 200 && cant('Tapas 32 oz') === 254 && cant('Pop hexagonal') === 2750 && cant('Block 38 gr') === 40, [cant('Tapas 32 oz'), cant('Pop hexagonal'), cant('Block 38 gr')]);
  check('queda en el historial como "Importación" y crea el lote con el vencimiento', gv.cambios.filter((c) => c.tipo === 'importacion').length === 3 && conf.body.lotes === 1 && (await inv.get(I + `/lotes?sucursal_id=${AV.id}`)).body.lotes.some((l) => l.producto === 'Block 38 gr' && l.fecha_venc === dia(40)));
  const rep = await inv.post(I + '/importar', { sucursal_id: AV.id, planilla_id: gav2.id, modo: 'reemplazar', filas: [{ producto: 'Tapas 32 oz', cantidad: 244 }], confirmar: true });
  check('"Reemplazar cantidades": queda exactamente lo del archivo', rep.status === 200 && (await inv.get(I + `/planillas/${gav2.id}`)).body.items.find((i) => i.nombre === 'Tapas 32 oz').cantidad === 244);
  const impCandy = await inv.post(I + '/importar', { sucursal_id: AV.id, planilla_id: candy.id, filas: [{ producto: 'Pop hexagonal', cantidad: 99 }], confirmar: true });
  check('en una planilla diaria la importación suma el producto, sin tocar el conteo', impCandy.status === 200 && (await inv.get(I + `/planillas/${candy.id}`)).body.items.find((i) => i.nombre === 'Pop hexagonal').cantidad === null && (await inv.get(I + `/planillas/${candy.id}`)).body.items.find((i) => i.nombre === 'Tapas 32 oz').cantidad === 60);
  check('sin filas válidas no importa (400); a una planilla de otro complejo, 403', (await inv.post(I + '/importar', { sucursal_id: AV.id, planilla_id: gav2.id, filas: [{ producto: '', cantidad: 1 }], confirmar: true })).status === 400 && (await inv.post(I + '/importar', { sucursal_id: AV.id, planilla_id: pl(R20, 'Depósito').id, filas: [{ producto: 'x' }] })).status === 403);

  // -------------------------------------------------------------------
  titulo('7. Stock general');
  const stock = (await inv.get(I + `/stock?sucursal_id=${AV.id}`)).body;
  const fila = (n) => stock.filas.find((f) => f.nombre === n);
  const col = (n) => stock.columnas.find((c) => c.nombre === n).id;
  check('una columna por planilla activa del complejo', stock.columnas.map((c) => c.nombre).join(', ') === 'Proyección, Gaveta 1, Gaveta 2, Gaveta 3, Gaveta 4, Cocina, Candy, Heladera', stock.columnas.map((c) => c.nombre));
  check('Tapas 32 oz: Proyección 500 + Gaveta 2 244 + Candy 60 (último conteo) = 804', fila('Tapas 32 oz').por[col('Proyección')] === 500 && fila('Tapas 32 oz').por[col('Gaveta 2')] === 244 && fila('Tapas 32 oz').por[col('Candy')] === 60 && fila('Tapas 32 oz').total === 804, fila('Tapas 32 oz'));
  check('Vasos 21 oz: 51.480 + 660 + 254 = 52.394', fila('Vasos 21 oz').total === 52394);
  check('"stock bajo" cuando el total queda por debajo del mínimo del producto', fila('Agua mineral PET 500').bajo === true && fila('Agua mineral PET 500').minimo === 100 && fila('Tapas 32 oz').bajo === false);
  check('mini gráfico: los conteos de Candy de los últimos días (ayer 75, hoy 60)', JSON.stringify(fila('Tapas 32 oz').spark.map((s) => s.v)) === '[75,60]', fila('Tapas 32 oz').spark);
  const todos = (await adm.get(I + '/stock?sucursal_id=all')).body;
  check('Admin, "Todos los complejos": una columna por complejo con el total consolidado', todos.todos === true && todos.columnas.length === 5 && todos.filas.find((f) => f.nombre === 'Tapas 32 oz').total === 804);
  check('el Gerente no puede pedir "todos los complejos" (403)', (await ger.get(I + '/stock?sucursal_id=all')).status === 403);

  // -------------------------------------------------------------------
  titulo('8. Desperdicios');
  const d1 = await inv.post(I + '/desperdicios', { sucursal_id: AV.id, producto: 'tapas 32 oz', cantidad: 3, motivo: 'Se cayó', en_planilla_fisica: true });
  const d2 = await inv.post(I + '/desperdicios', { sucursal_id: AV.id, producto: 'Combo chico', cantidad: 2, categoria: 'Combos', motivo: 'Se quemó', clasificacion: 'insumo_contenido' });
  const d3 = await sup.post(I + '/desperdicios', { sucursal_id: AV.id, producto: 'Pop dulce', cantidad: '2,86', unidad: 'kg', categoria: 'Comida', motivo: 'Mal estado', fecha: dia(-1) });
  let desp = (await inv.get(I + `/desperdicios?sucursal_id=${AV.id}`)).body;
  const reg = (n) => desp.items.find((i) => i.producto_texto === n);
  check('se carga con producto (del catálogo o texto libre), cantidad, categoría, motivo y el check de planilla física', d1.status === 200 && d2.status === 200 && d3.status === 200 && reg('Tapas 32 oz').producto_id === tapas.id && reg('Tapas 32 oz').categoria === 'Descartables' && reg('Combo chico').producto_id === null && reg('Tapas 32 oz').en_planilla_fisica === true && reg('Combo chico').en_planilla_fisica === false, desp.items);
  check('guarda quién lo cargó y la hora; "2,86 kg" queda como 2,86', reg('Combo chico').por === inv.user.name && /^\d\d:\d\d$/.test(reg('Combo chico').hora) && reg('Pop dulce').cantidad === 2.86 && reg('Pop dulce').unidad === 'kg' && reg('Pop dulce').fecha === dia(-1));
  check('totales por categoría y por motivo', desp.totales.registros === 3 && desp.totales.por_categoria.Combos === 1 && desp.totales.por_motivo['Se cayó'] === 1, desp.totales);
  const f = async (q) => (await inv.get(I + `/desperdicios?sucursal_id=${AV.id}&${q}`)).body.items.length;
  check('filtros: rango de fechas, categoría, quién cargó y en planilla sí/no', (await f(`from=${HOY}&to=${HOY}`)) === 2 && (await f('categoria=Comida')) === 1 && (await f(`usuario=${sup.user.id}`)) === 1 && (await f('en_planilla=1')) === 1 && (await f('en_planilla=0')) === 2);
  const stock2 = (await inv.get(I + `/stock?sucursal_id=${AV.id}`)).body;
  check('el desperdicio de hoy se ve en Stock y NO se resta (Tapas sigue en 804)', stock2.desperdicio_hoy.length === 2 && stock2.filas.find((x) => x.nombre === 'Tapas 32 oz').total === 804, stock2.desperdicio_hoy);
  check('marcar "ya está en la planilla física"', (await inv.patch(I + `/desperdicios/${d2.body.id}`, { en_planilla_fisica: true })).status === 200 && (await f('en_planilla=0')) === 1);
  check('validaciones: sin producto, cantidad 0 o fecha futura (400)', (await inv.post(I + '/desperdicios', { sucursal_id: AV.id, producto: '', cantidad: 1 })).status === 400 && (await inv.post(I + '/desperdicios', { sucursal_id: AV.id, producto: 'x', cantidad: 0 })).status === 400 && (await inv.post(I + '/desperdicios', { sucursal_id: AV.id, producto: 'x', cantidad: 1, fecha: dia(1) })).status === 400);
  check('borrar: el staff solo lo suyo de hoy; lo de otro lo borra un supervisor', (await call(inv, 'DELETE', I + `/desperdicios/${d3.body.id}`)).status === 403 && (await call(sup, 'DELETE', I + `/desperdicios/${d3.body.id}`)).status === 200 && (await call(inv, 'DELETE', I + `/desperdicios/${d1.body.id}`)).status === 200);

  // -------------------------------------------------------------------
  titulo('9. Vencimientos');
  const lote = async (prod, n, cant) => (await inv.post(I + '/lotes', { sucursal_id: AV.id, producto_id: prod, fecha_venc: dia(n), cantidad: cant })).body.id;
  const l15 = await lote(mogul.id, 15, 24); const l16 = await lote(mogul.id, 16, 60); const l30 = await lote(agua.id, 30, 48); const l31 = await lote(agua.id, 31, 48); const l0 = await lote(tapas.id, 0, 5); const lv = await lote(vasos.id, -3, 12);
  let lotes = (await inv.get(I + `/lotes?sucursal_id=${AV.id}`)).body;
  const L = (id) => lotes.lotes.find((x) => x.id === id);
  check('15 días o menos: Crítico; 16 a 30: Atención; 31 a 60: Próximo (Fase 3)', L(l15).estado === 'critico' && L(l0).estado === 'critico' && L(l16).estado === 'atencion' && L(l30).estado === 'atencion' && L(l31).estado === 'proximo', [L(l15).estado, L(l16).estado, L(l30).estado, L(l31).estado]);
  check('ya vencido: estado "vencido"', L(lv).estado === 'vencido' && L(lv).dias === -3);
  check('un producto puede tener varios lotes, ordenados por fecha', lotes.lotes.filter((x) => x.producto === 'Mogul 100 gr').length === 2 && lotes.lotes.map((x) => x.fecha_venc).join() === [...lotes.lotes.map((x) => x.fecha_venc)].sort().join());
  check('KPIs: críticos, atención, próximos y sin apuro', lotes.kpis.criticos === 2 && lotes.kpis.vencidos === 1 && lotes.kpis.atencion === 2 && lotes.kpis.proximos === 2 && lotes.kpis.ok === 0, lotes.kpis);
  check('no se puede pasar a desperdicio un lote que todavía no venció (409)', (await inv.post(I + `/lotes/${l15}/desperdicio`, {})).status === 409);
  const pasa = await inv.post(I + `/lotes/${lv}/desperdicio`, {});
  desp = (await inv.get(I + `/desperdicios?sucursal_id=${AV.id}`)).body;
  lotes = (await inv.get(I + `/lotes?sucursal_id=${AV.id}`)).body;
  check('"Pasar a desperdicio": crea el registro con motivo Vencido y cierra el lote', pasa.status === 200 && desp.items.some((i) => i.id === pasa.body.desperdicio_id && i.motivo === 'Vencido' && i.cantidad === 12 && i.producto_texto === 'Vasos 21 oz') && !lotes.lotes.some((x) => x.id === lv) && lotes.pasados_a_desperdicio.length === 1 && (await inv.post(I + `/lotes/${lv}/desperdicio`, {})).status === 409);
  check('el globito del menú cuenta los críticos y vencidos del complejo', (await inv.get(I + '/menu')).body.criticos === 2 && (await invR20.get(I + '/menu')).body.criticos === 0);
  // El aviso de "Próximo" (Fase 3) es aparte: uno por lote, se prueba en tests/novedades.
  const notifs = async (u) => ((await u.get('/api/notifications')).body || []).filter((n) => n.category === 'inventario' && !/en los próximos \d+ días/.test(n.title));
  await inv.get(I + `/inicio?sucursal_id=${AV.id}`); await inv.get(I + `/inicio?sucursal_id=${AV.id}`); await sup.get(I + `/inicio?sucursal_id=${AV.id}`);
  const nInv = await notifs(inv);
  check('notificación diaria de vencimientos: una sola por día, a los roles con acceso del complejo', nInv.length === 1 && /Vencimientos/.test(nInv[0].title) && nInv[0].link_url === `/inventario.html?vista=vencimientos&complejo=${AV.id}` && (await notifs(sup)).length === 1 && (await notifs(ger)).length === 1, nInv.map((n) => n.title));
  check('no le llega al Staff de Operaciones, al Proyeccionista ni a otro complejo', (await notifs(staff)).length === 0 && (await notifs(proy)).length === 0 && (await notifs(invR20)).length === 0);
  check('"ya no queda": el lote se cierra sin pasar a desperdicio', (await inv.patch(I + `/lotes/${l0}`, { agotado: true })).status === 200 && !(await inv.get(I + `/lotes?sucursal_id=${AV.id}`)).body.lotes.some((x) => x.id === l0));

  // -------------------------------------------------------------------
  titulo('10. Notas del equipo');
  let notas = (await inv.get(I + `/notas?sucursal_id=${AV.id}`)).body;
  check('carpetas iniciales: Faltantes, Pedidos y Recuentos', notas.carpetas.map((c) => c.nombre).join(', ') === 'Faltantes, Pedidos, Recuentos');
  const cFalt = notas.carpetas.find((c) => c.nombre === 'Faltantes').id;
  const n1 = await inv.post(I + '/notas', { sucursal_id: AV.id, titulo: 'Quedan pocas tapas 32 oz en candy', texto: 'En candy quedan 61. Hay 244 en gaveta 2.', carpeta_id: cFalt, color: 'rojo', adjunto: PNG, adjunto_nombre: 'remito.png' });
  const n2 = await sup.post(I + '/notas', { sucursal_id: AV.id, titulo: 'Recuento del lunes', texto: 'El lunes hacemos recuento completo.', fijada: true });
  notas = (await inv.get(I + `/notas?sucursal_id=${AV.id}`)).body;
  check('nota con título, texto, autor, fecha, color y adjunto; la fijada va primero', n1.status === 200 && notas.notas[0].titulo === 'Recuento del lunes' && notas.notas[0].fijada && notas.notas[1].autor === inv.user.name && notas.notas[1].color === 'rojo' && notas.notas[1].adjunto === true && !!notas.notas[1].created_at, notas.notas);
  check('la ven todos los que tienen acceso; el adjunto se pide aparte (no viaja en el listado)', (await sup.get(I + `/notas?sucursal_id=${AV.id}`)).body.notas.length === 2 && !JSON.stringify(notas).includes('base64') && (await sup.get(I + `/notas/${n1.body.id}/adjunto`)).body.adjunto === PNG);
  check('buscador y filtro por carpeta y por fijadas', (await inv.get(I + `/notas?sucursal_id=${AV.id}&q=RECUENTO`)).body.notas.length === 1 && (await inv.get(I + `/notas?sucursal_id=${AV.id}&carpeta=${cFalt}`)).body.notas.length === 1 && (await inv.get(I + `/notas?sucursal_id=${AV.id}&carpeta=fijadas`)).body.notas.length === 1 && notas.carpetas.find((c) => c.id === cFalt).cantidad === 1);
  check('editar o borrar: el autor y de supervisor para arriba; otro staff no', (await inv.patch(I + `/notas/${n2.body.id}`, { titulo: 'x' })).status === 403 && (await sup.patch(I + `/notas/${n1.body.id}`, { fijada: true })).status === 200 && (await inv.patch(I + `/notas/${n1.body.id}`, { texto: 'Ya las pasé.' })).status === 200 && notas.notas.find((n) => n.id === n2.body.id).puede_editar === false);
  const carp = await inv.post(I + '/carpetas', { sucursal_id: AV.id, nombre: 'Proveedores' });
  check('crear y renombrar carpetas; repetida da 409', carp.status === 200 && (await inv.post(I + '/carpetas', { sucursal_id: AV.id, nombre: 'proveedores' })).status === 409 && (await inv.patch(I + `/carpetas/${carp.body.id}`, { nombre: 'Proveedores y pedidos' })).status === 200);
  check('adjunto que no es imagen: 400; nota sin título: 400; otro complejo no la ve (403)', (await inv.post(I + '/notas', { sucursal_id: AV.id, titulo: 'x', adjunto: 'data:text/html;base64,PGI+' })).status === 400 && (await inv.post(I + '/notas', { sucursal_id: AV.id, titulo: '' })).status === 400 && (await invR20.get(I + `/notas/${n1.body.id}/adjunto`)).status === 403);
  check('el autor puede borrar su nota', (await call(inv, 'DELETE', I + `/notas/${n1.body.id}`)).status === 200);

  // -------------------------------------------------------------------
  titulo('11. Inicio de Inventario');
  const ini = (await inv.get(I + `/inicio?sucursal_id=${AV.id}`)).body;
  const tj = (n) => ini.planillas.find((p) => p.nombre === n);
  check('KPIs: Candy de hoy, productos en stock, desperdicio de hoy y vencimientos críticos', ini.kpis.candy.guardadas === 1 && ini.kpis.candy.total === 1 && ini.kpis.productos.total === 5 && ini.kpis.desperdicio.registros === 2 && ini.kpis.vencimientos.criticos === 1 && ini.kpis.desperdicio.serie.length === 7, ini.kpis);
  check('tarjeta de Candy: guardada hoy, con quién; persistentes: última edición', tj('Candy').al_dia === true && tj('Candy').ultimo.fecha === HOY && tj('Candy').ultimo.por === inv.user.name && !!tj('Gaveta 2').ultimo && tj('Gaveta 3').ultimo === null);
  const iniR = (await invR20.get(I + `/inicio?sucursal_id=${R20.id}`)).body;
  check('Ruta 20: sus dos Candy figuran pendientes de hoy', iniR.kpis.candy.total === 2 && iniR.kpis.candy.guardadas === 0 && iniR.planillas.filter((p) => p.tipo === 'diaria' && !p.al_dia).length === 2);

  // -------------------------------------------------------------------
  titulo('12. Proyección: anomalías por sala');
  const pm = (await proy.get(P + '/meta')).body.complejos[0];
  const sala4 = pm.salas.find((s) => s.numero === 4); const sala2 = pm.salas.find((s) => s.numero === 2);
  const a1 = await proy.post(P + '/anomalias', { sucursal_id: AV.id, sala_id: sala4.id, fecha: HOY, hora: '21:35', que_paso: 'La función de las 21:30 arrancó sin sonido.', como_se_soluciono: 'Se reinició el procesador.' });
  const a2 = await proy.post(P + '/anomalias', { sucursal_id: AV.id, sala_id: sala4.id, fecha: dia(-5), hora: '16:10', que_paso: 'Ruido fuerte del ventilador al encender.', como_se_soluciono: 'Se apagó y se volvió a prender.', persistente: true });
  const a3 = await sup.post(P + '/anomalias', { sucursal_id: AV.id, sala_id: sala4.id, fecha: dia(-1), que_paso: 'Otra vez el ruido del ventilador.', persistente_de: a2.body.id });
  const a4 = await proy.post(P + '/anomalias', { sucursal_id: AV.id, sala_id: sala2.id, fecha: dia(-2), que_paso: 'Audio canal derecho bajo.', persistente: true });
  let an = (await proy.get(P + `/anomalias?sucursal_id=${AV.id}`)).body;
  check('pestañas por sala: 7 en Alto Verde, con la cantidad de persistentes abiertas', a1.status === 200 && an.salas.length === 7 && an.salas.find((s) => s.numero === 4).abiertas === 1 && an.salas.find((s) => s.numero === 4).registros === 3 && an.salas.find((s) => s.numero === 2).abiertas === 1, an.salas);
  check('cine chico: 2 pestañas', (await adm.get(P + `/anomalias?sucursal_id=${AG.id}`)).body.salas.length === 2);
  const r1 = an.registros.find((r) => r.id === a1.body.id);
  check('guarda fecha, hora, qué pasó, cómo se solucionó y quién lo anotó (el usuario logueado)', r1.hora === '21:35' && r1.anotado_por === proy.user.name && r1.persistente === false && /procesador/.test(r1.como_se_soluciono));
  check('las persistentes van en un panel aparte, una por problema, con las veces que ocurrió', an.persistentes.length === 2 && an.persistentes.find((p) => p.id === a2.body.id).veces === 2 && an.persistentes.find((p) => p.id === a2.body.id).estado === 'abierta', an.persistentes);
  check('se puede marcar "esperando al técnico"', (await proy.patch(P + `/anomalias/${a2.body.id}`, { estado: 'esperando_tecnico' })).status === 200);
  check('"Resuelta por el técnico" guarda el comentario (opcional desde la Fase 3), la fecha y quién la cerró', (await proy.patch(P + `/anomalias/${a4.body.id}`, { estado: 'resuelta', resuelta_comentario: 'El técnico cambió el cable.' })).status === 200);
  an = (await proy.get(P + `/anomalias?sucursal_id=${AV.id}`)).body;
  const res4 = an.persistentes.find((p) => p.id === a4.body.id);
  check('la resuelta queda cerrada, con comentario y fecha, y deja de contar como abierta', res4.estado === 'resuelta' && res4.resuelta_fecha === HOY && res4.resolvio === proy.user.name && an.salas.find((s) => s.numero === 2).abiertas === 0);
  check('borrar: Proyeccionista y Supervisor no (403); Gerente sí', (await call(proy, 'DELETE', P + `/anomalias/${a1.body.id}`)).status === 403 && (await call(sup, 'DELETE', P + `/anomalias/${a1.body.id}`)).status === 403 && (await call(ger, 'DELETE', P + `/anomalias/${a3.body.id}`)).status === 200);
  check('Staff de Operaciones y Staff de inventario no ven Anomalías (403); sala de otro complejo, 400', (await staff.get(P + `/anomalias?sucursal_id=${AV.id}`)).status === 403 && (await inv.get(P + `/anomalias?sucursal_id=${AV.id}`)).status === 403 && (await proy.post(P + '/anomalias', { sucursal_id: AV.id, sala_id: 99999, que_paso: 'x' })).status === 400);

  // -------------------------------------------------------------------
  titulo('13. Proyección: pósters y banners');
  const po = async (u, d) => u.post(P + '/posters', { sucursal_id: AV.id, ...d });
  const p1 = await po(proy, { pelicula: 'El diablo viste a la moda 2', tipo: 'banner', cantidad: '2x5', categoria: 'Comedia', fecha_estreno: dia(20) });
  await po(proy, { pelicula: 'Mario Galaxy', tipo: 'poster', cantidad: 4, categoria: 'Infantil', fecha_estreno: dia(5), estado: 'destacado' });
  await po(sup, { pelicula: 'Scream 7', tipo: 'poster', cantidad: 4, categoria: 'Terror', fecha_estreno: dia(-3) });
  await po(sup, { pelicula: 'Toy Story 5', tipo: 'poster', categoria: 'Infantil', fecha_estreno: dia(-60), estado: 'cerrado' });
  await po(proy, { pelicula: 'Sin fecha todavía', tipo: 'poster', cantidad: 1 });
  let ps = (await proy.get(P + `/posters?sucursal_id=${AV.id}`)).body;
  check('pestañas: Próximos 3 (incluye sin fecha), En cartel 1, Pasados 1', p1.status === 200 && ps.cuentas.proximos === 3 && ps.cuentas.cartel === 1 && ps.cuentas.pasados === 1, ps.cuentas);
  const pp = (n) => ps.items.find((i) => i.pelicula === n);
  check('guarda tipo, cantidad ("2x5"), fecha de ingreso (hoy por defecto) y estado', pp('El diablo viste a la moda 2').tipo === 'banner' && pp('El diablo viste a la moda 2').cantidad === '2x5' && pp('El diablo viste a la moda 2').fecha_ingreso === HOY && pp('Toy Story 5').estado === 'cerrado' && pp('Mario Galaxy').estado === 'destacado');
  const fp = async (q) => (await proy.get(P + `/posters?sucursal_id=${AV.id}&${q}`)).body.items.length;
  check('filtros: sección, Póster/Banner, categoría y buscador', (await fp('etapa=proximos')) === 3 && (await fp('tipo=banner')) === 1 && (await fp('categoria=Infantil')) === 2 && (await fp('q=MARIO')) === 1 && (await fp('etapa=pasados')) === 1);
  check('la sección se puede fijar a mano (pasar a "Pasados")', (await proy.patch(P + `/posters/${pp('Scream 7').id}`, { etapa: 'pasados' })).status === 200 && (await fp('etapa=pasados')) === 2);
  const filasP = [{ pelicula: 'Hamnet', tipo: 'Póster', cantidad: 2, categoria: 'Drama', fecha_estreno: '15/01/2027' }, { pelicula: 'mario galaxy', tipo: 'poster', cantidad: 3 }, { pelicula: '', tipo: 'poster' }, { pelicula: 'Primate', tipo: 'Banner', cantidad: '2x5', fecha_estreno: 'pronto' }];
  const pv = await proy.post(P + '/posters/importar', { sucursal_id: AV.id, modo: 'sumar', filas: filasP });
  check('importar desde Excel, vista previa: nueva, actualiza (4 → 7), error, error', pv.status === 200 && pv.body.vistaPrevia && pv.body.filas.map((x) => x.estado).join(',') === 'nueva,actualiza,error,error' && /4 → 7/.test(pv.body.filas[1].detalle), pv.body.filas);
  const pc = await proy.post(P + '/posters/importar', { sucursal_id: AV.id, modo: 'sumar', filas: filasP, confirmar: true });
  ps = (await proy.get(P + `/posters?sucursal_id=${AV.id}`)).body;
  check('al confirmar: se crea Hamnet y Mario Galaxy queda en 7, sin duplicar', pc.status === 200 && ps.items.filter((i) => /mario galaxy/i.test(i.pelicula)).length === 1 && pp('Mario Galaxy').cantidad === '7' && !!pp('Hamnet'), ps.items.map((i) => `${i.pelicula}:${i.cantidad}`));
  check('el Excel de pósters también se lee en el servidor sin guardarse', (await proy.post(P + '/posters/leer', { data: buildXlsxBuffer([{ name: 'h', rows: [['Película', 'Tipo'], ['Hamnet', 'Póster']] }]).toString('base64') })).body.filas.length === 2);
  check('Dirección y Admin ven todos los complejos; el Proyeccionista no (403)', (await dir.get(P + '/posters?sucursal_id=all')).status === 200 && (await proy.get(P + '/posters?sucursal_id=all')).status === 403);
  check('borrar: Proyeccionista no (403); Admin sí', (await call(proy, 'DELETE', P + `/posters/${pp('Sin fecha todavía').id}`)).status === 403 && (await call(adm, 'DELETE', P + `/posters/${pp('Sin fecha todavía').id}`)).status === 200);

  // -------------------------------------------------------------------
  titulo('14. Reportes');
  const INVM = ['inv_planillas', 'inv_stock', 'inv_desperdicios', 'inv_vencimientos', 'inv_notas'];
  const mods = async (u) => (await u.get('/api/reports/modules')).body;
  const mI = await mods(inv); const mS = await mods(staff); const mP = await mods(proy);
  check('Staff de inventario: ve los 8 reportes de Inventario (los 5 iniciales más Pedidos, Cumplimiento y Transferencias) y ningún otro', INVM.every((m) => mI.includes(m)) && mI.includes('inv_pedidos') && mI.includes('inv_cumplimiento') && mI.includes('inv_transferencias') && mI.length === 8, mI);
  check('Staff de Operaciones no ve ninguno; el Proyeccionista ve los de Proyección (con Anomalías y Pósters) y no los de Inventario', !mS.some((m) => m.startsWith('inv_') || m.startsWith('proy_')) && mP.includes('proy_anomalias') && mP.includes('proy_posters') && !mP.some((m) => m.startsWith('inv_')), [mS, mP]);
  const st3 = []; for (const m of INVM) { st3.push((await staff.get(`/api/reports/data?module=${m}`)).status, (await proy.get(`/api/reports/data?module=${m}`)).status, (await excel(staff, `module=${m}`)).status); }
  check('los reportes de Inventario dan 403 a quien no tiene acceso (ver y exportar)', st3.every((s) => s === 403), st3.join(','));
  const datos = async (u, q) => (await u.get(`/api/reports/data?${q}`)).body.sheets;
  const rp = await datos(inv, 'module=inv_planillas');
  check('Planillas: estado actual, historial de cambios y conteos diarios', rp.map((s) => s.name).join(' | ') === 'Estado actual | Historial de cambios | Conteos diarios' && rp[0].rows.some((r) => r[1] === 'Gaveta 2' && r[3] === 'Tapas 32 oz' && r[5] === 244) && rp[1].rows.some((r) => r[6] === 'Importación') && rp[1].rows.some((r) => r[6] === 'Edición' && r[7] === 244 && r[8] === 242 && r[9] === -2) && rp[2].rows.filter((r) => r[3] === 'Tapas 32 oz').length === 2, rp.map((s) => s.rows.length));
  check('Planillas: conteo de un día puntual y filtro por categoría', (await datos(inv, `module=inv_planillas&from=${dia(-1)}&to=${dia(-1)}`))[2].rows.every((r) => r[2] === dia(-1).split('-').reverse().join('/')) && (await datos(inv, 'module=inv_planillas&categoria=Golosinas'))[0].rows.every((r) => r[4] === 'Golosinas'));
  const rs = await datos(inv, 'module=inv_stock');
  check('Stock general por complejo: una columna por planilla y el total', rs.length === 1 && rs[0].name === 'Stock Alto Verde' && rs[0].rows.find((r) => r[0] === 'Tapas 32 oz')[rs[0].header.indexOf('Total')] === 804 && rs[0].header.includes('Gaveta 2'));
  const rsA = await datos(adm, 'module=inv_stock');
  check('Stock consolidado (Admin): primera hoja con una columna por complejo', rsA[0].name === 'Consolidado' && rsA[0].header.includes('Ruta 20') && rsA.length === 6);
  const rd = await datos(inv, 'module=inv_desperdicios');
  check('Desperdicios: registros y totales por día, categoría, motivo y usuario', rd.map((s) => s.name).join(' | ') === 'Desperdicios | Por día | Por categoría | Por motivo | Por usuario' && rd[0].rows.length === 2 && rd[3].rows.some((r) => r[0] === 'Vencido'), rd.map((s) => s.rows.length));
  const rv = await datos(inv, 'module=inv_vencimientos');
  check('Vencimientos: lotes por estado y vencidos pasados a desperdicio', rv[0].rows.some((r) => /Crítico/.test(r[6])) && rv[0].rows.some((r) => /Atención/.test(r[6])) && rv[1].rows.length === 1 && rv[1].rows[0][1] === 'Vasos 21 oz');
  check('Notas por carpeta', (await datos(inv, 'module=inv_notas'))[0].rows.some((r) => r[2] === 'Recuento del lunes'));
  const ra = await datos(proy, 'module=proy_anomalias'); const rpo = await datos(proy, 'module=proy_posters');
  check('Anomalías por sala y persistentes abiertas / cerradas', ra[0].rows.length === 3 && ra[1].rows.some((r) => r[5] === 'Resuelta por el técnico' && /cable/.test(r[7])) && ra[1].rows.some((r) => r[5] === 'Esperando al técnico'), ra[1].rows);
  check('Pósters y banners por estado y película', rpo[0].rows.some((r) => r[1] === 'Mario Galaxy' && r[3] === '7' && r[6] === 'Destacado') && rpo[1].rows.length >= 2);
  check('el complejo ajeno sale vacío con aviso', (await datos(inv, `module=inv_stock&sucursal_id=${R20.id}`))[0].rows.length === 0);
  await alta(sup, inv, { nombre: '=cmd|calc', categoria: 'Otros', planilla_ids: [gav1.id] });
  const x = await excel(inv, 'module=inv_planillas');
  let wb = { sheets: [] }; try { wb = readWorkbookBuffer(x.buf); } catch { /* ilegible */ }
  const celdas = wb.sheets.length ? wb.sheets[0].rows.flatMap((r) => r.cells).filter((c) => typeof c === 'string') : [];
  check('exportar a Excel: mismas hojas, y lo que empieza con "=" sale como texto', x.status === 200 && wb.sheets.map((s) => s.name).join(' | ') === 'Estado actual | Historial de cambios | Conteos diarios' && celdas.some((c) => c.startsWith("'=cmd")) && !celdas.some((c) => c.startsWith('=')));
  const exps = []; for (const m of [...INVM]) exps.push((await excel(inv, `module=${m}`)).status); for (const m of ['proy_anomalias', 'proy_posters']) exps.push((await excel(proy, `module=${m}`)).status);
  check('los 5 reportes de Inventario y los 2 nuevos de Proyección se exportan', exps.every((s) => s === 200), exps.join(','));

  // -------------------------------------------------------------------
  titulo('15. Auditoría');
  const acc = (await db.all("SELECT DISTINCT action FROM audit_log WHERE action LIKE 'inv_%' OR action LIKE 'proy_anomalia%' OR action LIKE 'proy_poster%'")).map((r) => r.action);
  check('quedan registradas las acciones de Inventario, Anomalías y Pósters', ['inv_conteo_guardar', 'inv_conteo_corregir', 'inv_planilla_guardar', 'inv_productos_importar', 'inv_planilla_productos', 'inv_importar', 'inv_desperdicio_crear', 'inv_desperdicio_borrar', 'inv_lote_crear', 'inv_lote_a_desperdicio', 'inv_nota_crear', 'inv_nota_borrar', 'proy_anomalia_crear', 'proy_anomalia_resolver', 'proy_anomalia_borrar', 'proy_poster_crear', 'proy_poster_importar', 'proy_poster_borrar'].every((a) => acc.includes(a)), acc);

  console.log(`\nRESULTADO API Inventario: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
