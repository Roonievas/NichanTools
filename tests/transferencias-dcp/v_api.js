// Pruebas de la API: transferencias entre planillas, productos por
// planilla, catálogo, importación de vencimientos y Carga de
// DCP. Contra un servidor de prueba (base SQLite nueva preparada con
// ../inventario/setup-db.js + legacy.js).
// Uso: BASE=http://localhost:PUERTO node v_api.js
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { login, BASE } = require('../inventario/client');
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const U = require(path.join(REPO, 'public/js/proyeccion-util'));
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const HOY = todayAR();
const I = '/api/inventario'; const P = '/api/proyeccion';
async function call(u, method, ruta, data) {
  const res = await fetch(BASE + ruta, { method, headers: { 'Content-Type': 'application/json', Cookie: u.cookie }, body: data ? JSON.stringify(data) : undefined });
  let j = null; try { j = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, body: j };
}
const put = (u, r, d) => call(u, 'PUT', r, d);
async function bajar(u, ruta) {
  const res = await fetch(BASE + ruta, { headers: { Cookie: u.cookie } });
  let wb = { sheets: [] }; const buf = Buffer.from(await res.arrayBuffer());
  try { wb = readWorkbookBuffer(buf); } catch { /* no es un Excel */ }
  return { status: res.status, tipo: res.headers.get('content-type') || '', hojas: (wb.sheets || []).map((h) => ({ name: h.name, rows: h.rows.map((r) => r.cells || r) })) };
}

