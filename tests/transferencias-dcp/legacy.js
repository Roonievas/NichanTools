// Deja la base de prueba como una base ANTERIOR a este cambio: productos
// cargados a mano (sin código) que ya estaban en planillas, con
// stock, un conteo de Candy de ayer, y sin las asignaciones por planilla
// (se borra la marca de la migración para que el servidor la corra al
// arrancar, como va a pasar en producción).
// Uso: SQLITE_PATH=<base de prueba> node legacy.js
require('../inventario/guard');
const path = require('node:path');
const REPO = path.resolve(__dirname, '../..');
const db = require(path.join(REPO, 'src/db'));
const U = require(path.join(REPO, 'public/js/proyeccion-util'));
const { todayAR } = require(path.join(REPO, 'src/controles_rules'));

(async () => {
  const suc = await db.get("SELECT id FROM sucursales WHERE name = 'Ruta 20'");
  const pl = async (n) => db.get('SELECT * FROM inv_planillas WHERE sucursal_id = ? AND nombre = ?', [suc.id, n]);
  const deposito = await pl('Depósito'); const candy = await pl('Candy arriba'); const gaveta = await pl('Gaveta 1');
  const prod = async (nombre, categoria) => {
    const r = await db.run('INSERT INTO inv_productos (nombre, nombre_norm, categoria, unidad) VALUES (?, ?, ?, ?)', [nombre, U.normBusqueda(nombre), categoria, 'un.']);
    return Number(r.lastInsertRowid);
  };
  const item = (p, id, c) => db.run('INSERT INTO inv_planilla_items (planilla_id, producto_id, cantidad) VALUES (?, ?, ?)', [p.id, id, c]);
  const baldes = await prod('Baldes', 'Descartables'); const vasos = await prod('Vasos 32 oz', 'Descartables'); const tapas = await prod('Tapas', 'Descartables');
  await item(deposito, baldes, 1200); await item(deposito, vasos, 500); await item(deposito, tapas, 80);
  await item(gaveta, vasos, 60);
  await item(candy, baldes, 0); await item(candy, vasos, 0);
  // Conteo de ayer en Candy arriba (anterior a las transferencias: sin "ingresó").
  const ayer = U.sumarDias(todayAR(), -1);
  const c = await db.run('INSERT INTO inv_conteos (planilla_id, sucursal_id, fecha, guardado_en) VALUES (?, ?, ?, ?)', [candy.id, suc.id, ayer, new Date(Date.now() - 86400000).toISOString()]);
  await db.run('INSERT INTO inv_conteo_items (conteo_id, producto_id, cantidad) VALUES (?, ?, ?)', [c.lastInsertRowid, baldes, 100]);
  await db.run('INSERT INTO inv_conteo_items (conteo_id, producto_id, cantidad) VALUES (?, ?, ?)', [c.lastInsertRowid, vasos, 40]);
  // Como en una base de antes del cambio: sin asignaciones y sin la marca.
  await db.run('DELETE FROM inv_planilla_productos');
  await db.run("DELETE FROM schema_migrations WHERE name = 'inv_planilla_productos_backfill_v1'");
  console.log('ok base anterior al cambio: 3 productos sin código en Ruta 20');
})().catch((e) => { console.error(e); process.exit(1); });
