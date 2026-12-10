// ---------------------------------------------------------------------
// Módulo Inventario: alta de productos desde Excel, productos de cada
// planilla (asignar, ordenar, quitar, mover) e importación de vencimientos.
//
//  - Los productos entran SOLO importando el Excel desde Planillas
//    (Código / Descripción / Conteo). La clave es el código
//    (inv_productos.codigo_externo, único): código nuevo, se crea el
//    producto (sin planilla: queda "sin asignar"); código que ya existe, se
//    actualiza la descripción si cambió. Nunca se toca el stock ni en qué
//    planillas está, y lo que no viene en el Excel no se toca.
//  - El Conteo se ignora, salvo que se elija una planilla: ahí se carga como
//    cantidad de esa planilla (reemplazando o sumando).
//  - Cada planilla tiene sus productos (inv_planilla_productos), con el
//    orden en que se cuentan. Un producto puede estar en varias.
//  - Mover: el producto deja de estar en la planilla de origen y pasa a la
//    de destino con toda su cantidad, en una transacción. (Transferir, en
//    transferencias.js, pasa una cantidad y el producto sigue en las dos.)
//
// Permisos: importar productos, INV_MANAGE_ROLES (Admin, Directora, Gerente
// y Supervisor). Asignar, ordenar, quitar, mover e importar vencimientos,
// INV_ROLES, siempre dentro de sus complejos.
// ---------------------------------------------------------------------
const B = require('./base');
const { C, db, U, fail, ruta, norm } = B;
const { transferir } = require('./transferencias');
const MANAGE = B.roles.INV_MANAGE_ROLES;
const gestiona = (fn) => C.ruta(MANAGE, fn);

const r3 = (n) => Math.round(n * 1000) / 1000;
const vacio = (v) => v === null || v === undefined || String(v).trim() === '';

