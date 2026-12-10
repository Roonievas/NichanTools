// Arma archivos de Excel en memoria para las pruebas, sin dependencias:
//   - armarXls:  .xls viejo (Excel 97-2003: contenedor CFB + registros BIFF8),
//                como los que exportan los sistemas de gestión;
//   - armarXlsx: .xlsx comprimido (deflate), con celdas de fecha con estilo.
//
// Los dos reciben hojas = [{ nombre, filas: [[celda, ...], ...] }]. Una celda
// es un texto, un número, null (vacía) o { fecha: 'AAAA-MM-DD', formato }
// (número de serie con formato de fecha; formato 'propio' usa un formato
// personalizado dd/mm/yyyy en vez del de fecha corta que trae Excel).
//
// Los archivos no se guardan en el repositorio: se generan en cada corrida.
const zlib = require('node:zlib');

const serie = (iso) => Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000) + 25569;
const esFecha = (c) => c && typeof c === 'object' && 'fecha' in c;
const vacia = (c) => c === null || c === undefined || c === '';

// =====================================================================
// .xls (BIFF8 dentro de un Compound File Binary)
// =====================================================================
const rec = (tipo, datos = Buffer.alloc(0)) => { const c = Buffer.alloc(4); c.writeUInt16LE(tipo, 0); c.writeUInt16LE(datos.length, 2); return Buffer.concat([c, datos]); };
const latin = (s) => [...s].every((ch) => ch.charCodeAt(0) <= 0xff);
// Texto corto (cantidad de caracteres en 1 byte): nombres de hoja.
function textoCorto(s) { const l = latin(s); return Buffer.concat([Buffer.from([s.length, l ? 0 : 1]), Buffer.from(s, l ? 'latin1' : 'utf16le')]); }
function texto16(s) { const l = latin(s); const c = Buffer.alloc(3); c.writeUInt16LE(s.length, 0); c[2] = l ? 0 : 1; return Buffer.concat([c, Buffer.from(s, l ? 'latin1' : 'utf16le')]); }

// Tabla de textos compartidos. Un registro no pasa de 8224 bytes: lo que
// sigue va en registros CONTINUE, y un texto cortado al medio retoma con un
// byte de opciones (como hace Excel).
function registroSst(textos, usos) {
  const MAX = 8224; const partes = [];
  let actual = [Buffer.alloc(8)]; let largo = 8;
  actual[0].writeUInt32LE(usos, 0); actual[0].writeUInt32LE(textos.length, 4);
  const cerrar = () => { partes.push(Buffer.concat(actual)); actual = []; largo = 0; };
  for (const s of textos) {
    const l = latin(s); const ancho = l ? 1 : 2;
    if (largo + 3 + ancho > MAX) cerrar();
    const c = Buffer.alloc(3); c.writeUInt16LE(s.length, 0); c[2] = l ? 0 : 1; actual.push(c); largo += 3;
    let i = 0;
    while (i < s.length) {
      let caben = Math.floor((MAX - largo) / ancho);
      if (caben <= 0) { cerrar(); actual.push(Buffer.from([l ? 0 : 1])); largo = 1; caben = Math.floor((MAX - largo) / ancho); }
      const n = Math.min(caben, s.length - i);
      const b = Buffer.from(s.slice(i, i + n), l ? 'latin1' : 'utf16le'); actual.push(b); largo += b.length; i += n;
    }
  }
  cerrar();
  return Buffer.concat(partes.map((p, i) => rec(i === 0 ? 0x00fc : 0x003c, p)));
}

