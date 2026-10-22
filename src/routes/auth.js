const db = require('../db');
const { verifyPassword, makeToken, createSession, destroySession, verify } = require('../auth');
const { requireAuth } = require('../middleware/auth');

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

function register(router) {
  router.post('/api/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.json({ error: 'Usuario y contraseña requeridos' }, 400);
      return;
    }
    // Ronda 7, punto 11: el nombre de usuario para iniciar sesión ahora se
    // compara sin importar mayúsculas/minúsculas (LOWER() de un lado y del
    // otro). Esto es SOLO para este campo en el login — la contraseña sigue
    // comparándose como antes (verifyPassword, sin tocar) y no se modifica
    // ninguna otra validación de usuarios.
    const user = await db.get('SELECT * FROM users WHERE LOWER(username) = LOWER(?) AND active = 1', [username]);

    // Bloqueo temporal por intentos fallidos (protege contra adivinar
    // contraseñas a fuerza bruta). No decimos si el usuario existe o no.
    if (user && user.locked_until && new Date(user.locked_until) > new Date()) {
      const minsLeft = Math.max(1, Math.ceil((new Date(user.locked_until) - new Date()) / 60000));
      res.json({ error: `Demasiados intentos fallidos. Probá de nuevo en ${minsLeft} minuto(s).` }, 429);
      return;
    }

    if (!user || !verifyPassword(password, user.password_hash)) {
      if (user) {
        const attempts = (user.failed_attempts || 0) + 1;
        const lockedUntil = attempts >= MAX_ATTEMPTS
          ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString()
          : null;
        await db.run('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [
          lockedUntil ? 0 : attempts,
          lockedUntil,
          user.id,
        ]);
      }
      res.json({ error: 'Usuario o contraseña incorrectos' }, 401);
      return;
    }

    if (user.failed_attempts || user.locked_until) {
      await db.run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [user.id]);
    }

    // sid = id de sesión en memoria, usado para el cierre real por
    // inactividad (ver src/auth.js: createSession/isSessionActive).
    const sid = createSession();
    const token = makeToken(user, sid);
    res.setCookie('session', token, { maxAge: 60 * 60 * 24 * 30 });
    res.json({ id: user.id, name: user.name, role: user.role });
  });

  router.post('/api/logout', async (req, res) => {
    const current = verify(req.cookies.session);
    if (current) destroySession(current.sid);
    res.clearCookie('session');
    res.json({ ok: true });
  });

  // Sección 16: "ping" liviano que el frontend llama ante actividad real
  // (clicks, movimiento, scroll, navegación) para renovar los 10 minutos.
  // No hace nada propio: basta con pasar por requireAuth, que ya valida Y
  // renueva la sesión en cada request autenticada.
  router.post('/api/auth/touch', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ ok: true });
  });

  router.get('/api/me', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const areas = await db.all(
      `SELECT a.id, a.name FROM areas a
       JOIN user_areas ua ON ua.area_id = a.id
       WHERE ua.user_id = ?`,
      [user.id]
    );
    const sucursales = await db.all(
      `SELECT s.id, s.name FROM sucursales s
       JOIN user_sucursales us ON us.sucursal_id = s.id
       WHERE us.user_id = ?`,
      [user.id]
    );
    res.json({ id: user.id, name: user.name, role: user.role, areas, sucursales });
  });
}

module.exports = { register };
