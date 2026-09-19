// Autenticación sin dependencias externas: hash de contraseña con
// crypto.scrypt (nativo de Node) y tokens de sesión firmados con HMAC,
// guardados en una cookie httpOnly. Nada de esto sale del servidor.

const crypto = require('node:crypto');

const SECRET = process.env.SESSION_SECRET || 'cambia-esta-clave-en-produccion';
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 dias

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

function makeToken(user) {
  return sign({
    id: user.id,
    name: user.name,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  });
}

module.exports = { hashPassword, verifyPassword, makeToken, verify };
