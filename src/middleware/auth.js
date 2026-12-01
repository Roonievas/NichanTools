const auth = require('../auth');
const roles = require('../roles');

function requireAuth(req, res) {
  const token = req.cookies.session;
  const user = auth.verify(token);
  if (!user) {
    res.json({ error: 'No autenticado' }, 401);
    return null;
  }
  // La sesión guarda el rol tal como estaba al momento del login. Si
  // después se migró el sistema de roles (ej. "gerente" -> "admin_general"),
  // una sesión vieja puede traer un rol que ya no existe. En ese caso la
  // invalidamos acá para forzar un nuevo login y evitar una pantalla rota
  // (sin topbar/tabs) por un rol desconocido en el frontend.
  if (!roles.ROLES.includes(user.role)) {
    res.clearCookie('session');
    res.json({ error: 'Tu sesión quedó desactualizada, iniciá sesión de nuevo' }, 401);
    return null;
  }
  // Cierre de sesión por inactividad (ronda 5, secciones 16-17): se valida
  // en CADA request autenticada, no solo al loguearse, para que ningún
  // endpoint protegido siga siendo usable después de 120 minutos reales sin
  // actividad, aunque la firma/expiración del token todavía sean válidas.
  if (!auth.isSessionActive(user.sid)) {
    auth.destroySession(user.sid);
    res.clearCookie('session');
    res.json({ error: 'Tu sesión se cerró por inactividad. Iniciá sesión de nuevo.' }, 401);
    return null;
  }
  auth.touchSession(user.sid);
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
