// ---------------------------------------------------------------------
// Módulo Proyección (R2, punto 1): reportes para Reportes > Proyección.
// Uno por área. Cada función recibe (user, filtros) y devuelve hojas
// [{ name, rows: [encabezado, ...filas], empty }], igual que los reportes
// de Controles, así sirven tanto para la pantalla como para el Excel.
//
// Alcance: el mismo de Proyección. Dirección y Administración, todos los
// complejos; Gerente, Supervisor y Proyeccionista, solo sus sucursales. Si
// se pide un complejo ajeno, el reporte sale vacío con un aviso.
//
// Filtros: sucursal_id (complejo), from / to (fechas) y q (búsqueda).
// ---------------------------------------------------------------------
const C = require('./core');
const { db, U } = C;
const { estadoEquipos } = require('./equipos');

function hoja(name, header, rows, empty) { return { name, rows: [header, ...rows], empty }; }
function enRango(fecha, f) {
  if (!fecha) return !f.from && !f.to;
  const d = String(fecha).slice(0, 10);
  if (f.from && d < f.from) return false;
  if (f.to && d > f.to) return false;
  return true;
}
function dia(iso) { if (!iso) return ''; const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}/${m}/${y}`; }
// Marca de tiempo (texto de SQLite o Date de Postgres) -> día en Argentina.
function diaDe(ts) {
  if (!ts) return '';
  const d = ts instanceof Date ? ts : new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(String(ts)) ? String(ts) : `${String(ts).replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d);
}
// Búsqueda: deja las filas donde aparecen todas las palabras (sin importar
// mayúsculas, tildes ni guiones).
function buscar(rows, q) {
  const palabras = U.palabrasBusqueda(q || '');
  if (!palabras.length) return rows;
  return rows.filter((r) => { const t = U.normBusqueda(r.join(' ')); return palabras.every((p) => t.includes(p)); });
}

// Complejos sobre los que corre el reporte. { ids, nombre(id), aviso }.
async function alcance(user, f) {
  const propias = await C.sucursalesPermitidas(user);
  const nombres = new Map(propias.map((s) => [Number(s.id), s.name]));
  let ids = propias.map((s) => Number(s.id));
  let aviso = null;
  if (f.sucursal_id) {
    if (nombres.has(Number(f.sucursal_id))) ids = [Number(f.sucursal_id)];
    else { ids = []; aviso = 'No tenés acceso a ese complejo.'; }
  }
  if (!propias.length) aviso = 'Todavía no tenés un complejo asignado.';
  return { ids, nombre: (id) => nombres.get(Number(id)) || '', aviso, orden: (id) => propias.findIndex((s) => Number(s.id) === Number(id)) };
}
const siNo = (v) => (v === null || v === undefined ? '' : (Number(v) ? 'Sí' : 'No'));

// ---------------- Equipos ----------------
async function equipos(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Equipos', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const [rows, estado] = await Promise.all([
    db.all(`SELECT e.*, s.numero AS sala_numero, s.nombre AS sala_nombre FROM proy_equipos e LEFT JOIN proy_salas s ON s.id = e.sala_id WHERE e.activo = 1 AND e.sucursal_id IN (${C.marcas(a.ids.length)})`, a.ids),
    estadoEquipos(a.ids),
  ]);
  const est = new Map(estado.map((e) => [e.id, e]));
  rows.sort((x, y) => (a.orden(x.sucursal_id) - a.orden(y.sucursal_id)) || ((x.sala_numero ?? 999) - (y.sala_numero ?? 999)));
  const filas = rows.map((e) => {
    const s = est.get(Number(e.id));
    return [a.nombre(e.sucursal_id), e.sala_nombre || 'Sin sala', e.proyector_modelo || '', e.lente || '', e.conversor || '', siNo(e.es_3d),
      e.servidor_modelo || '', e.servidor_serie || '', e.software || '', e.pantalla_m == null ? '' : Number(e.pantalla_m),
      e.procesador || '', e.potencias || '', e.potencias_watts || '', e.parlantes || '', e.parlantes_cantidad || '',
      e.lampara_tipo || '', e.lampara_vida_util_h == null ? '' : Number(e.lampara_vida_util_h),
      !s ? '' : (s.lamparas.length > 1 ? s.lamparas.map((l) => `L${l.numero}: ${l.usadas == null ? 'sin dato' : l.usadas}`).join(' · ') : (s.lampara.usadas != null ? s.lampara.usadas : '')),
      !s ? '' : (s.lamparas.length > 1 ? s.lamparas.map((l) => `L${l.numero}: ${U.LAMPARA_LABEL[l.estado]}`).join(' · ') : U.LAMPARA_LABEL[s.lampara.estado]), s ? s.lamparas.length : ''];
  });
  return [hoja('Equipos', ['Complejo', 'Sala', 'Proyector', 'Lente', 'Conversor', '3D', 'Servidor', 'N.º de serie', 'Software', 'Pantalla (m)', 'Procesador', 'Potencias', 'Watts de potencias', 'Parlantes', 'Cantidad', 'Lámpara', 'Vida útil (h)', 'Horas usadas', 'Estado de la lámpara', 'Cantidad de lámparas'],
    buscar(filas, f.q), 'No hay equipos cargados para estos filtros.')];
}

