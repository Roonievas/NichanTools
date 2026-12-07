// Mide cada pedido que hacen las pantallas principales: mediana de 3 corridas
// (ms), tamaño de la respuesta y cantidad de consultas (del log LOG_SLOW=1).
// Uso: BASE=http://localhost:PUERTO LOG=<log del servidor> OUT=<json> node medir.js
const fs = require('node:fs');
const http = require('node:http');
const { login, BASE } = require('../proyeccion/client');
const hoy = new Date().toISOString().slice(0, 10);
const mes = hoy.slice(0, 7);
const hace = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const RUTAS = [
  ['admin', '/api/me'], ['admin', '/api/settings'], ['admin', '/api/users'], ['admin', '/api/sucursales'],
  ['admin', '/api/tasks'], ['admin', '/api/tasks?is_personal=1'], ['admin', '/api/maintenance'],
  ['admin', '/api/personal-objectives'], ['admin', `/api/personal-objectives/tendencia?month=${mes}`], ['admin', '/api/objectives'], ['admin', '/api/objective-evaluations'],
  ['admin', '/api/notifications'], ['admin', '/api/notifications/sent'], ['admin', '/api/notifications/recipients-options'],
  ['admin', `/api/rutinas/today?sucursal_id=1`], ['admin', `/api/rutinas/instances?sucursal_id=1&from=${hace(7)}&to=${hoy}`], ['admin', '/api/rutinas/templates'],
  ['admin', `/api/ranking?month=${mes}`], ['admin', `/api/calendar-events?year=${hoy.slice(0, 4)}&month=${Number(hoy.slice(5, 7))}`],
  ['admin', `/api/reports/data?module=operaciones&from=${hace(40)}&to=${hoy}`], ['admin', `/api/reports/data?module=objetivos&from=${hace(40)}&to=${hoy}`],
  ['admin', `/api/reports/data?module=mantenimiento&from=${hace(40)}&to=${hoy}`], ['admin', '/api/reports/data?module=rutinas'],
  ['admin', '/api/proyeccion/meta'], ['admin', '/api/proyeccion/inicio?sucursal_id=1'], ['admin', '/api/proyeccion/servidores?sucursal_id=1'], ['admin', '/api/proyeccion/equipos?sucursal_id=1'],
  ['admin', '/api/inventario/meta'], ['admin', '/api/inventario/inicio?sucursal_id=1'], ['admin', '/api/inventario/stock?sucursal_id=1'],
  ['admin', '/api/controles/meta'], ['admin', '/api/controles/matafuegos'], ['admin', '/api/audit-log'],
  ['sup', '/api/tasks'], ['sup', '/api/personal-objectives'], ['sup', '/api/maintenance'], ['sup', '/api/rutinas/today?sucursal_id=3'],
  ['staff', '/api/tasks'], ['staff', '/api/personal-objectives'], ['staff', '/api/notifications'],
];
// Bytes que viajan por la red (con compresión, como los pide un navegador).
function bytesEnRed(url, cookie) {
  return new Promise((resolve) => {
    http.get(url, { headers: { Cookie: cookie, 'Accept-Encoding': 'gzip' } }, (res) => { let n = 0; res.on('data', (c) => { n += c.length; }); res.on('end', () => resolve(n)); }).on('error', () => resolve(null));
  });
}
(async () => {
  const ses = { admin: await login('t_admin_general'), sup: await login('t_supervisor'), staff: await login('t_staff_operaciones') };
  const out = [];
  for (const [quien, ruta] of RUTAS) {
    const ms = []; let bytes = 0; let status = 0;
    for (let i = 0; i < 3; i++) {
      const t = process.hrtime.bigint();
      const r = await fetch(BASE + ruta, { headers: { Cookie: ses[quien].cookie } });
      const buf = await r.arrayBuffer();
      ms.push(Number(process.hrtime.bigint() - t) / 1e6); bytes = buf.byteLength; status = r.status;
    }
    ms.sort((a, b) => a - b);
    const red = await bytesEnRed(BASE + ruta, ses[quien].cookie);
    out.push({ quien, ruta: ruta.replace(/\d{4}-\d{2}-\d{2}/g, 'F').replace(/month=\d{4}-\d{2}/, 'month=M'), status, ms: Math.round(ms[1]), kb: Math.round(bytes / 102.4) / 10, kbRed: red == null ? null : Math.round(red / 102.4) / 10 });
  }
  // Consultas por pedido: última línea del log para cada ruta, en orden.
  if (process.env.LOG && fs.existsSync(process.env.LOG)) {
    const lineas = fs.readFileSync(process.env.LOG, 'utf8').split('\n').filter((l) => l.startsWith('[req] GET')).slice(-RUTAS.length * 4);
    out.forEach((o, i) => { const m = / q=(\d+) /.exec(lineas[i * 4 + 2] || ''); o.q = m ? Number(m[1]) : null; });
  }
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(out, null, 1));
  for (const o of out) console.log(`${String(o.ms).padStart(6)} ms  q=${String(o.q).padStart(4)}  ${String(o.kb).padStart(9)} KB  red ${String(o.kbRed).padStart(8)} KB  ${o.status}  ${o.quien.padEnd(5)} ${o.ruta}`);
})().catch((e) => { console.error(e); process.exit(1); });
