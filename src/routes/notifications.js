const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

// Usuarios a los que alguien autorizado a mandar notificaciones le puede
// mandar una: el Administrador General no tiene restricción (llega a
// cualquiera). El resto (Gerente de Mantenimiento, Gerente de Operaciones,
// Supervisor) se puede mandar notificaciones entre sí sin restricción, pero
// "hacia abajo" solo le llega a su línea directa de Staff: Gerente de
// Mantenimiento -> Staff de Mantenimiento; Gerente de Operaciones y
// Supervisor -> Staff de Operaciones (roles.NOTIF_PEER_ROLES /
// roles.NOTIF_DOWNWARD_TARGETS).
async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

async function sendableUserIds(user) {
  if (roles.isAdmin(user.role)) {
    const rows = await db.all('SELECT id FROM users WHERE active = 1');
    return rows.map((r) => r.id);
  }
  const roleTargets = new Set();
  if (roles.NOTIF_PEER_ROLES.includes(user.role)) {
    for (const r of roles.NOTIF_PEER_ROLES) {
       roleTargets.add(r);
    }
  }
  for (const r of roles.NOTIF_DOWNWARD_TARGETS[user.role] || []) {
    roleTargets.add(r);
  }
  if (roleTargets.size === 0) return [];
  const targetRoles = [...roleTargets];
  const rows = await db.all(
    `SELECT id, role FROM users WHERE active = 1 AND role IN (${targetRoles.map(() => '?').join(',')})`,
    targetRoles
  );
  // Ronda 15, punto 1: gerente_operaciones ya no llega a cualquier
  // Supervisor/Staff de Operaciones (antes sin restricción) — solo a los
  // de SUS sucursales. El resto de roles "pares" alcanzados acá (p.ej.
  // Gerente de Mantenimiento) no es sucursal-restringido y sigue igual.
  if (user.role === 'gerente_operaciones') {
    const allowedSucursales = await userSucursalIds(user.id);
    if (allowedSucursales.length === 0) return [];
    const scopedIds = [];
    for (const r of rows) {
      if (r.role === 'supervisor' || r.role === 'staff_operaciones') {
        const theirSucursales = await userSucursalIds(r.id);
        if (theirSucursales.some((s) => allowedSucursales.includes(s))) scopedIds.push(r.id);
      } else {
        scopedIds.push(r.id);
      }
    }
    return scopedIds;
  }
  return rows.map((r) => r.id);
}

// Las conversaciones puramente entre Gerencia y Supervisores (sin ningún
// destinatario Staff) se borran solas al mes: como no hay un "reloj" en
// segundo plano (hosting gratuito), se revisan y limpian cada vez que
// alguien abre la sección de notificaciones. Se compara en JS (no en SQL)
// porque created_at llega en formatos distintos según el motor (texto en
// SQLite, Date en Postgres) — ver toJsDate en public/js/api.js.
function parseDbDate(v) {
  if (v instanceof Date) return v;
  if (typeof v === 'string') {
    const iso = v.includes('T') ? v : v.replace(' ', 'T');
    return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  }
  return new Date(v);
}
async function cleanupOldConversations() {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const rows = await db.all(
    `SELECT n.id, n.created_at FROM notifications n
     WHERE n.id NOT IN (
       SELECT nr.notification_id FROM notification_recipients nr
       JOIN users u ON u.id = nr.user_id WHERE u.role IN (?, ?)
     )`,
    ['staff_operaciones', 'staff_mantenimiento']
  );
  for (const n of rows) {
    const created = parseDbDate(n.created_at).getTime();
    if (!isNaN(created) && created < cutoff) {
      await db.run('DELETE FROM notifications WHERE id = ?', [n.id]);
    }
  }
}

// Ronda 21, punto 6: el módulo muestra SOLO notificaciones de Newsletter
// (mensajes que manda Gerencia/Supervisión desde acá) y de Calendario
// (avisos generados por eventos). Las de otras secciones que hayan quedado
// guardadas de antes (rutinas, tareas) no se borran, solo dejan de listarse.
const VISIBLE_CATEGORIES = ['newsletter', 'calendario'];
const CATEGORY_SQL = `n.category IN (${VISIBLE_CATEGORIES.map((c) => `'${c}'`).join(',')})`;

