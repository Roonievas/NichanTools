// Pruebas en el navegador (Chrome sin ventana, por CDP) de Transferencias,
// Importar Excel (Planillas), Asignar y Mover productos, importación de
// Vencimientos y Carga de DCP. Corre después de v_api.js, sobre la misma base de prueba.
// Los Excel y las capturas que genera quedan en salida/ (fuera de git).
// Uso: BASE=... OUT_DIR=... node v_browser.js
const fs = require('node:fs');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { open, wait } = require('../inventario/cdp');
const { login, BASE } = require('../inventario/client');
const { put } = require('../inventario/productos');
const { armarXls, armarXlsx, libroProductos } = require('./excel-armar');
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
  const DEP = pl('Depósito'); const CARR = pl('Candy arriba'); const CABA = pl('Candy abajo'); const G1 = pl('Gaveta 1'); const G2 = pl('Gaveta 2'); const G3 = pl('Gaveta 3'); const G4 = pl('Gaveta 4');
  const datos = async () => (await adm.get(`${I}/transferencias/datos?sucursal_id=${R20.id}`)).body;
  const stock = async (planilla, pid) => { const d = await datos(); return d.planillas.find((p) => p.id === planilla).stock[pid]; };
  let d0 = await datos();
  const prod = (codigo) => d0.productos.find((p) => p.codigo === codigo);
  const BALDE = prod('1001'); const VASOS = prod('1002'); const COCA = prod('1004');
  // Punto de partida (v_api.js dejó los productos repartidos de otra forma):
  // Vasos también en Candy arriba, Coca en Depósito y los baldes en cajas de 50.
  await adm.post(`${I}/planillas/${CARR}/asignacion/agregar`, { producto_ids: [VASOS.id] });
  await adm.post(`${I}/planillas/${CARR}/mover`, { hacia_planilla_id: DEP, producto_ids: [COCA.id] });
  await put(ger, `${I}/pedidos/productos/${BALDE.id}`, { unidad_compra: 'caja', factor_compra: 50 });
  d0 = await datos();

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
    check('Inicio (Gerente): botones "Asignar productos" e "Importar Excel"; ya no hay nada de "Catálogo"', /Asignar productos/.test(await txt('#ivAsignar')) && /Importar Excel/.test(await txt('#ivImp')) && !(await existe('a[href*="vista=catalogo"]')) && !/cat[aá]logo/i.test(await cuerpo()));
    const menu = await b.eval('[...document.querySelectorAll("a")].map((a) => a.getAttribute("href") || "")');
    check('menú lateral: Movimientos en Inventario (sin Catálogo) y Carga de DCP en Proyección', menu.includes('/inventario.html?vista=movimientos') && !menu.some((x) => /catalogo/.test(x)) && menu.includes('/proyeccion.html?vista=dcp'));
    await ir(`?vista=catalogo&complejo=${R20.id}`);
    check('la dirección vieja de Catálogo ya no abre esa sección', !/cat[aá]logo/i.test(await txt('#ivRoot')) && !(await existe('#ctImp')), (await txt('#ivRoot')).slice(0, 120));
    await ir(`?vista=stock&complejo=${R20.id}`);
    check('Stock general: botón "Transferir"', /Transferir/.test(await txt('#stTr')));
    await ir(`?vista=vencimientos&complejo=${R20.id}`);
    check('Vencimientos: "Importar Excel" y "Descargar plantilla"', (await existe('#vcImp')) && (await b.eval('document.querySelector("#vcPlantilla").getAttribute("href")')) === '/api/inventario/lotes/plantilla');
    await b.cookie(BASE, invR20.cookie);
    await ir(`?complejo=${R20.id}`);
    check('Staff de inventario: asigna productos pero no ve "Importar Excel"', (await existe('#ivAsignar')) && !(await existe('#ivImp')));

    // -----------------------------------------------------------------
    titulo('Transferir desde una planilla');
    await b.cookie(BASE, ger.cookie);
    await ir(`?complejo=${R20.id}&planilla=${DEP}`);
    check('la planilla tiene "Transferir", "Asignar productos" y "Mover productos", y muestra el código', (await existe('#plTr')) && /Asignar productos/.test(await txt('#plProd')) && /Mover productos/.test(await txt('#plMover')) && /1001/.test(await txt('.py-table tbody')));
    await b.click('#plTr'); await b.waitFor('document.querySelector("#trQ")'); await wait(300);
    check('el panel abre con "Desde" precargada (Depósito) y "Hacia" sin esa planilla', (await b.eval('document.querySelector("#trDesde").value')) === String(DEP) && !(await b.eval(`[...document.querySelector("#trHacia").options].some((o) => o.value === "${DEP}")`)) && (await b.eval('document.querySelector(".py-modal [data-ok]").disabled')));
    await b.setValue('#trQ', '1002', { change: false }); await wait(200);
    check('el buscador encuentra por código y muestra "Hay N"', (await cuenta('#trRes .tr-op')) === 1 && /Vasos 32 oz/.test(await txt('#trRes')) && new RegExp(`Hay ${VASOS ? d0.planillas.find((p) => p.id === DEP).stock[VASOS.id] : ''}`).test(await txt('#trRes')), await txt('#trRes'));
    await b.click(`[data-add="${VASOS.id}"]`); await wait(200);
    const hayVasos = d0.planillas.find((p) => p.id === DEP).stock[VASOS.id]; const enCandyVasos = d0.planillas.find((p) => p.id === CARR).stock[VASOS.id] || 0;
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
    titulo('Asignar productos');
    const asignacion = async () => (await adm.get(`${I}/asignacion?sucursal_id=${R20.id}`)).body;
    const enPl = (a, planilla) => a.planillas.find((p) => p.id === planilla).productos;
    const marcar = (sel) => b.click(sel);
    await ir(`?complejo=${R20.id}`);
    await b.click('#ivAsignar'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    let as0 = await asignacion();
    const anchoModal = await b.eval('Math.round(document.querySelector(".py-modal .modal").getBoundingClientRect().width)');
    check('modal grande, sin la palabra "Catálogo"', anchoModal >= 900 && /Asignar productos/.test(await txt('.py-modal h2, .py-modal h3')) && !/cat[aá]logo/i.test(await txt('.py-modal')), anchoModal);
    check('abre en "Sin asignar" cuando queda alguno, con su contador', (await b.eval('document.querySelector("[data-filtro=sin]").getAttribute("aria-pressed")')) === 'true' && as0.sin_asignar >= 1 && (await cuenta('#asLista .as-row')) === as0.sin_asignar && (await txt('#asNSin')) === String(as0.sin_asignar), [as0.sin_asignar, await cuenta('#asLista .as-row')]);
    await b.click('[data-filtro="todos"]'); await wait(200);
    check('"Todos": cada fila con casilla, descripción, código en gris y chips de las planillas donde ya está', (await cuenta('#asLista .as-row')) === as0.productos.length && (await cuenta('#asLista .as-row input[type=checkbox]')) === as0.productos.length && /^1001$/.test(await b.eval(`document.querySelector('#asLista input[data-id="${BALDE.id}"]').closest('.as-row').querySelector('.iv-cod').innerText.trim()`)) && /Depósito/.test(await b.eval(`document.querySelector('#asLista input[data-id="${BALDE.id}"]').closest('.as-row').querySelector('.as-chips').innerText`)), await cuenta('#asLista .as-row'));
    await b.setValue('#asQ', '1003', { change: false }); await wait(150);
    const porCodigo = (await cuenta('#asLista .as-row')) === 1 && /Gomitas/.test(await txt('#asLista'));
    await b.setValue('#asQ', 'vasos 32', { change: false }); await wait(150);
    check('buscador por código y por descripción', porCodigo && (await cuenta('#asLista .as-row')) === 1 && /Vasos 32 oz/.test(await txt('#asLista')));
    await b.setValue('#asQ', '', { change: false });
    await elegir('#asDe', G1); await wait(200);
    check('filtro "De una planilla": solo los de Gaveta 1', (await cuenta('#asLista .as-row')) === enPl(as0, G1).length && enPl(as0, G1).length >= 2, await cuenta('#asLista .as-row'));
    // Tildar varios -> elegir la planilla de destino -> "Agregar a Gaveta 3".
    await elegir('#asPl', G3); await wait(200);
    check('sin nada tildado el botón dice "Agregar a Gaveta 3" y está apagado', /Agregar a Gaveta 3/.test(await txt('#asAgregar')) && (await b.eval('document.querySelector("#asAgregar").disabled')) && /Gaveta 3 todavía no tiene productos/.test(await txt('#asOrden')));
    const GOM = as0.productos.find((p) => p.codigo === '1003');
    await marcar(`#asLista input[data-id="${VASOS.id}"]`); await marcar(`#asLista input[data-id="${GOM.id}"]`); await wait(150);
    check('al tildar dos: "2 seleccionados" y se habilita', (await txt('#asNSel')) === '2 seleccionados' && !(await b.eval('document.querySelector("#asAgregar").disabled')), await txt('#asNSel'));
    await foto('pc-asignar', { full: false });
    await b.click('#asAgregar'); await b.waitFor('document.querySelector(".iv-okmark")'); await sinOk(); await wait(300);
    let as1 = await asignacion();
    check('quedan en Gaveta 3 (en 0) y siguen en Gaveta 1: un producto puede estar en varias planillas', enPl(as1, G3).map((x) => x.id).sort().join() === [VASOS.id, GOM.id].sort().join() && enPl(as1, G3).every((x) => x.cantidad === 0) && enPl(as1, G1).some((x) => x.id === GOM.id) && (await stock(G1, GOM.id)) === 12, enPl(as1, G3));
    check('se guarda en el momento: el pie lo confirma y la fila queda marcada como ya asignada', /2 productos agregados a Gaveta 3/.test(await txt('#asPie')) && (await b.eval(`document.querySelector('#asLista input[data-id="${GOM.id}"]').disabled`)) && /Gaveta 3/.test(await txt('#asLista .as-chip.esta')) && (await txt('#asN')) === '2 productos', await txt('#asPie'));
    // "Todos" los que quedan sin asignar.
    await b.click('[data-filtro="sin"]'); await wait(200);
    await marcar('#asTodos'); await wait(150);
    const tildados = await cuenta('#asLista input:checked');
    await b.click('#asAgregar'); await b.waitFor('document.querySelector(".iv-okmark")'); await sinOk(); await wait(300);
    as1 = await asignacion();
    check('casilla "Todos" + Agregar: no queda ninguno sin asignar y lo dice', tildados === as0.sin_asignar && as1.sin_asignar === 0 && /No queda ninguno sin asignar/.test(await txt('#asLista')), [tildados, as1.sin_asignar]);
    // "En esta planilla": orden (se guarda solo) y quitar.
    await elegir('#asPl', DEP); await wait(300);
    const orden = () => b.eval('[...document.querySelectorAll("#asOrden .as-sel")].map((x) => Number(x.dataset.id))');
    const o1 = await orden();
    check('a la derecha, "En Depósito" con sus productos y cuánto hay de cada uno', (await txt('#asTit')) === 'En Depósito' && o1.join() === enPl(as1, DEP).map((x) => x.id).join() && o1.length >= 3 && /Hay \d/.test(await txt('#asOrden')), o1);
    await b.eval('(() => { const m = document.querySelector("#asOrden .as-mango"); m.focus(); m.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); })()'); await wait(700);
    const o2 = await orden();
    check('orden con el teclado: flecha abajo baja el producto un lugar y queda guardado', o2[0] === o1[1] && o2[1] === o1[0] && enPl(await asignacion(), DEP).map((x) => x.id).join() === o2.join() && /Orden guardado/.test(await txt('#asPie')), o2);
    const r = await b.eval('(() => { const f = document.querySelectorAll("#asOrden .as-sel"); const a = f[0].querySelector(".as-mango").getBoundingClientRect(); const z = f[f.length - 1].getBoundingClientRect(); return { x: a.left + a.width / 2, y: a.top + a.height / 2, y2: z.bottom - 4 }; })()');
    await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 6; i += 1) { await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y + ((r.y2 - r.y) * i) / 6, button: 'left', buttons: 1 }); await wait(40); }
    await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y2, button: 'left', clickCount: 1 }); await wait(700);
    const o3 = await orden();
    check('orden arrastrando: el primero queda último y se guarda', o3[o3.length - 1] === o2[0] && o3.length === o2.length && enPl(await asignacion(), DEP).map((x) => x.id).join() === o3.join(), o3);
    await b.click(`#asOrden [data-quitar="${VASOS.id}"]`); await b.waitFor('document.querySelector(".as-constock")');
    check('quitar un producto con stock: confirma y sugiere moverlo', /Vasos 32 oz todavía tiene/.test(await txt('.as-constock')) && (await existe('#asMover')) && (await existe('#asVolver')) && (await existe('#asQuitar')), await txt('.as-constock'));
    await foto('pc-asignar-con-stock', { full: false });
    await b.click('#asVolver'); await wait(200);
    check('"Dejarlo en Depósito": no se quitó ni se perdió el stock', !(await existe('.as-constock')) && (await cuenta('#asOrden .as-sel')) === o3.length && (await stock(DEP, VASOS.id)) === hayVasos - 40);
    await elegir('#asPl', G3); await wait(300);
    await b.click(`#asOrden [data-quitar="${GOM.id}"]`); await wait(700);
    check('quitar uno sin stock: sale directo y sigue en sus otras planillas', !enPl(await asignacion(), G3).some((x) => x.id === GOM.id) && enPl(await asignacion(), G3).some((x) => x.id === VASOS.id) && /ya no está en Gaveta 3/.test(await txt('#asPie')) && (await stock(G1, GOM.id)) === 12, [enPl(await asignacion(), G3), VASOS.id, await stock(G1, GOM.id)]);
    await cerrarDialogo(); await wait(500);
    await ir(`?complejo=${R20.id}&planilla=${DEP}`);
    check('la planilla muestra los asignados, en el orden elegido', JSON.stringify(await b.eval('[...document.querySelectorAll(".py-table tbody tr")].map((x) => Number(x.dataset.pid))')) === JSON.stringify(o3));
    await ir(`?complejo=${R20.id}&planilla=${G4}`);
    check('planilla sin productos: estado vacío con "Asignar productos"', /todavía no tiene productos/.test(await txt('.py-empty')) && /Asignar productos/.test(await txt('.py-empty .btn')));
    await b.click('.py-empty [data-accion="add"]'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    check('desde una planilla abre con esa planilla elegida', (await b.eval('document.querySelector("#asPl").value')) === String(G4) && (await txt('#asTit')) === 'En Gaveta 4');
    await cerrarDialogo();

    // -----------------------------------------------------------------
    titulo('Mover productos');
    await ir(`?complejo=${R20.id}&planilla=${DEP}`);
    const cocaDep = await stock(DEP, COCA.id);
    await b.click('#plMover'); await b.waitFor('document.querySelector("#mvHacia")'); await wait(300);
    check('ayuda corta que lo diferencia de Transferir, origen fijo y botón apagado', /toda su cantidad/.test(await txt('.mv-ayuda')) && /Transferir/.test(await txt('.mv-ayuda')) && (await b.eval('document.querySelector("#mvDesde").value')) === 'Depósito' && (await b.eval('document.querySelector(".py-modal [data-ok]").disabled')) && (await cuenta('#mvLista .as-row')) === o3.length, await txt('.mv-ayuda'));
    await b.setValue('#mvQ', '1004', { change: false }); await wait(150);
    await marcar(`#mvLista input[data-id="${COCA.id}"]`); await wait(150);
    check('con productos tildados pide el destino', /Elegí hacia dónde van/.test(await txt('#mvResumen')) && (await b.eval('document.querySelector(".py-modal [data-ok]").disabled')), await txt('#mvResumen'));
    await elegir('#mvHacia', G4); await wait(200);
    check('antes de confirmar dice qué va a pasar', /Mover 1 producto a Gaveta 4/.test(await txt('.py-modal [data-ok]')) && new RegExp(`Deja de estar en Depósito y pasa a Gaveta 4, con ${cocaDep} unidades`).test(await txt('#mvResumen')), await txt('#mvResumen'));
    await foto('pc-mover', { full: false });
    await b.click('.py-modal [data-ok]'); await b.waitFor('document.querySelector(".iv-okmark")');
    check('al mover aparece el check animado', /1 producto movido a Gaveta 4/.test(await txt('.iv-okmark')));
    await sinOk(); await wait(500);
    const as2 = await asignacion();
    check('deja de estar en Depósito y pasa a Gaveta 4 con su cantidad', !enPl(as2, DEP).some((x) => x.id === COCA.id) && enPl(as2, G4).some((x) => x.id === COCA.id && x.cantidad === cocaDep) && !(await existe(`.py-table tbody tr[data-pid="${COCA.id}"]`)), enPl(as2, G4));
    const hMov = await txt('.iv-hist ol');
    check('historial del origen: "Movido a Gaveta 4 · quién · cuándo"', new RegExp(`−${cocaDep} Coca 500\\s*movido a Gaveta 4 · Prueba · hoy \\d\\d:\\d\\d`).test(hMov), hMov.slice(0, 200));
    await ir(`?complejo=${R20.id}&planilla=${G4}`);
    check('historial del destino: "Movido desde Depósito"', new RegExp(`\\+${cocaDep} Coca 500\\s*movido desde Depósito`).test(await txt('.iv-hist ol')) && (await txt(`.py-table tbody tr[data-pid="${COCA.id}"] .iv-total`)) === String(cocaDep), (await txt('.iv-hist ol')).slice(0, 200));
    // Desde "quitar con stock" se llega a Mover con el producto ya tildado.
    await ir(`?complejo=${R20.id}&planilla=${DEP}`);
    await b.click('#plProd'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    await b.click(`#asOrden [data-quitar="${VASOS.id}"]`); await b.waitFor('document.querySelector("#asMover")');
    await b.click('#asMover'); await b.waitFor('document.querySelector("#mvHacia")'); await wait(300);
    check('"Mover a otra planilla" abre Mover con ese producto ya tildado', (await cuenta('#mvLista input:checked')) === 1 && (await b.eval(`document.querySelector('#mvLista input[data-id="${VASOS.id}"]').checked`)));
    await cerrarDialogo();
    check('…y si se cancela no cambia nada', (await stock(DEP, VASOS.id)) === hayVasos - 40);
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
    titulo('Importar Excel desde Planillas');
    await b.cookie(BASE, ger.cookie);
    await ir(`?complejo=${R20.id}`);
    // Como el Excel real: 3 filas de título, una en blanco, Código / Descripción / Conteo,
    // 163 filas (160 productos nuevos, uno igual, uno con otra descripción y uno sin código) y el total.
    const libro = libroProductos(160);
    const hojaX = libro.hojas[1].filas;
    hojaX.splice(5, 0, [1001, 'BALDE POCHOCLO 85OZ', 5], [1002, 'Vasos 32 oz XL', 7], ['', 'Fila sin código', 1]);
    const xc = path.join(TMP, 'conteo-ruta20.xls');
    fs.writeFileSync(xc, armarXls(libro.hojas));
    const sel = (id) => b.eval(`document.querySelector(${JSON.stringify(id)}).selectedOptions[0].text`);
    const antesImp = await asignacion();
    const stockAntes = JSON.stringify((await datos()).planillas.map((p) => [p.id, p.stock]));
    await subir('#ivImp', xc);
    await b.waitFor('document.querySelector("#im_codigo")'); await wait(200);
    check('encuentra el encabezado debajo de los títulos y lo muestra: "Encabezado en la fila 5"', /Encabezado en la fila/.test(await txt('.im-enc')) && /^5 · Código · Descripción · Conteo$/.test(await sel('#imEnc')) && (await cuenta('#imEnc option')) === 30, await sel('#imEnc'));
    check('cada selector muestra el nombre real de la columna y un ejemplo', (await sel('#im_codigo')) === 'Código — ej.: 1001' && (await sel('#im_descripcion')) === 'Descripción — ej.: BALDE POCHOCLO 85OZ' && (await sel('#im_conteo')) === 'Conteo — ej.: 5', [await sel('#im_codigo'), await sel('#im_descripcion'), await sel('#im_conteo')]);
    check('solo ofrece las columnas que tienen algo (3)', (await cuenta('#im_codigo option')) === 4);
    const muestra = await b.eval('(() => { const e = document.querySelector(".im-muestra"); const f = [...e.querySelectorAll("tbody tr")]; return { n: f.length, primera: f[0].innerText.replace(/\\s+/g, " ").trim(), alto: getComputedStyle(e).overflowY, ancho: getComputedStyle(e).overflowX }; })()');
    check('tabla del paso de columnas: las primeras 10 filas de datos (no los títulos), con scroll', muestra.n === 10 && muestra.primera === '6 1001 BALDE POCHOCLO 85OZ 5' && /auto|scroll/.test(muestra.alto) && /auto|scroll/.test(muestra.ancho) && /Primeras 10 de 163 filas/.test(await txt('.im-cuenta')), muestra);
    check('ignora las filas vacías y el total del final, y lo avisa', (await txt('#imTotal')) === '163 filas' && /se ignora 1 fila de totales o pie al final/.test(await txt('.im-cuenta')), await txt('.im-cuenta'));
    await elegir('#imEnc', 0); await wait(300);
    const sinMapa = (await b.eval('document.querySelector("#im_codigo").value')) === '';
    await elegir('#imEnc', 3); await wait(300);
    check('si se elige otra fila como encabezado se vuelve a detectar todo', sinMapa && (await sel('#im_codigo')) === 'Código — ej.: 1001' && (await txt('#imTotal')) === '163 filas');
    check('el Conteo se ignora salvo que se tilde "Usar Conteo como cantidad en la planilla"', !(await b.eval('document.querySelector("#imUsar").checked')) && (await b.eval('document.querySelector("#imConteoMas").hidden')) && /el Conteo se ignora/.test(await txt('#imConteoNota')), await txt('.im-conteo'));
    await foto('pc-importar-columnas', { full: false });
    await b.click('#imSig'); await b.waitFor('document.querySelector(".im-todas tbody tr")'); await wait(300);
    const clases = await b.eval('(() => { const o = {}; document.querySelectorAll(".im-todas tbody tr").forEach((t) => { const k = t.className.trim(); o[k] = (o[k] || 0) + 1; }); return o; })()');
    const todas = await b.eval('(() => { const e = document.querySelector(".im-todas"); const f = e.querySelectorAll("tbody tr"); return { n: f.length, desliza: e.scrollHeight > e.clientHeight + 50, primera: f[0].cells[0].innerText, ultima: f[f.length - 1].cells[0].innerText }; })()');
    check('vista previa: todas las filas (163), con scroll, contador y el número de fila del Excel', todas.n === 163 && todas.desliza && (await txt('#imFilas')) === '163 filas' && todas.primera === '6' && todas.ultima === '168', todas);
    check('cada fila con su estado: 160 nuevos, 1 actualiza la descripción, 1 sin cambios y 1 con error', clases.nueva === 160 && clases.actualiza === 1 && clases.igual === 1 && clases.error === 1, clases);
    const fondo = (c) => b.eval(`getComputedStyle(document.querySelector('.im-todas tr.${c} td')).backgroundColor`);
    check('cada estado tiene su color', new Set([await fondo('nueva'), await fondo('actualiza'), await fondo('error')]).size === 3);
    check('el botón dice cuántos productos se importan', /Importar 162 productos/.test(await txt('#imSig')), await txt('#imSig'));
    await foto('pc-importar-vista-previa', { full: false });
    await b.click('#imSig'); await b.waitFor('/Importación lista/.test(document.querySelector("#imCuerpo").innerText)'); await wait(300);
    check('al terminar: "Se importaron 162 productos (160 nuevos)… Ahora asignalos a sus planillas"', /^Se importaron 162 productos \(160 nuevos\)\. 1 fila con error no se importó\. Ahora asignalos a sus planillas\.$/.test(await txt('#imListo')), await txt('#imListo'));
    check('…con un botón para asignarlos', /Asignar productos \(160 sin asignar\)/.test(await txt('#imFinal')), await txt('#imFinal'));
    await foto('pc-importar-listo', { full: false });
    const despImp = await asignacion();
    check('crea los nuevos sin planilla y actualiza la descripción del que ya estaba', despImp.productos.length === antesImp.productos.length + 160 && despImp.sin_asignar === antesImp.sin_asignar + 160 && despImp.productos.find((p) => p.codigo === '1002').nombre === 'Vasos 32 oz XL' && despImp.productos.some((p) => p.codigo === '3259' && p.nombre === libro.productos[159][1] && !p.planillas.length), [despImp.productos.length, despImp.sin_asignar]);
    check('no tocó el stock ni las asignaciones (aunque el Excel traía Conteo)', JSON.stringify((await datos()).planillas.map((p) => [p.id, p.stock])) === stockAntes && JSON.stringify(despImp.planillas.map((p) => p.productos)) === JSON.stringify(antesImp.planillas.map((p) => p.productos)));
    check('recuerda el mapeo de columnas para la próxima vez', ((await ger.get(`${I}/importar/mapeo?sucursal_id=${R20.id}&tipo=productos`)).body.mapeo || {}).codigo === 'Código');
    await b.click('#imFinal'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    check('el botón abre "Asignar productos" filtrado en "Sin asignar"', (await b.eval('document.querySelector("[data-filtro=sin]").getAttribute("aria-pressed")')) === 'true' && (await cuenta('#asLista .as-row')) === 160 && (await txt('#asNSin')) === '160', await cuenta('#asLista .as-row'));
    await foto('pc-asignar-sin-asignar', { full: false });
    await cerrarDialogo(); await wait(300);
    check('Inicio no ofrece ninguna otra forma de dar de alta productos', !/Agregar producto|Producto nuevo/.test(await txt('#ivRoot')));
    // Opción "Usar Conteo como cantidad en la planilla".
    const xq = path.join(TMP, 'conteo-gaveta3.xlsx');
    fs.writeFileSync(xq, armarXlsx([{ nombre: 'Hoja1', filas: [['Código', 'Descripción', 'Conteo'], [1002, 'Vasos 32 oz XL', 20], [3100, libro.productos[0][1], 33]] }]));
    const AGUA = despImp.productos.find((p) => p.codigo === '3100');
    const vasosDep = await stock(DEP, VASOS.id);
    await subir('#ivImp', xq);
    await b.waitFor('document.querySelector("#im_codigo")'); await wait(200);
    await b.click('#imUsar'); await wait(150);
    check('al tildarla pide la planilla y si reemplaza o suma', !(await b.eval('document.querySelector("#imConteoMas").hidden')) && (await cuenta('#imPl option')) >= 5 && (await b.eval('document.querySelector("[name=imCModo]:checked").value')) === 'reemplazar' && !(await b.eval(`[...document.querySelector("#imPl").options].some((o) => o.value === "${CARR}")`)), await txt('.im-conteo'));
    await elegir('#imPl', G3);
    await foto('pc-importar-conteo', { full: false });
    await b.click('#imSig'); await b.waitFor('document.querySelector(".im-todas tbody tr")'); await wait(300);
    check('la vista previa muestra el antes → después de esa planilla', /Gaveta 3: 0 → 20/.test(await txt('.im-todas')) && /se agrega con 33/.test(await txt('.im-todas')), await txt('.im-todas tbody'));
    await b.click('#imSig'); await b.waitFor('/Importación lista/.test(document.querySelector("#imCuerpo").innerText)'); await wait(300);
    await b.click('#imSig'); await wait(700);
    check('el Conteo queda como cantidad solo en Gaveta 3 (el resto del stock no cambia)', (await stock(G3, VASOS.id)) === 20 && (await stock(G3, AGUA.id)) === 33 && (await stock(DEP, VASOS.id)) === vasosDep, [await stock(G3, VASOS.id), await stock(G3, AGUA.id)]);

    // -----------------------------------------------------------------
    titulo('Vencimientos: importar Excel');
    await ir(`?vista=vencimientos&complejo=${R20.id}`);
    const lotes0 = (await adm.get(`${I}/lotes?sucursal_id=${R20.id}`)).body.lotes.length;
    const xv = path.join(TMP, 'vencimientos.xlsx');
    fs.writeFileSync(xv, armarXlsx([{ nombre: 'Lotes', filas: [['Vencimientos Ruta 20'], [], ['Producto', 'Código', 'Fecha de vencimiento', 'Cantidad'],
      ['', 1001, { fecha: '2028-03-25' }, 24], ['Producto raro', '', '2028-04-01', 10], ['  vasos 32OZ xl ', '', '02/11/2026', ''], ['BALDE POCHOCLO 85OZ', '', 'mañana', 3], ['cocá 500', '', '15/06/2028', 6]] }]));
    await subir('#vcImp', xv);
    await b.waitFor('document.querySelector("#im_vencimiento")'); await wait(200);
    const etiq = await b.eval('[...document.querySelectorAll(".iv-map label")].map((l) => l.innerText.trim())');
    check('paso de columnas: encabezado en la fila 3, Producto, Código (opcional), Fecha (obligatoria) y Cantidad (opcional)', /^3 · /.test(await sel('#imEnc')) && etiq.join('|') === 'Producto|Código|Fecha de vencimiento *|Cantidad' && (await sel('#im_producto')) === 'Producto — ej.: Producto raro' && (await sel('#im_vencimiento')) === 'Fecha de vencimiento — ej.: 2028-03-25' && /Sumar lotes nuevos/.test(await txt('.iv-modo')), [etiq, await sel('#im_vencimiento')]);
    await b.click('#imSig'); await b.waitFor('document.querySelector(".im-todas tbody tr")'); await wait(300);
    const estados = await b.eval('[...document.querySelectorAll(".im-todas tbody tr")].map((t) => t.cells[2].innerText.trim())');
    check('vista previa de todas las filas con su estado: OK, sin reconocer y fecha inválida', estados.join('|') === 'OK|Sin reconocer|OK|Fecha inválida|OK' && (await txt('#imFilas')) === '5 filas' && (await cuenta('.im-todas tr.aviso')) === 1 && /Importar 3 vencimientos/.test(await txt('#imSig')), [estados, await txt('#imSig')]);
    check('empareja por código y por nombre sin importar mayúsculas, acentos ni espacios; sin cantidad carga 1', /BALDE POCHOCLO 85OZ/.test(await txt('.im-todas tbody tr:nth-child(1)')) && /Vasos 32 oz XL/.test(await txt('.im-todas tbody tr:nth-child(3)')) && /(^| )1 /.test(await txt('.im-todas tbody tr:nth-child(3) td:nth-child(4)')) && /Coca 500/.test(await txt('.im-todas tbody tr:nth-child(5)')), await txt('.im-todas tbody tr:nth-child(3)'));
    await foto('pc-vencimientos-vista-previa', { full: false });
    await b.setValue('.im-asoc', 'Gomitas Mogul · 1003'); await wait(900);
    check('lo no reconocido se elige a mano y pasa a importarse', (await cuenta('.im-todas tr.sin_producto')) === 0 && (await cuenta('.im-todas tr.nueva')) === 4 && /Importar 4 vencimientos/.test(await txt('#imSig')), await txt('#imSig'));
    await b.click('#imSig'); await b.waitFor('/Importación lista/.test(document.querySelector("#imCuerpo").innerText)'); await wait(300);
    await b.click('#imSig'); await wait(900);
    const lotes1 = (await adm.get(`${I}/lotes?sucursal_id=${R20.id}`)).body;
    check('quedan cargados 4 vencimientos nuevos; el que no traía cantidad, con 1', lotes1.lotes.length === lotes0 + 4 && lotes1.lotes.some((l) => l.producto === 'Vasos 32 oz XL' && l.cantidad === 1 && l.fecha_venc === '2026-11-02') && lotes1.lotes.some((l) => l.producto === 'Gomitas Mogul' && l.fecha_venc === '2028-04-01' && l.cantidad === 10) && lotes1.lotes.some((l) => l.producto === 'BALDE POCHOCLO 85OZ' && l.fecha_venc === '2028-03-25' && l.cantidad === 24), lotes1.lotes.length);
    check('la pantalla recalcula los colores', /Vasos 32 oz XL/.test(await txt('.iv-lotes')) && (await cuenta('.iv-lote.vencido')) >= 1, (await txt('.iv-venc-kpis')).slice(0, 120));
    await foto('pc-vencimientos');
    // Volver a importar el mismo archivo: no duplica y recuerda la elección hecha a mano.
    await subir('#vcImp', xv); await b.waitFor('document.querySelector("#im_vencimiento")');
    await b.click('#imSig'); await b.waitFor('document.querySelector(".im-todas tbody tr")'); await wait(300);
    check('la elección a mano queda recordada y lo ya cargado no se duplica', (await cuenta('.im-todas tr.igual')) === 4 && (await cuenta('.im-todas tr.nueva')) === 0 && (await cuenta('.im-todas tr.sin_producto')) === 0 && /Gomitas Mogul/.test(await txt('.im-todas tbody tr:nth-child(2)')), await txt('.py-chips'));
    await cerrarDialogo();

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
    await b.click(`${card} .dcp-dest[aria-pressed="false"]`); await b.waitFor('document.querySelector("#dtFecha")');
    check('al tildar una sala pide la fecha y avisa que se suma solo al Contenido de servidores', /Se suma solo al Contenido de servidores/.test(await txt('.dcp-auto')) && (await b.eval('document.querySelector("#dtFecha").value')) === hoy);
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
    const caja = () => b.eval('(() => { const m = document.querySelector(".py-modal .modal"); const r = m.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), sobra: m.scrollWidth - m.clientWidth }; })()');
    await b.click('#plProd'); await b.waitFor('document.querySelector("#asQ")'); await wait(300);
    const visibles = () => b.eval('({ cat: !!document.querySelector(".as-cat").offsetParent, sel: !!document.querySelector(".as-sel-col").offsetParent })');
    const v1 = await visibles(); const cAs = await caja(); await foto('movil-asignar', { full: false });
    const dedo = await b.eval('({ fila: Math.round(document.querySelector("#asLista .as-row").getBoundingClientRect().height), boton: Math.round(document.querySelector("#asAgregar").getBoundingClientRect().height), visible: document.querySelector("#asAgregar").getBoundingClientRect().bottom <= innerHeight })');
    await b.click('[data-tab="sel"]'); await wait(200); const v2 = await visibles(); await foto('movil-asignar-orden', { full: false });
    check('Asignar productos: pantalla completa con pestañas "Productos" / "En esta planilla"', v1.cat && !v1.sel && !v2.cat && v2.sel && cAs.w === 390 && cAs.h >= 800 && cAs.sobra <= 0, { v1, v2, cAs });
    check('…con filas y botón cómodos para el dedo (44 px o más) y "Agregar" siempre a la vista', dedo.fila >= 44 && dedo.boton >= 44 && dedo.visible, dedo);
    if (await desborde()) anchos.push('asignar ' + await desborde());
    await cerrarDialogo();
    await b.click('#plMover'); await b.waitFor('document.querySelector("#mvHacia")'); await wait(300);
    const cMv = await caja(); await foto('movil-mover', { full: false });
    check('Mover productos ocupa toda la pantalla, sin desbordes', cMv.w === 390 && cMv.h >= 800 && cMv.sobra <= 0, cMv);
    if (await desborde()) anchos.push('mover ' + await desborde());
    await cerrarDialogo();
    await ir(`?complejo=${R20.id}`); if (await desborde()) anchos.push('inicio ' + await desborde()); await foto('movil-inicio');
    await subir('#ivImp', xc);
    await b.waitFor('document.querySelector("#im_codigo")'); await wait(300);
    const cIm = await caja(); await foto('movil-importar-columnas', { full: false });
    await b.click('#imSig'); await b.waitFor('document.querySelector(".im-todas tbody tr")'); await wait(300);
    const cIm2 = await caja(); await foto('movil-importar-vista-previa', { full: false });
    check('Importar Excel en el celular: pantalla completa, las tablas se deslizan adentro y el botón queda al pie', cIm.w === 390 && cIm.sobra <= 0 && cIm2.sobra <= 0 && (await cuenta('.im-todas tbody tr')) === 163 && (await b.eval('document.querySelector("#imSig").getBoundingClientRect().bottom <= innerHeight')), { cIm, cIm2 });
    if (await desborde()) anchos.push('importar ' + await desborde());
    await cerrarDialogo();
    for (const [n, q] of [['candy', `?complejo=${R20.id}&planilla=${CARR}`], ['movimientos', `?vista=movimientos&complejo=${R20.id}`], ['vencimientos', `?vista=vencimientos&complejo=${R20.id}`]]) {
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
