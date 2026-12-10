// ---------------------------------------------------------------------
// Módulo Proyección: Trailers y duraciones (punto 3), Publicidades (punto
// 4), Trailers por disco (punto 5) y Contenido de servidores (punto 6).
// ---------------------------------------------------------------------
const C = require('./core');
const { db, roles, U, fail, ruta } = C;

const VIEW = roles.PROY_VIEW_ROLES;
const EDIT = roles.PROY_EDIT_ROLES;
const AUTORIZA = roles.PROY_AUTORIZA_ROLES;

// =====================================================================
// Trailers
// =====================================================================
// Arma los datos de un trailer a partir de lo que se cargó; lo que no viene
// se completa con lo que se lee del nombre del DCP.
function datosTrailer(b) {
  const dcp = U.normDcp(b.dcp);
  if (!dcp) fail('Falta el nombre del DCP');
  if (dcp.length > 200) fail('El nombre del DCP es demasiado largo');
  const p = U.parseDcp(dcp);
  const titulo = C.texto(b.titulo, 200) || U.tituloSugerido(p) || dcp;
  let duracion = null;
  if (b.duracion !== undefined && b.duracion !== null && b.duracion !== '') {
    duracion = U.parseDuracion(b.duracion);
    if (duracion === null || duracion > 6 * 3600) fail(`La duración "${b.duracion}" no es válida. Usá minutos:segundos, por ejemplo 2:14`);
  }
  const dimension = b.dimension === '3D' || b.dimension === '2D' ? b.dimension : (p.dimension || '2D');
  const version = b.version === 'sub' || b.version === 'dob' ? b.version : (b.version === '' || b.version === null ? null : p.version);
  return {
    dcp, dcp_norm: dcp, titulo, titulo_norm: U.normBusqueda(titulo), busqueda: `${U.normBusqueda(titulo)} ${U.normBusqueda(dcp)}`,
    duracion_seg: duracion, tipo: p.tipo, imagen: p.imagen, dimension, idioma: p.audioIdioma, subtitulo: p.subtitulo,
    version, audio: p.audio, resolucion: p.resolucion,
  };
}
const TRAILER_COLS = ['dcp', 'dcp_norm', 'titulo', 'titulo_norm', 'busqueda', 'duracion_seg', 'tipo', 'imagen', 'dimension', 'idioma', 'subtitulo', 'version', 'audio', 'resolucion'];

// Crea el trailer si no existe y lo suma al complejo. Nunca duplica: un
// trailer es único por su nombre de DCP.
async function sumarTrailer(tx, d, sucursalId, userId, { discoId = null, fecha = C.hoy() } = {}) {
  let t = await tx.get('SELECT id, duracion_seg FROM proy_trailers WHERE dcp_norm = ?', [d.dcp_norm]);
  let creado = false;
  if (!t) {
    const r = await tx.run(`INSERT INTO proy_trailers (${TRAILER_COLS.join(', ')}, created_by) VALUES (${C.marcas(TRAILER_COLS.length)}, ?)`, [...TRAILER_COLS.map((k) => d[k]), userId]);
    t = { id: Number(r.lastInsertRowid) };
    creado = true;
  } else if (t.duracion_seg == null && d.duracion_seg != null) {
    await tx.run('UPDATE proy_trailers SET duracion_seg = ?, updated_by = ?, updated_at = ? WHERE id = ?', [d.duracion_seg, userId, C.nowIso(), t.id]);
  }
  const ya = await tx.get('SELECT 1 FROM proy_trailer_sucursales WHERE trailer_id = ? AND sucursal_id = ?', [t.id, sucursalId]);
  let sumado = false;
  if (!ya) {
    await tx.run('INSERT INTO proy_trailer_sucursales (trailer_id, sucursal_id, disco_id, fecha, created_by) VALUES (?, ?, ?, ?, ?)', [t.id, sucursalId, discoId, fecha, userId]);
    sumado = true;
  }
  return { id: Number(t.id), creado, sumado };
}

// Completa una lista de trailers con los complejos que lo tienen.
async function conComplejos(trailers) {
  if (!trailers.length) return trailers;
  const ids = trailers.map((t) => Number(t.id));
  const rows = await db.all(
    `SELECT ts.trailer_id, ts.sucursal_id, ts.fecha, ts.disco_id FROM proy_trailer_sucursales ts
     WHERE ts.trailer_id IN (${C.marcas(ids.length)}) ORDER BY ts.fecha, ts.sucursal_id`, ids);
  const g = new Map();
  for (const r of rows) { const k = Number(r.trailer_id); if (!g.has(k)) g.set(k, []); g.get(k).push({ sucursal_id: Number(r.sucursal_id), fecha: r.fecha, disco_id: r.disco_id == null ? null : Number(r.disco_id) }); }
  return trailers.map((t) => {
    const cs = g.get(Number(t.id)) || [];
    return { ...t, id: Number(t.id), complejos: cs.map((c) => c.sucursal_id), cargado: cs.length ? cs[0] : null, formato: U.formatoLabel(t) };
  });
}

function leerListaTrailers(aoa) {
  const MAPA = { DCP: 'dcp', NOMBREDELDCP: 'dcp', NOMBREDCP: 'dcp', TRAILER: 'dcp', TITULO: 'titulo', TITULOPARAMOSTRAR: 'titulo', NOMBRE: 'titulo', DURACION: 'duracion' };
  let hdr = -1; let cols = {};
  for (let r = 0; r < Math.min(aoa.length, 20) && hdr < 0; r += 1) {
    const found = {};
    (aoa[r] || []).forEach((v, c) => { const k = MAPA[C.claveEncabezado(v)]; if (k && !(k in found)) found[k] = c; });
    if ('dcp' in found) { hdr = r; cols = found; }
  }
  // Sin encabezado: primera columna DCP, segunda título, tercera duración.
  if (hdr < 0) cols = { dcp: 0, titulo: 1, duracion: 2 };
  const items = [];
  for (let r = hdr + 1; r < aoa.length; r += 1) {
    const row = aoa[r] || [];
    const dcp = C.celdaTexto(row[cols.dcp]);
    if (!dcp) continue;
    let dur = 'duracion' in cols ? row[cols.duracion] : null;
    // Excel guarda "2:14" como fracción de día (hora:minuto): se pasa a mm:ss.
    if (typeof dur === 'number' && dur > 0 && dur < 1) { const min = Math.round(dur * 24 * 60); dur = `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`; }
    items.push({ dcp, titulo: 'titulo' in cols ? C.celdaTexto(row[cols.titulo]) : '', duracion: dur == null ? '' : C.celdaTexto(dur) });
  }
  return items;
}

// Vista previa de una lista: qué se crea, qué solo se suma y qué ya está.
async function previsualizarTrailers(items, sucursalId) {
  const filas = []; const vistos = new Set();
  for (const it of items.slice(0, 2000)) {
    const fila = { dcp: U.normDcp(it.dcp), titulo: '', duracion: null, formato: '', detectado: [], accion: 'crear', problema: null };
    try {
      const d = datosTrailer(it);
      Object.assign(fila, { dcp: d.dcp, titulo: d.titulo, duracion: d.duracion_seg, formato: U.formatoLabel(d), detectado: U.parseDcp(d.dcp).detectado });
      if (vistos.has(d.dcp_norm)) { fila.accion = 'omitir'; fila.problema = 'Repetido en la lista'; }
      vistos.add(d.dcp_norm);
    } catch (e) { fila.accion = 'omitir'; fila.problema = e.message; }
    filas.push(fila);
  }
  const normas = filas.filter((f) => f.accion !== 'omitir').map((f) => f.dcp);
  if (normas.length) {
    const existentes = new Map();
    for (let i = 0; i < normas.length; i += 400) {
      const parte = normas.slice(i, i + 400);
      const rows = await db.all(
        `SELECT t.dcp_norm, t.titulo, (SELECT COUNT(*) FROM proy_trailer_sucursales ts WHERE ts.trailer_id = t.id AND ts.sucursal_id = ?) AS aca
         FROM proy_trailers t WHERE t.dcp_norm IN (${C.marcas(parte.length)})`, [sucursalId, ...parte]);
      for (const r of rows) existentes.set(r.dcp_norm, r);
    }
    for (const f of filas) {
      if (f.accion === 'omitir') continue;
      const ex = existentes.get(f.dcp);
      if (!ex) continue;
      f.titulo = ex.titulo;
      if (Number(ex.aca) > 0) { f.accion = 'ya_esta'; f.problema = 'Ya está en este complejo'; } else f.accion = 'sumar';
    }
  }
  const cuenta = (a) => filas.filter((f) => f.accion === a).length;
  return { filas, resumen: { crear: cuenta('crear'), sumar: cuenta('sumar'), ya_esta: cuenta('ya_esta'), omitir: cuenta('omitir') } };
}

