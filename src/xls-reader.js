// Módulo Concesiones (docs/concesiones/PLAN.md, punto 5): lector mínimo de
// .xls (Excel 97-2003, BIFF8), solo lectura y sin dependencias, con el
// mismo criterio que src/xlsx-reader.js.
//
// Un .xls es un "Compound File Binary" (CFB): un pequeño sistema de
// archivos dentro del archivo, con sectores encadenados por una tabla FAT.
// Adentro, el flujo "Workbook" tiene los registros BIFF8:
//   - globales: BOF, FILEPASS (protegido), DATEMODE, FORMAT, XF, SST
//     (+ CONTINUE), BOUNDSHEET (nombre y posición de cada hoja), EOF;
//   - por hoja: BOF, DIMENSIONS, LABELSST, LABEL, RSTRING, NUMBER, RK, MULRK,
//     FORMULA (+ STRING con el resultado de texto), BOOLERR, BLANK, MULBLANK,
//     EOF.
//
// Devuelve la hoja como matriz de filas (array de arrays, null en celdas
// vacías), igual que sheet_to_json(ws, {header:1, raw:true, defval:null})
// de SheetJS, que es lo que esperan los lectores del objeto L
// (public/js/concesiones-calculo.js):
//   - la matriz arranca en la primera fila/columna del rango de la hoja
//     (registro DIMENSIONS) e incluye las filas vacías intermedias;
//   - números como número (también las fechas: quedan como número de serie
//     de Excel, sistema 1900; L.toISO los convierte);
//   - textos tal cual, booleanos como true/false, errores (#N/A...) como null.
// ---------------------------------------------------------------------

const CFB_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

function isXls(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 512 && buf.subarray(0, 8).equals(CFB_SIGNATURE);
}

