const db = require('../db');
const { hashPassword } = require('../auth');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

// Ronda 5, sección 15 (rendimiento): esto hacía 2 queries POR USUARIO (una
// de áreas, una de sucursales) en un loop — con N usuarios, 1 + 2N queries
// cada vez que se pedía /api/users (que se llama todo el tiempo: tableros,
// Mantenimiento, Administración). Se reemplaza por 2 queries en total
// (una de áreas, una de sucursales, con WHERE user_id IN (...)) sin
// importar cuántos usuarios haya, agrupando el resultado en JS — mismo
// resultado final, mucho menos ida y vuelta a la base.
async function attachAreas(users) {
  if (users.length === 0) return users;
  const ids = users.map((u) => u.id);
  const placeholders = ids.map(() => '?').join(',');
  const [areaRows, sucRows] = await Promise.all([
    db.all(
      `SELECT ua.user_id AS user_id, a.id AS id, a.name AS name
       FROM user_areas ua JOIN areas a ON a.id = ua.area_id
       WHERE ua.user_id IN (${placeholders})`,
      ids
    ),
    db.all(
      `SELECT us.user_id AS user_id, s.id AS id, s.name AS name
       FROM user_sucursales us JOIN sucursales s ON s.id = us.sucursal_id
       WHERE us.user_id IN (${placeholders})`,
      ids
    ),
  ]);
  const byUser = (rows) => {
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.user_id)) map.set(r.user_id, []);
      map.get(r.user_id).push({ id: r.id, name: r.name });
    }
    return map;
  };
  const areasByUser = byUser(areaRows);
  const sucByUser = byUser(sucRows);
  for (const u of users) {
    u.areas = areasByUser.get(u.id) || [];
    u.sucursales = sucByUser.get(u.id) || [];
  }
  return users;
}

