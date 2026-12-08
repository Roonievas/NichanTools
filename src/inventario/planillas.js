// ---------------------------------------------------------------------
// Módulo Inventario: planillas (diarias y persistentes), productos,
// importación y stock general.
// ---------------------------------------------------------------------
const B = require('./base');
const { C, db, U, fail, ruta, norm } = B;

// Cantidades vigentes de cada planilla de un complejo:
//  - persistente: lo guardado en inv_planilla_items;
//  - diaria (Candy): el último conteo guardado.
// Devuelve { planillas, items: Map(planilla_id -> Map(producto_id -> cantidad)), conteos }.
async function cantidadesVigentes(sucursalIds) {
  if (!sucursalIds.length) return { planillas: [], items: new Map(), conteos: new Map(), ingresos: new Map() };
  const m = C.marcas(sucursalIds.length);
  const planillas = await db.all(`SELECT * FROM inv_planillas WHERE activa = 1 AND sucursal_id IN (${m}) ORDER BY orden, id`, sucursalIds);
  const items = new Map(planillas.map((p) => [Number(p.id), new Map()]));
  const pers = planillas.filter((p) => p.tipo === 'persistente').map((p) => Number(p.id));
  if (pers.length) {
    const rows = await db.all(`SELECT planilla_id, producto_id, cantidad FROM inv_planilla_items WHERE planilla_id IN (${C.marcas(pers.length)})`, pers);
    for (const r of rows) items.get(Number(r.planilla_id)).set(Number(r.producto_id), Number(r.cantidad));
  }
  const conteos = new Map();
  const diarias = planillas.filter((p) => p.tipo === 'diaria').map((p) => Number(p.id));
  if (diarias.length) {
    const ult = await db.all(
      `SELECT c.id, c.planilla_id, c.fecha, c.guardado_en, u.name AS por FROM inv_conteos c LEFT JOIN users u ON u.id = COALESCE(c.corregido_por, c.guardado_por)
       WHERE c.planilla_id IN (${C.marcas(diarias.length)}) AND c.fecha = (SELECT MAX(c2.fecha) FROM inv_conteos c2 WHERE c2.planilla_id = c.planilla_id)`, diarias);
    for (const c of ult) conteos.set(Number(c.planilla_id), c);
    if (ult.length) {
      const rows = await db.all(`SELECT ci.conteo_id, ci.producto_id, ci.cantidad FROM inv_conteo_items ci WHERE ci.conteo_id IN (${C.marcas(ult.length)})`, ult.map((c) => c.id));
      const porConteo = new Map(ult.map((c) => [Number(c.id), Number(c.planilla_id)]));
      for (const r of rows) items.get(porConteo.get(Number(r.conteo_id))).set(Number(r.producto_id), Number(r.cantidad));
    }
  }
  // Transferencias hacia Candy desde el último conteo guardado: suman al
  // stock en el momento (el conteo no se toca).
  const ingresos = new Map();
  if (diarias.length) {
    const rows = await db.all(`SELECT planilla_id, producto_id, cantidad FROM inv_planilla_ingresos WHERE planilla_id IN (${C.marcas(diarias.length)})`, diarias);
    for (const r of rows) {
      const pl = Number(r.planilla_id); const pid = Number(r.producto_id); const c = Number(r.cantidad);
      if (!c) continue;
      if (!ingresos.has(pl)) ingresos.set(pl, new Map());
      ingresos.get(pl).set(pid, c);
      items.get(pl).set(pid, Math.round(((items.get(pl).get(pid) || 0) + c) * 1000) / 1000);
    }
  }
  return { planillas, items, conteos, ingresos };
}

async function productosDePlanilla(planillaId) {
  return db.all(
    `SELECT p.id, p.nombre, p.categoria, p.unidad, p.minimo, p.factor_compra, p.unidad_compra, p.codigo_externo, COALESCE(pi.cantidad, 0) AS cantidad, pi.actualizado_en
     FROM inv_planilla_productos pp JOIN inv_productos p ON p.id = pp.producto_id
     LEFT JOIN inv_planilla_items pi ON pi.planilla_id = pp.planilla_id AND pi.producto_id = pp.producto_id
     WHERE pp.planilla_id = ? AND p.activo = 1 ORDER BY pp.orden, p.categoria, p.nombre_norm`, [planillaId]);
}

// Productos que vienen en caja: en las planillas se pueden cargar como
// "cajas + sueltas" (3 cajas + 5 = 3 x 12 + 5 = 41). El stock va siempre en unidades.
const caja = (x) => (x.factor_compra != null && Number(x.factor_compra) > 1 ? { n: Number(x.factor_compra), u: x.unidad_compra || 'caja' } : null);