// =====================================================================
// Publicidades
// =====================================================================
async function publicidadConComplejos(ids) {
  if (!ids.length) return new Map();
  const rows = await db.all(
    `SELECT ps.publicidad_id, ps.sucursal_id, ps.salas, ps.retirada_fecha, u.name AS retirada_por, s.name AS sucursal
     FROM proy_publicidad_sucursales ps JOIN sucursales s ON s.id = ps.sucursal_id LEFT JOIN users u ON u.id = ps.retirada_por
     WHERE ps.publicidad_id IN (${C.marcas(ids.length)}) ORDER BY s.display_order, s.name`, ids);
  const g = new Map();
  for (const r of rows) {
    const k = Number(r.publicidad_id); if (!g.has(k)) g.set(k, []);
    let salas = null; try { salas = r.salas ? JSON.parse(r.salas) : null; } catch { salas = null; }
    g.get(k).push({ sucursal_id: Number(r.sucursal_id), sucursal: r.sucursal, salas: Array.isArray(salas) && salas.length ? salas : null, retirada_fecha: r.retirada_fecha, retirada_por: r.retirada_por });
  }
  return g;
}

// Lee "complejos" del pedido: [{sucursal_id, salas: [números] | null}].
async function leerComplejosPublicidad(user, lista) {
  if (!Array.isArray(lista) || !lista.length) fail('Elegí al menos un complejo donde se exhibe');
  const out = []; const vistos = new Set();
  for (const c of lista) {
    const suc = await C.exigirSucursal(user, c && c.sucursal_id);
    if (vistos.has(suc.id)) continue;
    vistos.add(suc.id);
    let salas = null;
    if (Array.isArray(c.salas) && c.salas.length) {
      const validas = await db.all('SELECT numero FROM proy_salas WHERE sucursal_id = ?', [suc.id]);
      const nums = new Set(validas.map((s) => Number(s.numero)));
      salas = [...new Set(c.salas.map(Number))].filter((n) => nums.has(n)).sort((a, b) => a - b);
      if (!salas.length || salas.length === nums.size) salas = null; // todas
    }
    out.push({ sucursal_id: suc.id, salas });
  }
  return out;
}
function datosPublicidad(b) {
  const nombre = C.texto(b.nombre, 200);
  if (!nombre) fail('El nombre de la publicidad es obligatorio');
  const desde = C.fecha(b.desde, 'Inicio de vigencia');
  const hasta = C.fecha(b.hasta, 'Fin de vigencia');
  if (hasta < desde) fail('El fin de la vigencia no puede ser anterior al inicio');
  let dur = null;
  if (b.duracion !== undefined && b.duracion !== null && b.duracion !== '') {
    dur = U.parseDuracion(b.duracion);
    if (dur === null || dur > 3600) fail(`La duración "${b.duracion}" no es válida (en segundos, por ejemplo 30)`);
  }
  return { nombre, nombre_norm: `${U.normBusqueda(nombre)} ${U.normBusqueda(b.anunciante || '')}`, anunciante: C.texto(b.anunciante, 200), duracion_seg: dur, desde, hasta, dcp: C.texto(b.dcp, 300), observaciones: C.textoLargo(b.observaciones, 1000) };
}
// ¿Puede esta persona editar la publicidad entera? Dirección y Admin,
// siempre; el resto, solo si todos sus complejos son suyos.
async function puedeEditarPublicidad(user, pubId) {
  if (C.esGlobal(user)) return true;
  const propias = new Set((await C.sucursalesPermitidas(user)).map((s) => Number(s.id)));
  const de = await db.all('SELECT sucursal_id FROM proy_publicidad_sucursales WHERE publicidad_id = ?', [pubId]);
  return de.length > 0 && de.every((d) => propias.has(Number(d.sucursal_id)));
}

// =====================================================================
// Servidores
// =====================================================================
// Cada complejo tiene un TMS y un servidor por sala. Se crean solos la
// primera vez que se consulta (o cuando se agrega una sala).
async function asegurarServidores(sucursalId) {
  const [servs, salas] = await Promise.all([
    db.all('SELECT id, tipo, sala_id FROM proy_servidores WHERE sucursal_id = ?', [sucursalId]),
    db.all('SELECT id FROM proy_salas WHERE sucursal_id = ? AND activa = 1', [sucursalId]),
  ]);
  if (!servs.some((s) => s.tipo === 'tms')) await db.run("INSERT INTO proy_servidores (sucursal_id, tipo) VALUES (?, 'tms')", [sucursalId]);
  const conServidor = new Set(servs.filter((s) => s.tipo === 'sala').map((s) => Number(s.sala_id)));
  for (const s of salas) if (!conServidor.has(Number(s.id))) await db.run("INSERT INTO proy_servidores (sucursal_id, tipo, sala_id) VALUES (?, 'sala', ?)", [sucursalId, s.id]);
}
async function exigirServidor(user, rawId) {
  const s = await db.get('SELECT * FROM proy_servidores WHERE id = ?', [C.entero(rawId) || 0]);
  if (!s) fail('El servidor no existe', 404);
  await C.exigirSucursal(user, s.sucursal_id);
  return s;
}
const TIPOS_CONTENIDO = ['pelicula', 'trailer', 'publicidad'];
function datosContenido(it) {
  const dcp = U.normDcp(it.dcp);
  if (!dcp) fail('Falta el nombre del DCP');
  let tipo = TIPOS_CONTENIDO.includes(it.tipo) ? it.tipo : null;
  if (!tipo) { const p = U.parseDcp(dcp); tipo = p.tipo === 'TLR' || p.tipo === 'TSR' ? 'trailer' : (p.tipo === 'ADV' || p.tipo === 'SPT' || p.tipo === 'PSA' ? 'publicidad' : 'pelicula'); }
  return { dcp: dcp.slice(0, 200), tamano_gb: C.numero(it.tamano_gb, `Tamaño de ${dcp}`, { max: 100000 }), tipo, nota: C.texto(it.nota, 200) };
}

