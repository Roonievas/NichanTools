// ---------------------------------------------------------------------
// Módulo Inventario: tablas inv_* y planillas iniciales de cada complejo.
//
// Mismo criterio que el resto de las migraciones: todo aditivo e
// idempotente (corre en cada arranque), igual en SQLite y Postgres, y la
// carga inicial corre una sola vez por complejo (schema_migrations). No se
// borra ninguna tabla, columna ni dato.
//
// El rol staff_inventario se suma al CHECK de users.role en
// schema_proyeccion.js (migrateRoleProyeccionista agrega todos los roles de
// roles.ROLES que falten), que corre antes que este archivo.
//
// Convenciones: prefijo inv_; fechas de negocio como texto AAAA-MM-DD (hora
// de Argentina); booleanos INTEGER 0/1; cantidades REAL / DOUBLE PRECISION
// (hay productos por peso: "2,86 kg"); quién y cuándo en cada fila.
// Las tablas sin columna "id" (inv_planilla_items, inv_conteo_items) no
// necesitan declararse: src/db.js consulta al catálogo si la tabla tiene id.
// ---------------------------------------------------------------------
const db = require('./db');
const { ddl, addColumnIfMissing } = require('./schema_ronda22');
const U = require('../public/js/proyeccion-util');

async function migrationApplied(name) {
  return !!(await db.get('SELECT 1 FROM schema_migrations WHERE name = ?', [name]));
}
async function markMigrationApplied(name) {
  await db.run('INSERT INTO schema_migrations (name) VALUES (?)', [name]);
}

