// ---------------------------------------------------------------------
// Novedades: muro de la intranet.
//
// Permisos (se validan acá, en el servidor; la pantalla solo oculta):
//  - Admin General y Directora (NOV_GLOBAL_ROLES): publican para todos los
//    complejos o los que elijan, comentan y ven todo. Pueden dejar "a
//    decisión del gerente" si la ve el Staff.
//  - Gerentes de Operaciones y de Mantenimiento (NOV_GERENTE_ROLES):
//    publican solo para sus complejos, comentan y ven todo lo de sus
//    complejos. Deciden, en cada uno, si el Staff ve lo que Dirección dejó
//    "a decisión del gerente".
//  - Supervisor: no publica; comenta y contesta; ve lo dirigido a
//    Supervisores en sus complejos.
//  - Staff (Operaciones, Mantenimiento, Inventario y Proyeccionista): no
//    publica ni comenta; ve solo lo habilitado para Staff (o para su rol)
//    en sus complejos y, si es "a decisión del gerente", solo donde el
//    gerente dijo que sí. No ve los comentarios.
//  - Editar o borrar una publicación: su autor o quien modera
//    (NOV_MODERA_ROLES). Los comentarios: su autor (editar y borrar) o
//    quien modera (borrar).
//
// Nada se borra de la base: publicaciones y comentarios borrados quedan
// marcados (borrada_en / borrado_en) y no se muestran.
// ---------------------------------------------------------------------
const C = require('./proyeccion/core');
const { db, roles, U, fail, ruta } = C;
const { validateImageDataUrl } = require('./image-validate');

const VIEW = roles.NOV_VIEW_ROLES;
const PUBLICA = roles.NOV_PUBLICA_ROLES;
const COMENTA = roles.NOV_COMENTA_ROLES;
const GLOBAL = roles.NOV_GLOBAL_ROLES;
const GERENTE = roles.NOV_GERENTE_ROLES;
const STAFF = roles.NOV_STAFF_ROLES;
const MODERA = roles.NOV_MODERA_ROLES;

const CATEGORIAS = { promos: 'Vouchers y promos', operaciones: 'Operaciones', rrhh: 'RRHH', capacitacion: 'Capacitación', general: 'General' };
const STAFF_ROL = { 'staff:proyeccionista': 'proyeccionista', 'staff:staff_inventario': 'staff_inventario', 'staff:staff_mantenimiento': 'staff_mantenimiento', 'staff:staff_operaciones': 'staff_operaciones' };
const PUBLICOS = ['gerentes', 'supervisores', 'staff', ...Object.keys(STAFF_ROL)];
const MAX_FOTOS = 8;
const MAX_FOTO_BYTES = 3 * 1024 * 1024;

// ---------- quién es quién ----------
async function contexto(user) {
  const sucs = await C.sucursalesPermitidas(user);
  return {
    user, global: GLOBAL.includes(user.role), gerente: GERENTE.includes(user.role), supervisor: user.role === 'supervisor', staff: STAFF.includes(user.role),
    sucIds: new Set(sucs.map((s) => Number(s.id))), sucursales: sucs.map((s) => ({ id: Number(s.id), name: s.name })),
  };
}
const hayStaff = (pub, rol) => pub.has('staff') || (rol ? pub.has(`staff:${rol}`) : [...pub].some((p) => p.startsWith('staff')));

// Carga publicaciones (no borradas) con sus complejos, público y decisiones.
async function cargar(where = '', params = []) {
  const rows = await db.all(
    `SELECT n.*, u.name AS autor_nombre, u.role AS autor_rol FROM novedades n LEFT JOIN users u ON u.id = n.autor_id
     WHERE n.borrada_en IS NULL ${where} ORDER BY n.id DESC LIMIT 2000`, params);
  if (!rows.length) return [];
  const ids = rows.map((r) => Number(r.id));
  const m = C.marcas(ids.length);
  const [sucs, pubs, decs, fotos, coms, lect] = await Promise.all([
    db.all(`SELECT ns.novedad_id, s.id, s.name FROM novedad_sucursales ns JOIN sucursales s ON s.id = ns.sucursal_id WHERE ns.novedad_id IN (${m}) ORDER BY s.display_order, s.name`, ids),
    db.all(`SELECT novedad_id, publico FROM novedad_publico WHERE novedad_id IN (${m})`, ids),
    db.all(`SELECT d.novedad_id, d.sucursal_id, d.visible, d.fecha, u.name AS gerente FROM novedad_staff_decision d LEFT JOIN users u ON u.id = d.gerente_id WHERE d.novedad_id IN (${m})`, ids),
    db.all(`SELECT id, novedad_id FROM novedad_fotos WHERE novedad_id IN (${m}) ORDER BY orden, id`, ids),
    db.all(`SELECT novedad_id, COUNT(*) AS n FROM novedad_comentarios WHERE borrado_en IS NULL AND novedad_id IN (${m}) GROUP BY novedad_id`, ids),
    db.all(`SELECT novedad_id, user_id, leido_en, entendido_en FROM novedad_lecturas WHERE novedad_id IN (${m})`, ids),
  ]);
  const by = (lista) => { const g = new Map(); for (const x of lista) { const k = Number(x.novedad_id); if (!g.has(k)) g.set(k, []); g.get(k).push(x); } return g; };
  const gS = by(sucs); const gP = by(pubs); const gD = by(decs); const gF = by(fotos); const gL = by(lect);
  const nC = new Map(coms.map((c) => [Number(c.novedad_id), Number(c.n)]));
  return rows.map((r) => {
    const id = Number(r.id);
    return {
      r, id,
      sucursales: (gS.get(id) || []).map((s) => ({ id: Number(s.id), name: s.name })),
      publico: new Set((gP.get(id) || []).map((p) => p.publico)),
      decisiones: new Map((gD.get(id) || []).map((d) => [Number(d.sucursal_id), { visible: Number(d.visible) === 1, fecha: d.fecha, gerente: d.gerente }])),
      fotos: (gF.get(id) || []).map((f) => Number(f.id)),
      comentarios: nC.get(id) || 0,
      lecturas: new Map((gL.get(id) || []).map((l) => [Number(l.user_id), l])),
    };
  });
}

