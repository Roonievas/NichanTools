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
// Se pide al usarla: contenido.js y dcp.js se cargan juntos.
const asegurarServidores = (sid) => require('./contenido').asegurarServidores(sid);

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

// Servidor (proy_servidores) que corresponde a una carga: el TMS o el de la sala.
function servidorDe(tx, sucursalId, carga) {
  return carga.destino === 'tms'
    ? tx.get("SELECT id FROM proy_servidores WHERE sucursal_id = ? AND tipo = 'tms'", [sucursalId])
    : tx.get("SELECT id FROM proy_servidores WHERE sucursal_id = ? AND tipo = 'sala' AND sala_id = ?", [sucursalId, carga.sala_id]);
}
const NOTA_CARGA = 'Desde Carga de DCP';

// Suma el DCP al Contenido de servidores de ese destino, si no estaba
// (sin duplicados: si ya hay uno activo o autorizado con ese nombre, no
// hace nada). Devuelve true si lo agregó.
async function sumarAlServidor(tx, sucursalId, carga, dcp, userId) {
  const srv = await servidorDe(tx, sucursalId, carga);
  if (!srv) return false;
  const nombre = U.normDcp(dcp).slice(0, 200);
  if (!nombre) return false;
  const ya = await tx.get("SELECT 1 AS x FROM proy_servidor_contenidos WHERE servidor_id = ? AND dcp = ? AND estado != 'borrado'", [srv.id, nombre]);
  if (ya) return false;
  const p = U.parseDcp(nombre);
  const tipo = p.tipo === 'TLR' || p.tipo === 'TSR' ? 'trailer' : (p.tipo === 'ADV' || p.tipo === 'SPT' || p.tipo === 'PSA' ? 'publicidad' : 'pelicula');
  await tx.run('INSERT INTO proy_servidor_contenidos (servidor_id, sucursal_id, dcp, tipo, nota, created_by) VALUES (?, ?, ?, ?, ?, ?)', [srv.id, sucursalId, nombre, tipo, NOTA_CARGA, userId]);
  return true;
}

// Al destildar una sala (o el TMS): se quita el contenido del servidor solo
// si entró "Desde Carga de DCP" y sigue intacto (activo, nunca autorizado ni
// editado) y ningún otro ingreso del mismo DCP lo tiene cargado ahí. Si ya
// tiene autorizaciones o historial no se toca y se devuelve un aviso.
// Devuelve { quitado, aviso }.
async function quitarDelServidor(tx, sucursalId, ingresoId, carga, dcp) {
  const srv = await servidorDe(tx, sucursalId, carga);
  const nombre = U.normDcp(dcp).slice(0, 200);
  if (!srv || !nombre) return { quitado: false, aviso: null };
  const conts = await tx.all("SELECT * FROM proy_servidor_contenidos WHERE servidor_id = ? AND dcp = ? AND estado != 'borrado'", [srv.id, nombre]);
  if (!conts.length) return { quitado: false, aviso: null };
  // ¿Otro ingreso del mismo DCP lo tiene cargado en ese destino?
  const otros = await tx.all(
    `SELECT i.dcp, c.destino, c.sala_id FROM proy_dcp_cargas c JOIN proy_dcp_ingresos i ON i.id = c.ingreso_id
     WHERE i.sucursal_id = ? AND i.id != ? AND c.cargado_en IS NOT NULL`, [sucursalId, ingresoId]);
  if (otros.some((o) => claveDe(o) === carga.clave && U.normDcp(o.dcp).slice(0, 200) === nombre)) {
    return { quitado: false, aviso: `${carga.nombre}: sigue en el servidor porque otro ingreso de este DCP figura cargado ahí.` };
  }
  const intactos = conts.filter((c) => c.estado === 'activo' && c.nota === NOTA_CARGA && !c.autorizado_en && !c.updated_at);
  if (intactos.length !== conts.length) {
    return { quitado: false, aviso: `${carga.nombre}: no se quitó del Contenido de servidores porque ya tiene autorizaciones o cambios. Revisalo en Contenido de servidores.` };
  }
  for (const c of intactos) await tx.run('DELETE FROM proy_servidor_contenidos WHERE id = ?', [c.id]);
  return { quitado: true, aviso: null };
}

