// ---------------------------------------------------------------------
// Módulo Proyección: Equipos (punto 2), Horas de lámparas (punto 7) y
// Limpieza de proyectores y filtros (punto 8). Las tres cosas van atadas al
// EQUIPO, no a la sala: si el proyector se muda, su historial lo acompaña.
// ---------------------------------------------------------------------
const C = require('./core');
const { db, roles, U, fail, ruta } = C;
const { validateImageDataUrl } = require('../image-validate');

const VIEW = roles.PROY_VIEW_ROLES;
const EDIT = roles.PROY_EDIT_ROLES;

// Campos editables de la ficha, con su etiqueta para el historial.
const CAMPOS = [
  ['proyector_modelo', 'Modelo de proyector'], ['lente', 'Lente'], ['conversor', 'Conversor'],
  ['servidor_modelo', 'Servidor'], ['servidor_serie', 'N.º de serie del servidor'], ['software', 'Software'],
  ['procesador', 'Procesador'], ['potencias', 'Potencias'], ['potencias_watts', 'Watts de potencias'],
  ['parlantes', 'Parlantes'], ['parlantes_cantidad', 'Cantidad de parlantes'], ['lampara_tipo', 'Lámpara'],
];

function leerCampos(body, parcial, user) {
  const out = {};
  for (const [k] of CAMPOS) {
    if (parcial && !(k in body)) continue;
    out[k] = k === 'lente' ? C.texto(body[k], 500) : C.texto(body[k], 200);
  }
  if (!parcial || 'es_3d' in body) {
    const v = body.es_3d;
    out.es_3d = v === null || v === undefined || v === '' ? null : (v === true || v === 1 || v === '1' || v === 'si' ? 1 : 0);
  }
  if (!parcial || 'pantalla_m' in body) out.pantalla_m = C.numero(body.pantalla_m, 'Medida de pantalla', { max: 100 });
  if (!parcial || 'lampara_vida_util_h' in body) out.lampara_vida_util_h = C.numero(body.lampara_vida_util_h, 'Vida útil de la lámpara', { max: 100000 });
  // Cantidad de lámparas: sale sola por la marca (NEC = 2). Solo un
  // administrador puede fijarla a mano; vacío = automática.
  if ('cantidad_lamparas' in body && user && user.role === 'admin_general') {
    const v = body.cantidad_lamparas;
    if (v === null || v === '' || v === undefined || v === 'auto') out.cantidad_lamparas = null;
    else { const n = C.entero(v); if (n !== 1 && n !== 2) fail('La cantidad de lámparas tiene que ser 1 o 2'); out.cantidad_lamparas = n; }
  }
  return out;
}

async function exigirEquipo(user, rawId) {
  const id = C.entero(rawId);
  const e = id ? await db.get('SELECT * FROM proy_equipos WHERE id = ?', [id]) : null;
  if (!e) fail('El equipo no existe', 404);
  await C.exigirSucursal(user, e.sucursal_id);
  return e;
}
async function exigirSala(sucursalId, rawId) {
  const id = C.entero(rawId);
  const s = id ? await db.get('SELECT * FROM proy_salas WHERE id = ?', [id]) : null;
  if (!s || Number(s.sucursal_id) !== Number(sucursalId)) fail('La sala no pertenece a ese complejo');
  return s;
}
async function historial(tx, equipoId, tipo, detalle, fecha, userId) {
  await tx.run('INSERT INTO proy_equipo_historial (equipo_id, tipo, detalle, fecha, created_by) VALUES (?, ?, ?, ?, ?)', [equipoId, tipo, detalle, fecha, userId]);
}