(async () => {
  const adm = await login('t_admin_general'); const ger = await login('t_gerente_operaciones'); const sup = await login('t_supervisor');
  const inv = await login('t_staff_inventario'); const invR20 = await login('t_inv_r20');
  const staff = await login('t_staff_operaciones'); const proy = await login('t_proyeccionista');
  const meta = async () => (await adm.get(I + '/meta')).body;
  let m = await meta();
  const R20 = m.complejos.find((c) => c.name === 'Ruta 20'); const AV = m.complejos.find((c) => c.name === 'Alto Verde');
  const pl = (c, n) => c.planillas.find((p) => p.nombre === n);
  const DEP = pl(R20, 'Depósito'); const CAR = pl(R20, 'Candy arriba'); const CAB = pl(R20, 'Candy abajo'); const G1 = pl(R20, 'Gaveta 1');
  const planilla = async (p, u = adm) => (await u.get(`${I}/planillas/${p.id}`)).body;
  const item = (d, nombre) => d.items.find((i) => i.nombre === nombre);
  const stock = async () => (await adm.get(`${I}/stock?sucursal_id=${R20.id}`)).body;
  const enStock = (s, nombre, p) => { const f = s.filas.find((x) => x.nombre === nombre); return f ? (p ? f.por[`p${p.id}`] : f.total) : undefined; };
  const catalogo = async () => (await adm.get(`${I}/catalogo?sucursal_id=${R20.id}`)).body;
  const prod = async (nombre) => (await catalogo()).items.find((p) => p.nombre === nombre);

  // -------------------------------------------------------------------
  titulo('1. Migración: lo que ya estaba en cada planilla queda asignado');
  let dep = await planilla(DEP); let car = await planilla(CAR);
  check('Depósito conserva sus 3 productos y sus cantidades (1.200 baldes, 500 vasos, 80 tapas)', dep.items.length === 3 && item(dep, 'Baldes').cantidad === 1200 && item(dep, 'Vasos 32 oz').cantidad === 500 && item(dep, 'Tapas').cantidad === 80, dep.items.map((i) => [i.nombre, i.cantidad]));
  check('Candy arriba conserva sus 2 productos, con el conteo de ayer como pista', car.items.length === 2 && item(car, 'Baldes').anterior === 100 && item(car, 'Vasos 32 oz').anterior === 40, car.items);
  check('una planilla que no tenía productos sigue vacía', (await planilla(CAB)).items.length === 0);
  const s0 = await stock();
  check('Stock general: baldes 1.200 en Depósito + 100 en Candy arriba = 1.300', enStock(s0, 'Baldes') === 1300 && enStock(s0, 'Baldes', DEP) === 1200 && enStock(s0, 'Baldes', CAR) === 100, [enStock(s0, 'Baldes')]);

  // -------------------------------------------------------------------
  titulo('2. Productos solo desde el Excel del catálogo');
  const crear = await adm.post(I + '/productos', { nombre: 'Producto a mano', categoria: 'Insumos' });
  check('ya no se crean productos a mano: POST /productos responde 410 y no crea nada', crear.status === 410 && !(await prod('Producto a mano')), crear.status);
  const V1 = [
    { codigo: '1001', producto: 'BALDE POCHOCLO 85 OZ', categoria: 'Descartables', unidad: 'un.', unidad_compra: 'caja', factor_compra: 50 },
    { codigo: 1002, producto: 'Vasos 32 oz', categoria: 'Descartables' },
    { codigo: '1003', producto: 'Gomitas Mogul', categoria: 'Golosinas' },
    { codigo: '1004', producto: 'Coca 500', categoria: 'Bebidas' },
    { codigo: '', producto: 'Fila sin código' },
    { codigo: '1003', producto: 'Código repetido' },
    { codigo: '1005', producto: '' },
  ];
  const imp = (u, filas, extra = {}) => u.post(I + '/catalogo/importar', { sucursal_id: R20.id, filas, ...extra });
  check('importar el catálogo: Staff de inventario 403; Staff de Operaciones 403; Supervisor, Gerente, Directora y Admin pueden',
    (await imp(invR20, V1)).status === 403 && (await imp(inv, V1)).status === 403 && (await imp(staff, V1)).status === 403 && (await sup.post(I + '/catalogo/importar', { filas: V1 })).status === 200 && (await imp(ger, V1)).status === 200 && (await imp(await login('t_directora_operaciones'), V1)).status === 200);
  const prev = (await imp(ger, V1)).body;
  check('vista previa: 3 nuevos, 1 que se actualiza, 3 con error y ninguno inactivo', prev.vistaPrevia === true && prev.resumen.nuevas === 3 && prev.resumen.actualizan === 1 && prev.resumen.errores === 3 && prev.resumen.inactivas === 0, prev.resumen);
  const fila = (r, n) => r.filas.find((f) => f.n === n);
  check('los errores dicen qué pasa: falta el código, código repetido, falta la descripción', /Falta el código/.test(fila(prev, 5).detalle) && /repetido/.test(fila(prev, 6).detalle) && /Falta la descripción/.test(fila(prev, 7).detalle), [fila(prev, 5).detalle, fila(prev, 6).detalle, fila(prev, 7).detalle]);
  check('"Vasos 32 oz" ya existía sin código: se le pone el código en vez de duplicarlo', fila(prev, 2).estado === 'actualiza' && /conserva su stock/.test(fila(prev, 2).detalle), fila(prev, 2));
  check('"BALDE POCHOCLO 85 OZ" avisa que se parece a "Baldes" (sin código)', fila(prev, 1).estado === 'nueva' && /se parece a "Baldes"/.test(fila(prev, 1).detalle), fila(prev, 1).detalle);
  check('la vista previa no cambia nada', (await catalogo()).items.length === 3);
  const conf = await imp(ger, V1, { confirmar: true, mapeo: { codigo: 'Cod. Art.', producto: 'Descripción', categoria: 'Rubro' } });
  let cat = await catalogo();
  check('al confirmar: 3 productos nuevos con su código; quedan 2 sin código (Baldes y Tapas)', conf.status === 200 && cat.items.length === 6 && cat.resumen.activos === 4 && cat.resumen.sin_codigo === 2 && cat.items.find((p) => p.codigo === '1003').nombre === 'Gomitas Mogul', cat.resumen);
  check('"Vasos 32 oz" tomó el código 1002 y conserva su stock (500 en Depósito, 60 en Gaveta 1)', cat.items.find((p) => p.nombre === 'Vasos 32 oz').codigo === '1002' && item(await planilla(DEP), 'Vasos 32 oz').cantidad === 500 && item(await planilla(G1), 'Vasos 32 oz').cantidad === 60);
  check('el mapeo de columnas queda recordado para la próxima vez', (await ger.get(`${I}/importar/mapeo?sucursal_id=${R20.id}&tipo=catalogo`)).body.mapeo.codigo === 'Cod. Art.' && cat.mapeo.producto === 'Descripción', cat.mapeo);
  const baldeV = cat.items.find((p) => p.codigo === '1001');
  // Segunda importación: cambia un nombre y una categoría, y ya no viene el 1003.
  const V2 = [{ codigo: '1001', producto: 'BALDE POCHOCLO 85OZ', categoria: 'Pochoclo' }, { codigo: '1002', producto: 'Vasos 32 oz', categoria: 'Descartables' }, { codigo: '1004', producto: 'Coca 500', categoria: 'Bebidas' }];
  const prev2 = (await imp(ger, V2)).body;
  check('segunda importación: 1 actualizado (nombre y categoría), 2 sin cambios y 1 que pasa a inactivo', prev2.resumen.actualizan === 1 && prev2.resumen.iguales === 2 && prev2.resumen.inactivas === 1 && prev2.resumen.nuevas === 0 && prev2.filas.some((f) => f.estado === 'inactiva' && f.producto === 'Gomitas Mogul'), prev2.resumen);
  await imp(ger, V2, { confirmar: true });
  cat = await catalogo();
  const gom = cat.items.find((p) => p.codigo === '1003');
  check('el código existente se actualiza (mismo producto, nombre y categoría nuevos) y el que no vino queda inactivo, sin borrarse', cat.items.find((p) => p.codigo === '1001').id === baldeV.id && cat.items.find((p) => p.codigo === '1001').nombre === 'BALDE POCHOCLO 85OZ' && cat.items.find((p) => p.codigo === '1001').categoria === 'Pochoclo' && gom && gom.activo === false && cat.resumen.inactivos === 1, cat.resumen);
  check('los productos sin código no se desactivan al importar', cat.items.find((p) => p.nombre === 'Baldes').activo === true && cat.items.find((p) => p.nombre === 'Tapas').activo === true);
  check('un inactivo no aparece para elegir, y solo Supervisor para arriba lo reactiva', !(await adm.get(I + '/productos')).body.items.some((p) => p.nombre === 'Gomitas Mogul') && (await invR20.post(`${I}/catalogo/${gom.id}/reactivar`)).status === 403 && (await ger.post(`${I}/catalogo/${gom.id}/reactivar`)).status === 200 && (await prod('Gomitas Mogul')).activo === true);
  const malo = await imp(ger, [{ codigo: '', producto: 'x' }, { codigo: '', producto: 'y' }], { confirmar: true });
  check('un archivo sin ninguna fila válida no cambia nada (no deja el catálogo inactivo)', malo.status === 400 && (await catalogo()).resumen.activos === 4, [malo.status, (await catalogo()).resumen]);
  const V3 = [...V2, { codigo: '1003', producto: 'Gomitas Mogul', categoria: 'Golosinas' }, { codigo: '2001', producto: 'Coca 500' }];
  const prev3 = (await imp(ger, V3)).body;
  check('dos códigos con el mismo nombre: la fila queda con error', prev3.resumen.errores === 1 && /misma descripción|ya lo usa/.test(prev3.filas.find((f) => f.codigo === '2001').detalle), prev3.filas.find((f) => f.codigo === '2001'));

  titulo('2b. Vincular productos sin código');
  cat = await catalogo();
  const baldes = cat.items.find((p) => p.nombre === 'Baldes'); const tapas = cat.items.find((p) => p.nombre === 'Tapas');
  check('para "Baldes" se sugiere el producto del Excel que se le parece', (baldes.sugerencias || []).some((s) => s.codigo === '1001'), baldes.sugerencias);
  check('vincular: Staff de inventario 403', (await invR20.post(`${I}/catalogo/${baldes.id}/vincular`, { destino_id: baldeV.id })).status === 403);
  const vin = await ger.post(`${I}/catalogo/${baldes.id}/vincular`, { destino_id: baldeV.id });
  cat = await catalogo();
  const unido = cat.items.find((p) => p.id === baldes.id);
  check('al vincular, el producto que ya existía toma el código y el nombre del catálogo', vin.status === 200 && unido.codigo === '1001' && unido.nombre === 'BALDE POCHOCLO 85OZ' && unido.categoria === 'Pochoclo', unido);
  check('…y conserva su stock e historial (1.200 en Depósito, conteo de ayer en Candy arriba)', item(await planilla(DEP), 'BALDE POCHOCLO 85OZ').cantidad === 1200 && item(await planilla(CAR), 'BALDE POCHOCLO 85OZ').anterior === 100);
  check('el duplicado no queda en el catálogo (no se duplica el código) y no se puede vincular dos veces', !cat.items.some((p) => p.id === baldeV.id) && cat.items.filter((p) => p.codigo === '1001').length === 1 && (await ger.post(`${I}/catalogo/${baldes.id}/vincular`, { destino_id: baldeV.id })).status === 409);
  check('volver a importar el catálogo actualiza ese mismo producto (no crea otro)', (await imp(ger, V3.slice(0, 4))).body.resumen.nuevas === 0);
  const BALDE = 'BALDE POCHOCLO 85OZ';
  const coca = cat.items.find((p) => p.codigo === '1004'); const vasos = cat.items.find((p) => p.codigo === '1002');
  check('el código no se puede repetir al editar un producto a mano', (await adm.patch(`${I}/productos/${tapas.id}`, { codigo_externo: '1004' })).status === 409);

  // -------------------------------------------------------------------
  titulo('3. Productos por planilla (asignación)');
  let asg = (await invR20.get(`${I}/planillas/${DEP.id}/asignacion`)).body;
  check('el panel trae el catálogo activo con su código y en qué planillas está cada producto', asg.catalogo.length === 5 && asg.catalogo.find((p) => p.id === vasos.id).codigo === '1002' && asg.catalogo.find((p) => p.id === vasos.id).planillas.length === 3 && asg.asignados.length === 3 && asg.asignados.find((a) => a.id === baldes.id).cantidad === 1200, { cat: asg.catalogo.length, asig: asg.asignados });
  const guardarAsg = (u, p, ids, extra = {}) => put(u, `${I}/planillas/${p.id}/asignacion`, { producto_ids: ids, ...extra });
  const g1 = await guardarAsg(invR20, DEP, [coca.id, baldes.id, vasos.id, tapas.id, gom.id]);
  dep = await planilla(DEP);
  check('se asignan productos nuevos y se guarda el orden en que se cuentan', g1.status === 200 && g1.body.agregados === 2 && dep.items.map((i) => i.producto_id).join() === [coca.id, baldes.id, vasos.id, tapas.id, gom.id].join() && item(dep, 'Coca 500').cantidad === 0, dep.items.map((i) => i.nombre));
  check('la planilla muestra el código de cada producto', item(dep, 'Coca 500').codigo === '1004');
  const g2 = await guardarAsg(invR20, DEP, [coca.id, baldes.id, vasos.id, gom.id]);
  check('quitar un producto con stock pide confirmación (409 con el producto y su cantidad) y no quita nada', g2.status === 409 && g2.body.con_stock[0].nombre === 'Tapas' && g2.body.con_stock[0].cantidad === 80 && (await planilla(DEP)).items.length === 5, g2.body);
  const g3 = await guardarAsg(invR20, DEP, [coca.id, baldes.id, vasos.id, gom.id], { confirmar: true });
  dep = await planilla(DEP);
  check('con la confirmación se quita y queda en el historial de la planilla', g3.status === 200 && g3.body.quitados === 1 && dep.items.length === 4 && dep.cambios.some((c) => c.tipo === 'baja' && c.producto === 'Tapas' && c.antes === 80), dep.cambios.slice(0, 3));
  check('el Stock general sigue sumando todas las planillas (vasos: 500 + 60 + 40 del último conteo)', enStock(await stock(), 'Vasos 32 oz') === 600, enStock(await stock(), 'Vasos 32 oz'));
  check('permisos: otro complejo 403, Staff de Operaciones 403, un producto inactivo o inexistente 400', (await inv.get(`${I}/planillas/${DEP.id}/asignacion`)).status === 403 && (await guardarAsg(inv, DEP, [coca.id])).status === 403 && (await staff.get(`${I}/planillas/${DEP.id}/asignacion`)).status === 403 && (await guardarAsg(invR20, DEP, [coca.id, 999999])).status === 400);
  await guardarAsg(invR20, CAB, [baldes.id]);
  check('una planilla solo muestra sus productos asignados', (await planilla(CAB)).items.length === 1 && (await planilla(G1)).items.length === 1);

  // -------------------------------------------------------------------
  titulo('4. Transferencias entre planillas');
  const tr = (u, desde, hacia, items, extra = {}) => u.post(I + '/transferencias', { desde_planilla_id: desde.id, hacia_planilla_id: hacia.id, items, ...extra });
  const datos = (await invR20.get(`${I}/transferencias/datos?sucursal_id=${R20.id}`)).body;
  check('datos para transferir: cada planilla con lo disponible de sus productos (Candy = último conteo)', datos.planillas.find((p) => p.id === DEP.id).stock[baldes.id] === 1200 && datos.planillas.find((p) => p.id === CAR.id).stock[baldes.id] === 100 && datos.productos.find((p) => p.id === baldes.id).codigo === '1001' && datos.productos.find((p) => p.id === baldes.id).caja.n === 50, datos.planillas.map((p) => [p.nombre, p.stock]));
  const antes = await stock();
  const t1 = await tr(invR20, DEP, CAR, [{ producto_id: baldes.id, cantidad: 240 }], { nota: 'Para el fin de semana' });
  dep = await planilla(DEP); car = await planilla(CAR);
  check('240 baldes de Depósito a Candy arriba: Depósito baja de 1.200 a 960', t1.status === 200 && item(dep, BALDE).cantidad === 960, [t1.status, t1.body]);
  check('…y en Candy arriba aparece "Ingresó 240" sin tocar el conteo', item(car, BALDE).ingreso === 240 && item(car, BALDE).cantidad === null && item(car, BALDE).anterior === 100, item(car, BALDE));
  let s = await stock();
  check('Stock general: Depósito 960, Candy arriba 340 (conteo 100 + ingresó 240) y el total no cambia', enStock(s, BALDE, DEP) === 960 && enStock(s, BALDE, CAR) === 340 && enStock(s, BALDE) === enStock(antes, BALDE), [enStock(s, BALDE, DEP), enStock(s, BALDE, CAR), enStock(s, BALDE)]);
  check('queda en el historial de Depósito: "transferido a Candy arriba", 1.200 → 960', dep.cambios[0].tipo === 'transferencia' && dep.cambios[0].motivo === 'Transferido a Candy arriba' && dep.cambios[0].antes === 1200 && dep.cambios[0].despues === 960 && dep.cambios[0].por === invR20.user.name, dep.cambios[0]);
  const mas = await tr(invR20, DEP, CAR, [{ producto_id: baldes.id, cantidad: 961 }]);
  check('no se puede transferir más de lo que hay (409) y no se mueve nada', mas.status === 409 && /más de lo que hay/.test(mas.body.error) && item(await planilla(DEP), BALDE).cantidad === 960, mas.body);
  const st = [];
  for (const c of ['1,5', 0, -3, 'abc', '']) st.push((await tr(invR20, DEP, CAR, [{ producto_id: baldes.id, cantidad: c }])).status);
  check('solo cantidades enteras mayores a cero (1,5 / 0 / -3 / "abc" / vacío: 400)', st.every((x) => x === 400), st.join());
  check('misma planilla 400, planilla de otro complejo 400, sin productos 400, producto repetido 400, producto que no está en el origen 400',
    (await tr(invR20, DEP, DEP, [{ producto_id: baldes.id, cantidad: 1 }])).status === 400 && (await tr(adm, DEP, pl(AV, 'Cocina'), [{ producto_id: baldes.id, cantidad: 1 }])).status === 400 && (await tr(invR20, DEP, CAR, [])).status === 400
    && (await tr(invR20, DEP, CAR, [{ producto_id: baldes.id, cantidad: 1 }, { producto_id: baldes.id, cantidad: 2 }])).status === 400 && (await tr(invR20, DEP, CAR, [{ producto_id: tapas.id, cantidad: 1 }])).status === 400);
  check('permisos: Staff de inventario de otro complejo 403, Staff de Operaciones y Proyeccionista 403', (await tr(inv, DEP, CAR, [{ producto_id: baldes.id, cantidad: 1 }])).status === 403 && (await tr(staff, DEP, CAR, [{ producto_id: baldes.id, cantidad: 1 }])).status === 403 && (await tr(proy, DEP, CAR, [{ producto_id: baldes.id, cantidad: 1 }])).status === 403 && (await staff.get(`${I}/transferencias?sucursal_id=${R20.id}`)).status === 403);
  // Producto que todavía no está asignado a la planilla de destino.
  await put(invR20, `${I}/planillas/${DEP.id}/items`, { cambios: [{ producto_id: coca.id, cantidad: 30, motivo: 'Carga inicial' }] });
  const sinAsg = await tr(invR20, DEP, CAR, [{ producto_id: coca.id, cantidad: 10 }]);
  check('si el producto no está asignado al destino avisa (409 con la lista) y no mueve nada', sinAsg.status === 409 && sinAsg.body.faltan_asignar[0].nombre === 'Coca 500' && item(await planilla(DEP), 'Coca 500').cantidad === 30, sinAsg.body);
  const conAsg = await tr(invR20, DEP, CAR, [{ producto_id: coca.id, cantidad: 10 }], { asignar: [coca.id] });
  car = await planilla(CAR);
  check('al aceptar se asigna en el momento y se transfiere', conAsg.status === 200 && item(car, 'Coca 500').ingreso === 10 && item(await planilla(DEP), 'Coca 500').cantidad === 20, car.items.map((i) => [i.nombre, i.ingreso]));
  // Varios productos: o se mueve todo o nada.
  const atom = await tr(invR20, DEP, G1, [{ producto_id: vasos.id, cantidad: 100 }, { producto_id: baldes.id, cantidad: 5000 }], { asignar: [baldes.id] });
  check('varios productos en una transferencia: si uno no alcanza, no se mueve ninguno', atom.status === 409 && item(await planilla(DEP), 'Vasos 32 oz').cantidad === 500 && item(await planilla(G1), 'Vasos 32 oz').cantidad === 60 && (await planilla(G1)).items.length === 1);
  const varios = await tr(invR20, DEP, G1, [{ producto_id: vasos.id, cantidad: 100 }, { producto_id: baldes.id, cantidad: 60 }], { asignar: [baldes.id] });
  const g1d = await planilla(G1);
  check('entre dos planillas que se mantienen: resta en una y suma en la otra, producto por producto', varios.status === 200 && item(await planilla(DEP), 'Vasos 32 oz').cantidad === 400 && item(g1d, 'Vasos 32 oz').cantidad === 160 && item(g1d, BALDE).cantidad === 60 && item(await planilla(DEP), BALDE).cantidad === 900);
  check('…y queda en el historial de la que recibe ("Recibido de Depósito")', g1d.cambios.some((c) => c.tipo === 'transferencia' && c.motivo === 'Recibido de Depósito' && c.producto === 'Vasos 32 oz' && c.antes === 60 && c.despues === 160), g1d.cambios.slice(0, 3));

  titulo('4b. Candy: Ingresó, conteo y Salida');
  const guardado = await put(invR20, `${I}/planillas/${CAR.id}/conteo`, { items: [{ producto_id: baldes.id, cantidad: 150 }, { producto_id: vasos.id, cantidad: 30 }, { producto_id: coca.id, cantidad: 4 }] });
  car = await planilla(CAR);
  check('al guardar el conteo, la foto del día guarda el conteo (150) y lo que ingresó (240)', guardado.status === 200 && item(car, BALDE).cantidad === 150 && item(car, BALDE).ingreso === 240, item(car, BALDE));
  check('Salida = conteo anterior + ingresó − conteo actual: 100 + 240 − 150 = 190 (vasos: 40 + 0 − 30 = 10)', item(car, BALDE).salida === 190 && item(car, 'Vasos 32 oz').salida === 10, [item(car, BALDE).salida, item(car, 'Vasos 32 oz').salida]);
  check('sin conteo anterior de ese producto no se inventa la Salida', item(car, 'Coca 500').salida === null && item(car, 'Coca 500').ingreso === 10);
  s = await stock();
  check('con el conteo nuevo manda el conteo: Candy arriba queda en 150 y "Ingresó" vuelve a 0', enStock(s, BALDE, CAR) === 150 && item(car, BALDE).ingreso_proximo === 0, enStock(s, BALDE, CAR));
  const t2 = await tr(invR20, DEP, CAR, [{ producto_id: baldes.id, cantidad: 60 }]);
  car = await planilla(CAR);
  check('una transferencia hecha después de guardar cuenta para el conteo siguiente (no cambia la foto de hoy)', t2.status === 200 && item(car, BALDE).ingreso === 240 && item(car, BALDE).ingreso_proximo === 60 && item(car, BALDE).salida === 190 && enStock(await stock(), BALDE, CAR) === 210, item(car, BALDE));
  const corr = await put(invR20, `${I}/planillas/${CAR.id}/conteo`, { items: [{ producto_id: baldes.id, cantidad: 140 }] });
  car = await planilla(CAR);
  check('corregir el conteo de hoy no borra lo que ingresó después', corr.status === 200 && corr.body.corregido === true && item(car, BALDE).cantidad === 140 && item(car, BALDE).ingreso === 240 && item(car, BALDE).salida === 200 && item(car, BALDE).ingreso_proximo === 60, item(car, BALDE));
  const vuelta = await tr(invR20, CAR, DEP, [{ producto_id: baldes.id, cantidad: 201 }]);
  check('desde Candy no sale más de lo disponible (conteo 140 + ingresó 60 = 200)', vuelta.status === 409 && (await tr(invR20, CAR, DEP, [{ producto_id: vasos.id, cantidad: 5 }])).status === 200 && item(await planilla(CAR), 'Vasos 32 oz').ingreso_proximo === -5 && item(await planilla(DEP), 'Vasos 32 oz').cantidad === 405);

  titulo('4c. Anular y Movimientos');
  check('anular: Staff de inventario 403 (Supervisor para arriba)', (await invR20.post(`${I}/transferencias/${t2.body.id}/anular`)).status === 403 && (await staff.post(`${I}/transferencias/${t2.body.id}/anular`)).status === 403);
  const an1 = await ger.post(`${I}/transferencias/${t1.body.id}/anular`);
  check('no se anula si en el destino ya no hay stock suficiente para devolver (240 de 200): 409 y no cambia nada', an1.status === 409 && item(await planilla(DEP), BALDE).cantidad === 840, an1.body);
  const an2 = await ger.post(`${I}/transferencias/${t2.body.id}/anular`);
  check('anular genera el movimiento inverso: los 60 vuelven a Depósito y salen de Candy arriba', an2.status === 200 && item(await planilla(DEP), BALDE).cantidad === 900 && item(await planilla(CAR), BALDE).ingreso_proximo === 0, [an2.status, item(await planilla(DEP), BALDE).cantidad]);
  let mov = (await invR20.get(`${I}/transferencias?sucursal_id=${R20.id}`)).body;
  const orig = mov.items.find((t) => t.id === t2.body.id); const inversa = mov.items.find((t) => t.id === an2.body.id);
  check('no se borra nada: la original queda "anulada" y la inversa enlazada a ella', orig.anulada === true && orig.anulada_por === ger.user.name && inversa.es_anulacion === true && inversa.anula_id === orig.id && inversa.desde.id === CAR.id && inversa.hacia.id === DEP.id, [orig, inversa]);
  check('no se anula dos veces, ni se anula una anulación', (await ger.post(`${I}/transferencias/${t2.body.id}/anular`)).status === 409 && (await ger.post(`${I}/transferencias/${an2.body.id}/anular`)).status === 409);
  check('Movimientos: todas las transferencias del complejo, con quién, hora, nota y productos', mov.items.length === 6 && mov.items.find((t) => t.id === t1.body.id).nota === 'Para el fin de semana' && mov.items.find((t) => t.id === t1.body.id).por === invR20.user.name && /^\d\d:\d\d$/.test(mov.items[0].hora) && mov.items.find((t) => t.id === varios.body.id).items.length === 2, mov.items.length);
  const f = async (q) => (await invR20.get(`${I}/transferencias?sucursal_id=${R20.id}&${q}`)).body.items.length;
  check('filtros por planilla, producto, usuario y fecha', (await f(`planilla_id=${G1.id}`)) === 1 && (await f(`producto_id=${coca.id}`)) === 1 && (await f(`usuario=${ger.user.id}`)) === 1 && (await f(`from=${U.sumarDias(HOY, -3)}&to=${U.sumarDias(HOY, -1)}`)) === 0 && (await f(`from=${HOY}&to=${HOY}`)) === 6);
  check('el Gerente solo anula en sus complejos y el Staff ve "puede anular" en falso', mov.puede.anular === false && mov.items.every((t) => t.puede_anular === false) && (await ger.get(`${I}/transferencias?sucursal_id=${R20.id}`)).body.items.find((t) => t.id === t1.body.id).puede_anular === true && (await sup.post(`${I}/transferencias/${t1.body.id}/anular`)).status === 403);

  titulo('4d. Reportes de Inventario');
  const rep = await bajar(invR20, `/api/reports/export?module=inv_transferencias&sucursal_id=${R20.id}`);
  const hoja = (r, n) => (r.hojas.find((h) => h.name === n) || { rows: [] }).rows;
  check('Reportes → Inventario → Transferencias: Excel con el detalle, por planilla y por producto', rep.status === 200 && hoja(rep, 'Transferencias').length === 8 && hoja(rep, 'Por planilla').length > 1 && hoja(rep, 'Por producto').length > 1, rep.hojas.map((h) => [h.name, h.rows.length]));
  const filaDep = hoja(rep, 'Por planilla').find((r) => r[1] === 'Depósito');
  check('los totales no cuentan la transferencia anulada ni su anulación (Depósito: salieron 240 + 10 + 100 + 60 = 410; entraron 5)', filaDep && Number(filaDep[2]) === 410 && Number(filaDep[3]) === 5, filaDep);
  check('el reporte se puede filtrar por fecha y por producto', (await invR20.get(`/api/reports/data?module=inv_transferencias&sucursal_id=${R20.id}&q=coca`)).body.sheets[0].rows.length === 1 && (await invR20.get(`/api/reports/data?module=inv_transferencias&sucursal_id=${R20.id}&to=${U.sumarDias(HOY, -1)}`)).body.sheets[0].rows.length === 0 && (await invR20.get(`/api/reports/data?module=inv_transferencias&sucursal_id=${R20.id}&from=${HOY}`)).body.sheets[0].rows.length === 7);
  const repPl = await bajar(invR20, `/api/reports/export?module=inv_planillas&sucursal_id=${R20.id}`);
  const cont = hoja(repPl, 'Conteos diarios'); const hc = cont[0] || [];
  const fb = cont.find((r) => r[hc.indexOf('Producto')] === BALDE && Number(r[hc.indexOf('Cantidad')]) === 140);
  check('Reportes → Planillas → Conteos diarios trae las columnas "Ingresó" y "Salida"', hc.includes('Ingresó') && hc.includes('Salida') && fb && Number(fb[hc.indexOf('Ingresó')]) === 240 && Number(fb[hc.indexOf('Salida')]) === 200, [hc, fb]);
  check('Staff de Operaciones no ve el reporte', (await staff.get('/api/reports/data?module=inv_transferencias')).status === 403);
  const noVacio = await ger.post(`${I}/catalogo/${tapas.id}/vincular`, { destino_id: coca.id });
  check('no se vincula con un producto del Excel que ya tiene stock o movimientos (409)', noVacio.status === 409, noVacio.body);

  // -------------------------------------------------------------------
  titulo('5. Vencimientos: importar desde Excel');
  const pla = await bajar(invR20, `${I}/lotes/plantilla`);
  check('"Descargar plantilla": Excel con las columnas esperadas', pla.status === 200 && /spreadsheetml/.test(pla.tipo) && (pla.hojas[0].rows[0] || []).join('|') === 'Código|Producto|Fecha de vencimiento|Cantidad|Lote|Nota', pla.hojas[0] && pla.hojas[0].rows[0]);
  const impV = (u, filas, extra = {}) => u.post(I + '/lotes/importar', { sucursal_id: R20.id, filas, ...extra });
  const serial = Math.round(Date.parse(U.sumarDias(HOY, -10) + 'T00:00:00Z') / 86400000) + 25569; // fecha de Excel, hace 10 días
  const L1 = [
    { codigo: '1001', vencimiento: '15/01/2099', cantidad: 24, lote: 'L1', nota: 'Estante 2' },
    { codigo: '1004', vencimiento: '2099-02-01', cantidad: '12' },
    { codigo: 1004, vencimiento: serial, cantidad: 6 },
    { codigo: '9999', producto: 'Producto desconocido', vencimiento: '01/01/2099', cantidad: 5 },
    { codigo: '1001', vencimiento: '31/02/2099', cantidad: 1 },
    { codigo: '1001', vencimiento: '15/01/2099', cantidad: 24, lote: 'L1' },
    { codigo: '1002', vencimiento: U.sumarDias(HOY, 10), cantidad: '' },
    { producto: 'Vasos 32 oz', vencimiento: U.sumarDias(HOY, 10), cantidad: 8 },
  ];
  const pv = (await impV(invR20, L1)).body;
  check('vista previa: 4 lotes nuevos, 1 sin reconocer, 2 con error y 1 repetido', pv.vistaPrevia === true && pv.resumen.nuevas === 4 && pv.resumen.sin_producto === 1 && pv.resumen.errores === 2 && pv.resumen.iguales === 1, pv.resumen);
  check('acepta dd/mm/aaaa, aaaa-mm-dd y fecha de Excel; marca la fecha inválida y la ya vencida', fila(pv, 1).estado === 'nueva' && fila(pv, 2).estado === 'nueva' && fila(pv, 3).estado === 'nueva' && fila(pv, 3).aviso === true && /YA VENCIDO/.test(fila(pv, 3).detalle) && fila(pv, 5).estado === 'error' && /no es una fecha/.test(fila(pv, 5).detalle) && pv.resumen.vencidos === 1, [fila(pv, 3), fila(pv, 5)]);
  check('empareja por código (y por nombre si no hay código); lo que no reconoce queda para asociar a mano', fila(pv, 1).producto === BALDE && fila(pv, 8).producto === 'Vasos 32 oz' && fila(pv, 4).estado === 'sin_producto' && fila(pv, 7).estado === 'error', [fila(pv, 4), fila(pv, 8)]);
  const pv2 = (await impV(invR20, L1, { asociaciones: { 4: gom.id } })).body;
  check('al asociar a mano la fila sin reconocer pasa a importarse', pv2.resumen.nuevas === 5 && pv2.resumen.sin_producto === 0 && fila(pv2, 4).producto === 'Gomitas Mogul');
  const lotes = async () => (await invR20.get(`${I}/lotes?sucursal_id=${R20.id}`)).body;
  check('la vista previa no carga nada', (await lotes()).lotes.length === 0);
  const notifAntes = (await ger.get('/api/notifications')).body;
  const cf = await impV(invR20, L1, { confirmar: true, asociaciones: { 4: gom.id }, mapeo: { codigo: 'Código', vencimiento: 'Vto', cantidad: 'Cant.' } });
  let lo = await lotes();
  check('al confirmar se cargan los 5 lotes, con su lote y su nota', cf.status === 200 && lo.lotes.length === 5 && lo.lotes.some((l) => l.producto === BALDE && l.lote === 'L1' && l.nota === 'Estante 2' && l.cantidad === 24 && l.fecha_venc === '2099-01-15'), lo.lotes.map((l) => [l.producto, l.fecha_venc, l.lote]));
  check('se recalculan los colores: 1 vencido, 1 crítico (vence en 10 días) y 3 sin apuro', lo.kpis.vencidos === 1 && lo.kpis.criticos === 1 && lo.kpis.ok === 3, lo.kpis);
  const notifDesp = (await ger.get('/api/notifications')).body;
  const cuentaN = (x) => (Array.isArray(x) ? x : (x.items || x.notifications || [])).filter((n) => /Vencimientos/.test(n.title || '')).length;
  check('…y los avisos: llega una notificación de vencimientos al equipo del complejo', cf.body.avisos === 1 && cuentaN(notifDesp) === cuentaN(notifAntes) + 1, [cf.body.avisos, cuentaN(notifAntes), cuentaN(notifDesp)]);
  check('el mapeo de columnas queda recordado', (await invR20.get(`${I}/importar/mapeo?sucursal_id=${R20.id}&tipo=vencimientos`)).body.mapeo.vencimiento === 'Vto');
  const rep2 = await impV(invR20, L1.slice(0, 3), { confirmar: true });
  check('"Sumar lotes nuevos": mismo lote y fecha repetidos no se duplican', rep2.status === 400 && (await impV(invR20, L1.slice(0, 3))).body.resumen.iguales === 3 && (await lotes()).lotes.length === 5, rep2.body);
  const sumar = await impV(invR20, [{ codigo: '1001', vencimiento: '20/03/2099', cantidad: 10, lote: 'L2' }], { confirmar: true });
  check('"Sumar lotes nuevos" agrega sin tocar los que estaban', sumar.status === 200 && (await lotes()).lotes.filter((l) => l.producto === BALDE).length === 2);
  const prevR = (await impV(invR20, [{ codigo: '1001', vencimiento: '01/06/2099', cantidad: 50, lote: 'L3' }], { modo: 'reemplazar' })).body;
  const reem = await impV(invR20, [{ codigo: '1001', vencimiento: '01/06/2099', cantidad: 50, lote: 'L3' }], { modo: 'reemplazar', confirmar: true });
  lo = await lotes();
  check('"Reemplazar los lotes cargados de estos productos": avisa cuántos reemplaza y deja solo el nuevo de ese producto', prevR.resumen.reemplazan === 2 && reem.status === 200 && lo.lotes.filter((l) => l.producto === BALDE).length === 1 && lo.lotes.find((l) => l.producto === BALDE).lote === 'L3', lo.lotes.map((l) => [l.producto, l.lote]));
  check('…sin tocar los lotes de los demás productos', lo.lotes.filter((l) => l.producto === 'Coca 500').length === 2 && lo.lotes.length === 5);
  check('permisos: otro complejo 403, Staff de Operaciones 403', (await impV(inv, L1)).status === 403 && (await impV(staff, L1)).status === 403 && (await staff.get(`${I}/lotes/plantilla`)).status === 403);
  const repV = await bajar(invR20, `/api/reports/export?module=inv_vencimientos&sucursal_id=${R20.id}`);
  check('el reporte de Vencimientos incluye el lote', (hoja(repV, 'Lotes')[0] || []).includes('Lote') && hoja(repV, 'Lotes').some((r) => r.includes('L3')));

  // -------------------------------------------------------------------
  titulo('6. Proyección: Carga de DCP');
  const pm = (await adm.get(P + '/meta')).body;
  const pAV = pm.complejos.find((c) => c.name === 'Alto Verde'); const pAG = pm.complejos.find((c) => c.name === 'Alta Gracia');
  const sala = (c, n) => c.salas.find((x) => x.numero === n);
  const D = P + '/dcp';
  const lista = async (u, q = '') => (await u.get(`${D}?sucursal_id=${pAV.id}${q}`)).body;
  check('permisos para ver: Staff de Operaciones y Staff de inventario 403; sin sesión 401', (await staff.get(`${D}?sucursal_id=${pAV.id}`)).status === 403 && (await inv.get(`${D}?sucursal_id=${pAV.id}`)).status === 403 && (await fetch(BASE + D)).status === 401);
  const us = (await proy.get(`${D}/usuarios?sucursal_id=${pAV.id}`)).body;
  check('"quién lo recibe" ofrece a la gente de Proyección del complejo, con quien está cargando por defecto', us.yo === proy.user.id && us.usuarios.some((u) => u.id === proy.user.id) && us.usuarios.some((u) => u.id === sup.user.id) && !us.usuarios.some((u) => u.id === staff.user.id), us.usuarios.length);
  const DCP1 = 'Avatar3_FTR-1_S_ES-XX_AR_51_2K_20261201';
  const c1 = await proy.post(D, { sucursal_id: pAV.id, dcp: DCP1, numero_copia: '12', se_carga: true, nota: 'Llegó por correo', cargas: [{ clave: 'tms', cargado_en: HOY }, { clave: `s${sala(pAV, 1).id}` }, { clave: `s${sala(pAV, 2).id}` }] });
  const c2 = await proy.post(D, { sucursal_id: pAV.id, dcp: 'Corto institucional', fecha_ingreso: U.sumarDias(HOY, -2), se_carga: false });
  const c3 = await sup.post(D, { sucursal_id: pAV.id, dcp: 'Pelicula Dos', numero_copia: '3', recibido_por: proy.user.id, cargas: [{ clave: `s${sala(pAV, 3).id}` }] });
  let l = await lista(proy);
  const de = (x, id) => x.items.find((i) => i.id === id);
  check('el Proyeccionista y el Supervisor registran ingresos; quien recibe queda precargado con quien carga', c1.status === 200 && c2.status === 200 && c3.status === 200 && l.items.length === 3 && de(l, c1.body.id).recibio === proy.user.name && de(l, c1.body.id).fecha_ingreso === HOY && de(l, c1.body.id).numero_copia === '12' && de(l, c3.body.id).recibio === proy.user.name, l.items.map((i) => [i.dcp, i.recibio]));
  check('estados: Cargando (algunas salas), No se carga y Recibido', de(l, c1.body.id).estado === 'cargando' && de(l, c2.body.id).estado === 'no_se_carga' && de(l, c2.body.id).cargas.length === 0 && de(l, c3.body.id).estado === 'recibido' && l.cuentas.cargando === 1 && l.cuentas.recibido === 1 && l.cuentas.no_se_carga === 1, l.cuentas);
  check('cada carga dice si está cargada, cuándo y quién; el TMS va primero', de(l, c1.body.id).cargas.map((c) => c.nombre).join() === 'TMS,Sala 1,Sala 2' && de(l, c1.body.id).cargas[0].cargado_en === HOY && de(l, c1.body.id).cargas[0].cargado_por === proy.user.name && de(l, c1.body.id).cargas[1].cargado_en === null, de(l, c1.body.id).cargas);
  check('validaciones: sin nombre 400, fecha de ingreso futura 400, sala de otro complejo 400, fecha de carga futura 400', (await proy.post(D, { sucursal_id: pAV.id, dcp: ' ' })).status === 400 && (await proy.post(D, { sucursal_id: pAV.id, dcp: 'X', fecha_ingreso: U.sumarDias(HOY, 2) })).status === 400
    && (await proy.post(D, { sucursal_id: pAV.id, dcp: 'X', cargas: [{ clave: `s${sala(pAG, 1).id}` }] })).status === 400 && (await proy.post(D, { sucursal_id: pAV.id, dcp: 'X', cargas: [{ clave: 'tms', cargado_en: U.sumarDias(HOY, 1) }] })).status === 400);
  const tilde = (u, id, clave, body = {}) => put(u, `${D}/${id}/cargas/${clave}`, body);
  const k1 = await tilde(proy, c1.body.id, `s${sala(pAV, 1).id}`, { cargado: true, sumar_contenido: true });
  const servidores = async () => (await adm.get(`${P}/servidores?sucursal_id=${pAV.id}`)).body.servidores;
  const enSala = async (n) => ((await servidores()).find((x) => x.tipo === 'sala' && x.sala_numero === n) || { contenidos: [] }).contenidos.filter((x) => x.dcp === U.normDcp(DCP1));
  check('tildar una sala desde la tarjeta la marca como cargada (hoy, por quien la tilda)', k1.status === 200 && k1.body.estado === 'cargando' && k1.body.cargas[1].cargado_en === HOY && k1.body.cargas[1].cargado_por === proy.user.name, k1.body);
  check('…y al aceptar la oferta se suma al Contenido de servidores de esa sala', k1.body.sumado === true && (await enSala(1)).length === 1 && k1.body.cargas[1].en_servidor === true, (await enSala(1)).length);
  const k1b = await tilde(proy, c1.body.id, `s${sala(pAV, 1).id}`, { cargado: true, sumar_contenido: true });
  check('si ya estaba en el servidor no se carga dos veces', k1b.body.sumado === false && (await enSala(1)).length === 1);
  const k2 = await tilde(proy, c1.body.id, `s${sala(pAV, 2).id}`, { cargado: true });
  check('con todas las salas elegidas cargadas pasa a Cargado (sin sumar al servidor si no se pidió)', k2.body.estado === 'cargado' && (await enSala(2)).length === 0 && k2.body.cargas[2].en_servidor === false, k2.body.estado);
  const k3 = await tilde(proy, c1.body.id, `s${sala(pAV, 2).id}`, { cargado: false });
  check('se puede destildar: vuelve a Cargando y la sala queda pendiente', k3.body.estado === 'cargando' && k3.body.cargas[2].cargado_en === null);
  const k4 = await tilde(proy, c2.body.id, 'tms', { cargado: true });
  check('tildar un destino que no estaba elegido lo agrega (y un "No se carga" pasa a cargarse)', k4.status === 200 && k4.body.estado === 'cargado' && k4.body.cargas.length === 1);
  check('una sala que no existe o es de otro complejo: 404', (await tilde(proy, c1.body.id, 's999999')).status === 404 && (await tilde(proy, c1.body.id, `s${sala(pAG, 1).id}`)).status === 404);
  const ed = await proy.patch(`${D}/${c3.body.id}`, { numero_copia: '4', cargas: [{ clave: `s${sala(pAV, 3).id}`, cargado_en: U.sumarDias(HOY, -1) }, { clave: 'tms' }] });
  l = await lista(proy);
  check('editar: cambia el nº de copia y las salas, con fecha de carga por sala', ed.status === 200 && de(l, c3.body.id).numero_copia === '4' && de(l, c3.body.id).estado === 'cargando' && de(l, c3.body.id).cargas.find((c) => c.clave !== 'tms').cargado_en === U.sumarDias(HOY, -1), de(l, c3.body.id));
  check('filtros: estado, sala, fechas y buscador (por nombre o nº de copia)', (await lista(proy, '&estado=cargando')).items.length === 2 && (await lista(proy, `&destino=s${sala(pAV, 3).id}`)).items.length === 1 && (await lista(proy, '&destino=tms')).items.length === 3
    && (await lista(proy, `&from=${HOY}`)).items.length === 2 && (await lista(proy, `&to=${U.sumarDias(HOY, -1)}`)).items.length === 1 && (await lista(proy, '&q=avatar')).items.length === 1 && (await lista(proy, '&q=institucional')).items.length === 1);
  const cAG = await adm.post(D, { sucursal_id: pAG.id, dcp: 'DCP de Alta Gracia' });
  check('alcance: el Proyeccionista de Alto Verde no ve ni toca otro complejo (403)', (await proy.get(`${D}?sucursal_id=${pAG.id}`)).status === 403 && (await proy.post(D, { sucursal_id: pAG.id, dcp: 'X' })).status === 403 && (await proy.patch(`${D}/${cAG.body.id}`, { nota: 'x' })).status === 403 && (await tilde(proy, cAG.body.id, 'tms')).status === 403);
  const todos = await adm.get(`${D}?sucursal_id=all`);
  check('Dirección y Administración ven todos los complejos; el resto no', todos.status === 200 && todos.body.todos === true && todos.body.items.length === 4 && todos.body.items.some((i) => i.complejo === 'Alta Gracia') && (await (await login('t_directora_operaciones')).get(`${D}?sucursal_id=all`)).status === 200 && (await ger.get(`${D}?sucursal_id=all`)).status === 403 && (await proy.get(`${D}?sucursal_id=all`)).status === 403);
  check('borrar: Proyeccionista y Supervisor 403; Gerente, Directora y Admin sí', l.puede.borrar === false && l.puede.editar === true && (await proy.del(`${D}/${c2.body.id}`)).status === 403 && (await sup.del(`${D}/${c2.body.id}`)).status === 403 && (await ger.del(`${D}/${c2.body.id}`)).status === 200 && (await lista(proy)).items.length === 2 && (await adm.del(`${D}/${cAG.body.id}`)).status === 200);
  const ini = (await proy.get(`${P}/inicio?sucursal_id=${pAV.id}`)).body;
  check('el Inicio de Proyección cuenta los DCP ingresados y los que falta terminar de cargar', ini.resumen.dcp && ini.resumen.dcp.total === 2 && ini.resumen.dcp.pendientes === 2, ini.resumen.dcp);
  const repD = await bajar(proy, `/api/reports/export?module=proy_dcp&sucursal_id=${pAV.id}`);
  const hd = hoja(repD, 'DCP ingresados');
  const filaA = hd.find((r) => r[1] === DCP1);
  check('Reportes → Proyección → Carga de DCP: copia, quién recibió y en qué salas se cargó', repD.status === 200 && hd.length === 3 && filaA && String(filaA[2]) === '12' && filaA[4] === proy.user.name && filaA[6] === 'Cargando' && filaA[7] === 'TMS, Sala 1' && filaA[8] === 'Sala 2' && hoja(repD, 'Cargas por sala').length === 6, [filaA, hoja(repD, 'Cargas por sala').length]);
  check('el reporte filtra por fechas y respeta el complejo; Staff de Operaciones no lo ve', (await proy.get(`/api/reports/data?module=proy_dcp&sucursal_id=${pAV.id}&to=${U.sumarDias(HOY, -1)}`)).body.sheets[0].rows.length === 0 && (await proy.get(`/api/reports/data?module=proy_dcp&sucursal_id=${pAV.id}&from=${HOY}`)).body.sheets[0].rows.length === 2 && (await proy.get(`/api/reports/data?module=proy_dcp&sucursal_id=${pAG.id}`)).body.sheets[0].rows.length === 0 && (await staff.get('/api/reports/data?module=proy_dcp')).status === 403);

  console.log(`\nRESULTADO API: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FALLA error inesperado: ' + e.stack); process.exit(1); });
