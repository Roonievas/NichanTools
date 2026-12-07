// Pruebas en el navegador (Chrome sin ventana) de Pedidos, de "cajas +
// sueltas" en las planillas y de las 2 lámparas de los NEC. Corre después
// de v_pedidos.js, sobre la misma base de prueba.
const fs = require('node:fs');
const path = require('node:path');
const { open, wait } = require('./cdp');
const { login, BASE } = require('./client');
const OUT = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'salida'));
const CAP = path.join(OUT, 'capturas'); fs.mkdirSync(CAP, { recursive: true });

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const I = '/api/inventario';

(async () => {
  const sup = await login('t_supervisor'); const inv = await login('t_staff_inventario'); const staff = await login('t_staff_operaciones'); const proy = await login('t_proyeccionista');
  const meta = (await sup.get(I + '/meta')).body; const AV = meta.complejos[0];
  const lista = (await sup.get(I + `/pedidos?sucursal_id=${AV.id}`)).body;
  const coca = lista.proveedores.find((p) => p.nombre === 'Coca-Cola');
  const b = await open({ profileDir: path.join(OUT, 'perfil-chrome-pedidos'), port: 9345 });
  const txt = (sel) => b.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`);
  const cuenta = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const toast = () => b.eval('[...document.querySelectorAll(".toast")].map((t) => t.innerText).join(" | ")');
  const foto = (nombre) => b.shot(path.join(CAP, nombre + '.png'));
  const desborde = async () => { const m = await b.eval('({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })'); return m.s > m.c ? `${m.s}/${m.c}` : ''; };
  const escribir = (sel, valor) => b.eval(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.value = ${JSON.stringify(String(valor))}; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const pedidos = async (q = '') => { await b.go(`${BASE}/inventario.html?vista=pedidos&complejo=${AV.id}${q}`); await b.waitFor('document.querySelector(".pd-tabs, .py-empty")'); await wait(400); };
  try {
    await b.viewport(1440, 900);
    titulo('Pedidos: acceso y pantalla');
    await b.cookie(BASE, staff.cookie);
    await b.go(`${BASE}/inventario.html?vista=pedidos`); await wait(700);
    check('Staff de Operaciones: no entra a Pedidos', !/inventario\.html/.test(await b.eval('location.pathname')));
    await b.cookie(BASE, sup.cookie);
    await pedidos();
    check('el menú de Inventario tiene "Pedidos" y queda marcado', /Pedidos/.test(await b.eval('[...document.querySelectorAll("a[href*=\\"vista=pedidos\\"]")].map((a) => a.innerText).join("|")')));
    check('pestañas de proveedor con su estado (Arcor recibido, Coca-Cola armado, Quento sin pedido)', /Arcor\s*Recibido/.test(await txt('.pd-tabs')) && /Coca-Cola\s*Armado/.test(await txt('.pd-tabs')) && /Quento\s*Sin pedido/.test(await txt('.pd-tabs')), await txt('.pd-tabs'));
    check('KPIs: vendido, pedido, recibido y cumplimiento', (await cuenta('.pd-kpis .iv-kpi')) === 4 && /Vendido en la semana/.test(await txt('.pd-kpis')) && /Cumplimiento\s*\d+\s*%/.test(await txt('.pd-kpis')), await txt('.pd-kpis'));
    check('pasos Armado → Enviado → Recibido, con quién y cuándo', (await cuenta('.pd-pasos li.hecho')) === 3 && /Enviado/.test(await txt('.pd-pasos')) && /t_supervisor/.test(await txt('.pd-pasos')));
    check('pedido cerrado: vendido / pedido / recibido / diferencia con color y texto', /Gomitas Arcor 30 gr/.test(await txt('.pd-tabla')) && /5 cajas/.test(await txt('.pd-tabla')) && /= 60 u/.test(await txt('.pd-tabla')) && (await cuenta('.pd-tabla .py-chip')) >= 4 && /OK/.test(await txt('.pd-tabla')));
    check('aviso "Falta cargar unidades por caja" en la fila sin factor', /Falta cargar unidades por caja/.test(await txt('.pd-aviso')) && (await cuenta('.pd-falta')) >= 1);
    await foto('pc-pedido-recibido');

    titulo('Armar, enviar y recibir (Coca-Cola)');
    await b.click(`[data-prov="${coca.id}"]`); await b.waitFor('document.querySelector(".pd-ped")'); await wait(300);
    check('la columna Pedido viene con el sugerido, que se muestra al lado en violeta', (await b.eval('document.querySelector(".pd-ped").value')) === '3' && /sugerido 3/.test(await txt('.pd-sug')) && /rgb\(122, 47, 224\)/.test(await b.eval('getComputedStyle(document.querySelector(".pd-sug")).color')));
    await escribir('.pd-ped', 4); await wait(150);
    check('lo que se cambia queda resaltado y avisa que hay cambios sin guardar', (await cuenta('.pd-tabla tr.editado')) === 1 && /= 4 bib|^$/.test((await txt('[data-eq]')).trim()) && /sin guardar/.test(await txt('#pdSucio')));
    await foto('pc-pedido-armado');
    await b.click('#pdGuardar'); await wait(700);
    check('"Guardar borrador"', /Borrador guardado/.test(await toast()) && (await b.eval('document.querySelector(".pd-ped").value')) === '4', await toast());
    // Chrome sin ventana no abre el diálogo de impresión: se arma la hoja y se la imprime a PDF por CDP.
    await b.eval('window.print = () => {}');
    await b.click('#pdPdf'); await wait(300);
    const pdf = await b.send('Page.printToPDF', { printBackground: false });
    const bytes = Buffer.from(pdf.result.data, 'base64');
    check('"Descargar PDF": hoja de impresión del pedido', bytes.slice(0, 5).toString() === '%PDF-' && bytes.length > 3000 && /Pedido Coca-Cola/.test(await b.eval('document.getElementById("pdPrint").innerText')) && /Coca bib/.test(await b.eval('document.getElementById("pdPrint").innerText')), bytes.length);
    await b.eval('document.body.classList.remove("pd-imprimiendo")');
    await b.click('#pdEnviar'); await b.waitFor('document.querySelector("#pdRecibir")'); await wait(1200);
    check('"Marcar como enviado": pasa a Enviado', /Coca-Cola\s*Enviado/.test(await txt('.pd-tabs')) && (await cuenta('.pd-ped')) === 0);
    await b.click('#pdRecibir'); await b.waitFor('document.querySelector(".pd-reci")');
    await b.click('#prTodo'); await wait(200);
    check('"Llegó todo como se pidió" copia Pedido → Recibido', (await b.eval('document.querySelector(".pd-reci .iv-num").value')) === '4' && (await cuenta('.pd-reci.ok')) === 1 && /1 de 1/.test(await txt('#prCuenta')));
    await b.click('.pd-reci [data-paso="-1"]'); await wait(150);
    check('botones − / + : con uno menos marca "Faltan 1" (rojo, con texto)', (await b.eval('document.querySelector(".pd-reci .iv-num").value')) === '3' && (await cuenta('.pd-reci.faltan')) === 1 && /Faltan 1/.test(await txt('.pd-reci')));
    await b.click('.pd-reci [data-paso="1"]'); await wait(150);
    await b.click('#prOk'); await wait(400);
    check('sin planilla de destino elegida no confirma', /Elegí a qué planilla/.test(await toast()), await toast());
    const gav = AV.planillas.find((p) => p.nombre === 'Gaveta 3').id;
    await b.eval(`(() => { const s = document.querySelector('#prPlanilla'); s.value = '${gav}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await b.click('#prOk'); await wait(250);
    const marca = await cuenta('.iv-okmark');
    await b.waitFor('document.querySelector(".pd-pasos")'); await wait(900);
    check('"Confirmar recepción": animación de check y queda Recibido', marca === 1 && /Coca-Cola\s*Recibido/.test(await txt('.pd-tabs')) && /Cumplimiento\s*100\s*%/.test(await txt('.pd-kpis')));
    const stock = (await sup.get(I + `/planillas/${gav}`)).body.items.find((i) => i.nombre === 'Coca bib');
    check('la mercadería se sumó a la planilla elegida (4 bib)', !!stock && stock.cantidad === 4, stock);

    titulo('Importar ventas y productos por proveedor');
    await b.click('#pdImp'); await b.waitFor('document.querySelector("#imElegir")');
    check('"Importar ventas del sistema" abre el asistente de importación', /Importar ventas del sistema/.test(await txt('.py-modal, dialog, .modal')) || (await cuenta('#imElegir')) === 1);
    await b.eval('document.querySelector("[data-cerrar]").click()'); await wait(200);
    await b.click('#pdUnid'); await b.waitFor('document.querySelector(".pd-unid")');
    check('ficha de unidades: se pide por, unidades por caja, rinde para la venta', /Se pide por/i.test(await txt('.pd-unid thead')) && /Unidades por caja/i.test(await txt('.pd-unid thead')) && /Rinde para la venta/i.test(await txt('.pd-unid thead')) && (await b.eval('document.querySelector(".pd-unid [data-k=factor_venta]").value')) === '50');
    await b.eval('document.querySelector("[data-cerrar]").click()'); await wait(200);
    await b.click('#pdProv'); await b.waitFor('document.querySelector("#pvNombre")');
    check('"+ Proveedor": nombre, día habitual de pedido, complejo y contacto', (await cuenta('#pvDia option')) === 8 && (await cuenta('#pvSuc')) === 1 && (await cuenta('#pvCont')) === 1);
    await b.eval('document.querySelector("[data-cerrar]").click()'); await wait(200);

    titulo('Staff de inventario: solo consulta');
    await b.cookie(BASE, inv.cookie); await pedidos();
    check('ve los pedidos pero no tiene botones para armar, enviar ni recibir', (await cuenta('.pd-tab')) >= 4 && (await cuenta('#pdImp, #pdProv, #pdRecibir, #pdGuardar, #pdEnviar, #pdUnid')) === 0 && (await cuenta('#pdCopiar')) === 1);

    titulo('Planillas: cajas + sueltas');
    await b.cookie(BASE, sup.cookie);
    await b.go(`${BASE}/inventario.html?complejo=${AV.id}&planilla=${AV.planillas.find((p) => p.nombre === 'Gaveta 1').id}`); await b.waitFor('document.querySelector("#plEditar")');
    await b.click('#plEditar'); await b.waitFor('document.querySelector(".iv-cajas")');
    check('los productos que vienen en caja tienen el botón "caja de N"; el resto no', (await cuenta('.iv-cajas')) >= 2 && /caja de 24/.test(await txt('.iv-cajas')) && (await cuenta('tr[data-pid] .iv-num')) > (await cuenta('.iv-cajas')), await txt('.iv-cajas'));
    await b.click('.iv-cajas'); await b.waitFor('document.querySelector("#cjC")');
    await escribir('#cjC', 3); await escribir('#cjS', 5); await wait(150);
    const total = await txt('#cjT');
    await b.click('[data-ok]'); await wait(300);
    check('"3 cajas + 5" muestra el total y lo escribe en la cantidad (3 × 24 + 5 = 77)', /3 × 24 \+ 5 = 77/.test(total) && (await b.eval('document.querySelector(".iv-cajas").parentElement.querySelector(".iv-num").value')) === '77', total);
    await b.click('#plCancelar'); await wait(300);

    titulo('Proyección: 2 lámparas en los NEC');
    await b.cookie(BASE, proy.cookie);
    await b.go(`${BASE}/proyeccion.html?vista=lamparas&complejo=${AV.id}`); await b.waitFor('document.querySelector(".py-lamp")'); await wait(400);
    check('la tarjeta del NEC muestra dos barras: "Lámpara 1 · 1.830 / 3.000 h" y "Lámpara 2 · 0 / 3.200 h"', (await cuenta('.py-lamp2')) === 1 && (await cuenta('.py-lamp2 .py-lamprow')) === 2 && (await cuenta('.py-lamp2 .py-bar')) === 2 && /Lámpara 1\s*1\.830 \/ 3\.000 h/.test(await txt('.py-lamp2')) && /Lámpara 2\s*0 \/ 3\.200 h/.test(await txt('.py-lamp2')), await txt('.py-lamp2'));
    check('cada barra con su estado en texto; las demás marcas siguen con una sola', (await cuenta('.py-lamp2 .py-lamprow .py-chip')) === 2 && (await cuenta('.py-lamp:not(.py-lamp2)')) >= 1);
    await b.click('.py-lamprow[data-n="2"]'); await b.waitFor('document.querySelector(".py-chartcard")'); await wait(500);
    check('cada lámpara abre su propia evolución de horas', /Lámpara 2/.test(await txt('.py-chartcard h2')));
    await foto('pc-lamparas-nec');
    await b.click('#lpControl'); await b.waitFor('document.querySelector(".py-qrow")');
    const nLamps = (await proy.get(`/api/proyeccion/lamparas?sucursal_id=${AV.id}`)).body.equipos.reduce((n, e) => n + e.lamparas.length, 0);
    check('al cargar horas hay una fila por lámpara ("Sala · Lámpara 2")', (await cuenta('.py-qrow')) === nLamps && /· Lámpara 1/.test(await txt('.py-quick')) && /· Lámpara 2/.test(await txt('.py-quick')), [await cuenta('.py-qrow'), nLamps]);
    await b.eval('document.querySelector("[data-cerrar]").click()'); await wait(200);
    await b.click('#lpCambio'); await b.waitFor('document.querySelector("#lkEq")');
    const necId = (await proy.get(`/api/proyeccion/lamparas?sucursal_id=${AV.id}`)).body.equipos.find((e) => e.lamparas.length === 2).id;
    await b.eval(`(() => { const s = document.querySelector('#lkEq'); s.value = '${necId}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`); await wait(200);
    check('al registrar un cambio se elige la lámpara (solo en los de 2)', (await b.eval('document.querySelector("#lkCualBox").hidden')) === false && (await cuenta('#lkCual [data-lamp]')) === 2);
    await b.click('#lkCual [data-lamp="2"]'); await wait(150);
    check('y trae la vida útil de ESA lámpara', (await b.eval('document.querySelector("#lkVida").value')) === '3.200' && (await b.eval('document.querySelector("#lkCual [data-lamp=\\"2\\"]").getAttribute("aria-checked")')) === 'true');
    await b.eval('document.querySelector("[data-cerrar]").click()'); await wait(200);
    await b.go(`${BASE}/proyeccion.html?vista=equipos&complejo=${AV.id}&equipo=${necId}`); await b.waitFor('document.querySelector(".py-hero")'); await wait(400);
    check('la ficha del proyector muestra las horas y el estado de las dos', /Lámpara 1\s*1\.830 h/.test(await txt('.py-hero-stats')) && /Lámpara 2\s*0 h/.test(await txt('.py-hero-stats')), await txt('.py-hero-stats'));

    titulo('Celular');
    await b.viewport(390, 800, true);
    const mal = [];
    await b.go(`${BASE}/proyeccion.html?vista=lamparas&complejo=${AV.id}`); await wait(600); { const x = await desborde(); if (x) mal.push(`lamparas ${x}`); } await foto('cel-lamparas-nec');
    await b.cookie(BASE, sup.cookie); await pedidos(); { const x = await desborde(); if (x) mal.push(`pedidos ${x}`); } await foto('cel-pedido');
    await b.click('#pdRecibir'); await b.waitFor('document.querySelector(".pd-reci")'); await wait(300); { const x = await desborde(); if (x) mal.push(`recibir ${x}`); }
    const paso = await b.eval('(() => { const r = document.querySelector(".pd-reci .iv-step").getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); })()');
    check('recepción en el celular: tarjetas por producto con "Pedido 5 cajas", botones − / + grandes y "Confirmar" fijo abajo', paso >= 44 && /Pedido 5 cajas/.test(await txt('.pd-rec')) && (await b.eval('getComputedStyle(document.querySelector(".pd-barra")).position')) === 'sticky' && (await b.eval('document.querySelector(".pd-reci .iv-num").getAttribute("inputmode")')) === 'numeric', paso);
    await foto('cel-recibir');
    for (const w of [360, 768]) { await b.viewport(w, 900, w < 700); await pedidos(); const x = await desborde(); if (x) mal.push(`pedidos ${w} ${x}`); }
    check('Pedidos, recepción y lámparas sin scroll horizontal a 360, 390 y 768 px', mal.length === 0, mal);

    const errores = b.errors.filter((e) => !/Failed to load resource: the server responded with a status of (400|403|409)/.test(e));
    check('sin errores de JavaScript en la consola', errores.length === 0, errores);
    console.log(`\nRESULTADO navegador Pedidos y lámparas: ${ok} pasan, ${bad} fallan`);
  } finally { b.close(); }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
