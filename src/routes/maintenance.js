const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');
const { validateImageDataUrl } = require('../image-validate');

// Lista fija de "dónde" ocurrió el problema (distinta de las Áreas de la
// empresa como Mantenimiento/Operaciones/Administración: acá es un lugar
// físico del cine). Ronda 5, sección 6: se agrega "Lobby". Al ser un
// array fijo en el código (no una tabla en la base), el cambio queda
// disponible para crear/editar/filtrar apenas se reinicia el servidor, y
// se mantiene en cada reinicio (no hay forma de que "desaparezca" como
// pasaba con las Áreas/Sucursales borrables de Operaciones).
// Ronda 23: se agrega "Candy" (al final, sin tocar las existentes).
const MAINT_AREAS = ['Cocina', 'Cabina', 'Oficina', 'Pasillos', 'Salas', 'Baños', 'Cuarto de aseo', 'Depósito', 'Lobby', 'Candy'];
const MAINT_PRIORITIES = ['baja', 'media', 'alta'];
// Ronda 21: estados de una tarea de Mantenimiento. En pantalla 'asignada'
// se muestra como "En curso" (mismo valor guardado de siempre, para no
// tener que reconstruir la tabla ni tocar los registros existentes).
const MAINT_STATUSES = ['pendiente', 'asignada', 'finalizada'];

// Ronda 21: historial de cambios de estado (incluida la reversión de una
// finalizada). `q` es db o la transacción en curso.
async function recordStatusChange(q, reportId, oldStatus, newStatus, userId, note) {
  await q.run(
    'INSERT INTO maintenance_status_history (maintenance_report_id, old_status, new_status, changed_by, note) VALUES (?, ?, ?, ?, ?)',
    [reportId, oldStatus || null, newStatus, userId || null, note || null]
  );
}

// Ronda 21, punto 1.2: "archivadas" = finalizadas (archivado lógico, sin
// borrar nada). ?estado=activas | archivadas; sin el parámetro se devuelve
// todo, como antes (para no romper a ningún otro consumidor de la API).
function estadoClause(estado) {
  if (estado === 'activas') return "m.status != 'finalizada'";
  if (estado === 'archivadas') return "m.status = 'finalizada'";
  return null;
}

// Ronda 5: límites para las fotos de mantenimiento (inicial y de
// finalización). MAX_PHOTO_BYTES es por imagen YA comprimida en el
// cliente (ver compressImage en public/js/api.js) — una foto de cámara sin
// comprimir puede pesar varios MB, así que este tope se valida en serio
// en el backend (nunca solo mirando si el frontend "la achicó").
const MAX_PHOTO_BYTES = 2_800_000;
const MAX_PHOTOS_PER_REQUEST = 8;

// Acepta tanto el campo viejo "photo_data_url" (una sola foto, para no
// romper a ningún cliente/integración vieja) como el nuevo "photos"
// (array, sección 2-3: selección múltiple y/o cámara).
function photosFromBody(body) {
  if (Array.isArray(body.photos) && body.photos.length) return body.photos;
  if (body.photo_data_url) return [body.photo_data_url];
  return [];
}

// Devuelve un mensaje de error si las fotos no son válidas, o null si está
// todo bien. Se usa tanto al crear como al agregar fotos después y al
// finalizar — la validación real es SIEMPRE esta, nunca solo que el
// frontend haya mostrado el campo como obligatorio.
function validatePhotos(photos, { required = true, label = 'La foto' } = {}) {
  if (!Array.isArray(photos) || photos.length === 0) {
    return required ? `${label} es obligatoria` : null;
  }
  if (photos.length > MAX_PHOTOS_PER_REQUEST) return `Máximo ${MAX_PHOTOS_PER_REQUEST} fotos por vez`;
  for (const p of photos) {
    // Ronda 15, punto 5: valida tipo real (jpeg/png/webp por contenido, no
    // solo por el prefijo que diga el cliente) y tamaño máximo en un solo
    // lugar (src/image-validate.js), reusado por toda la app.
    const err = validateImageDataUrl(p, { maxBytes: MAX_PHOTO_BYTES });
    if (err) return err;
  }
  return null;
}

async function insertImages(reportId, photos, kind, uploadedBy) {
  for (const p of photos) {
    await db.run(
      'INSERT INTO maintenance_report_images (maintenance_report_id, data_url, kind, uploaded_by) VALUES (?, ?, ?, ?)',
      [reportId, p, kind, uploadedBy]
    );
  }
}

// Sección 4: bloqueo REAL de tareas duplicadas por doble click. El
// frontend genera un "request_token" nuevo cada vez que abre el
// formulario y lo manda en el POST. Como maintenance_reports tiene un
// índice UNIQUE sobre request_token (ver schema.js), si dos clicks mandan
// el mismo token, como mucho uno de los dos inserts tiene éxito — el otro
// cae en el catch de abajo (isUniqueViolation) y en vez de fallar o crear
// una segunda fila, se devuelve la fila que YA se creó. Esto funciona
// incluso si las dos requests llegan casi al mismo tiempo (no depende de
// que el frontend llegue a deshabilitar el botón a tiempo).
function isUniqueViolation(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23505' || /UNIQUE constraint failed/i.test(msg) || /duplicate key value/i.test(msg)));
}