// =====================================================================
// Contenedor Compound File Binary
// =====================================================================
function readCfb(buf) {
  if (!isXls(buf)) throw new Error('No es un archivo .xls (Excel 97-2003)');
  const sectorSize = 1 << buf.readUInt16LE(0x1e);
  const miniSectorSize = 1 << buf.readUInt16LE(0x20);
  const numFatSectors = buf.readUInt32LE(0x2c);
  const firstDirSector = buf.readUInt32LE(0x30);
  const miniCutoff = buf.readUInt32LE(0x38);
  const firstMiniFatSector = buf.readUInt32LE(0x3c);
  const firstDifatSector = buf.readUInt32LE(0x44);
  const numDifatSectors = buf.readUInt32LE(0x48);
  if (sectorSize !== 512 && sectorSize !== 4096) throw new Error('Tamaño de sector inválido en el .xls');

  const sectorCount = Math.floor((buf.length - sectorSize) / sectorSize) + 1;
  const sector = (n) => {
    const start = (n + 1) * sectorSize;
    if (n >= sectorCount || start >= buf.length) throw new Error('El .xls está incompleto o dañado (sector fuera de rango)');
    return buf.subarray(start, Math.min(start + sectorSize, buf.length));
  };

  // Lista de sectores de la FAT: 109 en la cabecera + cadena DIFAT.
  const fatSectors = [];
  for (let i = 0; i < 109 && fatSectors.length < numFatSectors; i++) {
    const s = buf.readUInt32LE(0x4c + i * 4);
    if (s === FREESECT || s === ENDOFCHAIN) break;
    fatSectors.push(s);
  }
  let difat = firstDifatSector;
  const perDifat = sectorSize / 4 - 1;
  for (let k = 0; k < numDifatSectors && difat !== ENDOFCHAIN && difat !== FREESECT; k++) {
    const d = sector(difat);
    for (let i = 0; i < perDifat && fatSectors.length < numFatSectors; i++) {
      const s = d.readUInt32LE(i * 4);
      if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
    }
    difat = d.readUInt32LE(perDifat * 4);
  }
  const fat = [];
  for (const s of fatSectors) {
    const d = sector(s);
    for (let i = 0; i + 4 <= d.length; i += 4) fat.push(d.readUInt32LE(i));
  }

  // Sigue una cadena de la FAT (con protección contra ciclos).
  const chain = (start, table) => {
    const out = [];
    const seen = new Set();
    let s = start;
    while (s !== ENDOFCHAIN && s !== FREESECT) {
      if (s >= table.length || seen.has(s)) throw new Error('El .xls está dañado (cadena de sectores inválida)');
      seen.add(s);
      out.push(s);
      s = table[s];
    }
    return out;
  };
  const readChain = (start) => Buffer.concat(chain(start, fat).map(sector));

  // Directorio: entradas de 128 bytes.
  const dir = readChain(firstDirSector);
  const entries = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLen = dir.readUInt16LE(off + 64);
    const type = dir[off + 66];
    if (type === 0) { entries.push(null); continue; }
    const name = dir.subarray(off, off + Math.max(0, nameLen - 2)).toString('utf16le');
    entries.push({ name, type, start: dir.readUInt32LE(off + 116), size: dir.readUInt32LE(off + 120) });
  }
  const root = entries.find((e) => e && e.type === 5);
  if (!root) throw new Error('El .xls está dañado (sin entrada raíz)');

  let miniStream = null;
  let miniFat = null;
  const readStream = (entry) => {
    if (entry.size >= miniCutoff) return readChain(entry.start).subarray(0, entry.size);
    // Flujo chico: vive en el mini-stream (sectores de 64 bytes).
    if (!miniStream) {
      miniStream = readChain(root.start).subarray(0, root.size);
      miniFat = [];
      if (firstMiniFatSector !== ENDOFCHAIN && firstMiniFatSector !== FREESECT) {
        const mf = readChain(firstMiniFatSector);
        for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(mf.readUInt32LE(i));
      }
    }
    const parts = chain(entry.start, miniFat).map((s) => miniStream.subarray(s * miniSectorSize, (s + 1) * miniSectorSize));
    return Buffer.concat(parts).subarray(0, entry.size);
  };

  return {
    names: entries.filter(Boolean).map((e) => e.name),
    stream(name) {
      const e = entries.find((x) => x && x.type === 2 && x.name.toLowerCase() === name.toLowerCase());
      return e ? readStream(e) : null;
    },
  };
}

// =====================================================================
// Registros BIFF8
// =====================================================================
const R = {
  BOF: 0x0809, EOF: 0x000a, CONTINUE: 0x003c, FILEPASS: 0x002f, DATEMODE: 0x0022,
  FORMAT: 0x041e, XF: 0x00e0, SST: 0x00fc, BOUNDSHEET: 0x0085, DIMENSIONS: 0x0200,
  LABELSST: 0x00fd, LABEL: 0x0204, RSTRING: 0x00d6, NUMBER: 0x0203, RK: 0x027e,
  MULRK: 0x00bd, FORMULA: 0x0006, STRING: 0x0207, BOOLERR: 0x0205,
  BLANK: 0x0201, MULBLANK: 0x00be,
};

// Registros de un subflujo (de su BOF a su EOF, incluidos subflujos
// anidados como gráficos incrustados). Cada uno: {type, offset, data,
// conts: [datos de los CONTINUE que le siguen]}.
function readRecords(wb, from = 0) {
  const out = [];
  let pos = from;
  let depth = 0;
  while (pos + 4 <= wb.length) {
    const type = wb.readUInt16LE(pos);
    const len = wb.readUInt16LE(pos + 2);
    if (pos + 4 + len > wb.length) break;
    const data = wb.subarray(pos + 4, pos + 4 + len);
    if (type === R.CONTINUE && out.length) out[out.length - 1].conts.push(data);
    else out.push({ type, offset: pos, data, conts: [] });
    pos += 4 + len;
    if (type === R.BOF) depth++;
    if (type === R.EOF && --depth <= 0) break;
  }
  return out;
}

