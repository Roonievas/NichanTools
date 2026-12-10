// Pruebas de la API de la Fase 3: Novedades (punto 6) y los cambios de
// Servidores, Carga de DCP, Vencimientos, Anomalías y Pósters (puntos 1 a 5).
// Contra un servidor de prueba con una base SQLite nueva (ver run.sh).
// Uso: BASE=http://localhost:PUERTO SQLITE_PATH=<base> node v_api.js
require('../inventario/guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { DatabaseSync } = require('node:sqlite');
const { login, BASE } = require('../inventario/client');
const { alta } = require('../inventario/productos');
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const U = require(path.join(REPO, 'public/js/proyeccion-util'));
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const HOY = todayAR();
const N = '/api/novedades'; const P = '/api/proyeccion'; const I = '/api/inventario';
// Una imagen PNG de 1×1 generada acá (no es una foto ni se guarda en disco).
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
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
const hoja = (x, n) => ((x.hojas.find((h) => h.name === n) || {}).rows) || [];
const base = () => new DatabaseSync(process.env.SQLITE_PATH, { readOnly: true });

(async () => {
  const adm = await login('t_admin_general'); const dir = await login('t_directora_operaciones');
  const ger = await login('t_gerente_operaciones'); const gerM = await login('t_gerente_mantenimiento'); const gerAG = await login('t_ger_ag');
  const sup = await login('t_supervisor'); const supR20 = await login('t_sup_r20');
  const staff = await login('t_staff_operaciones'); const staffR20 = await login('t_staff_r20');
  const inv = await login('t_staff_inventario'); const proy = await login('t_proyeccionista');
  const meta = (await adm.get(I + '/meta')).body;
  const suc = (n) => meta.complejos.find((c) => c.name === n);
  const AV = suc('Alto Verde'); const R20 = suc('Ruta 20'); const AG = suc('Alta Gracia');
  const pub = (u, d) => u.post(N, { titulo: 'Prueba', cuerpo: 'Texto', categoria: 'general', publico: ['gerentes'], sucursales: [AV.id], ...d });
  const ve = async (u, id) => (await u.get(`${N}/${id}`)).status === 200;
  const feed = async (u, q = '') => (await u.get(`${N}?vista=feed${q}`)).body;
  const notifs = async (u) => ((await u.get('/api/notifications')).body || []);

  // ===================================================================
  titulo('6. Novedades: quién publica');
  check('Supervisor y Staff no publican (403); sin sesión, 401',
    (await pub(sup, {})).status === 403 && (await pub(staff, {})).status === 403 && (await pub(proy, {})).status === 403 && (await fetch(BASE + N, { method: 'POST' })).status === 401);
  check('el Gerente publica solo para sus complejos: otro complejo 403, "todos" 403',
    (await pub(ger, { sucursales: [AG.id] })).status === 403 && (await pub(ger, { sucursales: 'todos' })).status === 403);
  check('el Gerente no puede dejar "a decisión del gerente" (403)', (await pub(ger, { publico: ['staff'], staff_decide: true })).status === 403);
  check('validaciones: sin título, sin público o sin complejo, 400',
    (await pub(adm, { titulo: ' ' })).status === 400 && (await pub(adm, { publico: [] })).status === 400 && (await pub(adm, { sucursales: [] })).status === 400);

  const n1 = await adm.post(N, { titulo: 'Promo 2x1 de martes', cuerpo: 'Desde el **martes** rige el 2x1.\n- En todas las salas\n- Con DNI', categoria: 'promos', publico: ['gerentes', 'supervisores'], sucursales: 'todos', fijada: true, fotos: [PNG, PNG] });
  const n2 = await ger.post(N, { titulo: 'Cambio de turnos en Alto Verde', cuerpo: 'Los turnos de la semana que viene cambian.', categoria: 'rrhh', publico: ['staff'], sucursales: [AV.id] });
  const n3 = await dir.post(N, { titulo: 'Nueva capacitación de caja', cuerpo: 'Capacitación obligatoria.', categoria: 'capacitacion', publico: ['staff'], sucursales: [AV.id, R20.id], staff_decide: true });
  const n4 = await adm.post(N, { titulo: 'Proyección: limpieza de lentes', cuerpo: 'Recordatorio para el equipo de proyección.', categoria: 'operaciones', publico: ['staff:proyeccionista'], sucursales: 'todos' });
  const n5 = await gerM.post(N, { titulo: 'Corte de luz programado', cuerpo: 'El jueves cortan la luz a las 8.', categoria: 'operaciones', publico: ['gerentes', 'supervisores', 'staff'], sucursales: [R20.id] });
  check('Admin, Directora, Gerente de Operaciones y Gerente de Mantenimiento publican', [n1, n2, n3, n4, n5].every((r) => r.status === 200), [n1, n2, n3, n4, n5].map((r) => r.status));
  check('al publicar dice a cuánta gente le llega', n1.body.alcance > 0 && n2.body.alcance >= 1, [n1.body.alcance, n2.body.alcance]);
  const muroAdm = await feed(adm);
  const it = (d, id) => d.items.find((x) => x.id === id);
  check('la fijada va arriba, con categoría, complejos ("todos") y fotos', muroAdm.items[0].id === n1.body.id && it(muroAdm, n1.body.id).fijada && it(muroAdm, n1.body.id).categoria_label === 'Vouchers y promos' && it(muroAdm, n1.body.id).todos_complejos === true && it(muroAdm, n1.body.id).fotos.length === 2, muroAdm.items.map((x) => x.id));

  // -------------------------------------------------------------------
  titulo('6. Novedades: quién ve qué');
  check('Supervisor ve lo dirigido a Supervisores (n1) y no lo que es solo para Staff (n2) ni lo de otro complejo (n5)',
    (await ve(sup, n1.body.id)) && !(await ve(sup, n2.body.id)) && !(await ve(sup, n5.body.id)));
  check('Supervisor de Ruta 20 ve el corte de luz de Ruta 20 (n5)', await ve(supR20, n5.body.id));
  check('Staff de Alto Verde ve lo de Staff de su complejo (n2) y no lo de Supervisores (n1)', (await ve(staff, n2.body.id)) && !(await ve(staff, n1.body.id)));
  check('Staff de Ruta 20 no ve lo de Alto Verde (n2)', !(await ve(staffR20, n2.body.id)));
  check('Gerente ve todo lo de sus complejos (n1, n2, n3, n5) y no lo de otro complejo; el Gerente de Alta Gracia no ve n2',
    (await ve(ger, n1.body.id)) && (await ve(ger, n3.body.id)) && (await ve(ger, n5.body.id)) && !(await ve(gerAG, n2.body.id)) && (await ve(gerAG, n1.body.id)));
  check('por rol: el Proyeccionista ve n4; Staff de Operaciones no', (await ve(proy, n4.body.id)) && !(await ve(staff, n4.body.id)));
  const mStaff = await feed(staff);
  check('el Staff no ve comentarios (sin contador ni hilo) ni el botón de publicar', it(mStaff, n2.body.id).comentarios === null && !(await staff.get(`${N}/${n2.body.id}`)).body.item.hilo && mStaff.puede.publicar === false && mStaff.puede.comentar === false);
  const mAdm = await feed(adm); const mGer = await feed(ger); const mSup = await feed(sup);
  check('permisos en la respuesta: Admin publica para todos y modera; Gerente publica y decide; Supervisor solo comenta',
    mAdm.puede.publicar && mAdm.puede.global && mAdm.puede.moderar && mGer.puede.publicar && !mGer.puede.global && mGer.puede.decidir && !mSup.puede.publicar && mSup.puede.comentar, [mAdm.puede, mGer.puede, mSup.puede]);

  // -------------------------------------------------------------------
  titulo('6. Novedades: Staff "a decisión del gerente"');
  check('antes de decidir, el Staff no la ve', !(await ve(staff, n3.body.id)) && !(await ve(staffR20, n3.body.id)));
  const pend0 = (await ger.get(`${N}/resumen`)).body.pendientes_decision;
  const dGer = it(await feed(ger), n3.body.id);
  check('el Gerente ve el Sí/No de cada complejo suyo, pendiente, y el contador de "para decidir"', pend0 === 1 && dGer.decisiones.length === 2 && dGer.decisiones.every((d) => d.visible === null), [pend0, dGer.decisiones]);
  check('a los gerentes les llega el aviso de decidir', (await notifs(ger)).some((x) => x.category === 'novedades' && /Decidí si el Staff ve/.test(x.title)));
  check('el Gerente de otro complejo no decide por Alto Verde (404 porque no la ve; 403 en el suyo que no está)', [403, 404].includes((await put(gerAG, `${N}/${n3.body.id}/staff/${AV.id}`, { visible: true })).status));
  check('Supervisor y Staff no deciden (403)', (await put(sup, `${N}/${n3.body.id}/staff/${AV.id}`, { visible: true })).status === 403 && (await put(staff, `${N}/${n3.body.id}/staff/${AV.id}`, { visible: true })).status === 403);
  check('una novedad que no es "a decisión" no acepta decisión (409)', (await put(ger, `${N}/${n2.body.id}/staff/${AV.id}`, { visible: true })).status === 409);
  const d1 = await put(ger, `${N}/${n3.body.id}/staff/${AV.id}`, { visible: true });
  const d2 = await put(ger, `${N}/${n3.body.id}/staff/${R20.id}`, { visible: false });
  check('Sí en Alto Verde y No en Ruta 20: la ve el Staff de Alto Verde y no el de Ruta 20', d1.status === 200 && d2.status === 200 && (await ve(staff, n3.body.id)) && !(await ve(staffR20, n3.body.id)));
  check('al decir que sí, al Staff le llega la notificación', (await notifs(staff)).some((x) => x.category === 'novedades' && /Nueva capacitación de caja/.test(x.title)));
  check('ya no queda nada para decidir', (await ger.get(`${N}/resumen`)).body.pendientes_decision === 0);

  // -------------------------------------------------------------------
  titulo('6. Novedades: leídas, Entendido y lectores');
  const r0 = (await sup.get(`${N}/resumen?n=3`)).body;
  check('resumen del Supervisor: sin leer y las últimas (para el menú y el Inicio)', r0.no_leidas >= 1 && r0.ultimas.length >= 1 && r0.ultimas[0].id === n1.body.id && r0.ultimas[0].leida === false && r0.ultimas[0].foto != null, r0);
  check('al Supervisor le llegó la notificación de la novedad', (await notifs(sup)).some((x) => x.category === 'novedades' && /Promo 2x1/.test(x.title)));
  const lei = await sup.post(`${N}/leidas`, { ids: [n1.body.id, n2.body.id] });
  check('marcar leídas: solo cuenta las que puede ver (n2 no)', lei.body.marcadas === 1, lei.body);
  check('…y el contador baja', (await sup.get(`${N}/resumen`)).body.no_leidas === r0.no_leidas - 1);
  check('"👍 Entendido" se marca', (await sup.post(`${N}/${n1.body.id}/entendido`, { si: true })).body.entendida === true && it(await feed(sup), n1.body.id).entendida === true);
  await supR20.post(`${N}/${n1.body.id}/entendido`, { si: true });
  const st = it(await feed(adm), n1.body.id).stats;
  check('"Leído por X de Y": el autor ve alcance, leídos y entendidos', st && st.leidos === 2 && st.entendidos === 2 && st.alcance >= 4, st);
  const lec = await adm.get(`${N}/${n1.body.id}/lectores`);
  check('lista de lectores: quién leyó y quién no', lec.status === 200 && lec.body.personas.some((p) => p.id === sup.user.id && p.leido_en && p.entendido_en) && lec.body.personas.some((p) => !p.leido_en), lec.body.leidos);
  const lecG = await ger.get(`${N}/${n1.body.id}/lectores`);
  check('el Gerente ve los lectores, pero solo la gente de sus complejos', lecG.status === 200 && !lecG.body.personas.some((p) => p.id === gerAG.user.id) && lecG.body.personas.some((p) => p.id === sup.user.id));
  check('el Supervisor no ve la lista de lectores (403)', (await sup.get(`${N}/${n1.body.id}/lectores`)).status === 403);
  check('el Supervisor no ve las estadísticas', !it(await feed(sup), n1.body.id).stats);

  // -------------------------------------------------------------------
  titulo('6. Novedades: comentarios');
  const c1 = await sup.post(`${N}/${n1.body.id}/comentarios`, { texto: '¿Vale también los feriados?' });
  const c2 = await ger.post(`${N}/${n1.body.id}/comentarios`, { texto: 'Sí, también feriados.', parent_id: c1.body.id });
  const c3 = await sup.post(`${N}/${n1.body.id}/comentarios`, { texto: 'Gracias!', parent_id: c2.body.id });
  check('Supervisor comenta y contesta; Gerente contesta', c1.status === 200 && c2.status === 200 && c3.status === 200);
  check('Staff no comenta (403)', (await staff.post(`${N}/${n2.body.id}/comentarios`, { texto: 'hola' })).status === 403);
  let hilo = (await adm.get(`${N}/${n1.body.id}`)).body.item.hilo;
  check('hilo de un nivel: la respuesta a una respuesta cuelga del comentario original', hilo.find((c) => c.id === c2.body.id).parent_id === c1.body.id && hilo.find((c) => c.id === c3.body.id).parent_id === c1.body.id, hilo.map((c) => [c.id, c.parent_id]));
  check('avisos: al autor de la novedad y a quien le contestan', (await notifs(adm)).some((x) => /comentó: Promo 2x1/.test(x.title)) && (await notifs(sup)).some((x) => /comentó: Promo 2x1/.test(x.title)));
  check('el autor edita su comentario; otro no (403)', (await sup.patch(`${N}/comentarios/${c1.body.id}`, { texto: '¿Vale los feriados también?' })).status === 200 && (await ger.patch(`${N}/comentarios/${c1.body.id}`, { texto: 'x' })).status === 403);
  check('borrar: otro usuario no (403); Admin modera y borra', (await ger.del(`${N}/comentarios/${c3.body.id}`)).status === 403 && (await adm.del(`${N}/comentarios/${c3.body.id}`)).status === 200);
  hilo = (await adm.get(`${N}/${n1.body.id}`)).body.item.hilo;
  check('el comentario borrado queda marcado (sin texto) y el editado dice "editado"', hilo.find((c) => c.id === c3.body.id).borrado === true && hilo.find((c) => c.id === c3.body.id).texto === null && hilo.find((c) => c.id === c1.body.id).editado === true);
  check('contador de comentarios (sin los borrados)', it(await feed(adm), n1.body.id).comentarios === 2);

  // -------------------------------------------------------------------
  titulo('6. Novedades: editar, borrar, vencimiento y fotos');
  check('el Gerente no edita ni borra lo de Admin (403)', (await ger.patch(`${N}/${n1.body.id}`, { titulo: 'x', publico: ['gerentes'] })).status === 403 && (await ger.del(`${N}/${n1.body.id}`)).status === 403);
  const fotos1 = it(await feed(adm), n1.body.id).fotos;
  const ed = await adm.patch(`${N}/${n1.body.id}`, { titulo: 'Promo 2x1 de martes y miércoles', cuerpo: 'Ahora también miércoles.', categoria: 'promos', publico: ['gerentes', 'supervisores'], sucursales: 'todos', fijada: true, fotos_mantener: [fotos1[0]], fotos: [PNG] });
  const e1 = it(await feed(adm), n1.body.id);
  check('el autor edita: título y fotos (quita una, suma otra)', ed.status === 200 && e1.titulo === 'Promo 2x1 de martes y miércoles' && e1.fotos.length === 2 && e1.fotos[0] === fotos1[0] && !e1.fotos.includes(fotos1[1]), e1.fotos);
  check('Admin modera: edita lo que publicó un Gerente', (await adm.patch(`${N}/${n2.body.id}`, { titulo: 'Cambio de turnos (actualizado)', cuerpo: 'x', categoria: 'rrhh', publico: ['staff'] })).status === 200);
  const foto = await fetch(BASE + `${N}/fotos/${e1.fotos[0]}`, { headers: { Cookie: sup.cookie } });
  check('las fotos se sirven como imagen a quien ve la novedad', foto.status === 200 && /image\/png/.test(foto.headers.get('content-type') || ''));
  check('…y no a quien no la ve (404)', (await fetch(BASE + `${N}/fotos/${e1.fotos[0]}`, { headers: { Cookie: staff.cookie } })).status === 404);
  check('máximo 8 fotos; un archivo que no es imagen, 400', (await pub(adm, { fotos: Array(9).fill(PNG) })).status === 400 && (await pub(adm, { fotos: ['data:image/png;base64,AAAA'] })).status === 400);
  const ayer = U.sumarDias(HOY, -1);
  const n6 = await adm.post(N, { titulo: 'Promo vencida', cuerpo: 'Ya pasó.', categoria: 'promos', publico: ['supervisores'], sucursales: [AV.id], vence: ayer });
  check('con vencimiento pasado va al Archivo y no al muro', !(await feed(sup)).items.some((x) => x.id === n6.body.id) && (await sup.get(`${N}?vista=archivo`)).body.items.some((x) => x.id === n6.body.id));
  const n7 = await ger.post(N, { titulo: 'Para borrar', cuerpo: 'x', publico: ['supervisores'], sucursales: [AV.id] });
  check('el autor la borra y deja de verse', (await ger.del(`${N}/${n7.body.id}`)).status === 200 && !(await ve(sup, n7.body.id)) && !(await ve(adm, n7.body.id)));
  const fila = base().prepare('SELECT borrada_en, borrada_por FROM novedades WHERE id = ?').get(n7.body.id);
  check('borrar no borra la fila: queda marcada con fecha y quién', !!(fila && fila.borrada_en && Number(fila.borrada_por) === ger.user.id), fila);

  // -------------------------------------------------------------------
  titulo('6. Novedades: buscar y filtrar');
  check('por categoría', (await feed(adm, '&categoria=rrhh')).items.every((x) => x.categoria === 'rrhh') && (await feed(adm, '&categoria=rrhh')).items.length === 1);
  check('por complejo', (await feed(adm, `&sucursal_id=${R20.id}`)).items.every((x) => x.complejos.some((c) => c.id === R20.id)) && !(await feed(adm, `&sucursal_id=${R20.id}`)).items.some((x) => x.id === n2.body.id));
  check('buscador sin acentos ni mayúsculas (título y texto)', (await feed(adm, '&q=CAPACITACION')).items.some((x) => x.id === n3.body.id) && (await feed(adm, '&q=miercoles')).items.some((x) => x.id === n1.body.id) && (await feed(adm, '&q=zzzz')).items.length === 0);
  const nl = await feed(staff, '&no_leidas=1');
  check('"No leídas"', nl.items.length === nl.no_leidas && nl.items.every((x) => !x.leida));
  check('contador por categoría', mAdm.por_categoria && mAdm.por_categoria.promos >= 1, mAdm.por_categoria);
  check('"Para decidir" (filtro del Gerente)', (await feed(ger, '&pendientes=1')).items.length === 0);

  // -------------------------------------------------------------------
  titulo('6. Novedades: reporte');
  const rep = await adm.get('/api/reports/data?module=novedades');
  const hN = rep.body && rep.body.sheets && rep.body.sheets.find((s) => s.name === 'Novedades');
  check('Reportes → Novedades: una fila por publicación con lecturas', rep.status === 200 && hN && hN.rows.length >= 5 && hN.header.some((h) => /Le[ií]d/.test(h)), rep.body && rep.body.sheets && rep.body.sheets.map((s) => s.name));
  check('…con hoja "Por categoría"', rep.body.sheets.some((s) => s.name === 'Por categoría'));
  const repG = await ger.get('/api/reports/data?module=novedades');
  check('el Gerente solo ve lo de sus complejos (no lo que es solo de Alta Gracia)', repG.status === 200 && !repG.body.sheets[0].rows.some((r) => r.includes('Para borrar')));
  check('Supervisor y Staff no tienen el reporte (403)', (await sup.get('/api/reports/data?module=novedades')).status === 403 && (await staff.get('/api/reports/data?module=novedades')).status === 403);
  const x = await bajar(adm, '/api/reports/export?module=novedades&categoria=promos');
  check('se exporta a Excel y filtra por categoría', x.status === 200 && /spreadsheet/.test(x.tipo) && hoja(x, 'Novedades').length >= 2 && hoja(x, 'Novedades').slice(1).every((r) => r.includes('Vouchers y promos')), hoja(x, 'Novedades').length);

  // ===================================================================
  titulo('1. Servidores: "También en"');
  const pm = (await adm.get(P + '/meta')).body;
  const pAV = pm.complejos.find((c) => c.name === 'Alto Verde');
  const sala = (n) => pAV.salas.find((s) => s.numero === n);
  const servs = async () => (await adm.get(`${P}/servidores?sucursal_id=${pAV.id}`)).body.servidores;
  let sv = await servs();
  const S = (n) => sv.find((s) => (n === 'tms' ? s.tipo === 'tms' : s.sala_numero === n));
  const cargarEn = (s, dcps) => proy.post(`${P}/servidores/${s.id}/contenidos`, { items: dcps.map((d) => ({ dcp: d })) });
  const A = 'Zootopia2_FTR-2_F_ES-XX_AR_51_2K_DI_20261120_DEL_IOP_OV';
  const A2 = 'Zootopia2_FTR-3_F_EN-XX_AR_51_4K_DI_20261121_DEL_IOP_OV';
  const SOLO = 'Wicked2_FTR_S_ES-XX_AR_51_2K_20261101';
  await cargarEn(S(2), [A, SOLO]); await cargarEn(S(4), [A]); await cargarEn(S('tms'), [A2]);
  sv = await servs();
  const cont = (n, d) => S(n).contenidos.find((c) => c.dcp === U.normDcp(d) || c.dcp === d);
  const tA = cont(2, A).tambien;
  check('mismo DCP en Sala 4 y otra versión del título en el TMS: "También en: Sala 4 · TMS" (TMS al final)', tA.length === 2 && tA[0].nombre === 'Sala 4' && tA[0].exacto === true && tA[1].tipo === 'tms' && tA[1].exacto === false, tA);
  check('lo que está solo en esa sala no tiene "También en"', cont(2, SOLO).tambien.length === 0);
  await adm.post(`${P}/servidores/autorizar`, { ids: [cont(4, A).id] });
  await proy.post(`${P}/contenidos/${cont(4, A).id}/borrado`, {});
  sv = await servs();
  check('lo borrado no cuenta: después de borrarlo de Sala 4 solo queda el TMS', cont(2, A).tambien.length === 1 && cont(2, A).tambien[0].tipo === 'tms', cont(2, A).tambien);

  // -------------------------------------------------------------------
  titulo('2. Carga de DCP ↔ Servidores');
  const D = P + '/dcp';
  const DCPX = 'Avatar3_FTR-1_S_ES-XX_AR_51_2K_20261201';
  const enSala = async (n) => ((await servs()).find((x) => x.sala_numero === n) || { contenidos: [] }).contenidos.filter((c) => c.dcp === U.normDcp(DCPX));
  const lista = async () => (await proy.get(`${D}?sucursal_id=${pAV.id}`)).body;
  const ing = await proy.post(D, { sucursal_id: pAV.id, dcp: DCPX, se_carga: true, cargas: [{ clave: `s${sala(1).id}`, cargado_en: HOY }, { clave: `s${sala(3).id}` }] });
  check('al guardar un ingreso con una sala cargada, se suma solo al servidor de esa sala (sin preguntar)', ing.status === 200 && (await enSala(1)).length === 1 && (await enSala(3)).length === 0, ing.body);
  const sumNota = (await enSala(1))[0];
  check('queda con la nota "Desde Carga de DCP"', sumNota && sumNota.nota === 'Desde Carga de DCP', sumNota);
  const tilde = (id, clave, b) => put(proy, `${D}/${id}/cargas/${clave}`, b);
  const t1 = await tilde(ing.body.id, `s${sala(1).id}`, { cargado: true });
  check('volver a tildar no lo duplica', t1.body.sumado === false && (await enSala(1)).length === 1);
  const t2 = await tilde(ing.body.id, `s${sala(5).id}`, { cargado: true, fecha: U.sumarDias(HOY, -2) });
  const it5 = (await lista()).items.find((x) => x.id === ing.body.id).cargas.find((c) => c.clave === `s${sala(5).id}`);
  check('se suma otra sala después, con su propia fecha', t2.status === 200 && t2.body.sumado === true && it5 && it5.cargado_en === U.sumarDias(HOY, -2) && (await enSala(5)).length === 1, it5);
  const t3 = await tilde(ing.body.id, `s${sala(5).id}`, { cargado: false });
  check('destildar una sala que vino de Carga de DCP y está intacta la saca del servidor', t3.body.quitado === true && !t3.body.aviso && (await enSala(5)).length === 0, t3.body);
  await proy.patch(`${P}/contenidos/${(await enSala(1))[0].id}`, { tamano_gb: 250 });
  const t4 = await tilde(ing.body.id, `s${sala(1).id}`, { cargado: false });
  check('si en Servidores ya lo tocaron (editado), destildar no lo saca y avisa', t4.body.quitado === false && /Servidores|servidor/.test(t4.body.aviso || '') && (await enSala(1)).length === 1, t4.body);
  const t5 = await tilde(ing.body.id, `s${sala(3).id}`, { cargado: true });
  const c3s = (await enSala(3))[0];
  await adm.post(`${P}/servidores/autorizar`, { ids: [c3s.id] });
  const t6 = await tilde(ing.body.id, `s${sala(3).id}`, { cargado: false });
  check('si ya está autorizado para borrar, tampoco se saca: avisa', t5.body.sumado === true && t6.body.quitado === false && !!t6.body.aviso && (await enSala(3)).length === 1, t6.body);
  await tilde(ing.body.id, `s${sala(3).id}`, { cargado: true });
  await proy.post(`${P}/contenidos/${c3s.id}/borrado`, {});
  const cs = (await lista()).items.find((x) => x.id === ing.body.id).cargas;
  const k3 = cs.find((c) => c.clave === `s${sala(3).id}`); const k1 = cs.find((c) => c.clave === `s${sala(1).id}`);
  check('una sala borrada en Servidores aparece "borrado" con la fecha', k3.estado_carga === 'borrado' && k3.borrado_en === HOY, k3);
  check('tres estados: cargado / pendiente / borrado', k1.estado_carga === 'pendiente' && cs.some((c) => c.estado_carga === 'cargado' || c.estado_carga === 'pendiente') && ['cargado', 'pendiente', 'borrado'].includes(k3.estado_carga), cs.map((c) => [c.nombre, c.estado_carga]));

  // ===================================================================
  titulo('3. Vencimientos: nivel "Próximo" y días configurables');
  const cfg0 = (await inv.get(`${I}/config/vencimientos`)).body;
  check('días de fábrica 60 / 30 / 15', cfg0.dias.proximo === 60 && cfg0.dias.atencion === 30 && cfg0.dias.critico === 15, cfg0);
  check('Staff y Supervisor no cambian los días (403)', (await put(inv, `${I}/config/vencimientos`, { proximo: 90, atencion: 30, critico: 15 })).status === 403 && (await put(sup, `${I}/config/vencimientos`, { proximo: 90, atencion: 30, critico: 15 })).status === 403);
  check('validaciones: fuera de orden o fuera de rango, 400', (await put(ger, `${I}/config/vencimientos`, { proximo: 20, atencion: 30, critico: 15 })).status === 400 && (await put(ger, `${I}/config/vencimientos`, { proximo: 900, atencion: 30, critico: 15 })).status === 400);
  const prod = await alta(adm, adm, { nombre: 'Gomitas prueba próximo' });
  const lote = await adm.post(`${I}/lotes`, { sucursal_id: AV.id, producto_id: prod.body.id, fecha_venc: U.sumarDias(HOY, 45), cantidad: 10, lote: 'P45' });
  const lote2 = await adm.post(`${I}/lotes`, { sucursal_id: AV.id, producto_id: prod.body.id, fecha_venc: U.sumarDias(HOY, 35), cantidad: 5, lote: 'P35' });
  let lv = (await inv.get(`${I}/lotes?sucursal_id=${AV.id}`)).body;
  const lt = (id) => lv.lotes.find((l) => l.id === id);
  check('a 45 y 35 días: nivel Próximo (31–60), con KPI propio', lote.status === 200 && lt(lote.body.id).estado === 'proximo' && lt(lote2.body.id).estado === 'proximo' && lv.kpis.proximos === 2, [lt(lote.body.id), lv.kpis]);
  const avisosProx = async () => (await notifs(inv)).filter((x) => /entran? en los próximos 60 días/.test(x.title));
  await inv.get(`${I}/inicio?sucursal_id=${AV.id}`); await inv.get(`${I}/inicio?sucursal_id=${AV.id}`);
  const ap = await avisosProx();
  check('aviso único por lote al entrar en los 60 días (dos visitas al Inicio = una notificación)', ap.length === 1 && /2 lotes/.test(ap[0].title), ap.map((a) => a.title));
  const cfgG = await put(ger, `${I}/config/vencimientos`, { proximo: 90, atencion: 40, critico: 20 });
  lv = (await inv.get(`${I}/lotes?sucursal_id=${AV.id}`)).body;
  check('el Gerente cambia los días (90/40/20): el de 35 días pasa a Atención y el de 45 sigue Próximo', cfgG.status === 200 && lt(lote2.body.id).estado === 'atencion' && lt(lote.body.id).estado === 'proximo' && lv.dias.proximo === 90, [lt(lote2.body.id).estado, lt(lote.body.id).estado]);
  await inv.get(`${I}/inicio?sucursal_id=${AV.id}`);
  check('el lote que ya avisó no vuelve a avisar', (await notifs(inv)).filter((x) => /próximos \d+ días/.test(x.title)).length === 1);
  await put(adm, `${I}/config/vencimientos`, { proximo: 60, atencion: 30, critico: 15 });
  const rv = await bajar(inv, `/api/reports/export?module=inv_vencimientos&sucursal_id=${AV.id}`);
  const pe = hoja(rv, 'Por estado');
  check('el reporte de Vencimientos incluye "Próximo" (hoja Por estado)', rv.status === 200 && pe.some((r) => /Próximo/.test(String(r[0])) && Number(r[1]) === 2), pe);

  // ===================================================================
  titulo('4. Anomalías: contador del mes y pendientes para el técnico');
  const an1 = await proy.post(`${P}/anomalias`, { sucursal_id: pAV.id, sala_id: sala(6).id, fecha: HOY, que_paso: 'Se apaga la lámpara.', persistente: true });
  await proy.post(`${P}/anomalias`, { sucursal_id: pAV.id, sala_id: sala(6).id, fecha: HOY, que_paso: 'Sin sonido 5 minutos.' });
  let an = (await proy.get(`${P}/anomalias?sucursal_id=${pAV.id}`)).body;
  const s6 = an.salas.find((s) => s.numero === 6);
  check('cada sala trae lo de este mes y las pendientes para el técnico', an.mes === HOY.slice(0, 7) && s6.este_mes === 2 && s6.abiertas === 1 && an.pendientes.some((p) => p.id === an1.body.id), s6);
  const res = await proy.patch(`${P}/anomalias/${an1.body.id}`, { estado: 'resuelta' });
  an = (await proy.get(`${P}/anomalias?sucursal_id=${pAV.id}`)).body;
  check('"Resuelta por el técnico" sin comentario (ya no es obligatorio) y sale de pendientes', res.status === 200 && !an.pendientes.some((p) => p.id === an1.body.id) && an.salas.find((s) => s.numero === 6).abiertas === 0, res.body);

  // ===================================================================
  titulo('5. Pósters: Todos · Pósters · Banners');
  await proy.post(`${P}/posters`, { sucursal_id: pAV.id, pelicula: 'Prueba póster A', tipo: 'poster', fecha_estreno: U.sumarDias(HOY, 10) });
  await proy.post(`${P}/posters`, { sucursal_id: pAV.id, pelicula: 'Prueba banner B', tipo: 'banner', fecha_estreno: U.sumarDias(HOY, 12) });
  await proy.post(`${P}/posters`, { sucursal_id: pAV.id, pelicula: 'Prueba póster C', tipo: 'poster', fecha_estreno: U.sumarDias(HOY, 14) });
  const pt = (await proy.get(`${P}/posters?sucursal_id=${pAV.id}&etapa=proximos`)).body;
  const pb = (await proy.get(`${P}/posters?sucursal_id=${pAV.id}&etapa=proximos&tipo=banner`)).body;
  check('contadores por tipo (Todos 3, Pósters 2, Banners 1)', pt.tipos.todos === 3 && pt.tipos.poster === 2 && pt.tipos.banner === 1, pt.tipos);
  check('filtrar Banners deja solo banners y no cambia los contadores', pb.items.length === 1 && pb.items[0].tipo === 'banner' && pb.tipos.todos === 3, pb.tipos);
  const rp = await bajar(proy, `/api/reports/export?module=proy_posters&sucursal_id=${pAV.id}&tipo=banner`);
  const rpt = hoja(rp, 'Por tipo');
  check('el reporte filtra por tipo y trae la hoja "Por tipo"', rp.status === 200 && rpt.length >= 2, rp.hojas.map((h) => h.name));

  console.log(`\nAPI: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FALLA error inesperado: ' + (e.stack || e)); process.exit(1); });