function libroBiff(hojas) {
  const textos = []; const indice = new Map(); let usos = 0;
  const idTexto = (s) => { usos += 1; if (!indice.has(s)) { indice.set(s, textos.length); textos.push(s); } return indice.get(s); };
  // Formatos de celda: 0 = general, 1 = fecha corta (14), 2 = dd/mm/yyyy propio (164).
  const xf = (formato) => { const b = Buffer.alloc(20); b.writeUInt16LE(0, 0); b.writeUInt16LE(formato, 2); return rec(0x00e0, b); };
  const bof = (tipo) => { const b = Buffer.alloc(16); b.writeUInt16LE(0x0600, 0); b.writeUInt16LE(tipo, 2); b.writeUInt16LE(0x0dbb, 4); b.writeUInt16LE(0x07cc, 6); return rec(0x0809, b); };

  const cuerpos = hojas.map((h) => {
    const celdas = []; let maxF = 0; let maxC = 0; let minF = Infinity; let minC = Infinity;
    h.filas.forEach((fila, f) => (fila || []).forEach((c, col) => {
      if (vacia(c)) return;
      maxF = Math.max(maxF, f + 1); maxC = Math.max(maxC, col + 1); minF = Math.min(minF, f); minC = Math.min(minC, col);
      const cab = Buffer.alloc(6); cab.writeUInt16LE(f, 0); cab.writeUInt16LE(col, 2);
      if (esFecha(c)) {
        cab.writeUInt16LE(c.formato === 'propio' ? 2 : 1, 4);
        const v = Buffer.alloc(8); v.writeDoubleLE(serie(c.fecha), 0); celdas.push(rec(0x0203, Buffer.concat([cab, v])));
      } else if (typeof c === 'number') {
        if (Number.isInteger(c) && Math.abs(c) < 0x1fffffff) { const v = Buffer.alloc(4); v.writeInt32LE((c << 2) | 2, 0); celdas.push(rec(0x027e, Buffer.concat([cab, v]))); }
        else { const v = Buffer.alloc(8); v.writeDoubleLE(c, 0); celdas.push(rec(0x0203, Buffer.concat([cab, v]))); }
      } else {
        const v = Buffer.alloc(4); v.writeUInt32LE(idTexto(String(c)), 0); celdas.push(rec(0x00fd, Buffer.concat([cab, v])));
      }
    }));
    const dim = Buffer.alloc(14);
    if (celdas.length) { dim.writeUInt32LE(minF, 0); dim.writeUInt32LE(maxF, 4); dim.writeUInt16LE(minC, 8); dim.writeUInt16LE(maxC, 10); }
    return Buffer.concat([bof(0x0010), rec(0x0200, dim), ...celdas, rec(0x000a)]);
  });

  const formato = Buffer.alloc(2); formato.writeUInt16LE(164, 0);
  const antes = Buffer.concat([bof(0x0005), rec(0x0022, Buffer.from([0, 0])), rec(0x041e, Buffer.concat([formato, texto16('dd/mm/yyyy')])), xf(0), xf(14), xf(164)]);
  const despues = Buffer.concat([registroSst(textos, usos), rec(0x000a)]);
  const hoja = (h, pos) => { const p = Buffer.alloc(6); p.writeUInt32LE(pos, 0); return rec(0x0085, Buffer.concat([p, textoCorto(h.nombre)])); };
  const largoHojas = hojas.reduce((s, h) => s + hoja(h, 0).length, 0);
  let pos = antes.length + largoHojas + despues.length;
  const indiceHojas = hojas.map((h, i) => { const r = hoja(h, pos); pos += cuerpos[i].length; return r; });
  return Buffer.concat([antes, ...indiceHojas, despues, ...cuerpos]);
}

function armarXls(hojas) {
  const SEC = 512; const FIN = 0xfffffffe; const LIBRE = 0xffffffff;
  let libro = libroBiff(hojas);
  // Menos de 4096 bytes iría al "mini stream"; se rellena para que no.
  if (libro.length < 4096) libro = Buffer.concat([libro, Buffer.alloc(4096 - libro.length)]);
  const nLibro = Math.ceil(libro.length / SEC);
  let nFat = 1;
  while (nFat * (SEC / 4) < nLibro + 1 + nFat) nFat += 1;
  if (nFat > 109) throw new Error('excel-armar: archivo demasiado grande para la prueba');
  const secDir = nLibro; const secFat = nLibro + 1;

  const cab = Buffer.alloc(SEC);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(cab, 0);
  cab.writeUInt16LE(0x003e, 0x18); cab.writeUInt16LE(0x0003, 0x1a); cab.writeUInt16LE(0xfffe, 0x1c);
  cab.writeUInt16LE(9, 0x1e); cab.writeUInt16LE(6, 0x20);
  cab.writeUInt32LE(nFat, 0x2c); cab.writeUInt32LE(secDir, 0x30); cab.writeUInt32LE(4096, 0x38);
  cab.writeUInt32LE(FIN, 0x3c); cab.writeUInt32LE(0, 0x40); cab.writeUInt32LE(FIN, 0x44); cab.writeUInt32LE(0, 0x48);
  for (let i = 0; i < 109; i += 1) cab.writeUInt32LE(i < nFat ? secFat + i : LIBRE, 0x4c + i * 4);

  const datos = Buffer.alloc(nLibro * SEC); libro.copy(datos);
  const dir = Buffer.alloc(SEC);
  const entrada = (n, nombre, tipo, hijo, inicio, tam) => {
    const o = n * 128; Buffer.from(nombre, 'utf16le').copy(dir, o);
    dir.writeUInt16LE((nombre.length + 1) * 2, o + 64); dir[o + 66] = tipo; dir[o + 67] = 1;
    dir.writeUInt32LE(LIBRE, o + 68); dir.writeUInt32LE(LIBRE, o + 72); dir.writeUInt32LE(hijo, o + 76);
    dir.writeUInt32LE(inicio, o + 116); dir.writeUInt32LE(tam, o + 120);
  };
  entrada(0, 'Root Entry', 5, 1, FIN, 0);
  entrada(1, 'Workbook', 2, LIBRE, 0, libro.length);
  for (const n of [2, 3]) { dir.writeUInt32LE(LIBRE, n * 128 + 68); dir.writeUInt32LE(LIBRE, n * 128 + 72); dir.writeUInt32LE(LIBRE, n * 128 + 76); }

  const fat = Buffer.alloc(nFat * SEC, 0xff);
  for (let i = 0; i < nLibro; i += 1) fat.writeUInt32LE(i === nLibro - 1 ? FIN : i + 1, i * 4);
  fat.writeUInt32LE(FIN, secDir * 4);
  for (let i = 0; i < nFat; i += 1) fat.writeUInt32LE(0xfffffffd, (secFat + i) * 4);
  return Buffer.concat([cab, datos, dir, fat]);
}

