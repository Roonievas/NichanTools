// ---------------------------------------------------------------------
// Módulo Inventario: Pedidos (vendido vs. pedido vs. recibido).
//
// El supervisor arma el pedido de la semana de cada proveedor con lo que
// se vendió esa semana según el sistema de ventas, carga lo que pidió y lo
// compara con lo que llegó. No se usa el stock ni promedios: todo sale de
// la semana.
//
// Permisos (validados acá, en cada ruta):
//  - Ver: los roles con acceso a Inventario (INV_ROLES), en sus complejos.
//  - Armar, enviar, recibir y editar: de Supervisor para arriba
//    (INV_MANAGE_ROLES). El Staff de operaciones e inventario solo consulta.
//
// Unidades:
//  - El stock va siempre en unidad de stock.
//  - Vendido (sistema) se pasa a unidad de stock dividiendo por factor_venta.
//  - Sugerido = vendido en unidad de stock / factor_compra, hacia arriba.
//  - Pedido y Recibido van en unidad de compra. Al recibir se suma al stock
//    convertido (recibido x factor_compra).
//  - Cada ítem guarda el factor con el que se hizo el pedido: si después
//    cambia el tamaño de la caja, los pedidos viejos no se alteran.
// ---------------------------------------------------------------------
const B = require('./base');
const { C, db, U, fail, norm } = B;
const { validateImageDataUrl } = require('../image-validate');

const VER = B.roles.INV_ROLES;
const ARMAR = B.roles.INV_MANAGE_ROLES;
const ver = (fn) => C.ruta(VER, fn);
const armar = (fn) => C.ruta(ARMAR, fn);
const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const ESTADO = { armado: 'Armado', enviado: 'Enviado', parcial: 'Recibido parcial', recibido: 'Recibido' };