// ---------------------------------------------------------------------
// Estado de todos los equipos activos de uno o más complejos, en pocas
// consultas (sin una consulta por equipo).
// ---------------------------------------------------------------------
async function estadoEquipos(sucursalIds, hoy = C.hoy()) {
  if (!sucursalIds.length) return [];
  const m = C.marcas(sucursalIds.length);
  const [equipos, salas, complejos, cambios, controles, limpiezas, lamparasBd] = await Promise.all([
    db.all(`SELECT * FROM proy_equipos WHERE activo = 1 AND sucursal_id IN (${m})`, sucursalIds),
    db.all(`SELECT * FROM proy_salas WHERE sucursal_id IN (${m}) ORDER BY numero`, sucursalIds),
    db.all(`SELECT * FROM proy_complejos WHERE sucursal_id IN (${m})`, sucursalIds),
    db.all(`SELECT * FROM proy_lampara_cambios WHERE sucursal_id IN (${m}) ORDER BY fecha, id`, sucursalIds),
    db.all(
      `SELECT c.id, c.equipo_id, c.lampara_numero, c.fecha, c.horas, c.cambio_id, u.name AS por
       FROM proy_lampara_controles c LEFT JOIN users u ON u.id = COALESCE(c.updated_by, c.created_by)
       WHERE c.sucursal_id IN (${m}) ORDER BY c.fecha, c.id`, sucursalIds),
    db.all(
      `SELECT id, equipo_id, proyector, filtros, fecha, hecho_por FROM proy_limpiezas
       WHERE sucursal_id IN (${m}) ORDER BY fecha, id`, sucursalIds),
    db.all(`SELECT * FROM proy_lamparas WHERE sucursal_id IN (${m})`, sucursalIds),
  ]);
  const lampBd = new Map(lamparasBd.map((l) => [`${Number(l.proyector_id)}:${Number(l.numero)}`, l]));
  const desfasadas = [];
  const salaById = new Map(salas.map((s) => [Number(s.id), s]));
  const cfg = new Map(complejos.map((c) => [Number(c.sucursal_id), c]));
  const group = (rows) => { const g = new Map(); for (const r of rows) { const k = Number(r.equipo_id); if (!g.has(k)) g.set(k, []); g.get(k).push(r); } return g; };
  const cambiosDe = group(cambios); const controlesDe = group(controles); const limpDe = group(limpiezas);
  const mesInicio = hoy.slice(0, 8) + '01';

  const out = equipos.map((e) => {
    const id = Number(e.id);
    const conf = cfg.get(Number(e.sucursal_id)) || { umbral_lampara_h: 100, limp_filtros_meses: 1, limp_proyector_meses: 6 };
    const sala = e.sala_id ? salaById.get(Number(e.sala_id)) : null;
    // --- lámparas: 1, o 2 en los NEC. Cada una con su vida útil, sus
    // controles y sus cambios. La Lámpara 1 toma potencia y vida útil de la
    // ficha del equipo (como siempre); la 2, de su fila en proy_lamparas.
    const cantidad = U.cantidadLamparas(e);
    const lamparas = [];
    for (let n = 1; n <= cantidad; n += 1) {
      const fila = lampBd.get(`${id}:${n}`) || null;
      const cs = (cambiosDe.get(id) || []).filter((c) => Number(c.lampara_numero || 1) === n);
      const cambio = cs.length ? cs[cs.length - 1] : null;
      const cambioId = cambio ? Number(cambio.id) : null;
      const periodo = (controlesDe.get(id) || []).filter((c) => Number(c.lampara_numero || 1) === n && (c.cambio_id == null ? null : Number(c.cambio_id)) === cambioId);
      const ultimo = periodo.length ? periodo[periodo.length - 1] : null;
      const anterior = periodo.length > 1 ? periodo[periodo.length - 2] : null;
      const inicial = cambio ? Number(cambio.horas_iniciales) : null;
      const usadas = ultimo ? Number(ultimo.horas) : inicial;
      const vidaCruda = n === 1 ? e.lampara_vida_util_h : (fila ? fila.vida_util_horas : null);
      const vida = vidaCruda == null ? null : Number(vidaCruda);
      const potencia = n === 1 ? e.lampara_tipo : (fila ? fila.potencia : null);
      const est = U.estadoLampara(vida, usadas, conf.umbral_lampara_h);
      const desdeAnterior = ultimo ? (anterior ? Number(ultimo.horas) - Number(anterior.horas) : (inicial != null ? Number(ultimo.horas) - inicial : null)) : null;
      let usoMes = null;
      if (ultimo && ultimo.fecha >= mesInicio) {
        const previos = periodo.filter((c) => c.fecha < mesInicio);
        const base = previos.length ? Number(previos[previos.length - 1].horas) : (cambio && cambio.fecha >= mesInicio ? inicial : null);
        if (base != null) usoMes = Number(ultimo.horas) - base;
      }
      const fechaInst = cambio ? cambio.fecha : (fila ? fila.fecha_instalacion : null);
      lamparas.push({
        numero: n, nombre: cantidad > 1 ? `Lámpara ${n}` : 'Lámpara',
        potencia: potencia || null, vida_util_h: vida, usadas, estado: est.estado, restantes: est.restantes, texto: est.texto,
        ultimo_control: ultimo ? { fecha: ultimo.fecha, horas: Number(ultimo.horas), por: ultimo.por } : null,
        desde_anterior: desdeAnterior, uso_mes: usoMes, cambio_id: cambioId, cambio_fecha: cambio ? cambio.fecha : null,
        fecha_instalacion: fechaInst, horas_iniciales: inicial,
      });
      // proy_lamparas guarda la foto actual de cada lámpara: si quedó vieja
      // (o falta la fila), se pone al día más abajo.
      const igual = (a, b) => (a == null && b == null) || (a != null && b != null && String(a) === String(b)) || (a != null && b != null && Number(a) === Number(b));
      if (!fila || !igual(fila.vida_util_horas, vida) || !igual(fila.horas_actuales, usadas) || !igual(fila.fecha_instalacion, fechaInst) || !igual(fila.potencia, potencia || null)) {
        desfasadas.push({ existe: !!fila, proyector: id, sucursal: Number(e.sucursal_id), numero: n, potencia: potencia || null, vida, usadas, fechaInst });
      }
    }
    // "lampara" (singular) es la que está peor: la usan el semáforo de la
    // sala y las pantallas que muestran un solo estado por equipo.
    const RANGO = { excedida: 3, cambiar_pronto: 2, en_rango: 1, sin_dato: 0 };
    const peor = lamparas.reduce((a, b) => (RANGO[b.estado] > RANGO[a.estado] ? b : a), lamparas[0]);
    // --- limpieza
    const ls = limpDe.get(id) || [];
    const ultimaDe = (campo) => { for (let i = ls.length - 1; i >= 0; i -= 1) if (Number(ls[i][campo]) === 1) return ls[i]; return null; };
    const lp = ultimaDe('proyector'); const lf = ultimaDe('filtros');
    const limpieza = (l, meses) => ({ ultima: l ? l.fecha : null, por: l ? l.hecho_por : null, meses: Number(meses), ...U.estadoLimpieza(l ? l.fecha : null, meses, hoy) });
    return {
      id, sucursal_id: Number(e.sucursal_id), sala_id: sala ? Number(sala.id) : null,
      sala_numero: sala ? Number(sala.numero) : null, sala_nombre: sala ? sala.nombre : null,
      proyector_modelo: e.proyector_modelo, servidor_modelo: e.servidor_modelo,
      pantalla_m: e.pantalla_m == null ? null : Number(e.pantalla_m),
      cantidad_lamparas: cantidad, cantidad_lamparas_manual: e.cantidad_lamparas == null ? null : Number(e.cantidad_lamparas),
      lampara: peor, lamparas,
      limpieza: { proyector: limpieza(lp, conf.limp_proyector_meses), filtros: limpieza(lf, conf.limp_filtros_meses) },
    };
  });
  out.sort((a, b) => (a.sucursal_id - b.sucursal_id) || ((a.sala_numero ?? 9999) - (b.sala_numero ?? 9999)) || (a.id - b.id));
  for (const l of desfasadas) {
    try {
      if (l.existe) await db.run('UPDATE proy_lamparas SET potencia = ?, vida_util_horas = ?, horas_actuales = ?, fecha_instalacion = ?, updated_at = ? WHERE proyector_id = ? AND numero = ?', [l.potencia, l.vida, l.usadas, l.fechaInst, C.nowIso(), l.proyector, l.numero]);
      else await db.run('INSERT INTO proy_lamparas (proyector_id, sucursal_id, numero, potencia, vida_util_horas, horas_actuales, fecha_instalacion) VALUES (?, ?, ?, ?, ?, ?, ?)', [l.proyector, l.sucursal, l.numero, l.potencia, l.vida, l.usadas, l.fechaInst]);
    } catch (err) { console.error('[proyeccion] proy_lamparas:', err.message); }
  }
  return out;
}

