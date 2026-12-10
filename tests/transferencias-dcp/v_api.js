// Pruebas de la API: transferencias entre planillas, importar productos
// desde Excel, asignar y mover productos, importación de vencimientos y
// Carga de DCP. Contra un servidor de prueba (base SQLite nueva preparada con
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
  const asignacion = async (u = adm) => (await u.get(`${I}/asignacion?sucursal_id=${R20.id}`)).body;
  const productos = async () => (await asignacion()).productos;
  const prod = async (nombre) => (await productos()).find((p) => p.nombre === nombre);

  // -------------------------------------------------------------------
  titulo('1. Migración: lo que ya estaba en cada planilla queda asignado');
  let dep = await planilla(DEP); let car = await planilla(CAR);
  check('Depósito conserva sus 3 productos y sus cantidades (1.200 baldes, 500 vasos, 80 tapas)', dep.items.length === 3 && item(dep, 'Baldes').cantidad === 1200 && item(dep, 'Vasos 32 oz').cantidad === 500 && item(dep, 'Tapas').cantidad === 80, dep.items.map((i) => [i.nombre, i.cantidad]));
  check('Candy arriba conserva sus 2 productos, con el conteo de ayer como pista', car.items.length === 2 && item(car, 'Baldes').anterior === 100 && item(car, 'Vasos 32 oz').anterior === 40, car.items);
  check('una planilla que no tenía productos sigue vacía', (await planilla(CAB)).items.length === 0);
  const s0 = await stock();
  check('Stock general: baldes 1.200 en Depósito + 100 en Candy arriba = 1.300', enStock(s0, 'Baldes') === 1300 && enStock(s0, 'Baldes', DEP) === 1200 && enStock(s0, 'Baldes', CAR) === 100, [enStock(s0, 'Baldes')]);

  // -------------------------------------------------------------------
  titulo('2. Importar Excel desde Planillas (Código / Descripción / Conteo)');
  const crear = await adm.post(I + '/productos', { nombre: 'Producto a mano', categoria: 'Insumos' });
  check('no se crean productos a mano: POST /productos responde 410 y no crea nada', crear.status === 410 && !(await prod('Producto a mano')), crear.status);
  check('la vista Catálogo ya no existe: sus rutas responden 404', (await adm.get(`${I}/catalogo?sucursal_id=${R20.id}`)).status === 404 && (await adm.post(`${I}/catalogo/importar`, { filas: [] })).status === 404 && (await adm.post(`${I}/catalogo/1/vincular`, {})).status === 404 && (await adm.post(`${I}/catalogo/1/reactivar`, {})).status === 404);
  const V1 = [
    { codigo: '1001', descripcion: 'Baldes', conteo: 999 },
    { codigo: 1002, descripcion: 'Vasos 32 oz', conteo: 5 },
    { codigo: '1003', descripcion: 'Gomitas Mogul', conteo: 191 },
    { codigo: '1004', descripcion: 'Coca 500' },
    { codigo: '', descripcion: 'Fila sin código' },
    { codigo: '1003', descripcion: 'Código repetido' },
    { codigo: '1005', descripcion: '' },
  ];
  const imp = (u, filas, extra = {}) => u.post(I + '/productos/importar', { sucursal_id: R20.id, filas, ...extra });
  check('importar: Staff de inventario 403; Staff de Operaciones 403; Supervisor, Gerente, Directora y Admin pueden',
    (await imp(invR20, V1)).status === 403 && (await imp(inv, V1)).status === 403 && (await imp(staff, V1)).status === 403 && (await sup.post(I + '/productos/importar', { sucursal_id: AV.id, filas: V1 })).status === 200 && (await imp(ger, V1)).status === 200 && (await imp(await login('t_directora_operaciones'), V1)).status === 200 && (await imp(adm, V1)).status === 200);
  const prev = (await imp(ger, V1)).body;
  check('vista previa: 2 nuevos, 2 que se actualizan y 3 con error', prev.vistaPrevia === true && prev.resumen.nuevas === 2 && prev.resumen.actualizan === 2 && prev.resumen.errores === 3 && prev.resumen.total === 4, prev.resumen);
  const fila = (r, n) => r.filas.find((f) => f.n === n);
  check('los errores dicen qué pasa: falta el código, código repetido, falta la descripción', /Falta el código/.test(fila(prev, 5).detalle) && /repetido/.test(fila(prev, 6).detalle) && /Falta la descripción/.test(fila(prev, 7).detalle), [fila(prev, 5).detalle, fila(prev, 6).detalle, fila(prev, 7).detalle]);
  check('"Baldes" y "Vasos 32 oz" ya existían sin código: se les pone el código en vez de duplicarlos', fila(prev, 1).estado === 'actualiza' && fila(prev, 2).estado === 'actualiza' && /conserva su stock/.test(fila(prev, 2).detalle), fila(prev, 2));
  check('un código nuevo crea el producto, todavía sin planilla', fila(prev, 3).estado === 'nueva' && /sin asignar/.test(fila(prev, 3).detalle), fila(prev, 3));
  check('la vista previa no cambia nada', (await productos()).length === 3);
  const conf = await imp(ger, V1, { confirmar: true, mapeo: { codigo: 'Código', descripcion: 'Descripción', conteo: 'Conteo' } });
  let cat = await productos();
  check('al confirmar quedan 5 productos; los 2 nuevos, sin asignar', conf.status === 200 && cat.length === 5 && conf.body.sin_asignar === 2 && cat.find((p) => p.codigo === '1003').nombre === 'Gomitas Mogul' && cat.find((p) => p.codigo === '1003').planillas.length === 0 && cat.find((p) => p.codigo === '1004').planillas.length === 0, [conf.status, conf.body.sin_asignar, cat.length]);
  check('el Conteo se ignora por defecto: no se toca el stock (Baldes 1.200 y Vasos 500 en Depósito, 60 en Gaveta 1)', item(await planilla(DEP), 'Baldes').cantidad === 1200 && item(await planilla(DEP), 'Vasos 32 oz').cantidad === 500 && item(await planilla(G1), 'Vasos 32 oz').cantidad === 60 && (await planilla(G1)).items.length === 1);
  check('"Baldes" tomó el código 1001 y "Vasos 32 oz" el 1002 (mismos productos, con sus planillas)', cat.find((p) => p.nombre === 'Baldes').codigo === '1001' && cat.find((p) => p.nombre === 'Vasos 32 oz').codigo === '1002' && cat.find((p) => p.nombre === 'Vasos 32 oz').planillas.length === 3);
  check('el mapeo de columnas queda recordado para la próxima vez', (await ger.get(`${I}/importar/mapeo?sucursal_id=${R20.id}&tipo=productos`)).body.mapeo.descripcion === 'Descripción');
  // Segunda importación: cambia una descripción y ya no viene el 1003.
  const V2 = [{ codigo: '1001', descripcion: 'BALDE POCHOCLO 85OZ' }, { codigo: '1002', descripcion: 'Vasos 32 oz' }, { codigo: '1004', descripcion: 'Coca 500' }];
  const prev2 = (await imp(ger, V2)).body;
  check('segunda importación: 1 actualizado (cambió la descripción) y 2 sin cambios', prev2.resumen.actualizan === 1 && prev2.resumen.iguales === 2 && prev2.resumen.nuevas === 0 && /descripción: "Baldes"/.test(fila(prev2, 1).detalle), prev2.resumen);
  const idBaldes = cat.find((p) => p.codigo === '1001').id;
  await imp(ger, V2, { confirmar: true });
  cat = await productos();
  check('el código que ya existe actualiza la descripción del mismo producto', cat.find((p) => p.codigo === '1001').id === idBaldes && cat.find((p) => p.codigo === '1001').nombre === 'BALDE POCHOCLO 85OZ');
  check('lo que no viene en el Excel no se toca: "Gomitas Mogul" sigue activo y "Tapas" (sin código) también', cat.length === 5 && cat.some((p) => p.codigo === '1003') && cat.some((p) => p.nombre === 'Tapas' && !p.codigo));
  check('…y nunca se toca el stock ni las asignaciones (1.200 en Depósito, conteo de ayer en Candy arriba)', item(await planilla(DEP), 'BALDE POCHOCLO 85OZ').cantidad === 1200 && item(await planilla(CAR), 'BALDE POCHOCLO 85OZ').anterior === 100);
  const malo = await imp(ger, [{ codigo: '', descripcion: 'x' }, { codigo: '', descripcion: 'y' }], { confirmar: true });
  check('un archivo sin ninguna fila válida no cambia nada (400)', malo.status === 400 && (await productos()).length === 5, malo.status);
  const prev3 = (await imp(ger, [...V2, { codigo: '2001', descripcion: 'Coca 500' }])).body;
  check('dos códigos con la misma descripción: la fila queda con error', prev3.resumen.errores === 1 && /descripción/.test(prev3.filas.find((f) => f.codigo === '2001').detalle), prev3.filas.find((f) => f.codigo === '2001'));
  check('el Conteo de una planilla diaria no se carga desde el Excel (400)', (await imp(ger, V2, { planilla_id: CAR.id })).status === 400 && (await imp(adm, V2, { planilla_id: pl(AV, 'Cocina').id })).status === 400);
  const BALDE = 'BALDE POCHOCLO 85OZ';
  const baldes = cat.find((p) => p.codigo === '1001'); const tapas = cat.find((p) => p.nombre === 'Tapas'); const gom = cat.find((p) => p.codigo === '1003');
  const coca = cat.find((p) => p.codigo === '1004'); const vasos = cat.find((p) => p.codigo === '1002');
  check('el código no se puede repetir al editar un producto a mano', (await adm.patch(`${I}/productos/${tapas.id}`, { codigo_externo: '1004' })).status === 409);

  // -------------------------------------------------------------------
  titulo('3. Asignar productos a las planillas');
  let asg = await asignacion(invR20);
  check('la pantalla trae todos los productos con su código y en qué planillas está cada uno', asg.productos.length === 5 && asg.productos.find((p) => p.id === vasos.id).codigo === '1002' && asg.productos.find((p) => p.id === vasos.id).planillas.length === 3 && asg.sin_asignar === 2, { n: asg.productos.length, sin: asg.sin_asignar });
  check('…y lo que tiene cada planilla, en su orden y con su cantidad', asg.planillas.find((p) => p.id === DEP.id).productos.length === 3 && asg.planillas.find((p) => p.id === DEP.id).productos.find((a) => a.id === baldes.id).cantidad === 1200 && asg.planillas.find((p) => p.id === CAB.id).productos.length === 0, asg.planillas.map((p) => [p.nombre, p.productos.length]));
  check('"importar" solo para Supervisor en adelante', asg.puede.importar === false && (await asignacion(ger)).puede.importar === true);
  const agregar = (u, p, ids) => u.post(`${I}/planillas/${p.id}/asignacion/agregar`, { producto_ids: ids });
  const a1 = await agregar(invR20, DEP, [coca.id, gom.id, vasos.id]);
  dep = await planilla(DEP);
  check('se tildan varios y se agregan a la planilla elegida (los que ya estaban no se duplican)', a1.status === 200 && a1.body.agregados === 2 && a1.body.ya_estaban === 1 && dep.items.length === 5 && item(dep, 'Coca 500').cantidad === 0, a1.body);
  check('lo asignado queda fijo: la planilla los muestra, con su código, sin volver a elegirlos', item(await planilla(DEP), 'Coca 500').codigo === '1004' && (await asignacion(invR20)).sin_asignar === 0);
  const a2 = await agregar(invR20, CAB, [baldes.id]);
  asg = await asignacion(invR20);
  check('un producto puede estar en más de una planilla (baldes en Depósito, Candy arriba y Candy abajo)', a2.status === 200 && asg.productos.find((p) => p.id === baldes.id).planillas.length === 3 && (await planilla(CAB)).items.length === 1);
  const guardarAsg = (u, p, ids, extra = {}) => put(u, `${I}/planillas/${p.id}/asignacion`, { producto_ids: ids, ...extra });
  const g1 = await guardarAsg(invR20, DEP, [coca.id, baldes.id, vasos.id, tapas.id, gom.id]);
  dep = await planilla(DEP);
  check('"En esta planilla": se guarda el orden de conteo', g1.status === 200 && g1.body.agregados === 0 && dep.items.map((i) => i.producto_id).join() === [coca.id, baldes.id, vasos.id, tapas.id, gom.id].join(), dep.items.map((i) => i.nombre));
  const g2 = await guardarAsg(invR20, DEP, [coca.id, baldes.id, vasos.id, gom.id]);
  check('quitar un producto con stock pide confirmación (409 con el producto y su cantidad) y no quita nada', g2.status === 409 && g2.body.con_stock[0].nombre === 'Tapas' && g2.body.con_stock[0].cantidad === 80 && (await planilla(DEP)).items.length === 5, g2.body);
  const g3 = await guardarAsg(invR20, DEP, [coca.id, baldes.id, vasos.id, gom.id], { confirmar: true });
  dep = await planilla(DEP);
  check('con la confirmación se quita y queda en el historial de la planilla', g3.status === 200 && g3.body.quitados === 1 && dep.items.length === 4 && dep.cambios.some((c) => c.tipo === 'baja' && c.producto === 'Tapas' && c.antes === 80), dep.cambios.slice(0, 3));
  check('el Stock general sigue sumando todas las planillas (vasos: 500 + 60 + 40 del último conteo)', enStock(await stock(), 'Vasos 32 oz') === 600, enStock(await stock(), 'Vasos 32 oz'));
  check('permisos: otro complejo 403, Staff de Operaciones 403, un producto inactivo o inexistente 400, sin productos 400', (await inv.get(`${I}/asignacion?sucursal_id=${R20.id}`)).status === 403 && (await agregar(inv, DEP, [coca.id])).status === 403 && (await guardarAsg(inv, DEP, [coca.id])).status === 403 && (await staff.get(`${I}/asignacion?sucursal_id=${R20.id}`)).status === 403 && (await agregar(invR20, DEP, [999999])).status === 400 && (await guardarAsg(invR20, DEP, [coca.id, 999999])).status === 400 && (await agregar(invR20, DEP, [])).status === 400);
  check('una planilla solo muestra sus productos asignados', (await planilla(CAB)).items.length === 1 && (await planilla(G1)).items.length === 1);

  // -------------------------------------------------------------------
  titulo('4. Transferencias entre planillas');
  const tr = (u, desde, hacia, items, extra = {}) => u.post(I + '/transferencias', { desde_planilla_id: desde.id, hacia_planilla_id: hacia.id, items, ...extra });
  const datos = (await invR20.get(`${I}/transferencias/datos?sucursal_id=${R20.id}`)).body;
  check('datos para transferir: cada planilla con lo disponible de sus productos (Candy = último conteo)', datos.planillas.find((p) => p.id === DEP.id).stock[baldes.id] === 1200 && datos.planillas.find((p) => p.id === CAR.id).stock[baldes.id] === 100 && datos.productos.find((p) => p.id === baldes.id).codigo === '1001', datos.planillas.map((p) => [p.nombre, p.stock]));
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
  // -------------------------------------------------------------------
  titulo('4e. Mover productos (cambian de planilla)');
  const mover = (u, desde, hacia, ids) => u.post(`${I}/planillas/${desde.id}/mover`, { hacia_planilla_id: hacia.id, producto_ids: ids });
  const totalAntes = { baldes: enStock(await stock(), BALDE), vasos: enStock(await stock(), 'Vasos 32 oz'), coca: enStock(await stock(), 'Coca 500') };
  const depB = item(await planilla(DEP), BALDE).cantidad; const g1B = item(await planilla(G1), BALDE).cantidad;
  const mv1 = await mover(invR20, G1, DEP, [baldes.id]);
  let g1p = await planilla(G1); dep = await planilla(DEP);
  check('mover baldes de Gaveta 1 a Depósito: dejan de estar en Gaveta 1', mv1.status === 200 && mv1.body.movidos === 1 && mv1.body.unidades === g1B && !item(g1p, BALDE), [mv1.status, mv1.body]);
  check('…y el destino, que ya los tenía, suma la cantidad (resta en origen, suma en destino)', item(dep, BALDE).cantidad === depB + g1B && enStock(await stock(), BALDE) === totalAntes.baldes, [depB, g1B, item(dep, BALDE).cantidad]);
  check('queda en el historial de las dos planillas ("Movido a Depósito" / "Movido desde Gaveta 1")', g1p.cambios.some((c) => c.tipo === 'transferencia' && c.motivo === 'Movido a Depósito' && c.antes === g1B && c.despues === 0 && c.por === invR20.user.name) && dep.cambios.some((c) => c.tipo === 'transferencia' && c.motivo === 'Movido desde Gaveta 1' && c.despues === depB + g1B), [g1p.cambios[0], dep.cambios[0]]);
  const cocaDep = item(dep, 'Coca 500').cantidad;
  const mv2 = await mover(invR20, DEP, G1, [coca.id, gom.id]);
  g1p = await planilla(G1); dep = await planilla(DEP);
  check('varios a la vez, a una planilla que no los tenía: pasan con su cantidad (también el que está en 0)', mv2.status === 200 && mv2.body.movidos === 2 && mv2.body.unidades === cocaDep && item(g1p, 'Coca 500').cantidad === cocaDep && item(g1p, 'Gomitas Mogul').cantidad === 0 && !item(dep, 'Coca 500') && !item(dep, 'Gomitas Mogul'), [mv2.body, g1p.items.map((i) => [i.nombre, i.cantidad])]);
  check('el que no tenía cantidad también queda en el historial de las dos', g1p.cambios.some((c) => c.producto === 'Gomitas Mogul' && c.motivo === 'Movido desde Depósito') && dep.cambios.some((c) => c.producto === 'Gomitas Mogul' && c.motivo === 'Movido a Gaveta 1'));
  check('en la pantalla de asignación el producto ahora figura solo en la planilla de destino', (await asignacion(invR20)).productos.find((p) => p.id === gom.id).planillas.join() === String(G1.id));
  // Desde una planilla diaria: lo disponible es el último conteo + lo que ingresó.
  const vasosCar = (await invR20.get(`${I}/transferencias/datos?sucursal_id=${R20.id}`)).body.planillas.find((p) => p.id === CAR.id).stock[vasos.id];
  const vasosG1 = item(g1p, 'Vasos 32 oz').cantidad;
  const mv3 = await mover(invR20, CAR, G1, [vasos.id]);
  car = await planilla(CAR); s = await stock();
  check('desde Candy (diaria): sale con lo disponible y deja de contarse ahí', mv3.status === 200 && mv3.body.unidades === vasosCar && !item(car, 'Vasos 32 oz') && item(await planilla(G1), 'Vasos 32 oz').cantidad === vasosG1 + vasosCar, [vasosCar, mv3.body]);
  check('…sin duplicar stock: Candy arriba queda en 0 de ese producto y el total no cambia', !enStock(s, 'Vasos 32 oz', CAR) && enStock(s, 'Vasos 32 oz') === totalAntes.vasos, [enStock(s, 'Vasos 32 oz', CAR), enStock(s, 'Vasos 32 oz'), totalAntes.vasos]);
  const mv4 = await mover(invR20, G1, CAR, [coca.id]);
  car = await planilla(CAR);
  check('hacia Candy (diaria): entra como "Ingresó" para el próximo conteo', mv4.status === 200 && item(car, 'Coca 500').ingreso_proximo === cocaDep && !item(await planilla(G1), 'Coca 500') && enStock(await stock(), 'Coca 500') === totalAntes.coca, item(car, 'Coca 500'));
  check('validaciones: misma planilla 400, otro complejo 400, sin productos 400, producto que no está en el origen 409',
    (await mover(invR20, DEP, DEP, [baldes.id])).status === 400 && (await mover(adm, DEP, pl(AV, 'Cocina'), [baldes.id])).status === 400 && (await mover(invR20, DEP, G1, [])).status === 400 && (await mover(invR20, DEP, G1, [coca.id])).status === 409);
  check('permisos: Staff de inventario de otro complejo 403, Staff de Operaciones y Proyeccionista 403', (await mover(inv, DEP, G1, [baldes.id])).status === 403 && (await mover(staff, DEP, G1, [baldes.id])).status === 403 && (await mover(proy, DEP, G1, [baldes.id])).status === 403);
  mov = (await invR20.get(`${I}/transferencias?sucursal_id=${R20.id}`)).body;
  check('también queda en Movimientos, con la nota "Mover productos"', mov.items.filter((t) => /^Mover productos/.test(t.nota || '')).length === 4 && mov.items.find((t) => t.id === mv1.body.transferencia_id).desde.id === G1.id, mov.items.slice(0, 4).map((t) => t.nota));

  titulo('4f. Importar Excel: usar el Conteo como cantidad de una planilla');
  const VC = [{ codigo: '1002', descripcion: 'Vasos 32 oz', conteo: 75 }, { codigo: '1003', descripcion: 'Gomitas Mogul', conteo: '12' }, { codigo: '1004', descripcion: 'Coca 500', conteo: '' }, { codigo: '1001', descripcion: BALDE, conteo: 'muchos' }, { codigo: '3001', descripcion: 'AGUA MINERAL', conteo: 191 }];
  const vg1 = item(await planilla(G1), 'Vasos 32 oz').cantidad;
  const pc = (await imp(ger, VC, { planilla_id: G1.id, modo: 'reemplazar' })).body;
  check('vista previa con planilla: muestra antes → después, lo que se agrega y el conteo que no es un número', pc.planilla.nombre === 'Gaveta 1' && new RegExp(`Gaveta 1: ${vg1} → 75`).test(fila(pc, 1).detalle) && /Gaveta 1: 0 → 12/.test(fila(pc, 2).detalle) && fila(pc, 3).estado === 'igual' && fila(pc, 4).estado === 'error' && /no es un número/.test(fila(pc, 4).detalle) && fila(pc, 5).estado === 'nueva' && /se agrega con 191/.test(fila(pc, 5).detalle) && pc.resumen.con_cantidad === 3, pc.filas.map((f) => [f.estado, f.detalle]));
  const cc = await imp(ger, VC, { planilla_id: G1.id, modo: 'reemplazar', confirmar: true });
  g1p = await planilla(G1);
  check('"reemplazar": la planilla queda con el Conteo del Excel y el producto nuevo se agrega a esa planilla', cc.status === 200 && item(g1p, 'Vasos 32 oz').cantidad === 75 && item(g1p, 'Gomitas Mogul').cantidad === 12 && item(g1p, 'AGUA MINERAL').cantidad === 191 && item(g1p, 'AGUA MINERAL').codigo === '3001', g1p.items.map((i) => [i.nombre, i.cantidad]));
  check('…queda en el historial como importación y no toca las demás planillas', g1p.cambios.some((c) => c.tipo === 'importacion' && c.producto === 'Vasos 32 oz' && c.antes === vg1 && c.despues === 75) && item(await planilla(DEP), 'Vasos 32 oz').cantidad === 405);
  const cs = await imp(ger, [{ codigo: '3001', descripcion: 'AGUA MINERAL', conteo: 9 }], { planilla_id: G1.id, modo: 'sumar', confirmar: true });
  check('"sumar": suma el Conteo a lo que había (191 + 9 = 200)', cs.status === 200 && item(await planilla(G1), 'AGUA MINERAL').cantidad === 200);
  check('sin planilla elegida el mismo Excel no cambia ninguna cantidad', (await imp(ger, [{ codigo: '3001', descripcion: 'AGUA MINERAL', conteo: 1 }], { confirmar: true })).status === 200 && item(await planilla(G1), 'AGUA MINERAL').cantidad === 200);

  // -------------------------------------------------------------------
  titulo('5. Vencimientos: importar desde Excel');
  const pla = await bajar(invR20, `${I}/lotes/plantilla`);
  check('"Descargar plantilla": Excel con las columnas esperadas', pla.status === 200 && /spreadsheetml/.test(pla.tipo) && (pla.hojas[0].rows[0] || []).join('|') === 'Producto|Código|Fecha de vencimiento|Cantidad', pla.hojas[0] && pla.hojas[0].rows[0]);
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
    { producto: '  vasos 32OZ ', vencimiento: U.sumarDias(HOY, 12), cantidad: 8 },
    { codigo: '1004', producto: 'Vasos 32 oz', vencimiento: '10/10/2099', cantidad: 2 },
  ];
  const pv = (await impV(invR20, L1)).body;
  check('vista previa de todas las filas: 6 OK, 1 sin reconocer, 1 con fecha inválida y 1 repetida', pv.vistaPrevia === true && pv.filas.length === 9 && pv.resumen.nuevas === 6 && pv.resumen.sin_producto === 1 && pv.resumen.errores === 1 && pv.resumen.fechas_invalidas === 1 && pv.resumen.iguales === 1, pv.resumen);
  check('solo hacen falta el producto (o el código) y la fecha: sin cantidad se carga 1', fila(pv, 7).estado === 'nueva' && new RegExp('^1 ').test(fila(pv, 7).detalle), fila(pv, 7));
  check('el producto se empareja sin importar mayúsculas, acentos ni espacios ("  vasos 32OZ " = Vasos 32 oz)', fila(pv, 8).estado === 'nueva' && fila(pv, 8).producto === 'Vasos 32 oz', fila(pv, 8));
  check('si viene el código, manda sobre el nombre', fila(pv, 9).producto === 'Coca 500', fila(pv, 9));
  check('sin producto ni código, o sin fecha: error', (await impV(invR20, [{ vencimiento: '01/01/2099' }, { producto: 'Coca 500' }])).body.resumen.errores === 2);
  check('acepta dd/mm/aaaa, aaaa-mm-dd y fecha de Excel; marca la fecha inválida y la ya vencida', fila(pv, 1).estado === 'nueva' && fila(pv, 2).estado === 'nueva' && fila(pv, 3).estado === 'nueva' && fila(pv, 3).aviso === true && /YA VENCIDO/.test(fila(pv, 3).detalle) && fila(pv, 5).estado === 'error' && /^Fecha inválida/.test(fila(pv, 5).detalle) && pv.resumen.vencidos === 1, [fila(pv, 3), fila(pv, 5)]);
  check('lo que no reconoce queda para elegir a mano', fila(pv, 1).producto === BALDE && fila(pv, 4).estado === 'sin_producto' && /elegí cuál es/.test(fila(pv, 4).detalle), fila(pv, 4));
  const parec = (await impV(invR20, [{ producto: 'Gomitas', vencimiento: '01/01/2099' }, { producto: 'Vasos', vencimiento: '01/01/2099' }])).body;
  check('si no coincide exacto pero se parece a uno, lo sugiere sin elegirlo solo', parec.resumen.sin_producto === 2 && /Gomitas Mogul/.test(fila(parec, 1).detalle) && /Vasos 32 oz/.test(fila(parec, 2).detalle), parec.filas.map((x) => x.detalle));
  const pv2 = (await impV(invR20, L1, { asociaciones: { 4: gom.id } })).body;
  check('al asociar a mano la fila sin reconocer pasa a importarse', pv2.resumen.nuevas === 7 && pv2.resumen.sin_producto === 0 && fila(pv2, 4).producto === 'Gomitas Mogul');
  const lotes = async () => (await invR20.get(`${I}/lotes?sucursal_id=${R20.id}`)).body;
  check('la vista previa no carga nada', (await lotes()).lotes.length === 0);
  const notifAntes = (await ger.get('/api/notifications')).body;
  const cf = await impV(invR20, L1, { confirmar: true, asociaciones: { 4: gom.id }, mapeo: { codigo: 'Código', vencimiento: 'Vto', cantidad: 'Cant.' } });
  let lo = await lotes();
  check('al confirmar se cargan los 7 vencimientos (con lote y nota si vinieron)', cf.status === 200 && lo.lotes.length === 7 && lo.lotes.some((l) => l.producto === 'Vasos 32 oz' && l.cantidad === 1) && lo.lotes.some((l) => l.producto === BALDE && l.lote === 'L1' && l.nota === 'Estante 2' && l.cantidad === 24 && l.fecha_venc === '2099-01-15'), lo.lotes.map((l) => [l.producto, l.fecha_venc, l.lote]));
  check('se recalculan los colores: 1 vencido, 2 críticos (vencen en 10 y 12 días) y 4 sin apuro', lo.kpis.vencidos === 1 && lo.kpis.criticos === 2 && lo.kpis.ok === 4, lo.kpis);
  const rec = (await impV(invR20, [{ producto: 'PRODUCTO  Desconocido', vencimiento: '05/05/2099' }, { codigo: '9999', vencimiento: '06/05/2099' }])).body;
  check('la asociación hecha a mano queda recordada: la próxima vez ese texto ya se reconoce', fila(rec, 1).estado === 'nueva' && fila(rec, 1).producto === 'Gomitas Mogul' && /asociado antes/.test(fila(rec, 1).detalle) && fila(rec, 2).estado === 'sin_producto', rec.filas.map((x) => [x.estado, x.detalle]));
  check('…por complejo (en otro complejo no se arrastra)', (await adm.post(I + '/lotes/importar', { sucursal_id: AV.id, filas: [{ producto: 'Producto desconocido', vencimiento: '05/05/2099' }] })).body.resumen.sin_producto === 1);
  const notifDesp = (await ger.get('/api/notifications')).body;
  const cuentaN = (x) => (Array.isArray(x) ? x : (x.items || x.notifications || [])).filter((n) => /Vencimientos/.test(n.title || '')).length;
  check('…y los avisos: llega una notificación de vencimientos al equipo del complejo', cf.body.avisos === 1 && cuentaN(notifDesp) === cuentaN(notifAntes) + 1, [cf.body.avisos, cuentaN(notifAntes), cuentaN(notifDesp)]);
  check('el mapeo de columnas queda recordado', (await invR20.get(`${I}/importar/mapeo?sucursal_id=${R20.id}&tipo=vencimientos`)).body.mapeo.vencimiento === 'Vto');
  const rep2 = await impV(invR20, L1.slice(0, 3), { confirmar: true });
  check('"Sumar lotes nuevos": mismo lote y fecha repetidos no se duplican', rep2.status === 400 && (await impV(invR20, L1.slice(0, 3))).body.resumen.iguales === 3 && (await lotes()).lotes.length === 7, rep2.body);
  const sumar = await impV(invR20, [{ codigo: '1001', vencimiento: '20/03/2099', cantidad: 10, lote: 'L2' }], { confirmar: true });
  check('"Sumar lotes nuevos" agrega sin tocar los que estaban', sumar.status === 200 && (await lotes()).lotes.filter((l) => l.producto === BALDE).length === 2);
  const prevR = (await impV(invR20, [{ codigo: '1001', vencimiento: '01/06/2099', cantidad: 50, lote: 'L3' }], { modo: 'reemplazar' })).body;
  const reem = await impV(invR20, [{ codigo: '1001', vencimiento: '01/06/2099', cantidad: 50, lote: 'L3' }], { modo: 'reemplazar', confirmar: true });
  lo = await lotes();
  check('"Reemplazar los lotes cargados de estos productos": avisa cuántos reemplaza y deja solo el nuevo de ese producto', prevR.resumen.reemplazan === 2 && reem.status === 200 && lo.lotes.filter((l) => l.producto === BALDE).length === 1 && lo.lotes.find((l) => l.producto === BALDE).lote === 'L3', lo.lotes.map((l) => [l.producto, l.lote]));
  check('…sin tocar los lotes de los demás productos', lo.lotes.filter((l) => l.producto === 'Coca 500').length === 3 && lo.lotes.length === 7);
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
  check('con todas las salas elegidas cargadas pasa a Cargado, y la sala se suma sola al servidor (Fase 3: siempre se suma)', k2.body.estado === 'cargado' && (await enSala(2)).length === 1 && k2.body.cargas[2].en_servidor === true, k2.body.estado);
  const k3 = await tilde(proy, c1.body.id, `s${sala(pAV, 2).id}`, { cargado: false });
  check('se puede destildar: vuelve a Cargando, la sala queda pendiente y se quita del servidor (vino de Carga de DCP y nadie lo tocó)', k3.body.estado === 'cargando' && k3.body.cargas[2].cargado_en === null && k3.body.quitado === true && (await enSala(2)).length === 0);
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
  // -------------------------------------------------------------------
  titulo('7. Lectores de Excel del servidor (.xls viejo y .xlsx) y fila de encabezado');
  const fsx = require('node:fs');
  const { armarXls, armarXlsx, libroProductos } = require('./excel-armar');
  // El asistente del navegador: se carga su código para probar la detección del encabezado.
  global.ProyUtil = U;
  const Importador = new Function(`${fsx.readFileSync(path.join(REPO, 'public/js/importador.js'), 'utf8')}; return Importador;`)();
  const CAMPOS = [{ id: 'codigo', label: 'Código', obligatorio: true, alias: ['cod', 'sku'] }, { id: 'descripcion', label: 'Descripción', obligatorio: true, alias: ['nombre', 'producto'] }, { id: 'conteo', label: 'Conteo', alias: ['cantidad', 'stock'] }];
  const leerSrv = async (u, buf, nombre) => u.post(I + '/importar/leer', { data: buf.toString('base64'), nombre });
  const libro = libroProductos(160);
  for (const [ext, armar] of [['xls', armarXls], ['xlsx', armarXlsx]]) {
    const r = await leerSrv(ger, armar(libro.hojas), `conteo.${ext}`);
    const f = (r.body || {}).filas || []; const n = (r.body || {}).numeros || [];
    check(`.${ext}: usa la primera hoja con datos (la primera del libro está vacía)`, r.status === 200 && r.body.hoja === 'folha', [r.status, r.body && r.body.hoja]);
    check(`.${ext}: lee todas las filas (3 de título + encabezado + 160 productos + total = 165)`, f.length === 165 && r.body.total === 165 && libro.productos.every((p, i) => JSON.stringify(f[4 + i]) === JSON.stringify(p)), f.length);
    check(`.${ext}: saltea las filas vacías y conserva el número real de cada fila (encabezado en la 5, total en la 167)`, n[3] === 5 && n[4] === 6 && n[164] === 167 && JSON.stringify(f[3]) === '["Código","Descripción","Conteo"]', [n[3], n[164]]);
    check(`.${ext}: el asistente encuentra el encabezado debajo de los títulos (fila 5)`, n[Importador.detectarEncabezado(f, CAMPOS)] === 5, Importador.detectarEncabezado(f, CAMPOS));
    const fechas = await leerSrv(ger, armar([{ nombre: 'Lotes', filas: [['Producto', 'Fecha de vencimiento', 'Cantidad'], ['Coca 500', { fecha: '2027-03-25' }, 4], ['Vasos 32 oz', { fecha: '2027-12-31', formato: 'propio' }, 2.5], ['Gomitas Mogul', '01/02/2027', null]] }]), `lotes.${ext}`);
    check(`.${ext}: las celdas con formato de fecha (el de Excel y uno propio) salen AAAA-MM-DD; el texto queda como está`, JSON.stringify(fechas.body.filas.slice(1)) === '[["Coca 500","2027-03-25",4],["Vasos 32 oz","2027-12-31",2.5],["Gomitas Mogul","01/02/2027"]]', fechas.body.filas);
  }
  // Muchas filas, con textos que no entran en un solo registro del .xls (CONTINUE) y con ñ y caracteres fuera de Latin-1.
  const grande = libroProductos(1200);
  grande.hojas[1].filas[5][1] = 'ÑANDÚ – café “especial” 500 ㎖';
  const rg = await leerSrv(ger, armarXls(grande.hojas), 'grande.xls');
  check('.xls de 1.200 productos: no se pierde ninguna fila ni se rompen los textos', rg.status === 200 && rg.body.filas.length === 1205 && rg.body.filas[4][1] === 'ÑANDÚ – café “especial” 500 ㎖' && rg.body.filas[1203][1] === grande.productos[1199][1] && rg.body.numeros[1204] === 1207, [rg.status, rg.body && rg.body.filas && rg.body.filas.length]);
  const muestra = path.join(REPO, 'docs/concesiones/muestras/contagem_estoque_-_2026-10-29T144317.895.xls');
  if (fsx.existsSync(muestra)) {
    const rm = await leerSrv(ger, fsx.readFileSync(muestra), 'conteo-real.xls');
    const fm = rm.body.filas || [];
    const em = Importador.detectarEncabezado(fm, CAMPOS);
    check('.xls real exportado por el sistema (muestra de Concesiones): títulos arriba, encabezado Código / Descripción / Conteo en la fila 4 y todas las filas', rm.status === 200 && fm.length === 47 && em === 3 && fm[3].slice(0, 3).join('|') === 'Código|Descripción|Conteo' && fm[4][1] === 'AGUA MINERAL' && fm[46][1] === 'SALADIX', [fm.length, em]);
  }
  check('lo que no es un Excel se rechaza con un mensaje claro', (await leerSrv(ger, Buffer.from('hola'), 'x.xlsx')).status === 400);
  check('leer el archivo exige sesión con acceso a Inventario', (await leerSrv(proy, armarXlsx(libro.hojas), 'conteo.xlsx')).status === 403);

  console.log(`\nRESULTADO API: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FALLA error inesperado: ' + e.stack); process.exit(1); });