// ¿Esta persona ve la publicación? (rol, complejo, público y decisión del gerente)
function puedeVer(ctx, n, user = ctx.user) {
  if (Number(n.r.autor_id) === Number(user.id)) return true;
  if (GLOBAL.includes(user.role)) return true;
  const inter = n.sucursales.filter((s) => ctx.sucIds.has(s.id));
  if (!inter.length) return false;
  if (GERENTE.includes(user.role)) return true;
  if (user.role === 'supervisor') return n.publico.has('supervisores');
  if (STAFF.includes(user.role)) {
    if (!hayStaff(n.publico, user.role)) return false;
    if (!Number(n.r.staff_decide)) return true;
    return inter.some((s) => (n.decisiones.get(s.id) || {}).visible);
  }
  return false;
}
// Complejos de la publicación donde falta la decisión del gerente (Staff).
function pendientesDecision(n, sucIds) {
  if (!Number(n.r.staff_decide) || !hayStaff(n.publico)) return [];
  return n.sucursales.filter((s) => sucIds.has(s.id) && !n.decisiones.has(s.id));
}

// A quiénes va dirigida (sin contar a quien la publicó): gerentes,
// supervisores y staff de los complejos elegidos, según el público.
async function usuariosActivos() {
  const [us, rel] = await Promise.all([
    db.all('SELECT id, name, role FROM users WHERE active = 1'),
    db.all('SELECT user_id, sucursal_id FROM user_sucursales'),
  ]);
  const suc = new Map();
  for (const x of rel) { const k = Number(x.user_id); if (!suc.has(k)) suc.set(k, new Set()); suc.get(k).add(Number(x.sucursal_id)); }
  return us.map((u) => ({ id: Number(u.id), name: u.name, role: u.role, sucIds: suc.get(Number(u.id)) || new Set() }));
}
function audiencia(n, usuarios) {
  const out = [];
  for (const u of usuarios) {
    if (Number(u.id) === Number(n.r.autor_id)) continue;
    const inter = n.sucursales.filter((s) => u.sucIds.has(s.id));
    if (!inter.length) continue;
    let ok = false;
    if (GERENTE.includes(u.role)) ok = n.publico.has('gerentes');
    else if (u.role === 'supervisor') ok = n.publico.has('supervisores');
    else if (STAFF.includes(u.role)) ok = hayStaff(n.publico, u.role) && (!Number(n.r.staff_decide) || inter.some((s) => (n.decisiones.get(s.id) || {}).visible));
    if (ok) out.push(u);
  }
  return out;
}
// Ver quién la leyó: quien la publicó, quien modera o ve todo, y los
// gerentes de esos complejos.
function puedeVerLectores(ctx, n) {
  return Number(n.r.autor_id) === Number(ctx.user.id) || ctx.global || (ctx.gerente && n.sucursales.some((s) => ctx.sucIds.has(s.id)));
}

const iniciales = (nombre) => String(nombre || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0] || '').join('').toUpperCase() || '?';
const ROL_CORTO = {
  admin_general: 'Administración', directora_operaciones: 'Dirección de operaciones', gerente_operaciones: 'Gerente de operaciones', gerente_mantenimiento: 'Gerente de mantenimiento',
  supervisor: 'Supervisor', staff_operaciones: 'Staff de operaciones', staff_mantenimiento: 'Staff de mantenimiento', staff_inventario: 'Staff de inventario', proyeccionista: 'Proyeccionista',
};
const archivada = (n, hoy) => !!(n.r.vence && String(n.r.vence) < hoy);

