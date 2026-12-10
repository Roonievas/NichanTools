// Pruebas en el navegador (Chrome sin ventana, por CDP) de Inventario y de
// Anomalías / Pósters de Proyección. Corre después de v_api.js, sobre la
// misma base de prueba. Uso: BASE=... OUT_DIR=... node v_browser.js
const fs = require('node:fs');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { open, wait } = require('./cdp');
const { login, BASE } = require('./client');
const { alta } = require('./productos');
const { buildXlsxBuffer } = require(path.join(REPO, 'src/xlsx-writer'));
const OUT = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'salida'));
const CAP = path.join(OUT, 'capturas'); const TMP = path.join(OUT, 'archivos');
fs.mkdirSync(CAP, { recursive: true }); fs.mkdirSync(TMP, { recursive: true });

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const I = '/api/inventario';

(async () => {
  const adm = await login('t_admin_general'); const inv = await login('t_staff_inventario'); const sup = await login('t_supervisor');
  const staff = await login('t_staff_operaciones'); const proy = await login('t_proyeccionista'); const invR20 = await login('t_inv_r20');
  const meta = (await inv.get(I + '/meta')).body; const AV = meta.complejos[0];
  const pl = (n) => AV.planillas.find((p) => p.nombre === n).id;
  const b = await open({ profileDir: path.join(OUT, 'perfil-chrome'), port: 9342 });
  const txt = (sel) => b.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`);
  const cuenta = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const toast = () => b.eval('[...document.querySelectorAll(".toast")].map((t) => t.innerText).join(" | ")');
  const foto = (nombre, opts) => b.shot(path.join(CAP, nombre + '.png'), opts);
  const desborde = async () => { const m = await b.eval('({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })'); return m.s > m.c ? `${m.s}/${m.c}` : ''; };
  const ir = async (q) => { await b.go(`${BASE}/inventario.html${q}`); await wait(500); };
  // Elegir un archivo: el asistente crea un <input type="file"> oculto al tocar el botón.
  const subir = async (botonSel, archivo) => { await b.click(botonSel); await b.waitFor('document.querySelector("#imElegir")'); await b.click('#imElegir'); await b.waitFor('document.querySelector("body > input[type=file]")'); await b.setFiles('body > input[type=file]', [archivo]); await wait(200); await b.eval('(() => { const i = document.querySelector("body > input[type=file]"); if (i) i.dispatchEvent(new Event("change", { bubbles: true })); })()'); };
  try {
    // -----------------------------------------------------------------
    titulo('Acceso por rol');
    await b.viewport(1440, 900);
    await b.cookie(BASE, staff.cookie);
    await b.go(`${BASE}/inventario.html`); await wait(600);
    check('Staff de Operaciones: no entra a Inventario por URL ni lo ve en el menú', !/inventario\.html/.test(await b.eval('location.pathname')) && !(await b.eval('[...document.querySelectorAll("a")].some((a) => (a.getAttribute("href") || "").startsWith("/inventario.html"))')), await b.eval('location.pathname'));
    await b.cookie(BASE, proy.cookie);
    await b.go(`${BASE}/inventario.html`); await wait(600);
    check('Proyeccionista: tampoco entra a Inventario', !/inventario\.html/.test(await b.eval('location.pathname')));
    await b.cookie(BASE, inv.cookie);
    await ir('');
    const links = await b.eval('[...document.querySelectorAll("a")].map((a) => a.getAttribute("href") || "")');
    check('Staff de operaciones e inventario: ve Operaciones e Inventario (con sus 5 subsecciones), y no Proyección', links.some((l) => l === '/board.html') && links.filter((l) => l.startsWith('/inventario.html')).length >= 5 && !links.some((l) => l.startsWith('/proyeccion.html')));
    check('globito en el menú con los vencimientos críticos', (await txt('#invBadge')) === '1' && (await b.eval('getComputedStyle(document.querySelector("#invBadge")).display')) !== 'none', await txt('#invBadge'));

    // -----------------------------------------------------------------
    titulo('Inicio');
    check('KPIs (Candy de hoy, productos, desperdicio de hoy, vencimientos críticos) y una tarjeta por planilla', (await cuenta('.iv-kpi')) === 4 && (await cuenta('.iv-pl')) === 8 && /Candy de hoy/.test(await txt('.iv-kpis')) && (await cuenta('.iv-kpi .iv-spark')) === 1);
    check('la tarjeta de Candy dice "Hoy guardada" y las persistentes su última edición', /Hoy guardada/.test(await b.eval('[...document.querySelectorAll(".iv-pl")].find((x) => /Candy/.test(x.innerText)).innerText')) && /Editada hoy/.test(await b.eval('[...document.querySelectorAll(".iv-pl")].find((x) => /Gaveta 2/.test(x.innerText)).innerText')));
    await foto('pc-inicio');

    // -----------------------------------------------------------------
    titulo('Planilla diaria (Candy)');
    await ir(`?planilla=${pl('Candy')}`);
    check('productos agrupados por categoría, con la pista "Ayer: X" y el aviso de que hoy ya se guardó', (await cuenta('.iv-cat')) === 3 && /Ayer: 75 un\./.test(await txt('.iv-cols')) && /ya está guardado/.test(await txt('.iv-readonly')));
    check('el menú marca solo "Planillas"', (await b.eval('[...document.querySelectorAll(".sb-sublink.active")].map((a) => a.innerText.trim()).join(",")')) === 'Planillas');
    // Borrador automático
    await b.setValue('#pc' + (await b.eval('document.querySelector(".iv-row[data-n*=pophexagonal]").dataset.pid')), '17', { change: false });
    await wait(200);
    await ir(`?planilla=${pl('Candy')}`);
    check('autoguardado: al volver a entrar se recupera el conteo a medias', (await b.eval('document.querySelector(".iv-row[data-n*=pophexagonal] .iv-num").value')) === '17' && /Recuperamos/.test(await toast()), await toast());
    // Teclado: Enter pasa al siguiente
    await b.eval('(() => { const i = document.querySelectorAll(".iv-num")[0]; i.focus(); i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); })()');
    check('Enter pasa al producto siguiente', await b.eval('document.activeElement === document.querySelectorAll(".iv-num")[1]'));
    check('barra fija con el progreso "5 de 5 productos cargados" y el botón principal', /5 de 5 productos cargados/.test(await txt('#plProg')) && /Guardar corrección/.test(await txt('#plGuardar')), await txt('#plProg'));
    await foto('pc-candy');
    await b.click('#plGuardar');
    await b.waitFor('document.querySelector(".iv-okmark")');
    check('al guardar aparece el check animado', /guardad/i.test(await txt('.iv-okmark')));
    await wait(1300);
    check('queda guardado (Pop hexagonal en 17) y se borra el borrador', (await inv.get(I + `/planillas/${pl('Candy')}`)).body.items.find((i) => i.nombre === 'Pop hexagonal').cantidad === 17 && (await b.eval('Object.keys(localStorage).filter((k) => k.startsWith("inv_borrador_")).length')) === 0);
    const ayer = (await inv.get(I + `/planillas/${pl('Candy')}`)).body.anterior.fecha;
    await ir(`?planilla=${pl('Candy')}&fecha=${ayer}`);
    check('"Ver planilla del día": la de ayer en solo lectura, sin botón de guardar', /solo lectura/.test(await txt('.iv-readonly')) && (await cuenta('#plGuardar')) === 0 && (await b.eval('document.querySelector(".iv-num").readOnly')) === true && (await b.eval('document.querySelector("#plFecha").value')) === ayer);
    // Ruta 20: planilla diaria vacía que arranca en 0
    await b.cookie(BASE, invR20.cookie);
    const mR = (await invR20.get(I + '/meta')).body.complejos[0];
    await alta(adm, invR20, { nombre: 'Coca 500 ml', categoria: 'Bebidas', planilla_ids: [mR.planillas.find((p) => p.nombre === 'Candy arriba').id] });
    await ir(`?planilla=${mR.planillas.find((p) => p.nombre === 'Candy arriba').id}`);
    check('una Candy sin guardar hoy arranca en 0 (vacía) y dice "Guardar conteo de hoy"', (await b.eval('document.querySelector(".iv-num").value')) === '' && /Guardar conteo de hoy/.test(await txt('#plGuardar')) && /0 de 1/.test(await txt('#plProg')));
    await b.cookie(BASE, inv.cookie);

    // -----------------------------------------------------------------
    titulo('Planilla persistente (Gaveta 2)');
    await ir(`?planilla=${pl('Gaveta 2')}`);
    check('se muestra en modo lectura con botón "Editar" e historial de cambios', (await cuenta('#plEditar')) === 1 && (await cuenta('.iv-num')) === 0 && (await cuenta('.iv-hist li')) >= 5 && /Lo guardado aparece igual mañana/.test(await txt('#ivView')));
    await foto('pc-gaveta');
    await b.click('#plEditar');
    await b.waitFor('document.querySelector(".iv-num")');
    const fila = '[data-n*=tapas32oz]';
    await b.setValue(`${fila} .iv-num`, '242', { change: false });
    await wait(200);
    check('en edición se ve el delta del cambio (−2) y se puede anotar el motivo', /−2/.test(await txt(`${fila} [data-cambio]`)) && (await cuenta(`${fila} .iv-motivo`)) === 1 && (await b.eval(`document.querySelector('${fila}').classList.contains('iv-cambio')`)));
    await b.setValue(`${fila} .iv-motivo`, 'se sacaron para candy', { change: false });
    await foto('pc-gaveta-edicion');
    await b.click('#plGuardar');
    await b.waitFor('document.querySelector(".iv-okmark")');
    await wait(1300);
    await b.waitFor('document.querySelector("#plEditar")');
    const hist = await txt('.iv-hist li');
    check('al guardar queda el valor y el historial: quién, cuándo, producto, antes → después y motivo', /sacó 2 Tapas 32 oz/.test(hist) && /244 → 242/.test(hist) && /se sacaron para candy/.test(hist) && /242/.test(await txt(fila)), hist);
    await b.click('#plDeshacer');
    await b.waitFor('/deshizo/.test(document.querySelector(".iv-hist li").innerText)');
    check('"Deshacer mi último cambio" vuelve al valor anterior (244)', /244/.test(await txt(fila)));

    // -----------------------------------------------------------------
    titulo('Productos de la planilla e importar desde Excel');
    check('ya no hay "Agregar producto": la planilla ofrece "Asignar productos" y "Transferir"', !/Agregar producto/.test(await txt('#ivHead')) && (await cuenta('#plProd')) === 1 && (await cuenta('#plTr')) === 1);
    await b.click('#plProd');
    await b.waitFor('document.querySelector(".py-modal #asQ")');
    await b.click('.py-modal [data-filtro="todos"]');
    check('el panel muestra los productos importados y lo ya asignado a la planilla', (await cuenta('#asLista .as-row')) >= 4 && (await cuenta('#asOrden .as-sel')) >= 1 && /productos?/.test(await txt('#asN')));
    await b.click('.py-modal [data-cerrar]');
    // El Excel de una planilla carga cantidades: el producto tiene que estar importado.
    await alta(sup, inv, { nombre: 'Servilletas', categoria: 'Descartables' });
    await alta(sup, inv, { nombre: 'Bolsas; chicas', categoria: 'Descartables' });
    const xlsx = path.join(TMP, 'insumos.xlsx');
    fs.writeFileSync(xlsx, buildXlsxBuffer([{ name: 'Hoja1', rows: [['Artículo', 'Stock', 'Rubro', 'Cod', 'Vence'], ['Tapas 32 oz', 6, 'Descartables', 'A-1', ''], ['Servilletas', 500, 'Descartables', 'A-9', ''], ['', 3, '', '', ''], ['Mogul 100 gr', 'x', '', '', '']] }]));
    await subir('#plImp', xlsx);
    await b.waitFor('document.querySelector(".iv-map")');
    const mapa = await b.eval('Object.fromEntries([...document.querySelectorAll("[data-campo]")].map((s) => [s.dataset.campo, s.selectedOptions[0].textContent]))');
    check('paso 2: las columnas se autodetectan por el encabezado', mapa.producto === 'Artículo — ej.: Tapas 32 oz' && mapa.cantidad === 'Stock — ej.: 6' && mapa.categoria === 'Rubro — ej.: Descartables' && mapa.codigo === 'Cod — ej.: A-1' && mapa.vencimiento === 'Vence', mapa);
    await b.click('[name="imModo"][value="sumar"]');
    await b.click('#imSig');
    await b.waitFor('document.querySelector(".py-prev tr.nueva")');
    check('paso 3: vista previa con filas nuevas (verde), que actualizan (azul) y con error (rojo)', (await cuenta('.py-prev tr.nueva')) === 1 && (await cuenta('.py-prev tr.actualiza')) === 1 && (await cuenta('.py-prev tr.error')) === 2 && /244 → 250/.test(await txt('.py-prev tr.actualiza')), await txt('.py-prev'));
    await foto('pc-importar-vista-previa', { full: false });
    await b.click('#imSig');
    await b.waitFor('/Importación lista/.test(document.querySelector(".py-modal").innerText)');
    await b.click('#imSig');
    await b.waitFor('!document.querySelector(".py-modal")');
    await wait(500);
    const gv = (await inv.get(I + `/planillas/${pl('Gaveta 2')}`)).body;
    check('paso 4: al confirmar, Tapas suma 6 (250) y entra Servilletas con 500', gv.items.find((i) => i.nombre === 'Tapas 32 oz').cantidad === 250 && gv.items.find((i) => i.nombre === 'Servilletas').cantidad === 500);
    const csv = path.join(TMP, 'insumos.csv');
    fs.writeFileSync(csv, 'Producto;Cantidad\n"Bolsas; chicas";120\nTapas 32 oz;244\n', 'utf8');
    await subir('#plImp', csv);
    await b.waitFor('document.querySelector(".iv-map")');
    await b.click('#imSig');
    await b.waitFor('document.querySelector(".py-prev tr.nueva")');
    check('también acepta .csv (con punto y coma y comillas)', /Bolsas; chicas/.test(await txt('.py-prev tr.nueva')) && /250 → 244/.test(await txt('.py-prev tr.actualiza')));
    await b.click('#imSig');
    await b.waitFor('/Importación lista/.test(document.querySelector(".py-modal").innerText)');
    await b.click('#imSig');
    await wait(500);

    // -----------------------------------------------------------------
    titulo('Stock, Desperdicios, Vencimientos y Notas');
    await ir('?vista=stock');
    const filaTapas = await b.eval('[...document.querySelectorAll("#stBody tr")].find((r) => /Tapas 32 oz/.test(r.innerText)).innerText.replace(/\\s+/g, " ")');
    check('Stock: una columna por planilla, el total (500 + 244 + 60 = 804) y la barra de reparto', /500/.test(filaTapas) && /244/.test(filaTapas) && /804/.test(filaTapas) && (await cuenta('#stBody .iv-reparto i')) >= 3 && (await cuenta('thead th')) === 11, filaTapas);
    check('franja "Desperdicio de hoy", solo informativa', /no se resta del stock/.test(await txt('.iv-desp-hoy')) && (await cuenta('.iv-desp-hoy .iv-pill')) >= 1);
    await b.click('[data-bajo]');
    await wait(200);
    check('filtro "Stock bajo"', (await cuenta('#stBody tr')) === 1 && /Agua mineral/.test(await txt('#stBody')));
    await b.click('[data-cat=""]');
    await foto('pc-stock');
    await b.cookie(BASE, adm.cookie);
    await b.go(`${BASE}/inventario.html?vista=stock&complejo=all`); await wait(600);
    check('Admin: "Todos los complejos" con una columna por complejo', (await cuenta('thead th')) === 8 && /Ruta 20/i.test(await txt('thead')));
    await b.cookie(BASE, inv.cookie);

    await ir('?vista=desperdicios');
    const antes = await cuenta('.iv-drow');
    await b.setValue('#dpProd', 'Pochoclo mediano', { change: false });
    await b.setValue('#dpCant', '3', { change: false });
    await b.click('[name="dpMot"][value="Se quemó"]');
    await b.click('#dpFis');
    await b.click('#dpOk');
    await b.waitFor(`document.querySelectorAll('.iv-drow').length === ${antes + 1}`);
    check('carga rápida de desperdicio: aparece en el día de hoy con motivo, quién y "Pasado"', /Pochoclo mediano/.test(await txt('.iv-dia')) && /Se quemó/.test(await txt('.iv-dia')) && /registros/.test(await txt('.iv-dia header')));
    await foto('pc-desperdicios');

    await ir('?vista=vencimientos');
    check('Vencimientos: cuatro contadores (Crítico, Atención, Próximo, Sin apuro) y tarjetas por producto con sus lotes', (await cuenta('.iv-vk')) === 4 && (await cuenta('.iv-prod')) >= 2 && (await cuenta('.iv-lote.critico')) === 1 && (await cuenta('.iv-lote.atencion')) === 2 && /Crítico · 15 d/.test(await txt('.iv-lote.critico')));
    await foto('pc-vencimientos');
    // Un lote vencido (se crea por la base de prueba) y "Pasar a desperdicio".
    const { DatabaseSync } = require('node:sqlite');
    const d = new DatabaseSync(process.env.SQLITE_PATH);
    const prodId = d.prepare("SELECT id FROM inv_productos WHERE nombre = 'Mogul 100 gr'").get().id;
    d.prepare("INSERT INTO inv_lotes (producto_id, sucursal_id, fecha_venc, cantidad, created_by) VALUES (?, ?, date('now', '-9 day'), 7, ?)").run(prodId, AV.id, inv.user.id);
    d.close();
    await ir('?vista=vencimientos');
    check('lote vencido: gris oscuro tachado, con botón "Pasar a desperdicio"', (await cuenta('.iv-lote.vencido')) === 1 && /line-through/.test(await b.eval('getComputedStyle(document.querySelector(".iv-lote.vencido time")).textDecorationLine')) && (await cuenta('[data-desp]')) === 1);
    await b.click('[data-desp]');
    await b.waitFor('document.querySelector(".confirm-dialog")');
    await b.click('.confirm-dialog [data-act="ok"]');
    await b.waitFor('!document.querySelector(".iv-lote.vencido")');
    check('"Pasar a desperdicio" lo saca de la lista y lo registra en Desperdicios como Vencido', (await inv.get(I + `/desperdicios?sucursal_id=${AV.id}`)).body.items.some((i) => i.motivo === 'Vencido' && i.cantidad === 7 && i.producto_texto === 'Mogul 100 gr'));

    await ir('?vista=notas');
    await b.click('#ntNueva');
    await b.waitFor('document.querySelector(".py-modal #nfTit")');
    await b.setValue('#nfTit', 'Ingresó pedido de descartables');
    await b.setValue('#nfTxt', 'Llegaron 50 pop hexagonal. Ya cargado en gaveta 2.');
    await b.eval('document.querySelector("#nfCarp").value = [...document.querySelector("#nfCarp").options].find((o) => o.textContent === "Pedidos").value');
    await b.click('.py-modal [data-ok]');
    await b.waitFor('/Ingresó pedido/.test((document.querySelector("#ntLista") || {}).innerText || "")');
    check('Notas: carpetas con contador, nota con autor y fecha, y la fijada primero', /Pedidos\s*1/.test(await txt('#ntCarp')) && /Fijada/.test(await txt('.iv-note')) && (await cuenta('.iv-note')) === 2 && /hoy/.test(await txt('.iv-note-top')));
    await foto('pc-notas');
    await b.setValue('#ntQ', 'descartables', { change: false });
    await b.waitFor('document.querySelectorAll(".iv-note").length === 1');
    check('buscador de notas', /Ingresó pedido/.test(await txt('.iv-note')));

    // -----------------------------------------------------------------
    titulo('Proyección: Anomalías y Pósters');
    await b.cookie(BASE, proy.cookie);
    await b.go(`${BASE}/proyeccion.html?vista=anomalias&complejo=${AV.id}`); await wait(600);
    check('Anomalías: una pestaña por sala (7), panel "Pendientes para el técnico" y el registro de la sala', (await cuenta('.iv-sala')) === 7 && (await cuenta('.an-tec-item')) === 1 && /Pendientes para el técnico/.test(await txt('.an-tec')) && /Registro · Sala 4/.test(await txt('.py-detail')) && /QUÉ PASÓ/i.test(await txt('.iv-reg')) && /CÓMO SE SOLUCIONÓ/i.test(await txt('.py-detail')));
    await foto('pc-anomalias');
    await b.click('#anNueva');
    await b.waitFor('document.querySelector(".py-modal #afQue")');
    check('el formulario autocompleta quién lo anotó y la fecha de hoy', (await b.eval('document.querySelector("#afQuien").value')) === proy.user.name && (await b.eval('document.querySelector("#afFecha").value')) === meta.hoy);
    await b.setValue('#afQue', 'Se cortó la imagen 3 segundos.');
    await b.setValue('#afSol', 'Volvió sola.');
    await b.click('.py-modal [data-ok]');
    await b.waitFor('/Se cortó la imagen/.test(document.querySelector(".py-detail").innerText)');
    check('la anomalía nueva aparece en el registro de su sala, sin marca de pendiente', /Se cortó la imagen/.test(await txt('.py-detail')) && !/Se cortó la imagen[^]*Pendiente para el técnico/.test(await txt('.iv-reg')) && (await cuenta('[data-borrar]')) === 0);
    await b.click('.an-tec-item [data-res]');
    await b.waitFor('document.querySelector(".py-modal #apCom")');
    await b.setValue('#apCom', 'El técnico cambió el ventilador.');
    await b.click('.py-modal [data-ok]');
    await b.waitFor('document.querySelector(".an-tec.vacio")');
    check('"Resuelta por el técnico" desde el panel: no queda nada pendiente', /Nada pendiente para el técnico/.test(await txt('.an-tec')) && (await cuenta('.an-punto')) <= 1);
    await b.go(`${BASE}/proyeccion.html?vista=posters&complejo=${AV.id}`); await wait(600);
    check('Pósters: pestañas Próximos / En cartel / Pasados con sus cantidades, y tarjetas con degradé y título (sin imágenes)', (await cuenta('[data-etapa]')) === 3 && /Próximos estrenos · 3/.test(await txt('.iv-etapas')) && (await cuenta('.iv-poster')) === 3 && (await cuenta('.iv-poster img')) === 0 && /2x5/.test(await txt('#poLista')));
    await foto('pc-posters');
    await b.click('[data-etapa="pasados"]');
    await b.waitFor('/Cerrado/.test(document.querySelector("#poLista").innerText)');
    check('pestaña Pasados: muestra el estado "Cerrado"', /Toy Story 5/.test(await txt('#poLista')));
    const px = path.join(TMP, 'posters.xlsx');
    fs.writeFileSync(px, buildXlsxBuffer([{ name: 'Estrenos', rows: [['Película', 'Tipo', 'Cantidad', 'Género', 'Estreno'], ['Primate', 'Póster', 2, 'Terror', '20/01/2027'], ['Hamnet', 'Póster', 1, '', '']] }]));
    await subir('#poImp', px);
    await b.waitFor('document.querySelector(".iv-map")');
    await b.click('#imSig');
    await b.waitFor('document.querySelector(".py-prev tr.nueva")');
    check('Importar Excel en Pósters: mismo asistente con vista previa (1 nueva, 1 que actualiza)', (await cuenta('.py-prev tr.nueva')) === 1 && (await cuenta('.py-prev tr.actualiza')) === 1);
    await b.click('#imSig');
    await b.waitFor('/Importación lista/.test(document.querySelector(".py-modal").innerText)');
    await b.click('#imSig');
    check('el Staff de inventario no ve Proyección', await (async () => { await b.cookie(BASE, inv.cookie); await b.go(`${BASE}/proyeccion.html?vista=posters`); await wait(600); return !/proyeccion\.html/.test(await b.eval('location.pathname')); })());

    // -----------------------------------------------------------------
    titulo('Reportes');
    const irRep = async (url) => { await b.send('Page.navigate', { url }); await wait(500); await b.waitFor('document.readyState === "complete" && document.querySelector("#moduleTabs [role=tab]")'); await wait(500); };
    const ver = async () => { await b.click('#runReportBtn'); await b.waitFor('!document.querySelector("#resultsSheets .loading-state") && document.querySelector("#resultsSheets .card-panel")'); await wait(200); };
    await irRep(`${BASE}/reportes.html`);
    check('Staff de inventario: en Reportes ve solo la pestaña Inventario, con sus 8 reportes', (await b.eval('[...document.querySelectorAll("#moduleTabs [role=tab]")].map((t) => t.innerText).join(",")')) === 'Inventario' && (await b.eval('[...document.querySelectorAll("#proySubTabs [data-proy]")].filter((x) => !x.hidden).map((t) => t.innerText).join(" | ")')) === 'Planillas | Stock general | Transferencias | Desperdicios | Vencimientos | Notas | Pedidos | Cumplimiento por proveedor');
    await ver();
    check('reporte de Planillas en pantalla, con filtro de complejo, fechas, categoría y búsqueda', /Historial de cambios/.test(await txt('#resultsSheets')) && (await b.eval('getComputedStyle(document.querySelector("#fCategoriaField")).display')) !== 'none' && (await b.eval('getComputedStyle(document.querySelector("#fComplejoField")).display')) !== 'none');
    await b.click('#proySubTabs [data-proy="inv_stock"]'); await ver();
    check('reporte de Stock general', /Stock Alto Verde/.test(await txt('#resultsSheets')) && /Tapas 32 oz/.test(await txt('#resultsSheets')));
    const pdf = await b.send('Page.printToPDF', { landscape: true, printBackground: false });
    const bytes = Buffer.from(pdf.result.data, 'base64');
    fs.writeFileSync(path.join(TMP, 'reporte-stock.pdf'), bytes);
    check('"Exportar a PDF": la vista de impresión genera un PDF con el reporte', bytes.slice(0, 5).toString() === '%PDF-' && bytes.length > 5000 && (await cuenta('#printReportBtn')) === 1, bytes.length);
    await foto('pc-reportes-inventario');
    await b.cookie(BASE, proy.cookie);
    await irRep(`${BASE}/reportes.html?reporte=proy_anomalias`);
    await ver();
    check('Proyeccionista: Reportes > Proyección suma Anomalías y Pósters', /Persistentes/.test(await txt('#resultsSheets')) && (await cuenta('#proySubTabs [data-proy="proy_posters"]')) === 1 && (await b.eval('[...document.querySelectorAll("#moduleTabs [role=tab]")].map((t) => t.innerText).join(",")')) === 'Proyección');

    // -----------------------------------------------------------------
    titulo('Celular y tablet');
    await b.cookie(BASE, inv.cookie);
    for (const [w, hh, tag] of [[360, 760, '360'], [390, 800, '390'], [768, 1000, '768']]) {
      await b.viewport(w, hh, w < 700);
      const mal = [];
      for (const q of ['', `?planilla=${pl('Candy')}`, `?planilla=${pl('Gaveta 2')}`, '?vista=stock', '?vista=desperdicios', '?vista=vencimientos', '?vista=notas']) { await ir(q); const x = await desborde(); if (x) mal.push(`${q || 'inicio'} ${x}`); }
      await b.cookie(BASE, proy.cookie);
      for (const v of ['anomalias', 'posters']) { await b.go(`${BASE}/proyeccion.html?vista=${v}&complejo=${AV.id}`); await wait(500); const x = await desborde(); if (x) mal.push(`${v} ${x}`); }
      await b.cookie(BASE, inv.cookie);
      check(`${tag} px: las 9 pantallas sin scroll horizontal`, mal.length === 0, mal);
    }
    await b.viewport(390, 800, true);
    await ir(`?planilla=${pl('Candy')}`);
    const paso = await b.eval('(() => { const r = document.querySelector(".iv-step").getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); })()');
    check('celular: encabezado con degradé, filas grandes con botones − / + (44 px o más) y teclado numérico', paso >= 44 && /gradient/.test(await b.eval('getComputedStyle(document.querySelector(".py-head")).backgroundImage')) && (await b.eval('document.querySelector(".iv-num").getAttribute("inputmode")')) === 'decimal', paso);
    const antesV = Number(await b.eval('document.querySelector(".iv-row .iv-num").value || 0'));
    await b.click('.iv-row .iv-step.mas');
    check('el botón + suma de a uno', Number(await b.eval('document.querySelector(".iv-row .iv-num").value')) === antesV + 1);
    check('barra de progreso "N de M cargados · mañana arranca en 0" y botón grande fijo abajo', /cargados · mañana arranca en 0/.test(await txt('#plProg')) && (await b.eval('Math.round(document.querySelector("#plGuardar").getBoundingClientRect().height)')) >= 50 && (await b.eval('getComputedStyle(document.querySelector(".iv-bar")).position')) === 'fixed');
    await foto('cel-candy', { full: false });
    await b.eval('Object.keys(localStorage).filter((k) => k.startsWith("inv_borrador_")).forEach((k) => localStorage.removeItem(k))');
    await ir('?vista=desperdicios&accion=cargar');
    await b.waitFor('document.querySelector(".py-modal #dmProd")');
    await b.setValue('#dmProd', 'Vaso 22 oz', { change: false });
    await b.setValue('#dmCant', '4', { change: false });
    await b.click('[name="dmMot"][value="Mal estado"]');
    await b.click('#dmOk');
    await b.waitFor('/Vaso 22 oz/.test(document.querySelector("#dmHoy").innerText)');
    check('celular: desperdicio cargado en segundos, con la lista "Cargado hoy" debajo', /Mal estado/.test(await txt('#dmHoy')) && (await b.eval('Math.round(document.querySelector(".py-modal .modal").getBoundingClientRect().width)')) === 390);
    await foto('cel-desperdicio', { full: false });
    await b.click('.py-modal [data-cerrar]');
    for (const [n, q] of [['cel-inicio', ''], ['cel-gaveta', `?planilla=${pl('Gaveta 2')}`], ['cel-stock', '?vista=stock'], ['cel-vencimientos', '?vista=vencimientos'], ['cel-notas', '?vista=notas']]) { await ir(q); await foto(n); }
    check('celular: las tablas anchas pasan a tarjetas apiladas', await (async () => { await ir('?vista=stock'); return (await b.eval('getComputedStyle(document.querySelector(".py-table.cards tr")).display')) === 'block'; })());
    await b.cookie(BASE, proy.cookie);
    for (const v of ['anomalias', 'posters']) { await b.go(`${BASE}/proyeccion.html?vista=${v}&complejo=${AV.id}`); await wait(500); await foto(`cel-${v}`); }

    const errores = b.errors.filter((e) => !/Failed to load resource: the server responded with a status of (400|403|409)/.test(e));
    check('sin errores de JavaScript en la consola', errores.length === 0, errores);
    console.log(`\nRESULTADO navegador Inventario: ${ok} pasan, ${bad} fallan`);
  } finally { b.close(); }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
