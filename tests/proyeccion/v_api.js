// Pruebas de la API de Proyección contra un servidor de prueba (base SQLite
// nueva, preparada con setup-db.js). Uso: BASE=http://localhost:PUERTO node v_api.js
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { login, BASE } = require('./client');
const { buildXlsxBuffer } = require(path.join(REPO, 'src/xlsx-writer'));
const U = require(path.join(REPO, 'public/js/proyeccion-util'));
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const HOY = todayAR();
const dia = (n) => U.sumarDias(HOY, n);
const P = '/api/proyeccion';
const xlsx = (rows) => buildXlsxBuffer([{ name: 'Hoja1', rows }]).toString('base64');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

(async () => {
  const adm = await login('t_admin_general'); const dir = await login('t_directora_operaciones');
  const ger = await login('t_gerente_operaciones'); const sup = await login('t_supervisor');
  const proy = await login('t_proyeccionista'); const staff = await login('t_staff_operaciones');
  const proyAG = await login('t_proy_ag'); const gmant = await login('t_gerente_mantenimiento');
  const meta = (await adm.get(P + '/meta')).body;
  const suc = (n) => meta.complejos.find((c) => c.name === n);
  const AV = suc('Alto Verde'); const R20 = suc('Ruta 20'); const AG = suc('Alta Gracia');
  const notifs = async (u) => ((await u.get('/api/notifications')).body || []).filter((n) => n.category === 'proyeccion');

  // -------------------------------------------------------------------
  titulo('1. Rol Proyeccionista y permisos');
  check('meta (Admin): 5 complejos, puede todo y ve todos', meta.complejos.length === 5 && meta.puede.global && meta.puede.autorizar && meta.puede.config);
  const mProy = (await proy.get(P + '/meta')).body;
  check('meta (Proyeccionista): solo Alto Verde; carga pero no autoriza ni configura', mProy.complejos.length === 1 && mProy.complejos[0].name === 'Alto Verde' && mProy.puede.editar && !mProy.puede.autorizar && !mProy.puede.config && !mProy.puede.global);
  const mGer = (await ger.get(P + '/meta')).body;
  check('meta (Gerente): sus 2 sucursales; autoriza y configura', mGer.complejos.length === 2 && mGer.puede.autorizar && mGer.puede.config && !mGer.puede.global);
  const mSup = (await sup.get(P + '/meta')).body;
  check('meta (Supervisor): Alto Verde; carga y no autoriza', mSup.complejos.length === 1 && mSup.puede.editar && !mSup.puede.autorizar);
  check('meta (Directora): igual que Admin', (await dir.get(P + '/meta')).body.puede.global === true);
  const rutas = ['/meta', `/inicio?sucursal_id=${AV.id}`, `/equipos?sucursal_id=${AV.id}`, `/trailers?sucursal_id=${AV.id}`, `/publicidades?sucursal_id=${AV.id}`, `/discos?sucursal_id=${AV.id}`, `/servidores?sucursal_id=${AV.id}`, `/lamparas?sucursal_id=${AV.id}`, `/limpiezas?sucursal_id=${AV.id}`];
  const st = []; for (const r of rutas) st.push((await staff.get(P + r)).status);
  check('Staff de Operaciones: 403 en las 9 consultas de Proyección', st.every((s) => s === 403), st.join(','));
  const st2 = []; for (const r of rutas) st2.push((await gmant.get(P + r)).status);
  check('Gerente de Mantenimiento: 403 en todas', st2.every((s) => s === 403), st2.join(','));
  check('sin sesión: 401', (await fetch(BASE + P + '/meta')).status === 401);
  const st3 = []; for (const r of rutas.slice(1)) st3.push((await proy.get(P + r.replace(`=${AV.id}`, `=${AG.id}`))).status);
  check('Proyeccionista de Alto Verde: 403 al pedir Alta Gracia en las 8 consultas', st3.every((s) => s === 403), st3.join(','));
  check('Gerente: 403 al pedir "todos los complejos"; Admin y Directora, 200', (await ger.get(P + '/inicio?sucursal_id=all')).status === 403 && (await adm.get(P + '/inicio?sucursal_id=all')).status === 200 && (await dir.get(P + '/trailers?sucursal_id=all')).status === 200);
  check('complejo inexistente: 404; sin complejo: 400', (await adm.get(P + '/equipos?sucursal_id=99999')).status === 404 && (await adm.get(P + '/equipos')).status === 400);
  // Alta de usuarios con el rol nuevo
  const areas = (await adm.get('/api/areas')).body.filter((a) => !a.is_system);
  const nuevo = (username, sucIds) => ({ username, first_name: 'Paula', last_name: 'Proy ' + username, birth_date: '1995-03-10', password: 'PruebaSegura2026', role: 'proyeccionista', area_ids: areas.map((a) => a.id), sucursal_ids: sucIds });
  const u1 = await adm.post('/api/users', nuevo('p_nuevo_admin', [AV.id]));
  check('Admin crea un usuario Proyeccionista', u1.status === 200, u1.body);
  const u2 = await ger.post('/api/users', nuevo('p_nuevo_ger', [AV.id]));
  check('Gerente crea un Proyeccionista en su sucursal', u2.status === 200, u2.body);
  const u3 = await ger.post('/api/users', nuevo('p_nuevo_ger_ag', [AG.id]));
  check('Gerente NO puede crearlo en una sucursal ajena (403)', u3.status === 403, u3.body);
  const pNuevo = await login('p_nuevo_admin');
  check('el Proyeccionista nuevo entra a Proyección', (await pNuevo.get(P + '/meta')).status === 200);
  const tarea = await sup.post('/api/tasks', { area_id: areas[0].id, sucursal_id: AV.id, title: 'Revisar foco sala 3', assignee_ids: [proy.user.id] });
  const mias = (await proy.get('/api/tasks?assigned_to_me=1')).body;
  check('el Supervisor le asigna una tarea al Proyeccionista y él la ve', tarea.status === 200 && Array.isArray(mias) && mias.some((t) => t.id === tarea.body.id), tarea.body);
  const rk = await adm.get(`/api/ranking?sucursal_id=${AV.id}`);
  check('el Proyeccionista aparece en el ranking de staff', rk.status === 200 && JSON.stringify(rk.body).includes(proy.user.name), rk.status);
  check('el Proyeccionista ve el ranking y Operaciones; no entra a Administración de usuarios', (await proy.get('/api/ranking')).status === 200 && (await proy.post('/api/users', nuevo('x', [AV.id]))).status === 403);

  // -------------------------------------------------------------------
  titulo('Complejos, salas y configuración');
  check('Alto Verde y Ruta 20: grandes con 7 salas; Alta Gracia: chico con 2', AV.tamano === 'grande' && AV.salas.length === 7 && R20.salas.length === 7 && AG.tamano === 'chico' && AG.salas.length === 2);
  check('frecuencias por defecto: filtros 1 mes; proyector 3 (grandes) y 6 (chicos)', AV.limp_filtros_meses === 1 && AV.limp_proyector_meses === 3 && AG.limp_filtros_meses === 1 && AG.limp_proyector_meses === 6 && AV.umbral_lampara_h === 100);
  check('Supervisor y Proyeccionista no cambian la configuración (403)', (await call(sup, 'PUT', `/complejos/${AV.id}`, { umbral_lampara_h: 50 })).status === 403 && (await call(proy, 'PUT', `/complejos/${AV.id}`, { umbral_lampara_h: 50 })).status === 403);
  check('Gerente cambia el umbral de su complejo y no el de uno ajeno', (await call(ger, 'PUT', `/complejos/${AV.id}`, { umbral_lampara_h: 150 })).status === 200 && (await call(ger, 'PUT', `/complejos/${AG.id}`, { umbral_lampara_h: 150 })).status === 403);
  check('valor inválido: 400', (await call(ger, 'PUT', `/complejos/${AV.id}`, { limp_filtros_meses: 0 })).status === 400);
  await call(ger, 'PUT', `/complejos/${AV.id}`, { umbral_lampara_h: 100 });
  const s8 = await ger.post(P + '/salas', { sucursal_id: AV.id, numero: 8 });
  check('Gerente agrega la Sala 8; repetida da 409; el Supervisor no puede (403)', s8.status === 200 && (await ger.post(P + '/salas', { sucursal_id: AV.id, numero: 8 })).status === 409 && (await sup.post(P + '/salas', { sucursal_id: AV.id, numero: 9 })).status === 403);
  check('se puede desactivar la Sala 8', (await ger.patch(P + `/salas/${s8.body.id}`, { activa: false })).status === 200);

  // -------------------------------------------------------------------
  titulo('2. Equipos: importar la planilla y mover de sala');
  const LENTE = '1.8-2.4:1 Zoom lens Konica Minolta DLP Cinema 1.26x Converter Konica Minolta A0DM-100';
  const planilla = xlsx([
    ['INFORMACIÓN DE PROYECTORES'],
    ['CINE', 'SALA', 'MODELO PROYECTOR', 'SERVIDOR', 'Nº DE SERVIDOR', 'SOFTWARE', 'M. DE PANTALLA', '3D', 'PROCESADOR', 'POTENCIA', 'WATTS DE POTENCIAS', 'PARLANTES', 'CANTIDAD', 'LENTE'],
    ['ALTO VERDE', 'Sala 1', 'Barco DP2K-32B', 'Dolby IMS 3000', 396148, '3.21.8-0', '13,9', 'NO', 'Dolby Atmos', 'Crown CE1000/CE2000', '', '48 Hotsound', '4/1', LENTE],
    ['', 'Sala 2', 'NEC NC 1000', 'GDC SR-1000', 'A-5521', '12.4', 9.2, 'SI', 'Dolby CP750', 'Crown XLS', '1000', 'JBL', '6/2', 'Lente NEC 1.2'],
    ['', 'Sala 3', 'Barco DP2K-20C', 'Doremi IMS1000', '77123', '2.8.20', '11', 'no', 'Dolby CP650', '', '', '', '', ''],
    ['ALTA GRACIA', 1, 'Christie CP2215', 'GDC SX-3000', '9001', '5.1', '8,5', 'No', 'Dolby CP750', 'QSC', '800', 'JBL', '4/1', ''],
    ['CINE FANTASMA', 'Sala 1', 'Algo', '', '', '', '', '', '', '', '', '', '', ''],
    ['ALTO VERDE', 'Sala 99', 'Algo', '', '', '', '', '', '', '', '', '', '', ''],
    ['ALTO VERDE', 'Sala 1', 'Repetido', '', '', '', '', '', '', '', '', '', '', ''],
  ]);
  const prev = await adm.post(P + '/equipos/importar', { nombre: 'proyectores.xlsx', data: planilla });
  check('vista previa: 4 para crear y 3 omitidas, sin guardar nada', prev.status === 200 && prev.body.vistaPrevia && prev.body.resumen.crear === 4 && prev.body.resumen.omitir === 3 && (await adm.get(P + `/equipos?sucursal_id=${AV.id}`)).body.equipos.length === 0, prev.body.resumen || prev.body);
  check('las omitidas explican por qué (complejo inexistente, sala no cargada, sala repetida)', /no existe/.test(prev.body.filas[4].problema) && /Sala 99/.test(prev.body.filas[5].problema) && /repetida/.test(prev.body.filas[6].problema), prev.body.filas.map((f) => f.problema));
  const prevProy = await proy.post(P + '/equipos/importar', { data: planilla });
  check('el Proyeccionista de Alto Verde no puede importar filas de Alta Gracia (quedan omitidas)', prevProy.body.resumen.crear === 3 && prevProy.body.resumen.omitir === 4, prevProy.body.resumen);
  check('archivo que no es Excel: 400', (await adm.post(P + '/equipos/importar', { data: Buffer.from('hola').toString('base64') })).status === 400);
  const imp = await adm.post(P + '/equipos/importar', { nombre: 'proyectores.xlsx', data: planilla, confirmar: true });
  let eqAV = (await proy.get(P + `/equipos?sucursal_id=${AV.id}`)).body;
  check('al confirmar se crean las fichas: 3 en Alto Verde y 1 en Alta Gracia', imp.status === 200 && eqAV.equipos.length === 3 && (await adm.get(P + `/equipos?sucursal_id=${AG.id}`)).body.equipos.length === 1, imp.body);
  const e1 = eqAV.equipos.find((e) => e.sala_numero === 1);
  let f1 = (await proy.get(P + `/equipos/${e1.id}`)).body;
  const q = f1.equipo;
  check('ficha de Sala 1 de Alto Verde con todos sus datos', q.proyector_modelo === 'Barco DP2K-32B' && q.servidor_modelo === 'Dolby IMS 3000' && q.servidor_serie === '396148' && q.software === '3.21.8-0' && Number(q.pantalla_m) === 13.9 && q.es_3d === 0 && q.procesador === 'Dolby Atmos' && q.potencias === 'Crown CE1000/CE2000' && q.parlantes === '48 Hotsound' && q.parlantes_cantidad === '4/1', q);
  check('el lente se separa del conversor', q.lente === '1.8-2.4:1 Zoom lens Konica Minolta DLP Cinema' && q.conversor === '1.26x Converter Konica Minolta A0DM-100', [q.lente, q.conversor]);
  check('lo que la planilla no trae queda sin cargar (no se inventa)', q.potencias_watts === null && q.lampara_vida_util_h === null && q.lampara_tipo === null);
  const imp2 = await adm.post(P + '/equipos/importar', { data: planilla, confirmar: true });
  check('importar de nuevo no duplica: 4 actualizadas, 0 creadas', imp2.body.resumen.crear === 0 && imp2.body.resumen.actualizar === 4 && (await adm.get(P + `/equipos?sucursal_id=${AV.id}`)).body.equipos.length === 3, imp2.body.resumen);
  // Historial que tiene que acompañar al equipo
  await proy.patch(P + `/equipos/${e1.id}`, { lampara_vida_util_h: '2.000', lampara_tipo: '6000 W' });
  await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, fecha: dia(-20), items: [{ equipo_id: e1.id, horas: 1045 }] });
  await proy.post(P + '/limpiezas', { equipo_id: e1.id, proyector: true, filtros: true, fecha: dia(-10) });
  const sw = await proy.patch(P + `/equipos/${e1.id}`, { software: '3.22.0' });
  const sala4 = AV.salas.find((s) => s.numero === 4); const sala2 = AV.salas.find((s) => s.numero === 2);
  const mov = await proy.patch(P + `/equipos/${e1.id}`, { sala_id: sala4.id });
  f1 = (await proy.get(P + `/equipos/${e1.id}`)).body;
  check('"2.000" de vida útil se guarda como 2000 (formato argentino)', Number(f1.equipo.lampara_vida_util_h) === 2000);
  check('mover el equipo a la Sala 4: su historial lo acompaña (horas, limpieza y cambios)', mov.status === 200 && f1.estado.sala_numero === 4 && f1.estado.lampara.usadas === 1045 && f1.limpiezas.length === 1 && f1.estado.limpieza.proyector.ultima === dia(-10) && f1.historial.some((h) => h.tipo === 'cambio_sala' && /Sala 1 a Sala 4/.test(h.detalle)), f1.historial);
  check('el historial registra la actualización de software, con quién', sw.status === 200 && f1.historial.some((h) => h.tipo === 'software' && /3\.22\.0/.test(h.detalle) && h.por === proy.user.name));
  check('la Sala 1 queda sin equipo', !(await proy.get(P + `/equipos?sucursal_id=${AV.id}`)).body.equipos.some((e) => e.sala_numero === 1));
  const ocup = await proy.patch(P + `/equipos/${e1.id}`, { sala_id: sala2.id });
  const inter = await proy.patch(P + `/equipos/${e1.id}`, { sala_id: sala2.id, intercambiar: true });
  eqAV = (await proy.get(P + `/equipos?sucursal_id=${AV.id}`)).body;
  check('mover a una sala ocupada pide confirmación (409) y con "intercambiar" se cruzan', ocup.status === 409 && inter.status === 200 && eqAV.equipos.find((e) => e.id === e1.id).sala_numero === 2 && eqAV.equipos.find((e) => e.proyector_modelo === 'NEC NC 1000').sala_numero === 4);
  check('no se puede mover a una sala de otro complejo (400) ni editar un equipo ajeno (403)', (await proy.patch(P + `/equipos/${e1.id}`, { sala_id: AG.salas[0].id })).status === 400 && (await proyAG.patch(P + `/equipos/${e1.id}`, { software: 'x' })).status === 403);
  const alta = await sup.post(P + '/equipos', { sucursal_id: AV.id, sala_id: AV.salas.find((s) => s.numero === 5).id, proyector_modelo: 'Christie CP2220', pantalla_m: '10,5' });
  check('alta manual de un equipo (Supervisor); sin modelo da 400', alta.status === 200 && (await sup.post(P + '/equipos', { sucursal_id: AV.id })).status === 400);

  // -------------------------------------------------------------------
  titulo('3. Trailers: carga por DCP, catálogo único y búsqueda');
  const DCP = 'NOCHEESTR_TLR-2_F_ES-XX_51_2K';
  const sug0 = (await proy.get(P + `/trailers/sugerir?dcp=${DCP}`)).body;
  check('al pegar el DCP se detecta tipo, formato, idioma, audio y resolución', sug0.existe === false && sug0.detectado.detectado.join(' · ') === 'Trailer 2 · Flat · Español · 5.1 · 2K', sug0.detectado && sug0.detectado.detectado);
  const t1 = await ger.post(P + '/trailers', { sucursal_id: R20.id, dcp: DCP.toLowerCase(), titulo: 'Noche estrellada – Trailer 2', duracion: '2:14' });
  check('se carga en Ruta 20 (creado)', t1.status === 200 && t1.body.creado && t1.body.sumado, t1.body);
  const b1 = (await proy.get(P + `/trailers?sucursal_id=${AV.id}&q=${encodeURIComponent('noche estrellada')}`)).body;
  check('buscado desde Alto Verde: aviso "no está en Alto Verde, lo tiene Ruta 20"', b1.aviso && b1.aviso.titulo === 'Noche estrellada – Trailer 2' && b1.aviso.tienen.length === 1 && b1.aviso.tienen[0] === R20.id && b1.items.length === 1 && !b1.items[0].complejos.includes(AV.id), b1);
  check('el catálogo de Alto Verde (sin buscar) sigue vacío', (await proy.get(P + `/trailers?sucursal_id=${AV.id}`)).body.total === 0);
  const sug1 = (await proy.get(P + `/trailers/sugerir?dcp=${DCP}`)).body;
  check('al cargarlo en Alto Verde la app sugiere el que ya existe', sug1.existe && sug1.trailer.titulo === 'Noche estrellada – Trailer 2' && sug1.trailer.complejos[0] === R20.id);
  const t2 = await proy.post(P + '/trailers', { sucursal_id: AV.id, dcp: DCP, titulo: 'otro título', duracion: '2:14' });
  const todos = (await adm.get(P + '/trailers?sucursal_id=all')).body;
  check('sumarlo a Alto Verde no lo duplica: un solo trailer, en 2 complejos', t2.status === 200 && !t2.body.creado && t2.body.sumado && todos.total === 1 && todos.items[0].complejos.length === 2 && todos.items[0].titulo === 'Noche estrellada – Trailer 2', [t2.body, todos.total]);
  check('cargarlo otra vez en el mismo complejo: 409', (await proy.post(P + '/trailers', { sucursal_id: AV.id, dcp: DCP })).status === 409);
  check('duración inválida: 400; sin DCP: 400; complejo ajeno: 403', (await proy.post(P + '/trailers', { sucursal_id: AV.id, dcp: 'X_TLR_F', duracion: 'dos minutos' })).status === 400 && (await proy.post(P + '/trailers', { sucursal_id: AV.id, dcp: ' ' })).status === 400 && (await proyAG.post(P + '/trailers', { sucursal_id: AV.id, dcp: 'X_TLR_F' })).status === 403);
  const busca = async (txt, extra = '') => (await proy.get(P + `/trailers?sucursal_id=${AV.id}&q=${encodeURIComponent(txt)}${extra}`)).body;
  check('la búsqueda ignora mayúsculas, tildes y guiones, y busca por título o por DCP', (await busca('NOCHE-ESTRELLÁDA')).total === 1 && (await busca('nocheestr tlr')).total === 1 && (await busca('estrellada trailer 2')).total === 1 && (await busca('zzz')).total === 0);
  const lista = ['NOCHEESTR_TSR_F_ES-XX_51_2K 1:02', 'NOCHEESTR_TLR-1_3D_F_ES-XX_51_2K; Noche estrellada – Trailer 1 (3D); 2:31', 'ESTRNOCH_TLR_F_EN-ES_51_2K; Estrellas en la noche – Trailer; 2:22', DCP, 'NOCHEESTR_TSR_F_ES-XX_51_2K 1:02', 'MALO_TLR_F 99:99'].join('\n');
  const lp = await proy.post(P + '/trailers/lote', { sucursal_id: AV.id, texto: lista });
  check('lista pegada, vista previa: 3 nuevos, 1 ya está, 2 omitidos (repetido y duración inválida)', lp.status === 200 && lp.body.vistaPrevia && lp.body.resumen.crear === 3 && lp.body.resumen.ya_esta === 1 && lp.body.resumen.omitir === 2, lp.body.resumen || lp.body);
  const lc = await proy.post(P + '/trailers/lote', { sucursal_id: AV.id, texto: lista, confirmar: true });
  check('al confirmar se cargan 3', lc.body.creados === 3 && (await proy.get(P + `/trailers?sucursal_id=${AV.id}`)).body.total === 4, lc.body);
  const f3d = await busca('', '&filtro=3d'); const fsub = await busca('', '&filtro=sub'); const fdob = await busca('', '&filtro=dob'); const fmes = await busca('', '&filtro=mes');
  check('filtros rápidos: 3D (1), subtitulado (1), doblado (3), cargados este mes (4)', f3d.total === 1 && fsub.total === 1 && fdob.total === 3 && fmes.total === 4, [f3d.total, fsub.total, fdob.total, fmes.total]);
  const muchos = Array.from({ length: 130 }, (_, i) => ({ dcp: `PELI${String(i).padStart(3, '0')}_TLR_F_ES-XX_51_2K`, titulo: `Película ${String(i).padStart(3, '0')} – Trailer`, duracion: '1:30' }));
  const lx = await ger.post(P + '/trailers/lote', { sucursal_id: R20.id, data: xlsx([['DCP', 'TÍTULO', 'DURACIÓN'], ...muchos.map((m) => [m.dcp, m.titulo, m.duracion])]), confirmar: true });
  const pag1 = (await ger.get(P + `/trailers?sucursal_id=${R20.id}&limit=50`)).body; const pag3 = (await ger.get(P + `/trailers?sucursal_id=${R20.id}&limit=50&offset=100`)).body;
  check('carga masiva desde Excel (130) y paginado desde el servidor', lx.status === 200 && lx.body.creados === 130 && pag1.total === 131 && pag1.items.length === 50 && pag3.items.length === 31, [lx.body.creados, pag1.total, pag1.items.length, pag3.items.length]);
  const det = (await proy.get(P + `/trailers/${t1.body.id}`)).body;
  check('ficha del trailer: en qué complejos está y quién lo cargó', det.complejos.length === 2 && det.complejos.some((c) => c.sucursal === 'Ruta 20' && c.por === ger.user.name));
  const edT = await proy.patch(P + `/trailers/${t1.body.id}`, { duracion: '2:15', version: 'sub' });
  check('se corrige duración y formato; un complejo que no lo tiene no puede (403)', edT.status === 200 && (await busca('noche estrellada')).items.find((t) => t.id === t1.body.id).duracion_seg === 135 && (await proyAG.patch(P + `/trailers/${t1.body.id}`, { duracion: '1:00' })).status === 403);
  const quita = await proy.del(P + `/trailers/${t1.body.id}/complejos/${AV.id}`);
  check('quitarlo de Alto Verde lo deja en Ruta 20', quita.status === 200 && !quita.body.borrado && (await ger.get(P + `/trailers?sucursal_id=${R20.id}&q=noche`)).body.items[0].complejos.length === 1);

  // -------------------------------------------------------------------
  titulo('4. Publicidades: estados, orden y notificación de vencida');
  const todosC = meta.complejos.map((c) => ({ sucursal_id: c.id }));
  const pVenc = await dir.post(P + '/publicidades', { nombre: 'Spot gaseosa verano', anunciante: 'Anunciante A', duracion: '30', desde: dia(-36), hasta: dia(-6), complejos: todosC });
  const pPor = await ger.post(P + '/publicidades', { nombre: 'Concesionaria – lanzamiento', anunciante: 'Anunciante C', duracion: '45"', desde: dia(-27), hasta: dia(3), complejos: [{ sucursal_id: AV.id, salas: [1, 3, 5] }] });
  const pVig = await proy.post(P + '/publicidades', { nombre: 'Combo candy navidad', anunciante: 'Cines Dino', duracion: 20, desde: dia(-5), hasta: dia(31), complejos: [{ sucursal_id: AV.id }] });
  const pProg = await sup.post(P + '/publicidades', { nombre: 'Promo de enero', duracion: 15, desde: dia(9), hasta: dia(40), complejos: [{ sucursal_id: AV.id }] });
  check('cargan Dirección (5 complejos), Gerente, Proyeccionista y Supervisor', [pVenc, pPor, pVig, pProg].every((r) => r.status === 200), [pVenc.body, pPor.body, pVig.body, pProg.body]);
  check('validaciones: fin antes del inicio (400), sin complejos (400), complejo ajeno (403)', (await proy.post(P + '/publicidades', { nombre: 'x', desde: dia(5), hasta: dia(1), complejos: [{ sucursal_id: AV.id }] })).status === 400 && (await proy.post(P + '/publicidades', { nombre: 'x', desde: dia(1), hasta: dia(5), complejos: [] })).status === 400 && (await proy.post(P + '/publicidades', { nombre: 'x', desde: dia(1), hasta: dia(5), complejos: [{ sucursal_id: AG.id }] })).status === 403);
  let pubs = (await proy.get(P + `/publicidades?sucursal_id=${AV.id}`)).body;
  check('contadores: 4 en total, 2 vigentes (incluye la programada), 1 por vencer, 1 vencida', pubs.contadores.todas === 4 && pubs.contadores.vigentes === 2 && pubs.contadores.por_vencer === 1 && pubs.contadores.vencidas === 1, pubs.contadores);
  check('orden por urgencia: vencida, por vencer, vigente, programada', pubs.items.map((i) => i.estado).join(',') === 'vencida,por_vencer,vigente,programada', pubs.items.map((i) => i.estado));
  check('textos de estado: "Venció hace 6 días", "Vence en 3 días", "Vigente · 31 días", "Empieza el …"', pubs.items[0].texto === 'Venció hace 6 días' && pubs.items[1].texto === 'Vence en 3 días' && pubs.items[2].texto === 'Vigente · 31 días' && /^Empieza el \d/.test(pubs.items[3].texto), pubs.items.map((i) => i.texto));
  check('barra de vigencia: 100% la vencida, 90% la que vence en 3 días', pubs.items[0].avance === 1 && Math.round(pubs.items[1].avance * 100) === 90, pubs.items.map((i) => i.avance));
  check('la de Gerencia guarda en qué salas se exhibe', JSON.stringify(pubs.items[1].complejos[0].salas) === '[1,3,5]' && pubs.items[2].complejos[0].salas === null);
  check('filtros: por estado, por anunciante y buscador', (await proy.get(P + `/publicidades?sucursal_id=${AV.id}&estado=vencidas`)).body.items.length === 1 && (await proy.get(P + `/publicidades?sucursal_id=${AV.id}&anunciante=${encodeURIComponent('Cines Dino')}`)).body.items.length === 1 && (await proy.get(P + `/publicidades?sucursal_id=${AV.id}&q=CONCESIONARIA`)).body.items.length === 1 && pubs.anunciantes.length === 3);
  check('otro complejo solo ve la de Dirección; Dirección ve las 4 en "todos"', (await proyAG.get(P + `/publicidades?sucursal_id=${AG.id}`)).body.items.length === 1 && (await dir.get(P + '/publicidades?sucursal_id=all')).body.items.length === 4);
  check('un complejo no puede editar ni borrar la publicidad de Dirección (403)', (await ger.patch(P + `/publicidades/${pVenc.body.id}`, { hasta: dia(30) })).status === 403 && (await proy.del(P + `/publicidades/${pVenc.body.id}`)).status === 403);
  // Notificación de vencida: una sola vez y solo a la gente de cada complejo
  const antes = { proy: (await notifs(proy)).length, sup: (await notifs(sup)).length, ger: (await notifs(ger)).length, ag: (await notifs(proyAG)).length, staff: (await notifs(staff)).length };
  const ini1 = (await proy.get(P + `/inicio?sucursal_id=${AV.id}`)).body;
  await proy.get(P + `/inicio?sucursal_id=${AV.id}`); await sup.get(P + `/inicio?sucursal_id=${AV.id}`); await adm.get(P + '/inicio?sucursal_id=all');
  const venc = async (u) => (await notifs(u)).filter((n) => /Publicidad vencida: Spot gaseosa verano/.test(n.title));
  const nProy = await venc(proy); const nSup = await venc(sup); const nGer = await venc(ger); const nAG = await venc(proyAG);
  check('la vencida avisa UNA sola vez al Proyeccionista y al Supervisor de Alto Verde (aunque se revise varias veces)', nProy.length === 1 && nSup.length === 1, [nProy.length, nSup.length]);
  check('el aviso lleva a la pantalla de Publicidades de su complejo', nProy[0].link_url === `/proyeccion.html?vista=publicidades&complejo=${AV.id}` && nAG.length === 1 && nAG[0].link_url.endsWith(`complejo=${AG.id}`));
  check('el Gerente recibe uno por cada complejo suyo (Alto Verde y Ruta 20)', nGer.length === 2, nGer.length);
  check('ni el Staff de Operaciones ni Dirección reciben el aviso del complejo', (await notifs(staff)).length === antes.staff && (await venc(adm)).length === 0);
  check('inicio: aviso rojo "1 publicidad vencida" y ámbar "1 publicidad vence esta semana"', ini1.avisos.some((a) => a.nivel === 'rojo' && a.titulo === '1 publicidad vencida') && ini1.avisos.some((a) => a.nivel === 'ambar' && a.titulo === '1 publicidad vence esta semana'), ini1.avisos);
  const ret = await proy.post(P + `/publicidades/${pVenc.body.id}/retirar`, { sucursal_id: AV.id });
  const ini2 = (await proy.get(P + `/inicio?sucursal_id=${AV.id}`)).body;
  const detP = (await proy.get(P + `/publicidades/${pVenc.body.id}`)).body;
  check('"Retirada de la playlist" (con fecha y quién): deja de avisar en Alto Verde', ret.status === 200 && !ini2.avisos.some((a) => /publicidad vencida/.test(a.titulo)) && detP.publicidad.complejos.find((c) => c.sucursal_id === AV.id).retirada_por === proy.user.name && detP.historial.some((h) => /Retirada de la playlist de Alto Verde/.test(h.detalle)), detP.historial);
  check('en los otros complejos sigue pendiente', (await adm.get(P + '/inicio?sucursal_id=all')).body.complejos.find((c) => c.id === AG.id).resumen.publicidades.vencidas === 1);
  const ext = await dir.patch(P + `/publicidades/${pVenc.body.id}`, { hasta: dia(20) });
  check('Dirección extiende la vigencia: vuelve a estar vigente y queda en el historial', ext.status === 200 && (await proy.get(P + `/publicidades?sucursal_id=${AV.id}`)).body.contadores.vencidas === 0 && (await proy.get(P + `/publicidades/${pVenc.body.id}`)).body.historial.some((h) => /^Vigencia:/.test(h.detalle)));
  check('el complejo edita y borra las suyas', (await proy.patch(P + `/publicidades/${pVig.body.id}`, { observaciones: 'Va antes de la película' })).status === 200 && (await sup.del(P + `/publicidades/${pProg.body.id}`)).status === 200);

  // -------------------------------------------------------------------
  titulo('5. Trailers por disco');
  const seis = ['RIOABAJ_TSR_F_ES-XX_51_2K 1:05', 'NOCHVER_TLR_S_ES-XX_51_4K 1:48', 'CUMBREH_TLR_3D_F_ES-XX_51_2K 2:05', 'CIUDLLAM_SPT_F_ES-XX_51_2K 0:45', 'LAGOAZUL_TLR_F_ES-XX_51_2K 2:10', 'VIENTO_TLR-2_S_EN-ES_71_4K 2:40'].join('\n');
  const dsc = await proy.post(P + '/discos', { sucursal_id: AV.id, codigo: '2481', fecha_ingreso: dia(-3), distribuidora: 'Distribuidora X', descripcion: 'Disco de trailers – semana 49', texto: seis });
  let dd = (await proy.get(P + `/discos/${dsc.body.id}`)).body;
  check('se registra el disco con 6 trailers, todos pendientes; lo recibió quien lo cargó', dsc.status === 200 && dd.trailers.length === 6 && dd.trailers.every((t) => t.estado === 'pendiente') && dd.disco.recibido_por === proy.user.name && dd.trailers[0].duracion_seg === 65, dsc.body);
  check('código repetido: 409; sin código: 400', (await proy.post(P + '/discos', { sucursal_id: AV.id, codigo: '2481' })).status === 409 && (await proy.post(P + '/discos', { sucursal_id: AV.id, texto: seis })).status === 400);
  const catAntes = (await proy.get(P + `/trailers?sucursal_id=${AV.id}`)).body.total;
  const marcar = dd.trailers.map((t, i) => (i < 4 ? { id: t.id, estado: 'si', donde: i === 0 ? 'TMS · Salas 1–7' : 'TMS' } : i === 4 ? { id: t.id, estado: 'no', motivo: 'sin espacio' } : { id: t.id, estado: 'pendiente' }));
  const guardar = await call(proy, 'PUT', `/discos/${dsc.body.id}/trailers`, { trailers: marcar });
  const catDesp = (await proy.get(P + `/trailers?sucursal_id=${AV.id}`)).body.total;
  check('marcar 4 descargados y guardar: se suman 4 al catálogo de Alto Verde', guardar.status === 200 && guardar.body.sumados === 4 && catDesp === catAntes + 4, [guardar.body, catAntes, catDesp]);
  const guardar2 = await call(proy, 'PUT', `/discos/${dsc.body.id}/trailers`, { trailers: marcar });
  check('guardar de nuevo no los carga dos veces', guardar2.body.sumados === 0 && guardar2.body.ya_estaban === 4 && (await proy.get(P + `/trailers?sucursal_id=${AV.id}`)).body.total === catDesp, guardar2.body);
  const ld = (await proy.get(P + `/discos?sucursal_id=${AV.id}`)).body.items;
  check('lista de discos: avance 4/6 y 1 pendiente', ld.length === 1 && ld[0].total === 6 && ld[0].descargados === 4 && ld[0].pendientes === 1, ld);
  dd = (await proy.get(P + `/discos/${dsc.body.id}`)).body;
  check('el disco guarda dónde se descargó y el motivo del que no', dd.trailers[0].donde === 'TMS · Salas 1–7' && dd.trailers[4].motivo === 'sin espacio' && dd.trailers[0].en_catalogo);
  const tr = (await busca('rio abajo')).items[0] || (await busca('RIOABAJ')).items[0];
  const fichaT = (await proy.get(P + `/trailers/${tr.id}`)).body;
  check('desde la ficha del trailer se ve en qué disco llegó', fichaT.complejos[0].disco_codigo === '2481' && fichaT.discos.length === 1, fichaT.complejos);
  check('buscador de discos por trailer o por código', (await proy.get(P + `/discos?sucursal_id=${AV.id}&q=cumbreh`)).body.items.length === 1 && (await proy.get(P + `/discos?sucursal_id=${AV.id}&q=9999`)).body.items.length === 0);
  check('inicio: "1 disco sin completar"', (await proy.get(P + `/inicio?sucursal_id=${AV.id}`)).body.avisos.some((a) => a.titulo === '1 disco sin completar'));
  check('otro complejo no ve ni toca el disco (403)', (await proyAG.get(P + `/discos/${dsc.body.id}`)).status === 403 && (await call(proyAG, 'PUT', `/discos/${dsc.body.id}/trailers`, { trailers: [] })).status === 403);

  // -------------------------------------------------------------------
  titulo('6. Contenido de servidores: cargar, autorizar y "Ya lo borré"');
  let sv = (await proy.get(P + `/servidores?sucursal_id=${AV.id}`)).body;
  check('Alto Verde: TMS y un servidor por sala activa (8); el Proyeccionista no puede autorizar', sv.servidores.length === 8 && sv.servidores[0].tipo === 'tms' && sv.puede_autorizar === false, sv.servidores.length);
  const s1 = sv.servidores.find((s) => s.sala_numero === 1);
  check('el Proyeccionista carga capacidad y espacio disponible', (await proy.patch(P + `/servidores/${s1.id}`, { capacidad_gb: '1.844', libre_gb: 295 })).status === 200 && (await proy.patch(P + `/servidores/${s1.id}`, { libre_gb: 5000 })).status === 400);
  const pel = ['SUNRISEREAP_FTR_S_EN-LAS_MX_51_4K_OV 297', 'SUNRISEREAP_FTR_S_LAS-LAS_MX_71_4K_VF; 297; En cartelera', 'DUCANSEEALL_FTR_S_EN-LAS_MX_IAB_4K_VF; 297; En cartelera', 'SPIDERBND_FTR_S_EN-LAS_MX_IAB_4K_VF 297'].join('\n');
  const cc = await proy.post(P + `/servidores/${s1.id}/contenidos`, { texto: pel });
  sv = (await proy.get(P + `/servidores?sucursal_id=${AV.id}`)).body;
  let srv = sv.servidores.find((s) => s.id === s1.id);
  check('carga 4 contenidos pegando la lista (con tamaño y nota)', cc.status === 200 && cc.body.cargados === 4 && srv.contenidos.length === 4 && srv.contenidos[1].nota === 'En cartelera' && srv.contenidos[0].tamano_gb === 297 && srv.contenidos[0].tipo === 'pelicula', cc.body);
  check('barra de espacio: 1844 GB, 295 libres, 84% usado, poco espacio', srv.capacidad_gb === 1844 && srv.libre_gb === 295 && srv.usado_pct === 84 && srv.poco_espacio === true, [srv.capacidad_gb, srv.libre_gb, srv.usado_pct]);
  const ids = srv.contenidos.map((c) => c.id);
  const aSup = await sup.post(P + '/servidores/autorizar', { ids: [ids[0]] }); const aProy = await proy.post(P + '/servidores/autorizar', { ids: [ids[0]] });
  check('Supervisor y Proyeccionista NO pueden autorizar el borrado, ni por la API (403)', aSup.status === 403 && aProy.status === 403 && (await proy.get(P + `/servidores?sucursal_id=${AV.id}`)).body.servidores.find((s) => s.id === s1.id).contenidos[0].estado === 'activo');
  check('no se puede marcar "Ya lo borré" algo que no está autorizado (409)', (await proy.post(P + `/contenidos/${ids[0]}/borrado`, {})).status === 409);
  const nAntes = (await notifs(proy)).length; const nSupAntes = (await notifs(sup)).length; const nAGAntes = (await notifs(proyAG)).length;
  const aGer = await ger.post(P + '/servidores/autorizar', { ids: [ids[0], ids[3]] });
  srv = (await proy.get(P + `/servidores?sucursal_id=${AV.id}`)).body.servidores.find((s) => s.id === s1.id);
  check('el Gerente autoriza 2: quedan marcados con quién autorizó', aGer.status === 200 && aGer.body.cantidad === 2 && srv.contenidos.filter((c) => c.estado === 'autorizado').length === 2 && srv.contenidos[0].autorizado_por === ger.user.name && !!srv.contenidos[0].autorizado_en, aGer.body);
  const nDesp = await notifs(proy);
  check('se avisa a los proyeccionistas del complejo (y solo a ellos)', nDesp.length === nAntes + 1 && /autorizó borrar 2 contenidos/.test(nDesp[0].title) && (await notifs(sup)).length === nSupAntes && (await notifs(proyAG)).length === nAGAntes, nDesp[0] && nDesp[0].title);
  const bor = await proy.post(P + `/contenidos/${ids[0]}/borrado`, {});
  srv = (await proy.get(P + `/servidores?sucursal_id=${AV.id}`)).body.servidores.find((s) => s.id === s1.id);
  check('el Proyeccionista confirma "Ya lo borré": sale de la lista activa y va al historial', bor.status === 200 && srv.contenidos.length === 3 && srv.borrados.length === 1 && srv.borrados[0].borrado_por === proy.user.name);
  check('el espacio libre se actualiza: 295 + 297 = 592 GB', srv.libre_gb === 592 && srv.usado_pct === 68 && srv.poco_espacio === false, [srv.libre_gb, srv.usado_pct]);
  check('marcarlo dos veces: 409', (await proy.post(P + `/contenidos/${ids[0]}/borrado`, {})).status === 409);
  check('Dirección puede desautorizar; el Supervisor no', (await sup.post(P + '/servidores/autorizar', { ids: [ids[3]], deshacer: true })).status === 403 && (await dir.post(P + '/servidores/autorizar', { ids: [ids[3]], deshacer: true })).status === 200);
  const svAG = (await adm.get(P + `/servidores?sucursal_id=${AG.id}`)).body;
  const cAG = await proyAG.post(P + `/servidores/${svAG.servidores[1].id}/contenidos`, { items: [{ dcp: 'PELIAG_FTR_F_ES-XX_51_2K', tamano_gb: 90 }] });
  const idAG = (await adm.get(P + `/servidores?sucursal_id=${AG.id}`)).body.servidores[1].contenidos[0].id;
  check('cine chico: TMS + 2 salas; el Gerente no autoriza en un complejo que no es suyo (403)', svAG.servidores.length === 3 && cAG.status === 200 && (await ger.post(P + '/servidores/autorizar', { ids: [idAG] })).status === 403);
  check('sin libre informado, el espacio se calcula restando los tamaños', (await (async () => { await proyAG.patch(P + `/servidores/${svAG.servidores[1].id}`, { capacidad_gb: 1000 }); const s = (await adm.get(P + `/servidores?sucursal_id=${AG.id}`)).body.servidores[1]; return s.libre_gb === 910 && s.libre_calculado === true; })()));
  check('quitar un contenido cargado por error; uno autorizado no se puede quitar', (await proy.del(P + `/contenidos/${ids[1]}`)).status === 200 && (await (async () => { await ger.post(P + '/servidores/autorizar', { ids: [ids[2]] }); return (await proy.del(P + `/contenidos/${ids[2]}`)).status === 400; })()));

  // -------------------------------------------------------------------
  titulo('7. Horas de lámparas');
  eqAV = (await proy.get(P + `/equipos?sucursal_id=${AV.id}`)).body;
  const eA = eqAV.equipos.find((e) => e.proyector_modelo === 'Barco DP2K-20C'); // sala 3
  const eB = eqAV.equipos.find((e) => e.proyector_modelo === 'NEC NC 1000');
  const eC = eqAV.equipos.find((e) => e.proyector_modelo === 'Christie CP2220');
  await proy.patch(P + `/equipos/${eA.id}`, { lampara_vida_util_h: 1500, lampara_tipo: '2200 W' });
  await proy.patch(P + `/equipos/${eB.id}`, { lampara_vida_util_h: 1100, lampara_tipo: '4200 W' });
  const nLampAntes = (await notifs(proy)).filter((n) => /Lámpara/.test(n.title)).length;
  const c0 = await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, fecha: dia(-40), items: [{ equipo_id: eA.id, horas: '4.500' }, { equipo_id: eB.id, horas: 800 }, { equipo_id: eC.id, horas: 100 }] });
  const c1 = await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [{ equipo_id: eA.id, horas: 4828 }, { equipo_id: eB.id, horas: 1010 }, { equipo_id: eC.id, horas: 226 }, { equipo_id: e1.id, horas: '' }] });
  let lam = (await proy.get(P + `/lamparas?sucursal_id=${AV.id}`)).body;
  const L = (id) => lam.equipos.find((e) => e.id === id).lampara;
  check('el control se carga en una sola pantalla (3 de 4; la fila vacía no se guarda)', c0.status === 200 && c1.status === 200 && c1.body.guardados === 3, c1.body);
  check('horas restantes = vida útil − usadas; excedida se muestra "Pasada 3.328 h"', L(eA.id).estado === 'excedida' && L(eA.id).restantes === -3328 && L(eA.id).texto === 'Pasada 3.328 h', L(eA.id));
  check('"Cambiar pronto" cuando quedan 100 h o menos (quedan 90)', L(eB.id).estado === 'cambiar_pronto' && L(eB.id).restantes === 90, L(eB.id));
  check('sin vida útil cargada: "Sin dato" (no se inventa)', L(eC.id).estado === 'sin_dato' && L(eC.id).usadas === 226 && /falta cargar vida útil/.test(L(eC.id).texto));
  check('"En rango" (quedan 955 de 2000)', L(e1.id).estado === 'en_rango' && L(e1.id).restantes === 955, L(e1.id));
  check('uso desde el control anterior (+328) y uso del mes', L(eA.id).desde_anterior === 328 && (HOY.slice(8) === '01' || L(eA.id).uso_mes === 328 || dia(-40) >= HOY.slice(0, 8) + '01'), L(eA.id));
  check('último control: fecha de hoy y quién lo cargó', lam.ultimo_control.fecha === HOY && lam.ultimo_control.por === proy.user.name);
  const menor = await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [{ equipo_id: eA.id, horas: 4000 }] });
  check('horas menores al control anterior: 400 con explicación', menor.status === 400 && /menores al control anterior/.test(menor.body.error), menor.body);
  const reemp = await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [{ equipo_id: eA.id, horas: 4830 }] });
  check('cargar de nuevo el mismo día reemplaza (un control por fecha y equipo)', reemp.status === 200 && reemp.body.reemplazados === 1 && (await proy.get(P + `/lamparas/${eA.id}/historial`)).body.controles.length === 2);
  check('validaciones: fecha futura (400), horas no numéricas (400), equipo de otro complejo (400), complejo ajeno (403)', (await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, fecha: dia(2), items: [{ equipo_id: eA.id, horas: 5000 }] })).status === 400 && (await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [{ equipo_id: eA.id, horas: 'muchas' }] })).status === 400 && (await proyAG.post(P + '/lamparas/control', { sucursal_id: AG.id, items: [{ equipo_id: eA.id, horas: 9000 }] })).status === 400 && (await proyAG.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [{ equipo_id: eA.id, horas: 9000 }] })).status === 403);
  await proy.get(P + `/inicio?sucursal_id=${AV.id}`); await proy.get(P + `/inicio?sucursal_id=${AV.id}`);
  const nl = (await notifs(proy)).filter((n) => /Lámpara/.test(n.title));
  check('aviso de lámpara (excedida y por cambiar): una sola vez, al Proyeccionista y al Gerente, no al Supervisor', nl.length === nLampAntes + 2 && (await notifs(ger)).filter((n) => /Lámpara/.test(n.title)).length === 2 && (await notifs(sup)).filter((n) => /Lámpara/.test(n.title)).length === 0, nl.map((n) => n.title));
  const cam = await proy.post(P + '/lamparas/cambio', { equipo_id: eA.id, fecha: HOY, potencia: '2200 W', vida_util_h: '1.500', horas_iniciales: 0 });
  lam = (await proy.get(P + `/lamparas?sucursal_id=${AV.id}`)).body;
  check('cambio de lámpara: el contador arranca de nuevo (0 usadas, 1.500 restantes, en rango)', cam.status === 200 && L(eA.id).usadas === 0 && L(eA.id).restantes === 1500 && L(eA.id).estado === 'en_rango', L(eA.id));
  const post = await proy.post(P + '/lamparas/control', { sucursal_id: AV.id, items: [{ equipo_id: eA.id, horas: 12 }] });
  lam = (await proy.get(P + `/lamparas?sucursal_id=${AV.id}`)).body;
  check('después del cambio se aceptan horas menores a las de la lámpara vieja', post.status === 200 && L(eA.id).usadas === 12 && L(eA.id).restantes === 1488, [post.body, L(eA.id)]);
  const fA = (await proy.get(P + `/equipos/${eA.id}`)).body;
  check('el cambio queda en el historial del equipo', fA.historial.some((h) => h.tipo === 'cambio_lampara' && /2200 W/.test(h.detalle)) && fA.cambios.length === 1);
  check('cambio sin vida útil: 400', (await proy.post(P + '/lamparas/cambio', { equipo_id: eB.id, fecha: HOY })).status === 400);
  const hist = xlsx([['FECHA', 'PROYECTOR', 'HORAS USADAS', 'TAMAÑO DE LÁMPARA'], ['30/04/2026', 'Sala 5', 1045, '6000 W'], ['', 'Sala 77', 10, ''], ['31/03/2026', 'Sala 5', '900', '6000 W'], ['30/04/2026', 'Sala 5', 'x', '']]);
  const hp = await proy.post(P + '/lamparas/importar', { sucursal_id: AV.id, data: hist });
  const hc = await proy.post(P + '/lamparas/importar', { sucursal_id: AV.id, data: hist, confirmar: true });
  check('importar el historial desde Excel: vista previa (2 válidas, 2 omitidas) y carga', hp.status === 200 && hp.body.vistaPrevia && hp.body.resumen.cargar === 2 && hp.body.resumen.omitir === 2 && hc.body.guardados === 2 && (await proy.get(P + `/lamparas/${eC.id}/historial`)).body.controles.length === 4, [hp.body.resumen, hc.body.guardados]);

  // -------------------------------------------------------------------
  titulo('8. Limpieza de proyectores y filtros');
  const eqR = await ger.post(P + '/equipos', { sucursal_id: R20.id, sala_id: R20.salas[0].id, proyector_modelo: 'Barco R20' });
  const eqAGid = (await adm.get(P + `/equipos?sucursal_id=${AG.id}`)).body.equipos[0].id;
  const F = dia(-12);
  const l1 = await ger.post(P + '/limpiezas', { equipo_id: eqR.body.id, proyector: true, filtros: true, fecha: F, foto: PNG, observaciones: 'Se cambió un filtro' });
  const l2 = await proyAG.post(P + '/limpiezas', { equipo_id: eqAGid, proyector: true, filtros: true, fecha: F });
  const limR = (await ger.get(P + `/limpiezas?sucursal_id=${R20.id}`)).body.equipos[0].limpieza; const limAG = (await proyAG.get(P + `/limpiezas?sucursal_id=${AG.id}`)).body.equipos[0].limpieza;
  check('se registran (con foto opcional y quién la hizo)', l1.status === 200 && l2.status === 200 && limR.proyector.por === ger.user.name);
  check('próxima de filtros: a 1 mes en todos', limR.filtros.proxima === U.sumarMeses(F, 1) && limAG.filtros.proxima === U.sumarMeses(F, 1), [limR.filtros.proxima, limAG.filtros.proxima]);
  check('próxima de proyector: a 3 meses en Ruta 20 y a 6 meses en Alta Gracia', limR.proyector.proxima === U.sumarMeses(F, 3) && limAG.proyector.proxima === U.sumarMeses(F, 6), [limR.proyector.proxima, limAG.proyector.proxima]);
  check('estados: "Al día"', limR.proyector.estado === 'al_dia' && limR.filtros.estado === 'al_dia');
  const fotoId = l1.body.id;
  check('la foto no viaja en los listados y se pide aparte', !JSON.stringify((await ger.get(P + `/equipos/${eqR.body.id}`)).body).includes('base64') && (await ger.get(P + `/limpiezas/${fotoId}/foto`)).body.foto === PNG && (await proy.get(P + `/limpiezas/${fotoId}/foto`)).status === 403);
  await proy.post(P + '/limpiezas', { equipo_id: eB.id, filtros: true, fecha: dia(-40) });
  await proy.post(P + '/limpiezas', { equipo_id: eB.id, proyector: true, fecha: dia(-88) });
  const limB = (await proy.get(P + `/limpiezas?sucursal_id=${AV.id}`)).body.equipos.find((e) => e.id === eB.id).limpieza;
  const atraso = U.diasEntre(U.sumarMeses(dia(-40), 1), HOY);
  check('filtros vencidos con los días de atraso; proyector "Esta semana"', limB.filtros.estado === 'vencida' && limB.filtros.dias === atraso && limB.proyector.estado === 'esta_semana', limB);
  check('equipo sin limpiezas: "Sin dato"', (await proy.get(P + `/limpiezas?sucursal_id=${AV.id}`)).body.equipos.find((e) => e.id === eC.id).limpieza.proyector.estado === 'sin_dato');
  await proy.get(P + `/inicio?sucursal_id=${AV.id}`); const iniL = (await proy.get(P + `/inicio?sucursal_id=${AV.id}`)).body;
  const nlimp = (await notifs(proy)).filter((n) => /Limpieza vencida/.test(n.title));
  check('limpieza vencida: aviso en el inicio y UNA notificación al Proyeccionista y al Gerente', iniL.avisos.some((a) => a.vista === 'limpieza' && a.nivel === 'rojo') && nlimp.length === 1 && (await notifs(ger)).filter((n) => /Limpieza vencida/.test(n.title)).length === 1 && (await notifs(sup)).filter((n) => /Limpieza vencida/.test(n.title)).length === 0, nlimp.map((n) => n.title));
  check('validaciones: sin marcar qué se limpió (400), fecha futura (400), equipo ajeno (403)', (await proy.post(P + '/limpiezas', { equipo_id: eB.id })).status === 400 && (await proy.post(P + '/limpiezas', { equipo_id: eB.id, filtros: true, fecha: dia(1) })).status === 400 && (await proyAG.post(P + '/limpiezas', { equipo_id: eB.id, filtros: true })).status === 403);
  check('foto que no es una imagen: 400', (await proy.post(P + '/limpiezas', { equipo_id: eB.id, filtros: true, foto: 'data:image/svg+xml;base64,PHN2Zz4=' })).status === 400);
  await call(ger, 'PUT', `/complejos/${R20.id}`, { limp_proyector_meses: 4 });
  check('la frecuencia es configurable: con 4 meses cambia la próxima fecha', (await ger.get(P + `/limpiezas?sucursal_id=${R20.id}`)).body.equipos[0].limpieza.proyector.proxima === U.sumarMeses(F, 4));
  await call(ger, 'PUT', `/complejos/${R20.id}`, { limp_proyector_meses: 3 });

  // -------------------------------------------------------------------
  titulo('9. Inicio y auditoría');
  const ini = (await proy.get(P + `/inicio?sucursal_id=${AV.id}`)).body;
  const r = ini.resumen;
  check('resumen por módulo de Alto Verde', r.equipos.total === 4 && r.trailers.total === 7 && r.discos.sin_completar === 1 && r.servidores.autorizados === 1 && r.lamparas.por_cambiar === 1 && r.limpieza.vencidas === 1, r);
  const all = (await dir.get(P + '/inicio?sucursal_id=all')).body;
  check('Dirección: vista "Todos los complejos" con una fila por complejo', all.todos && all.complejos.length === 5 && all.complejos.every((c) => c.resumen && Array.isArray(c.avisos)));
  // La auditoría se lee directo de la base de prueba SQLite. Contra otro
  // motor (verificación aparte en Postgres) este control se saltea.
  if (!process.env.SQLITE_PATH) {
    console.log('OMITIDA auditoría (sin SQLITE_PATH)');
    console.log(`
RESULTADO API Proyección: ${ok} pasan, ${bad} fallan`);
    process.exit(bad ? 1 : 0);
  }
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(process.env.SQLITE_PATH, { readOnly: true });
  const acc = d.prepare("SELECT action, COUNT(*) AS n FROM audit_log WHERE action LIKE 'proy_%' GROUP BY action").all();
  const tiene = (a) => acc.some((x) => x.action === a);
  check('auditoría: quedan registradas cargas, ediciones, borrados y autorizaciones, con quién', ['proy_equipo_importar', 'proy_equipo_editar', 'proy_trailer_crear', 'proy_trailer_quitar', 'proy_publicidad_crear', 'proy_publicidad_borrar', 'proy_publicidad_retirar', 'proy_disco_guardar', 'proy_contenido_cargar', 'proy_borrado_autorizar', 'proy_borrado_confirmar', 'proy_lampara_control', 'proy_lampara_cambio', 'proy_limpieza_crear', 'proy_config'].every(tiene) && d.prepare("SELECT actor_name FROM audit_log WHERE action = 'proy_borrado_autorizar' ORDER BY id LIMIT 1").get().actor_name === ger.user.name, acc.map((x) => x.action));
  d.close();

  console.log(`\nRESULTADO API Proyección: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

// PUT no está en el cliente compartido: se arma acá.
async function call(u, method, ruta, data) {
  const res = await fetch(BASE + P + ruta, { method, headers: { 'Content-Type': 'application/json', Cookie: u.cookie }, body: data ? JSON.stringify(data) : undefined });
  let j = null; try { j = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, body: j };
}