// =====================================================================
// .xlsx (ZIP con deflate)
// =====================================================================
const TABLA_CRC = (() => { const t = []; for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t.push(c >>> 0); } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = TABLA_CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zip(archivos) {
  const locales = []; const central = []; let pos = 0;
  for (const [nombre, contenido] of archivos) {
    const crudo = Buffer.from(contenido, 'utf8'); const comp = zlib.deflateRawSync(crudo); const n = Buffer.from(nombre, 'utf8');
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8); l.writeUInt16LE(0x21, 12);
    l.writeUInt32LE(crc32(crudo), 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(crudo.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt16LE(0x21, 14);
    c.writeUInt32LE(crc32(crudo), 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(crudo.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(pos, 42);
    locales.push(l, n, comp); central.push(c, n); pos += 30 + n.length + comp.length;
  }
  const dc = Buffer.concat(central); const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(archivos.length, 8); fin.writeUInt16LE(archivos.length, 10); fin.writeUInt32LE(dc.length, 12); fin.writeUInt32LE(pos, 16);
  return Buffer.concat([...locales, dc, fin]);
}
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const letra = (i) => { let s = ''; let n = i + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

function armarXlsx(hojas) {
  const textos = []; const indice = new Map();
  const idTexto = (s) => { if (!indice.has(s)) { indice.set(s, textos.length); textos.push(s); } return indice.get(s); };
  const cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const xmlHojas = hojas.map((h) => {
    const filas = h.filas.map((fila, f) => {
      const celdas = (fila || []).map((c, col) => {
        if (vacia(c)) return '';
        const r = `${letra(col)}${f + 1}`;
        if (esFecha(c)) return `<c r="${r}" s="${c.formato === 'propio' ? 2 : 1}"><v>${serie(c.fecha)}</v></c>`;
        if (typeof c === 'number') return `<c r="${r}"><v>${c}</v></c>`;
        return `<c r="${r}" t="s"><v>${idTexto(String(c))}</v></c>`;
      }).join('');
      return celdas ? `<row r="${f + 1}">${celdas}</row>` : '';   // Excel no escribe las filas vacías
    }).join('');
    return `${cab}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${filas}</sheetData></worksheet>`;
  });
  const archivos = [
    ['[Content_Types].xml', `${cab}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${hojas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`],
    ['_rels/.rels', `${cab}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${cab}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${hojas.map((h, i) => `<sheet name="${x(h.nombre)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${cab}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${hojas.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`],
    ['xl/styles.xml', `${cab}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ...xmlHojas.map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, xml]),
    ['xl/sharedStrings.xml', `${cab}<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${textos.length}" uniqueCount="${textos.length}">${textos.map((t) => `<si><t xml:space="preserve">${x(t)}</t></si>`).join('')}</sst>`],
  ];
  return zip(archivos);
}

// ---------------------------------------------------------------------
// El Excel de productos como sale del sistema: tres filas de título, una en
// blanco, el encabezado Código / Descripción / Conteo y los productos; al
// final, una fila en blanco y el total. La primera hoja viene vacía.
// ---------------------------------------------------------------------
const RUBROS = ['AGUA MINERAL', 'AGUA SABORIZADA', 'GASEOSA COLA', 'GASEOSA LIMA', 'POCHOCLO DULCE', 'POCHOCLO SALADO', 'NACHOS CON QUESO', 'ALFAJOR TRIPLE', 'CHOCOLATE CON MANÍ', 'GOMITAS ÁCIDAS', 'CARAMELO CONFITADO', 'PAPAS FRITAS', 'MANÍ SALADO', 'CAFÉ EXPRESO', 'BALDE PLÁSTICO', 'VASO TÉRMICO'];
function filasProductos(cantidad = 160, desde = 3100) {
  const productos = [];
  for (let i = 0; i < cantidad; i += 1) productos.push([desde + i, `${RUBROS[i % RUBROS.length]} ${String(Math.floor(i / RUBROS.length) + 1).padStart(2, '0')} ${['500CC', '70GR', '32OZ', 'XL'][i % 4]}`, (i * 7) % 250]);
  const total = productos.reduce((s, p) => s + p[2], 0);
  return {
    productos,
    filas: [['Cine:', '002 - RUTA 20'], ['Persona responsable:', 'prueba'], ['Fecha:', '08/12/2026'], [], ['Código', 'Descripción', 'Conteo'], ...productos, [], ['Total', null, total]],
  };
}
function libroProductos(cantidad, desde) {
  const { productos, filas } = filasProductos(cantidad, desde);
  return { productos, hojas: [{ nombre: 'Portada', filas: [] }, { nombre: 'folha', filas }] };
}

module.exports = { armarXls, armarXlsx, libroProductos, filasProductos, serie };
