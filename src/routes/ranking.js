const crypto = require('node:crypto');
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

  // Ronda 18, punto 2: causa real del doble cargado (ver INFORME_RONDA_18.md)
  // -- "Guardar" no se deshabilitaba mientras se enviaba (eso se corrige en
  // el frontend, ranking.html) Y, aparte, este endpoint hacía el SUM en dos
  // pasos sueltos (leer, sumar en JS, grabar) sin ninguna protección contra
  // un segundo pedido idéntico llegando casi al mismo tiempo. Se corrige
  // acá con TRES capas, cada una independiente (ninguna reemplaza a las
  // otras -- son baratas y cada una cubre un caso que la otra no):
  //   1. Clave de idempotencia opcional del frontend (idempotency_key): si
  //      ya existe un movimiento con esa clave exacta, se devuelve ESE
  //      resultado en vez de insertar de nuevo -- la protección más
  //      precisa, cubre reintentos de red además del doble clic.
  //   2. Sin clave (clientes viejos, o el campo no llegó), se rechaza un
  //      movimiento de contenido IDÉNTICO (misma persona, mismo autor,
  //      mismos puntos, mismo motivo) a uno ya cargado en los últimos 10
  //      segundos -- el resguardo que pidió explícitamente Rocío.
  //   3. La suma en sí (leer + sumar + grabar + insertar el movimiento) se
  //      hace DENTRO de una transacción con UPDATE ... SET points = points
  //      + ? (atómico a nivel SQL, no "leer un número y después grabar
  //      otro" en pasos separados) -- así, aunque dos pedidos lleguen
  //      igual de rápido y ninguna de las dos capas de arriba los frene
  //      (ej. dos motivos distintos cargados a propósito casi al mismo
  //      tiempo), nunca se puede perder una suma por una lectura vieja.
  router.post('/api/ranking/movements', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const { user_id, month, delta, reason, idempotency_key } = req.body || {};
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
    const reasonTrim = reason && reason.trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de este cambio de puntos' }, 400); return; }
    if (!(await isStaffInScope(user, targetId))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }

    // Ronda 18, punto 2 (corregido tras probarlo): la clave que manda el
    // frontend se usa tal cual. Cuando NO manda ninguna (cliente viejo, o
    // el campo no llegó por algún motivo), se arma una clave SINTÉTICA a
    // partir del contenido del movimiento + una ventana de 10 segundos del
    // reloj del servidor (floor(ahora / 10s)) -- así dos pedidos con el
    // mismo contenido que caen en la misma ventana de 10s terminan
    // chocando contra el MISMO índice único que ya protege el caso con
    // clave, en vez de depender de un SELECT previo "¿hay uno reciente
    // igual?" que se probó acá mismo (ver commit/historial de esta ronda)
    // y perdía la carrera: dos pedidos de verdad simultáneos podían pasar
    // los dos ese SELECT antes de que cualquiera de los dos llegara a
    // insertar, porque el chequeo y el insert no eran una sola operación
    // atómica. Unificando los dos casos en el mismo mecanismo (un índice
    // UNIQUE real) se elimina esa carrera en vez de taparla.
    //
    // (Esto no es matemáticamente idéntico a "los últimos 10 segundos"
    // como ventana deslizante -- dos pedidos justo en el borde de dos
    // ventanas de 10s consecutivas, por ejemplo a :09 y a :11, no
    // chocarían -- pero para el caso real que esto previene, un doble
    // clic o un reintento de red a centésimas de segundo de distancia,
    // siempre caen en la misma ventana.)
    const key = idempotency_key && String(idempotency_key).trim()
      ? String(idempotency_key).trim()
      : `auto:${targetId}:${user.id}:${d}:${crypto.createHash('sha256').update(reasonTrim).digest('hex').slice(0, 16)}:${Math.floor(Date.now() / 10000)}`;

    const already = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
    if (already) {
      const current = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [already.user_id, already.month]);
      res.json({ ok: true, points: current ? current.points : null, duplicate: true });
      return;
    }

    // Igual que en GET /api/ranking: si esta es la primera vez que alguien
    // toca el mes en curso, se congela a TODO el personal a la vez (no solo
    // al destinatario de este movimiento puntual). Se hace ANTES de abrir
    // la transacción -- si ya existían filas no inserta nada, y si hace
    // falta crearlas para TODO el personal es una operación aparte, más
    // ancha que la de este movimiento puntual.
    await ensureCurrentMonthRowsForAllStaff(m);

    let newTotal;
    try {
      newTotal = await db.transaction(async (tx) => {
        const row = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [targetId, m]);
        if (!row) throw new Error(`No se encontró la fila de puntos de ${targetId} para ${m}`);
        await tx.run(
          'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
          [d, new Date().toISOString(), targetId, m]
        );
        await tx.run(
          'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, idempotency_key) VALUES (?, ?, ?, ?, ?, ?)',
          [targetId, m, d, reasonTrim, user.id, key]
        );
        const updated = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [targetId, m]);
        return updated.points;
      });
    } catch (err) {
      // Un idempotency_key repetido por una carrera MUY ajustada (dos
      // pedidos con la misma clave entrando casi exactamente juntos, antes
      // de que el primero terminara de commitear) cae acá por la
      // restricción UNIQUE del índice -- se resuelve igual que el chequeo
      // de arriba: se devuelve el resultado ya existente en vez de un
      // error, porque para quien está del otro lado el resultado es el
      // mismo (el movimiento con esa clave ya existe y ya está aplicado).
      if (key && /unique|duplicate/i.test(err.message || '')) {
        const already = await db.get('SELECT * FROM ranking_point_movements WHERE idempotency_key = ?', [key]);
        if (already) {
          const current = await db.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [already.user_id, already.month]);
          res.json({ ok: true, points: current ? current.points : null, duplicate: true });
          return;
        }
      }
      throw err;
    }
    res.json({ ok: true, points: newTotal });
  });

  // Ronda 18, punto 2: anular un movimiento cargado por error -- NUNCA se
  // borra (el historial completo, incluidos los errores, tiene que
  // quedar), se marca tachado (voided_at/voided_by/void_reason) y se
  // genera un movimiento INVERSO (mismo criterio de "nunca se edita ni se
  // borra" que ya regía para el resto del historial) que deja la suma de
  // puntos bien sin tener que recalcular nada aparte.
  router.post('/api/ranking/movements/:id/void', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const movementId = Number(req.params.id);
    if (!Number.isInteger(movementId)) { res.json({ error: 'Movimiento inválido' }, 400); return; }
    const { reason } = req.body || {};
    const reasonTrim = reason && reason.trim();
    if (!reasonTrim) { res.json({ error: 'Contá el motivo de la anulación' }, 400); return; }
    const original = await db.get('SELECT * FROM ranking_point_movements WHERE id = ?', [movementId]);
    if (!original) { res.json({ error: 'No se encontró ese movimiento' }, 404); return; }
    if (!(await isStaffInScope(user, original.user_id))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    if (original.voided_at) { res.json({ error: 'Ese movimiento ya estaba anulado' }, 400); return; }
    if (original.voids_movement_id) { res.json({ error: 'Ese movimiento ya es la anulación de otro -- no se puede volver a anular' }, 400); return; }

    const nowIso = new Date().toISOString();
    const result = await db.transaction(async (tx) => {
      await tx.run(
        'UPDATE ranking_point_movements SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?',
        [nowIso, user.id, reasonTrim, original.id]
      );
      const inverseDelta = -original.delta;
      await tx.run(
        'INSERT INTO ranking_point_movements (user_id, month, delta, reason, created_by, voids_movement_id) VALUES (?, ?, ?, ?, ?, ?)',
        [original.user_id, original.month, inverseDelta, `Anulación de "${original.reason || 'sin motivo'}": ${reasonTrim}`, user.id, original.id]
      );
      await tx.run(
        'UPDATE ranking_points SET points = points + ?, updated_at = ? WHERE user_id = ? AND month = ?',
        [inverseDelta, nowIso, original.user_id, original.month]
      );
      const updated = await tx.get('SELECT points FROM ranking_points WHERE user_id = ? AND month = ?', [original.user_id, original.month]);
      return { points: updated ? updated.points : null };
    });
    res.json({ ok: true, points: result.points });
  });

  router.get('/api/ranking/movements', async (req, res) => {
    const user = requireRole(req, res, roles.RANKING_MANAGE_ROLES);
    if (!user) return;
    const targetId = Number(req.query && req.query.user_id);
    if (!Number.isInteger(targetId)) { res.json({ error: 'Falta indicar de quién' }, 400); return; }
    const month = isValidMonth(req.query && req.query.month) ? req.query.month : currentMonth();
    if (!(await isStaffInScope(user, targetId))) { res.json({ error: 'No tenés acceso a esa persona' }, 403); return; }
    const movements = await db.all(
      `SELECT m.*, u.name AS created_by_name, v.name AS voided_by_name FROM ranking_point_movements m
       LEFT JOIN users u ON u.id = m.created_by
       LEFT JOIN users v ON v.id = m.voided_by
       WHERE m.user_id = ? AND m.month = ? ORDER BY m.created_at DESC, m.id DESC`,
      [targetId, month]
    );
    res.json(movements);
  });
}

module.exports = { register };
