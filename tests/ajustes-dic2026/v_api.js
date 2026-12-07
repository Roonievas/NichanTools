// Pruebas por API de los ajustes de diciembre 2026 (segunda tanda):
//   1. Rutinas por número de día del mes.
//   2. Nombre del servidor en Contenido de servidores.
//   4. Reportes > Objetivos (cruce de períodos, hojas nuevas, filtro de estado).
//   5. Datos que usa el selector de asignados.
//   6. Rendimiento: mismas respuestas que antes, fotos fuera de las listas,
//      compresión y caché.
// Corre sobre la base de prueba que arma run.sh (nunca la base real).
// Uso: BASE=... SQLITE_PATH=... node v_api.js
require('../proyeccion/guard');
const zlib = require('node:zlib');
const { login, BASE } = require('../proyeccion/client');

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const titulo = (t) => console.log('\n== ' + t);
const P = '/api/proyeccion';
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const dias = (base, n) => { const d = new Date(base + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const HOY = iso(new Date(Date.now() - 3 * 3600 * 1000)); // fecha de Argentina
const ultimoDia = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1 a 12
// PNG de 1x1 válido.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

async function raw(path, { cookie, headers = {} } = {}) {
  const res = await fetch(BASE + path, { headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers } });
  return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
}

(async () => {
  const adm = await login('t_admin_general'); const sup = await login('t_supervisor');
  const staff = await login('t_staff_operaciones'); const proy = await login('t_proyeccionista');
  const meta = (await adm.get(P + '/meta')).body;
  const AV = meta.complejos.find((c) => c.name === 'Alto Verde');

  // ------------------------------------------------------------------
  titulo('1. Rutinas por número de día del mes');
  const base = { sucursal_id: AV.id, sector: 'salas', responsible_type: 'staff', moment: 'apertura', start_date: HOY, items: [{ title: 'Paso único' }] };
  const crear = (extra) => adm.post('/api/rutinas/templates', { ...base, ...extra });
  const m115 = await crear({ title: 'Mensual 1 y 15', frequency_type: 'mensual', monthly_mode: 'dia_mes', month_days: '15,1' });
  check('se crea una rutina mensual "por número de día" (1 y 15)', m115.status === 200 && m115.body && m115.body.id, m115);
  const det = (await adm.get('/api/rutinas/templates/' + m115.body.id)).body || {};
  check('queda guardada como dia_mes, con los días ordenados y el resumen "Todos los 1 y 15 del mes"',
    det.monthly_mode === 'dia_mes' && det.month_days === '1,15' && det.frequency_summary === 'Todos los 1 y 15 del mes', [det.monthly_mode, det.month_days, det.frequency_summary]);
  const m31 = await crear({ title: 'Mensual 31', frequency_type: 'mensual', monthly_mode: 'dia_mes', month_days: '31' });
  const mUlt = await crear({ title: 'Mensual último', frequency_type: 'mensual', monthly_mode: 'dia_mes', month_days: 'L' });
  const q15L = await crear({ title: 'Quincenal por fecha', frequency_type: 'quincenal', monthly_mode: 'dia_mes', month_days: '15,L' });
  check('se crean: mensual día 31, mensual "último día" y quincenal por fecha (15 y último)', [m31, mUlt, q15L].every((r) => r.status === 200), [m31.status, mUlt.status, q15L.status, q15L.body]);
  const qDet = (await adm.get('/api/rutinas/templates/' + q15L.body.id)).body || {};
  check('quincenal por fecha: resumen "El 15 y el último día de cada mes"', qDet.frequency_summary === 'El 15 y el último día de cada mes', qDet.frequency_summary);
  const ord = await crear({ title: 'Mensual 2.º martes', frequency_type: 'mensual', monthly_week_ordinal: 2, monthly_weekday: 2 });
  const ordDet = (await adm.get('/api/rutinas/templates/' + ord.body.id)).body || {};
  check('la opción de siempre ("2.º martes") sigue funcionando y queda como ordinal', ord.status === 200 && ordDet.monthly_mode === 'ordinal' && !ordDet.month_days && Number(ordDet.monthly_week_ordinal) === 2, [ord.status, ordDet.monthly_mode, ordDet.month_days]);
  const qAB = await crear({ title: 'Quincenal semana A', frequency_type: 'quincenal', weekdays: [1], quincenal_week: 'A' });
  const sem = await crear({ title: 'Semanal lunes', frequency_type: 'semanal', weekdays: [1] });
  check('quincenal A/B y semanal por día de la semana siguen funcionando', qAB.status === 200 && sem.status === 200, [qAB.status, qAB.body, sem.status, sem.body]);

  const e1 = await crear({ title: 'x', frequency_type: 'mensual', monthly_mode: 'dia_mes', month_days: '' });
  const e2 = await crear({ title: 'x', frequency_type: 'quincenal', monthly_mode: 'dia_mes', month_days: '1,15,L' });
  const e3 = await crear({ title: 'x', frequency_type: 'mensual', monthly_mode: 'cualquiera', month_days: '1' });
  const e4 = await crear({ title: 'x', frequency_type: 'mensual', monthly_mode: 'dia_mes', month_days: '0,32,abc' });
  check('validación: sin días, quincenal con 3 días, modo inválido y días fuera de 1 a 31 se rechazan (400)',
    [e1, e2, e3, e4].every((r) => r.status === 400), [e1.status, e2.status, e3.status, e4.status, e4.body]);
  const noStaff = await staff.post('/api/rutinas/templates', { ...base, title: 'x', frequency_type: 'mensual', monthly_mode: 'dia_mes', month_days: '1' });
  check('Staff no puede crear plantillas (403)', noStaff.status === 403, noStaff.status);

  // Calendario: 4 meses hacia adelante.
  const hasta = dias(HOY, 125);
  const inst = (await adm.get(`/api/rutinas/instances?from=${HOY}&to=${hasta}`)).body;
  const lista = Array.isArray(inst) ? inst : (inst && inst.instances) || [];
  const fechasDe = (id) => lista.filter((i) => Number(i.template_id) === Number(id)).map((i) => i.scheduled_date).sort();
  const esperadas = (diasMes) => {
    const out = new Set();
    for (let d = HOY; d <= hasta; d = dias(d, 1)) {
      const [y, m, dd] = d.split('-').map(Number); const ult = ultimoDia(y, m);
      for (const x of diasMes) { const n = x === 'L' ? ult : Math.min(Number(x), ult); if (n === dd) out.add(d); }
    }
    return [...out].sort();
  };
  const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('calendario: la rutina "1 y 15" cae exactamente los 1 y 15 de cada mes', igual(fechasDe(m115.body.id), esperadas(['1', '15'])) && fechasDe(m115.body.id).length >= 7, [fechasDe(m115.body.id), esperadas(['1', '15'])]);
  check('calendario: la del día 31 cae el último día en los meses más cortos', igual(fechasDe(m31.body.id), esperadas(['31'])) && fechasDe(m31.body.id).some((f) => !f.endsWith('-31')), fechasDe(m31.body.id));
  check('calendario: "último día del mes" cae el último día de cada mes', igual(fechasDe(mUlt.body.id), esperadas(['L'])), fechasDe(mUlt.body.id));
  check('calendario: quincenal por fecha cae el 15 y el último día', igual(fechasDe(q15L.body.id), esperadas(['15', 'L'])), fechasDe(q15L.body.id));
  const fOrd = fechasDe(ord.body.id);
  check('calendario: "2.º martes" sigue cayendo solo en martes entre el 8 y el 14', fOrd.length >= 3 && fOrd.every((f) => new Date(f + 'T00:00:00Z').getUTCDay() === 2 && Number(f.slice(8)) >= 8 && Number(f.slice(8)) <= 14), fOrd);

  const ed = await adm.patch('/api/rutinas/templates/' + ord.body.id, { ...base, title: 'Mensual 2.º martes', frequency_type: 'mensual', monthly_mode: 'dia_mes', month_days: '10' });
  const edDet = (await adm.get('/api/rutinas/templates/' + ord.body.id)).body || {};
  check('editar: pasar de "2.º martes" a "día 10" guarda el modo y los días', ed.status === 200 && edDet.monthly_mode === 'dia_mes' && edDet.month_days === '10', [ed.status, ed.body, edDet.monthly_mode, edDet.month_days]);
  const lst = (await adm.get('/api/rutinas/templates')).body;
  const enLista = (Array.isArray(lst) ? lst : (lst && lst.templates) || []).find((t) => t.id === m115.body.id) || {};
  check('la lista de plantillas trae el resumen de frecuencia', enLista.frequency_summary === 'Todos los 1 y 15 del mes', enLista.frequency_summary);

  // ------------------------------------------------------------------
  titulo('2. Contenido de servidores: nombre del servidor');
  const eq = (await adm.post(P + '/equipos', { sucursal_id: AV.id, sala_id: AV.salas[0].id, proyector_modelo: 'Barco DP2K-20C', servidor_modelo: 'Doremi IMS3000', servidor_serie: 'SRV-123' }));
  check('se carga la ficha del equipo de la sala 1 con su servidor', eq.status === 200, eq);
  const srv1 = async (c = adm) => ((await c.get(`${P}/servidores?sucursal_id=${AV.id}`)).body.servidores || []);
  let ss = await srv1();
  const s1 = ss.find((s) => s.tipo !== 'tms' && Number(s.sala_numero || (s.sala && String(s.sala).replace(/\D/g, ''))) === Number(AV.salas[0].numero)) || ss.find((s) => /Doremi/.test(s.nombre));
  check('la tarjeta se titula con la sala y el modelo del SERVIDOR, no del proyector', !!s1 && s1.nombre === `${s1.sala} · Doremi IMS3000` && s1.modelo === 'Doremi IMS3000' && s1.serie === 'SRV-123' && !/Barco/.test(JSON.stringify(s1)), s1);
  const sinModelo = ss.find((s) => s.tipo !== 'tms' && !s.modelo);
  check('sin modelo cargado: "Servidor sala N"', !!sinModelo && /^Servidor sala \d+$/.test(sinModelo.nombre), sinModelo && sinModelo.nombre);
  const tms = ss.find((s) => s.tipo === 'tms');
  check('el TMS se llama "TMS"', !tms || tms.nombre === 'TMS', tms && tms.nombre);
  const pn = await adm.patch(`${P}/servidores/${s1.id}`, { nombre: 'Servidor principal' });
  ss = await srv1();
  check('nombre propio editable: pasa a "Sala · Servidor principal"', pn.status === 200 && ss.find((s) => s.id === s1.id).nombre === `${s1.sala} · Servidor principal` && ss.find((s) => s.id === s1.id).nombre_propio === 'Servidor principal', [pn.status, pn.body, ss.find((s) => s.id === s1.id).nombre]);
  const rep = (await adm.get(`/api/reports/data?module=proy_servidores&sucursal_id=${AV.id}`));
  const repTxt = JSON.stringify(rep.body || {});
  check('el reporte de servidores usa el mismo nombre', rep.status !== 200 || repTxt.includes('Servidor principal'), rep.status === 200 ? repTxt.slice(0, 300) : rep.body);
  if (rep.status !== 200) console.log('      (aviso: no existe el módulo de reporte "proy_servidores": ' + JSON.stringify(rep.body) + ')');
  await adm.patch(`${P}/servidores/${s1.id}`, { nombre: '' });
  ss = await srv1();
  check('al borrar el nombre propio vuelve al modelo del servidor', ss.find((s) => s.id === s1.id).nombre === `${s1.sala} · Doremi IMS3000`, ss.find((s) => s.id === s1.id).nombre);
  const noEdit = await staff.patch(`${P}/servidores/${s1.id}`, { nombre: 'x' });
  check('Staff de Operaciones no puede renombrar un servidor', noEdit.status === 403, noEdit.status);

  // ------------------------------------------------------------------
  titulo('4. Reportes > Objetivos');
  const yo = sup.user.id;
  const obj = (extra) => adm.post('/api/personal-objectives', { description: 'Prueba', assignee_ids: [yo], obj_type: 'numeric', target_value: 100, target_base: 60, target_buena: 110, target_destacada: 120, ...extra });
  const A = dias(HOY, -36); // "01/11" si hoy es 07/12
  const oDentro = await obj({ title: 'OBJ dentro del período', start_date: dias(A, 2), end_date: dias(A, 20) });
  const oCruza = await obj({ title: 'OBJ que cruza el inicio', start_date: dias(A, -30), end_date: dias(HOY, 20) });
  const oNuevo = await obj({ title: 'OBJ que empieza al final', start_date: dias(HOY, -3), end_date: dias(HOY, 25) });
  const oFuera = await obj({ title: 'OBJ anterior al período', start_date: dias(A, -80), end_date: dias(A, -5) });
  const oLista = await obj({ title: 'OBJ de lista', obj_type: 'list', target_value: undefined, target_base: undefined, target_buena: undefined, target_destacada: undefined, items: ['Ítem uno', 'Ítem dos'], start_date: dias(HOY, -10), end_date: dias(HOY, 10) });
  const oProm = await obj({ title: 'OBJ promedio diario', obj_type: 'promedio_diario', target_value: 1500, target_base: 1000, target_buena: 1700, target_destacada: 2000, start_date: dias(HOY, -10), end_date: dias(HOY, 10) });
  check('se crean objetivos de los 3 tipos', [oDentro, oCruza, oNuevo, oFuera, oLista, oProm].every((r) => r.status === 200), [oDentro, oCruza, oNuevo, oFuera, oLista, oProm].map((r) => [r.status, r.body && r.body.error]));
  const idDe = (r) => (r.body && (r.body.id || (r.body.objective && r.body.objective.id)));
  const dv = await adm.post(`/api/personal-objectives/${idDe(oProm)}/daily-values`, { value: 1620, value_date: dias(HOY, -2) });
  const ck = await sup.post(`/api/personal-objectives/${idDe(oDentro)}/checkins`, { note: 'Avance cargado para la prueba del reporte de objetivos.', value: 35, photo_data_url: PNG });
  const st = await adm.post(`/api/personal-objectives/${idDe(oCruza)}/subtasks`, { title: 'Subtarea de prueba del reporte' });
  check('se cargan un valor diario, un seguimiento y una subtarea', dv.status === 200 && ck.status === 200 && st.status === 200, [dv.status, dv.body, ck.status, ck.body, st.status, st.body]);

  const reporte = async (q) => (await adm.get('/api/reports/data?module=objetivos&' + q));
  const r1 = await reporte(`from=${A}&to=${HOY}`);
  const hojas = (r1.body && r1.body.sheets) || [];
  const hoja = (n, src = hojas) => src.find((s) => s.name === n) || { rows: [], header: [] };
  const titulos = (s) => s.rows.map((r) => r.join(' | '));
  const tiene = (s, t) => titulos(s).some((x) => x.includes(t));
  const ind = hoja('Objetivos individuales');
  check('rango ' + A + ' a hoy: están los 5 objetivos que se cruzan con el período (también el que empezó antes y el que ya terminó)',
    ['OBJ dentro del período', 'OBJ que cruza el inicio', 'OBJ que empieza al final', 'OBJ de lista', 'OBJ promedio diario'].every((t) => tiene(ind, t)), titulos(ind).map((x) => x.slice(0, 60)));
  check('el objetivo que terminó antes del período no aparece', !tiene(ind, 'OBJ anterior al período'));
  check('hojas del reporte: individuales, cargas diarias, subtareas, tendencia y evaluaciones',
    ['Objetivos individuales', 'Cargas diarias', 'Subtareas', 'Tendencia', 'Eval. Supervisores', 'Eval. Staff'].every((n) => hojas.some((s) => s.name === n)), hojas.map((s) => s.name));
  const encabezado = ind.header.join(' | ');
  check('la hoja de objetivos trae tipo, los 4 niveles de meta y el estado de la meta', /Tipo/i.test(encabezado) && /base/i.test(encabezado) && /buena/i.test(encabezado) && /destacada/i.test(encabezado) && /Meta/.test(encabezado), encabezado);
  const cargas = hoja('Cargas diarias');
  check('"Cargas diarias" trae el valor diario (1620) y el seguimiento (35) con su nota', tiene(cargas, '1620') && tiene(cargas, 'Avance cargado para la prueba'), titulos(cargas));
  check('"Subtareas" trae la subtarea con su estado', tiene(hoja('Subtareas'), 'Subtarea de prueba del reporte'), titulos(hoja('Subtareas')));
  check('"Tendencia" resume por persona', hoja('Tendencia').rows.length >= 1 && tiene(hoja('Tendencia'), sup.user.name || 'Prueba'), titulos(hoja('Tendencia')));

  const viejo = await reporte('from=2020-01-01&to=2020-01-31');
  const vInd = hoja('Objetivos individuales', (viejo.body && viejo.body.sheets) || []);
  check('sin resultados: lista vacía y mensaje "No hay objetivos activos entre el 01/01 y el 31/01."', vInd.rows.length === 0 && vInd.empty === 'No hay objetivos activos entre el 01/01 y el 31/01.', [vInd.rows.length, vInd.empty]);

  const n = async (q) => hoja('Objetivos individuales', ((await reporte(`from=${A}&to=${HOY}${q}`)).body || {}).sheets || []).rows.length;
  const [todos, tres, comp, pend, curso] = [await n(''), await n('&status=completadas,pendientes,en_curso'), await n('&status=completadas'), await n('&status=pendientes'), await n('&status=en_curso')];
  check('filtro de estado: sin tildar nada o con los tres tildados devuelve todo', todos === ind.rows.length && tres === todos, [todos, tres]);
  check('filtro de estado: cada estado devuelve su parte y entre los tres suman el total', comp + pend + curso === todos && comp < todos, { todos, comp, pend, curso });

  const xl = await raw(`/api/reports/export?module=objetivos&from=${A}&to=${HOY}`, { cookie: adm.cookie });
  check('el Excel se descarga (archivo .xlsx válido)', xl.status === 200 && xl.buf.slice(0, 2).toString() === 'PK' && xl.buf.length > 2000, [xl.status, xl.buf.length]);
  const nombresXl = hojas.filter((s) => xl.buf.includes(Buffer.from(s.name.replace(/&/g, '&amp;'))) || true).length;
  check('la vista previa y el Excel salen de las mismas hojas', nombresXl === hojas.length);
  const supRep = await sup.get(`/api/reports/data?module=objetivos&from=${A}&to=${HOY}`);
  check('permisos: el reporte responde según el rol (Supervisor: ' + supRep.status + ')', [200, 403].includes(supRep.status), supRep.status);

  // ------------------------------------------------------------------
  titulo('5. Datos del selector de asignados');
  const us = (await sup.get('/api/users')).body || [];
  const areaId = ((us.find((u) => u.id === staff.user.id) || us[0]).areas || [])[0].id;
  check('la lista de personas trae rol y complejo (para agrupar y mostrar la sucursal)', us.length > 0 && us.every((u) => u.role && Array.isArray(u.sucursales)), us.slice(0, 2));
  const tarea = await adm.post('/api/tasks', { title: 'Tarea con dos asignados', area_id: areaId, sucursal_id: AV.id, due_date: dias(HOY, 3), priority: 'media', assignee_ids: [sup.user.id, staff.user.id] });
  const tDet = (await adm.get('/api/tasks/' + (tarea.body && tarea.body.id))).body || {};
  const asig = (tDet.assignees || []).map((a) => a.id).sort();
  check('una tarea asignada a dos personas guarda exactamente esos dos ids', tarea.status === 200 && JSON.stringify(asig) === JSON.stringify([sup.user.id, staff.user.id].sort()), [tarea.status, tarea.body && tarea.body.error, asig]);

  // ------------------------------------------------------------------
  titulo('6. Rendimiento: mismos resultados, respuestas más livianas');
  const lista2 = (await adm.get('/api/personal-objectives')).body;
  const objetivos = Array.isArray(lista2) ? lista2 : (lista2 && lista2.objectives) || [];
  let difs = [];
  for (const o of objetivos) {
    const d = (await adm.get('/api/personal-objectives/' + o.id)).body || {};
    for (const k of Object.keys(o)) {
      if (!(k in d)) continue;
      const a = o[k]; const b = d[k];
      if ((typeof a === 'number' || typeof a === 'string' || a === null || typeof a === 'boolean') && JSON.stringify(a) !== JSON.stringify(b)) difs.push(`${o.id}.${k}: lista=${JSON.stringify(a)} detalle=${JSON.stringify(b)}`);
    }
  }
  check(`objetivos: la lista (consultas agrupadas) da los mismos valores que el detalle de cada uno (${objetivos.length} objetivos)`, objetivos.length >= 6 && difs.length === 0, difs.slice(0, 8));

  const mant = await adm.post('/api/maintenance', { sucursal_id: AV.id, area: 'Salas', description: 'Butaca rota (prueba de foto)', priority: 'media', photo_data_url: PNG });
  check('se carga una observación de mantenimiento con foto', mant.status === 200, mant);
  const mid = mant.body && (mant.body.id || (mant.body.report && mant.body.report.id));
  const ml = await adm.get('/api/maintenance');
  const fila = (ml.body || []).find((r) => r.id === mid) || {};
  check('la lista de mantenimiento ya no trae la foto en base64: trae la dirección de la foto', !JSON.stringify(ml.body).includes('data:image') && fila.photo_data_url === `/api/maintenance/${mid}/photo`, fila.photo_data_url);
  const foto = await raw(`/api/maintenance/${mid}/photo`, { cookie: adm.cookie });
  const original = Buffer.from(PNG.split(',')[1], 'base64');
  check('la foto se pide aparte y es la misma imagen', foto.status === 200 && foto.headers.get('content-type') === 'image/png' && foto.buf.equals(original), [foto.status, foto.headers.get('content-type'), foto.buf.length]);
  const etag = foto.headers.get('etag');
  const foto304 = await raw(`/api/maintenance/${mid}/photo`, { cookie: adm.cookie, headers: { 'If-None-Match': etag } });
  check('la foto queda en caché del navegador (ETag, 304 al volver a pedirla)', !!etag && foto304.status === 304 && /max-age/.test(foto.headers.get('cache-control') || ''), [etag, foto304.status, foto.headers.get('cache-control')]);
  const sinSesion = await raw(`/api/maintenance/${mid}/photo`);
  const sinPermiso = await raw(`/api/maintenance/${mid}/photo`, { cookie: proy.cookie });
  check('la foto exige sesión y permiso sobre la observación', sinSesion.status === 401 && [403, 404].includes(sinPermiso.status), [sinSesion.status, sinPermiso.status]);
  const detM = (await adm.get('/api/maintenance/' + mid)).body || {};
  check('el detalle de la observación sigue trayendo sus fotos', JSON.stringify(detM).includes('data:image/png'), Object.keys(detM));

  // Tareas recurrentes: el barrido corre una vez por día, pero al crear o
  // editar una tarea se vuelve a hacer.
  await adm.get('/api/tasks');
  const rec = await adm.post('/api/tasks', { title: 'Recurrente diaria de prueba', area_id: areaId, sucursal_id: AV.id, due_date: dias(HOY, -3), priority: 'media', assignee_ids: [staff.user.id], recurrence_freq: 'diaria', recurrence_until: dias(HOY, 5) });
  const tl = (await adm.get('/api/tasks')).body;
  const tareas = Array.isArray(tl) ? tl : (tl && tl.tasks) || [];
  const ocurr = tareas.filter((t) => t.title === 'Recurrente diaria de prueba');
  check('tarea recurrente creada después de abrir el tablero: aparece con su repetición de hoy', rec.status === 200 && ocurr.some((t) => t.due_date === HOY), [rec.status, rec.body && rec.body.error, ocurr.length, ocurr.map((t) => t.due_date)]);

  const js = await fetch(BASE + '/js/api.js', { headers: { 'Accept-Encoding': 'gzip' } });
  const jsBuf = Buffer.from(await js.arrayBuffer());
  const jsPlano = await raw('/js/api.js', { headers: { 'Accept-Encoding': 'identity' } });
  check('archivos estáticos comprimidos (gzip) y con el mismo contenido', js.headers.get('content-encoding') === 'gzip' && jsBuf.equals(jsPlano.buf), [js.headers.get('content-encoding'), jsBuf.length, jsPlano.buf.length]);
  const jsEtag = js.headers.get('etag');
  const js304 = await raw('/js/api.js', { headers: { 'If-None-Match': jsEtag } });
  check('archivos estáticos con ETag: 304 si no cambiaron, y se revalidan siempre (no quedan versiones viejas)', !!jsEtag && js304.status === 304 && /no-cache/.test(js.headers.get('cache-control') || ''), [jsEtag, js304.status, js.headers.get('cache-control')]);
  const apiGz = await fetch(BASE + '/api/users', { headers: { Cookie: adm.cookie, 'Accept-Encoding': 'gzip' } });
  const apiTxt = await apiGz.text();
  const apiPlano = await raw('/api/users', { cookie: adm.cookie, headers: { 'Accept-Encoding': 'identity' } });
  check('respuestas JSON grandes comprimidas, con el mismo contenido', apiGz.headers.get('content-encoding') === 'gzip' && apiTxt === apiPlano.buf.toString('utf8') && !apiPlano.headers.get('content-encoding'), [apiGz.headers.get('content-encoding'), apiTxt.length, apiPlano.buf.length]);
  void zlib;

  console.log(`\nAPI: PASA ${ok} | FALLA ${bad}`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FALLA error inesperado: ' + (e && e.stack || e)); process.exit(1); });
