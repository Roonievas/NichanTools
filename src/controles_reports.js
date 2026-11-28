// Ronda 21, punto 2.8: reportes de los cuatro Controles para el módulo
// Reportes. Salen de las MISMAS consultas que usan las tablas de Controles
// (src/routes/controles.js), con el mismo alcance por sucursal según el
// rol — nunca datos de ejemplo. Cada reporte son varias hojas (pantalla y
// Excel). Si una hoja no tiene datos, la pantalla muestra el mensaje de la
// propiedad `empty` en vez de una tabla vacía sin explicación.
const C = require('./routes/controles');
const R = require('./controles_rules');

function fmtMonth(iso) {
  if (!iso) return '';
  const [y, m] = String(iso).split('-');
  return `${m}/${y}`;
}
function fmtDay(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}
function daysSince(iso, today) {
  if (!iso) return '';
  const a = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${today}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}
function inRange(date, from, to) {
  if (!date) return !from && !to;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
}
function sheet(name, header, rows, empty) {
  return { name, rows: [header, ...rows], empty };
}
function lastPerSucursal(rows, dateField) {
  const map = new Map();
  for (const r of rows) {
    if (!r[dateField]) continue;
    const prev = map.get(r.sucursal_id);
    if (!prev || r[dateField] > prev.fecha) map.set(r.sucursal_id, { sucursal: r.sucursal_name, fecha: r[dateField] });
  }
  return map;
}

// ---------------------------------------------------------------------
// Matafuegos
// ---------------------------------------------------------------------
async function matafuegos(user, f) {
  const today = R.todayAR();
  const all = await C.queryMatafuegos(user, { sucursal_id: f.sucursal_id || undefined });
  const inPeriod = all.filter((r) => inRange(r.fecha_control, f.from, f.to));

  // Estado ACTUAL de cada matafuego = su control más reciente (no importa
  // el período: un vencimiento es de hoy).
  const latestByExt = new Map();
  for (const r of all) if (!latestByExt.has(r.extinguisher_id)) latestByExt.set(r.extinguisher_id, r);
  const latest = [...latestByExt.values()];
  const alerts = latest
    .filter((r) => ['VENCIDO', 'POR VENCER'].includes(r.estado_carga) || ['VENCIDO', 'POR VENCER'].includes(r.estado_ph))
    .sort((a, b) => String(a.sucursal_name).localeCompare(String(b.sucursal_name)) || String(a.numero).localeCompare(String(b.numero)));

  const lastControl = lastPerSucursal(all, 'fecha_control');

  const byType = new Map();
  for (const r of latest) {
    const k = `${r.sucursal_name}|${r.tipo || '(sin tipo)'}|${r.capacidad ?? ''}|${r.unidad || ''}`;
    byType.set(k, (byType.get(k) || 0) + 1);
  }

  const historial = f.numero
    ? all.filter((r) => String(r.numero || '').toUpperCase().includes(String(f.numero).trim().toUpperCase()))
    : [];

  return [
    sheet('Vencidos o por vencer (estado actual)',
      ['Sucursal', 'N° matafuego', 'Zona', 'Ubicación', 'Venc. carga', 'Estado carga', 'Venc. prueba hidr.', 'Estado prueba hidr.', 'Último control'],
      alerts.map((r) => [r.sucursal_name, r.numero, r.zona || '', r.descripcion || '', fmtMonth(r.venc_carga), r.estado_carga,
        fmtMonth(r.venc_prueba_hidr), r.estado_ph, fmtDay(r.fecha_control)]),
      'No hay matafuegos vencidos ni por vencer en los próximos 30 días.'),
    sheet('Último control por sucursal',
      ['Sucursal', 'Último control', 'Días desde el control'],
      [...lastControl.values()].map((v) => [v.sucursal, fmtDay(v.fecha), daysSince(v.fecha, today)]),
      'Todavía no hay controles de matafuegos cargados.'),
    sheet('Cantidad por tipo y capacidad',
      ['Sucursal', 'Tipo', 'Capacidad', 'Unidad', 'Cantidad'],
      [...byType.entries()].map(([k, n]) => { const [s, t, c, u] = k.split('|'); return [s, t, c, u, n]; })
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]))),
      'Sin matafuegos registrados.'),
    sheet('Controles del período',
      ['Fecha', 'Sucursal', 'N° matafuego', 'Zona', 'Ubicación', 'Tipo', 'Capacidad', 'Prueba hidr.', 'Venc. P.H.', 'Última carga', 'Venc. carga', 'Estado carga', 'Situación', 'Presión', 'Observaciones'],
      inPeriod.map((r) => [fmtDay(r.fecha_control), r.sucursal_name, r.numero, r.zona || '', r.descripcion || '', r.tipo || '',
        r.capacidad !== null && r.capacidad !== undefined ? `${String(r.capacidad).replace('.', ',')} ${r.unidad || ''}`.trim() : '',
        fmtMonth(r.fecha_prueba_hidr), fmtMonth(r.venc_prueba_hidr), fmtMonth(r.fecha_ultima_carga), fmtMonth(r.venc_carga),
        r.estado_carga, r.situacion || '', r.estado_presion || '', r.observaciones || '']),
      'No hay controles de matafuegos en ese período.'),
    ...(f.numero ? [sheet(`Historial del matafuego "${String(f.numero).trim().toUpperCase()}"`,
      ['Fecha', 'Sucursal', 'N° matafuego', 'Zona', 'Ubicación', 'Venc. carga', 'Venc. P.H.', 'Situación', 'Observaciones'],
      historial.map((r) => [fmtDay(r.fecha_control), r.sucursal_name, r.numero, r.zona || '', r.descripcion || '',
        fmtMonth(r.venc_carga), fmtMonth(r.venc_prueba_hidr), r.situacion || '', r.observaciones || '']),
      'No se encontró ningún matafuego con ese número.')] : []),
  ];
}

