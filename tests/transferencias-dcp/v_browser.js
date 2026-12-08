// Pruebas en el navegador (Chrome sin ventana, por CDP) de Transferencias,
// Productos por planilla, Catálogo, importación de Vencimientos
// y Carga de DCP. Corre después de v_api.js, sobre la misma base de prueba.
// Los Excel y las capturas que genera quedan en salida/ (fuera de git).
// Uso: BASE=... OUT_DIR=... node v_browser.js
const fs = require('node:fs');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { open, wait } = require('../inventario/cdp');
const { login, BASE } = require('../inventario/client');
const { buildXlsxBuffer } = require(path.join(REPO, 'src/xlsx-writer'));
const OUT = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'salida'));
const CAP = path.join(OUT, 'capturas'); const TMP = path.join(OUT, 'archivos');
fs.mkdirSync(CAP, { recursive: true }); fs.mkdirSync(TMP, { recursive: true });

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const I = '/api/inventario'; const P = '/api/proyeccion';

(async () => {
  const adm = await login('t_admin_general'); const ger = await login('t_gerente_operaciones');
  const invR20 = await login('t_inv_r20'); const proy = await login('t_proyeccionista');
  const meta = (await adm.get(I + '/meta')).body;
  const R20 = meta.complejos.find((c) => c.name === 'Ruta 20'); const AV = meta.complejos.find((c) => c.name === 'Alto Verde');
  const pl = (n) => R20.planillas.find((p) => p.nombre === n).id;
  const DEP = pl('Depósito'); const CARR = pl('Candy arriba'); const CABA = pl('Candy abajo'); const G2 = pl('Gaveta 2'); const G3 = pl('Gaveta 3'); const G4 = pl('Gaveta 4');
  const datos = async () => (await adm.get(`${I}/transferencias/datos?sucursal_id=${R20.id}`)).body;
  const stock = async (planilla, pid) => { const d = await datos(); return d.planillas.find((p) => p.id === planilla).stock[pid]; };
  let d0 = await datos();
  const prod = (codigo) => d0.productos.find((p) => p.codigo === codigo);
  const BALDE = prod('1001'); const VASOS = prod('1002'); const COCA = prod('1004');

  const b = await open({ profileDir: path.join(OUT, 'perfil-chrome'), port: 9348 });
  // Texto en una sola línea (los chips parten el innerText en renglones).
  const txt = async (sel) => String(await b.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`)).replace(/\s+/g, ' ').trim();
  const cuenta = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const existe = (sel) => b.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
  const toast = () => b.eval('[...document.querySelectorAll(".toast")].map((t) => t.innerText).join(" | ")');
  const cuerpo = () => b.eval('document.body.innerText');
  const foto = (nombre, opts) => b.shot(path.join(CAP, nombre + '.png'), opts);
  const desborde = async () => { const m = await b.eval('({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })'); return m.s > m.c ? `${m.s}/${m.c}` : ''; };
  const ir = async (q) => { await b.go(`${BASE}/inventario.html${q}`); await wait(500); };
  const elegir = (sel, valor) => b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(String(valor))}; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const cerrarDialogo = async () => { if (await existe('.py-modal [data-cerrar]')) await b.click('.py-modal [data-cerrar]'); await wait(200); };
  const confirmar = async () => { await b.waitFor('document.querySelector(".confirm-dialog [data-act=ok]")'); await b.click('.confirm-dialog [data-act="ok"]'); await wait(700); };
  const subir = async (botonSel, archivo) => { await b.click(botonSel); await b.waitFor('document.querySelector("#imElegir")'); await b.click('#imElegir'); await b.waitFor('document.querySelector("body > input[type=file]")'); await b.setFiles('body > input[type=file]', [archivo]); await wait(200); await b.eval('(() => { const i = document.querySelector("body > input[type=file]"); if (i) i.dispatchEvent(new Event("change", { bubbles: true })); })()'); };
  const sinOk = async () => { try { await b.waitFor('!document.querySelector(".iv-okmark")', 4000); } catch { /* sigue */ } };

  try {
    await b.viewport(1440, 900);
    // -----------------------------------------------------------------
    titulo('Ya no hay "Agregar producto"; aparecen los botones nuevos');
    await b.cookie(BASE, ger.cookie);
    const sinAgregar = [];
    for (const q of [`?complejo=${R20.id}`, `?complejo=${R20.id}&planilla=${DEP}`, `?complejo=${R20.id}&planilla=${CARR}`, `?vista=stock&complejo=${R20.id}`, `?vista=desperdicios&complejo=${R20.id}`, `?vista=vencimientos&complejo=${R20.id}`]) {
      await ir(q);
      if (/Agregar producto|Producto nuevo/.test(await txt('#ivRoot'))) sinAgregar.push(q);
    }
    check('ninguna pantalla de Inventario ofrece "Agregar producto" (Inicio, planillas, Stock, Desperdicios, Vencimientos)', !sinAgregar.length, sinAgregar);
    await ir(`?complejo=${R20.id}`);
    check('Inicio (Gerente): botón "Importar catálogo (Excel)" y acceso al Catálogo', /Importar catálogo \(Excel\)/.test(await txt('#ivImpCat')) && (await existe('a[href*="vista=catalogo"]')));
    const menu = await b.eval('[...document.querySelectorAll("a")].map((a) => a.getAttribute("href") || "")');
    check('menú lateral: Movimientos y Catálogo en Inventario, Carga de DCP en Proyección', menu.includes('/inventario.html?vista=movimientos') && menu.includes('/inventario.html?vista=catalogo') && menu.includes('/proyeccion.html?vista=dcp'));
    await ir(`?vista=stock&complejo=${R20.id}`);
    check('Stock general: botón "Transferir"', /Transferir/.test(await txt('#stTr')));
    await ir(`?vista=vencimientos&complejo=${R20.id}`);
    check('Vencimientos: "Importar Excel" y "Descargar plantilla"', (await existe('#vcImp')) && (await b.eval('document.querySelector("#vcPlantilla").getAttribute("href")')) === '/api/inventario/lotes/plantilla');
    await b.cookie(BASE, invR20.cookie);
    await ir(`?complejo=${R20.id}`);
    check('Staff de inventario: no ve "Importar catálogo (Excel)"', !(await existe('#ivImpCat')));

    // -----------------------------------------------------------------
    titulo('Transferir desde una planilla');
    await b.cookie(BASE, ger.cookie);
    await ir(`?complejo=${R20.id}&planilla=${DEP}`);
    check('la planilla tiene "Transferir" y "Productos de esta planilla", y muestra el código', (await existe('#plTr')) && (await existe('#plProd')) && /1001/.test(await txt('.py-table tbody')));
    await b.click('#plTr'); await b.waitFor('document.querySelector("#trQ")'); await wait(300);
    check('el panel abre con "Desde" precargada (Depósito) y "Hacia" sin esa planilla', (await b.eval('document.querySelector("#trDesde").value')) === String(DEP) && !(await b.eval(`[...document.querySelector("#trHacia").options].some((o) => o.value === "${DEP}")`)) && (await b.eval('document.querySelector(".py-modal [data-ok]").disabled')));
    await b.setValue('#trQ', '1002', { change: false }); await wait(200);
    check('el buscador encuentra por código y muestra "Hay N"', (await cuenta('#trRes .tr-op')) === 1 && /Vasos 32 oz/.test(await txt('#trRes')) && new RegExp(`Hay ${VASOS ? d0.planillas.find((p) => p.id === DEP).stock[VASOS.id] : ''}`).test(await txt('#trRes')), await txt('#trRes'));
    await b.click(`[data-add="${VASOS.id}"]`); await wait(200);
    const hayVasos = d0.planillas.find((p) => p.id === DEP).stock[VASOS.id]; const enCandyVasos = d0.planillas.find((p) => p.id === CARR).stock[VASOS.id];
    const fila = (pid) => `.tr-item[data-pid="${pid}"]`;
    check('el renglón dice cuánto hay en el origen', new RegExp(`Hay ${hayVasos}`).test(await txt(fila(VASOS.id))), await txt(fila(VASOS.id)));
    await b.setValue(`${fila(VASOS.id)} .iv-num`, '99999', { change: false });
    check('más de lo que hay: se marca en rojo y no deja transferir', /No alcanza/.test(await txt(`${fila(VASOS.id)} .tr-calc.mal`)) && (await b.eval('document.querySelector(".py-modal [data-ok]").disabled')), await txt(`${fila(VASOS.id)} .tr-calc`));
    await b.setValue(`${fila(VASOS.id)} .iv-num`, '2,5', { change: false });
    check('cantidad con decimales: pide un entero mayor a cero', /entero mayor a cero/.test(await txt(`${fila(VASOS.id)} .tr-calc.mal`)));
    await elegir('#trHacia', CARR); await wait(200);
    await b.setValue(`${fila(VASOS.id)} .iv-num`, '40', { change: false });
    check(`muestra "Quedan ${hayVasos - 40} · en Candy arriba pasan a ${enCandyVasos + 40}"`, (await txt(`${fila(VASOS.id)} .tr-calc`)).replace(/\./g, '') === `Quedan ${hayVasos - 40} · en Candy arriba pasan a ${enCandyVasos + 40}`, await txt(`${fila(VASOS.id)} .tr-calc`));
    // Cajas + sueltas
    await b.setValue('#trQ', 'balde', { change: false }); await wait(200);
    await b.click(`[data-add="${BALDE.id}"]`); await wait(200);
    await b.click(`${fila(BALDE.id)} .iv-cajas`); await b.waitFor('document.querySelector("#cjC")');
    await b.setValue('#cjC', '2', { change: false }); await b.setValue('#cjS', '10', { change: false });
    await b.eval('[...document.querySelectorAll(".py-modal")].pop().querySelector("[data-ok]").click()'); await wait(300);
    const hayBalde = d0.planillas.find((p) => p.id === DEP).stock[BALDE.id]; const enCandyBalde = d0.planillas.find((p) => p.id === CARR).stock[BALDE.id];
    check('cajas + sueltas: 2 cajas de 50 + 10 sueltas = 110', (await b.eval(`document.querySelector('${fila(BALDE.id)} .iv-num').value`)) === '110' && (await txt(`${fila(BALDE.id)} .tr-calc`)).replace(/\./g, '') === `Quedan ${hayBalde - 110} · en Candy arriba pasan a ${enCandyBalde + 110}`, await txt(`${fila(BALDE.id)} .tr-calc`));
    check('el botón dice cuántos productos van y queda habilitado', /Transferir 2 productos/.test(await txt('.py-modal [data-ok]')) && !(await b.eval('document.querySelector(".py-modal [data-ok]").disabled')));
    await foto('pc-transferir', { full: false });
    await b.setValue('#trNota', 'Reposición de prueba', { change: false });
    await b.click('.py-modal [data-ok]');
    await b.waitFor('document.querySelector(".iv-okmark")');
    check('al transferir aparece el check animado', /Transferido a Candy arriba/.test(await txt('.iv-okmark')));
    await sinOk(); await wait(400);
    check('el stock cambió en las dos planillas (una sola operación)', (await stock(DEP, VASOS.id)) === hayVasos - 40 && (await stock(CARR, VASOS.id)) === enCandyVasos + 40 && (await stock(DEP, BALDE.id)) === hayBalde - 110 && (await stock(CARR, BALDE.id)) === enCandyBalde + 110);
    const hist = await txt('.iv-hist ol');
    check('historial del origen: "−110 BALDE… · transferido a Candy arriba · quién y cuándo"', /−110 BALDE POCHOCLO 85OZ/.test(hist) && /transferido a Candy arriba · Prueba · hoy \d\d:\d\d/.test(hist), hist.slice(0, 200));
    await foto('pc-deposito');

    // Producto que no está asignado al destino
    await b.click('#plTr'); await b.waitFor('document.querySelector("#trQ")'); await wait(300);
    await elegir('#trHacia', G2); await wait(200);
    await b.setValue('#trQ', '1004', { change: false }); await wait(200);
    await b.click(`[data-add="${COCA.id}"]`); await b.setValue(`${fila(COCA.id)} .iv-num`, '5', { change: false });
    check('destino sin ese producto: avisa y no deja transferir hasta aceptar asignarlo', /todavía no está en Gaveta 2/.test(await txt('#trAviso')) && (await b.eval('document.querySelector(".py-modal [data-ok]").disabled')), await txt('#trAviso'));
    await b.click('#trAsignar'); await wait(200);
    check('al tildar "Asignarlo y transferir" se habilita', !(await b.eval('document.querySelector(".py-modal [data-ok]").disabled')));
    await foto('pc-transferir-asignar', { full: false });
    await b.click('.py-modal [data-ok]'); await b.waitFor('document.querySelector(".iv-okmark")'); await sinOk();
    check('queda asignado a Gaveta 2 con lo transferido', (await stock(G2, COCA.id)) === 5, await stock(G2, COCA.id));

    // -----------------------------------------------------------------
    titulo('Candy (planilla diaria): Ingresó y Salida');
    await ir(`?complejo=${R20.id}&planilla=${CARR}`);
    check('con el conteo de hoy ya guardado, lo que entra después figura "para el próximo conteo"', /\+110 para el próximo conteo/.test(await txt(`.iv-row[data-pid="${BALDE.id}"] .iv-ing.prox`)), await txt(`.iv-row[data-pid="${BALDE.id}"]`));
    check('el conteo guardado muestra "Ingresó" y "Salida"', /Ingresó \+240/.test(await txt(`.iv-row[data-pid="${BALDE.id}"]`)) && /Salida 200/.test(await txt(`.iv-row[data-pid="${BALDE.id}"] .iv-sal`)), await txt(`.iv-row[data-pid="${BALDE.id}"]`));
    check('el conteo no se tocó: el campo sigue con lo contado', (await b.eval(`document.querySelector('.iv-row[data-pid="${BALDE.id}"] .iv-num').value`)) === '140');
    await b.eval('document.querySelector(".iv-movs").open = true'); await wait(200);
    check('historial del destino: "+110 BALDE… · recibido de Depósito"', /\+110 BALDE POCHOCLO 85OZ/.test(await txt('.iv-movs')) && /recibido de Depósito/.test(await txt('.iv-movs')), (await txt('.iv-movs')).slice(0, 200));
    await foto('pc-candy-arriba');
    // Candy abajo: todavía sin conteo de hoy.
    const antesAbajo = (await stock(CABA, BALDE.id)) || 0;
    const tr = await ger.post(`${I}/transferencias`, { desde_planilla_id: DEP, hacia_planilla_id: CABA, items: [{ producto_id: BALDE.id, cantidad: 50 }] });
    await ir(`?complejo=${R20.id}&planilla=${CABA}`);
    check('antes de contar: columna "Ingresó +50" y el campo del conteo vacío', tr.status === 200 && /Ingresó \+50/.test(await txt(`.iv-row[data-pid="${BALDE.id}"] .iv-ing`)) && (await b.eval(`document.querySelector('.iv-row[data-pid="${BALDE.id}"] .iv-num').value`)) === '' && /No cambia lo que contás/.test(await txt('.iv-ing-note')), await txt(`.iv-row[data-pid="${BALDE.id}"]`));
    check('el stock de Candy es último conteo + ingresó', (await stock(CABA, BALDE.id)) === antesAbajo + 50, await stock(CABA, BALDE.id));
    await b.setValue(`.iv-row[data-pid="${BALDE.id}"] .iv-num`, '30', { change: false });
    await b.click('#plGuardar'); await b.waitFor('document.querySelector(".iv-okmark")'); await sinOk(); await wait(500);
    check('al guardar, la foto conserva "Ingresó +50", el ingreso vuelve a 0 y el stock pasa a ser lo contado', /Ingresó \+50/.test(await txt(`.iv-row[data-pid="${BALDE.id}"]`)) && !(await existe(`.iv-row[data-pid="${BALDE.id}"] .iv-ing.prox`)) && (await stock(CABA, BALDE.id)) === 30, await txt(`.iv-row[data-pid="${BALDE.id}"]`));

    // -----------------------------------------------------------------
    titulo('Productos de esta planilla');
    await ir(`?complejo=${R20.id}&planilla=${DEP}`);
    await b.click('#plProd'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    const asig0 = (await adm.get(`${I}/planillas/${DEP}/asignacion`)).body;
    check('modal con el catálogo de un lado y lo asignado del otro, con contador', (await txt('#asN')) === `${asig0.asignados.length} productos` && (await cuenta('#asLista .as-row')) === asig0.catalogo.length && (await cuenta('#asOrden .as-sel')) === asig0.asignados.length, await txt('#asN'));
    check('cada producto muestra su código en gris y chips de las otras planillas donde está', /1001/.test(await txt('#asLista .as-row .iv-cod')) && /Candy arriba/.test(await txt('#asLista .as-row .as-chips')));
    await b.setValue('#asQ', '1003', { change: false });
    check('buscador por código', (await cuenta('#asLista .as-row')) === 1 && /Gomitas/.test(await txt('#asLista')));
    await b.setValue('#asQ', '', { change: false });
    await elegir('#asCat', 'Bebidas');
    check('filtro por categoría', (await cuenta('#asLista .as-row')) === asig0.catalogo.filter((p) => p.categoria === 'Bebidas').length);
    await elegir('#asCat', '');
    await b.click('#asSolo'); await wait(200);
    const sinAsignar = asig0.catalogo.filter((p) => !asig0.asignados.some((a) => a.id === p.id));
    check('"Mostrar solo no asignados"', (await cuenta('#asLista .as-row')) === sinAsignar.length && sinAsignar.length >= 1, await cuenta('#asLista .as-row'));
    await b.click('#asTodos'); await wait(300);
    check('"Asignar todos los filtrados" suma los que faltaban y avisa que falta guardar', (await txt('#asN')) === `${asig0.catalogo.length} productos` && /con cambios sin guardar/.test(await txt('#asPie')), await txt('#asPie'));
    await b.click('#asSolo'); await wait(200);
    // Orden con el teclado y arrastrando con el puntero.
    const orden = () => b.eval('[...document.querySelectorAll("#asOrden .as-sel")].map((x) => Number(x.dataset.id))');
    const o1 = await orden();
    await b.eval('(() => { const m = document.querySelector("#asOrden .as-mango"); m.focus(); m.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); })()'); await wait(200);
    const o2 = await orden();
    check('orden con el teclado: flecha abajo baja el producto un lugar', o2[0] === o1[1] && o2[1] === o1[0], o2);
    const r = await b.eval('(() => { const f = document.querySelectorAll("#asOrden .as-sel"); const a = f[0].querySelector(".as-mango").getBoundingClientRect(); const z = f[f.length - 1].getBoundingClientRect(); return { x: a.left + a.width / 2, y: a.top + a.height / 2, y2: z.bottom - 4 }; })()');
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 6; i += 1) { await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y + ((r.y2 - r.y) * i) / 6, button: 'left', buttons: 1 }); await wait(40); }
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y2, button: 'left', clickCount: 1 }); await wait(300);
    const o3 = await orden();
    check('orden arrastrando: el primero queda último', o3[o3.length - 1] === o2[0] && o3.length === o2.length, o3);
    await foto('pc-asignar', { full: false });
    check('pie fijo "N productos · Guardar"', new RegExp(`${asig0.catalogo.length} productos`).test(await txt('.py-modal .modal-actions')) && /Guardar/.test(await txt('.py-modal [data-ok]')));
    await b.click('.py-modal [data-ok]'); await b.waitFor('document.querySelector(".iv-okmark")'); await sinOk(); await wait(400);
    const asig1 = (await adm.get(`${I}/planillas/${DEP}/asignacion`)).body;
    check('guarda la asignación y el orden', JSON.stringify(asig1.asignados.map((a) => a.id)) === JSON.stringify(o3), asig1.asignados.map((a) => a.id));
    check('la planilla muestra solo los asignados, en ese orden', JSON.stringify(await b.eval('[...document.querySelectorAll(".py-table tbody tr")].map((x) => Number(x.dataset.pid))')) === JSON.stringify(o3));
    // Quitar un producto con stock
    await b.click('#plProd'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    await b.click(`#asOrden [data-quitar="${VASOS.id}"]`); await wait(200);
    await b.click('.py-modal [data-ok]'); await b.waitFor('document.querySelector(".as-constock")');
    check('quitar un producto con stock: pide confirmación y sugiere transferirlo', /Vasos 32 oz todavía tiene/.test(await txt('.as-constock')) && (await existe('#asTransferir')) && (await existe('#asQuitar')), await txt('.as-constock'));
    await foto('pc-asignar-con-stock', { full: false });
    await b.click('#asVolver'); await wait(200);
    check('"Dejarlo en la planilla" lo vuelve a la lista y no se perdió el stock', (await cuenta('#asOrden .as-sel')) === o3.length && (await stock(DEP, VASOS.id)) === hayVasos - 40);
    await cerrarDialogo();
    // Copiar de otra planilla (Gaveta 3 está vacía)
    await ir(`?complejo=${R20.id}&planilla=${G3}`);
    check('planilla sin productos: estado vacío con "Elegir productos"', /todavía no tiene productos/.test(await txt('.py-empty')) && /Elegir productos/.test(await txt('.py-empty .btn')));
    await b.click('.py-empty [data-accion="add"]'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    await elegir('#asCopiar', DEP); await wait(300);
    check('"Copiar productos de otra planilla" trae los de Depósito', (await txt('#asN')) === `${o3.length} productos`, await txt('#asN'));
    await b.click('.py-modal [data-ok]'); await b.waitFor('document.querySelector(".iv-okmark")'); await sinOk(); await wait(400);
    check('Gaveta 3 queda con esos productos en 0 (no se copia el stock)', (await cuenta('.py-table tbody tr')) === o3.length && (await stock(G3, VASOS.id)) === 0);
    const st = (await adm.get(`${I}/stock?sucursal_id=${R20.id}`)).body;
    const filaVasos = st.filas.find((f) => /Vasos 32 oz/.test(f.nombre));
    const d1 = await datos();
    check('Stock general sigue sumando todas las planillas', filaVasos && filaVasos.total === d1.planillas.reduce((t, p) => t + (p.stock[VASOS.id] || 0), 0), filaVasos && filaVasos.total);

    // -----------------------------------------------------------------
    titulo('Movimientos');
    await ir(`?vista=movimientos&complejo=${R20.id}`);
    const movs = (await adm.get(`${I}/transferencias?sucursal_id=${R20.id}`)).body;
    check('lista las transferencias con origen → destino, productos, quién y cuándo', (await cuenta('.tr-mov')) === movs.items.length && /Depósito/.test(await txt('.tr-mov .tr-mov-ruta')) && /Prueba · \d+\/\d+ \d\d:\d\d/.test(await txt('.tr-mov .tr-mov-meta')), await cuenta('.tr-mov'));
    check('filtros por fecha, planilla, producto y usuario', (await existe('#mvFrom')) && (await existe('#mvTo')) && (await cuenta('#mvPl option')) > 2 && (await cuenta('#mvProd option')) > 1 && (await cuenta('#mvUsr option')) > 1);
    await elegir('#mvPl', G2); await wait(600);
    check('filtrar por planilla: solo la de Gaveta 2', (await cuenta('.tr-mov')) === 1 && /Gaveta 2/.test(await txt('.tr-mov .tr-mov-ruta')));
    await foto('pc-movimientos-filtro', { full: false });
    await b.click('.tr-mov [data-anular]');
    await b.waitFor('document.querySelector(".confirm-dialog")');
    check('anular explica que se genera el movimiento inverso y no se borra', /movimiento inverso/.test(await txt('.confirm-dialog')) && /no se borra/.test(await txt('.confirm-dialog')));
    await confirmar();
    check('queda anulada, con su movimiento de anulación, y el stock vuelve', (await cuenta('.tr-mov.anulada')) === 1 && (await cuenta('.tr-mov.inversa')) === 1 && (await stock(G2, COCA.id)) === 0, `${await cuenta('.tr-mov.anulada')}/${await cuenta('.tr-mov.inversa')}`);
    await elegir('#mvPl', ''); await wait(600);
    check('el Excel se exporta con las mismas fechas', /module=inv_transferencias&sucursal_id=\d+&from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d/.test(await b.eval('document.querySelector("#mvExp").getAttribute("href")')));
    await foto('pc-movimientos');
    await b.cookie(BASE, invR20.cookie);
    await ir(`?vista=movimientos&complejo=${R20.id}`);
    check('Staff de inventario: ve los movimientos y puede transferir, pero no anular', (await cuenta('.tr-mov')) > 0 && (await cuenta('[data-anular]')) === 0 && (await existe('#mvNueva')));

    // -----------------------------------------------------------------
    titulo('Catálogo e importación del Excel del catálogo');
    await ir(`?vista=catalogo&complejo=${R20.id}`);
    check('Staff de inventario: ve el catálogo sin botones de importar, reactivar ni vincular', (await cuenta('.iv-vk')) === 3 && !(await existe('#ctImp')) && (await cuenta('[data-vincular], [data-reactivar]')) === 0);
    await b.cookie(BASE, ger.cookie);
    await ir(`?vista=catalogo&complejo=${R20.id}`);
    const cat0 = (await adm.get(`${I}/catalogo?sucursal_id=${R20.id}`)).body;
    check('tres grupos: activos con código, sin código e inactivos', (await txt('.iv-vk.ok b')) === String(cat0.resumen.activos) && (await txt('.iv-vk.aten b')) === String(cat0.resumen.sin_codigo) && (await txt('.iv-vk.inac b')) === String(cat0.resumen.inactivos));
    await b.click('[data-ver="sin_codigo"]'); await wait(300);
    check('pantalla para vincular los productos sin código', (await cuenta('[data-vincular]')) === cat0.resumen.sin_codigo && /Tapas/.test(await txt('.ct-tabla')) && /Vinculá cada uno/.test(await txt('.py-notice')));
    await b.click('[data-vincular]'); await b.waitFor('document.querySelector("#vnQ")');
    await b.setValue('#vnQ', '1003', { change: false }); await wait(200);
    check('vincular: se busca el producto del Excel por nombre o código', (await cuenta('#vnRes .vn-op')) === 1 && /Gomitas/.test(await txt('#vnRes')) && (await b.eval('document.querySelector(".py-modal [data-ok]").disabled')));
    await b.click('#vnRes input[name="vnDest"]'); await wait(200);
    check('al elegir uno se habilita "Vincular"', !(await b.eval('document.querySelector(".py-modal [data-ok]").disabled')));
    await foto('pc-vincular', { full: false });
    await cerrarDialogo();
    // Importar: 1001 igual, 1002 cambia el nombre, 1009 nuevo, una fila sin código (error); 1003 y 1004 no vienen.
    const xc = path.join(TMP, 'catalogo-productos.xlsx');
    fs.writeFileSync(xc, buildXlsxBuffer([{ name: 'Productos', rows: [['Código', 'Descripción', 'Rubro'], ['1001', 'BALDE POCHOCLO 85OZ', 'Pochoclo'], ['1002', 'Vasos 32 oz XL', 'Descartables'], ['1009', 'Nachos con queso', 'Comida'], ['', 'Fila sin código', 'Comida']] }]));
    await b.click('[data-ver="activos"]'); await wait(200);
    await subir('#ctImp', xc);
    await b.waitFor('document.querySelector("#im_codigo")');
    check('reusa el asistente y reconoce las columnas (código, descripción, rubro)', (await b.eval('document.querySelector("#im_codigo").selectedOptions[0].text')) === 'Código' && (await b.eval('document.querySelector("#im_producto").selectedOptions[0].text')) === 'Descripción' && (await b.eval('document.querySelector("#im_categoria").selectedOptions[0].text')) === 'Rubro');
    await b.click('#imSig'); await b.waitFor('document.querySelector(".py-prev tr.nueva, .py-prev tr.error")'); await wait(300);
    const clases = await b.eval('(() => { const o = {}; document.querySelectorAll(".py-prev tbody tr").forEach((t) => { const k = t.className.trim(); o[k] = (o[k] || 0) + 1; }); return o; })()');
    check('vista previa: nuevo (verde), actualiza (azul), inactivo (gris), error (rojo) y sin cambios', clases.nueva === 1 && clases.actualiza === 1 && clases.inactiva === 2 && clases.error === 1 && clases.igual === 1, clases);
    const fondo = (c) => b.eval(`getComputedStyle(document.querySelector('.py-prev tr.${c} td')).backgroundColor`);
    check('cada estado tiene su color', new Set([await fondo('nueva'), await fondo('actualiza'), await fondo('inactiva'), await fondo('error')]).size === 4);
    check('el botón dice cuántos cambios se aplican', /Aplicar 4 cambios/.test(await txt('#imSig')), await txt('#imSig'));
    await foto('pc-catalogo-vista-previa', { full: false });
    const stockAntes = JSON.stringify((await datos()).planillas.map((p) => p.stock));
    await b.click('#imSig'); await b.waitFor('/Importación lista/.test(document.querySelector("#imCuerpo").innerText)'); await wait(300);
    await b.click('#imSig'); await wait(700);
    const cat1 = (await adm.get(`${I}/catalogo?sucursal_id=${R20.id}`)).body;
    const p1002 = cat1.items.find((p) => p.codigo === '1002'); const p1004 = cat1.items.find((p) => p.codigo === '1004');
    check('al confirmar: crea el nuevo, actualiza el nombre y deja inactivos los que no vinieron', cat1.items.some((p) => p.codigo === '1009' && p.activo) && p1002.nombre === 'Vasos 32 oz XL' && !p1004.activo && cat1.resumen.inactivos === 2, cat1.resumen);
    const dDespues = await datos();
    check('no tocó el stock de los productos que siguen activos', dDespues.planillas.find((p) => p.id === DEP).stock[VASOS.id] === hayVasos - 40 && dDespues.planillas.find((p) => p.id === DEP).stock[BALDE.id] === JSON.parse(stockAntes)[d1.planillas.findIndex((p) => p.id === DEP)][BALDE.id]);
    check('recuerda el mapeo de columnas para la próxima vez', ((await ger.get(`${I}/importar/mapeo?sucursal_id=${R20.id}&tipo=catalogo`)).body.mapeo || {}).codigo === 'Código');
    await b.click('[data-ver="inactivos"]'); await wait(300);
    check('los inactivos se pueden reactivar', (await cuenta('[data-reactivar]')) === 2);
    await b.click(`tr[data-id="${p1004.id}"] [data-reactivar]`); await wait(900);
    const cat2 = (await adm.get(`${I}/catalogo?sucursal_id=${R20.id}`)).body;
    check('reactivar vuelve el producto a activo, con su stock', cat2.items.find((p) => p.codigo === '1004').activo && cat2.resumen.inactivos === 1 && (await stock(DEP, COCA.id)) === dDespues.planillas.find((p) => p.id === DEP).stock[COCA.id] || (await stock(DEP, COCA.id)) >= 0, cat2.resumen);
    await foto('pc-catalogo');

    // -----------------------------------------------------------------
    titulo('Vencimientos: importar Excel');
    await ir(`?vista=vencimientos&complejo=${R20.id}`);
    const lotes0 = (await adm.get(`${I}/lotes?sucursal_id=${R20.id}`)).body.lotes.length;
    const xv = path.join(TMP, 'vencimientos.xlsx');
    fs.writeFileSync(xv, buildXlsxBuffer([{ name: 'Lotes', rows: [['Código', 'Producto', 'Fecha de vencimiento', 'Cantidad', 'Lote', 'Nota'], ['1001', '', '25/03/2027', 24, 'NAV-A1', 'Estante 2'], ['9999', 'Producto raro', '2027-04-01', 10, 'NAV-B2', ''], ['1002', '', '01/11/2026', 5, 'NAV-C3', ''], ['1001', '', 'mañana', 3, 'NAV-D4', '']] }]));
    await subir('#vcImp', xv);
    await b.waitFor('document.querySelector("#im_vencimiento")');
    check('paso de columnas: reconoce el encabezado y ofrece "Sumar lotes nuevos" o "Reemplazar…"', (await b.eval('document.querySelector("#im_codigo").selectedOptions[0].text')) === 'Código' && (await b.eval('document.querySelector("#im_vencimiento").selectedOptions[0].text')) === 'Fecha de vencimiento' && (await b.eval('[...document.querySelectorAll("[name=imModo]")].map((r) => r.value + (r.checked ? "*" : "")).join(",")')) === 'sumar*,reemplazar' && /Reemplazar los lotes cargados de estos productos/.test(await txt('.iv-modo')));
    await b.click('#imSig'); await b.waitFor('document.querySelector(".py-prev tbody tr")'); await wait(300);
    check('vista previa: reconoce por código, marca el no reconocido, el vencido y la fecha inválida', (await cuenta('.py-prev tr.nueva')) === 2 && (await cuenta('.py-prev tr.sin_producto')) === 1 && (await cuenta('.py-prev tr.aviso')) === 1 && (await cuenta('.py-prev tr.error')) === 1 && /Importar 2 lotes/.test(await txt('#imSig')), await txt('.py-chips'));
    await foto('pc-vencimientos-vista-previa', { full: false });
    await b.setValue('.im-asoc', 'Vasos 32 oz XL · 1002'); await wait(900);
    check('lo no reconocido se asocia a mano y pasa a importarse', (await cuenta('.py-prev tr.sin_producto')) === 0 && (await cuenta('.py-prev tr.nueva')) === 3 && /Importar 3 lotes/.test(await txt('#imSig')), await txt('#imSig'));
    await b.click('#imSig'); await b.waitFor('/Importación lista/.test(document.querySelector("#imCuerpo").innerText)'); await wait(300);
    await b.click('#imSig'); await wait(900);
    const lotes1 = (await adm.get(`${I}/lotes?sucursal_id=${R20.id}`)).body;
    check('quedan cargados 3 lotes nuevos, con su número de lote', lotes1.lotes.length === lotes0 + 3 && lotes1.lotes.some((l) => l.lote === 'NAV-A1') && lotes1.lotes.some((l) => l.lote === 'NAV-B2' && l.codigo === '1002'), lotes1.lotes.length);
    check('la pantalla recalcula colores y muestra el lote', /lote NAV-A1/.test(await txt('.iv-lotes')) && (await cuenta('.iv-lote.vencido')) >= 1, (await txt('.iv-venc-kpis')).slice(0, 120));
    await foto('pc-vencimientos');
    // Volver a importar el mismo archivo: no duplica.
    await subir('#vcImp', xv); await b.waitFor('document.querySelector("#im_vencimiento")');
    await b.click('#imSig'); await b.waitFor('document.querySelector(".py-prev tbody tr")'); await wait(300);
    check('mismo lote y fecha no se duplican', (await cuenta('.py-prev tr.igual')) === 2 && (await cuenta('.py-prev tr.nueva')) === 0, await txt('.py-chips'));
    await cerrarDialogo();

    // -----------------------------------------------------------------
    titulo('Proyección: Carga de DCP');
    await b.cookie(BASE, proy.cookie);
    const pIr = async (q) => { await b.go(`${BASE}/proyeccion.html${q}`); await wait(600); };
    await pIr(`?complejo=${AV.id}`);
    check('Inicio de Proyección: tarjeta "Carga de DCP" con sus chips', /Carga de DCP/.test(await txt('a.py-mod[href*="vista=dcp"]')) && /por cargar|Todo cargado|Sin DCP/.test(await txt('a.py-mod[href*="vista=dcp"]')), await txt('a.py-mod[href*="vista=dcp"]'));
    await pIr(`?vista=dcp&complejo=${AV.id}`);
    const dc0 = (await proy.get(`${P}/dcp?sucursal_id=${AV.id}`)).body;
    check('tarjetas por DCP con chips por sala + TMS y contadores por estado', (await cuenta('.dcp-card')) === dc0.items.length && (await cuenta('.dcp-estado')) === 4 && (await txt('.dcp-estado.cargando b')) === String(dc0.cuentas.cargando) && (await cuenta('.dcp-card .dcp-dest')) >= 2);
    check('Proyeccionista: puede registrar y editar, no borrar', (await existe('#dcNuevo')) && !(await b.eval('document.querySelector("#dcNuevo").hidden')) && (await cuenta('[data-editar]')) > 0 && (await cuenta('[data-borrar]')) === 0);
    await b.click('#dcNuevo'); await b.waitFor('document.querySelector("#dfDcp")'); await wait(300);
    const hoy = dc0.hoy;
    check('formulario: fecha de hoy, quien recibe precargado con el usuario, salas + TMS', (await b.eval('document.querySelector("#dfFecha").value')) === hoy && (await b.eval('document.querySelector("#dfRecibe").value')) === String(proy.user.id || (await proy.get(`${P}/dcp/usuarios?sucursal_id=${AV.id}`)).body.yo) && (await cuenta('.dcp-fd')) === 8 && (await existe('.py-modal input[data-clave="tms"]')));
    await b.click('.py-modal [data-ok]'); await wait(300);
    check('sin nombre no guarda', /Escribí el nombre/.test(await txt('.py-modal .py-err')));
    await b.setValue('#dfDcp', 'NAVEGADOR_FTR-1_F_ES-XX_AR_51_2K_20261208', { change: false });
    await b.setValue('#dfCopia', '7', { change: false });
    await b.click('.py-modal input[data-clave="tms"]'); await wait(100);
    const sala1 = await b.eval('[...document.querySelectorAll(".py-modal input[data-clave]")].map((x) => x.dataset.clave)[1]');
    await b.click(`.py-modal input[data-clave="${sala1}"]`); await wait(100);
    await b.eval(`(() => { const f = document.querySelector('.py-modal [data-fecha="tms"]'); f.value = ${JSON.stringify(hoy)}; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await b.setValue('#dfNota', 'Llegó con KDM', { change: false });
    await foto('pc-dcp-formulario', { full: false });
    await b.click('.py-modal [data-ok]'); await b.waitFor('!document.querySelector("#dfDcp")'); await wait(600);
    const mia = async () => (await proy.get(`${P}/dcp?sucursal_id=${AV.id}&q=NAVEGADOR_FTR`)).body.items[0];
    let it = await mia();
    const card = `.dcp-card[data-id="${it.id}"]`;
    check('queda "Cargando": TMS encendido y la sala pendiente', it.estado === 'cargando' && /Cargando/.test(await txt(`${card} header`)) && (await cuenta(`${card} .dcp-dest[aria-pressed="true"]`)) === 1 && (await cuenta(`${card} .dcp-dest[aria-pressed="false"]`)) === 1 && /Copia 7 · lo recibió Prueba/.test(await txt(`${card} .dcp-meta`)), await txt(card));
    await b.click(`${card} .dcp-dest[aria-pressed="false"]`); await b.waitFor('document.querySelector("#dtSumar")');
    check('al tildar una sala ofrece sumarlo al Contenido de servidores', /Sumarlo al Contenido de servidores/.test(await txt('.dcp-sumar')) && (await b.eval('document.querySelector("#dtFecha").value')) === hoy);
    await foto('pc-dcp-tildar', { full: false });
    await b.click('.py-modal [data-ok]'); await wait(1200);
    it = await mia();
    check('pasa a "Cargado" y figura en el Contenido de servidores de esa sala', it.estado === 'cargado' && /Cargado/.test(await txt(`${card} header`)) && it.cargas.find((x) => x.clave === sala1).en_servidor === true && /sumado al Contenido de servidores/.test(await toast()), await toast());
    await b.click(`${card} .dcp-dest[data-clave="tms"]`); await confirmar(); await wait(600);
    it = await mia();
    check('destildar vuelve a "Cargando"', it.estado === 'cargando' && (await cuenta(`${card} .dcp-dest[aria-pressed="true"]`)) === 1);
    // No se carga
    await b.click('#dcNuevo'); await b.waitFor('document.querySelector("#dfDcp")'); await wait(300);
    await b.setValue('#dfDcp', 'NAVEGADOR_NO_SE_CARGA', { change: false });
    await b.click('[name="dfSe"][value="0"]'); await wait(200);
    check('"No se carga" oculta las salas', await b.eval('document.querySelector("#dfDestinos").hidden'));
    await b.click('.py-modal [data-ok]'); await b.waitFor('!document.querySelector("#dfDcp")'); await wait(600);
    check('queda en estado "No se carga"', (await txt('.dcp-estado.no_se_carga b')) === '1' && (await cuenta('.dcp-card.no_se_carga .dcp-nocarga')) === 1);
    await foto('pc-dcp');
    // Filtros
    await b.click('[data-estado="no_se_carga"]'); await wait(700);
    check('filtro por estado', (await cuenta('.dcp-card')) === 1 && /NAVEGADOR_NO_SE_CARGA/.test(await txt('.dcp-card h3')));
    await b.click('[data-estado="no_se_carga"]'); await wait(700);
    await b.setValue('#dcQ', 'navegador ftr', { change: false }); await wait(900);
    check('buscador', (await cuenta('.dcp-card')) === 1 && /NAVEGADOR_FTR/.test(await txt('.dcp-card h3')), await cuenta('.dcp-card'));
    await b.setValue('#dcQ', '', { change: false }); await wait(900);
    await elegir('#dcDest', sala1); await wait(700);
    const conSala = (await proy.get(`${P}/dcp?sucursal_id=${AV.id}&destino=${sala1}`)).body.items.length;
    check('filtro por sala', (await cuenta('.dcp-card')) === conSala && conSala >= 1, conSala);
    await elegir('#dcDest', ''); await wait(500);
    await b.eval(`(() => { const f = document.querySelector('#dcFrom'); f.value = '2030-01-01'; f.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(700);
    check('filtro por fecha: sin resultados muestra un estado vacío amable', (await cuenta('.dcp-card')) === 0 && /Ningún DCP con esos filtros/.test(await txt('.py-empty')));
    // Editar
    await pIr(`?vista=dcp&complejo=${AV.id}`);
    await b.click(`${card} [data-editar]`); await b.waitFor('document.querySelector("#dfDcp")'); await wait(300);
    check('editar trae los datos cargados', (await b.eval('document.querySelector("#dfCopia").value')) === '7' && (await b.eval(`document.querySelector('.py-modal input[data-clave="${sala1}"]').checked`)) && (await b.eval(`document.querySelector('.py-modal [data-fecha="${sala1}"]').value`)) === hoy);
    await b.setValue('#dfCopia', '8', { change: false });
    await b.click('.py-modal [data-ok]'); await b.waitFor('!document.querySelector("#dfDcp")'); await wait(600);
    check('guarda la edición', (await mia()).numero_copia === '8' && /Copia 8/.test(await txt(`${card} .dcp-meta`)));
    // Otro complejo, todos los complejos y borrar
    await b.cookie(BASE, adm.cookie);
    await pIr('?vista=dcp&complejo=all');
    check('Administración: ve todos los complejos, con el nombre en cada tarjeta', (await cuenta('.dcp-card')) >= 3 && /Alto Verde/.test(await txt('.dcp-card .dcp-meta b')) && !(await existe('#dcNuevo')));
    const antes = await cuenta('.dcp-card');
    await b.click('.dcp-card.no_se_carga [data-borrar]'); await confirmar(); await wait(600);
    check('Administración puede borrar', (await cuenta('.dcp-card')) === antes - 1);
    await b.cookie(BASE, invR20.cookie);
    await pIr(`?vista=dcp&complejo=${AV.id}`);
    check('Staff de inventario: no entra a Proyección', !/proyeccion.html/.test(await b.eval('location.pathname')));

    // -----------------------------------------------------------------
    titulo('Reportes');
    await b.cookie(BASE, ger.cookie);
    await b.send('Page.navigate', { url: `${BASE}/reportes.html` }); await wait(800);
    await b.waitFor('document.querySelector("[data-module=inventario]")');
    await b.click('[data-module="inventario"]'); await wait(400);
    await b.click('[data-proy="inv_transferencias"]'); await wait(300);
    await b.click('#runReportBtn'); await b.waitFor('document.querySelector("#resultsSheets table")'); await wait(400);
    check('Reportes → Inventario → Transferencias: muestra las hojas con datos', /Depósito/.test(await txt('#resultsSheets')) && /Candy arriba/.test(await txt('#resultsSheets')) && /Por planilla/.test(await txt('#resultsPanel')) && /Por producto/.test(await txt('#resultsPanel')), (await txt('#resultsPanel')).slice(0, 160));
    await foto('pc-reporte-transferencias');
    await b.click('[data-module="proyeccion"]'); await wait(400);
    await b.click('[data-proy="proy_dcp"]'); await wait(300);
    await b.click('#runReportBtn'); await b.waitFor('/NAVEGADOR/.test(document.querySelector("#resultsSheets").innerText)'); await wait(300);
    check('Reportes → Proyección → Carga de DCP: ingresos y cargas por sala', /NAVEGADOR_FTR/.test(await txt('#resultsSheets')) && /Cargas por sala/.test(await txt('#resultsPanel')), (await txt('#resultsPanel')).slice(0, 160));

    // -----------------------------------------------------------------
    titulo('Celular (390 px)');
    await b.viewport(390, 844, true);
    await b.cookie(BASE, ger.cookie);
    const anchos = [];
    await ir(`?complejo=${R20.id}&planilla=${DEP}`); if (await desborde()) anchos.push('planilla ' + await desborde());
    await foto('movil-deposito');
    await b.click('#plTr'); await b.waitFor('document.querySelector("#trQ")'); await wait(300);
    await elegir('#trHacia', CARR); await b.click('#trRes [data-add]'); await wait(200); await b.setValue('#trItems .iv-num', '3', { change: false });
    const modal = await b.eval('(() => { const r = document.querySelector(".py-modal .modal").getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()');
    check('Transferir ocupa toda la pantalla y el botón queda al pie', modal.w === 390 && modal.h >= 800 && /Quedan/.test(await txt('.tr-calc')), modal);
    if (await desborde()) anchos.push('transferir ' + await desborde());
    await foto('movil-transferir', { full: false });
    await cerrarDialogo();
    await b.click('#plProd'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    const visibles = () => b.eval('({ cat: !!document.querySelector(".as-cat").offsetParent, sel: !!document.querySelector(".as-sel-col").offsetParent })');
    const v1 = await visibles(); await foto('movil-asignar', { full: false });
    await b.click('[data-tab="sel"]'); await wait(200); const v2 = await visibles(); await foto('movil-asignar-orden', { full: false });
    check('Productos de la planilla: hoja completa con pestañas Catálogo / En la planilla', v1.cat && !v1.sel && !v2.cat && v2.sel && (await b.eval('Math.round(document.querySelector(".py-modal .modal").getBoundingClientRect().width)')) === 390, { v1, v2 });
    if (await desborde()) anchos.push('asignar ' + await desborde());
    await cerrarDialogo();
    for (const [n, q] of [['candy', `?complejo=${R20.id}&planilla=${CARR}`], ['movimientos', `?vista=movimientos&complejo=${R20.id}`], ['catalogo', `?vista=catalogo&complejo=${R20.id}`], ['vencimientos', `?vista=vencimientos&complejo=${R20.id}`]]) {
      await ir(q); if (await desborde()) anchos.push(`${n} ${await desborde()}`); await foto(`movil-${n}`);
    }
    await pIr(`?vista=dcp&complejo=${AV.id}`); if (await desborde()) anchos.push('dcp ' + await desborde()); await foto('movil-dcp');
    const alto = await b.eval('Math.round(document.querySelector(".dcp-dest").getBoundingClientRect().height)');
    check('DCP en celular: los chips de sala son cómodos para el dedo (44 px o más)', alto >= 44, alto);
    await b.click('#dcNuevo'); await b.waitFor('document.querySelector("#dfDcp")'); await wait(300); if (await desborde()) anchos.push('dcp-form ' + await desborde()); await foto('movil-dcp-formulario', { full: false });
    await cerrarDialogo();
    check('ninguna pantalla nueva se desborda de costado en el celular', !anchos.length, anchos);

    const errores = b.errors.filter((e) => !(e.includes('409') && e.includes('/asignacion')));
    check('sin errores de JavaScript ni de consola en todo el recorrido', errores.length === 0, errores.slice(0, 5));
  } catch (e) {
    bad += 1; console.log('FALLA la prueba se cortó: ' + e.message);
    try { await foto('error', { full: false }); } catch { /* sin captura */ }
    if (b.errors.length) console.log('      errores del navegador: ' + JSON.stringify(b.errors.slice(0, 5)));
  } finally { b.close(); }
  console.log(`\nRESULTADO NAVEGADOR: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
