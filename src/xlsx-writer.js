// Generador mínimo de archivos .xlsx (Excel) usando SOLO módulos nativos de
// Node.js (zlib para el zip, sin ninguna librería de npm) — mismo criterio
// de "cero dependencias" que ya usa el resto del proyecto (ver server.js).
// No se pudo instalar una librería de terceros (xlsx/exceljs) porque el
// registro de npm rechazó la descarga en este entorno (ver informe final,
// sección de problemas detectados); esta implementación evita depender de
// eso y funciona igual en cualquier entorno donde corra la app.
//
// Un .xlsx es un ZIP con archivos XML adentro (formato OOXML). Acá se arma
// el ZIP "a mano" (sin compresión, método STORE) y las partes XML mínimas
// que Excel/Google Sheets/LibreOffice necesitan para abrirlo sin reparar.

const zlib = require('node:zlib');

function crc32(buf) {
  return zlib.crc32(buf) >>> 0;
}

// ---------------------------------------------------------------------
// ZIP (formato STORE, sin comprimir: los reportes son chicos y esto evita
// cualquier sutileza de deflate raw).
// ---------------------------------------------------------------------
function buildZip(files) {
  // files: [{ name: 'xl/workbook.xml', data: Buffer }]
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const data = file.data;
    const crc = crc32(data);
    const size = data.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(0, 8); // compression: store
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x21, 12); // mod date (1980-01-01-ish, arbitrary valid date)
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18); // compressed size
    localHeader.writeUInt32LE(size, 22); // uncompressed size
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra length

    localParts.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8); // flags
    centralHeader.writeUInt16LE(0, 10); // compression: store
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x21, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // local header offset

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDirStart = offset;
  const centralDirBuf = Buffer.concat(centralParts);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4); // disk number
  end.writeUInt16LE(0, 6); // disk with central dir
  end.writeUInt16LE(files.length, 8); // entries this disk
  end.writeUInt16LE(files.length, 10); // entries total
  end.writeUInt32LE(centralDirBuf.length, 12); // central dir size
  end.writeUInt32LE(centralDirStart, 16); // central dir offset
  end.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, end]);
}

// ---------------------------------------------------------------------
// XLSX (una hoja por módulo, celdas de texto inline — no hace falta tabla
// de "shared strings" para que Excel lo abra bien).
// ---------------------------------------------------------------------
function xmlEscape(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

function colLetter(index) {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

// Ronda 15, punto 5: "sin inyección de fórmulas" (pedido explícito). Toda
// celda de texto se escribe como t="inlineStr" (nunca como fórmula real,
// t="str"/<f>), así que Excel moderno no la ejecuta -- pero varios textos
// de la app vienen de datos cargados por usuarios (descripciones de
// Mantenimiento, notas, nombres de personas en Devoluciones, etc.), y la
// recomendación estándar (OWASP "CSV/Formula Injection") es neutralizar
// igual cualquier valor que EMPIECE con =, +, -, @ (o tab/retorno de
// carro), como defensa en profundidad: algunas planillas (versiones
// viejas de Excel, o un archivo reabierto como CSV más adelante) sí
// reinterpretan esos caracteres iniciales como el comienzo de una fórmula.
// Se antepone un apóstrofe (es exactamente lo que hace "Formato de texto"
// en Excel para forzar que algo se lea como texto plano) sin alterar el
// resto del contenido.
const FORMULA_LEAD_CHARS = ['=', '+', '-', '@', '\t', '\r'];
function neutralizeFormulaLead(str) {
  if (str.length > 0 && FORMULA_LEAD_CHARS.includes(str[0])) {
    return `'${str}`;
  }
  return str;
}

function cellXml(value, rowIdx, colIdx) {
  const ref = `${colLetter(colIdx)}${rowIdx}`;
  if (value === null || value === undefined || value === '') {
    return `<c r="${ref}"/>`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"><v>${value}</v></c>`;
  }
  const safeText = neutralizeFormulaLead(String(value));
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(safeText)}</t></is></c>`;
}

function sheetXml(rows) {
  const rowsXml = rows.map((row, i) => {
    const cells = row.map((v, j) => cellXml(v, i + 1, j)).join('');
    return `<row r="${i + 1}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;
}

const CT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// sheets: [{ name: 'Operaciones', rows: [[...header], [...row1], ...] }]
function buildXlsxBuffer(sheets) {
  // Ronda 21: Excel rechaza el archivo si un nombre de hoja tiene \ / ? * [ ] :
  // o si dos hojas quedan con el mismo nombre (pasa al cortar a 31
  // caracteres). Se reemplazan esos caracteres y se numeran los repetidos.
  const used = new Set();
  const safeSheets = sheets.map((s) => {
    const base = String(s.name || 'Hoja').replace(/[\\/?*[\]:]/g, '-').replace(/^'+|'+$/g, '').trim() || 'Hoja';
    let name = base.slice(0, 31);
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
    used.add(name.toLowerCase());
    return { ...s, name };
  });

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="${CT_TYPES}">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${safeSheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
<Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${OFFICE_REL}">
<sheets>
${safeSheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('\n')}
</sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
${safeSheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE_REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rIdStyles" Type="${OFFICE_REL}/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="1"><fill><patternFill patternType="none"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`;

  const files = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(stylesXml, 'utf8') },
    ...safeSheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: Buffer.from(sheetXml(s.rows), 'utf8'),
    })),
  ];

  return buildZip(files);
}

module.exports = { buildXlsxBuffer };