function register(router) {
  // ---------------- Datos generales ----------------
  router.get('/api/inventario/meta', ruta(async (req, res, user) => {
    const propias = await C.sucursalesPermitidas(user);
    const ids = propias.map((s) => Number(s.id));
    const planillas = ids.length ? await db.all(`SELECT id, sucursal_id, nombre, tipo, clase, orden, activa FROM inv_planillas WHERE sucursal_id IN (${C.marcas(ids.length)}) ORDER BY orden, id`, ids) : [];
    const cats = (await db.all('SELECT DISTINCT categoria FROM inv_productos WHERE activo = 1')).map((r) => r.categoria);
    res.json({
      hoy: C.hoy(),
      complejos: propias.map((s) => ({ id: Number(s.id), name: s.name, planillas: planillas.filter((p) => Number(p.sucursal_id) === Number(s.id)).map((p) => ({ id: Number(p.id), nombre: p.nombre, tipo: p.tipo, clase: p.clase, activa: Number(p.activa) === 1 })) })),
      categorias: [...new Set([...B.CATEGORIAS, ...cats])], unidades: B.UNIDADES, motivos: B.MOTIVOS,
      puede: { global: C.esGlobal(user), gestionar: B.roles.INV_MANAGE_ROLES.includes(user.role), catalogo: B.roles.INV_MANAGE_ROLES.includes(user.role), anular_transferencia: B.roles.INV_MANAGE_ROLES.includes(user.role) },
    });
  }));

  // ---------------- Planillas ----------------
  router.post('/api/inventario/planillas', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const todas = await db.all('SELECT * FROM inv_planillas WHERE sucursal_id = ?', [suc.id]);
    const orden = todas.reduce((mx, p) => Math.max(mx, Number(p.orden)), 0) + 1;
    if (b.clase === 'gaveta') {
      // Hasta 4 gavetas activas por complejo. Si hay una desactivada, se reactiva.
      const gav = todas.filter((p) => p.clase === 'gaveta');
      if (gav.filter((p) => Number(p.activa) === 1).length >= 4) fail(`${suc.name} ya tiene 4 gavetas`, 409);
      const inactiva = gav.filter((p) => Number(p.activa) === 0).sort((x, y) => x.nombre.localeCompare(y.nombre))[0];
      if (inactiva) {
        await db.run('UPDATE inv_planillas SET activa = 1, updated_by = ?, updated_at = ? WHERE id = ?', [user.id, C.nowIso(), inactiva.id]);
        await C.registrar(req, 'inv_planilla_reactivar', 'inv_planilla', inactiva.id, `${suc.name}: ${inactiva.nombre}`);
        res.json({ ok: true, id: Number(inactiva.id), nombre: inactiva.nombre, reactivada: true }); return;
      }
      let n = 1; while (gav.some((p) => norm(p.nombre) === norm(`Gaveta ${n}`))) n += 1;
      const r = await db.run("INSERT INTO inv_planillas (sucursal_id, nombre, tipo, clase, orden, created_by) VALUES (?, ?, 'persistente', 'gaveta', ?, ?)", [suc.id, `Gaveta ${n}`, orden, user.id]);
      await C.registrar(req, 'inv_planilla_crear', 'inv_planilla', r.lastInsertRowid, `${suc.name}: Gaveta ${n}`);
      res.json({ ok: true, id: Number(r.lastInsertRowid), nombre: `Gaveta ${n}` }); return;
    }
    const nombre = C.texto(b.nombre, 40);
    if (!nombre) fail('El nombre del sector es obligatorio');
    if (todas.some((p) => norm(p.nombre) === norm(nombre))) fail(`${suc.name} ya tiene una planilla "${nombre}"`, 409);
    const tipo = b.tipo === 'diaria' ? 'diaria' : 'persistente';
    const r = await db.run('INSERT INTO inv_planillas (sucursal_id, nombre, tipo, clase, orden, created_by) VALUES (?, ?, ?, ?, ?, ?)', [suc.id, nombre, tipo, /^candy/i.test(nombre) ? 'candy' : 'sector', orden, user.id]);
    await C.registrar(req, 'inv_planilla_crear', 'inv_planilla', r.lastInsertRowid, `${suc.name}: ${nombre} (${tipo})`);
    res.json({ ok: true, id: Number(r.lastInsertRowid), nombre });
  }));

  router.patch('/api/inventario/planillas/:id', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    const b = req.body || {};
    const nombre = 'nombre' in b ? (C.texto(b.nombre, 40) || fail('El nombre es obligatorio')) : p.nombre;
    const activa = 'activa' in b ? (b.activa ? 1 : 0) : Number(p.activa);
    if (nombre !== p.nombre) {
      const otra = await db.all('SELECT nombre FROM inv_planillas WHERE sucursal_id = ? AND id != ?', [p.sucursal_id, p.id]);
      if (otra.some((x) => norm(x.nombre) === norm(nombre))) fail(`Ya hay otra planilla "${nombre}" en este complejo`, 409);
    }
    if (activa && !Number(p.activa) && p.clase === 'gaveta') {
      const n = await db.get("SELECT COUNT(*) AS n FROM inv_planillas WHERE sucursal_id = ? AND clase = 'gaveta' AND activa = 1", [p.sucursal_id]);
      if (Number(n.n) >= 4) fail('Ya hay 4 gavetas activas en este complejo', 409);
    }
    await db.run('UPDATE inv_planillas SET nombre = ?, activa = ?, updated_by = ?, updated_at = ? WHERE id = ?', [nombre, activa, user.id, C.nowIso(), p.id]);
    await C.registrar(req, 'inv_planilla_editar', 'inv_planilla', p.id, `${nombre}${activa ? '' : ' (desactivada: sus datos se conservan)'}`);
    res.json({ ok: true });
  }));

  // Una planilla. Diaria: el conteo de la fecha pedida (hoy por defecto) y,
  // como pista, el conteo anterior. Persistente: valores actuales e historial.
  router.get('/api/inventario/planillas/:id', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    const hoy = C.hoy();
    const productos = await productosDePlanilla(p.id);
    const base = { id: Number(p.id), sucursal_id: Number(p.sucursal_id), nombre: p.nombre, tipo: p.tipo, clase: p.clase, activa: Number(p.activa) === 1 };
    if (p.tipo === 'diaria') {
      const fecha = (req.query || {}).fecha ? C.fecha(req.query.fecha, 'Fecha', { futuro: false }) : hoy;
      const [conteo, anterior] = await Promise.all([
        db.get(`SELECT c.*, ug.name AS guardo, uc.name AS corrigio FROM inv_conteos c LEFT JOIN users ug ON ug.id = c.guardado_por LEFT JOIN users uc ON uc.id = c.corregido_por WHERE c.planilla_id = ? AND c.fecha = ?`, [p.id, fecha]),
        db.get('SELECT id, fecha FROM inv_conteos WHERE planilla_id = ? AND fecha < ? ORDER BY fecha DESC LIMIT 1', [p.id, fecha]),
      ]);
      const cant = new Map(); const prev = new Map();
      // Ingresó: en un conteo guardado, lo que quedó en su foto; en el de hoy
      // sin guardar, lo transferido desde el último conteo. Con el conteo de
      // hoy ya guardado, lo que entra después cuenta para el próximo.
      const foto = new Map(); const pend = new Map();
      if (conteo) for (const r of await db.all('SELECT producto_id, cantidad, ingreso FROM inv_conteo_items WHERE conteo_id = ?', [conteo.id])) { cant.set(Number(r.producto_id), Number(r.cantidad)); foto.set(Number(r.producto_id), r.ingreso == null ? null : Number(r.ingreso)); }
      if (fecha === hoy) for (const r of await db.all('SELECT producto_id, cantidad FROM inv_planilla_ingresos WHERE planilla_id = ?', [p.id])) pend.set(Number(r.producto_id), Number(r.cantidad));
      if (anterior) for (const r of await db.all('SELECT producto_id, cantidad FROM inv_conteo_items WHERE conteo_id = ?', [anterior.id])) prev.set(Number(r.producto_id), Number(r.cantidad));
      // Una planilla vieja muestra los productos que tenía ese día, aunque después se hayan quitado.
      let lista = productos;
      if (conteo && fecha !== hoy) {
        const idsConteo = [...cant.keys()];
        const faltan = idsConteo.filter((id) => !productos.some((x) => Number(x.id) === id));
        if (faltan.length) lista = [...productos, ...(await db.all(`SELECT id, nombre, categoria, unidad FROM inv_productos WHERE id IN (${C.marcas(faltan.length)})`, faltan))];
        lista = lista.filter((x) => cant.has(Number(x.id)));
      }
      const fechas = await db.all('SELECT fecha FROM inv_conteos WHERE planilla_id = ? ORDER BY fecha DESC LIMIT 60', [p.id]);
      res.json({
        planilla: base, fecha, hoy, editable: fecha === hoy,
        conteo: conteo ? { fecha: conteo.fecha, guardado_por: conteo.guardo, guardado_en: conteo.guardado_en, corregido_por: conteo.corrigio, corregido_en: conteo.corregido_en } : null,
        anterior: anterior ? { fecha: anterior.fecha, es_ayer: anterior.fecha === U.sumarDias(fecha, -1) } : null,
        items: lista.map((x) => {
          const id = Number(x.id);
          const cantidad = cant.has(id) ? cant.get(id) : null; const ant = prev.has(id) ? prev.get(id) : null;
          const ingreso = conteo ? (foto.has(id) ? foto.get(id) : null) : (fecha === hoy ? (pend.get(id) || 0) : null);
          // Salida (lo que se usó o vendió): conteo anterior + ingresó - conteo actual.
          const salida = conteo && cantidad !== null && ant !== null && ingreso !== null ? Math.round((ant + ingreso - cantidad) * 1000) / 1000 : null;
          return { producto_id: id, nombre: x.nombre, codigo: x.codigo_externo || null, categoria: x.categoria, unidad: x.unidad, caja: caja(x), cantidad, anterior: ant, ingreso, salida, ingreso_proximo: conteo && fecha === hoy ? (pend.get(id) || 0) : 0 };
        }),
        fechas: fechas.map((f) => f.fecha),
        // Transferencias recientes de esta planilla (entradas y devoluciones).
        movimientos: fecha === hoy ? (await db.all(`SELECT c.id, c.tipo, c.antes, c.despues, c.motivo, c.fecha, c.created_at, pr.nombre AS producto, u.name AS por FROM inv_cambios c LEFT JOIN inv_productos pr ON pr.id = c.producto_id LEFT JOIN users u ON u.id = c.created_by WHERE c.planilla_id = ? AND c.tipo = 'transferencia' ORDER BY c.id DESC LIMIT 12`, [p.id])).map((c) => ({ ...c, antes: c.antes == null ? null : Number(c.antes), despues: c.despues == null ? null : Number(c.despues) })) : [],
      });
      return;
    }
    const [cambios, ultimo] = await Promise.all([
      db.all(`SELECT c.id, c.tipo, c.antes, c.despues, c.motivo, c.fecha, c.created_at, pr.nombre AS producto, u.name AS por FROM inv_cambios c LEFT JOIN inv_productos pr ON pr.id = c.producto_id LEFT JOIN users u ON u.id = c.created_by WHERE c.planilla_id = ? ORDER BY c.id DESC LIMIT 40`, [p.id]),
      db.get('SELECT c.created_at, u.name AS por FROM inv_cambios c LEFT JOIN users u ON u.id = c.created_by WHERE c.planilla_id = ? ORDER BY c.id DESC LIMIT 1', [p.id]),
    ]);
    res.json({
      planilla: base, hoy, editable: true, ultima_edicion: ultimo || null,
      items: productos.map((x) => ({ producto_id: Number(x.id), nombre: x.nombre, codigo: x.codigo_externo || null, categoria: x.categoria, unidad: x.unidad, caja: caja(x), cantidad: Number(x.cantidad) })),
      cambios: cambios.map((c) => ({ ...c, antes: c.antes == null ? null : Number(c.antes), despues: c.despues == null ? null : Number(c.despues) })),
    });
  }));

  // Guardar el conteo de hoy de una planilla diaria. La primera vez queda
  // como foto del día; si ya estaba guardado, se corrige y queda en el historial.
  router.put('/api/inventario/planillas/:id/conteo', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    if (p.tipo !== 'diaria') fail('Esta planilla no es diaria: se edita y se guarda con "Guardar cambios"');
    if (!Number(p.activa)) fail('Esta planilla está desactivada');
    const b = req.body || {};
    const hoy = C.hoy();
    if (b.fecha && String(b.fecha).slice(0, 10) !== hoy) fail('Solo se puede guardar o corregir el conteo de hoy. Las planillas de otros días son de solo lectura.');
    const productos = await productosDePlanilla(p.id);
    if (!productos.length) fail('La planilla no tiene productos. Elegí sus productos en "Productos de esta planilla" antes de contar.');
    const validos = new Set(productos.map((x) => Number(x.id)));
    const nuevas = new Map();
    for (const it of Array.isArray(b.items) ? b.items : []) {
      const pid = C.entero(it.producto_id);
      if (!validos.has(pid)) fail('Hay un producto que no pertenece a esta planilla');
      const prod = productos.find((x) => Number(x.id) === pid);
      nuevas.set(pid, B.cantidad(it.cantidad, prod.nombre, { vacioEsCero: true }));
    }
    let corregido = false; let cambios = 0;
    await db.transaction(async (tx) => {
      const ya = await tx.get('SELECT id FROM inv_conteos WHERE planilla_id = ? AND fecha = ?', [p.id, hoy]);
      if (!ya) {
        const r = await tx.run('INSERT INTO inv_conteos (planilla_id, sucursal_id, fecha, guardado_por, guardado_en) VALUES (?, ?, ?, ?, ?)', [p.id, p.sucursal_id, hoy, user.id, C.nowIso()]);
        // La foto del día guarda el conteo y lo que ingresó desde el conteo
        // anterior; el "Ingresó" de la planilla vuelve a 0 para el próximo período.
        const ingreso = new Map((await tx.all('SELECT producto_id, cantidad FROM inv_planilla_ingresos WHERE planilla_id = ?', [p.id])).map((x) => [Number(x.producto_id), Number(x.cantidad)]));
        for (const x of productos) await tx.run('INSERT INTO inv_conteo_items (conteo_id, producto_id, cantidad, ingreso) VALUES (?, ?, ?, ?)', [r.lastInsertRowid, x.id, nuevas.get(Number(x.id)) || 0, ingreso.get(Number(x.id)) || 0]);
        await tx.run('DELETE FROM inv_planilla_ingresos WHERE planilla_id = ?', [p.id]);
        return;
      }
      corregido = true;
      const viejas = new Map((await tx.all('SELECT producto_id, cantidad FROM inv_conteo_items WHERE conteo_id = ?', [ya.id])).map((r) => [Number(r.producto_id), Number(r.cantidad)]));
      for (const x of productos) {
        const pid = Number(x.id); const nueva = nuevas.has(pid) ? nuevas.get(pid) : (viejas.get(pid) || 0);
        if (!viejas.has(pid)) { await tx.run('INSERT INTO inv_conteo_items (conteo_id, producto_id, cantidad, ingreso) VALUES (?, ?, ?, 0)', [ya.id, pid, nueva]); if (nueva) { cambios += 1; await B.registrarCambio(tx, { planilla: p, productoId: pid, tipo: 'correccion', antes: 0, despues: nueva, motivo: 'Corrección del conteo del día', userId: user.id }); } continue; }
        if (viejas.get(pid) === nueva) continue;
        cambios += 1;
        await tx.run('UPDATE inv_conteo_items SET cantidad = ? WHERE conteo_id = ? AND producto_id = ?', [nueva, ya.id, pid]);
        await B.registrarCambio(tx, { planilla: p, productoId: pid, tipo: 'correccion', antes: viejas.get(pid), despues: nueva, motivo: 'Corrección del conteo del día', userId: user.id });
      }
      if (cambios) await tx.run('UPDATE inv_conteos SET corregido_por = ?, corregido_en = ? WHERE id = ?', [user.id, C.nowIso(), ya.id]);
    });
    await C.registrar(req, corregido ? 'inv_conteo_corregir' : 'inv_conteo_guardar', 'inv_planilla', p.id, `${p.nombre} ${hoy}${corregido ? `: ${cambios} cambio(s)` : ''}`);
    res.json({ ok: true, fecha: hoy, corregido, cambios });
  }));

  // Guardar cambios de una planilla persistente: se registra cada producto
  // que cambió (antes -> después), con su motivo si se escribió.
  router.put('/api/inventario/planillas/:id/items', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    if (p.tipo !== 'persistente') fail('Esta planilla es diaria: se guarda con "Guardar conteo de hoy"');
    const productos = await productosDePlanilla(p.id);
    const actual = new Map(productos.map((x) => [Number(x.id), x]));
    const lista = Array.isArray((req.body || {}).cambios) ? req.body.cambios : [];
    const aplicar = [];
    for (const it of lista) {
      const pid = C.entero(it.producto_id);
      const prod = actual.get(pid);
      if (!prod) fail('Hay un producto que no pertenece a esta planilla');
      const nueva = B.cantidad(it.cantidad, prod.nombre);
      if (nueva !== Number(prod.cantidad)) aplicar.push({ pid, antes: Number(prod.cantidad), despues: nueva, motivo: C.texto(it.motivo, 160) });
    }
    if (!aplicar.length) { res.json({ ok: true, cambios: 0 }); return; }
    await db.transaction(async (tx) => {
      for (const a of aplicar) {
        await tx.run('UPDATE inv_planilla_items SET cantidad = ?, actualizado_por = ?, actualizado_en = ? WHERE planilla_id = ? AND producto_id = ?', [a.despues, user.id, C.nowIso(), p.id, a.pid]);
        await B.registrarCambio(tx, { planilla: p, productoId: a.pid, tipo: 'edicion', antes: a.antes, despues: a.despues, motivo: a.motivo, userId: user.id });
      }
    });
    await C.registrar(req, 'inv_planilla_guardar', 'inv_planilla', p.id, `${p.nombre}: ${aplicar.length} producto(s) cambiaron`);
    res.json({ ok: true, cambios: aplicar.length });
  }));

  // Deshacer el último cambio de una planilla persistente (lo puede hacer
  // quien lo hizo, el mismo día). Queda registrado como otro cambio.
  router.post('/api/inventario/planillas/:id/deshacer', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    const ult = await db.get("SELECT * FROM inv_cambios WHERE planilla_id = ? AND tipo = 'edicion' ORDER BY id DESC LIMIT 1", [p.id]);
    const ultimoDeTodos = await db.get('SELECT id FROM inv_cambios WHERE planilla_id = ? ORDER BY id DESC LIMIT 1', [p.id]);
    if (!ult || Number(ult.id) !== Number(ultimoDeTodos.id) || Number(ult.created_by) !== Number(user.id) || ult.fecha !== C.hoy()) fail('No hay un cambio tuyo de hoy para deshacer', 409);
    const item = await db.get('SELECT cantidad FROM inv_planilla_items WHERE planilla_id = ? AND producto_id = ?', [p.id, ult.producto_id]);
    if (!item || Number(item.cantidad) !== Number(ult.despues)) fail('Ese producto ya cambió después: no se puede deshacer', 409);
    await db.transaction(async (tx) => {
      await tx.run('UPDATE inv_planilla_items SET cantidad = ?, actualizado_por = ?, actualizado_en = ? WHERE planilla_id = ? AND producto_id = ?', [ult.antes, user.id, C.nowIso(), p.id, ult.producto_id]);
      await B.registrarCambio(tx, { planilla: p, productoId: ult.producto_id, tipo: 'deshacer', antes: Number(ult.despues), despues: Number(ult.antes), motivo: 'Se deshizo el último cambio', userId: user.id });
    });
    await C.registrar(req, 'inv_planilla_deshacer', 'inv_planilla', p.id, p.nombre);
    res.json({ ok: true });
  }));

  router.delete('/api/inventario/planillas/:id/productos/:pid', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    const prod = await B.exigirProducto(req.params.pid);
    const item = await db.get('SELECT cantidad FROM inv_planilla_items WHERE planilla_id = ? AND producto_id = ?', [p.id, prod.id]);
    if (!item) fail('Ese producto no está en la planilla', 404);
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM inv_planilla_items WHERE planilla_id = ? AND producto_id = ?', [p.id, prod.id]);
      await tx.run('DELETE FROM inv_planilla_productos WHERE planilla_id = ? AND producto_id = ?', [p.id, prod.id]);
      await tx.run('DELETE FROM inv_planilla_ingresos WHERE planilla_id = ? AND producto_id = ?', [p.id, prod.id]);
      await B.registrarCambio(tx, { planilla: p, productoId: prod.id, tipo: 'baja', antes: Number(item.cantidad), despues: null, motivo: 'Se quitó de la planilla', userId: user.id });
    });
    await C.registrar(req, 'inv_planilla_quitar_producto', 'inv_planilla', p.id, `${p.nombre}: ${prod.nombre}`);
    res.json({ ok: true });
  }));

  // ---------------- Productos ----------------
  router.get('/api/inventario/productos', ruta(async (req, res) => {
    const palabras = U.palabrasBusqueda((req.query || {}).q || '').slice(0, 6);
    const where = ['activo = 1']; const params = [];
    for (const w of palabras) { where.push("(nombre_norm LIKE ? OR LOWER(COALESCE(codigo_externo, '')) LIKE ?)"); params.push(`%${w}%`, `%${w}%`); }
    const rows = await db.all(`SELECT id, nombre, categoria, unidad, codigo_externo, minimo FROM inv_productos WHERE ${where.join(' AND ')} ORDER BY nombre_norm LIMIT 300`, params);
    res.json({ items: rows.map((r) => ({ ...r, id: Number(r.id), minimo: r.minimo == null ? null : Number(r.minimo) })) });
  }));

  // Los productos entran solo importando el catálogo (para
  // trabajar siempre con sus códigos): ya no se crean a mano. Qué productos
  // lleva cada planilla se elige en "Productos de esta planilla"
  // (src/inventario/catalogo.js).
  router.post('/api/inventario/productos', ruta(async () => {
    fail('Los productos se cargan importando el catálogo. Para sumar uno a una planilla, usá "Productos de esta planilla".', 410);
  }));

  router.patch('/api/inventario/productos/:id', ruta(async (req, res, user) => {
    const p = await B.exigirProducto(req.params.id);
    const b = req.body || {};
    const nombre = 'nombre' in b ? (C.texto(b.nombre, 120) || fail('El nombre es obligatorio')) : p.nombre;
    if (norm(nombre) !== p.nombre_norm) {
      const otro = await db.get('SELECT id FROM inv_productos WHERE nombre_norm = ? AND id != ?', [norm(nombre), p.id]);
      if (otro) fail(`Ya existe otro producto "${nombre}"`, 409);
    }
    const minimo = 'minimo' in b ? (b.minimo === null || b.minimo === '' ? null : B.cantidad(b.minimo, 'Stock mínimo')) : p.minimo;
    if ('codigo_externo' in b) await B.exigirCodigoLibre(db, C.texto(b.codigo_externo, 60), p.id);
    await db.run('UPDATE inv_productos SET nombre = ?, nombre_norm = ?, categoria = ?, unidad = ?, codigo_externo = ?, minimo = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      [nombre, norm(nombre), 'categoria' in b ? B.categoria(b.categoria) : p.categoria, 'unidad' in b ? (C.texto(b.unidad, 20) || 'un.') : p.unidad, 'codigo_externo' in b ? C.texto(b.codigo_externo, 60) : p.codigo_externo, minimo, user.id, C.nowIso(), p.id]);
    await C.registrar(req, 'inv_producto_editar', 'inv_producto', p.id, nombre);
    res.json({ ok: true });
  }));

  // ---------------- Importar desde Excel ----------------
  // Paso 1 (solo .xlsx / .xls): el archivo se lee en memoria con el lector
  // propio de la app y se devuelven sus filas. No se guarda en disco.
  router.post('/api/inventario/importar/leer', ruta(async (req, res) => {
    const aoa = C.leerExcel(req.body || {});
    const filas = aoa.filter((r) => (r || []).some((c) => c !== null && c !== undefined && String(c).trim() !== '')).slice(0, 3001)
      .map((r) => (r || []).map((c) => (c === null || c === undefined ? '' : (typeof c === 'number' ? c : String(c).trim()))));
    if (!filas.length) fail('El archivo no tiene filas con datos');
    res.json({ filas });
  }));

  // Pasos 3 y 4: vista previa (sin "confirmar") y carga. Recibe las filas ya
  // mapeadas: { producto, cantidad, categoria, codigo, vencimiento }.
  router.post('/api/inventario/importar', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const planilla = b.planilla_id ? await B.exigirPlanilla(user, b.planilla_id) : null;
    if (planilla && Number(planilla.sucursal_id) !== suc.id) fail('La planilla no es de ese complejo');
    const modo = b.modo === 'sumar' ? 'sumar' : 'reemplazar';
    const entrada = Array.isArray(b.filas) ? b.filas.slice(0, 3000) : [];
    if (!entrada.length) fail('No hay filas para importar');
    const hoy = C.hoy();
    const aFecha = (v) => {
      if (v === null || v === undefined || v === '') return null;
      if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
      const s = String(v).trim();
      let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
      m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      return 'invalida';
    };
    const actuales = planilla ? new Map((await db.all('SELECT pp.producto_id, COALESCE(pi.cantidad, 0) AS cantidad FROM inv_planilla_productos pp LEFT JOIN inv_planilla_items pi ON pi.planilla_id = pp.planilla_id AND pi.producto_id = pp.producto_id WHERE pp.planilla_id = ?', [planilla.id])).map((r) => [Number(r.producto_id), Number(r.cantidad)])) : new Map();
    const filas = []; const vistos = new Set();
    for (let i = 0; i < entrada.length; i += 1) {
      const e = entrada[i] || {};
      const f = { n: i + 1, producto: C.texto(e.producto, 120) || '', cantidad: null, categoria: null, codigo: C.texto(e.codigo, 60), vencimiento: null, estado: 'nueva', detalle: '', producto_id: null };
      const sinCantidad = e.cantidad === null || e.cantidad === undefined || String(e.cantidad).trim() === '';
      if (!f.producto) { f.estado = 'error'; f.detalle = 'Falta el nombre del producto'; filas.push(f); continue; }
      if (vistos.has(norm(f.producto))) { f.estado = 'error'; f.detalle = 'Producto repetido en el archivo'; filas.push(f); continue; }
      vistos.add(norm(f.producto));
      if (!sinCantidad) {
        const n = typeof e.cantidad === 'number' ? e.cantidad : U.parseNumeroAR(String(e.cantidad).trim());
        if (n === null || n < 0) { f.estado = 'error'; f.detalle = `La cantidad "${e.cantidad}" no es un número`; filas.push(f); continue; }
        f.cantidad = Math.round(n * 1000) / 1000;
      }
      const venc = aFecha(e.vencimiento);
      if (venc === 'invalida' || (venc && !U.esFecha(venc))) { f.estado = 'error'; f.detalle = `El vencimiento "${e.vencimiento}" no es una fecha`; filas.push(f); continue; }
      f.vencimiento = venc;
      // Unidades y proveedor (opcionales): se pide por, unidades por caja, rinde para la venta.
      const un = {}; let malo = null;
      for (const [k, etiqueta] of [['factor_compra', 'Unidades por caja'], ['factor_venta', 'Rinde para la venta']]) {
        if (e[k] === null || e[k] === undefined || String(e[k]).trim() === '') continue;
        const v = typeof e[k] === 'number' ? e[k] : U.parseNumeroAR(String(e[k]).trim());
        if (v === null || !(v > 0) || v > 100000) { malo = `${etiqueta}: "${e[k]}" no es un número mayor a cero`; break; }
        un[k] = Math.round(v * 1000) / 1000;
      }
      for (const k of ['unidad_stock', 'unidad_compra']) { const t = C.texto(e[k], 20); if (t) un[k] = t; }
      if (!malo && C.texto(e.proveedor, 80)) {
        const pv = await db.get('SELECT id FROM inv_proveedores WHERE nombre_norm = ? AND activo = 1 AND (sucursal_id IS NULL OR sucursal_id = ?)', [norm(e.proveedor), suc.id]);
        if (!pv) malo = `El proveedor "${C.texto(e.proveedor, 80)}" no existe: crealo primero en Pedidos`; else un.proveedor_id = Number(pv.id);
      }
      if (malo) { f.estado = 'error'; f.detalle = malo; filas.push(f); continue; }
      f.unidades = un;
      const ex = await B.buscarProducto(db, f.producto, f.codigo);
      f.categoria = e.categoria ? B.categoria(e.categoria) : (ex ? ex.categoria : 'Insumos');
      if (ex) {
        f.producto_id = Number(ex.id); f.producto = ex.nombre;
        const enPlanilla = actuales.has(Number(ex.id));
        // "Nueva" = el producto del catálogo todavía no estaba en esta planilla.
        f.estado = planilla && !enPlanilla ? 'nueva' : 'actualiza';
        if (!planilla) f.detalle = 'Ya existe en el catálogo';
        else if (planilla.tipo === 'diaria') f.detalle = enPlanilla ? 'Ya está en la planilla' : 'Se suma a la planilla';
        else if (f.cantidad === null) f.detalle = enPlanilla ? 'Ya está en la planilla (sin cantidad)' : 'Se suma a la planilla en 0';
        else { const antes = actuales.get(Number(ex.id)) || 0; const despues = modo === 'sumar' ? antes + f.cantidad : f.cantidad; f.detalle = `${U.fmtNumero(antes)} → ${U.fmtNumero(despues)}`; }
      } else {
        // Los productos entran solo por el catálogo.
        f.estado = 'error'; f.detalle = 'No está en el catálogo: importá primero el catálogo'; filas.push(f); continue;
      }
      if (f.vencimiento) f.detalle += ` · lote que vence el ${U.fechaCorta(f.vencimiento, hoy)}`;
      if (f.unidades.factor_compra) f.detalle += ` · ${U.fmtNumero(f.unidades.factor_compra)} por ${f.unidades.unidad_compra || 'caja'}`;
      filas.push(f);
    }
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    const resumen = { nuevas: cuenta('nueva'), actualizan: cuenta('actualiza'), errores: cuenta('error') };
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas, resumen, modo, planilla: planilla ? { id: Number(planilla.id), nombre: planilla.nombre, tipo: planilla.tipo } : null }); return; }
    if (!(resumen.nuevas + resumen.actualizan)) fail('No hay ninguna fila válida para importar');
    let lotes = 0;
    await db.transaction(async (tx) => {
      for (const f of filas) {
        if (f.estado === 'error') continue;
        const pid = f.producto_id;
        if (!pid) continue;
        const uk = Object.keys(f.unidades || {});
        if (uk.length) await tx.run(`UPDATE inv_productos SET ${uk.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`, [...uk.map((k) => f.unidades[k]), user.id, C.nowIso(), pid]);
        if (planilla) {
          const antes = actuales.has(pid) ? actuales.get(pid) : null;
          if (planilla.tipo === 'diaria') {
            if (antes === null) { await B.asignar(tx, planilla, pid, user.id); await B.registrarCambio(tx, { planilla, productoId: pid, tipo: 'importacion', antes: null, despues: 0, motivo: 'Importación desde Excel', userId: user.id }); }
          } else {
            const despues = f.cantidad === null ? (antes ?? 0) : (modo === 'sumar' ? (antes || 0) + f.cantidad : f.cantidad);
            if (antes === null) await B.asignar(tx, planilla, pid, user.id);
            if (antes === null || despues !== antes) await tx.run('UPDATE inv_planilla_items SET cantidad = ?, actualizado_por = ?, actualizado_en = ? WHERE planilla_id = ? AND producto_id = ?', [despues, user.id, C.nowIso(), planilla.id, pid]);
            if (antes === null || despues !== antes) await B.registrarCambio(tx, { planilla, productoId: pid, tipo: 'importacion', antes, despues, motivo: `Importación desde Excel (${modo === 'sumar' ? 'sumar' : 'reemplazar'})`, userId: user.id });
          }
          actuales.set(pid, 0);
        }
        if (f.vencimiento) {
          await tx.run('INSERT INTO inv_lotes (producto_id, sucursal_id, planilla_id, fecha_venc, cantidad, nota, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [pid, suc.id, planilla ? planilla.id : null, f.vencimiento, f.cantidad || 0, 'Importado desde Excel', user.id]);
          lotes += 1;
        }
      }
    });
    await C.registrar(req, 'inv_importar', planilla ? 'inv_planilla' : 'inv_producto', planilla ? planilla.id : null, `${suc.name}${planilla ? ` · ${planilla.nombre}` : ''}: ${resumen.nuevas} nuevos, ${resumen.actualizan} actualizados, ${resumen.errores} con error (${modo})`);
    res.json({ ok: true, filas, resumen, lotes, modo });
  }));

  // ---------------- Stock general ----------------
  router.get('/api/inventario/stock', ruta(async (req, res, user) => {
    const alcance = await C.exigirAlcance(user, (req.query || {}).sucursal_id);
    const hoy = C.hoy();
    const { planillas, items } = await cantidadesVigentes(alcance.ids);
    const sucs = await C.sucursalesPermitidas(user);
    // Columnas: una por planilla; con "todos los complejos", una por complejo.
    const columnas = alcance.todas
      ? sucs.filter((s) => alcance.ids.includes(Number(s.id))).map((s) => ({ id: `s${s.id}`, nombre: s.name }))
      : planillas.map((p) => ({ id: `p${p.id}`, nombre: p.nombre, tipo: p.tipo }));
    const filas = new Map();
    for (const p of planillas) {
      const col = alcance.todas ? `s${p.sucursal_id}` : `p${p.id}`;
      for (const [pid, cant] of items.get(Number(p.id))) {
        if (!filas.has(pid)) filas.set(pid, { producto_id: pid, por: {}, total: 0 });
        const f = filas.get(pid);
        f.por[col] = (f.por[col] || 0) + cant; f.total += cant;
      }
    }
    const ids = [...filas.keys()];
    const prods = ids.length ? await db.all(`SELECT id, nombre, categoria, unidad, minimo FROM inv_productos WHERE id IN (${C.marcas(ids.length)})`, ids) : [];
    // Mini gráfico: total contado en las planillas diarias en los últimos 7 conteos.
    const spark = new Map();
    const diarias = planillas.filter((p) => p.tipo === 'diaria').map((p) => Number(p.id));
    if (diarias.length && ids.length) {
      const rows = await db.all(
        `SELECT c.fecha, ci.producto_id, SUM(ci.cantidad) AS cant FROM inv_conteos c JOIN inv_conteo_items ci ON ci.conteo_id = c.id
         WHERE c.planilla_id IN (${C.marcas(diarias.length)}) AND c.fecha >= ? GROUP BY c.fecha, ci.producto_id ORDER BY c.fecha`, [...diarias, U.sumarDias(hoy, -13)]);
      for (const r of rows) { const k = Number(r.producto_id); if (!spark.has(k)) spark.set(k, []); spark.get(k).push({ fecha: r.fecha, v: Number(r.cant) }); }
    }
    const out = prods.map((p) => {
      const f = filas.get(Number(p.id)); const minimo = p.minimo == null ? null : Number(p.minimo);
      return { producto_id: Number(p.id), nombre: p.nombre, categoria: p.categoria, unidad: p.unidad, por: f.por, total: Math.round(f.total * 1000) / 1000, minimo, bajo: minimo != null && f.total < minimo, spark: (spark.get(Number(p.id)) || []).slice(-7) };
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const desp = alcance.ids.length ? await db.all(`SELECT producto_texto, cantidad, unidad, categoria FROM inv_desperdicios WHERE fecha = ? AND sucursal_id IN (${C.marcas(alcance.ids.length)}) ORDER BY id`, [hoy, ...alcance.ids]) : [];
    res.json({ hoy, todos: alcance.todas, columnas, filas: out, desperdicio_hoy: desp.map((d) => ({ ...d, cantidad: Number(d.cantidad) })) });
  }));
}

module.exports = { register, cantidadesVigentes };