async function createTables(isPg) {
  const { idType, ts, now } = ddl(isPg);
  const num = isPg ? 'DOUBLE PRECISION' : 'REAL';
  const userRef = 'INTEGER REFERENCES users(id) ON DELETE SET NULL';
  const sucRef = 'INTEGER NOT NULL REFERENCES sucursales(id)';
  await db.exec(`
    CREATE TABLE IF NOT EXISTS inv_planillas (
      id ${idType},
      sucursal_id ${sucRef},
      nombre TEXT NOT NULL,
      tipo TEXT NOT NULL DEFAULT 'persistente' CHECK (tipo IN ('diaria','persistente')),
      clase TEXT NOT NULL DEFAULT 'sector',
      orden INTEGER NOT NULL DEFAULT 0,
      activa INTEGER NOT NULL DEFAULT 1,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS inv_planillas_suc_idx ON inv_planillas(sucursal_id, orden);

    CREATE TABLE IF NOT EXISTS inv_productos (
      id ${idType},
      nombre TEXT NOT NULL,
      nombre_norm TEXT NOT NULL,
      categoria TEXT NOT NULL DEFAULT 'Insumos',
      unidad TEXT NOT NULL DEFAULT 'un.',
      codigo_externo TEXT,
      minimo ${num},
      activo INTEGER NOT NULL DEFAULT 1,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_productos_nombre_uidx ON inv_productos(nombre_norm);
    CREATE INDEX IF NOT EXISTS inv_productos_codigo_idx ON inv_productos(codigo_externo);

    CREATE TABLE IF NOT EXISTS inv_planilla_items (
      planilla_id INTEGER NOT NULL REFERENCES inv_planillas(id) ON DELETE CASCADE,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      cantidad ${num} NOT NULL DEFAULT 0,
      actualizado_por ${userRef},
      actualizado_en ${ts},
      PRIMARY KEY (planilla_id, producto_id)
    );

    CREATE TABLE IF NOT EXISTS inv_conteos (
      id ${idType},
      planilla_id INTEGER NOT NULL REFERENCES inv_planillas(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      fecha TEXT NOT NULL,
      guardado_por ${userRef},
      guardado_en ${ts},
      corregido_por ${userRef},
      corregido_en ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_conteos_uidx ON inv_conteos(planilla_id, fecha);
    CREATE INDEX IF NOT EXISTS inv_conteos_suc_idx ON inv_conteos(sucursal_id, fecha);

    CREATE TABLE IF NOT EXISTS inv_conteo_items (
      conteo_id INTEGER NOT NULL REFERENCES inv_conteos(id) ON DELETE CASCADE,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      cantidad ${num} NOT NULL DEFAULT 0,
      PRIMARY KEY (conteo_id, producto_id)
    );

    CREATE TABLE IF NOT EXISTS inv_cambios (
      id ${idType},
      planilla_id INTEGER NOT NULL REFERENCES inv_planillas(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      producto_id INTEGER REFERENCES inv_productos(id) ON DELETE SET NULL,
      tipo TEXT NOT NULL,
      antes ${num},
      despues ${num},
      motivo TEXT,
      fecha TEXT NOT NULL,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS inv_cambios_planilla_idx ON inv_cambios(planilla_id, id);
    CREATE INDEX IF NOT EXISTS inv_cambios_suc_idx ON inv_cambios(sucursal_id, fecha);

    CREATE TABLE IF NOT EXISTS inv_lotes (
      id ${idType},
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      sucursal_id ${sucRef},
      planilla_id INTEGER REFERENCES inv_planillas(id) ON DELETE SET NULL,
      fecha_venc TEXT NOT NULL,
      cantidad ${num} NOT NULL DEFAULT 0,
      nota TEXT,
      estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','desperdicio','agotado')),
      cerrado_por ${userRef},
      cerrado_en ${ts},
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS inv_lotes_suc_idx ON inv_lotes(sucursal_id, estado, fecha_venc);

    CREATE TABLE IF NOT EXISTS inv_desperdicios (
      id ${idType},
      sucursal_id ${sucRef},
      fecha TEXT NOT NULL,
      hora TEXT,
      producto_id INTEGER REFERENCES inv_productos(id) ON DELETE SET NULL,
      producto_texto TEXT NOT NULL,
      cantidad ${num} NOT NULL,
      unidad TEXT NOT NULL DEFAULT 'un.',
      categoria TEXT,
      clasificacion TEXT NOT NULL DEFAULT 'insumo',
      motivo TEXT NOT NULL DEFAULT 'Otro',
      nota TEXT,
      en_planilla_fisica INTEGER NOT NULL DEFAULT 0,
      lote_id INTEGER REFERENCES inv_lotes(id) ON DELETE SET NULL,
      cargado_por ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS inv_desperdicios_suc_idx ON inv_desperdicios(sucursal_id, fecha);

    CREATE TABLE IF NOT EXISTS inv_carpetas (
      id ${idType},
      sucursal_id ${sucRef},
      nombre TEXT NOT NULL,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS inv_carpetas_suc_idx ON inv_carpetas(sucursal_id);

    CREATE TABLE IF NOT EXISTS inv_notas (
      id ${idType},
      sucursal_id ${sucRef},
      carpeta_id INTEGER REFERENCES inv_carpetas(id) ON DELETE SET NULL,
      titulo TEXT NOT NULL,
      texto TEXT,
      busqueda TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT 'azul',
      fijada INTEGER NOT NULL DEFAULT 0,
      adjunto_data_url TEXT,
      adjunto_nombre TEXT,
      autor_id ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS inv_notas_suc_idx ON inv_notas(sucursal_id, fijada);

    CREATE TABLE IF NOT EXISTS inv_avisos (
      clave TEXT PRIMARY KEY,
      sucursal_id INTEGER REFERENCES sucursales(id) ON DELETE CASCADE,
      notification_id INTEGER,
      created_at ${ts} DEFAULT ${now}
    );
  `);
}

