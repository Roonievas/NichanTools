const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

const EVENT_TYPES = [
  'cumpleanos_cliente', 'avant_premiere', 'colegio_empresa', 'alquiler_sala',
  'reserva_aliado', 'show', 'feriado', 'no_laborable', 'otro',
];

// Mismo criterio de acceso a sucursal que ya se usa para tareas: los roles
// "sin restricción" ven todo, el resto solo lo suyo (o eventos sin
// sucursal, que son válidos para cualquiera, ej. un feriado nacional).
async function canAccessSucursal(user, sucursalId) {
  if (roles.isSucursalUnrestricted(user.role)) return true;
  if (!sucursalId) return true;
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [user.id]);
  return rows.map((r) => r.sucursal_id).includes(Number(sucursalId));
}

// Cumpleaños de usuarios activos: se calculan al vuelo a partir de
// users.birth_date para el mes pedido (no se guarda una fila por año, así
// que funcionan automáticamente todos los años sin ningún proceso aparte).
function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
async function birthdayEventsForMonth(year, month) {
  const users = await db.all(
    `SELECT id, name, birth_date FROM users WHERE active = 1 AND birth_date IS NOT NULL`
  );
  const events = [];
  for (const u of users) {
    const parts = String(u.birth_date).split('-');
    if (parts.length !== 3) continue;
    const bMonth = Number(parts[1]);
    if (bMonth !== month) continue;
    const day = Math.min(Number(parts[2]), daysInMonth(year, month));
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    events.push({
      id: `birthday-${u.id}`,
      title: `Cumpleaños ${u.name}`,
      description: null,
      sucursal_id: null,
      sucursal_name: null,
      event_date: `${year}-${mm}-${dd}`,
      event_type: 'cumpleanos_usuario',
      requires_maintenance: 0,
      maintenance_description: null,
      is_birthday: true,
    });
  }
  return events;
}

// El mes/año actual, para saber si una fecha cae en un mes ya pasado (no se
// pueden crear eventos nuevos ahí). Se compara solo año+mes, no día: un
// evento cargado hoy con fecha de ayer sigue siendo "este mes".
function isPastMonth(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const now = new Date();
  const curY = now.getFullYear();
  const curM = now.getMonth() + 1;
  return y < curY || (y === curY && m < curM);
}

// Notifica (de nuevo) al Gerente de Mantenimiento cuando un evento requiere
// mantenimiento: se usa tanto al crear como al editar el evento. Guarda
// related_event_id en la notificación para que quien la reciba pueda abrir
// el detalle completo del evento (no solo el texto genérico) desde
// Notificaciones.
async function notifyMaintenance(user, event, isEdit) {
  const maintUsers = await db.all(`SELECT id FROM users WHERE active = 1 AND role = 'gerente_mantenimiento'`);
  if (maintUsers.length === 0) return;
  const notif = await db.run(
    // Ronda 21, punto 6: categoría "calendario" (una de las dos que muestra
    // el módulo Notificaciones).
    "INSERT INTO notifications (sender_id, title, body, related_event_id, category) VALUES (?, ?, ?, ?, 'calendario')",
    [
      user.id,
      `${isEdit ? 'Evento actualizado, requiere mantenimiento' : 'Evento requiere mantenimiento'}: ${event.title}`,
      (event.maintenance_description || '').trim() || `El evento "${event.title}" del ${event.event_date} necesita atención de Mantenimiento.`,
      event.id,
    ]
  );
  for (const m of maintUsers) {
    await db.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [notif.lastInsertRowid, m.id]);
  }
}

