// Autenticación sin dependencias externas: hash de contraseña con
// crypto.scrypt (nativo de Node) y tokens de sesión firmados con HMAC,
// guardados en una cookie httpOnly. Nada de esto sale del servidor.

const crypto = require('node:crypto');

const SECRET = process.env.SESSION_SECRET || 'cambia-esta-clave-en-produccion';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 dias (límite absoluto de la firma)

// ---------------------------------------------------------------------
// Cierre de sesión por inactividad (ronda 5, secciones 16-17).
//
// El token de sesión es un HMAC firmado sin estado (sign/verify abajo), así
// que por sí solo NO alcanza para un cierre "real": seguiría siendo válido
// durante 30 días aunque el frontend redirija a Login. Para que la
// inactividad invalide la sesión DE VERDAD (no solo visualmente), cada
// sesión tiene además un "sid" (id de sesión) random que se guarda en este
// mapa en memoria junto al momento de la última actividad real. Toda
// request autenticada (requireAuth) llama a touchSession() y, si pasaron
// más de INACTIVITY_TTL_MS desde la última actividad, isSessionActive()
// devuelve false: la sesión se borra de este mapa y el token deja de
// aceptarse aunque su firma y su expiración de 30 días sigan siendo
// válidas (la ruta /api/logout y el logout automático del frontend también
// la borran). Al reiniciar el servidor el mapa se vacía (obliga a un nuevo
// login), lo cual es aceptable: no es distinto de lo que pasaría con
// cualquier sesión en memoria de un proceso Node único.
// Configurable por entorno (INACTIVITY_TTL_MS) para poder probarlo sin
// esperar los minutos reales en cada verificación; sin la variable, el
// valor pedido (ronda 7, punto 12: 120 minutos = 2 horas) es el que se usa
// siempre.
const INACTIVITY_TTL_MS = Number(process.env.INACTIVITY_TTL_MS) > 0 ? Number(process.env.INACTIVITY_TTL_MS) : 1000 * 60 * 120;
const activeSessions = new Map(); // sid -> timestamp de última actividad

function createSession() {
  const sid = crypto.randomBytes(16).toString('hex');
  activeSessions.set(sid, Date.now());
  return sid;
}

function touchSession(sid) {
  if (!sid || !activeSessions.has(sid)) return false;
  activeSessions.set(sid, Date.now());
  return true;
}

function isSessionActive(sid) {
  if (!sid) return false;
  const last = activeSessions.get(sid);
  if (last === undefined) return false;
  if (Date.now() - last > INACTIVITY_TTL_MS) {
    activeSessions.delete(sid);
    return false;
  }
  return true;
}

function destroySession(sid) {
  if (sid) activeSessions.delete(sid);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const check = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(check, 'hex'));
}

function sign(payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verify(token) {
  if (!token) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (data.exp && Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function makeToken(user, sid) {
  return sign({
    id: user.id,
    name: user.name,
    role: user.role,
    sid,
    exp: Date.now() + TOKEN_TTL_MS,
  });
}

module.exports = {
  hashPassword, verifyPassword, makeToken, verify,
  createSession, touchSession, isSessionActive, destroySession, INACTIVITY_TTL_MS,
};
