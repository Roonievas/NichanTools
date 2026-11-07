const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const roles = require('../roles');

// ---------------------------------------------------------------------
// Ronda 17, punto 1: Ranking Mensual — Empleado del Mes.
//
// Alcance: igual que Objetivos personales (circuito de Operaciones --
// Gerente/Supervisor/Staff de Operaciones, con Directora/Admin sin
// restricción). El pedido habla de "personal" en general sin aclarar un
// alcance puntual; se adopta este por consistencia con el resto del
// seguimiento individual de desempeño que ya tiene la app. Documentado
// como interpretación en el informe.
//
// Modelo de datos (ver migrateRankingTables en schema.js): una fila de
// ranking_points por usuario+mes ('YYYY-MM') es el total vigente; cada
// suma/resta queda ADEMÁS como su propia fila en ranking_point_movements
// (nunca se edita ni se borra -- de ahí sale el historial con motivo,
// quién y cuándo). Un mes sin fila todavía no es "sin datos": arranca en
// el valor inicial configurado (app_settings.ranking_initial_points) la
// primera vez que hace falta -- así es como "se reinicia solo" cada mes
// sin tocar ni perder ningún mes anterior.
// ---------------------------------------------------------------------

function isValidMonth(m) {
  return typeof m === 'string' && /^\d{4}-\d{2}$/.test(m);
}
function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

async function userAreaIds(userId) {
  const rows = await db.all('SELECT area_id FROM user_areas WHERE user_id = ?', [userId]);
  return rows.map((r) => r.area_id);
}
async function userSucursalIds(userId) {
  const rows = await db.all('SELECT sucursal_id FROM user_sucursales WHERE user_id = ?', [userId]);
  return rows.map((r) => r.sucursal_id);
}

// Staff de Operaciones "en alcance" de quien pregunta -- mismo criterio de
// sucursal/área que ya usa Objetivos personales (sharesSucursalWithGerente /
// sharesAreaWithSupervisor en personal_objectives.js, reimplementado acá
// porque cada archivo de rutas trae sus propios helpers de alcance en esta
// app, nunca uno compartido).
async function rankedStaffInScope(user) {
  if (roles.isAdmin(user.role)) {
    return db.all(`SELECT id, name FROM users WHERE role = 'staff_operaciones' AND active = 1 ORDER BY name`);
  }
  if (user.role === 'gerente_operaciones') {
    const sucursales = await userSucursalIds(user.id);
    if (sucursales.length === 0) return [];
    return db.all(
      `SELECT DISTINCT u.id, u.name FROM users u
       JOIN user_sucursales us ON us.user_id = u.id
       WHERE u.role = 'staff_operaciones' AND u.active = 1 AND us.sucursal_id IN (${sucursales.map(() => '?').join(',')})
       ORDER BY u.name`,
      sucursales
    );
  }
  if (user.role === 'supervisor' || user.role === 'staff_operaciones') {
    // Ronda 17: el pedido pide que Staff vea "el ranking completo" -- se
    // interpreta como "de su propio complejo" (mismo criterio de alcance
    // que el resto de la app usa para Supervisor), no de todas las
    // sucursales de la cadena.
    const sucursales = await userSucursalIds(user.id);
    if (sucursales.length === 0) return [];
    return db.all(
      `SELECT DISTINCT u.id, u.name FROM users u
       JOIN user_sucursales us ON us.user_id = u.id
       WHERE u.role = 'staff_operaciones' AND u.active = 1 AND us.sucursal_id IN (${sucursales.map(() => '?').join(',')})
       ORDER BY u.name`,
      sucursales
    );
  }
  return [];
}

async function isStaffInScope(user, staffUserId) {
  const scope = await rankedStaffInScope(user);
  return scope.some((u) => u.id === staffUserId);
}

async function getInitialPoints() {
  const row = await db.get('SELECT ranking_initial_points FROM app_settings WHERE id = 1');
  return row && row.ranking_initial_points != null ? Number(row.ranking_initial_points) : 100;
}

// Congela el valor inicial del mes EN CURSO para TODO el personal de
// Operaciones de una sola vez, la primera vez que alguien (cualquiera, con
// cualquier alcance) mira o toca el ranking ese mes -- en vez de congelar a
// cada persona por separado en el momento en que a ESA persona en particular
// la miran por primera vez. Se pensó así porque, si los puntos iniciales se
// cambian a mitad de mes, congelar persona por persona podía dejar a dos
// empleados del MISMO mes arrancando con valores iniciales distintos según
// en qué momento cada uno fue visto por primera vez -- lo cual no es
// justo para compararlos en un mismo ranking. Al congelar a todo el
// personal en conjunto apenas alguien toca el mes por primera vez, todos
// arrancan ese mes con el mismo valor inicial entre sí. (Sigue existiendo,
// y se documenta en el informe, un margen más chico: si el mes ya empezó y
// nadie todavía miró el ranking, y en el medio cambian los puntos
// iniciales, el valor que se congela para todos es el que esté vigente en
// ESE primer vistazo -- no hay en esta app un proceso automático a las
// 00:00 del día 1 que lo fije antes.)
async function ensureCurrentMonthRowsForAllStaff(month) {
  const staff = await db.all(`SELECT id FROM users WHERE role = 'staff_operaciones' AND active = 1`);
  if (staff.length === 0) return;
  const initial = await getInitialPoints();
  for (const u of staff) {
    const existing = await db.get('SELECT id FROM ranking_points WHERE user_id = ? AND month = ?', [u.id, month]);
    if (existing) continue;
    await db.run('INSERT INTO ranking_points (user_id, month, points) VALUES (?, ?, ?)', [u.id, month, initial]);
  }
}

