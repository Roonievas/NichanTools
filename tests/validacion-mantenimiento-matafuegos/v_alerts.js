// Avisos de vencimiento por fabricación: se ejecuta la detección real
// (src/controles_alerts.js) contra la base de prueba, dos veces, y se mira
// el resultado en la base. Uso: SQLITE_PATH=... node v_alerts.js [repo]
require('./guard'); // solo base SQLite de prueba
const path = require('node:path');
const repo = process.argv[2] || path.resolve(__dirname, '../..');
const db = require(path.join(repo, 'src/db'));
const alerts = require(path.join(repo, 'src/controles_alerts'));
const out = [];
const check = (id, desc, ok, detail) => { out.push(ok); console.log(`${ok ? 'PASA' : 'FALLA'} | ${id} | ${desc} | ${JSON.stringify(detail)}`); };
(async () => {
  const before = await db.get("SELECT COUNT(*) AS n FROM notifications WHERE category = 'vencimientos'");
  const r1 = await alerts.runExpiryAlerts();
  const r2 = await alerts.runExpiryAlerts();
  const fab = await db.all(`SELECT e.numero, a.venc, a.notification_id FROM ctl_expiry_alerts a JOIN ctl_extinguishers e ON e.id = a.extinguisher_id WHERE a.kind = 'fabricacion' ORDER BY e.numero`);
  const nums = fab.map((x) => x.numero);
  check('A3-d', 'Aviso por fabricación para los que vencen en 01/2027 (incluye BC fabricado en 1997, 30 años)', JSON.stringify(nums) === JSON.stringify(['V-ABC', 'V-ABCK', 'V-AK', 'V-BC97', 'V-C3']), nums);
  check('A3-e', 'Sin aviso por fabricación: vencido (V-ABC97), vigentes (V-C3B; BC y B-C de 2007 que vencen en 2037), sin fecha (V-SINFAB), tipo sin vida útil (V-HIST1)',
    !nums.some((n) => ['V-ABC97', 'V-C3B', 'V-BC', 'V-HIST2', 'V-SINFAB', 'V-HIST1'].includes(n)), nums);
  const dupRows = await db.all("SELECT extinguisher_id, kind, venc, COUNT(*) c FROM ctl_expiry_alerts GROUP BY extinguisher_id, kind, venc HAVING COUNT(*) > 1");
  check('A3-f', 'Sin duplicados en el registro de avisos', dupRows.length === 0, dupRows);
  check('A3-g', 'Segunda ejecución no genera avisos nuevos', r2.notifications === 0 && r2.pending === 0, { primera: r1, segunda: r2 });
  const notifIds = [...new Set(fab.map((x) => x.notification_id))];
  check('A3-h', 'Agrupado: una sola notificación para los 5 (misma sucursal, mismo mes)', notifIds.length === 1 && notifIds[0], notifIds);
  const n = notifIds[0] ? await db.get('SELECT title, body, category, link_url FROM notifications WHERE id = ?', [notifIds[0]]) : null;
  check('A3-i', 'Texto del aviso: título con "vida útil por fabricación", detalle con tipo y fecha de fabricación', n && /vida útil por fabricación/.test(n.title) && /tipo ABC, fabricado 01\/2007/.test(n.body) && n.category === 'vencimientos',
    n && { title: n.title, body: n.body.split('\n')[0], link: n.link_url });
  const rec = notifIds[0] ? await db.all('SELECT u.role FROM notification_recipients r JOIN users u ON u.id = r.user_id WHERE r.notification_id = ? ORDER BY u.role', [notifIds[0]]) : [];
  const rr = rec.map((x) => x.role);
  check('A3-j', 'Destinatarios: roles de Controles (gestión + gerente_operaciones/supervisor de la sucursal); no staff',
    ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'].every((x) => rr.includes(x)) && !rr.some((x) => x.startsWith('staff')), rr);
  const after = await db.get("SELECT COUNT(*) AS n FROM notifications WHERE category = 'vencimientos'");
  console.log('notificaciones vencimientos antes/después de este script:', before.n, after.n);
  console.log('RESUMEN', out.filter(Boolean).length + '/' + out.length);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
