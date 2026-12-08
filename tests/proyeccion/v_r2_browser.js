// Pruebas en el navegador de la ronda R2 de Proyección: Reportes >
// Proyección, publicidades que exceden la duración máxima y búsqueda de
// trailers en todos los complejos. Corre después de v_r2.js y v_browser.js.
const fs = require('node:fs');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { open, wait } = require('./cdp');
const { login, BASE } = require('./client');
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const OUT = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'salida'));
const CAP = path.join(OUT, 'capturas');
const DL = path.join(OUT, 'descargas');
fs.mkdirSync(CAP, { recursive: true });
fs.rmSync(DL, { recursive: true, force: true }); fs.mkdirSync(DL, { recursive: true });

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const P = '/api/proyeccion';

(async () => {
  const adm = await login('t_admin_general'); const dir = await login('t_directora_operaciones');
  const proy = await login('t_proyeccionista'); const staff = await login('t_staff_operaciones'); const proyR20 = await login('p_r20');
  const meta = (await adm.get(P + '/meta')).body;
  const AV = meta.complejos.find((c) => c.name === 'Alto Verde'); const R20 = meta.complejos.find((c) => c.name === 'Ruta 20'); const AG = meta.complejos.find((c) => c.name === 'Alta Gracia');
  const b = await open({ profileDir: path.join(OUT, 'perfil-chrome-r2'), port: 9339 });
  const txt = (sel) => b.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`);
  const cuenta = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const toast = () => b.eval('[...document.querySelectorAll(".toast")].map((t) => t.innerText).join(" | ")');
  const foto = (nombre, opts) => b.shot(path.join(CAP, nombre + '.png'), opts);
  const desborde = async () => { const m = await b.eval('({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })'); return m.s > m.c ? `${m.s}/${m.c}` : ''; };
  // Reportes tiene un "Cargando…" oculto de otra pestaña: no se usa la espera general.
  const irRep = async (url) => { await b.send('Page.navigate', { url }); await wait(500); await b.waitFor('document.readyState === "complete" && (document.querySelector("#moduleTabs [role=tab]") || !/reportes/.test(location.pathname))'); await wait(500); };
  const verReporte = async () => { await b.click('#runReportBtn'); await b.waitFor('!document.querySelector("#resultsSheets .loading-state") && document.querySelector("#resultsSheets .card-panel")'); await wait(200); };
  try {
    await b.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
    // -----------------------------------------------------------------
    titulo('R2 · Reportes > Proyección');
    await b.viewport(1366, 900);
    await b.cookie(BASE, proy.cookie);
    await irRep(`${BASE}/reportes.html`);
    check('Proyeccionista: entra a Reportes y ve solo la pestaña Proyección', (await b.eval('[...document.querySelectorAll("#moduleTabs [role=tab]")].map((t) => t.innerText).join(",")')) === 'Proyección' && /reportes\.html/.test(await b.eval('location.pathname')));
    check('adentro, un reporte por área (10, con Anomalías, Pósters y Carga de DCP)', (await b.eval('[...document.querySelectorAll("#proySubTabs [data-proy]")].map((t) => t.innerText).join(" | ")')) === 'Equipos | Anomalías | Pósters y banners | Trailers | Publicidades | Trailers por disco | Carga de DCP | Contenido de servidores | Horas de lámparas | Limpieza');
    check('filtros: complejo (selector nuevo), fechas y búsqueda', (await cuenta('#rComplejoPicker *')) > 0 && /Alto Verde/.test(await txt('#rComplejoPicker')) && (await b.eval('getComputedStyle(document.querySelector("#fBuscarField")).display')) !== 'none' && (await b.eval('getComputedStyle(document.querySelector("#fStatusField")).display')) === 'none');
    check('el menú lateral del Proyeccionista incluye Reportes', await b.eval('[...document.querySelectorAll("a")].some((a) => (a.getAttribute("href") || "") === "/reportes.html")'));
    await verReporte();
    check('Equipos: tabla con la ficha de cada proyector', /Barco DP2K-32B/.test(await txt('#resultsSheets')) && (await cuenta('#resultsSheets tbody tr')) >= 4);
    for (const [m, esperado] of [['proy_trailers', /Complejos que lo tienen/], ['proy_discos', /Trailers de cada disco/], ['proy_servidores', /Autorizados y borrados/], ['proy_lamparas', /Cambios de lámpara/], ['proy_limpieza', /Estado por sala/]]) {
      await b.click(`#proySubTabs [data-proy="${m}"]`);
      await verReporte();
      check(`${await txt(`#proySubTabs [data-proy="${m}"]`)}: se ve el reporte`, esperado.test(await txt('#resultsSheets')) && (await cuenta('#resultsSheets tbody tr')) >= 1, (await txt('#resultsSheets')).slice(0, 120));
    }
    await b.click('#proySubTabs [data-proy="proy_trailers"]');
    await b.setValue('#rBuscar', 'noche estrellada');
    await verReporte();
    const filasBusq = await cuenta('#resultsSheets tbody tr');
    check('la búsqueda filtra el reporte', filasBusq >= 1 && filasBusq <= 3, filasBusq);
    await b.setValue('#rBuscar', '');
    await foto('pc-reportes-proyeccion');
    await b.click('#exportReportBtn');
    let archivo = null;
    for (let i = 0; i < 50 && !archivo; i += 1) { archivo = fs.readdirSync(DL).find((f) => /^reporte-proy_trailers-.*\.xlsx$/.test(f)) || null; if (!archivo) await wait(200); }
    let hojas = [];
    try { hojas = archivo ? readWorkbookBuffer(fs.readFileSync(path.join(DL, archivo))).sheets.map((s) => s.name) : []; } catch { hojas = ['ilegible']; }
    check('"Exportar a Excel" descarga el archivo del reporte', !!archivo && hojas.join() === 'Trailers', [archivo, hojas]);

    await b.cookie(BASE, adm.cookie);
    await irRep(`${BASE}/reportes.html?reporte=proy_publicidades`);
    const tabsAdm = await b.eval('[...document.querySelectorAll("#moduleTabs [role=tab]")].map((t) => t.innerText)');
    check('Admin: la pestaña Proyección se suma a las que ya tenía', tabsAdm.includes('Proyección') && tabsAdm.includes('Operaciones') && tabsAdm.includes('Ranking'), tabsAdm);
    await verReporte();
    check('Publicidades: aviso "exceden los 15 segundos" y columna de si excede', /exceden los 15 segundos/.test(await txt('#resultsSheets')) && /Excede los 15"/.test(await txt('#resultsSheets')));
    await b.click('#rComplejoPicker button');
    await wait(250);
    await b.eval(`(() => { const o = [...document.querySelectorAll('[role="option"], .cpk-item, .cpk-menu li')].find((x) => /Alta Gracia/.test(x.innerText)); if (o) o.click(); })()`);
    await wait(250);
    await verReporte();
    const complejos = await b.eval('[...new Set([...document.querySelectorAll("#resultsSheets .card-panel:nth-of-type(2) tbody tr td:first-child")].map((t) => t.innerText))].join(",")');
    check('Admin elige el complejo con el selector y el reporte se acota', complejos === 'Alta Gracia', complejos);
    await foto('pc-reportes-publicidades');

    await b.cookie(BASE, staff.cookie);
    await irRep(`${BASE}/reportes.html`);
    check('Staff de Operaciones: no entra a Reportes ni lo ve en el menú', !/reportes\.html/.test(await b.eval('location.pathname')) && !(await b.eval('[...document.querySelectorAll("a")].some((a) => (a.getAttribute("href") || "") === "/reportes.html")')), await b.eval('location.pathname'));

    // -----------------------------------------------------------------
    titulo('R2 · Publicidades: máximo 15 segundos');
    await b.cookie(BASE, dir.cookie);
    await b.go(`${BASE}/proyeccion.html?vista=publicidades&complejo=${AG.id}`); await wait(500);
    check('contador "Exceden 15"" con su cantidad', /Exceden 15"/.test(await txt('.py-counter.excede')) && Number(await txt('.py-counter.excede b')) >= 1, await txt('.py-counter.excede'));
    const fila = await b.eval(`(() => { const r = [...document.querySelectorAll('.py-pub')].find((x) => /R2 treinta/.test(x.innerText)); return r ? { cls: r.className, chips: [...r.querySelectorAll('.py-chip')].map((c) => c.innerText.trim()) } : null; })()`);
    check('la de 30": chip rojo "30" · excede 15"" y marca roja, junto a su estado de vigencia', fila && /excede/.test(fila.cls) && /vigente/.test(fila.cls) && fila.chips.includes('30" · excede 15"') && fila.chips.some((c) => /^Vigente/.test(c)), fila);
    const normal = await b.eval(`(() => { const r = [...document.querySelectorAll('.py-pub')].find((x) => /R2 quince b/.test(x.innerText)); return r ? { cls: r.className, chips: r.querySelectorAll('.py-chip').length } : null; })()`);
    check('la de 15" se ve normal (sin marca roja)', normal && !/excede/.test(normal.cls) && normal.chips === 1, normal);
    await foto('pc-publicidades-exceden');
    await b.click('.py-counter.excede');
    await b.waitFor('document.querySelector(".py-counter.excede").getAttribute("aria-pressed") === "true"');
    await wait(300);
    check('al tocar el contador se ven solo las que exceden', (await cuenta('.py-pub')) === Number(await txt('.py-counter.excede b')) && (await cuenta('.py-pub:not(.excede)')) === 0);
    await b.click('.py-counter[data-e=""]');
    await wait(400);
    // Cargar una de 30": advertencia y se guarda igual
    await b.click('#pbNueva');
    await b.waitFor('document.querySelector(".py-modal #pfNom")');
    await b.setValue('#pfNom', 'R2 navegador 30');
    await b.setValue('#pfDur', '15', { change: false });
    const sinAviso = await b.eval('document.querySelector("#pfExcede").hidden');
    await b.setValue('#pfDur', '0:30', { change: false });
    const conAviso = await txt('#pfExcede');
    check('al cargar: con 15 no avisa; con 30 muestra "Esta publicidad excede los 15 segundos permitidos"', sinAviso === true && /Esta publicidad excede los 15 segundos permitidos/.test(conAviso), [sinAviso, conAviso]);
    await b.setValue('#pfHasta', meta.hoy.slice(0, 4) === '2026' ? '2027-03-01' : `${Number(meta.hoy.slice(0, 4)) + 1}-03-01`);
    await foto('pc-publicidades-advertencia', { full: false });
    await b.click('.py-modal [data-ok]');
    await b.waitFor('!document.querySelector(".py-modal")');
    await b.waitFor('/R2 navegador 30/.test(document.querySelector("#pbLista").innerText)');
    check('deja guardarla igual, y avisa al guardar', /excede los 15 segundos/.test(await toast()) && /R2 navegador 30/.test(await txt('#pbLista')), await toast());
    // Inicio
    await b.go(`${BASE}/proyeccion.html?complejo=${AG.id}`); await wait(500);
    const avisos = await b.eval('[...document.querySelectorAll(".py-alert")].map((a) => a.innerText.replace(/\\n/g, " "))');
    check('inicio de Proyección: aviso "N publicidades exceden los 15 segundos"', avisos.some((a) => /publicidades? exceden? los 15 segundos/.test(a)) && /exceden? 15"/.test(await txt('.py-mods')), avisos);
    await foto('pc-inicio-exceden');
    // Cambiar el máximo a 20"
    await b.go(`${BASE}/proyeccion.html?vista=publicidades&complejo=${AG.id}`); await wait(500);
    const antes = Number(await txt('.py-counter.excede b'));
    await b.click('#pbMax');
    await b.waitFor('document.querySelector(".py-modal #pmSeg")');
    await b.setValue('#pmSeg', '20');
    await b.click('.py-modal [data-ok]');
    await b.waitFor('/Exceden 20"/.test(document.querySelector(".py-counter.excede").innerText)');
    const veinte = await b.eval(`(() => { const r = [...document.querySelectorAll('.py-pub')].find((x) => /R2 veinte/.test(x.innerText)); const t = [...document.querySelectorAll('.py-pub')].find((x) => /R2 treinta/.test(x.innerText)); const q = [...document.querySelectorAll('.py-pub')].find((x) => /R2 quince b/.test(x.innerText)); return { veinte: /excede/.test(r.className), treinta: /excede/.test(t.className), quince: /excede/.test(q.className), chip: [...t.querySelectorAll('.py-chip')].map((c) => c.innerText.trim())[0] }; })()`);
    check('Dirección cambia el máximo a 20": la de 15" sigue normal, la de 30" sigue en rojo y la de 20" deja de exceder', veinte.quince === false && veinte.treinta === true && veinte.veinte === false && veinte.chip === '30" · excede 20"' && Number(await txt('.py-counter.excede b')) === antes - 1 && /Máximo: 20"/.test(await txt('#pbMax')), veinte);
    await adm.get(P + '/meta');
    await fetch(BASE + P + '/config', { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: adm.cookie }, body: JSON.stringify({ pub_max_seg: 15 }) });
    await b.cookie(BASE, proy.cookie);
    await b.go(`${BASE}/proyeccion.html?vista=publicidades&complejo=${AV.id}`); await wait(500);
    check('el Proyeccionista no ve el botón para cambiar el máximo', (await cuenta('#pbMax')) === 0 && (await cuenta('.py-counter.excede')) === 1);
    await b.viewport(360, 760, true);
    await b.go(`${BASE}/proyeccion.html?vista=publicidades&complejo=${AV.id}`); await wait(500);
    check('celular (360 px): sin scroll horizontal, con los dos chips visibles', !(await desborde()) && (await cuenta('.py-pub.excede .py-chip')) >= 2, await desborde());
    await foto('cel-publicidades-exceden');

    // -----------------------------------------------------------------
    titulo('R2 · Trailers: buscar en todos los complejos');
    await b.viewport(1366, 900);
    await b.cookie(BASE, proyR20.cookie);
    await b.go(`${BASE}/proyeccion.html?vista=trailers&complejo=${R20.id}`); await wait(500);
    check('la columna "Disponible en" muestra los chips de todos los complejos (Proyeccionista)', (await cuenta('#trLista tbody tr:first-child .py-sig')) === 5);
    await b.setValue('#trQ', 'noche estrellada trailer 1', { change: false });
    await b.waitFor('document.querySelector(".py-notice")');
    const aviso = await txt('.py-notice');
    check('Proyeccionista de Ruta 20 busca uno que solo tiene Alto Verde: aviso con el complejo que lo tiene', /no está en Ruta 20/.test(aviso) && /Lo tiene\s+Alto Verde/.test(aviso), aviso);
    await foto('pc-trailers-aviso-r20');
    await b.click('#trLista tr.click');
    await b.waitFor('document.querySelector(".py-drawer .py-tl")');
    check('abre la ficha en solo lectura: no puede editarlo ni quitarlo', (await cuenta('.py-drawer #tdGuardar')) === 0 && (await cuenta('.py-drawer #tdQuitar')) === 0 && /Alto Verde/.test(await txt('.py-drawer')));
    await b.click('.py-drawer [data-cerrar]');
    await b.setValue('#trQ', '', { change: false });
    await b.waitFor('!document.querySelector(".py-notice") && !document.querySelector(".py-search.busy")');
    await wait(400);
    const propios = await txt('.py-more .note');
    await b.click('#trTodos');
    await b.waitFor(`document.querySelector('.py-more .note') && document.querySelector('.py-more .note').innerText !== ${JSON.stringify(propios)}`);
    const todos = await txt('.py-more .note');
    const num = (s) => Number((s.match(/de ([\d.]+)/) || [])[1].replace(/\./g, ''));
    check('"Buscar en todos los complejos": aparece el catálogo de todos', num(todos) > num(propios) && (await cuenta('#trLista .py-sig.actual:not(.si)')) >= 1, [propios, todos]);
    await foto('pc-trailers-todos');

    const errores = b.errors.filter((e) => !/Failed to load resource: the server responded with a status of (400|403|409)/.test(e));
    check('sin errores de JavaScript en la consola', errores.length === 0, errores);
    console.log(`\nRESULTADO navegador R2: ${ok} pasan, ${bad} fallan`);
  } finally { b.close(); }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
