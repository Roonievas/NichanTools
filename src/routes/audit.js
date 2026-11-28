const db = require('../db');
const { requireRole } = require('../middleware/auth');

// Ronda 15, punto 5 / Ronda 21, punto 5.1: "Registro de movimientos de
// usuarios" (antes "Registro de auditoría"). Mismo contenido de siempre
// (tabla audit_log: altas, ediciones y bajas de usuarios, cambios de
// contraseña y exportaciones de datos, con fecha e IP) — no se borra ni se
// reescribe ningún registro existente, solo se lo consulta paginado y con
// filtros. Visible únicamente para admin_general (sin cambios).
const ACTIONS = ['user_create', 'user_update', 'user_delete', 'password_change_self', 'data_export'];

function buildWhere(query) {
  const clauses = [];
  const params = [];
  if (query.action && ACTIONS.includes(query.action)) { clauses.push('a.action = ?'); params.push(query.action); }
  if (query.actor_id) { clauses.push('a.actor_id = ?'); params.push(Number(query.actor_id)); }
  if (query.target_id) { clauses.push("a.target_type = 'user' AND a.target_id = ?"); params.push(Number(query.target_id)); }
  if (query.from) { clauses.push('a.created_at >= ?'); params.push(query.from); }
  if (query.to) { clauses.push('a.created_at <= ?'); params.push(`${query.to} 23:59:59`); }
  if (query.q && String(query.q).trim()) {
    const like = `%${String(query.q).trim().toLowerCase()}%`;
    clauses.push('(LOWER(COALESCE(a.detail, \'\')) LIKE ? OR LOWER(COALESCE(a.actor_name, \'\')) LIKE ? OR LOWER(COALESCE(t.name, \'\')) LIKE ?)');
    params.push(like, like, like);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
}

function register(router) {
  router.get('/api/audit-log', async (req, res) => {
    const user = requireRole(req, res, ['admin_general']);
    if (!user) return;
    const pageSize = Math.min(Math.max(Number(req.query.page_size) || 25, 5), 200);
    const page = Math.max(Number(req.query.page) || 1, 1);
    const { where, params } = buildWhere(req.query);
    const from = `FROM audit_log a LEFT JOIN users t ON a.target_type = 'user' AND t.id = a.target_id`;
    const totalRow = await db.get(`SELECT COUNT(*) AS c ${from} ${where}`, params);
    const rows = await db.all(
      `SELECT a.id, a.action, a.actor_id, a.actor_name, a.actor_role, a.target_type, a.target_id,
              t.name AS target_name, a.detail, a.ip, a.created_at
       ${from} ${where} ORDER BY a.created_at DESC, a.id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params
    );
    res.json({ rows, total: Number(totalRow.c) || 0, page, page_size: pageSize });
  });

  // Valores para armar los filtros (responsables y usuarios afectados que
  // efectivamente aparecen en el registro).
  router.get('/api/audit-log/options', async (req, res) => {
    const user = requireRole(req, res, ['admin_general']);
    if (!user) return;
    const actors = await db.all(
      `SELECT DISTINCT a.actor_id AS id, COALESCE(u.name, a.actor_name) AS name
       FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.actor_id IS NOT NULL ORDER BY name`
    );
    const targets = await db.all(
      `SELECT DISTINCT a.target_id AS id, u.name AS name
       FROM audit_log a JOIN users u ON u.id = a.target_id
       WHERE a.target_type = 'user' AND a.target_id IS NOT NULL ORDER BY u.name`
    );
    res.json({ actions: ACTIONS, actors, targets });
  });
}

module.exports = { register };