function register(router) {
  // Notificaciones que ME llegaron, con si las leí o no, mi reacción (si
  // soy Staff) y si puedo responder por chat (si soy Gerencia/Supervisor).
  router.get('/api/notifications', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    await cleanupOldConversations();
    // Ronda 21, punto 6.1: ?vista=pendientes (sin leer) | leidas (archivo).
    // Sin el parámetro devuelve las dos (lo usa el contador de la barra).
    // "Leída" es por persona (notification_recipients.read_at): que una
    // persona archive una notificación no la archiva para el resto.
    const vista = req.query.vista;
    const readClause = vista === 'pendientes' ? ' AND nr.read_at IS NULL' : vista === 'leidas' ? ' AND nr.read_at IS NOT NULL' : '';
    const rows = await db.all(
      `SELECT n.id, n.title, n.body, n.created_at, n.sender_id, n.related_event_id, n.category, u.name AS sender_name, nr.read_at, nr.reaction
       FROM notification_recipients nr
       JOIN notifications n ON n.id = nr.notification_id
       LEFT JOIN users u ON u.id = n.sender_id
       WHERE nr.user_id = ? AND ${CATEGORY_SQL}${readClause}
       ORDER BY ${vista === 'leidas' ? 'nr.read_at DESC, ' : ''}n.created_at DESC, n.id DESC`,
      [user.id]
    );
    for (const n of rows) {
      n.can_reply = roles.NOTIF_CHAT_ROLES.includes(user.role);
      n.can_react = roles.NOTIF_REACT_ROLES.includes(user.role);
    }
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

  // Staff: reacciona con 👍/👎 en vez de responder por texto. Cuenta
  // también como lectura.
  router.post('/api/notifications/:id/reaction', async (req, res) => {
    const user = requireRole(req, res, roles.NOTIF_REACT_ROLES);
    if (!user) return;
    const { reaction } = req.body || {};
    if (!['up', 'down'].includes(reaction)) { res.json({ error: 'Reacción inválida' }, 400); return; }
    const recipient = await db.get(
      'SELECT * FROM notification_recipients WHERE notification_id = ? AND user_id = ?',
      [req.params.id, user.id]
    );
    if (!recipient) { res.json({ error: 'No tenés acceso a esta notificación' }, 403); return; }
    const now = new Date().toISOString();
    await db.run(
      'UPDATE notification_recipients SET reaction = ?, read_at = COALESCE(read_at, ?) WHERE notification_id = ? AND user_id = ?',
      [reaction, now, req.params.id, user.id]
    );
    res.json({ ok: true });
  });

  // Hilo de respuestas de una conversación Gerencia<->Supervisor. Solo
  // puede verlo/usarlo quien la mandó o algún destinatario (y solo si no
  // es Staff: el Staff reacciona, no conversa por texto).
  async function isParticipant(user, notification) {
    if (roles.isStaffRole(user.role)) return false;
    if (notification.sender_id === user.id) return true;
    const recipient = await db.get(
      'SELECT 1 FROM notification_recipients WHERE notification_id = ? AND user_id = ?',
      [notification.id, user.id]
    );
    return !!recipient;
  }

  router.get('/api/notifications/:id/replies', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const notification = await db.get('SELECT * FROM notifications WHERE id = ?', [req.params.id]);
    if (!notification) { res.json({ error: 'No encontrada' }, 404); return; }
    if (!(await isParticipant(user, notification))) { res.json({ error: 'No tenés acceso a esta conversación' }, 403); return; }
    const replies = await db.all(
      `SELECT r.*, u.name AS user_name FROM notification_replies r
       LEFT JOIN users u ON u.id = r.user_id
       WHERE r.notification_id = ? ORDER BY r.id`,
      [req.params.id]
    );
    res.json(replies);
  });

  router.post('/api/notifications/:id/replies', async (req, res) => {
    const user = requireRole(req, res, roles.NOTIF_CHAT_ROLES);
    if (!user) return;
    const notification = await db.get('SELECT * FROM notifications WHERE id = ?', [req.params.id]);
    if (!notification) { res.json({ error: 'No encontrada' }, 404); return; }
    if (!(await isParticipant(user, notification))) { res.json({ error: 'No tenés acceso a esta conversación' }, 403); return; }
    const { body } = req.body || {};
    if (!body || !body.trim()) { res.json({ error: 'El mensaje no puede estar vacío' }, 400); return; }
    const result = await db.run(
      'INSERT INTO notification_replies (notification_id, user_id, body) VALUES (?, ?, ?)',
      [req.params.id, user.id, body.trim()]
    );
    // Si el que responde es un destinatario, se marca como leída para él;
    // si es quien la mandó, no cambia nada.
    await db.run(
      'UPDATE notification_recipients SET read_at = COALESCE(read_at, ?) WHERE notification_id = ? AND user_id = ?',
      [new Date().toISOString(), req.params.id, user.id]
    );
    // Por cada respuesta hay que avisar a los demás involucrados que entró
    // un mensaje nuevo: a los destinatarios (que no sean quien acaba de
    // responder) se les vuelve a marcar como "no leída" esa notificación,
    // así el aviso (🔵 / "no leída") reaparece en su bandeja de Recibidas.
    await db.run(
      'UPDATE notification_recipients SET read_at = NULL WHERE notification_id = ? AND user_id != ?',
      [req.params.id, user.id]
    );
    res.json({ id: result.lastInsertRowid });
  });

  // Notificaciones que YO mandé, con quién las leyó y quién no (solo
  // gerente/supervisor pueden enviar, así que solo ellos ven esta lista).
  router.get('/api/notifications/sent', async (req, res) => {
    const user = requireRole(req, res, roles.NOTIF_CHAT_ROLES);
    if (!user) return;
    await cleanupOldConversations();
    const sent = await db.all(
      `SELECT * FROM notifications n WHERE n.sender_id = ? AND ${CATEGORY_SQL} ORDER BY n.created_at DESC, n.id DESC`,
      [user.id]
    );
    for (const n of sent) {
      n.recipients = await db.all(
        `SELECT u.id, u.name, u.role, nr.read_at, nr.reaction FROM notification_recipients nr
         JOIN users u ON u.id = nr.user_id WHERE nr.notification_id = ? ORDER BY u.name`,
        [n.id]
      );
      n.can_reply = true;
    }
    res.json(sent);
  });

  // A quién puedo mandarle una notificación (para armar el selector).
  router.get('/api/notifications/recipients-options', async (req, res) => {
    const user = requireRole(req, res, roles.NOTIF_CHAT_ROLES);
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
    const user = requireRole(req, res, roles.NOTIF_CHAT_ROLES);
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
      "INSERT INTO notifications (sender_id, title, body, category) VALUES (?, ?, ?, 'newsletter')",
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