// Lector secuencial sobre un registro + sus CONTINUE. Al cruzar de un
// segmento a otro en medio de los caracteres de un texto, el CONTINUE
// arranca con un byte de opciones nuevo (compresión de lo que sigue).
class SegReader {
  constructor(segments) { this.segs = segments; this.i = 0; this.pos = 0; }
  ensure() {
    while (this.i < this.segs.length && this.pos >= this.segs[this.i].length) { this.i++; this.pos = 0; }
    if (this.i >= this.segs.length) throw new Error('El .xls está dañado (texto incompleto)');
  }
  u8() { this.ensure(); return this.segs[this.i][this.pos++]; }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() + this.u16() * 0x10000) >>> 0; }
  skip(n) {
    while (n > 0) { this.ensure(); const k = Math.min(n, this.segs[this.i].length - this.pos); this.pos += k; n -= k; }
  }
  done() {
    while (this.i < this.segs.length && this.pos >= this.segs[this.i].length) { this.i++; this.pos = 0; }
    return this.i >= this.segs.length;
  }
  // Caracteres de un texto: "comprimido" = 1 byte por carácter (U+0000 a
  // U+00FF, es decir Latin-1); si no, UTF-16LE.
  chars(count, highByte) {
    let s = '';
    let hi = highByte;
    let first = true;
    while (count > 0) {
      if (!first && this.pos >= this.segs[this.i].length) {
        this.i++; this.pos = 0;
        if (this.i >= this.segs.length) throw new Error('El .xls está dañado (texto incompleto)');
        hi = (this.segs[this.i][this.pos++] & 0x01) === 1;
      } else if (first) {
        // Un texto puede empezar justo al comienzo de un CONTINUE.
        this.ensure();
      }
      first = false;
      const seg = this.segs[this.i];
      const avail = seg.length - this.pos;
      const n = Math.min(count, hi ? Math.floor(avail / 2) : avail);
      if (n <= 0) { this.pos = seg.length; continue; }
      const bytes = seg.subarray(this.pos, this.pos + (hi ? n * 2 : n));
      s += hi ? bytes.toString('utf16le') : bytes.toString('latin1');
      this.pos += bytes.length;
      count -= n;
    }
    return s;
  }
  // XLUnicodeRichExtendedString (SST) o XLUnicodeString (LABEL, STRING).
  unicodeString(cchBytes = 2) {
    const cch = cchBytes === 1 ? this.u8() : this.u16();
    const flags = this.u8();
    const rich = flags & 0x08 ? this.u16() : 0;
    const ext = flags & 0x04 ? this.u32() : 0;
    const s = this.chars(cch, (flags & 0x01) === 1);
    if (rich) this.skip(rich * 4);
    if (ext) this.skip(ext);
    return s;
  }
}

function rkValue(rk) {
  let v;
  if (rk & 0x02) {
    v = rk >> 2; // entero de 30 bits con signo
  } else {
    const b = Buffer.alloc(8);
    b.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    v = b.readDoubleLE(0);
  }
  return rk & 0x01 ? v / 100 : v;
}

