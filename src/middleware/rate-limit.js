// Ronda 15, punto 5: límite de pedidos por IP (rate limit), pedido
// explícito para login y para la API en general. Sin dependencias: un
// limitador de "ventana fija" en memoria (Map ip -> {count, resetAt}).
// No es tan preciso como un sliding-window, pero es simple, no necesita
// Redis ni nada externo, y alcanza de sobra para frenar fuerza bruta /
// scraping desde una sola IP (que es el objetivo real acá: esto es
// DISTINTO del bloqueo por intentos fallidos de src/routes/auth.js, que es
// por CUENTA, no por IP -- los dos se complementan: éste frena a alguien
// que prueba contraseñas contra MUCHOS usuarios distintos desde la misma
// IP, cosa que el bloqueo por cuenta no ve).
//
// Nota sobre Render/proxies: la IP se obtiene de X-Forwarded-For (ver
// src/audit.js:clientIp) — si el proxy no la entrega, todo el tráfico cae
// bajo una sola IP "indefinida" y el límite general se vuelve compartido
// entre todos los usuarios. No rompe nada (el límite general es generoso),
// pero vale la pena confirmarlo en Render (GUIA_SEGURIDAD.md lo incluye).

const { clientIp } = require('../audit');

function createLimiter({ windowMs, max }) {
  const hits = new Map(); // key -> { count, resetAt }

  // Barre entradas vencidas cada tanto para que el Map no crezca sin
  // límite en un proceso de larga vida (Render no reinicia seguido).
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (now > entry.resetAt) hits.delete(key);
    }
  }, Math.max(windowMs, 60000)).unref();

  return function check(key) {
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    const allowed = entry.count <= max;
    return { allowed, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  };
}

// Límite general de API por IP: 300 pedidos / 5 minutos. Pensado para
// frenar scraping/automatización agresiva, no para estorbar el uso normal
// de la app (que hace bastantes pedidos por navegación: tableros, listas,
// notificaciones, etc. — 300/5min da margen de sobra para eso).
// Ronda 21: los topes se pueden cambiar por variable de entorno (p.ej. para
// pruebas automatizadas); sin la variable quedan exactamente como antes.
const envInt = (name, def) => (Number(process.env[name]) > 0 ? Number(process.env[name]) : def);
const apiLimiter = createLimiter({ windowMs: 5 * 60 * 1000, max: envInt('RATE_LIMIT_API_MAX', 300) });

// Límite más estricto solo para /api/login: 20 intentos / 10 minutos por
// IP, pensado para frenar a alguien que prueba contraseñas contra MUCHOS
// usuarios distintos (el bloqueo de src/routes/auth.js ya frena los
// intentos contra UNA cuenta, pero no ve esto).
const loginLimiter = createLimiter({ windowMs: 10 * 60 * 1000, max: envInt('RATE_LIMIT_LOGIN_MAX', 20) });

// Las miniaturas de Mantenimiento (GET /api/maintenance/:id/photo) no cuentan
// para el límite general: son una por fila del listado y, detrás de una misma
// conexión (todo el complejo sale por una IP), agotarían el cupo de 300
// pedidos con solo recorrer la lista. Siguen exigiendo sesión y permiso.
const UNMETERED = new RegExp('^/api/maintenance/[0-9]+/photo$');

function rateLimitMiddleware(req, res, pathname) {
  if (req.method === 'GET' && UNMETERED.test(pathname)) return true;
  const ip = clientIp(req) || 'desconocida';
  const limiter = pathname === '/api/login' ? loginLimiter : apiLimiter;
  const result = limiter(ip);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.json({ error: 'Demasiados pedidos desde tu conexión. Esperá un momento y volvé a intentar.' }, 429);
    return false;
  }
  return true;
}

module.exports = { rateLimitMiddleware, createLimiter };