// Punto de estado de la lista de salas: rojo (lámpara excedida o limpieza
// vencida), naranja (lámpara por cambiar o limpieza de esta semana), verde.
function semaforo(e) {
  const l = e.lampara.estado; const p = e.limpieza.proyector.estado; const f = e.limpieza.filtros.estado;
  if (l === 'excedida' || p === 'vencida' || f === 'vencida') return 'rojo';
  if (l === 'cambiar_pronto' || p === 'esta_semana' || f === 'esta_semana') return 'naranja';
  return 'verde';
}

// ---------------------------------------------------------------------
// Importar la planilla "Información de proyectores".
// ---------------------------------------------------------------------
const COLS_IMPORT = {
  CINE: 'cine', SALA: 'sala', MODELOPROYECTOR: 'proyector_modelo', SERVIDOR: 'servidor_modelo',
  NDESERVIDOR: 'servidor_serie', NODESERVIDOR: 'servidor_serie', NUMERODESERVIDOR: 'servidor_serie',
  SOFTWARE: 'software', MDEPANTALLA: 'pantalla_m', MEDIDADEPANTALLA: 'pantalla_m', '3D': 'es_3d',
  PROCESADOR: 'procesador', POTENCIA: 'potencias', POTENCIAS: 'potencias', WATTSDEPOTENCIAS: 'potencias_watts',
  PARLANTES: 'parlantes', CANTIDAD: 'parlantes_cantidad', LENTE: 'lente',
};
// "… DLP Cinema 1.26x Converter Konica Minolta A0DM-100" -> lente + conversor.
function partirLente(v) {
  const s = C.texto(v, 500);
  if (!s) return { lente: null, conversor: null };
  const m = s.match(/^(.*?)\s*(\d+(?:[.,]\d+)?\s*x\s+converter\b.*)$/i);
  return m ? { lente: m[1].trim() || null, conversor: m[2].trim() } : { lente: s, conversor: null };
}
function leer3d(v) {
  const s = U.sinTildes(C.celdaTexto(v)).toLowerCase();
  if (!s) return null;
  if (/^(si|s|x|3d|yes|true|1)\b/.test(s)) return 1;
  if (/^(no|n|false|0|-|sin)\b/.test(s)) return 0;
  return null;
}

async function leerPlanillaEquipos(user, aoa) {
  let hdr = -1; let cols = {};
  for (let r = 0; r < Math.min(aoa.length, 30) && hdr < 0; r += 1) {
    const found = {};
    (aoa[r] || []).forEach((v, c) => { const k = COLS_IMPORT[C.claveEncabezado(v)]; if (k && !(k in found)) found[k] = c; });
    if ('sala' in found && 'proyector_modelo' in found) { hdr = r; cols = found; }
  }
  if (hdr < 0) fail('No se encontraron los encabezados de la planilla (hacen falta al menos SALA y MODELO PROYECTOR)');
  const permitidas = await C.sucursalesPermitidas(user);
  const porNombre = new Map(permitidas.map((s) => [U.normBusqueda(s.name), s]));
  const ids = permitidas.map((s) => Number(s.id));
  const salas = ids.length ? await db.all(`SELECT * FROM proy_salas WHERE sucursal_id IN (${C.marcas(ids.length)})`, ids) : [];
  const equipos = ids.length ? await db.all(`SELECT id, sala_id FROM proy_equipos WHERE activo = 1 AND sala_id IS NOT NULL AND sucursal_id IN (${C.marcas(ids.length)})`, ids) : [];
  const equipoDeSala = new Map(equipos.map((e) => [Number(e.sala_id), Number(e.id)]));
  const filas = []; let cineActual = ''; const vistos = new Set();
  for (let r = hdr + 1; r < aoa.length; r += 1) {
    const row = aoa[r] || [];
    const val = (k) => (k in cols ? row[cols[k]] : null);
    const cineCelda = C.celdaTexto(val('cine'));
    if (cineCelda) cineActual = cineCelda; // celdas combinadas: el nombre viene solo en la primera fila
    const salaTxt = C.celdaTexto(val('sala'));
    const modelo = C.texto(val('proyector_modelo'), 200);
    if (!salaTxt && !modelo) continue;
    const fila = { fila: r + 1, cine: cineActual, sala: salaTxt, accion: 'crear', problema: null, sucursal_id: null, sala_id: null, equipo_id: null, datos: {} };
    const { lente, conversor } = partirLente(val('lente'));
    const pantalla = U.parseNumeroAR(C.celdaTexto(val('pantalla_m')));
    fila.datos = {
      proyector_modelo: modelo, servidor_modelo: C.texto(val('servidor_modelo'), 200), servidor_serie: C.texto(C.celdaTexto(val('servidor_serie')), 200),
      software: C.texto(C.celdaTexto(val('software')), 200), pantalla_m: pantalla, es_3d: leer3d(val('es_3d')),
      procesador: C.texto(val('procesador'), 200), potencias: C.texto(val('potencias'), 200), potencias_watts: C.texto(C.celdaTexto(val('potencias_watts')), 200),
      parlantes: C.texto(C.celdaTexto(val('parlantes')), 200), parlantes_cantidad: C.texto(C.celdaTexto(val('parlantes_cantidad')), 200), lente, conversor,
    };
    const suc = porNombre.get(U.normBusqueda(cineActual.replace(/^\s*\d+\s*-\s*/, '')));
    const numSala = (salaTxt.match(/\d+/) || [])[0];
    if (!suc) { fila.accion = 'omitir'; fila.problema = cineActual ? `El complejo "${cineActual}" no existe o no es tuyo` : 'Falta el complejo (columna CINE)'; }
    else if (!numSala) { fila.accion = 'omitir'; fila.problema = 'No se entiende el número de sala'; fila.sucursal_id = Number(suc.id); }
    else {
      fila.sucursal_id = Number(suc.id); fila.cine = suc.name;
      const sala = salas.find((s) => Number(s.sucursal_id) === Number(suc.id) && Number(s.numero) === Number(numSala));
      if (!sala) { fila.accion = 'omitir'; fila.problema = `${suc.name} no tiene cargada la Sala ${numSala}`; }
      else {
        fila.sala_id = Number(sala.id); fila.sala = sala.nombre;
        const clave = `${suc.id}:${sala.id}`;
        if (vistos.has(clave)) { fila.accion = 'omitir'; fila.problema = 'La sala está repetida en la planilla'; }
        else {
          vistos.add(clave);
          if (!modelo) { fila.accion = 'omitir'; fila.problema = 'Falta el modelo de proyector'; }
          else if (equipoDeSala.has(Number(sala.id))) { fila.accion = 'actualizar'; fila.equipo_id = equipoDeSala.get(Number(sala.id)); }
        }
      }
    }
    filas.push(fila);
  }
  if (!filas.length) fail('La planilla no tiene filas con datos');
  return filas;
}

