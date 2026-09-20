const db = require('../db');
const { requireRole } = require('../middleware/auth');

// Configuración general de la app (por ahora, el logo). Es pública de
// lectura (hace falta hasta en el login, antes de iniciar sesión) pero
// solo el gerente la puede cambiar.
function register(router) {
  router.get('/api/settings', async (req, res) => {
    const row = await db.get('SELECT logo_data_url FROM app_settings WHERE id = 1');
    res.json({ logo_data_url: row ? row.logo_data_url : null });
  });

  router.patch('/api/settings', async (req, res) => {
    const user = requireRole(req, res, ['gerente']);
    if (!user) return;
    const { logo_data_url } = req.body || {};
    if (logo_data_url !== undefined && logo_data_url !== null && !logo_data_url.startsWith('data:image/')) {
      res.json({ error: 'Logo inválido' }, 400); return;
    }
    if (logo_data_url && logo_data_url.length > 1_500_000) {
      res.json({ error: 'La imagen del logo es muy pesada, probá con otra' }, 400); return;
    }
    await db.run('UPDATE app_settings SET logo_data_url = ?, updated_at = ? WHERE id = 1', [
      logo_data_url ?? null,
      new Date().toISOString(),
    ]);
    res.json({ ok: true });
  });
}

module.exports = { register };
