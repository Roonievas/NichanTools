// Pruebas de la API de la ronda R2 de Proyección: reportes, duración máxima
// de publicidades y búsqueda de trailers en todos los complejos. Corre
// después de v_api.js, sobre la misma base de prueba.
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const { login, BASE } = require('./client');
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const U = require(path.join(REPO, 'public/js/proyeccion-util'));
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const HOY = todayAR();
const dia = (n) => U.sumarDias(HOY, n);
const P = '/api/proyeccion';
async function call(u, method, ruta, data) {
  const res = await fetch(BASE + ruta, { method, headers: { 'Content-Type': 'application/json', Cookie: u.cookie }, body: data ? JSON.stringify(data) : undefined });
  let j = null; try { j = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, body: j };
}
async function excel(u, query) {
  const res = await fetch(`${BASE}/api/reports/export?${query}`, { headers: { Cookie: u.cookie } });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, tipo: res.headers.get('content-type') || '', buf };
}

(async () => {
  const adm = await login('t_admin_general'); const dir = await login('t_directora_operaciones');
  const ger = await login('t_gerente_operaciones'); const sup = await login('t_supervisor');
  const proy = await login('t_proyeccionista'); const staff = await login('t_staff_operaciones');
  const proyAG = await login('t_proy_ag'); const gmant = await login('t_gerente_mantenimiento');
  const meta = (await adm.get(P + '/meta')).body;
  const suc = (n) => meta.complejos.find((c) => c.name === n);
  const AV = suc('Alto Verde'); const R20 = suc('Ruta 20'); const AG = suc('Alta Gracia'); const C60 = suc('60 Cuadras');
  const areas = (await adm.get('/api/areas')).body.filter((a) => !a.is_system);
  // Proyeccionista de Ruta 20 (para el punto 3 del checklist).
  await adm.post('/api/users', { username: 'p_r20', first_name: 'Rita', last_name: 'Ruta Veinte', birth_date: '1994-02-02', password: 'PruebaSegura2026', role: 'proyeccionista', area_ids: areas.map((a) => a.id), sucursal_ids: [R20.id] });
  const proyR20 = await login('p_r20');

  // -------------------------------------------------------------------
  titulo('R2 · 2. Publicidades: duración máxima configurable');
  check('el máximo por defecto es 15 segundos y viaja en los datos generales', meta.config && meta.config.pub_max_seg === 15 && meta.puede.config_general === true, meta.config);
  check('solo Dirección y Administración lo cambian: Gerente, Supervisor y Proyeccionista reciben 403', (await call(ger, 'PUT', P + '/config', { pub_max_seg: 20 })).status === 403 && (await call(sup, 'PUT', P + '/config', { pub_max_seg: 20 })).status === 403 && (await call(proy, 'PUT', P + '/config', { pub_max_seg: 20 })).status === 403 && (await proy.get(P + '/meta')).body.puede.config_general === false);
  check('valor inválido: 400', (await call(dir, 'PUT', P + '/config', { pub_max_seg: 'mucho' })).status === 400 && (await call(dir, 'PUT', P + '/config', { pub_max_seg: 0 })).status === 400);
  const antes = (await proyAG.get(P + `/publicidades?sucursal_id=${AG.id}`)).body;
  const p15 = await proyAG.post(P + '/publicidades', { nombre: 'R2 quince', anunciante: 'Aliado Uno', duracion: '0:15', desde: dia(-2), hasta: dia(40), complejos: [{ sucursal_id: AG.id }] });
  const p30 = await proyAG.post(P + '/publicidades', { nombre: 'R2 treinta', anunciante: 'Aliado Dos', duracion: '30"', desde: dia(-2), hasta: dia(40), complejos: [{ sucursal_id: AG.id }] });
  const p15b = await proyAG.post(P + '/publicidades', { nombre: 'R2 quince b', duracion: 15, desde: dia(-2), hasta: dia(40), complejos: [{ sucursal_id: AG.id }] });
  check('la de 15" se guarda sin advertencia; la de 30" se guarda IGUAL y avisa que excede', p15.status === 200 && p15.body.excede === false && p30.status === 200 && p30.body.excede === true && p30.body.max_seg === 15, [p15.body, p30.body]);
  let lista = (await proyAG.get(P + `/publicidades?sucursal_id=${AG.id}`)).body;
  const it = (n) => lista.items.find((i) => i.nombre === n);
  check('la duración se guarda en segundos, se escriba 15, 0:15 o 15"', it('R2 quince').duracion_seg === 15 && it('R2 quince b').duracion_seg === 15 && it('R2 treinta').duracion_seg === 30);
  check('la de 30" queda marcada y conserva su estado de vigencia (las dos cosas a la vez)', it('R2 treinta').excede === true && it('R2 treinta').estado === 'vigente' && it('R2 quince').excede === false);
  check('contador "Exceden 15"": suma 1', lista.contadores.exceden === antes.contadores.exceden + 1 && lista.max_seg === 15, [antes.contadores.exceden, lista.contadores.exceden]);
  const soloExc = (await proyAG.get(P + `/publicidades?sucursal_id=${AG.id}&estado=exceden`)).body;
  check('el filtro "exceden" muestra solo esas', soloExc.items.length === lista.contadores.exceden && soloExc.items.every((i) => i.excede) && soloExc.items.some((i) => i.nombre === 'R2 treinta'));
  const ini = (await proyAG.get(P + `/inicio?sucursal_id=${AG.id}`)).body;
  const avisoExc = ini.avisos.find((a) => a.filtro === 'exceden');
  check('inicio de Proyección: aviso rojo "N publicidades exceden los 15 segundos"', avisoExc && avisoExc.nivel === 'rojo' && /exceden? los 15 segundos/.test(avisoExc.titulo) && ini.resumen.publicidades.exceden === lista.contadores.exceden, ini.avisos.map((a) => a.titulo));
  const c20 = await call(dir, 'PUT', P + '/config', { pub_max_seg: '20"' });
  lista = (await proyAG.get(P + `/publicidades?sucursal_id=${AG.id}`)).body;
  check('Dirección cambia el máximo a 20": la de 15" sigue normal y la de 30" sigue en rojo', c20.status === 200 && c20.body.config.pub_max_seg === 20 && lista.max_seg === 20 && it('R2 quince').excede === false && it('R2 treinta').excede === true);
  const p20 = await proyAG.post(P + '/publicidades', { nombre: 'R2 veinte', duracion: 20, desde: dia(-2), hasta: dia(40), complejos: [{ sucursal_id: AG.id }] });
  check('con máximo 20", una de 20" no excede', p20.body.excede === false && /exceden? los 20 segundos/.test((await proyAG.get(P + `/inicio?sucursal_id=${AG.id}`)).body.avisos.find((a) => a.filtro === 'exceden').titulo));
  await call(adm, 'PUT', P + '/config', { pub_max_seg: 15 });
  lista = (await proyAG.get(P + `/publicidades?sucursal_id=${AG.id}`)).body;
  check('al volver a 15", la de 20" pasa a exceder (no está fijo en el código)', it('R2 veinte').excede === true && it('R2 quince').excede === false);
  const edit = await proyAG.patch(P + `/publicidades/${p30.body.id}`, { duracion: '0:15' });
  check('al editarla a 15" deja de exceder', edit.status === 200 && edit.body.excede === false);
  await proyAG.patch(P + `/publicidades/${p30.body.id}`, { duracion: 30 });
  const excAntes = (await proyAG.get(P + `/inicio?sucursal_id=${AG.id}`)).body.resumen.publicidades.exceden;
  await proyAG.post(P + `/publicidades/${p30.body.id}/retirar`, { sucursal_id: AG.id });
  check('una publicidad retirada de la playlist deja de contar en el aviso del inicio', (await proyAG.get(P + `/inicio?sucursal_id=${AG.id}`)).body.resumen.publicidades.exceden === excAntes - 1);
  await proyAG.post(P + `/publicidades/${p30.body.id}/retirar`, { sucursal_id: AG.id, deshacer: true });

  // -------------------------------------------------------------------
  titulo('R2 · 3. Trailers: todos ven en qué complejos están');
  const soloAV = await proy.post(P + '/trailers', { sucursal_id: AV.id, dcp: 'SOLOAV_TLR-1_F_ES-XX_51_2K', titulo: 'Solo en Alto Verde – Trailer', duracion: '2:00' });
  const total = (await adm.get(P + '/trailers?sucursal_id=all')).body.total;
  const propio = (await proyR20.get(P + `/trailers?sucursal_id=${R20.id}`)).body;
  const todos = (await proyR20.get(P + `/trailers?sucursal_id=${R20.id}&todos=1&limit=200`)).body;
  check('Proyeccionista de Ruta 20, "Buscar en todos los complejos": ve el catálogo completo', todos.en_todos === true && todos.total === total && todos.total > propio.total && todos.items.some((t) => t.id === soloAV.body.id), [propio.total, todos.total, total]);
  check('cada trailer trae en qué complejos está', todos.items.find((t) => t.id === soloAV.body.id).complejos.join() === String(AV.id));
  const bus = (await proyR20.get(P + `/trailers?sucursal_id=${R20.id}&q=${encodeURIComponent('solo en alto verde')}`)).body;
  check('busca un trailer que solo tiene Alto Verde: aviso "no está en Ruta 20, lo tiene Alto Verde"', bus.aviso && bus.aviso.trailer_id === soloAV.body.id && bus.aviso.tienen.join() === String(AV.id), bus.aviso);
  const busT = (await proyR20.get(P + `/trailers?sucursal_id=${R20.id}&todos=1&q=${encodeURIComponent('solo en alto verde')}`)).body;
  check('buscando en todos también lo encuentra', busT.total === 1 && busT.items[0].id === soloAV.body.id);
  check('puede ver la ficha (solo lectura)', (await proyR20.get(P + `/trailers/${soloAV.body.id}`)).status === 200);
  check('NO puede editarlo (403)', (await proyR20.patch(P + `/trailers/${soloAV.body.id}`, { titulo: 'Cambiado' })).status === 403);
  check('NO puede quitarlo de Alto Verde ni cargarlo en Alto Verde (403)', (await proyR20.del(P + `/trailers/${soloAV.body.id}/complejos/${AV.id}`)).status === 403 && (await proyR20.post(P + '/trailers', { sucursal_id: AV.id, dcp: 'OTRO_TLR_F' })).status === 403);
  check('el Supervisor de Alto Verde tampoco edita uno que solo tiene Ruta 20', await (async () => {
    const r = (await sup.get(P + `/trailers?sucursal_id=${AV.id}&todos=1&q=pelicula%20000`)).body;
    return r.total === 1 && !r.items[0].complejos.includes(AV.id) && (await sup.patch(P + `/trailers/${r.items[0].id}`, { duracion: '9:00' })).status === 403;
  })());
  check('sí puede sumarlo a su propio complejo', (await proyR20.post(P + '/trailers', { sucursal_id: R20.id, dcp: 'SOLOAV_TLR-1_F_ES-XX_51_2K' })).body.sumado === true);
  check('"todos" no abre los complejos ajenos: sin su sucursal sigue dando 403, y el Staff no entra', (await proyR20.get(P + `/trailers?sucursal_id=${AV.id}&todos=1`)).status === 403 && (await staff.get(P + `/trailers?sucursal_id=${AV.id}&todos=1`)).status === 403);

  // -------------------------------------------------------------------
  titulo('R2 · 1. Reportes > Proyección');
  const PROY = ['proy_equipos', 'proy_trailers', 'proy_publicidades', 'proy_discos', 'proy_servidores', 'proy_lamparas', 'proy_limpieza'];
  const mods = async (u) => (await u.get('/api/reports/modules')).body;
  const mProy = await mods(proy); const mStaff = await mods(staff); const mSup = await mods(sup); const mMant = await mods(gmant);
  check('Proyeccionista: ve los 10 reportes de Proyección (los 7 de R2 más Anomalías, Pósters y Carga de DCP) y ningún otro', PROY.every((m) => mProy.includes(m)) && mProy.includes('proy_anomalias') && mProy.includes('proy_posters') && mProy.includes('proy_dcp') && mProy.length === 10, mProy);
  check('Staff de Operaciones y Gerente de Mantenimiento: no ven ninguno de Proyección', !mStaff.some((m) => m.startsWith('proy_')) && !mMant.some((m) => m.startsWith('proy_')), [mStaff, mMant]);
  check('Supervisor, Gerente, Directora y Admin: los 10 de Proyección, además de los que ya tenían', PROY.every((m) => mSup.includes(m)) && mSup.includes('operaciones') && (await mods(ger)).filter((m) => m.startsWith('proy_')).length === 10 && (await mods(dir)).filter((m) => m.startsWith('proy_')).length === 10 && (await mods(adm)).includes('ranking'));
  const st = []; for (const m of PROY) { st.push((await staff.get(`/api/reports/data?module=${m}`)).status); st.push((await excel(staff, `module=${m}`)).status); st.push((await gmant.get(`/api/reports/data?module=${m}`)).status); }
  check('Staff y Gerente de Mantenimiento: 403 al pedir o exportar cualquiera de los 7', st.every((s) => s === 403), st.join(','));
  const datos = async (u, q) => (await u.get(`/api/reports/data?${q}`)).body;
  const hojas = {};
  for (const m of PROY) hojas[m] = await datos(proy, `module=${m}`);
  const nombres = (m) => hojas[m].sheets.map((s) => s.name).join(' | ');
  check('cada área devuelve sus hojas', nombres('proy_equipos') === 'Equipos' && nombres('proy_trailers') === 'Trailers' && nombres('proy_publicidades') === 'Aviso | Publicidades' && nombres('proy_discos') === 'Discos | Trailers de cada disco' && nombres('proy_servidores') === 'Espacio por servidor | Contenido actual | Autorizados y borrados' && nombres('proy_lamparas') === 'Estado actual | Controles | Cambios de lámpara' && nombres('proy_limpieza') === 'Estado por sala | Limpiezas', PROY.map(nombres));
  const col = (sheet, name) => sheet.header.indexOf(name);
  const eq = hojas.proy_equipos.sheets[0];
  check('Equipos: ficha por complejo y sala (Sala 2 de Alto Verde: Barco DP2K-32B, Dolby IMS 3000, 13,9 m)', eq.rows.some((r) => r[col(eq, 'Sala')] === 'Sala 2' && r[col(eq, 'Proyector')] === 'Barco DP2K-32B' && r[col(eq, 'Servidor')] === 'Dolby IMS 3000' && r[col(eq, 'Pantalla (m)')] === 13.9) && eq.rows.every((r) => r[0] === 'Alto Verde'), eq.rows.map((r) => r.slice(0, 3)));
  const tr = hojas.proy_trailers.sheets[0];
  check('Trailers: duración, formato y en qué complejos está', tr.rows.length >= 7 && tr.rows.every((r) => /Alto Verde/.test(r[col(tr, 'Complejos que lo tienen')])) && tr.rows.some((r) => r[col(tr, 'Duración')] === '2:31' && r[col(tr, 'Formato')] === '3D · Dob.'), tr.rows.slice(0, 2));
  const pub = (await datos(proyAG, 'module=proy_publicidades')).sheets;
  const fila30 = pub[1].rows.find((r) => r[1] === 'R2 treinta'); const fila15 = pub[1].rows.find((r) => r[1] === 'R2 quince');
  check('Publicidades: vigencia, estado, duración y si excede los 15"', pub[1].header.includes('Excede los 15"') && fila30[col(pub[1], 'Excede los 15"')] === 'Sí' && fila30[col(pub[1], 'Estado')] === 'Vigente' && fila30[col(pub[1], 'Duración (seg)')] === 30 && fila15[col(pub[1], 'Excede los 15"')] === 'No', [pub[1].header, fila30]);
  check('Publicidades: aviso con la cantidad que excede los 15 segundos', /exceden los 15 segundos/.test(pub[0].rows[0][0]) && pub[0].rows[0][1] === (await proyAG.get(P + `/publicidades?sucursal_id=${AG.id}`)).body.contadores.exceden, pub[0].rows);
  const dsc = hojas.proy_discos.sheets;
  check('Trailers por disco: discos recibidos, trailers que traían y cuáles se descargaron', dsc[0].rows.length === 1 && dsc[0].rows[0][col(dsc[0], 'Trailers')] === 6 && dsc[0].rows[0][col(dsc[0], 'Descargados')] === 4 && dsc[1].rows.length === 6 && dsc[1].rows.filter((r) => r[col(dsc[1], '¿Se descargó?')] === 'Descargado').length === 4 && dsc[1].rows.some((r) => r[col(dsc[1], 'Motivo')] === 'sin espacio'), dsc[0].rows);
  const srv = hojas.proy_servidores.sheets;
  // El servidor se nombra "Sala 1 · <modelo del servidor>" o, sin modelo cargado, "Servidor sala 1" (ajustes dic. 2026).
  const sala1 = srv[0].rows.find((r) => String(r[1]).split(' · ')[0] === 'Sala 1' || r[1] === 'Servidor sala 1');
  check('Servidores: espacio libre por servidor', srv[0].rows.length === 8 && sala1[col(srv[0], 'Capacidad (GB)')] === 1844 && sala1[col(srv[0], 'Libre (GB)')] === 592, sala1);
  check('Servidores: qué se autorizó borrar, quién y cuándo, y qué se borró', srv[2].rows.some((r) => r[col(srv[2], 'Estado')] === 'Borrado' && r[col(srv[2], 'Autorizó')] === ger.user.name && r[col(srv[2], 'Lo borró')] === proy.user.name && /^\d\d\/\d\d\/\d{4}$/.test(r[col(srv[2], 'Autorizado el')]) && /^\d\d\/\d\d\/\d{4}$/.test(r[col(srv[2], 'Borrado el')])) && srv[2].rows.some((r) => r[col(srv[2], 'Estado')] === 'Pendiente de borrar'), srv[2].rows);
  const lam = hojas.proy_lamparas.sheets;
  check('Lámparas: horas usadas y restantes por equipo', lam[0].rows.some((r) => r[col(lam[0], 'Estado')] === 'Cambiar pronto' && r[col(lam[0], 'Horas restantes')] === 90) && lam[0].rows.some((r) => r[col(lam[0], 'Estado')] === 'Sin dato'), lam[0].rows.map((r) => r.slice(1, 8)));
  check('Lámparas: historial de controles y cambios de lámpara', lam[1].rows.length >= 8 && lam[2].rows.length === 1 && lam[2].rows[0][col(lam[2], 'Vida útil (h)')] === 1500, [lam[1].rows.length, lam[2].rows]);
  const lim = hojas.proy_limpieza.sheets;
  check('Limpieza: estado por sala con atrasos, y quién hizo cada limpieza', lim[0].rows.some((r) => r[col(lim[0], 'Filtros: estado')] === 'Vencida' && Number(r[col(lim[0], 'Filtros: días de atraso')]) > 0) && lim[1].rows.length >= 3 && lim[1].rows.every((r) => r[col(lim[1], 'Quién la hizo')]), lim[0].rows.map((r) => r.slice(1, 13)));
  // Alcance y filtros
  const ajeno = await datos(proy, `module=proy_equipos&sucursal_id=${AG.id}`);
  check('Proyeccionista de Alto Verde pidiendo Alta Gracia: reporte vacío con aviso (no ve datos ajenos)', ajeno.sheets[0].rows.length === 0 && /No tenés acceso/.test(ajeno.sheets[0].empty), ajeno.sheets[0]);
  const eqAdm = (await datos(adm, 'module=proy_equipos')).sheets[0]; const eqGer = (await datos(ger, 'module=proy_equipos')).sheets[0];
  const comp = (s) => [...new Set(s.rows.map((r) => r[0]))].sort().join(',');
  check('Admin sin elegir complejo: todos; Gerente: solo sus sucursales', comp(eqAdm) === 'Alta Gracia,Alto Verde,Ruta 20' && comp(eqGer) === 'Alto Verde,Ruta 20', [comp(eqAdm), comp(eqGer)]);
  check('filtro por complejo', comp((await datos(adm, `module=proy_equipos&sucursal_id=${R20.id}`)).sheets[0]) === 'Ruta 20' && (await datos(adm, `module=proy_equipos&sucursal_id=${C60.id}`)).sheets[0].rows.length === 0);
  const fDisc = await datos(proy, `module=proy_discos&from=${dia(-1)}&to=${dia(0)}`); const fDisc2 = await datos(proy, `module=proy_discos&from=${dia(-5)}&to=${dia(0)}`);
  check('filtro por fechas (ingreso del disco)', fDisc.sheets[0].rows.length === 0 && fDisc2.sheets[0].rows.length === 1);
  const fLam = await datos(proy, `module=proy_lamparas&from=${HOY}&to=${HOY}`);
  check('filtro por fechas en Lámparas: solo los controles de hoy; el estado actual se muestra siempre', fLam.sheets[1].rows.length >= 1 && fLam.sheets[1].rows.every((r) => r[4] === dia(0).split('-').reverse().join('/')) && fLam.sheets[0].rows.length === lam[0].rows.length, fLam.sheets[1].rows);
  const fPub = await datos(proyAG, `module=proy_publicidades&from=${dia(100)}&to=${dia(120)}`);
  check('filtro por fechas en Publicidades: vigencia que toca el período', fPub.sheets[1].rows.length === 0);
  const bq = await datos(proy, `module=proy_trailers&q=${encodeURIComponent('NOCHE-estrelláda')}`);
  check('búsqueda sin importar mayúsculas, tildes ni guiones', bq.sheets[0].rows.length >= 1 && bq.sheets[0].rows.every((r) => /noche estrellada|NOCHEESTR/i.test(r.join(' '))) && bq.sheets[0].rows.length < tr.rows.length, bq.sheets[0].rows.map((r) => r[1]));
  // Exportación
  await dir.post(P + '/publicidades', { nombre: '=HYPERLINK("http://malo","clic")', anunciante: '+54 351 000', duracion: 15, desde: dia(-1), hasta: dia(20), complejos: [{ sucursal_id: C60.id }] });
  const x = await excel(dir, `module=proy_publicidades&sucursal_id=${C60.id}`);
  let wb = null; try { wb = readWorkbookBuffer(x.buf); } catch (e) { wb = { error: e.message, sheets: [] }; }
  const celdas = wb.sheets.length > 1 ? wb.sheets[1].rows.flatMap((r) => r.cells).filter((c) => typeof c === 'string') : [];
  check('exportar a Excel: archivo .xlsx con las mismas hojas', x.status === 200 && /spreadsheetml/.test(x.tipo) && wb.sheets.map((s) => s.name).join(' | ') === 'Aviso | Publicidades', [x.status, x.tipo, wb.error || wb.sheets.map((s) => s.name)]);
  check('exportación sin inyección de fórmulas: lo que empieza con = o + sale como texto', celdas.some((c) => c.startsWith("'=HYPERLINK")) && celdas.some((c) => c.startsWith("'+54")) && !celdas.some((c) => /^[=+]/.test(c)), celdas.filter((c) => /HYPERLINK|\+54/.test(c)));
  const exps = []; for (const m of PROY) { const e = await excel(proy, `module=${m}`); let n = 0; try { n = readWorkbookBuffer(e.buf).sheets.length; } catch { n = -1; } exps.push(`${e.status}:${n}`); }
  check('los 7 reportes se exportan (Proyeccionista)', exps.join(',') === '200:1,200:1,200:2,200:2,200:3,200:3,200:2', exps.join(','));

  console.log(`\nRESULTADO API R2: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
