// Migración de las 2 lámparas sobre una base que YA tenía proyectores,
// controles y cambios (como producción): crea la Lámpara 1 de cada uno con
// sus datos actuales y agrega la Lámpara 2, vacía, solo en los NEC. Se
// simula el estado anterior borrando proy_lamparas y la marca de migración.
// Uso: SQLITE_PATH=<base de prueba nueva, propia> node v_migracion_lamparas.js
require('./guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const db = require(path.join(REPO, 'src/db'));
const schema = require(path.join(REPO, 'src/schema'));

let ok = 0; let bad = 0;
function check(label, cond, detail = '') {
  if (cond) { ok += 1; console.log('PASA  ' + label); } else { bad += 1; console.log('FALLA ' + label + (detail !== '' ? ' -> ' + JSON.stringify(detail) : '')); }
}
(async () => {
  await schema.init();
  const suc = await db.get('SELECT id FROM sucursales WHERE is_system = 0 ORDER BY id LIMIT 1');
  const eq = async (modelo, vida) => Number((await db.run('INSERT INTO proy_equipos (sucursal_id, proyector_modelo, lampara_tipo, lampara_vida_util_h) VALUES (?, ?, ?, ?)', [suc.id, modelo, '4000 W', vida])).lastInsertRowid);
  const nec = await eq('NEC NC3200S', 3000); const barco = await eq('Barco DP2K-32B', 1500); const sinDatos = await eq('Christie CP2220', null);
  const cambio = Number((await db.run('INSERT INTO proy_lampara_cambios (equipo_id, sucursal_id, fecha, potencia, vida_util_h, horas_iniciales) VALUES (?, ?, ?, ?, ?, ?)', [nec, suc.id, '2026-10-01', '4000 W', 3000, 0])).lastInsertRowid);
  await db.run('INSERT INTO proy_lampara_controles (equipo_id, sucursal_id, fecha, horas, cambio_id) VALUES (?, ?, ?, ?, ?)', [nec, suc.id, '2026-11-01', 900, cambio]);
  await db.run('INSERT INTO proy_lampara_controles (equipo_id, sucursal_id, fecha, horas, cambio_id) VALUES (?, ?, ?, ?, ?)', [nec, suc.id, '2026-12-01', 1820, cambio]);
  await db.run('INSERT INTO proy_lampara_controles (equipo_id, sucursal_id, fecha, horas) VALUES (?, ?, ?, ?)', [barco, suc.id, '2026-12-01', 640]);
  // Estado "de antes": sin filas de lámparas y sin la marca.
  await db.run('DELETE FROM proy_lamparas'); await db.run("DELETE FROM schema_migrations WHERE name = 'proy_lamparas_v1'");
  await schema.init();
  const filas = async (id) => db.all('SELECT numero, potencia, vida_util_horas, horas_actuales, fecha_instalacion FROM proy_lamparas WHERE proyector_id = ? ORDER BY numero', [id]);
  const n = await filas(nec); const b = await filas(barco); const s = await filas(sinDatos);
  check('NEC: Lámpara 1 con sus datos actuales (vida útil, horas del último control y fecha del cambio)', n.length === 2 && Number(n[0].vida_util_horas) === 3000 && Number(n[0].horas_actuales) === 1820 && n[0].fecha_instalacion === '2026-10-01' && n[0].potencia === '4000 W', n);
  check('NEC: Lámpara 2 vacía, para completar (no se inventa ningún dato)', n[1].numero === 2 && n[1].vida_util_horas === null && n[1].horas_actuales === null && n[1].fecha_instalacion === null && n[1].potencia === null, n[1]);
  check('las demás marcas quedan con 1 lámpara, con sus datos', b.length === 1 && Number(b[0].horas_actuales) === 640 && Number(b[0].vida_util_horas) === 1500 && s.length === 1 && s[0].vida_util_horas === null && s[0].horas_actuales === null, [b, s]);
  const controles = await db.all('SELECT DISTINCT lampara_numero FROM proy_lampara_controles'); const cambios = await db.all('SELECT DISTINCT lampara_numero FROM proy_lampara_cambios');
  check('los controles y cambios que ya había quedan como de la Lámpara 1; no se pierde ninguno', controles.length === 1 && Number(controles[0].lampara_numero) === 1 && Number(cambios[0].lampara_numero) === 1 && (await db.get('SELECT COUNT(*) AS n FROM proy_lampara_controles')).n === 3);
  await schema.init(); await schema.init();
  check('idempotente: correr la migración otra vez no duplica nada', (await db.get('SELECT COUNT(*) AS n FROM proy_lamparas')).n === 4 && (await db.get("SELECT COUNT(*) AS n FROM schema_migrations WHERE name = 'proy_lamparas_v1'")).n === 1);
  const idx = (await db.all("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'proy_lampara_controles'")).map((r) => r.name);
  check('el índice único de controles pasa a ser por equipo, lámpara y fecha', idx.includes('proy_lampara_controles_lamp_uidx') && !idx.includes('proy_lampara_controles_uidx'), idx);
  await db.run('INSERT INTO proy_lampara_controles (equipo_id, sucursal_id, lampara_numero, fecha, horas) VALUES (?, ?, 2, ?, ?)', [nec, suc.id, '2026-12-01', 10]);
  let repetido = false; try { await db.run('INSERT INTO proy_lampara_controles (equipo_id, sucursal_id, lampara_numero, fecha, horas) VALUES (?, ?, 2, ?, ?)', [nec, suc.id, '2026-12-01', 11]); } catch { repetido = true; }
  check('admite un control de cada lámpara el mismo día, pero no dos de la misma', repetido);
  console.log(`\nRESULTADO migración de lámparas: ${ok} pasan, ${bad} fallan`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
