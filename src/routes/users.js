const db = require('../db');
const { hashPassword, destroySessionsForUser, validatePasswordStrength } = require('../auth');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');
const audit = require('../audit');
const { normalizePersonName, buildFullName, personNameKey } = require('../names');
const { historialDeUsuario, mensajeConHistorial, esErrorDeClaveForanea } = require('../user-history');

// Ronda 21, punto 5.3: fecha de nacimiento obligatoria y válida (AAAA-MM-DD,
// no futura, desde 1900). Devuelve un mensaje de error o null.
function validateBirthDate(value) {
  if (!value || !String(value).trim()) return 'La fecha de nacimiento es obligatoria';
  const v = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'La fecha de nacimiento no es válida';
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return 'La fecha de nacimiento no es válida';
  if (v < '1900-01-01') return 'La fecha de nacimiento no es válida';
  if (v > new Date().toISOString().slice(0, 10)) return 'La fecha de nacimiento no puede ser futura';
  return null;
}

// Ronda 21, puntos 5.2 y 5.4: nombre y apellido obligatorios, en
// MAYÚSCULAS. Devuelve { error } o { firstName, lastName, fullName }.
function readNameFields(body) {
  const firstName = normalizePersonName(body.first_name);
  const lastName = normalizePersonName(body.last_name);
  if (!firstName) return { error: 'El nombre es obligatorio' };
  if (!lastName) return { error: 'El apellido es obligatorio' };
  if (firstName.length > 60 || lastName.length > 60) return { error: 'El nombre o el apellido es demasiado largo' };
  return { firstName, lastName, fullName: buildFullName(firstName, lastName) };
}