// ---------------------------------------------------------------------
// Planillas iniciales de cada complejo (una sola vez por complejo).
// Todas las "Candy" son diarias; el resto se mantiene. Carpetas de Notas
// iniciales: Faltantes, Pedidos y Recuentos.
// ---------------------------------------------------------------------
const G = ['Gaveta 1', 'Gaveta 2', 'Gaveta 3', 'Gaveta 4'];
const PLANILLAS_INICIALES = {
  'alto verde': ['Proyección', ...G, 'Cocina', 'Candy'],
  'ruta 20': ['Candy arriba', 'Candy abajo', ...G, 'Depósito'],
  salsipuedes: ['Depósito', ...G, 'Candy'],
  '60 cuadras': ['Depósito', ...G, 'Candy'],
  'alta gracia': ['Depósito', ...G, 'Candy'],
};
function clasePlanilla(nombre) {
  if (/^candy/i.test(nombre)) return 'candy';
  if (/^gaveta/i.test(nombre)) return 'gaveta';
  return 'sector';
}

async function seedPlanillas() {
  const sucursales = await db.all('SELECT id, name FROM sucursales WHERE is_system = 0');
  for (const s of sucursales) {
    const lista = PLANILLAS_INICIALES[String(s.name).trim().toLowerCase()];
    if (!lista) continue;
    const MIGRATION = `inv_planillas_seed_v1:${s.id}`;
    if (await migrationApplied(MIGRATION)) continue;
    let orden = 0;
    for (const nombre of lista) {
      orden += 1;
      const ya = await db.get('SELECT 1 AS x FROM inv_planillas WHERE sucursal_id = ? AND nombre = ?', [s.id, nombre]);
      if (ya) continue;
      const clase = clasePlanilla(nombre);
      await db.run('INSERT INTO inv_planillas (sucursal_id, nombre, tipo, clase, orden) VALUES (?, ?, ?, ?, ?)', [s.id, nombre, clase === 'candy' ? 'diaria' : 'persistente', clase, orden]);
    }
    for (const carpeta of ['Faltantes', 'Pedidos', 'Recuentos']) {
      const ya = await db.get('SELECT 1 AS x FROM inv_carpetas WHERE sucursal_id = ? AND nombre = ?', [s.id, carpeta]);
      if (!ya) await db.run('INSERT INTO inv_carpetas (sucursal_id, nombre) VALUES (?, ?)', [s.id, carpeta]);
    }
    await markMigrationApplied(MIGRATION);
  }
}

// ---------------------------------------------------------------------
// Pedidos (vendido vs. pedido vs. recibido) y unidades por caja.
//  - inv_productos suma proveedor y unidades: se cuenta por (unidad_stock),
//    se pide por (unidad_compra), unidades por caja (factor_compra) y rinde
//    para la venta (factor_venta). Todo opcional: sin factor no hay sugerido.
//  - Proveedores iniciales (una sola vez): Arcor, Quento, Coca-Cola, Limpieza.
// ---------------------------------------------------------------------
const PROVEEDORES_INICIALES = ['Arcor', 'Quento', 'Coca-Cola', 'Limpieza'];

