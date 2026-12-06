// Ronda C8 (docs/concesiones/PLAN-2.md): motivos, conteos de supervisores,
// justificaciones con foto, aprobación con notificaciones y efecto en los
// números. Corre después de v_reportes.js (usa sus datos de Salsipuedes,
// septiembre de 2026) con el servidor de prueba levantado.
//
// Crea en la base de prueba usuarios acotados a UNA sucursal:
//   j_sup_ss (Supervisor, Salsipuedes), j_sup_av (Supervisor, Alto Verde),
//   j_ger_ss (Gerente de Operaciones, Salsipuedes), j_ger_ag (Gerente de
//   Operaciones, Alta Gracia).
require('./guard');
const path = require('node:path');
const fs = require('node:fs');
const REPO = path.resolve(__dirname, '../..');
const BASE = process.env.BASE || 'http://localhost:3998';
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
const db = require(path.join(REPO, 'src/db'));
const { hashPassword } = require(path.join(REPO, 'src/auth'));
const { readWorkbookBuffer } = require(path.join(REPO, 'src/xlsx-reader'));
const { xlsxRowsToAoa } = require(path.join(REPO, 'src/concesiones-lectura'));

let pasa = 0, falla = 0;
const ok = (c, m, x) => { if (c) { pasa++; console.log('PASA ', m); } else { falla++; console.log('FALLA', m, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } };
const cerca = (a, b, tol = 0.01) => typeof a === 'number' && Math.abs(a - b) <= tol;
async function login(username) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  if (!r.ok) throw new Error('login ' + username);
  const call = async (method, p, data) => {
    const res = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: data !== undefined ? JSON.stringify(data) : undefined });
    const ct = res.headers.get('content-type') || '';
    let body = null;
    if (ct.includes('json')) { try { body = await res.json(); } catch {} } else body = Buffer.from(await res.arrayBuffer());
    return { status: res.status, body };
  };
  return { get: (p) => call('GET', p), post: (p, d) => call('POST', p, d ?? {}), patch: (p, d) => call('PATCH', p, d), del: (p) => call('DELETE', p) };
}
const hojas = (buf) => Object.fromEntries(readWorkbookBuffer(buf).sheets.map((s) => [s.name, xlsxRowsToAoa(s.rows)]));
const fila = (aoa, col, v) => (aoa || []).find((r) => r && r[col] === v);
// Foto de prueba: un JPEG mínimo (la validación mira el contenido real).
const FOTO = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]).toString('base64');
const b64 = (f) => fs.readFileSync(path.join(REPO, 'docs/concesiones/muestras', f)).toString('base64');

async function usuario(username, role, sucId) {
  let u = await db.get('SELECT id FROM users WHERE username = ?', [username]);
  if (!u) {
    const r = await db.run("INSERT INTO users (name, first_name, last_name, username, password_hash, role, must_change_password, birth_date) VALUES (?, ?, ?, ?, ?, ?, 0, '1990-01-01')",
      [username.toUpperCase(), 'J', username.toUpperCase(), username, hashPassword(PASSWORD), role]);
    u = { id: Number(r.lastInsertRowid) };
    await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [u.id, sucId]);
    for (const a of await db.all('SELECT id FROM areas')) await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [u.id, a.id]);
  }
  return Number(u.id);
}