// "No permitir que el formato de escritura genere usuarios duplicados":
// mismo nombre completo sin importar mayúsculas, tildes ni espacios.
async function findSameNameUser(fullName, exceptId = null) {
  const key = personNameKey(fullName);
  const rows = await db.all('SELECT id, name, username FROM users');
  return rows.find((r) => r.id !== Number(exceptId) && personNameKey(r.name) === key) || null;
}

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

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
  // Admin/Directora: ven a todos, sin restricción (Administración incluida).
  // Gerente de Mantenimiento: ve a todos también (no está acotado por
  // sucursal, es responsable general de su área — sin cambios).
  // Ronda 15, punto 1: Gerente de Operaciones YA NO ve a todos — antes
  // entraba en "ve todos" vía isOpsUnrestricted (que mezclaba alcance de
  // área con alcance de sucursal); ahora sigue sin necesitar área asignada,
  // pero solo ve gente de SUS PROPIAS sucursales (tanto para elegir
  // asignados en otras pantallas como para la lista de Administración).
  // Supervisor y Staff: ven la gente de sus áreas (para poder asignarles tareas).
  router.get('/api/users', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    let users;
    if (roles.isSucursalUnrestricted(user.role) || roles.MAINT_MANAGE_ROLES.includes(user.role)) {
      users = await db.all('SELECT id, name, first_name, last_name, name_review, username, role, active, birth_date FROM users ORDER BY name');
    } else if (user.role === 'gerente_operaciones') {
      // El pedido es explícito: "nunca ve usuarios de otra sucursal NI a
      // admin_general/directora_operaciones" — no alcanza con filtrar por
      // sucursal, porque admin/directora (y Gerente/Staff de Mantenimiento)
      // también pueden estar vinculados a Ruta 20. Se acota directamente a
      // los roles que de verdad gestiona (roles.GERENTE_MANAGEABLE_ROLES =
      // Supervisor + Staff de Operaciones), que además es exactamente a
      // quién puede crear/editar/dar de baja — ver POST/PATCH abajo.
      const allowedSucursales = await userSucursalIds(user.id);
      users = allowedSucursales.length === 0 ? [] : await db.all(
        `SELECT DISTINCT u.id, u.name, u.first_name, u.last_name, u.name_review, u.username, u.role, u.active, u.birth_date
         FROM users u JOIN user_sucursales us ON us.user_id = u.id
         WHERE us.sucursal_id IN (${allowedSucursales.map(() => '?').join(',')})
           AND u.role IN (${roles.GERENTE_MANAGEABLE_ROLES.map(() => '?').join(',')})
         ORDER BY u.name`,
        [...allowedSucursales, ...roles.GERENTE_MANAGEABLE_ROLES]
      );
    } else {
      users = await db.all(
        `SELECT DISTINCT u.id, u.name, u.first_name, u.last_name, u.name_review, u.username, u.role, u.active, u.birth_date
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
    // Ronda 15, punto 1: Administración (crear usuarios) ya no es exclusivo
    // de Admin/Directora — Gerente de Operaciones también puede, pero muy
    // acotado (ver validaciones debajo). roles.ADMIN_NAV_ROLES = Admin +
    // Directora + Gerente de Operaciones.
    const user = requireRole(req, res, roles.ADMIN_NAV_ROLES);
    if (!user) return;
    const { username, password, role, area_ids = [], sucursal_ids = [], birth_date } = req.body || {};
    const names = readNameFields(req.body || {});
    if (names.error) { res.json({ error: names.error }, 400); return; }
    if (!username || !String(username).trim() || !password || !role) {
      res.json({ error: 'Faltan datos (usuario, contraseña, rol)' }, 400);
      return;
    }
    const birthError = validateBirthDate(birth_date);
    if (birthError) { res.json({ error: birthError }, 400); return; }
    const sameName = await findSameNameUser(names.fullName);
    if (sameName) {
      res.json({ error: `Ya existe un usuario con el nombre ${sameName.name} (usuario "${sameName.username}")` }, 400); return;
    }
    // El nombre de usuario tampoco puede repetirse solo por mayúsculas.
    const sameUsername = await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [String(username).trim()]);
    if (sameUsername) { res.json({ error: 'Ya existe un usuario con ese nombre de usuario' }, 400); return; }
    if (!roles.ROLES.includes(role)) {
      res.json({ error: 'Rol inválido' }, 400);
      return;
    }
    const pwError = validatePasswordStrength(password, username);
    if (pwError) { res.json({ error: pwError }, 400); return; }
    if (!roles.isSucursalUnrestricted(user.role)) {
      // Solo gerente_operaciones llega hasta acá (el resto de
      // ADMIN_NAV_ROLES ya es sucursal-unrestricted): nunca puede crear un
      // Gerente/Admin/Directora, y el usuario nuevo tiene que quedar
      // EXCLUSIVAMENTE en sucursales que el gerente mismo tiene asignadas
      // — nunca en una ajena.
      if (!roles.GERENTE_MANAGEABLE_ROLES.includes(role)) {
        res.json({ error: 'Solo podés crear usuarios con rol Supervisor o Staff de Operaciones' }, 400); return;
      }
      const gerenteSucursales = await userSucursalIds(user.id);
      if (gerenteSucursales.length === 0) {
        res.json({ error: 'No tenés sucursales asignadas' }, 403); return;
      }
      if (!Array.isArray(sucursal_ids) || sucursal_ids.length === 0) {
        res.json({ error: 'Elegí al menos una sucursal' }, 400); return;
      }
      if (sucursal_ids.some((sid) => !gerenteSucursales.includes(Number(sid)))) {
        res.json({ error: 'No podés asignar una sucursal que no es la tuya' }, 403); return;
      }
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
        'INSERT INTO users (name, first_name, last_name, username, password_hash, role, birth_date) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [names.fullName, names.firstName, names.lastName, username.trim(), hash, role, String(birth_date).trim()]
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
    await audit.log(req, { action: 'user_create', targetType: 'user', targetId: userId, detail: `creó a ${names.fullName} ("${username.trim()}", rol: ${role})` });
    res.json({ id: userId, name: names.fullName, username, role });
  });

  router.patch('/api/users/:id', async (req, res) => {
    // Ronda 15, punto 1: mismo criterio que POST — Gerente de Operaciones
    // puede editar, pero solo a SU gente (ver validaciones debajo).
    const user = requireRole(req, res, roles.ADMIN_NAV_ROLES);
    if (!user) return;
    const { role, active, password, area_ids, sucursal_ids, birth_date } = req.body || {};
    const id = req.params.id;
    // Ronda 21: el formulario de edición manda siempre nombre + apellido +
    // fecha de nacimiento juntos, y los tres son obligatorios ahí. Los
    // cambios sueltos (activar/desactivar, resetear contraseña) no los
    // mandan y siguen funcionando aunque el usuario todavía no tenga la
    // fecha cargada — así nadie queda bloqueado por un dato viejo faltante.
    const editingIdentity = (req.body || {}).first_name !== undefined || (req.body || {}).last_name !== undefined;
    let names = null;
    if (editingIdentity) {
      names = readNameFields(req.body || {});
      if (names.error) { res.json({ error: names.error }, 400); return; }
      const sameName = await findSameNameUser(names.fullName, id);
      if (sameName) {
        res.json({ error: `Ya existe otro usuario con el nombre ${sameName.name} (usuario "${sameName.username}")` }, 400); return;
      }
    }
    if (editingIdentity || birth_date !== undefined) {
      const birthError = validateBirthDate(birth_date);
      if (birthError) { res.json({ error: birthError }, 400); return; }
    }
    if (role !== undefined && !roles.ROLES.includes(role)) { res.json({ error: 'Rol inválido' }, 400); return; }

    // Se busca una sola vez acá (antes solo se buscaba dentro de la rama de
    // gerente_operaciones) porque ahora también hace falta el username para
    // validar la fuerza de la contraseña si se está reseteando, y para el
    // detalle del registro de auditoría — sin importar quién sea el actor.
    const targetForPw = await db.get('SELECT username FROM users WHERE id = ?', [id]);
    if (password) {
      const pwError = validatePasswordStrength(password, targetForPw && targetForPw.username);
      if (pwError) { res.json({ error: pwError }, 400); return; }
    }

    if (!roles.isSucursalUnrestricted(user.role)) {
      // Solo gerente_operaciones llega hasta acá. No puede tocar a nadie
      // de rango igual o superior al suyo (ni aunque ya lo haya sido antes
      // de este pedido), ni a nadie fuera de su propia sucursal, ni subirle
      // el rol a algo fuera de lo que puede gestionar, ni moverlo a una
      // sucursal ajena.
      const target = await db.get('SELECT id, role FROM users WHERE id = ?', [id]);
      if (!target) { res.json({ error: 'Usuario no encontrado' }, 404); return; }
      if (!roles.GERENTE_MANAGEABLE_ROLES.includes(target.role)) {
        res.json({ error: 'No podés modificar ese usuario' }, 403); return;
      }
      const gerenteSucursales = await userSucursalIds(user.id);
      const targetSucursales = await userSucursalIds(target.id);
      if (!targetSucursales.some((s) => gerenteSucursales.includes(s))) {
        res.json({ error: 'Ese usuario no pertenece a tu sucursal' }, 403); return;
      }
      if (role !== undefined && !roles.GERENTE_MANAGEABLE_ROLES.includes(role)) {
        res.json({ error: 'Solo podés asignar el rol Supervisor o Staff de Operaciones' }, 400); return;
      }
      if (sucursal_ids !== undefined) {
        if (!Array.isArray(sucursal_ids) || sucursal_ids.length === 0 || sucursal_ids.some((sid) => !gerenteSucursales.includes(Number(sid)))) {
          res.json({ error: 'No podés asignar una sucursal que no es la tuya' }, 403); return;
        }
      }
    }

    if (names) {
      await db.run(
        'UPDATE users SET name = ?, first_name = ?, last_name = ?, name_review = 0 WHERE id = ?',
        [names.fullName, names.firstName, names.lastName, id]
      );
    }
    if (role !== undefined) await db.run('UPDATE users SET role = ? WHERE id = ?', [role, id]);
    if (birth_date !== undefined) await db.run('UPDATE users SET birth_date = ? WHERE id = ?', [String(birth_date).trim(), id]);
    if (active !== undefined) await db.run('UPDATE users SET active = ? WHERE id = ?', [active ? 1 : 0, id]);
    if (password) await db.run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(password), id]);
    // Ronda 15, puntos 2 y 5: si se le resetea la contraseña o se la
    // desactiva, cualquier sesión abierta de esa persona (en cualquier
    // dispositivo) se cierra — no puede seguir usando el sistema con la
    // contraseña vieja ni con una cuenta que ya no está activa.
    if (password || active === false) destroySessionsForUser(Number(id));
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
    const changedParts = [];
    if (names) changedParts.push(`nombre -> ${names.fullName}`);
    if (birth_date !== undefined) changedParts.push('fecha de nacimiento');
    if (role !== undefined) changedParts.push(`rol -> ${role}`);
    if (active !== undefined) changedParts.push(active ? 'reactivado' : 'desactivado');
    if (password) changedParts.push('contraseña reseteada');
    if (area_ids !== undefined) changedParts.push('áreas');
    if (sucursal_ids !== undefined) changedParts.push('sucursales');
    await audit.log(req, {
      action: 'user_update',
      targetType: 'user',
      targetId: Number(id),
      detail: `${targetForPw ? `"${targetForPw.username}": ` : ''}${changedParts.join(', ') || 'sin cambios'}`,
    });
    res.json({ ok: true });
  });

  // Ronda 10, punto 5: antes de borrar, Administración no tenía ninguna
  // forma de saber que esa persona tenía tareas activas asignadas — el
  // ON DELETE CASCADE/SET NULL de la base se las sacaba en silencio, sin
  // avisar, y esas tareas terminaban en "Sin asignar" sin que quedara
  // rastro de qué pasó (confirmado reproduciendo el borrado con datos
  // reales). Este endpoint deja que el frontend muestre esa cantidad ANTES
  // de confirmar el borrado, para que nunca vuelva a pasar en silencio.
  // Ronda 15, punto 1 — nota de interpretación: el pedido dice que el
  // Gerente de Operaciones puede "crear, editar y desactivar" usuarios de
  // su sucursal, pero nunca menciona "eliminar". "Desactivar" ya existe
  // como PATCH .../:id {active:false} (arriba, ya habilitado para él); el
  // DELETE de abajo es un borrado DEFINITIVO (hard delete), que se decide
  // dejar exclusivo de ADMIN_ROLES (Admin/Directora) — documentado también
  // en INFORME_RONDA_15.md.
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
  // navegador). Correcciones 2026-12, punto 1: solo se elimina un usuario
  // SIN historial (ningún registro cargado en tablas de datos, ver
  // src/user-history.js); con historial responde 409 y se desactiva desde
  // la pantalla. Los pasos de limpieza de abajo se conservan como estaban.
  router.delete('/api/users/:id', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const id = req.params.id;
    if (Number(id) === user.id) { res.json({ error: 'No podés eliminar tu propio usuario' }, 400); return; }
    const target = await db.get('SELECT * FROM users WHERE id = ?', [id]);
    if (!target) { res.json({ error: 'Usuario no encontrado' }, 404); return; }

    // Correcciones 2026-12, punto 1: con historial no se elimina (409 y la
    // pantalla ofrece Desactivar). Comprobación explícita: ver
    // src/user-history.js.
    const tipos = await historialDeUsuario(db, Number(id));
    if (tipos.length) {
      res.json({ error: mensajeConHistorial(tipos, !target.active), con_historial: true, tipos, activo: !!target.active }, 409);
      return;
    }

    // Sin historial: se borra como antes, ahora en una transacción. Si
    // igual la base rechaza el borrado por una clave foránea (una columna
    // que no está en la lista), se informa como 409, nunca como 500.
    try {
      await db.transaction(async (tx) => {
        await tx.run('DELETE FROM tasks WHERE is_personal = 1 AND owner_id = ?', [id]);
        await tx.run('UPDATE tasks SET created_by = NULL WHERE created_by = ?', [id]);
        await tx.run('UPDATE task_comments SET user_id = NULL WHERE user_id = ?', [id]);
        await tx.run('UPDATE task_images SET uploaded_by = NULL WHERE uploaded_by = ?', [id]);
        await tx.run('UPDATE objectives SET created_by = NULL WHERE created_by = ?', [id]);
        await tx.run('UPDATE evaluations SET created_by = NULL WHERE created_by = ?', [id]);
        await tx.run('UPDATE maintenance_reports SET created_by = NULL WHERE created_by = ?', [id]);
        await tx.run('UPDATE maintenance_reports SET read_by = NULL WHERE read_by = ?', [id]);
        await tx.run(`UPDATE maintenance_reports SET assigned_to = NULL, status = 'pendiente' WHERE assigned_to = ?`, [id]);
        await tx.run('DELETE FROM users WHERE id = ?', [id]);
      });
    } catch (e) {
      if (esErrorDeClaveForanea(e)) {
        console.warn(`[users] borrar usuario #${id}: la base lo rechazó por una clave foránea:`, e.message);
        res.json({ error: mensajeConHistorial([], !target.active), con_historial: true, tipos: [], activo: !!target.active }, 409);
        return;
      }
      throw e;
    }
    destroySessionsForUser(Number(id));
    await audit.log(req, { action: 'user_delete', targetType: 'user', targetId: Number(id), detail: `borró a "${target.username}" (rol: ${target.role})` });
    res.json({ ok: true });
  });
}

module.exports = { register };
