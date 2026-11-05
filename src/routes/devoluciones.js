const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');
const schema = require('../schema');
const { buildXlsxBuffer } = require('../xlsx-writer');
const audit = require('../audit');

// =========================================================================
// Ronda 10, punto 6: módulo "Devoluciones" — notas de desempeño del día a
// día (positivas / a mejorar), separadas de la evaluación con puntaje
// (personal_objectives, módulo de Objetivos). Nunca llega a Notificaciones
// ni a Mi Tablero ni a ninguna pantalla de Staff: este archivo entero es
// inaccesible para staff_operaciones/staff_mantenimiento, validado acá
// (servidor), nunca solo ocultando el botón/link en el frontend.
//
// Permisos (ver src/roles.js, DEVOLUCIONES_*):
//   - Gerencia (admin_general, directora_operaciones, gerente_operaciones):
//     ve y escribe TODO — fichas de Staff y de Supervisores.
//   - Supervisor: ve y escribe únicamente fichas de Staff de Operaciones de
//     su misma sucursal (cualquier autor dentro de esa ficha, no solo lo
//     que él mismo escribió) — nunca la ficha propia de otro Supervisor.
//   - Staff: sin acceso, a nada, de ninguna forma.
// =========================================================================

function isGerencia(role) { return roles.DEVOLUCIONES_GERENCIA_ROLES.includes(role); }

async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// Ficha ("people_profiles") + el rol de la persona si está vinculada a un
// usuario existente (user_role = null para una "persona sin usuario" —
// tratada, a los efectos de este módulo, igual que un Staff de Operaciones:
// ver nota de interpretación en INFORME_RONDA_10.md, punto 6).
async function getProfileWithRole(id) {
  return db.get(
    `SELECT pp.*, u.role AS user_role
     FROM people_profiles pp LEFT JOIN users u ON u.id = pp.user_id
     WHERE pp.id = ?`,
    [id]
  );
}

// created_at llega como STRING en SQLite ('YYYY-MM-DD HH:MM:SS', UTC — así
// es como datetime('now') lo guarda) pero como objeto Date en Postgres (el
// driver "pg" parsea TIMESTAMP así por defecto) — mismo tipo de diferencia
// entre motores que ya se tuvo en cuenta en el punto 2 de esta ronda. Si no
// se distingue, un entry.created_at.replace(...) directo rompe apenas se
// use Postgres (Date no tiene .replace). Se le agrega 'T'/'Z' al string de
// SQLite para que Date lo interprete como UTC explícito, no como hora local.
function parseDbTimestamp(value) {
  if (value instanceof Date) return value;
  return new Date(String(value).replace(' ', 'T') + 'Z');
}

function profileIsSupervisorLevel(profile) {
  return profile.user_role === 'supervisor';
}

// Regla central de acceso (lectura Y escritura comparten el mismo alcance
// en este módulo: "ver la ficha" y "poder anotar en ella" son lo mismo).
//
// Ronda 15, punto 1: admin_general/directora_operaciones siguen sin
// restricción (todas las sucursales). gerente_operaciones sigue siendo
// "Gerencia" a los efectos de este módulo (ve fichas de Staff Y de
// Supervisores, no solo de Staff como el Supervisor) pero ahora acotado a
// SUS sucursales asignadas — antes veía las de cualquier sucursal.
async function canAccessProfile(user, profile) {
  if (roles.isSucursalUnrestricted(user.role)) return true;
  if (isGerencia(user.role)) { // gerente_operaciones (el resto de Gerencia ya retornó arriba)
    const allowed = await userSucursalIds(user.id);
    return allowed.includes(Number(profile.sucursal_id));
  }
  if (user.role !== 'supervisor') return false; // Staff: nunca.
  if (profileIsSupervisorLevel(profile)) return false; // nunca la ficha de otro Supervisor (ni la propia).
  const allowed = await userSucursalIds(user.id);
  return allowed.includes(Number(profile.sucursal_id));
}

