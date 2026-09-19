const db = require('../db');
const { requireRole } = require('../middleware/auth');

// Backup manual: el gerente puede descargar un JSON con todos los datos.
// Es la red de seguridad para cuando se usa el motor SQLite en un hosting
// gratuito sin disco persistente (ver README).
function register(router) {
  router.get('/api/backup', async (req, res) => {
    const user = requireRole(req, res, ['gerente']);
    if (!user) return;
    const [areas, users, tasks, objectives, sub_objectives, evaluations, user_areas] = await Promise.all([
      db.all('SELECT * FROM areas'),
      db.all('SELECT id, name, username, role, active FROM users'),
      db.all('SELECT * FROM tasks'),
      db.all('SELECT * FROM objectives'),
      db.all('SELECT * FROM sub_objectives'),
      db.all('SELECT * FROM evaluations'),
      db.all('SELECT * FROM user_areas'),
    ]);
    const dump = { exported_at: new Date().toISOString(), areas, users, tasks, objectives, sub_objectives, evaluations, user_areas };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="backup-${Date.now()}.json"`,
    });
    res.end(JSON.stringify(dump, null, 2));
  });
}

module.exports = { register };
