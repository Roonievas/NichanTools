const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');
const audit = require('../audit');

// Backup manual: el Administrador General puede descargar un JSON con
// todos los datos. Es la red de seguridad para cuando se usa el motor
// SQLite en un hosting gratuito sin disco persistente (ver README).
function register(router) {
  router.get('/api/backup', async (req, res) => {
    const user = requireRole(req, res, roles.ADMIN_ROLES);
    if (!user) return;
    const [
      areas, sucursales, users, tasks, task_assignees, subtasks, task_images, task_comments,
      objectives, sub_objectives, evaluations, user_areas, user_sucursales, personal_tasks,
      notifications, notification_recipients, notification_replies, maintenance_reports,
    ] = await Promise.all([
      db.all('SELECT * FROM areas'),
      db.all('SELECT * FROM sucursales'),
      db.all('SELECT id, name, username, role, active FROM users'),
      db.all('SELECT * FROM tasks'),
      db.all('SELECT * FROM task_assignees'),
      db.all('SELECT * FROM subtasks'),
      db.all('SELECT * FROM task_images'),
      db.all('SELECT * FROM task_comments'),
      db.all('SELECT * FROM objectives'),
      db.all('SELECT * FROM sub_objectives'),
      db.all('SELECT * FROM evaluations'),
      db.all('SELECT * FROM user_areas'),
      db.all('SELECT * FROM user_sucursales'),
      db.all('SELECT * FROM personal_tasks'),
      db.all('SELECT * FROM notifications'),
      db.all('SELECT * FROM notification_recipients'),
      db.all('SELECT * FROM notification_replies'),
      db.all('SELECT * FROM maintenance_reports'),
    ]);
    const dump = {
      exported_at: new Date().toISOString(),
      areas, sucursales, users, tasks, task_assignees, subtasks, task_images, task_comments,
      objectives, sub_objectives, evaluations, user_areas, user_sucursales, personal_tasks,
      notifications, notification_recipients, notification_replies, maintenance_reports,
    };
    await audit.log(req, { action: 'data_export', targetType: 'backup', detail: 'descargó el respaldo completo (JSON)' });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="backup-${Date.now()}.json"`,
    });
    res.end(JSON.stringify(dump, null, 2));
  });
}

module.exports = { register };