// Antes de listar/crear: asegura que exista una ficha para cada usuario
// elegible (Staff de Operaciones + Supervisor) que todavía no tenga una —
// "de usuarios existentes, sin duplicados" (índice único en
// people_profiles.user_id se encarga de lo segundo; esto se encarga de que
// la ficha exista desde la primera vez que alguien la necesita, sin un paso
// manual de "agregar persona" para gente que ya está en el sistema). La
// sucursal de la ficha es la primera (menor id) que tenga asignada el
// usuario — si no tiene ninguna, no se le puede crear ficha todavía (no hay
// "por sucursal" posible) y se la deja afuera de la lista hasta que
// Administración le asigne una.
async function ensureProfilesForEligibleUsers() {
  await db.run(`
    INSERT INTO people_profiles (user_id, name, sucursal_id, created_by)
    SELECT u.id, u.name, (SELECT MIN(us.sucursal_id) FROM user_sucursales us WHERE us.user_id = u.id), NULL
    FROM users u
    WHERE u.role IN ('staff_operaciones', 'supervisor')
      AND EXISTS (SELECT 1 FROM user_sucursales us2 WHERE us2.user_id = u.id)
      AND NOT EXISTS (SELECT 1 FROM people_profiles pp WHERE pp.user_id = u.id)
  `);
}