// Fecha de una celda: dd/mm/aaaa, aaaa-mm-dd o número de fecha de Excel.
// Devuelve AAAA-MM-DD, null si viene vacía o 'invalida'.
function aFecha(v) {
  if (vacio(v)) return null;
  let iso = null;
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v).trim())) {
    const n = Number(v);
    if (n > 20000 && n < 80000) iso = new Date(Math.round((Math.floor(n) - 25569) * 86400000)).toISOString().slice(0, 10);
  } else {
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    else { m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); if (m) iso = `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  }
  return iso && U.esFecha(iso) && iso >= '2000-01-01' ? iso : 'invalida';
}
const diaLargo = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

// Código tal como viene en el Excel (los números llegan como número).
function codigoDe(v) {
  if (vacio(v)) return null;
  if (typeof v === 'number') return String(v);
  return C.texto(v, 60);
}
function numeroDe(v) {
  const n = typeof v === 'number' ? v : U.parseNumeroAR(String(v).trim());
  return n === null || !Number.isFinite(n) ? null : n;
}

// Mapeo de columnas recordado por complejo y tipo de archivo.
async function leerMapeo(sucursalId, tipo) {
  const r = await db.get('SELECT mapeo FROM inv_import_mapeos WHERE sucursal_id = ? AND tipo = ?', [sucursalId, tipo]);
  if (!r) return {};
  try { const o = JSON.parse(r.mapeo); return o && typeof o === 'object' ? o : {}; } catch { return {}; }
}
async function guardarMapeo(tx, sucursalId, tipo, mapeo, campos, userId) {
  if (!mapeo || typeof mapeo !== 'object') return;
  const limpio = {};
  for (const k of campos) if (mapeo[k]) limpio[k] = String(mapeo[k]).slice(0, 80);
  if (!Object.keys(limpio).length) return;
  const ya = await tx.get('SELECT id FROM inv_import_mapeos WHERE sucursal_id = ? AND tipo = ?', [sucursalId, tipo]);
  if (ya) await tx.run('UPDATE inv_import_mapeos SET mapeo = ?, updated_by = ?, updated_at = ? WHERE id = ?', [JSON.stringify(limpio), userId, C.nowIso(), ya.id]);
  else await tx.run('INSERT INTO inv_import_mapeos (sucursal_id, tipo, mapeo, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)', [sucursalId, tipo, JSON.stringify(limpio), userId, C.nowIso()]);
}

const CAMPOS_PROD = ['codigo', 'descripcion', 'conteo'];
const CAMPOS_VENC = ['codigo', 'producto', 'vencimiento', 'cantidad', 'lote', 'nota'];

// Productos activos que no están en ninguna planilla activa del complejo.
async function sinAsignar(sucursalId) {
  const r = await db.get(
    `SELECT COUNT(*) AS n FROM inv_productos p WHERE p.activo = 1 AND p.vinculado_a IS NULL AND NOT EXISTS (
       SELECT 1 FROM inv_planilla_productos pp JOIN inv_planillas pl ON pl.id = pp.planilla_id WHERE pp.producto_id = p.id AND pl.sucursal_id = ? AND pl.activa = 1)`, [sucursalId]);
  return Number(r.n);
}

function register(router) {
  // =================================================================
  // Productos de cada planilla
  // =================================================================
  // Todos los productos importados, en qué planillas del complejo está cada
  // uno, y lo que tiene cada planilla (en su orden, con su cantidad).
  router.get('/api/inventario/asignacion', ruta(async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const [planillas, productos, asign] = await Promise.all([
      db.all('SELECT * FROM inv_planillas WHERE sucursal_id = ? AND activa = 1 ORDER BY orden, id', [suc.id]),
      db.all('SELECT id, nombre, codigo_externo, categoria, unidad FROM inv_productos WHERE activo = 1 AND vinculado_a IS NULL ORDER BY nombre_norm'),
      db.all('SELECT pp.planilla_id, pp.producto_id FROM inv_planilla_productos pp JOIN inv_planillas pl ON pl.id = pp.planilla_id WHERE pl.sucursal_id = ? AND pl.activa = 1 ORDER BY pp.orden, pp.producto_id', [suc.id]),
    ]);
    const activos = new Set(productos.map((x) => Number(x.id)));
    const donde = new Map(); const porPlanilla = new Map(planillas.map((p) => [Number(p.id), []]));
    for (const a of asign) {
      const pid = Number(a.producto_id); const pl = Number(a.planilla_id);
      if (!activos.has(pid)) continue;
      if (!donde.has(pid)) donde.set(pid, []);
      donde.get(pid).push(pl); porPlanilla.get(pl).push(pid);
    }
    const out = [];
    for (const p of planillas) {
      const disp = await B.disponibles(db, p);
      out.push({ id: Number(p.id), nombre: p.nombre, tipo: p.tipo, clase: p.clase, productos: porPlanilla.get(Number(p.id)).map((pid) => ({ id: pid, cantidad: disp.get(pid) || 0 })) });
    }
    res.json({
      planillas: out,
      productos: productos.map((x) => ({ id: Number(x.id), nombre: x.nombre, codigo: x.codigo_externo || null, categoria: x.categoria, unidad: x.unidad, planillas: donde.get(Number(x.id)) || [] })),
      sin_asignar: productos.filter((x) => !donde.has(Number(x.id))).length,
      puede: { importar: MANAGE.includes(user.role) },
    });
  }));

  // Suma productos a una planilla (al final de su orden). Lo asignado queda
  // fijo: la planilla los muestra siempre, sin volver a elegirlos.
  router.post('/api/inventario/planillas/:id/asignacion/agregar', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    if (!Number(p.activa)) fail('Esta planilla está desactivada');
    const crudos = Array.isArray((req.body || {}).producto_ids) ? req.body.producto_ids : [];
    if (!crudos.length) fail('Elegí al menos un producto');
    if (crudos.length > 3000) fail('Son demasiados productos para una sola vez');
    const ids = [];
    for (const raw of crudos) { const id = C.entero(raw); if (!id || id <= 0) fail('Hay un producto que no es válido'); if (!ids.includes(id)) ids.push(id); }
    const ok = await db.all(`SELECT id FROM inv_productos WHERE activo = 1 AND vinculado_a IS NULL AND id IN (${C.marcas(ids.length)})`, ids);
    if (ok.length !== ids.length) fail('Hay un producto que no existe o está inactivo: actualizá la pantalla y probá de nuevo');
    let agregados = 0;
    await db.transaction(async (tx) => {
      for (const pid of ids) {
        if (!(await B.asignar(tx, p, pid, user.id))) continue;
        agregados += 1;
        await B.registrarCambio(tx, { planilla: p, productoId: pid, tipo: 'alta', antes: null, despues: 0, motivo: 'Producto agregado', userId: user.id });
      }
    });
    if (agregados) await C.registrar(req, 'inv_planilla_productos', 'inv_planilla', p.id, `${p.nombre}: ${agregados} producto(s) agregado(s)`);
    res.json({ ok: true, agregados, ya_estaban: ids.length - agregados });
  }));

  // Guarda la lista completa de una planilla, en orden (orden de conteo).
  // Lo que no viene en la lista se quita: si tiene stock pide confirmación
  // (409 con la lista) y la pantalla sugiere moverlo antes.
  router.put('/api/inventario/planillas/:id/asignacion', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    if (!Number(p.activa)) fail('Esta planilla está desactivada');
    const b = req.body || {};
    if (!Array.isArray(b.producto_ids)) fail('Falta la lista de productos');
    if (b.producto_ids.length > 3000) fail('Son demasiados productos para una planilla');
    const pedidos = [];
    for (const raw of b.producto_ids) { const id = C.entero(raw); if (!id || id <= 0) fail('Hay un producto que no es válido'); if (!pedidos.includes(id)) pedidos.push(id); }
    const actuales = await db.all('SELECT pp.producto_id, pp.orden, p.nombre, p.activo FROM inv_planilla_productos pp JOIN inv_productos p ON p.id = pp.producto_id WHERE pp.planilla_id = ? ORDER BY pp.orden, pp.producto_id', [p.id]);
    const ya = new Map(actuales.map((a) => [Number(a.producto_id), a]));
    const nuevos = pedidos.filter((id) => !ya.has(id));
    if (nuevos.length) {
      const ok = await db.all(`SELECT id FROM inv_productos WHERE activo = 1 AND vinculado_a IS NULL AND id IN (${C.marcas(nuevos.length)})`, nuevos);
      if (ok.length !== nuevos.length) fail('Hay un producto que no existe o está inactivo: actualizá la pantalla y probá de nuevo');
    }
    // Los inactivos que ya estaban asignados no se muestran en el panel: se conservan.
    const quitar = actuales.filter((a) => Number(a.activo) === 1 && !pedidos.includes(Number(a.producto_id)));
    const disp = await B.disponibles(db, p);
    const conStock = quitar.filter((a) => (disp.get(Number(a.producto_id)) || 0) > 0);
    if (conStock.length && !b.confirmar) {
      res.json({ error: `${conStock.length === 1 ? `${conStock[0].nombre} todavía tiene stock` : `${conStock.length} productos todavía tienen stock`} en ${p.nombre}`, con_stock: conStock.map((a) => ({ id: Number(a.producto_id), nombre: a.nombre, cantidad: disp.get(Number(a.producto_id)) })) }, 409);
      return;
    }
    await db.transaction(async (tx) => {
      for (const a of quitar) {
        const pid = Number(a.producto_id);
        await tx.run('DELETE FROM inv_planilla_productos WHERE planilla_id = ? AND producto_id = ?', [p.id, pid]);
        await tx.run('DELETE FROM inv_planilla_items WHERE planilla_id = ? AND producto_id = ?', [p.id, pid]);
        await tx.run('DELETE FROM inv_planilla_ingresos WHERE planilla_id = ? AND producto_id = ?', [p.id, pid]);
        await B.registrarCambio(tx, { planilla: p, productoId: pid, tipo: 'baja', antes: disp.get(pid) || 0, despues: null, motivo: 'Se quitó de la planilla', userId: user.id });
      }
      for (const pid of nuevos) {
        await B.asignar(tx, p, pid, user.id);
        await B.registrarCambio(tx, { planilla: p, productoId: pid, tipo: 'alta', antes: null, despues: 0, motivo: 'Producto agregado', userId: user.id });
      }
      // Orden en que se cuentan: el de la lista; los inactivos, al final.
      let orden = 0;
      for (const pid of pedidos) { orden += 1; await tx.run('UPDATE inv_planilla_productos SET orden = ? WHERE planilla_id = ? AND producto_id = ?', [orden, p.id, pid]); }
      for (const a of actuales) if (Number(a.activo) !== 1) { orden += 1; await tx.run('UPDATE inv_planilla_productos SET orden = ? WHERE planilla_id = ? AND producto_id = ?', [orden, p.id, a.producto_id]); }
    });
    await C.registrar(req, 'inv_planilla_productos', 'inv_planilla', p.id, `${p.nombre}: ${pedidos.length} producto(s), ${nuevos.length} agregado(s), ${quitar.length} quitado(s)`);
    res.json({ ok: true, total: pedidos.length, agregados: nuevos.length, quitados: quitar.length });
  }));

  // Mover productos: dejan de estar en esta planilla y pasan a la de destino
  // con toda su cantidad (resta en origen, suma en destino; si el destino ya
  // lo tenía, se suman). Todo en una transacción y con historial en las dos.
  router.post('/api/inventario/planillas/:id/mover', ruta(async (req, res, user) => {
    const desde = await B.exigirPlanilla(user, req.params.id);
    const b = req.body || {};
    const hacia = await B.exigirPlanilla(user, b.hacia_planilla_id);
    if (Number(desde.id) === Number(hacia.id)) fail('Elegí una planilla de destino distinta de la de origen');
    if (Number(desde.sucursal_id) !== Number(hacia.sucursal_id)) fail('Las dos planillas tienen que ser del mismo complejo');
    if (!Number(desde.activa) || !Number(hacia.activa)) fail('Una de las planillas está desactivada');
    const crudos = Array.isArray(b.producto_ids) ? b.producto_ids : [];
    if (!crudos.length) fail('Elegí al menos un producto para mover');
    if (crudos.length > 300) fail('Son demasiados productos para mover de una sola vez (máximo 300)');
    const ids = [];
    for (const raw of crudos) { const id = C.entero(raw); if (!id || id <= 0) fail('Hay un producto que no es válido'); if (!ids.includes(id)) ids.push(id); }
    const filas = await db.all(
      `SELECT p.id, p.nombre, p.activo FROM inv_planilla_productos pp JOIN inv_productos p ON p.id = pp.producto_id
       WHERE pp.planilla_id = ? AND pp.producto_id IN (${C.marcas(ids.length)})`, [desde.id, ...ids]);
    const prods = new Map(filas.map((f) => [Number(f.id), f]));
    for (const id of ids) {
      const prod = prods.get(id);
      if (!prod) fail(`Hay un producto que ya no está en ${desde.nombre}: actualizá la pantalla y probá de nuevo`, 409);
      if (!Number(prod.activo)) fail(`${prod.nombre} está inactivo`);
    }
    let unidades = 0; let transferenciaId = null;
    await db.transaction(async (tx) => {
      const disp = await B.disponibles(tx, desde);
      const conCantidad = ids.map((id) => ({ id, nombre: prods.get(id).nombre, cantidad: disp.get(id) || 0 })).filter((i) => i.cantidad > 0);
      const motivos = { sale: `Movido a ${hacia.nombre}`, entra: `Movido desde ${desde.nombre}` };
      if (conCantidad.length) {
        transferenciaId = await transferir(tx, { desde, hacia, items: conCantidad, nota: `Mover productos: ${conCantidad.length === 1 ? 'deja' : 'dejan'} de estar en ${desde.nombre}`, userId: user.id, motivos });
        unidades = r3(conCantidad.reduce((s, i) => s + i.cantidad, 0));
      }
      for (const id of ids) {
        if (!conCantidad.some((i) => i.id === id)) {
          // Sin cantidad: solo cambia de planilla (queda igual en el historial de las dos).
          await B.asignar(tx, hacia, id, user.id);
          await B.registrarCambio(tx, { planilla: desde, productoId: id, tipo: 'transferencia', antes: 0, despues: 0, motivo: motivos.sale, userId: user.id });
          await B.registrarCambio(tx, { planilla: hacia, productoId: id, tipo: 'transferencia', antes: 0, despues: 0, motivo: motivos.entra, userId: user.id });
        }
        await tx.run('DELETE FROM inv_planilla_productos WHERE planilla_id = ? AND producto_id = ?', [desde.id, id]);
        // Planilla que se mantiene: su cantidad ya quedó en 0, se saca la fila.
        // Planilla diaria: lo que salió queda restado en "Ingresó" hasta el
        // próximo conteo, para que el stock no lo siga sumando.
        await tx.run('DELETE FROM inv_planilla_items WHERE planilla_id = ? AND producto_id = ?', [desde.id, id]);
        if (desde.tipo === 'diaria') await tx.run('DELETE FROM inv_planilla_ingresos WHERE planilla_id = ? AND producto_id = ? AND cantidad = 0', [desde.id, id]);
      }
    });
    await C.registrar(req, 'inv_planilla_mover', 'inv_planilla', desde.id, `${desde.nombre} → ${hacia.nombre}: ${ids.map((id) => prods.get(id).nombre).join(', ')}`.slice(0, 400));
    res.json({ ok: true, movidos: ids.length, unidades, transferencia_id: transferenciaId });
  }));

  // =================================================================
  // Importar productos desde Excel (Planillas → Importar Excel)
  // =================================================================
  // Vista previa sin "confirmar"; con "confirmar" aplica.
  // filas ya mapeadas: { codigo, descripcion, conteo }.
  // planilla_id + modo (opcionales): usa el Conteo como cantidad de esa planilla.
  router.post('/api/inventario/productos/importar', gestiona(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const planilla = b.planilla_id ? await B.exigirPlanilla(user, b.planilla_id) : null;
    if (planilla) {
      if (Number(planilla.sucursal_id) !== Number(suc.id)) fail('La planilla no es de ese complejo');
      if (!Number(planilla.activa)) fail('Esa planilla está desactivada');
      if (planilla.tipo !== 'persistente') fail(`${planilla.nombre} es una planilla diaria: se cuenta todos los días desde su pantalla. El Conteo del Excel se puede cargar en las planillas que se mantienen (Depósito, gavetas...).`);
    }
    const modo = b.modo === 'sumar' ? 'sumar' : 'reemplazar';
    const entrada = Array.isArray(b.filas) ? b.filas.slice(0, 8000) : [];
    if (!entrada.length) fail('No hay filas para importar');
    const todos = await db.all('SELECT id, nombre, nombre_norm, codigo_externo, activo, vinculado_a FROM inv_productos');
    const porCodigo = new Map(); const porNombre = new Map();
    for (const t of todos) { if (t.codigo_externo) porCodigo.set(String(t.codigo_externo), t); porNombre.set(t.nombre_norm, t); }
    const actuales = planilla ? new Map((await db.all('SELECT pp.producto_id, COALESCE(pi.cantidad, 0) AS cantidad FROM inv_planilla_productos pp LEFT JOIN inv_planilla_items pi ON pi.planilla_id = pp.planilla_id AND pi.producto_id = pp.producto_id WHERE pp.planilla_id = ?', [planilla.id])).map((r) => [Number(r.producto_id), Number(r.cantidad)])) : new Map();
    const filas = []; const codigos = new Set(); const nombres = new Set();
    for (let i = 0; i < entrada.length; i += 1) {
      const e = entrada[i] || {};
      const codigo = codigoDe(e.codigo); const nombre = C.texto(e.descripcion, 120) || '';
      const f = { n: i + 1, producto: nombre, codigo, estado: 'nueva', detalle: '', producto_id: null };
      const error = (msg) => { f.estado = 'error'; f.detalle = msg; filas.push(f); };
      if (!codigo) { error('Falta el código'); continue; }
      if (codigos.has(codigo)) { error(`El código ${codigo} está repetido en el archivo`); continue; }
      codigos.add(codigo);
      if (!nombre || !norm(nombre)) { error('Falta la descripción'); continue; }
      const nn = norm(nombre);
      if (nombres.has(nn)) { error('Hay otra fila con la misma descripción y otro código'); continue; }
      let cantidad = null;
      if (planilla && !vacio(e.conteo)) {
        const v = numeroDe(e.conteo);
        if (v === null || v < 0 || v > 100000000) { error(`El conteo "${e.conteo}" no es un número`); continue; }
        cantidad = r3(v);
      }
      const ex = porCodigo.get(codigo);
      const otro = porNombre.get(nn);
      if (ex) {
        if (otro && Number(otro.id) !== Number(ex.id)) { error(`Esa descripción ya la tiene otro producto${otro.codigo_externo ? ` (código ${otro.codigo_externo})` : ' (sin código)'}`); continue; }
        f.producto_id = Number(ex.id);
        const cambios = [];
        if (ex.nombre !== nombre) cambios.push(`descripción: "${ex.nombre}" → "${nombre}"`);
        if (Number(ex.activo) !== 1) cambios.push('vuelve a estar activo');
        f.cambia = cambios.length > 0;
        f.estado = cambios.length ? 'actualiza' : 'igual'; f.detalle = cambios.join(' · ') || 'Ya estaba, sin cambios';
      } else if (otro) {
        if (otro.codigo_externo || otro.vinculado_a != null) { error(`Esa descripción ya la tiene otro producto${otro.codigo_externo ? ` (código ${otro.codigo_externo})` : ''}`); continue; }
        // Misma descripción que un producto que existía sin código: es el mismo.
        f.producto_id = Number(otro.id); f.cambia = true;
        f.estado = 'actualiza'; f.detalle = 'Ya existía sin código: se le pone este código (conserva su stock e historial)';
      } else {
        f.detalle = 'Producto nuevo · queda sin asignar';
      }
      if (cantidad !== null) {
        const antes = f.producto_id && actuales.has(f.producto_id) ? actuales.get(f.producto_id) : null;
        const despues = modo === 'sumar' ? r3((antes || 0) + cantidad) : cantidad;
        if (antes === null || despues !== antes) {
          f.cantidad = { antes, despues };
          const txt = `${planilla.nombre}: ${antes === null ? 'se agrega con' : `${U.fmtNumero(antes)} →`} ${U.fmtNumero(despues)}`;
          if (f.estado === 'igual') { f.estado = 'actualiza'; f.detalle = txt; } else f.detalle = `${f.estado === 'nueva' ? 'Producto nuevo' : f.detalle} · ${txt}`;
        }
      }
      nombres.add(nn);
      filas.push(f);
    }
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    const resumen = { nuevas: cuenta('nueva'), actualizan: cuenta('actualiza'), iguales: cuenta('igual'), errores: cuenta('error') };
    resumen.total = resumen.nuevas + resumen.actualizan + resumen.iguales;
    resumen.con_cantidad = filas.filter((f) => f.cantidad).length;
    const salida = filas.map(({ cambia, cantidad, ...f }) => f);
    const pl = planilla ? { id: Number(planilla.id), nombre: planilla.nombre } : null;
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas: salida, resumen, modo, planilla: pl }); return; }
    if (!resumen.total) fail('El archivo no tiene ninguna fila válida: no se cambió nada');
    try {
      await db.transaction(async (tx) => {
        for (const f of filas) {
          if (f.estado === 'error') continue;
          let pid = f.producto_id;
          if (f.estado === 'nueva') {
            pid = await B.crearProducto(tx, { nombre: f.producto, categoria: 'Insumos', unidad: 'un.', codigo_externo: f.codigo }, user.id);
          } else if (f.cambia) {
            // Solo la descripción (y el código, si no lo tenía). Nunca el stock ni las asignaciones.
            await tx.run('UPDATE inv_productos SET nombre = ?, nombre_norm = ?, codigo_externo = ?, activo = 1, updated_by = ?, updated_at = ? WHERE id = ?', [f.producto, norm(f.producto), f.codigo, user.id, C.nowIso(), pid]);
          }
          if (planilla && f.cantidad) {
            const { antes, despues } = f.cantidad;
            if (antes === null) await B.asignar(tx, planilla, pid, user.id);
            await tx.run('UPDATE inv_planilla_items SET cantidad = ?, actualizado_por = ?, actualizado_en = ? WHERE planilla_id = ? AND producto_id = ?', [despues, user.id, C.nowIso(), planilla.id, pid]);
            await B.registrarCambio(tx, { planilla, productoId: pid, tipo: 'importacion', antes, despues, motivo: `Importación desde Excel (${modo})`, userId: user.id });
          }
        }
        await guardarMapeo(tx, suc.id, 'productos', b.mapeo, CAMPOS_PROD, user.id);
      });
    } catch (e) {
      if (C.isUniqueViolation(e)) fail('Dos productos quedarían con la misma descripción o el mismo código. Revisá el archivo y volvé a intentar: no se cambió nada.', 409);
      throw e;
    }
    await C.registrar(req, 'inv_productos_importar', 'inv_producto', null, `${suc.name}: ${resumen.total} productos (${resumen.nuevas} nuevos, ${resumen.actualizan} actualizados), ${resumen.errores} con error${planilla ? ` · conteo en ${planilla.nombre} (${modo})` : ''}`);
    res.json({ ok: true, filas: salida, resumen, modo, planilla: pl, sin_asignar: await sinAsignar(suc.id) });
  }));

  // Mapeo de columnas recordado (productos o vencimientos) de un complejo.
  router.get('/api/inventario/importar/mapeo', ruta(async (req, res, user) => {
    const q = req.query || {};
    const suc = await C.exigirSucursal(user, q.sucursal_id);
    const tipo = ['productos', 'vencimientos'].includes(q.tipo) ? q.tipo : fail('Tipo de importación desconocido');
    res.json({ mapeo: await leerMapeo(suc.id, tipo) });
  }));

  // =================================================================
  // Vencimientos: importar desde Excel
  // =================================================================
  router.get('/api/inventario/lotes/plantilla', ruta(async (req, res) => {
    const { buildXlsxBuffer } = require('../xlsx-writer');
    const buf = buildXlsxBuffer([{ name: 'Vencimientos', rows: [['Producto', 'Código', 'Fecha de vencimiento', 'Cantidad']] }]);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="plantilla-vencimientos.xlsx"',
      'Content-Length': buf.length,
    });
    res.end(buf);
  }));

  // filas ya mapeadas: { producto, codigo, vencimiento, cantidad, lote, nota }.
  // Solo hacen falta el producto (o su código) y la fecha; la cantidad, si
  // no viene, es 1. El producto se empareja con la descripción de los
  // productos importados sin importar mayúsculas, acentos ni espacios; si
  // viene el código, manda sobre el nombre. Lo que no se reconoce se elige
  // a mano (asociaciones: { nº de fila: producto_id }) y queda recordado.
  router.post('/api/inventario/lotes/importar', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const modo = b.modo === 'reemplazar' ? 'reemplazar' : 'sumar';
    const entrada = Array.isArray(b.filas) ? b.filas.slice(0, 8000) : [];
    if (!entrada.length) fail('No hay filas para importar');
    const hoy = C.hoy();
    const cfgVenc = await B.configVenc();
    const prods = await db.all('SELECT id, nombre, nombre_norm, codigo_externo, unidad FROM inv_productos WHERE activo = 1 AND vinculado_a IS NULL ORDER BY nombre_norm');
    const porId = new Map(prods.map((p) => [Number(p.id), p]));
    const porCodigo = new Map(prods.filter((p) => p.codigo_externo).map((p) => [String(p.codigo_externo), p]));
    const porNombre = new Map(prods.map((p) => [p.nombre_norm, p]));
    const recordados = new Map((await db.all('SELECT clave, producto_id FROM inv_lote_alias WHERE sucursal_id = ?', [suc.id])).map((a) => [a.clave, Number(a.producto_id)]));
    const asoc = b.asociaciones && typeof b.asociaciones === 'object' ? b.asociaciones : {};
    const activos = await db.all("SELECT id, producto_id, fecha_venc, lote FROM inv_lotes WHERE sucursal_id = ? AND estado = 'activo'", [suc.id]);
    const clave = (pid, fecha, lote) => `${pid}|${fecha}|${norm(lote || '')}`;
    const cargados = new Set(activos.map((l) => clave(l.producto_id, l.fecha_venc, l.lote)));
    // Clave con la que se recuerda una asociación hecha a mano.
    const claveAlias = (nombre, codigo) => (nombre && norm(nombre) ? norm(nombre) : (codigo ? `#${String(codigo).toLowerCase()}` : ''));
    // Productos que se parecen a un texto (todas sus palabras, o al revés).
    const parecidos = (texto) => {
      const w = U.palabrasBusqueda(texto); if (!w.length) return [];
      const n = norm(texto);
      return prods.filter((p) => w.every((x) => p.nombre_norm.includes(x)) || (p.nombre_norm.length >= 4 && n.includes(p.nombre_norm))).slice(0, 4);
    };
    const filas = []; const vistos = new Set();
    for (let i = 0; i < entrada.length; i += 1) {
      const e = entrada[i] || {};
      const codigo = codigoDe(e.codigo); const nombre = C.texto(e.producto, 120) || '';
      const f = { n: i + 1, producto: nombre || codigo || '', codigo, estado: 'nueva', detalle: '', producto_id: null, aviso: false };
      const error = (msg) => { f.estado = 'error'; f.detalle = msg; filas.push(f); };
      if (!codigo && !nombre) { error('Falta el producto'); continue; }
      const venc = aFecha(e.vencimiento);
      if (venc === null) { error('Falta la fecha de vencimiento'); continue; }
      if (venc === 'invalida') { f.motivo = 'fecha'; error(`Fecha inválida: "${e.vencimiento}" (usá dd/mm/aaaa o aaaa-mm-dd)`); continue; }
      let n = 1;
      if (!vacio(e.cantidad)) {
        n = numeroDe(e.cantidad);
        if (n === null || n < 0 || n > 100000000) { error(`La cantidad "${e.cantidad}" no es un número`); continue; }
      }
      f.cantidad = r3(n); f.vencimiento = venc; f.lote = C.texto(e.lote, 60); f.nota = C.texto(e.nota, 200);
      const elegido = C.entero(asoc[f.n]);
      const ka = claveAlias(nombre, codigo);
      let p = null; let como = '';
      if (elegido && porId.get(elegido)) { p = porId.get(elegido); f.alias = ka; como = 'elegido a mano'; } else if (codigo && porCodigo.get(codigo)) p = porCodigo.get(codigo);
      else if (nombre && porNombre.get(norm(nombre))) p = porNombre.get(norm(nombre));
      else if (ka && recordados.has(ka) && porId.get(recordados.get(ka))) { p = porId.get(recordados.get(ka)); como = 'asociado antes'; }
      if (!p) {
        const cerca = nombre ? parecidos(nombre) : [];
        f.estado = 'sin_producto';
        f.detalle = cerca.length > 1 ? `Hay ${cerca.length} productos parecidos (${cerca.map((x) => x.nombre).join(', ')}): elegí cuál es`
          : cerca.length === 1 ? `No coincide exacto. ¿Es "${cerca[0].nombre}"? Elegilo de la lista`
            : `${nombre ? 'No hay un producto con esa descripción' : `El código ${codigo} no es de ningún producto`}: elegí cuál es`;
        filas.push(f); continue;
      }
      f.producto_id = Number(p.id);
      if (norm(f.producto) !== p.nombre_norm) f.original = f.producto;
      f.producto = p.nombre;
      const k = clave(p.id, venc, f.lote);
      if (vistos.has(k)) { f.estado = 'igual'; f.detalle = 'Mismo producto y fecha repetidos en el archivo: no se duplica'; filas.push(f); continue; }
      vistos.add(k);
      if (modo === 'sumar' && cargados.has(k)) { f.estado = 'igual'; f.detalle = 'Ese lote ya estaba cargado con la misma fecha: no se duplica'; filas.push(f); continue; }
      const est = B.estadoLote(venc, hoy, cfgVenc);
      f.estado_lote = est.estado;
      f.aviso = est.estado === 'vencido';
      f.detalle = `${U.fmtNumero(f.cantidad)} ${p.unidad} · vence el ${diaLargo(venc)}${f.lote ? ` · lote ${f.lote}` : ''}${como ? ` · ${como}${f.original ? ` ("${f.original}")` : ''}` : ''}${est.estado === 'vencido' ? ` · YA VENCIDO (${est.texto.toLowerCase()})` : est.estado === 'critico' ? ' · crítico (15 días o menos)' : est.estado === 'atencion' ? ' · atención (30 días o menos)' : ''}`;
      filas.push(f);
    }
    const validas = filas.filter((f) => f.estado === 'nueva');
    const productos = [...new Set(validas.map((f) => f.producto_id))];
    const reemplazan = modo === 'reemplazar' ? activos.filter((l) => productos.includes(Number(l.producto_id))).length : 0;
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    const resumen = { nuevas: validas.length, actualizan: 0, iguales: cuenta('igual'), sin_producto: cuenta('sin_producto'), errores: cuenta('error'), fechas_invalidas: filas.filter((f) => f.motivo === 'fecha').length, vencidos: validas.filter((f) => f.aviso).length, reemplazan };
    const salida = filas.map(({ cantidad, vencimiento, lote, nota, estado_lote, alias, original, motivo, ...f }) => f);
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas: salida, resumen, modo }); return; }
    if (!validas.length) fail('No hay ninguna fila válida para importar');
    await db.transaction(async (tx) => {
      if (modo === 'reemplazar') {
        // Los lotes que estaban cargados de esos productos se cierran (no se borran).
        const marca = `Reemplazado al importar el ${diaLargo(hoy)}`;
        for (const pid of productos) {
          await tx.run("UPDATE inv_lotes SET estado = 'agotado', cerrado_por = ?, cerrado_en = ?, updated_by = ?, updated_at = ?, nota = CASE WHEN nota IS NULL OR nota = '' THEN ? ELSE nota || ' · ' || ? END WHERE sucursal_id = ? AND producto_id = ? AND estado = 'activo'",
            [user.id, C.nowIso(), user.id, C.nowIso(), marca, marca, suc.id, pid]);
        }
      }
      for (const f of validas) {
        await tx.run('INSERT INTO inv_lotes (producto_id, sucursal_id, fecha_venc, cantidad, lote, nota, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', [f.producto_id, suc.id, f.vencimiento, f.cantidad, f.lote, f.nota, user.id]);
      }
      // Las asociaciones hechas a mano quedan recordadas para la próxima vez.
      const guardadas = new Set();
      for (const f of filas) {
        if (!f.alias || !f.producto_id || guardadas.has(f.alias)) continue;
        guardadas.add(f.alias);
        const ya = await tx.get('SELECT id FROM inv_lote_alias WHERE sucursal_id = ? AND clave = ?', [suc.id, f.alias]);
        if (ya) await tx.run('UPDATE inv_lote_alias SET producto_id = ?, created_by = ? WHERE id = ?', [f.producto_id, user.id, ya.id]);
        else await tx.run('INSERT INTO inv_lote_alias (sucursal_id, clave, producto_id, created_by) VALUES (?, ?, ?, ?)', [suc.id, f.alias, f.producto_id, user.id]);
      }
      await guardarMapeo(tx, suc.id, 'vencimientos', b.mapeo, CAMPOS_VENC, user.id);
    });
    // Los colores se calculan al leer; los avisos se vuelven a generar si
    // entró algo crítico o vencido.
    let avisos = 0;
    if (validas.some((f) => f.estado_lote === 'critico' || f.estado_lote === 'vencido')) {
      avisos = await require('./otros').generarAvisos([suc.id], hoy, `:imp:${Date.now()}`).catch((e) => { console.error('[inventario] avisos:', e.message); return 0; });
    }
    await C.registrar(req, 'inv_lotes_importar', 'inv_lote', null, `${suc.name}: ${validas.length} lote(s) importados (${modo}), ${resumen.errores} con error, ${resumen.sin_producto} sin reconocer`);
    res.json({ ok: true, filas: salida, resumen, modo, avisos });
  }));
}

module.exports = { register, aFecha };
