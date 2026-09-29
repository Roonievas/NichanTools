const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

// Lista fija de "dónde" ocurrió el problema (distinta de las Áreas de la
// empresa como Mantenimiento/Operaciones/Administración: acá es un lugar
// físico del cine).
const MAINT_AREAS = ['Cocina', 'Cabina', 'Oficina', 'Pasillos', 'Salas', 'Baños', 'Cuarto de aseo', 'Depósito'];
const MAINT_PRIORITIES = ['baja', 'media', 'alta'];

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

    if (user.role === 'staff_mantenimiento') {
      const reports = await db.all(
        `SELECT m.*, s.name AS sucursal_name FROM maintenance_reports m
         LEFT JOIN sucursales s ON s.id = m.sucursal_id
         WHERE m.assigned_to = ? ORDER BY m.created_at DESC, m.id DESC`,
        [user.id]
      );
      res.json(reports);
      return;
    }
    if (user.role === 'staff_operaciones') { res.json([]); return; }

    const clauses = [];
    const params = [];
    if (roles.MAINT_SCOPED_VIEW_ROLES.includes(user.role)) {
      const allowed = await userSucursalIds(user.id);
      if (allowed.length === 0) { res.json([]); return; }
      clauses.push(`m.sucursal_id IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const reports = await db.all(
      `SELECT m.*, s.name AS sucursal_name, cb.name AS created_by_name, ab.name AS assigned_to_name
       FROM maintenance_reports m
       LEFT JOIN sucursales s ON s.id = m.sucursal_id
       LEFT JOIN users cb ON cb.id = m.created_by
       LEFT JOIN users ab ON ab.id = m.assigned_to
       ${where}
       ORDER BY m.created_at DESC, m.id DESC`,
      params
    );
    res.json(reports);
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
    // desde antes de esta ronda!). Se corrige agregando el mismo JOIN que
    // ya usa el listado.
    const report = await db.get(
      `SELECT m.*, s.name AS sucursal_name, cb.name AS created_by_name, ab.name AS assigned_to_name
       FROM maintenance_reports m
       LEFT JOIN sucursales s ON s.id = m.sucursal_id
       LEFT JOIN users cb ON cb.id = m.created_by
       LEFT JOIN users ab ON ab.id = m.assigned_to
       WHERE m.id = ?`,
      [req.params.id]
    );
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    if (!(await canAccessReport(user, report))) { res.json({ error: 'No tenés acceso a esta observación' }, 403); return; }

    // Regla clave: pasa a "Leída" únicamente cuando Gerente de Mantenimiento
    // (o Admin) abre el detalle (no por aparecer en la tabla, ni si la abre
    // un Gerente de Operaciones o Supervisor).
    if (roles.MAINT_MANAGE_ROLES.includes(user.role) && !report.is_read) {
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
      priority, photo_data_url,
    } = req.body || {};

    if (!sucursal_id) { res.json({ error: 'La sucursal es obligatoria' }, 400); return; }
    if (roles.MAINT_SCOPED_VIEW_ROLES.includes(user.role) && !(await userSucursalIds(user.id)).includes(Number(sucursal_id))) {
      res.json({ error: 'No podés cargar observaciones fuera de tu sucursal' }, 403); return;
    }
    if (!area || !MAINT_AREAS.includes(area)) { res.json({ error: 'Área inválida' }, 400); return; }
    if (!description || !description.trim()) { res.json({ error: 'La descripción es obligatoria' }, 400); return; }
    if (!priority || !MAINT_PRIORITIES.includes(priority)) { res.json({ error: 'Prioridad inválida' }, 400); return; }
    if (!photo_data_url || !photo_data_url.startsWith('data:image/')) { res.json({ error: 'La foto es obligatoria' }, 400); return; }
    if (photo_data_url.length > 3_500_000) { res.json({ error: 'La imagen es muy pesada, probá con otra' }, 400); return; }

    const result = await db.run(
      `INSERT INTO maintenance_reports
         (sucursal_id, area, description, urgent, dangerous, visible_to_client, blocks_operation, priority, photo_data_url, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        sucursal_id, area, description.trim(), urgent ? 1 : 0, dangerous ? 1 : 0,
        visible_to_client ? 1 : 0, blocks_operation ? 1 : 0, priority, photo_data_url, user.id,
      ]
    );
    res.json({ id: result.lastInsertRowid });
  });

  // Gestión (solo Admin General / Gerente de Mantenimiento): materiales,
  // fechas, observaciones y asignación a Staff de Mantenimiento. Recién al
  // asignar, la tarea aparece para ese Staff.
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
    if (assigned_to !== undefined) {
      if (assigned_to) {
        const staffUser = await db.get('SELECT * FROM users WHERE id = ? AND role = ? AND active = 1', [assigned_to, 'staff_mantenimiento']);
        if (!staffUser) { res.json({ error: 'Elegí un integrante del Staff de Mantenimiento válido' }, 400); return; }
        fields.push('assigned_to = ?'); params.push(assigned_to);
        fields.push('assigned_at = ?'); params.push(new Date().toISOString());
        fields.push(`status = 'asignada'`);
      } else {
        fields.push('assigned_to = NULL');
        fields.push('assigned_at = NULL');
        fields.push(`status = 'pendiente'`);
      }
    }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    params.push(report.id);
    await db.run(`UPDATE maintenance_reports SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  // Staff de Mantenimiento: marcar como finalizada (con observación final
  // opcional). Solo el Staff asignado puede hacerlo.
  router.post('/api/maintenance/:id/complete', async (req, res) => {
    const user = requireRole(req, res, ['staff_mantenimiento']);
    if (!user) return;
    const report = await db.get('SELECT * FROM maintenance_reports WHERE id = ?', [req.params.id]);
    if (!report) { res.json({ error: 'No encontrada' }, 404); return; }
    if (report.assigned_to !== user.id) { res.json({ error: 'No tenés esta tarea asignada' }, 403); return; }
    const { staff_notes } = req.body || {};
    await db.run(
      `UPDATE maintenance_reports SET status = 'finalizada', completed_at = ?, staff_notes = ? WHERE id = ?`,
      [new Date().toISOString(), (staff_notes || '').trim() || null, report.id]
    );
    res.json({ ok: true });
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

module.exports = { register };