function register(router) {
  // -----------------------------------------------------------------
  // Personas
  // -----------------------------------------------------------------
  router.get('/api/devoluciones/people', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.DEVOLUCIONES_NAV_ROLES.includes(user.role)) { res.json({ error: 'No tenés acceso a Devoluciones' }, 403); return; }

    await ensureProfilesForEligibleUsers();

    const { sucursal_id, q, incluir_archivadas } = req.query;
    const clauses = [];
    const params = [];
    if (!incluir_archivadas) clauses.push('pp.archived = 0');
    if (sucursal_id) { clauses.push('pp.sucursal_id = ?'); params.push(Number(sucursal_id)); }
    if (q && q.trim()) { clauses.push('LOWER(pp.name) LIKE ?'); params.push(`%${q.trim().toLocaleLowerCase()}%`); }
    if (roles.isSucursalUnrestricted(user.role)) {
      // admin_general / directora_operaciones: sin filtro, como antes.
    } else if (isGerencia(user.role)) {
      // Ronda 15, punto 1: gerente_operaciones sigue viendo fichas de
      // Staff Y de Supervisores (a diferencia del Supervisor, abajo), pero
      // ahora acotado a sus propias sucursales — antes veía TODAS.
      const allowedSucursales = await userSucursalIds(user.id);
      if (allowedSucursales.length === 0) { res.json([]); return; }
      clauses.push(`pp.sucursal_id IN (${allowedSucursales.map(() => '?').join(',')})`);
      params.push(...allowedSucursales);
    } else {
      // Supervisor: solo Staff de Operaciones (o personas sin usuario,
      // tratadas igual) de SU sucursal — nunca otro Supervisor.
      const allowedSucursales = await userSucursalIds(user.id);
      if (allowedSucursales.length === 0) { res.json([]); return; }
      clauses.push(`(u.role IS NULL OR u.role = 'staff_operaciones')`);
      clauses.push(`pp.sucursal_id IN (${allowedSucursales.map(() => '?').join(',')})`);
      params.push(...allowedSucursales);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await db.all(
      `SELECT pp.id, pp.user_id, pp.name, pp.sucursal_id, pp.archived, u.role AS user_role,
         s.name AS sucursal_name,
         (SELECT COUNT(*) FROM feedback_entries fe WHERE fe.person_id = pp.id AND fe.hidden_by IS NULL) AS entry_count,
         (SELECT MAX(fe.fecha) FROM feedback_entries fe WHERE fe.person_id = pp.id AND fe.hidden_by IS NULL) AS last_fecha
       FROM people_profiles pp
       LEFT JOIN users u ON u.id = pp.user_id
       JOIN sucursales s ON s.id = pp.sucursal_id
       ${where}
       ORDER BY pp.name`,
      params
    );
    res.json(rows.map((r) => ({ ...r, entry_count: Number(r.entry_count) || 0 })));
  });

  // Gerencia: agregar una "persona sin usuario" (ej. alguien recién
  // contratado que todavía no tiene cuenta en el sistema).
  router.post('/api/devoluciones/people', async (req, res) => {
    const user = requireRole(req, res, roles.DEVOLUCIONES_GERENCIA_ROLES);
    if (!user) return;
    const { name, sucursal_id } = req.body || {};
    if (!name || !name.trim()) { res.json({ error: 'Falta el nombre' }, 400); return; }
    if (!sucursal_id) { res.json({ error: 'Elegí una sucursal' }, 400); return; }
    const suc = await db.get('SELECT id FROM sucursales WHERE id = ?', [sucursal_id]);
    if (!suc) { res.json({ error: 'La sucursal elegida no existe' }, 400); return; }
    if (!roles.isSucursalUnrestricted(user.role)) {
      const allowedSucursales = await userSucursalIds(user.id);
      if (!allowedSucursales.includes(Number(sucursal_id))) {
        res.json({ error: 'No tenés acceso a esa sucursal' }, 403); return;
      }
    }
    const result = await db.run(
      'INSERT INTO people_profiles (user_id, name, sucursal_id, created_by) VALUES (NULL, ?, ?, ?)',
      [name.trim(), Number(sucursal_id), user.id]
    );
    res.json({ id: result.lastInsertRowid });
  });

  // Vincular después una "persona sin usuario" a una cuenta real, o
  // archivar/desarchivar una ficha — exclusivo de Gerencia.
  router.patch('/api/devoluciones/people/:id', async (req, res) => {
    const user = requireRole(req, res, roles.DEVOLUCIONES_GERENCIA_ROLES);
    if (!user) return;
    const profile = await db.get('SELECT * FROM people_profiles WHERE id = ?', [req.params.id]);
    if (!profile) { res.json({ error: 'Ficha no encontrada' }, 404); return; }
    if (!(await canAccessProfile(user, profile))) { res.json({ error: 'No tenés acceso a esta ficha' }, 403); return; }
    const { archived, user_id } = req.body || {};
    if (user_id !== undefined && user_id !== null) {
      if (profile.user_id) { res.json({ error: 'Esta ficha ya está vinculada a un usuario' }, 400); return; }
      const existing = await db.get('SELECT id FROM people_profiles WHERE user_id = ?', [user_id]);
      if (existing) { res.json({ error: 'Ese usuario ya tiene su propia ficha' }, 400); return; }
      const target = await db.get('SELECT * FROM users WHERE id = ?', [user_id]);
      if (!target || !['staff_operaciones', 'supervisor'].includes(target.role)) {
        res.json({ error: 'Solo se puede vincular a Staff de Operaciones o Supervisor' }, 400); return;
      }
      await db.run('UPDATE people_profiles SET user_id = ?, name = ? WHERE id = ?', [user_id, target.name, profile.id]);
    }
    if (archived !== undefined) {
      await db.run('UPDATE people_profiles SET archived = ? WHERE id = ?', [archived ? 1 : 0, profile.id]);
    }
    res.json({ ok: true });
  });

  router.get('/api/devoluciones/people/:id', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.DEVOLUCIONES_NAV_ROLES.includes(user.role)) { res.json({ error: 'No tenés acceso a Devoluciones' }, 403); return; }
    const profile = await getProfileWithRole(req.params.id);
    if (!profile) { res.json({ error: 'Ficha no encontrada' }, 404); return; }
    if (!(await canAccessProfile(user, profile))) { res.json({ error: 'No tenés acceso a esta ficha' }, 403); return; }

    const { tipo, categoria, desde, hasta } = req.query;
    const clauses = ['fe.person_id = ?'];
    const params = [profile.id];
    // Gerencia ve también las entradas ocultas (marcadas como tal, para
    // auditoría); el resto nunca las ve.
    if (!isGerencia(user.role)) clauses.push('fe.hidden_by IS NULL');
    if (tipo) { clauses.push('fe.tipo = ?'); params.push(tipo); }
    if (categoria) { clauses.push('fe.categoria = ?'); params.push(categoria); }
    if (desde) { clauses.push('fe.fecha >= ?'); params.push(desde); }
    if (hasta) { clauses.push('fe.fecha <= ?'); params.push(hasta); }
    const entries = await db.all(
      `SELECT fe.*, au.name AS author_name, hu.name AS hidden_by_name
       FROM feedback_entries fe
       LEFT JOIN users au ON au.id = fe.author_id
       LEFT JOIN users hu ON hu.id = fe.hidden_by
       WHERE ${clauses.join(' AND ')}
       ORDER BY fe.fecha DESC, fe.id DESC`,
      params
    );
    res.json({
      id: profile.id, user_id: profile.user_id, name: profile.name, sucursal_id: profile.sucursal_id,
      archived: !!profile.archived, is_supervisor: profileIsSupervisorLevel(profile),
      entries: entries.map((e) => ({ ...e, se_le_dio: !!e.se_le_dio })),
    });
  });

  // -----------------------------------------------------------------
  // Entradas (notas)
  // -----------------------------------------------------------------
  router.post('/api/devoluciones/people/:id/entries', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.DEVOLUCIONES_NAV_ROLES.includes(user.role)) { res.json({ error: 'No tenés acceso a Devoluciones' }, 403); return; }
    const profile = await getProfileWithRole(req.params.id);
    if (!profile) { res.json({ error: 'Ficha no encontrada' }, 404); return; }
    if (!(await canAccessProfile(user, profile))) { res.json({ error: 'No tenés acceso a esta ficha' }, 403); return; }

    const { fecha, tipo, categoria, texto, se_le_dio, respuesta } = req.body || {};
    if (!fecha) { res.json({ error: 'Falta la fecha' }, 400); return; }
    if (!schema.FEEDBACK_TYPES.includes(tipo)) { res.json({ error: 'Elegí "Positivo" o "A mejorar"' }, 400); return; }
    if (categoria && !schema.FEEDBACK_CATEGORIES.includes(categoria)) { res.json({ error: 'Categoría inválida' }, 400); return; }
    if (!texto || !texto.trim()) { res.json({ error: 'Falta el texto de la nota' }, 400); return; }
    const result = await db.run(
      `INSERT INTO feedback_entries (person_id, fecha, tipo, categoria, texto, se_le_dio, respuesta, author_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [profile.id, fecha, tipo, categoria || null, texto.trim(), se_le_dio ? 1 : 0, respuesta || null, user.id]
    );
    res.json({ id: result.lastInsertRowid });
  });

  // Edición/borrado: exclusivo del autor, y solo dentro de las 24hs de
  // creada (pedido explícito — "después queda fija"; ni siquiera Gerencia
  // tiene un bypass para esto, su herramienta después de esa ventana es
  // "ocultar con motivo", abajo, que es otra cosa).
  async function loadOwnEditableEntry(req, res) {
    const user = requireAuth(req, res);
    if (!user) return null;
    if (!roles.DEVOLUCIONES_NAV_ROLES.includes(user.role)) { res.json({ error: 'No tenés acceso a Devoluciones' }, 403); return null; }
    const entry = await db.get('SELECT * FROM feedback_entries WHERE id = ?', [req.params.id]);
    if (!entry) { res.json({ error: 'Nota no encontrada' }, 404); return null; }
    if (entry.author_id !== user.id) { res.json({ error: 'Solo quien escribió esta nota puede modificarla' }, 403); return null; }
    const ageMs = Date.now() - parseDbTimestamp(entry.created_at).getTime();
    if (ageMs > 24 * 60 * 60 * 1000) { res.json({ error: 'Ya pasaron más de 24 horas: esta nota quedó fija' }, 403); return null; }
    return { user, entry };
  }

  router.patch('/api/devoluciones/entries/:id', async (req, res) => {
    const loaded = await loadOwnEditableEntry(req, res);
    if (!loaded) return;
    const { entry } = loaded;
    const { tipo, categoria, texto, se_le_dio, respuesta, fecha } = req.body || {};
    if (tipo !== undefined && !schema.FEEDBACK_TYPES.includes(tipo)) { res.json({ error: 'Elegí "Positivo" o "A mejorar"' }, 400); return; }
    if (categoria !== undefined && categoria && !schema.FEEDBACK_CATEGORIES.includes(categoria)) { res.json({ error: 'Categoría inválida' }, 400); return; }
    if (texto !== undefined && !texto.trim()) { res.json({ error: 'Falta el texto de la nota' }, 400); return; }
    const fields = [];
    const params = [];
    if (fecha !== undefined) { fields.push('fecha = ?'); params.push(fecha); }
    if (tipo !== undefined) { fields.push('tipo = ?'); params.push(tipo); }
    if (categoria !== undefined) { fields.push('categoria = ?'); params.push(categoria || null); }
    if (texto !== undefined) { fields.push('texto = ?'); params.push(texto.trim()); }
    if (se_le_dio !== undefined) { fields.push('se_le_dio = ?'); params.push(se_le_dio ? 1 : 0); }
    if (respuesta !== undefined) { fields.push('respuesta = ?'); params.push(respuesta || null); }
    if (fields.length === 0) { res.json({ ok: true }); return; }
    fields.push('updated_at = ' + (db.kind === 'pg' ? 'NOW()' : "datetime('now')"));
    params.push(entry.id);
    await db.run(`UPDATE feedback_entries SET ${fields.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true });
  });

  router.delete('/api/devoluciones/entries/:id', async (req, res) => {
    const loaded = await loadOwnEditableEntry(req, res);
    if (!loaded) return;
    await db.run('DELETE FROM feedback_entries WHERE id = ?', [loaded.entry.id]);
    res.json({ ok: true });
  });

  // Ocultar con motivo: exclusivo de Gerencia, sin ventana de tiempo
  // (pedido explícito), queda auditado (quién, cuándo, por qué).
  router.patch('/api/devoluciones/entries/:id/ocultar', async (req, res) => {
    const user = requireRole(req, res, roles.DEVOLUCIONES_GERENCIA_ROLES);
    if (!user) return;
    const entry = await db.get('SELECT * FROM feedback_entries WHERE id = ?', [req.params.id]);
    if (!entry) { res.json({ error: 'Nota no encontrada' }, 404); return; }
    const profile = await db.get('SELECT * FROM people_profiles WHERE id = ?', [entry.person_id]);
    if (!profile || !(await canAccessProfile(user, profile))) { res.json({ error: 'No tenés acceso a esta ficha' }, 403); return; }
    const { motivo } = req.body || {};
    if (!motivo || !motivo.trim()) { res.json({ error: 'Indicá el motivo para ocultarla' }, 400); return; }
    await db.run(
      `UPDATE feedback_entries SET hidden_by = ?, hidden_reason = ?, hidden_at = ${db.kind === 'pg' ? 'NOW()' : "datetime('now')"} WHERE id = ?`,
      [user.id, motivo.trim(), entry.id]
    );
    res.json({ ok: true });
  });

  router.patch('/api/devoluciones/entries/:id/mostrar', async (req, res) => {
    const user = requireRole(req, res, roles.DEVOLUCIONES_GERENCIA_ROLES);
    if (!user) return;
    const entry = await db.get('SELECT * FROM feedback_entries WHERE id = ?', [req.params.id]);
    if (!entry) { res.json({ error: 'Nota no encontrada' }, 404); return; }
    const profile = await db.get('SELECT * FROM people_profiles WHERE id = ?', [entry.person_id]);
    if (!profile || !(await canAccessProfile(user, profile))) { res.json({ error: 'No tenés acceso a esta ficha' }, 403); return; }
    await db.run('UPDATE feedback_entries SET hidden_by = NULL, hidden_reason = NULL, hidden_at = NULL WHERE id = ?', [entry.id]);
    res.json({ ok: true });
  });

  // -----------------------------------------------------------------
  // Exportar a Excel — exclusivo de Gerencia (pedido explícito).
  // -----------------------------------------------------------------
  router.get('/api/devoluciones/export', async (req, res) => {
    const user = requireRole(req, res, roles.DEVOLUCIONES_GERENCIA_ROLES);
    if (!user) return;
    await ensureProfilesForEligibleUsers();
    const { sucursal_id } = req.query;
    const clauses = [];
    const params = [];
    if (!roles.isSucursalUnrestricted(user.role)) {
      // gerente_operaciones: forzar el filtro a sus propias sucursales,
      // sin confiar en un sucursal_id arbitrario de la query.
      const allowedSucursales = await userSucursalIds(user.id);
      if (sucursal_id && !allowedSucursales.includes(Number(sucursal_id))) {
        res.json({ error: 'No tenés acceso a esa sucursal' }, 403); return;
      }
      if (allowedSucursales.length === 0) { res.json({ error: 'No tenés sucursales asignadas' }, 403); return; }
      clauses.push(`pp.sucursal_id IN (${allowedSucursales.map(() => '?').join(',')})`);
      params.push(...allowedSucursales);
    } else if (sucursal_id) {
      clauses.push('pp.sucursal_id = ?'); params.push(Number(sucursal_id));
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await db.all(
      `SELECT fe.*, pp.name AS person_name, s.name AS sucursal_name, au.name AS author_name, hu.name AS hidden_by_name
       FROM feedback_entries fe
       JOIN people_profiles pp ON pp.id = fe.person_id
       JOIN sucursales s ON s.id = pp.sucursal_id
       LEFT JOIN users au ON au.id = fe.author_id
       LEFT JOIN users hu ON hu.id = fe.hidden_by
       ${where}
       ORDER BY s.name, pp.name, fe.fecha DESC`,
      params
    );
    const header = [
      'Persona', 'Sucursal', 'Fecha', 'Tipo', 'Categoría', 'Texto', 'Se le dio', 'Respuesta',
      'Autor', 'Creada', 'Oculta', 'Ocultada por', 'Motivo de ocultamiento',
    ];
    const body = rows.map((r) => [
      r.person_name, r.sucursal_name, r.fecha, r.tipo === 'positivo' ? 'Positivo' : 'A mejorar',
      r.categoria || '', r.texto, r.se_le_dio ? 'Sí' : 'No', r.respuesta || '',
      r.author_name || '', r.created_at || '', r.hidden_by ? 'Sí' : 'No', r.hidden_by_name || '', r.hidden_reason || '',
    ]);
    const buf = buildXlsxBuffer([{ name: 'Devoluciones', rows: [header, ...body] }]);
    await audit.log(req, { action: 'data_export', targetType: 'devoluciones', detail: `exportó Devoluciones a Excel (${rows.length} filas)` });
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="devoluciones-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      'Content-Length': buf.length,
    });
    res.end(buf);
  });

  router.get('/api/devoluciones/categorias', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ tipos: schema.FEEDBACK_TYPES, categorias: schema.FEEDBACK_CATEGORIES });
  });
}

module.exports = { register };
