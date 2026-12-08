// ---------------------------------------------------------------------
// Módulo Proyección: Carga de DCP.
//
// Cada DCP que ingresa al complejo (proy_dcp_ingresos) y en qué salas o en
// el TMS quedó cargado (proy_dcp_cargas: un renglón por destino elegido;
// con fecha de carga si ya se cargó).
//
// Estado (se calcula, no se guarda):
//   no_se_carga  se recibió y no se va a cargar;
//   recibido     se va a cargar y todavía no está en ningún destino;
//   cargando     está en algunos de los destinos elegidos;
//   cargado      está en todos los destinos elegidos.
//
// Permisos, iguales al resto de Proyección: ver, PROY_VIEW_ROLES; cargar y
// editar, PROY_EDIT_ROLES; borrar, PROY_BORRA_ROLES (Directora, Admin y
// Gerentes). Dirección y Administración ven todos los complejos; el resto,
// solo los suyos. Todo se valida acá, en el servidor.
// ---------------------------------------------------------------------
const C = require('./core');
const { db, roles, U, fail, ruta } = C;

const VIEW = roles.PROY_VIEW_ROLES;
const EDIT = roles.PROY_EDIT_ROLES;
const BORRA = roles.PROY_BORRA_ROLES;

const claveDe = (c) => (c.destino === 'tms' ? 'tms' : `s${c.sala_id}`);
function estadoDe(ingreso, cargas) {
  if (!Number(ingreso.se_carga)) return 'no_se_carga';
  const hechas = cargas.filter((c) => c.cargado_en).length;
  if (!hechas) return 'recibido';
  return hechas === cargas.length ? 'cargado' : 'cargando';
}

// Destinos válidos de un complejo: el TMS y cada sala.
async function destinosDe(sucursalId) {
  const salas = await db.all('SELECT id, numero, nombre, activa FROM proy_salas WHERE sucursal_id = ? ORDER BY numero', [sucursalId]);
  const m = new Map([['tms', { clave: 'tms', destino: 'tms', sala_id: null, nombre: 'TMS', activa: true }]]);
  for (const s of salas) m.set(`s${s.id}`, { clave: `s${s.id}`, destino: 'sala', sala_id: Number(s.id), nombre: s.nombre || `Sala ${s.numero}`, activa: Number(s.activa) === 1 });
  return m;
}

// Lista de cargas pedida en el formulario: [{ clave, cargado_en }].
function leerCargas(lista, destinos) {
  const out = []; const vistos = new Set();
  for (const it of Array.isArray(lista) ? lista : []) {
    const clave = String((it && it.clave) || '');
    const d = destinos.get(clave);
    if (!d) fail('Hay una sala que no es de este complejo');
    if (vistos.has(clave)) continue;
    vistos.add(clave);
    const f = it.cargado_en === null || it.cargado_en === undefined || it.cargado_en === '' ? null : C.fecha(it.cargado_en, `Fecha de carga en ${d.nombre}`, { futuro: false });
    out.push({ ...d, cargado_en: f });
  }
  return out;
}

async function exigirUsuario(rawId, porDefecto) {
  const id = C.entero(rawId) || porDefecto;
  const u = await db.get('SELECT id, name FROM users WHERE id = ? AND active = 1', [id]);
  if (!u) fail('Elegí quién recibió el DCP');
  return Number(u.id);
}

// Suma el DCP al Contenido de servidores de ese destino, si no estaba.
// Devuelve true si lo agregó.
async function sumarAlServidor(tx, sucursalId, carga, dcp, userId) {
  const srv = carga.destino === 'tms'
    ? await tx.get("SELECT id FROM proy_servidores WHERE sucursal_id = ? AND tipo = 'tms'", [sucursalId])
    : await tx.get("SELECT id FROM proy_servidores WHERE sucursal_id = ? AND tipo = 'sala' AND sala_id = ?", [sucursalId, carga.sala_id]);
  if (!srv) return false;
  const nombre = U.normDcp(dcp).slice(0, 200);
  if (!nombre) return false;
  const ya = await tx.get("SELECT 1 AS x FROM proy_servidor_contenidos WHERE servidor_id = ? AND dcp = ? AND estado != 'borrado'", [srv.id, nombre]);
  if (ya) return false;
  const p = U.parseDcp(nombre);
  const tipo = p.tipo === 'TLR' || p.tipo === 'TSR' ? 'trailer' : (p.tipo === 'ADV' || p.tipo === 'SPT' || p.tipo === 'PSA' ? 'publicidad' : 'pelicula');
  await tx.run('INSERT INTO proy_servidor_contenidos (servidor_id, sucursal_id, dcp, tipo, nota, created_by) VALUES (?, ?, ?, ?, ?, ?)', [srv.id, sucursalId, nombre, tipo, 'Desde Carga de DCP', userId]);
  return true;
}

