const db = require('../db');
const { verifyPassword, makeToken } = require('../auth');
const { requireAuth } = require('../middleware/auth');

function register(router) {
  router.post('/api/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      res.json({ error: 'Usuario y contraseña requeridos' }, 400);
      return;
    }
    const user = await db.get('SELECT * FROM users WHERE username = ? AND active = 1', [username]);
    if (!user || !verifyPassword(password, user.password_hash)) {
      res.json({ error: 'Usuario o contraseña incorrectos' }, 401);
      return;
    }
    const token = makeToken(user);
    res.setCookie('session', token, { maxAge: 60 * 60 * 24 * 30 });
    res.json({ id: user.id, name: user.name, role: user.role });
  });

  router.post('/api/logout', async (req, res) => {
    res.clearCookie('session');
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
    res.json({ id: user.id, name: user.name, role: user.role, areas });
  });
}

module.exports = { register };
