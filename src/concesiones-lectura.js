// Módulo Concesiones (Ronda C2): lectura de los reportes subidos.
//
// Convierte un .xls (src/xls-reader.js) o un .xlsx (src/xlsx-reader.js) en
// la matriz de filas que esperan los lectores del objeto L
// (public/js/concesiones-calculo.js): la primera hoja, como
// sheet_to_json(ws, {header:1, raw:true, defval:null}) de SheetJS.
// El formato se reconoce por el contenido (firma del archivo), no por la
// extensión del nombre.
const { readXls, isXls } = require('./xls-reader');
const { readWorkbookBuffer } = require('./xlsx-reader');

function isXlsx(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

// Filas {rowNum, cells} del lector de .xlsx -> matriz desde la primera
// fila/columna con celdas hasta la última, con filas vacías intermedias.
// Las fechas ({date, serial}) quedan como número de serie, igual que en el
// lector de .xls (L.toISO lo convierte).
function xlsxRowsToAoa(rows) {
  let r0 = Infinity, r1 = -1, c0 = Infinity, c1 = -1;
  for (const { rowNum, cells } of rows) {
    cells.forEach((_, c) => {
      if (rowNum < r0) r0 = rowNum; if (rowNum > r1) r1 = rowNum;
      if (c < c0) c0 = c; if (c > c1) c1 = c;
    });
  }
  if (r1 < 0) return [];
  const byRow = new Map(rows.map((r) => [r.rowNum, r.cells]));
  const aoa = [];
  for (let r = r0; r <= r1; r++) {
    const cells = byRow.get(r) || [];
    const row = [];
    for (let c = c0; c <= c1; c++) {
      let v = cells[c];
      if (v && typeof v === 'object' && 'serial' in v) v = v.serial;
      row.push(v === undefined ? null : v);
    }
    aoa.push(row);
  }
  return aoa;
}

// Devuelve { formato: 'xls' | 'xlsx', aoa }. Tira Error con un mensaje
// para mostrar si el archivo no es un Excel que se pueda leer.
function readReportAoa(buf) {
  if (isXls(buf)) return { formato: 'xls', aoa: readXls(buf).rows };
  if (isXlsx(buf)) {
    const wb = readWorkbookBuffer(buf);
    if (!wb.sheets.length) throw new Error('El .xlsx no tiene hojas');
    return { formato: 'xlsx', aoa: xlsxRowsToAoa(wb.sheets[0].rows) };
  }
  throw new Error('No es un archivo de Excel (.xls o .xlsx)');
}

module.exports = { readReportAoa, xlsxRowsToAoa, isXlsx };
