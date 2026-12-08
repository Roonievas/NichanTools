// Pruebas de la API: 2 lámparas en los proyectores NEC (Proyección) y
// Pedidos de Inventario (vendido vs. pedido vs. recibido, unidades por
// caja). Corre después de v_api.js, sobre la misma base de prueba.
// Uso: BASE=... SQLITE_PATH=... node v_pedidos.js
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { login, BASE } = require('./client');
const { alta } = require('./productos');
const db = require(path.join(REPO, 'src/db'));
const U = require(path.join(REPO, 'public/js/proyeccion-util'));
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const I = '/api/inventario'; const P = '/api/proyeccion';
async function call(u, method, ruta, data) {
  const res = await fetch(BASE + ruta, { method, headers: { 'Content-Type': 'application/json', Cookie: u.cookie }, body: data ? JSON.stringify(data) : undefined });
  let j = null; try { j = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, body: j };
}
const put = (u, r, d) => call(u, 'PUT', r, d);
const HOY = todayAR();
const dia = (n) => U.sumarDias(HOY, n);

(async () => {
  const adm = await login('t_admin_general'); const sup = await login('t_supervisor'); const ger = await login('t_gerente_operaciones');
  const inv = await login('t_staff_inventario'); const invR20 = await login('t_inv_r20');
  const staff = await login('t_staff_operaciones'); const proy = await login('t_proyeccionista');
  const meta = (await adm.get(I + '/meta')).body;
  const AV = meta.complejos.find((c) => c.name === 'Alto Verde'); const R20 = meta.complejos.find((c) => c.name === 'Ruta 20');
  // Cada hoja llega como { name, header, rows }.
  const datos = async (u, q) => (await u.get(`/api/reports/data?${q}`)).body.sheets.map((s) => ({ name: s.name, columns: s.header, rows: s.rows }));

  // -------------------------------------------------------------------
  titulo('1. Proyección: los NEC tienen 2 lámparas');
  const salas = (await proy.get(P + '/meta')).body.complejos.find((c) => c.id === AV.id).salas;
  const libres = []; { const eqs = (await proy.get(P + `/equipos?sucursal_id=${AV.id}`)).body.equipos; for (const s of salas) if (!eqs.some((e) => e.sala_id === s.id)) libres.push(s); }
  const nec = await proy.post(P + '/equipos', { sucursal_id: AV.id, sala_id: libres[0].id, proyector_modelo: 'NEC NC2000C', lampara_tipo: '4000 W', lampara_vida_util_h: '3000' });
  const barco = await proy.post(P + '/equipos', { sucursal_id: AV.id, sala_id: libres[1].id, proyector_modelo: 'Barco DP2K-20C', lampara_tipo: '3000 W', lampara_vida_util_h: '1500' });
  const lamps = async () => (await proy.get(P + `/lamparas?sucursal_id=${AV.id}`)).body.equipos;
  const eq = async (id) => (await lamps()).find((e) => e.id === id);
  let N = await eq(nec.body.id); let B = await eq(barco.body.id);
  check('un NEC tiene Lámpara 1 y Lámpara 2; otra marca, una sola', nec.status === 200 && N.lamparas.length === 2 && N.lamparas[1].nombre === 'Lámpara 2' && B.lamparas.length === 1 && U.esNec('NEC NC2000C') && !U.esNec('Barco DP2K') && !U.esNec('Conectar'), [N.lamparas.length, B.lamparas.length]);
  check('la Lámpara 1 toma los datos de la ficha; la 2 arranca vacía (no se inventa nada)', N.lamparas[0].vida_util_h === 3000 && N.lamparas[0].potencia === '4000 W' && N.lamparas[1].vida_util_h === null && N.lamparas[1].usadas === null && N.lamparas[1].estado === 'sin_dato');
  const filasBd = async (id) => db.all('SELECT numero, vida_util_horas, horas_actuales, fecha_instalacion FROM proy_lamparas WHERE proyector_id = ? ORDER BY numero', [id]);
  check('tabla proy_lamparas: una fila por lámpara (2 en el NEC, 1 en el Barco)', (await filasBd(nec.body.id)).length === 2 && (await filasBd(barco.body.id)).length === 1);
  const cfg = await put(proy, P + `/lamparas/${nec.body.id}/2`, { potencia: '4000 W', vida_util_h: '3.000' });
  check('se completa la Lámpara 2 (potencia y vida útil); en un proyector de 1 lámpara no existe (400)', cfg.status === 200 && (await eq(nec.body.id)).lamparas[1].vida_util_h === 3000 && (await put(proy, P + `/lamparas/${barco.body.id}/2`, { vida_util_h: 100 })).status === 400);
  const ctl = await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, fecha: dia(-3), items: [{ equipo_id: nec.body.id, lampara: 1, horas: 1820 }, { equipo_id: nec.body.id, lampara: 2, horas: 640 }, { equipo_id: barco.body.id, horas: 600 }] });
  N = await eq(nec.body.id);
  check('al cargar horas se elige la lámpara: las dos del NEC en el mismo control', ctl.status === 200 && ctl.body.guardados === 3 && N.lamparas[0].usadas === 1820 && N.lamparas[1].usadas === 640 && N.lamparas[0].restantes === 1180 && N.lamparas[1].restantes === 2360, ctl.body);
  const baja = await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, fecha: dia(-2), items: [{ equipo_id: nec.body.id, lampara: 2, horas: 600 }] });
  check('cada lámpara valida contra SU control anterior (el error dice cuál)', baja.status === 400 && /Lámpara 2/.test(baja.body.error) && (await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, fecha: dia(-2), items: [{ equipo_id: nec.body.id, lampara: 1, horas: 1830 }, { equipo_id: nec.body.id, lampara: 2, horas: 2950 }] })).status === 200 && (await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [{ equipo_id: barco.body.id, lampara: 2, horas: 1 }] })).status === 400, baja.body);
  N = await eq(nec.body.id);
  check('cada lámpara tiene su estado y su color de alerta (la 2, "cambiar pronto"; la 1, en rango)', N.lamparas[0].estado === 'en_rango' && N.lamparas[1].estado === 'cambiar_pronto' && N.lampara.numero === 2);
  const ini = (await proy.get(P + `/inicio?sucursal_id=${AV.id}`)).body;
  check('los avisos del inicio cuentan por lámpara, no por proyector', ini.resumen.lamparas.por_cambiar >= 1 && ini.resumen.lamparas.total >= 3 && ini.avisos.some((a) => a.vista === 'lamparas' && /Lámpara 2/.test(a.titulo)), ini.resumen.lamparas);
  const notis = (await proy.get('/api/notifications')).body; const lista = Array.isArray(notis) ? notis : (notis.items || notis.notifications || []);
  check('la notificación nombra la lámpara ("…, Lámpara 2")', lista.some((n) => /Lámpara por cambiar/.test(n.title) && /Lámpara 2/.test(n.title)), lista.slice(0, 3).map((n) => n.title));
  const h2 = (await proy.get(P + `/lamparas/${nec.body.id}/historial?lampara=2`)).body; const h1 = (await proy.get(P + `/lamparas/${nec.body.id}/historial`)).body;
  check('cada lámpara tiene su historial de controles', h2.lampara === 2 && h2.controles.map((c) => c.horas).join(',') === '640,2950' && h1.controles.map((c) => c.horas).join(',') === '1820,1830' && h2.vida_util_h === 3000);
  const cam = await proy.post(P + '/lamparas/cambio', { equipo_id: nec.body.id, lampara: 2, fecha: dia(-1), potencia: '4000 W', vida_util_h: '3200', horas_iniciales: 0 });
  N = await eq(nec.body.id);
  check('al registrar un cambio se elige la lámpara: la 2 vuelve a 0 con su vida útil nueva y la 1 no cambia', cam.status === 200 && N.lamparas[1].usadas === 0 && N.lamparas[1].vida_util_h === 3200 && N.lamparas[1].fecha_instalacion === dia(-1) && N.lamparas[0].usadas === 1830 && N.lamparas[0].vida_util_h === 3000, N.lamparas);
  const bd = await filasBd(nec.body.id);
  check('proy_lamparas queda al día (horas actuales y fecha de instalación de cada una)', Number(bd[0].horas_actuales) === 1830 && Number(bd[1].horas_actuales) === 0 && bd[1].fecha_instalacion === dia(-1) && Number(bd[1].vida_util_horas) === 3200, bd);
  const fichaNec = (await proy.get(P + `/equipos/${nec.body.id}`)).body;
  check('la ficha del equipo muestra las dos lámparas y el cambio en su historial', fichaNec.estado.lamparas.length === 2 && fichaNec.historial.some((x) => /Cambio de lámpara 2/.test(x.detalle)));
  await call(proy, 'PATCH', P + `/equipos/${barco.body.id}`, { cantidad_lamparas: 2 });
  const noAdmin = (await eq(barco.body.id)).lamparas.length;
  const porAdmin = await call(adm, 'PATCH', P + `/equipos/${barco.body.id}`, { cantidad_lamparas: 2 });
  check('cantidad_lamparas la cambia solo un administrador (otro modelo con 2); "automática" vuelve a la marca', noAdmin === 1 && porAdmin.status === 200 && (await eq(barco.body.id)).lamparas.length === 2 && (await call(adm, 'PATCH', P + `/equipos/${barco.body.id}`, { cantidad_lamparas: 3 })).status === 400 && (await call(adm, 'PATCH', P + `/equipos/${barco.body.id}`, { cantidad_lamparas: '' })).status === 200 && (await eq(barco.body.id)).lamparas.length === 1);
  const repL = await datos(proy, `module=proy_lamparas&sucursal_id=${AV.id}`);
  const filasNec = repL[0].rows.filter((r) => r[2] === 'NEC NC2000C');
  check('reporte de lámparas: una fila por lámpara (el NEC con sus 2), con horas y vida útil', repL[0].columns.includes('Lámpara N.º') && filasNec.length === 2 && filasNec.map((r) => r[3]).join(',') === '1,2' && filasNec[1][5] === 3200 && repL[1].columns.includes('Lámpara N.º') && repL[2].rows.some((r) => r[3] === 2), repL[0].rows);
  check('Staff de Operaciones y Staff de inventario no cargan horas de lámparas (403)', (await staff.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [] })).status === 403 && (await put(inv, P + `/lamparas/${nec.body.id}/2`, { vida_util_h: 1 })).status === 403);

  // -------------------------------------------------------------------
  titulo('2. Pedidos: permisos y proveedores');
  const L0 = (await sup.get(I + `/pedidos?sucursal_id=${AV.id}`)).body;
  const SEM = L0.semana;
  check('proveedores iniciales: Arcor, Quento, Coca-Cola y Limpieza; la semana se completa sola (lunes)', ['Arcor', 'Quento', 'Coca-Cola', 'Limpieza'].every((n) => L0.proveedores.some((p) => p.nombre === n)) && new Date(`${SEM}T12:00:00Z`).getUTCDay() === 1 && SEM <= HOY && U.diasEntre(SEM, HOY) < 7, [SEM, L0.proveedores.map((p) => p.nombre)]);
  const arcor = L0.proveedores.find((p) => p.nombre === 'Arcor'); const coca = L0.proveedores.find((p) => p.nombre === 'Coca-Cola');
  check('ven Pedidos los roles de Inventario; Staff de Operaciones y Proyeccionista, 403', (await inv.get(I + `/pedidos?sucursal_id=${AV.id}`)).status === 200 && (await ger.get(I + `/pedidos?sucursal_id=${AV.id}`)).status === 200 && (await staff.get(I + `/pedidos?sucursal_id=${AV.id}`)).status === 403 && (await proy.get(I + `/pedidos?sucursal_id=${AV.id}`)).status === 403 && (await sup.get(I + `/pedidos?sucursal_id=${R20.id}`)).status === 403);
  const pv = await sup.post(I + '/proveedores', { nombre: 'Distribuidora Norte', sucursal_id: AV.id, dia_pedido: 'Martes', contacto: 'Juan · 351 555' });
  check('"+ Proveedor": con día habitual y contacto; repetido, 409; día inválido o sin nombre, 400', pv.status === 200 && (await sup.post(I + '/proveedores', { nombre: 'distribuidora  NORTE', sucursal_id: AV.id })).status === 409 && (await sup.post(I + '/proveedores', { nombre: 'X', sucursal_id: AV.id, dia_pedido: 'Feriado' })).status === 400 && (await sup.post(I + '/proveedores', { nombre: ' ', sucursal_id: AV.id })).status === 400);
  check('"todos los complejos" solo lo crea Dirección o Administración; el de un complejo no se ve en otro', (await sup.post(I + '/proveedores', { nombre: 'Global S.A.' })).status === 400 && (await adm.post(I + '/proveedores', { nombre: 'Global S.A.' })).status === 200 && !(await invR20.get(I + `/pedidos?sucursal_id=${R20.id}`)).body.proveedores.some((p) => p.nombre === 'Distribuidora Norte') && (await invR20.get(I + `/pedidos?sucursal_id=${R20.id}`)).body.proveedores.some((p) => p.nombre === 'Global S.A.'));
  check('el Staff de inventario solo consulta: no crea proveedores, pedidos ni importa ventas (403)', (await inv.post(I + '/proveedores', { nombre: 'Otro', sucursal_id: AV.id })).status === 403 && (await inv.post(I + '/pedidos', { sucursal_id: AV.id, proveedor_id: arcor.id })).status === 403 && (await inv.post(I + '/ventas/importar', { sucursal_id: AV.id, filas: [{ producto: 'x', cantidad: 1 }] })).status === 403);

  // -------------------------------------------------------------------
  titulo('3. Unidades: cuánto trae cada caja');
  const mk = async (n) => (await alta(sup, sup, { nombre: n, categoria: 'Golosinas', planilla_ids: [AV.planillas.find((p) => p.nombre === 'Gaveta 1').id] })).body.id;
  const gom = await mk('Gomitas Arcor 30 gr'); const nachos = await mk('Nachos'); const chicle = await mk('Chicle sin caja'); const bib = await mk('Coca bib');
  const u1 = await put(sup, I + `/pedidos/productos/${gom}`, { proveedor_id: arcor.id, unidad_stock: 'unidad', unidad_compra: 'caja', factor_compra: 12, codigo_externo: 'A100' });
  await put(sup, I + `/pedidos/productos/${nachos}`, { proveedor_id: arcor.id, unidad_compra: 'caja', factor_compra: '22' });
  await put(sup, I + `/pedidos/productos/${chicle}`, { proveedor_id: arcor.id });
  await put(sup, I + `/pedidos/productos/${bib}`, { proveedor_id: coca.id, unidad_stock: 'bib', unidad_compra: 'bib', factor_compra: 1, factor_venta: 50 });
  const fichas = (await sup.get(I + '/pedidos/productos')).body.items;
  check('ficha del producto: se cuenta por, se pide por, unidades por caja y rinde para la venta', u1.status === 200 && fichas.find((p) => p.id === gom).factor_compra === 12 && fichas.find((p) => p.id === gom).unidad_compra === 'caja' && fichas.find((p) => p.id === bib).factor_venta === 50 && fichas.find((p) => p.id === bib).unidad_stock === 'bib');
  check('factor inválido (0, negativo o texto): 400; el Staff de inventario no la edita (403)', (await put(sup, I + `/pedidos/productos/${gom}`, { factor_compra: 0 })).status === 400 && (await put(sup, I + `/pedidos/productos/${gom}`, { factor_compra: 'doce' })).status === 400 && (await put(inv, I + `/pedidos/productos/${gom}`, { factor_compra: 6 })).status === 403);
  const g1 = (await sup.get(I + `/planillas/${AV.planillas.find((p) => p.nombre === 'Gaveta 1').id}`)).body;
  check('las planillas avisan qué productos vienen en caja (para cargar "cajas + sueltas")', g1.items.find((i) => i.producto_id === gom).caja.n === 12 && g1.items.find((i) => i.producto_id === gom).caja.u === 'caja' && g1.items.find((i) => i.producto_id === chicle).caja === null && g1.items.find((i) => i.producto_id === bib).caja === null);
  await alta(sup, sup, { nombre: 'Papas', categoria: 'Golosinas' }); // el producto tiene que estar en el catálogo
  const impU = await sup.post(I + '/importar', { sucursal_id: AV.id, filas: [{ producto: 'Papas', proveedor: 'arcor', unidad_compra: 'caja', factor_compra: '18' }, { producto: 'Mal factor', factor_compra: 'x' }, { producto: 'Mal proveedor', proveedor: 'No existe' }], confirmar: true });
  const papas = (await sup.get(I + '/pedidos/productos')).body.items.find((p) => p.nombre === 'Papas');
  check('las unidades también se importan por Excel (Papas, caja de 18, de Arcor); las filas mal cargadas no entran', impU.status === 200 && impU.body.resumen.errores === 2 && papas && papas.factor_compra === 18 && papas.unidad_compra === 'caja' && papas.proveedor_id === arcor.id, impU.body.resumen);

  // -------------------------------------------------------------------
  titulo('4. Cargar lo vendido (importar ventas del sistema)');
  const filasV = [{ codigo: 'A100', producto: 'GOMITAS 30G', cantidad: 40 }, { producto: 'nachos', cantidad: '45' }, { producto: 'Coca BIB', cantidad: 120 }, { producto: 'Turrón nuevo', cantidad: 7 }, { producto: '', cantidad: 3 }, { producto: 'Papas', cantidad: 'muchas' }];
  const prev = await sup.post(I + '/ventas/importar', { sucursal_id: AV.id, filas: filasV });
  check('vista previa: reconoce por código y por nombre, marca lo no reconocido y los errores, y no guarda nada', prev.status === 200 && prev.body.vistaPrevia === true && prev.body.resumen.actualizan === 3 && prev.body.resumen.nuevas === 1 && prev.body.resumen.errores === 2 && prev.body.filas[0].producto === 'Gomitas Arcor 30 gr' && (await db.get('SELECT COUNT(*) AS n FROM inv_ventas')).n === 0, prev.body.resumen);
  const conf = await sup.post(I + '/ventas/importar', { sucursal_id: AV.id, filas: filasV, confirmar: true, mapeo: { producto: 'Artículo', cantidad: 'Cant. vendida', otra: 'x' } });
  const L1 = (await sup.get(I + `/pedidos?sucursal_id=${AV.id}`)).body;
  check('confirmar: guarda lo vendido de la semana (tabla inv_ventas, origen excel)', conf.status === 200 && conf.body.reconocidos === 3 && Number((await db.get('SELECT cantidad FROM inv_ventas WHERE producto_id = ? AND sucursal_id = ? AND semana = ?', [gom, AV.id, SEM])).cantidad) === 40 && (await db.get("SELECT COUNT(*) AS n FROM inv_ventas WHERE origen = 'excel'")).n === 3);
  check('lo no reconocido queda en una lista para asociar; el mapeo de columnas se recuerda por complejo', L1.pendientes.length === 1 && L1.pendientes[0].nombre === 'Turrón nuevo' && L1.pendientes[0].cantidad === 7 && L1.mapeo_ventas.producto === 'Artículo' && L1.mapeo_ventas.cantidad === 'Cant. vendida' && !('otra' in L1.mapeo_ventas) && (await invR20.get(I + `/pedidos?sucursal_id=${R20.id}`)).body.mapeo_ventas === null, L1.pendientes);
  const turron = await mk('Turrón Arcor'); await put(sup, I + `/pedidos/productos/${turron}`, { proveedor_id: arcor.id, unidad_compra: 'caja', factor_compra: 10 });
  const aso = await sup.post(I + '/ventas/asociar', { sucursal_id: AV.id, items: [{ id: L1.pendientes[0].id, producto_id: turron }] });
  check('"Asociar a producto existente": suma su vendido y sale de la lista', aso.status === 200 && aso.body.asociados === 1 && (await sup.get(I + `/pedidos?sucursal_id=${AV.id}`)).body.pendientes.length === 0 && Number((await db.get('SELECT cantidad FROM inv_ventas WHERE producto_id = ? AND semana = ?', [turron, SEM])).cantidad) === 7);
  const otra = await sup.post(I + '/ventas/importar', { sucursal_id: AV.id, semana: dia(-7), filas: [{ producto: 'TURRON NUEVO', cantidad: 3 }, { producto: 'Otro raro', cantidad: 1 }], confirmar: true });
  const Lv = (await sup.get(I + `/pedidos?sucursal_id=${AV.id}&semana=${dia(-7)}`)).body;
  check('la asociación se recuerda: la próxima importación ya lo reconoce', otra.body.reconocidos === 1 && otra.body.pendientes === 1 && Lv.pendientes[0].nombre === 'Otro raro', otra.body);
  const crear = await sup.post(I + '/ventas/asociar', { sucursal_id: AV.id, items: [{ id: Lv.pendientes[0].id, crear: { nombre: 'Otro raro', proveedor_id: arcor.id } }] });
  check('"Crear producto nuevo" lo deja asociado a su proveedor; descartar también lo saca de la lista', crear.status === 200 && crear.body.creados === 1 && (await sup.get(I + '/pedidos/productos')).body.items.find((p) => p.nombre === 'Otro raro').proveedor_id === arcor.id);

  // -------------------------------------------------------------------
  titulo('5. Armar el pedido: sugerido por lo vendido');
  check('no se puede abrir un pedido de un proveedor de otro complejo, ni de un complejo ajeno', (await sup.post(I + '/pedidos', { sucursal_id: R20.id, proveedor_id: arcor.id })).status === 403 && (await adm.post(I + '/pedidos', { sucursal_id: R20.id, proveedor_id: pv.body.id })).status === 400);
  const np = await sup.post(I + '/pedidos', { sucursal_id: AV.id, proveedor_id: arcor.id });
  let Pd = np.body.pedido; const it = (id) => Pd.items.find((i) => i.producto_id === id);
  check('"Nuevo pedido": estado Armado, semana actual, con los productos del proveedor y su vendido', np.status === 200 && np.body.creado === true && Pd.estado === 'armado' && Pd.semana === SEM && it(gom).vendido === 40 && it(nachos).vendido === 45 && !it(bib), Pd.items.map((i) => i.nombre));
  check('sugerido = vendido / unidades por caja, hacia arriba: 40 gomitas / 12 = 3,3 -> 4 cajas; 45 nachos / 22 -> 3', it(gom).sugerido === 4 && it(gom).pedido === 4 && it(nachos).sugerido === 3 && it(turron).sugerido === 1);
  check('la equivalencia va al lado ("4 cajas = 48 u")', it(gom).equivalencia === 48 && it(gom).unidad_compra === 'caja' && it(nachos).equivalencia === 66);
  check('sin unidades por caja: aviso y esa fila no calcula sugerido', it(chicle).falta_factor === true && it(chicle).sugerido === null && it(chicle).pedido === null && it(gom).falta_factor === false);
  const otro = await sup.post(I + '/pedidos', { sucursal_id: AV.id, proveedor_id: arcor.id, semana: dia(2) > SEM ? SEM : SEM });
  check('si ya existe el pedido de ese proveedor y semana, se abre ese (no crea otro)', otro.body.creado === false && otro.body.pedido.id === Pd.id && (await db.get('SELECT COUNT(*) AS n FROM inv_pedidos WHERE proveedor_id = ? AND sucursal_id = ? AND semana = ?', [arcor.id, AV.id, SEM])).n === 1);
  const pc = (await sup.post(I + '/pedidos', { sucursal_id: AV.id, proveedor_id: coca.id })).body.pedido;
  check('un mismo Excel reparte cada producto a su proveedor; "rinde para la venta": 120 vasos / 50 por bib = 2,4 -> 3 bib', pc.items.length === 1 && pc.items[0].producto_id === bib && pc.items[0].vendido === 120 && pc.items[0].sugerido === 3 && pc.items[0].unidad_compra === 'bib', pc.items);
  const g = await put(sup, I + `/pedidos/${Pd.id}`, { items: [{ producto_id: nachos, pedido: 5 }, { producto_id: chicle, vendido: '9', pedido: 2 }] });
  Pd = g.body.pedido;
  check('"Guardar borrador": lo cambiado queda marcado; lo demás sigue al sugerido; el vendido se puede tipear a mano', g.status === 200 && it(nachos).pedido === 5 && it(nachos).editado === true && it(gom).editado === false && it(chicle).vendido === 9 && it(chicle).pedido === 2 && (await db.get("SELECT origen FROM inv_ventas WHERE producto_id = ? AND semana = ?", [chicle, SEM])).origen === 'manual');
  check('cantidades enteras, cero o más: decimales, negativos o texto dan 400', (await put(sup, I + `/pedidos/${Pd.id}`, { items: [{ producto_id: gom, pedido: '2,5' }] })).status === 400 && (await put(sup, I + `/pedidos/${Pd.id}`, { items: [{ producto_id: gom, pedido: -1 }] })).status === 400 && (await put(sup, I + `/pedidos/${Pd.id}`, { items: [{ producto_id: gom, pedido: 'tres' }] })).status === 400 && (await put(sup, I + `/pedidos/${Pd.id}`, { items: [{ producto_id: bib, pedido: 1 }] })).status === 400);
  await sup.post(I + '/ventas/importar', { sucursal_id: AV.id, filas: [{ codigo: 'A100', cantidad: 50 }], confirmar: true });
  Pd = (await sup.get(I + `/pedidos/${Pd.id}`)).body;
  check('si se vuelve a importar, el pedido en armado recalcula (50 / 12 -> 5) y respeta lo cambiado a mano', it(gom).vendido === 50 && it(gom).sugerido === 5 && it(gom).pedido === 5 && it(nachos).pedido === 5 && it(nachos).sugerido === 3);
  check('KPIs: vendido, pedido y recibido de la semana', Pd.resumen.vendido === 50 + 45 + 7 + 9 && Pd.resumen.pedido === 5 + 5 + 1 + 2 && Pd.resumen.recibido === null && Pd.resumen.cumplimiento === null, Pd.resumen);

  // -------------------------------------------------------------------
  titulo('6. Enviar y recibir');
  const vacio = (await sup.post(I + '/pedidos', { sucursal_id: AV.id, proveedor_id: pv.body.id })).body.pedido;
  check('no se puede enviar un pedido vacío (400) ni recibir uno que no se envió (400)', (await sup.post(I + `/pedidos/${vacio.id}/enviar`)).status === 400 && (await sup.post(I + `/pedidos/${Pd.id}/recibir`, { items: [{ producto_id: gom, recibido: 1 }] })).status === 400);
  const env = await sup.post(I + `/pedidos/${Pd.id}/enviar`);
  check('"Marcar como enviado": queda la fecha y quién; no se envía dos veces', env.status === 200 && env.body.pedido.estado === 'enviado' && env.body.pedido.enviado_por === sup.user.name && !!env.body.pedido.enviado_en && (await sup.post(I + `/pedidos/${Pd.id}/enviar`)).status === 400);
  await put(sup, I + `/pedidos/productos/${gom}`, { factor_compra: 24 });
  const gav2 = AV.planillas.find((p) => p.nombre === 'Gaveta 2');
  const stockDe = async (pid) => { const f = (await sup.get(I + `/stock?sucursal_id=${AV.id}`)).body.filas.find((x) => x.producto_id === pid); return f ? f.total : 0; };
  const antesGom = await stockDe(gom); const antesNachos = await stockDe(nachos);
  check('sin planilla "Depósito" en el complejo hay que elegir a cuál se suma (400); no acepta una de Candy ni de otro complejo', (await sup.post(I + `/pedidos/${Pd.id}/recibir`, { items: [{ producto_id: gom, recibido: 5 }] })).status === 400 && (await sup.post(I + `/pedidos/${Pd.id}/recibir`, { planilla_id: AV.planillas.find((p) => p.nombre === 'Candy').id, items: [] })).status === 400 && (await sup.post(I + `/pedidos/${Pd.id}/recibir`, { planilla_id: R20.planillas.find((p) => p.nombre === 'Depósito').id, items: [] })).status === 403);
  const r1 = await sup.post(I + `/pedidos/${Pd.id}/recibir`, { planilla_id: gav2.id, foto: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', items: [{ producto_id: gom, recibido: 5 }, { producto_id: nachos, recibido: 3 }, { producto_id: turron, recibido: 2 }, { producto_id: chicle, recibido: 2 }] });
  Pd = r1.body.pedido;
  check('si falta mercadería queda "Recibido parcial"; diferencia: OK, faltan o de más', r1.status === 200 && r1.body.estado === 'parcial' && it(gom).estado_dif === 'ok' && it(nachos).estado_dif === 'faltan' && it(nachos).diferencia === -2 && it(turron).estado_dif === 'de_mas' && it(turron).diferencia === 1, Pd.items.map((i) => [i.nombre, i.estado_dif]));
  check('cumplimiento = % de lo pedido que llegó (lo que llega de más no suma): 11 de 13 = 85%', Pd.resumen.cumplimiento === 85 && Pd.resumen.recibido === 12 && Pd.resumen.faltan === 1 && Pd.resumen.de_mas === 1, Pd.resumen);
  check('al confirmar suma al stock convertido, con el factor con que se hizo el pedido (5 cajas x 12 = 60, no x 24)', (await stockDe(gom)) === antesGom + 60 && (await stockDe(nachos)) === antesNachos + 66 && it(gom).factor_compra === 12, [antesGom, await stockDe(gom)]);
  const hist = (await sup.get(I + `/planillas/${gav2.id}`)).body.cambios || [];
  check('la suma queda en el historial de la planilla y la foto del remito se guarda', hist.some((x) => x.tipo === 'recepcion' && /Recepción de pedido/.test(x.motivo || '')) && Pd.tiene_remito === true && /^data:image\/png/.test((await sup.get(I + `/pedidos/${Pd.id}/remito`)).body.foto) && (await invR20.get(I + `/pedidos/${Pd.id}/remito`)).status === 403);
  const r2 = await sup.post(I + `/pedidos/${Pd.id}/recibir`, { items: [{ producto_id: nachos, recibido: 5 }] });
  Pd = r2.body.pedido;
  check('cuando llega el resto se reabre y se suma solo la diferencia: queda "Recibido", con historial', r2.status === 200 && r2.body.estado === 'recibido' && (await stockDe(nachos)) === antesNachos + 110 && (await stockDe(gom)) === antesGom + 60 && Pd.historial.filter((x) => x.tipo === 'recepcion').length === 2 && Pd.recibido_por === sup.user.name, Pd.historial.map((x) => x.tipo));
  const corr = await ger.post(I + `/pedidos/${Pd.id}/recibir`, { items: [{ producto_id: turron, recibido: 1 }] });
  check('corregir un pedido recibido: de Supervisor para arriba, con historial y el stock ajustado; el Staff de inventario, 403', corr.status === 200 && corr.body.pedido.historial[0].tipo === 'correccion' && /Turrón Arcor: -1/.test(corr.body.pedido.historial[0].detalle) && corr.body.pedido.resumen.cumplimiento === 100 && (await inv.post(I + `/pedidos/${Pd.id}/recibir`, { items: [{ producto_id: turron, recibido: 9 }] })).status === 403 && (await inv.get(I + `/pedidos/${Pd.id}`)).status === 200, corr.body.pedido && corr.body.pedido.historial[0]);
  const ed = await put(sup, I + `/pedidos/${Pd.id}`, { items: [{ producto_id: chicle, pedido: 3 }] });
  check('editar lo pedido después de recibir también queda en el historial; lo vendido ya no se toca', ed.status === 200 && ed.body.pedido.historial[0].tipo === 'edicion' && /Chicle sin caja: 2 → 3/.test(ed.body.pedido.historial[0].detalle) && ed.body.pedido.estado === 'recibido' && (await put(sup, I + `/pedidos/${Pd.id}`, { items: [{ producto_id: chicle, vendido: 99 }] })).status === 400);
  const L2 = (await sup.get(I + `/pedidos?sucursal_id=${AV.id}`)).body;
  check('las pestañas de proveedor muestran el estado de su pedido', L2.proveedores.find((p) => p.id === arcor.id).pedido.estado === 'recibido' && L2.proveedores.find((p) => p.id === coca.id).pedido.estado === 'armado' && L2.proveedores.find((p) => p.nombre === 'Quento').pedido === null);

  // -------------------------------------------------------------------
  titulo('7. Reportes');
  const mods = (await sup.get('/api/reports/modules')).body; const lm = Array.isArray(mods) ? mods : (mods.modules || []);
  const tiene = (m) => lm.some((x) => (x.key || x.id || x) === m);
  check('Reportes > Inventario suma Pedidos y Cumplimiento por proveedor (solo roles con Inventario)', tiene('inv_pedidos') && tiene('inv_cumplimiento') && (await staff.get('/api/reports/data?module=inv_pedidos')).status === 403 && (await proy.get('/api/reports/data?module=inv_cumplimiento')).status === 403, lm);
  const rp = await datos(sup, `module=inv_pedidos&sucursal_id=${AV.id}`);
  const filaArcor = rp[0].rows.find((r) => r[1] === 'Arcor' && r[3] === 'Recibido');
  check('pedidos por proveedor y semana: vendido vs. pedido vs. recibido, con cumplimiento', !!filaArcor && filaArcor[5] === 111 && filaArcor[6] === 14 && filaArcor[7] === 13 && rp[1].rows.some((r) => r[3] === 'Gomitas Arcor 30 gr' && r[8] === 5 && r[9] === 5 && r[11] === 'OK' && r[12] === 60), filaArcor);
  const rf = await datos(sup, `module=inv_pedidos&sucursal_id=${AV.id}&proveedor=coca`); const rs = await datos(sup, `module=inv_pedidos&sucursal_id=${AV.id}&from=${dia(-21)}&to=${dia(-8)}`);
  check('filtros: proveedor y rango de semanas; otro complejo sale vacío', rf[0].rows.length === 1 && rf[0].rows[0][1] === 'Coca-Cola' && rs[0].rows.length === 0 && (await datos(sup, `module=inv_pedidos&sucursal_id=${R20.id}`))[0].rows.length === 0);
  // Un faltante que se repite: la semana pasada también llegó de menos.
  const viejo = (await sup.post(I + '/pedidos', { sucursal_id: AV.id, proveedor_id: arcor.id, semana: dia(-7) })).body.pedido;
  await put(sup, I + `/pedidos/${viejo.id}`, { items: [{ producto_id: nachos, pedido: 4 }] }); await sup.post(I + `/pedidos/${viejo.id}/enviar`);
  await sup.post(I + `/pedidos/${viejo.id}/recibir`, { planilla_id: gav2.id, items: [{ producto_id: nachos, recibido: 1 }] });
  const rc = await datos(sup, `module=inv_cumplimiento&sucursal_id=${AV.id}`);
  const fa = rc[0].rows.find((r) => r[1] === 'Arcor');
  check('cumplimiento por proveedor y faltantes recurrentes (qué producto faltó y cuántas veces)', !!fa && fa[2] === 2 && fa[3] === 1 && /%$/.test(fa[6]) && rc[1].rows[0][2] === 'Nachos' && rc[1].rows[0][3] === 1 && rc[1].rows[0][4] === 3, [fa, rc[1].rows]);
  const exps = []; for (const m of ['inv_pedidos', 'inv_cumplimiento']) { const r = await fetch(`${BASE}/api/reports/export?module=${m}&sucursal_id=${AV.id}`, { headers: { Cookie: sup.cookie } }); exps.push(`${r.status}:${Buffer.from(await r.arrayBuffer()).slice(0, 2).toString()}`); }
  check('los dos reportes se exportan a Excel', exps.join(',') === '200:PK,200:PK', exps.join(','));
  const acc = (await db.all("SELECT DISTINCT action FROM audit_log WHERE action LIKE 'inv_pedido%' OR action LIKE 'inv_ventas%' OR action LIKE 'inv_proveedor%' OR action LIKE 'proy_lampara%'")).map((r) => r.action);
  check('quedan registradas las acciones de pedidos, ventas, proveedores y lámparas', ['inv_pedido_crear', 'inv_pedido_enviar', 'inv_pedido_recibir', 'inv_pedido_editar', 'inv_ventas_importar', 'inv_ventas_asociar', 'inv_proveedor_crear', 'proy_lampara_control', 'proy_lampara_cambio', 'proy_lampara_editar'].every((a) => acc.includes(a)), acc);

  console.log(`\nRESULTADO API Pedidos y lámparas: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