// Ingresos de uno o más complejos, con sus cargas y si cada una ya figura
// en el Contenido de servidores.
async function listar(ids) {
  if (!ids.length) return [];
  const m = C.marcas(ids.length);
  const [ingresos, salas, conts] = await Promise.all([
    db.all(`SELECT i.*, u.name AS recibio, s.name AS complejo FROM proy_dcp_ingresos i JOIN sucursales s ON s.id = i.sucursal_id LEFT JOIN users u ON u.id = i.recibido_por
            WHERE i.sucursal_id IN (${m}) ORDER BY i.fecha_ingreso DESC, i.id DESC LIMIT 1500`, ids),
    db.all(`SELECT id, numero, nombre FROM proy_salas WHERE sucursal_id IN (${m})`, ids),
    db.all(`SELECT c.dcp, sv.sucursal_id, sv.tipo, sv.sala_id FROM proy_servidor_contenidos c JOIN proy_servidores sv ON sv.id = c.servidor_id WHERE c.estado != 'borrado' AND c.sucursal_id IN (${m})`, ids),
  ]);
  const cargas = ingresos.length ? await db.all(
    `SELECT c.*, u.name AS cargo FROM proy_dcp_cargas c JOIN proy_dcp_ingresos i ON i.id = c.ingreso_id LEFT JOIN users u ON u.id = c.cargado_por WHERE i.sucursal_id IN (${m}) ORDER BY c.id`, ids) : [];
  const nombreSala = new Map(salas.map((s) => [Number(s.id), { nombre: s.nombre || `Sala ${s.numero}`, numero: Number(s.numero) }]));
  const enServidor = new Set(conts.map((c) => `${c.sucursal_id}|${c.tipo === 'tms' ? 'tms' : `s${c.sala_id}`}|${c.dcp}`));
  const porIngreso = new Map();
  for (const c of cargas) { const k = Number(c.ingreso_id); if (!porIngreso.has(k)) porIngreso.set(k, []); porIngreso.get(k).push(c); }
  return ingresos.map((i) => {
    const cs = (porIngreso.get(Number(i.id)) || []).map((c) => {
      const clave = claveDe(c); const sala = c.destino === 'sala' ? nombreSala.get(Number(c.sala_id)) : null;
      return { clave, destino: c.destino, sala_id: c.sala_id == null ? null : Number(c.sala_id), nombre: c.destino === 'tms' ? 'TMS' : (sala ? sala.nombre : 'Sala'), orden: c.destino === 'tms' ? 0 : (sala ? sala.numero : 999),
        cargado_en: c.cargado_en || null, cargado_por: c.cargado_en ? (c.cargo || null) : null, en_servidor: enServidor.has(`${i.sucursal_id}|${clave}|${U.normDcp(i.dcp).slice(0, 200)}`) };
    }).sort((x, y) => x.orden - y.orden);
    return {
      id: Number(i.id), sucursal_id: Number(i.sucursal_id), complejo: i.complejo, dcp: i.dcp, fecha_ingreso: i.fecha_ingreso, numero_copia: i.numero_copia || null,
      recibido_por: i.recibido_por == null ? null : Number(i.recibido_por), recibio: i.recibio || null, se_carga: Number(i.se_carga) === 1, nota: i.nota || null,
      estado: estadoDe(i, cs), cargas: cs, busqueda: i.busqueda,
    };
  });
}

