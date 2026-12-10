// ---------------------------------------------------------------------
// Módulo Inventario: inicio, desperdicios, vencimientos (lotes), notas del
// equipo y avisos de vencimientos críticos.
// ---------------------------------------------------------------------
const B = require('./base');
const { C, db, U, fail, ruta, norm } = B;
const { cantidadesVigentes } = require('./planillas');
const { validateImageDataUrl } = require('../image-validate');

const puedeGestionar = (user) => B.roles.INV_MANAGE_ROLES.includes(user.role);

// Lotes activos de uno o más complejos, con su estado calculado.
async function lotesActivos(ids, hoy = C.hoy()) {
  if (!ids.length) return [];
  const rows = await db.all(
    `SELECT l.id, l.producto_id, l.sucursal_id, l.planilla_id, l.fecha_venc, l.cantidad, l.nota, l.lote, p.codigo_externo AS codigo, p.nombre AS producto, p.categoria, p.unidad, pl.nombre AS planilla
     FROM inv_lotes l JOIN inv_productos p ON p.id = l.producto_id LEFT JOIN inv_planillas pl ON pl.id = l.planilla_id
     WHERE l.estado = 'activo' AND l.sucursal_id IN (${C.marcas(ids.length)}) ORDER BY l.fecha_venc, l.id`, ids);
  const cfg = await B.configVenc();
  return rows.map((l) => ({ ...l, id: Number(l.id), producto_id: Number(l.producto_id), sucursal_id: Number(l.sucursal_id), cantidad: Number(l.cantidad), ...B.estadoLote(l.fecha_venc, hoy, cfg) }));
}

// Notificación diaria (una por complejo y por día) cuando hay lotes
// críticos o vencidos, a los roles con acceso a Inventario de ese complejo.
// "sufijo" permite un aviso más en el mismo día (lo usa la importación de
// vencimientos cuando entran lotes críticos o vencidos).
async function generarAvisos(ids, hoy = C.hoy(), sufijo = '') {
  let creadas = 0;
  for (const sid of ids) {
    const clave = `inv:venc:${sid}:${hoy}${sufijo}`;
    if (await db.get('SELECT 1 AS x FROM inv_avisos WHERE clave = ?', [clave])) continue;
    const lotes = await lotesActivos([sid], hoy);
    const crit = lotes.filter((l) => l.estado === 'critico'); const venc = lotes.filter((l) => l.estado === 'vencido');
    if (!crit.length && !venc.length) continue;
    const destino = await C.destinatarios(sid, B.INV);
    try {
      await db.transaction(async (tx) => {
        let nid = null;
        if (destino.length) {
          const partes = [crit.length ? `${crit.length} ${crit.length === 1 ? 'lote vence' : 'lotes vencen'} en 15 días o menos` : null, venc.length ? `${venc.length} ${venc.length === 1 ? 'lote ya venció' : 'lotes ya vencieron'}` : null].filter(Boolean);
          const n = await tx.run("INSERT INTO notifications (sender_id, title, body, category, link_url, sucursal_id) VALUES (NULL, ?, ?, 'inventario', ?, ?)",
            [`Vencimientos: ${partes.join(' y ')}`, `Vender primero: ${[...venc, ...crit].slice(0, 6).map((l) => `${l.producto} (${U.fechaCorta(l.fecha_venc, hoy)})`).join(', ')}${crit.length + venc.length > 6 ? '…' : ''}.`, `/inventario.html?vista=vencimientos&complejo=${sid}`, sid]);
          nid = n.lastInsertRowid;
          for (const uid of destino) await tx.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [nid, uid]);
        }
        await tx.run('INSERT INTO inv_avisos (clave, sucursal_id, notification_id) VALUES (?, ?, ?)', [clave, sid, nid]);
      });
      if (destino.length) creadas += 1;
    } catch (e) { if (!C.isUniqueViolation(e)) throw e; }
  }
  return creadas;
}
// Aviso cuando un lote entra en "Próximo" (60 días, o lo configurado): una
// sola vez por lote (clave inv:prox:<lote> en inv_avisos). Se agrupan en una
// notificación por complejo con los lotes que entraron desde el último aviso.
async function avisosProximos(ids, hoy = C.hoy()) {
  let creadas = 0;
  const cfg = await B.configVenc();
  for (const sid of ids) {
    const lotes = (await lotesActivos([sid], hoy)).filter((l) => l.estado === 'proximo');
    if (!lotes.length) continue;
    const ya = new Set((await db.all(`SELECT clave FROM inv_avisos WHERE clave IN (${C.marcas(lotes.length)})`, lotes.map((l) => `inv:prox:${l.id}`))).map((r) => r.clave));
    const nuevos = lotes.filter((l) => !ya.has(`inv:prox:${l.id}`));
    if (!nuevos.length) continue;
    const destino = await C.destinatarios(sid, B.INV);
    try {
      await db.transaction(async (tx) => {
        let nid = null;
        if (destino.length) {
          const n = await tx.run("INSERT INTO notifications (sender_id, title, body, category, link_url, sucursal_id) VALUES (NULL, ?, ?, 'inventario', ?, ?)",
            [`Vencimientos: ${nuevos.length} ${nuevos.length === 1 ? 'lote entra' : 'lotes entran'} en los próximos ${cfg.proximo} días`,
              `Para ir planificando: ${nuevos.slice(0, 6).map((l) => `${l.producto} (${U.fechaCorta(l.fecha_venc, hoy)})`).join(', ')}${nuevos.length > 6 ? '…' : ''}.`,
              `/inventario.html?vista=vencimientos&complejo=${sid}&estado=proximo`, sid]);
          nid = n.lastInsertRowid;
          for (const uid of destino) await tx.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [nid, uid]);
        }
        for (const l of nuevos) await tx.run('INSERT INTO inv_avisos (clave, sucursal_id, notification_id) VALUES (?, ?, ?)', [`inv:prox:${l.id}`, sid, nid]);
      });
      if (destino.length) creadas += 1;
    } catch (e) { if (!C.isUniqueViolation(e)) throw e; }
  }
  return creadas;
}