// Lo que se manda a la pantalla.
function salida(ctx, n, hoy, todasSucs, usuarios) {
  const r = n.r; const mia = n.lecturas.get(Number(ctx.user.id));
  const esAutor = Number(r.autor_id) === Number(ctx.user.id);
  const out = {
    id: n.id, titulo: r.titulo, cuerpo: r.cuerpo, categoria: r.categoria, categoria_label: CATEGORIAS[r.categoria] || 'General',
    fijada: Number(r.fijada) === 1, vence: r.vence || null, archivada: archivada(n, hoy), created_at: r.created_at, updated_at: r.updated_at || null,
    autor: { id: r.autor_id == null ? null : Number(r.autor_id), nombre: r.autor_nombre || 'Usuario', rol: ROL_CORTO[r.autor_rol] || '', iniciales: iniciales(r.autor_nombre) },
    complejos: n.sucursales, todos_complejos: Number(r.todos_complejos) === 1 || (todasSucs > 0 && n.sucursales.length === todasSucs),
    publico: [...n.publico], staff_decide: Number(r.staff_decide) === 1,
    fotos: n.fotos, comentarios: ctx.staff ? null : n.comentarios,
    leida: !!mia, entendida: !!(mia && mia.entendido_en),
    puede: {
      editar: esAutor || MODERA.includes(ctx.user.role), borrar: esAutor || MODERA.includes(ctx.user.role),
      comentar: COMENTA.includes(ctx.user.role), lectores: puedeVerLectores(ctx, n),
    },
  };
  // Decisión del gerente en sus complejos (o de quien ve todo).
  if (out.staff_decide && hayStaff(n.publico) && (ctx.gerente || ctx.global)) {
    out.decisiones = n.sucursales.filter((s) => ctx.global || ctx.sucIds.has(s.id)).map((s) => { const d = n.decisiones.get(s.id); return { sucursal_id: s.id, name: s.name, visible: d ? d.visible : null, gerente: d ? d.gerente : null }; });
    out.puede.decidir = ctx.gerente || ctx.global;
  }
  if (out.puede.lectores && usuarios) {
    const aud = audiencia(n, usuarios);
    const ids = new Set(aud.map((u) => u.id));
    out.stats = { alcance: aud.length, leidos: [...n.lecturas.keys()].filter((id) => ids.has(id)).length, entendidos: [...n.lecturas.entries()].filter(([id, l]) => ids.has(id) && l.entendido_en).length };
  }
  return out;
}

// ---------- validación de lo que se publica ----------
function leerNovedad(b, ctx, actual) {
  const titulo = C.texto(b.titulo, 140);
  if (!titulo) fail('Poné un título');
  const cuerpo = C.textoLargo(b.cuerpo, 8000) || '';
  const categoria = Object.keys(CATEGORIAS).includes(b.categoria) ? b.categoria : 'general';
  let vence = null;
  if (b.vence) { vence = C.fecha(b.vence, 'Vence el'); }
  const publico = [...new Set((Array.isArray(b.publico) ? b.publico : []).map(String))].filter((p) => PUBLICOS.includes(p));
  if (!publico.length) fail('Elegí a quién va dirigida: Gerentes, Supervisores o Staff');
  // "Staff" (todo) incluye a los roles de Staff: no se guardan los dos.
  const pub = publico.includes('staff') ? publico.filter((p) => !p.startsWith('staff:')) : publico;
  // Complejos: Dirección y Administración, todos o los que elijan; los
  // Gerentes, solo los suyos.
  let ids; let todos = 0;
  if (b.sucursales === 'todos') {
    if (!ctx.global) fail('Solo Dirección y Administración publican para todos los complejos', 403);
    ids = [...ctx.sucIds]; todos = 1;
  } else {
    ids = [...new Set((Array.isArray(b.sucursales) ? b.sucursales : []).map(C.entero).filter(Boolean))];
    for (const id of ids) if (!ctx.sucIds.has(id)) fail('Solo podés publicar para tus complejos', 403);
  }
  if (!ids.length) fail('Elegí al menos un complejo');
  const staffDecide = ctx.global && hayStaff(new Set(pub)) && !!b.staff_decide ? 1 : 0;
  if (b.staff_decide && !ctx.global && !(actual && Number(actual.staff_decide))) fail('Solo Dirección y Administración dejan "a decisión del gerente" si la ve el Staff', 403);
  return { titulo, cuerpo, categoria, fijada: b.fijada ? 1 : 0, vence, publico: pub, ids, todos, staffDecide, busqueda: U.normBusqueda(`${titulo} ${cuerpo}`).slice(0, 4000) };
}
function leerFotos(lista) {
  const fotos = Array.isArray(lista) ? lista : [];
  for (const f of fotos) { const e = validateImageDataUrl(f, { maxBytes: MAX_FOTO_BYTES }); if (e) fail(e); }
  return fotos;
}

// ---------- avisos (notificaciones in-app) ----------
async function avisar(ids, { titulo, cuerpo, link, senderId, sucursalId }) {
  const unicos = [...new Set(ids.map(Number))];
  if (!unicos.length) return;
  await db.transaction(async (tx) => {
    const n = await tx.run("INSERT INTO notifications (sender_id, title, body, category, link_url, sucursal_id) VALUES (?, ?, ?, 'novedades', ?, ?)", [senderId || null, titulo, cuerpo || null, link || null, sucursalId || null]);
    for (const uid of unicos) await tx.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [n.lastInsertRowid, uid]);
  });
}
const resumenCuerpo = (t) => String(t || '').replace(/\*\*|__|\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, '').replace(/\s+/g, ' ').trim().slice(0, 160);

async function exigirNovedad(ctx, rawId) {
  const id = C.entero(rawId);
  const [n] = id ? await cargar('AND n.id = ?', [id]) : [];
  if (!n || !puedeVer(ctx, n)) fail('La novedad no existe o no la podés ver', 404);
  return n;
}

