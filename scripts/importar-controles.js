#!/usr/bin/env node
// ---------------------------------------------------------------------
// Ronda 21, punto 2.2: importación de los registros históricos de Controles
// desde los cuatro Excel de referencia.
//
// Uso:
//   node scripts/importar-controles.js            (busca en docs/controles/)
//   node scripts/importar-controles.js <carpeta>  (otra carpeta)
//   node scripts/importar-controles.js --simular  (lee y resume, no guarda)
//
// Usa la misma base que la app (SQLite local o DATABASE_URL de Postgres),
// así que en Render se corre desde la consola del servicio igual que el seed.
//
// Reglas:
//  - Idempotente: cada fila tiene una clave (import_key) calculada a partir
//    de su contenido y su hoja; ejecutarlo dos veces no duplica nada (la
//    segunda vez esas filas se informan como "ya importadas").
//  - No inventa datos: vacío queda vacío y "-" se toma como vacío.
//  - No corrige errores de tipeo: los valores se importan tal como están
//    (en MAYÚSCULAS y sin espacios sobrantes).
//  - Las filas con problemas NO se descartan ni se corrigen en silencio: se
//    importan con sus marcas (import_flags) y se listan en el resumen.
//  - Valores de zona/tipo/máquina/etc. que no estén en el catálogo se
//    agregan al catálogo (los catálogos arrancan con la unión de todas las
//    hojas) y se marcan.
// ---------------------------------------------------------------------
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const db = require('../src/db');
const schema = require('../src/schema');
const { readWorkbook, serialToIso } = require('../src/xlsx-reader');
const R = require('../src/controles_rules');
const { insertCatalogIfMissing } = require('../src/schema_ronda21');

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--simular');
const DIR = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(__dirname, '..', 'docs', 'controles'));

const FILES = {
  matafuegos: /matafuego/i,
  handys: /handy/i,
  maquinarias: /maquinaria/i,
  luces: /luces|emergencia/i,
};
const EXPECTED = { matafuegos: 102, handys: 186, maquinarias: 25, luces: 121 };