// ---------------- Trailers ----------------
async function trailers(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Trailers', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const [links, todas] = await Promise.all([
    db.all(
      `SELECT ts.trailer_id, ts.sucursal_id, ts.fecha, t.dcp, t.titulo, t.duracion_seg, t.dimension, t.version, t.audio, t.resolucion, t.titulo_norm, d.codigo AS disco, u.name AS por
       FROM proy_trailer_sucursales ts JOIN proy_trailers t ON t.id = ts.trailer_id
       LEFT JOIN proy_discos d ON d.id = ts.disco_id LEFT JOIN users u ON u.id = ts.created_by
       WHERE ts.sucursal_id IN (${C.marcas(a.ids.length)})`, a.ids),
    db.all('SELECT ts.trailer_id, s.name FROM proy_trailer_sucursales ts JOIN sucursales s ON s.id = ts.sucursal_id ORDER BY s.display_order, s.name'),
  ]);
  const donde = new Map();
  for (const r of todas) { const k = Number(r.trailer_id); if (!donde.has(k)) donde.set(k, []); donde.get(k).push(r.name); }
  const vis = links.filter((l) => enRango(l.fecha, f));
  vis.sort((x, y) => (a.orden(x.sucursal_id) - a.orden(y.sucursal_id)) || String(x.titulo_norm).localeCompare(String(y.titulo_norm)));
  const filas = vis.map((l) => [a.nombre(l.sucursal_id), l.titulo, l.dcp, U.fmtDuracion(l.duracion_seg).replace('—', ''), U.formatoLabel(l), l.audio || '', l.resolucion || '',
    (donde.get(Number(l.trailer_id)) || []).join(', '), dia(l.fecha), l.por || '', l.disco || '']);
  return [hoja('Trailers', ['Complejo', 'Título', 'DCP', 'Duración', 'Formato', 'Audio', 'Resolución', 'Complejos que lo tienen', 'Cargado el', 'Lo cargó', 'Disco'],
    buscar(filas, f.q), 'No hay trailers para estos filtros.')];
}