function register(router) {
  // Admin/Gerente de Operaciones/Gerente de Mantenimiento: ven a todos (no
  // tienen por qué tener áreas asignadas para poder elegir a alguien).
  // Supervisor y Staff: ven la gente de sus áreas (para poder asignarles tareas).
  router.get('/api/users', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const seesAllUsers = roles.isAdmin(user.role) || roles.isOpsUnrestricted(user.role) || roles.MAINT_MANAGE_ROLES.includes(user.role);
    let users;
    if (seesAllUsers) {
      users = await db.all('SELECT id, name, username, role, active, birth_date FROM users ORDER BY name');
    } else {
      users = await db.all(
        `SELECT DISTINCT u.id, u.name, u.username, u.role, u.active, u.birth_date
         FROM users u
         JOIN user_areas ua ON ua.user_id = u.id
         WHERE u.active = 1 AND ua.area_id IN (
           SELECT area_id FROM user_areas WHERE user_id = ?
         )
         ORDER BY u.name`,
        [user.id]
      );
    }
    await attachAreas(users);
    res.json(users);
  });

  router.post('/api/users', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { name, username, password, role, area_ids = [], sucursal_ids = [], birth_date } = req.body || {};
    if (!name || !username || !password || !role) {
      res.json({ error: 'Faltan datos (nombre, usuario, contraseña, rol)' }, 400);
      return;
    }
    if (!roles.ROLES.includes(role)) {
      res.json({ error: 'Rol inválido' }, 400);
      return;
    }
    // Validación preventiva: si algún área/sucursal elegida ya no existe
    // (ej. alguien la borró justo antes, o el checkbox quedó con un valor
    // viejo), se avisa ANTES de crear nada, en vez de crear el usuario y
    // recién ahí descubrir el problema.
    if (area_ids.length > 0) {
      const rows = await db.all(`SELECT id FROM areas WHERE id IN (${area_ids.map(() => '?').join(',')})`, area_ids);
      if (rows.length !== new Set(area_ids.map(Number)).size) {
        res.json({ error: 'Alguna de las áreas elegidas ya no existe. Actualizá la página e intentá de nuevo.' }, 400); return;
      }
    }
    if (sucursal_ids.length > 0) {
      const rows = await db.all(`SELECT id FROM sucursales WHERE id IN (${sucursal_ids.map(() => '?').join(',')})`, sucursal_ids);
      if (rows.length !== new Set(sucursal_ids.map(Number)).size) {
        res.json({ error: 'Alguna de las sucursales elegidas ya no existe. Actualizá la página e intentá de nuevo.' }, 400); return;
      }
    }
    // Sección 6 (ronda 6): causa real del falso error "ya existe un usuario"
    // en una creación que en realidad SÍ se guardaba — el INSERT de users
    // (que de verdad puede chocar con el username) y los INSERT de
    // áreas/sucursales (que nunca tienen que ver con el username) estaban
    // en el MISMO try/catch, con un solo mensaje de error genérico. Si el
    // usuario se creaba bien pero un area_id/sucursal_id venía inválido o
    // obsoleto (ej. el checkbox tardó en cargar, o alguien borró esa área
    // justo antes), el segundo INSERT fallaba, el catch devolvía "ya existe
    // un usuario" (mensaje incorrecto: el username era nuevo) con status
    // 400 — y como no hay una transacción que deshaga todo, el usuario
    // QUEDABA creado en la base (sin áreas/sucursales), huérfano, mientras
    // la pantalla mostraba un error. Si Administración reintentaba con el
    // mismo usuario, ESE intento sí chocaba de verdad contra el username ya
    // existente, pareciendo "confirmar" el mensaje. Se separan ambos pasos:
    // el username duplicado se detecta en su propio try/catch (con su
    // propio mensaje, real), y si el paso de áreas/sucursales falla después
    // de haber creado el usuario, se borra ese usuario huérfano antes de
    // responder, para que la base nunca quede con una fila a medio crear.
    const hash = hashPassword(password);
    let userId;
    try {
      // La fecha de nacimiento (si se cargó) hace que el cumpleaños de la
      // persona aparezca solo en el Calendario, todos los años, sin tener
      // que crear un evento a mano (ver GET /api/calendar-events).
      const result = await db.run(
        'INSERT INTO users (name, username, password_hash, role, birth_date) VALUES (?, ?, ?, ?, ?)',
        [name.trim(), username.trim(), hash, role, birth_date || null]
      );
      userId = result.lastInsertRowid;
    } catch (e) {
      res.json({ error: 'Ya existe un usuario con ese nombre de usuario' }, 400);
      return;
    }
    try {
      for (const areaId of area_ids) {
        await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [userId, areaId]);
      }
      for (const sucursalId of sucursal_ids) {
        await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [userId, sucursalId]);
      }
    } catch (e) {
      // El usuario SÍ se llegó a crear — se borra para no dejar una fila
      // huérfana sin áreas/sucursales, y se informa el error real (nunca
      // "ya existe un usuario", que acá sería falso).
      await db.run('DELETE FROM users WHERE id = ?', [userId]);
      res.json({ error: 'No se pudo asignar alguna de las áreas o sucursales elegidas. Volvé a intentar.' }, 400);
      return;
    }
    res.json({ id: userId, name, username, role });
  });

  router.patch('/api/users/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const { name, role, active, password, area_ids, sucursal_ids, birth_date } = req.body || {};
    const id = req.params.id;
    if (role !== undefined && !roles.ROLES.includes(role)) { res.json({ error: 'Rol inválido' }, 400); return; }
    if (name !== undefined) await db.run('UPDATE users SET name = ? WHERE id = ?', [name, id]);
    if (role !== undefined) await db.run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    if (birth_date !== undefined) await db.run('UPDATE users SET birth_date = ? WHERE id = ?', [birth_date || null, id]);
    if (active !== undefined) await db.run('UPDATE users SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
    if (password) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(password), id]);
    if (area_ids !== undefined) {
      await db.run('DELETE FROM user_areas WHERE user_id = ?', [id]);
      for (const areaId of area_ids) {
        await db.run('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [id, areaId]);
      }
    }
    if (sucursal_ids !== undefined) {
      await db.run('DELETE FROM user_sucursales WHERE user_id = ?', [id]);
      for (const sucursalId of sucursal_ids) {
        await db.run('INSERT INTO user_sucursales (user_id, sucursal_id) VALUES (?, ?)', [id, sucursalId]);
      }
    }
    res.json({ ok: true });
  });

  // Ronda 10, punto 5: antes de borrar, Administración no tenía ninguna
  // forma de saber que esa persona tenía tareas activas asignadas — el
  // ON DELETE CASCADE/SET NULL de la base se las sacaba en silencio, sin
  // avisar, y esas tareas terminaban en "Sin asignar" sin que quedara
  // rastro de qué pasó (confirmado reproduciendo el borrado con datos
  // reales). Este endpoint deja que el frontend muestre esa cantidad ANTES
  // de confirmar el borrado, para que nunca vuelva a pasar en silencio.
  router.get('/api/users/:id/deletion-impact', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const id = req.params.id;
    const target = await db.get('SELECT id FROM users WHERE id = ?', [id]);
    if (!target) { res.json({ error: 'Usuario no encontrado' }, 404); return; }
    const activeAssigned = await db.get(
      `SELECT COUNT(DISTINCT t.id) AS c
       FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id
       WHERE ta.user_id = ? AND t.status != 'completada' AND t.is_personal = 0`,
      [id]
    );
    const createdTasks = await db.get(
      `SELECT COUNT(*) AS c FROM tasks WHERE created_by = ? AND status != 'completada'`,
      [id]
    );
    res.json({
      activeAssignedCount: Number(activeAssigned.c) || 0,
      activeCreatedCount: Number(createdTasks.c) || 0,
    });
  });

  // Eliminar usuario (Gerencia, con confirmación ya pedida del lado del
  // navegador). Sus tareas personales (privadas, sin sentido sin dueño) se
  // borran con él; el resto de los registros que tocó (tareas creadas,
  // comentarios, fotos, objetivos, mantenimiento) se conservan, solo se
  // les saca la referencia a este usuario, para no perder historial.
  router.delete('/api/users/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const id = req.params.id;
    if (Number(id) === user.id) { res.json({ error: 'No podés eliminar tu propio usuario' }, 400); return; }
    const target = await db.get('SELECT * FROM users WHERE id = ?', [id]);
    if (!target) { res.json({ error: 'Usuario no encontrado' }, 404); return; }

    await db.run('DELETE FROM tasks WHERE is_personal = 1 AND owner_id = ?', [id]);
    await db.run('UPDATE tasks SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE task_comments SET user_id = NULL WHERE user_id = ?', [id]);
    await db.run('UPDATE task_images SET uploaded_by = NULL WHERE uploaded_by = ?', [id]);
    await db.run('UPDATE objectives SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE evaluations SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE maintenance_reports SET created_by = NULL WHERE created_by = ?', [id]);
    await db.run('UPDATE maintenance_reports SET read_by = NULL WHERE read_by = ?', [id]);
    await db.run(`UPDATE maintenance_reports SET assigned_to = NULL, status = 'pendiente' WHERE assigned_to = ?`, [id]);

    await db.run('DELETE FROM users WHERE id = ?', [id]);
    res.json({ ok: true });
  });
}

module.exports = { register };