// ----------------------------- utilidades -----------------------------
function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && v.date) return v.date;
  return String(v);
}
// Fecha completa: número de serie de Excel, objeto {date}, "dd/mm/aaaa",
// "aaaa-mm-dd".
function toDate(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && v.date) return v.date;
  if (typeof v === 'number') return v > 20000 && v < 80000 ? serialToIso(v) : null;
  const s = String(v).trim();
  if (R.emptyish(s)) return null;
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return R.isoDate(`${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  }
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? R.isoDate(`${m[1]}-${m[2]}-${m[3]}`) : null;
}
// Mes/año: fecha de Excel (se toma el mes) o texto "11-25", "11/2025".
function toMonth(v) {
  if (v === null || v === undefined) return null;
  const d = toDate(v);
  if (d) return `${d.slice(0, 7)}-01`;
  return R.monthDate(cellText(v));
}
function hashRow(parts) {
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
}

// Encuentra la fila de encabezados (la primera, dentro de las primeras 20,
// que tenga al menos `minHits` columnas reconocidas) y arma el mapa
// campo -> índice de columna.
function findHeader(sheet, matchers, minHits = 3) {
  for (const row of sheet.rows.slice(0, 20)) {
    const map = {};
    row.cells.forEach((c, idx) => {
      const h = R.key(cellText(c));
      if (!h) return;
      for (const [field, test] of matchers) {
        if (map[field] === undefined && test(h)) { map[field] = idx; break; }
      }
    });
    if (Object.keys(map).length >= minHits) return { headerRow: row.rowNum, map };
  }
  return null;
}
function dataRows(sheet, header) {
  return sheet.rows.filter((r) => r.rowNum > header.headerRow && r.cells.some((c) => !R.emptyish(cellText(c))));
}
function get(row, header, field) {
  const idx = header.map[field];
  return idx === undefined ? null : row.cells[idx];
}

const sucursalesCache = { list: null };
async function sucursalByName(name) {
  if (!sucursalesCache.list) sucursalesCache.list = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  return sucursalesCache.list.find((s) => R.key(s.name) === R.key(name)) || null;
}

// Valor de catálogo: si existe (sin importar tildes/mayúsculas) se usa el
// guardado; si no, se agrega y se marca.
async function catalogValue(catalog, raw, flags, label, scopeSucursalId = 0) {
  const v = R.textOrNull(cellText(raw));
  if (!v) return null;
  const rows = await db.all('SELECT value FROM ctl_catalog_items WHERE catalog = ? AND scope_sucursal_id = ?', [catalog, scopeSucursalId]);
  const found = rows.find((r) => R.key(r.value) === R.key(v));
  if (found) return found.value;
  if (!DRY_RUN) await insertCatalogIfMissing(catalog, v, scopeSucursalId, 999);
  flags.push(`${label} "${v}" no estaba en la lista: se agregó al catálogo`);
  return v;
}

function makeSummary() {
  return new Map();
}
function bump(summary, control, sheet, field, n = 1) {
  const k = `${control}|${sheet}`;
  if (!summary.has(k)) summary.set(k, { control, sheet, leidas: 0, importadas: 0, ya_estaban: 0, marcadas: 0, error: 0, detalle: [] });
  summary.get(k)[field] += n;
  return summary.get(k);
}

// Inserta una fila (o la saltea si su import_key ya existe).
async function insertOnce(table, importKey, insertFn) {
  const existing = await db.get(`SELECT id FROM ${table} WHERE import_key = ?`, [importKey]);
  if (existing) return 'ya_estaban';
  if (DRY_RUN) return 'importadas';
  await insertFn();
  return 'importadas';
}

// Clave estable por contenido + n° de repetición dentro de la hoja (dos
// filas idénticas en la misma hoja se importan las dos).
function keyFactory(control) {
  const seen = new Map();
  return (sheetName, parts) => {
    const base = hashRow([control, R.key(sheetName), parts]);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    return `${control}:${base}:${n}`;
  };
}

// ----------------------------- MATAFUEGOS -----------------------------
async function importMatafuegos(file, summary) {
  const wb = readWorkbook(file);
  const makeKey = keyFactory('mf');
  const matchers = [
    ['fecha_control', (h) => h.includes('FECHA') && h.includes('CONTROL')],
    ['venc_ph', (h) => h.includes('PRUEBA') && h.includes('VENC')],
    ['fecha_ph', (h) => h.includes('PRUEBA')],
    ['fecha_carga', (h) => h.includes('ULTIMA') && h.includes('CARGA')],
    ['venc_carga', (h) => h.includes('VENC') && h.includes('CARGA')],
    ['descripcion', (h) => h.includes('DESCRIPCION')],
    ['zona', (h) => h === 'ZONA' || (h.startsWith('ZONA') && !h.includes('DESCRIPCION'))],
    ['numero', (h) => h.includes('MATAFUEGO') && (h.includes('NRO') || h.includes('NUMERO') || h.startsWith('N'))],
    ['tipo', (h) => h.includes('TIPO')],
    ['capacidad', (h) => h.includes('KG') || h.includes('CAPACIDAD')],
    ['observaciones', (h) => h.includes('OBSERV')],
  ];
  for (const sheet of wb.sheets) {
    const header = findHeader(sheet, matchers);
    const suc = await sucursalByName(sheet.name);
    if (!header) { bump(summary, 'Matafuegos', sheet.name, 'leidas', 0).detalle.push('Hoja sin encabezados reconocibles (vacía o con otro formato): no se importó nada.'); continue; }
    if (!suc) { bump(summary, 'Matafuegos', sheet.name, 'error', 0).detalle.push(`La hoja "${sheet.name}" no corresponde a ninguna sucursal cargada en el sistema: no se importó.`); continue; }
    for (const row of dataRows(sheet, header)) {
      const s = bump(summary, 'Matafuegos', sheet.name, 'leidas');
      const flags = [];
      const g = (f) => get(row, header, f);
      const numero = R.textOrNull(cellText(g('numero')));
      let zonaRaw = R.textOrNull(cellText(g('zona')));
      let situacion = null;
      if (zonaRaw && R.key(zonaRaw).startsWith('FALTAN')) {
        situacion = 'FALTANTE';
        flags.push(`Zona "${zonaRaw}" no es una zona: se importó con situación FALTANTE y sin zona`);
        zonaRaw = null;
      }
      const fecha_control = toDate(g('fecha_control'));
      if (!fecha_control && situacion !== 'FALTANTE') flags.push('Sin fecha de control');
      if (!numero) flags.push('Sin número de matafuego');
      const fecha_ph = toMonth(g('fecha_ph'));
      const venc_ph = toMonth(g('venc_ph'));
      const fecha_carga = toMonth(g('fecha_carga'));
      const venc_carga = toMonth(g('venc_carga'));
      for (const [f, v, label] of [['fecha_ph', fecha_ph, 'Fecha de prueba hidráulica'], ['venc_ph', venc_ph, 'Vencimiento de prueba hidráulica'],
        ['fecha_carga', fecha_carga, 'Fecha de última carga'], ['venc_carga', venc_carga, 'Vencimiento de carga']]) {
        if (!v && !R.emptyish(cellText(g(f)))) flags.push(`${label} "${cellText(g(f))}" no se pudo leer como mes/año`);
      }
      if (fecha_ph && venc_ph && R.suggestedPhExpiry(fecha_ph) !== venc_ph) {
        flags.push(`Vencimiento de prueba hidráulica (${venc_ph.slice(5, 7)}/${venc_ph.slice(0, 4)}) distinto de prueba + 5 años`);
      }
      if (fecha_carga && venc_carga && R.suggestedChargeExpiry(fecha_carga) !== venc_carga) {
        flags.push(`Vencimiento de carga (${venc_carga.slice(5, 7)}/${venc_carga.slice(0, 4)}) distinto de última carga + 1 año`);
      }
      const capRaw = cellText(g('capacidad'));
      const cap = R.parseCapacity(capRaw);
      if (cap.unparsed) flags.push(`Capacidad "${capRaw}" no se pudo separar en número y unidad`);
      const obs = R.textOrNull(cellText(g('observaciones')));
      // RUTA 20: Observaciones se usó como estado de presión. Si coincide
      // EXACTO con uno de esos valores, se completa el campo nuevo y se
      // deja igual el texto original en Observaciones.
      const PRESION = { 'PRESION OK': 'OK', 'AL LIMITE': 'AL LÍMITE', 'NO TIENE MEDIDOR': 'SIN MEDIDOR' };
      const estado_presion = obs ? PRESION[R.key(obs)] || null : null;
      const zona = await catalogValue('mf_zona', zonaRaw, flags, 'Zona');
      const tipo = await catalogValue('mf_tipo', g('tipo'), flags, 'Tipo de matafuego');

      const importKey = makeKey(sheet.name, row.cells.map(cellText));
      const result = await insertOnce('ctl_extinguisher_checks', importKey, async () => {
        await db.transaction(async (tx) => {
          let ext = numero ? await tx.get('SELECT * FROM ctl_extinguishers WHERE sucursal_id = ? AND numero = ?', [suc.id, numero]) : null;
          if (ext) {
            if ((tipo && ext.tipo && tipo !== ext.tipo) || (cap.capacidad !== null && ext.capacidad !== null && Number(ext.capacidad) !== cap.capacidad)) {
              flags.push(`El matafuego ${numero} ya figura con otro tipo/capacidad (${ext.tipo || '—'} ${ext.capacidad ?? ''} ${ext.unidad || ''}): se conserva el primero`);
            }
            if (!ext.tipo && tipo) await tx.run('UPDATE ctl_extinguishers SET tipo = ? WHERE id = ?', [tipo, ext.id]);
            if (ext.capacidad === null && cap.capacidad !== null) await tx.run('UPDATE ctl_extinguishers SET capacidad = ?, unidad = ? WHERE id = ?', [cap.capacidad, cap.unidad, ext.id]);
          } else {
            const r = await tx.run(
              'INSERT INTO ctl_extinguishers (sucursal_id, numero, tipo, capacidad, unidad, capacidad_original) VALUES (?, ?, ?, ?, ?, ?)',
              [suc.id, numero, tipo, cap.capacidad, cap.unidad, R.textOrNull(capRaw)]
            );
            ext = { id: r.lastInsertRowid };
          }
          await tx.run(
            `INSERT INTO ctl_extinguisher_checks
               (extinguisher_id, sucursal_id, fecha_control, zona, descripcion, fecha_prueba_hidr, venc_prueba_hidr,
                fecha_ultima_carga, venc_carga, situacion, estado_presion, observaciones, import_key, import_flags)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [ext.id, suc.id, fecha_control, zona, R.textOrNull(cellText(g('descripcion'))), fecha_ph, venc_ph, fecha_carga, venc_carga,
              situacion, estado_presion, obs, importKey, flags.length ? JSON.stringify(flags) : null]
          );
        });
      });
      s[result] += 1;
      if (flags.length && result === 'importadas') { s.marcadas += 1; s.detalle.push(`Fila ${row.rowNum} (${numero || 'sin número'}): ${flags.join('; ')}`); }
    }
  }
}