// Posición estilo "ranking deportivo": mismo puntaje = misma posición, la
// siguiente salta lo que corresponda (100, 100, 90 -> 1, 1, 3) -- es el
// criterio más natural para "quién quedó en qué puesto" cuando hay empate.
function withPositions(rows) {
  let lastPoints = null;
  let lastPosition = 0;
  rows.forEach((r, i) => {
    if (r.points !== lastPoints) {
      lastPosition = i + 1;
      lastPoints = r.points;
    }
    r.position = lastPosition;
  });
  return rows;
}

function register(router) {
  router.get('/api/ranking', async (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!roles.RANKING_VIEW_ROLES.includes(user.role)) { res.json({ error: 'No tenés acceso al ranking' }, 403); return; }
    const month = isValidMonth(req.query && req.query.month) ? req.query.month : currentMonth();
    const scope = await rankedStaffInScope(user);
    const initial = await getInitialPoints();
    const isCurrentMonth = month === currentMonth();
    if (isCurrentMonth) {
      // Ronda 17: al mirar el MES EN CURSO, antes de leer a cada persona del
      // alcance de quien pregunta, se congela de una sola vez a TODO el
      // personal de Operaciones (no solo a los de este alcance puntual) --
      // ver el comentario largo en ensureCurrentMonthRowsForAllStaff.
      await ensureCurrentMonthRowsForAllStaff(month);
    }
    const rows = [];
    for (const u of scope) {
      const row = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [u.id, month]);
      // Un mes que NO es el actual (pasado o futuro) y nunca tuvo
      // movimientos para esta persona no se "rellena" con el valor inicial
      // de HOY -- eso mostraría un número distinto cada vez que cambia la
      // configuración, para un mes que ya pasó ("no perder ni sobrescribir
      // información de meses anteriores"). Se la deja afuera de ese mes en
      // vez de inventarle un puntaje que nunca tuvo.
      if (!row) continue;
      rows.push({ user_id: u.id, name: u.name, points: row.points });
    }
    rows.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
    withPositions(rows);
    // Ronda 17: el motivo/historial NUNCA viaja en esta respuesta, para
    // cualquier rol -- ver GET /api/ranking/movements más abajo, que sí
    // está restringido a Gerencia. Así este endpoint es seguro de llamar
    // para Staff sin tener que filtrar campo por campo según el rol.
    res.json({ month, initial_points: initial, can_manage: roles.RANKING_MANAGE_ROLES.includes(user.role), ranking: rows });
  });

  router.patch('/api/ranking/settings', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const { initial_points } = req.body || {};
    const n = Number(initial_points);
    if (!Number.isInteger(n) || n < 0) { res.json({ error: 'Los puntos iniciales deben ser un número entero mayor o igual a cero' }, 400); return; }
    await db.run('UPDATE app_settings SET ranking_initial_points = ? WHERE id = 1', [n]);
    res.json({ ok: true });
  });

  router.post('/api/ranking/movements', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const { user_id, month, delta, reason } = req.body || {};
    const targetId = Number(user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Elegí a quién sumarle o restarle puntos' }, 400); return; }
    // Ronda 17: los puntos solo se cargan en el mes EN CURSO -- permitir
    // elegir un mes arbitrario abriría la puerta a "corregir" un mes ya
    // cerrado, lo que contradice "no perder ni sobrescribir información de
    // meses anteriores" (ese historial tiene que quedar tal cual quedó).
    const m = currentMonth();
    if (isValidMonth(month) && month !== m) {
      res.json({ error: 'Solo se pueden cargar movimientos del mes en curso' }, 400); return;
    }
    const d = Number(delta);
    if (!Number.isInteger(d) || d === 0) { res.json({ error: 'La cantidad de puntos a sumar o restar tiene que ser un número entero distinto de cero' }, 400); return; }
    if (!reason || !reason.trim()) { res.json({ error: 'Contá el motivo de este cambio de puntos' }, 400); return; }
    if (!(await isStaffInScope(user, targetId))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    // Igual que en GET /api/ranking: si esta es la primera vez que alguien
    // toca el mes en curso, se congela a TODO el personal a la vez (no solo
    // al destinatario de este movimiento puntual).
    await ensureCurrentMonthRowsForAllStaff(m);
    const row = await db.get('SELECT * FROM ranking_points WHERE user_id = ? AND month = ?', [targetId, m]);
    const newTotal = row.points + d;
    await db.run('UPDATE ranking_points SET points = ?, updated_at = ? WHERE user_id = ? AND month = ?', [newTotal, new Date().toISOString(), targetId, m]);
    await db.run(
      'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by) VALUES (?, ?, ?, ?, ?)',
      [targetId, m, d, reason.trim(), user.id]
    );
    res.json({ ok: true, points: newTotal });
  });

  router.get('/api/ranking/movements', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const targetId = Number(req.query && req.query.user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Falta indicar de quién' }, 400); return; }
    const month = isValidMonth(req.query && req.query.month) ? req.query.month : currentMonth();
    if (!(await isStaffInScope(user, targetId))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const movements = await db.all(
      `SELECT m.*, u.name AS created_by_name FROM ranking_point_movements m
       LEFT JOIN users u ON u.id = m.created_by
       WHERE m.user_id = ? AND m.month = ? ORDER BY m.created_at DESC, m.id DESC`,
      [targetId, month]
    );
    res.json(movements);
  });
}

module.exports = { register };