function register(router) {
  // Lista del muro. vista: feed (vigentes) | archivo (vencidas).
  router.get('/api/novedades', ruta(VIEW, async (req, res, user) => {
    const q = req.query || {};
    const ctx = await contexto(user);
    const hoy = C.hoy();
    const [todas, usuarios, totalSucs] = await Promise.all([cargar(), usuarios_si(ctx), db.get('SELECT COUNT(*) AS n FROM sucursales WHERE is_system = 0')]);
    const visibles = todas.filter((n) => puedeVer(ctx, n));
    const archivo = q.vista === 'archivo';
    let items = visibles.filter((n) => archivada(n, hoy) === archivo);
    const noLeidas = visibles.filter((n) => !archivada(n, hoy) && !n.lecturas.has(Number(user.id))).length;
    const pendientes = ctx.gerente ? visibles.filter((n) => !archivada(n, hoy) && pendientesDecision(n, ctx.sucIds).length).length : 0;
    const porCategoria = {}; for (const n of items) porCategoria[n.r.categoria] = (porCategoria[n.r.categoria] || 0) + 1;
    if (q.categoria && CATEGORIAS[q.categoria]) items = items.filter((n) => n.r.categoria === q.categoria);
    if (q.sucursal_id) { const sid = C.entero(q.sucursal_id); items = items.filter((n) => n.sucursales.some((s) => s.id === sid)); }
    if (q.no_leidas === '1') items = items.filter((n) => !n.lecturas.has(Number(user.id)));
    if (q.pendientes === '1') items = items.filter((n) => pendientesDecision(n, ctx.sucIds).length);
    const palabras = U.palabrasBusqueda(q.q || '');
    if (palabras.length) items = items.filter((n) => { const t = `${n.r.busqueda || ''} ${U.normBusqueda(n.r.autor_nombre || '')}`; return palabras.every((w) => t.includes(w)); });
    items.sort((a, b) => (!archivo && (Number(b.r.fijada) - Number(a.r.fijada))) || b.id - a.id);
    res.json({
      hoy, items: items.slice(0, 200).map((n) => salida(ctx, n, hoy, Number(totalSucs.n), usuarios)), total: items.length, no_leidas: noLeidas, pendientes_decision: pendientes, por_categoria: porCategoria,
      categorias: Object.entries(CATEGORIAS).map(([id, label]) => ({ id, label })),
      complejos: ctx.sucursales,
      yo: { id: Number(user.id), nombre: user.name, iniciales: iniciales(user.name), rol: user.role },
      puede: { publicar: PUBLICA.includes(user.role), global: ctx.global, comentar: COMENTA.includes(user.role), moderar: MODERA.includes(user.role), decidir: ctx.gerente || ctx.global },
    });
  }));
  // Para las estadísticas de lectura solo hace falta la lista de usuarios si
  // la persona puede verlas.
  async function usuarios_si(ctx) { return ctx.global || ctx.gerente || PUBLICA.includes(ctx.user.role) ? usuariosActivos() : null; }

  // Globito del menú y tarjeta "Últimas novedades" del Inicio.
  router.get('/api/novedades/resumen', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    const hoy = C.hoy();
    const visibles = (await cargar()).filter((n) => puedeVer(ctx, n) && !archivada(n, hoy));
    visibles.sort((a, b) => Number(b.r.fijada) - Number(a.r.fijada) || b.id - a.id);
    res.json({
      no_leidas: visibles.filter((n) => !n.lecturas.has(Number(user.id))).length,
      pendientes_decision: ctx.gerente ? visibles.filter((n) => pendientesDecision(n, ctx.sucIds).length).length : 0,
      ultimas: visibles.slice(0, Math.min(5, C.entero((req.query || {}).n) || 3)).map((n) => ({
        id: n.id, titulo: n.r.titulo, resumen: resumenCuerpo(n.r.cuerpo), categoria: n.r.categoria, categoria_label: CATEGORIAS[n.r.categoria] || 'General', fijada: Number(n.r.fijada) === 1,
        created_at: n.r.created_at, autor: n.r.autor_nombre || 'Usuario', iniciales: iniciales(n.r.autor_nombre), leida: n.lecturas.has(Number(user.id)), foto: n.fotos[0] || null,
      })),
    });
  }));

  // Una publicación con sus comentarios (el Staff no ve comentarios).
  router.get('/api/novedades/:id', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    const n = await exigirNovedad(ctx, req.params.id);
    const total = await db.get('SELECT COUNT(*) AS n FROM sucursales WHERE is_system = 0');
    const item = salida(ctx, n, C.hoy(), Number(total.n), await usuarios_si(ctx));
    if (!ctx.staff) {
      const cs = await db.all(
        `SELECT c.*, u.name AS autor_nombre, u.role AS autor_rol FROM novedad_comentarios c LEFT JOIN users u ON u.id = c.autor_id WHERE c.novedad_id = ? ORDER BY c.id`, [n.id]);
      item.hilo = cs.map((c) => ({
        id: Number(c.id), parent_id: c.parent_id == null ? null : Number(c.parent_id), borrado: !!c.borrado_en,
        texto: c.borrado_en ? null : c.texto, created_at: c.created_at, editado: !!c.editado_en,
        autor: { id: c.autor_id == null ? null : Number(c.autor_id), nombre: c.autor_nombre || 'Usuario', rol: ROL_CORTO[c.autor_rol] || '', iniciales: iniciales(c.autor_nombre) },
        puede: { editar: !c.borrado_en && Number(c.autor_id) === Number(user.id), borrar: !c.borrado_en && (Number(c.autor_id) === Number(user.id) || MODERA.includes(user.role)) },
      }));
    }
    res.json({ item });
  }));

  // Foto de una publicación (imagen, con el permiso de la publicación).
  router.get('/api/novedades/fotos/:id', ruta(VIEW, async (req, res, user) => {
    const f = await db.get('SELECT id, novedad_id, data_url FROM novedad_fotos WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!f) fail('La foto no existe', 404);
    await exigirNovedad(await contexto(user), f.novedad_id);
    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is.exec(f.data_url || '');
    if (!m) fail('La foto no existe', 404);
    const etag = `"n${f.id}-${m[2].length}"`;
    const headers = { 'Cache-Control': 'private, max-age=86400', ETag: etag };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    const buf = Buffer.from(m[2], 'base64');
    res.writeHead(200, { ...headers, 'Content-Type': m[1].toLowerCase(), 'Content-Length': buf.length });
    res.end(buf);
  }));

  // Publicar.
  router.post('/api/novedades', ruta(PUBLICA, async (req, res, user) => {
    const b = req.body || {};
    const ctx = await contexto(user);
    const d = leerNovedad(b, ctx, null);
    const fotos = leerFotos(b.fotos);
    if (fotos.length > MAX_FOTOS) fail(`Máximo ${MAX_FOTOS} fotos por publicación`);
    let id;
    await db.transaction(async (tx) => {
      const r = await tx.run('INSERT INTO novedades (autor_id, titulo, cuerpo, categoria, fijada, vence, staff_decide, todos_complejos, busqueda) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [user.id, d.titulo, d.cuerpo, d.categoria, d.fijada, d.vence, d.staffDecide, d.todos, d.busqueda]);
      id = Number(r.lastInsertRowid);
      for (const sid of d.ids) await tx.run('INSERT INTO novedad_sucursales (novedad_id, sucursal_id) VALUES (?, ?)', [id, sid]);
      for (const p of d.publico) await tx.run('INSERT INTO novedad_publico (novedad_id, publico) VALUES (?, ?)', [id, p]);
      for (let i = 0; i < fotos.length; i += 1) await tx.run('INSERT INTO novedad_fotos (novedad_id, orden, data_url) VALUES (?, ?, ?)', [id, i, fotos[i]]);
      // Quien publica ya la leyó.
      await tx.run('INSERT INTO novedad_lecturas (novedad_id, user_id) VALUES (?, ?)', [id, user.id]);
    });
    const [n] = await cargar('AND n.id = ?', [id]);
    const usuarios = await usuariosActivos();
    const aud = audiencia(n, usuarios);
    await avisar(aud.map((u) => u.id), { titulo: `Novedad: ${d.titulo}`, cuerpo: `${user.name} · ${CATEGORIAS[d.categoria]}. ${resumenCuerpo(d.cuerpo)}`, link: `/novedades.html?id=${id}`, senderId: user.id, sucursalId: d.ids.length === 1 ? d.ids[0] : null });
    // "A decisión del gerente": se avisa a los gerentes de cada complejo.
    if (d.staffDecide) {
      const ger = usuarios.filter((u) => GERENTE.includes(u.role) && u.id !== Number(user.id) && d.ids.some((s) => u.sucIds.has(s)));
      await avisar(ger.map((u) => u.id), { titulo: `Decidí si el Staff ve: ${d.titulo}`, cuerpo: `${user.name} dejó a tu decisión si la ve el Staff de tu complejo.`, link: `/novedades.html?id=${id}`, senderId: user.id });
    }
    await C.registrar(req, 'novedad_publicar', 'novedad', id, `${d.titulo} (${d.ids.length} complejo${d.ids.length === 1 ? '' : 's'}; ${d.publico.join(', ')})`);
    res.json({ ok: true, id, alcance: aud.length });
  }));

  // Editar (autor o moderación). fotos_mantener: ids que quedan; fotos: nuevas.
  router.patch('/api/novedades/:id', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    const n = await exigirNovedad(ctx, req.params.id);
    const esAutor = Number(n.r.autor_id) === Number(user.id);
    if (!esAutor && !MODERA.includes(user.role)) fail('Solo quien la publicó (o Administración) la puede editar', 403);
    const b = req.body || {};
    // Quien modera y no es el autor puede no tener los complejos: se valida
    // contra los de la publicación más los propios.
    const ctxEd = esAutor ? ctx : { ...ctx, sucIds: new Set([...ctx.sucIds, ...n.sucursales.map((s) => s.id)]) };
    const d = leerNovedad({ ...b, sucursales: b.sucursales === undefined ? n.sucursales.map((s) => s.id) : b.sucursales }, ctxEd, n.r);
    const mantener = new Set((Array.isArray(b.fotos_mantener) ? b.fotos_mantener : n.fotos).map(C.entero).filter((x) => n.fotos.includes(x)));
    const nuevas = leerFotos(b.fotos);
    if (mantener.size + nuevas.length > MAX_FOTOS) fail(`Máximo ${MAX_FOTOS} fotos por publicación`);
    const staffDecide = ctx.global ? d.staffDecide : (hayStaff(new Set(d.publico)) ? Number(n.r.staff_decide) : 0);
    await db.transaction(async (tx) => {
      await tx.run('UPDATE novedades SET titulo = ?, cuerpo = ?, categoria = ?, fijada = ?, vence = ?, staff_decide = ?, todos_complejos = ?, busqueda = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [d.titulo, d.cuerpo, d.categoria, d.fijada, d.vence, staffDecide, d.todos, d.busqueda, user.id, C.nowIso(), n.id]);
      await tx.run('DELETE FROM novedad_sucursales WHERE novedad_id = ?', [n.id]);
      for (const sid of d.ids) await tx.run('INSERT INTO novedad_sucursales (novedad_id, sucursal_id) VALUES (?, ?)', [n.id, sid]);
      await tx.run('DELETE FROM novedad_publico WHERE novedad_id = ?', [n.id]);
      for (const p of d.publico) await tx.run('INSERT INTO novedad_publico (novedad_id, publico) VALUES (?, ?)', [n.id, p]);
      const quitar = n.fotos.filter((x) => !mantener.has(x));
      if (quitar.length) await tx.run(`DELETE FROM novedad_fotos WHERE id IN (${C.marcas(quitar.length)})`, quitar);
      let orden = mantener.size;
      for (const f of nuevas) { await tx.run('INSERT INTO novedad_fotos (novedad_id, orden, data_url) VALUES (?, ?, ?)', [n.id, orden, f]); orden += 1; }
    });
    await C.registrar(req, 'novedad_editar', 'novedad', n.id, d.titulo);
    res.json({ ok: true });
  }));

  // Borrar (autor o moderación): queda marcada, no se borra la fila.
  router.delete('/api/novedades/:id', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    const n = await exigirNovedad(ctx, req.params.id);
    if (Number(n.r.autor_id) !== Number(user.id) && !MODERA.includes(user.role)) fail('Solo quien la publicó (o Administración) la puede borrar', 403);
    await db.run('UPDATE novedades SET borrada_en = ?, borrada_por = ? WHERE id = ?', [C.nowIso(), user.id, n.id]);
    await C.registrar(req, 'novedad_borrar', 'novedad', n.id, n.r.titulo);
    res.json({ ok: true });
  }));

  // Leída (una o varias de una vez, al verlas en el muro).
  router.post('/api/novedades/leidas', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    const ids = [...new Set((Array.isArray((req.body || {}).ids) ? req.body.ids : []).map(C.entero).filter(Boolean))].slice(0, 100);
    if (!ids.length) { res.json({ ok: true, marcadas: 0 }); return; }
    const ns = (await cargar(`AND n.id IN (${C.marcas(ids.length)})`, ids)).filter((n) => puedeVer(ctx, n) && !n.lecturas.has(Number(user.id)));
    for (const n of ns) {
      try { await db.run('INSERT INTO novedad_lecturas (novedad_id, user_id) VALUES (?, ?)', [n.id, user.id]); } catch (e) { if (!C.isUniqueViolation(e)) throw e; }
    }
    res.json({ ok: true, marcadas: ns.length });
  }));

  // "👍 Entendido" (o quitarlo).
  router.post('/api/novedades/:id/entendido', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    const n = await exigirNovedad(ctx, req.params.id);
    const si = (req.body || {}).si !== false;
    if (!n.lecturas.has(Number(user.id))) {
      try { await db.run('INSERT INTO novedad_lecturas (novedad_id, user_id) VALUES (?, ?)', [n.id, user.id]); } catch (e) { if (!C.isUniqueViolation(e)) throw e; }
    }
    await db.run('UPDATE novedad_lecturas SET entendido_en = ? WHERE novedad_id = ? AND user_id = ?', [si ? C.nowIso() : null, n.id, user.id]);
    res.json({ ok: true, entendida: si });
  }));

  // Quiénes la leyeron (autor, quien ve todo y gerentes de esos complejos).
  router.get('/api/novedades/:id/lectores', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    const n = await exigirNovedad(ctx, req.params.id);
    if (!puedeVerLectores(ctx, n)) fail('Solo quien la publicó y los gerentes del complejo ven quién la leyó', 403);
    const usuarios = await usuariosActivos();
    const aud = audiencia(n, usuarios);
    // Los gerentes ven solo la gente de sus complejos.
    const visibleUsuario = (u) => ctx.global || Number(n.r.autor_id) === Number(user.id) || [...u.sucIds].some((s) => ctx.sucIds.has(s));
    const persona = (u) => { const l = n.lecturas.get(u.id); return { id: u.id, nombre: u.name, rol: ROL_CORTO[u.role] || '', iniciales: iniciales(u.name), leido_en: l ? l.leido_en : null, entendido_en: l ? l.entendido_en : null }; };
    const lista = aud.filter(visibleUsuario).map(persona).sort((a, b) => (!!b.leido_en - !!a.leido_en) || a.nombre.localeCompare(b.nombre, 'es'));
    res.json({ alcance: lista.length, leidos: lista.filter((x) => x.leido_en).length, entendidos: lista.filter((x) => x.entendido_en).length, personas: lista });
  }));

  // Decisión del gerente: ¿la ve el Staff de este complejo?
  router.put('/api/novedades/:id/staff/:sucursal', ruta(VIEW, async (req, res, user) => {
    const ctx = await contexto(user);
    if (!ctx.gerente && !ctx.global) fail('Solo el gerente del complejo decide si la ve el Staff', 403);
    const n = await exigirNovedad(ctx, req.params.id);
    if (!Number(n.r.staff_decide) || !hayStaff(n.publico)) fail('Esta novedad no queda a decisión del gerente', 409);
    const sid = C.entero(req.params.sucursal);
    const suc = n.sucursales.find((s) => s.id === sid);
    if (!suc) fail('La novedad no va dirigida a ese complejo', 404);
    if (!ctx.global && !ctx.sucIds.has(sid)) fail('No sos gerente de ese complejo', 403);
    const visible = (req.body || {}).visible === true;
    const antes = n.decisiones.get(sid);
    await db.transaction(async (tx) => {
      if (antes) await tx.run('UPDATE novedad_staff_decision SET visible = ?, gerente_id = ?, fecha = ? WHERE novedad_id = ? AND sucursal_id = ?', [visible ? 1 : 0, user.id, C.nowIso(), n.id, sid]);
      else await tx.run('INSERT INTO novedad_staff_decision (novedad_id, sucursal_id, gerente_id, visible, fecha) VALUES (?, ?, ?, ?, ?)', [n.id, sid, user.id, visible ? 1 : 0, C.nowIso()]);
    });
    // Si ahora la ve el Staff de ese complejo, se le avisa (una vez).
    if (visible && !(antes && antes.visible)) {
      const usuarios = await usuariosActivos();
      const staff = usuarios.filter((u) => STAFF.includes(u.role) && u.sucIds.has(sid) && hayStaff(n.publico, u.role) && !n.lecturas.has(u.id) && u.id !== Number(n.r.autor_id));
      await avisar(staff.map((u) => u.id), { titulo: `Novedad: ${n.r.titulo}`, cuerpo: `${n.r.autor_nombre || 'Dirección'} · ${CATEGORIAS[n.r.categoria] || 'General'}. ${resumenCuerpo(n.r.cuerpo)}`, link: `/novedades.html?id=${n.id}`, senderId: n.r.autor_id, sucursalId: sid });
    }
    await C.registrar(req, 'novedad_staff_decision', 'novedad', n.id, `${suc.name}: ${visible ? 'la ve el Staff' : 'no la ve el Staff'}`);
    res.json({ ok: true, visible });
  }));

  // ---------- comentarios ----------
  router.post('/api/novedades/:id/comentarios', ruta(COMENTA, async (req, res, user) => {
    const ctx = await contexto(user);
    const n = await exigirNovedad(ctx, req.params.id);
    const b = req.body || {};
    const texto = C.textoLargo(b.texto, 2000);
    if (!texto) fail('Escribí el comentario');
    let parent = null;
    if (b.parent_id) {
      const p = await db.get('SELECT id, parent_id, autor_id FROM novedad_comentarios WHERE id = ? AND novedad_id = ?', [C.entero(b.parent_id) || 0, n.id]);
      if (!p) fail('El comentario al que contestás no existe');
      parent = p.parent_id ? Number(p.parent_id) : Number(p.id); // un solo nivel de respuestas
    }
    const r = await db.run('INSERT INTO novedad_comentarios (novedad_id, parent_id, autor_id, texto) VALUES (?, ?, ?, ?)', [n.id, parent, user.id, texto]);
    // Aviso al autor de la publicación (y a quien se contesta).
    const avisarA = new Set();
    if (n.r.autor_id && Number(n.r.autor_id) !== Number(user.id)) avisarA.add(Number(n.r.autor_id));
    if (parent) { const p = await db.get('SELECT autor_id FROM novedad_comentarios WHERE id = ?', [parent]); if (p && p.autor_id && Number(p.autor_id) !== Number(user.id)) avisarA.add(Number(p.autor_id)); }
    await avisar([...avisarA], { titulo: `${user.name} comentó: ${n.r.titulo}`, cuerpo: texto.slice(0, 160), link: `/novedades.html?id=${n.id}#c${r.lastInsertRowid}`, senderId: user.id });
    await C.registrar(req, 'novedad_comentar', 'novedad', n.id, texto.slice(0, 80));
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));
  async function exigirComentario(ctx, rawId) {
    const c = await db.get('SELECT * FROM novedad_comentarios WHERE id = ?', [C.entero(rawId) || 0]);
    if (!c || c.borrado_en) fail('El comentario no existe', 404);
    await exigirNovedad(ctx, c.novedad_id);
    return c;
  }
  router.patch('/api/novedades/comentarios/:id', ruta(COMENTA, async (req, res, user) => {
    const ctx = await contexto(user);
    const c = await exigirComentario(ctx, req.params.id);
    if (Number(c.autor_id) !== Number(user.id)) fail('Solo quien escribió el comentario lo puede editar', 403);
    const texto = C.textoLargo((req.body || {}).texto, 2000);
    if (!texto) fail('Escribí el comentario');
    await db.run('UPDATE novedad_comentarios SET texto = ?, editado_en = ? WHERE id = ?', [texto, C.nowIso(), c.id]);
    res.json({ ok: true });
  }));
  router.delete('/api/novedades/comentarios/:id', ruta(COMENTA, async (req, res, user) => {
    const ctx = await contexto(user);
    const c = await exigirComentario(ctx, req.params.id);
    if (Number(c.autor_id) !== Number(user.id) && !MODERA.includes(user.role)) fail('Solo quien lo escribió (o Administración) lo puede borrar', 403);
    await db.run('UPDATE novedad_comentarios SET borrado_en = ?, borrado_por = ? WHERE id = ?', [C.nowIso(), user.id, c.id]);
    await C.registrar(req, 'novedad_comentario_borrar', 'novedad', Number(c.novedad_id), String(c.texto).slice(0, 80));
    res.json({ ok: true });
  }));
}

