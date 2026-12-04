// ---------------------------------------------------------------------
// Ronda 22, punto 5.7: avisos automáticos de vencimiento de matafuegos.
//
// Qué detecta: para cada matafuego se toma su ÚLTIMO control (el más
// reciente por fecha) y se miran sus dos vencimientos (carga y prueba
// hidráulica). Si alguno entra en la ventana "POR VENCER" (vence dentro de
// los próximos 30 días, mismo criterio que la columna de estado de la
// tabla, ver controles_rules.expiryStatus), se genera un aviso.
//
// Sin duplicados: cada (matafuego, tipo de vencimiento, mes de vencimiento)
// se registra una sola vez en ctl_expiry_alerts (índice UNIQUE). Correr la
// detección muchas veces por día, o reiniciar el servidor, no vuelve a
// avisar lo mismo. Si el vencimiento cambia (se recargó el matafuego y el
// nuevo control trae otra fecha), es un vencimiento distinto y se avisará
// cuando le toque.
//
// Agrupado: los matafuegos de una misma sucursal que vencen lo mismo en el
// mismo mes llegan en UNA notificación (con el detalle de cada uno), para no
// llenar la bandeja con 15 avisos iguales el mismo día.
//
// Quiénes lo reciben (permisos del módulo Controles): Admin General,
// Directora de Operaciones y Gerente de Mantenimiento (gestionan Controles
// de todas las sucursales) + Gerente de Operaciones y Supervisor de ESA
// sucursal (ven Controles solo de sus sucursales).
//
// Se ejecuta solo, sin depender de que alguien entre a Controles: al
// arrancar el servidor y después cada 6 horas (ver startExpiryAlertsJob,
// llamado desde server.js).
// ---------------------------------------------------------------------
const db = require('./db');
const roles = require('./roles');
const R = require('./controles_rules');

// Ronda 23, punto 3.2: tercer tipo de vencimiento, la vida útil desde la
// fecha de fabricación (ABC/ABCK 20 años, BC 30 años; ver
// controles_rules.fabricationExpiry). Mismo criterio de anticipación (un
// mes) y mismo registro anti-duplicados.
const KIND_LABEL = { carga: 'carga', ph: 'prueba hidráulica', fabricacion: 'vida útil por fabricación' };

function fmtMonth(iso) {
  if (!iso) return '';
  const [y, m] = iso.split('-');
  return `${m}/${y}`;
}

async function recipientsForSucursal(sucursalId) {
  const manage = roles.CONTROLES_MANAGE_ROLES;
  const scoped = roles.CONTROLES_SCOPED_ROLES;
  const rows = await db.all(
    `SELECT DISTINCT u.id FROM users u
     LEFT JOIN user_sucursales us ON us.user_id = u.id AND us.sucursal_id = ?
     WHERE u.active = 1 AND (
       u.role IN (${manage.map(() => '?').join(',')})
       OR (u.role IN (${scoped.map(() => '?').join(',')}) AND us.sucursal_id IS NOT NULL)
     )`,
    [sucursalId, ...manage, ...scoped]
  );
  return rows.map((r) => Number(r.id));
}

// Devuelve los vencimientos "por vencer" que todavía no se avisaron.
async function findPendingAlerts(today = R.todayAR()) {
  // Último control de cada matafuego (fecha más reciente; a igual fecha, el
  // registro más nuevo).
  const rows = await db.all(
    `SELECT c.id AS check_id, c.extinguisher_id, c.sucursal_id, c.fecha_control, c.zona, c.descripcion,
            c.venc_carga, c.venc_prueba_hidr, c.situacion, e.numero, e.tipo, e.fecha_fabricacion, s.name AS sucursal_name
     FROM ctl_extinguisher_checks c
     JOIN ctl_extinguishers e ON e.id = c.extinguisher_id
     JOIN sucursales s ON s.id = c.sucursal_id
     WHERE c.id = (
       SELECT c2.id FROM ctl_extinguisher_checks c2
       WHERE c2.extinguisher_id = c.extinguisher_id
       ORDER BY (c2.fecha_control IS NULL), c2.fecha_control DESC, c2.id DESC LIMIT 1
     )`
  );
  const pending = [];
  for (const r of rows) {
    const vencimientos = [
      ['carga', R.monthDate(r.venc_carga)],
      ['ph', R.monthDate(r.venc_prueba_hidr)],
      // Sin fecha de fabricación (o tipo sin vida útil definida) -> null:
      // no se avisa nada, no se estima.
      ['fabricacion', R.fabricationExpiry(r.fecha_fabricacion, r.tipo)],
    ];
    for (const [kind, venc] of vencimientos) {
      if (!venc || R.expiryStatus(venc, today) !== 'POR VENCER') continue;
      const already = await db.get(
        'SELECT 1 FROM ctl_expiry_alerts WHERE extinguisher_id = ? AND kind = ? AND venc = ?',
        [r.extinguisher_id, kind, venc]
      );
      if (!already) pending.push({ ...r, kind, venc });
    }
  }
  return pending;
}

