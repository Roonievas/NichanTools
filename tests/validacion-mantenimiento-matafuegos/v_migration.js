// Prueba B-k: la migración ronda24_mf_tipo_opciones sobre una base con
// datos previos. Pasa a archivo los comandos que se corrieron en línea el
// 04/12/2026: se trabaja sobre una COPIA de la base de prueba, se borra la
// marca de la migración, se altera el catálogo a propósito, se corre
// schema.init() y se verifica el resultado.
// Uso: SQLITE_PATH=<copia descartable> node v_migration.js
//      (run-all.sh crea la copia: salida/mig.db)
require('./guard');
const path = require('node:path');
const repo = path.resolve(__dirname, '../..');
const db = require(path.join(repo, 'src/db'));
const schema = require(path.join(repo, 'src/schema'));
const count = async (sql) => Number((await db.get(sql)).c);
(async () => {
  await db.run("DELETE FROM schema_migrations WHERE name = 'ronda24_mf_tipo_opciones'");
  await db.run("UPDATE ctl_catalog_items SET active = 1 WHERE catalog = 'mf_tipo'");
  await db.run("UPDATE ctl_catalog_items SET active = 0 WHERE catalog = 'mf_tipo' AND value IN ('AK','C3')");
  const prev = (await db.all("SELECT value || ':' || active AS v FROM ctl_catalog_items WHERE catalog = 'mf_tipo' ORDER BY sort_order")).map((r) => r.v);
  console.log('estado previo simulado:', prev.join(' '));
  const before = [await count('SELECT COUNT(*) c FROM ctl_extinguishers'), await count('SELECT COUNT(*) c FROM ctl_extinguisher_checks'), await count('SELECT COUNT(*) c FROM ctl_catalog_items')];
  const tiposBefore = (await db.all('SELECT DISTINCT tipo FROM ctl_extinguishers ORDER BY tipo')).map((r) => r.tipo);
  console.log('equipos/controles/catálogo antes:', before.join(' '));
  await schema.init();
  const act = (await db.all("SELECT value FROM ctl_catalog_items WHERE catalog = 'mf_tipo' AND active = 1 ORDER BY sort_order")).map((r) => r.value);
  const after = [await count('SELECT COUNT(*) c FROM ctl_extinguishers'), await count('SELECT COUNT(*) c FROM ctl_extinguisher_checks'), await count('SELECT COUNT(*) c FROM ctl_catalog_items')];
  const tiposAfter = (await db.all('SELECT DISTINCT tipo FROM ctl_extinguishers ORDER BY tipo')).map((r) => r.tipo);
  // Mismo criterio de aprobación que en la validación original (lista de
  // activas); los conteos y tipos se informan para comparar a ojo.
  const ok = JSON.stringify(act) === JSON.stringify(['ABC', 'BC', 'A-B-C-K', 'AK', 'C3']);
  console.log(`${ok ? 'PASA' : 'FALLA'} | B-k | Migración sobre base con datos previos: quedan activas exactamente las 5, en orden | ${JSON.stringify(act)}`);
  console.log('equipos/controles/catálogo después:', after.join(' '), '| tipos de equipos antes:', tiposBefore.join(','), '| después:', tiposAfter.join(','));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
