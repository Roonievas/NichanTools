const db = require('../db');
const { verifyPassword, hashPassword, makeToken, createSession, destroySession, destroySessionsForUser, verify, validatePasswordStrength, isSessionActive, sessionRemainingMs } = require('../auth');
const { requireAuth } = require('../middleware/auth');
const roles = require('../roles');
const audit = require('../audit');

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
    const sid = createSession(user.id);
    const token = makeToken(user, sid);
    res.setCookie('session', token, { maxAge: 60 * 60 * 24 * 30 });
    // Ronda 9, punto 7: el frontend usa este flag para mandar a la persona
    // a cambiar-password.html antes que a cualquier otra pantalla (ver
    // login.html) — ver migrateMustChangePassword/backfillMustChangeSeedPassword
    // en schema.js para cómo se marcan las cuentas.
    res.json({ id: user.id, name: user.name, role: user.role, must_change_password: !!user.must_change_password });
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
    res.json({ ok: true, remaining_ms: sessionRemainingMs(user.sid) });
  });

  // Ronda 22, punto 1.2: estado de la sesión SIN renovarla (no pasa por
  // requireAuth, que la tocaría). La usa el frontend antes de cerrar por
  // inactividad, para no desloguear a alguien que sigue activo en otra
  // pestaña/dispositivo con la misma sesión.
  router.get('/api/auth/status', async (req, res) => {
    const current = verify(req.cookies.session);
    if (!current || !isSessionActive(current.sid)) {
      res.json({ active: false, remaining_ms: 0 });
      return;
    }
    res.json({ active: true, remaining_ms: sessionRemainingMs(current.sid) });
  });

  router.get('/api/me', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    // Ronda 9, punto 7 (corrección encontrada en la auditoría final): el
    // objeto `user` que devuelve requireAuth viene del TOKEN firmado en el
    // login (id/name/role/sid/exp — ver makeToken en auth.js), que nunca
    // incluyó must_change_password. Antes de este fix, `user.must_change_password`
    // siempre era undefined acá (o sea, este endpoint SIEMPRE devolvía
    // false), aunque la cuenta todavía tuviera pendiente el cambio
    // obligatorio — el valor real solo viajaba bien en la respuesta de
    // POST /api/login (que sí lee la fila actual de la base), nunca en
    // llamadas posteriores a /api/me. Como login.html usa justo /api/me
    // para decidir si mandar a cambiar-password.html cuando ya hay una
    // sesión activa, alguien que cerraba la pestaña sin cambiar la
    // contraseña (sin desloguearse) podía volver más tarde directo al
    // tablero sin que se le exigiera el cambio. Se corrige leyendo el
    // valor actual de la base en cada llamada, no el del token.
    const [areas, sucursales, freshUser] = await Promise.all([
      db.all(
        `SELECT a.id, a.name FROM areas a
         JOIN user_areas ua ON ua.area_id = a.id
         WHERE ua.user_id = ?`,
        [user.id]
      ),
      db.all(
        `SELECT s.id, s.name FROM sucursales s
         JOIN user_sucursales us ON us.sucursal_id = s.id
         WHERE us.user_id = ?`,
        [user.id]
      ),
      db.get('SELECT must_change_password FROM users WHERE id = ?', [user.id]),
    ]);
    res.json({ id: user.id, name: user.name, role: user.role, areas, sucursales, must_change_password: !!(freshUser && freshUser.must_change_password) });
  });

  // Ronda 9, punto 7: cambio de contraseña por la propia persona (distinto
  // del cambio que ya podía hacer Administración desde "Usuarios" — PATCH
  // /api/users/:id — que no pide la contraseña actual porque lo hace
  // alguien CON PERMISO DE ADMINISTRAR usuarios, no la propia persona).
  // Usado tanto por el cambio VOLUNTARIO (cualquiera, desde la barra
  // superior) como por el cambio OBLIGATORIO de una cuenta con
  // must_change_password=1 (cambiar-password.html).
  router.patch('/api/me/password', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const row = await db.get('SELECT * FROM users WHERE id = ?', [user.id]);
    if (!row) { res.json({ error: 'Usuario no encontrado' }, 404); return; }
    // Ronda 15, punto 2: el cambio VOLUNTARIO de contraseña ahora es
    // exclusivo de Admin/Directora/Gerente de Operaciones — Supervisor y
    // Staff ya no pueden (si la olvidan, su Gerente/Supervisor se la
    // resetea desde Administración). La ÚNICA excepción es el cambio
    // OBLIGATORIO de primer ingreso (must_change_password=1): ese sigue
    // funcionando para CUALQUIER rol, para que nadie quede trabado con la
    // contraseña que le dieron.
    if (!roles.PASSWORD_SELF_CHANGE_ROLES.includes(user.role) && !row.must_change_password) {
      res.json({ error: 'No podés cambiar tu propia contraseña. Pedile a tu Gerente/Supervisor que te la resetee.' }, 403); return;
    }
    const { current_password, new_password } = req.body || {};
    if (!current_password || !new_password) {
      res.json({ error: 'Completá tu contraseña actual y la nueva' }, 400); return;
    }
    const pwError = validatePasswordStrength(new_password, row.username);
    if (pwError) {
      res.json({ error: pwError }, 400); return;
    }
    if (!verifyPassword(current_password, row.password_hash)) {
      res.json({ error: 'La contraseña actual no es correcta' }, 400); return;
    }
    await db.run(
      'UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?',
      [hashPassword(new_password), user.id]
    );
    // Cierra TODAS las sesiones abiertas de esta persona, incluida esta
    // misma (fuerza un login nuevo con la contraseña recién puesta) — así
    // ninguna pestaña/dispositivo viejo queda usable con la contraseña
    // anterior.
    destroySessionsForUser(user.id);
    await audit.log(req, { action: 'password_change_self', targetType: 'user', targetId: user.id, detail: `${row.username} cambió su propia contraseña` });
    res.json({ ok: true });
  });
}

module.exports = { register };
