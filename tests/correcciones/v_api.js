// Pruebas por API de Correcciones 2026-12 (puntos 1, 2 y 3, y pendientes).
// Corre después de setup-db.js, con el servidor levantado sobre esa base.
// Lee la base de prueba directamente para ids y para comparar las claves
// foráneas (por eso usa guard).
require('./guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const BASE = process.env.BASE || 'http://localhost:3997';
const PASSWORD = process.env.TEST_PASSWORD || 'PruebaSegura2026';
const db = require(path.join(REPO, 'src/db'));
const H = require(path.join(REPO, 'src/user-history'));
let pasa = 0, falla = 0;
const ok = (c, m, x) => { if (c) { pasa++; console.log('PASA ', m); } else { falla++; console.log('FALLA', m, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } };
async function login(username) {
  const r = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  let body = null; try { body = await r.json(); } catch {}
  const call = async (method, p, data) => {
    const res = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: data !== undefined ? JSON.stringify(data) : undefined });
    let j = null; const ct = res.headers.get('content-type') || ''; if (ct.includes('json')) { try { j = await res.json(); } catch {} } else await res.arrayBuffer();
    return { status: res.status, body: j };
  };
  return { status: r.status, body, get: (p) => call('GET', p), post: (p, d) => call('POST', p, d ?? {}), patch: (p, d) => call('PATCH', p, d), del: (p) => call('DELETE', p) };
}
(async () => {
  const admin = await login('t_admin_general');
  const users = (await admin.get('/api/users')).body;
  const uid = (u) => users.find((x) => x.username === u).id;

  console.log('== Punto 1: eliminar usuarios');
  let r = await admin.del(`/api/users/${uid('ej_con_rutina')}`);
  ok(r.status === 409 && r.body.con_historial && r.body.tipos.includes('rutinas') && /desactivalo/.test(r.body.error), 'con rutina: 409 con mensaje claro', r);
  console.log('      mensaje:', r.body && r.body.error);
  r = await admin.del(`/api/users/${uid('ej_con_ranking')}`);
  ok(r.status === 409 && r.body.tipos.includes('ranking'), 'con ranking (columna con CASCADE): 409', r);
  ok((await admin.get('/api/users')).body.some((u) => u.username === 'ej_con_ranking'), 'el usuario con historial sigue existiendo');
  // Desactivar (lo que ofrece la pantalla) y comprobar efectos
  r = await admin.patch(`/api/users/${uid('ej_con_ranking')}`, { active: false });
  ok(r.status === 200, 'desactivar el usuario con historial', r);
  const lg = await login('ej_con_ranking').catch((e) => ({ status: 'err' }));
  ok(lg.status === 401, 'usuario desactivado no puede entrar (login 401)', lg.status);
  r = await admin.del(`/api/users/${uid('ej_con_ranking')}`);
  ok(r.status === 409 && r.body.activo === false && /Ya está desactivado/.test(r.body.error), 'eliminar uno ya desactivado con historial: 409 avisando que ya está desactivado', r);
  const rk = await admin.get('/api/ranking?sucursal_id=all');
  const rkTxt = JSON.stringify(rk.body || {});
  ok(rk.status === 200 && !rkTxt.includes('EJ_CON_RANKING') && !rkTxt.includes('EJ EJ_CON_RANKING'), 'desactivado no aparece en el ranking (lista para evaluar)', rk.status);
  ok(rkTxt.includes('EJ_CON_RUTINA'), 'control: un staff activo de la misma sucursal sí aparece en el ranking', rkTxt.slice(0, 600));
  // Sin historial
  r = await admin.del(`/api/users/${uid('ej_sin_nada')}`);
  ok(r.status === 200, 'sin historial: se elimina', r);
  ok(!(await admin.get('/api/users')).body.some((u) => u.username === 'ej_sin_nada'), 'el usuario sin historial ya no está');
  // Las dos listas de src/user-history.js cubren todas las claves foráneas a users.
  const fks = [];
  for (const { name } of await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    for (const f of await db.all(`PRAGMA foreign_key_list(${name})`)) if (f.table === 'users') fks.push(`${name}.${f.from}`);
  }
  const listas = new Set([...H.HISTORIAL, ...H.NO_HISTORIAL].map(([t, c]) => `${t}.${c}`));
  const faltan = fks.filter((x) => !listas.has(x));
  const sobran = [...listas].filter((x) => !fks.includes(x));
  ok(faltan.length === 0 && sobran.length === 0, `historial: las listas cubren las ${fks.length} claves foráneas a users`, { faltan, sobran });
  // Permisos de la ruta sin cambios
  const sup = await login('t_supervisor');
  ok((await sup.del(`/api/users/${uid('ej_con_rutina')}`)).status === 403, 'supervisor no puede eliminar usuarios (403, sin cambios)');

  console.log('== Pendiente 1: rutinas a usuarios desactivados');
  const instStaff = await db.get("SELECT id FROM rutina_instances WHERE occurrence_key = 'prueba-1'");
  const instSup = await db.get("SELECT id FROM rutina_instances WHERE occurrence_key = 'prueba-sup'");
  r = await admin.patch(`/api/rutinas/instances/${instStaff.id}/asignar`, { assigned_to: uid('ej_con_ranking') });
  ok(r.status === 400 && /desactivado/.test(r.body.error), 'rutina de Staff a un Staff desactivado: 400 con mensaje', r);
  console.log('      mensaje:', r.body && r.body.error);
  ok((await db.get('SELECT assigned_to FROM rutina_instances WHERE id = ?', [instStaff.id])).assigned_to === uid('ej_con_rutina'), 'la rutina sigue asignada a quien estaba');
  r = await admin.patch(`/api/rutinas/instances/${instSup.id}/asignar`, { assigned_to: uid('ej_sup_inactivo') });
  ok(r.status === 400 && /desactivado/.test(r.body.error), 'rutina de Supervisor a un Supervisor desactivado: 400', r);
  r = await admin.patch(`/api/rutinas/instances/${instStaff.id}/asignar`, { assigned_to: uid('ej_con_rutina') });
  ok(r.status === 200, 'control: asignar a un Staff activo sigue funcionando (200)', r);
  r = await admin.patch(`/api/rutinas/instances/${instSup.id}/asignar`, { assigned_to: uid('t_supervisor') });
  ok(r.status === 200, 'control: asignar a un Supervisor activo sigue funcionando (200)', r);

  console.log('== Punto 2: Controles');
  const gop = await login('t_gerente_operaciones');
  const meta = (await admin.get('/api/controles/meta')).body;
  const r20 = meta.sucursales.find((s) => s.name === 'Ruta 20').id;
  const otra = meta.sucursales.find((s) => s.name === 'Alto Verde').id;
  for (const p of ['/api/controles/matafuegos', '/api/controles/handys/movimientos', '/api/controles/handys/items', '/api/controles/maquinarias', '/api/controles/luces', '/api/controles/luces/rondas']) {
    const x = await sup.get(p);
    ok(x.status === 200, `supervisor ve ${p} (200)`, x.status);
  }
  ok((await sup.get('/api/controles/meta')).status === 200, 'supervisor ve /api/controles/meta (200)');
  for (const p of ['/api/controles/matafuegos', '/api/controles/matafuegos/ronda', '/api/controles/handys/movimientos', '/api/controles/maquinarias', '/api/controles/luces', '/api/controles/luces/ronda']) {
    const x = await sup.post(p, { sucursal_id: r20 });
    ok(x.status === 403, `supervisor POST ${p}: 403`, x);
  }
  const maq = (meta.catalogs.mq_maquina || []).find((c) => c.active !== 0 && c.active !== false);
  const motivo = (meta.enums.mq_motivo || [])[0];
  const body = { fecha: '2026-12-04', maquina: maq && (maq.value || maq.label), motivo: motivo && (motivo.value || motivo), descripcion: 'Prueba de carga del gerente', realizado_por: 'INTERNO' };
  let x = await gop.post('/api/controles/maquinarias', { ...body, sucursal_id: r20 });
  if (x.status === 400) console.log('      (detalle 400):', x.body, { maq, motivo, enums: Object.keys(meta.enums) });
  ok(x.status === 200 && x.body.id, 'gerente de operaciones carga en su sucursal (200)', x);
  x = await gop.post('/api/controles/maquinarias', { ...body, sucursal_id: otra });
  ok(x.status === 403, 'gerente de operaciones en otra sucursal: 403 (sin cambios)', x);
  x = await admin.post('/api/controles/maquinarias', { ...body, sucursal_id: otra });
  ok(x.status === 200, 'admin general sigue cargando (200)', x);
  for (const role of ['gerente_mantenimiento', 'directora_operaciones']) {
    const c = await login('t_' + role);
    x = await c.post('/api/controles/maquinarias', { ...body, sucursal_id: r20 });
    ok(x.status === 200, `${role} sigue cargando (200)`, x);
  }

  console.log('== Punto 3: Procedimientos');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
  const docs = {};
  for (const area of ['OPERACIONES', 'MANTENIMIENTO', 'RRHH']) {
    const d = await admin.post('/api/procedures', { title: 'Manual ' + area, area, file_name: area + '.pdf', file_data: pdf });
    ok(d.status === 200 && d.body.id, `admin carga un PDF de ${area}`, d);
    docs[area] = d.body.id;
  }
  const esperado = {
    staff_mantenimiento: ['MANTENIMIENTO'], staff_operaciones: ['OPERACIONES'],
    supervisor: null, gerente_operaciones: null, gerente_mantenimiento: null, directora_operaciones: null, admin_general: null,
  };
  for (const [role, areas] of Object.entries(esperado)) {
    const c = await login('t_' + role);
    const l = (await c.get('/api/procedures')).body;
    const vistos = l.documents.map((d) => d.area).sort();
    if (areas) {
      ok(JSON.stringify(l.areas) === JSON.stringify(areas) && JSON.stringify(vistos) === JSON.stringify(areas), `${role}: la lista trae solo ${areas[0]}`, { areas: l.areas, vistos });
      for (const [area, id] of Object.entries(docs)) {
        const f = await c.get(`/api/procedures/${id}/file`);
        ok(areas.includes(area) ? f.status === 200 : f.status === 404, `${role}: abrir el PDF de ${area} por dirección → ${areas.includes(area) ? 200 : 404}`, f.status);
      }
    } else {
      ok(l.areas.length === 5 && vistos.length === 3, `${role}: ve todas las áreas y los 3 documentos`, { areas: l.areas, vistos });
    }
  }
  const sm = await login('t_staff_mantenimiento');
  ok((await sm.post('/api/procedures', { title: 'x', area: 'MANTENIMIENTO', file_name: 'x.pdf', file_data: pdf })).status === 403, 'staff de mantenimiento no puede cargar (403, sin cambios)');

  console.log(`\nTOTAL: ${pasa} PASA, ${falla} FALLA`);
  process.exit(falla ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