// ---------------------------------------------------------------------
// Handys
// ---------------------------------------------------------------------
const HANDY_TYPE_LABEL = { E: 'Equipos', B: 'Baterías', BR: 'Baterías adicionales', S: 'Soportes de carga' };
async function handys(user, f) {
  const items = await C.queryHandyItems(user, { sucursal_id: f.sucursal_id || undefined });
  const movs = (await C.queryHandyMovements(user, { sucursal_id: f.sucursal_id || undefined }))
    .filter((m) => inRange(m.fecha, f.from, f.to));

  const inv = new Map();
  for (const it of items) {
    const k = `${it.destino || '(sin destino)'}|${it.estado || '(sin estado)'}`;
    if (!inv.has(k)) inv.set(k, { E: 0, B: 0, BR: 0, S: 0, otro: 0 });
    const row = inv.get(k);
    if (row[it.tipo] !== undefined) row[it.tipo] += 1; else row.otro += 1;
  }
  const roto = items.filter((it) => it.estado === 'FUERA DE USO/ROTO');

  const byResp = new Map();
  for (const m of movs) {
    const names = m.responsables_label || '(sin responsable)';
    const k = `${names}|${m.tipo_movimiento}`;
    byResp.set(k, (byResp.get(k) || 0) + 1);
  }

  const historial = f.codigo
    ? (await C.queryHandyMovements(user, { codigo: f.codigo })).filter((m) => String(m.codigo).toUpperCase().includes(String(f.codigo).trim().toUpperCase()))
    : [];

  return [
    sheet('Inventario actual por destino y estado',
      ['Destino', 'Estado', HANDY_TYPE_LABEL.E, HANDY_TYPE_LABEL.B, HANDY_TYPE_LABEL.BR, HANDY_TYPE_LABEL.S, 'Sin tipo', 'Total'],
      [...inv.entries()].sort().map(([k, c]) => { const [d, e] = k.split('|'); return [d, e, c.E, c.B, c.BR, c.S, c.otro, c.E + c.B + c.BR + c.S + c.otro]; }),
      'No hay ítems de handys registrados.'),
    sheet('Ítems fuera de uso / rotos',
      ['Código', 'Tipo', 'Destino', 'Fecha', 'Observaciones'],
      roto.map((it) => [it.codigo, HANDY_TYPE_LABEL[it.tipo] || '', it.destino || '', fmtDay(it.fecha), it.observaciones || '']),
      'No hay ítems fuera de uso.'),
    sheet('Entregas y devoluciones por responsable (período)',
      ['Responsable(s)', 'Movimiento', 'Cantidad'],
      [...byResp.entries()].sort().map(([k, n]) => { const [r, t] = k.split('|'); return [r, t, n]; }),
      'No hay movimientos en ese período.'),
    sheet('Movimientos del período',
      ['Fecha', 'Código', 'Tipo', 'Movimiento', 'Destino', 'Responsable(s)', 'Estado', 'Accesorios', 'Observaciones'],
      movs.map((m) => [fmtDay(m.fecha), m.codigo, m.tipo || '', m.tipo_movimiento, m.destino || '', m.responsables_label, m.estado || '',
        (m.accesorios || []).join(', '), m.observaciones || '']),
      'No hay movimientos en ese período.'),
    ...(f.codigo ? [sheet(`Historial del código "${String(f.codigo).trim().toUpperCase()}"`,
      ['Fecha', 'Código', 'Movimiento', 'Destino', 'Responsable(s)', 'Estado', 'Observaciones'],
      historial.map((m) => [fmtDay(m.fecha), m.codigo, m.tipo_movimiento, m.destino || '', m.responsables_label, m.estado || '', m.observaciones || '']),
      'No se encontró ningún ítem con ese código.')] : []),
  ];
}