// Formatos de número que son fechas: los predefinidos y los propios cuyo
// código tiene d/m/y fuera de textos entre comillas y corchetes.
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
function isDateFormatCode(code) {
  const c = String(code || '').toLowerCase().replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  return /[dmy]/.test(c) && !/^[#0.,%\s]*$/.test(c);
}

// =====================================================================
// Libro
// =====================================================================
function readGlobals(wb) {
  const recs = readRecords(wb, 0);
  if (!recs.length || recs[0].type !== R.BOF) throw new Error('El .xls no tiene un libro válido');
  const version = recs[0].data.readUInt16LE(0);
  if (version !== 0x0600) throw new Error('Formato de Excel no soportado (solo Excel 97-2003, BIFF8)');
  const g = { sst: [], sheets: [], xfFormats: [], customFormats: new Map(), date1904: false };
  for (const r of recs) {
    if (r.type === R.EOF) break;
    switch (r.type) {
      case R.FILEPASS: throw new Error('El archivo está protegido con contraseña');
      case R.DATEMODE: g.date1904 = r.data.readUInt16LE(0) === 1; break;
      case R.FORMAT: {
        const rd = new SegReader([r.data, ...r.conts]);
        const id = rd.u16();
        g.customFormats.set(id, rd.unicodeString(2));
        break;
      }
      case R.XF: g.xfFormats.push(r.data.readUInt16LE(2)); break;
      case R.SST: {
        const rd = new SegReader([r.data, ...r.conts]);
        rd.u32(); // total de usos
        const unique = rd.u32();
        for (let k = 0; k < unique && !rd.done(); k++) g.sst.push(rd.unicodeString(2));
        break;
      }
      case R.BOUNDSHEET: {
        const rd = new SegReader([r.data]);
        const pos = rd.u32();
        rd.u8(); // visible/oculta
        const kind = rd.u8(); // 0 = hoja de cálculo
        g.sheets.push({ name: rd.unicodeString(1), pos, kind });
        break;
      }
      default: break;
    }
  }
  g.isDateXf = (ixfe) => {
    const fmt = g.xfFormats[ixfe];
    if (fmt === undefined) return false;
    return BUILTIN_DATE_FORMATS.has(fmt) || (g.customFormats.has(fmt) && isDateFormatCode(g.customFormats.get(fmt)));
  };
  return g;
}

function readSheetCells(wb, g, pos, opts = {}) {
  const recs = readRecords(wb, pos);
  if (!recs.length || recs[0].type !== R.BOF) throw new Error('El .xls está dañado (hoja sin inicio)');
  const cells = new Map(); // "fila,col" -> valor
  let dims = null;
  let minR = Infinity, maxR = -1, minC = Infinity, maxC = -1;
  const put = (row, col, value) => {
    cells.set(row + ',' + col, value);
    if (row < minR) minR = row; if (row > maxR) maxR = row;
    if (col < minC) minC = col; if (col > maxC) maxC = col;
  };
  // Número con formato de fecha en un libro de sistema 1904: se lleva al
  // sistema 1900 (el que entiende L.toISO).
  // Con opts.dates (importadores de la app), las celdas con formato de fecha
  // salen como texto AAAA-MM-DD en lugar del número de serie.
  const numberAt = (ixfe, v) => {
    if (!g.isDateXf(ixfe)) return v;
    const serie = g.date1904 ? v + 1462 : v;
    if (!opts.dates) return serie;
    const d = new Date(Math.round((Math.floor(serie) - 25569) * 86400000));
    return Number.isNaN(d.getTime()) || serie < 1 ? serie : d.toISOString().slice(0, 10);
  };
  let pendingFormula = null; // celda FORMULA esperando su registro STRING

  for (let k = 1; k < recs.length; k++) {
    const { type, data, conts } = recs[k];
    if (type === R.EOF) break;
    if (type === R.BOF) { // subflujo anidado (gráfico incrustado): se saltea
      while (k < recs.length && recs[k].type !== R.EOF) k++;
      continue;
    }
    switch (type) {
      case R.DIMENSIONS:
        dims = { r0: data.readUInt32LE(0), r1: data.readUInt32LE(4) - 1, c0: data.readUInt16LE(8), c1: data.readUInt16LE(10) - 1 };
        break;
      case R.LABELSST: {
        const idx = data.readUInt32LE(6);
        put(data.readUInt16LE(0), data.readUInt16LE(2), g.sst[idx] ?? null);
        break;
      }
      case R.LABEL:
      case R.RSTRING: {
        const rd = new SegReader([data.subarray(6), ...conts]);
        put(data.readUInt16LE(0), data.readUInt16LE(2), rd.unicodeString(2));
        break;
      }
      case R.NUMBER:
        put(data.readUInt16LE(0), data.readUInt16LE(2), numberAt(data.readUInt16LE(4), data.readDoubleLE(6)));
        break;
      case R.RK:
        put(data.readUInt16LE(0), data.readUInt16LE(2), numberAt(data.readUInt16LE(4), rkValue(data.readUInt32LE(6))));
        break;
      case R.MULRK: {
        const row = data.readUInt16LE(0);
        const col0 = data.readUInt16LE(2);
        const n = (data.length - 6) / 6;
        for (let i = 0; i < n; i++) {
          const off = 4 + i * 6;
          put(row, col0 + i, numberAt(data.readUInt16LE(off), rkValue(data.readUInt32LE(off + 2))));
        }
        break;
      }
      case R.FORMULA: {
        const row = data.readUInt16LE(0), col = data.readUInt16LE(2), ixfe = data.readUInt16LE(4);
        if (data.readUInt16LE(12) === 0xffff) {
          const kind = data[6];
          if (kind === 0) pendingFormula = { row, col }; // el texto viene en STRING
          else if (kind === 1) put(row, col, data[8] !== 0);
          else if (kind === 2) put(row, col, null); // error
          else if (kind === 3) put(row, col, '');
        } else {
          put(row, col, numberAt(ixfe, data.readDoubleLE(6)));
        }
        break;
      }
      case R.STRING:
        if (pendingFormula) {
          const rd = new SegReader([data, ...conts]);
          put(pendingFormula.row, pendingFormula.col, rd.unicodeString(2));
          pendingFormula = null;
        }
        break;
      case R.BOOLERR:
        put(data.readUInt16LE(0), data.readUInt16LE(2), data[7] === 1 ? null : data[6] !== 0);
        break;
      default: break; // BLANK/MULBLANK y el resto: sin valor
    }
  }

  // Rango: el declarado en DIMENSIONS (como SheetJS), ampliado si alguna
  // celda quedara afuera.
  let r0 = minR, r1 = maxR, c0 = minC, c1 = maxC;
  if (dims && dims.r1 >= dims.r0 && dims.c1 >= dims.c0) {
    r0 = Math.min(r0, dims.r0); r1 = Math.max(r1, dims.r1);
    c0 = Math.min(c0, dims.c0); c1 = Math.max(c1, dims.c1);
  }
  const rows = [];
  if (r1 < 0) return rows;
  if (opts.origen) { opts.origen.fila = r0; opts.origen.columna = c0; }
  for (let r = r0; r <= r1; r++) {
    const row = [];
    for (let c = c0; c <= c1; c++) {
      const v = cells.get(r + ',' + c);
      row.push(v === undefined ? null : v);
    }
    rows.push(row);
  }
  return rows;
}

// Lee un .xls (Buffer). Devuelve { sheetNames, rows } de la primera hoja de
// cálculo (o de la hoja indicada por nombre). Con dates: true, las fechas
// salen como AAAA-MM-DD. firstRow / firstCol: dónde empieza la matriz en
// la hoja (base 0).
function readXls(buf, { sheet = null, dates = false } = {}) {
  const cfb = readCfb(buf);
  const wb = cfb.stream('Workbook') || cfb.stream('Book');
  if (!wb) throw new Error('El .xls no tiene libro (flujo Workbook)');
  const g = readGlobals(wb);
  const worksheets = g.sheets.filter((s) => s.kind === 0);
  if (!worksheets.length) throw new Error('El .xls no tiene hojas de cálculo');
  const target = sheet ? worksheets.find((s) => s.name === sheet) : worksheets[0];
  if (!target) throw new Error(`No existe la hoja "${sheet}"`);
  const origen = { fila: 0, columna: 0 };
  const rows = readSheetCells(wb, g, target.pos, { dates, origen });
  return { sheetNames: worksheets.map((s) => s.name), rows, firstRow: origen.fila, firstCol: origen.columna };
}

module.exports = { readXls, isXls };