async function findByRequestToken(request_token) {
  if (!request_token) return null;
  return db.get('SELECT * FROM maintenance_reports WHERE request_token = ?', [request_token]);
}

// Chequeo de rendimiento: el listado traía "m.*", que incluye las fotos en
// base64 (photo_data_url y completion_photo_data_url): con 300 observaciones
// eran más de 50 MB por cada apertura de la pantalla. El listado ahora pide
// todas las columnas MENOS esas dos, y en "photo_data_url" devuelve la
// dirección de la foto de portada (GET /api/maintenance/:id/photo), que el
// navegador pide aparte, solo para las filas visibles, y guarda en caché.
// El detalle (GET /api/maintenance/:id) sigue trayendo las fotos completas.
// Si se agrega una columna a maintenance_reports y hace falta en el listado,
// hay que sumarla acá.
const MAINT_LIST_COLUMNS = [
  'id', 'sucursal_id', 'area', 'description', 'urgent', 'dangerous', 'visible_to_client', 'blocks_operation', 'priority',
  'created_by', 'created_at', 'is_read', 'read_at', 'read_by', 'materials', 'scheduled_date', 'due_date', 'manager_notes',
  'assigned_to', 'assigned_at', 'status', 'staff_notes', 'completed_at', 'request_token', 'self_reported',
];
const MAINT_LIST_SELECT = `${MAINT_LIST_COLUMNS.map((c) => `m.${c}`).join(', ')}, CASE WHEN m.photo_data_url IS NULL OR m.photo_data_url = '' THEN 0 ELSE 1 END AS has_photo`;
function withPhotoUrl(rows) {
  for (const r of rows) {
    r.photo_data_url = Number(r.has_photo) ? `/api/maintenance/${r.id}/photo` : null;
    delete r.has_photo;
  }
  return rows;
}

async function loadReportDetail(id) {
  const report = await db.get(
    `SELECT m.*, s.name AS sucursal_name, cb.name AS created_by_name, ab.name AS assigned_to_name
     FROM maintenance_reports m
     LEFT JOIN sucursales s ON s.id = m.sucursal_id
     LEFT JOIN users cb ON cb.id = m.created_by
     LEFT JOIN users ab ON ab.id = m.assigned_to
     WHERE m.id = ?`,
    [id]
  );
  if (!report) return null;
  const images = await db.all(
    'SELECT id, data_url, kind, created_at FROM maintenance_report_images WHERE maintenance_report_id = ? ORDER BY id ASC',
    [id]
  );
  report.images = images.filter((i) => i.kind === 'inicial');
  report.completion_images = images.filter((i) => i.kind === 'finalizacion');
  // Ronda 23, punto 1.2: correcciones de datos (más nuevas primero).
  const edits = await db.all(
    `SELECT e.id, e.changes, e.created_at, u.name AS changed_by_name
     FROM maintenance_report_edits e LEFT JOIN users u ON u.id = e.changed_by
     WHERE e.maintenance_report_id = ? ORDER BY e.id DESC`,
    [id]
  );
  report.edit_history = edits.map((e) => {
    let changes = [];
    try { changes = JSON.parse(e.changes) || []; } catch { changes = []; }
    return { ...e, changes };
  });
  report.status_history = await db.all(
    `SELECT h.id, h.old_status, h.new_status, h.note, h.created_at, u.name AS changed_by_name
     FROM maintenance_status_history h LEFT JOIN users u ON u.id = h.changed_by
     WHERE h.maintenance_report_id = ? ORDER BY h.id DESC`,
    [id]
  );
  return report;
}

// Sección 30: lista de "Área" para la EVALUACIÓN de Mantenimiento — un
// concepto distinto de MAINT_AREAS de arriba (que describe el lugar físico
// donde ocurrió el problema). Esta es la especialidad/rubro del trabajo
// realizado, para el formulario de evaluación del Staff.
const MAINT_EVAL_AREAS = ['MTM General', 'Electricidad', 'Plomería', 'Durlock y/o Pintura', 'Otros', 'Máquinas/Candy', 'Otra'];
const MAINT_EVAL_CRITERIA = ['diagnostico', 'calidad', 'orden', 'limpieza', 'materiales', 'seguridad', 'tiempo', 'resultado', 'documentacion'];

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// Admin General / Gerente de Mantenimiento: acceso total. Gerente de
// Operaciones / Supervisor: ve las observaciones de las sucursales que
// tiene asignadas (mismo criterio que ya se usa para tareas). El Área de
// mantenimiento es una lista fija que describe el lugar físico, no la Área
// de la empresa, así que no se usa para restringir acceso. Staff de
// Mantenimiento: solo lo suyo, y solo una vez asignado. Staff de
// Operaciones: sin acceso al módulo de Mantenimiento.
async function canAccessReport(user, report) {
  if (roles.MAINT_UNRESTRICTED_VIEW_ROLES.includes(user.role)) return true;
  if (roles.MAINT_SCOPED_VIEW_ROLES.includes(user.role)) {
    const allowed = await userSucursalIds(user.id);
    return allowed.includes(Number(report.sucursal_id));
  }
  if (user.role === 'staff_mantenimiento') return report.assigned_to === user.id;
  return false;
}