function isUniqueViolation(e) {
  const msg = String((e && e.message) || '');
  return !!(e && (e.code === '23505' || /UNIQUE constraint failed/i.test(msg) || /duplicate key value/i.test(msg)));
}

async function runExpiryAlerts({ today = R.todayAR(), log = false } = {}) {
  const pending = await findPendingAlerts(today);
  // Agrupar por sucursal + tipo + mes de vencimiento.
  const groups = new Map();
  for (const a of pending) {
    const k = `${a.sucursal_id}|${a.kind}|${a.venc}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  let created = 0;
  for (const items of groups.values()) {
    const first = items[0];
    items.sort((a, b) => String(a.numero).localeCompare(String(b.numero), 'es', { numeric: true }));
    const n = items.length;
    const title = n === 1
      ? `Vence la ${KIND_LABEL[first.kind]} del matafuego N° ${first.numero} · ${first.sucursal_name} (${fmtMonth(first.venc)})`
      : `Vence la ${KIND_LABEL[first.kind]} de ${n} matafuegos · ${first.sucursal_name} (${fmtMonth(first.venc)})`;
    const body = items.map((a) => {
      const ubic = [a.zona, a.descripcion].filter(Boolean).join(' · ');
      const fab = a.kind === 'fabricacion' ? ` — tipo ${a.tipo}, fabricado ${fmtMonth(R.monthDate(a.fecha_fabricacion))}` : '';
      return `• N° ${a.numero}${fab}${ubic ? ` — ${ubic}` : ''} — vence ${fmtMonth(a.venc)}`;
    }).join('\n');
    const estadoParam = { carga: 'estado_carga', ph: 'estado_ph', fabricacion: 'estado_fabricacion' }[first.kind];
    const link = n === 1
      ? `/controles.html?control=matafuegos&sucursal_id=${first.sucursal_id}&numero=${encodeURIComponent(first.numero)}`
      : `/controles.html?control=matafuegos&sucursal_id=${first.sucursal_id}&${estadoParam}=${encodeURIComponent('POR VENCER')}`;
    const recipients = await recipientsForSucursal(first.sucursal_id);
    try {
      await db.transaction(async (tx) => {
        // Primero se "reserva" cada vencimiento (UNIQUE): si otro proceso ya
        // lo avisó, esto falla y no se crea ninguna notificación repetida.
        const ids = [];
        for (const a of items) {
          const r = await tx.run(
            'INSERT INTO ctl_expiry_alerts (extinguisher_id, kind, venc, sucursal_id, check_id) VALUES (?, ?, ?, ?, ?)',
            [a.extinguisher_id, a.kind, a.venc, a.sucursal_id, a.check_id]
          );
          ids.push(r.lastInsertRowid);
        }
        if (recipients.length === 0) return; // queda registrado igual: no se reintenta cada 6 h
        const notif = await tx.run(
          "INSERT INTO notifications (sender_id, title, body, category, link_url) VALUES (NULL, ?, ?, 'vencimientos', ?)",
          [title, body, link]
        );
        for (const uid of recipients) {
          await tx.run('INSERT INTO notification_recipients (notification_id, user_id) VALUES (?, ?)', [notif.lastInsertRowid, uid]);
        }
        for (const id of ids) {
          await tx.run('UPDATE ctl_expiry_alerts SET notification_id = ? WHERE id = ?', [notif.lastInsertRowid, id]);
        }
        created += 1;
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  if (log && created) console.log(`[vencimientos] ${created} aviso(s) de vencimiento de matafuegos generado(s).`);
  return { pending: pending.length, notifications: created };
}

const SIX_HOURS = 6 * 60 * 60 * 1000;
function startExpiryAlertsJob() {
  const run = () => runExpiryAlerts({ log: true }).catch((err) => console.error('[vencimientos] error:', err.message));
  setTimeout(run, 15 * 1000).unref();
  setInterval(run, SIX_HOURS).unref();
}

module.exports = { runExpiryAlerts, findPendingAlerts, startExpiryAlertsJob };