// Día (AAAA-MM-DD, hora de Argentina) de una marca de tiempo.
function diaAR(ts) {
  if (!ts) return null;
  const d = ts instanceof Date ? ts : new Date(String(ts).includes('T') || String(ts).endsWith('Z') ? ts : `${String(ts).replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d);
}

// Ingresos de uno o más complejos, con sus cargas y si cada una ya figura
// en el Contenido de servidores. estado_carga de cada sala o TMS:
//   cargado    tiene fecha de carga (y no se borró del servidor después);
//   pendiente  elegida y todavía sin cargar;
//   borrado    se cargó, y después en Contenido de servidores se confirmó
//              que se borró de ese servidor (borrado_en = ese día).
async function listar(ids) {
  if (!ids.length) return [];
  const m = C.marcas(ids.length);
  const [ingresos, salas, conts] = await Promise.all([
    db.all(`SELECT i.*, u.name AS recibio, s.name AS complejo FROM proy_dcp_ingresos i JOIN sucursales s ON s.id = i.sucursal_id LEFT JOIN users u ON u.id = i.recibido_por
            WHERE i.sucursal_id IN (${m}) ORDER BY i.fecha_ingreso DESC, i.id DESC LIMIT 1500`, ids),
    db.all(`SELECT id, numero, nombre FROM proy_salas WHERE sucursal_id IN (${m})`, ids),
    db.all(`SELECT c.dcp, c.estado, c.borrado_en, sv.sucursal_id, sv.tipo, sv.sala_id FROM proy_servidor_contenidos c JOIN proy_servidores sv ON sv.id = c.servidor_id WHERE c.sucursal_id IN (${m})`, ids),
  ]);
  const cargas = ingresos.length ? await db.all(
    `SELECT c.*, u.name AS cargo FROM proy_dcp_cargas c JOIN proy_dcp_ingresos i ON i.id = c.ingreso_id LEFT JOIN users u ON u.id = c.cargado_por WHERE i.sucursal_id IN (${m}) ORDER BY c.id`, ids) : [];
  const nombreSala = new Map(salas.map((s) => [Number(s.id), { nombre: s.nombre || `Sala ${s.numero}`, numero: Number(s.numero) }]));
  const llave = (c) => `${c.sucursal_id}|${c.tipo === 'tms' ? 'tms' : `s${c.sala_id}`}|${c.dcp}`;
  const enServidor = new Set(conts.filter((c) => c.estado !== 'borrado').map(llave));
  // Último borrado confirmado de cada DCP en cada servidor (día en Argentina).
  const borradoEl = new Map();
  for (const c of conts) {
    if (c.estado !== 'borrado') continue;
    const dia = diaAR(c.borrado_en); const k = llave(c);
    if (dia && (!borradoEl.has(k) || borradoEl.get(k) < dia)) borradoEl.set(k, dia);
  }
  const porIngreso = new Map();
  for (const c of cargas) { const k = Number(c.ingreso_id); if (!porIngreso.has(k)) porIngreso.set(k, []); porIngreso.get(k).push(c); }
  return ingresos.map((i) => {
    const cs = (porIngreso.get(Number(i.id)) || []).map((c) => {
      const clave = claveDe(c); const sala = c.destino === 'sala' ? nombreSala.get(Number(c.sala_id)) : null;
      const out = { clave, destino: c.destino, sala_id: c.sala_id == null ? null : Number(c.sala_id), nombre: c.destino === 'tms' ? 'TMS' : (sala ? sala.nombre : 'Sala'), orden: c.destino === 'tms' ? 0 : (sala ? sala.numero : 999),
        cargado_en: c.cargado_en || null, cargado_por: c.cargado_en ? (c.cargo || null) : null };
      const k = `${i.sucursal_id}|${clave}|${U.normDcp(i.dcp).slice(0, 200)}`;
      out.en_servidor = enServidor.has(k);
      const borrado = out.cargado_en && !out.en_servidor ? borradoEl.get(k) : null;
      out.borrado_en = borrado && borrado >= out.cargado_en ? borrado : null;
      out.estado_carga = out.borrado_en ? 'borrado' : out.cargado_en ? 'cargado' : 'pendiente';
      return out;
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
  // cargado conserva quién lo cargó. Cada sala o TMS que pasa a cargado se
  // suma sola al Contenido de servidores; la que se destilda se quita (si se
  // puede, ver quitarDelServidor). ing = { id, sucursal_id, dcp }.
  async function guardarCargas(tx, ing, cargas, userId, destinos) {
    const actuales = await tx.all('SELECT * FROM proy_dcp_cargas WHERE ingreso_id = ?', [ing.id]);
    const porClave = new Map(actuales.map((c) => [claveDe(c), c]));
    const pedidas = new Set(cargas.map((c) => c.clave));
    const out = { sumados: [], quitados: [], avisos: [] };
    const sumar = async (c) => { if (await sumarAlServidor(tx, ing.sucursal_id, c, ing.dcp, userId)) out.sumados.push(c.nombre); };
    const quitar = async (clave) => {
      const d = destinos.get(clave); if (!d) return;
      const r = await quitarDelServidor(tx, ing.sucursal_id, ing.id, d, ing.dcp);
      if (r.quitado) out.quitados.push(d.nombre);
      if (r.aviso) out.avisos.push(r.aviso);
    };
    for (const c of actuales) {
      if (pedidas.has(claveDe(c))) continue;
      await tx.run('DELETE FROM proy_dcp_cargas WHERE id = ?', [c.id]);
      if (c.cargado_en) await quitar(claveDe(c));
    }
    for (const c of cargas) {
      const ya = porClave.get(c.clave);
      if (!ya) {
        await tx.run('INSERT INTO proy_dcp_cargas (ingreso_id, destino, sala_id, cargado_por, cargado_en) VALUES (?, ?, ?, ?, ?)', [ing.id, c.destino, c.sala_id, c.cargado_en ? userId : null, c.cargado_en]);
        if (c.cargado_en) await sumar(c);
      } else if ((ya.cargado_en || null) !== c.cargado_en) {
        await tx.run('UPDATE proy_dcp_cargas SET cargado_en = ?, cargado_por = ? WHERE id = ?', [c.cargado_en, c.cargado_en ? (ya.cargado_en ? ya.cargado_por : userId) : null, ya.id]);
        if (c.cargado_en && !ya.cargado_en) await sumar(c);
        else if (!c.cargado_en && ya.cargado_en) await quitar(c.clave);
      }
    }
    return out;
  }
  const textoServidor = (r) => [r.sumados.length ? `sumado al contenido de: ${r.sumados.join(', ')}` : '', r.quitados.length ? `quitado del contenido de: ${r.quitados.join(', ')}` : ''].filter(Boolean).join('; ');

  router.post('/api/proyeccion/dcp', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const d = await datos(b, suc.id, user, null);
    const destinos = await destinosDe(suc.id);
    await asegurarServidores(suc.id);
    let id; let srv;
    await db.transaction(async (tx) => {
      const r = await tx.run('INSERT INTO proy_dcp_ingresos (sucursal_id, dcp, busqueda, fecha_ingreso, numero_copia, recibido_por, se_carga, nota, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [suc.id, d.dcp, d.busqueda, d.fecha, d.copia, d.recibido, d.seCarga, d.nota, user.id]);
      id = Number(r.lastInsertRowid);
      srv = await guardarCargas(tx, { id, sucursal_id: suc.id, dcp: d.dcp }, d.cargas, user.id, destinos);
    });
    const extra = textoServidor(srv);
    await C.registrar(req, 'proy_dcp_crear', 'proy_dcp', id, `${suc.name}: ${d.dcp}${d.copia ? ` (copia ${d.copia})` : ''}${extra ? ` (${extra})` : ''}`);
    res.json({ ok: true, id, servidores: srv });
  }));

  router.patch('/api/proyeccion/dcp/:id', ruta(EDIT, async (req, res, user) => {
    const i = await exigirIngreso(user, req.params.id);
    const d = await datos(req.body || {}, i.sucursal_id, user, i);
    const destinos = await destinosDe(i.sucursal_id);
    await asegurarServidores(i.sucursal_id);
    let srv = { sumados: [], quitados: [], avisos: [] };
    await db.transaction(async (tx) => {
      // Si cambió el nombre del DCP, lo que se sumó con el nombre viejo se
      // reemplaza por el nuevo (solo si seguía intacto en el servidor).
      const renombrado = U.normDcp(d.dcp).slice(0, 200) !== U.normDcp(i.dcp).slice(0, 200);
      if (renombrado) {
        const antes = await tx.all('SELECT * FROM proy_dcp_cargas WHERE ingreso_id = ? AND cargado_en IS NOT NULL', [i.id]);
        for (const c of antes) {
          const dest = destinos.get(claveDe(c)); if (!dest) continue;
          const r = await quitarDelServidor(tx, i.sucursal_id, i.id, dest, i.dcp);
          if (r.quitado) await sumarAlServidor(tx, i.sucursal_id, dest, d.dcp, user.id);
          else if (r.aviso) srv.avisos.push(r.aviso);
        }
      }
      await tx.run('UPDATE proy_dcp_ingresos SET dcp = ?, busqueda = ?, fecha_ingreso = ?, numero_copia = ?, recibido_por = ?, se_carga = ?, nota = ?, updated_by = ?, updated_at = ? WHERE id = ?',
        [d.dcp, d.busqueda, d.fecha, d.copia, d.recibido, d.seCarga, d.nota, user.id, C.nowIso(), i.id]);
      const lista = d.cargas || (d.seCarga ? null : []);
      if (lista) {
        const r = await guardarCargas(tx, { id: i.id, sucursal_id: i.sucursal_id, dcp: d.dcp }, lista, user.id, destinos);
        srv = { sumados: r.sumados, quitados: r.quitados, avisos: [...srv.avisos, ...r.avisos] };
      }
    });
    const extra = textoServidor(srv);
    await C.registrar(req, 'proy_dcp_editar', 'proy_dcp', i.id, `${d.dcp}${extra ? ` (${extra})` : ''}`);
    res.json({ ok: true, servidores: srv });
  }));

  // Tildar (o destildar) una sala o el TMS desde la tarjeta. Al tildar, se
  // suma solo al Contenido de servidores (sin duplicados); al destildar, se
  // quita si se puede (ver quitarDelServidor) o se devuelve un aviso.
  router.put('/api/proyeccion/dcp/:id/cargas/:clave', ruta(EDIT, async (req, res, user) => {
    const i = await exigirIngreso(user, req.params.id);
    const b = req.body || {};
    const destino = (await destinosDe(i.sucursal_id)).get(String(req.params.clave));
    if (!destino) fail('Esa sala no es de este complejo', 404);
    const cargado = b.cargado !== false;
    const fecha = cargado ? C.fecha(b.fecha || C.hoy(), 'Fecha de carga', { futuro: false }) : null;
    let sumado = false; let quitado = false; let aviso = null;
    await asegurarServidores(i.sucursal_id);
    await db.transaction(async (tx) => {
      const ya = (await tx.all('SELECT * FROM proy_dcp_cargas WHERE ingreso_id = ?', [i.id])).find((c) => claveDe(c) === destino.clave);
      if (ya) await tx.run('UPDATE proy_dcp_cargas SET cargado_en = ?, cargado_por = ? WHERE id = ?', [fecha, cargado ? user.id : null, ya.id]);
      else if (cargado) await tx.run('INSERT INTO proy_dcp_cargas (ingreso_id, destino, sala_id, cargado_por, cargado_en) VALUES (?, ?, ?, ?, ?)', [i.id, destino.destino, destino.sala_id, user.id, fecha]);
      else fail(`${destino.nombre} no estaba elegida para este DCP`, 409);
      if (cargado && !Number(i.se_carga)) await tx.run('UPDATE proy_dcp_ingresos SET se_carga = 1, updated_by = ?, updated_at = ? WHERE id = ?', [user.id, C.nowIso(), i.id]);
      if (cargado) sumado = await sumarAlServidor(tx, i.sucursal_id, destino, i.dcp, user.id);
      else if (ya && ya.cargado_en) ({ quitado, aviso } = await quitarDelServidor(tx, i.sucursal_id, i.id, destino, i.dcp));
    });
    await C.registrar(req, cargado ? 'proy_dcp_cargar' : 'proy_dcp_descargar', 'proy_dcp', i.id, `${i.dcp}: ${destino.nombre}${cargado ? ` cargado el ${fecha}` : ' pasa a pendiente'}${sumado ? ' (sumado al contenido del servidor)' : ''}${quitado ? ' (quitado del contenido del servidor)' : ''}`);
    const fila = (await listar([Number(i.sucursal_id)])).find((x) => x.id === Number(i.id));
    res.json({ ok: true, sumado, quitado, aviso, estado: fila ? fila.estado : null, cargas: fila ? fila.cargas : [] });
  }));

  router.delete('/api/proyeccion/dcp/:id', ruta(BORRA, async (req, res, user) => {
    const i = await exigirIngreso(user, req.params.id);
    await db.run('DELETE FROM proy_dcp_ingresos WHERE id = ?', [i.id]);
    await C.registrar(req, 'proy_dcp_borrar', 'proy_dcp', i.id, `${i.dcp} del ${i.fecha_ingreso}`);
    res.json({ ok: true });
  }));
}

module.exports = { register, listar, estadoDe };
