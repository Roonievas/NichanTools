// Módulo Concesiones, Ronda C5: pasar los datos de una copia de seguridad
// (.json) del sistema anterior "Diferencias Candy" (docs/concesiones/
// PLAN.md, punto 9).
//
// Formato de la copia:
//   { exportado, catalogo: {codigo: {d, precio, linea, grupo, tipo}},
//     conteos: [{cine, fecha, resp, archivo, rows:[{c,d,conteo,stock,dif}]}],
//     ventas:  [{cine, desde, hasta, archivo, rows:[{c,d,q,pu,v,mg}], entradas, excluida}],
//     costos:  {codigo: {unidad, hist:[{desde, costo, anulado, anuladoEl, motivo, original, cargado}]}},
//     recetas: {producto: {comps:[{c,q}], revisada}},
//     ajustes: [{cine, fecha, c, d, conteo, stock, difReporte, valor, motivo, en, hist:[{valor, anterior, motivo, en}]}],
//     configuracion: { modo, sucursales:[{cod, nom}] } }
//
// Reglas:
//  - "cine" viene como "002 - Ruta 20": se toma el código de 3 dígitos y se
//    busca la sucursal en conc_sucursal_codigos. Si el código no está
//    asociado, ese registro NO se pasa (no se inventa una sucursal) y se
//    informa.
//  - Costos con fecha inválida (no es AAAA-MM-DD o es anterior a 2020): se
//    guardan ANULADOS, vigentes desde 2020-01-01 y con el motivo "fecha
//    inválida en el sistema anterior: <fecha original>". Nunca se descartan.
//  - Ajustes: un registro por cada elemento de hist, con su fecha original.
//    Justificación de menos de 10 caracteres: se antepone "(sistema anterior) ".
//  - Idempotente: no duplica conteos (sucursal+fecha), ventas
//    (sucursal+desde+hasta), ajustes (sucursal+fecha+código ya existentes),
//    costos (ítems que ya tienen costos), recetas existentes ni productos.
//  - Todo en una transacción: o pasa todo, o no pasa nada.
// ---------------------------------------------------------------------

const FECHA_MIN = '2020-01-01';
const PREFIJO_MOTIVO = '(sistema anterior) ';

function isoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
// Fecha y hora ISO (para created_at / anulado_at); si no es válida, null.
function isoDateTime(s) {
  if (typeof s !== 'string' || !s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
const numOrNull = (v) => { if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const txt = (v, max = 500) => (v === null || v === undefined ? null : String(v).trim().slice(0, max) || null);
const codigoDe = (cine) => { const m = String(cine || '').match(/^\s*(\d{1,3})(?!\d)/); return m ? m[1].padStart(3, '0') : null; };
const normNombre = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
function motivoValido(m) {
  const t = String(m || '').trim();
  return t.length >= 10 ? t : (PREFIJO_MOTIVO + t).trim();
}

function validarCopia(copia) {
  if (!copia || typeof copia !== 'object' || Array.isArray(copia)) throw new Error('El archivo no es una copia del sistema anterior (se esperaba un objeto JSON).');
  const conocidas = ['catalogo', 'conteos', 'ventas', 'costos', 'recetas', 'ajustes', 'configuracion'];
  if (!conocidas.some((k) => k in copia)) throw new Error('El archivo no tiene ninguna de las secciones de la copia (catalogo, conteos, ventas, costos, recetas, ajustes, configuracion).');
  const tipo = (k, esArray) => {
    if (copia[k] === undefined || copia[k] === null) return;
    const ok = esArray ? Array.isArray(copia[k]) : (typeof copia[k] === 'object' && !Array.isArray(copia[k]));
    if (!ok) throw new Error(`La sección "${k}" de la copia no tiene el formato esperado.`);
  };
  tipo('catalogo', false); tipo('costos', false); tipo('recetas', false); tipo('configuracion', false);
  tipo('conteos', true); tipo('ventas', true); tipo('ajustes', true);
}

// Corre dentro de una transacción (tx). Devuelve el informe por tipo.
async function pasarCopia(tx, copia, userId) {
  validarCopia(copia);
  const now = new Date().toISOString();
  const inf = {
    codigos: { pasados: 0, ya_estaban: 0, sin_sucursal: 0 },
    configuracion: { modo: null },
    productos: { pasados: 0, ya_estaban: 0, unidades: 0 },
    conteos: { pasados: 0, ya_estaban: 0, sin_sucursal: 0, invalidos: 0 },
    ventas: { pasados: 0, ya_estaban: 0, sin_sucursal: 0, invalidos: 0 },
    costos: { items_pasados: 0, registros_pasados: 0, fecha_invalida: 0, items_ya_tenian: 0, invalidos: 0 },
    recetas: { pasados: 0, ya_estaban: 0 },
    ajustes: { pasados: 0, registros_pasados: 0, ya_estaban: 0, sin_sucursal: 0, invalidos: 0, motivo_completado: 0 },
    avisos: [],
  };
  const aviso = (s) => { if (inf.avisos.length < 200) inf.avisos.push(s); };

  // ---- Códigos de sucursal (configuracion.sucursales) ----
  // Se agrega solo un código que todavía no existe, y solo si su nombre
  // coincide con una sucursal de NichanTools que no tenga código.
  const conf = copia.configuracion || {};
  const sucursales = await tx.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  for (const s of Array.isArray(conf.sucursales) ? conf.sucursales : []) {
    const cod = codigoDe(s && s.cod);
    if (!cod) continue;
    if (await tx.get('SELECT 1 FROM conc_sucursal_codigos WHERE codigo = ?', [cod])) { inf.codigos.ya_estaban++; continue; }
    const suc = sucursales.find((x) => normNombre(x.name) === normNombre(s.nom));
    if (!suc || await tx.get('SELECT 1 FROM conc_sucursal_codigos WHERE sucursal_id = ?', [suc.id])) {
      inf.codigos.sin_sucursal++; aviso(`Código ${cod} ("${s.nom}"): no hay una sucursal de NichanTools con ese nombre y sin código; asocialo a mano en "Cómo se calcula".`);
      continue;
    }
    await tx.run('INSERT INTO conc_sucursal_codigos (codigo, sucursal_id, created_by, created_at) VALUES (?, ?, ?, ?)', [cod, suc.id, userId, now]);
    inf.codigos.pasados++;
  }
  const codigos = new Map((await tx.all('SELECT codigo, sucursal_id FROM conc_sucursal_codigos')).map((r) => [r.codigo, Number(r.sucursal_id)]));
  const sucursalDe = (cine) => { const c = codigoDe(cine); return c && codigos.has(c) ? codigos.get(c) : null; };

  // ---- Modo de cálculo: solo si nadie lo eligió todavía en NichanTools ----
  if (conf.modo === 'sumar' || conf.modo === 'variacion') {
    const row = await tx.get("SELECT valor_json, updated_by FROM conc_config WHERE clave = 'modo'");
    if (!row) {
      await tx.run("INSERT INTO conc_config (clave, valor_json, updated_by, updated_at) VALUES ('modo', ?, ?, ?)", [JSON.stringify(conf.modo), userId, now]);
      inf.configuracion.modo = `se pasó "${conf.modo}"`;
    } else if (row.updated_by === null || row.updated_by === undefined) {
      if (row.valor_json !== JSON.stringify(conf.modo)) {
        await tx.run("UPDATE conc_config SET valor_json = ?, updated_by = ?, updated_at = ? WHERE clave = 'modo'", [JSON.stringify(conf.modo), userId, now]);
        inf.configuracion.modo = `se pasó "${conf.modo}"`;
      } else inf.configuracion.modo = 'ya era el mismo';
    } else inf.configuracion.modo = 'no se cambió: ya se había elegido en NichanTools';
  }

  // ---- Catálogo (y unidades de la sección costos) ----
  const tipoOk = (t) => (['producto', 'insumo', 'combo'].includes(t) ? t : 'producto');
  const asegurarProducto = async (codigo, datos) => {
    if (await tx.get('SELECT 1 FROM conc_productos WHERE codigo = ?', [codigo])) return false;
    await tx.run(
      'INSERT INTO conc_productos (codigo, descripcion, precio_lista, linea, grupo, tipo, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [codigo, datos.d, datos.precio, datos.linea, datos.grupo, tipoOk(datos.tipo), userId, now]);
    return true;
  };
  for (const [cod, x] of Object.entries(copia.catalogo || {})) {
    const codigo = String(cod).trim(); if (!codigo) continue;
    const p = x && typeof x === 'object' ? x : {};
    if (await asegurarProducto(codigo, { d: txt(p.d), precio: numOrNull(p.precio), linea: txt(p.linea), grupo: txt(p.grupo), tipo: p.tipo })) inf.productos.pasados++;
    else inf.productos.ya_estaban++;
  }

  // ---- Conteos ----
  for (const [i, c] of (copia.conteos || []).entries()) {
    if (!c || typeof c !== 'object' || !isoDate(c.fecha) || !Array.isArray(c.rows)) { inf.conteos.invalidos++; aviso(`Conteo #${i + 1}: sin fecha válida o sin renglones; no se pasó.`); continue; }
    const sid = sucursalDe(c.cine);
    if (!sid) { inf.conteos.sin_sucursal++; aviso(`Conteo del ${c.fecha} ("${c.cine}"): el código de sucursal no está asociado; no se pasó.`); continue; }
    if (await tx.get('SELECT 1 FROM conc_conteos WHERE sucursal_id = ? AND fecha = ? AND reemplazado = 0', [sid, c.fecha])) { inf.conteos.ya_estaban++; continue; }
    const rows = c.rows.filter((r) => r && r.c !== undefined && r.c !== null && String(r.c).trim() !== '').map((r) => ({
      c: String(r.c).trim(), d: r.d === null || r.d === undefined ? '' : String(r.d), conteo: numOrNull(r.conteo), stock: numOrNull(r.stock), dif: numOrNull(r.dif) ?? 0,
    }));
    await tx.run(
      'INSERT INTO conc_conteos (sucursal_id, fecha, responsable, archivo, items_json, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [sid, c.fecha, txt(c.resp, 200), txt(c.archivo, 255), JSON.stringify(rows), userId, isoDateTime(c.importado) || now]);
    for (const r of rows) {
      if (await asegurarProducto(r.c, { d: r.d || null, precio: null, linea: null, grupo: null, tipo: /^\(insumo/i.test(r.d) ? 'insumo' : 'producto' })) inf.productos.pasados++;
    }
    inf.conteos.pasados++;
  }

  // ---- Ventas ----
  for (const [i, v] of (copia.ventas || []).entries()) {
    if (!v || typeof v !== 'object' || !isoDate(v.desde) || !isoDate(v.hasta) || v.desde > v.hasta || !Array.isArray(v.rows)) { inf.ventas.invalidos++; aviso(`Ventas #${i + 1}: período o renglones inválidos; no se pasaron.`); continue; }
    const sid = sucursalDe(v.cine);
    if (!sid) { inf.ventas.sin_sucursal++; aviso(`Ventas del ${v.desde} al ${v.hasta} ("${v.cine || 'sin sucursal'}"): el código de sucursal no está asociado; no se pasaron.`); continue; }
    if (await tx.get('SELECT 1 FROM conc_ventas WHERE sucursal_id = ? AND desde = ? AND hasta = ? AND reemplazado = 0', [sid, v.desde, v.hasta])) { inf.ventas.ya_estaban++; continue; }
    const rows = v.rows.filter((r) => r && r.c !== undefined && r.c !== null && String(r.c).trim() !== '').map((r) => ({
      c: String(r.c).trim(), d: r.d === null || r.d === undefined ? '' : String(r.d), q: numOrNull(r.q) ?? 0, pu: numOrNull(r.pu) ?? 0, v: numOrNull(r.v) ?? 0, mg: numOrNull(r.mg),
    }));
    const ent = v.entradas && typeof v.entradas === 'object' ? { q: numOrNull(v.entradas.q), v: numOrNull(v.entradas.v) } : null;
    await tx.run(
      'INSERT INTO conc_ventas (sucursal_id, desde, hasta, archivo, items_json, entradas_json, excluida, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [sid, v.desde, v.hasta, txt(v.archivo, 255), JSON.stringify(rows), ent ? JSON.stringify(ent) : null, v.excluida ? 1 : 0, userId, isoDateTime(v.importado) || now]);
    inf.ventas.pasados++;
  }

  // ---- Costos (historial completo; nada se descarta) ----
  for (const [cod, it] of Object.entries(copia.costos || {})) {
    const codigo = String(cod).trim(); if (!codigo || !it || typeof it !== 'object') continue;
    const unidad = txt(it.unidad, 20);
    if (unidad) {
      const prod = await tx.get('SELECT unidad FROM conc_productos WHERE codigo = ?', [codigo]);
      if (!prod) { await tx.run('INSERT INTO conc_productos (codigo, unidad, created_by, created_at) VALUES (?, ?, ?, ?)', [codigo, unidad, userId, now]); inf.productos.pasados++; inf.productos.unidades++; }
      else if (!prod.unidad) { await tx.run('UPDATE conc_productos SET unidad = ?, updated_by = ?, updated_at = ? WHERE codigo = ?', [unidad, userId, now, codigo]); inf.productos.unidades++; }
    }
    const hist = Array.isArray(it.hist) ? it.hist : [];
    if (!hist.length) continue;
    if (await tx.get('SELECT 1 FROM conc_costos WHERE codigo = ?', [codigo])) { inf.costos.items_ya_tenian++; continue; }
    let pasadosItem = 0;
    for (const e of hist) {
      const costo = numOrNull(e && e.costo);
      if (costo === null) { inf.costos.invalidos++; aviso(`Costo de ${codigo}: un registro sin valor numérico ("${e && e.costo}"); no se pasó.`); continue; }
      const fechaOk = isoDate(e.desde) && e.desde >= FECHA_MIN;
      let anulado = e.anulado ? 1 : 0;
      let motivo = txt(e.motivo, 300);
      let anuladoAt = anulado ? (isoDateTime(e.anuladoEl) || now) : null;
      let desde = e.desde;
      if (!fechaOk) {
        inf.costos.fecha_invalida++;
        anulado = 1; anuladoAt = anuladoAt || now; desde = FECHA_MIN;
        motivo = `fecha inválida en el sistema anterior: ${e.desde === undefined || e.desde === null ? '(vacía)' : String(e.desde)}` + (motivo ? ` (motivo anterior: ${motivo})` : '');
      }
      const original = e.original && typeof e.original === 'object' ? JSON.stringify({ desde: e.original.desde ?? null, costo: numOrNull(e.original.costo) }) : null;
      await tx.run(
        `INSERT INTO conc_costos (codigo, costo, vigente_desde, anulado, anulado_at, motivo, original_json, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [codigo, costo, desde, anulado, anuladoAt, motivo, original, userId, isoDateTime(e.cargado) || now]);
      pasadosItem++;
    }
    if (pasadosItem) { inf.costos.items_pasados++; inf.costos.registros_pasados += pasadosItem; }
  }

  // ---- Recetas ----
  for (const [prod, r] of Object.entries(copia.recetas || {})) {
    const producto = String(prod).trim(); if (!producto || !r || typeof r !== 'object') continue;
    if (await tx.get('SELECT 1 FROM conc_recetas WHERE producto = ?', [producto])) { inf.recetas.ya_estaban++; continue; }
    const comps = (Array.isArray(r.comps) ? r.comps : []).filter((k) => k && typeof k === 'object').map((k) => ({ c: k.c === null || k.c === undefined ? '' : String(k.c).trim(), q: numOrNull(k.q) }));
    await tx.run('INSERT INTO conc_recetas (producto, comps_json, revisada, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      [producto, JSON.stringify(comps), r.revisada ? 1 : 0, userId, now]);
    inf.recetas.pasados++;
  }

  // ---- Ajustes: un registro por cada elemento del historial ----
  for (const [i, a] of (copia.ajustes || []).entries()) {
    const codigo = a && a.c !== undefined && a.c !== null ? String(a.c).trim() : '';
    if (!a || typeof a !== 'object' || !isoDate(a.fecha) || !codigo) { inf.ajustes.invalidos++; aviso(`Ajuste #${i + 1}: sin fecha válida o sin ítem; no se pasó.`); continue; }
    const sid = sucursalDe(a.cine);
    if (!sid) { inf.ajustes.sin_sucursal++; aviso(`Ajuste del ${a.fecha} · ${codigo} ("${a.cine}"): el código de sucursal no está asociado; no se pasó.`); continue; }
    if (await tx.get('SELECT 1 FROM conc_ajustes WHERE sucursal_id = ? AND fecha = ? AND codigo = ?', [sid, a.fecha, codigo])) { inf.ajustes.ya_estaban++; continue; }
    const hist = Array.isArray(a.hist) && a.hist.length ? a.hist : [{ valor: a.valor, anterior: null, motivo: a.motivo, en: a.en }];
    for (const h of hist) {
      const m = String((h && h.motivo) || '').trim();
      if (m.length < 10) inf.ajustes.motivo_completado++;
      await tx.run(
        `INSERT INTO conc_ajustes (sucursal_id, fecha, codigo, descripcion, conteo, stock, dif_reporte, valor, anterior, motivo, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [sid, a.fecha, codigo, txt(a.d), numOrNull(a.conteo), numOrNull(a.stock), numOrNull(a.difReporte), numOrNull(h && h.valor), numOrNull(h && h.anterior), motivoValido(m), userId, isoDateTime(h && h.en) || now]);
      inf.ajustes.registros_pasados++;
    }
    inf.ajustes.pasados++;
  }
  return inf;
}

module.exports = { pasarCopia, validarCopia };
