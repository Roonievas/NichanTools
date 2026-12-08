// ---------------------------------------------------------------------
// Módulo Inventario: transferencias entre planillas del mismo complejo.
//
// Lo que sale de una planilla se resta solo de esa y se suma solo en la de
// destino, producto por producto, todo en una transacción (o se mueve todo
// o nada). Cada movimiento queda en el historial de las dos planillas.
//
//  - Planilla que se mantiene (Depósito, Gavetas, Cocina...): cambia su
//    cantidad guardada.
//  - Planilla diaria (Candy): el conteo no se toca. Lo transferido se
//    acumula en "Ingresó" (inv_planilla_ingresos) hasta que se guarda el
//    próximo conteo; ahí pasa a la foto del día y vuelve a 0. El stock de
//    Candy es el último conteo guardado + lo que ingresó desde entonces.
//
// Anular (Supervisor para arriba): no borra nada; genera el movimiento
// inverso y deja las dos transferencias enlazadas.
//
// Permisos: transferir, INV_ROLES en sus complejos; anular, INV_MANAGE_ROLES.
// ---------------------------------------------------------------------
const B = require('./base');
const { C, db, U, fail, ruta } = B;
const MANAGE = B.roles.INV_MANAGE_ROLES;

const r3 = (n) => Math.round(n * 1000) / 1000;
const num = (n) => U.fmtNumero(n);

// Resta (delta negativo) o suma (positivo) en una planilla y lo deja en su
// historial. antes / después son el stock disponible de ese producto.
async function mover(tx, planilla, productoId, delta, disponible, motivo, userId) {
  const antes = disponible.get(productoId) || 0;
  const despues = r3(antes + delta);
  if (planilla.tipo === 'persistente') {
    await tx.run('UPDATE inv_planilla_items SET cantidad = ?, actualizado_por = ?, actualizado_en = ? WHERE planilla_id = ? AND producto_id = ?', [despues, userId, C.nowIso(), planilla.id, productoId]);
  } else {
    const fila = await tx.get('SELECT cantidad FROM inv_planilla_ingresos WHERE planilla_id = ? AND producto_id = ?', [planilla.id, productoId]);
    if (fila) await tx.run('UPDATE inv_planilla_ingresos SET cantidad = ? WHERE planilla_id = ? AND producto_id = ?', [r3(Number(fila.cantidad) + delta), planilla.id, productoId]);
    else await tx.run('INSERT INTO inv_planilla_ingresos (planilla_id, producto_id, cantidad) VALUES (?, ?, ?)', [planilla.id, productoId, delta]);
  }
  disponible.set(productoId, despues);
  await B.registrarCambio(tx, { planilla, productoId, tipo: 'transferencia', antes, despues, motivo, userId });
}

