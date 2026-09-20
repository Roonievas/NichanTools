const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

// Usuarios a los que un gerente/supervisor le puede mandar una notificación:
// el gerente a cualquiera, el supervisor solo a la gente que comparte
// alguna de sus áreas (mismo criterio que Api.users() para supervisores).
async function sendableUserIds(user) {
  if (user.role === 'gerente') {
    const rows = await db.all('SELECT id FROM users WHERE active = 1');
    return rows.map((r) => r.id);
  }
  const rows = await db.all(
    `SELECT DISTINCT u.id FROM users u
     JOIN user_areas ua ON ua.user_id = u.id
     WHERE u.active = 1 AND ua.area_id IN (SELECT area_id FROM user_areas WHERE user_id = ?)`,
    [user.id]
  );
  return rows.map((r) => r.id);
}

function register(router) {
  // Notificaciones que ME llegaron, con si las leí o no.
  router.get('/api/notifications', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const rows = await db.all(
      `SELECT n.id, n.title, n.body, n.created_at, u.name AS sender_name, nr.read_at
       FROM notification_recipients nr
       JOIN notifications n ON n.id = nr.notification_id
       LEFT JOIN users u ON u.id = n.sender_id
       WHERE nr.user_id = ?
       ORDER BY n.created_at DESC, n.id DESC`,
      [user.id]
    );
    res.json(rows);
  });

  router.post('/api/notifications/:id/read', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const now = new Date().toISOString();
    await db.run(
      'UPDATE notification_recipients SET read_at = ? WHERE notification_id = ? AND user_id = ? AND read_at IS NULL',
      [now, req.params.id, user.id]
    );
    res.json({ ok: true });
  });

  // Notificaciones que YO mandé, con quién las leyó y quién no (solo
  // gerente/supervisor pueden enviar, así que solo ellos ven esta lista).
  router.get('/api/notifications/sent', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const sent = await db.all(
      'SELECT * FROM notifications WHERE sender_id = ? ORDER BY created_at DESC, id DESC',
      [user.id]
    );
    for (const n of sent) {
      n.recipients = await db.all(
        `SELECT u.id, u.name, nr.read_at FROM notification_recipients nr
         JOIN users u ON u.id = nr.user_id WHERE nr.notification_id = ? ORDER BY u.name`,
        [n.id]
      );
    }
    res.json(sent);
  });

  // A quién puedo mandarle una notificación (para armar el selector).
  router.get('/api/notifications/recipients-options', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const ids = await sendableUserIds(user);
    if (ids.length === 0) { res.json([]); return; }
    const users = await db.all(
      `SELECT id, name, role FROM users WHERE id IN (${ids.map(() => '?').join(',')}) AND id != ? ORDER BY name`,
      [...ids, user.id]
    );
    res.json(users);
  });

  router.post('/api/notifications', async (req, res) => {
    const user = requireRole(req, res, ['gerente', 'supervisor']);
    if (!user) return;
    const { title, body, recipient_ids } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    if (!Array.isArray(recipient_ids) || recipient_ids.length === 0) {
      res.json({ error: 'Elegí al menos un destinatario' }, 400); return;
    }
    const allowed = new Set(await sendableUserIds(user));
    const ids = [...new Set(recipient_ids.map(Number))].filter((id) => allowed.has(id));
    if (ids.length === 0) { res.json({ error: 'No tenés permiso para notificar a esas personas' }, 403); return; }

    const result = await db.run(
      'INSERT INTO notifications (sender_id, title, body) VALUES (?, ?, ?)',
      [user.id, title.trim(), (body || '').trim() || null]
    );
    const notifId = result.lastInsertRowid;
    for (const uid of ids) {
      await db.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [notifId, uid]);
    }
    res.json({ id: notifId, sent_to: ids.length });
  });
}

module.exports = { register };
