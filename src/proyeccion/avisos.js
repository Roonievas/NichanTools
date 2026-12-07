// ---------------------------------------------------------------------
// Módulo Proyección: resumen por complejo (pantalla de inicio, punto 9) y
// notificaciones automáticas. Cada evento avisa UNA sola vez (proy_avisos)
// y solo a la gente de ese complejo.
// ---------------------------------------------------------------------
const C = require('./core');
const { db, U } = C;
const { estadoEquipos } = require('./equipos');

function lista(xs) {
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`;
}
function salasTxt(nums) {
  const ns = [...new Set(nums.filter((n) => n != null))].sort((a, b) => a - b);
  if (!ns.length) return '';
  return `${ns.length === 1 ? 'Sala' : 'Salas'} ${lista(ns.map(String))}`;
}

// Datos crudos de uno o más complejos, en pocas consultas.
async function cargar(ids, hoy) {
  const m = C.marcas(ids.length);
  const semana = U.sumarDias(hoy, -7);
  const [equipos, salas, pubs, trailers, discos, lineas, servs, contenidos] = await Promise.all([
    estadoEquipos(ids, hoy),
    db.all(`SELECT id, sucursal_id, numero FROM proy_salas WHERE activa = 1 AND sucursal_id IN (${m})`, ids),
    db.all(
      `SELECT p.id, p.nombre, p.desde, p.hasta, p.duracion_seg, ps.sucursal_id, ps.salas, ps.retirada_fecha
       FROM proy_publicidades p JOIN proy_publicidad_sucursales ps ON ps.publicidad_id = p.id WHERE ps.sucursal_id IN (${m})`, ids),
    db.all(`SELECT sucursal_id, COUNT(*) AS total, SUM(CASE WHEN fecha >= ? THEN 1 ELSE 0 END) AS nuevos FROM proy_trailer_sucursales WHERE sucursal_id IN (${m}) GROUP BY sucursal_id`, [semana, ...ids]),
    db.all(`SELECT id, sucursal_id, fecha_ingreso FROM proy_discos WHERE sucursal_id IN (${m}) ORDER BY fecha_ingreso DESC, id DESC`, ids),
    db.all(`SELECT d.sucursal_id, dt.disco_id, dt.estado FROM proy_disco_trailers dt JOIN proy_discos d ON d.id = dt.disco_id WHERE d.sucursal_id IN (${m})`, ids),
    db.all(`SELECT sv.id, sv.sucursal_id, sv.tipo, sv.nombre, sv.capacidad_gb, sv.libre_gb, sa.numero AS sala_numero, sa.nombre AS sala_nombre, sa.activa, e.servidor_modelo FROM proy_servidores sv LEFT JOIN proy_salas sa ON sa.id = sv.sala_id
            LEFT JOIN proy_equipos e ON e.sala_id = sv.sala_id AND e.activo = 1 WHERE sv.sucursal_id IN (${m})`, ids),
    db.all(`SELECT servidor_id, sucursal_id, estado, tamano_gb FROM proy_servidor_contenidos WHERE estado != 'borrado' AND sucursal_id IN (${m})`, ids),
  ]);
  return { equipos, salas, pubs, trailers, discos, lineas, servs, contenidos };
}

// Resumen y avisos de cada complejo: Map(sucursal_id -> { resumen, avisos }).
async function resumenComplejos(ids, hoy = C.hoy()) {
  const out = new Map();
  if (!ids.length) return out;
  const d = await cargar(ids, hoy);
  const maxSeg = (await C.configGeneral()).pub_max_seg;
  for (const sid of ids) {
    const de = (rows) => rows.filter((r) => Number(r.sucursal_id) === sid);
    const equipos = de(d.equipos); const salas = de(d.salas);
    // --- publicidades
    const pubs = de(d.pubs).map((p) => ({ ...p, est: U.estadoPublicidad(p.desde, p.hasta, hoy) }));
    const vencidas = pubs.filter((p) => p.est.estado === 'vencida' && !p.retirada_fecha);
    const porVencer = pubs.filter((p) => p.est.estado === 'por_vencer');
    // R2: las que duran más que el máximo permitido y siguen en exhibición.
    const exceden = pubs.filter((p) => !p.retirada_fecha && p.duracion_seg != null && Number(p.duracion_seg) > maxSeg);
    // --- lámparas
    // Por lámpara, no por proyector: un NEC aporta sus 2.
    const lamps = equipos.flatMap((e) => e.lamparas.map((l) => ({ ...e, lampara: l, sala_nombre: `${e.sala_nombre || 'un equipo'}${e.lamparas.length > 1 ? ` (Lámpara ${l.numero})` : ''}` })));
    const excedidas = lamps.filter((e) => e.lampara.estado === 'excedida');
    const porCambiar = lamps.filter((e) => e.lampara.estado === 'cambiar_pronto');
    // --- limpieza
    const peor = (e) => { const a = e.limpieza.proyector.estado; const b = e.limpieza.filtros.estado; return [a, b].includes('vencida') ? 'vencida' : [a, b].includes('esta_semana') ? 'esta_semana' : [a, b].includes('sin_dato') ? 'sin_dato' : 'al_dia'; };
    const limpVencidas = equipos.filter((e) => peor(e) === 'vencida');
    // --- servidores
    const servs = de(d.servs).filter((s) => s.tipo === 'tms' || Number(s.activa) === 1);
    const cont = de(d.contenidos);
    const poco = servs.filter((s) => {
      const usado = cont.filter((c) => Number(c.servidor_id) === Number(s.id)).reduce((t, c) => t + Number(c.tamano_gb || 0), 0);
      return U.espacioServidor(s.capacidad_gb, s.libre_gb, usado).poco;
    });
    const autorizados = cont.filter((c) => c.estado === 'autorizado');
    const salasAutorizadas = autorizados.map((c) => { const s = servs.find((x) => Number(x.id) === Number(c.servidor_id)); return s ? U.nombreServidor(s).titulo : null; }).filter(Boolean);
    // --- discos
    const discos = de(d.discos); const lineas = de(d.lineas);
    const sinCompletar = discos.filter((x) => lineas.some((l) => Number(l.disco_id) === Number(x.id) && l.estado === 'pendiente'));
    const tr = de(d.trailers)[0];

    const resumen = {
      equipos: { total: equipos.length, salas: salas.length, sin_equipo: salas.filter((s) => !equipos.some((e) => e.sala_id === Number(s.id))).length },
      trailers: { total: tr ? Number(tr.total) : 0, nuevos_semana: tr ? Number(tr.nuevos || 0) : 0 },
      publicidades: { total: pubs.length, vencidas: vencidas.length, por_vencer: porVencer.length, vigentes: pubs.filter((p) => p.est.estado === 'vigente').length, exceden: exceden.length, max_seg: maxSeg },
      discos: { total: discos.length, ultimo: discos.length ? discos[0].fecha_ingreso : null, sin_completar: sinCompletar.length },
      servidores: { total: servs.length, poco_espacio: poco.length, autorizados: autorizados.length },
      lamparas: { excedidas: excedidas.length, por_cambiar: porCambiar.length, en_rango: lamps.filter((e) => e.lampara.estado === 'en_rango').length, sin_dato: lamps.filter((e) => e.lampara.estado === 'sin_dato').length, total: lamps.length },
      limpieza: { al_dia: equipos.filter((e) => peor(e) === 'al_dia').length, esta_semana: equipos.filter((e) => peor(e) === 'esta_semana').length, vencidas: limpVencidas.length, sin_dato: equipos.filter((e) => peor(e) === 'sin_dato').length },
    };

    const avisos = [];
    if (vencidas.length) avisos.push({ nivel: 'rojo', vista: 'publicidades', filtro: 'vencidas', titulo: vencidas.length === 1 ? '1 publicidad vencida' : `${vencidas.length} publicidades vencidas`, detalle: `Sigue${vencidas.length === 1 ? '' : 'n'} en la playlist: ${lista(vencidas.slice(0, 3).map((p) => p.nombre))}${vencidas.length > 3 ? '…' : ''}.` });
    if (exceden.length) avisos.push({ nivel: 'rojo', vista: 'publicidades', filtro: 'exceden', titulo: exceden.length === 1 ? `1 publicidad excede los ${maxSeg} segundos` : `${exceden.length} publicidades exceden los ${maxSeg} segundos`, detalle: `${lista(exceden.slice(0, 3).map((p) => `${p.nombre} (${p.duracion_seg}")`))}${exceden.length > 3 ? '…' : ''}.` });
    if (excedidas.length) avisos.push({ nivel: 'rojo', vista: 'lamparas', titulo: excedidas.length === 1 ? `Lámpara de ${excedidas[0].sala_nombre || 'un equipo'} excedida` : `${excedidas.length} lámparas excedidas`, detalle: excedidas.length === 1 ? `${excedidas[0].lampara.texto}. Pedir reemplazo.` : `${salasTxt([...new Set(excedidas.map((e) => e.sala_numero))])}. Pedir reemplazo.` });
    if (limpVencidas.length) avisos.push({ nivel: 'rojo', vista: 'limpieza', titulo: limpVencidas.length === 1 ? '1 limpieza vencida' : `${limpVencidas.length} salas con limpieza vencida`, detalle: `${salasTxt(limpVencidas.map((e) => e.sala_numero)) || 'Equipos sin sala'}.` });
    if (porVencer.length) avisos.push({ nivel: 'ambar', vista: 'publicidades', filtro: 'por_vencer', titulo: porVencer.length === 1 ? '1 publicidad vence esta semana' : `${porVencer.length} publicidades vencen esta semana`, detalle: `${lista(porVencer.slice(0, 3).map((p) => p.nombre))}${porVencer.length > 3 ? '…' : ''}.` });
    if (porCambiar.length) avisos.push({ nivel: 'ambar', vista: 'lamparas', titulo: porCambiar.length === 1 ? `Lámpara ${porCambiar[0].sala_nombre || ''} a ${U.fmtNumero(porCambiar[0].lampara.restantes)} h de su vida útil`.replace('  ', ' ') : `${porCambiar.length} lámparas por cambiar`, detalle: porCambiar.length === 1 ? 'Pedir reemplazo.' : `${salasTxt([...new Set(porCambiar.map((e) => e.sala_numero))])}. Pedir reemplazo.` });
    if (autorizados.length) avisos.push({ nivel: 'azul', vista: 'servidores', titulo: autorizados.length === 1 ? 'Hay 1 contenido autorizado para borrar' : `Hay ${autorizados.length} contenidos autorizados para borrar`, detalle: `${lista([...new Set(salasAutorizadas)])}.` });
    if (sinCompletar.length) avisos.push({ nivel: 'azul', vista: 'discos', titulo: sinCompletar.length === 1 ? '1 disco sin completar' : `${sinCompletar.length} discos sin completar`, detalle: 'Falta marcar qué trailers se descargaron.' });
    out.set(sid, { resumen, avisos });
  }
  return out;
}

// Notificaciones automáticas. Devuelve cuántas creó.
async function generarAvisos(ids, hoy = C.hoy()) {
  if (!ids || !ids.length) return 0;
  const m = C.marcas(ids.length);
  let creadas = 0;
  // Publicidades vencidas y no retiradas.
  const pubs = await db.all(
    `SELECT p.id, p.nombre, p.anunciante, p.hasta, ps.sucursal_id FROM proy_publicidades p
     JOIN proy_publicidad_sucursales ps ON ps.publicidad_id = p.id
     WHERE ps.sucursal_id IN (${m}) AND p.hasta < ? AND ps.retirada_fecha IS NULL`, [...ids, hoy]);
  for (const p of pubs) {
    const ok = await C.notificar({
      sucursalId: Number(p.sucursal_id), rolesDestino: C.ROLES_AVISO.publicidad, clave: `pub:${p.id}:${p.sucursal_id}:${p.hasta}`,
      titulo: `Publicidad vencida: ${p.nombre}`,
      cuerpo: `Venció el ${U.fechaCorta(p.hasta, hoy)}${p.anunciante ? ` (${p.anunciante})` : ''}. Sacala de la playlist y marcala como retirada.`,
      link: `/proyeccion.html?vista=publicidades&complejo=${p.sucursal_id}`,
    });
    if (ok) creadas += 1;
  }
  // Lámparas y limpiezas.
  const equipos = await estadoEquipos(ids, hoy);
  for (const e of equipos) {
    const donde = e.sala_nombre || e.proyector_modelo || 'un equipo';
    // Un aviso por lámpara (la clave de la Lámpara 1 no cambia, así no se repiten los avisos ya enviados).
    for (const l of e.lamparas) {
      if (l.estado !== 'cambiar_pronto' && l.estado !== 'excedida') continue;
      const cual = e.lamparas.length > 1 ? `${donde}, Lámpara ${l.numero}` : donde;
      const ok = await C.notificar({
        sucursalId: e.sucursal_id, rolesDestino: C.ROLES_AVISO.lampara, clave: `lamp:${e.id}:${l.numero > 1 ? `L${l.numero}:` : ''}${l.cambio_id || 0}:${l.estado}`,
        titulo: l.estado === 'excedida' ? `Lámpara excedida: ${cual}` : `Lámpara por cambiar: ${cual}`,
        cuerpo: l.estado === 'excedida' ? `${l.texto} (vida útil ${U.fmtNumero(l.vida_util_h)} h). Pedir reemplazo.` : `Quedan ${U.fmtNumero(l.restantes)} h de vida útil. Pedir reemplazo.`,
        link: `/proyeccion.html?vista=lamparas&complejo=${e.sucursal_id}`,
      });
      if (ok) creadas += 1;
    }
    for (const [tipo, etiqueta] of [['proyector', 'del proyector'], ['filtros', 'de los filtros']]) {
      const x = e.limpieza[tipo];
      if (x.estado !== 'vencida') continue;
      const ok = await C.notificar({
        sucursalId: e.sucursal_id, rolesDestino: C.ROLES_AVISO.limpieza, clave: `limp:${e.id}:${tipo}:${x.proxima}`,
        titulo: `Limpieza vencida: ${donde}`,
        cuerpo: `La limpieza ${etiqueta} vencía el ${U.fechaCorta(x.proxima, hoy)}.`,
        link: `/proyeccion.html?vista=limpieza&complejo=${e.sucursal_id}`,
      });
      if (ok) creadas += 1;
    }
  }
  return creadas;
}

async function generarTodos() {
  const sucs = await db.all('SELECT id FROM sucursales WHERE is_system = 0');
  return generarAvisos(sucs.map((s) => Number(s.id)));
}

// Mismo esquema que los vencimientos de matafuegos: al arrancar y cada 6
// horas, mientras el servidor esté despierto. Además se revisa cada vez que
// alguien abre el inicio de Proyección.
function startAvisosJob() {
  const run = () => generarTodos().then((n) => { if (n) console.log(`[proyeccion] ${n} aviso(s) nuevos`); }).catch((err) => console.error('[proyeccion] avisos:', err.message));
  setTimeout(run, 20 * 1000).unref();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}

module.exports = { resumenComplejos, generarAvisos, generarTodos, startAvisosJob };