// Mueve una lista de productos de una planilla a otra dentro de "tx".
// items: [{ id, nombre, cantidad }]. Devuelve el id de la transferencia.
async function transferir(tx, { desde, hacia, items, nota, userId, anulaId = null, motivos }) {
  const dDesde = await B.disponibles(tx, desde);
  const dHacia = await B.disponibles(tx, hacia);
  for (const it of items) {
    const hay = dDesde.get(it.id) || 0;
    if (it.cantidad > hay) fail(`No se puede transferir más de lo que hay: de ${it.nombre} hay ${num(hay)} en ${desde.nombre} y se pidieron ${num(it.cantidad)}.`, 409);
  }
  const r = await tx.run('INSERT INTO inv_transferencias (sucursal_id, desde_planilla_id, hacia_planilla_id, usuario_id, fecha, hora, nota, anula_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [desde.sucursal_id, desde.id, hacia.id, userId, C.hoy(), B.horaAR(), nota || null, anulaId]);
  const id = Number(r.lastInsertRowid);
  for (const it of items) {
    await B.asignar(tx, desde, it.id, userId); // ya lo estaba: solo asegura su fila de cantidad
    await B.asignar(tx, hacia, it.id, userId);
    await mover(tx, desde, it.id, -it.cantidad, dDesde, motivos.sale, userId);
    await mover(tx, hacia, it.id, it.cantidad, dHacia, motivos.entra, userId);
    await tx.run('INSERT INTO inv_transferencia_items (transferencia_id, producto_id, cantidad) VALUES (?, ?, ?)', [id, it.id, it.cantidad]);
  }
  return id;
}

async function exigirTransferencia(user, rawId) {
  const t = await db.get('SELECT * FROM inv_transferencias WHERE id = ?', [C.entero(rawId) || 0]);
  if (!t) fail('La transferencia no existe', 404);
  await C.exigirSucursal(user, t.sucursal_id);
  return t;
}

function register(router) {
  // Datos para armar una transferencia: planillas activas del complejo con
  // lo disponible de cada producto asignado.
  router.get('/api/inventario/transferencias/datos', ruta(async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const planillas = await db.all('SELECT * FROM inv_planillas WHERE sucursal_id = ? AND activa = 1 ORDER BY orden, id', [suc.id]);
    const ids = planillas.map((p) => Number(p.id));
    const asign = ids.length ? await db.all(
      `SELECT pp.planilla_id, pp.producto_id, pp.orden FROM inv_planilla_productos pp JOIN inv_productos p ON p.id = pp.producto_id
       WHERE p.activo = 1 AND pp.planilla_id IN (${C.marcas(ids.length)}) ORDER BY pp.orden, p.nombre_norm`, ids) : [];
    const out = [];
    for (const p of planillas) {
      const disp = await B.disponibles(db, p);
      const stock = {};
      for (const a of asign) if (Number(a.planilla_id) === Number(p.id)) stock[Number(a.producto_id)] = disp.get(Number(a.producto_id)) || 0;
      out.push({ id: Number(p.id), nombre: p.nombre, tipo: p.tipo, clase: p.clase, stock });
    }
    const pids = [...new Set(asign.map((a) => Number(a.producto_id)))];
    const prods = pids.length ? await db.all(`SELECT id, nombre, codigo_externo, categoria, unidad, factor_compra, unidad_compra FROM inv_productos WHERE id IN (${C.marcas(pids.length)}) ORDER BY nombre_norm`, pids) : [];
    res.json({
      hoy: C.hoy(), complejo: suc, planillas: out,
      productos: prods.map((p) => ({ id: Number(p.id), nombre: p.nombre, codigo: p.codigo_externo || null, categoria: p.categoria, unidad: p.unidad, caja: p.factor_compra != null && Number(p.factor_compra) > 1 ? { n: Number(p.factor_compra), u: p.unidad_compra || 'caja' } : null })),
    });
  }));

  // Movimientos del complejo, con filtros por fecha, planilla, producto y usuario.
  router.get('/api/inventario/transferencias', ruta(async (req, res, user) => {
    const q = req.query || {};
    const suc = await C.exigirSucursal(user, q.sucursal_id);
    const hoy = C.hoy();
    const from = q.from && U.esFecha(String(q.from)) ? String(q.from) : U.sumarDias(hoy, -29);
    const to = q.to && U.esFecha(String(q.to)) ? String(q.to) : hoy;
    const where = ['t.sucursal_id = ?', 't.fecha >= ?', 't.fecha <= ?']; const params = [suc.id, from, to];
    if (C.entero(q.planilla_id)) { where.push('(t.desde_planilla_id = ? OR t.hacia_planilla_id = ?)'); params.push(C.entero(q.planilla_id), C.entero(q.planilla_id)); }
    if (C.entero(q.usuario)) { where.push('t.usuario_id = ?'); params.push(C.entero(q.usuario)); }
    if (C.entero(q.producto_id)) { where.push('EXISTS (SELECT 1 FROM inv_transferencia_items ti WHERE ti.transferencia_id = t.id AND ti.producto_id = ?)'); params.push(C.entero(q.producto_id)); }
    const rows = await db.all(
      `SELECT t.*, pd.nombre AS desde, ph.nombre AS hacia, u.name AS por, ua.name AS anulo
       FROM inv_transferencias t JOIN inv_planillas pd ON pd.id = t.desde_planilla_id JOIN inv_planillas ph ON ph.id = t.hacia_planilla_id
       LEFT JOIN users u ON u.id = t.usuario_id LEFT JOIN users ua ON ua.id = t.anulada_por
       WHERE ${where.join(' AND ')} ORDER BY t.id DESC LIMIT 500`, params);
    const items = rows.length ? await db.all(
      `SELECT ti.transferencia_id, ti.producto_id, ti.cantidad, p.nombre, p.codigo_externo, p.unidad FROM inv_transferencia_items ti JOIN inv_productos p ON p.id = ti.producto_id
       WHERE ti.transferencia_id IN (${C.marcas(rows.length)}) ORDER BY ti.id`, rows.map((r) => r.id)) : [];
    const porT = new Map();
    for (const i of items) { const k = Number(i.transferencia_id); if (!porT.has(k)) porT.set(k, []); porT.get(k).push({ producto_id: Number(i.producto_id), nombre: i.nombre, codigo: i.codigo_externo || null, unidad: i.unidad, cantidad: Number(i.cantidad) }); }
    const [usuarios, productos] = await Promise.all([
      db.all('SELECT DISTINCT u.id, u.name FROM inv_transferencias t JOIN users u ON u.id = t.usuario_id WHERE t.sucursal_id = ? ORDER BY u.name', [suc.id]),
      db.all('SELECT DISTINCT p.id, p.nombre, p.nombre_norm FROM inv_transferencia_items ti JOIN inv_transferencias t ON t.id = ti.transferencia_id JOIN inv_productos p ON p.id = ti.producto_id WHERE t.sucursal_id = ? ORDER BY p.nombre_norm', [suc.id]),
    ]);
    const puedeAnular = MANAGE.includes(user.role);
    res.json({
      hoy, from, to,
      items: rows.map((t) => ({
        id: Number(t.id), fecha: t.fecha, hora: t.hora, nota: t.nota, por: t.por,
        desde: { id: Number(t.desde_planilla_id), nombre: t.desde }, hacia: { id: Number(t.hacia_planilla_id), nombre: t.hacia },
        es_anulacion: t.anula_id != null, anula_id: t.anula_id == null ? null : Number(t.anula_id),
        anulada: t.anulada_por_id != null, anulada_por: t.anulo || null,
        puede_anular: puedeAnular && t.anulada_por_id == null && t.anula_id == null,
        items: porT.get(Number(t.id)) || [],
      })),
      usuarios: usuarios.map((x) => ({ id: Number(x.id), name: x.name })), productos: productos.map((x) => ({ id: Number(x.id), nombre: x.nombre })),
      puede: { anular: puedeAnular },
    });
  }));

  // Transferir. Si algún producto no está asignado a la planilla de destino,
  // responde 409 con la lista; con "asignar" (ids confirmados) lo asigna en
  // el momento.
  router.post('/api/inventario/transferencias', ruta(async (req, res, user) => {
    const b = req.body || {};
    const desde = await B.exigirPlanilla(user, b.desde_planilla_id);
    const hacia = await B.exigirPlanilla(user, b.hacia_planilla_id);
    if (Number(desde.id) === Number(hacia.id)) fail('Elegí una planilla de destino distinta de la de origen');
    if (Number(desde.sucursal_id) !== Number(hacia.sucursal_id)) fail('Las dos planillas tienen que ser del mismo complejo');
    if (!Number(desde.activa) || !Number(hacia.activa)) fail('Una de las planillas está desactivada');
    const entrada = Array.isArray(b.items) ? b.items : [];
    if (!entrada.length) fail('Agregá al menos un producto a la transferencia');
    if (entrada.length > 300) fail('Son demasiados productos para una sola transferencia (máximo 300)');
    const vistos = new Set(); const pedidos = [];
    for (const it of entrada) {
      const pid = C.entero(it && it.producto_id);
      if (!pid) fail('Hay un producto sin elegir');
      if (vistos.has(pid)) fail('Hay un producto repetido en la transferencia');
      vistos.add(pid);
      pedidos.push({ id: pid, cantidad: it.cantidad });
    }
    const prods = new Map((await db.all(`SELECT id, nombre, activo FROM inv_productos WHERE id IN (${C.marcas(pedidos.length)})`, pedidos.map((p) => p.id))).map((p) => [Number(p.id), p]));
    const enDesde = new Set((await db.all('SELECT producto_id FROM inv_planilla_productos WHERE planilla_id = ?', [desde.id])).map((r) => Number(r.producto_id)));
    const enHacia = new Set((await db.all('SELECT producto_id FROM inv_planilla_productos WHERE planilla_id = ?', [hacia.id])).map((r) => Number(r.producto_id)));
    const items = [];
    for (const p of pedidos) {
      const prod = prods.get(p.id);
      if (!prod || !Number(prod.activo)) fail('Hay un producto que no existe o está inactivo');
      if (!enDesde.has(p.id)) fail(`${prod.nombre} no está en ${desde.nombre}`);
      const cant = B.cantidad(p.cantidad, prod.nombre);
      if (!Number.isInteger(cant) || cant <= 0) fail(`${prod.nombre}: la cantidad tiene que ser un número entero mayor a cero`);
      items.push({ id: p.id, nombre: prod.nombre, cantidad: cant });
    }
    const confirmados = new Set((Array.isArray(b.asignar) ? b.asignar : []).map(C.entero));
    const faltan = items.filter((i) => !enHacia.has(i.id) && !confirmados.has(i.id));
    if (faltan.length) {
      res.json({ error: `${faltan.length === 1 ? `${faltan[0].nombre} todavía no está asignado` : `${faltan.length} productos todavía no están asignados`} a ${hacia.nombre}`, faltan_asignar: faltan.map((i) => ({ id: i.id, nombre: i.nombre })) }, 409);
      return;
    }
    let id;
    await db.transaction(async (tx) => {
      id = await transferir(tx, { desde, hacia, items, nota: C.texto(b.nota, 200), userId: user.id, motivos: { sale: `Transferido a ${hacia.nombre}`, entra: `Recibido de ${desde.nombre}` } });
    });
    await C.registrar(req, 'inv_transferencia', 'inv_transferencia', id, `${desde.nombre} → ${hacia.nombre}: ${items.map((i) => `${num(i.cantidad)} ${i.nombre}`).join(', ')}`);
    res.json({ ok: true, id, productos: items.length });
  }));

  // Anular: genera el movimiento inverso. No se borra nada.
  router.post('/api/inventario/transferencias/:id/anular', C.ruta(MANAGE, async (req, res, user) => {
    const t = await exigirTransferencia(user, req.params.id);
    if (t.anula_id != null) fail('Ese movimiento es una anulación: no se puede anular', 409);
    if (t.anulada_por_id != null) fail('Esa transferencia ya fue anulada', 409);
    const [desde, hacia] = await Promise.all([
      db.get('SELECT * FROM inv_planillas WHERE id = ?', [t.desde_planilla_id]),
      db.get('SELECT * FROM inv_planillas WHERE id = ?', [t.hacia_planilla_id]),
    ]);
    const filas = await db.all('SELECT ti.producto_id, ti.cantidad, p.nombre FROM inv_transferencia_items ti JOIN inv_productos p ON p.id = ti.producto_id WHERE ti.transferencia_id = ? ORDER BY ti.id', [t.id]);
    const items = filas.map((f) => ({ id: Number(f.producto_id), nombre: f.nombre, cantidad: Number(f.cantidad) }));
    let id;
    await db.transaction(async (tx) => {
      const otra = await tx.get('SELECT anulada_por_id FROM inv_transferencias WHERE id = ?', [t.id]);
      if (otra.anulada_por_id != null) fail('Esa transferencia ya fue anulada', 409);
      // El inverso va de la planilla de destino a la de origen.
      id = await transferir(tx, { desde: hacia, hacia: desde, items, nota: `Anulación de la transferencia del ${U.fechaCorta(t.fecha, C.hoy())}${t.hora ? ` ${t.hora}` : ''}`, userId: user.id, anulaId: Number(t.id), motivos: { sale: `Anulación: vuelve a ${desde.nombre}`, entra: `Anulación: devuelto por ${hacia.nombre}` } });
      await tx.run('UPDATE inv_transferencias SET anulada_por_id = ?, anulada_por = ?, anulada_en = ? WHERE id = ?', [id, user.id, C.nowIso(), t.id]);
    });
    await C.registrar(req, 'inv_transferencia_anular', 'inv_transferencia', t.id, `${desde.nombre} → ${hacia.nombre} del ${t.fecha}: se generó el movimiento inverso`);
    res.json({ ok: true, id });
  }));
}

module.exports = { register, transferir };