function register(router) {
  router.get('/api/calendar-events', async (req, res) => {
    // Sección 3 (ronda 6): Gerente de Mantenimiento y Staff de Mantenimiento
    // pueden consultar el Calendario (solo lectura — ver POST/PATCH/DELETE
    // más abajo, que siguen exclusivos de OPS_MANAGE_ROLES).
    const user = requireRole(req, res, roles.CALENDAR_VIEW_ROLES);
    if (!user) return;
    const now = new Date();
    const year = Number(req.query.year) || now.getFullYear();
    const month = Number(req.query.month) || now.getMonth() + 1;
    if (month < 1 || month > 12) { res.json({ error: 'Mes inválido' }, 400); return; }

    const mm = String(month).padStart(2, '0');
    const from = `${year}-${mm}-01`;
    const to = `${year}-${mm}-${String(daysInMonth(year, month)).padStart(2, '0')}`;

    const clauses = ['e.event_date BETWEEN ? AND ?'];
    const params = [from, to];
    if (!roles.isSucursalUnrestricted(user.role)) {
      const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [user.id]);
      const allowed = rows.map((r) => r.sucursal_id);
      if (allowed.length === 0) {
        clauses.push('e.sucursal_id IS NULL');
      } else {
        clauses.push(`(e.sucursal_id IS NULL OR e.sucursal_id IN (${allowed.map(() => '?').join(',')}))`);
        params.push(...allowed);
      }
    }

    const events = await db.all(
      `SELECT e.*, s.name AS sucursal_name FROM calendar_events e
       LEFT JOIN sucursales s ON s.id = e.sucursal_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY e.event_date, e.id`,
      params
    );
    for (const e of events) e.is_birthday = false;

    const birthdays = await birthdayEventsForMonth(year, month);
    res.json([...events, ...birthdays].sort((a, b) => a.event_date.localeCompare(b.event_date)));
  });

  // Detalle completo de un evento (para el botón "Ver evento completo" de
  // una notificación de mantenimiento, y para cualquier otro uso futuro).
  // A diferencia del listado mensual (que es solo para quien navega el
  // Calendario, roles.OPS_NAV_ROLES), esto también lo necesita el Gerente
  // de Mantenimiento: es quien recibe la notificación de "evento requiere
  // mantenimiento" y no tiene por qué tener acceso al módulo Calendario.
  router.get('/api/calendar-events/:id', async (req, res) => {
    const user = requireRole(req, res, roles.CALENDAR_VIEW_ROLES);
    if (!user) return;
    const event = await db.get(
      `SELECT e.*, s.name AS sucursal_name FROM calendar_events e
       LEFT JOIN sucursales s ON s.id = e.sucursal_id WHERE e.id = ?`,
      [req.params.id]
    );
    if (!event) { res.json({ error: 'Evento no encontrado' }, 404); return; }
    if (!(await canAccessSucursal(user, event.sucursal_id))) { res.json({ error: 'No tenés acceso a este evento' }, 403); return; }
    res.json(event);
  });

  // Quién puede crear/borrar eventos del Calendario: los mismos roles que
  // gestionan Operaciones (Admin, Gerente de Operaciones, Supervisor) — el
  // documento no lo especifica explícitamente, se tomó el mismo criterio
  // que ya existe para crear tareas de Operaciones.
  router.post('/api/calendar-events', async (req, res) => {
    const user = requireRole(req, res, roles.OPS_MANAGE_ROLES);
    if (!user) return;
    const { title, description, sucursal_id, event_date, event_type, requires_maintenance, maintenance_description } = req.body || {};
    if (!title || !title.trim()) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    if (!event_date) { res.json({ error: 'La fecha es obligatoria' }, 400); return; }
    if (event_type && !EVENT_TYPES.includes(event_type)) { res.json({ error: 'Tipo de evento inválido' }, 400); return; }
    if (sucursal_id && !(await canAccessSucursal(user, sucursal_id))) {
      res.json({ error: 'No podés crear un evento fuera de tu sucursal' }, 403); return;
    }
    // Meses pasados: solo lectura, no se pueden cargar eventos nuevos ahí.
    if (isPastMonth(event_date)) {
      res.json({ error: 'No se pueden crear eventos en un mes que ya pasó' }, 400); return;
    }
    const result = await db.run(
      `INSERT INTO calendar_events (title, description, sucursal_id, event_date, event_type, requires_maintenance, maintenance_description, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title.trim(), description || null, sucursal_id || null, event_date, event_type || 'otro',
        requires_maintenance ? 1 : 0, requires_maintenance ? (maintenance_description || null) : null, user.id,
      ]
    );
    const eventId = result.lastInsertRowid;

    if (requires_maintenance) {
      await notifyMaintenance(user, { id: eventId, title: title.trim(), event_date, maintenance_description }, false);
    }

    res.json({ id: eventId });
  });

  router.patch('/api/calendar-events/:id', async (req, res) => {
    const user = requireRole(req, res, roles.OPS_MANAGE_ROLES);
    if (!user) return;
    const event = await db.get('SELECT * FROM calendar_events WHERE id = ?', [req.params.id]);
    if (!event) { res.json({ error: 'Evento no encontrado' }, 404); return; }
    if (!(await canAccessSucursal(user, event.sucursal_id))) { res.json({ error: 'No tenés acceso a este evento' }, 403); return; }

    const { title, description, sucursal_id, event_date, event_type, requires_maintenance, maintenance_description } = req.body || {};
    if (event_type !== undefined && event_type && !EVENT_TYPES.includes(event_type)) { res.json({ error: 'Tipo de evento inválido' }, 400); return; }
    if (sucursal_id !== undefined && sucursal_id && !(await canAccessSucursal(user, sucursal_id))) {
      res.json({ error: 'No podés mover el evento a esa sucursal' }, 403); return;
    }
    const fields = [];
    const params = [];
    if (title !== undefined) { fields.push('title = ?'); params.push(title.trim()); }
    if (description !== undefined) { fields.push('description = ?'); params.push(description || null); }
    if (sucursal_id !== undefined) { fields.push('sucursal_id = ?'); params.push(sucursal_id || null); }
    if (event_date !== undefined) { fields.push('event_date = ?'); params.push(event_date); }
    if (event_type !== undefined) { fields.push('event_type = ?'); params.push(event_type || 'otro'); }
    if (requires_maintenance !== undefined) { fields.push('requires_maintenance = ?'); params.push(requires_maintenance ? 1 : 0); }
    if (maintenance_description !== undefined) { fields.push('maintenance_description = ?'); params.push(maintenance_description || null); }
    if (fields.length > 0) {
      params.push(req.params.id);
      await db.run(`UPDATE calendar_events SET ${fields.join(', ')} WHERE id = ?`, params);
    }

    // Si el evento (ya editado) requiere mantenimiento, se vuelve a avisar
    // al Gerente de Mantenimiento — no solo la primera vez que se creó —
    // para que no se pierda un cambio en lo que necesita.
    const fresh = await db.get('SELECT * FROM calendar_events WHERE id = ?', [req.params.id]);
    if (fields.length > 0 && fresh.requires_maintenance) {
      await notifyMaintenance(user, fresh, true);
    }
    res.json({ ok: true });
  });

  router.delete('/api/calendar-events/:id', async (req, res) => {
    const user = requireRole(req, res, roles.OPS_MANAGE_ROLES);
    if (!user) return;
    const event = await db.get('SELECT * FROM calendar_events WHERE id = ?', [req.params.id]);
    if (!event) { res.json({ error: 'Evento no encontrado' }, 404); return; }
    if (!(await canAccessSucursal(user, event.sucursal_id))) { res.json({ error: 'No tenés acceso a este evento' }, 403); return; }
    await db.run('DELETE FROM calendar_events WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  });
}

module.exports = { register };
