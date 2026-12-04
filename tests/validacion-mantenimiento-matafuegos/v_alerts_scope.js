// Destinatarios con alcance por sucursal: el Gerente de Operaciones deja de
// tener asignada Alto Verde (id 3) y se carga ahí un matafuego por vencer.
require('./guard'); // solo base SQLite de prueba
const path = require('node:path');
const repo = process.argv[2] || path.resolve(__dirname, '../..');
const db = require(path.join(repo, 'src/db'));
const alerts = require(path.join(repo, 'src/controles_alerts'));
const { login } = require('./client');
(async () => {
  const go = await db.get("SELECT id FROM users WHERE username = 't_gerente_operaciones'");
  await db.run('DELETE FROM user_sucursales WHERE user_id = ? AND sucursal_id = 3', [go.id]);
  const gm = await login('t_gerente_mantenimiento');
  const x = await gm.post('/api/controles/matafuegos', { sucursal_id: 3, numero: 'V-AV1', tipo: 'AK', fecha_control: '2026-12-01', situacion: 'EN UBICACIÓN', fecha_fabricacion: '2007-01' });
  const r = await alerts.runExpiryAlerts();
  const a = await db.get("SELECT a.notification_id FROM ctl_expiry_alerts a JOIN ctl_extinguishers e ON e.id = a.extinguisher_id WHERE e.numero = 'V-AV1' AND a.kind = 'fabricacion'");
  const rec = a ? (await db.all('SELECT u.role FROM notification_recipients r JOIN users u ON u.id = r.user_id WHERE r.notification_id = ? ORDER BY u.role', [a.notification_id])).map((y) => y.role) : [];
  const ok = x.status === 200 && a && !rec.includes('gerente_operaciones') && rec.includes('supervisor') && rec.includes('gerente_mantenimiento');
  console.log(`${ok ? 'PASA' : 'FALLA'} | A3-k | Gerente de Operaciones sin esa sucursal NO recibe el aviso; Supervisor asignado y gestión sí | ${JSON.stringify({ alta: x.status, run: r, destinatarios: rec })}`);
  // Visible en la bandeja (API) del Gerente de Mantenimiento.
  const inbox = await gm.get('/api/notifications');
  const list = Array.isArray(inbox.body) ? inbox.body : (inbox.body && (inbox.body.items || inbox.body.notifications || inbox.body.received)) || [];
  const seen = list.filter((n) => n.category === 'vencimientos').map((n) => n.title);
  console.log(`${seen.length >= 2 ? 'PASA' : 'FALLA'} | A3-l | Los avisos aparecen en la bandeja del Gerente de Mantenimiento (API) | ${JSON.stringify({ status: inbox.status, avisos: seen })}`);
})().catch((e) => { console.error('ERROR', e); process.exit(1); });
