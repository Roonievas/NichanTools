// ---------------------------------------------------------------------
// Módulo Proyección: Anomalías por sala y Pósters / banners.
// Permisos: los mismos de Proyección para ver y cargar; borrar, solo
// Directora, Admin y Gerentes (PROY_BORRA_ROLES).
// ---------------------------------------------------------------------
const C = require('./core');
const { db, roles, U, fail, ruta } = C;

const VIEW = roles.PROY_VIEW_ROLES;
const EDIT = roles.PROY_EDIT_ROLES;
const BORRA = roles.PROY_BORRA_ROLES;
const DIAS_EN_CARTEL = 28;

// Etapa de un póster: la que se eligió a mano o, si no, la que sale de la
// fecha de estreno (sin fecha o futura: próximos; hasta 28 días después del
// estreno: en cartel; más viejo: pasados).
function etapaPoster(p, hoy) {
  if (p.etapa) return p.etapa;
  if (!p.fecha_estreno || p.fecha_estreno > hoy) return 'proximos';
  return U.diasEntre(p.fecha_estreno, hoy) <= DIAS_EN_CARTEL ? 'cartel' : 'pasados';
}
function hora(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})[:.h](\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) fail('La hora no es válida (por ejemplo 21:35)');
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}
function fechaLibre(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return 'invalida';
}

