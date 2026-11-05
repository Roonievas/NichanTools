// Ronda 15, punto 5: lectura del registro de auditoría (quién crea/edita/
// borra usuarios, cambia contraseñas y exporta datos) — "visible solo
// para admin_general" (pedido explícito y literal: ni directora_operaciones
// ni ningún otro rol, aunque en el resto de la app compartan permisos).
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');

function register(router) {
  router.get('/api/audit-log', async (req, res) => {
    const user = requireRole(req, res, ['admin_general']);
    if (!user) return;
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const clauses = [];
    const params = [];
    if (req.query.action) { clauses.push('action = ?'); params.push(req.query.action); }
    if (req.query.from) { clauses.push('created_at >= ?'); params.push(req.query.from); }
    if (req.query.to) { clauses.push('created_at <= ?'); params.push(`${req.query.to} 23:59:59`); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await db.all(
      `SELECT id, action, actor_id, actor_name, actor_role, target_type, target_id, detail, ip, created_at
       FROM audit_log ${where} ORDER BY created_at DESC LIMIT ${limit}`,
      params
    );
    res.json(rows);
  });
}

module.exports = { register };