function register(router) {
  // ---------------- Trailers ----------------
  router.get('/api/proyeccion/trailers', ruta(VIEW, async (req, res, user) => {
    const q = req.query || {};
    const alcance = await C.exigirAlcance(user, q.sucursal_id);
    // R2, punto 3: cualquier rol de Proyección puede BUSCAR en todos los
    // complejos (solo lectura). Cargar, editar o quitar sigue limitado a
    // las sucursales propias (se valida en cada una de esas rutas).
    const enTodos = q.todos === '1' && !alcance.todas;
    const todosIds = enTodos ? (await db.all('SELECT id FROM sucursales WHERE is_system = 0')).map((x) => Number(x.id)) : null;
    const palabras = U.palabrasBusqueda(q.q || '').slice(0, 8);
    const limit = Math.min(Math.max(C.entero(q.limit) || 50, 1), 200);
    const offset = Math.max(C.entero(q.offset) || 0, 0);
    const where = []; const params = [];
    for (const p of palabras) { where.push('t.busqueda LIKE ?'); params.push(`%${p}%`); }
    const filtro = String(q.filtro || '');
    if (filtro === '2d') where.push("t.dimension = '2D'");
    else if (filtro === '3d') where.push("t.dimension = '3D'");
    else if (filtro === 'sub') where.push("t.version = 'sub'");
    else if (filtro === 'dob') where.push("t.version = 'dob'");
    const mes = C.hoy().slice(0, 8) + '01';
    const idsLista = enTodos ? todosIds : alcance.ids;
    const enAlcance = `EXISTS (SELECT 1 FROM proy_trailer_sucursales ts WHERE ts.trailer_id = t.id AND ts.sucursal_id IN (${C.marcas(idsLista.length)})${filtro === 'mes' ? ' AND ts.fecha >= ?' : ''})`;
    const paramsAlcance = [...idsLista, ...(filtro === 'mes' ? [mes] : [])];
    // Sin búsqueda: el catálogo del complejo. Con búsqueda: todo lo que
    // coincide, esté o no en el complejo (para poder avisar quién lo tiene).
    const soloAlcance = !palabras.length || filtro === 'mes' || alcance.todas || enTodos;
    const w = [...where]; const ps = [...params];
    if (soloAlcance && idsLista.length) { w.push(enAlcance); ps.push(...paramsAlcance); }
    if (soloAlcance && !idsLista.length) w.push('1 = 0');
    const sqlWhere = w.length ? `WHERE ${w.join(' AND ')}` : '';
    const total = await db.get(`SELECT COUNT(*) AS n FROM proy_trailers t ${sqlWhere}`, ps);
    const rows = await db.all(
      `SELECT t.id, t.dcp, t.titulo, t.duracion_seg, t.tipo, t.imagen, t.dimension, t.version, t.audio, t.resolucion
       FROM proy_trailers t ${sqlWhere} ORDER BY t.titulo_norm, t.id LIMIT ${limit} OFFSET ${offset}`, ps);
    const items = await conComplejos(rows);
    // Aviso: lo buscado no está en el complejo elegido pero sí en otro.
    let aviso = null;
    if (palabras.length && !alcance.todas) {
      const sid = alcance.sucursal.id;
      const falta = items.find((t) => !t.complejos.includes(sid) && t.complejos.length);
      if (falta) aviso = { trailer_id: falta.id, titulo: falta.titulo, tienen: falta.complejos };
    }
    const enComplejo = alcance.todas ? null : await db.get('SELECT COUNT(*) AS n FROM proy_trailer_sucursales WHERE sucursal_id = ?', [alcance.sucursal.id]);
    res.json({ total: Number(total.n), offset, limit, items, aviso, en_complejo: enComplejo ? Number(enComplejo.n) : null, en_todos: enTodos });
  }));

  // ¿Ya existe este DCP? (para sugerirlo al cargar)
  router.get('/api/proyeccion/trailers/sugerir', ruta(VIEW, async (req, res) => {
    const dcp = U.normDcp((req.query || {}).dcp);
    if (!dcp) { res.json({ existe: false }); return; }
    const t = await db.get('SELECT id, dcp, titulo, duracion_seg, dimension, version FROM proy_trailers WHERE dcp_norm = ?', [dcp]);
    if (!t) { res.json({ existe: false, detectado: U.parseDcp(dcp) }); return; }
    const [con] = await conComplejos([t]);
    res.json({ existe: true, trailer: con });
  }));

  router.get('/api/proyeccion/trailers/:id', ruta(VIEW, async (req, res) => {
    const t = await db.get('SELECT * FROM proy_trailers WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!t) fail('El trailer no existe', 404);
    const complejos = await db.all(
      `SELECT ts.sucursal_id, s.name AS sucursal, ts.fecha, ts.disco_id, d.codigo AS disco_codigo, d.descripcion AS disco_descripcion, u.name AS por
       FROM proy_trailer_sucursales ts JOIN sucursales s ON s.id = ts.sucursal_id
       LEFT JOIN proy_discos d ON d.id = ts.disco_id LEFT JOIN users u ON u.id = ts.created_by
       WHERE ts.trailer_id = ? ORDER BY ts.fecha`, [t.id]);
    // En qué discos llegó (aunque no se haya descargado).
    const discos = await db.all(
      `SELECT d.id, d.codigo, d.descripcion, d.fecha_ingreso, d.sucursal_id, s.name AS sucursal, dt.estado
       FROM proy_disco_trailers dt JOIN proy_discos d ON d.id = dt.disco_id JOIN sucursales s ON s.id = d.sucursal_id
       WHERE dt.dcp_norm = ? ORDER BY d.fecha_ingreso DESC`, [t.dcp_norm]);
    res.json({ trailer: { ...t, id: Number(t.id), formato: U.formatoLabel(t), detectado: U.parseDcp(t.dcp).detectado }, complejos, discos });
  }));

  router.post('/api/proyeccion/trailers', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const d = datosTrailer(b);
    let r;
    await db.transaction(async (tx) => { r = await sumarTrailer(tx, d, suc.id, user.id); });
    if (!r.creado && !r.sumado) fail(`Ese trailer ya está cargado en ${suc.name}`, 409);
    await C.registrar(req, r.creado ? 'proy_trailer_crear' : 'proy_trailer_sumar', 'proy_trailer', r.id, `${suc.name}: ${d.dcp}`);
    res.json({ ok: true, ...r });
  }));

  // Carga masiva: lista pegada ({texto}) o Excel ({data}). Sin "confirmar"
  // devuelve la vista previa.
  router.post('/api/proyeccion/trailers/lote', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    let items;
    if (b.data) items = leerListaTrailers(C.leerExcel(b));
    else if (Array.isArray(b.items)) items = b.items;
    else {
      // Una línea por trailer: "DCP", "DCP 2:14" o "DCP; título; 2:14".
      items = String(b.texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const partes = l.split(/\s*[;\t|]\s*/);
        if (partes.length > 1) return { dcp: partes[0], titulo: partes.length > 2 ? partes[1] : '', duracion: partes[partes.length - 1].match(/^\d+:\d\d$/) ? partes[partes.length - 1] : (partes.length > 2 ? partes[2] : '') , _t: partes.length === 2 && !partes[1].match(/^\d+:\d\d$/) ? partes[1] : null };
        const m = l.match(/^(\S+)\s+(\d+:\d\d)$/);
        return m ? { dcp: m[1], titulo: '', duracion: m[2] } : { dcp: l, titulo: '', duracion: '' };
      }).map((it) => (it._t ? { dcp: it.dcp, titulo: it._t, duracion: '' } : it));
    }
    if (!items.length) fail('No hay ningún trailer en la lista');
    const prev = await previsualizarTrailers(items, suc.id);
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, ...prev }); return; }
    let creados = 0; let sumados = 0;
    await db.transaction(async (tx) => {
      for (const f of prev.filas) {
        if (f.accion !== 'crear' && f.accion !== 'sumar') continue;
        const r = await sumarTrailer(tx, datosTrailer({ dcp: f.dcp, titulo: f.titulo, duracion: f.duracion }), suc.id, user.id);
        if (r.creado) creados += 1; else if (r.sumado) sumados += 1;
      }
    });
    await C.registrar(req, 'proy_trailer_lote', 'proy_trailer', null, `${suc.name}: ${creados} nuevos, ${sumados} sumados`);
    res.json({ ok: true, creados, sumados, ...prev });
  }));

  router.patch('/api/proyeccion/trailers/:id', ruta(EDIT, async (req, res, user) => {
    const t = await db.get('SELECT * FROM proy_trailers WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!t) fail('El trailer no existe', 404);
    // Solo puede corregirlo alguien de un complejo que lo tiene (o Dirección).
    if (!C.esGlobal(user)) {
      const propias = (await C.sucursalesPermitidas(user)).map((s) => Number(s.id));
      const ok = propias.length ? await db.get(`SELECT 1 FROM proy_trailer_sucursales WHERE trailer_id = ? AND sucursal_id IN (${C.marcas(propias.length)})`, [t.id, ...propias]) : null;
      if (!ok) fail('Ese trailer no está en ninguno de tus complejos', 403);
    }
    const b = req.body || {};
    const d = datosTrailer({ dcp: t.dcp, titulo: 'titulo' in b ? b.titulo : t.titulo, duracion: 'duracion' in b ? b.duracion : t.duracion_seg, dimension: 'dimension' in b ? b.dimension : t.dimension, version: 'version' in b ? b.version : t.version });
    await db.run('UPDATE proy_trailers SET titulo = ?, titulo_norm = ?, busqueda = ?, duracion_seg = ?, dimension = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      [d.titulo, d.titulo_norm, d.busqueda, d.duracion_seg, d.dimension, d.version, user.id, C.nowIso(), t.id]);
    await C.registrar(req, 'proy_trailer_editar', 'proy_trailer', t.id, t.dcp);
    res.json({ ok: true });
  }));

  // Quitar un trailer de un complejo (el trailer sigue en el catálogo si
  // otro complejo lo tiene; si no lo tiene nadie, se borra).
  router.delete('/api/proyeccion/trailers/:id/complejos/:sid', ruta(EDIT, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, req.params.sid);
    const t = await db.get('SELECT id, dcp FROM proy_trailers WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!t) fail('El trailer no existe', 404);
    let borrado = false;
    await db.transaction(async (tx) => {
      const r = await tx.run('DELETE FROM proy_trailer_sucursales WHERE trailer_id = ? AND sucursal_id = ?', [t.id, suc.id]);
      if (!r.changes) fail(`Ese trailer no está cargado en ${suc.name}`, 404);
      const queda = await tx.get('SELECT 1 FROM proy_trailer_sucursales WHERE trailer_id = ?', [t.id]);
      if (!queda) { await tx.run('DELETE FROM proy_trailers WHERE id = ?', [t.id]); borrado = true; }
    });
    await C.registrar(req, 'proy_trailer_quitar', 'proy_trailer', t.id, `${suc.name}: ${t.dcp}${borrado ? ' (ya no lo tenía ningún complejo: borrado del catálogo)' : ''}`);
    res.json({ ok: true, borrado });
  }));

  // ---------------- Publicidades ----------------
  router.get('/api/proyeccion/publicidades', ruta(VIEW, async (req, res, user) => {
    const q = req.query || {};
    const alcance = await C.exigirAlcance(user, q.sucursal_id);
    const hoy = C.hoy();
    const maxSeg = (await C.configGeneral()).pub_max_seg;
    if (!alcance.ids.length) { res.json({ items: [], contadores: { todas: 0, vigentes: 0, por_vencer: 0, vencidas: 0, exceden: 0 }, anunciantes: [], hoy, max_seg: maxSeg }); return; }
    const rows = await db.all(
      `SELECT DISTINCT p.id, p.nombre, p.nombre_norm, p.anunciante, p.duracion_seg, p.desde, p.hasta, p.dcp, p.observaciones, u.name AS cargada_por
       FROM proy_publicidades p JOIN proy_publicidad_sucursales ps ON ps.publicidad_id = p.id
       LEFT JOIN users u ON u.id = p.created_by
       WHERE ps.sucursal_id IN (${C.marcas(alcance.ids.length)})`, alcance.ids);
    const comp = await publicidadConComplejos(rows.map((r) => Number(r.id)));
    const enAlcance = new Set(alcance.ids);
    let items = rows.map((p) => {
      const complejos = comp.get(Number(p.id)) || [];
      const mios = complejos.filter((c) => enAlcance.has(c.sucursal_id));
      const retirada = mios.length > 0 && mios.every((c) => c.retirada_fecha);
      const est = U.estadoPublicidad(p.desde, p.hasta, hoy);
      return {
        id: Number(p.id), nombre: p.nombre, anunciante: p.anunciante, duracion_seg: p.duracion_seg == null ? null : Number(p.duracion_seg),
        desde: p.desde, hasta: p.hasta, dcp: p.dcp, observaciones: p.observaciones, cargada_por: p.cargada_por, complejos,
        estado: est.estado, dias: est.dias, texto: est.texto, avance: U.avancePublicidad(p.desde, p.hasta, hoy), retirada, _norm: p.nombre_norm,
        excede: p.duracion_seg != null && Number(p.duracion_seg) > maxSeg,
      };
    });
    const anunciantes = [...new Set(items.map((i) => i.anunciante).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    if (q.anunciante) items = items.filter((i) => i.anunciante === q.anunciante);
    const palabras = U.palabrasBusqueda(q.q || '');
    if (palabras.length) items = items.filter((i) => palabras.every((w) => i._norm.includes(w)));
    const contadores = {
      todas: items.length,
      vigentes: items.filter((i) => i.estado === 'vigente' || i.estado === 'programada').length,
      por_vencer: items.filter((i) => i.estado === 'por_vencer').length,
      vencidas: items.filter((i) => i.estado === 'vencida').length,
      exceden: items.filter((i) => i.excede).length,
    };
    const estado = String(q.estado || '');
    if (estado === 'vigentes') items = items.filter((i) => i.estado === 'vigente' || i.estado === 'programada');
    else if (estado === 'por_vencer') items = items.filter((i) => i.estado === 'por_vencer');
    else if (estado === 'vencidas') items = items.filter((i) => i.estado === 'vencida');
    else if (estado === 'exceden') items = items.filter((i) => i.excede);
    // Por urgencia: vencidas sin retirar, por vencer, vigentes, programadas
    // y, al final, las vencidas ya retiradas de la playlist.
    const peso = (i) => (i.estado === 'vencida' ? (i.retirada ? 5 : 0) : i.estado === 'por_vencer' ? 1 : i.estado === 'vigente' ? 2 : 3);
    items.sort((a, b) => (peso(a) - peso(b)) || a.hasta.localeCompare(b.hasta) || a.nombre.localeCompare(b.nombre, 'es'));
    for (const i of items) delete i._norm;
    res.json({ items, contadores, anunciantes, hoy, max_seg: maxSeg });
  }));

  router.get('/api/proyeccion/publicidades/:id', ruta(VIEW, async (req, res, user) => {
    const p = await db.get('SELECT p.*, u.name AS cargada_por FROM proy_publicidades p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ?', [C.entero(req.params.id) || 0]);
    if (!p) fail('La publicidad no existe', 404);
    const complejos = (await publicidadConComplejos([Number(p.id)])).get(Number(p.id)) || [];
    if (!C.esGlobal(user)) {
      const propias = new Set((await C.sucursalesPermitidas(user)).map((s) => Number(s.id)));
      if (!complejos.some((c) => propias.has(c.sucursal_id))) fail('No tenés acceso a esa publicidad', 403);
    }
    const hist = await db.all('SELECT h.id, h.detalle, h.created_at, u.name AS por FROM proy_publicidad_historial h LEFT JOIN users u ON u.id = h.created_by WHERE h.publicidad_id = ? ORDER BY h.id DESC', [p.id]);
    const hoy = C.hoy();
    const est = U.estadoPublicidad(p.desde, p.hasta, hoy);
    const maxSeg = (await C.configGeneral()).pub_max_seg;
    res.json({ max_seg: maxSeg, publicidad: { ...p, id: Number(p.id), complejos, estado: est.estado, texto: est.texto, avance: U.avancePublicidad(p.desde, p.hasta, hoy), excede: p.duracion_seg != null && Number(p.duracion_seg) > maxSeg }, historial: hist, puede_editar: await puedeEditarPublicidad(user, p.id), hoy });
  }));

  router.post('/api/proyeccion/publicidades', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const d = datosPublicidad(b);
    const complejos = await leerComplejosPublicidad(user, b.complejos);
    let id;
    await db.transaction(async (tx) => {
      const r = await tx.run('INSERT INTO proy_publicidades (nombre, nombre_norm, anunciante, duracion_seg, desde, hasta, dcp, observaciones, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [d.nombre, d.nombre_norm, d.anunciante, d.duracion_seg, d.desde, d.hasta, d.dcp, d.observaciones, user.id]);
      id = Number(r.lastInsertRowid);
      for (const c of complejos) await tx.run('INSERT INTO proy_publicidad_sucursales (publicidad_id, sucursal_id, salas) VALUES (?, ?, ?)', [id, c.sucursal_id, c.salas ? JSON.stringify(c.salas) : null]);
      await tx.run('INSERT INTO proy_publicidad_historial (publicidad_id, detalle, created_by) VALUES (?, ?, ?)', [id, `Cargada. Vigencia del ${U.fechaCorta(d.desde)} al ${U.fechaCorta(d.hasta)}`, user.id]);
    });
    await C.registrar(req, 'proy_publicidad_crear', 'proy_publicidad', id, `${d.nombre} (${complejos.length} complejo/s), vigencia ${d.desde} a ${d.hasta}`);
    const maxSeg = (await C.configGeneral()).pub_max_seg;
    res.json({ ok: true, id, excede: d.duracion_seg != null && d.duracion_seg > maxSeg, max_seg: maxSeg });
  }));

  router.patch('/api/proyeccion/publicidades/:id', ruta(EDIT, async (req, res, user) => {
    const p = await db.get('SELECT * FROM proy_publicidades WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!p) fail('La publicidad no existe', 404);
    if (!(await puedeEditarPublicidad(user, p.id))) fail('Esta publicidad se exhibe también en complejos que no son tuyos: solo la puede editar Dirección', 403);
    const b = req.body || {};
    const d = datosPublicidad({ nombre: 'nombre' in b ? b.nombre : p.nombre, anunciante: 'anunciante' in b ? b.anunciante : p.anunciante, duracion: 'duracion' in b ? b.duracion : p.duracion_seg, desde: 'desde' in b ? b.desde : p.desde, hasta: 'hasta' in b ? b.hasta : p.hasta, dcp: 'dcp' in b ? b.dcp : p.dcp, observaciones: 'observaciones' in b ? b.observaciones : p.observaciones });
    const complejos = 'complejos' in b ? await leerComplejosPublicidad(user, b.complejos) : null;
    const partes = [];
    if (d.desde !== p.desde || d.hasta !== p.hasta) partes.push(`Vigencia: del ${U.fechaCorta(d.desde)} al ${U.fechaCorta(d.hasta)} (antes del ${U.fechaCorta(p.desde)} al ${U.fechaCorta(p.hasta)})`);
    if (d.nombre !== p.nombre || d.anunciante !== p.anunciante || d.duracion_seg !== (p.duracion_seg == null ? null : Number(p.duracion_seg)) || d.dcp !== p.dcp || d.observaciones !== p.observaciones) partes.push('Datos editados');
    await db.transaction(async (tx) => {
      await tx.run('UPDATE proy_publicidades SET nombre = ?, nombre_norm = ?, anunciante = ?, duracion_seg = ?, desde = ?, hasta = ?, dcp = ?, observaciones = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [d.nombre, d.nombre_norm, d.anunciante, d.duracion_seg, d.desde, d.hasta, d.dcp, d.observaciones, user.id, C.nowIso(), p.id]);
      if (complejos) {
        const antes = await tx.all('SELECT sucursal_id, salas FROM proy_publicidad_sucursales WHERE publicidad_id = ?', [p.id]);
        const nuevos = new Map(complejos.map((c) => [c.sucursal_id, c]));
        let cambio = false;
        for (const a of antes) {
          const n = nuevos.get(Number(a.sucursal_id));
          if (!n) { await tx.run('DELETE FROM proy_publicidad_sucursales WHERE publicidad_id = ? AND sucursal_id = ?', [p.id, a.sucursal_id]); cambio = true; }
          else {
            const salas = n.salas ? JSON.stringify(n.salas) : null;
            if (salas !== (a.salas || null)) { await tx.run('UPDATE proy_publicidad_sucursales SET salas = ? WHERE publicidad_id = ? AND sucursal_id = ?', [salas, p.id, a.sucursal_id]); cambio = true; }
            nuevos.delete(Number(a.sucursal_id));
          }
        }
        for (const n of nuevos.values()) { await tx.run('INSERT INTO proy_publicidad_sucursales (publicidad_id, sucursal_id, salas) VALUES (?, ?, ?)', [p.id, n.sucursal_id, n.salas ? JSON.stringify(n.salas) : null]); cambio = true; }
        if (cambio) partes.push('Cambiaron los complejos o las salas');
      }
      // Si se extendió la vigencia, vuelve a estar en exhibición.
      if (d.hasta > p.hasta) await tx.run('UPDATE proy_publicidad_sucursales SET retirada_fecha = NULL, retirada_por = NULL, retirada_en = NULL WHERE publicidad_id = ?', [p.id]);
      for (const t of partes) await tx.run('INSERT INTO proy_publicidad_historial (publicidad_id, detalle, created_by) VALUES (?, ?, ?)', [p.id, t, user.id]);
    });
    await C.registrar(req, 'proy_publicidad_editar', 'proy_publicidad', p.id, partes.join('; ') || 'sin cambios');
    const maxSeg = (await C.configGeneral()).pub_max_seg;
    res.json({ ok: true, excede: d.duracion_seg != null && d.duracion_seg > maxSeg, max_seg: maxSeg });
  }));

  // "Retirada de la playlist": por complejo, con fecha y quién. Deja de avisar.
  router.post('/api/proyeccion/publicidades/:id/retirar', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const fila = await db.get('SELECT ps.*, p.nombre FROM proy_publicidad_sucursales ps JOIN proy_publicidades p ON p.id = ps.publicidad_id WHERE ps.publicidad_id = ? AND ps.sucursal_id = ?', [C.entero(req.params.id) || 0, suc.id]);
    if (!fila) fail(`Esa publicidad no se exhibe en ${suc.name}`, 404);
    const deshacer = !!b.deshacer;
    const fecha = deshacer ? null : C.fecha(b.fecha || C.hoy(), 'Fecha de retiro', { futuro: false });
    await db.transaction(async (tx) => {
      await tx.run('UPDATE proy_publicidad_sucursales SET retirada_fecha = ?, retirada_por = ?, retirada_en = ? WHERE publicidad_id = ? AND sucursal_id = ?', [fecha, deshacer ? null : user.id, deshacer ? null : C.nowIso(), fila.publicidad_id, suc.id]);
      await tx.run('INSERT INTO proy_publicidad_historial (publicidad_id, detalle, created_by) VALUES (?, ?, ?)', [fila.publicidad_id, deshacer ? `Volvió a la playlist de ${suc.name}` : `Retirada de la playlist de ${suc.name} el ${U.fechaCorta(fecha)}`, user.id]);
    });
    await C.registrar(req, deshacer ? 'proy_publicidad_reponer' : 'proy_publicidad_retirar', 'proy_publicidad', fila.publicidad_id, `${suc.name}: ${fila.nombre}`);
    res.json({ ok: true });
  }));

  router.delete('/api/proyeccion/publicidades/:id', ruta(EDIT, async (req, res, user) => {
    const p = await db.get('SELECT id, nombre FROM proy_publicidades WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!p) fail('La publicidad no existe', 404);
    if (!(await puedeEditarPublicidad(user, p.id))) fail('Esta publicidad se exhibe también en complejos que no son tuyos: solo la puede borrar Dirección', 403);
    await db.run('DELETE FROM proy_publicidades WHERE id = ?', [p.id]);
    await C.registrar(req, 'proy_publicidad_borrar', 'proy_publicidad', p.id, p.nombre);
    res.json({ ok: true });
  }));

  // ---------------- Trailers por disco ----------------
  router.get('/api/proyeccion/discos', ruta(VIEW, async (req, res, user) => {
    const q = req.query || {};
    const suc = await C.exigirSucursal(user, q.sucursal_id);
    const palabras = U.palabrasBusqueda(q.q || '');
    const discos = await db.all('SELECT id, codigo, fecha_ingreso, recibido_por, distribuidora, descripcion FROM proy_discos WHERE sucursal_id = ? ORDER BY fecha_ingreso DESC, id DESC', [suc.id]);
    const lineas = discos.length ? await db.all(`SELECT disco_id, estado, dcp, titulo FROM proy_disco_trailers WHERE disco_id IN (${C.marcas(discos.length)})`, discos.map((d) => d.id)) : [];
    const g = new Map();
    for (const l of lineas) { const k = Number(l.disco_id); if (!g.has(k)) g.set(k, []); g.get(k).push(l); }
    let items = discos.map((d) => {
      const ls = g.get(Number(d.id)) || [];
      return { ...d, id: Number(d.id), total: ls.length, descargados: ls.filter((l) => l.estado === 'si').length, pendientes: ls.filter((l) => l.estado === 'pendiente').length,
        _norm: U.normBusqueda(`${d.codigo} ${d.descripcion || ''} ${d.distribuidora || ''} ${d.recibido_por || ''} ${ls.map((l) => `${l.dcp} ${l.titulo || ''}`).join(' ')}`) };
    });
    if (palabras.length) items = items.filter((i) => palabras.every((w) => i._norm.includes(w)));
    for (const i of items) delete i._norm;
    res.json({ items });
  }));

  async function exigirDisco(user, rawId) {
    const d = await db.get('SELECT * FROM proy_discos WHERE id = ?', [C.entero(rawId) || 0]);
    if (!d) fail('El disco no existe', 404);
    await C.exigirSucursal(user, d.sucursal_id);
    return d;
  }
  function datosDisco(b) {
    const codigo = C.texto(b.codigo, 60);
    if (!codigo) fail('El número o código de disco es obligatorio');
    return { codigo, fecha_ingreso: C.fecha(b.fecha_ingreso || C.hoy(), 'Fecha de ingreso', { futuro: false }), recibido_por: C.texto(b.recibido_por, 120), distribuidora: C.texto(b.distribuidora, 120), descripcion: C.texto(b.descripcion, 200) };
  }
  // Líneas del disco a partir de una lista pegada (un DCP por línea, con la
  // duración opcional al final) o de un arreglo.
  function lineasDisco(b) {
    let items = Array.isArray(b.trailers) ? b.trailers : String(b.texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(\S+)[\s;|\t]+(\d+:\d\d)$/);
      return m ? { dcp: m[1], duracion: m[2] } : { dcp: l.split(/[\s;|\t]/)[0] };
    });
    const vistos = new Set(); const out = [];
    for (const it of items) {
      const dcp = U.normDcp(it.dcp);
      if (!dcp || vistos.has(dcp)) continue;
      vistos.add(dcp);
      const p = U.parseDcp(dcp);
      let dur = null;
      if (it.duracion !== undefined && it.duracion !== null && it.duracion !== '') { dur = U.parseDuracion(it.duracion); if (dur === null) fail(`La duración "${it.duracion}" de ${dcp} no es válida`); }
      out.push({ dcp: dcp.slice(0, 200), titulo: C.texto(it.titulo, 200) || U.tituloSugerido(p) || dcp, duracion_seg: dur });
    }
    return out;
  }

  router.get('/api/proyeccion/discos/:id', ruta(VIEW, async (req, res, user) => {
    const d = await exigirDisco(user, req.params.id);
    const trailers = await db.all(
      `SELECT dt.id, dt.orden, dt.dcp, dt.titulo, dt.duracion_seg, dt.estado, dt.donde, dt.motivo, dt.trailer_id, t.titulo AS titulo_catalogo, t.duracion_seg AS duracion_catalogo
       FROM proy_disco_trailers dt LEFT JOIN proy_trailers t ON t.dcp_norm = dt.dcp_norm WHERE dt.disco_id = ? ORDER BY dt.orden, dt.id`, [d.id]);
    res.json({ disco: { ...d, id: Number(d.id) }, trailers: trailers.map((t) => ({ ...t, id: Number(t.id), titulo: t.titulo_catalogo || t.titulo, duracion_seg: t.duracion_seg ?? t.duracion_catalogo, en_catalogo: !!t.trailer_id })) });
  }));

  router.post('/api/proyeccion/discos', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const d = datosDisco(b);
    const lineas = lineasDisco(b);
    const repetido = await db.get('SELECT id FROM proy_discos WHERE sucursal_id = ? AND codigo = ?', [suc.id, d.codigo]);
    if (repetido) fail(`Ya hay un disco ${d.codigo} registrado en ${suc.name}`, 409);
    let id;
    await db.transaction(async (tx) => {
      const r = await tx.run('INSERT INTO proy_discos (sucursal_id, codigo, fecha_ingreso, recibido_por, distribuidora, descripcion, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [suc.id, d.codigo, d.fecha_ingreso, d.recibido_por || user.name, d.distribuidora, d.descripcion, user.id]);
      id = Number(r.lastInsertRowid);
      let orden = 0;
      for (const l of lineas) { orden += 1; await tx.run('INSERT INTO proy_disco_trailers (disco_id, orden, dcp, dcp_norm, titulo, duracion_seg) VALUES (?, ?, ?, ?, ?, ?)', [id, orden, l.dcp, l.dcp, l.titulo, l.duracion_seg]); }
    });
    await C.registrar(req, 'proy_disco_crear', 'proy_disco', id, `${suc.name}: disco ${d.codigo} con ${lineas.length} trailer(s)`);
    res.json({ ok: true, id });
  }));

  router.patch('/api/proyeccion/discos/:id', ruta(EDIT, async (req, res, user) => {
    const actual = await exigirDisco(user, req.params.id);
    const b = req.body || {};
    const d = datosDisco({ codigo: 'codigo' in b ? b.codigo : actual.codigo, fecha_ingreso: 'fecha_ingreso' in b ? b.fecha_ingreso : actual.fecha_ingreso, recibido_por: 'recibido_por' in b ? b.recibido_por : actual.recibido_por, distribuidora: 'distribuidora' in b ? b.distribuidora : actual.distribuidora, descripcion: 'descripcion' in b ? b.descripcion : actual.descripcion });
    const repetido = await db.get('SELECT id FROM proy_discos WHERE sucursal_id = ? AND codigo = ? AND id != ?', [actual.sucursal_id, d.codigo, actual.id]);
    if (repetido) fail(`Ya hay otro disco ${d.codigo} en este complejo`, 409);
    const nuevas = b.texto || b.trailers ? lineasDisco(b) : [];
    await db.transaction(async (tx) => {
      await tx.run('UPDATE proy_discos SET codigo = ?, fecha_ingreso = ?, recibido_por = ?, distribuidora = ?, descripcion = ?, updated_by = ?, updated_at = ? WHERE id = ?', [d.codigo, d.fecha_ingreso, d.recibido_por, d.distribuidora, d.descripcion, user.id, C.nowIso(), actual.id]);
      if (nuevas.length) {
        const ya = await tx.all('SELECT dcp_norm, orden FROM proy_disco_trailers WHERE disco_id = ?', [actual.id]);
        const tiene = new Set(ya.map((y) => y.dcp_norm)); let orden = ya.reduce((mx, y) => Math.max(mx, Number(y.orden)), 0);
        for (const l of nuevas) { if (tiene.has(l.dcp)) continue; orden += 1; await tx.run('INSERT INTO proy_disco_trailers (disco_id, orden, dcp, dcp_norm, titulo, duracion_seg) VALUES (?, ?, ?, ?, ?, ?)', [actual.id, orden, l.dcp, l.dcp, l.titulo, l.duracion_seg]); }
      }
    });
    await C.registrar(req, 'proy_disco_editar', 'proy_disco', actual.id, `disco ${d.codigo}`);
    res.json({ ok: true });
  }));

  // "Guardar y sumar al catálogo": guarda el estado de cada trailer y suma
  // los descargados al catálogo del complejo, sin cargarlos dos veces.
  router.put('/api/proyeccion/discos/:id/trailers', ruta(EDIT, async (req, res, user) => {
    const d = await exigirDisco(user, req.params.id);
    const items = Array.isArray((req.body || {}).trailers) ? req.body.trailers : [];
    const actuales = await db.all('SELECT * FROM proy_disco_trailers WHERE disco_id = ?', [d.id]);
    const porId = new Map(actuales.map((a) => [Number(a.id), a]));
    const cambios = [];
    for (const it of items) {
      const a = porId.get(C.entero(it.id));
      if (!a) fail('Hay un trailer que no pertenece a este disco');
      const estado = ['pendiente', 'si', 'no'].includes(it.estado) ? it.estado : a.estado;
      let dur = a.duracion_seg;
      if ('duracion' in it && it.duracion !== null && it.duracion !== '') { dur = U.parseDuracion(it.duracion); if (dur === null) fail(`La duración "${it.duracion}" de ${a.dcp} no es válida`); }
      cambios.push({ a, estado, donde: estado === 'si' ? (C.texto('donde' in it ? it.donde : a.donde, 120)) : null, motivo: estado === 'no' ? C.texto('motivo' in it ? it.motivo : a.motivo, 200) : null, titulo: C.texto('titulo' in it ? it.titulo : a.titulo, 200) || a.titulo, dur });
    }
    let sumados = 0; let yaEstaban = 0;
    await db.transaction(async (tx) => {
      for (const c of cambios) {
        let trailerId = c.a.trailer_id;
        if (c.estado === 'si') {
          const r = await sumarTrailer(tx, datosTrailer({ dcp: c.a.dcp, titulo: c.titulo, duracion: c.dur }), d.sucursal_id, user.id, { discoId: d.id, fecha: d.fecha_ingreso > C.hoy() ? C.hoy() : d.fecha_ingreso });
          trailerId = r.id;
          if (r.sumado) sumados += 1; else yaEstaban += 1;
        }
        await tx.run('UPDATE proy_disco_trailers SET estado = ?, donde = ?, motivo = ?, titulo = ?, duracion_seg = ?, trailer_id = ?, updated_by = ?, updated_at = ? WHERE id = ?', [c.estado, c.donde, c.motivo, c.titulo, c.dur, trailerId, user.id, C.nowIso(), c.a.id]);
      }
    });
    await C.registrar(req, 'proy_disco_guardar', 'proy_disco', d.id, `disco ${d.codigo}: ${sumados} trailer(s) sumados al catálogo`);
    res.json({ ok: true, sumados, ya_estaban: yaEstaban });
  }));

  router.delete('/api/proyeccion/discos/:id', ruta(EDIT, async (req, res, user) => {
    const d = await exigirDisco(user, req.params.id);
    await db.run('DELETE FROM proy_discos WHERE id = ?', [d.id]);
    await C.registrar(req, 'proy_disco_borrar', 'proy_disco', d.id, `disco ${d.codigo} (los trailers ya sumados al catálogo se conservan)`);
    res.json({ ok: true });
  }));

  // ---------------- Contenido de servidores ----------------
  // "También en": a cada contenido (activo o autorizado) le agrega en qué
  // otros servidores del complejo está la misma película. Primero se busca
  // el mismo DCP exacto (U.normDcp); si en ese servidor no está exacto, se
  // busca por título (U.claveTitulo: sin versión, idioma ni sufijos). Los
  // borrados no cuentan. tambien = [{ servidor_id, nombre, dcps, exacto }].
  function marcarTambien(servidores) {
    const idx = servidores.map((s) => {
      const exacto = new Map(); const titulo = new Map();
      for (const c of s.contenidos) {
        const d = U.normDcp(c.dcp); const k = U.claveTitulo(c.dcp);
        if (!exacto.has(d)) exacto.set(d, []); exacto.get(d).push(c.dcp);
        if (k) { if (!titulo.has(k)) titulo.set(k, []); titulo.get(k).push(c.dcp); }
      }
      return { s, exacto, titulo };
    });
    for (const a of idx) {
      for (const c of a.s.contenidos) {
        const d = U.normDcp(c.dcp); const k = U.claveTitulo(c.dcp);
        c.clave_titulo = k || null;
        c.tambien = [];
        for (const b of idx) {
          if (b === a) continue;
          const ex = b.exacto.get(d);
          const dcps = ex || (k ? b.titulo.get(k) : null);
          if (dcps && dcps.length) c.tambien.push({ servidor_id: b.s.id, tipo: b.s.tipo, nombre: b.s.sala, dcps: [...new Set(dcps)], exacto: !!ex });
        }
        // Primero las salas (en orden) y el TMS al final: "Sala 4 · TMS".
        c.tambien.sort((x, y) => (x.tipo === 'tms') - (y.tipo === 'tms'));
      }
    }
  }

  router.get('/api/proyeccion/servidores', ruta(VIEW, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    await asegurarServidores(suc.id);
    const [servs, contenidos] = await Promise.all([
      db.all(
        `SELECT sv.*, sa.numero AS sala_numero, sa.nombre AS sala_nombre, sa.activa AS sala_activa, e.servidor_modelo, e.servidor_serie, u.name AS libre_por_nombre
         FROM proy_servidores sv LEFT JOIN proy_salas sa ON sa.id = sv.sala_id
         LEFT JOIN proy_equipos e ON e.sala_id = sv.sala_id AND e.activo = 1 LEFT JOIN users u ON u.id = sv.libre_por
         WHERE sv.sucursal_id = ?`, [suc.id]),
      db.all(
        `SELECT c.id, c.servidor_id, c.dcp, c.tamano_gb, c.tipo, c.nota, c.estado, c.autorizado_en, c.borrado_en, ua.name AS autorizado_por, ub.name AS borrado_por
         FROM proy_servidor_contenidos c LEFT JOIN users ua ON ua.id = c.autorizado_por LEFT JOIN users ub ON ub.id = c.borrado_por
         WHERE c.sucursal_id = ? ORDER BY c.id`, [suc.id]),
    ]);
    const g = new Map();
    for (const c of contenidos) { const k = Number(c.servidor_id); if (!g.has(k)) g.set(k, []); g.get(k).push({ ...c, id: Number(c.id), tamano_gb: c.tamano_gb == null ? null : Number(c.tamano_gb) }); }
    const servidores = servs.filter((s) => s.tipo === 'tms' || Number(s.sala_activa) === 1).map((s) => {
      const todos = g.get(Number(s.id)) || [];
      const activos = todos.filter((c) => c.estado !== 'borrado');
      const usado = activos.reduce((t, c) => t + (c.tamano_gb || 0), 0);
      const esp = U.espacioServidor(s.capacidad_gb, s.libre_gb, usado);
      return {
        id: Number(s.id), tipo: s.tipo, sala_id: s.sala_id == null ? null : Number(s.sala_id), sala_numero: s.sala_numero == null ? null : Number(s.sala_numero),
        // Se muestra el SERVIDOR (antes salía el modelo del proyector). "nombre"
        // es el título de la tarjeta: "Sala 3 · Doremi IMS3000".
        nombre: U.nombreServidor(s).titulo, sala: U.nombreServidor(s).sala, servidor: U.nombreServidor(s).servidor,
        nombre_propio: s.nombre || null, modelo: s.servidor_modelo || null, serie: s.servidor_serie || null,
        capacidad_gb: esp.capacidad, libre_gb: esp.libre, libre_calculado: esp.calculado, usado_pct: esp.usadoPct, poco_espacio: esp.poco,
        libre_por: s.libre_por_nombre, libre_en: s.libre_en, contenidos: activos, borrados: todos.filter((c) => c.estado === 'borrado').reverse().slice(0, 50),
      };
    }).sort((a, b) => (a.tipo === 'tms' ? -1 : b.tipo === 'tms' ? 1 : a.sala_numero - b.sala_numero));
    marcarTambien(servidores);
    res.json({ servidores, puede_autorizar: AUTORIZA.includes(user.role) });
  }));

  router.patch('/api/proyeccion/servidores/:id', ruta(EDIT, async (req, res, user) => {
    const s = await exigirServidor(user, req.params.id);
    const b = req.body || {};
    const sets = []; const params = [];
    // Nombre propio del servidor (opcional). Vacío = se vuelve a mostrar el modelo.
    if ('nombre' in b) { sets.push('nombre = ?'); params.push(C.texto(b.nombre, 80)); }
    if ('capacidad_gb' in b) { sets.push('capacidad_gb = ?'); params.push(C.numero(b.capacidad_gb, 'Capacidad', { max: 1000000 })); }
    if ('libre_gb' in b) { const libre = C.numero(b.libre_gb, 'Espacio disponible', { max: 1000000 }); sets.push('libre_gb = ?', 'libre_por = ?', 'libre_en = ?'); params.push(libre, user.id, C.nowIso()); }
    if (!sets.length) fail('No hay nada para guardar');
    await db.run(`UPDATE proy_servidores SET ${sets.join(', ')} WHERE id = ?`, [...params, s.id]);
    const fila = await db.get('SELECT capacidad_gb, libre_gb FROM proy_servidores WHERE id = ?', [s.id]);
    if (fila.capacidad_gb != null && fila.libre_gb != null && Number(fila.libre_gb) > Number(fila.capacidad_gb)) {
      await db.run('UPDATE proy_servidores SET capacidad_gb = ?, libre_gb = ?, libre_por = ?, libre_en = ? WHERE id = ?', [s.capacidad_gb, s.libre_gb, s.libre_por, s.libre_en, s.id]);
      fail('El espacio disponible no puede ser mayor que la capacidad del disco');
    }
    await C.registrar(req, 'proy_servidor_editar', 'proy_servidor', s.id, 'nombre' in b ? `nombre: ${C.texto(b.nombre, 80) || '(sin nombre propio)'}; capacidad o espacio disponible` : 'capacidad o espacio disponible');
    res.json({ ok: true });
  }));

  // Cargar contenidos (uno o varios; también una lista pegada).
  router.post('/api/proyeccion/servidores/:id/contenidos', ruta(EDIT, async (req, res, user) => {
    const s = await exigirServidor(user, req.params.id);
    const b = req.body || {};
    let items = Array.isArray(b.items) ? b.items : String(b.texto || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
      // "DCP 297" / "DCP; 297; nota"
      const partes = l.split(/\s*[;\t|]\s*/);
      if (partes.length > 1) return { dcp: partes[0], tamano_gb: partes[1], nota: partes[2] || '' };
      const m = l.match(/^(\S+)\s+([\d.,]+)\s*(?:gb)?$/i);
      return m ? { dcp: m[1], tamano_gb: m[2] } : { dcp: l.split(/\s/)[0] };
    });
    if (b.tipo) items = items.map((it) => ({ tipo: b.tipo, ...it }));
    if (!items.length) fail('No hay contenidos para cargar');
    const datos = items.map(datosContenido);
    const ya = await db.all("SELECT dcp FROM proy_servidor_contenidos WHERE servidor_id = ? AND estado != 'borrado'", [s.id]);
    const tiene = new Set(ya.map((y) => y.dcp));
    let cargados = 0; let repetidos = 0;
    await db.transaction(async (tx) => {
      for (const d of datos) {
        if (tiene.has(d.dcp)) { repetidos += 1; continue; }
        tiene.add(d.dcp);
        await tx.run('INSERT INTO proy_servidor_contenidos (servidor_id, sucursal_id, dcp, tamano_gb, tipo, nota, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [s.id, s.sucursal_id, d.dcp, d.tamano_gb, d.tipo, d.nota, user.id]);
        cargados += 1;
      }
    });
    if (!cargados) fail('Esos contenidos ya estaban cargados en este servidor', 409);
    await C.registrar(req, 'proy_contenido_cargar', 'proy_servidor', s.id, `${cargados} contenido(s)`);
    res.json({ ok: true, cargados, repetidos });
  }));

  async function exigirContenido(user, rawId) {
    const c = await db.get('SELECT * FROM proy_servidor_contenidos WHERE id = ?', [C.entero(rawId) || 0]);
    if (!c) fail('El contenido no existe', 404);
    await C.exigirSucursal(user, c.sucursal_id);
    return c;
  }

  router.patch('/api/proyeccion/contenidos/:id', ruta(EDIT, async (req, res, user) => {
    const c = await exigirContenido(user, req.params.id);
    if (c.estado === 'borrado') fail('Ese contenido ya fue borrado del servidor');
    const b = req.body || {};
    const d = datosContenido({ dcp: c.dcp, tamano_gb: 'tamano_gb' in b ? b.tamano_gb : c.tamano_gb, tipo: 'tipo' in b ? b.tipo : c.tipo, nota: 'nota' in b ? b.nota : c.nota });
    await db.run('UPDATE proy_servidor_contenidos SET tamano_gb = ?, tipo = ?, nota = ?, updated_by = ?, updated_at = ? WHERE id = ?', [d.tamano_gb, d.tipo, d.nota, user.id, C.nowIso(), c.id]);
    await C.registrar(req, 'proy_contenido_editar', 'proy_contenido', c.id, c.dcp);
    res.json({ ok: true });
  }));

  // Quitar un contenido cargado por error (no es el flujo de borrado del
  // servidor: para eso está autorizar + "Ya lo borré").
  router.delete('/api/proyeccion/contenidos/:id', ruta(EDIT, async (req, res, user) => {
    const c = await exigirContenido(user, req.params.id);
    if (c.estado !== 'activo') fail('Solo se puede quitar un contenido que no fue autorizado ni borrado');
    await db.run('DELETE FROM proy_servidor_contenidos WHERE id = ?', [c.id]);
    await C.registrar(req, 'proy_contenido_quitar', 'proy_contenido', c.id, `${c.dcp} (cargado por error)`);
    res.json({ ok: true });
  }));

  // Autorizar (o desautorizar) el borrado: solo Directora, Admin y Gerente.
  router.post('/api/proyeccion/servidores/autorizar', ruta(AUTORIZA, async (req, res, user) => {
    const b = req.body || {};
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(C.entero).filter(Boolean))];
    if (!ids.length) fail('Tildá al menos un contenido');
    const deshacer = !!b.deshacer;
    const filas = await db.all(`SELECT c.id, c.dcp, c.estado, c.sucursal_id, c.servidor_id FROM proy_servidor_contenidos c WHERE c.id IN (${C.marcas(ids.length)})`, ids);
    if (filas.length !== ids.length) fail('Alguno de los contenidos ya no existe');
    const sucs = [...new Set(filas.map((f) => Number(f.sucursal_id)))];
    for (const sid of sucs) await C.exigirSucursal(user, sid);
    const desde = deshacer ? 'autorizado' : 'activo';
    const aplican = filas.filter((f) => f.estado === desde);
    if (!aplican.length) fail(deshacer ? 'Esos contenidos no estaban autorizados' : 'Esos contenidos ya estaban autorizados o borrados');
    const ahora = C.nowIso();
    await db.transaction(async (tx) => {
      for (const f of aplican) {
        if (deshacer) await tx.run("UPDATE proy_servidor_contenidos SET estado = 'activo', autorizado_por = NULL, autorizado_en = NULL WHERE id = ?", [f.id]);
        else await tx.run("UPDATE proy_servidor_contenidos SET estado = 'autorizado', autorizado_por = ?, autorizado_en = ? WHERE id = ?", [user.id, ahora, f.id]);
      }
    });
    await C.registrar(req, deshacer ? 'proy_borrado_desautorizar' : 'proy_borrado_autorizar', 'proy_contenido', null, `${aplican.length} contenido(s): ${aplican.map((f) => f.dcp).join(', ')}`);
    if (!deshacer) {
      for (const sid of sucs) {
        const de = aplican.filter((f) => Number(f.sucursal_id) === sid);
        if (!de.length) continue;
        await C.notificar({
          sucursalId: sid, rolesDestino: C.ROLES_AVISO.borrado, senderId: user.id, excluirUserId: user.id,
          titulo: `${user.name} autorizó borrar ${de.length} contenido${de.length === 1 ? '' : 's'} de los servidores`,
          cuerpo: `${de.slice(0, 12).map((f) => f.dcp).join(', ')}${de.length > 12 ? '…' : ''}. Cuando lo borres, marcá "Ya lo borré".`,
          link: `/proyeccion.html?vista=servidores&complejo=${sid}`,
        });
      }
    }
    res.json({ ok: true, cantidad: aplican.length });
  }));

  // "Ya lo borré": lo confirma quien lo borró del servidor.
  router.post('/api/proyeccion/contenidos/:id/borrado', ruta(EDIT, async (req, res, user) => {
    const c = await exigirContenido(user, req.params.id);
    if (c.estado === 'borrado') fail('Ese contenido ya estaba marcado como borrado', 409);
    if (c.estado !== 'autorizado') fail('Todavía no se autorizó el borrado de ese contenido', 409);
    await db.transaction(async (tx) => {
      await tx.run("UPDATE proy_servidor_contenidos SET estado = 'borrado', borrado_por = ?, borrado_en = ? WHERE id = ?", [user.id, C.nowIso(), c.id]);
      // Se actualiza el espacio libre informado (si había uno cargado).
      if (c.tamano_gb != null) {
        const s = await tx.get('SELECT capacidad_gb, libre_gb FROM proy_servidores WHERE id = ?', [c.servidor_id]);
        if (s && s.libre_gb != null) {
          let libre = Number(s.libre_gb) + Number(c.tamano_gb);
          if (s.capacidad_gb != null) libre = Math.min(libre, Number(s.capacidad_gb));
          await tx.run('UPDATE proy_servidores SET libre_gb = ?, libre_por = ?, libre_en = ? WHERE id = ?', [libre, user.id, C.nowIso(), c.servidor_id]);
        }
      }
    });
    await C.registrar(req, 'proy_borrado_confirmar', 'proy_contenido', c.id, c.dcp);
    res.json({ ok: true });
  }));
}

module.exports = { register, asegurarServidores };
