const { verify } = require('../auth');

function requireAuth(req, res) {
  const token = req.cookies.session;
  const user = verify(token);
  if (!user) {
    res.json({ error: 'No autenticado' }, 401);
    return null;
  }
  req.user = user;
  return user;
}

function requireRole(req, res, roles) {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (!roles.includes(user.role)) {
    res.json({ error: 'No tenés permiso para esto' }, 403);
    return null;
  }
  return user;
}

module.exports = { requireAuth, requireRole };