function register(router) {
  router.get('/api/proyeccion/dcp', ruta(VIEW, async (req, res, user) => {
    const q = req.query || {};
    const alcance = await C.exigirAlcance(user, q.sucursal_id);
    let items = await listar(alcance.ids);
    const total = items.length;
    const cuentas = { recibido: 0, cargando: 0, cargado: 0, no_se_carga: 0 };
    for (const i of items) cuentas[i.estado] += 1;
    const from = q.from && U.esFecha(String(q.from)) ? String(q.from) : null;
    const to = q.to && U.esFecha(String(q.to)) ? String(q.to) : null;
    if (from) items = items.filter((i) => i.fecha_ingreso >= from);
    if (to) items = items.filter((i) => i.fecha_ingreso <= to);
    if (q.estado && q.estado in cuentas) items = items.filter((i) => i.estado === q.estado);
    if (q.destino) items = items.filter((i) => i.cargas.some((c) => c.clave === String(q.destino)));
    const palabras = U.palabrasBusqueda(q.q || '');
    if (palabras.length) items = items.filter((i) => { const t = `${i.busqueda} ${U.normBusqueda(i.recibio || '')}`; return palabras.every((w) => t.includes(w)); });
    res.json({
      hoy: C.hoy(), todos: alcance.todas, total, cuentas,
      items: items.slice(0, 400).map(({ busqueda, ...i }) => i), hay_mas: items.length > 400,
      puede: { editar: EDIT.includes(user.role), borrar: BORRA.includes(user.role) },
    });
  }));

  // Quiénes pueden figurar como "lo recibió": la gente de Proyección de ese
  // complejo, Dirección y Administración, y quien está cargando.
  router.get('/api/proyeccion/dcp/usuarios', ruta(VIEW, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const rows = await db.all(
      `SELECT DISTINCT u.id, u.name FROM users u LEFT JOIN user_sucursales us ON us.user_id = u.id
       WHERE u.active = 1 AND u.role IN (${C.marcas(VIEW.length)}) AND (us.sucursal_id = ? OR u.role IN (${C.marcas(roles.PROY_GLOBAL_ROLES.length)})) ORDER BY u.name`,
      [...VIEW, suc.id, ...roles.PROY_GLOBAL_ROLES]);
    const lista = rows.map((u) => ({ id: Number(u.id), name: u.name }));
    if (!lista.some((u) => u.id === Number(user.id))) lista.unshift({ id: Number(user.id), name: user.name });
    res.json({ usuarios: lista, yo: Number(user.id) });
  }));

  async function exigirIngreso(user, rawId) {
    const i = await db.get('SELECT * FROM proy_dcp_ingresos WHERE id = ?', [C.entero(rawId) || 0]);
    if (!i) fail('Ese ingreso de DCP no existe', 404);
    await C.exigirSucursal(user, i.sucursal_id);
    return i;
  }
  async function datos(b, sucursalId, user, actual) {
    const dcp = 'dcp' in b || !actual ? C.texto(b.dcp, 200) : actual.dcp;
    if (!dcp) fail('Escribí el nombre o título del DCP');
    const seCarga = 'se_carga' in b || !actual ? (b.se_carga === false || b.se_carga === 0 || b.se_carga === '0' ? 0 : 1) : Number(actual.se_carga);
    const copia = 'numero_copia' in b || !actual ? C.texto(b.numero_copia, 40) : actual.numero_copia;
    return {
      dcp, seCarga, copia,
      fecha: 'fecha_ingreso' in b || !actual ? C.fecha(b.fecha_ingreso || C.hoy(), 'Fecha de ingreso', { futuro: false }) : actual.fecha_ingreso,
      recibido: 'recibido_por' in b || !actual ? await exigirUsuario(b.recibido_por, Number(user.id)) : actual.recibido_por,
      nota: 'nota' in b || !actual ? C.texto(b.nota, 300) : actual.nota,
      busqueda: U.normBusqueda(`${dcp} ${copia || ''}`),
      cargas: 'cargas' in b || !actual ? (seCarga ? leerCargas(b.cargas, await destinosDe(sucursalId)) : []) : null,
    };
  }
  // Deja las cargas del ingreso iguales a la lista pedida. Lo que ya estaba
  // cargado conserva quién lo cargó.
  async function guardarCargas(tx, ingresoId, cargas, userId) {
    const actuales = await tx.all('SELECT * FROM proy_dcp_cargas WHERE ingreso_id = ?', [ingresoId]);
    const porClave = new Map(actuales.map((c) => [claveDe(c), c]));
    const pedidas = new Set(cargas.map((c) => c.clave));
    for (const c of actuales) if (!pedidas.has(claveDe(c))) await tx.run('DELETE FROM proy_dcp_cargas WHERE id = ?', [c.id]);
    for (const c of cargas) {
      const ya = porClave.get(c.clave);
      if (!ya) await tx.run('INSERT INTO proy_dcp_cargas (ingreso_id, destino, sala_id, cargado_por, cargado_en) VALUES (?, ?, ?, ?, ?)', [ingresoId, c.destino, c.sala_id, c.cargado_en ? userId : null, c.cargado_en]);
      else if ((ya.cargado_en || null) !== c.cargado_en) await tx.run('UPDATE proy_dcp_cargas SET cargado_en = ?, cargado_por = ? WHERE id = ?', [c.cargado_en, c.cargado_en ? (ya.cargado_en ? ya.cargado_por : userId) : null, ya.id]);
    }
  }

  router.post('/api/proyeccion/dcp', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const d = await datos(b, suc.id, user, null);
    let id;
    await db.transaction(async (tx) => {
      const r = await tx.run('INSERT INTO proy_dcp_ingresos (sucursal_id, dcp, busqueda, fecha_ingreso, numero_copia, recibido_por, se_carga, nota, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [suc.id, d.dcp, d.busqueda, d.fecha, d.copia, d.recibido, d.seCarga, d.nota, user.id]);
      id = Number(r.lastInsertRowid);
      await guardarCargas(tx, id, d.cargas, user.id);
    });
    await C.registrar(req, 'proy_dcp_crear', 'proy_dcp', id, `${suc.name}: ${d.dcp}${d.copia ? ` (copia ${d.copia})` : ''}`);
    res.json({ ok: true, id });
  }));

  router.patch('/api/proyeccion/dcp/:id', ruta(EDIT, async (req, res, user) => {
    const i = await exigirIngreso(user, req.params.id);
    const d = await datos(req.body || {}, i.sucursal_id, user, i);
    await db.transaction(async (tx) => {
      await tx.run('UPDATE proy_dcp_ingresos SET dcp = ?, busqueda = ?, fecha_ingreso = ?, numero_copia = ?, recibido_por = ?, se_carga = ?, nota = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [d.dcp, d.busqueda, d.fecha, d.copia, d.recibido, d.seCarga, d.nota, user.id, C.nowIso(), i.id]);
      if (d.cargas) await guardarCargas(tx, i.id, d.cargas, user.id);
      else if (!d.seCarga) await tx.run('DELETE FROM proy_dcp_cargas WHERE ingreso_id = ?', [i.id]);
    });
    await C.registrar(req, 'proy_dcp_editar', 'proy_dcp', i.id, d.dcp);
    res.json({ ok: true });
  }));

  // Tildar (o destildar) una sala o el TMS desde la tarjeta. Con
  // "sumar_contenido" lo agrega al Contenido de servidores si no estaba.
  router.put('/api/proyeccion/dcp/:id/cargas/:clave', ruta(EDIT, async (req, res, user) => {
    const i = await exigirIngreso(user, req.params.id);
    const b = req.body || {};
    const destino = (await destinosDe(i.sucursal_id)).get(String(req.params.clave));
    if (!destino) fail('Esa sala no es de este complejo', 404);
    const cargado = b.cargado !== false;
    const fecha = cargado ? C.fecha(b.fecha || C.hoy(), 'Fecha de carga', { futuro: false }) : null;
    let sumado = false;
    if (cargado && b.sumar_contenido) await require('./contenido').asegurarServidores(i.sucursal_id);
    await db.transaction(async (tx) => {
      const ya = (await tx.all('SELECT * FROM proy_dcp_cargas WHERE ingreso_id = ?', [i.id])).find((c) => claveDe(c) === destino.clave);
      if (ya) await tx.run('UPDATE proy_dcp_cargas SET cargado_en = ?, cargado_por = ? WHERE id = ?', [fecha, cargado ? user.id : null, ya.id]);
      else if (cargado) await tx.run('INSERT INTO proy_dcp_cargas (ingreso_id, destino, sala_id, cargado_por, cargado_en) VALUES (?, ?, ?, ?, ?)', [i.id, destino.destino, destino.sala_id, user.id, fecha]);
      else fail(`${destino.nombre} no estaba elegida para este DCP`, 409);
      if (cargado && !Number(i.se_carga)) await tx.run('UPDATE proy_dcp_ingresos SET se_carga = 1, updated_by = ?, updated_at = ? WHERE id = ?', [user.id, C.nowIso(), i.id]);
      if (cargado && b.sumar_contenido) sumado = await sumarAlServidor(tx, i.sucursal_id, destino, i.dcp, user.id);
    });
    await C.registrar(req, cargado ? 'proy_dcp_cargar' : 'proy_dcp_descargar', 'proy_dcp', i.id, `${i.dcp}: ${destino.nombre}${cargado ? ` cargado el ${fecha}` : ' pasa a pendiente'}${sumado ? ' (sumado al contenido del servidor)' : ''}`);
    const fila = (await listar([Number(i.sucursal_id)])).find((x) => x.id === Number(i.id));
    res.json({ ok: true, sumado, estado: fila ? fila.estado : null, cargas: fila ? fila.cargas : [] });
  }));

  router.delete('/api/proyeccion/dcp/:id', ruta(BORRA, async (req, res, user) => {
    const i = await exigirIngreso(user, req.params.id);
    await db.run('DELETE FROM proy_dcp_ingresos WHERE id = ?', [i.id]);
    await C.registrar(req, 'proy_dcp_borrar', 'proy_dcp', i.id, `${i.dcp} del ${i.fecha_ingreso}`);
    res.json({ ok: true });
  }));
}

module.exports = { register, listar, estadoDe };
