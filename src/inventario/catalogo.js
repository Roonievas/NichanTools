// ---------------------------------------------------------------------
// Módulo Inventario: catálogo, productos por planilla e
// importación de vencimientos.
//
//  - Los productos entran solo importando el Excel del catálogo. La clave es
//    su código (inv_productos.codigo_externo, único): código nuevo, se crea;
//    código existente, se actualizan nombre y categoría (nunca el stock ni
//    las asignaciones); el que ya no viene queda inactivo (no se borra).
//  - Los productos que existían sin código se vinculan a su código desde
//    Catálogo, para no duplicarlos ni perder su stock e historial.
//  - Cada planilla tiene sus productos (inv_planilla_productos), con el
//    orden en que se cuentan.
//
// Permisos: importar el catálogo, reactivar y vincular, INV_MANAGE_ROLES
// (Admin, Directora, Gerente y Supervisor). El resto de Inventario
// (INV_ROLES) lo ve, elige los productos de sus planillas e importa
// vencimientos, siempre dentro de sus complejos.
// ---------------------------------------------------------------------
const B = require('./base');
const { C, db, U, fail, ruta, norm } = B;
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
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  return C.texto(v, 60);
}

// Parecido entre dos nombres (0 a 1), por palabras: "Baldes" ~ "BALDE POCHOCLO".
function parecido(a, b) {
  const A = [...new Set(U.palabrasBusqueda(a))]; const Bw = [...new Set(U.palabrasBusqueda(b))];
  if (!A.length || !Bw.length) return 0;
  const igual = (x, y) => x === y || (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x)));
  let comunes = 0;
  for (const x of A) if (Bw.some((y) => igual(x, y))) comunes += 1;
  // Pesa más que el nombre corto esté contenido en el largo ("Baldes" dentro
  // de "BALDE POCHOCLO 85 OZ") que el parecido total.
  return 0.6 * (comunes / Math.min(A.length, Bw.length)) + 0.4 * (comunes / (A.length + Bw.length - comunes));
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

const CAMPOS_CATALOGO = ['codigo', 'producto', 'categoria', 'unidad', 'unidad_compra', 'factor_compra'];
const CAMPOS_VENC = ['codigo', 'producto', 'vencimiento', 'cantidad', 'lote', 'nota'];

