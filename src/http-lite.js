// Mini framework HTTP propio (sin Express) para no depender de npm install.
// Soporta: rutas con parámetros (/api/tasks/:id), body JSON, cookies,
// archivos estáticos y middlewares simples (auth por rol).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { rateLimitMiddleware } = require('./middleware/rate-limit');

// Chequeo de rendimiento: con LOG_SLOW=1 se escribe una línea por cada pedido
// a /api con método, ruta, milisegundos, cantidad de consultas a la base y
// tamaño de la respuesta. Las de más de SLOW_MS (500 ms por defecto) se marcan
// con "LENTA" y las de muchas consultas con "N+1?". Apagado por defecto.
const LOG_SLOW = process.env.LOG_SLOW === '1';
const SLOW_MS = Number(process.env.SLOW_MS) || 500;
const MANY_QUERIES = Number(process.env.SLOW_QUERIES) || 30;
function logRequest(req, res, pathname, startedAt, ctx) {
  const ms = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e4) / 100;
  const bytes = Number(res.getHeader('Content-Length')) || res._loggedBytes || 0;
  const flags = `${ms >= SLOW_MS ? ' LENTA' : ''}${ctx.queries >= MANY_QUERIES ? ' N+1?' : ''}`;
  console.log(`[req] ${req.method} ${pathname} ${res.statusCode} ${ms}ms q=${ctx.queries} ${bytes}b${flags}`);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

class Router {
  constructor() {
    this.routes = []; // { method, segments, handler }
  }

  add(method, routePath, handler) {
    const segments = routePath.split('/').filter(Boolean);
    this.routes.push({ method, segments, handler });
  }

  get(p, h) { this.add('GET', p, h); }
  post(p, h) { this.add('POST', p, h); }
  patch(p, h) { this.add('PATCH', p, h); }
  put(p, h) { this.add('PUT', p, h); }
  delete(p, h) { this.add('DELETE', p, h); }

  match(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method) continue;
      if (route.segments.length !== parts.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const seg = route.segments[i];
        if (seg.startsWith(':')) {
          params[seg.slice(1)] = decodeURIComponent(parts[i]);
        } else if (seg !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return { handler: route.handler, params };
    }
    return null;
  }
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  header.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  });
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      // 20MB: antes eran 5MB, que alcanzaban para una sola foto pero no
      // para varias fotos de mantenimiento en un mismo POST (ronda 5,
      // sección 3: "varias a la vez, ej. 5 imágenes"). Las fotos se
      // comprimen en el cliente antes de mandarse (ver compressImage en
      // api.js), así que en la práctica el body real queda muy por debajo
      // de este límite incluso con varias fotos juntas.
      if (data.length > 20 * 1024 * 1024) {
        reject(new Error('Body demasiado grande'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

// Chequeo de rendimiento: los archivos de /public se mandaban enteros y sin
// comprimir en cada navegación (api.js y style.css pesan cientos de KB).
//  - gzip para texto (html, css, js, json, svg) si el navegador lo acepta.
//  - ETag: si el archivo no cambió, se responde 304 sin cuerpo.
//  - Cache-Control: /img se guarda una semana; /css y /js se revalidan
//    siempre con el ETag ("no-cache"), así un deploy nuevo se ve al instante
//    y no queda nunca un .js viejo en el navegador; el HTML igual.
// Lo comprimido se guarda en memoria por archivo (se recalcula si cambia).
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg']);
const staticCache = new Map(); // filePath -> { mtimeMs, size, etag, raw, gz }
function loadStatic(filePath, stat) {
  const hit = staticCache.get(filePath);
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;
  const raw = fs.readFileSync(filePath);
  const entry = {
    mtimeMs: stat.mtimeMs, size: stat.size, raw,
    etag: `"${crypto.createHash('sha1').update(raw).digest('base64url').slice(0, 20)}"`,
    gz: COMPRESSIBLE.has(path.extname(filePath)) && raw.length > 1024 ? zlib.gzipSync(raw, { level: 6 }) : null,
  };
  staticCache.set(filePath, entry);
  return entry;
}
function acceptsGzip(req) { return String(req.headers['accept-encoding'] || '').toLowerCase().includes('gzip'); }
function sendStatic(req, res, filePath, stat, urlPath) {
  const ext = path.extname(filePath);
  const f = loadStatic(filePath, stat);
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    ETag: f.etag,
    'Cache-Control': urlPath.startsWith('/img/') ? 'public, max-age=604800' : 'no-cache',
    Vary: 'Accept-Encoding',
  };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, headers); res.end(); return; }
  const gz = f.gz && acceptsGzip(req);
  if (gz) headers['Content-Encoding'] = 'gzip';
  const body = gz ? f.gz : f.raw;
  headers['Content-Length'] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

function serveStatic(staticDir) {
  return async (req, res) => {
    let urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (urlPath === '/') urlPath = '/index.html';
    const filePath = path.join(staticDir, urlPath);
    if (!filePath.startsWith(staticDir)) {
      res.writeHead(403);
      res.end('Forbidden');
      return true;
    }
    const stat = fs.existsSync(filePath) ? fs.statSync(filePath) : null;
    if (stat && stat.isFile()) {
      sendStatic(req, res, filePath, stat, urlPath);
      return true;
    }
    return false;
  };
}

// Ronda 9, punto 7 (seguridad): "headers de seguridad" (pedido explícito).
// Se aplican a TODA respuesta (API y páginas estáticas) desde un único
// lugar central, para no tener que agregarlos ruta por ruta.
// La CSP incluye 'unsafe-inline' en script-src/style-src a propósito:
// TODA la app usa <script> y style="..." inline en sus páginas HTML (es
// cero-dependencias, sin bundler), así que una CSP estricta sin
// 'unsafe-inline' rompería la aplicación entera (ver INFORME_RONDA_9.md,
// sección de seguridad, para el detalle de esta decisión y lo que
// significa en términos de protección real vs. una CSP estricta de
// verdad). Igual aporta valor real: bloquea que un script/estilo/imagen/
// frame se cargue desde un origen que NO sea este mismo servidor (por
// ejemplo, un ataque que intente inyectar `<script src="https://...">`
// con un script EXTERNO, en vez de inline, sigue bloqueado).
function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
    // Ronda 23, punto 4.1: 'blob:' en img-src permite previsualizar y
    // comprimir en el navegador una foto recién elegida (URL.createObjectURL)
    // sin convertirla antes a base64. Solo aplica a imágenes; blob: lo
    // genera la propia página, no permite cargar nada de otro sitio.
    "img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; " +
    "base-uri 'self'; frame-ancestors 'none'; form-action 'self'"
  );
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
}