// ------------------------------- HANDYS -------------------------------
const SUC_CODE = { AV: 'ALTO VERDE', RU: 'RUTA 20', AG: 'ALTA GRACIA', SA: 'SALSIPUEDES', '60C': '60 CUADRAS', GE: 'GERENCIA', ADM: 'ADMINISTRACIÓN' };

async function matchUsers(text) {
  const users = await db.all('SELECT id, name, first_name, last_name FROM users');
  const parts = String(text || '').split(/,|\s+y\s+|\//i).map((p) => p.trim()).filter(Boolean);
  const matched = [];
  const unmatched = [];
  for (const p of parts) {
    const k = R.key(p);
    let cands = users.filter((u) => R.key(u.name) === k);
    if (cands.length === 0) cands = users.filter((u) => u.first_name && R.key(`${u.first_name} ${u.last_name || ''}`).trim() === k);
    if (cands.length === 0) cands = users.filter((u) => u.first_name && R.key(u.first_name) === k);
    if (cands.length === 1) matched.push(cands[0].id); else unmatched.push(p);
  }
  return { matched: [...new Set(matched)], unmatched };
}

function accessoryKey(s) {
  return R.key(s).replace(/\bC\/\s*/g, 'C ').replace(/\s+/g, ' ').trim();
}

async function importHandys(file, summary) {
  const wb = readWorkbook(file);
  const makeKey = keyFactory('hd');
  const matchers = [
    ['fecha', (h) => h.includes('FECHA')],
    ['destino', (h) => h.includes('SUCURSAL') || h.includes('DESTINO')],
    ['responsable', (h) => h.includes('RESPONSABLE')],
    ['marca', (h) => h.includes('MARCA') || h.includes('MODELO')],
    ['codigo', (h) => h.includes('INTERNO') || h.startsWith('N ') || h.includes('CODIGO')],
    ['accesorios', (h) => h.includes('ACCESORIO')],
    ['estado', (h) => h.includes('ESTADO')],
    ['observaciones', (h) => h.includes('OBSERV')],
  ];
  const accCatalog = await db.all("SELECT value FROM ctl_catalog_items WHERE catalog = 'hd_accesorio'");
  for (const sheet of wb.sheets) {
    const header = findHeader(sheet, matchers);
    if (!header) { bump(summary, 'Handys', sheet.name, 'leidas', 0).detalle.push('Hoja sin encabezados reconocibles: no se importó nada.'); continue; }
    // Se recorre en orden cronológico para decidir el tipo de movimiento:
    // la primera aparición de un código es ENTREGA; una posterior con
    // estado FUERA DE USO/ROTO es DEVOLUCIÓN.
    const rows = dataRows(sheet, header).map((row) => ({ row, fecha: toDate(get(row, header, 'fecha')) }));
    const ordered = [...rows].sort((a, b) => String(a.fecha || '9999').localeCompare(String(b.fecha || '9999')) || a.row.rowNum - b.row.rowNum);
    const seenCodes = new Set();
    for (const { row, fecha } of ordered) {
      const s = bump(summary, 'Handys', sheet.name, 'leidas');
      const flags = [];
      const g = (f) => get(row, header, f);
      // Handys hoy está en minúsculas en el Excel: pasa a MAYÚSCULAS.
      let codigo = R.textOrNull(cellText(g('codigo')));
      let ilegible = 0;
      if (!codigo) { codigo = `SIN-CODIGO-FILA-${row.rowNum}`; ilegible = 1; flags.push('Sin código interno: se importó con un código provisorio que indica la fila'); }
      else if (!/-\d+$/.test(codigo)) { ilegible = 1; flags.push(`Código "${codigo}" incompleto/ilegible (sin número): no se inventó un número`); }
      const tipo = R.handyTypeFromCode(codigo) || ((/^[A-Z0-9]+-(BR|E|B|S)$/.exec(codigo) || [])[1] || null);
      const destino = await catalogValue('hd_destino', g('destino'), flags, 'Destino');
      if (!destino) flags.push('Sin sucursal/destino');
      const prefix = (codigo.split('-')[0] || '').toUpperCase();
      if (destino && SUC_CODE[prefix] && R.key(SUC_CODE[prefix]) !== R.key(destino)) {
        flags.push(`El código es de ${SUC_CODE[prefix]} pero el destino cargado es ${destino}: se respetó el destino cargado`);
      }
      const suc = destino ? await sucursalByName(destino) : null;
      const estadoRaw = R.textOrNull(cellText(g('estado')));
      let estado = null;
      if (estadoRaw) {
        estado = ['NUEVO', 'USADO', 'FUERA DE USO/ROTO'].find((e) => R.key(e) === R.key(estadoRaw)) || null;
        if (!estado) flags.push(`Estado "${estadoRaw}" no reconocido`);
      } else {
        flags.push('Sin estado');
      }
      let tipo_movimiento = 'ENTREGA';
      if (seenCodes.has(codigo)) {
        if (estado === 'FUERA DE USO/ROTO') tipo_movimiento = 'DEVOLUCIÓN';
        else { tipo_movimiento = 'REASIGNACIÓN'; flags.push('El código ya figuraba antes y no está FUERA DE USO: se importó como REASIGNACIÓN'); }
      }
      if (!ilegible) seenCodes.add(codigo);
      if (!fecha) flags.push('Sin fecha de entrega');
      const accesorios = [];
      for (const part of String(cellText(g('accesorios')) || '').split(',').map((p) => p.trim()).filter(Boolean)) {
        const found = accCatalog.find((a) => accessoryKey(a.value) === accessoryKey(part));
        if (found) { if (!accesorios.includes(found.value)) accesorios.push(found.value); } else flags.push(`Accesorio "${part}" no reconocido`);
      }
      const respText = R.textOrNull(cellText(g('responsable')));
      const resp = respText ? await matchUsers(respText) : { matched: [], unmatched: [] };
      if (resp.unmatched.length) flags.push(`Responsable(s) sin coincidencia exacta con un usuario: ${resp.unmatched.join(', ')} (se guardó como texto)`);
      const marca = await catalogValue('hd_marca', g('marca'), flags, 'Marca / modelo');

      const importKey = makeKey(sheet.name, row.cells.map(cellText));
      const result = await insertOnce('ctl_handy_movements', importKey, async () => {
        await db.transaction(async (tx) => {
          let item = await tx.get('SELECT * FROM ctl_handy_items WHERE codigo = ?', [codigo]);
          if (!item) {
            const r = await tx.run('INSERT INTO ctl_handy_items (codigo, tipo, marca_modelo, codigo_ilegible) VALUES (?, ?, ?, ?)', [codigo, tipo, marca, ilegible]);
            item = { id: r.lastInsertRowid };
          }
          const r = await tx.run(
            `INSERT INTO ctl_handy_movements
               (item_id, tipo_movimiento, fecha, destino, sucursal_id, responsables_texto, estado, accesorios, observaciones, import_key, import_flags)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [item.id, tipo_movimiento, fecha, destino, suc ? suc.id : null, resp.unmatched.length ? R.upper(resp.unmatched.join(', ')) : null,
              estado, JSON.stringify(accesorios), R.textOrNull(cellText(g('observaciones'))), importKey, flags.length ? JSON.stringify(flags) : null]
          );
          for (const uid of resp.matched) await tx.run('INSERT INTO ctl_handy_movement_users (movement_id, user_id) VALUES (?, ?)', [r.lastInsertRowid, uid]);
        });
      });
      s[result] += 1;
      if (flags.length && result === 'importadas') { s.marcadas += 1; s.detalle.push(`Fila ${row.rowNum} (${codigo}): ${flags.join('; ')}`); }
    }
  }
}

// ----------------------------- MAQUINARIAS ----------------------------
function parseMoney(v) {
  if (typeof v === 'number') return v;
  const s = String(v || '').replace(/[$\s]/g, '');
  if (R.emptyish(s)) return null;
  const normalized = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/\.(?=\d{3}(\D|$))/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : undefined;
}

async function importMaquinarias(file, summary) {
  const wb = readWorkbook(file);
  const makeKey = keyFactory('mq');
  const matchers = [
    ['fecha', (h) => h === 'FECHA' || h.startsWith('FECHA')],
    ['maquina', (h) => h.includes('MAQUINA')],
    ['motivo', (h) => h.includes('MOTIVO')],
    ['descripcion', (h) => h.includes('DESCRIPCION')],
    ['costo', (h) => h.includes('VALOR') || h.includes('GASTADO') || h.includes('COSTO')],
    ['facturacion', (h) => h.includes('FACTURACION')],
  ];
  for (const sheet of wb.sheets) {
    const header = findHeader(sheet, matchers);
    const suc = await sucursalByName(sheet.name);
    if (!header) { bump(summary, 'Maquinarias', sheet.name, 'leidas', 0).detalle.push('Hoja sin encabezados reconocibles: no se importó nada.'); continue; }
    if (!suc) { bump(summary, 'Maquinarias', sheet.name, 'error', 0).detalle.push(`La hoja "${sheet.name}" no corresponde a ninguna sucursal: no se importó.`); continue; }
    for (const row of dataRows(sheet, header)) {
      const s = bump(summary, 'Maquinarias', sheet.name, 'leidas');
      const flags = [];
      const g = (f) => get(row, header, f);
      const fecha = toDate(g('fecha'));
      if (!fecha) flags.push('Sin fecha');
      const motivoRaw = R.textOrNull(cellText(g('motivo')));
      const mk = R.key(motivoRaw || '');
      let motivo = null;
      if (mk.includes('PREVENT') || mk.includes('LIMPIEZA')) motivo = 'PREVENTIVO';
      else if (mk.includes('REPARACION') || mk.includes('FALLA') || mk.includes('CORRECT')) motivo = 'CORRECTIVO';
      else flags.push(motivoRaw ? `Motivo "${motivoRaw}" no reconocido` : 'Sin motivo');
      const maquina = await catalogValue('mq_maquina', g('maquina'), flags, 'Máquina');
      if (!maquina) flags.push('Sin máquina');
      const costo = parseMoney(g('costo'));
      if (costo === undefined) flags.push(`Valor "${cellText(g('costo'))}" no se pudo leer como importe`);
      const facturacion = R.textOrNull(cellText(g('facturacion')));
      const tercerizado = (costo !== null && costo !== undefined) || !!facturacion;
      const descripcion = R.textOrNull(cellText(g('descripcion')));
      if (!descripcion) flags.push('Sin descripción');

      const importKey = makeKey(sheet.name, row.cells.map(cellText));
      const result = await insertOnce('ctl_machine_interventions', importKey, () => db.run(
        `INSERT INTO ctl_machine_interventions
           (sucursal_id, fecha, maquina, motivo, descripcion, realizado_por, costo, datos_facturacion, import_key, import_flags)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [suc.id, fecha, maquina, motivo, descripcion, tercerizado ? 'TERCERIZADO' : null, costo ?? null, facturacion, importKey,
          flags.length ? JSON.stringify(flags) : null]
      ));
      s[result] += 1;
      if (flags.length && result === 'importadas') { s.marcadas += 1; s.detalle.push(`Fila ${row.rowNum}: ${flags.join('; ')}`); }
    }
  }
}

// ------------------------ LUCES DE EMERGENCIA -------------------------
const FAILURE_HINT = /NO FUNC|NO PREND|AGOTAD|FALLA|ROT[OA]|QUEMAD|NO ANDA|DESCARGAD|SIN BATER/;

async function importLuces(file, summary) {
  const wb = readWorkbook(file);
  const makeKey = keyFactory('le');
  const matchers = [
    ['fecha_control', (h) => h.includes('FECHA')],
    ['zona', (h) => h === 'ZONA' || h.startsWith('ZONA')],
    ['sala', (h) => h === 'SALA' || h.startsWith('SALA')],
    ['tipo_equipo', (h) => h.includes('TIPO')],
    ['cantidad', (h) => h.includes('CANTIDAD')],
    ['estado_bateria', (h) => h.includes('BATERIA')],
    ['estado_luces', (h) => h.includes('LUCES') || h.includes('LUZ')],
    ['estado_placa', (h) => h.includes('PLACA')],
    ['estado_fusibles', (h) => h.includes('FUSIBLE')],
    ['estado_fuente', (h) => h.includes('FUENTE')],
    ['estado_reles', (h) => h.includes('RELE')],
    ['observaciones', (h) => h.includes('OBSERV')],
  ];
  const STATE_FIELDS = ['estado_bateria', 'estado_luces', 'estado_placa', 'estado_fusibles', 'estado_fuente', 'estado_reles'];
  for (const sheet of wb.sheets) {
    const header = findHeader(sheet, matchers);
    const suc = await sucursalByName(sheet.name);
    if (!header) { bump(summary, 'Luces de emergencia', sheet.name, 'leidas', 0).detalle.push('Hoja sin encabezados reconocibles: no se importó nada.'); continue; }
    if (!suc) { bump(summary, 'Luces de emergencia', sheet.name, 'error', 0).detalle.push(`La hoja "${sheet.name}" no corresponde a ninguna sucursal: no se importó.`); continue; }
    for (const row of dataRows(sheet, header)) {
      const s = bump(summary, 'Luces de emergencia', sheet.name, 'leidas');
      const flags = [];
      const g = (f) => get(row, header, f);
      const fecha = toDate(g('fecha_control'));
      if (!fecha) flags.push('Sin fecha de control');
      const states = {};
      for (const f of STATE_FIELDS) {
        const raw = R.textOrNull(cellText(g(f)));
        if (!raw) { states[f] = null; continue; }
        const v = ['OK', 'NO FUNCIONA', 'NO APLICA'].find((e) => R.key(e) === R.key(raw));
        if (!v) flags.push(`${f.replace('estado_', 'Estado ')} "${raw}" no reconocido`);
        states[f] = v || null;
      }
      if (STATE_FIELDS.every((f) => !states[f])) flags.push('Sin ningún estado cargado');
      const cantidadRaw = cellText(g('cantidad'));
      let cantidad = null;
      if (R.emptyish(cantidadRaw)) flags.push('Sin cantidad');
      else {
        cantidad = Number(String(cantidadRaw).replace(',', '.'));
        if (!Number.isInteger(cantidad)) { flags.push(`Cantidad "${cantidadRaw}" no es un número entero`); cantidad = null; }
      }
      const obs = R.textOrNull(cellText(g('observaciones')));
      if (obs && FAILURE_HINT.test(R.key(obs)) && STATE_FIELDS.every((f) => states[f] !== 'NO FUNCIONA')) {
        flags.push('Estado OK pero la observación indica una falla: revisar');
      }
      const zona = await catalogValue('le_zona', g('zona'), flags, 'Zona');
      const sala = await catalogValue('le_sala', g('sala'), flags, 'Sala', suc.id);
      const tipo = await catalogValue('le_tipo_equipo', g('tipo_equipo'), flags, 'Tipo de equipo');

      const importKey = makeKey(sheet.name, row.cells.map(cellText));
      const result = await insertOnce('ctl_emergency_light_checks', importKey, () => db.run(
        `INSERT INTO ctl_emergency_light_checks
           (sucursal_id, fecha_control, zona, sala, tipo_equipo, cantidad, estado_bateria, estado_luces, estado_placa, estado_fusibles,
            estado_fuente, estado_reles, observaciones, import_key, import_flags)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [suc.id, fecha, zona, sala, tipo, cantidad, states.estado_bateria, states.estado_luces, states.estado_placa, states.estado_fusibles,
          states.estado_fuente, states.estado_reles, obs, importKey, flags.length ? JSON.stringify(flags) : null]
      ));
      s[result] += 1;
      if (flags.length && result === 'importadas') { s.marcadas += 1; s.detalle.push(`Fila ${row.rowNum}: ${flags.join('; ')}`); }
    }
  }
}

// ------------------------------- main --------------------------------
async function main() {
  if (!fs.existsSync(DIR)) {
    console.error(`No existe la carpeta ${DIR}. Copiá ahí los cuatro Excel (MATAFUEGOS.xlsx, Entrega_de_Handys.xlsx,\nCONTROL_PREVENTIVO_Y_CORRECTIVO_MAQUINARIAS.xlsx, SISTEMAS_LUCES_DE_EMERGENCIA.xlsx) y volvé a correrlo.`);
    process.exit(1);
  }
  await schema.init();
  const files = fs.readdirSync(DIR).filter((f) => /\.xlsx$/i.test(f) && !f.startsWith('~$'));
  const summary = makeSummary();
  const importers = { matafuegos: importMatafuegos, handys: importHandys, maquinarias: importMaquinarias, luces: importLuces };
  const found = {};
  for (const [control, re] of Object.entries(FILES)) {
    const file = files.find((f) => re.test(f) && !Object.values(found).includes(f));
    if (!file) { console.warn(`⚠ No se encontró el Excel de ${control} en ${DIR}`); continue; }
    found[control] = file;
    console.log(`→ ${control}: ${file}${DRY_RUN ? ' (simulación, no se guarda nada)' : ''}`);
    await importers[control](path.join(DIR, file), summary);
  }

  console.log('\n================ RESUMEN DE IMPORTACIÓN ================');
  const totals = {};
  for (const s of summary.values()) {
    totals[s.control] = (totals[s.control] || 0) + s.leidas;
    console.log(`\n[${s.control}] hoja "${s.sheet}": ${s.leidas} leídas · ${s.importadas} importadas · ${s.ya_estaban} ya estaban (no se duplicaron) · ${s.marcadas} marcadas`);
    for (const d of s.detalle) console.log(`   - ${d}`);
  }
  console.log('\nTotales leídos por control (esperado según el análisis):');
  const label = { matafuegos: 'Matafuegos', handys: 'Handys', maquinarias: 'Maquinarias', luces: 'Luces de emergencia' };
  for (const [k, expected] of Object.entries(EXPECTED)) {
    const got = totals[label[k]] || 0;
    console.log(`   ${label[k]}: ${got} ${got === expected ? '✓' : `✗ (se esperaban ${expected})`}`);
  }
}

main().then(() => process.exit(0)).catch((err) => { console.error(err); process.exit(1); });