function register(router) {
  // =================================================================
  // Productos por planilla
  // =================================================================
  // Catálogo activo, lo asignado a esta planilla (en su orden) y en qué
  // otras planillas del complejo está cada producto.
  router.get('/api/inventario/planillas/:id/asignacion', ruta(async (req, res, user) => {
    const p = await B.exigirPlanilla(user, req.params.id);
    const [planillas, catalogo, asign, disp] = await Promise.all([
      db.all('SELECT id, nombre FROM inv_planillas WHERE sucursal_id = ? AND activa = 1 ORDER BY orden, id', [p.sucursal_id]),
      db.all('SELECT id, nombre, codigo_externo, categoria, unidad FROM inv_productos WHERE activo = 1 AND vinculado_a IS NULL ORDER BY nombre_norm'),
      db.all('SELECT pp.planilla_id, pp.producto_id, pp.orden FROM inv_planilla_productos pp JOIN inv_planillas pl ON pl.id = pp.planilla_id WHERE pl.sucursal_id = ? AND pl.activa = 1 ORDER BY pp.orden, pp.producto_id', [p.sucursal_id]),
      B.disponibles(db, p),
    ]);
    const activos = new Set(catalogo.map((x) => Number(x.id)));
    const donde = new Map();
    for (const a of asign) { const k = Number(a.producto_id); if (!donde.has(k)) donde.set(k, []); donde.get(k).push(Number(a.planilla_id)); }
    res.json({
      planilla: { id: Number(p.id), nombre: p.nombre, tipo: p.tipo, sucursal_id: Number(p.sucursal_id) },
      planillas: planillas.map((x) => ({ id: Number(x.id), nombre: x.nombre })),
      catalogo: catalogo.map((x) => ({ id: Number(x.id), nombre: x.nombre, codigo: x.codigo_externo || null, categoria: x.categoria, unidad: x.unidad, planillas: donde.get(Number(x.id)) || [] })),
      asignados: asign.filter((a) => Number(a.planilla_id) === Number(p.id) && activos.has(Number(a.producto_id))).map((a) => ({ id: Number(a.producto_id), cantidad: disp.get(Number(a.producto_id)) || 0 })),
    });
  }));

  // Guarda la lista completa, en orden. Quitar un producto con stock pide
  // confirmación (409 con la lista) y sugiere transferirlo antes.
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

  // =================================================================
  // Catálogo
  // =================================================================
  router.get('/api/inventario/catalogo', ruta(async (req, res, user) => {
    const q = req.query || {};
    const suc = q.sucursal_id ? await C.exigirSucursal(user, q.sucursal_id) : null;
    const todos = await db.all('SELECT id, nombre, codigo_externo, categoria, unidad, activo FROM inv_productos WHERE vinculado_a IS NULL ORDER BY nombre_norm');
    const donde = new Map();
    if (suc) {
      const rows = await db.all('SELECT pp.producto_id, pl.nombre FROM inv_planilla_productos pp JOIN inv_planillas pl ON pl.id = pp.planilla_id WHERE pl.sucursal_id = ? AND pl.activa = 1 ORDER BY pl.orden, pl.id', [suc.id]);
      for (const r of rows) { const k = Number(r.producto_id); if (!donde.has(k)) donde.set(k, []); donde.get(k).push(r.nombre); }
    }
    const conCodigo = todos.filter((p) => p.codigo_externo);
    const items = todos.map((p) => {
      const o = { id: Number(p.id), nombre: p.nombre, codigo: p.codigo_externo || null, categoria: p.categoria, unidad: p.unidad, activo: Number(p.activo) === 1, planillas: donde.get(Number(p.id)) || [] };
      // Sin código: se sugieren los productos del catálogo que más se le parecen.
      if (!o.codigo && o.activo) {
        o.sugerencias = conCodigo.map((c) => ({ id: Number(c.id), nombre: c.nombre, codigo: c.codigo_externo, s: parecido(p.nombre, c.nombre) }))
          .filter((x) => x.s >= 0.3).sort((x, y) => y.s - x.s).slice(0, 3).map(({ s, ...x }) => x);
      }
      return o;
    });
    res.json({
      items,
      resumen: { activos: items.filter((i) => i.activo && i.codigo).length, inactivos: items.filter((i) => !i.activo).length, sin_codigo: items.filter((i) => i.activo && !i.codigo).length },
      mapeo: suc ? await leerMapeo(suc.id, 'catalogo') : {},
      puede: { importar: MANAGE.includes(user.role) },
    });
  }));

  // Importar el catálogo. Vista previa sin "confirmar"; con "confirmar" aplica.
  // filas ya mapeadas: { codigo, producto, categoria, unidad, unidad_compra, factor_compra }.
  router.post('/api/inventario/catalogo/importar', gestiona(async (req, res, user) => {
    const b = req.body || {};
    const suc = b.sucursal_id ? await C.exigirSucursal(user, b.sucursal_id) : null;
    const entrada = Array.isArray(b.filas) ? b.filas.slice(0, 8000) : [];
    if (!entrada.length) fail('No hay filas para importar');
    const todos = await db.all('SELECT id, nombre, nombre_norm, categoria, codigo_externo, activo, vinculado_a FROM inv_productos');
    const porCodigo = new Map(); const porNombre = new Map();
    for (const t of todos) { if (t.codigo_externo) porCodigo.set(String(t.codigo_externo), t); porNombre.set(t.nombre_norm, t); }
    const sinCodigo = todos.filter((t) => !t.codigo_externo && t.vinculado_a == null && Number(t.activo) === 1);
    const filas = []; const codigos = new Set(); const nombres = new Set();
    for (let i = 0; i < entrada.length; i += 1) {
      const e = entrada[i] || {};
      const codigo = codigoDe(e.codigo); const nombre = C.texto(e.producto, 120) || '';
      const f = { n: i + 1, producto: nombre, codigo, estado: 'nueva', detalle: '', producto_id: null, categoria: null };
      const error = (msg) => { f.estado = 'error'; f.detalle = msg; filas.push(f); };
      if (!codigo) { error('Falta el código'); continue; }
      if (codigos.has(codigo)) { error(`El código ${codigo} está repetido en el archivo`); continue; }
      codigos.add(codigo); // aunque la fila tenga otro error, ese código "viene" en el Excel
      if (!nombre || !norm(nombre)) { error('Falta la descripción'); continue; }
      const nn = norm(nombre);
      if (nombres.has(nn)) { error('Hay otra fila con la misma descripción'); continue; }
      const cat = vacio(e.categoria) ? null : B.categoria(e.categoria);
      let fc = null;
      if (!vacio(e.factor_compra)) {
        const v = typeof e.factor_compra === 'number' ? e.factor_compra : U.parseNumeroAR(String(e.factor_compra).trim());
        if (v === null || !(v > 0) || v > 100000) { error(`Unidades por caja: "${e.factor_compra}" no es un número mayor a cero`); continue; }
        fc = r3(v);
      }
      f.extra = { unidad: C.texto(e.unidad, 20), unidad_compra: C.texto(e.unidad_compra, 20), factor_compra: fc };
      const ex = porCodigo.get(codigo);
      const otro = porNombre.get(nn);
      if (ex) {
        if (otro && Number(otro.id) !== Number(ex.id)) { error(`Ya hay otro producto llamado "${otro.nombre}" (${otro.codigo_externo ? `código ${otro.codigo_externo}` : 'sin código: vinculalo desde Catálogo'})`); continue; }
        f.producto_id = Number(ex.id); f.categoria = cat || ex.categoria;
        const cambios = [];
        if (ex.nombre !== nombre) cambios.push(`nombre: "${ex.nombre}" → "${nombre}"`);
        if (f.categoria !== ex.categoria) cambios.push(`categoría: ${ex.categoria} → ${f.categoria}`);
        if (Number(ex.activo) !== 1) cambios.push('vuelve a estar activo');
        f.estado = cambios.length ? 'actualiza' : 'igual'; f.detalle = cambios.join(' · ') || 'Sin cambios';
      } else if (otro) {
        if (otro.codigo_externo || otro.vinculado_a != null) { error(`Ese nombre ya lo usa otro producto (${otro.codigo_externo ? `código ${otro.codigo_externo}` : 'duplicado vinculado'})`); continue; }
        // Mismo nombre que un producto que existía sin código: es el mismo.
        f.producto_id = Number(otro.id); f.categoria = cat || otro.categoria; f.vincula = true;
        f.estado = 'actualiza'; f.detalle = 'Ya existía sin código: se le pone este código (conserva su stock e historial)';
      } else {
        f.categoria = cat || 'Insumos';
        f.detalle = `Producto nuevo · ${f.categoria}`;
        const cerca = sinCodigo.map((s) => ({ s, v: parecido(s.nombre, nombre) })).sort((x, y) => y.v - x.v)[0];
        if (cerca && cerca.v >= 0.5) f.detalle += ` · se parece a "${cerca.s.nombre}", que no tiene código: si es el mismo, vinculalos después en Catálogo`;
      }
      nombres.add(nn);
      filas.push(f);
    }
    // Los que tienen código y ya no vienen en el Excel pasan a inactivos.
    const faltantes = todos.filter((t) => t.codigo_externo && t.vinculado_a == null && Number(t.activo) === 1 && !codigos.has(String(t.codigo_externo)));
    for (const t of faltantes) filas.push({ n: null, producto: t.nombre, codigo: t.codigo_externo, estado: 'inactiva', detalle: 'Ya no viene en el Excel: queda inactivo (conserva su stock e historial y se puede reactivar)', producto_id: Number(t.id) });
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    const resumen = { nuevas: cuenta('nueva'), actualizan: cuenta('actualiza'), iguales: cuenta('igual'), inactivas: cuenta('inactiva'), errores: cuenta('error') };
    const salida = filas.map(({ extra, vincula, categoria, ...f }) => f);
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas: salida, resumen }); return; }
    // Si el archivo no tiene ninguna fila válida no se toca nada (así un
    // archivo equivocado no deja todo el catálogo inactivo).
    if (!(resumen.nuevas + resumen.actualizan + resumen.iguales)) fail('El archivo no tiene ninguna fila válida: no se cambió nada');
    try {
      await db.transaction(async (tx) => {
        for (const f of filas) {
          if (f.estado === 'nueva') {
            const id = await B.crearProducto(tx, { nombre: f.producto, categoria: f.categoria, unidad: f.extra.unidad || 'un.', codigo_externo: f.codigo }, user.id);
            if (f.extra.unidad_compra || f.extra.factor_compra) await tx.run('UPDATE inv_productos SET unidad_compra = ?, factor_compra = ? WHERE id = ?', [f.extra.unidad_compra, f.extra.factor_compra, id]);
          } else if (f.estado === 'actualiza') {
            // Solo nombre y categoría (y el código, si se vincula). Nunca el stock ni las asignaciones.
            await tx.run('UPDATE inv_productos SET nombre = ?, nombre_norm = ?, categoria = ?, codigo_externo = ?, activo = 1, updated_by = ?, updated_at = ? WHERE id = ?', [f.producto, norm(f.producto), f.categoria, f.codigo, user.id, C.nowIso(), f.producto_id]);
          } else if (f.estado === 'inactiva') {
            await tx.run('UPDATE inv_productos SET activo = 0, updated_by = ?, updated_at = ? WHERE id = ?', [user.id, C.nowIso(), f.producto_id]);
          }
        }
        if (suc) await guardarMapeo(tx, suc.id, 'catalogo', b.mapeo, CAMPOS_CATALOGO, user.id);
      });
    } catch (e) {
      if (C.isUniqueViolation(e)) fail('Dos productos quedarían con el mismo nombre o código. Revisá el archivo y volvé a intentar: no se cambió nada.', 409);
      throw e;
    }
    await C.registrar(req, 'inv_catalogo_importar', 'inv_producto', null, `Catálogo: ${resumen.nuevas} nuevos, ${resumen.actualizan} actualizados, ${resumen.inactivas} inactivos, ${resumen.errores} con error`);
    res.json({ ok: true, filas: salida, resumen });
  }));

  router.post('/api/inventario/catalogo/:id/reactivar', gestiona(async (req, res, user) => {
    const p = await B.exigirProducto(req.params.id);
    if (p.vinculado_a != null) fail('Ese producto es un duplicado ya vinculado: no se reactiva', 409);
    await db.run('UPDATE inv_productos SET activo = 1, updated_by = ?, updated_at = ? WHERE id = ?', [user.id, C.nowIso(), p.id]);
    await C.registrar(req, 'inv_producto_reactivar', 'inv_producto', p.id, p.nombre);
    res.json({ ok: true });
  }));

  // Vincular un producto sin código con su producto del catálogo. El que ya
  // existía conserva su stock e historial y toma el código, el nombre y la
  // categoría del catálogo. El duplicado que creó la importación queda
  // inactivo y marcado (no se borra).
  router.post('/api/inventario/catalogo/:id/vincular', gestiona(async (req, res, user) => {
    const a = await B.exigirProducto(req.params.id);
    const d = await B.exigirProducto((req.body || {}).destino_id);
    if (Number(a.id) === Number(d.id)) fail('Elegí otro producto');
    if (a.codigo_externo) fail(`"${a.nombre}" ya tiene código (${a.codigo_externo})`, 409);
    if (a.vinculado_a != null || d.vinculado_a != null) fail('Ese producto ya fue vinculado', 409);
    if (!d.codigo_externo) fail(`"${d.nombre}" no tiene código`);
    // El del catálogo tiene que estar "vacío": recién importado, sin stock ni movimientos.
    const usos = [
      ['SELECT COUNT(*) AS n FROM inv_planilla_items WHERE producto_id = ? AND cantidad != 0', 'stock en una planilla'],
      ['SELECT COUNT(*) AS n FROM inv_planilla_ingresos WHERE producto_id = ? AND cantidad != 0', 'ingresos en Candy'],
      ['SELECT COUNT(*) AS n FROM inv_conteo_items WHERE producto_id = ?', 'conteos guardados'],
      ['SELECT COUNT(*) AS n FROM inv_transferencia_items WHERE producto_id = ?', 'transferencias'],
      ['SELECT COUNT(*) AS n FROM inv_lotes WHERE producto_id = ?', 'lotes de vencimiento'],
      ['SELECT COUNT(*) AS n FROM inv_desperdicios WHERE producto_id = ?', 'desperdicios'],
      ['SELECT COUNT(*) AS n FROM inv_ventas WHERE producto_id = ?', 'ventas cargadas'],
      ['SELECT COUNT(*) AS n FROM inv_ventas_alias WHERE producto_id = ?', 'asociaciones de ventas'],
      ['SELECT COUNT(*) AS n FROM inv_pedido_items WHERE producto_id = ?', 'pedidos'],
    ];
    for (const [sql, que] of usos) {
      const r = await db.get(sql, [d.id]);
      if (Number(r.n) > 0) fail(`"${d.nombre}" (código ${d.codigo_externo}) ya tiene ${que}: no se puede vincular automáticamente porque se mezclarían los dos historiales.`, 409);
    }
    await db.transaction(async (tx) => {
      // Las planillas donde ya se había asignado el del catálogo pasan al producto que queda.
      const asign = await tx.all('SELECT pl.* FROM inv_planilla_productos pp JOIN inv_planillas pl ON pl.id = pp.planilla_id WHERE pp.producto_id = ?', [d.id]);
      for (const pl of asign) await B.asignar(tx, pl, a.id, user.id);
      await tx.run('DELETE FROM inv_planilla_productos WHERE producto_id = ?', [d.id]);
      await tx.run('DELETE FROM inv_planilla_items WHERE producto_id = ?', [d.id]);
      await tx.run('DELETE FROM inv_planilla_ingresos WHERE producto_id = ?', [d.id]);
      await tx.run('UPDATE inv_cambios SET producto_id = ? WHERE producto_id = ?', [a.id, d.id]);
      const apodo = `${String(d.nombre).slice(0, 96)} (duplicado ${d.id})`;
      await tx.run('UPDATE inv_productos SET nombre = ?, nombre_norm = ?, codigo_externo = NULL, activo = 0, vinculado_a = ?, updated_by = ?, updated_at = ? WHERE id = ?', [apodo, norm(apodo), a.id, user.id, C.nowIso(), d.id]);
      await tx.run('UPDATE inv_productos SET nombre = ?, nombre_norm = ?, categoria = ?, codigo_externo = ?, unidad_compra = COALESCE(unidad_compra, ?), factor_compra = COALESCE(factor_compra, ?), updated_by = ?, updated_at = ? WHERE id = ?',
        [d.nombre, d.nombre_norm, d.categoria, d.codigo_externo, d.unidad_compra, d.factor_compra, user.id, C.nowIso(), a.id]);
    });
    await C.registrar(req, 'inv_producto_vincular', 'inv_producto', a.id, `"${a.nombre}" → código ${d.codigo_externo} (${d.nombre})`);
    res.json({ ok: true });
  }));

  // Mapeo de columnas recordado (catálogo o vencimientos) de un complejo.
  router.get('/api/inventario/importar/mapeo', ruta(async (req, res, user) => {
    const q = req.query || {};
    const suc = await C.exigirSucursal(user, q.sucursal_id);
    const tipo = ['catalogo', 'vencimientos'].includes(q.tipo) ? q.tipo : fail('Tipo de importación desconocido');
    res.json({ mapeo: await leerMapeo(suc.id, tipo) });
  }));

  // =================================================================
  // Vencimientos: importar desde Excel
  // =================================================================
  router.get('/api/inventario/lotes/plantilla', ruta(async (req, res) => {
    const { buildXlsxBuffer } = require('../xlsx-writer');
    const buf = buildXlsxBuffer([{ name: 'Vencimientos', rows: [['Código', 'Producto', 'Fecha de vencimiento', 'Cantidad', 'Lote', 'Nota']] }]);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="plantilla-vencimientos.xlsx"',
      'Content-Length': buf.length,
    });
    res.end(buf);
  }));

  // filas ya mapeadas: { codigo, producto, vencimiento, cantidad, lote, nota }.
  // asociaciones: { nº de fila: producto_id } para las que no se reconocen.
  router.post('/api/inventario/lotes/importar', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const modo = b.modo === 'reemplazar' ? 'reemplazar' : 'sumar';
    const entrada = Array.isArray(b.filas) ? b.filas.slice(0, 5000) : [];
    if (!entrada.length) fail('No hay filas para importar');
    const hoy = C.hoy();
    const prods = await db.all('SELECT id, nombre, nombre_norm, codigo_externo, unidad FROM inv_productos WHERE activo = 1 AND vinculado_a IS NULL');
    const porId = new Map(prods.map((p) => [Number(p.id), p]));
    const porCodigo = new Map(prods.filter((p) => p.codigo_externo).map((p) => [String(p.codigo_externo), p]));
    const porNombre = new Map(prods.map((p) => [p.nombre_norm, p]));
    const asoc = b.asociaciones && typeof b.asociaciones === 'object' ? b.asociaciones : {};
    const activos = await db.all("SELECT id, producto_id, fecha_venc, lote FROM inv_lotes WHERE sucursal_id = ? AND estado = 'activo'", [suc.id]);
    const clave = (pid, fecha, lote) => `${pid}|${fecha}|${norm(lote || '')}`;
    const cargados = new Set(activos.map((l) => clave(l.producto_id, l.fecha_venc, l.lote)));
    const filas = []; const vistos = new Set();
    for (let i = 0; i < entrada.length; i += 1) {
      const e = entrada[i] || {};
      const codigo = codigoDe(e.codigo); const nombre = C.texto(e.producto, 120) || '';
      const f = { n: i + 1, producto: nombre || codigo || '', codigo, estado: 'nueva', detalle: '', producto_id: null, aviso: false };
      const error = (msg) => { f.estado = 'error'; f.detalle = msg; filas.push(f); };
      if (!codigo && !nombre) { error('Falta el código o el producto'); continue; }
      const venc = aFecha(e.vencimiento);
      if (venc === null) { error('Falta la fecha de vencimiento'); continue; }
      if (venc === 'invalida') { error(`"${e.vencimiento}" no es una fecha (usá dd/mm/aaaa o aaaa-mm-dd)`); continue; }
      if (vacio(e.cantidad)) { error('Falta la cantidad'); continue; }
      const n = typeof e.cantidad === 'number' ? e.cantidad : U.parseNumeroAR(String(e.cantidad).trim());
      if (n === null || !Number.isFinite(n) || n < 0 || n > 100000000) { error(`La cantidad "${e.cantidad}" no es un número`); continue; }
      f.cantidad = r3(n); f.vencimiento = venc; f.lote = C.texto(e.lote, 60); f.nota = C.texto(e.nota, 200);
      const elegido = C.entero(asoc[f.n]);
      const p = (elegido && porId.get(elegido)) || (codigo && porCodigo.get(codigo)) || (nombre && porNombre.get(norm(nombre))) || null;
      if (!p) { f.estado = 'sin_producto'; f.detalle = `${codigo ? `El código ${codigo} no está en el catálogo` : 'No se reconoce el producto'}: elegí a cuál corresponde`; filas.push(f); continue; }
      f.producto_id = Number(p.id); f.producto = p.nombre;
      const k = clave(p.id, venc, f.lote);
      if (vistos.has(k)) { f.estado = 'igual'; f.detalle = 'Mismo lote y fecha repetidos en el archivo: no se duplica'; filas.push(f); continue; }
      vistos.add(k);
      if (modo === 'sumar' && cargados.has(k)) { f.estado = 'igual'; f.detalle = 'Ese lote ya estaba cargado con la misma fecha: no se duplica'; filas.push(f); continue; }
      const est = B.estadoLote(venc, hoy);
      f.estado_lote = est.estado;
      f.aviso = est.estado === 'vencido';
      f.detalle = `${U.fmtNumero(f.cantidad)} ${p.unidad} · vence el ${diaLargo(venc)}${f.lote ? ` · lote ${f.lote}` : ''}${est.estado === 'vencido' ? ` · YA VENCIDO (${est.texto.toLowerCase()})` : est.estado === 'critico' ? ' · crítico (15 días o menos)' : est.estado === 'atencion' ? ' · atención (30 días o menos)' : ''}`;
      filas.push(f);
    }
    const validas = filas.filter((f) => f.estado === 'nueva');
    const productos = [...new Set(validas.map((f) => f.producto_id))];
    const reemplazan = modo === 'reemplazar' ? activos.filter((l) => productos.includes(Number(l.producto_id))).length : 0;
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    const resumen = { nuevas: validas.length, actualizan: 0, iguales: cuenta('igual'), sin_producto: cuenta('sin_producto'), errores: cuenta('error'), vencidos: validas.filter((f) => f.aviso).length, reemplazan };
    const salida = filas.map(({ cantidad, vencimiento, lote, nota, estado_lote, ...f }) => f);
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

module.exports = { register, aFecha, parecido };
