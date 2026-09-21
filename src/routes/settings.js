const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');

const IMAGE_FIELDS = ['logo_data_url', 'watermark_data_url'];
const MAX_IMAGE_LEN = 2_500_000; // ~1.8MB de imagen real, de sobra para logo/marca de agua

// Configuración general de la app (logo y marca de agua de la landing). Es
// pública de lectura (hace falta hasta en el login, antes de iniciar
// sesión) pero solo el gerente la puede cambiar.
function register(router) {
  router.get('/api/settings', async (req, res) => {
    const row = await db.get('SELECT logo_data_url, watermark_data_url FROM app_settings WHERE id = 1');
    res.json({
      logo_data_url: row ? row.logo_data_url : null,
      watermark_data_url: row ? row.watermark_data_url : null,
    });
  });

  router.patch('/api/settings', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;

    const fields = [];
    const params = [];
    for (const field of IMAGE_FIELDS) {
      const value = req.body ? req.body[field] : undefined;
      if (value === undefined) continue;
      if (value !== null && !value.startsWith('data:image/')) {
        res.json({ error: 'Imagen inválida' }, 400); return;
      }
      if (value && value.length > MAX_IMAGE_LEN) {
        res.json({ error: 'La imagen es muy pesada, probá con otra' }, 400); return;
      }
      fields.push(`${field} = ?`);
      params.push(value ?? null);
    }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    fields.push('updated_at = ?');
    params.push(new Date().toISOString());
    await db.run(`UPDATE app_settings SET ${fields.join(', ')} WHERE id = 1`, params);
    res.json({ ok: true });
  });
}

module.exports = { register };