function register(router) {
  // ---------------- Equipos ----------------
  router.get('/api/proyeccion/equipos', ruta(VIEW, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const [estado, salas, sueltos] = await Promise.all([
      estadoEquipos([suc.id]),
      db.all('SELECT id, numero, nombre, activa FROM proy_salas WHERE sucursal_id = ? ORDER BY numero', [suc.id]),
      db.all('SELECT id, proyector_modelo FROM proy_equipos WHERE sucursal_id = ? AND activo = 0', [suc.id]),
    ]);
    res.json({ equipos: estado.map((e) => ({ ...e, semaforo: semaforo(e) })), salas, inactivos: sueltos });
  }));

  router.get('/api/proyeccion/equipos/:id', ruta(VIEW, async (req, res, user) => {
    const e = await exigirEquipo(user, req.params.id);
    const [estado] = (await estadoEquipos([Number(e.sucursal_id)])).filter((x) => x.id === Number(e.id));
    const [hist, limp, cambios] = await Promise.all([
      db.all(`SELECT h.id, h.tipo, h.detalle, h.fecha, u.name AS por FROM proy_equipo_historial h LEFT JOIN users u ON u.id = h.created_by WHERE h.equipo_id = ? ORDER BY h.fecha DESC, h.id DESC`, [e.id]),
      db.all(`SELECT l.id, l.fecha, l.proyector, l.filtros, l.hecho_por, l.observaciones, CASE WHEN l.foto_data_url IS NULL THEN 0 ELSE 1 END AS tiene_foto FROM proy_limpiezas l WHERE l.equipo_id = ? ORDER BY l.fecha DESC, l.id DESC`, [e.id]),
      db.all(`SELECT c.id, c.fecha, c.potencia, c.vida_util_h, c.horas_iniciales, u.name AS por FROM proy_lampara_cambios c LEFT JOIN users u ON u.id = c.created_by WHERE c.equipo_id = ? ORDER BY c.fecha DESC, c.id DESC`, [e.id]),
    ]);
    const ficha = { ...e, id: Number(e.id), sucursal_id: Number(e.sucursal_id), es_3d: e.es_3d == null ? null : Number(e.es_3d) };
    res.json({ equipo: ficha, estado: estado ? { ...estado, semaforo: semaforo(estado) } : null, historial: hist, limpiezas: limp, cambios });
  }));

  router.post('/api/proyeccion/equipos', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const datos = leerCampos(b, false, user);
    if (!datos.proyector_modelo) fail('El modelo de proyector es obligatorio');
    let salaId = null;
    if (b.sala_id) {
      const sala = await exigirSala(suc.id, b.sala_id);
      const ocupada = await db.get('SELECT id FROM proy_equipos WHERE sala_id = ? AND activo = 1', [sala.id]);
      if (ocupada) fail(`${sala.nombre} ya tiene un equipo. Editá esa ficha o mové ese equipo primero.`);
      salaId = Number(sala.id);
    }
    const keys = Object.keys(datos);
    let id;
    await db.transaction(async (tx) => {
      const r = await tx.run(
        `INSERT INTO proy_equipos (sucursal_id, sala_id, ${keys.join(', ')}, created_by) VALUES (?, ?, ${C.marcas(keys.length)}, ?)`,
        [suc.id, salaId, ...keys.map((k) => datos[k]), user.id]
      );
      id = Number(r.lastInsertRowid);
      await historial(tx, id, 'alta', 'Equipo cargado', C.hoy(), user.id);
    });
    await C.registrar(req, 'proy_equipo_crear', 'proy_equipo', id, `${suc.name}: ${datos.proyector_modelo}`);
    res.json({ ok: true, id });
  }));

  router.patch('/api/proyeccion/equipos/:id', ruta(EDIT, async (req, res, user) => {
    const e = await exigirEquipo(user, req.params.id);
    const b = req.body || {};
    const datos = leerCampos(b, true, user);
    if ('proyector_modelo' in datos && !datos.proyector_modelo) fail('El modelo de proyector es obligatorio');
    const hoy = C.hoy();
    const cambiosTxt = []; const sets = []; const params = []; let softwareNuevo = null;
    for (const [k, v] of Object.entries(datos)) {
      const antes = e[k] == null ? null : (typeof v === 'number' ? Number(e[k]) : e[k]);
      if (antes === v || (antes == null && v == null)) continue;
      sets.push(`${k} = ?`); params.push(v);
      if (k === 'software') softwareNuevo = v;
      else {
        const lbl = (CAMPOS.find((c) => c[0] === k) || [])[1] || { es_3d: '3D', pantalla_m: 'Pantalla', lampara_vida_util_h: 'Vida útil de la lámpara', cantidad_lamparas: 'Cantidad de lámparas' }[k];
        cambiosTxt.push(lbl);
      }
    }
    // Mudanza de sala (o intercambio, si la sala de destino está ocupada).
    let mudanza = null;
    if ('sala_id' in b) {
      const destino = b.sala_id ? await exigirSala(e.sucursal_id, b.sala_id) : null;
      const actual = e.sala_id ? Number(e.sala_id) : null;
      if ((destino ? Number(destino.id) : null) !== actual) {
        const origen = actual ? await db.get('SELECT * FROM proy_salas WHERE id = ?', [actual]) : null;
        const otro = destino ? await db.get('SELECT id FROM proy_equipos WHERE sala_id = ? AND activo = 1 AND id != ?', [destino.id, e.id]) : null;
        if (otro && !b.intercambiar) fail(`${destino.nombre} ya tiene un equipo. Podés intercambiarlos.`, 409);
        mudanza = { destino, origen, otro };
      }
    }
    if ('activo' in b) {
      const act = b.activo ? 1 : 0;
      if (act !== Number(e.activo)) { sets.push('activo = ?'); params.push(act); cambiosTxt.push(act ? 'Reactivado' : 'Dado de baja'); if (!act && !mudanza && e.sala_id) mudanza = { destino: null, origen: await db.get('SELECT * FROM proy_salas WHERE id = ?', [e.sala_id]), otro: null }; }
    }
    if (!sets.length && !mudanza) { res.json({ ok: true, sinCambios: true }); return; }
    await db.transaction(async (tx) => {
      if (mudanza) {
        if (mudanza.otro) {
          await tx.run('UPDATE proy_equipos SET sala_id = ?, updated_by = ?, updated_at = ? WHERE id = ?', [mudanza.origen ? mudanza.origen.id : null, user.id, C.nowIso(), mudanza.otro.id]);
          await historial(tx, mudanza.otro.id, 'cambio_sala', mudanza.origen ? `Movido desde ${mudanza.destino.nombre} a ${mudanza.origen.nombre}` : `Retirado de ${mudanza.destino.nombre}`, hoy, user.id);
        }
        sets.push('sala_id = ?'); params.push(mudanza.destino ? mudanza.destino.id : null);
        const txt = mudanza.destino
          ? (mudanza.origen ? `Movido desde ${mudanza.origen.nombre} a ${mudanza.destino.nombre}` : `Asignado a ${mudanza.destino.nombre}`)
          : `Retirado de ${mudanza.origen ? mudanza.origen.nombre : 'la sala'}`;
        await historial(tx, e.id, 'cambio_sala', txt, hoy, user.id);
      }
      await tx.run(`UPDATE proy_equipos SET ${sets.join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`, [...params, user.id, C.nowIso(), e.id]);
      if (softwareNuevo !== null || ('software' in datos && sets.some((s) => s.startsWith('software')))) {
        await historial(tx, e.id, 'software', softwareNuevo ? `Actualización de software a ${softwareNuevo}` : 'Se quitó la versión de software', hoy, user.id);
      }
      if (cambiosTxt.length) await historial(tx, e.id, 'edicion', `Edición: ${cambiosTxt.join(', ')}`, hoy, user.id);
    });
    await C.registrar(req, 'proy_equipo_editar', 'proy_equipo', e.id, [mudanza ? 'cambio de sala' : null, softwareNuevo !== null ? 'software' : null, ...cambiosTxt].filter(Boolean).join(', '));
    res.json({ ok: true });
  }));

  router.post('/api/proyeccion/equipos/importar', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const filas = await leerPlanillaEquipos(user, C.leerExcel(b));
    const resumen = { crear: filas.filter((f) => f.accion === 'crear').length, actualizar: filas.filter((f) => f.accion === 'actualizar').length, omitir: filas.filter((f) => f.accion === 'omitir').length };
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas, resumen }); return; }
    const hoy = C.hoy();
    await db.transaction(async (tx) => {
      for (const f of filas) {
        const keys = Object.keys(f.datos);
        if (f.accion === 'crear') {
          const r = await tx.run(
            `INSERT INTO proy_equipos (sucursal_id, sala_id, ${keys.join(', ')}, created_by) VALUES (?, ?, ${C.marcas(keys.length)}, ?)`,
            [f.sucursal_id, f.sala_id, ...keys.map((k) => f.datos[k]), user.id]
          );
          await historial(tx, Number(r.lastInsertRowid), 'alta', 'Equipo cargado desde la planilla de Excel', hoy, user.id);
        } else if (f.accion === 'actualizar') {
          // Solo se pisan los datos que la planilla trae; lo vacío no borra nada.
          const con = keys.filter((k) => f.datos[k] !== null && f.datos[k] !== undefined);
          if (!con.length) continue;
          await tx.run(`UPDATE proy_equipos SET ${con.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`, [...con.map((k) => f.datos[k]), user.id, C.nowIso(), f.equipo_id]);
          await historial(tx, f.equipo_id, 'edicion', 'Datos actualizados desde la planilla de Excel', hoy, user.id);
        }
      }
    });
    await C.registrar(req, 'proy_equipo_importar', 'proy_equipo', null, `${C.texto(b.nombre, 120) || 'planilla'}: ${resumen.crear} creados, ${resumen.actualizar} actualizados, ${resumen.omitir} omitidos`);
    res.json({ ok: true, filas, resumen });
  }));

  // ---------------- Horas de lámparas ----------------
  router.get('/api/proyeccion/lamparas', ruta(VIEW, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const equipos = await estadoEquipos([suc.id]);
    const ultimo = await db.get(
      `SELECT c.fecha, u.name AS por FROM proy_lampara_controles c LEFT JOIN users u ON u.id = COALESCE(c.updated_by, c.created_by)
       WHERE c.sucursal_id = ? ORDER BY c.fecha DESC, c.id DESC LIMIT 1`, [suc.id]);
    res.json({ equipos, ultimo_control: ultimo || null, config: await C.complejo(suc.id), hoy: C.hoy() });
  }));

  router.get('/api/proyeccion/lamparas/:equipoId/historial', ruta(VIEW, async (req, res, user) => {
    const e = await exigirEquipo(user, req.params.equipoId);
    const n = numeroLampara(e, (req.query || {}).lampara);
    const [controles, cambios, fila] = await Promise.all([
      db.all(`SELECT c.id, c.fecha, c.horas, c.cambio_id, u.name AS por FROM proy_lampara_controles c LEFT JOIN users u ON u.id = COALESCE(c.updated_by, c.created_by) WHERE c.equipo_id = ? AND c.lampara_numero = ? ORDER BY c.fecha, c.id`, [e.id, n]),
      db.all(`SELECT c.id, c.fecha, c.potencia, c.vida_util_h, c.horas_iniciales, u.name AS por FROM proy_lampara_cambios c LEFT JOIN users u ON u.id = c.created_by WHERE c.equipo_id = ? AND c.lampara_numero = ? ORDER BY c.fecha, c.id`, [e.id, n]),
      db.get('SELECT vida_util_horas FROM proy_lamparas WHERE proyector_id = ? AND numero = ?', [e.id, n]),
    ]);
    const vida = n === 1 ? e.lampara_vida_util_h : (fila ? fila.vida_util_horas : null);
    res.json({ lampara: n, controles: controles.map((c) => ({ ...c, horas: Number(c.horas) })), cambios, vida_util_h: vida == null ? null : Number(vida) });
  }));

  // Un control por fecha y equipo: si se carga de nuevo el mismo día, reemplaza.
  router.post('/api/proyeccion/lamparas/control', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const fecha = C.fecha(b.fecha || C.hoy(), 'Fecha del control', { futuro: false });
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) fail('Cargá las horas de al menos un proyector');
    const resultado = await guardarControles(user, suc, items.map((it) => ({ equipo_id: it.equipo_id, lampara: it.lampara, fecha, horas: it.horas })));
    await C.registrar(req, 'proy_lampara_control', 'proy_lampara_control', null, `${suc.name} ${fecha}: ${resultado.guardados} lámpara(s)`);
    await require('./avisos').generarAvisos([suc.id]).catch((err) => console.error('[proyeccion] avisos:', err.message));
    res.json({ ok: true, ...resultado });
  }));

  router.post('/api/proyeccion/lamparas/cambio', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const e = await exigirEquipo(user, b.equipo_id);
    const n = numeroLampara(e, b.lampara);
    const dos = U.cantidadLamparas(e) > 1;
    const fecha = C.fecha(b.fecha || C.hoy(), 'Fecha del cambio', { futuro: false });
    const potencia = C.texto(b.potencia, 60);
    const vida = C.numero(b.vida_util_h, 'Vida útil', { max: 100000, permitirVacio: false });
    if (vida <= 0) fail('La vida útil tiene que ser mayor a cero');
    const iniciales = C.numero(b.horas_iniciales, 'Horas iniciales', { max: 100000 }) ?? 0;
    const posterior = await db.get('SELECT fecha FROM proy_lampara_cambios WHERE equipo_id = ? AND lampara_numero = ? AND fecha > ? ORDER BY fecha LIMIT 1', [e.id, n, fecha]);
    if (posterior) fail(`Ya hay un cambio de lámpara posterior (${U.fechaCorta(posterior.fecha)}). Cargá una fecha más nueva.`);
    let id;
    await db.transaction(async (tx) => {
      const r = await tx.run('INSERT INTO proy_lampara_cambios (equipo_id, sucursal_id, lampara_numero, fecha, potencia, vida_util_h, horas_iniciales, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [e.id, e.sucursal_id, n, fecha, potencia, vida, iniciales, user.id]);
      id = Number(r.lastInsertRowid);
      // Los controles cargados después de esa fecha ya son de la lámpara nueva.
      await tx.run('UPDATE proy_lampara_controles SET cambio_id = ? WHERE equipo_id = ? AND lampara_numero = ? AND fecha > ?', [id, e.id, n, fecha]);
      // La Lámpara 1 guarda potencia y vida útil en la ficha del equipo; la 2, en su fila.
      if (n === 1) await tx.run('UPDATE proy_equipos SET lampara_tipo = COALESCE(?, lampara_tipo), lampara_vida_util_h = ?, updated_by = ?, updated_at = ? WHERE id = ?', [potencia, vida, user.id, C.nowIso(), e.id]);
      await guardarFilaLampara(tx, e, n, { potencia, vida, fecha, horas: iniciales }, user.id);
      await historial(tx, e.id, 'cambio_lampara', `Cambio de lámpara${dos ? ` ${n}` : ''}${potencia ? ` (${potencia})` : ''} · vida útil ${U.fmtNumero(vida)} h`, fecha, user.id);
    });
    await C.registrar(req, 'proy_lampara_cambio', 'proy_equipo', e.id, `Cambio de lámpara${dos ? ` ${n}` : ''} ${fecha}, vida útil ${vida} h`);
    res.json({ ok: true, id });
  }));

  // Datos de una lámpara sin registrar un cambio (para completar la
  // Lámpara 2 de un NEC, que arranca vacía): potencia y vida útil.
  router.put('/api/proyeccion/lamparas/:equipoId/:numero', ruta(EDIT, async (req, res, user) => {
    const e = await exigirEquipo(user, req.params.equipoId);
    const n = numeroLampara(e, req.params.numero);
    const b = req.body || {};
    const potencia = C.texto(b.potencia, 60);
    const vida = C.numero(b.vida_util_h, 'Vida útil', { max: 100000 });
    if (vida !== null && vida <= 0) fail('La vida útil tiene que ser mayor a cero');
    await db.transaction(async (tx) => {
      if (n === 1) await tx.run('UPDATE proy_equipos SET lampara_tipo = ?, lampara_vida_util_h = ?, updated_by = ?, updated_at = ? WHERE id = ?', [potencia, vida, user.id, C.nowIso(), e.id]);
      await guardarFilaLampara(tx, e, n, { potencia, vida }, user.id);
      await historial(tx, e.id, 'edicion', `Lámpara ${n}: ${potencia || 'sin potencia'} · vida útil ${vida == null ? 'sin dato' : `${U.fmtNumero(vida)} h`}`, C.hoy(), user.id);
    });
    await C.registrar(req, 'proy_lampara_editar', 'proy_equipo', e.id, `Lámpara ${n}: vida útil ${vida == null ? 'sin dato' : vida} h`);
    await require('./avisos').generarAvisos([Number(e.sucursal_id)]).catch((err) => console.error('[proyeccion] avisos:', err.message));
    res.json({ ok: true });
  }));

  // Historial de la planilla "Control de horas de las lámparas": columnas
  // FECHA, PROYECTOR (o SALA), HORAS USADAS y TAMAÑO DE LÁMPARA.
  router.post('/api/proyeccion/lamparas/importar', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const aoa = C.leerExcel(b);
    const MAPA = { FECHA: 'fecha', PROYECTOR: 'sala', SALA: 'sala', HORASUSADAS: 'horas', HORAS: 'horas', HORASDEUSO: 'horas', TAMANODELAMPARA: 'potencia', TAMANOLAMPARA: 'potencia', LAMPARA: 'potencia' };
    let hdr = -1; let cols = {};
    for (let r = 0; r < Math.min(aoa.length, 30) && hdr < 0; r += 1) {
      const found = {};
      (aoa[r] || []).forEach((v, c) => { const k = MAPA[C.claveEncabezado(v)]; if (k && !(k in found)) found[k] = c; });
      if ('fecha' in found && 'sala' in found && 'horas' in found) { hdr = r; cols = found; }
    }
    if (hdr < 0) fail('No se encontraron los encabezados (hacen falta FECHA, PROYECTOR y HORAS USADAS)');
    const equipos = await estadoEquipos([suc.id]);
    const porSala = new Map(equipos.filter((e) => e.sala_numero != null).map((e) => [e.sala_numero, e]));
    const filas = []; let fechaActual = null;
    const aIso = (v) => {
      if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
      const s = C.celdaTexto(v);
      let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
      m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
      if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      return null;
    };
    for (let r = hdr + 1; r < aoa.length; r += 1) {
      const row = aoa[r] || [];
      const f = aIso(row[cols.fecha]); if (f) fechaActual = f;
      const salaTxt = C.celdaTexto(row[cols.sala]); const horasTxt = C.celdaTexto(row[cols.horas]);
      if (!salaTxt && !horasTxt) continue;
      const fila = { fila: r + 1, fecha: fechaActual, sala: salaTxt, horas: U.parseNumeroAR(horasTxt), potencia: 'potencia' in cols ? C.texto(C.celdaTexto(row[cols.potencia]), 60) : null, equipo_id: null, accion: 'cargar', problema: null };
      const num = Number((salaTxt.match(/\d+/) || [])[0]);
      const eq = porSala.get(num);
      if (!fila.fecha || !U.esFecha(fila.fecha)) { fila.accion = 'omitir'; fila.problema = 'Falta la fecha o no es válida'; }
      else if (fila.fecha > C.hoy()) { fila.accion = 'omitir'; fila.problema = 'La fecha es posterior a hoy'; }
      else if (!eq) { fila.accion = 'omitir'; fila.problema = num ? `La Sala ${num} no tiene un equipo cargado` : 'No se entiende la sala o el proyector'; }
      else if (fila.horas === null || fila.horas < 0) { fila.accion = 'omitir'; fila.problema = 'Las horas no son un número'; }
      else fila.equipo_id = eq.id;
      filas.push(fila);
    }
    if (!filas.length) fail('La planilla no tiene filas con datos');
    const validas = filas.filter((f) => f.accion === 'cargar');
    const resumen = { cargar: validas.length, omitir: filas.length - validas.length };
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas, resumen }); return; }
    // El historial viejo se carga tal cual está en la planilla: no se exige
    // que las horas crezcan (los cambios de lámpara anteriores no están
    // registrados y hacen que el contador vuelva a bajar).
    const r = await guardarControles(user, suc, validas, { historico: true });
    await C.registrar(req, 'proy_lampara_importar', 'proy_lampara_control', null, `${suc.name}: ${r.guardados} controles del historial`);
    res.json({ ok: true, filas, resumen, ...r });
  }));

  // ---------------- Limpieza ----------------
  router.get('/api/proyeccion/limpiezas', ruta(VIEW, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    res.json({ equipos: await estadoEquipos([suc.id]), config: await C.complejo(suc.id), hoy: C.hoy() });
  }));

  router.post('/api/proyeccion/limpiezas', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const e = await exigirEquipo(user, b.equipo_id);
    if (!Number(e.activo)) fail('Ese equipo está dado de baja');
    const proyector = b.proyector ? 1 : 0; const filtros = b.filtros ? 1 : 0;
    if (!proyector && !filtros) fail('Marcá qué se limpió: proyector, filtros o ambos');
    const fecha = C.fecha(b.fecha || C.hoy(), 'Fecha de la limpieza', { futuro: false });
    const hechoPor = C.texto(b.hecho_por, 120) || user.name;
    let foto = null;
    if (b.foto) {
      const err = validateImageDataUrl(b.foto, { maxBytes: 3 * 1024 * 1024 });
      if (err) fail(err);
      foto = b.foto;
    }
    const r = await db.run(
      'INSERT INTO proy_limpiezas (equipo_id, sucursal_id, sala_id, proyector, filtros, fecha, hecho_por, foto_data_url, observaciones, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [e.id, e.sucursal_id, e.sala_id, proyector, filtros, fecha, hechoPor, foto, C.textoLargo(b.observaciones, 1000), user.id]
    );
    await C.registrar(req, 'proy_limpieza_crear', 'proy_limpieza', r.lastInsertRowid, `Equipo ${e.id}: ${[proyector ? 'proyector' : null, filtros ? 'filtros' : null].filter(Boolean).join(' y ')} el ${fecha}`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  router.get('/api/proyeccion/limpiezas/:id/foto', ruta(VIEW, async (req, res, user) => {
    const l = await db.get('SELECT sucursal_id, foto_data_url FROM proy_limpiezas WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!l) fail('No existe', 404);
    await C.exigirSucursal(user, l.sucursal_id);
    res.json({ foto: l.foto_data_url || null });
  }));

  router.delete('/api/proyeccion/limpiezas/:id', ruta(roles.PROY_CONFIG_ROLES, async (req, res, user) => {
    const l = await db.get('SELECT id, sucursal_id, equipo_id, fecha FROM proy_limpiezas WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!l) fail('No existe', 404);
    await C.exigirSucursal(user, l.sucursal_id);
    await db.run('DELETE FROM proy_limpiezas WHERE id = ?', [l.id]);
    await C.registrar(req, 'proy_limpieza_borrar', 'proy_limpieza', l.id, `Equipo ${l.equipo_id}, limpieza del ${l.fecha}`);
    res.json({ ok: true });
  }));
}

// Número de lámpara pedido (1 si no se indica), validado contra las que tiene el equipo.
function numeroLampara(equipo, raw) {
  const n = raw === undefined || raw === null || raw === '' ? 1 : C.entero(raw);
  if (!n || n < 1 || n > U.cantidadLamparas(equipo)) fail(`Ese proyector no tiene Lámpara ${raw}`);
  return n;
}
// Crea o actualiza la fila de proy_lamparas. Solo pisa lo que se pasa.
async function guardarFilaLampara(tx, equipo, n, { potencia, vida, fecha, horas }, userId) {
  const fila = await tx.get('SELECT id FROM proy_lamparas WHERE proyector_id = ? AND numero = ?', [equipo.id, n]);
  if (!fila) {
    await tx.run('INSERT INTO proy_lamparas (proyector_id, sucursal_id, numero, potencia, vida_util_horas, horas_actuales, fecha_instalacion, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [equipo.id, equipo.sucursal_id, n, potencia ?? null, vida ?? null, horas ?? null, fecha ?? null, userId, C.nowIso()]);
    return;
  }
  const sets = ['potencia = ?', 'vida_util_horas = ?', 'updated_by = ?', 'updated_at = ?']; const params = [potencia ?? null, vida ?? null, userId, C.nowIso()];
  if (fecha !== undefined) { sets.push('fecha_instalacion = ?', 'horas_actuales = ?'); params.push(fecha, horas ?? null); }
  await tx.run(`UPDATE proy_lamparas SET ${sets.join(', ')} WHERE id = ?`, [...params, fila.id]);
}

// Guarda (o reemplaza) controles de horas. Valida que las horas no bajen
// respecto del control anterior de la MISMA lámpara ni superen al siguiente.
async function guardarControles(user, suc, items, { historico = false } = {}) {
  const equipos = await db.all('SELECT id, proyector_modelo, cantidad_lamparas FROM proy_equipos WHERE sucursal_id = ? AND activo = 1', [suc.id]);
  const propios = new Map(equipos.map((e) => [Number(e.id), U.cantidadLamparas(e)]));
  const cambios = await db.all('SELECT id, equipo_id, lampara_numero, fecha, horas_iniciales FROM proy_lampara_cambios WHERE sucursal_id = ? ORDER BY fecha, id', [suc.id]);
  const previos = await db.all('SELECT id, equipo_id, lampara_numero, fecha, horas, cambio_id FROM proy_lampara_controles WHERE sucursal_id = ? ORDER BY fecha, id', [suc.id]);
  const errores = []; const listos = [];
  for (const it of items) {
    const equipoId = C.entero(it.equipo_id);
    if (it.horas === null || it.horas === undefined || it.horas === '') continue; // fila sin cargar
    if (!equipoId || !propios.has(equipoId)) { errores.push('Hay un proyector que no pertenece a este complejo'); continue; }
    const n = it.lampara === undefined || it.lampara === null || it.lampara === '' ? 1 : C.entero(it.lampara);
    if (!n || n < 1 || n > propios.get(equipoId)) { errores.push(`equipo ${equipoId}|Ese proyector no tiene Lámpara ${it.lampara}.`); continue; }
    const pref = propios.get(equipoId) > 1 ? `Lámpara ${n}: ` : '';
    const horas = typeof it.horas === 'number' ? it.horas : U.parseNumeroAR(it.horas);
    if (horas === null || horas < 0 || horas > 200000) { errores.push(`"${it.horas}" no es una cantidad de horas válida`); continue; }
    const cs = cambios.filter((c) => Number(c.equipo_id) === equipoId && Number(c.lampara_numero || 1) === n && c.fecha <= it.fecha);
    const cambio = cs.length ? cs[cs.length - 1] : null;
    const cambioId = cambio ? Number(cambio.id) : null;
    if (!historico) {
      const mismos = previos.filter((p) => Number(p.equipo_id) === equipoId && Number(p.lampara_numero || 1) === n && (p.cambio_id == null ? null : Number(p.cambio_id)) === cambioId);
      const antes = mismos.filter((p) => p.fecha < it.fecha); const despues = mismos.filter((p) => p.fecha > it.fecha);
      const piso = antes.length ? Number(antes[antes.length - 1].horas) : (cambio ? Number(cambio.horas_iniciales) : null);
      if (piso !== null && horas < piso) {
        errores.push(`equipo ${equipoId}:${n}|${pref}Las horas (${U.fmtNumero(horas)}) son menores al control anterior (${U.fmtNumero(piso)}). Si se cambió la lámpara, registrá el cambio.`);
        continue;
      }
      if (despues.length && horas > Number(despues[0].horas)) {
        errores.push(`equipo ${equipoId}:${n}|${pref}Las horas (${U.fmtNumero(horas)}) superan a un control posterior (${U.fmtNumero(Number(despues[0].horas))} el ${U.fechaCorta(despues[0].fecha)}).`);
        continue;
      }
    }
    listos.push({ equipoId, n, fecha: it.fecha, horas, cambioId });
  }
  if (errores.length && !historico) {
    const e = new C.ValidationError(errores.map((x) => x.split('|').pop()).join(' '));
    e.detalle = errores;
    throw e;
  }
  if (!listos.length) fail('Cargá las horas de al menos un proyector');
  let reemplazados = 0;
  await db.transaction(async (tx) => {
    for (const l of listos) {
      const ya = await tx.get('SELECT id FROM proy_lampara_controles WHERE equipo_id = ? AND lampara_numero = ? AND fecha = ?', [l.equipoId, l.n, l.fecha]);
      if (ya) {
        await tx.run('UPDATE proy_lampara_controles SET horas = ?, cambio_id = ?, updated_by = ?, updated_at = ? WHERE id = ?', [l.horas, l.cambioId, user.id, C.nowIso(), ya.id]);
        reemplazados += 1;
      } else {
        await tx.run('INSERT INTO proy_lampara_controles (equipo_id, sucursal_id, lampara_numero, fecha, horas, cambio_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [l.equipoId, suc.id, l.n, l.fecha, l.horas, l.cambioId, user.id]);
      }
    }
  });
  return { guardados: listos.length, reemplazados };
}

module.exports = { register, estadoEquipos, semaforo };
