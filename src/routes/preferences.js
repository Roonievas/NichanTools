const db = require('../db');
const { requireAuth } = require('../middleware/auth');

// ---------------------------------------------------------------------
// Ronda 23, punto 1: preferencias simples por usuario, guardadas en el
// servidor para que valgan en cualquier dispositivo. Por ahora una sola:
// 'complejo' = el último complejo elegido en el selector de complejo
// (un id de sucursal o 'all'). Guardar una preferencia NUNCA amplía acceso:
// cada pantalla la valida contra las sucursales que el backend le permite a
// esa persona y, si no corresponde, la ignora.
// ---------------------------------------------------------------------
const ALLOWED_KEYS = { complejo: (v) => v === 'all' || /^\d{1,9}$/.test(v) };

function register(router) {
  router.get('/api/me/preferences', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const rows = await db.all('SELECT pref_key, pref_value FROM user_preferences WHERE user_id = ?', [user.id]);
    res.json(Object.fromEntries(rows.map((r) => [r.pref_key, r.pref_value])));
  });

  router.put('/api/me/preferences/:key', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const key = req.params.key;
    const check = ALLOWED_KEYS[key];
    if (!check) { res.json({ error: 'Preferencia desconocida' }, 400); return; }
    const value = req.body && req.body.value != null ? String(req.body.value) : '';
    if (!check(value)) { res.json({ error: 'Valor inválido' }, 400); return; }
    const existing = await db.get('SELECT 1 FROM user_preferences WHERE user_id = ? AND pref_key = ?', [user.id, key]);
    if (existing) {
      await db.run('UPDATE user_preferences SET pref_value = ?, updated_at = ? WHERE user_id = ? AND pref_key = ?', [value, new Date().toISOString(), user.id, key]);
    } else {
      await db.run('INSERT INTO user_preferences (user_id, pref_key, pref_value) VALUES (?, ?, ?)', [user.id, key, value]);
    }
    res.json({ ok: true });
  });
}

module.exports = { register };