// Lunes (AAAA-MM-DD) de la semana de una fecha.
function lunesDe(fecha) {
  const d = new Date(`${fecha}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // lunes = 0
  return U.sumarDias(fecha, -dow);
}
function semanaDe(raw) {
  const f = raw ? C.fecha(raw, 'Semana') : C.hoy();
  return lunesDe(f);
}
function enteroNoNeg(v, etiqueta) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : U.parseNumeroAR(String(v).trim());
  if (n === null || !Number.isInteger(n) || n < 0 || n > 1000000) fail(`${etiqueta}: "${v}" tiene que ser un número entero, cero o más`);
  return n;
}
function factor(v, etiqueta) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : U.parseNumeroAR(String(v).trim());
  if (n === null || !(n > 0) || n > 100000) fail(`${etiqueta}: "${v}" tiene que ser un número mayor a cero`);
  return Math.round(n * 1000) / 1000;
}
// Sugerido en unidad de compra. Sin "unidades por caja" no se calcula.
function sugerido(vendido, factorVenta, factorCompra) {
  if (vendido == null || !factorCompra) return null;
  const enStock = Number(vendido) / (Number(factorVenta) || 1);
  return Math.ceil(enStock / Number(factorCompra) - 1e-9);
}
const unidadStock = (p) => p.unidad_stock || p.unidad || 'un.';

async function exigirProveedor(user, rawId, { activo = false } = {}) {
  const p = await db.get('SELECT * FROM inv_proveedores WHERE id = ?', [C.entero(rawId) || 0]);
  if (!p) fail('El proveedor no existe', 404);
  if (p.sucursal_id != null) await C.exigirSucursal(user, p.sucursal_id);
  if (activo && Number(p.activo) !== 1) fail('Ese proveedor está desactivado');
  return p;
}
async function exigirPedido(user, rawId) {
  const p = await db.get('SELECT * FROM inv_pedidos WHERE id = ?', [C.entero(rawId) || 0]);
  if (!p) fail('El pedido no existe', 404);
  await C.exigirSucursal(user, p.sucursal_id);
  return p;
}
async function anotar(tx, pedidoId, tipo, detalle, userId) {
  await tx.run('INSERT INTO inv_pedido_historial (pedido_id, tipo, detalle, created_by) VALUES (?, ?, ?, ?)', [pedidoId, tipo, detalle, userId]);
}

// Pone al día los ítems de un pedido en armado: un ítem por producto activo
// del proveedor, con lo vendido en la semana, el factor de hoy y el sugerido.
// La cantidad pedida sigue al sugerido mientras nadie la haya cambiado.
async function sincronizarItems(tx, pedido) {
  if (pedido.estado !== 'armado') return;
  const [productos, ventas, items] = await Promise.all([
    tx.all('SELECT * FROM inv_productos WHERE proveedor_id = ? AND activo = 1', [pedido.proveedor_id]),
    tx.all('SELECT producto_id, cantidad FROM inv_ventas WHERE sucursal_id = ? AND semana = ?', [pedido.sucursal_id, pedido.semana]),
    tx.all('SELECT * FROM inv_pedido_items WHERE pedido_id = ?', [pedido.id]),
  ]);
  const vendidoDe = new Map(ventas.map((v) => [Number(v.producto_id), Number(v.cantidad)]));
  const itemDe = new Map(items.map((i) => [Number(i.producto_id), i]));
  for (const p of productos) {
    const pid = Number(p.id);
    const vendido = vendidoDe.has(pid) ? vendidoDe.get(pid) : null;
    const fc = p.factor_compra == null ? null : Number(p.factor_compra);
    const fv = p.factor_venta == null ? null : Number(p.factor_venta);
    const sug = sugerido(vendido, fv, fc);
    const it = itemDe.get(pid);
    if (!it) {
      await tx.run('INSERT INTO inv_pedido_items (pedido_id, producto_id, vendido, sugerido, pedido, editado, factor_compra, factor_venta, unidad_compra, unidad_stock) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)',
        [pedido.id, pid, vendido, sug, sug, fc, fv, p.unidad_compra || null, unidadStock(p)]);
    } else {
      const pedidoNuevo = Number(it.editado) === 1 ? it.pedido : sug;
      await tx.run('UPDATE inv_pedido_items SET vendido = ?, sugerido = ?, pedido = ?, factor_compra = ?, factor_venta = ?, unidad_compra = ?, unidad_stock = ? WHERE id = ?',
        [vendido, sug, pedidoNuevo, fc, fv, p.unidad_compra || null, unidadStock(p), it.id]);
    }
  }
}

function resumen(items) {
  let vendido = 0; let pedido = 0; let recibido = 0; let llego = 0; let hayRecibido = false; let faltan = 0; let deMas = 0;
  for (const i of items) {
    vendido += i.vendido || 0; pedido += i.pedido || 0;
    if (i.recibido != null) { hayRecibido = true; recibido += i.recibido; llego += Math.min(i.recibido, i.pedido || 0); if (i.recibido < (i.pedido || 0)) faltan += 1; if (i.recibido > (i.pedido || 0)) deMas += 1; }
  }
  return { vendido: Math.round(vendido * 1000) / 1000, pedido, recibido: hayRecibido ? recibido : null, cumplimiento: hayRecibido && pedido > 0 ? Math.round((llego / pedido) * 100) : null, faltan, de_mas: deMas, productos: items.length };
}
function itemPublico(i) {
  const n = (v) => (v == null ? null : Number(v));
  const fc = n(i.factor_compra); const ped = n(i.pedido); const rec = n(i.recibido);
  const dif = rec == null || ped == null ? null : rec - ped;
  return {
    producto_id: Number(i.producto_id), nombre: i.nombre, categoria: i.categoria,
    unidad_stock: i.unidad_stock || 'un.', unidad_compra: i.unidad_compra || null, factor_compra: fc, factor_venta: n(i.factor_venta),
    falta_factor: !fc, vendido: n(i.vendido), sugerido: n(i.sugerido), pedido: ped, recibido: rec, editado: Number(i.editado) === 1,
    equivalencia: ped != null && fc ? ped * fc : null,
    diferencia: dif, estado_dif: dif == null ? null : (dif === 0 ? 'ok' : dif < 0 ? 'faltan' : 'de_mas'),
  };
}
async function itemsDe(pedidoId, tx = db) {
  const rows = await tx.all(
    `SELECT i.*, p.nombre, p.categoria FROM inv_pedido_items i JOIN inv_productos p ON p.id = i.producto_id WHERE i.pedido_id = ? ORDER BY p.nombre_norm`, [pedidoId]);
  return rows.map(itemPublico);
}
async function detalle(user, pedido) {
  const [prov, items, hist, nombres, planillas] = await Promise.all([
    db.get('SELECT id, nombre, contacto, dia_pedido FROM inv_proveedores WHERE id = ?', [pedido.proveedor_id]),
    itemsDe(pedido.id),
    db.all('SELECT h.tipo, h.detalle, h.created_at, u.name AS por FROM inv_pedido_historial h LEFT JOIN users u ON u.id = h.created_by WHERE h.pedido_id = ? ORDER BY h.id DESC', [pedido.id]),
    db.all('SELECT id, name FROM users WHERE id IN (?, ?)', [pedido.enviado_por || 0, pedido.recibido_por || 0]),
    db.all("SELECT id, nombre FROM inv_planillas WHERE sucursal_id = ? AND activa = 1 AND tipo = 'persistente' ORDER BY orden, id", [pedido.sucursal_id]),
  ]);
  const nom = new Map(nombres.map((u) => [Number(u.id), u.name]));
  const deposito = planillas.find((p) => norm(p.nombre) === 'deposito');
  return {
    id: Number(pedido.id), sucursal_id: Number(pedido.sucursal_id), semana: pedido.semana, semana_fin: U.sumarDias(pedido.semana, 6),
    estado: pedido.estado, estado_label: ESTADO[pedido.estado], nota: pedido.nota || '',
    proveedor: { id: Number(prov.id), nombre: prov.nombre, contacto: prov.contacto || '', dia_pedido: prov.dia_pedido || '' },
    enviado_en: pedido.enviado_en || null, enviado_por: nom.get(Number(pedido.enviado_por)) || null,
    recibido_en: pedido.recibido_en || null, recibido_por: nom.get(Number(pedido.recibido_por)) || null,
    tiene_remito: !!pedido.foto_remito,
    planilla_id: pedido.planilla_id ? Number(pedido.planilla_id) : (deposito ? Number(deposito.id) : null),
    planillas: planillas.map((p) => ({ id: Number(p.id), nombre: p.nombre })),
    items, resumen: resumen(items), historial: hist,
    puede: { armar: ARMAR.includes(user.role) },
  };
}

// Suma (o resta) al stock de una planilla persistente, dejando el cambio en su historial.
async function moverStock(tx, planilla, productoId, delta, motivo, userId) {
  if (!delta) return;
  const fila = await tx.get('SELECT cantidad FROM inv_planilla_items WHERE planilla_id = ? AND producto_id = ?', [planilla.id, productoId]);
  const antes = fila ? Number(fila.cantidad) : null;
  const despues = Math.max(0, Math.round(((antes || 0) + delta) * 1000) / 1000);
  if (fila) await tx.run('UPDATE inv_planilla_items SET cantidad = ?, actualizado_por = ?, actualizado_en = ? WHERE planilla_id = ? AND producto_id = ?', [despues, userId, C.nowIso(), planilla.id, productoId]);
  else await tx.run('INSERT INTO inv_planilla_items (planilla_id, producto_id, cantidad, actualizado_por, actualizado_en) VALUES (?, ?, ?, ?, ?)', [planilla.id, productoId, despues, userId, C.nowIso()]);
  // Lo recibido queda asignado a la planilla (si no lo estaba), para que se vea.
  await B.asignar(tx, planilla, productoId, userId);
  await B.registrarCambio(tx, { planilla, productoId, tipo: 'recepcion', antes, despues, motivo, userId });
}

function register(router) {
  // ---------------- Proveedores ----------------
  // Lista de proveedores del complejo (los de "todos los complejos" y los
  // propios) con el pedido de la semana pedida, si existe.
  router.get('/api/inventario/pedidos', ver(async (req, res, user) => {
    const q = req.query || {};
    const suc = await C.exigirSucursal(user, q.sucursal_id);
    const semana = semanaDe(q.semana);
    const [provs, pedidos, productos, pend, mapeo] = await Promise.all([
      db.all('SELECT * FROM inv_proveedores WHERE (sucursal_id IS NULL OR sucursal_id = ?) ORDER BY activo DESC, nombre_norm', [suc.id]),
      db.all('SELECT * FROM inv_pedidos WHERE sucursal_id = ? AND semana = ?', [suc.id, semana]),
      db.all('SELECT proveedor_id, COUNT(*) AS n FROM inv_productos WHERE activo = 1 AND proveedor_id IS NOT NULL GROUP BY proveedor_id'),
      db.all('SELECT id, clave, nombre, codigo, cantidad FROM inv_ventas_pendientes WHERE sucursal_id = ? AND semana = ? ORDER BY nombre', [suc.id, semana]),
      db.get("SELECT mapeo FROM inv_import_mapeos WHERE sucursal_id = ? AND tipo = 'ventas'", [suc.id]),
    ]);
    const nProd = new Map(productos.map((r) => [Number(r.proveedor_id), Number(r.n)]));
    const pedDe = new Map(pedidos.map((p) => [Number(p.proveedor_id), p]));
    const lista = [];
    for (const p of provs) {
      const ped = pedDe.get(Number(p.id));
      if (Number(p.activo) !== 1 && !ped) continue;
      lista.push({
        id: Number(p.id), nombre: p.nombre, contacto: p.contacto || '', dia_pedido: p.dia_pedido || '', activo: Number(p.activo) === 1,
        todos: p.sucursal_id == null, productos: nProd.get(Number(p.id)) || 0,
        pedido: ped ? { id: Number(ped.id), estado: ped.estado, estado_label: ESTADO[ped.estado], resumen: resumen(await itemsDe(ped.id)) } : null,
      });
    }
    let mapa = null; try { mapa = mapeo ? JSON.parse(mapeo.mapeo) : null; } catch { mapa = null; }
    res.json({
      hoy: C.hoy(), semana, semana_fin: U.sumarDias(semana, 6), semana_actual: lunesDe(C.hoy()), dias: DIAS,
      proveedores: lista, pendientes: pend.map((x) => ({ ...x, id: Number(x.id), cantidad: Number(x.cantidad) })), mapeo_ventas: mapa,
      puede: { armar: ARMAR.includes(user.role), global: C.esGlobal(user) },
    });
  }));

  router.post('/api/inventario/proveedores', armar(async (req, res, user) => {
    const b = req.body || {};
    const nombre = C.texto(b.nombre, 80);
    if (!nombre) fail('El nombre del proveedor es obligatorio');
    // "Todos los complejos" solo lo elige quien ve todos; el resto crea para su complejo.
    const suc = b.sucursal_id ? await C.exigirSucursal(user, b.sucursal_id) : null;
    if (!suc && !C.esGlobal(user)) fail('Elegí el complejo del proveedor');
    const dia = C.texto(b.dia_pedido, 12);
    if (dia && !DIAS.includes(dia)) fail('El día habitual de pedido no es válido');
    const igual = await db.get('SELECT id, sucursal_id FROM inv_proveedores WHERE nombre_norm = ? AND (sucursal_id IS NULL OR sucursal_id = ?)', [norm(nombre), suc ? suc.id : 0]);
    if (igual || (!suc && await db.get('SELECT 1 FROM inv_proveedores WHERE nombre_norm = ?', [norm(nombre)]))) fail(`Ya existe el proveedor "${nombre}"`, 409);
    const r = await db.run('INSERT INTO inv_proveedores (nombre, nombre_norm, sucursal_id, dia_pedido, contacto, created_by) VALUES (?, ?, ?, ?, ?, ?)', [nombre, norm(nombre), suc ? suc.id : null, dia, C.texto(b.contacto, 200), user.id]);
    await C.registrar(req, 'inv_proveedor_crear', 'inv_proveedor', Number(r.lastInsertRowid), `${nombre}${suc ? ` (${suc.name})` : ' (todos los complejos)'}`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  router.patch('/api/inventario/proveedores/:id', armar(async (req, res, user) => {
    const p = await exigirProveedor(user, req.params.id);
    if (p.sucursal_id == null && !C.esGlobal(user)) fail('Los proveedores de todos los complejos los edita Dirección o Administración', 403);
    const b = req.body || {};
    const nombre = 'nombre' in b ? (C.texto(b.nombre, 80) || fail('El nombre es obligatorio')) : p.nombre;
    if (norm(nombre) !== p.nombre_norm && await db.get('SELECT 1 FROM inv_proveedores WHERE nombre_norm = ? AND id != ?', [norm(nombre), p.id])) fail(`Ya existe el proveedor "${nombre}"`, 409);
    const dia = 'dia_pedido' in b ? C.texto(b.dia_pedido, 12) : p.dia_pedido;
    if (dia && !DIAS.includes(dia)) fail('El día habitual de pedido no es válido');
    await db.run('UPDATE inv_proveedores SET nombre = ?, nombre_norm = ?, dia_pedido = ?, contacto = ?, activo = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      [nombre, norm(nombre), dia, 'contacto' in b ? C.texto(b.contacto, 200) : p.contacto, 'activo' in b ? (b.activo ? 1 : 0) : p.activo, user.id, C.nowIso(), p.id]);
    await C.registrar(req, 'inv_proveedor_editar', 'inv_proveedor', p.id, nombre);
    res.json({ ok: true });
  }));

  // Productos con su proveedor y sus unidades (ficha de "cuánto trae cada caja").
  router.get('/api/inventario/pedidos/productos', ver(async (req, res) => {
    const rows = await db.all('SELECT id, nombre, categoria, unidad, unidad_stock, unidad_compra, factor_compra, factor_venta, codigo_externo, proveedor_id FROM inv_productos WHERE activo = 1 ORDER BY nombre_norm LIMIT 2000');
    res.json({ items: rows.map((p) => ({ id: Number(p.id), nombre: p.nombre, categoria: p.categoria, unidad_stock: unidadStock(p), unidad_compra: p.unidad_compra || '', factor_compra: p.factor_compra == null ? null : Number(p.factor_compra), factor_venta: p.factor_venta == null ? null : Number(p.factor_venta), codigo_externo: p.codigo_externo || '', proveedor_id: p.proveedor_id == null ? null : Number(p.proveedor_id) })) });
  }));

  router.put('/api/inventario/pedidos/productos/:id', armar(async (req, res, user) => {
    const p = await B.exigirProducto(req.params.id);
    const b = req.body || {};
    let provId = p.proveedor_id;
    if ('proveedor_id' in b) provId = b.proveedor_id ? Number((await exigirProveedor(user, b.proveedor_id)).id) : null;
    const us = 'unidad_stock' in b ? (C.texto(b.unidad_stock, 20) || null) : p.unidad_stock;
    const uc = 'unidad_compra' in b ? (C.texto(b.unidad_compra, 20) || null) : p.unidad_compra;
    const fc = 'factor_compra' in b ? factor(b.factor_compra, 'Unidades por caja') : p.factor_compra;
    const fv = 'factor_venta' in b ? factor(b.factor_venta, 'Rinde para la venta') : p.factor_venta;
    const cod = 'codigo_externo' in b ? C.texto(b.codigo_externo, 60) : p.codigo_externo;
    if ('codigo_externo' in b) await B.exigirCodigoLibre(db, cod, p.id);
    await db.run('UPDATE inv_productos SET proveedor_id = ?, unidad_stock = ?, unidad_compra = ?, factor_compra = ?, factor_venta = ?, codigo_externo = ?, updated_by = ?, updated_at = ? WHERE id = ?', [provId, us, uc, fc, fv, cod, user.id, C.nowIso(), p.id]);
    await C.registrar(req, 'inv_producto_unidades', 'inv_producto', p.id, `${p.nombre}: se pide por ${uc || 'sin dato'}, ${fc == null ? 'sin unidades por caja' : `${fc} por ${uc || 'caja'}`}`);
    res.json({ ok: true });
  }));

  // ---------------- Pedido de la semana ----------------
  // "Nuevo pedido": si ya existe el de ese proveedor y semana, abre ese.
  router.post('/api/inventario/pedidos', armar(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const prov = await exigirProveedor(user, b.proveedor_id, { activo: true });
    if (prov.sucursal_id != null && Number(prov.sucursal_id) !== suc.id) fail('Ese proveedor no es de este complejo');
    const semana = semanaDe(b.semana);
    let pedido = await db.get('SELECT * FROM inv_pedidos WHERE proveedor_id = ? AND sucursal_id = ? AND semana = ?', [prov.id, suc.id, semana]);
    let creado = false;
    if (!pedido) {
      await db.transaction(async (tx) => {
        const r = await tx.run("INSERT INTO inv_pedidos (proveedor_id, sucursal_id, semana, estado, created_by) VALUES (?, ?, ?, 'armado', ?)", [prov.id, suc.id, semana, user.id]);
        pedido = await tx.get('SELECT * FROM inv_pedidos WHERE id = ?', [Number(r.lastInsertRowid)]);
        await sincronizarItems(tx, pedido);
        await anotar(tx, pedido.id, 'alta', 'Pedido abierto', user.id);
      });
      creado = true;
      await C.registrar(req, 'inv_pedido_crear', 'inv_pedido', pedido.id, `${prov.nombre} · ${suc.name} · semana del ${semana}`);
    }
    res.json({ ok: true, creado, pedido: await detalle(user, pedido) });
  }));

  router.get('/api/inventario/pedidos/:id', ver(async (req, res, user) => {
    const pedido = await exigirPedido(user, req.params.id);
    if (pedido.estado === 'armado' && ARMAR.includes(user.role)) await db.transaction((tx) => sincronizarItems(tx, pedido));
    res.json(await detalle(user, pedido));
  }));

  router.get('/api/inventario/pedidos/:id/remito', ver(async (req, res, user) => {
    const pedido = await exigirPedido(user, req.params.id);
    if (!pedido.foto_remito) fail('Este pedido no tiene foto del remito', 404);
    res.json({ foto: pedido.foto_remito });
  }));

  // Guardar borrador: vendido tipeado a mano y cantidad pedida. En un pedido
  // ya enviado o recibido el cambio queda en el historial.
  router.put('/api/inventario/pedidos/:id', armar(async (req, res, user) => {
    const pedido = await exigirPedido(user, req.params.id);
    const b = req.body || {};
    const entrada = Array.isArray(b.items) ? b.items : [];
    const cambios = [];
    await db.transaction(async (tx) => {
      const actuales = new Map((await tx.all('SELECT i.*, p.nombre FROM inv_pedido_items i JOIN inv_productos p ON p.id = i.producto_id WHERE i.pedido_id = ?', [pedido.id])).map((i) => [Number(i.producto_id), i]));
      for (const e of entrada) {
        const it = actuales.get(C.entero(e.producto_id) || 0);
        if (!it) fail('Hay un producto que no está en este pedido');
        let vendido = it.vendido == null ? null : Number(it.vendido); let sug = it.sugerido == null ? null : Number(it.sugerido);
        if ('vendido' in e) {
          const v = e.vendido === null || e.vendido === '' ? null : B.cantidad(e.vendido, `Vendido de ${it.nombre}`);
          if (v !== vendido) {
            if (pedido.estado !== 'armado') fail('Lo vendido solo se cambia mientras el pedido está en armado');
            vendido = v; sug = sugerido(v, it.factor_venta, it.factor_compra);
            const ya = await tx.get('SELECT id FROM inv_ventas WHERE sucursal_id = ? AND producto_id = ? AND semana = ?', [pedido.sucursal_id, it.producto_id, pedido.semana]);
            if (v === null) { if (ya) await tx.run('DELETE FROM inv_ventas WHERE id = ?', [ya.id]); }
            else if (ya) await tx.run("UPDATE inv_ventas SET cantidad = ?, origen = 'manual', updated_at = ? WHERE id = ?", [v, C.nowIso(), ya.id]);
            else await tx.run("INSERT INTO inv_ventas (sucursal_id, producto_id, semana, cantidad, origen, created_by) VALUES (?, ?, ?, ?, 'manual', ?)", [pedido.sucursal_id, it.producto_id, pedido.semana, v, user.id]);
          }
        }
        let ped = it.pedido == null ? null : Number(it.pedido); let editado = Number(it.editado) === 1;
        if ('pedido' in e) {
          const v = enteroNoNeg(e.pedido, `Pedido de ${it.nombre}`);
          if (v === null) { ped = sug; editado = false; } else { if (v !== ped) cambios.push(`${it.nombre}: ${ped == null ? '—' : ped} → ${v}`); ped = v; editado = sug == null ? true : v !== sug; }
        } else if (!editado) ped = sug;
        await tx.run('UPDATE inv_pedido_items SET vendido = ?, sugerido = ?, pedido = ?, editado = ? WHERE id = ?', [vendido, sug, ped, editado ? 1 : 0, it.id]);
      }
      await tx.run('UPDATE inv_pedidos SET nota = ?, updated_by = ?, updated_at = ? WHERE id = ?', ['nota' in b ? C.textoLargo(b.nota, 500) : pedido.nota, user.id, C.nowIso(), pedido.id]);
      if (pedido.estado !== 'armado' && cambios.length) await anotar(tx, pedido.id, 'edicion', `Cambió lo pedido: ${cambios.join('; ')}`.slice(0, 900), user.id);
    });
    if (pedido.estado !== 'armado' && cambios.length) await C.registrar(req, 'inv_pedido_editar', 'inv_pedido', pedido.id, `${cambios.length} producto(s) cambiados después de enviar`);
    res.json({ ok: true, pedido: await detalle(user, await db.get('SELECT * FROM inv_pedidos WHERE id = ?', [pedido.id])) });
  }));

  router.post('/api/inventario/pedidos/:id/enviar', armar(async (req, res, user) => {
    const pedido = await exigirPedido(user, req.params.id);
    if (pedido.estado !== 'armado') fail('Este pedido ya fue enviado');
    const items = await itemsDe(pedido.id);
    if (!items.some((i) => (i.pedido || 0) > 0)) fail('No se puede enviar un pedido vacío: cargá al menos una cantidad');
    await db.transaction(async (tx) => {
      await tx.run("UPDATE inv_pedidos SET estado = 'enviado', enviado_por = ?, enviado_en = ?, updated_by = ?, updated_at = ? WHERE id = ?", [user.id, C.nowIso(), user.id, C.nowIso(), pedido.id]);
      await anotar(tx, pedido.id, 'envio', `Marcado como enviado: ${items.filter((i) => (i.pedido || 0) > 0).length} producto(s)`, user.id);
    });
    await C.registrar(req, 'inv_pedido_enviar', 'inv_pedido', pedido.id, `Semana del ${pedido.semana}`);
    res.json({ ok: true, pedido: await detalle(user, await db.get('SELECT * FROM inv_pedidos WHERE id = ?', [pedido.id])) });
  }));

  // Recepción. Suma al stock de la planilla elegida (Depósito por defecto)
  // la diferencia contra lo ya recibido, convertida a unidad de stock. Si
  // falta mercadería queda "Recibido parcial" y se puede volver a recibir.
  router.post('/api/inventario/pedidos/:id/recibir', armar(async (req, res, user) => {
    const pedido = await exigirPedido(user, req.params.id);
    if (pedido.estado === 'armado') fail('No se puede recibir un pedido que todavía no se envió');
    const b = req.body || {};
    const d0 = await detalle(user, pedido);
    const planillaId = C.entero(b.planilla_id) || d0.planilla_id;
    if (!planillaId) fail('Elegí a qué planilla se suma la mercadería');
    const planilla = await B.exigirPlanilla(user, planillaId);
    if (Number(planilla.sucursal_id) !== Number(pedido.sucursal_id) || planilla.tipo !== 'persistente') fail('La mercadería se suma a una gaveta o sector de este complejo');
    let foto = pedido.foto_remito;
    if (b.foto) { const err = validateImageDataUrl(b.foto, { maxBytes: 3 * 1024 * 1024 }); if (err) fail(err); foto = b.foto; }
    const entrada = new Map((Array.isArray(b.items) ? b.items : []).map((e) => [C.entero(e.producto_id) || 0, e]));
    const movs = []; let estado;
    await db.transaction(async (tx) => {
      const rows = await tx.all('SELECT i.*, p.nombre FROM inv_pedido_items i JOIN inv_productos p ON p.id = i.producto_id WHERE i.pedido_id = ?', [pedido.id]);
      for (const pid of entrada.keys()) if (!rows.some((r) => Number(r.producto_id) === pid)) fail('Hay un producto que no está en este pedido');
      let completo = true;
      for (const it of rows) {
        const e = entrada.get(Number(it.producto_id));
        const antes = it.recibido == null ? null : Number(it.recibido);
        const nuevo = e && 'recibido' in e ? enteroNoNeg(e.recibido, `Recibido de ${it.nombre}`) : antes;
        if ((nuevo || 0) < (Number(it.pedido) || 0)) completo = false;
        if (nuevo === antes) continue;
        const delta = (nuevo || 0) - (antes || 0);
        await tx.run('UPDATE inv_pedido_items SET recibido = ? WHERE id = ?', [nuevo, it.id]);
        if (delta) {
          const fc = Number(it.factor_compra) || 1;
          await moverStock(tx, planilla, Number(it.producto_id), delta * fc, `Recepción de pedido · semana del ${U.fechaCorta(pedido.semana)}`, user.id);
          movs.push(`${it.nombre}: ${delta > 0 ? '+' : ''}${delta}${fc !== 1 ? ` (${delta > 0 ? '+' : ''}${U.fmtNumero(delta * fc)} ${it.unidad_stock || 'u'})` : ''}`);
        }
      }
      if (!movs.length && pedido.estado !== 'enviado' && !b.foto) fail('No hay cambios para guardar en la recepción');
      estado = completo ? 'recibido' : 'parcial';
      await tx.run('UPDATE inv_pedidos SET estado = ?, planilla_id = ?, foto_remito = ?, recibido_por = ?, recibido_en = ?, updated_by = ?, updated_at = ? WHERE id = ?', [estado, planilla.id, foto, user.id, C.nowIso(), user.id, C.nowIso(), pedido.id]);
      const tipo = pedido.estado === 'enviado' ? 'recepcion' : (pedido.estado === 'parcial' ? 'recepcion' : 'correccion');
      await anotar(tx, pedido.id, tipo, `${tipo === 'correccion' ? 'Corrección de la recepción' : (estado === 'recibido' ? 'Recepción completa' : 'Recepción parcial')} en ${planilla.nombre}${movs.length ? `: ${movs.join('; ')}` : ''}`.slice(0, 900), user.id);
    });
    await C.registrar(req, 'inv_pedido_recibir', 'inv_pedido', pedido.id, `${ESTADO[estado]} en ${planilla.nombre}: ${movs.length} producto(s)`);
    res.json({ ok: true, estado, movimientos: movs.length, pedido: await detalle(user, await db.get('SELECT * FROM inv_pedidos WHERE id = ?', [pedido.id])) });
  }));

  // ---------------- Importar ventas del sistema ----------------
  // Filas ya mapeadas: { producto, codigo, cantidad }. Se empareja primero
  // por código externo, después por nombre y después por las asociaciones
  // recordadas del complejo. Lo no reconocido queda pendiente de asociar.
  // Un mismo archivo sirve para todos los proveedores: cada producto va al suyo.
  router.post('/api/inventario/ventas/importar', armar(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const semana = semanaDe(b.semana);
    const entrada = Array.isArray(b.filas) ? b.filas.slice(0, 3000) : [];
    if (!entrada.length) fail('No hay filas para importar');
    const alias = new Map((await db.all('SELECT clave, producto_id FROM inv_ventas_alias WHERE sucursal_id = ?', [suc.id])).map((a) => [a.clave, Number(a.producto_id)]));
    const filas = []; const suma = new Map(); const pend = new Map();
    for (let i = 0; i < entrada.length; i += 1) {
      const e = entrada[i] || {};
      const nombre = C.texto(e.producto, 120) || ''; const codigo = C.texto(e.codigo, 60);
      const f = { n: i + 1, producto: nombre || codigo || '', estado: 'actualiza', detalle: '' };
      if (!nombre && !codigo) { f.estado = 'error'; f.detalle = 'Falta el producto o el código'; filas.push(f); continue; }
      const n = typeof e.cantidad === 'number' ? e.cantidad : U.parseNumeroAR(String(e.cantidad ?? '').trim());
      if (n === null || n < 0) { f.estado = 'error'; f.detalle = `La cantidad "${e.cantidad ?? ''}" no es un número`; filas.push(f); continue; }
      const cant = Math.round(n * 1000) / 1000;
      let p = codigo ? await db.get('SELECT id, nombre FROM inv_productos WHERE codigo_externo = ? AND activo = 1', [codigo]) : null;
      if (!p && nombre) p = await db.get('SELECT id, nombre FROM inv_productos WHERE nombre_norm = ? AND activo = 1', [norm(nombre)]);
      const claves = [codigo ? `c:${norm(codigo)}` : null, nombre ? `n:${norm(nombre)}` : null].filter(Boolean);
      if (!p) { const k = claves.find((c) => alias.has(c)); if (k) p = await db.get('SELECT id, nombre FROM inv_productos WHERE id = ? AND activo = 1', [alias.get(k)]); }
      if (p) {
        suma.set(Number(p.id), (suma.get(Number(p.id)) || 0) + cant);
        f.producto = p.nombre; f.detalle = `Vendido: ${U.fmtNumero(cant)}`;
      } else {
        const k = claves[0]; const prev = pend.get(k);
        pend.set(k, { clave: k, nombre: nombre || codigo, codigo, cantidad: (prev ? prev.cantidad : 0) + cant });
        f.estado = 'nueva'; f.detalle = `Vendido: ${U.fmtNumero(cant)} · sin reconocer: después elegís a qué producto asociarlo`;
      }
      filas.push(f);
    }
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    const res0 = { nuevas: cuenta('nueva'), actualizan: cuenta('actualiza'), errores: cuenta('error') };
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas, resumen: res0, semana }); return; }
    if (!(res0.nuevas + res0.actualizan)) fail('No hay ninguna fila válida para importar');
    await db.transaction(async (tx) => {
      for (const [pid, cant] of suma) {
        const ya = await tx.get('SELECT id FROM inv_ventas WHERE sucursal_id = ? AND producto_id = ? AND semana = ?', [suc.id, pid, semana]);
        if (ya) await tx.run("UPDATE inv_ventas SET cantidad = ?, origen = 'excel', updated_at = ? WHERE id = ?", [cant, C.nowIso(), ya.id]);
        else await tx.run("INSERT INTO inv_ventas (sucursal_id, producto_id, semana, cantidad, origen, created_by) VALUES (?, ?, ?, ?, 'excel', ?)", [suc.id, pid, semana, cant, user.id]);
      }
      for (const p of pend.values()) {
        const ya = await tx.get('SELECT id FROM inv_ventas_pendientes WHERE sucursal_id = ? AND semana = ? AND clave = ?', [suc.id, semana, p.clave]);
        if (ya) await tx.run('UPDATE inv_ventas_pendientes SET cantidad = ?, nombre = ?, codigo = ? WHERE id = ?', [p.cantidad, p.nombre, p.codigo, ya.id]);
        else await tx.run('INSERT INTO inv_ventas_pendientes (sucursal_id, semana, clave, nombre, codigo, cantidad, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [suc.id, semana, p.clave, p.nombre, p.codigo, p.cantidad, user.id]);
      }
      // El mapeo de columnas se recuerda por complejo (por nombre de encabezado).
      if (b.mapeo && typeof b.mapeo === 'object') {
        const limpio = {}; for (const k of ['producto', 'codigo', 'cantidad']) if (b.mapeo[k]) limpio[k] = String(b.mapeo[k]).slice(0, 80);
        const ya = await tx.get("SELECT id FROM inv_import_mapeos WHERE sucursal_id = ? AND tipo = 'ventas'", [suc.id]);
        if (ya) await tx.run('UPDATE inv_import_mapeos SET mapeo = ?, updated_by = ?, updated_at = ? WHERE id = ?', [JSON.stringify(limpio), user.id, C.nowIso(), ya.id]);
        else await tx.run("INSERT INTO inv_import_mapeos (sucursal_id, tipo, mapeo, updated_by, updated_at) VALUES (?, 'ventas', ?, ?, ?)", [suc.id, JSON.stringify(limpio), user.id, C.nowIso()]);
      }
      // Los pedidos en armado de esa semana toman lo vendido y recalculan el sugerido.
      for (const ped of await tx.all("SELECT * FROM inv_pedidos WHERE sucursal_id = ? AND semana = ? AND estado = 'armado'", [suc.id, semana])) await sincronizarItems(tx, ped);
    });
    await C.registrar(req, 'inv_ventas_importar', 'inv_venta', null, `${suc.name} · semana del ${semana}: ${suma.size} producto(s), ${pend.size} sin reconocer`);
    res.json({ ok: true, filas, resumen: res0, semana, reconocidos: suma.size, pendientes: pend.size });
  }));

  // Resolver lo no reconocido: asociar a un producto existente, crear uno
  // nuevo o descartarlo. La asociación se recuerda para la próxima vez.
  router.post('/api/inventario/ventas/asociar', armar(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) fail('No hay nada para asociar');
    let asociados = 0; let creados = 0; let descartados = 0;
    await db.transaction(async (tx) => {
      const semanas = new Set();
      for (const e of items) {
        const pend = await tx.get('SELECT * FROM inv_ventas_pendientes WHERE id = ? AND sucursal_id = ?', [C.entero(e.id) || 0, suc.id]);
        if (!pend) fail('Ese producto pendiente ya no existe');
        if (e.descartar) { await tx.run('DELETE FROM inv_ventas_pendientes WHERE id = ?', [pend.id]); descartados += 1; continue; }
        let pid;
        if (e.crear) {
          const nombre = C.texto(e.crear.nombre, 120) || pend.nombre;
          if (await B.buscarProducto(tx, nombre, null)) fail(`Ya existe el producto "${nombre}": asocialo en vez de crearlo`, 409);
          await B.exigirCodigoLibre(tx, pend.codigo || null);
          const prov = e.crear.proveedor_id ? await exigirProveedor(user, e.crear.proveedor_id) : null;
          pid = await B.crearProducto(tx, { nombre, categoria: B.categoria(e.crear.categoria), unidad: 'un.', codigo_externo: pend.codigo || null }, user.id);
          if (prov) await tx.run('UPDATE inv_productos SET proveedor_id = ? WHERE id = ?', [prov.id, pid]);
          creados += 1;
        } else {
          pid = Number((await B.exigirProducto(e.producto_id)).id); asociados += 1;
        }
        const yaAlias = await tx.get('SELECT id FROM inv_ventas_alias WHERE sucursal_id = ? AND clave = ?', [suc.id, pend.clave]);
        if (yaAlias) await tx.run('UPDATE inv_ventas_alias SET producto_id = ? WHERE id = ?', [pid, yaAlias.id]);
        else await tx.run('INSERT INTO inv_ventas_alias (sucursal_id, clave, producto_id, created_by) VALUES (?, ?, ?, ?)', [suc.id, pend.clave, pid, user.id]);
        const ya = await tx.get('SELECT id, cantidad FROM inv_ventas WHERE sucursal_id = ? AND producto_id = ? AND semana = ?', [suc.id, pid, pend.semana]);
        if (ya) await tx.run('UPDATE inv_ventas SET cantidad = ?, updated_at = ? WHERE id = ?', [Number(ya.cantidad) + Number(pend.cantidad), C.nowIso(), ya.id]);
        else await tx.run("INSERT INTO inv_ventas (sucursal_id, producto_id, semana, cantidad, origen, created_by) VALUES (?, ?, ?, ?, 'excel', ?)", [suc.id, pid, pend.semana, Number(pend.cantidad), user.id]);
        await tx.run('DELETE FROM inv_ventas_pendientes WHERE id = ?', [pend.id]);
        semanas.add(pend.semana);
      }
      for (const s of semanas) for (const ped of await tx.all("SELECT * FROM inv_pedidos WHERE sucursal_id = ? AND semana = ? AND estado = 'armado'", [suc.id, s])) await sincronizarItems(tx, ped);
    });
    await C.registrar(req, 'inv_ventas_asociar', 'inv_venta', null, `${suc.name}: ${asociados} asociados, ${creados} creados, ${descartados} descartados`);
    res.json({ ok: true, asociados, creados, descartados });
  }));
}

module.exports = { register, lunesDe, sugerido, resumen, itemsDe, ESTADO };
