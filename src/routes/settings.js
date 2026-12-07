const crypto = require('node:crypto');
const zlib = require('node:zlib');
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');
const { validateImageDataUrl } = require('../image-validate');

const IMAGE_FIELDS = ['logo_data_url', 'watermark_data_url'];
const MAX_IMAGE_LEN = 2_500_000; // ~1.8MB de imagen real, de sobra para logo/marca de agua

// Configuración general de la app (logo y marca de agua de la landing). Es
// pública de lectura (hace falta hasta en el login, antes de iniciar
// sesión) pero solo el gerente la puede cambiar.
// Rendimiento: esta respuesta lleva el logo y la marca de agua (cientos de KB)
// y la pide cada pantalla. Antes se leía de la base y se mandaba entera cada
// vez. Ahora:
//  - el servidor la guarda en memoria (se descarta al guardar cambios y, por
//    las dudas, cada 5 minutos), así no viaja de la base en cada pedido;
//  - lleva ETag: si el navegador ya la tiene y no cambió, se responde 304 sin
//    cuerpo. "no-cache" obliga a preguntar siempre, así que un logo nuevo se
//    ve en la siguiente pantalla.
const CACHE_MS = 5 * 60 * 1000;
let cache = null; // { at, payload, gz, etag }
function invalidateSettingsCache() { cache = null; }
async function loadSettings() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  const row = await db.get('SELECT logo_data_url, watermark_data_url FROM app_settings WHERE id = 1');
  const payload = Buffer.from(JSON.stringify({
    logo_data_url: row ? row.logo_data_url : null,
    watermark_data_url: row ? row.watermark_data_url : null,
  }));
  cache = {
    at: Date.now(), payload,
    gz: payload.length > 1024 ? zlib.gzipSync(payload, { level: 5 }) : null,
    etag: '"' + crypto.createHash('sha1').update(payload).digest('base64') + '"',
  };
  return cache;
}

function register(router) {
  router.get('/api/settings', async (req, res) => {
    const c = await loadSettings();
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ETag: c.etag, Vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === c.etag) { res._loggedBytes = 0; res.writeHead(304, headers); res.end(); return; }
    const gzip = c.gz && String(req.headers['accept-encoding'] || '').toLowerCase().includes('gzip');
    const body = gzip ? c.gz : c.payload;
    if (gzip) headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = body.length;
    res._loggedBytes = body.length;
    res.writeHead(200, headers);
    res.end(body);
  });

  router.patch('/api/settings', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;

    const fields = [];
    const params = [];
    for (const field of IMAGE_FIELDS) {
      const value = req.body ? req.body[field] : undefined;
      if (value === undefined) continue;
      if (value !== null) {
        const imgErr = validateImageDataUrl(value, { maxBytes: MAX_IMAGE_LEN });
        if (imgErr) { res.json({ error: imgErr }, 400); return; }
      }
      fields.push(`${field} = ?`);
      params.push(value ?? null);
    }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    fields.push('updated_at = ?');
    params.push(new Date().toISOString());
    await db.run(`UPDATE app_settings SET ${fields.join(', ')} WHERE id = 1`, params);
    invalidateSettingsCache();
    res.json({ ok: true });
  });
}

module.exports = { register };
