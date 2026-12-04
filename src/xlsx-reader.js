// Ronda 21: lector mínimo de .xlsx (solo lectura), sin dependencias, para
// el script de importación de Controles. Mismo criterio que
// src/xlsx-writer.js: el proyecto no usa librerías de npm, así que se
// implementa lo justo con módulos nativos de Node:
//   - .xlsx es un ZIP: se lee el directorio central y se descomprime cada
//     entrada con zlib (deflate) o se toma tal cual (stored).
//   - workbook.xml + rels -> nombre y archivo de cada hoja.
//   - sharedStrings.xml -> textos compartidos.
//   - styles.xml -> qué formatos numéricos son FECHAS (para convertir el
//     número de serie de Excel a AAAA-MM-DD).
//   - sheetN.xml -> celdas (texto compartido, texto en línea, número,
//     booleano, fórmula con valor cacheado).
// Las listas desplegables (dataValidations) se leen también, por si se
// quieren comparar con los catálogos.
const fs = require('node:fs');
const zlib = require('node:zlib');

function readZipEntries(buf) {
  // Fin del directorio central: firma 0x06054b50, buscada desde el final.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('El archivo no es un .xlsx válido (no se encontró el índice del ZIP)');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('ZIP dañado (directorio central)');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    entries.set(name, { method, compSize, localOff });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return {
    has: (name) => entries.has(name),
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const lnameLen = buf.readUInt16LE(e.localOff + 26);
      const lextraLen = buf.readUInt16LE(e.localOff + 28);
      const start = e.localOff + 30 + lnameLen + lextraLen;
      const data = buf.subarray(start, start + e.compSize);
      if (e.method === 0) return data.toString('utf8');
      if (e.method === 8) return zlib.inflateRawSync(data).toString('utf8');
      throw new Error(`Compresión ZIP no soportada (${e.method})`);
    },
  };
}

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function attr(tag, name) {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : null;
}

// Texto de un <si>/<is>: concatena todos los <t> (texto con formato mixto
// viene partido en varios <r><t>), ignorando la guía fonética <rPh>.
function richText(xml) {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g;
  let m;
  while ((m = re.exec(clean))) out += m[1] ? decodeXml(m[1]) : '';
  return out;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

function dateStyleIndexes(stylesXml) {
  const result = new Set();
  if (!stylesXml) return result;
  const customDate = new Set();
  const numFmtsBlock = /<numFmts[\s\S]*?<\/numFmts>/.exec(stylesXml);
  if (numFmtsBlock) {
    for (const m of numFmtsBlock[0].matchAll(/<numFmt\b[^>]*>/g)) {
      const id = Number(attr(m[0], 'numFmtId'));
      const code = (attr(m[0], 'formatCode') || '').toLowerCase().replace(/"[^"]*"|\[[^\]]*\]/g, '');
      if (/[dmy]/.test(code) && !/^[#0.,%\s]*$/.test(code)) customDate.add(id);
    }
  }
  const cellXfs = /<cellXfs[\s\S]*?<\/cellXfs>/.exec(stylesXml);
  if (cellXfs) {
    let idx = 0;
    for (const m of cellXfs[0].matchAll(/<xf\b[^>]*\/?>/g)) {
      const fmt = Number(attr(m[0], 'numFmtId'));
      if (BUILTIN_DATE_FORMATS.has(fmt) || customDate.has(fmt)) result.add(idx);
      idx++;
    }
  }
  return result;
}

// Número de serie de Excel (sistema 1900) -> AAAA-MM-DD.
function serialToIso(serial) {
  const ms = Math.round((Number(serial) - 25569) * 86400000);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

function colIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref)[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseSheet(xml, shared, dateStyles) {
  const rows = [];
  for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
    const rowAttrs = rm[1] || rm[3] || '';
    const rowNum = Number(attr(`<row ${rowAttrs}>`, 'r')) || rows.length + 1;
    const cells = [];
    const body = rm[2] || '';
    for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = `<c ${cm[1]}>`;
      const ref = attr(tag, 'r');
      const t = attr(tag, 't');
      const s = Number(attr(tag, 's'));
      const inner = cm[2] || '';
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
      const raw = vMatch ? decodeXml(vMatch[1]) : null;
      let value = null;
      if (t === 's') value = raw !== null ? shared[Number(raw)] ?? null : null;
      else if (t === 'inlineStr') value = richText(inner);
      else if (t === 'str' || t === 'e') value = raw;
      else if (t === 'b') value = raw === '1';
      else if (t === 'd') value = raw ? String(raw).slice(0, 10) : null;
      else if (raw !== null && raw !== '') {
        const n = Number(raw);
        value = Number.isFinite(n) && dateStyles.has(s) ? { date: serialToIso(n), serial: n } : n;
      }
      const idx = ref ? colIndex(ref) : cells.length;
      cells[idx] = value;
    }
    rows.push({ rowNum, cells });
  }
  return rows;
}

function parseDataValidations(xml) {
  const out = [];
  for (const m of xml.matchAll(/<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/g)) {
    const f1 = /<formula1>([\s\S]*?)<\/formula1>/.exec(m[2]);
    out.push({ type: attr(`<x ${m[1]}>`, 'type'), sqref: attr(`<x ${m[1]}>`, 'sqref'), formula1: f1 ? decodeXml(f1[1]) : null });
  }
  return out;
}

function readWorkbook(filePath) {
  return readWorkbookBuffer(fs.readFileSync(filePath));
}

// Módulo Concesiones (Ronda C2): mismo lector a partir del contenido en
// memoria (archivo subido por la API), sin pasar por el disco.
function readWorkbookBuffer(buf) {
  const zip = readZipEntries(buf);
  const shared = [];
  const sst = zip.read('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(richText(m[1]));
  const dateStyles = dateStyleIndexes(zip.read('xl/styles.xml'));
  const wb = zip.read('xl/workbook.xml');
  if (!wb) throw new Error('El archivo no tiene xl/workbook.xml');
  const rels = zip.read('xl/_rels/workbook.xml.rels') || '';
  const relTarget = new Map();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) relTarget.set(attr(m[0], 'Id'), attr(m[0], 'Target'));
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name');
    const rid = attr(m[0], 'r:id');
    let target = relTarget.get(rid) || '';
    target = target.replace(/^\//, '');
    const path = target.startsWith('xl/') ? target : `xl/${target}`;
    const xml = zip.read(path);
    if (!xml) continue;
    sheets.push({ name, rows: parseSheet(xml, shared, dateStyles), validations: parseDataValidations(xml) });
  }
  return { sheets };
}

module.exports = { readWorkbook, readWorkbookBuffer, serialToIso };