async function migratePedidos(isPg) {
  const { idType, ts, now } = ddl(isPg);
  const num = isPg ? 'DOUBLE PRECISION' : 'REAL';
  const userRef = 'INTEGER REFERENCES users(id) ON DELETE SET NULL';
  const sucRef = 'INTEGER NOT NULL REFERENCES sucursales(id)';
  await db.exec(`
    CREATE TABLE IF NOT EXISTS inv_proveedores (
      id ${idType},
      nombre TEXT NOT NULL,
      nombre_norm TEXT NOT NULL,
      sucursal_id INTEGER REFERENCES sucursales(id),
      dia_pedido TEXT,
      contacto TEXT,
      activo INTEGER NOT NULL DEFAULT 1,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS inv_proveedores_idx ON inv_proveedores(nombre_norm);

    CREATE TABLE IF NOT EXISTS inv_ventas (
      id ${idType},
      sucursal_id ${sucRef},
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      semana TEXT NOT NULL,
      cantidad ${num} NOT NULL DEFAULT 0,
      origen TEXT NOT NULL DEFAULT 'manual',
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_ventas_uidx ON inv_ventas(sucursal_id, producto_id, semana);

    CREATE TABLE IF NOT EXISTS inv_ventas_alias (
      id ${idType},
      sucursal_id ${sucRef},
      clave TEXT NOT NULL,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_ventas_alias_uidx ON inv_ventas_alias(sucursal_id, clave);

    CREATE TABLE IF NOT EXISTS inv_ventas_pendientes (
      id ${idType},
      sucursal_id ${sucRef},
      semana TEXT NOT NULL,
      clave TEXT NOT NULL,
      nombre TEXT,
      codigo TEXT,
      cantidad ${num} NOT NULL DEFAULT 0,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_ventas_pendientes_uidx ON inv_ventas_pendientes(sucursal_id, semana, clave);

    CREATE TABLE IF NOT EXISTS inv_import_mapeos (
      id ${idType},
      sucursal_id ${sucRef},
      tipo TEXT NOT NULL,
      mapeo TEXT NOT NULL,
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_import_mapeos_uidx ON inv_import_mapeos(sucursal_id, tipo);

    CREATE TABLE IF NOT EXISTS inv_pedidos (
      id ${idType},
      proveedor_id INTEGER NOT NULL REFERENCES inv_proveedores(id),
      sucursal_id ${sucRef},
      semana TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'armado' CHECK (estado IN ('armado','enviado','parcial','recibido')),
      planilla_id INTEGER REFERENCES inv_planillas(id) ON DELETE SET NULL,
      nota TEXT,
      enviado_por ${userRef},
      enviado_en ${ts},
      recibido_por ${userRef},
      recibido_en ${ts},
      foto_remito TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_pedidos_uidx ON inv_pedidos(proveedor_id, sucursal_id, semana);
    CREATE INDEX IF NOT EXISTS inv_pedidos_suc_idx ON inv_pedidos(sucursal_id, semana);

    CREATE TABLE IF NOT EXISTS inv_pedido_items (
      id ${idType},
      pedido_id INTEGER NOT NULL REFERENCES inv_pedidos(id) ON DELETE CASCADE,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id),
      vendido ${num},
      sugerido INTEGER,
      pedido INTEGER,
      recibido INTEGER,
      editado INTEGER NOT NULL DEFAULT 0,
      factor_compra ${num},
      factor_venta ${num},
      unidad_compra TEXT,
      unidad_stock TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_pedido_items_uidx ON inv_pedido_items(pedido_id, producto_id);

    CREATE TABLE IF NOT EXISTS inv_pedido_historial (
      id ${idType},
      pedido_id INTEGER NOT NULL REFERENCES inv_pedidos(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL,
      detalle TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS inv_pedido_historial_idx ON inv_pedido_historial(pedido_id);
  `);
  await addColumnIfMissing('inv_productos', 'proveedor_id', 'INTEGER REFERENCES inv_proveedores(id)', isPg);
  await addColumnIfMissing('inv_productos', 'unidad_stock', 'TEXT', isPg);
  await addColumnIfMissing('inv_productos', 'unidad_compra', 'TEXT', isPg);
  await addColumnIfMissing('inv_productos', 'factor_compra', num, isPg);
  await addColumnIfMissing('inv_productos', 'factor_venta', num, isPg);

  const MIGRATION = 'inv_proveedores_seed_v1';
  if (await migrationApplied(MIGRATION)) return;
  const quitar = (s) => U.normBusqueda(s); // la misma normalización que usa el resto de Inventario
  for (const nombre of PROVEEDORES_INICIALES) {
    if (await db.get('SELECT 1 FROM inv_proveedores WHERE nombre_norm = ?', [quitar(nombre)])) continue;
    await db.run('INSERT INTO inv_proveedores (nombre, nombre_norm) VALUES (?, ?)', [nombre, quitar(nombre)]);
  }
  await markMigrationApplied(MIGRATION);
}

async function run(isPg) {
  await createTables(isPg);
  await seedPlanillas();
  await migratePedidos(isPg);
}

module.exports = { run, PLANILLAS_INICIALES, clasePlanilla };