(async () => {
  const admin = await login('t_admin_general');
  const dir = await login('t_directora_operaciones');
  const meta = (await admin.get('/api/concesiones/meta')).body;
  const sid = (cod) => meta.sucursales.find((s) => s.codigo === cod).id;
  const ss = sid('003'), ag = sid('004'), av = sid('001');
  const idSupSS = await usuario('j_sup_ss', 'supervisor', ss);
  await usuario('j_sup_av', 'supervisor', av);
  const idGerSS = await usuario('j_ger_ss', 'gerente_operaciones', ss);
  const idGerAG = await usuario('j_ger_ag', 'gerente_operaciones', ag);
  const supSS = await login('j_sup_ss'), supAV = await login('j_sup_av'), gerSS = await login('j_ger_ss'), gerAG = await login('j_ger_ag');

  // ======================= Motivos =======================
  console.log('== Motivos');
  let jm = (await admin.get('/api/concesiones/just/meta')).body;
  const mot = (n) => jm.motivos.find((m) => m.nombre === n);
  ok(jm.motivos.length === 6 && mot('Error de tickeo').efecto === 'descuenta' && ['Pedido de gerencia', 'Pases cero', 'Entrega de combo', 'Evento', 'Desperdicio'].every((n) => mot(n).efecto === 'clasifica'),
    'carga inicial: 6 motivos; Error de tickeo descuenta, el resto clasifica', jm.motivos);
  const nuevo = await admin.post('/api/concesiones/motivos', { nombre: 'Rotura', efecto: 'clasifica' });
  ok(nuevo.status === 200, 'admin general agrega un motivo');
  ok((await admin.post('/api/concesiones/motivos', { nombre: 'rotura', efecto: 'clasifica' })).status === 400, 'nombre repetido: 400');
  ok((await dir.post('/api/concesiones/motivos', { nombre: 'Otro', efecto: 'clasifica' })).status === 403, 'directora no administra motivos: 403');
  ok((await supSS.patch(`/api/concesiones/motivos/${nuevo.body.id}`, { activo: false })).status === 403, 'supervisor no administra motivos: 403');
  ok((await admin.patch(`/api/concesiones/motivos/${nuevo.body.id}`, { activo: false })).status === 200, 'desactivar un motivo (no se borra)');
  ok(!!(await db.get('SELECT 1 FROM conc_motivos WHERE id = ? AND activo = 0', [nuevo.body.id])), 'el motivo desactivado sigue en la tabla');
  const jmSup = (await supSS.get('/api/concesiones/just/meta')).body;
  ok(!jmSup.motivos.some((m) => m.nombre === 'Rotura') && jmSup.sucursales.map((x) => x.id).join() === String(ss), 'supervisor: ve solo motivos activos y solo su sucursal', jmSup);
  ok(jmSup.permisos.importar && jmSup.permisos.justificar && !jmSup.permisos.aprobar && !jmSup.permisos.completo && !jmSup.permisos.montos, 'supervisor: permisos (importa y justifica; no aprueba ni ve montos)', jmSup.permisos);

  // ======================= Supervisor: acceso y conteo =======================
  console.log('== Supervisor: acceso e importación');
  for (const p of ['/api/concesiones/meta', `/api/concesiones/datos?sucursal_id=${ss}`, '/api/concesiones/cargas', '/api/concesiones/export/costos', `/api/concesiones/export/resumen?sucursal_id=${ss}&desde=2026-09-01&hasta=2026-09-30`, `/api/concesiones/export/reporte?r=stock&sucursales=${ss}&fecha=2026-09-02`, '/api/concesiones/papelera']) {
    ok((await supSS.get(p)).status === 403, `supervisor no ve ${p.split('?')[0]} (403)`);
  }
  let r = await supSS.post('/api/concesiones/importar', { nombre: 'contagem.xls', contenido: b64('contagem_estoque_-_2026-10-29T144317.895.xls') });
  ok(r.status === 403 && /Alto Verde|ALTO VERDE/i.test(r.body.error), 'supervisor de Salsipuedes importa un conteo de Alto Verde: 403', r.body);
  r = await supAV.post('/api/concesiones/importar', { nombre: 'consulta_produtos_anto_2.xls', contenido: b64('consulta_produtos_anto_2.xls') });
  ok(r.status === 403, 'supervisor no importa el catálogo: 403', r.body);
  r = await supAV.post('/api/concesiones/importar', { nombre: 'dashboard_vendas_15.xlsx', contenido: b64('dashboard_vendas_15.xlsx') });
  ok(r.status === 403, 'supervisor no importa ventas: 403', r.body);
  r = await supAV.post('/api/concesiones/importar', { nombre: 'contagem.xls', contenido: b64('contagem_estoque_-_2026-10-29T144317.895.xls') });
  ok(r.status === 200 && r.body.tipo === 'conteo' && r.body.sucursal.id === av && r.body.items === 43, 'supervisor de Alto Verde importa su conteo diario (43 ítems)', r.body);
  const cAV = await supAV.get(`/api/concesiones/just/conteo?sucursal_id=${av}&fecha=2026-10-29`);
  ok(cAV.status === 200 && cAV.body.items.length > 0 && cAV.body.items.every((i) => i.dif !== 0 && i.conteo !== null), 'después de importar: lista de ítems contados con diferencia distinta de 0', cAV.body && cAV.body.items && cAV.body.items.length);
  ok((await supSS.get(`/api/concesiones/just/conteo?sucursal_id=${av}&fecha=2026-10-29`)).status === 403, 'supervisor no ve el conteo de otra sucursal: 403');

  // ======================= Justificar =======================
  console.log('== Justificar');
  const base = { sucursal_id: ss, fecha: '2026-09-02' };
  const tick = mot('Error de tickeo').id, desp = mot('Desperdicio').id;
  ok((await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TI1', motivo_id: tick, cantidad: 1 })).status === 400, 'sin foto: 400');
  ok((await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TI1', motivo_id: tick, cantidad: 1, foto: 'data:image/jpeg;base64,AAAA' })).status === 400, 'foto que no es una imagen: 400');
  ok((await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TI1', motivo_id: tick, cantidad: 2, foto: FOTO })).status === 400, 'cantidad mayor que la diferencia (−1): 400');
  ok((await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TI1', motivo_id: nuevo.body.id, cantidad: 1, foto: FOTO })).status === 400, 'motivo desactivado: 400');
  ok((await supSS.post('/api/concesiones/justificaciones', { sucursal_id: ss, fecha: '2026-09-20', codigo: 'TI1', motivo_id: tick, cantidad: 1, foto: FOTO })).status === 400, 'ítem sin diferencia ese día: 400');
  ok((await supSS.post('/api/concesiones/justificaciones', { sucursal_id: ag, fecha: '2026-09-02', codigo: 'TI1', motivo_id: tick, cantidad: 1, foto: FOTO })).status === 403, 'otra sucursal: 403');
  const antes = (await db.get('SELECT COUNT(*) AS n FROM notifications')).n;
  r = await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TI1', motivo_id: tick, cantidad: 1, comentario: 'se tickeó mal en caja', foto: FOTO, request_token: 'tok-1' });
  ok(r.status === 200 && r.body.id, 'supervisor justifica TI1 (−1) con Error de tickeo y foto: pendiente', r.body);
  const j1 = r.body.id;
  ok((await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TI1', motivo_id: tick, cantidad: 1, foto: FOTO, request_token: 'tok-1' })).body.id === j1, 'doble envío con el mismo token: no duplica');
  ok(Number((await db.get('SELECT COUNT(*) AS n FROM notifications')).n) === Number(antes) + 1, 'se creó una notificación');
  const dest = (await db.all("SELECT nr.user_id FROM notification_recipients nr JOIN notifications n ON n.id = nr.notification_id WHERE n.category = 'concesiones' ORDER BY n.id DESC")).map((x) => Number(x.user_id));
  const notif = async (c) => ((await c.get('/api/notifications')).body || []).filter((n) => n.category === 'concesiones');
  ok((await notif(gerSS)).length === 1 && dest.includes(idGerSS), 'el gerente de Salsipuedes recibe la notificación (y la ve en su bandeja)');
  ok((await notif(gerAG)).length === 0 && !dest.includes(idGerAG), 'el gerente de Alta Gracia no la recibe');
  ok((await notif(admin)).length >= 1, 'el admin general la recibe');
  ok(!dest.includes(idSupSS), 'quien la cargó no se notifica a sí mismo');
  r = await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TI2', motivo_id: desp, cantidad: 1, foto: FOTO });
  const j2 = r.body.id;
  r = await supSS.post('/api/concesiones/justificaciones', { ...base, codigo: 'TB1', motivo_id: desp, cantidad: 2, foto: FOTO });
  ok(r.status === 200, 'justificación parcial: TB1 (−4 ajustado) 2 u', r.body);
  const j3 = r.body.id;
  r = await supSS.post('/api/concesiones/justificaciones', { sucursal_id: ss, fecha: '2026-09-01', codigo: 'TB1', motivo_id: desp, cantidad: 2, foto: FOTO });
  const j4 = r.body.id;
  const cSS = (await supSS.get(`/api/concesiones/just/conteo?sucursal_id=${ss}&fecha=2026-09-02`)).body;
  ok(cSS.items.find((i) => i.c === 'TB1').disponible === 2 && cSS.items.find((i) => i.c === 'TI1').disponible === 0, 'lo que queda sin justificar se descuenta (TB1 queda 2, TI1 0)', cSS.items.map((i) => [i.c, i.disponible]));

  // ======================= Ver y resolver =======================
  console.log('== Ver y resolver');
  let l = (await supSS.get('/api/concesiones/justificaciones')).body;
  ok(l.items.length === 4 && l.items.every((j) => j.sucursal_id === ss) && l.montos === false && l.items.every((j) => j.monto_costo === undefined), 'supervisor: lista de su sucursal, sin montos', l.items.length);
  ok((await gerAG.get('/api/concesiones/justificaciones')).body.items.length === 0, 'gerente de otra sucursal: no ve ninguna');
  ok((await gerAG.get(`/api/concesiones/justificaciones?sucursal_id=${ss}`)).status === 403, 'gerente de otra sucursal filtrando por Salsipuedes: 403');
  ok((await gerAG.post(`/api/concesiones/justificaciones/${j1}/resolver`, { estado: 'aprobada' })).status === 403, 'gerente de otra sucursal no puede aprobar: 403');
  ok((await gerAG.get(`/api/concesiones/justificaciones/${j1}/foto`)).status === 403, 'gerente de otra sucursal no ve la foto: 403');
  l = (await dir.get('/api/concesiones/justificaciones')).body;
  ok(l.items.length >= 4 && l.montos === true && l.items.every((j) => !j.puede_resolver), 'directora: ve todo con montos, sin poder resolver');
  ok((await dir.post(`/api/concesiones/justificaciones/${j1}/resolver`, { estado: 'aprobada' })).status === 403, 'directora no aprueba: 403');
  ok((await supSS.post(`/api/concesiones/justificaciones/${j1}/resolver`, { estado: 'aprobada' })).status === 403, 'supervisor no aprueba: 403');
  const ft = await gerSS.get(`/api/concesiones/justificaciones/${j1}/foto`);
  ok(ft.status === 200 && ft.body.data_url === FOTO, 'gerente de la sucursal ve la foto');
  // Resumen ANTES de aprobar (a mano, Salsipuedes septiembre): faltantes a costo
  // TI1 3×1000 + TI2 1×2000 + TB1 7×700 = 9900 (TB2 no tiene costo).
  const resumen = async () => hojas((await admin.get(`/api/concesiones/export/resumen?sucursal_id=${ss}&desde=2026-09-01&hasta=2026-09-30`)).body);
  let rs = await resumen();
  const falt = (h) => fila(h.Resumen, 0, 'Faltantes a costo (pérdida en insumos)')[1];
  ok(cerca(falt(rs), -9900), 'Resumen con justificaciones pendientes: no cambia (−9900)', falt(rs));
  ok(rs['Justificadas por motivo'] && rs['Justificadas por motivo'].some((x) => /pendiente/.test(String(x[0]))), 'Resumen: avisa las pendientes que todavía no cuentan');
  ok((await gerSS.post(`/api/concesiones/justificaciones/${j1}/resolver`, { estado: 'rechazada' })).status === 400, 'rechazar sin motivo: 400');
  r = await gerSS.post(`/api/concesiones/justificaciones/${j1}/resolver`, { estado: 'aprobada' });
  ok(r.status === 200, 'gerente de Salsipuedes aprueba (Error de tickeo, descuenta)');
  ok((await gerSS.post(`/api/concesiones/justificaciones/${j1}/resolver`, { estado: 'rechazada', motivo_rechazo: 'otra vez' })).status === 409, 'resolver dos veces: 409');
  const nSup = await notif(supSS);
  ok(nSup.some((n) => /aprobada/.test(n.title)), 'quien la cargó recibe la notificación de la aprobación', nSup.map((n) => n.title));
  ok((await admin.post(`/api/concesiones/justificaciones/${j2}/resolver`, { estado: 'aprobada' })).status === 200, 'admin general aprueba cualquiera (Desperdicio, clasifica)');
  r = await gerSS.post(`/api/concesiones/justificaciones/${j3}/resolver`, { estado: 'rechazada', motivo_rechazo: 'la foto no muestra el producto' });
  ok(r.status === 200 && (await notif(supSS)).some((n) => /rechazada/.test(n.title) && /la foto no muestra/.test(n.body)), 'rechazo con motivo: le llega a quien la cargó con el motivo');

  // Ajuste C8: nadie resuelve la propia.
  r = await admin.post('/api/concesiones/justificaciones', { sucursal_id: ss, fecha: '2026-09-20', codigo: 'TB2', motivo_id: mot('Evento').id, cantidad: 1, foto: FOTO });
  const jAdm = r.body.id;
  r = await admin.post(`/api/concesiones/justificaciones/${jAdm}/resolver`, { estado: 'aprobada' });
  ok(r.status === 403 && /cargaste vos/.test(r.body.error), 'el admin no puede aprobar una justificación que cargó él: 403 con mensaje', r.body);
  ok((await admin.post(`/api/concesiones/justificaciones/${jAdm}/resolver`, { estado: 'rechazada', motivo_rechazo: 'no corresponde' })).status === 403, 'tampoco rechazarla: 403');
  ok((await admin.get(`/api/concesiones/justificaciones?sucursal_id=${ss}&estado=pendiente`)).body.items.find((j) => j.id === jAdm).puede_resolver === false, 'en la lista, la propia no se ofrece para resolver');
  ok((await gerSS.post(`/api/concesiones/justificaciones/${jAdm}/resolver`, { estado: 'rechazada', motivo_rechazo: 'prueba de otra persona' })).status === 200, 'otra persona con permiso sí la resuelve (el gerente la rechaza)');

  // ======================= Retirar =======================
  console.log('== Retirar');
  ok((await gerSS.del(`/api/concesiones/justificaciones/${j4}`)).status === 403, 'otro usuario no puede retirarla: 403');
  ok((await supSS.del(`/api/concesiones/justificaciones/${j1}`)).status === 409, 'una aprobada no se retira: 409');
  r = await supSS.del(`/api/concesiones/justificaciones/${j4}`);
  ok(r.status === 200 && !(await db.get('SELECT 1 FROM conc_justificaciones WHERE id = ?', [j4])), 'quien la cargó retira una pendiente: sale de la lista');
  const pap = (await admin.get('/api/concesiones/papelera')).body.items.find((x) => x.tabla === 'conc_justificaciones');
  ok(!!pap && pap.registro.foto_data_url === FOTO, 'la justificación retirada está en la papelera, completa (con la foto)');
  ok((await admin.post(`/api/concesiones/papelera/${pap.id}/restaurar`)).status === 200 && (await db.get("SELECT estado FROM conc_justificaciones WHERE id = ?", [j4])).estado === 'pendiente', 'se puede restaurar (vuelve como pendiente)');

  // ======================= Efecto en los números =======================
  console.log('== Efecto en los números');
  rs = await resumen();
  // a mano: TI1 del 02/09 (−1) aprobado con Error de tickeo (descuenta) → deja de contar: 9900 − 1000 = 8900.
  //  TI2 del 02/09 (−1) aprobado con Desperdicio (clasifica) → sigue contando.
  ok(cerca(falt(rs), -8900), 'descuenta: faltantes a costo −9900 → −8900 (1 u de maíz × 1000)', falt(rs));
  const det = rs['Detalle por ítem']; const cF = det[0].indexOf('Faltante (u)'); const cObs = det[0].indexOf('Observaciones');
  ok(fila(det, 0, 'TI1')[cF] === 2 && /justificación que descuenta/.test(fila(det, 0, 'TI1')[cObs]) && !/ajuste\(s\) manual/.test(fila(det, 0, 'TI1')[cObs]), 'TI1: faltante 3 → 2 u y la observación lo dice (no como ajuste manual)', fila(det, 0, 'TI1'));
  ok(fila(det, 0, 'TI2')[cF] === 1, 'clasifica: TI2 sigue con faltante 1 u');
  const jp = rs['Justificadas por motivo'];
  // a mano: Error de tickeo −1 u, −$1000; Desperdicio −1 u, −$2000. Sin justificar: 09-01 TI1 −2, TB2 −2, TB1 −2;
  //  09-02 TB1 −4 (la de 2 u fue rechazada); 09-20 TB2 −1, TB1 −1 → −12 u; a costo: TI1 −2000 + TB1 −7×700 = −6900 (TB2 sin costo).
  //  (j4, restaurada, está pendiente: no cuenta.)
  const g = (n) => fila(jp, 0, n);
  ok(g('Error de tickeo')[2] === -1 && cerca(g('Error de tickeo')[3], -1000) && g('Error de tickeo')[1] === 'Descuenta', 'bloque por motivo: Error de tickeo −1 u, −$1.000 (descuenta)', g('Error de tickeo'));
  ok(g('Desperdicio')[2] === -1 && cerca(g('Desperdicio')[3], -2000) && g('Desperdicio')[1] === 'Clasifica', 'bloque por motivo: Desperdicio −1 u, −$2.000 (clasifica)', g('Desperdicio'));
  ok(g('Sin justificar')[2] === -12 && cerca(g('Sin justificar')[3], -6900), 'bloque: sin justificar −12 u, −$6.900 a costo', g('Sin justificar'));
  const dia = hojas((await admin.get(`/api/concesiones/export/diarias?sucursal_id=${ss}&desde=2026-09-01&hasta=2026-09-30`)).body)['Matriz diaria'];
  const head = dia.findIndex((x) => x && x[0] === 'Código'); const cDia = dia[head].indexOf('02/09/2026'); const cTot = dia[head].indexOf('Total u');
  ok(fila(dia, 0, 'TI1')[cDia] === -1 && fila(dia, 0, 'TI1')[cTot] === -2, 'Diferencias diarias: la celda conserva la diferencia (−1) y el total descuenta (−2)', fila(dia, 0, 'TI1'));
  ok(!(await db.get("SELECT 1 FROM conc_ajustes WHERE sucursal_id = ? AND fecha = '2026-09-02' AND codigo = 'TI1'", [ss])), 'no se guardó ningún ajuste: el descuento se calcula al leer');
  // Ajuste C8: cada justificación guarda el efecto de su motivo al aprobarse.
  ok((await db.get('SELECT efecto_aprobado FROM conc_justificaciones WHERE id = ?', [j1])).efecto_aprobado === 'descuenta'
    && (await db.get('SELECT efecto_aprobado FROM conc_justificaciones WHERE id = ?', [j2])).efecto_aprobado === 'clasifica'
    && (await db.get('SELECT efecto_aprobado FROM conc_justificaciones WHERE id = ?', [j3])).efecto_aprobado === null, 'se guarda el efecto al aprobar (y no en la rechazada)');
  // Cambiar el efecto de un motivo no cambia las ya aprobadas.
  await admin.patch(`/api/concesiones/motivos/${desp}`, { efecto: 'descuenta' });
  rs = await resumen();
  ok(cerca(falt(rs), -8900), 'Desperdicio pasa a descontar: la ya aprobada (TI2) sigue clasificando (−8900 sin cambios)', falt(rs));
  // a mano: j4 (TB1 del 01/09, −2, Desperdicio) se aprueba DESPUÉS del cambio → descuenta 2 × 700: −8900 → −7500.
  ok((await gerSS.post(`/api/concesiones/justificaciones/${j4}/resolver`, { estado: 'aprobada' })).status === 200, 'se aprueba otra de Desperdicio después del cambio');
  rs = await resumen();
  ok(cerca(falt(rs), -7500), 'la aprobada después del cambio descuenta (−8900 → −7500)', falt(rs));
  await admin.patch(`/api/concesiones/motivos/${desp}`, { efecto: 'clasifica' });
  rs = await resumen();
  ok(cerca(falt(rs), -7500), 'Desperdicio vuelve a clasificar: las dos aprobadas conservan su efecto (−7500)', falt(rs));

  // ======================= Excel y auditoría =======================
  console.log('== Excel y auditoría');
  const xs = await supSS.get('/api/concesiones/export/justificaciones');
  const hs = hojas(xs.body);
  ok(xs.status === 200 && !hs.Justificaciones[0].includes('$ a costo') && hs.Justificaciones.length === 6, 'Excel del supervisor: las 5 justificaciones de su sucursal, sin montos', hs.Justificaciones && hs.Justificaciones.length);
  const xa = hojas((await admin.get(`/api/concesiones/export/justificaciones?sucursal_id=${ss}&estado=aprobada`)).body);
  ok(xa.Justificaciones[0].includes('$ a costo') && xa.Justificaciones.length === 4 && xa['Por motivo'].length === 3, 'Excel del admin filtrado (aprobadas): 3 filas, con $ y total por motivo', xa.Justificaciones.length);
  const cEf = xa.Justificaciones[0].indexOf('Efecto');
  ok(xa.Justificaciones.filter((x) => x[7] === 'Desperdicio').map((x) => x[cEf]).sort().join() === 'Clasifica,Descuenta', 'Excel: cada aprobada con el efecto guardado (Desperdicio: una clasifica y otra descuenta)', xa.Justificaciones.map((x) => [x[7], x[cEf]]));
  const acts = (await db.all("SELECT DISTINCT action FROM audit_log WHERE action LIKE 'conc_justificacion_%' OR action LIKE 'conc_motivo_%'")).map((x) => x.action);
  ok(['conc_justificacion_cargar', 'conc_justificacion_aprobar', 'conc_justificacion_rechazar', 'conc_justificacion_retirar', 'conc_motivo_crear', 'conc_motivo_editar'].every((a) => acts.includes(a)), 'auditoría de cargar, aprobar, rechazar, retirar y motivos', acts);

  // Queda una pendiente para la prueba del navegador (marca naranja en Diferencias diarias).
  r = await supSS.post('/api/concesiones/justificaciones', { sucursal_id: ss, fecha: '2026-09-01', codigo: 'TB2', motivo_id: mot('Evento').id, cantidad: 1, foto: FOTO });
  ok(r.status === 200, 'queda una justificación pendiente para la prueba del navegador');

  console.log(`\nTOTAL: ${pasa} PASA, ${falla} FALLA`);
  process.exit(falla ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