// ---------------- Publicidades ----------------
const ESTADO_PUB = { vigente: 'Vigente', por_vencer: 'Por vencer', vencida: 'Vencida', programada: 'Programada' };
async function publicidades(user, f) {
  const a = await alcance(user, f);
  const maxSeg = (await C.configGeneral()).pub_max_seg;
  const col = `Excede los ${maxSeg}"`;
  const header = ['Complejo', 'Publicidad', 'Anunciante', 'Duración (seg)', col, 'Inicio', 'Fin', 'Estado', 'Detalle', 'Salas', 'Retirada de la playlist', 'Retirada por', 'Archivo o DCP', 'Observaciones', 'La cargó'];
  if (!a.ids.length) return [hoja('Publicidades', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const hoy = C.hoy();
  const rows = await db.all(
    `SELECT p.*, ps.sucursal_id, ps.salas, ps.retirada_fecha, ur.name AS retirada_por, uc.name AS cargada_por
     FROM proy_publicidades p JOIN proy_publicidad_sucursales ps ON ps.publicidad_id = p.id
     LEFT JOIN users ur ON ur.id = ps.retirada_por LEFT JOIN users uc ON uc.id = p.created_by
     WHERE ps.sucursal_id IN (${C.marcas(a.ids.length)})`, a.ids);
  // El rango de fechas toma las publicidades cuya vigencia toca ese período.
  const vis = rows.filter((p) => (!f.from || p.hasta >= f.from) && (!f.to || p.desde <= f.to));
  const peso = { vencida: 0, por_vencer: 1, vigente: 2, programada: 3 };
  const armadas = vis.map((p) => ({ p, est: U.estadoPublicidad(p.desde, p.hasta, hoy), excede: p.duracion_seg != null && Number(p.duracion_seg) > maxSeg }));
  armadas.sort((x, y) => (a.orden(x.p.sucursal_id) - a.orden(y.p.sucursal_id)) || (peso[x.est.estado] - peso[y.est.estado]) || String(x.p.hasta).localeCompare(String(y.p.hasta)));
  const filas = armadas.map(({ p, est, excede }) => {
    let salas = 'Todas';
    try { const s = p.salas ? JSON.parse(p.salas) : null; if (Array.isArray(s) && s.length) salas = s.join(', '); } catch { /* queda "Todas" */ }
    return [a.nombre(p.sucursal_id), p.nombre, p.anunciante || '', p.duracion_seg == null ? '' : Number(p.duracion_seg), p.duracion_seg == null ? '' : (excede ? 'Sí' : 'No'),
      dia(p.desde), dia(p.hasta), ESTADO_PUB[est.estado], est.texto, salas, dia(p.retirada_fecha), p.retirada_por || '', p.dcp || '', p.observaciones || '', p.cargada_por || ''];
  });
  const filtradas = buscar(filas, f.q);
  // Aviso: cuántas publicidades distintas exceden el máximo (sin contar las
  // ya retiradas de la playlist).
  const idx = header.indexOf(col);
  const exceden = new Set(filtradas.filter((r) => r[idx] === 'Sí' && !r[10]).map((r) => `${r[1]}|${r[5]}|${r[6]}`)).size;
  const resumen = hoja('Aviso', ['Aviso', 'Cantidad'], [[`Publicidades que exceden los ${maxSeg} segundos permitidos`, exceden]]);
  return [resumen, hoja('Publicidades', header, filtradas, 'No hay publicidades para estos filtros.')];
}

// ---------------- Trailers por disco ----------------
const ESTADO_DISCO = { si: 'Descargado', no: 'No se descargó', pendiente: 'Pendiente' };
async function discos(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Discos', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const ds = (await db.all(`SELECT * FROM proy_discos WHERE sucursal_id IN (${C.marcas(a.ids.length)})`, a.ids)).filter((d) => enRango(d.fecha_ingreso, f));
  ds.sort((x, y) => (a.orden(x.sucursal_id) - a.orden(y.sucursal_id)) || String(y.fecha_ingreso).localeCompare(String(x.fecha_ingreso)));
  const lineas = ds.length ? await db.all(`SELECT * FROM proy_disco_trailers WHERE disco_id IN (${C.marcas(ds.length)}) ORDER BY orden, id`, ds.map((d) => d.id)) : [];
  const porDisco = new Map();
  for (const l of lineas) { const k = Number(l.disco_id); if (!porDisco.has(k)) porDisco.set(k, []); porDisco.get(k).push(l); }
  const resumen = ds.map((d) => {
    const ls = porDisco.get(Number(d.id)) || [];
    return [a.nombre(d.sucursal_id), d.codigo, dia(d.fecha_ingreso), d.descripcion || '', d.distribuidora || '', d.recibido_por || '', ls.length,
      ls.filter((l) => l.estado === 'si').length, ls.filter((l) => l.estado === 'no').length, ls.filter((l) => l.estado === 'pendiente').length];
  });
  const detalle = [];
  for (const d of ds) for (const l of porDisco.get(Number(d.id)) || []) {
    detalle.push([a.nombre(d.sucursal_id), d.codigo, dia(d.fecha_ingreso), l.titulo || '', l.dcp, U.fmtDuracion(l.duracion_seg).replace('—', ''), ESTADO_DISCO[l.estado], l.donde || '', l.motivo || '']);
  }
  return [
    hoja('Discos', ['Complejo', 'Disco', 'Ingreso', 'Descripción', 'Distribuidora', 'Lo recibió', 'Trailers', 'Descargados', 'No descargados', 'Pendientes'], buscar(resumen, f.q), 'No hay discos para estos filtros.'),
    hoja('Trailers de cada disco', ['Complejo', 'Disco', 'Ingreso', 'Trailer', 'DCP', 'Duración', '¿Se descargó?', 'Dónde', 'Motivo'], buscar(detalle, f.q), 'No hay trailers de discos para estos filtros.'),
  ];
}

// ---------------- Contenido de servidores ----------------
const TIPO_CONT = { pelicula: 'Película', trailer: 'Trailer', publicidad: 'Publicidad' };
async function servidores(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Servidores', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const m = C.marcas(a.ids.length);
  const [servs, conts] = await Promise.all([
    db.all(`SELECT sv.*, sa.numero AS sala_numero, sa.nombre AS sala_nombre, sa.activa, e.servidor_modelo FROM proy_servidores sv LEFT JOIN proy_salas sa ON sa.id = sv.sala_id
            LEFT JOIN proy_equipos e ON e.sala_id = sv.sala_id AND e.activo = 1 WHERE sv.sucursal_id IN (${m})`, a.ids),
    db.all(
      `SELECT c.*, ua.name AS autorizo, ub.name AS borro, uc.name AS cargo FROM proy_servidor_contenidos c
       LEFT JOIN users ua ON ua.id = c.autorizado_por LEFT JOIN users ub ON ub.id = c.borrado_por LEFT JOIN users uc ON uc.id = c.created_by
       WHERE c.sucursal_id IN (${m}) ORDER BY c.id`, a.ids),
  ]);
  const vivos = servs.filter((s) => s.tipo === 'tms' || Number(s.activa) === 1);
  vivos.sort((x, y) => (a.orden(x.sucursal_id) - a.orden(y.sucursal_id)) || ((x.tipo === 'tms' ? 0 : Number(x.sala_numero)) - (y.tipo === 'tms' ? 0 : Number(y.sala_numero))));
  // Mismo nombre que la pantalla de Contenido de servidores.
  const nombreSrv = (s) => U.nombreServidor(s).titulo;
  const porSrv = new Map(vivos.map((s) => [Number(s.id), s]));
  const espacio = vivos.map((s) => {
    const mios = conts.filter((c) => Number(c.servidor_id) === Number(s.id) && c.estado !== 'borrado');
    const usado = mios.reduce((t, c) => t + Number(c.tamano_gb || 0), 0);
    const e = U.espacioServidor(s.capacidad_gb, s.libre_gb, usado);
    return [a.nombre(s.sucursal_id), nombreSrv(s), e.capacidad == null ? '' : e.capacidad, e.libre == null ? '' : Math.round(e.libre * 10) / 10, e.usadoPct == null ? '' : e.usadoPct,
      e.usadoPct == null ? 'Sin dato' : (e.poco ? 'Poco espacio' : 'En orden'), mios.length, mios.filter((c) => c.estado === 'autorizado').length];
  });
  const actual = []; const movimientos = [];
  for (const c of conts) {
    const s = porSrv.get(Number(c.servidor_id));
    if (!s) continue;
    const base = [a.nombre(c.sucursal_id), nombreSrv(s), c.dcp, c.tamano_gb == null ? '' : Number(c.tamano_gb), TIPO_CONT[c.tipo] || c.tipo];
    if (c.estado !== 'borrado') actual.push({ o: [a.orden(c.sucursal_id), s.tipo === 'tms' ? 0 : Number(s.sala_numero)], r: [...base, c.nota || '', c.estado === 'autorizado' ? 'Autorizado para borrar' : 'Activo', c.autorizo || '', dia(diaDe(c.autorizado_en)), c.cargo || ''] });
    if (c.estado !== 'activo') {
      const fa = diaDe(c.autorizado_en); const fb = diaDe(c.borrado_en);
      if (enRango(fa, f) || (fb && enRango(fb, f))) movimientos.push({ o: fa, r: [...base, c.autorizo || '', dia(fa), c.estado === 'borrado' ? 'Borrado' : 'Pendiente de borrar', c.borro || '', dia(fb)] });
    }
  }
  actual.sort((x, y) => (x.o[0] - y.o[0]) || (x.o[1] - y.o[1]));
  movimientos.sort((x, y) => String(y.o).localeCompare(String(x.o)));
  return [
    hoja('Espacio por servidor', ['Complejo', 'Servidor', 'Capacidad (GB)', 'Libre (GB)', 'Usado (%)', 'Espacio', 'Contenidos', 'Autorizados para borrar'], buscar(espacio, f.q), 'No hay servidores para estos filtros.'),
    hoja('Contenido actual', ['Complejo', 'Servidor', 'DCP', 'Tamaño (GB)', 'Tipo', 'Nota', 'Estado', 'Autorizó', 'Autorizado el', 'Lo cargó'], buscar(actual.map((x) => x.r), f.q), 'No hay contenidos cargados para estos filtros.'),
    hoja('Autorizados y borrados', ['Complejo', 'Servidor', 'DCP', 'Tamaño (GB)', 'Tipo', 'Autorizó', 'Autorizado el', 'Estado', 'Lo borró', 'Borrado el'], buscar(movimientos.map((x) => x.r), f.q), 'No hay borrados autorizados en ese período.'),
  ];
}

// ---------------- Horas de lámparas ----------------
async function lamparas(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Lámparas', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const m = C.marcas(a.ids.length);
  const [estado, controles, cambios] = await Promise.all([
    estadoEquipos(a.ids),
    db.all(`SELECT c.equipo_id, c.lampara_numero, c.sucursal_id, c.fecha, c.horas, u.name AS por FROM proy_lampara_controles c LEFT JOIN users u ON u.id = COALESCE(c.updated_by, c.created_by) WHERE c.sucursal_id IN (${m}) ORDER BY c.fecha DESC, c.id DESC`, a.ids),
    db.all(`SELECT c.equipo_id, c.lampara_numero, c.sucursal_id, c.fecha, c.potencia, c.vida_util_h, c.horas_iniciales, u.name AS por FROM proy_lampara_cambios c LEFT JOIN users u ON u.id = c.created_by WHERE c.sucursal_id IN (${m}) ORDER BY c.fecha DESC, c.id DESC`, a.ids),
  ]);
  const eq = new Map(estado.map((e) => [e.id, e]));
  const donde = (id) => { const e = eq.get(Number(id)); return e ? [e.sala_nombre || 'Sin sala', e.proyector_modelo || ''] : ['(equipo dado de baja)', '']; };
  const orden = [...estado].sort((x, y) => (a.orden(x.sucursal_id) - a.orden(y.sucursal_id)) || ((x.sala_numero ?? 999) - (y.sala_numero ?? 999)));
  // Una fila por lámpara: los NEC salen con sus 2.
  const actual = orden.flatMap((e) => e.lamparas.map((l) => [e, l])).map(([e, l]) => {
    return [a.nombre(e.sucursal_id), e.sala_nombre || 'Sin sala', e.proyector_modelo || '', l.numero, l.potencia || '', l.vida_util_h == null ? '' : l.vida_util_h, l.usadas == null ? '' : l.usadas,
      l.restantes == null ? '' : l.restantes, U.LAMPARA_LABEL[l.estado], l.estado === 'sin_dato' ? l.texto : (l.estado === 'excedida' ? l.texto : ''),
      l.ultimo_control ? dia(l.ultimo_control.fecha) : '', l.ultimo_control ? (l.ultimo_control.por || '') : '', l.uso_mes == null ? '' : l.uso_mes, dia(l.fecha_instalacion)];
  });
  const hist = controles.filter((c) => enRango(c.fecha, f)).map((c) => [a.nombre(c.sucursal_id), ...donde(c.equipo_id), Number(c.lampara_numero || 1), dia(c.fecha), Number(c.horas), c.por || '']);
  const camb = cambios.filter((c) => enRango(c.fecha, f)).map((c) => [a.nombre(c.sucursal_id), ...donde(c.equipo_id), Number(c.lampara_numero || 1), dia(c.fecha), c.potencia || '', c.vida_util_h == null ? '' : Number(c.vida_util_h), Number(c.horas_iniciales || 0), c.por || '']);
  return [
    hoja('Estado actual', ['Complejo', 'Sala', 'Proyector', 'Lámpara N.º', 'Potencia', 'Vida útil (h)', 'Horas usadas', 'Horas restantes', 'Estado', 'Detalle', 'Último control', 'Lo cargó', 'Uso del mes (h)', 'Instalada o cambiada el'], buscar(actual, f.q), 'No hay equipos cargados para estos filtros.'),
    hoja('Controles', ['Complejo', 'Sala', 'Proyector', 'Lámpara N.º', 'Fecha', 'Horas', 'Lo cargó'], buscar(hist, f.q), 'No hay controles en ese período.'),
    hoja('Cambios de lámpara', ['Complejo', 'Sala', 'Proyector', 'Lámpara N.º', 'Fecha', 'Potencia', 'Vida útil (h)', 'Horas iniciales', 'Lo registró'], buscar(camb, f.q), 'No hay cambios de lámpara en ese período.'),
  ];
}

// ---------------- Limpieza ----------------
async function limpieza(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Limpieza', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const [estado, limp] = await Promise.all([
    estadoEquipos(a.ids),
    db.all(`SELECT l.equipo_id, l.sucursal_id, l.fecha, l.proyector, l.filtros, l.hecho_por, l.observaciones, CASE WHEN l.foto_data_url IS NULL THEN 0 ELSE 1 END AS foto
            FROM proy_limpiezas l WHERE l.sucursal_id IN (${C.marcas(a.ids.length)}) ORDER BY l.fecha DESC, l.id DESC`, a.ids),
  ]);
  const eq = new Map(estado.map((e) => [e.id, e]));
  const orden = [...estado].sort((x, y) => (a.orden(x.sucursal_id) - a.orden(y.sucursal_id)) || ((x.sala_numero ?? 999) - (y.sala_numero ?? 999)));
  const cel = (x) => [U.LIMPIEZA_LABEL[x.estado], dia(x.ultima), x.por || '', dia(x.proxima), x.estado === 'vencida' ? x.dias : ''];
  const actual = orden.map((e) => [a.nombre(e.sucursal_id), e.sala_nombre || 'Sin sala', e.proyector_modelo || '', ...cel(e.limpieza.proyector), ...cel(e.limpieza.filtros)]);
  const hist = limp.filter((l) => enRango(l.fecha, f)).map((l) => {
    const e = eq.get(Number(l.equipo_id));
    return [a.nombre(l.sucursal_id), e ? (e.sala_nombre || 'Sin sala') : '(equipo dado de baja)', e ? (e.proyector_modelo || '') : '', dia(l.fecha),
      [Number(l.proyector) ? 'Proyector' : null, Number(l.filtros) ? 'Filtros' : null].filter(Boolean).join(' y '), l.hecho_por || '', l.observaciones || '', Number(l.foto) ? 'Sí' : 'No'];
  });
  return [
    hoja('Estado por sala', ['Complejo', 'Sala', 'Proyector', 'Proyector: estado', 'Proyector: última', 'Proyector: quién', 'Proyector: próxima', 'Proyector: días de atraso', 'Filtros: estado', 'Filtros: última', 'Filtros: quién', 'Filtros: próxima', 'Filtros: días de atraso'], buscar(actual, f.q), 'No hay equipos cargados para estos filtros.'),
    hoja('Limpiezas', ['Complejo', 'Sala', 'Proyector', 'Fecha', 'Qué se limpió', 'Quién la hizo', 'Observaciones', 'Con foto'], buscar(hist, f.q), 'No hay limpiezas en ese período.'),
  ];
}

