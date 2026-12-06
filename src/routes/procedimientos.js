const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

// ---------------------------------------------------------------------
// Ronda 21, punto 3: Procedimientos — documentos PDF por área.
//
// Permisos (validados acá, no solo ocultando botones):
//  - Ver: cada rol ve únicamente las áreas de roles.procAreasForRole()
//    (Admin/Directora/Gerentes/Supervisor: todas; Staff de Operaciones:
//    solo OPERACIONES; Staff de Mantenimiento: solo MANTENIMIENTO).
//    Eso aplica al listado Y a la descarga del archivo: un Staff que pida
//    por URL/API el PDF de RRHH recibe 404 (no se le confirma ni que exista).
//  - Cargar, renombrar, mover de área y eliminar: roles.PROC_MANAGE_ROLES.
//
// El PDF se guarda en la base (procedure_files, base64), igual que las
// fotos del resto del sistema: el hosting gratuito no tiene disco
// persistente, así que un archivo suelto en el servidor se perdería en el
// próximo reinicio. Nunca se sirve como archivo estático: solo por
// GET /api/procedures/:id/file, que vuelve a validar sesión y área.
// ---------------------------------------------------------------------
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB por documento

function allowedAreas(user) {
  return roles.procAreasForRole(user.role);
}

function cleanTitle(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// Acepta "data:application/pdf;base64,...." o base64 pelado. Devuelve
// { base64, bytes } o { error }.
function readPdfPayload(raw) {
  if (!raw || typeof raw !== 'string') return { error: 'Elegí un archivo PDF' };
  let base64 = raw;
  const m = /^data:([^;,]+)?(;base64)?,/i.exec(raw);
  if (m) {
    if (!m[2]) return { error: 'Formato de archivo inválido' };
    base64 = raw.slice(m[0].length);
  }
  base64 = base64.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { error: 'Formato de archivo inválido' };
  const buf = Buffer.from(base64, 'base64');
  if (buf.length === 0) return { error: 'El archivo está vacío' };
  if (buf.length > MAX_PDF_BYTES) return { error: `El PDF supera el máximo de ${MAX_PDF_BYTES / (1024 * 1024)} MB` };
  // Tipo real por contenido (firma "%PDF-"), no por lo que diga el nombre.
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { error: 'El archivo no es un PDF válido' };
  return { base64: buf.toString('base64'), bytes: buf.length };
}

function safeFileName(name, fallback) {
  const base = String(name || fallback || 'procedimiento').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

function isUniqueViolation(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23505' || /UNIQUE constraint failed/i.test(msg) || /duplicate key value/i.test(msg)));
}

function register(router) {
  router.get('/api/procedures', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const areas = allowedAreas(user);
    const canManage = roles.PROC_MANAGE_ROLES.includes(user.role);
    if (areas.length === 0) { res.json({ areas: [], can_manage: false, documents: [] }); return; }
    const documents = await db.all(
      `SELECT d.id, d.title, d.area, d.file_name, d.file_size, d.created_at, d.updated_at, u.name AS uploaded_by_name
       FROM procedure_documents d LEFT JOIN users u ON u.id = d.uploaded_by
       WHERE d.area IN (${areas.map(() => '?').join(',')})
       ORDER BY d.title`,
      areas
    );
    res.json({ areas, can_manage: canManage, documents });
  });

  router.post('/api/procedures', async (req, res) => {
    const user = requireRole(req, res, roles.PROC_MANAGE_ROLES);
    if (!user) return;
    const { title, area, file_name, file_data, request_token } = req.body || {};
    const t = cleanTitle(title);
    if (!t) { res.json({ error: 'El título es obligatorio' }, 400); return; }
    if (t.length > 160) { res.json({ error: 'El título es demasiado largo (máximo 160 caracteres)' }, 400); return; }
    if (!roles.PROC_AREAS.includes(area)) { res.json({ error: 'Elegí un área válida' }, 400); return; }
    const pdf = readPdfPayload(file_data);
    if (pdf.error) { res.json({ error: pdf.error }, 400); return; }

    if (request_token) {
      const existing = await db.get('SELECT id FROM procedure_documents WHERE request_token = ?', [request_token]);
      if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
    }
    try {
      const id = await db.transaction(async (tx) => {
        const r = await tx.run(
          'INSERT INTO procedure_documents (title, area, file_name, file_size, request_token, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)',
          [t, area, safeFileName(file_name, t), pdf.bytes, request_token || null, user.id]
        );
        await tx.run('INSERT INTO procedure_files (document_id, data_base64) VALUES (?, ?)', [r.lastInsertRowid, pdf.base64]);
        return r.lastInsertRowid;
      });
      res.json({ id });
    } catch (e) {
      if (request_token && isUniqueViolation(e)) {
        const existing = await db.get('SELECT id FROM procedure_documents WHERE request_token = ?', [request_token]);
        if (existing) { res.json({ id: existing.id, idempotent: true }); return; }
      }
      throw e;
    }
  });

  // Renombrar y/o mover a otra área ("organizar por área").
  router.patch('/api/procedures/:id', async (req, res) => {
    const user = requireRole(req, res, roles.PROC_MANAGE_ROLES);
    if (!user) return;
    const doc = await db.get('SELECT * FROM procedure_documents WHERE id = ?', [req.params.id]);
    if (!doc) { res.json({ error: 'Documento no encontrado' }, 404); return; }
    const { title, area } = req.body || {};
    const fields = [];
    const params = [];
    if (title !== undefined) {
      const t = cleanTitle(title);
      if (!t) { res.json({ error: 'El título es obligatorio' }, 400); return; }
      if (t.length > 160) { res.json({ error: 'El título es demasiado largo (máximo 160 caracteres)' }, 400); return; }
      fields.push('title = ?'); params.push(t);
    }
    if (area !== undefined) {
      if (!roles.PROC_AREAS.includes(area)) { res.json({ error: 'Elegí un área válida' }, 400); return; }
      fields.push('area = ?'); params.push(area);
    }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    fields.push('updated_by = ?', 'updated_at = ?');
    params.push(user.id, new Date().toISOString(), doc.id);
    await db.run(`UPDATE procedure_documents SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/procedures/:id', async (req, res) => {
    const user = requireRole(req, res, roles.PROC_MANAGE_ROLES);
    if (!user) return;
    const doc = await db.get('SELECT id FROM procedure_documents WHERE id = ?', [req.params.id]);
    if (!doc) { res.json({ error: 'Documento no encontrado' }, 404); return; }
    // procedure_files tiene ON DELETE CASCADE; igual se borra explícito
    // (en la misma transacción) por si una base vieja no tuviera las FK
    // activas, para no dejar el PDF huérfano.
    await db.transaction(async (tx) => {
      await tx.run('DELETE FROM procedure_files WHERE document_id = ?', [doc.id]);
      await tx.run('DELETE FROM procedure_documents WHERE id = ?', [doc.id]);
    });
    res.json({ ok: true });
  });

  router.get('/api/procedures/:id/file', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const doc = await db.get('SELECT id, title, area, file_name FROM procedure_documents WHERE id = ?', [req.params.id]);
    // Mismo 404 si no existe o si no tiene permiso: no se revela que hay un
    // documento de un área a la que la persona no tiene acceso.
    if (!doc || !allowedAreas(user).includes(doc.area)) { res.json({ error: 'Documento no encontrado' }, 404); return; }
    const file = await db.get('SELECT data_base64 FROM procedure_files WHERE document_id = ?', [doc.id]);
    if (!file) { res.json({ error: 'El archivo de este documento no está disponible' }, 404); return; }
    const buf = Buffer.from(file.data_base64, 'base64');
    const name = safeFileName(doc.file_name, doc.title);
    const asciiName = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'");
    const disposition = req.query.download === '1' ? 'attachment' : 'inline';
    // El visor de PDF del navegador no necesita (y algunos no respetan bien)
    // la CSP pensada para las páginas HTML de la app.
    res.removeHeader('Content-Security-Policy');
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': buf.length,
      'Content-Disposition': `${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
    });
    res.end(buf);
  });
}

module.exports = { register, readPdfPayload };