// ---------------------------------------------------------------------
// Maquinarias
// ---------------------------------------------------------------------
async function maquinarias(user, f) {
  const rows = (await C.queryMaquinarias(user, { sucursal_id: f.sucursal_id || undefined }))
    .filter((r) => inRange(r.fecha, f.from, f.to));

  const byMachine = new Map();
  for (const r of rows) {
    const k = `${r.sucursal_name}|${r.maquina || '(sin máquina)'}`;
    if (!byMachine.has(k)) byMachine.set(k, { PREVENTIVO: 0, CORRECTIVO: 0 });
    if (byMachine.get(k)[r.motivo] !== undefined) byMachine.get(k)[r.motivo] += 1;
  }
  const fallas = [...byMachine.entries()].filter(([, c]) => c.CORRECTIVO > 0).sort((a, b) => b[1].CORRECTIVO - a[1].CORRECTIVO);

  const gasto = new Map();
  for (const r of rows) {
    if (r.costo === null || r.costo === undefined) continue;
    gasto.set(r.sucursal_name, (gasto.get(r.sucursal_name) || 0) + Number(r.costo));
  }
  const pendientes = rows.filter((r) => r.estado === 'PENDIENTE');
  const historial = f.maquina ? rows.filter((r) => R.key(r.maquina) === R.key(f.maquina)) : [];

  return [
    sheet('Intervenciones por máquina y sucursal',
      ['Sucursal', 'Máquina', 'Preventivas', 'Correctivas', 'Total'],
      [...byMachine.entries()].sort().map(([k, c]) => { const [s, m] = k.split('|'); return [s, m, c.PREVENTIVO, c.CORRECTIVO, c.PREVENTIVO + c.CORRECTIVO]; }),
      'No hay intervenciones en ese período.'),
    sheet('Máquinas con más fallas (correctivos)',
      ['Sucursal', 'Máquina', 'Correctivos'],
      fallas.map(([k, c]) => { const [s, m] = k.split('|'); return [s, m, c.CORRECTIVO]; }),
      'No hay intervenciones correctivas en ese período.'),
    // Solo con importes cargados de verdad: sin importes, se dice, no se
    // muestra "$0" como si fuera un dato.
    sheet('Gasto tercerizado por sucursal',
      ['Sucursal', 'Total gastado ($)'],
      [...gasto.entries()].sort().map(([s, t]) => [s, Math.round(t * 100) / 100]),
      'No hay importes de trabajos tercerizados cargados en ese período.'),
    sheet('Trabajos pendientes',
      ['Fecha', 'Sucursal', 'Máquina', 'Equipo', 'Descripción'],
      pendientes.map((r) => [fmtDay(r.fecha), r.sucursal_name, r.maquina || '', r.identificacion_equipo || '', r.descripcion || '']),
      'No hay trabajos marcados como pendientes.'),
    sheet('Intervenciones del período',
      ['Fecha', 'Sucursal', 'Máquina', 'Motivo', 'Equipo', 'Realizado por', 'Técnico / proveedor', 'Costo ($)', 'Facturación', 'Estado', 'Descripción'],
      rows.map((r) => [fmtDay(r.fecha), r.sucursal_name, r.maquina || '', r.motivo || '', r.identificacion_equipo || '', r.realizado_por || '',
        r.tecnico_proveedor || '', r.costo ?? '', r.datos_facturacion || '', r.estado || '', r.descripcion || '']),
      'No hay intervenciones en ese período.'),
    ...(f.maquina ? [sheet(`Historial de ${R.upper(f.maquina)}`,
      ['Fecha', 'Sucursal', 'Motivo', 'Equipo', 'Estado', 'Descripción'],
      historial.map((r) => [fmtDay(r.fecha), r.sucursal_name, r.motivo || '', r.identificacion_equipo || '', r.estado || '', r.descripcion || '']),
      'No hay intervenciones de esa máquina en el período.')] : []),
  ];
}