function register(router) {
  // ---------------- Anomalías ----------------
  router.get('/api/proyeccion/anomalias', ruta(VIEW, async (req, res, user) => {
    const suc = await C.exigirSucursal(user, (req.query || {}).sucursal_id);
    const [salas, rows] = await Promise.all([
      db.all('SELECT id, numero, nombre FROM proy_salas WHERE sucursal_id = ? AND activa = 1 ORDER BY numero', [suc.id]),
      db.all(`SELECT a.*, s.nombre AS sala, s.numero AS sala_numero, ur.name AS resolvio FROM proy_anomalias a JOIN proy_salas s ON s.id = a.sala_id LEFT JOIN users ur ON ur.id = a.resuelta_por
              WHERE a.sucursal_id = ? ORDER BY a.fecha DESC, a.hora DESC, a.id DESC LIMIT 1500`, [suc.id]),
    ]);
    const veces = new Map();
    for (const r of rows) if (r.persistente_de) veces.set(Number(r.persistente_de), (veces.get(Number(r.persistente_de)) || 0) + 1);
    const item = (a) => ({
      id: Number(a.id), sala_id: Number(a.sala_id), sala: a.sala, sala_numero: Number(a.sala_numero), fecha: a.fecha, hora: a.hora, que_paso: a.que_paso, como_se_soluciono: a.como_se_soluciono,
      anotado_por: a.anotado_por, persistente: Number(a.persistente) === 1, persistente_de: a.persistente_de == null ? null : Number(a.persistente_de), estado: a.estado,
      resuelta_fecha: a.resuelta_fecha, resuelta_comentario: a.resuelta_comentario, resolvio: a.resolvio, veces: 1 + (veces.get(Number(a.id)) || 0),
    });
    const todos = rows.map(item);
    // Persistentes: una por problema (las repeticiones se cuentan en "veces").
    const persistentes = todos.filter((a) => a.persistente && !a.persistente_de)
      .sort((x, y) => ((x.estado === 'resuelta') - (y.estado === 'resuelta')) || String(y.fecha).localeCompare(String(x.fecha)));
    const abiertas = (salaId) => persistentes.filter((a) => a.sala_id === salaId && a.estado !== 'resuelta').length;
    // Contador de cada sala: lo registrado en el mes actual (hora de
    // Argentina). "abiertas" = pendientes para el técnico (persistentes sin
    // resolver), que se muestran aparte con un punto rojo.
    const hoy = C.hoy(); const mes = hoy.slice(0, 7);
    res.json({
      hoy, mes,
      salas: salas.map((s) => ({ id: Number(s.id), numero: Number(s.numero), nombre: s.nombre, registros: todos.filter((a) => a.sala_id === Number(s.id)).length, este_mes: todos.filter((a) => a.sala_id === Number(s.id) && String(a.fecha).slice(0, 7) === mes).length, abiertas: abiertas(Number(s.id)) })),
      registros: todos, persistentes, pendientes: persistentes.filter((a) => a.estado !== 'resuelta'), puede_borrar: BORRA.includes(user.role),
    });
  }));

  router.post('/api/proyeccion/anomalias', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const sala = await db.get('SELECT id, nombre FROM proy_salas WHERE id = ? AND sucursal_id = ?', [C.entero(b.sala_id) || 0, suc.id]);
    if (!sala) fail('Elegí una sala de este complejo');
    const quePaso = C.textoLargo(b.que_paso, 1500);
    if (!quePaso) fail('Contá qué pasó');
    const fecha = C.fecha(b.fecha || C.hoy(), 'Fecha', { futuro: false });
    let de = null;
    if (b.persistente_de) {
      const raiz = await db.get('SELECT id, sala_id, estado FROM proy_anomalias WHERE id = ? AND sucursal_id = ? AND persistente = 1 AND persistente_de IS NULL', [C.entero(b.persistente_de) || 0, suc.id]);
      if (!raiz) fail('La anomalía persistente elegida no existe');
      if (raiz.estado === 'resuelta') fail('Esa anomalía ya fue resuelta por el técnico. Registrala como una nueva.');
      de = Number(raiz.id);
    }
    const persistente = b.persistente || de ? 1 : 0;
    const r = await db.run(
      'INSERT INTO proy_anomalias (sucursal_id, sala_id, fecha, hora, que_paso, como_se_soluciono, anotado_por, persistente, persistente_de, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [suc.id, sala.id, fecha, hora(b.hora), quePaso, C.textoLargo(b.como_se_soluciono, 1500), C.texto(b.anotado_por, 120) || user.name, persistente, de, user.id]);
    await C.registrar(req, 'proy_anomalia_crear', 'proy_anomalia', r.lastInsertRowid, `${suc.name} ${sala.nombre}${persistente ? ' (persistente)' : ''}: ${quePaso.slice(0, 80)}`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  async function exigirAnomalia(user, rawId) {
    const a = await db.get('SELECT * FROM proy_anomalias WHERE id = ?', [C.entero(rawId) || 0]);
    if (!a) fail('La anomalía no existe', 404);
    await C.exigirSucursal(user, a.sucursal_id);
    return a;
  }
  // Estado de una persistente: abierta, esperando al técnico o resuelta por
  // el técnico (con comentario y fecha).
  router.patch('/api/proyeccion/anomalias/:id', ruta(EDIT, async (req, res, user) => {
    const a = await exigirAnomalia(user, req.params.id);
    const b = req.body || {};
    const sets = ['updated_by = ?', 'updated_at = ?']; const params = [user.id, C.nowIso()];
    if ('que_paso' in b) { const t = C.textoLargo(b.que_paso, 1500); if (!t) fail('Contá qué pasó'); sets.push('que_paso = ?'); params.push(t); }
    if ('como_se_soluciono' in b) { sets.push('como_se_soluciono = ?'); params.push(C.textoLargo(b.como_se_soluciono, 1500)); }
    if ('estado' in b) {
      if (!Number(a.persistente) || a.persistente_de) fail('Solo las anomalías persistentes tienen estado');
      if (!['abierta', 'esperando_tecnico', 'resuelta'].includes(b.estado)) fail('Estado inválido');
      sets.push('estado = ?'); params.push(b.estado);
      if (b.estado === 'resuelta') {
        // El comentario es opcional: "Resuelta por el técnico" alcanza.
        const comentario = C.textoLargo(b.resuelta_comentario, 800) || null;
        sets.push('resuelta_fecha = ?', 'resuelta_comentario = ?', 'resuelta_por = ?');
        params.push(C.fecha(b.resuelta_fecha || C.hoy(), 'Fecha de resolución', { futuro: false }), comentario, user.id);
      } else { sets.push('resuelta_fecha = NULL', 'resuelta_comentario = NULL', 'resuelta_por = NULL'); }
    }
    await db.run(`UPDATE proy_anomalias SET ${sets.join(', ')} WHERE id = ?`, [...params, a.id]);
    await C.registrar(req, b.estado === 'resuelta' ? 'proy_anomalia_resolver' : 'proy_anomalia_editar', 'proy_anomalia', a.id, b.estado ? `estado: ${b.estado}` : 'edición');
    res.json({ ok: true });
  }));
  router.delete('/api/proyeccion/anomalias/:id', ruta(BORRA, async (req, res, user) => {
    const a = await exigirAnomalia(user, req.params.id);
    await db.run('DELETE FROM proy_anomalias WHERE id = ?', [a.id]);
    await C.registrar(req, 'proy_anomalia_borrar', 'proy_anomalia', a.id, `${a.fecha}: ${String(a.que_paso).slice(0, 80)}`);
    res.json({ ok: true });
  }));

  // ---------------- Pósters y banners ----------------
  router.get('/api/proyeccion/posters', ruta(VIEW, async (req, res, user) => {
    const q = req.query || {};
    const alcance = await C.exigirAlcance(user, q.sucursal_id);
    const hoy = C.hoy();
    if (!alcance.ids.length) { res.json({ hoy, items: [], cuentas: { proximos: 0, cartel: 0, pasados: 0 }, tipos: { todos: 0, poster: 0, banner: 0 }, categorias: [], puede_borrar: BORRA.includes(user.role) }); return; }
    const rows = await db.all(`SELECT p.*, s.name AS sucursal FROM proy_posters p JOIN sucursales s ON s.id = p.sucursal_id WHERE p.sucursal_id IN (${C.marcas(alcance.ids.length)})`, alcance.ids);
    let items = rows.map((p) => ({ id: Number(p.id), sucursal_id: Number(p.sucursal_id), sucursal: p.sucursal, pelicula: p.pelicula, tipo: p.tipo, cantidad: p.cantidad, categoria: p.categoria, fecha_ingreso: p.fecha_ingreso, fecha_estreno: p.fecha_estreno, estado: p.estado, nota: p.nota, etapa: etapaPoster(p, hoy), etapa_manual: !!p.etapa, _n: p.pelicula_norm }));
    const categorias = [...new Set(items.map((i) => i.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    if (q.categoria) items = items.filter((i) => i.categoria === q.categoria);
    const palabras = U.palabrasBusqueda(q.q || '');
    if (palabras.length) items = items.filter((i) => palabras.every((w) => i._n.includes(w)));
    // Contador de "Todos · Pósters · Banners": en la sección elegida, con los
    // demás filtros, sin el de tipo.
    const enEtapa = ['proximos', 'cartel', 'pasados'].includes(q.etapa) ? items.filter((i) => i.etapa === q.etapa) : items;
    const tipos = { todos: enEtapa.length, poster: enEtapa.filter((i) => i.tipo === 'poster').length, banner: enEtapa.filter((i) => i.tipo === 'banner').length };
    if (q.tipo === 'poster' || q.tipo === 'banner') items = items.filter((i) => i.tipo === q.tipo);
    const cuentas = { proximos: 0, cartel: 0, pasados: 0 };
    for (const i of items) cuentas[i.etapa] += 1;
    if (['proximos', 'cartel', 'pasados'].includes(q.etapa)) items = items.filter((i) => i.etapa === q.etapa);
    items.sort((a, b) => (q.etapa === 'pasados' ? String(b.fecha_estreno || '').localeCompare(String(a.fecha_estreno || '')) : String(a.fecha_estreno || '9999').localeCompare(String(b.fecha_estreno || '9999'))) || a.pelicula.localeCompare(b.pelicula, 'es'));
    for (const i of items) delete i._n;
    res.json({ hoy, items: items.slice(0, 600), total: items.length, cuentas, tipos, categorias, puede_borrar: BORRA.includes(user.role) });
  }));

  function datosPoster(b, actual) {
    const v = (k) => (k in b || !actual ? b[k] : actual[k]);
    const pelicula = C.texto(v('pelicula'), 160);
    if (!pelicula) fail('Falta el nombre de la película');
    const f = (k, etiqueta) => { const x = fechaLibre(v(k)); if (x === 'invalida' || (x && !U.esFecha(x))) fail(`${etiqueta}: la fecha no es válida`); return x; };
    const tipoTxt = U.normBusqueda(v('tipo') || 'poster');
    return {
      pelicula, pelicula_norm: U.normBusqueda(pelicula), tipo: tipoTxt.startsWith('banner') ? 'banner' : 'poster', cantidad: C.texto(v('cantidad') === 0 ? '0' : v('cantidad'), 20),
      categoria: C.texto(v('categoria'), 40), fecha_ingreso: f('fecha_ingreso', 'Fecha de ingreso'), fecha_estreno: f('fecha_estreno', 'Fecha de estreno'),
      etapa: ['proximos', 'cartel', 'pasados'].includes(v('etapa')) ? v('etapa') : null,
      estado: ['disponible', 'destacado', 'cerrado'].includes(U.normBusqueda(v('estado') || '')) ? U.normBusqueda(v('estado')) : 'disponible', nota: C.texto(v('nota'), 300),
    };
  }
  const POSTER_COLS = ['pelicula', 'pelicula_norm', 'tipo', 'cantidad', 'categoria', 'fecha_ingreso', 'fecha_estreno', 'etapa', 'estado', 'nota'];

  router.post('/api/proyeccion/posters', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const d = datosPoster({ fecha_ingreso: C.hoy(), ...b }, null);
    const r = await db.run(`INSERT INTO proy_posters (sucursal_id, ${POSTER_COLS.join(', ')}, created_by) VALUES (?, ${C.marcas(POSTER_COLS.length)}, ?)`, [suc.id, ...POSTER_COLS.map((k) => d[k]), user.id]);
    await C.registrar(req, 'proy_poster_crear', 'proy_poster', r.lastInsertRowid, `${suc.name}: ${d.pelicula} (${d.tipo})`);
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));
  async function exigirPoster(user, rawId) {
    const p = await db.get('SELECT * FROM proy_posters WHERE id = ?', [C.entero(rawId) || 0]);
    if (!p) fail('El registro no existe', 404);
    await C.exigirSucursal(user, p.sucursal_id);
    return p;
  }
  router.patch('/api/proyeccion/posters/:id', ruta(EDIT, async (req, res, user) => {
    const p = await exigirPoster(user, req.params.id);
    const d = datosPoster(req.body || {}, p);
    await db.run(`UPDATE proy_posters SET ${POSTER_COLS.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`, [...POSTER_COLS.map((k) => d[k]), user.id, C.nowIso(), p.id]);
    await C.registrar(req, 'proy_poster_editar', 'proy_poster', p.id, d.pelicula);
    res.json({ ok: true });
  }));
  router.delete('/api/proyeccion/posters/:id', ruta(BORRA, async (req, res, user) => {
    const p = await exigirPoster(user, req.params.id);
    await db.run('DELETE FROM proy_posters WHERE id = ?', [p.id]);
    await C.registrar(req, 'proy_poster_borrar', 'proy_poster', p.id, p.pelicula);
    res.json({ ok: true });
  }));

  // Importar desde Excel (mismo asistente que Inventario).
  router.post('/api/proyeccion/posters/leer', ruta(EDIT, async (req, res) => {
    const r = C.leerExcelFilas(req.body || {}, 3030);
    res.json({ filas: r.filas, numeros: r.numeros, hoja: r.hoja, total: r.total });
  }));
  router.post('/api/proyeccion/posters/importar', ruta(EDIT, async (req, res, user) => {
    const b = req.body || {};
    const suc = await C.exigirSucursal(user, b.sucursal_id);
    const modo = b.modo === 'sumar' ? 'sumar' : 'reemplazar';
    const entrada = Array.isArray(b.filas) ? b.filas.slice(0, 3000) : [];
    if (!entrada.length) fail('No hay filas para importar');
    const existentes = await db.all('SELECT * FROM proy_posters WHERE sucursal_id = ?', [suc.id]);
    const filas = []; const vistos = new Set();
    for (let i = 0; i < entrada.length; i += 1) {
      const e = entrada[i] || {};
      const f = { n: i + 1, producto: C.texto(e.pelicula, 160) || '', estado: 'nueva', detalle: '', id: null, datos: null };
      try {
        const crudo = { pelicula: e.pelicula, tipo: e.tipo, cantidad: e.cantidad, categoria: e.categoria, fecha_ingreso: e.fecha_ingreso, fecha_estreno: e.fecha_estreno, estado: e.estado, nota: e.nota };
        let d = datosPoster(crudo, null);
        const clave = `${d.pelicula_norm}|${d.tipo}`;
        if (vistos.has(clave)) { f.estado = 'error'; f.detalle = 'Repetida en el archivo'; filas.push(f); continue; }
        vistos.add(clave);
        const ex = existentes.find((x) => x.pelicula_norm === d.pelicula_norm && x.tipo === d.tipo);
        f.datos = d; f.producto = d.pelicula;
        const base = `${d.tipo === 'banner' ? 'Banner' : 'Póster'}${d.cantidad ? ` · ${d.cantidad}` : ''}${d.fecha_estreno ? ` · estreno ${U.fechaCorta(d.fecha_estreno, C.hoy())}` : ''}`;
        if (ex) {
          f.estado = 'actualiza'; f.id = Number(ex.id);
          // Se conserva el nombre ya cargado (el archivo puede traerlo en otra grafía).
          // y solo se pisan los datos que el archivo trae: lo vacío no borra nada.
          const conDato = Object.fromEntries(Object.entries(crudo).filter(([k, v]) => k !== 'pelicula' && v !== null && v !== undefined && String(v).trim() !== ''));
          d = datosPoster(conDato, ex); f.datos = d; f.producto = ex.pelicula;
          if (modo === 'sumar' && /^\d+$/.test(String(ex.cantidad || '')) && /^\d+$/.test(String(d.cantidad || ''))) { d.cantidad = String(Number(ex.cantidad) + Number(d.cantidad)); f.detalle = `${base} · cantidad ${ex.cantidad} → ${d.cantidad}`; } else f.detalle = `${base} · se actualiza`;
        } else f.detalle = `${base} · nuevo`;
      } catch (err) { f.estado = 'error'; f.detalle = err.message; }
      filas.push(f);
    }
    const cuenta = (e) => filas.filter((f) => f.estado === e).length;
    const resumen = { nuevas: cuenta('nueva'), actualizan: cuenta('actualiza'), errores: cuenta('error') };
    const salida = filas.map((f) => ({ n: f.n, producto: f.producto, estado: f.estado, detalle: f.detalle }));
    if (!b.confirmar) { res.json({ ok: true, vistaPrevia: true, filas: salida, resumen, modo }); return; }
    if (!(resumen.nuevas + resumen.actualizan)) fail('No hay ninguna fila válida para importar');
    await db.transaction(async (tx) => {
      for (const f of filas) {
        if (f.estado === 'error') continue;
        const d = f.datos;
        if (f.id) await tx.run(`UPDATE proy_posters SET ${POSTER_COLS.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ? WHERE id = ?`, [...POSTER_COLS.map((k) => d[k]), user.id, C.nowIso(), f.id]);
        else await tx.run(`INSERT INTO proy_posters (sucursal_id, ${POSTER_COLS.join(', ')}, created_by) VALUES (?, ${C.marcas(POSTER_COLS.length)}, ?)`, [suc.id, ...POSTER_COLS.map((k) => d[k]), user.id]);
      }
    });
    await C.registrar(req, 'proy_poster_importar', 'proy_poster', null, `${suc.name}: ${resumen.nuevas} nuevos, ${resumen.actualizan} actualizados, ${resumen.errores} con error`);
    res.json({ ok: true, filas: salida, resumen, modo });
  }));
}

module.exports = { register, etapaPoster };
