// Red de seguridad: si una columna con clave foránea a users NO estuviera en
// la lista de historial, la base rechaza el borrado y la ruta tiene que
// responder 409 (no 500). Se simula vaciando HISTORIAL en este proceso.
// Corre sobre una COPIA de la base de prueba (run-all.sh la arma) y levanta
// su propio servidor en este proceso.
require('./guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const H = require(path.join(REPO, 'src/user-history'));
H.HISTORIAL.length = 0;
require(path.join(REPO, 'src/server.js'));
const BASE = process.env.BASE || 'http://localhost:3997';
(async () => {
  for (let i = 0; i < 30; i++) { try { await fetch(BASE + '/login.html'); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const lr = await fetch(BASE + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 't_admin_general', password: process.env.TEST_PASSWORD || 'PruebaSegura2026' }) });
  const cookie = (lr.headers.get('set-cookie') || '').split(';')[0];
  const users = await (await fetch(BASE + '/api/users', { headers: { Cookie: cookie } })).json();
  const id = users.find((u) => u.username === 'ej_para_fk').id;
  const r = await fetch(BASE + '/api/users/' + id, { method: 'DELETE', headers: { Cookie: cookie } });
  const b = await r.json();
  const still = (await (await fetch(BASE + '/api/users', { headers: { Cookie: cookie } })).json()).some((u) => u.username === 'ej_para_fk');
  const ok = r.status === 409 && b.con_historial && still;
  console.log(ok ? 'PASA ' : 'FALLA', 'rechazo por clave foránea (columna fuera de la lista): 409, no 500, y el usuario sigue', r.status, JSON.stringify(b));
  process.exit(ok ? 0 : 1);
})();