// ---------------- Anomalías ----------------
const ESTADO_ANOM = { abierta: 'Abierta', esperando_tecnico: 'Esperando al técnico', resuelta: 'Resuelta por el técnico' };
async function anomalias(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Anomalías', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const rows = await db.all(
    `SELECT an.*, s.nombre AS sala, s.numero AS sala_numero, ur.name AS resolvio FROM proy_anomalias an JOIN proy_salas s ON s.id = an.sala_id LEFT JOIN users ur ON ur.id = an.resuelta_por
     WHERE an.sucursal_id IN (${C.marcas(a.ids.length)}) ORDER BY an.fecha DESC, an.hora DESC, an.id DESC`, a.ids);
  const veces = new Map();
  for (const r of rows) if (r.persistente_de) veces.set(Number(r.persistente_de), (veces.get(Number(r.persistente_de)) || 0) + 1);
  const reg = rows.filter((r) => enRango(r.fecha, f)).map((r) => [a.nombre(r.sucursal_id), r.sala, dia(r.fecha), r.hora || '', r.que_paso, r.como_se_soluciono || '', r.anotado_por || '', Number(r.persistente) ? 'Persistente' : 'Puntual']);
  const pers = rows.filter((r) => Number(r.persistente) && !r.persistente_de)
    .sort((x, y) => ((x.estado === 'resuelta') - (y.estado === 'resuelta')) || String(y.fecha).localeCompare(String(x.fecha)))
    .map((r) => [a.nombre(r.sucursal_id), r.sala, r.que_paso, dia(r.fecha), 1 + (veces.get(Number(r.id)) || 0), ESTADO_ANOM[r.estado], dia(r.resuelta_fecha), r.resuelta_comentario || '', r.resolvio || '']);
  return [
    hoja('Anomalías por sala', ['Complejo', 'Sala', 'Fecha', 'Hora', 'Qué pasó', 'Cómo se solucionó', 'Anotó', 'Tipo'], buscar(reg, f.q), 'No hay anomalías en ese período.'),
    hoja('Persistentes', ['Complejo', 'Sala', 'Problema', 'Desde', 'Veces', 'Estado', 'Resuelta el', 'Qué hizo el técnico', 'La cerró'], buscar(pers, f.q), 'No hay anomalías persistentes.'),
  ];
}

