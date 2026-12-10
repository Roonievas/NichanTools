// ---------------------------------------------------------------------
// Lectura de un Excel subido para los asistentes de importación de la app
// (Inventario, Vencimientos, Pedidos, Pósters).
//
// A diferencia de src/concesiones-lectura.js (que devuelve la primera hoja
// tal cual, para los reportes de Concesiones), acá:
//   - se usa la primera hoja QUE TIENE DATOS (los Excel exportados suelen
//     traer una hoja vacía o de portada adelante);
//   - se leen todas las filas; las vacías se saltean pero cada fila conserva
//     su número real en la hoja ("numeros"), para mostrarlo en pantalla;
//   - las celdas con formato de fecha salen como texto AAAA-MM-DD.
//
// El encabezado puede no estar en la primera fila (títulos, "Fecha: ...",
// celdas combinadas): eso lo resuelve el asistente (public/js/importador.js),
// que busca la fila de encabezado entre las primeras.
// ---------------------------------------------------------------------
const { readXls, isXls } = require('./xls-reader');
const { readWorkbookBuffer } = require('./xlsx-reader');
const { isXlsx } = require('./concesiones-lectura');

const vacia = (c) => c === null || c === undefined || String(c).trim() === '';

function limpiar(c) {
  if (vacia(c)) return '';
  if (typeof c === 'number') return c;
  if (typeof c === 'boolean') return c ? 'Sí' : 'No';
  if (typeof c === 'object' && ('date' in c || 'serial' in c)) return c.date || c.serial;
  return String(c).replace(/\s+/g, ' ').trim();
}

// Hojas del libro como [{ nombre, filas: [{ n (nº de fila en la hoja), celdas }] }].
function hojas(buf) {
  if (isXls(buf)) {
    const primera = readXls(buf, { dates: true });
    const out = [];
    for (const nombre of primera.sheetNames) {
      const h = nombre === primera.sheetNames[0] ? primera : readXls(buf, { sheet: nombre, dates: true });
      const izq = new Array(h.firstCol || 0).fill(null);
      out.push({ nombre, filas: h.rows.map((celdas, i) => ({ n: (h.firstRow || 0) + i + 1, celdas: izq.length ? [...izq, ...celdas] : celdas })) });
    }
    return out;
  }
  if (isXlsx(buf)) {
    const wb = readWorkbookBuffer(buf);
    return wb.sheets.map((s) => ({ nombre: s.name, filas: s.rows.map((r) => ({ n: r.rowNum, celdas: Array.from(r.cells, (v) => (v === undefined ? null : v)) })) }));
  }
  throw new Error('No es un archivo de Excel (.xls o .xlsx)');
}

// Devuelve { hoja, filas, numeros, total }: las filas con algún dato de la
// primera hoja que tiene datos (hasta "max"), y el número de cada una.
function leerParaImportar(buf, max = 8000) {
  const todas = hojas(buf);
  if (!todas.length) throw new Error('El archivo no tiene hojas');
  for (const h of todas) {
    const filas = []; const numeros = [];
    let total = 0;
    for (const f of h.filas) {
      const celdas = (f.celdas || []).map(limpiar);
      while (celdas.length && celdas[celdas.length - 1] === '') celdas.pop();
      if (!celdas.length) continue;
      total += 1;
      if (filas.length < max) { filas.push(celdas); numeros.push(f.n); }
    }
    if (filas.length) return { hoja: h.nombre, filas, numeros, total };
  }
  return { hoja: todas[0].nombre, filas: [], numeros: [], total: 0 };
}

module.exports = { leerParaImportar };
