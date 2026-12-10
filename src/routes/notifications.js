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
      if (r.role === 'supervisor' || roles.isOpsStaff(r.role)) {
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
  // Ronda 22, punto 5.7: los avisos de vencimiento quedan como registro
  // (no son conversaciones) y no entran en esta limpieza. Ronda C8 de
  // Concesiones: tampoco los de justificaciones.
  const rows = await db.all(
    `SELECT n.id, n.created_at FROM notifications n
     WHERE (n.category IS NULL OR n.category NOT IN ('vencimientos', 'concesiones', 'proyeccion', 'inventario', 'novedades')) AND n.id NOT IN (
       SELECT nr.notification_id FROM notification_recipients nr
       JOIN users u ON u.id = nr.user_id WHERE u.role IN (?, ?, ?, ?)
     )`,
    ['staff_operaciones', 'staff_mantenimiento', 'proyeccionista', 'staff_inventario']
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
// Ronda 22, punto 5.7: se amplía EXPLÍCITAMENTE con una tercera categoría,
// 'vencimientos' (avisos automáticos de vencimiento de matafuegos, ver
// src/controles_alerts.js). Se muestran con su propia etiqueta, separados
// de Newsletter y Calendario, y respetan los permisos de Controles (solo
// llegan a quienes pueden ver los Controles de esa sucursal).
// Ronda C8 de Concesiones: cuarta categoría, 'concesiones' (justificaciones
// para aprobar y su resolución). Como los vencimientos, quedan como registro
// y no entran en la limpieza de 30 días.
// Módulo Proyección: quinta categoría, 'proyeccion' (publicidades vencidas,
// lámparas, limpiezas y contenido autorizado para borrar). También quedan
// como registro.
// Módulo Inventario: 'inventario' (lotes por vencer). También queda como registro.
// Novedades: 'novedades' (publicación nueva, comentario, decisión del gerente).
const VISIBLE_CATEGORIES = ['newsletter', 'calendario', 'vencimientos', 'concesiones', 'proyeccion', 'inventario', 'novedades'];
const CATEGORY_SQL = `n.category IN (${VISIBLE_CATEGORIES.map((c) => `'${c}'`).join(',')})`;

// Ronda 22, punto 6: las notificaciones de cumpleaños no admiten
// respuestas. Se reconocen por su categoría, por el tipo del evento de
// Calendario asociado (cumpleanos_cliente / cumpleanos_usuario) o por el
// título.
function isBirthdayNotification(n) {
  if (!n) return false;
  if (n.category === 'cumpleanos') return true;
  if (n.event_type && String(n.event_type).startsWith('cumpleanos')) return true;
  return /cumplea[ñn]os/i.test(String(n.title || ''));
}
function canReplyTo(user, n) {
  return roles.NOTIF_CHAT_ROLES.includes(user.role) && !isBirthdayNotification(n);
}
async function loadNotification(id) {
  return db.get(
    `SELECT n.*, ce.event_type FROM notifications n
     LEFT JOIN calendar_events ce ON ce.id = n.related_event_id
     WHERE n.id = ?`,
    [id]
  );
}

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
      `SELECT n.id, n.title, n.body, n.created_at, n.sender_id, n.related_event_id, n.category, n.link_url,
              ce.event_type, u.name AS sender_name, nr.read_at, nr.reaction,
              (SELECT COUNT(*) FROM notification_replies r
                 WHERE r.notification_id = n.id AND (r.thread_user_id = nr.user_id OR r.thread_user_id IS NULL)) AS reply_count,
              (SELECT COUNT(*) FROM notification_replies r
                 WHERE r.notification_id = n.id AND r.thread_user_id = nr.user_id AND r.user_id != nr.user_id AND r.seen_at IS NULL) AS unseen_replies
       FROM notification_recipients nr
       JOIN notifications n ON n.id = nr.notification_id
       LEFT JOIN users u ON u.id = n.sender_id
       LEFT JOIN calendar_events ce ON ce.id = n.related_event_id
       WHERE nr.user_id = ? AND ${CATEGORY_SQL}${readClause}
       ORDER BY ${vista === 'leidas' ? 'nr.read_at DESC, ' : ''}n.created_at DESC, n.id DESC`,
      [user.id]
    );
    for (const n of rows) {
      n.is_birthday = isBirthdayNotification(n);
      n.can_reply = canReplyTo(user, n);
      n.can_react = roles.NOTIF_REACT_ROLES.includes(user.role);
      n.reply_count = Number(n.reply_count) || 0;
      n.unseen_replies = Number(n.unseen_replies) || 0;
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

  // ---------------------------------------------------------------------
  // Ronda 22, punto 6: respuestas a notificaciones.
  //
  // Pueden responder Supervisores, Gerentes, Directora y Admin General
  // (NOTIF_CHAT_ROLES) en cualquier notificación que reciban, salvo las de
  // cumpleaños. Staff sigue reaccionando con 👍/👎 (sin cambios).
  //
  // Cada respuesta va al hilo PRIVADO entre quien envió la notificación y
  // ESE destinatario (notification_replies.thread_user_id): si la
  // notificación se mandó a 10 personas, cada una conversa por separado
  // con el remitente y nadie ve las respuestas de los otros. Responder no
  // cambia la lectura de ningún otro destinatario (antes, cada respuesta
  // volvía a marcar "no leída" la notificación para TODOS).
  //
  // Las respuestas anteriores a este cambio (thread_user_id NULL) eran un
  // hilo compartido: se conservan y se muestran como "conversación
  // anterior" a quienes ya participaban de ella.
  // ---------------------------------------------------------------------
  async function recipientRow(notificationId, userId) {
    return db.get('SELECT * FROM notification_recipients WHERE notification_id = ? AND user_id = ?', [notificationId, userId]);
  }

  router.get('/api/notifications/:id/replies', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (roles.isStaffRole(user.role)) { res.json({ error: 'No tenés acceso a esta conversación' }, 403); return; }
    const notification = await loadNotification(req.params.id);
    if (!notification) { res.json({ error: 'No encontrada' }, 404); return; }
    const isSender = notification.sender_id === user.id;
    const isRecipient = !!(await recipientRow(notification.id, user.id));
    if (!isSender && !isRecipient) { res.json({ error: 'No tenés acceso a esta conversación' }, 403); return; }

    const params = [notification.id];
    let threadSql;
    if (isSender) {
      // El remitente ve todos los hilos (uno por destinatario) o uno solo.
      const thread = Number(req.query.thread_user_id);
      if (thread > 0) { threadSql = '(r.thread_user_id = ? OR r.thread_user_id IS NULL)'; params.push(thread); } else threadSql = '1 = 1';
    } else {
      threadSql = '(r.thread_user_id = ? OR r.thread_user_id IS NULL)';
      params.push(user.id);
    }
    const replies = await db.all(
      `SELECT r.id, r.notification_id, r.user_id, r.body, r.created_at, r.thread_user_id, r.seen_at,
              u.name AS user_name, tu.name AS thread_user_name
       FROM notification_replies r
       LEFT JOIN users u ON u.id = r.user_id
       LEFT JOIN users tu ON tu.id = r.thread_user_id
       WHERE r.notification_id = ? AND ${threadSql} ORDER BY r.id`,
      params
    );
    // Lo que me escribió la otra parte queda como visto (solo en MI hilo).
    const now = new Date().toISOString();
    const unseenIds = replies.filter((r) => r.user_id !== user.id && !r.seen_at && r.thread_user_id !== null
      && (isSender || r.thread_user_id === user.id)).map((r) => r.id);
    if (unseenIds.length) {
      await db.run(`UPDATE notification_replies SET seen_at = ? WHERE id IN (${unseenIds.map(() => '?').join(',')})`, [now, ...unseenIds]);
    }
    res.json(replies);
  });

  router.post('/api/notifications/:id/replies', async (req, res) => {
    const user = requireRole(req, res, roles.NOTIF_CHAT_ROLES);
    if (!user) return;
    const notification = await loadNotification(req.params.id);
    if (!notification) { res.json({ error: 'No encontrada' }, 404); return; }
    if (isBirthdayNotification(notification)) { res.json({ error: 'Las notificaciones de cumpleaños no admiten respuestas' }, 403); return; }
    const isSender = notification.sender_id === user.id;
    const myRecipientRow = await recipientRow(notification.id, user.id);
    if (!isSender && !myRecipientRow) { res.json({ error: 'No tenés acceso a esta conversación' }, 403); return; }
    const text = String((req.body || {}).body || '').trim();
    if (!text) { res.json({ error: 'La respuesta no puede estar vacía' }, 400); return; }
    if (text.length > 2000) { res.json({ error: 'La respuesta es demasiado larga (máximo 2000 caracteres)' }, 400); return; }

    let threadUserId;
    if (myRecipientRow) {
      threadUserId = user.id;
    } else {
      // Responde el remitente: tiene que elegir a qué destinatario.
      threadUserId = Number((req.body || {}).thread_user_id);
      if (!threadUserId || !(await recipientRow(notification.id, threadUserId))) {
        res.json({ error: 'Elegí a qué destinatario le respondés' }, 400); return;
      }
    }
    const now = new Date().toISOString();
    const result = await db.run(
      'INSERT INTO notification_replies (notification_id, user_id, body, thread_user_id) VALUES (?, ?, ?, ?)',
      [notification.id, user.id, text, threadUserId]
    );
    if (myRecipientRow) {
      // Responder cuenta como leerla, solo para mí.
      await db.run(
        'UPDATE notification_recipients SET read_at = COALESCE(read_at, ?) WHERE notification_id = ? AND user_id = ?',
        [now, notification.id, user.id]
      );
    } else {
      // El remitente contestó en el hilo de UN destinatario: solo a esa
      // persona se le vuelve a mostrar como pendiente (tiene algo nuevo).
      await db.run(
        'UPDATE notification_recipients SET read_at = NULL WHERE notification_id = ? AND user_id = ?',
        [notification.id, threadUserId]
      );
    }
    res.json({ id: result.lastInsertRowid, thread_user_id: threadUserId, created_at: now });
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
        `SELECT u.id, u.name, u.role, nr.read_at, nr.reaction,
                (SELECT COUNT(*) FROM notification_replies r WHERE r.notification_id = nr.notification_id AND r.thread_user_id = u.id) AS reply_count,
                (SELECT COUNT(*) FROM notification_replies r WHERE r.notification_id = nr.notification_id AND r.thread_user_id = u.id
                   AND r.user_id = u.id AND r.seen_at IS NULL) AS unseen_replies
         FROM notification_recipients nr
         JOIN users u ON u.id = nr.user_id WHERE nr.notification_id = ? ORDER BY u.name`,
        [n.id]
      );
      for (const r of n.recipients) { r.reply_count = Number(r.reply_count) || 0; r.unseen_replies = Number(r.unseen_replies) || 0; }
      const legacy = await db.get('SELECT COUNT(*) AS c FROM notification_replies WHERE notification_id = ? AND thread_user_id IS NULL', [n.id]);
      n.legacy_reply_count = Number(legacy && legacy.c) || 0;
      n.unseen_replies = n.recipients.reduce((acc, r) => acc + r.unseen_replies, 0);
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
    // Complejos de cada persona (para el filtro y la etiqueta del selector).
    if (users.length) {
      const sucRows = await db.all(
        `SELECT us.user_id AS user_id, s.id AS id, s.name AS name FROM user_sucursales us JOIN sucursales s ON s.id = us.sucursal_id
         WHERE us.user_id IN (${users.map(() => '?').join(',')}) ORDER BY s.name`,
        users.map((u) => u.id)
      );
      const porUsuario = new Map();
      for (const r of sucRows) { if (!porUsuario.has(r.user_id)) porUsuario.set(r.user_id, []); porUsuario.get(r.user_id).push({ id: r.id, name: r.name }); }
      for (const u of users) u.sucursales = porUsuario.get(u.id) || [];
    }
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