function createApp({ staticDir }) {
  const router = new Router();
  const serve = serveStatic(staticDir);

  const server = http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());
    req.cookies = parseCookies(req.headers.cookie);
    setSecurityHeaders(res);

    res.json = (obj, status = 200) => {
      // "no-store" en todas las respuestas de /api/*: sin esto, algunos
      // navegadores/hostings pueden servir una respuesta GET vieja desde su
      // caché HTTP en un reload, mostrando datos que ya cambiaron en el
      // servidor (ej. una fila borrada que "reaparece" hasta que se hace un
      // hard refresh). No había ningún header de cache configurado antes.
      // Rendimiento: las respuestas JSON de más de 1 KB viajan comprimidas
      // (gzip) si el navegador lo acepta. El contenido es el mismo.
      const payload = JSON.stringify(obj);
      const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
      if (payload.length > 1024 && acceptsGzip(req)) {
        zlib.gzip(payload, { level: 5 }, (err, gz) => {
          if (err) { res.writeHead(status, headers); res.end(payload); return; }
          if (LOG_SLOW) res._loggedBytes = gz.length;
          res.writeHead(status, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': gz.length });
          res.end(gz);
        });
        return;
      }
      if (LOG_SLOW) res._loggedBytes = Buffer.byteLength(payload);
      res.writeHead(status, headers);
      res.end(payload);
    };
    res.setCookie = (name, value, opts = {}) => {
      const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
      if (opts.maxAge) parts.push(`Max-Age=${opts.maxAge}`);
      if (process.env.NODE_ENV === 'production') parts.push('Secure');
      const prev = res.getHeader('Set-Cookie');
      const arr = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
      arr.push(parts.join('; '));
      res.setHeader('Set-Cookie', arr);
    };
    res.clearCookie = (name) => res.setCookie(name, '', { maxAge: 0 });

    try {
      if (parsedUrl.pathname.startsWith('/api/')) {
        // Ronda 15, punto 5: límite de pedidos por IP, antes que nada más
        // (ni siquiera se busca la ruta) — así un pedido que supera el
        // límite nunca llega a tocar la base de datos ni ninguna lógica.
        if (!rateLimitMiddleware(req, res, parsedUrl.pathname)) return;

        const match = router.match(req.method, parsedUrl.pathname);
        if (!match) {
          res.json({ error: 'No encontrado' }, 404);
          return;
        }
        req.params = match.params;
        if (['POST', 'PATCH', 'PUT'].includes(req.method)) {
          const raw = await readBody(req);
          try {
            req.body = raw ? JSON.parse(raw) : {};
          } catch {
            res.json({ error: 'JSON inválido' }, 400);
            return;
          }
        } else {
          req.body = {};
        }
        if (LOG_SLOW) {
          const ctx = { queries: 0 };
          const startedAt = process.hrtime.bigint();
          res.on('finish', () => logRequest(req, res, parsedUrl.pathname, startedAt, ctx));
          await require('./db').requestContext.run(ctx, () => match.handler(req, res));
          return;
        }
        await match.handler(req, res);
        return;
      }

      const served = await serve(req, res);
      if (!served) {
        // SPA fallback -> index.html para rutas de front (login, board, etc.)
        const indexPath = path.join(staticDir, 'index.html');
        sendStatic(req, res, indexPath, fs.statSync(indexPath), '/index.html');
      }
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.json({ error: 'Error interno del servidor' }, 500);
    }
  });

  return { server, router };
}

module.exports = { createApp };
