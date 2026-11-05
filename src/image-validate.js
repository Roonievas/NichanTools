// Ronda 15, punto 5: "Archivos e imágenes: solo jpeg, png y webp, con
// tamaño máximo, verificando el contenido real del archivo" (pedido
// explícito). Antes, CADA endpoint de la app que recibe una foto (Mante-
// nimiento, tareas, objetivos, Rutinas, logo/marca de agua) solo chequeaba
// `dataUrl.startsWith('data:image/')` — eso acepta CUALQUIER subtipo
// (incluido image/svg+xml, que puede llevar <script> adentro) y nunca
// mira los bytes reales: alguien podía mandar un data: URL que DICE ser
// "image/png" pero en realidad no tiene contenido de imagen válido.
//
// Esta validación centralizada reemplaza esos chequeos sueltos: exige que
// el tipo declarado sea exactamente jpeg/png/webp Y que los primeros bytes
// del archivo (los "magic numbers" de cada formato) coincidan con lo que
// dice el tipo declarado, además de un tamaño máximo configurable.
const MAGIC_BYTES = {
  'image/jpeg': [[0xff, 0xd8, 0xff]],
  'image/png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  // WEBP: 'RIFF' (bytes 0-3) + tamaño (4-7) + 'WEBP' (bytes 8-11).
  'image/webp': [[0x52, 0x49, 0x46, 0x46]],
};

const DATA_URL_RE = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/;

// maxBytes: tamaño máximo del archivo YA decodificado (no del texto base64,
// que pesa ~33% más). Por default 8MB, generoso para una foto de celular
// moderna comprimida (el cliente ya comprime antes de mandar, ver
// compressImage en public/js/api.js) pero bien por debajo de cualquier
// límite razonable.
function validateImageDataUrl(dataUrl, { maxBytes = 8 * 1024 * 1024 } = {}) {
  if (typeof dataUrl !== 'string') return 'La imagen no es válida';
  const match = DATA_URL_RE.exec(dataUrl);
  if (!match) return 'Solo se aceptan imágenes en formato JPEG, PNG o WEBP';
  const [, mime, base64Body] = match;
  let buf;
  try {
    buf = Buffer.from(base64Body, 'base64');
  } catch {
    return 'La imagen no es válida';
  }
  if (buf.length === 0) return 'La imagen no es válida';
  if (buf.length > maxBytes) {
    return `La imagen es muy pesada (máximo ${Math.round(maxBytes / (1024 * 1024))}MB)`;
  }
  const signatures = MAGIC_BYTES[mime];
  const matchesSignature = signatures.some((sig) => sig.every((byte, i) => buf[i] === byte));
  if (!matchesSignature) {
    return 'El archivo no es una imagen válida (el contenido no coincide con el tipo declarado)';
  }
  // WEBP necesita además el marcador "WEBP" en el byte 8 (RIFF por sí solo
  // también es el header de otros formatos como WAV/AVI).
  if (mime === 'image/webp') {
    const marker = buf.slice(8, 12).toString('ascii');
    if (marker !== 'WEBP') return 'El archivo no es una imagen WEBP válida';
  }
  return null; // válida
}

module.exports = { validateImageDataUrl };