// ---------------- Pósters y banners ----------------
const ETAPA = { proximos: 'Próximos estrenos', cartel: 'En cartel', pasados: 'Pasados' };
const ESTADO_POSTER = { disponible: 'Disponible', destacado: 'Destacado', cerrado: 'Cerrado' };
async function posters(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('Pósters y banners', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const { etapaPoster } = require('./anomalias');
  const hoy = C.hoy();
  const rows = await db.all(`SELECT * FROM proy_posters WHERE sucursal_id IN (${C.marcas(a.ids.length)})`, a.ids);
  const orden = { proximos: 0, cartel: 1, pasados: 2 };
  const vis = rows.filter((p) => (!f.from && !f.to) || enRango(p.fecha_ingreso, f)).map((p) => ({ p, e: etapaPoster(p, hoy) }));
  vis.sort((x, y) => (a.orden(x.p.sucursal_id) - a.orden(y.p.sucursal_id)) || (orden[x.e] - orden[y.e]) || String(x.p.pelicula_norm).localeCompare(String(y.p.pelicula_norm)));
  const filas = vis.map(({ p, e }) => [a.nombre(p.sucursal_id), p.pelicula, p.tipo === 'banner' ? 'Banner' : 'Póster', p.cantidad || '', p.categoria || '', ETAPA[e], ESTADO_POSTER[p.estado], dia(p.fecha_ingreso), dia(p.fecha_estreno), p.nota || '']);
  const todas = buscar(f.categoria ? filas.filter((r) => r[4] === f.categoria) : filas, f.q);
  // Filtro "Todos · Pósters · Banners" (f.tipo). La hoja "Por tipo" cuenta
  // siempre los dos, con los demás filtros.
  const porTipo = [['Pósters', todas.filter((r) => r[2] === 'Póster').length], ['Banners', todas.filter((r) => r[2] === 'Banner').length], ['Todos', todas.length]];
  const filtradas = f.tipo === 'poster' ? todas.filter((r) => r[2] === 'Póster') : f.tipo === 'banner' ? todas.filter((r) => r[2] === 'Banner') : todas;
  const resumen = [];
  for (const et of Object.values(ETAPA)) for (const es of Object.values(ESTADO_POSTER)) { const n = filtradas.filter((r) => r[5] === et && r[6] === es).length; if (n) resumen.push([et, es, n]); }
  return [
    hoja('Pósters y banners', ['Complejo', 'Película', 'Tipo', 'Cantidad', 'Categoría', 'Sección', 'Estado', 'Ingresó', 'Estreno', 'Nota'], filtradas, 'No hay pósters ni banners para estos filtros.'),
    hoja('Por estado', ['Sección', 'Estado', 'Cantidad'], resumen, 'Sin datos.'),
    hoja('Por tipo', ['Tipo', 'Cantidad'], porTipo, 'Sin datos.'),
  ];
}

// ---------------- Carga de DCP ----------------
// Fechas: ingreso del DCP.
const ESTADO_DCP = { recibido: 'Recibido', cargando: 'Cargando', cargado: 'Cargado', no_se_carga: 'No se carga' };
async function dcp(user, f) {
  const a = await alcance(user, f);
  if (!a.ids.length) return [hoja('DCP ingresados', ['Aviso'], [], a.aviso || 'Sin complejos.')];
  const items = (await require('./dcp').listar(a.ids)).filter((i) => enRango(i.fecha_ingreso, f));
  items.sort((x, y) => (a.orden(x.sucursal_id) - a.orden(y.sucursal_id)) || String(y.fecha_ingreso).localeCompare(String(x.fecha_ingreso)) || (y.id - x.id));
  const resumen = items.map((i) => [a.nombre(i.sucursal_id), i.dcp, i.numero_copia || '', dia(i.fecha_ingreso), i.recibio || '', i.se_carga ? 'Sí' : 'No', ESTADO_DCP[i.estado],
    i.cargas.filter((c) => c.cargado_en).map((c) => c.nombre).join(', '), i.cargas.filter((c) => !c.cargado_en).map((c) => c.nombre).join(', '), i.nota || '']);
  const detalle = [];
  for (const i of items) for (const c of i.cargas) detalle.push([a.nombre(i.sucursal_id), i.dcp, i.numero_copia || '', dia(i.fecha_ingreso), c.nombre, c.cargado_en ? 'Cargado' : 'Pendiente', dia(c.cargado_en), c.cargado_por || '', c.cargado_en ? (c.en_servidor ? 'Sí' : 'No') : '']);
  return [
    hoja('DCP ingresados', ['Complejo', 'DCP', 'Nº de copia', 'Ingreso', 'Lo recibió', '¿Se carga?', 'Estado', 'Cargado en', 'Falta cargar en', 'Nota'], buscar(resumen, f.q), 'No hay DCP ingresados para estos filtros.'),
    hoja('Cargas por sala', ['Complejo', 'DCP', 'Nº de copia', 'Ingreso', 'Sala o TMS', 'Estado', 'Cargado el', 'Lo cargó', 'En Contenido de servidores'], buscar(detalle, f.q), 'No hay cargas para estos filtros.'),
  ];
}

module.exports = { dcp, equipos, trailers, publicidades, discos, servidores, lamparas, limpieza, anomalias, posters, hoja, enRango, dia, diaDe, buscar, alcance, siNo };
