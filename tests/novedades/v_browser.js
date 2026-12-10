// Pruebas en el navegador (Chrome sin ventana, por CDP) de Novedades y de
// los cambios de los puntos 1 a 5. Corre después de v_api.js, sobre la
// misma base de prueba. Las capturas quedan en salida/capturas (fuera de git).
// Uso: BASE=... OUT_DIR=... SQLITE_PATH=... node v_browser.js
require('../inventario/guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { open, wait } = require('../inventario/cdp');
const { login, BASE } = require('../inventario/client');
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));
const OUT = path.resolve(process.env.OUT_DIR || path.join(__dirname, 'salida'));
const CAP = path.join(OUT, 'capturas');

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const HOY = todayAR();
const N = '/api/novedades'; const P = '/api/proyeccion';

(async () => {
  const adm = await login('t_admin_general'); const dir = await login('t_directora_operaciones'); const ger = await login('t_gerente_operaciones');
  const sup = await login('t_supervisor'); const staff = await login('t_staff_operaciones');
  const gerM = await login('t_gerente_mantenimiento'); const proy = await login('t_proyeccionista');
  const meta = (await adm.get('/api/inventario/meta')).body;
  const AV = meta.complejos.find((c) => c.name === 'Alto Verde'); const R20 = meta.complejos.find((c) => c.name === 'Ruta 20');
  // Una "a decisión del gerente" nueva, para decidir desde la pantalla.
  const nd = await dir.post(N, { titulo: 'Horario de verano', cuerpo: 'Desde enero abrimos 30 minutos antes.', categoria: 'operaciones', publico: ['staff', 'supervisores'], sucursales: [AV.id, R20.id], staff_decide: true });
  // Una anomalía pendiente para el técnico.
  const pm = (await adm.get(P + '/meta')).body; const pAV = pm.complejos.find((c) => c.name === 'Alto Verde');
  const sala2 = pAV.salas.find((s) => s.numero === 2);
  const anP = await proy.post(P + '/anomalias', { sucursal_id: pAV.id, sala_id: sala2.id, fecha: HOY, que_paso: 'Parpadea la imagen al inicio.', persistente: true });

  const b = await open({ profileDir: path.join(OUT, 'perfil-chrome'), port: 9352 });
  const txt = async (sel) => String(await b.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).innerText || ''`)).replace(/\s+/g, ' ').trim();
  const cuenta = (sel) => b.eval(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const existe = (sel) => b.eval(`!!document.querySelector(${JSON.stringify(sel)})`);
  const visible = (sel) => b.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; const r = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0; })()`);
  const foto = (nombre, opts) => b.shot(path.join(CAP, nombre + '.png'), opts);
  const desborde = async () => { const m = await b.eval('({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth })'); return m.s > m.c ? `${m.s}/${m.c}` : ''; };
  const irNov = async (q = '') => { await b.go(`${BASE}/novedades.html${q}`); await b.waitFor('document.querySelector(".nv-card:not(.nv-card-skel)") || document.querySelector(".nv-vacio")'); await wait(500); };
  // Botones de 44 px o más (los visibles del muro).
  const chicos = () => b.eval(`[...document.querySelectorAll('#nvRoot button, #nvRoot summary, .nv-fab')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }).filter((e) => { const r = e.getBoundingClientRect(); return r.height < 40 || r.width < 40; }).map((e) => (e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height)).slice(0, 8)`);

  try {
    // -----------------------------------------------------------------
    titulo('Novedades en escritorio (1440 px): Admin');
    await b.viewport(1440, 900);
    await b.cookie(BASE, adm.cookie);
    await irNov();
    const nCards = await cuenta('.nv-card:not(.nv-card-skel)');
    check('el muro muestra las publicaciones en tarjetas', nCards >= 6, nCards);
    check('la fijada va primera, con el borde de marca y la etiqueta "Fijada"', await b.eval('document.querySelector(".nv-feed > .nv-card").classList.contains("fijada") && !!document.querySelector(".nv-feed > .nv-card .nv-fijada")'));
    const borde = await b.eval('getComputedStyle(document.querySelector(".nv-card.fijada")).backgroundImage');
    check('el borde de la fijada es un degradé azul → violeta', /linear-gradient/.test(borde) && /0, 102, 255|0,102,255/.test(borde.replace(/\s/g, '')), borde.slice(0, 120));
    check('tarjeta con foto de portada (o mosaico), avatar, chip de categoría y chips de público', (await existe('.nv-card .nv-mosaico, .nv-card .nv-cover')) && (await existe('.nv-card .nv-av')) && (await existe('.nv-card .nv-cat')) && (await existe('.nv-card .nv-aud .nv-chip')));
    check('"Leído por X de Y" en lo que publicó', /Leído por \d+ de \d+/.test(await txt('.nv-leidos')));
    check('columna derecha con saludo y categorías', (await visible('#nvRail .nv-hola')) && (await cuenta('#nvRail .nv-rcats button')) >= 3);
    check('botón "Publicar" arriba; el botón flotante no se ve en escritorio', (await visible('#nvPublicar')) && !(await visible('#nvFab')));
    check('sin desborde horizontal', !(await desborde()), await desborde());
    await foto('nv-1440-admin');

    titulo('Editor en panel lateral con vista previa en vivo');
    await b.click('#nvPublicar');
    await b.waitFor('document.querySelector(".nv-drawer-fondo.editor #edTit")');
    await wait(300);
    check('el editor abre en un panel lateral ancho, con formulario y vista previa lado a lado', (await visible('.nv-ed-form')) && (await visible('.nv-ed-prev')) && !(await visible('.nv-ed-tabs')));
    await b.setValue('#edTit', 'Capacitación de atención al cliente');
    await b.setValue('#edCuerpo', 'El **lunes** hay capacitación.\n- Traer uniforme\n- Llegar 10 minutos antes');
    await wait(300);
    check('la vista previa se actualiza mientras se escribe (título, negrita y lista)', /Capacitación de atención al cliente/.test(await txt('.nv-ed-prev .nv-titulo')) && (await cuenta('.nv-ed-prev .nv-body strong')) === 1 && (await cuenta('.nv-ed-prev .nv-body li')) === 2);
    await b.eval('(() => { const r = document.querySelector(\'input[name="edCat"][value="capacitacion"]\'); r.click(); })()');
    await b.eval('(() => { const c = document.querySelector(\'[data-pub="supervisores"]\'); if (!c.checked) c.click(); })()');
    await wait(200);
    check('la categoría elegida se ve en la vista previa', /Capacitación/.test(await txt('.nv-ed-prev .nv-cat')));
    await foto('nv-1440-editor', { full: false });
    await b.click('#edOk');
    await b.waitFor('!document.querySelector(".nv-drawer-fondo.editor")', 8000);
    await wait(600);
    check('al publicar, la nueva aparece en el muro', /Capacitación de atención al cliente/.test(await txt('.nv-feed')));

    titulo('Galería, Entendido, lectores');
    await b.click('.nv-card.fijada [data-foto]');
    await b.waitFor('document.querySelector(".nv-lb img")');
    check('la foto se abre en grande (galería con miniaturas)', (await visible('.nv-lb img')) && (await cuenta('.nv-lb-tiras button')) >= 2);
    await b.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))'); await wait(250);
    check('con la flecha pasa a la siguiente foto', await b.eval('document.querySelectorAll(".nv-lb-tiras button")[1].getAttribute("aria-current") === "true"'));
    await b.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))'); await wait(400);
    check('Esc la cierra', !(await existe('.nv-lb')));
    await b.click('.nv-card.fijada [data-lect]');
    await b.waitFor('document.querySelector(".nv-drawer .nv-lect")');
    check('"Leído por" abre la lista de lectores (leyeron / faltan)', (await cuenta('.nv-drawer .nv-lect li')) >= 1 && /de/.test(await txt('.nv-lect-res')));
    await b.eval('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))'); await wait(400);
    const errAdm = b.errors.splice(0).filter((e) => !/status of (400|403|404|409)/.test(e));
    check('sin errores de JavaScript (Admin)', errAdm.length === 0, errAdm);

    // -----------------------------------------------------------------
    titulo('Supervisor: comentar, Entendido y "Leída" al verla');
    await b.cookie(BASE, sup.cookie);
    const r0 = (await sup.get(`${N}/resumen`)).body.no_leidas;
    await b.go(`${BASE}/board.html`);
    await b.waitFor('document.querySelector("#nvUltimas .nvc-item") || document.querySelector("#nvUltimas[hidden]")', 8000); await wait(300);
    check('Inicio: tarjeta "Últimas novedades" con las 3 últimas y cuántas faltan leer', (await cuenta('#nvUltimas .nvc-item')) === 3 && /sin leer/.test(await txt('#nvUltimas .nvc-head')), await txt('#nvUltimas'));
    check('menú: globito de Novedades con las no leídas', (await txt('#novBadge')) === String(r0 > 9 ? '9+' : r0), [await txt('#novBadge'), r0]);
    await foto('inicio-board-supervisor', { full: false });
    await irNov();
    const idN = await b.eval('Number(document.querySelector(".nv-card.fijada").id.replace("nv", ""))');
    await b.click(`[data-com="${idN}"]`);
    await b.waitFor(`document.querySelector("#nvHilo${idN} .nv-compose textarea")`);
    check('el hilo se abre con los comentarios y la respuesta colgada', (await cuenta(`#nvHilo${idN} .nv-com`)) >= 2 && (await cuenta(`#nvHilo${idN} .nv-resps .nv-com`)) >= 1);
    await b.setValue(`#nvHilo${idN} > .nv-compose textarea`, 'Perfecto, lo comunico al equipo.');
    await b.click(`#nvHilo${idN} > .nv-compose .nv-send`);
    await wait(900);
    check('comentar desde la tarjeta', /lo comunico al equipo/.test(await txt(`#nvHilo${idN}`)));
    const entAntes = await b.eval(`document.querySelector('[data-ent="${idN}"]').getAttribute('aria-pressed')`);
    await b.click(`[data-ent="${idN}"]`); await wait(600);
    check('"👍 Entendido" cambia al tocarlo', (await b.eval(`document.querySelector('[data-ent="${idN}"]').getAttribute('aria-pressed')`)) !== entAntes);
    // Se lleva a la vista una que no leyó (las fijadas ya estaban leídas).
    const idNueva = await b.eval('(() => { const c = document.querySelector(".nv-card.nueva"); if (!c) return null; c.scrollIntoView({ block: "start" }); return Number(c.dataset.id); })()');
    await wait(2500);
    check('la tarjeta leída pierde la marca "Nueva"', idNueva && !(await existe(`#nv${idNueva}.nueva`)), idNueva);
    const r1 =(await sup.get(`${N}/resumen`)).body.no_leidas;
    check('lo que estuvo en pantalla un rato queda leído solo (baja el contador)', r1 < r0, [r0, r1]);
    check('el Supervisor no ve "Publicar"', !(await visible('#nvPublicar')) && !(await visible('#nvFab')));
    const errSup = b.errors.splice(0).filter((e) => !/status of (400|403|404|409)/.test(e));
    check('sin errores de JavaScript (Supervisor)', errSup.length === 0, errSup);

    // -----------------------------------------------------------------
    titulo('Gerente: Sí/No del Staff y pendientes');
    await b.cookie(BASE, ger.cookie);
    await irNov();
    check('la que falta decidir se ve marcada, con el filtro "Para decidir"', (await existe(`#nv${nd.body.id}.pendiente`)) && (await existe('#nvPend')));
    await b.click(`#nv${nd.body.id} .nv-dec.pend [data-dec] , #nv${nd.body.id} .nv-dec.pend button`);
    await wait(800);
    const dec = (await ger.get(`${N}/${nd.body.id}`)).body.item.decisiones;
    check('tocando Sí/No queda decidido para ese complejo', dec.some((d) => d.visible !== null), dec);
    await foto('nv-1440-gerente', { full: false });
    const errGer = b.errors.splice(0).filter((e) => !/status of (400|403|404|409)/.test(e));
    check('sin errores de JavaScript (Gerente)', errGer.length === 0, errGer);

    // -----------------------------------------------------------------
    titulo('Celular, tablet y escritorio: 360, 390, 768 y 1440 px');
    for (const [w, h, movil] of [[360, 760, true], [390, 844, true], [768, 1024, true], [1440, 900, false]]) {
      await b.viewport(w, h, movil);
      await b.cookie(BASE, adm.cookie);
      await irNov();
      const d = await desborde();
      check(`${w} px: sin desborde horizontal`, !d, d);
      if (w <= 720) {
        check(`${w} px: botón flotante "+ Publicar" (y no el del encabezado)`, (await visible('#nvFab')) && !(await visible('#nvPublicar')));
        check(`${w} px: filtros en una fila que se desliza`, await b.eval('getComputedStyle(document.querySelector(".nv-fila2")).overflowX === "auto"'));
      } else check(`${w} px: "Publicar" en el encabezado`, (await visible('#nvPublicar')) && !(await visible('#nvFab')));
      const ch = await chicos();
      check(`${w} px: botones de 40 px o más (objetivo 44)`, ch.length === 0, ch);
      await foto(`nv-${w}-admin`);
      if (w === 390) {
        await b.click('#nvFab');
        await b.waitFor('document.querySelector(".nv-drawer-fondo.editor #edTit")'); await wait(300);
        check('390 px: el editor ocupa la pantalla, con pestañas Escribir / Vista previa', (await visible('.nv-ed-tabs')) && (await visible('.nv-ed-form')) && !(await visible('.nv-ed-prev')));
        await b.setValue('#edTit', 'Prueba en el celular');
        await b.click('[data-et="prev"]'); await wait(250);
        check('390 px: "Vista previa" muestra la tarjeta como va a quedar', (await visible('.nv-ed-prev')) && !(await visible('.nv-ed-form')) && /Prueba en el celular/.test(await txt('.nv-ed-prev .nv-titulo')));
        check('390 px: editor sin desborde', !(await desborde()));
        await foto('nv-390-editor', { full: false });
        await b.click('.nv-drawer-fondo [data-cerrar]'); await wait(400);
        await b.cookie(BASE, staff.cookie);
        await irNov();
        check('390 px Staff: ve lo suyo, sin botón de publicar ni comentarios', (await cuenta('.nv-card')) >= 1 && !(await visible('#nvFab')) && !(await existe('[data-com]')));
        check('390 px Staff: sin desborde', !(await desborde()));
        await foto('nv-390-staff');
        await b.cookie(BASE, adm.cookie);
      }
    }
    const errVp = b.errors.splice(0).filter((e) => !/status of (400|403|404|409)/.test(e));
    check('sin errores de JavaScript en los cuatro anchos', errVp.length === 0, errVp);

    // -----------------------------------------------------------------
    titulo('Inicio de Mantenimiento: tarjeta de novedades');
    await b.viewport(390, 844, true);
    await b.cookie(BASE, gerM.cookie);
    await b.go(`${BASE}/mantenimiento.html`);
    await b.waitFor('document.querySelector("#nvUltimas .nvc-item") || document.querySelector("#nvUltimas[hidden]")', 8000); await wait(300);
    check('Gerente de Mantenimiento: "Últimas novedades" en su Inicio (390 px, sin desborde)', (await cuenta('#nvUltimas .nvc-item')) >= 1 && !(await desborde()));
    await foto('inicio-mantenimiento-390', { full: false });

    // -----------------------------------------------------------------
    titulo('Puntos 1 a 5 en pantalla');
    await b.viewport(1440, 900);
    await b.cookie(BASE, adm.cookie);
    await b.go(`${BASE}/proyeccion.html?vista=servidores&complejo=${pAV.id}`);
    check('Servidores: chips "También en" y "Solo en esta sala"', /También en:/.test(await txt('#pyRoot, main, body')) && /Solo en esta sala/.test(await b.eval('document.body.innerText')));
    await b.click('#svRep'); await wait(300);
    check('filtro "Está en 2 o más lugares"', (await b.eval('document.querySelector("#svRep").getAttribute("aria-pressed")')) === 'true' && !/Wicked2/i.test(await b.eval('document.body.innerText')));
    await b.click('[data-modo="pelicula"]'); await wait(300);
    check('pestaña "Por película": grilla de salas y TMS', (await existe('#svMx')) && (await cuenta('#svMx .sv-dot')) >= 3);
    await foto('servidores-por-pelicula', { full: false });
    await b.go(`${BASE}/proyeccion.html?vista=dcp&complejo=${pAV.id}`);
    check('Carga de DCP: sala "Borrado el …" en gris y chips de tres estados', (await existe('.dcp-dest.borrado')) && /Borrado el/.test(await txt('.dcp-dest.borrado')) && (await existe('.dcp-dest.pendiente')));
    check('Carga de DCP: "+ Otra sala"', await existe('.dcp-dest.mas'));
    await foto('dcp-estados', { full: false });
    await b.go(`${BASE}/inventario.html?vista=vencimientos&complejo=${AV.id}`);
    await wait(400);
    check('Vencimientos: 4 indicadores con "Próximo" y el botón "Días de aviso"', (await cuenta('.iv-venc-kpis .iv-vk')) === 4 && (await existe('.iv-vk.prox')) && (await existe('#vcDias')));
    await foto('vencimientos-proximo', { full: false });
    await b.go(`${BASE}/proyeccion.html?vista=anomalias&complejo=${pAV.id}`);
    check('Anomalías: panel "Pendientes para el técnico" y sin "Lista para el técnico"', /Pendientes para el técnico/.test(await b.eval('document.body.innerText')) && !/Lista para el técnico/.test(await b.eval('document.body.innerText')) && (await existe(`[data-res="${anP.body.id}"]`)));
    check('Anomalías: cada sala con su contador del mes y punto rojo si hay pendiente', (await existe('.an-punto')));
    await b.click(`[data-res="${anP.body.id}"]`);
    await b.waitFor('document.querySelector(".confirm-dialog [data-act=ok], .py-modal button.primary, .py-modal [data-ok]")', 5000).catch(() => {});
    await b.eval('(() => { const x = document.querySelector(".confirm-dialog [data-act=ok]") || document.querySelector(".py-modal [data-ok]") || document.querySelector(".py-modal button.primary"); if (x) x.click(); })()');
    await wait(1200);
    const pend = (await proy.get(`${P}/anomalias?sucursal_id=${pAV.id}`)).body.pendientes;
    check('"Resuelta por el técnico" desde el panel', !pend.some((a) => a.id === anP.body.id), pend.map((a) => a.id));
    await b.go(`${BASE}/proyeccion.html?vista=posters&complejo=${pAV.id}`);
    check('Pósters: selector Todos · Pósters · Banners con contadores', (await cuenta('.py-switch [data-tipo]')) === 3 && Number(await txt('[data-nt="todos"]')) >= 3);
    await b.click('.py-switch [data-tipo="banner"]'); await wait(500);
    check('elegir Banners filtra la lista', (await b.eval('document.querySelector(\'[data-tipo="banner"]\').getAttribute("aria-pressed")')) === 'true' && !/Prueba póster A/.test(await b.eval('document.body.innerText')) && /Prueba banner B/.test(await b.eval('document.body.innerText')));
    const err5 = b.errors.splice(0).filter((e) => !/status of (400|403|404|409)/.test(e));
    check('sin errores de JavaScript (puntos 1 a 5)', err5.length === 0, err5);
  } catch (e) {
    check('error inesperado en el navegador', false, String(e && e.stack || e));
  } finally {
    b.close();
  }
  console.log(`\nNavegador: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FALLA error inesperado: ' + (e.stack || e)); process.exit(1); });