function startAvisosJob() {
  const run = async () => { const s = await db.all('SELECT id FROM sucursales WHERE is_system = 0'); const ids = s.map((x) => Number(x.id)); return (await generarAvisos(ids)) + (await avisosProximos(ids)); };
  const seguro = () => run().then((n) => { if (n) console.log(`[inventario] ${n} aviso(s) de vencimientos`); }).catch((e) => console.error('[inventario] avisos:', e.message));
  setTimeout(seguro, 25 * 1000).unref();
  setInterval(seguro, 6 * 60 * 60 * 1000).unref();
}

function register(router) {
  // Cantidad de lotes críticos (para el globito del menú).
  router.get('/api/inventario/menu', ruta(async (req, res, user) => {
    const ids = (await C.sucursalesPermitidas(user)).map((s) => Number(s.id));
    const lotes = await lotesActivos(ids);
    res.json({ criticos: lotes.filter((l) => l.estado === 'critico' || l.estado === 'vencido').length });
  }));

  // ---------------- Inicio ----------------
  router.get('/api/inventario/inicio', ruta(async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const hoy = C.hoy();
    await generarAvisos([suc.id], hoy).catch((e) => console.error('[inventario] avisos:', e.message));
    await avisosProximos([suc.id], hoy).catch((e) => console.error('[inventario] avisos próximos:', e.message));
    const [{ planillas, items, conteos }, lotes, desp, ultimos] = await Promise.all([
      cantidadesVigentes([suc.id]),
      lotesActivos([suc.id], hoy),
      db.all('SELECT fecha, categoria, cantidad, unidad FROM inv_desperdicios WHERE sucursal_id = ? AND fecha >= ?', [suc.id, U.sumarDias(hoy, -6)]),
      db.all(`SELECT c.planilla_id, c.created_at, u.name AS por FROM inv_cambios c LEFT JOIN users u ON u.id = c.created_by
              WHERE c.sucursal_id = ? AND c.id IN (SELECT MAX(id) FROM inv_cambios WHERE sucursal_id = ? GROUP BY planilla_id)`, [suc.id, suc.id]),
    ]);
    const ultCambio = new Map(ultimos.map((u) => [Number(u.planilla_id), u]));
    const enStock = new Set();
    for (const p of planillas) for (const [pid, c] of items.get(Number(p.id))) if (c > 0) enStock.add(pid);
    const tarjetas = planillas.map((p) => {
      const n = items.get(Number(p.id)).size;
      const base = { id: Number(p.id), nombre: p.nombre, tipo: p.tipo, clase: p.clase, productos: n };
      if (p.tipo === 'diaria') {
        const c = conteos.get(Number(p.id));
        return { ...base, al_dia: !!c && c.fecha === hoy, ultimo: c ? { fecha: c.fecha, en: c.guardado_en, por: c.por } : null };
      }
      const u = ultCambio.get(Number(p.id));
      return { ...base, al_dia: true, ultimo: u ? { en: u.created_at, por: u.por } : null };
    });
    const diarias = tarjetas.filter((t) => t.tipo === 'diaria');
    const hoyDesp = desp.filter((d) => d.fecha === hoy);
    const porCat = {};
    for (const d of hoyDesp) { const k = d.categoria || 'Otros'; porCat[k] = (porCat[k] || 0) + 1; }
    const serie = Array.from({ length: 7 }, (_, i) => { const f = U.sumarDias(hoy, i - 6); return { fecha: f, v: desp.filter((d) => d.fecha === f).length }; });
    res.json({
      hoy, complejo: suc, planillas: tarjetas,
      kpis: {
        candy: { guardadas: diarias.filter((t) => t.al_dia).length, total: diarias.length, ultima: diarias.filter((t) => t.ultimo).map((t) => t.ultimo).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))[0] || null },
        productos: { total: enStock.size, planillas: planillas.length },
        desperdicio: { registros: hoyDesp.length, por_categoria: porCat, serie },
        vencimientos: { criticos: lotes.filter((l) => l.estado === 'critico').length, atencion: lotes.filter((l) => l.estado === 'atencion').length, proximos: lotes.filter((l) => l.estado === 'proximo').length, dias: await B.configVenc(), vencidos: lotes.filter((l) => l.estado === 'vencido').length },
      },
    });
  }));

  // ---------------- Desperdicios ----------------
  router.get('/api/inventario/desperdicios', ruta(async (req, res, user) => {
    const q = req.query || {};
    const suc = await C.exigirSucursal(user, q.sucursal_id);
    const hoy = C.hoy();
    const from = q.from && U.esFecha(String(q.from)) ? String(q.from) : U.sumarDias(hoy, -6);
    const to = q.to && U.esFecha(String(q.to)) ? String(q.to) : hoy;
    const where = ['d.sucursal_id = ?', 'd.fecha >= ?', 'd.fecha <= ?']; const params = [suc.id, from, to];
    if (q.categoria) { where.push('d.categoria = ?'); params.push(String(q.categoria)); }
    if (C.entero(q.usuario)) { where.push('d.cargado_por = ?'); params.push(C.entero(q.usuario)); }
    if (q.en_planilla === '1' || q.en_planilla === '0') { where.push('d.en_planilla_fisica = ?'); params.push(Number(q.en_planilla)); }
    const rows = await db.all(
      `SELECT d.id, d.fecha, d.hora, d.producto_id, d.producto_texto, d.cantidad, d.unidad, d.categoria, d.clasificacion, d.motivo, d.nota, d.en_planilla_fisica, d.cargado_por, d.lote_id, u.name AS por
       FROM inv_desperdicios d LEFT JOIN users u ON u.id = d.cargado_por WHERE ${where.join(' AND ')} ORDER BY d.fecha DESC, d.id DESC LIMIT 2000`, params);
    const quienes = await db.all('SELECT DISTINCT u.id, u.name FROM inv_desperdicios d JOIN users u ON u.id = d.cargado_por WHERE d.sucursal_id = ? ORDER BY u.name', [suc.id]);
    const cats = await db.all('SELECT DISTINCT categoria FROM inv_desperdicios WHERE sucursal_id = ? AND categoria IS NOT NULL ORDER BY categoria', [suc.id]);
    const serieRows = await db.all('SELECT fecha, COUNT(*) AS n FROM inv_desperdicios WHERE sucursal_id = ? AND fecha >= ? GROUP BY fecha', [suc.id, U.sumarDias(hoy, -6)]);
    const serie = Array.from({ length: 7 }, (_, i) => { const f = U.sumarDias(hoy, i - 6); const r = serieRows.find((x) => x.fecha === f); return { fecha: f, v: r ? Number(r.n) : 0 }; });
    const items = rows.map((r) => ({ ...r, id: Number(r.id), cantidad: Number(r.cantidad), en_planilla_fisica: Number(r.en_planilla_fisica) === 1, puede_borrar: puedeGestionar(user) || (Number(r.cargado_por) === Number(user.id) && r.fecha === hoy) }));
    const porCategoria = {}; const porMotivo = {};
    for (const i of items) { porCategoria[i.categoria || 'Otros'] = (porCategoria[i.categoria || 'Otros'] || 0) + 1; porMotivo[i.motivo] = (porMotivo[i.motivo] || 0) + 1; }
    res.json({ hoy, from, to, items, usuarios: quienes.map((x) => ({ id: Number(x.id), name: x.name })), categorias: cats.map((c) => c.categoria), totales: { registros: items.length, por_categoria: porCategoria, por_motivo: porMotivo }, serie });
  }));

  function datosDesperdicio(b) {
    const texto = C.texto(b.producto, 120);
    if (!texto) fail('Escribí qué producto se desperdició');
    const cant = B.cantidad(b.cantidad, 'Cantidad');
    if (cant <= 0) fail('La cantidad tiene que ser mayor a cero');
    const motivo = B.MOTIVOS.find((m) => norm(m) === norm(b.motivo || '')) || 'Otro';
    return { texto, cant, unidad: C.texto(b.unidad, 20) || 'un.', categoria: b.categoria ? B.categoria(b.categoria) : null, clasificacion: b.clasificacion === 'insumo_contenido' ? 'insumo_contenido' : 'insumo', motivo, nota: C.texto(b.nota, 200), enPlanilla: b.en_planilla_fisica ? 1 : 0 };
  }

  router.post('/api/inventario/desperdicios', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const d = datosDesperdicio(b);
    const fecha = b.fecha ? C.fecha(b.fecha, 'Fecha', { futuro: false }) : C.hoy();
    // Si el texto coincide con un producto del catálogo, queda vinculado.
    const prod = await B.buscarProducto(db, d.texto, null);
    const r = await db.run(
      'INSERT INTO inv_desperdicios (sucursal_id, fecha, hora, producto_id, producto_texto, cantidad, unidad, categoria, clasificacion, motivo, nota, en_planilla_fisica, cargado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [suc.id, fecha, B.horaAR(), prod ? prod.id : null, prod ? prod.nombre : d.texto, d.cant, b.unidad ? d.unidad : (prod ? prod.unidad : d.unidad), d.categoria || (prod ? prod.categoria : null), d.clasificacion, d.motivo, d.nota, d.enPlanilla, user.id]);
    await C.registrar(req, 'inv_desperdicio_crear', 'inv_desperdicio', r.lastInsertRowid, `${suc.name}: ${d.cant} ${prod ? prod.nombre : d.texto} (${d.motivo})`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  async function exigirDesperdicio(user, rawId) {
    const d = await db.get('SELECT * FROM inv_desperdicios WHERE id = ?', [C.entero(rawId) || 0]);
    if (!d) fail('El registro no existe', 404);
    await C.exigirSucursal(user, d.sucursal_id);
    return d;
  }
  // Marcar "ya está en la planilla física" (o corregir un dato).
  router.patch('/api/inventario/desperdicios/:id', ruta(async (req, res, user) => {
    const d = await exigirDesperdicio(user, req.params.id);
    const b = req.body || {};
    const sets = ['updated_by = ?', 'updated_at = ?']; const params = [user.id, C.nowIso()];
    if ('en_planilla_fisica' in b) { sets.push('en_planilla_fisica = ?'); params.push(b.en_planilla_fisica ? 1 : 0); }
    if ('cantidad' in b) { const c = B.cantidad(b.cantidad); if (c <= 0) fail('La cantidad tiene que ser mayor a cero'); sets.push('cantidad = ?'); params.push(c); }
    if ('nota' in b) { sets.push('nota = ?'); params.push(C.texto(b.nota, 200)); }
    await db.run(`UPDATE inv_desperdicios SET ${sets.join(', ')} WHERE id = ?`, [...params, d.id]);
    await C.registrar(req, 'inv_desperdicio_editar', 'inv_desperdicio', d.id, d.producto_texto);
    res.json({ ok: true });
  }));
  router.delete('/api/inventario/desperdicios/:id', ruta(async (req, res, user) => {
    const d = await exigirDesperdicio(user, req.params.id);
    if (!puedeGestionar(user) && !(Number(d.cargado_por) === Number(user.id) && d.fecha === C.hoy())) fail('Solo podés borrar lo que cargaste hoy. Lo demás lo borra un supervisor o gerente.', 403);
    await db.run('DELETE FROM inv_desperdicios WHERE id = ?', [d.id]);
    await C.registrar(req, 'inv_desperdicio_borrar', 'inv_desperdicio', d.id, `${d.cantidad} ${d.producto_texto} del ${d.fecha}`);
    res.json({ ok: true });
  }));

  // ---------------- Vencimientos (lotes) ----------------
  router.get('/api/inventario/lotes', ruta(async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const hoy = C.hoy();
    const lotes = await lotesActivos([suc.id], hoy);
    const cuenta = (e) => lotes.filter((l) => l.estado === e).length;
    const pasados = await db.all(
      `SELECT l.id, l.fecha_venc, l.cantidad, l.cerrado_en, p.nombre AS producto, p.unidad, u.name AS por FROM inv_lotes l JOIN inv_productos p ON p.id = l.producto_id LEFT JOIN users u ON u.id = l.cerrado_por
       WHERE l.sucursal_id = ? AND l.estado = 'desperdicio' ORDER BY l.id DESC LIMIT 30`, [suc.id]);
    const dias = await B.configVenc();
    res.json({ hoy, dias, puede_configurar: B.roles.INV_CONFIG_ROLES.includes(user.role), lotes, kpis: { criticos: cuenta('critico'), atencion: cuenta('atencion'), proximos: cuenta('proximo'), ok: cuenta('ok'), vencidos: cuenta('vencido'), productos_ok: new Set(lotes.filter((l) => l.estado === 'ok').map((l) => l.producto_id)).size }, pasados_a_desperdicio: pasados.map((p) => ({ ...p, cantidad: Number(p.cantidad) })) });
  }));

  // Días de cada nivel (todos los complejos). Los cambia Gerencia, Dirección
  // y Administración (INV_CONFIG_ROLES); se valida acá.
  router.get('/api/inventario/config/vencimientos', ruta(async (req, res, user) => {
    res.json({ dias: await B.configVenc(), fabrica: B.VENC_DEFAULT, puede_configurar: B.roles.INV_CONFIG_ROLES.includes(user.role) });
  }));
  router.put('/api/inventario/config/vencimientos', ruta(async (req, res, user) => {
    if (!B.roles.INV_CONFIG_ROLES.includes(user.role)) fail('Solo Gerencia, Dirección o Administración cambian los días de aviso', 403);
    const b = req.body || {};
    const leer = (k, etiqueta) => { const n = Number(b[k]); if (!Number.isInteger(n) || n < 1 || n > 365) fail(`${etiqueta}: poné un número entero de días entre 1 y 365`); return n; };
    const v = { proximo: leer('proximo', 'Próximo'), atencion: leer('atencion', 'Atención'), critico: leer('critico', 'Crítico') };
    if (!(v.critico < v.atencion && v.atencion < v.proximo)) fail('Los días tienen que ir de menor a mayor: Crítico < Atención < Próximo');
    const ahora = C.nowIso();
    await db.transaction(async (tx) => {
      for (const [k, n] of Object.entries(v)) {
        const clave = `venc_${k}`;
        const ya = await tx.get('SELECT 1 AS x FROM inv_config WHERE clave = ?', [clave]);
        if (ya) await tx.run('UPDATE inv_config SET valor = ?, updated_by = ?, updated_at = ? WHERE clave = ?', [String(n), user.id, ahora, clave]);
        else await tx.run('INSERT INTO inv_config (clave, valor, updated_by, updated_at) VALUES (?, ?, ?, ?)', [clave, String(n), user.id, ahora]);
      }
    });
    B.olvidarConfigVenc();
    await C.registrar(req, 'inv_config_vencimientos', 'inv_config', null, `Próximo ${v.proximo}, Atención ${v.atencion}, Crítico ${v.critico} días`);
    res.json({ ok: true, dias: await B.configVenc() });
  }));

  router.post('/api/inventario/lotes', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const prod = await B.exigirProducto(b.producto_id);
    const planilla = b.planilla_id ? await B.exigirPlanilla(user, b.planilla_id) : null;
    if (planilla && Number(planilla.sucursal_id) !== suc.id) fail('La planilla no es de ese complejo');
    const venc = C.fecha(b.fecha_venc, 'Fecha de vencimiento');
    const cant = B.cantidad(b.cantidad, 'Cantidad');
    const r = await db.run('INSERT INTO inv_lotes (producto_id, sucursal_id, planilla_id, fecha_venc, cantidad, lote, nota, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [prod.id, suc.id, planilla ? planilla.id : null, venc, cant, C.texto(b.lote, 60), C.texto(b.nota, 200), user.id]);
    await C.registrar(req, 'inv_lote_crear', 'inv_lote', r.lastInsertRowid, `${suc.name}: ${prod.nombre}, ${cant} que vencen el ${venc}`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  async function exigirLote(user, rawId) {
    const l = await db.get('SELECT l.*, p.nombre AS producto, p.unidad, p.categoria FROM inv_lotes l JOIN inv_productos p ON p.id = l.producto_id WHERE l.id = ?', [C.entero(rawId) || 0]);
    if (!l) fail('El lote no existe', 404);
    await C.exigirSucursal(user, l.sucursal_id);
    return l;
  }
  router.patch('/api/inventario/lotes/:id', ruta(async (req, res, user) => {
    const l = await exigirLote(user, req.params.id);
    if (l.estado !== 'activo') fail('Ese lote ya está cerrado');
    const b = req.body || {};
    const venc = 'fecha_venc' in b ? C.fecha(b.fecha_venc, 'Fecha de vencimiento') : l.fecha_venc;
    const cant = 'cantidad' in b ? B.cantidad(b.cantidad, 'Cantidad') : Number(l.cantidad);
    // "Ya no queda" (se vendió o se usó): el lote se cierra sin pasar a desperdicio.
    const agotado = !!b.agotado;
    await db.run('UPDATE inv_lotes SET fecha_venc = ?, cantidad = ?, nota = ?, estado = ?, cerrado_por = ?, cerrado_en = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      [venc, cant, 'nota' in b ? C.texto(b.nota, 200) : l.nota, agotado ? 'agotado' : 'activo', agotado ? user.id : null, agotado ? C.nowIso() : null, user.id, C.nowIso(), l.id]);
    await C.registrar(req, agotado ? 'inv_lote_agotar' : 'inv_lote_editar', 'inv_lote', l.id, `${l.producto} (${l.fecha_venc})`);
    res.json({ ok: true });
  }));

  // "Pasar a desperdicio": solo un lote vencido. Crea el registro en
  // Desperdicios con motivo Vencido y cierra el lote.
  router.post('/api/inventario/lotes/:id/desperdicio', ruta(async (req, res, user) => {
    const l = await exigirLote(user, req.params.id);
    if (l.estado !== 'activo') fail('Ese lote ya se cerró', 409);
    const hoy = C.hoy();
    if (l.fecha_venc >= hoy) fail('Ese lote todavía no venció', 409);
    if (Number(l.cantidad) <= 0) fail('El lote no tiene cantidad: marcalo como "ya no queda"', 409);
    let id;
    await db.transaction(async (tx) => {
      const r = await tx.run(
        "INSERT INTO inv_desperdicios (sucursal_id, fecha, hora, producto_id, producto_texto, cantidad, unidad, categoria, clasificacion, motivo, nota, en_planilla_fisica, lote_id, cargado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'insumo', 'Vencido', ?, 0, ?, ?)",
        [l.sucursal_id, hoy, B.horaAR(), l.producto_id, l.producto, l.cantidad, l.unidad, l.categoria, `Lote que vencía el ${U.fechaCorta(l.fecha_venc, hoy)}`, l.id, user.id]);
      id = Number(r.lastInsertRowid);
      await tx.run("UPDATE inv_lotes SET estado = 'desperdicio', cerrado_por = ?, cerrado_en = ?, updated_by = ?, updated_at = ? WHERE id = ?", [user.id, C.nowIso(), user.id, C.nowIso(), l.id]);
    });
    await C.registrar(req, 'inv_lote_a_desperdicio', 'inv_lote', l.id, `${l.producto}: ${l.cantidad} vencidos el ${l.fecha_venc}`);
    res.json({ ok: true, desperdicio_id: id });
  }));

  router.delete('/api/inventario/lotes/:id', ruta(async (req, res, user) => {
    const l = await exigirLote(user, req.params.id);
    if (!puedeGestionar(user) && Number(l.created_by) !== Number(user.id)) fail('Ese lote lo cargó otra persona: lo borra un supervisor o gerente', 403);
    await db.run('DELETE FROM inv_lotes WHERE id = ?', [l.id]);
    await C.registrar(req, 'inv_lote_borrar', 'inv_lote', l.id, `${l.producto} (${l.fecha_venc})`);
    res.json({ ok: true });
  }));

  // ---------------- Notas del equipo ----------------
  const COLORES = ['azul', 'violeta', 'verde', 'ambar', 'rojo', 'gris'];
  router.get('/api/inventario/notas', ruta(async (req, res, user) => {
    const q = req.query || {};
    const suc = await C.exigirSucursal(user, q.sucursal_id);
    const [carpetas, todas] = await Promise.all([
      db.all('SELECT id, nombre FROM inv_carpetas WHERE sucursal_id = ? ORDER BY nombre', [suc.id]),
      db.all(
        `SELECT n.id, n.carpeta_id, n.titulo, n.texto, n.busqueda, n.color, n.fijada, n.adjunto_nombre, CASE WHEN n.adjunto_data_url IS NULL THEN 0 ELSE 1 END AS adjunto, n.autor_id, n.created_at, n.updated_at, u.name AS autor
         FROM inv_notas n LEFT JOIN users u ON u.id = n.autor_id WHERE n.sucursal_id = ? ORDER BY n.fijada DESC, n.id DESC`, [suc.id]),
    ]);
    const palabras = U.palabrasBusqueda(q.q || '');
    let notas = todas;
    if (q.carpeta === 'fijadas') notas = notas.filter((n) => Number(n.fijada) === 1);
    else if (q.carpeta === 'sin') notas = notas.filter((n) => n.carpeta_id == null);
    else if (C.entero(q.carpeta)) notas = notas.filter((n) => Number(n.carpeta_id) === C.entero(q.carpeta));
    if (palabras.length) notas = notas.filter((n) => palabras.every((w) => String(n.busqueda).includes(w)));
    res.json({
      carpetas: carpetas.map((c) => ({ id: Number(c.id), nombre: c.nombre, cantidad: todas.filter((n) => Number(n.carpeta_id) === Number(c.id)).length })),
      total: todas.length, fijadas: todas.filter((n) => Number(n.fijada) === 1).length, sin_carpeta: todas.filter((n) => n.carpeta_id == null).length,
      notas: notas.map((n) => ({ id: Number(n.id), carpeta_id: n.carpeta_id == null ? null : Number(n.carpeta_id), titulo: n.titulo, texto: n.texto, color: n.color, fijada: Number(n.fijada) === 1, adjunto: Number(n.adjunto) === 1, adjunto_nombre: n.adjunto_nombre, autor: n.autor, created_at: n.created_at, updated_at: n.updated_at, puede_editar: puedeGestionar(user) || Number(n.autor_id) === Number(user.id) })),
    });
  }));

  async function datosNota(user, b, sucursalId, actual) {
    const titulo = 'titulo' in b || !actual ? C.texto(b.titulo, 140) : actual.titulo;
    if (!titulo) fail('La nota necesita un título');
    const texto = 'texto' in b || !actual ? C.textoLargo(b.texto, 4000) : actual.texto;
    let carpetaId = actual ? actual.carpeta_id : null;
    if ('carpeta_id' in b) {
      carpetaId = null;
      if (b.carpeta_id) { const c = await db.get('SELECT id FROM inv_carpetas WHERE id = ? AND sucursal_id = ?', [C.entero(b.carpeta_id) || 0, sucursalId]); if (!c) fail('La carpeta no es de este complejo'); carpetaId = Number(c.id); }
    }
    let adjunto = actual ? actual.adjunto_data_url : null; let adjuntoNombre = actual ? actual.adjunto_nombre : null;
    if ('adjunto' in b) {
      if (!b.adjunto) { adjunto = null; adjuntoNombre = null; } else {
        const err = validateImageDataUrl(b.adjunto, { maxBytes: 3 * 1024 * 1024 });
        if (err) fail(err);
        adjunto = b.adjunto; adjuntoNombre = C.texto(b.adjunto_nombre, 120) || 'Foto adjunta';
      }
    }
    return { titulo, texto, carpetaId, color: COLORES.includes(b.color) ? b.color : (actual ? actual.color : 'azul'), fijada: 'fijada' in b ? (b.fijada ? 1 : 0) : (actual ? Number(actual.fijada) : 0), adjunto, adjuntoNombre, busqueda: `${norm(titulo)} ${norm(texto || '')}` };
  }
  router.post('/api/inventario/notas', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const d = await datosNota(user, b, suc.id, null);
    const r = await db.run('INSERT INTO inv_notas (sucursal_id, carpeta_id, titulo, texto, busqueda, color, fijada, adjunto_data_url, adjunto_nombre, autor_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [suc.id, d.carpetaId, d.titulo, d.texto, d.busqueda, d.color, d.fijada, d.adjunto, d.adjuntoNombre, user.id]);
    await C.registrar(req, 'inv_nota_crear', 'inv_nota', r.lastInsertRowid, `${suc.name}: ${d.titulo}`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));
  async function exigirNota(user, rawId, paraEditar) {
    const n = await db.get('SELECT * FROM inv_notas WHERE id = ?', [C.entero(rawId) || 0]);
    if (!n) fail('La nota no existe', 404);
    await C.exigirSucursal(user, n.sucursal_id);
    if (paraEditar && !puedeGestionar(user) && Number(n.autor_id) !== Number(user.id)) fail('Esa nota la escribió otra persona: la edita su autor o un supervisor o gerente', 403);
    return n;
  }
  router.patch('/api/inventario/notas/:id', ruta(async (req, res, user) => {
    const n = await exigirNota(user, req.params.id, true);
    const d = await datosNota(user, req.body || {}, n.sucursal_id, n);
    await db.run('UPDATE inv_notas SET carpeta_id = ?, titulo = ?, texto = ?, busqueda = ?, color = ?, fijada = ?, adjunto_data_url = ?, adjunto_nombre = ?, updated_by = ?, updated_at = ? WHERE id = ?',
      [d.carpetaId, d.titulo, d.texto, d.busqueda, d.color, d.fijada, d.adjunto, d.adjuntoNombre, user.id, C.nowIso(), n.id]);
    await C.registrar(req, 'inv_nota_editar', 'inv_nota', n.id, d.titulo);
    res.json({ ok: true });
  }));
  router.delete('/api/inventario/notas/:id', ruta(async (req, res, user) => {
    const n = await exigirNota(user, req.params.id, true);
    await db.run('DELETE FROM inv_notas WHERE id = ?', [n.id]);
    await C.registrar(req, 'inv_nota_borrar', 'inv_nota', n.id, n.titulo);
    res.json({ ok: true });
  }));
  router.get('/api/inventario/notas/:id/adjunto', ruta(async (req, res, user) => {
    const n = await exigirNota(user, req.params.id, false);
    res.json({ adjunto: n.adjunto_data_url || null, nombre: n.adjunto_nombre || null });
  }));
  router.post('/api/inventario/carpetas', ruta(async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const nombre = C.texto(b.nombre, 40);
    if (!nombre) fail('La carpeta necesita un nombre');
    const otras = await db.all('SELECT nombre FROM inv_carpetas WHERE sucursal_id = ?', [suc.id]);
    if (otras.some((c) => norm(c.nombre) === norm(nombre))) fail(`Ya hay una carpeta "${nombre}"`, 409);
    const r = await db.run('INSERT INTO inv_carpetas (sucursal_id, nombre, created_by) VALUES (?, ?, ?)', [suc.id, nombre, user.id]);
    await C.registrar(req, 'inv_carpeta_crear', 'inv_carpeta', r.lastInsertRowid, `${suc.name}: ${nombre}`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));
  router.patch('/api/inventario/carpetas/:id', ruta(async (req, res, user) => {
    const c = await db.get('SELECT * FROM inv_carpetas WHERE id = ?', [C.entero(req.params.id) || 0]);
    if (!c) fail('La carpeta no existe', 404);
    await C.exigirSucursal(user, c.sucursal_id);
    const nombre = C.texto((req.body || {}).nombre, 40);
    if (!nombre) fail('La carpeta necesita un nombre');
    const otras = await db.all('SELECT nombre FROM inv_carpetas WHERE sucursal_id = ? AND id != ?', [c.sucursal_id, c.id]);
    if (otras.some((x) => norm(x.nombre) === norm(nombre))) fail(`Ya hay una carpeta "${nombre}"`, 409);
    await db.run('UPDATE inv_carpetas SET nombre = ? WHERE id = ?', [nombre, c.id]);
    await C.registrar(req, 'inv_carpeta_renombrar', 'inv_carpeta', c.id, `${c.nombre} → ${nombre}`);
    res.json({ ok: true });
  }));
}

module.exports = { avisosProximos, register, lotesActivos, generarAvisos, startAvisosJob };