function register(router) {
  router.get('/api/maintenance/areas', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json(MAINT_AREAS);
  });

  // Listado. Admin/Gerente de Mantenimiento: todo. Gerente de
  // Operaciones/Supervisor: de sus sucursales. Staff de Mantenimiento: SOLO
  // lo que ya le fue asignado (nunca ve observaciones sin asignar ni de
  // otros). Staff de Operaciones: sin acceso al módulo de Mantenimiento.
  router.get('/api/maintenance', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;

    const estadoSql = estadoClause(req.query.estado);
    if (user.role === 'staff_mantenimiento') {
      const reports = await db.all(
        `SELECT ${MAINT_LIST_SELECT}, s.name AS sucursal_name FROM maintenance_reports m
         LEFT JOIN sucursales s ON s.id = m.sucursal_id
         WHERE m.assigned_to = ?${estadoSql ? ` AND ${estadoSql}` : ''} ORDER BY m.created_at DESC, m.id DESC`,
        [user.id]
      );
      res.json(withPhotoUrl(reports));
      return;
    }
    if (roles.isOpsStaff(user.role)) { res.json([]); return; }

    const clauses = [];
    const params = [];
    if (estadoSql) clauses.push(estadoSql);
    // Ronda 22, punto 4.1: filtro opcional por la sucursal elegida en el
    // paso inicial. Se suma al alcance del rol (nunca lo amplía).
    const sucursalFilter = Number(req.query.sucursal_id);
    if (sucursalFilter > 0) { clauses.push('m.sucursal_id = ?'); params.push(sucursalFilter); }
    if (roles.MAINT_SCOPED_VIEW_ROLES.includes(user.role)) {
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { res.json([]); return; }
      clauses.push(`m.sucursal_id IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const reports = await db.all(
      `SELECT ${MAINT_LIST_SELECT}, s.name AS sucursal_name, cb.name AS created_by_name, ab.name AS assigned_to_name
       FROM maintenance_reports m
       LEFT JOIN sucursales s ON s.id = m.sucursal_id
       LEFT JOIN users cb ON cb.id = m.created_by
       LEFT JOIN users ab ON ab.id = m.assigned_to
       ${where}
       ORDER BY m.created_at DESC, m.id DESC`,
      params
    );
    res.json(withPhotoUrl(reports));
  });

  // Foto de portada de una observación, como imagen (no JSON), para las
  // miniaturas del listado. Mismo permiso que el detalle. "private" + ETag:
  // el navegador la guarda y no la vuelve a bajar en cada apertura.
  router.get('/api/maintenance/:id/photo', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const row = await db.get('SELECT id, sucursal_id, assigned_to, photo_data_url FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!row) { res.json({ error: 'No encontrada' }, 404); return; }
    if (!(await canAccessReport(user, row))) { res.json({ error: 'No tenés acceso a esta observación' }, 403); return; }
    const m = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is.exec(row.photo_data_url || '');
    if (!m) { res.json({ error: 'Esta observación no tiene foto' }, 404); return; }
    const etag = `"m${row.id}-${m[2].length}-${m[2].slice(-16).replace(/[^A-Za-z0-9]/g, '')}"`;
    const headers = { 'Cache-Control': 'private, max-age=3600', ETag: etag };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
    const buf = Buffer.from(m[2], 'base64');
    res.writeHead(200, { ...headers, 'Content-Type': m[1].toLowerCase(), 'Content-Length': buf.length });
    res.end(buf);
  });

  // IMPORTANTE: esta ruta de path fijo tiene que registrarse ANTES que
  // '/api/maintenance/:id' de abajo — el router hace match en el orden de
  // registro, así que si quedara después, '/api/maintenance/eval-areas'
  // matchearía primero contra ':id' (con id="eval-areas") y devolvería 404
  // "No encontrada" en vez de la lista de áreas de evaluación (bug real
  // encontrado al probar la sección 29-33 end-to-end).
  router.get('/api/maintenance/eval-areas', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json(MAINT_EVAL_AREAS);
  });

  router.get('/api/maintenance/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    // Bug real encontrado al probar la sección 29 end-to-end: a diferencia
    // del listado (GET /api/maintenance), este detalle hacía un SELECT *
    // sin JOIN, así que el drawer siempre mostraba en blanco la sucursal y
    // el nombre del Staff asignado (¡ambos ya usados en el HTML del drawer
    // desde antes de esta ronda!). Se corrigió agregando el mismo JOIN que
    // ya usa el listado. Ronda 5: además trae la galería completa de fotos
    // (inicial y de finalización) desde maintenance_report_images.
    const report = await loadReportDetail(req.params.id);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    if (!(await canAccessReport(user, report))) { res.json({ error: 'No tenés acceso a esta observación' }, 403); return; }

    // Regla clave: pasa a "Leída" únicamente cuando Gerente de Mantenimiento
    // abre el detalle (no por aparecer en la tabla, ni si la abre cualquier
    // otro rol). Ronda 22, punto 4.5: antes también la marcaban Admin
    // General y Directora; ahora es exclusivo de Gerente de Mantenimiento.
    if (roles.MAINT_READ_STATE_ROLES.includes(user.role) && !report.is_read) {
      const now = new Date().toISOString();
      await db.run('UPDATE maintenance_reports SET is_read = 1, read_at = ?, read_by = ? WHERE id = ?', [now, user.id, report.id]);
      report.is_read = 1;
      report.read_at = now;
      report.read_by = user.id;
    }
    res.json(report);
  });

  // Carga de observación: Admin, Gerente de Mantenimiento, Gerente de
  // Operaciones o Supervisor. Foto obligatoria. Quien la carga NO puede
  // asignarla (eso es exclusivo de Gerente de Mantenimiento/Admin, vía PATCH).
  router.post('/api/maintenance', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_CREATE_ROLES);
    if (!user) return;
    const {
      sucursal_id, area, description, urgent, dangerous, visible_to_client, blocks_operation,
      priority, request_token,
    } = req.body || {};
    const photos = photosFromBody(req.body || {});

    if (!sucursal_id) { res.json({ error: 'La sucursal es obligatoria' }, 400); return; }
    if (roles.MAINT_SCOPED_VIEW_ROLES.includes(user.role) && !(await userSucursalIds(user.id)).includes(Number(sucursal_id))) {
      res.json({ error: 'No podés cargar observaciones fuera de tu sucursal' }, 403); return;
    }
    if (!area || !MAINT_AREAS.includes(area)) { res.json({ error: 'Área inválida' }, 400); return; }
    if (!description || !description.trim()) { res.json({ error: 'La descripción es obligatoria' }, 400); return; }
    if (!priority || !MAINT_PRIORITIES.includes(priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
    // Ronda 23, punto 1.1: foto opcional solo para Gerente de Mantenimiento
    // y Administrador General (si mandan fotos, se validan igual).
    const photoRequired = !roles.MAINT_PHOTO_OPTIONAL_ROLES.includes(user.role);
    const photoError = validatePhotos(photos, { label: 'La foto', required: photoRequired });
    if (photoError) { res.json({ error: photoError }, 400); return; }
    // Si existe la sucursal (antes no se verificaba que existiera).
    if (!(await db.get('SELECT 1 FROM sucursales WHERE id = ? AND is_system = 0', [sucursal_id]))) {
      res.json({ error: 'Sucursal inválida' }, 400); return;
    }

    // Sección 4: si este request_token ya generó una tarea (doble click,
    // reintento de red, etc.), devolvemos la que ya existe en vez de crear
    // una segunda. Esto cubre el caso en que el primer click ya terminó de
    // guardar antes de que llegue el segundo.
    if (request_token) {
      const existing = await findByRequestToken(request_token);
      if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
    }

    let result;
    try {
      result = await db.run(
        `INSERT INTO maintenance_reports
           (sucursal_id, area, description, urgent, dangerous, visible_to_client, blocks_operation, priority, photo_data_url, created_by, request_token)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          // Sin foto: cadena vacía (la columna es NOT NULL desde su creación;
          // en pantalla "" se muestra como "sin foto").
          sucursal_id, area, description.trim(), urgent ? 1 : 0, dangerous ? 1 : 0,
          visible_to_client ? 1 : 0, blocks_operation ? 1 : 0, priority, photos[0] || '', user.id, request_token || null,
        ]
      );
    } catch (e) {
      // Sección 4 (caso real de carrera): las dos requests del doble click
      // llegaron casi juntas y las dos pasaron la verificación de arriba
      // antes de que la primera terminara de insertar. El índice UNIQUE de
      // request_token hace que la segunda inserción falle acá — en vez de
      // propagar el error, se devuelve la fila que la primera sí creó.
      if (request_token && isUniqueViolation(e)) {
        const existing = await findByRequestToken(request_token);
        if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
      }
      throw e;
    }
    await insertImages(result.lastInsertRowid, photos, 'inicial', user.id);
    // Ronda 23, punto 1.3: si la carga el propio Gerente de Mantenimiento
    // (quien tiene a cargo leerlas), nace LEÍDA. Para cualquier otro rol se
    // mantiene el comportamiento de siempre (nace "No leída").
    if (roles.MAINT_READ_STATE_ROLES.includes(user.role)) {
      await db.run('UPDATE maintenance_reports SET is_read = 1, read_at = ?, read_by = ? WHERE id = ?',
        [new Date().toISOString(), user.id, result.lastInsertRowid]);
    }
    res.json({ id: result.lastInsertRowid });
  });

  // Ronda 23, punto 1.2: corregir los DATOS de una observación ya cargada
  // (sucursal, área, descripción, marcas y prioridad) sin borrarla ni
  // recrearla: es la misma fila, así que fotos, asignación, estado,
  // historial de estados y evaluaciones quedan vinculados tal cual. Cada
  // corrección queda registrada (quién, cuándo, qué cambió: valor anterior
  // y nuevo) en maintenance_report_edits. Exclusivo de Gerente de
  // Mantenimiento y Administrador General.
  const EDIT_FIELD_LABEL = {
    sucursal_id: 'Sucursal', area: 'Área', description: 'Descripción', urgent: 'Urgente', dangerous: 'Peligroso',
    visible_to_client: 'A la vista del cliente', blocks_operation: 'Impide operar', priority: 'Prioridad',
  };
  router.patch('/api/maintenance/:id/datos', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_EDIT_DATA_ROLES);
    if (!user) return;
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    const body = req.body || {};
    const next = {};
    if (body.sucursal_id !== undefined) {
      const suc = await db.get('SELECT id FROM sucursales WHERE id = ? AND is_system = 0', [Number(body.sucursal_id)]);
      if (!suc) { res.json({ error: 'Sucursal inválida' }, 400); return; }
      next.sucursal_id = Number(suc.id);
    }
    if (body.area !== undefined) {
      if (!MAINT_AREAS.includes(body.area)) { res.json({ error: 'Área inválida' }, 400); return; }
      next.area = body.area;
    }
    if (body.description !== undefined) {
      const d = String(body.description || '').trim();
      if (!d) { res.json({ error: 'La descripción es obligatoria' }, 400); return; }
      next.description = d;
    }
    if (body.priority !== undefined) {
      if (!MAINT_PRIORITIES.includes(body.priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
      next.priority = body.priority;
    }
    for (const f of ['urgent', 'dangerous', 'visible_to_client', 'blocks_operation']) {
      if (body[f] !== undefined) next[f] = body[f] ? 1 : 0;
    }
    const changes = Object.keys(next)
      .filter((k) => String(report[k] ?? '') !== String(next[k] ?? ''))
      .map((k) => ({ field: k, from: report[k], to: next[k] }));
    if (changes.length === 0) { res.json({ ok: true, unchanged: true }); return; }

    // Para el registro, los ids de sucursal se guardan también con su nombre.
    const sucName = async (id) => (id ? ((await db.get('SELECT name FROM sucursales WHERE id = ?', [id])) || {}).name || `#${id}` : '—');
    const fmt = async (field, v) => {
      if (field === 'sucursal_id') return sucName(v);
      if (['urgent', 'dangerous', 'visible_to_client', 'blocks_operation'].includes(field)) return Number(v) ? 'Sí' : 'No';
      return v === null || v === undefined ? '—' : String(v);
    };
    const detail = [];
    for (const c of changes) detail.push({ field: c.field, label: EDIT_FIELD_LABEL[c.field], from: await fmt(c.field, c.from), to: await fmt(c.field, c.to) });

    await db.transaction(async (tx) => {
      await tx.run(
        `UPDATE maintenance_reports SET ${changes.map((c) => `${c.field} = ?`).join(', ')} WHERE id = ?`,
        [...changes.map((c) => c.to), report.id]
      );
      await tx.run(
        'INSERT INTO maintenance_report_edits (maintenance_report_id, changed_by, changes) VALUES (?, ?, ?)',
        [report.id, user.id, JSON.stringify(detail)]
      );
    });
    res.json({ ok: true, changes: detail });
  });

  // Sección 3: agregar más fotos a una tarea ya creada (no solo al
  // momento de cargarla). Mismos roles que pueden cargar observaciones.
  router.post('/api/maintenance/:id/photos', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_CREATE_ROLES);
    if (!user) return;
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    if (roles.MAINT_SCOPED_VIEW_ROLES.includes(user.role) && !(await userSucursalIds(user.id)).includes(Number(report.sucursal_id))) {
      res.json({ error: 'No tenés acceso a esta observación' }, 403); return;
    }
    const photos = photosFromBody(req.body || {});
    const photoError = validatePhotos(photos, { label: 'La foto' });
    if (photoError) { res.json({ error: photoError }, 400); return; }
    await insertImages(report.id, photos, 'inicial', user.id);
    res.json({ ok: true });
  });

  // Gestión (solo Admin General / Gerente de Mantenimiento): materiales,
  // fechas, observaciones y asignación a Staff de Mantenimiento. Recién al
  // asignar, la tarea aparece para ese Staff.
  // Ronda 22, punto 4.5: cambio MANUAL del estado de lectura (marcar como
  // leída / no leída). Exclusivo de Gerente de Mantenimiento, validado acá:
  // cualquier otro rol recibe 403 aunque llame a la API directamente.
  router.patch('/api/maintenance/:id/read', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_READ_STATE_ROLES);
    if (!user) return;
    const report = await db.get('SELECT id, is_read FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    const body = req.body || {};
    if (typeof body.is_read !== 'boolean') { res.json({ error: 'Indicá is_read (true/false)' }, 400); return; }
    if (body.is_read) {
      await db.run('UPDATE maintenance_reports SET is_read = 1, read_at = ?, read_by = ? WHERE id = ?', [new Date().toISOString(), user.id, report.id]);
    } else {
      await db.run('UPDATE maintenance_reports SET is_read = 0, read_at = NULL, read_by = NULL WHERE id = ?', [report.id]);
    }
    res.json({ ok: true, is_read: body.is_read });
  });

  router.patch('/api/maintenance/:id', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_MANAGE_ROLES);
    if (!user) return;
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }

    const { materials, scheduled_date, due_date, manager_notes, assigned_to } = req.body || {};
    const fields = [];
    const params = [];
    if (materials !== undefined) { fields.push('materials = ?'); params.push(materials || null); }
    if (scheduled_date !== undefined) { fields.push('scheduled_date = ?'); params.push(scheduled_date || null); }
    if (due_date !== undefined) { fields.push('due_date = ?'); params.push(due_date || null); }
    if (manager_notes !== undefined) { fields.push('manager_notes = ?'); params.push(manager_notes || null); }
    // Ronda 21, punto 1.1: el estado de una tarea FINALIZADA solo se cambia
    // por PATCH /api/maintenance/:id/status (que además limpia la evidencia
    // de finalización de forma coherente). Antes, reasignar una tarea ya
    // finalizada la volvía a "asignada" acá mismo, dejando la foto de
    // finalización y completed_at colgando en una tarea "activa".
    const isFinished = report.status === 'finalizada';
    const assignmentChanged = assigned_to !== undefined
      && Number(assigned_to || 0) !== Number(report.assigned_to || 0);
    if (assigned_to !== undefined && assignmentChanged) {
      if (assigned_to) {
        const staffUser = await db.get('SELECT * FROM users WHERE id = ? AND role = ? AND active = 1', [assigned_to, 'staff_mantenimiento']);
        if (!staffUser) { res.json({ error: 'Elegí un integrante del Staff de Mantenimiento válido' }, 400); return; }
        fields.push('assigned_to = ?'); params.push(assigned_to);
        fields.push('assigned_at = ?'); params.push(new Date().toISOString());
        if (!isFinished) fields.push(`status = 'asignada'`);
      } else {
        fields.push('assigned_to = NULL');
        fields.push('assigned_at = NULL');
        if (!isFinished) fields.push(`status = 'pendiente'`);
      }
    }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(report.id);
    await db.run(`UPDATE maintenance_reports SET ${fields.join(', ')} WHERE id = ?`, params);
    if (assignmentChanged && !isFinished) {
      const newStatus = assigned_to ? 'asignada' : 'pendiente';
      if (newStatus !== report.status) {
        await recordStatusChange(db, report.id, report.status, newStatus, user.id, assigned_to ? 'Asignada a Staff' : 'Sin asignar');
      }
    }
    res.json({ ok: true });
  });

  // Ronda 21, punto 1.1 / 1.2: cambio de estado manual por Gerencia de
  // Mantenimiento / Administración (MAINT_STATUS_CHANGE_ROLES), SIN foto
  // obligatoria — la exigencia de foto del Staff de Mantenimiento no cambia
  // (sigue en POST /:id/complete).
  //
  // Reversión (Finalizada -> Pendiente / En curso): la tarea vuelve a la
  // tabla de activas y se invalida SOLO su evidencia de finalización —
  // las filas de maintenance_report_images con kind = 'finalizacion' y la
  // "foto de portada" completion_photo_data_url — en la misma transacción,
  // para que nunca quede una referencia a una foto que ya no existe. Las
  // fotos iniciales, observaciones, fechas, asignación, evaluaciones y el
  // resto del historial se conservan. Una futura finalización por Staff
  // vuelve a exigir (y guardar) su propia foto, como siempre.
  router.patch('/api/maintenance/:id/status', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_STATUS_CHANGE_ROLES);
    if (!user) return;
    const { status, note } = req.body || {};
    if (!MAINT_STATUSES.includes(status)) { res.json({ error: 'Estado inválido' }, 400); return; }
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    if (report.status === status) { res.json({ ok: true, unchanged: true }); return; }

    const now = new Date().toISOString();
    const reverting = report.status === 'finalizada';
    let removedEvidence = 0;
    await db.transaction(async (tx) => {
      if (status === 'finalizada') {
        await tx.run(`UPDATE maintenance_reports SET status = 'finalizada', completed_at = ? WHERE id = ?`, [now, report.id]);
      } else if (reverting) {
        const countRow = await tx.get(
          `SELECT COUNT(*) AS c FROM maintenance_report_images WHERE maintenance_report_id = ? AND kind = 'finalizacion'`,
          [report.id]
        );
        removedEvidence = Number(countRow.c) || 0;
        await tx.run(`DELETE FROM maintenance_report_images WHERE maintenance_report_id = ? AND kind = 'finalizacion'`, [report.id]);
        await tx.run(
          'UPDATE maintenance_reports SET status = ?, completed_at = NULL, completion_photo_data_url = NULL WHERE id = ?',
          [status, report.id]
        );
      } else {
        await tx.run('UPDATE maintenance_reports SET status = ? WHERE id = ?', [status, report.id]);
      }
      const autoNote = reverting
        ? `Finalización revertida${removedEvidence ? ` (se quitaron ${removedEvidence} foto(s) de evidencia de finalización)` : ''}`
        : null;
      const fullNote = [autoNote, (note || '').trim() || null].filter(Boolean).join(' · ') || null;
      await recordStatusChange(tx, report.id, report.status, status, user.id, fullNote);
    });
    res.json({ ok: true, reverted: reverting, removed_evidence: removedEvidence });
  });

  // Staff de Mantenimiento: marcar como finalizada (con observación final
  // opcional). Solo el Staff asignado puede hacerlo. Ronda 5, sección 9:
  // la foto de finalización pasa a ser OBLIGATORIA — validada acá, no solo
  // mostrada como obligatoria en el frontend, así que no hay forma de
  // completar una tarea sin fotografía ni siquiera llamando a la API
  // directamente.
  router.post('/api/maintenance/:id/complete', async (req, res) => {
    const user = requireRole(req, res, ['staff_mantenimiento']);
    if (!user) return;
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    if (report.assigned_to !== user.id) { res.json({ error: 'No tenés esta tarea asignada' }, 403); return; }
    const { staff_notes } = req.body || {};
    const photos = photosFromBody(req.body || {});
    const photoError = validatePhotos(photos, { label: 'La foto de finalización' });
    if (photoError) { res.json({ error: photoError }, 400); return; }
    await db.run(
      `UPDATE maintenance_reports SET status = 'finalizada', completed_at = ?, staff_notes = ?, completion_photo_data_url = ? WHERE id = ?`,
      [new Date().toISOString(), (staff_notes || '').trim() || null, photos[0], report.id]
    );
    await insertImages(report.id, photos, 'finalizacion', user.id);
    if (report.status !== 'finalizada') {
      await recordStatusChange(db, report.id, report.status, 'finalizada', user.id, 'Finalizada por Staff con foto de evidencia');
    }
    res.json({ ok: true });
  });

  // Sección 1: eliminar una tarea de mantenimiento, de verdad. Solo Admin
  // General y Gerente de Mantenimiento (MAINT_MANAGE_ROLES, exactamente lo
  // pedido) — ningún otro rol tiene esta ruta disponible ni aunque llame a
  // la API directo. Las evaluaciones (maintenance_evaluations) y las
  // fotos (maintenance_report_images) tienen FK "ON DELETE CASCADE" hacia
  // esta tabla (ver schema.js), así que un solo DELETE se lleva también
  // todo lo relacionado, sin dejar registros huérfanos.
  router.delete('/api/maintenance/:id', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_MANAGE_ROLES);
    if (!user) return;
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    await db.run('DELETE FROM maintenance_reports WHERE id = ?', [report.id]);
    res.json({ ok: true });
  });

  // Sección 13: Staff de Mantenimiento registra un trabajo que YA hizo y
  // que no estaba cargado en el sistema ("Agregar tarea realizada"). A
  // propósito usa un endpoint PROPIO en vez de reusar POST /api/maintenance
  // (que no está permitido para este rol) + PATCH de asignación (tampoco
  // permitido): así es IMPOSIBLE que este endpoint termine creando una
  // tarea para otra persona, sin importar qué mande el body —
  // created_by/assigned_to quedan siempre en el propio usuario, y el
  // estado queda directamente en "finalizada" (documenta algo que ya se
  // hizo, no algo pendiente de asignar). La foto es obligatoria, igual que
  // al finalizar una tarea asignada por otro.
  router.post('/api/maintenance/self-report', async (req, res) => {
    const user = requireRole(req, res, ['staff_mantenimiento']);
    if (!user) return;
    const { sucursal_id, area, description, request_token } = req.body || {};
    const photos = photosFromBody(req.body || {});

    if (!sucursal_id) { res.json({ error: 'La sucursal es obligatoria' }, 400); return; }
    if (!area || !MAINT_AREAS.includes(area)) { res.json({ error: 'Área inválida' }, 400); return; }
    if (!description || !description.trim()) { res.json({ error: 'La descripción es obligatoria' }, 400); return; }
    const photoError = validatePhotos(photos, { label: 'La foto del trabajo realizado' });
    if (photoError) { res.json({ error: photoError }, 400); return; }

    if (request_token) {
      const existing = await findByRequestToken(request_token);
      if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
    }

    const now = new Date().toISOString();
    let result;
    try {
      result = await db.run(
        `INSERT INTO maintenance_reports
           (sucursal_id, area, description, priority, photo_data_url, created_by, request_token,
            assigned_to, assigned_at, status, completed_at, completion_photo_data_url, self_reported)
         VALUES (?, ?, ?, 'media', ?, ?, ?, ?, ?, 'finalizada', ?, ?, 1)`,
        [sucursal_id, area, description.trim(), photos[0], user.id, request_token || null, user.id, now, now, photos[0]]
      );
    } catch (e) {
      if (request_token && isUniqueViolation(e)) {
        const existing = await findByRequestToken(request_token);
        if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
      }
      throw e;
    }
    await insertImages(result.lastInsertRowid, photos, 'inicial', user.id);
    await insertImages(result.lastInsertRowid, photos, 'finalizacion', user.id);
    res.json({ id: result.lastInsertRowid });
  });

  // ---------------------------------------------------------------------
  // Evaluación de Staff de Mantenimiento (ronda 4, secciones 29-33): una vez
  // que una tarea está "finalizada", Admin/Gerente de Mantenimiento puede
  // evaluar al Staff que la hizo con 9 criterios de 1 a 10 + área +
  // observación. Se relaciona con la tarea (maintenance_report_id) para
  // poder rastrearla, con el Staff evaluado, quien evalúa y la fecha.
  // (La ruta GET /api/maintenance/eval-areas está registrada más arriba,
  // antes de '/api/maintenance/:id', para que no quede shadowed por ella.)
  // ---------------------------------------------------------------------
  router.get('/api/maintenance-evaluations', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_MANAGE_ROLES);
    if (!user) return;
    const rows = await db.all(
      `SELECT me.*, s.name AS sucursal_name, m.description AS task_description, m.completed_at AS task_completed_at,
              us.name AS staff_name, ub.name AS evaluated_by_name
       FROM maintenance_evaluations me
       LEFT JOIN maintenance_reports m ON m.id = me.maintenance_report_id
       LEFT JOIN sucursales s ON s.id = m.sucursal_id
       LEFT JOIN users us ON us.id = me.staff_id
       LEFT JOIN users ub ON ub.id = me.evaluated_by
       ORDER BY me.id DESC`
    );
    for (const r of rows) {
      r.total = MAINT_EVAL_CRITERIA.reduce((sum, key) => sum + Number(r[key] || 0), 0);
    }
    res.json(rows);
  });

  router.post('/api/maintenance-evaluations', async (req, res) => {
    const user = requireRole(req, res, roles.MAINT_MANAGE_ROLES);
    if (!user) return;
    const { maintenance_report_id, area, notes, ...scores } = req.body || {};
    if (!maintenance_report_id) { res.json({ error: 'Falta la tarea de mantenimiento' }, 400); return; }
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [maintenance_report_id]);
    if (!report) { res.json({ error: 'Tarea de mantenimiento no encontrada' }, 404); return; }
    // Sección 29: el botón "Evaluar Staff" solo debe aparecer cuando la
    // tarea está finalizada — se vuelve a validar acá, para no depender
    // solo de que el frontend lo oculte.
    if (report.status !== 'finalizada') { res.json({ error: 'Solo se puede evaluar una tarea ya finalizada' }, 400); return; }
    if (!report.assigned_to) { res.json({ error: 'Esta tarea no tiene Staff asignado' }, 400); return; }
    if (!area || !MAINT_EVAL_AREAS.includes(area)) { res.json({ error: 'Área de evaluación inválida' }, 400); return; }

    // Sección 31: cada criterio SOLO acepta de 1 a 10, validado también acá
    // (nunca solo en el HTML/JS) — rechaza 0, negativos, >10 o inválidos.
    const values = {};
    for (const key of MAINT_EVAL_CRITERIA) {
      const n = Number(scores[key]);
      if (!Number.isFinite(n) || n < 1 || n > 10) {
        res.json({ error: `El criterio "${key}" debe ser un número entre 1 y 10` }, 400); return;
      }
      values[key] = n;
    }

    const result = await db.run(
      `INSERT INTO maintenance_evaluations
         (maintenance_report_id, staff_id, evaluated_by, area, diagnostico, calidad, orden, limpieza, materiales, seguridad, tiempo, resultado, documentacion, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        maintenance_report_id, report.assigned_to, user.id, area,
        values.diagnostico, values.calidad, values.orden, values.limpieza, values.materiales,
        values.seguridad, values.tiempo, values.resultado, values.documentacion,
        (notes || '').trim() || null,
      ]
    );
    res.json({ id: result.lastInsertRowid });
  });
}

module.exports = { register, MAINT_LIST_COLUMNS };
