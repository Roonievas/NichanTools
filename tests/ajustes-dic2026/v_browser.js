// Pruebas en el navegador (Chrome sin ventana, por CDP) de los ajustes de
// diciembre 2026. Corre después de v_api.js, sobre la misma base de prueba.
// Uso: BASE=... OUT_DIR=... node v_browser.js
const fs = require('node:fs');
const path = require('node:path');
const { open, wait } = require('../proyeccion/cdp');
const { login, BASE } = require('../proyeccion/client');
const OUT = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'salida'));
const CAP = path.join(OUT, 'capturas');
fs.mkdirSync(CAP, { recursive: true });

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const P = '/api/proyeccion';
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const HOY = iso(new Date(Date.now() - 3 * 3600 * 1000));
const dias = (base, n) => { const d = new Date(base + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

(async () => {
  const adm = await login('t_admin_general'); const sup = await login('t_supervisor');
  const meta = (await adm.get(P + '/meta')).body;
  const AV = meta.complejos.find((c) => c.name === 'Alto Verde');
  // Contenidos en dos servidores, para la pestaña "Todas".
  const servidores = (await adm.get(`${P}/servidores?sucursal_id=${AV.id}`)).body.servidores;
  for (const s of servidores.slice(0, 2)) {
    if (!(s.contenidos || []).length) await adm.post(`${P}/servidores/${s.id}/contenidos`, { texto: 'PeliculaUno_FTR_F_ES-XX_AR_51_2K_20261201 120\nPeliculaDos_FTR_S_ES-XX_AR_51_2K_20261115 95' });
  }

  const b = await open({ profileDir: path.join(OUT, 'perfil-chrome'), port: 9341 });
  const txt = (sel) => b.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`);
  const cuenta = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const desborde = async () => { const m = await b.eval('({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })'); return m.s > m.c ? `${m.s}/${m.c}` : ''; };
  // Abrir una pantalla sin esperar a que desaparezcan los "Cargando…" (algunas los dejan fijos).
  const abrir = async (url) => { await b.send('Page.navigate', { url }); await wait(400); await b.waitFor('document.readyState === "complete"'); await wait(900); };
  // Tablero de tareas: elegir complejo y área (la gente asignable sale de ahí).
  let areaTablero = null;
  const abrirTablero = async () => {
    await abrir(BASE + '/board.html');
    // Si ya quedó elegido (se recuerda entre visitas), no se toca nada.
    if (await b.eval('typeof people !== "undefined" && people.length > 0')) { areaTablero = await b.eval('currentAreaId'); return; }
    await b.eval('(() => { const s = [...document.querySelectorAll("#sucursalTabs button")].find((x) => /Alto Verde/.test(x.innerText)); if (s && s.getAttribute("aria-pressed") !== "true") s.click(); })()'); await wait(500);
    areaTablero = await b.eval('(() => { const a = document.querySelector("#areaTabs button[data-id]"); if (a.getAttribute("aria-pressed") !== "true") a.click(); return Number(a.dataset.id); })()'); await wait(900);
  };
  const foto = (nombre, opts) => b.shot(path.join(CAP, nombre + '.png'), opts);
  const tecla = async (key, code = key) => {
    const vk = { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27, ' ': 32, Home: 36, End: 35 }[key];
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key === ' ' ? 'Space' : code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: key === ' ' ? ' ' : key === 'Enter' ? '\r' : undefined });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key === ' ' ? 'Space' : code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await wait(120);
  };
  // Pedidos a la API que hace cada pantalla al abrirse (para detectar repetidos).
  const pedidos = [];
  let grabando = false;
  const escuchar = (d) => { if (grabando && d.method === 'Network.requestWillBeSent' && d.params.request.url.includes('/api/')) pedidos.push(d.params.request.method + ' ' + d.params.request.url.replace(BASE, '')); };
  b.on(escuchar);
  try {
    await b.viewport(1366, 900);
    await b.cookie(BASE, adm.cookie);

    // --------------------------------------------------------------
    titulo('1. Rutinas: formulario "por número de día"');
    await b.go(BASE + '/rutinas.html');
    await b.click('#plantillasTabBtn');
    await b.waitFor('document.querySelector("#newTemplateBtn")');
    await wait(400);
    const tarjetas = await b.eval('[...document.querySelectorAll(".card[data-id]")].map((c) => c.innerText.replace(/\\s+/g, " "))');
    check('la lista de rutinas muestra el resumen ("Mensual · Todos los 1 y 15 del mes")', tarjetas.some((t) => t.includes('Mensual · Todos los 1 y 15 del mes')) && tarjetas.some((t) => t.includes('Quincenal · El 15 y el último día de cada mes')), tarjetas.map((t) => t.slice(0, 90)));
    await b.click('#newTemplateBtn');
    await b.waitFor('document.querySelector("#tplFreq")');
    const visible = (sel) => b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return !!e && getComputedStyle(e).display !== 'none'; })()`);
    await b.setValue('#tplFreq', 'semanal');
    check('Semanal: no aparece el selector de modo (sigue por día de la semana)', !(await visible('#tplModeField')) && (await visible('#tplWeekdaysField')));
    await b.setValue('#tplFreq', 'mensual');
    check('Mensual: aparece "Por día de la semana / Por número de día", por defecto por día de la semana', (await visible('#tplModeField')) && (await visible('#tplMonthlyField')) && !(await visible('#tplMonthDaysField')) && /Por día de la semana/.test(await txt('#tplModeSeg')) && /Por número de día/.test(await txt('#tplModeSeg')));
    await b.click('#tplModeSeg [data-mode="dia_mes"]');
    check('"Por número de día": grilla del 1 al 31 más "Último día del mes", y se ocultan las opciones por semana', (await cuenta('#tplMonthDays .monthday')) === 32 && /Último día del mes/.test(await txt('#tplMonthDays .monthday-last')) && !(await visible('#tplMonthlyField')));
    await b.click('#tplMonthDays [data-day="1"]'); await b.click('#tplMonthDays [data-day="15"]');
    check('al tocar 1 y 15 el texto dice "Todos los 1 y 15 del mes."', (await txt('#tplMonthDaysHint')).trim() === 'Todos los 1 y 15 del mes.' && (await cuenta('#tplMonthDays .monthday[aria-pressed="true"]')) === 2, await txt('#tplMonthDaysHint'));
    await b.click('#tplMonthDays [data-day="31"]');
    check('con el 31 avisa que en meses más cortos cae el último día', /Si el mes no tiene ese día, cae el último día del mes/.test(await txt('#tplMonthDaysHint')), await txt('#tplMonthDaysHint'));
    await foto('rutinas-dia-del-mes', { full: false });
    await b.setValue('#tplFreq', 'quincenal');
    check('Quincenal por fecha: por defecto 15 y último día', JSON.stringify(await b.eval('[...document.querySelectorAll("#tplMonthDays .monthday[aria-pressed=\\"true\\"]")].map((x) => x.dataset.day)')) === '["15","L"]' && /El 15 y el último día de cada mes/.test(await txt('#tplMonthDaysHint')), await txt('#tplMonthDaysHint'));
    await b.click('#tplModeSeg [data-mode="ordinal"]');
    check('Quincenal por día de la semana: vuelven los días de la semana y la semana A/B', (await visible('#tplWeekdaysField')) && (await visible('#tplQuincenalField')) && !(await visible('#tplMonthDaysField')));
    // Crear una desde el formulario.
    await b.setValue('#tplFreq', 'mensual');
    await b.click('#tplModeSeg [data-mode="dia_mes"]');
    await b.click('#tplMonthDays [data-day="31"]'); // se destilda el 31: quedan 1 y 15
    await b.eval('(() => { const t = document.querySelector("#tplTitle"); t.value = "Rutina creada desde el formulario"; t.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await b.eval(`(() => { const s = document.querySelector('#tplSucursal'); if (s && !s.value) { s.value = ${JSON.stringify(String(AV.id))}; s.dispatchEvent(new Event('change', { bubbles: true })); } const f = document.querySelector('#tplStartDate'); if (!f.value) f.value = ${JSON.stringify(HOY)}; document.querySelector('#tplAddItemBtn').click(); document.querySelector('#tplItemsWrap .tplItemInput').value = 'Paso único'; })()`);
    await b.click('#tplSaveBtn');
    await wait(1200);
    const creadas = ((await adm.get('/api/rutinas/templates')).body || []);
    const creada = (Array.isArray(creadas) ? creadas : creadas.templates || []).find((t) => t.title === 'Rutina creada desde el formulario');
    check('se guarda desde el formulario con los días 1 y 15', !!creada && creada.monthly_mode === 'dia_mes' && creada.month_days === '1,15', creada ? [creada.monthly_mode, creada.month_days] : { error: await txt('#tplError') });
    await wait(500);
    // Editar una existente: muestra sus días.
    await b.go(BASE + '/rutinas.html');
    await b.click('#plantillasTabBtn');
    await b.waitFor('[...document.querySelectorAll(".card[data-id]")].some((x) => x.innerText.includes("Quincenal · El 15"))');
    await b.eval('(() => { const c = [...document.querySelectorAll(".card[data-id]")].find((x) => x.innerText.includes("Quincenal · El 15")); c.click(); })()');
    await b.waitFor('document.querySelector("#tplFreq")'); await wait(300);
    check('al editar una rutina por fecha se ven marcados sus días', JSON.stringify(await b.eval('[...document.querySelectorAll("#tplMonthDays .monthday[aria-pressed=\\"true\\"]")].map((x) => x.dataset.day)')) === '["15","L"]' && (await b.eval('document.querySelector("#tplModeSeg [data-mode=\\"dia_mes\\"]").getAttribute("aria-pressed")')) === 'true');
    await b.viewport(360, 780, true);
    await wait(400);
    const grilla = await b.eval('(() => { const g = document.querySelector("#tplMonthDays").getBoundingClientRect(); const m = document.querySelector(".drawer-backdrop .drawer").getBoundingClientRect(); const d = document.querySelector("#tplMonthDays .monthday").getBoundingClientRect(); return { dentro: g.right <= m.right + 1 && g.left >= m.left - 1, alto: Math.round(d.height) }; })()');
    check('en el celular la grilla entra en el formulario y los días son fáciles de tocar (40 px o más)', grilla.dentro && grilla.alto >= 40, grilla);
    await foto('cel-rutinas-dia-del-mes', { full: false });
    await b.viewport(1366, 900);

    // --------------------------------------------------------------
    titulo('2 y 3. Contenido de servidores: nombre del servidor y pestaña "Todas"');
    await b.go(`${BASE}/proyeccion.html?vista=servidores&complejo=${AV.id}`); await wait(600);
    await b.eval('(() => { const t = [...document.querySelectorAll("[data-tab]")].find((x) => x.dataset.tab === "todas"); if (t) t.click(); })()'); await wait(400);
    const titulosSrv = await b.eval('[...document.querySelectorAll(".py-srv h2")].map((h) => h.innerText.trim())');
    check('las tarjetas llevan el nombre del servidor ("Sala 1 · Doremi IMS3000") y, sin modelo, "Servidor sala N"', titulosSrv.some((t) => / · Doremi IMS3000$/.test(t)) && titulosSrv.some((t) => /^Servidor sala \d+$/.test(t)) && !titulosSrv.some((t) => /Barco/.test(t)), titulosSrv);
    const comp = await b.eval('(() => { const c = [...document.querySelectorAll(".py-srvgrid.todas .py-srv")]; const r = c.map((x) => x.getBoundingClientRect()); const filas = new Set(r.map((x) => Math.round(x.top))); const primera = r.filter((x) => Math.round(x.top) === Math.round(r[0].top)); return { n: c.length, cols: primera.length, altos: [...new Set(primera.map((x) => Math.round(x.height)))], abiertas: c.filter((x) => x.dataset.open === "true").length, filas: filas.size }; })()');
    check('"Todas": tarjetas compactas, plegadas, 3 columnas y misma altura', comp.n >= 4 && comp.cols === 3 && comp.altos.length === 1 && comp.abiertas === 0, comp);
    const resumenes = await b.eval('[...document.querySelectorAll(".py-srv-res span")].map((s) => s.innerText.trim())');
    check('cada tarjeta resume "N contenidos · X autorizados para borrar" y tiene el botón "Ver contenido"', resumenes.length === comp.n && resumenes.every((t) => /^\d+ contenidos? · \d+ autorizados? para borrar$|^Sin contenidos/.test(t)) && /Ver contenido/.test(await txt('[data-ver]')), resumenes);
    await foto('servidores-todas-plegadas');
    const idPrimero = await b.eval('document.querySelector(".py-srv [data-ver]").dataset.ver');
    await b.click(`[data-ver="${idPrimero}"]`); await wait(500);
    const abierta = await b.eval(`(() => { const btn = document.querySelector('[data-ver="${idPrimero}"]'); const sec = btn.closest('.py-srv'); const body = sec.querySelector('.py-srv-body'); return { open: sec.dataset.open, exp: btn.getAttribute('aria-expanded'), txt: btn.innerText.trim(), alto: Math.round(body.getBoundingClientRect().height), inert: body.hasAttribute('inert'), trans: getComputedStyle(body).transitionDuration, checks: body.querySelectorAll('input[type=checkbox]').length }; })()`);
    check('"Ver contenido" despliega la lista con animación y pasa a "Ocultar contenido"', abierta.open === 'true' && abierta.exp === 'true' && /Ocultar contenido/.test(abierta.txt) && abierta.alto > 40 && !abierta.inert && parseFloat(abierta.trans) > 0, abierta);
    check('desplegada, siguen los checks para autorizar el borrado', abierta.checks >= 1, abierta.checks);
    // Recuerda las abiertas al cambiar de pestaña y volver.
    await b.eval('(() => { const t = [...document.querySelectorAll("[data-tab]")].find((x) => x.dataset.tab !== "todas"); t.click(); })()'); await wait(300);
    const otraPestana = await b.eval('({ plegables: document.querySelectorAll(".py-srv.plegable").length, tarjetas: document.querySelectorAll(".py-srv").length })');
    check('las otras pestañas siguen igual (tarjeta completa, sin plegar)', otraPestana.plegables === 0 && otraPestana.tarjetas >= 1, otraPestana);
    await b.eval('(() => { const t = [...document.querySelectorAll("[data-tab]")].find((x) => x.dataset.tab === "todas"); t.click(); })()'); await wait(300);
    check('al volver a "Todas" recuerda cuál estaba desplegada', (await b.eval(`document.querySelector('[data-ver="${idPrimero}"]').closest('.py-srv').dataset.open`)) === 'true' && (await cuenta('.py-srv[data-open="true"]')) === 1);
    await b.click('#svTodo'); await wait(400);
    check('"Desplegar todo" abre todas y pasa a "Plegar todo"', (await cuenta('.py-srv.plegable[data-open="true"]')) === comp.n && /Plegar todo/.test(await txt('#svTodo')), [await cuenta('.py-srv.plegable[data-open="true"]'), await txt('#svTodo')]);
    await foto('servidores-todas-desplegadas');
    await b.click('#svTodo'); await wait(400);
    check('"Plegar todo" las cierra', (await cuenta('.py-srv.plegable[data-open="true"]')) === 0 && /Desplegar todo/.test(await txt('#svTodo')));
    await b.viewport(360, 780, true);
    await b.go(`${BASE}/proyeccion.html?vista=servidores&complejo=${AV.id}`); await wait(600);
    await b.eval('(() => { const t = [...document.querySelectorAll("[data-tab]")].find((x) => x.dataset.tab === "todas"); if (t) t.click(); })()'); await wait(400);
    const cel = await b.eval('(() => { const r = [...document.querySelectorAll(".py-srvgrid.todas .py-srv")].map((x) => x.getBoundingClientRect()); return { cols: r.filter((x) => Math.round(x.top) === Math.round(r[0].top)).length, ancho: Math.round(r[0].width) }; })()');
    check('en el celular: una columna, sin scroll horizontal', cel.cols === 1 && !(await desborde()), [cel, await desborde()]);
    await foto('cel-servidores-todas', { full: false });
    await b.viewport(1366, 900);

    // --------------------------------------------------------------
    titulo('4. Reportes > Objetivos en pantalla');
    await abrir(BASE + '/reportes.html');
    await b.click('[data-module="objetivos"]'); await wait(400);
    const desde = dias(HOY, -36);
    await b.setValue('#rFrom', desde); await b.setValue('#rTo', HOY);
    await b.click('#runReportBtn');
    await b.waitFor('document.querySelector("#resultsSheets .sheet-tabs")');
    await wait(300);
    const api = (await adm.get(`/api/reports/data?module=objetivos&from=${desde}&to=${HOY}`)).body.sheets;
    const pest = await b.eval('[...document.querySelectorAll("#resultsSheets .sheet-tabs [role=tab]")].map((t) => t.innerText.replace(/\\s+/g, " ").trim())');
    check('una pestaña por hoja del Excel, con la cantidad de filas', pest.length === api.length && api.every((s, i) => pest[i] === `${s.name} ${s.rows.length}`), [pest, api.map((s) => `${s.name} ${s.rows.length}`)]);
    const filasPantalla = await b.eval('document.querySelectorAll("#sheetPanel0 tbody tr").length');
    check('la primera hoja muestra los mismos objetivos que devuelve el reporte', filasPantalla === api[0].rows.length && api[0].rows.length >= 5, [filasPantalla, api[0].rows.length]);
    const iCargas = api.findIndex((s) => s.name === 'Cargas diarias');
    await b.click(`#sheetTab${iCargas}`); await wait(200);
    check('al tocar "Cargas diarias" se ve esa hoja y se ocultan las demás', (await b.eval(`!document.querySelector('#sheetPanel${iCargas}').hidden && document.querySelector('#sheetPanel0').hidden`)) && (await cuenta(`#sheetPanel${iCargas} tbody tr`)) === api[iCargas].rows.length && (await b.eval(`document.querySelector('#sheetTab${iCargas}').getAttribute('aria-selected')`)) === 'true');
    await tecla('ArrowRight');
    check('las pestañas se recorren con las flechas del teclado', (await b.eval('document.activeElement.id')) === `sheetTab${iCargas + 1}` && (await b.eval(`!document.querySelector('#sheetPanel${iCargas + 1}').hidden`)), await b.eval('document.activeElement.id'));
    await foto('reportes-objetivos');
    await b.setValue('#rFrom', '2020-01-01'); await b.setValue('#rTo', '2020-01-31');
    await b.click('#runReportBtn'); await wait(900);
    check('sin resultados: mensaje claro con el período', /No hay objetivos activos entre el 01\/01 y el 31\/01/.test(await txt('#resultsSheets')), (await txt('#resultsSheets')).slice(0, 200));
    // Paginación de la vista previa con un reporte largo.
    await b.eval(`(() => { const rows = Array.from({ length: 230 }, (_, i) => ['Fila ' + (i + 1), i]); document.querySelector('#resultsSheets').innerHTML = renderSheet('Prueba de paginación', ['Nombre', 'N'], rows, null); })()`);
    const pag = async () => b.eval('(() => { const p = document.querySelector("#resultsSheets .card-panel"); const v = [...p.querySelectorAll("tbody tr")].filter((r) => !r.hidden); return { total: p.querySelectorAll("tbody tr").length, visibles: v.length, primera: v[0].innerText.trim().split(/\\s+/).slice(0, 2).join(" "), label: p.querySelector(".pager-label").innerText }; })()');
    const p1 = await pag();
    await b.click('#resultsSheets [data-page-step="1"]'); const p2 = await pag();
    await b.click('#resultsSheets [data-page-step="1"]'); const p3 = await pag();
    check('vista previa paginada de a 100 filas (el Excel lleva todas)', p1.visibles === 100 && p1.label === 'Filas 1 a 100 de 230' && p2.primera === 'Fila 101' && p3.visibles === 30 && p3.label === 'Filas 201 a 230 de 230' && p1.total === 230, [p1, p2, p3]);

    // --------------------------------------------------------------
    titulo('5. Selector de asignados');
    await abrirTablero();
    await b.click('#newTaskBtn');
    await b.waitFor('document.querySelector("#tfAssigneesWrap .multiselect-toggle")');
    const W = '#tfAssigneesWrap';
    check('cerrado: botón con aria-expanded="false" y sin panel a la vista', (await b.eval(`document.querySelector('${W} .multiselect-toggle').getAttribute('aria-expanded')`)) === 'false' && (await b.eval(`getComputedStyle(document.querySelector('${W} .multiselect-panel')).display`)) === 'none');
    await b.click(`${W} .multiselect-toggle`); await wait(200);
    const abiertoMs = await b.eval(`(() => { const p = document.querySelector('${W} .multiselect-panel'); return { foco: document.activeElement.className, exp: document.querySelector('${W} .multiselect-toggle').getAttribute('aria-expanded'), rol: p.getAttribute('role'), lupa: !!p.querySelector('.ms-search-icon'), altoBusca: Math.round(p.querySelector('.ms-search').getBoundingClientRect().height), selectRol: !!p.querySelector('select') }; })()`);
    check('al abrir: buscador grande con lupa y con el foco puesto; ya no hay desplegable de rol', abiertoMs.foco.includes('ms-search') && abiertoMs.exp === 'true' && abiertoMs.rol === 'dialog' && abiertoMs.lupa && abiertoMs.altoBusca >= 44 && !abiertoMs.selectRol, abiertoMs);
    const gente = (await adm.get('/api/users')).body.filter((u) => u.active && u.areas.some((a) => a.id === areaTablero) && u.sucursales.some((s) => s.id === AV.id));
    const pills = await b.eval(`[...document.querySelectorAll('${W} .ms-pills-role .ms-pill')].map((x) => x.innerText.replace(/\\s+/g, ' ').trim())`);
    const nSup = gente.filter((u) => u.role === 'supervisor').length; const nStaff = gente.filter((u) => u.role === 'staff_operaciones').length;
    check('filtro por rol en píldoras con contador, solo de los roles que tienen gente', pills[0].startsWith('Todos ') && pills.includes(`Supervisores ${nSup}`) && pills.includes(`Staff ${nStaff}`) && pills.includes('Proyección ' + gente.filter((u) => u.role === 'proyeccionista').length), pills);
    const grupos = await b.eval(`[...document.querySelectorAll('${W} .ms-group')].map((g) => ({ nombre: g.querySelector('.ms-group-name').innerText, filas: g.querySelectorAll('.ms-row').length, accion: g.querySelector('.ms-group-all').innerText, pos: getComputedStyle(g.querySelector('.ms-group-head')).position }))`);
    check('lista agrupada por rol, con encabezado fijo y "Seleccionar todo el grupo" en cada grupo', grupos.length >= 4 && grupos.every((g) => g.pos === 'sticky' && g.accion === 'Seleccionar todo el grupo' && g.filas >= 1), grupos);
    const fila = await b.eval(`(() => { const r = document.querySelector('${W} .ms-row'); return { alto: Math.round(r.getBoundingClientRect().height), check: !!r.querySelector('input[type=checkbox]'), avatar: (r.querySelector('.ms-avatar') || {}).innerText, nombre: r.querySelector('.ms-name').innerText, meta: (r.querySelector('.ms-row-meta') || {}).innerText, badge: !!r.querySelector('.ms-badge') }; })()`);
    check('cada fila: check, avatar con iniciales, nombre, rol y complejo; 44 px de alto o más', fila.alto >= 44 && fila.check && /^[A-ZÁÉÍÓÚÑ]{1,2}$/.test(fila.avatar || '') && !!fila.nombre && !!fila.meta && fila.badge, fila);
    const pie = await b.eval(`(() => { const f = document.querySelector('${W} .ms-foot').getBoundingClientRect(); return { abajo: Math.round(f.bottom), alto: innerHeight }; })()`);
    check('en PC el panel se ve entero al abrirlo, con el pie a la vista', pie.abajo <= pie.alto, pie);
    const ordenPills = await b.eval(`[...document.querySelectorAll('${W} .ms-pills-role .ms-pill')].map((x) => x.dataset.role)`);
    check('orden de roles: Supervisores, Staff, Proyección y después Gerencia, Dirección y Administración', ordenPills.indexOf('supervisor') === 1 && ordenPills.indexOf('staff_operaciones') === 2 && ordenPills.indexOf('admin_general') === ordenPills.length - 1, ordenPills);
    check('filtro por complejo arriba cuando hay gente de varios complejos', (await cuenta(`${W} .ms-pills-suc .ms-pill`)) >= 3, await cuenta(`${W} .ms-pills-suc .ms-pill`));
    await foto('selector-asignados', { full: false });
    // Píldora de rol.
    await b.eval(`[...document.querySelectorAll('${W} .ms-pills-role .ms-pill')].find((x) => x.dataset.role === 'staff_operaciones').click()`); await wait(150);
    check('la píldora "Staff" deja solo a ese grupo (y el panel sigue abierto)', (await b.eval(`getComputedStyle(document.querySelector('${W} .multiselect-panel')).display`)) === 'flex' && (await cuenta(`${W} .ms-group`)) === 1 && (await cuenta(`${W} .ms-row`)) === nStaff && (await b.eval(`document.querySelector('${W} .ms-pill[data-role="staff_operaciones"]').getAttribute('aria-pressed')`)) === 'true');
    await b.eval(`document.querySelector('${W} .ms-pill[data-role=""]').click()`); await wait(150);
    // Buscador (sin distinguir tildes ni mayúsculas).
    await b.setValue(`${W} .ms-search`, 'SUPERVIS', { change: false });
    check('el buscador filtra por nombre sin distinguir mayúsculas', (await cuenta(`${W} .ms-row`)) === gente.filter((u) => u.name.toLowerCase().includes('supervis')).length && (await cuenta(`${W} .ms-row`)) >= 1, await cuenta(`${W} .ms-row`));
    await b.setValue(`${W} .ms-search`, 'zzzz', { change: false });
    check('sin coincidencias: mensaje claro', /Nadie coincide/.test(await txt(`${W} .ms-list`)));
    await b.setValue(`${W} .ms-search`, '', { change: false });
    // Teclado.
    await b.eval(`document.querySelector('${W} .ms-search').focus()`);
    await tecla('ArrowDown');
    const f1 = await b.eval('document.activeElement.className + " " + document.activeElement.value');
    await tecla(' ');
    await tecla('ArrowDown'); await tecla('Enter');
    const selTeclado = await b.eval(`[...document.querySelectorAll('${W} .ms-cb:checked')].map((c) => Number(c.value))`);
    check('teclado: flecha abajo entra a la lista, Espacio y Enter tildan', f1.startsWith('ms-cb') && selTeclado.length === 2, [f1, selTeclado]);
    check('pie fijo con el total: "2 seleccionados", "Limpiar" y "Listo"', (await txt(`${W} .ms-foot-count`)) === '2 seleccionados' && /Limpiar/.test(await txt(`${W} .ms-foot`)) && /Listo/.test(await txt(`${W} .ms-foot`)), await txt(`${W} .ms-foot`));
    await tecla('ArrowUp'); await tecla('ArrowUp');
    check('flecha arriba desde la primera fila vuelve al buscador', (await b.eval('document.activeElement.className')).includes('ms-search'));
    await tecla('Escape');
    check('Esc cierra el panel (no el formulario) y devuelve el foco al botón', (await b.eval(`getComputedStyle(document.querySelector('${W} .multiselect-panel')).display`)) === 'none' && (await b.eval('document.activeElement.className')).includes('multiselect-toggle') && !!(await b.eval('!!document.querySelector("#tfSaveBtn")')));
    const chips = await b.eval(`[...document.querySelectorAll('${W} .ms-tag')].map((t) => ({ avatar: t.querySelector('.ms-avatar').innerText, nombre: t.querySelector('.ms-tag-name').innerText, quitar: t.querySelector('.ms-tag-remove').getAttribute('aria-label') }))`);
    check('los elegidos quedan como chips con avatar, nombre y "×"', chips.length === 2 && chips.every((c) => c.avatar && c.nombre && /^Quitar a /.test(c.quitar)), chips);
    // Seleccionar todo el grupo + "+N más".
    await b.click(`${W} .multiselect-toggle`); await wait(150);
    for (let i = 0; i < 12; i += 1) { if (!(await b.eval(`(() => { const x = [...document.querySelectorAll('${W} .ms-group-all')].find((y) => y.innerText === 'Seleccionar todo el grupo'); if (x) x.click(); return !!x; })()`))) break; await wait(80); }
    const todosSel = await b.eval(`({ n: document.querySelectorAll('${W} .ms-cb:checked').length, total: document.querySelectorAll('${W} .ms-cb').length, accion: document.querySelector('${W} .ms-group-all').innerText, pie: document.querySelector('${W} .ms-foot-count').innerText })`);
    check('"Seleccionar todo el grupo" tilda al grupo entero y pasa a "Quitar todo el grupo"', todosSel.n === todosSel.total && todosSel.accion === 'Quitar todo el grupo' && todosSel.pie === `${todosSel.total} seleccionados`, todosSel);
    await b.click(`${W} .ms-done`); await wait(150);
    const mas = await b.eval(`({ chips: document.querySelectorAll('${W} .ms-tag').length, mas: (document.querySelector('${W} .ms-tag-more') || {}).innerText, cerrado: getComputedStyle(document.querySelector('${W} .multiselect-panel')).display === 'none' })`);
    check('"Listo" cierra; con muchos elegidos se ven 6 chips y "+N más"', mas.cerrado && mas.chips === 6 && mas.mas === `+${todosSel.total - 6} más`, mas);
    await b.click(`${W} .ms-tag-more`); await wait(150);
    check('"+N más" despliega todos los chips', (await cuenta(`${W} .ms-tag`)) === todosSel.total);
    await b.click(`${W} .ms-tag-remove`); await wait(150);
    check('la "×" de un chip lo quita', (await cuenta(`${W} .ms-tag`)) === todosSel.total - 1);
    await b.click(`${W} .multiselect-toggle`); await wait(150);
    await b.click(`${W} .ms-clear`); await wait(150);
    check('"Limpiar" deja la selección vacía', (await cuenta(`${W} .ms-cb:checked`)) === 0 && (await txt(`${W} .ms-foot-count`)) === '0 seleccionados' && (await cuenta(`${W} .ms-tag`)) === 0);
    // Elegir a dos personas y crear la tarea: solo viajan ids de personas.
    await b.eval(`(() => { const g = [...document.querySelectorAll('${W} .ms-group')].find((x) => x.dataset.group === 'staff_operaciones'); g.querySelector('.ms-group-all').click(); })()`); await wait(150);
    await b.click(`${W} .ms-done`);
    await b.eval('(() => { const t = document.querySelector("#tfTitle"); t.value = "Tarea creada con el selector nuevo"; t.dispatchEvent(new Event("input", { bubbles: true })); })()');
    await b.eval(`(() => { const d = document.querySelector('#tfDue, #tfDueDate'); if (d && !d.value) { d.value = ${JSON.stringify(dias(HOY, 2))}; d.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
    await b.click('#tfSaveBtn'); await wait(1500);
    const tareas = (await adm.get('/api/tasks')).body; const lt = Array.isArray(tareas) ? tareas : tareas.tasks;
    const nueva = lt.find((t) => t.title === 'Tarea creada con el selector nuevo');
    const detNueva = nueva ? (await adm.get('/api/tasks/' + nueva.id)).body : null;
    const idsStaff = gente.filter((u) => u.role === 'staff_operaciones').map((u) => u.id).sort((a, c) => a - c);
    check('la tarea se crea con exactamente las personas elegidas (ningún control del selector viaja como id)', !!detNueva && JSON.stringify((detNueva.assignees || []).map((a) => a.id).sort((a, c) => a - c)) === JSON.stringify(idsStaff), detNueva ? (detNueva.assignees || []).map((a) => a.id) : await txt('#tfError'));

    // Celular: hoja inferior.
    await b.viewport(360, 780, true);
    await abrirTablero();
    await b.click('#newTaskBtn');
    await b.waitFor('document.querySelector("#tfAssigneesWrap .multiselect-toggle")');
    await b.click(`${W} .multiselect-toggle`); await wait(400);
    const hoja = await b.eval(`(() => { const p = document.querySelector('${W} .multiselect-panel').getBoundingClientRect(); const s = getComputedStyle(document.querySelector('${W} .ms-scrim')); const f = document.querySelector('${W} .ms-foot').getBoundingClientRect(); const top = document.elementFromPoint(180, Math.round(p.top + 30)); return { pos: getComputedStyle(document.querySelector('${W} .multiselect-panel')).position, izq: Math.round(p.left), ancho: Math.round(p.width), abajo: Math.round(window.innerHeight - p.bottom), alto: Math.round(p.height), scrim: s.display, pieVisible: f.bottom <= window.innerHeight + 1, encima: !!top && !!top.closest('.multiselect-panel'), listo: Math.round(document.querySelector('${W} .ms-done').getBoundingClientRect().height) }; })()`);
    check('en el celular el panel es una hoja inferior a todo el ancho, con fondo oscurecido y el pie siempre visible', hoja.pos === 'fixed' && hoja.izq === 0 && hoja.ancho === 360 && hoja.abajo === 0 && hoja.scrim === 'block' && hoja.pieVisible && hoja.encima && hoja.listo >= 44, hoja);
    check('sin scroll horizontal con la hoja abierta', !(await desborde()), await desborde());
    await foto('cel-selector-asignados', { full: false });
    await b.eval(`document.querySelector('${W} .ms-scrim').click()`); await wait(200);
    check('tocar el fondo oscurecido cierra la hoja', (await b.eval(`getComputedStyle(document.querySelector('${W} .multiselect-panel')).display`)) === 'none');
    await b.viewport(1366, 900);

    // Otros lugares donde se usa.
    await abrir(BASE + '/notificaciones.html');
    await b.eval('(() => { const t = [...document.querySelectorAll("[role=tab], .tabs button")].find((x) => /Enviar/.test(x.innerText)); if (t) t.click(); })()'); await wait(300);
    await b.click('#recipientsWrap .multiselect-toggle'); await wait(200);
    check('Notificaciones: mismo selector, agrupado por rol', (await cuenta('#recipientsWrap .ms-group')) >= 3 && (await cuenta('#recipientsWrap .ms-pills-role .ms-pill')) >= 4 && (await cuenta('#recipientsWrap .ms-row .ms-avatar')) >= 5, [await cuenta('#recipientsWrap .ms-group'), await cuenta('#recipientsWrap .ms-pill')]);
    await tecla('Escape');
    await abrir(BASE + '/objetivos.html');
    const hayObj = await b.eval('!!document.querySelector("#poAssigneeWrap .multiselect-toggle")');
    if (hayObj) {
      await b.eval('(() => { const p = document.getElementById("newPersonalObjPanel"); if (p) p.hidden = false; document.querySelector("#poAssigneeWrap .multiselect-toggle").click(); })()'); await wait(250);
      const nombres = await b.eval('[...document.querySelectorAll("#poAssigneeWrap .ms-row .ms-name")].map((x) => x.innerText)');
      check('Objetivos: mismo selector, agrupado por rol y con el nombre limpio (el rol va aparte)', (await cuenta('#poAssigneeWrap .ms-group')) >= 1 && nombres.length >= 1 && nombres.every((n) => !/\(/.test(n)) && (await cuenta('#poAssigneeWrap .ms-row-meta')) === nombres.length, nombres.slice(0, 4));
      await foto('selector-objetivos', { full: false });
    } else {
      check('Objetivos: el selector de asignados está en la pantalla', false, 'no se encontró #poAssigneeWrap');
    }

    // --------------------------------------------------------------
    titulo('6. Pantallas: sin errores y sin pedidos repetidos al abrir');
    const pantallas = ['board.html', 'mi-tablero.html', 'mantenimiento.html', 'objetivos.html', 'rutinas.html', 'ranking.html', 'reportes.html', 'notificaciones.html', 'calendario.html', 'controles.html', `proyeccion.html?vista=servidores&complejo=${AV.id}`, 'inventario.html', 'admin.html'];
    const repetidos = {};
    b.errors.length = 0;
    for (const p of pantallas) {
      pedidos.length = 0; grabando = true;
      await b.send('Page.navigate', { url: `${BASE}/${p}` });
      await wait(2500);
      grabando = false;
      const cont = {};
      for (const r of pedidos) cont[r] = (cont[r] || 0) + 1;
      const rep = Object.entries(cont).filter(([, n]) => n > 1).map(([k, n]) => `${k} ×${n}`);
      console.log(`      ${p.split('?')[0]}: ${pedidos.length} pedidos a la API${rep.length ? ' | repetidos: ' + rep.join(', ') : ''}`);
      if (rep.length) repetidos[p.split('?')[0]] = rep;
    }
    fs.writeFileSync(path.join(OUT, 'pedidos-por-pantalla.json'), JSON.stringify(repetidos, null, 1));
    check('sin errores de JavaScript en las 13 pantallas principales', b.errors.length === 0, b.errors.slice(0, 6));
    console.log('      pedidos repetidos por pantalla: ' + (Object.keys(repetidos).length ? JSON.stringify(repetidos) : 'ninguno'));
  } catch (e) {
    bad += 1; console.log('FALLA error inesperado: ' + (e && e.stack || e));
    try { await foto('error', { full: false }); } catch {}
  } finally {
    void sup;
    b.close();
  }
  console.log(`\nNavegador: PASA ${ok} | FALLA ${bad}`);
  process.exit(bad ? 1 : 0);
})();
