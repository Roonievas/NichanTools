// ---------------------------------------------------------------------
// Módulo Proyección (docs/proyeccion/): registro de rutas.
//
//  - Este archivo: datos generales (complejos, salas, permisos), pantalla de
//    inicio y configuración.
//  - src/proyeccion/equipos.js: Equipos, Horas de lámparas y Limpieza.
//  - src/proyeccion/contenido.js: Trailers, Publicidades, Trailers por
//    disco y Contenido de servidores.
//  - src/proyeccion/dcp.js: Carga de DCP (cada DCP que ingresa y en qué
//    salas quedó cargado).
//  - src/proyeccion/avisos.js: resumen por complejo y notificaciones.
//
// Todas las rutas validan el rol y el complejo en el servidor (403 si no
// corresponde). El Staff de Operaciones no entra a ninguna.
// ---------------------------------------------------------------------
const C = require('../proyeccion/core');
const { db, roles, fail, ruta } = C;
const avisos = require('../proyeccion/avisos');

const VIEW = roles.PROY_VIEW_ROLES;
const CONFIG = roles.PROY_CONFIG_ROLES;

function register(router) {
  // Complejos que ve esta persona, con sus salas y su configuración, más la
  // lista corta de TODOS los complejos (solo nombre y sigla) para los chips
  // "Disponible en" del catálogo de trailers.
  router.get('/api/proyeccion/meta', ruta(VIEW, async (req, res, user) => {
    const propias = await C.sucursalesPermitidas(user);
    const [todas, complejos, salas] = await Promise.all([
      db.all('SELECT id, name FROM sucursales WHERE is_system = 0 ORDER BY display_order, name'),
      db.all('SELECT * FROM proy_complejos'),
      db.all('SELECT id, sucursal_id, numero, nombre, activa FROM proy_salas ORDER BY numero'),
    ]);
    const cfg = new Map(complejos.map((c) => [Number(c.sucursal_id), c]));
    const sigla = (s) => (cfg.get(Number(s.id)) || {}).sigla || String(s.name).split(/\s+/).map((w) => w[0]).join('').toUpperCase().slice(0, 5);
    const propiasIds = new Set(propias.map((s) => Number(s.id)));
    res.json({
      hoy: C.hoy(),
      config: await C.configGeneral(),
      complejos: propias.map((s) => {
        const c = cfg.get(Number(s.id));
        return {
          id: Number(s.id), name: s.name, sigla: sigla(s), tamano: c ? c.tamano : 'chico', configurado: !!c,
          umbral_lampara_h: c ? Number(c.umbral_lampara_h) : 100, limp_filtros_meses: c ? Number(c.limp_filtros_meses) : 1, limp_proyector_meses: c ? Number(c.limp_proyector_meses) : 6,
          salas: salas.filter((x) => Number(x.sucursal_id) === Number(s.id)).map((x) => ({ id: Number(x.id), numero: Number(x.numero), nombre: x.nombre, activa: Number(x.activa) === 1 })),
        };
      }),
      todos: todas.map((s) => ({ id: Number(s.id), name: s.name, sigla: sigla(s), propio: propiasIds.has(Number(s.id)) })),
      puede: {
        editar: roles.PROY_EDIT_ROLES.includes(user.role), autorizar: roles.PROY_AUTORIZA_ROLES.includes(user.role),
        config: CONFIG.includes(user.role), global: C.esGlobal(user), config_general: C.esGlobal(user),
      },
    });
  }));

  // Inicio: avisos y resumen de un complejo, o una fila por complejo ('all').
  router.get('/api/proyeccion/inicio', ruta(VIEW, async (req, res, user) => {
    const alcance = await C.exigirAlcance(user, (req.query || {}).sucursal_id);
    const estado = C.avisosAlDia(alcance.ids, C.hoy());
    if (!estado.alDia) {
      await avisos.generarAvisos(alcance.ids).then(() => C.marcarAvisos(estado.clave)).catch((err) => console.error('[proyeccion] avisos:', err.message));
    }
    const datos = await avisos.resumenComplejos(alcance.ids);
    // Carga de DCP: cuántos ingresos hay y cuántos falta terminar de cargar.
    const dcps = await require('../proyeccion/dcp').listar(alcance.ids);
    for (const [sid, d] of datos) {
      if (!d.resumen) continue;
      const mios = dcps.filter((x) => x.sucursal_id === Number(sid));
      d.resumen.dcp = { total: mios.length, pendientes: mios.filter((x) => x.estado === 'recibido' || x.estado === 'cargando').length };
    }
    if (alcance.todas) {
      const sucs = await C.sucursalesPermitidas(user);
      res.json({ todos: true, complejos: sucs.map((s) => ({ id: Number(s.id), name: s.name, ...(datos.get(Number(s.id)) || { resumen: null, avisos: [] }) })) });
      return;
    }
    res.json({ todos: false, complejo: alcance.sucursal, ...(datos.get(alcance.sucursal.id) || { resumen: null, avisos: [] }) });
  }));

  // Configuración del complejo: tamaño, sigla, umbral de lámparas y
  // frecuencias de limpieza (Gerencia y Dirección).
  router.put('/api/proyeccion/complejos/:sid', ruta(CONFIG, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, req.params.sid);
    const b = req.body || {};
    const actual = await C.complejo(suc.id);
    const enRango = (v, etiqueta, min, max, def) => {
      if (v === undefined) return def;
      const n = C.entero(typeof v === 'string' ? v.trim() : v);
      if (n === null || n < min || n > max) fail(`${etiqueta}: tiene que ser un número entre ${min} y ${max}`);
      return n;
    };
    const nuevo = {
      tamano: b.tamano === undefined ? actual.tamano : (['grande', 'chico'].includes(b.tamano) ? b.tamano : fail('Tamaño de complejo inválido')),
      sigla: b.sigla === undefined ? actual.sigla : (C.texto(b.sigla, 6) || '').toUpperCase() || null,
      umbral_lampara_h: enRango(b.umbral_lampara_h, 'Aviso de lámpara (horas)', 1, 5000, actual.umbral_lampara_h),
      limp_filtros_meses: enRango(b.limp_filtros_meses, 'Frecuencia de limpieza de filtros (meses)', 1, 36, actual.limp_filtros_meses),
      limp_proyector_meses: enRango(b.limp_proyector_meses, 'Frecuencia de limpieza de proyector (meses)', 1, 36, actual.limp_proyector_meses),
    };
    if (actual.configurado) {
      await db.run('UPDATE proy_complejos SET tamano = ?, sigla = ?, umbral_lampara_h = ?, limp_filtros_meses = ?, limp_proyector_meses = ?, updated_by = ?, updated_at = ? WHERE sucursal_id = ?',
        [nuevo.tamano, nuevo.sigla, nuevo.umbral_lampara_h, nuevo.limp_filtros_meses, nuevo.limp_proyector_meses, user.id, C.nowIso(), suc.id]);
    } else {
      await db.run('INSERT INTO proy_complejos (sucursal_id, tamano, sigla, umbral_lampara_h, limp_filtros_meses, limp_proyector_meses, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [suc.id, nuevo.tamano, nuevo.sigla, nuevo.umbral_lampara_h, nuevo.limp_filtros_meses, nuevo.limp_proyector_meses, user.id, C.nowIso()]);
    }
    await C.registrar(req, 'proy_config', 'proy_complejo', suc.id, `${suc.name}: aviso de lámpara a ${nuevo.umbral_lampara_h} h, filtros cada ${nuevo.limp_filtros_meses} mes(es), proyector cada ${nuevo.limp_proyector_meses} mes(es), complejo ${nuevo.tamano}`);
    res.json({ ok: true, config: { ...nuevo, sucursal_id: suc.id } });
  }));

  // Configuración general (R2): duración máxima de las publicidades. Solo
  // Dirección y Administración.
  router.put('/api/proyeccion/config', ruta(roles.PROY_GLOBAL_ROLES, async (req, res, user) => {
    const b = req.body || {};
    const seg = C.U.parseDuracion(b.pub_max_seg);
    if (seg === null || !Number.isInteger(seg) || seg < 1 || seg > 600) fail('La duración máxima tiene que ser un número de segundos entre 1 y 600 (por ejemplo 15)');
    const ya = await db.get("SELECT 1 AS x FROM proy_config WHERE clave = 'pub_max_seg'");
    if (ya) await db.run("UPDATE proy_config SET valor = ?, updated_by = ?, updated_at = ? WHERE clave = 'pub_max_seg'", [String(seg), user.id, C.nowIso()]);
    else await db.run("INSERT INTO proy_config (clave, valor, updated_by, updated_at) VALUES ('pub_max_seg', ?, ?, ?)", [String(seg), user.id, C.nowIso()]);
    await C.registrar(req, 'proy_config_general', 'proy_config', null, `duración máxima de publicidades: ${seg} segundos`);
    res.json({ ok: true, config: await C.configGeneral() });
  }));

  // Salas: se guardan como datos, para poder agregar o cambiar.
  router.post('/api/proyeccion/salas', ruta(CONFIG, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const numero = C.entero(b.numero);
    if (!numero || numero < 1 || numero > 99) fail('El número de sala tiene que estar entre 1 y 99');
    const nombre = C.texto(b.nombre, 60) || `Sala ${numero}`;
    const ya = await db.get('SELECT id FROM proy_salas WHERE sucursal_id = ? AND numero = ?', [suc.id, numero]);
    if (ya) fail(`${suc.name} ya tiene una sala ${numero}`, 409);
    const r = await db.run('INSERT INTO proy_salas (sucursal_id, numero, nombre, created_by) VALUES (?, ?, ?, ?)', [suc.id, numero, nombre, user.id]);
    await C.registrar(req, 'proy_sala_crear', 'proy_sala', r.lastInsertRowid, `${suc.name}: ${nombre}`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  router.patch('/api/proyeccion/salas/:id', ruta(CONFIG, async (req, res, user) => {
    const sala = await db.get('SELECT * FROM proy_salas WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!sala) fail('La sala no existe', 404);
    const suc = await C.exigirSucursal(user, sala.sucursal_id);
    const b = req.body || {};
    const nombre = 'nombre' in b ? (C.texto(b.nombre, 60) || fail('El nombre de la sala es obligatorio')) : sala.nombre;
    const activa = 'activa' in b ? (b.activa ? 1 : 0) : Number(sala.activa);
    if (!activa && Number(sala.activa)) {
      const eq = await db.get('SELECT id FROM proy_equipos WHERE sala_id = ? AND activo = 1', [sala.id]);
      if (eq) fail('Esa sala tiene un equipo asignado. Mové el equipo a otra sala antes de desactivarla.', 409);
    }
    await db.run('UPDATE proy_salas SET nombre = ?, activa = ?, updated_by = ?, updated_at = ? WHERE id = ?', [nombre, activa, user.id, C.nowIso(), sala.id]);
    await C.registrar(req, 'proy_sala_editar', 'proy_sala', sala.id, `${suc.name}: ${nombre}${activa ? '' : ' (desactivada)'}`);
    res.json({ ok: true });
  }));

  require('../proyeccion/equipos').register(router);
  require('../proyeccion/contenido').register(router);
  require('../proyeccion/anomalias').register(router);
  require('../proyeccion/dcp').register(router);
}

module.exports = { register };
