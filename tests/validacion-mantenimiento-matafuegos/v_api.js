// Validación por API de los pedidos 3 (A) y 4 (B). Registra cada prueba
// con su resultado real; no corta en el primer fallo.
const { login } = require('./client');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const results = [];
function check(id, desc, ok, detail) {
  results.push({ id, desc, ok: !!ok, detail });
  console.log(`${ok ? 'PASA' : 'FALLA'} | ${id} | ${desc}${detail !== undefined ? ' | ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`);
}
const base = { area: 'Lobby', description: 'Prueba validación', urgent: false, dangerous: false, visible_to_client: false, blocks_operation: false, priority: 'media' };

(async () => {
  const S = {};
  for (const r of ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor', 'staff_mantenimiento', 'staff_operaciones']) S[r] = await login('t_' + r);
  const SUC = 1; // Ruta 20

  // ---------------- Pedido A · 1.1 foto opcional ----------------
  const gmNo = await S.gerente_mantenimiento.post('/api/maintenance', { ...base, sucursal_id: SUC, photos: [], description: 'GM sin foto' });
  check('A1.1-a', 'Gerente de Mantenimiento crea sin foto', gmNo.status === 200, gmNo.status);
  const agNo = await S.admin_general.post('/api/maintenance', { ...base, sucursal_id: SUC, photos: [], description: 'Admin sin foto' });
  check('A1.1-b', 'Administrador General crea sin foto', agNo.status === 200, agNo.status);
  for (const r of ['supervisor', 'directora_operaciones', 'gerente_operaciones']) {
    const x = await S[r].post('/api/maintenance', { ...base, sucursal_id: SUC, photos: [] });
    check('A1.1-c', `${r} sin foto es rechazado (400 "La foto es obligatoria")`, x.status === 400 && /obligatoria/.test(x.body && x.body.error), `${x.status} ${x.body && x.body.error}`);
  }
  const supPh = await S.supervisor.post('/api/maintenance', { ...base, sucursal_id: SUC, photos: [PNG], description: 'Supervisor con foto' });
  check('A1.1-d', 'Supervisor con foto sigue pudiendo crear', supPh.status === 200, supPh.status);
  const gmBad = await S.gerente_mantenimiento.post('/api/maintenance', { ...base, sucursal_id: SUC, photos: ['data:image/png;base64,AAAA'] });
  check('A1.1-e', 'GM con foto inválida: la foto se valida igual (400)', gmBad.status === 400, `${gmBad.status} ${gmBad.body && gmBad.body.error}`);
  const gmPh = await S.gerente_mantenimiento.post('/api/maintenance', { ...base, sucursal_id: SUC, photos: [PNG], description: 'GM con foto' });
  check('A1.1-f', 'GM con foto válida también crea', gmPh.status === 200, gmPh.status);
  for (const sid of [2, 9999]) {
    const x = await S.gerente_mantenimiento.post('/api/maintenance', { ...base, sucursal_id: sid, photos: [] });
    check('A1.1-g', `Sucursal inexistente o de sistema (${sid}) rechazada`, x.status === 400, `${x.status} ${x.body && x.body.error}`);
  }
  if (gmNo.body && gmNo.body.id) {
    const d = await S.gerente_mantenimiento.get('/api/maintenance/' + gmNo.body.id);
    check('A1.1-h', 'Observación sin foto se abre bien (sin imágenes)', d.status === 200 && Array.isArray(d.body.images) && d.body.images.length === 0, `${d.status} imgs=${d.body && d.body.images && d.body.images.length}`);
  }

  // ---------------- Pedido A · 1.3 nace leída ----------------
  const readOf = async (id) => (await S.admin_general.get('/api/maintenance/' + id)).body;
  if (gmNo.body.id) { const r = await readOf(gmNo.body.id); check('A1.3-a', 'Creada por GM nace LEÍDA (is_read=1, read_by=GM)', Number(r.is_read) === 1 && Number(r.read_by) === Number(S.gerente_mantenimiento.user.id || r.read_by), { is_read: r.is_read, read_by: r.read_by }); }
  if (agNo.body.id) { const r = await readOf(agNo.body.id); check('A1.3-b', 'Creada por Admin General nace NO leída', Number(r.is_read) === 0, { is_read: r.is_read }); }
  if (supPh.body.id) { const r = await readOf(supPh.body.id); check('A1.3-c', 'Creada por Supervisor nace NO leída', Number(r.is_read) === 0, { is_read: r.is_read }); }

  // ---------------- Pedido A · 1.2 corrección de datos ----------------
  const target = supPh.body.id;
  const before = (await S.gerente_mantenimiento.get('/api/maintenance/' + target)).body;
  const e1 = await S.gerente_mantenimiento.patch(`/api/maintenance/${target}/datos`, { sucursal_id: 3, area: 'Candy', description: 'Descripción corregida', urgent: true, priority: 'alta' });
  check('A1.2-a', 'GM corrige sucursal, área, descripción, urgente y prioridad', e1.status === 200 && e1.body.changes && e1.body.changes.length === 5, `${e1.status} cambios=${e1.body && e1.body.changes && e1.body.changes.length}`);
  const after = (await S.gerente_mantenimiento.get('/api/maintenance/' + target)).body;
  check('A1.2-b', 'Mismo id, datos nuevos guardados', after.id === before.id && after.sucursal_id === 3 && after.area === 'Candy' && after.description === 'Descripción corregida' && Number(after.urgent) === 1 && after.priority === 'alta',
    { sucursal_id: after.sucursal_id, area: after.area, priority: after.priority });
  check('A1.2-c', 'Fotos, estado y creador se conservan', after.images.length === before.images.length && after.status === before.status && after.created_by === before.created_by,
    { fotos: `${before.images.length}->${after.images.length}`, status: `${before.status}->${after.status}` });
  const h = after.edit_history || [];
  const suc = h[0] && h[0].changes.find((c) => c.field === 'sucursal_id');
  check('A1.2-d', 'Historial: 1 corrección con autor y antes→después (sucursal por nombre)', h.length === 1 && h[0].changed_by_name && suc && suc.from === 'Ruta 20' && suc.to === 'Alto Verde',
    h[0] && { autor: h[0].changed_by_name, sucursal: suc && `${suc.from}→${suc.to}`, campos: h[0].changes.map((c) => c.label) });
  const e2 = await S.admin_general.patch(`/api/maintenance/${target}/datos`, { dangerous: true, visible_to_client: true, blocks_operation: true });
  check('A1.2-e', 'Admin General también corrige (marcas Sí/No)', e2.status === 200 && e2.body.changes.length === 3 && e2.body.changes.every((c) => c.from === 'No' && c.to === 'Sí'), `${e2.status} ${JSON.stringify(e2.body && e2.body.changes)}`);
  const e3 = await S.gerente_mantenimiento.patch(`/api/maintenance/${target}/datos`, { area: 'Candy', description: 'Descripción corregida' });
  const h3 = (await S.gerente_mantenimiento.get('/api/maintenance/' + target)).body.edit_history;
  check('A1.2-f', 'Sin cambios reales: responde unchanged y no agrega historial', e3.status === 200 && e3.body.unchanged === true && h3.length === 2, `${e3.status} unchanged=${e3.body && e3.body.unchanged} historial=${h3.length}`);
  for (const r of ['supervisor', 'directora_operaciones', 'gerente_operaciones', 'staff_mantenimiento', 'staff_operaciones']) {
    const x = await S[r].patch(`/api/maintenance/${target}/datos`, { description: 'hack' });
    check('A1.2-g', `${r} no puede corregir datos (403)`, x.status === 403, x.status);
  }
  const bad = [
    [{ area: 'Terraza' }, 'área fuera de la lista'], [{ description: '   ' }, 'descripción vacía'],
    [{ priority: 'urgentísima' }, 'prioridad inválida'], [{ sucursal_id: 2 }, 'sucursal de sistema'], [{ sucursal_id: 9999 }, 'sucursal inexistente'],
  ];
  for (const [b, label] of bad) {
    const x = await S.gerente_mantenimiento.patch(`/api/maintenance/${target}/datos`, b);
    check('A1.2-h', `Validación backend: ${label} → 400`, x.status === 400, `${x.status} ${x.body && x.body.error}`);
  }
  const nf = await S.gerente_mantenimiento.patch('/api/maintenance/999999/datos', { description: 'x' });
  check('A1.2-i', 'Observación inexistente → 404', nf.status === 404, nf.status);
  const hEnd = (await S.gerente_mantenimiento.get('/api/maintenance/' + target)).body;
  check('A1.2-j', 'Los intentos rechazados no cambiaron nada', hEnd.edit_history.length === 2 && hEnd.description === 'Descripción corregida' && hEnd.area === 'Candy', { historial: hEnd.edit_history.length });

  // ---------------- Pedido A · 1.4 filtro por sucursal (backend) ----------------
  const l1 = await S.gerente_mantenimiento.get('/api/maintenance?sucursal_id=3');
  const list1 = Array.isArray(l1.body) ? l1.body : (l1.body && (l1.body.reports || l1.body.items)) || [];
  check('A1.4-a', 'Listado por sucursal: la observación movida aparece en Alto Verde', list1.some((x) => x.id === target) && list1.every((x) => Number(x.sucursal_id) === 3), `${l1.status} n=${list1.length}`);

  // ---------------- Pedido A · 3 / Pedido B: matafuegos ----------------
  const meta = (await S.supervisor.get('/api/controles/meta')).body;
  const tiposSup = meta.catalogs.mf_tipo.map((x) => x.value);
  check('B-a', 'Tipos ofrecidos (Supervisor): exactamente ABC, BC, A-B-C-K, AK, C3 en ese orden', JSON.stringify(tiposSup) === JSON.stringify(['ABC', 'BC', 'A-B-C-K', 'AK', 'C3']), tiposSup);
  const metaGM = (await S.gerente_mantenimiento.get('/api/controles/meta')).body;
  const act = metaGM.catalogs.mf_tipo.filter((x) => x.active).map((x) => x.value);
  const inact = metaGM.catalogs.mf_tipo.filter((x) => !x.active).map((x) => x.value);
  check('B-b', 'Gestión ve las 5 activas y el resto desactivado (no borrado)', JSON.stringify(act) === JSON.stringify(['ABC', 'BC', 'A-B-C-K', 'AK', 'C3']) && inact.length === 8, { activas: act, desactivadas: inact });

  // Equipo "histórico" con tipo desactivado: se reactiva temporalmente por la
  // API de catálogo (como haría Gerencia), se carga y se vuelve a desactivar.
  const idOf = (v) => metaGM.catalogs.mf_tipo.find((x) => x.value === v).id;
  await S.gerente_mantenimiento.patch('/api/controles/catalog/' + idOf('6A-40B-C'), { active: true });
  await S.gerente_mantenimiento.patch('/api/controles/catalog/' + idOf('B-C'), { active: true });
  const mk = (numero, tipo, fab, extra = {}) => S.gerente_mantenimiento.post('/api/controles/matafuegos', { sucursal_id: SUC, numero, tipo, fecha_control: '2026-12-01', situacion: 'EN UBICACIÓN', fecha_fabricacion: fab, ...extra });
  const hist1 = await mk('V-HIST1', '6A-40B-C', '2007-01');
  const hist2 = await mk('V-HIST2', 'B-C', '2007-01');
  await S.gerente_mantenimiento.patch('/api/controles/catalog/' + idOf('6A-40B-C'), { active: false });
  await S.gerente_mantenimiento.patch('/api/controles/catalog/' + idOf('B-C'), { active: false });
  check('B-c', 'Preparación: equipos con tipo histórico cargados', hist1.status === 200 && hist2.status === 200, `${hist1.status} ${hist2.status}`);

  const nInact = await mk('V-NEW-BC', 'B-C', '2010-01');
  check('B-d', 'Nuevo registro con tipo desactivado (B-C) es rechazado por backend', nInact.status === 400 && /desactivado/.test(nInact.body.error), `${nInact.status} ${nInact.body && nInact.body.error}`);
  const nInact2 = await mk('V-NEW-6A', '6A-40B-C', '2010-01');
  check('B-d2', 'Nuevo registro con 6A-40B-C es rechazado', nInact2.status === 400, `${nInact2.status} ${nInact2.body && nInact2.body.error}`);

  const cases = [['V-ABC', 'ABC', '2007-01', '2027-01-01'], ['V-BC', 'BC', '2007-01', '2037-01-01'], ['V-ABCK', 'A-B-C-K', '2007-01', '2027-01-01'], ['V-AK', 'AK', '2007-01', '2027-01-01'], ['V-C3', 'C3', '1997-01', '2027-01-01'], ['V-BC97', 'BC', '1997-01', '2027-01-01'], ['V-ABC97', 'ABC', '1997-01', '2017-01-01'], ['V-C3B', 'C3', '2010-05', '2040-05-01'], ['V-SINFAB', 'ABC', null, null]];
  for (const [num, tipo, fab] of cases) {
    const x = await mk(num, tipo, fab);
    check('B-e', `Alta de ${num} (tipo ${tipo}) aceptada`, x.status === 200, `${x.status} ${x.body && x.body.error || ''}`);
  }
  const list = (await S.gerente_mantenimiento.get(`/api/controles/matafuegos?sucursal_id=${SUC}`)).body;
  const rows = Array.isArray(list) ? list : (list.rows || list.items || []);
  const byNum = Object.fromEntries(rows.map((r) => [r.numero, r]));
  for (const [num, tipo, fab, exp] of cases) {
    const r = byNum[num];
    check('A3-a', `Venc. por fabricación ${num} (${tipo}, fab ${fab || '—'}) = ${exp || 'sin vencimiento'}`, r && (r.venc_fabricacion || null) === exp, r && { venc: r.venc_fabricacion, estado: r.estado_fabricacion });
  }
  check('A3-b', 'Estados: 2027-01 POR VENCER, 2017 VENCIDO, 2040 VIGENTE, sin fecha = null',
    byNum['V-ABC'] && byNum['V-ABC'].estado_fabricacion === 'POR VENCER' && byNum['V-ABC97'].estado_fabricacion === 'VENCIDO' && byNum['V-C3B'].estado_fabricacion === 'VIGENTE' && byNum['V-SINFAB'].estado_fabricacion === null,
    ['V-ABC', 'V-ABC97', 'V-C3B', 'V-SINFAB'].map((n) => byNum[n] && `${n}:${byNum[n].estado_fabricacion}`));
  check('B-f', 'Históricos: B-C fab 2007 → 2037-01 (se reconoce como BC, 30 años); 6A-40B-C → sin vencimiento',
    byNum['V-HIST2'] && byNum['V-HIST2'].venc_fabricacion === '2037-01-01' && byNum['V-HIST1'] && byNum['V-HIST1'].venc_fabricacion === null,
    { 'B-C': byNum['V-HIST2'] && byNum['V-HIST2'].venc_fabricacion, '6A-40B-C': byNum['V-HIST1'] && byNum['V-HIST1'].venc_fabricacion });
  const fpv = (await S.gerente_mantenimiento.get(`/api/controles/matafuegos?sucursal_id=${SUC}&estado_fabricacion=${encodeURIComponent('POR VENCER')}`)).body;
  const fpvRows = Array.isArray(fpv) ? fpv : (fpv.rows || fpv.items || []);
  check('A3-c', 'Filtro estado_fabricacion=POR VENCER devuelve solo esos', fpvRows.length > 0 && fpvRows.every((r) => r.estado_fabricacion === 'POR VENCER'), fpvRows.map((r) => r.numero));

  // Edición de un histórico conservando su tipo desactivado
  const histRow = byNum['V-HIST1'];
  if (histRow) {
    const ed = await S.gerente_mantenimiento.patch('/api/controles/matafuegos/' + histRow.id, { numero: 'V-HIST1', tipo: '6A-40B-C', fecha_control: '2026-12-01', situacion: 'EN UBICACIÓN', observaciones: 'editado' });
    check('B-g', 'Editar un equipo histórico conservando su tipo desactivado: permitido', ed.status === 200, `${ed.status} ${ed.body && ed.body.error || ''}`);
  }

  console.log('RESUMEN', JSON.stringify({ total: results.length, pasan: results.filter((r) => r.ok).length, fallan: results.filter((r) => !r.ok).map((r) => r.id + ' ' + r.desc) }));
  require('fs').mkdirSync(require('path').join(__dirname, 'salida'), { recursive: true });
  require('fs').writeFileSync(require('path').join(__dirname, 'salida', 'v_api_ids.json'), JSON.stringify({ target, gmNo: gmNo.body.id, agNo: agNo.body.id }));
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