// ---------------------------------------------------------------------
// Luces de emergencia
// ---------------------------------------------------------------------
const STATE_COLS = [
  ['estado_bateria', 'Batería'], ['estado_luces', 'Luces'], ['estado_placa', 'Placa'],
  ['estado_fusibles', 'Fusibles'], ['estado_fuente', 'Fuente'], ['estado_reles', 'Relés'],
];
function failedParts(r) {
  return STATE_COLS.filter(([c]) => r[c] === 'NO FUNCIONA').map(([, l]) => l).join(', ');
}
async function luces(user, f) {
  const today = R.todayAR();
  const all = await C.queryLuces(user, { sucursal_id: f.sucursal_id || undefined });
  const inPeriod = all.filter((r) => inRange(r.fecha_control, f.from, f.to));
  const lastControl = lastPerSucursal(all, 'fecha_control');

  const lastRows = all.filter((r) => lastControl.has(r.sucursal_id) && r.fecha_control === lastControl.get(r.sucursal_id).fecha);
  const fallas = lastRows.filter((r) => r.con_falla);

  // Evolución: para cada sucursal, se compara su último control con el
  // anterior, por zona + sala + tipo de equipo.
  const dates = new Map();
  for (const r of all) {
    if (!r.fecha_control) continue;
    if (!dates.has(r.sucursal_id)) dates.set(r.sucursal_id, new Set());
    dates.get(r.sucursal_id).add(r.fecha_control);
  }
  const evolucion = [];
  for (const [sucId, set] of dates) {
    const sorted = [...set].sort().reverse();
    if (sorted.length < 2) continue;
    const [curDate, prevDate] = sorted;
    const k = (r) => `${r.zona}|${r.sala || ''}|${r.tipo_equipo}`;
    const prev = new Map(all.filter((r) => r.sucursal_id === sucId && r.fecha_control === prevDate).map((r) => [k(r), r]));
    const cur = new Map(all.filter((r) => r.sucursal_id === sucId && r.fecha_control === curDate).map((r) => [k(r), r]));
    for (const key of new Set([...prev.keys(), ...cur.keys()])) {
      const a = prev.get(key);
      const b = cur.get(key);
      const aFail = a ? a.con_falla : null;
      const bFail = b ? b.con_falla : null;
      let cambio = null;
      if (a && b && aFail && !bFail) cambio = 'Reparado';
      else if (a && b && !aFail && bFail) cambio = 'Nueva falla';
      else if (a && b && aFail && bFail) cambio = 'Sigue con falla';
      else if (!a && b) cambio = 'Nuevo en el control';
      else if (a && !b) cambio = 'No figura en el último control';
      if (!cambio) continue;
      const ref = b || a;
      evolucion.push([ref.sucursal_name, fmtDay(prevDate), fmtDay(curDate), ref.zona, ref.sala || '', ref.tipo_equipo, cambio,
        a ? failedParts(a) : '', b ? failedParts(b) : '']);
    }
  }

  const totals = new Map();
  for (const r of lastRows) {
    const key = `${r.sucursal_name}|${r.tipo_equipo}`;
    totals.set(key, (totals.get(key) || 0) + (Number(r.cantidad) || 0));
  }

  return [
    sheet('Equipos con fallas en el último control',
      ['Sucursal', 'Fecha', 'Zona', 'Sala', 'Tipo de equipo', 'Cantidad', 'Con falla', 'Qué falla', 'Observaciones'],
      fallas.map((r) => [r.sucursal_name, fmtDay(r.fecha_control), r.zona, r.sala || '', r.tipo_equipo, r.cantidad ?? '', r.cantidad_falla ?? '',
        failedParts(r), r.observaciones || '']),
      'No hay equipos con fallas en el último control de cada sucursal.'),
    sheet('Último control por sucursal',
      ['Sucursal', 'Último control', 'Días desde el control'],
      [...lastControl.values()].map((v) => [v.sucursal, fmtDay(v.fecha), daysSince(v.fecha, today)]),
      'Todavía no hay controles de luces de emergencia cargados.'),
    sheet('Evolución entre los dos últimos controles',
      ['Sucursal', 'Control anterior', 'Último control', 'Zona', 'Sala', 'Tipo de equipo', 'Cambio', 'Fallaba en', 'Falla en'],
      evolucion,
      'Hace falta al menos dos controles de una misma sucursal para comparar.'),
    sheet('Unidades por tipo de equipo (último control)',
      ['Sucursal', 'Tipo de equipo', 'Unidades'],
      [...totals.entries()].sort().map(([k, n]) => { const [s, t] = k.split('|'); return [s, t, n]; }),
      'Sin equipos registrados.'),
    sheet('Controles del período',
      ['Fecha', 'Sucursal', 'Zona', 'Sala', 'Tipo de equipo', 'Cantidad', 'Con falla', ...STATE_COLS.map(([, l]) => l), 'Observaciones'],
      inPeriod.map((r) => [fmtDay(r.fecha_control), r.sucursal_name, r.zona, r.sala || '', r.tipo_equipo, r.cantidad ?? '', r.cantidad_falla ?? '',
        ...STATE_COLS.map(([c]) => r[c] || ''), r.observaciones || '']),
      'No hay controles de luces de emergencia en ese período.'),
  ];
}

module.exports = { matafuegos, handys, maquinarias, luces };
