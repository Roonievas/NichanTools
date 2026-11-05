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
// Ronda 15, punto 2/5: cada sesión ahora guarda también de QUIÉN es
// (userId), no solo cuándo fue su última actividad — antes el mapa era
// sid -> timestamp y no había forma de encontrar "todas las sesiones de
// este usuario" para cerrarlas de una (lo que pide el punto 2 al cambiar o
// resetear una contraseña, y el punto 5 al desactivar una cuenta).
const activeSessions = new Map(); // sid -> { userId, ts: última actividad }

function createSession(userId) {
  const sid = crypto.randomBytes(16).toString('hex');
  activeSessions.set(sid, { userId, ts: Date.now() });
  return sid;
}

function touchSession(sid) {
  const entry = sid && activeSessions.get(sid);
  if (!entry) return false;
  entry.ts = Date.now();
  return true;
}

function isSessionActive(sid) {
  if (!sid) return false;
  const entry = activeSessions.get(sid);
  if (entry === undefined) return false;
  if (Date.now() - entry.ts > INACTIVITY_TTL_MS) {
    activeSessions.delete(sid);
    return false;
  }
  return true;
}

function destroySession(sid) {
  if (sid) activeSessions.delete(sid);
}

// Cierra TODAS las sesiones activas de un usuario (cualquier dispositivo/
// pestaña donde haya iniciado sesión) — se usa cuando se le cambia o
// resetea la contraseña, o se lo desactiva, para que no quede ninguna
// sesión vieja usable con la contraseña/estado anterior.
function destroySessionsForUser(userId) {
  for (const [sid, entry] of activeSessions) {
    if (entry.userId === userId) activeSessions.delete(sid);
  }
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

// Ronda 15, punto 5: política de contraseñas reforzada (antes: mínimo 8 y
// solo rechazaba "cambiar123" literal). Centralizada acá para que la use
// tanto el cambio propio (routes/auth.js, PATCH /api/me/password) como el
// que hace Administración/Gerencia por otra persona (routes/users.js,
// POST/PATCH /api/users) — misma regla en los dos lugares, pedido
// explícito ("mínimo 10 caracteres, no permitir claves obvias"). Devuelve
// un mensaje de error en español si la contraseña NO es válida, o null si
// está OK.
const OBVIOUS_PASSWORDS = [
  '123456', '12345678', '123456789', '1234567890', 'contraseña', 'contrasena',
  'password', 'qwerty', 'abc123', 'cambiar123', '11111111', '00000000',
  'administrador', 'admin123', 'cinedino', 'cine1234',
];
function validatePasswordStrength(password, username) {
  if (!password || password.length < 10) {
    return 'La contraseña tiene que tener al menos 10 caracteres';
  }
  const lower = password.toLowerCase();
  if (OBVIOUS_PASSWORDS.includes(lower)) {
    return 'Esa contraseña es demasiado obvia/común — elegí otra';
  }
  if (username && lower === String(username).toLowerCase()) {
    return 'La contraseña no puede ser igual al nombre de usuario';
  }
  // Todos los caracteres iguales (ej. "aaaaaaaaaa") o puramente numérica Y
  // secuencial (ej. "1234567890") -- ambos son "obvias" aunque no estén en
  // la lista de arriba.
  if (/^(.)\1+$/.test(password)) {
    return 'La contraseña no puede ser el mismo carácter repetido';
  }
  const digitsOnly = /^\d+$/.test(password);
  if (digitsOnly) {
    let ascending = true;
    let descending = true;
    for (let i = 1; i < password.length; i++) {
      if (Number(password[i]) !== (Number(password[i - 1]) + 1) % 10) ascending = false;
      if (Number(password[i]) !== (Number(password[i - 1]) + 10 - 1) % 10) descending = false;
    }
    if (ascending || descending) {
      return 'La contraseña no puede ser una secuencia de números (ej. 1234567890)';
    }
  }
  return null;
}

module.exports = {
  hashPassword, verifyPassword, makeToken, verify,
  createSession, touchSession, isSessionActive, destroySession, destroySessionsForUser, INACTIVITY_TTL_MS,
  validatePasswordStrength,
};
