// Pruebas en el navegador (Chrome sin ventana, por CDP) del módulo Proyección
// y de la vista de tareas del Staff. Corre después de v_api.js, sobre la
// misma base de prueba. Uso: BASE=... OUT_DIR=... node v_browser.js
const fs = require('node:fs');
const path = require('node:path');
const { open, wait } = require('./cdp');
const { login, BASE } = require('./client');
const OUT = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'salida'));
const CAP = path.join(OUT, 'capturas');
fs.mkdirSync(CAP, { recursive: true });

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const P = '/api/proyeccion';

(async () => {
  const adm = await login('t_admin_general'); const ger = await login('t_gerente_operaciones'); const sup = await login('t_supervisor');
  const proy = await login('t_proyeccionista'); const staff = await login('t_staff_operaciones');
  const meta = (await adm.get(P + '/meta')).body;
  const AV = meta.complejos.find((c) => c.name === 'Alto Verde');
  const b = await open({ profileDir: path.join(OUT, 'perfil-chrome'), port: 9336 });
  const txt = (sel) => b.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`);
  const cuenta = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const ir = async (vista, extra = '') => { await b.go(`${BASE}/proyeccion.html?vista=${vista}&complejo=${AV.id}${extra}`); await wait(500); };
  const desborde = async () => { const m = await b.eval('({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })'); return m.s > m.c ? `${m.s}/${m.c}` : ''; };
  const toast = () => b.eval('[...document.querySelectorAll(".toast")].map((t) => t.innerText).join(" | ")');
  // Cierra el detalle de la tarea y espera a que desaparezca.
  const cerrarDetalle = async () => {
    for (let i = 0; i < 12; i += 1) {
      const quedan = await b.eval('(() => { const d = [...document.querySelectorAll(".drawer-backdrop")]; if (d.length) d[d.length - 1].querySelector(".drawer-close").click(); return d.length; })()');
      if (!quedan) return;
      await wait(300);
    }
    throw new Error('el detalle de la tarea no se cerró');
  };
  const foto = (nombre, opts) => b.shot(path.join(CAP, nombre + '.png'), opts);
  try {
    // -----------------------------------------------------------------
    titulo('Proyeccionista en computadora (1366 px)');
    await b.viewport(1366, 900);
    await b.cookie(BASE, proy.cookie);
    await ir('inicio');
    check('Inicio: franja de avisos y una tarjeta por módulo (8, con Carga de DCP)', (await cuenta('.py-alert')) >= 3 && (await cuenta('.py-mod')) === 8, [await cuenta('.py-alert'), await cuenta('.py-mod')]);
    const menu = await b.eval('[...document.querySelectorAll("a")].filter((a) => a.getAttribute("href") && a.getAttribute("href").startsWith("/proyeccion.html")).map((a) => a.innerText.trim())');
    check('menú lateral: Proyección con sus 8 subsecciones', ['Inicio', 'Equipos', 'Trailers', 'Publicidades', 'Trailers por disco', 'Servidores', 'Lámparas', 'Limpieza'].every((x) => menu.includes(x)), menu);
    await foto('pc-inicio');
    await b.click('.py-alert.rojo');
    await b.waitFor('!document.querySelector(".py-skel") && document.querySelector(".py-head h1")');
    check('cada aviso lleva a su pantalla', /vista=/.test(await b.eval('location.search')), await b.eval('location.search'));

    await ir('equipos');
    check('Equipos: lista de salas con punto de estado (y su texto) y ficha con el encabezado de marca', (await cuenta('.py-item')) === 7 && (await cuenta('.py-item .py-sr')) === 7 && (await cuenta('.py-hero')) === 1 && /Barco DP2K-32B/.test(await txt('.py-hero')), await txt('.py-hero'));
    check('la ficha muestra las cuatro tarjetas y el historial', (await cuenta('.py-cards2 section')) === 4 && /Movido desde Sala/.test(await txt('#eqFicha')));
    await foto('pc-equipos');
    await b.click('[data-falta="potencias_watts"]');
    await b.waitFor('document.querySelector(".py-modal")');
    check('"— falta cargar" abre la edición con el foco en ese dato', (await b.eval('document.activeElement && document.activeElement.dataset.k')) === 'potencias_watts');
    await b.setValue('#eq_potencias_watts', '1000 W');
    await b.click('.py-modal [data-ok]');
    await b.waitFor('!document.querySelector(".py-modal") && !document.querySelector(".py-skel")');
    check('al guardar se ve el dato y un mensaje de éxito', /1000 W/.test(await txt('#eqFicha')) && /guardados/i.test(await toast()), await toast());
    check('Proyeccionista: no ve el botón de Salas (configuración)', (await cuenta('#eqSalas')) === 0 && (await cuenta('#eqImp')) === 1);

    await ir('trailers');
    await b.setValue('#trDcp', 'cumbre2_tlr-1_3d_s_en-es_71_4k', { change: false });
    await wait(700);
    check('al pegar el DCP se muestra lo detectado y se completa el formato', /Detectado: Trailer 1 · Scope · 3D · Inglés con subtítulos · 7\.1 · 4K/.test(await txt('#trDet')) && (await b.eval('document.querySelector("#trFmt").value')) === '3D|sub', await txt('#trDet'));
    await b.setValue('#trTit', 'Cumbre helada 2 – Trailer 1 (3D)', { change: false });
    await b.setValue('#trDur', '2:05', { change: false });
    await b.click('#trGuardar');
    await b.waitFor('/Cumbre helada 2/.test(document.querySelector("#trLista").innerText)');
    check('el trailer cargado aparece en la tabla, con sus chips por complejo', /Cumbre helada 2/.test(await txt('#trLista')) && (await cuenta('#trLista tr:first-child .py-sig')) === 5 || (await cuenta('#trLista .py-sig.actual.si')) > 0);
    await b.setValue('#trQ', 'NOCHE-estrelláda', { change: false });
    await b.waitFor('document.querySelector(".py-notice")');
    const aviso = await txt('.py-notice');
    check('buscar algo que no está acá: aviso "no está en Alto Verde. Lo tiene Ruta 20"', /no está en Alto Verde/.test(aviso) && /Lo tiene\s+Ruta 20/.test(aviso), aviso);
    check('en la tabla, Alto Verde figura tachado y Ruta 20 en verde', (await cuenta('#trLista .py-sig.actual:not(.si)')) >= 1 && (await cuenta('#trLista .py-sig.si')) >= 1);
    await foto('pc-trailers');
    check('el Proyeccionista de un solo complejo no tiene botón "Ver en Ruta 20"', (await cuenta('#trVerEn')) === 0);
    await b.cookie(BASE, ger.cookie);
    await ir('trailers', '&q=noche%20estrellada');
    await b.waitFor('document.querySelector("#trVerEn")');
    await b.click('#trVerEn');
    await b.waitFor('/Ruta 20/.test((document.querySelector("#pyPicker") || {}).innerText || "") && !document.querySelector(".py-skel")');
    check('el Gerente (que tiene Ruta 20) puede saltar con "Ver en Ruta 20"', /Ruta 20/.test(await txt('#pyPicker')) && /Noche estrellada – Trailer 2/.test(await txt('#trLista')) && (await b.eval('document.querySelector("#trQ").value')) === 'noche estrellada');

    await ir('servidores');
    check('Servidores (Gerente): casillas para tildar y botón "Autorizar borrado (0)" deshabilitado', (await cuenta('[data-chk]')) >= 1 && /Autorizar borrado \(0\)/.test(await txt('#svAut')) && (await b.eval('document.querySelector("#svAut").disabled')));
    await b.click('[data-chk]');
    await wait(300);
    check('al tildar uno, el botón pasa a "Autorizar borrado (1)"', /Autorizar borrado \(1\)/.test(await txt('#svAut')) && !(await b.eval('document.querySelector("#svAut").disabled')));
    await foto('pc-servidores');
    await b.click('#svAut');
    await b.waitFor('document.querySelector(".confirm-dialog")');
    await b.click('.confirm-dialog [data-act="ok"]');
    await b.waitFor('document.querySelectorAll(".py-cont.autorizado").length >= 2');
    check('autorizado: queda en rojo con "Autorizó …" y fecha', /Autorizó/.test(await txt('.py-cont.autorizado')), await txt('.py-cont.autorizado'));

    await b.cookie(BASE, proy.cookie);
    await ir('servidores');
    check('Servidores (Proyeccionista): sin casillas ni botón de autorizar; sí "Ya lo borré"', (await cuenta('[data-chk]')) === 0 && (await cuenta('#svAut')) === 0 && (await cuenta('[data-borre]')) >= 2);
    const libreAntes = await txt('.py-srv-meta b');
    await b.click('[data-borre]');
    await b.waitFor('document.querySelectorAll("[data-borre]").length === 1');
    check('"Ya lo borré": sale de la lista y se actualiza el espacio libre', (await txt('.py-srv-meta b')) !== libreAntes && /borrado/i.test(await toast()), [libreAntes, await txt('.py-srv-meta b')]);

    await ir('publicidades');
    check('Publicidades: contadores que filtran, barra de vigencia y chip de estado', (await cuenta('.py-counter')) === 5 && (await cuenta('.py-pub .py-bar')) >= 2 && (await cuenta('.py-pub .py-chip')) >= 2);
    const primera = await b.eval('document.querySelector(".py-pub").className');
    check('ordenadas por urgencia: primero la que vence esta semana (fondo ámbar)', /por_vencer/.test(primera), primera);
    await foto('pc-publicidades');
    await b.click('.py-counter.warn');
    await b.waitFor('document.querySelector(".py-counter.warn").getAttribute("aria-pressed") === "true"');
    check('el contador "Vencen en 7 días o menos" filtra la lista', (await cuenta('.py-pub')) === 1);
    await b.click('.py-pub');
    await b.waitFor('document.querySelector(".py-drawer [data-ret]")');
    check('al hacer clic se abre el panel con el detalle, dónde se exhibe y el historial', /Dónde se exhibe/.test(await txt('.py-drawer')) && /Historial/.test(await txt('.py-drawer')));
    await b.click('.py-drawer [data-cerrar]');

    await ir('discos');
    check('Discos: lista con barra de avance "4/6" y detalle con la tabla de trailers', /4\/6/.test(await txt('.py-disc')) && (await cuenta('#dsDet tbody tr')) === 6 && /Falta completar 1/.test(await txt('#dsDet')));
    await foto('pc-discos');
    await b.click('#ddTodos');
    await wait(300);
    await b.click('#ddGuardar');
    await b.waitFor('/6\\/6/.test(document.querySelector(".py-disc").innerText)');
    check('"Marcar todos" y "Guardar y sumar al catálogo": queda 6/6 y avisa cuántos se sumaron', /6\/6/.test(await txt('.py-disc')) && /sumado/.test(await toast()), await toast());

    await ir('lamparas');
    // La Sala 4 de la prueba tiene un NEC: su tarjeta lleva dos barras (Lámpara 1 y Lámpara 2).
    check('Lámparas: una tarjeta por sala con número grande, chip y barra (el NEC, con sus dos barras)', (await cuenta('.py-lamp')) === 4 && (await cuenta('.py-lamp:not(.py-lamp2) .py-chip')) === 3 && (await cuenta('.py-lamp2 .py-lamprow')) === 2 && (await cuenta('.py-lamp .py-bar')) === 5);
    await b.click('.py-lamp.cambiar_pronto[data-n], .py-lamp.cambiar_pronto .py-lamprow.cambiar_pronto');
    await b.waitFor('document.querySelector(".py-chart svg .pt")');
    const puntos = await cuenta('.py-chart svg .pt');
    check('al abrir una tarjeta: gráfico de línea con la evolución y la vida útil marcada', puntos >= 2 && (await cuenta('.py-chart svg .limit')) === 1 && (await cuenta('.py-chart svg .line')) >= 1, puntos);
    await b.eval(`(() => { const r = document.querySelector('.py-chart svg [data-hit]'); const k = r.getBoundingClientRect(); r.dispatchEvent(new PointerEvent('pointermove', { clientX: k.right - 5, clientY: k.top + 20, bubbles: true })); })()`);
    await wait(200);
    check('el gráfico muestra el valor al pasar el mouse y tiene vista de tabla', Number(await b.eval('getComputedStyle(document.querySelector(".py-tip")).opacity')) === 1 && / h/.test(await txt('.py-tip')) && (await cuenta('#lpTabla')) === 1, await txt('.py-tip'));
    await foto('pc-lamparas');

    await ir('limpieza');
    check('Limpieza: una fila por sala, con chip, última fecha, quién y próxima', (await cuenta('.py-table tbody tr')) === 4 && /Próxima:/.test(await txt('.py-table')) && /días de atraso/.test(await txt('.py-table')));
    await foto('pc-limpieza');
    await b.click('[data-reg]');
    await b.waitFor('document.querySelector(".py-modal #lmFecha")');
    check('registrar limpieza: fecha de hoy por defecto y quién la hizo ya completado', (await b.eval('document.querySelector("#lmFecha").value')) === meta.hoy && (await b.eval('document.querySelector("#lmQuien").value')) === proy.user.name);
    await b.click('.py-modal [data-ok]');
    await b.waitFor('!document.querySelector(".py-modal")');
    check('al guardar, la sala pasa a "Al día"', /registrada/i.test(await toast()));

    // Vista "Todos los complejos" (Dirección / Admin)
    await b.cookie(BASE, adm.cookie);
    await b.go(`${BASE}/proyeccion.html?complejo=all`); await wait(500);
    check('Admin: vista "Todos los complejos" con una fila por complejo', (await cuenta('.py-allrow')) === 5, await cuenta('.py-allrow'));
    await foto('pc-inicio-todos');

    // Estado vacío
    const SALSI = meta.complejos.find((c) => c.name === 'Salsipuedes');
    await b.go(`${BASE}/proyeccion.html?vista=trailers&complejo=${SALSI.id}`); await wait(500);
    check('estado vacío: "Todavía no hay trailers cargados en Salsipuedes" con botón para cargar', /Todavía no hay trailers cargados en Salsipuedes/.test(await txt('.py-empty')) && (await cuenta('.py-empty [data-accion="cargar"]')) === 1, await txt('.py-empty'));
    await foto('pc-trailers-vacio');

    // -----------------------------------------------------------------
    titulo('Proyeccionista en el celular (360 px)');
    await b.viewport(360, 760, true);
    await b.cookie(BASE, proy.cookie);
    const anchos = [];
    for (const v of ['inicio', 'equipos', 'trailers', 'publicidades', 'discos', 'servidores', 'lamparas', 'limpieza']) {
      await ir(v);
      const d = await desborde();
      if (d) anchos.push(`${v} ${d}`);
      await foto(`cel-${v}`);
    }
    check('las 8 pantallas, sin scroll horizontal a 360 px', anchos.length === 0, anchos);
    await ir('limpieza');
    check('las tablas pasan a tarjetas (una por sala)', (await b.eval('getComputedStyle(document.querySelector(".py-table.cards thead")).position')) === 'absolute' && (await b.eval('getComputedStyle(document.querySelector(".py-table.cards tr")).display')) === 'block');
    const chicos = await b.eval(`[...document.querySelectorAll('#pyRoot .btn, #pyRoot .py-filter, #pyRoot .py-item')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.innerText.trim() + ' ' + Math.round(e.getBoundingClientRect().height))`);
    check('botones de al menos 44 px', chicos.length === 0, chicos);
    await ir('trailers');
    check('en el celular el formulario lateral se reemplaza por un botón flotante', (await b.eval('getComputedStyle(document.querySelector(".py-side")).display')) === 'none' && (await b.eval('getComputedStyle(document.querySelector("#trFab")).display')) !== 'none');
    await b.click('#trFab');
    await b.waitFor('document.querySelector(".py-modal #trDcp")');
    const dlg = await b.eval('(() => { const r = document.querySelector(".py-modal .modal").getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()');
    check('el formulario ocupa toda la pantalla', dlg.w === 360 && dlg.h >= 750, dlg);
    await foto('cel-trailers-cargar', { full: false });
    await b.click('.py-modal [data-cerrar]');
    await ir('lamparas', '&accion=control');
    await b.waitFor('document.querySelector(".py-modal .py-qrow")');
    await b.setValue('.py-qrow input', '1.060', { change: false });
    await wait(200);
    const est = await txt('.py-qrow [data-est]');
    check('carga rápida: una fila por sala con el último valor, y el estado se calcula al escribir', (await cuenta('.py-qrow')) === 4 && /Quedan 940 h/.test(est) && /1 de 4 cargadas/.test(await txt('#lcCuenta')), [est, await txt('#lcCuenta')]);
    const inputAlto = await b.eval('Math.round(document.querySelector(".py-qrow input").getBoundingClientRect().height)');
    check('campo numérico grande y botón fijo "Guardar control"', inputAlto >= 54 && /Guardar control/.test(await txt('.py-modal [data-ok]')), inputAlto);
    await foto('cel-lamparas-control', { full: false });
    await b.click('.py-modal [data-ok]');
    await b.waitFor('!document.querySelector(".py-modal")');
    check('se guarda el control desde el celular', /Control guardado: 1 proyector/.test(await toast()), await toast());
    check('una hora menor al control anterior muestra el error del servidor', await (async () => {
      await ir('lamparas', '&accion=control');
      await b.waitFor('document.querySelector(".py-modal .py-qrow")');
      await b.setValue('.py-qrow input', '5', { change: false });
      await b.click('.py-modal [data-ok]');
      await b.waitFor('document.querySelector(".py-modal .py-err").innerText.length > 5');
      const e = await txt('.py-modal .py-err');
      await b.click('.py-modal [data-cerrar]');
      return /menores al control anterior/.test(e);
    })());

    // -----------------------------------------------------------------
    titulo('Staff de Operaciones: sin Proyección, y sus tareas en tarjetas');
    const areas = (await adm.get('/api/areas')).body.filter((a) => !a.is_system);
    const mk = async (title, subs = [], due = null) => {
      const r = await sup.post('/api/tasks', { area_id: areas[0].id, sucursal_id: AV.id, title, assignee_ids: [staff.user.id], priority: 'alta', due_date: due });
      for (const s of subs) await sup.post(`/api/tasks/${r.body.id}/subtasks`, { title: s });
      return r.body.id;
    };
    const tSimple = await mk('Reponer vasos en el candy', [], '2020-01-10');
    const tSub = await mk('Limpiar la sala 3', ['Butacas', 'Piso', 'Pantalla']);
    await b.viewport(1366, 900);
    await b.cookie(BASE, staff.cookie);
    await b.go(`${BASE}/proyeccion.html`); await wait(600);
    check('el Staff de Operaciones no entra a Proyección (lo saca de la página) ni la ve en el menú', !/proyeccion\.html/.test(await b.eval('location.pathname')) && !(await b.eval('[...document.querySelectorAll("a")].some((a) => (a.getAttribute("href") || "").startsWith("/proyeccion.html"))')), await b.eval('location.pathname'));
    await b.go(`${BASE}/board.html`); await wait(500);
    if (await b.eval('!!document.querySelector("#areaTabs button") && document.querySelector("#staffKanban").innerHTML === ""')) { await b.click('#areaTabs button'); }
    await b.waitFor('document.querySelector(".sb-card")');
    check('ve sus tareas en tres columnas: Pendiente, En progreso y Completada', (await b.eval('[...document.querySelectorAll(".sb-col h2")].map((h) => h.innerText).join(",")')) === 'Pendiente,En progreso,Completada' && (await cuenta('.sb-col.pendiente .sb-card')) === 2, await b.eval('[...document.querySelectorAll(".sb-col h2")].map((h) => h.innerText).join(",")'));
    const carta = await txt(`.sb-card[data-id="${tSub}"]`);
    check('la tarjeta muestra título, fecha, prioridad, quién la asignó y la barra "0/3"', /Limpiar la sala 3/.test(carta) && /Alta/.test(carta) && /La asignó/.test(carta) && /0\/3/.test(carta), carta);
    check('la fecha vencida se ve en rojo', (await cuenta(`.sb-card[data-id="${tSimple}"] .sb-meta.late`)) === 1);
    check('sigue sin poder crear tareas ni ver la lista', (await b.eval('getComputedStyle(document.querySelector("#newTaskBtn")).display')) === 'none' && (await b.eval('getComputedStyle(document.querySelector("#listViewWrap")).display')) === 'none');
    await foto('pc-staff-tareas');
    // Botón "Empezar"
    await b.click(`.sb-card[data-id="${tSimple}"] [data-mover="en_progreso"]`);
    await b.waitFor(`document.querySelector('.sb-col.en_progreso .sb-card[data-id="${tSimple}"]')`);
    check('"Empezar" pasa la tarea a En progreso', true);
    // Arrastrar a Pendiente y de nuevo a En progreso
    const arrastrar = (id, col) => b.eval(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', '${id}'); const c = document.querySelector('.sb-col.${col}'); c.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })); c.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); })()`);
    await arrastrar(tSimple, 'pendiente');
    await b.waitFor(`document.querySelector('.sb-col.pendiente .sb-card[data-id="${tSimple}"]')`);
    await arrastrar(tSimple, 'en_progreso');
    await b.waitFor(`document.querySelector('.sb-col.en_progreso .sb-card[data-id="${tSimple}"]')`);
    check('arrastrando la tarjeta también se mueve entre columnas', true);
    // Subtareas
    await b.click(`.sb-card[data-id="${tSub}"] h3`);
    await b.waitFor('document.querySelectorAll(".subtask-row input[type=checkbox]").length === 3');
    await b.click('.subtask-row input[type=checkbox]');
    await wait(900);
    await cerrarDetalle();
    await b.waitFor(`/1\\/3/.test((document.querySelector('.sb-card[data-id="${tSub}"]') || {}).innerText || '')`);
    check('tildar la primera subtarea: se guarda al instante, la barra sube a 1/3 y la tarea pasa sola a En progreso', (await cuenta(`.sb-col.en_progreso .sb-card[data-id="${tSub}"]`)) === 1 && (await b.eval(`document.querySelector('.sb-card[data-id="${tSub}"] .sb-bar i').dataset.to`)) === '33');
    check('completar una tarea con subtareas sin tildar pide confirmación ("Quedan 2 subtareas")', await (async () => {
      await b.click(`.sb-card[data-id="${tSub}"] [data-mover="completada"]`);
      await b.waitFor('document.querySelector(".confirm-dialog")');
      const t = await txt('.confirm-dialog');
      await b.click('.confirm-dialog [data-act="cancel"]');
      await wait(300);
      return /Quedan 2 subtareas/.test(t) && (await cuenta(`.sb-col.en_progreso .sb-card[data-id="${tSub}"]`)) === 1;
    })());
    // Festejo
    await b.click(`.sb-card[data-id="${tSimple}"] [data-mover="completada"]`);
    await b.waitFor('document.querySelector(".sb-fiesta .sb-sticker")');
    const msg1 = await txt('.sb-sticker strong');
    check('al completar una tarea aparece el festejo (sticker con mensaje y confeti)', ['¡Bien ahí!', '¡Tarea cumplida!', '¡Crack!', '¡Excelente trabajo!', '¡Una menos!', '¡Así se hace!'].includes(msg1) && (await cuenta('.sb-confeti i')) > 20 && (await b.eval('getComputedStyle(document.querySelector(".sb-fiesta")).pointerEvents')) === 'none', msg1);
    await wait(350);
    await foto('pc-staff-festejo', { full: false });
    await b.click('.sb-sticker');
    await wait(400);
    check('se cierra tocándolo y no bloquea la pantalla', (await cuenta('.sb-fiesta')) === 0);
    check('la tarea queda en Completada', (await cuenta(`.sb-col.completada .sb-card[data-id="${tSimple}"]`)) === 1);
    // Última del día: completar las subtareas que faltan
    await wait(600);
    await b.click(`.sb-card[data-id="${tSub}"] h3`);
    await b.waitFor('[...document.querySelectorAll(".subtask-row input[type=checkbox]")].filter((c) => c.offsetParent).length === 3');
    await b.eval('(async () => { for (const cb of [...document.querySelectorAll(".subtask-row input[type=checkbox]")].filter((c) => c.offsetParent && !c.checked)) { cb.click(); await new Promise((r) => setTimeout(r, 700)); } })()');
    await wait(500);
    await cerrarDetalle();
    await b.waitFor('document.querySelector(".sb-fiesta.especial .sb-sticker")');
    check('al completar la última tarea pendiente: festejo especial "¡Terminaste todo lo de hoy!"', (await txt('.sb-sticker strong')) === '¡Terminaste todo lo de hoy!' && (await cuenta('.sb-col.completada .sb-card')) === 2, await txt('.sb-sticker strong'));
    await wait(350);
    await foto('pc-staff-festejo-final', { full: false });
    await wait(3500);
    check('el festejo se va solo a los pocos segundos', (await cuenta('.sb-fiesta')) === 0);
    // Reducir movimiento
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await b.eval('StaffBoard.festejar({ especial: false })');
    check('con "reducir movimiento": solo el sticker, sin confeti ni animación', (await cuenta('.sb-confeti i')) === 0 && (await b.eval('getComputedStyle(document.querySelector(".sb-sticker")).animationName')) === 'none');
    await b.eval('document.querySelector(".sb-sticker").click()');
    await b.send('Emulation.setEmulatedMedia', { features: [] });
    // Celular
    await mk('Revisar matafuegos del hall');
    await b.viewport(360, 760, true);
    await b.go(`${BASE}/board.html`); await wait(500);
    if (await b.eval('!!document.querySelector("#areaTabs button") && document.querySelector("#staffKanban").innerHTML === ""')) { await b.click('#areaTabs button'); }
    await b.waitFor('document.querySelector(".sb-card")');
    const visibles = await b.eval('[...document.querySelectorAll(".sb-col")].filter((c) => getComputedStyle(c).display !== "none").length');
    check('en el celular: una columna por pantalla, con pestañas', visibles === 1 && (await b.eval('getComputedStyle(document.querySelector(".sb-tabs")).display')) === 'grid' && !(await desborde()), [visibles, await desborde()]);
    check('botón grande "Empezar" (al menos 44 px)', (await b.eval('Math.round(document.querySelector(".sb-btn").getBoundingClientRect().height)')) >= 44);
    await foto('cel-staff-tareas');
    await b.click('.sb-tabs button[data-col="completada"]');
    await wait(200);
    check('la pestaña Completada muestra las completadas', (await b.eval('getComputedStyle(document.querySelector(".sb-col.completada")).display')) === 'block' && (await cuenta('.sb-col.completada .sb-card')) === 2);
    // El Proyeccionista usa la misma vista
    await b.viewport(1366, 900);
    await b.cookie(BASE, proy.cookie);
    await b.go(`${BASE}/board.html`); await wait(500);
    if (await b.eval('!!document.querySelector("#areaTabs button") && document.querySelector("#staffKanban").innerHTML === ""')) { await b.click('#areaTabs button'); }
    await b.waitFor('document.querySelector(".sb-cols, .sb-empty")');
    check('el Proyeccionista ve sus tareas con la misma vista de tarjetas', (await cuenta('.sb-cols')) === 1 && /Revisar foco sala 3/.test(await txt('#staffKanban')), await txt('#staffKanban'));

    const errores = b.errors.filter((e) => !/Failed to load resource: the server responded with a status of (400|409)/.test(e));
    check('sin errores de JavaScript en la consola', errores.length === 0, errores);
    console.log(`\nRESULTADO navegador Proyección: ${ok} pasan, ${bad} fallan`);
  } finally { b.close(); }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