// ---------- Reporte (Reportes > Novedades) ----------
// Publicaciones del período (fecha de publicación) con alcance, lecturas,
// "Entendido" y comentarios. Dirección y Administración, todo; Gerentes, lo
// que ven de sus complejos. Filtros: from, to, sucursal_id, categoria, q.
async function reporte(user, f) {
  const hoja = (name, header, rows, empty) => ({ name, rows: [header, ...rows], empty });
  const ctx = await contexto(user);
  const hoy = C.hoy();
  const diaDe = (ts) => { if (!ts) return ''; const d = ts instanceof Date ? ts : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(ts)) ? String(ts) : `${String(ts).replace(' ', 'T')}Z`); return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d); };
  const dia = (iso) => { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; };
  const [todas, usuarios] = await Promise.all([cargar(), usuariosActivos()]);
  const cat = Object.entries(CATEGORIAS).find(([k, v]) => f.categoria && (k === f.categoria || U.normBusqueda(v) === U.normBusqueda(f.categoria)));
  let ns = todas.filter((n) => puedeVer(ctx, n));
  ns = ns.filter((n) => { const d = diaDe(n.r.created_at); return (!f.from || d >= f.from) && (!f.to || d <= f.to); });
  if (f.sucursal_id) ns = ns.filter((n) => n.sucursales.some((s) => s.id === Number(f.sucursal_id)));
  if (cat) ns = ns.filter((n) => n.r.categoria === cat[0]);
  const pal = U.palabrasBusqueda(f.q || '');
  if (pal.length) ns = ns.filter((n) => { const t = `${n.r.busqueda || ''} ${U.normBusqueda(n.r.autor_nombre || '')}`; return pal.every((w) => t.includes(w)); });
  const PUB = { gerentes: 'Gerentes', supervisores: 'Supervisores', staff: 'Staff', 'staff:proyeccionista': 'Staff de Proyección', 'staff:staff_inventario': 'Staff de Inventario', 'staff:staff_mantenimiento': 'Staff de Mantenimiento', 'staff:staff_operaciones': 'Staff de Operaciones' };
  const filas = ns.map((n) => {
    const aud = audiencia(n, usuarios); const ids = new Set(aud.map((u) => u.id));
    const leidos = [...n.lecturas.keys()].filter((id) => ids.has(id)).length;
    const entendidos = [...n.lecturas.entries()].filter(([id, l]) => ids.has(id) && l.entendido_en).length;
    return [dia(diaDe(n.r.created_at)), n.r.titulo, CATEGORIAS[n.r.categoria] || 'General', n.r.autor_nombre || '', n.sucursales.map((s) => s.name).join(', '),
      [...n.publico].map((p) => PUB[p] || p).join(', ') + (Number(n.r.staff_decide) ? ' (Staff a decisión del gerente)' : ''),
      aud.length, leidos, aud.length ? Math.round((leidos / aud.length) * 100) : 0, entendidos, n.comentarios, Number(n.r.fijada) ? 'Sí' : 'No', n.r.vence ? dia(n.r.vence) : '', archivada(n, hoy) ? 'Archivo' : 'Vigente'];
  });
  const porCat = Object.entries(CATEGORIAS).map(([, label]) => { const fs = filas.filter((r) => r[2] === label); return [label, fs.length, fs.reduce((t, r) => t + r[6], 0), fs.reduce((t, r) => t + r[7], 0), fs.reduce((t, r) => t + r[10], 0)]; }).filter((r) => r[1]);
  return [
    hoja('Novedades', ['Publicada', 'Título', 'Categoría', 'Autor', 'Complejos', 'Público', 'Alcance (personas)', 'Leída por', '% leída', 'Entendido', 'Comentarios', 'Fijada', 'Vence', 'Estado'], filas, 'No hay novedades en ese período.'),
    hoja('Por categoría', ['Categoría', 'Publicaciones', 'Alcance total', 'Lecturas', 'Comentarios'], porCat, 'Sin datos.'),
  ];
}

module.exports = { register, reporte, CATEGORIAS };
