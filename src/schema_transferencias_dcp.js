// ---------------------------------------------------------------------
// Inventario: transferencias entre planillas, productos por planilla,
// catálogo y lotes importados. Proyección: Carga de DCP.
//
// Mismo criterio que el resto: todo aditivo e idempotente (corre en cada
// arranque), igual en SQLite y Postgres. Los cambios de datos corren una
// sola vez (schema_migrations). No se borra ninguna tabla, columna ni fila.
//
// Corre después de schema_inventario.js y schema_proyeccion.js.
// ---------------------------------------------------------------------
const db = require('./db');
const { ddl, addColumnIfMissing } = require('./schema_ronda22');
const cache = require('./schema_cache');

async function createTables(isPg) {
  const { idType, ts, now } = ddl(isPg);
  const num = isPg ? 'DOUBLE PRECISION' : 'REAL';
  const userRef = 'INTEGER REFERENCES users(id) ON DELETE SET NULL';
  const sucRef = 'INTEGER NOT NULL REFERENCES sucursales(id)';
  await db.exec(`
    -- Qué productos lleva cada planilla y en qué orden se cuentan.
    CREATE TABLE IF NOT EXISTS inv_planilla_productos (
      planilla_id INTEGER NOT NULL REFERENCES inv_planillas(id) ON DELETE CASCADE,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      orden INTEGER NOT NULL DEFAULT 0,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      PRIMARY KEY (planilla_id, producto_id)
    );
    CREATE INDEX IF NOT EXISTS inv_planilla_productos_prod_idx ON inv_planilla_productos(producto_id);

    -- Planillas diarias (Candy): lo que ingresó por transferencias desde el
    -- último conteo guardado. Al guardar el conteo pasa a la foto del día
    -- (inv_conteo_items.ingreso) y esta tabla vuelve a quedar vacía.
    CREATE TABLE IF NOT EXISTS inv_planilla_ingresos (
      planilla_id INTEGER NOT NULL REFERENCES inv_planillas(id) ON DELETE CASCADE,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      cantidad ${num} NOT NULL DEFAULT 0,
      PRIMARY KEY (planilla_id, producto_id)
    );

    -- Importar vencimientos: asociaciones hechas a mano (texto del Excel ->
    -- producto), recordadas por complejo.
    CREATE TABLE IF NOT EXISTS inv_lote_alias (
      id ${idType},
      sucursal_id ${sucRef},
      clave TEXT NOT NULL,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id) ON DELETE CASCADE,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE UNIQUE INDEX IF NOT EXISTS inv_lote_alias_uidx ON inv_lote_alias(sucursal_id, clave);

    -- Transferencias. Una anulación es otra transferencia en sentido
    -- inverso (anula_id apunta a la original, que queda con anulada_por_id).
    CREATE TABLE IF NOT EXISTS inv_transferencias (
      id ${idType},
      sucursal_id ${sucRef},
      desde_planilla_id INTEGER NOT NULL REFERENCES inv_planillas(id),
      hacia_planilla_id INTEGER NOT NULL REFERENCES inv_planillas(id),
      usuario_id ${userRef},
      fecha TEXT NOT NULL,
      hora TEXT,
      nota TEXT,
      anula_id INTEGER,
      anulada_por_id INTEGER,
      anulada_por ${userRef},
      anulada_en ${ts},
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS inv_transferencias_suc_idx ON inv_transferencias(sucursal_id, fecha);

    CREATE TABLE IF NOT EXISTS inv_transferencia_items (
      id ${idType},
      transferencia_id INTEGER NOT NULL REFERENCES inv_transferencias(id) ON DELETE CASCADE,
      producto_id INTEGER NOT NULL REFERENCES inv_productos(id),
      cantidad ${num} NOT NULL
    );
    CREATE INDEX IF NOT EXISTS inv_transferencia_items_idx ON inv_transferencia_items(transferencia_id);
    CREATE INDEX IF NOT EXISTS inv_transferencia_items_prod_idx ON inv_transferencia_items(producto_id);

    -- Proyección: cada DCP que ingresa al complejo y dónde quedó cargado.
    CREATE TABLE IF NOT EXISTS proy_dcp_ingresos (
      id ${idType},
      sucursal_id ${sucRef},
      dcp TEXT NOT NULL,
      busqueda TEXT NOT NULL DEFAULT '',
      fecha_ingreso TEXT NOT NULL,
      numero_copia TEXT,
      recibido_por ${userRef},
      se_carga INTEGER NOT NULL DEFAULT 1,
      nota TEXT,
      created_by ${userRef},
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts}
    );
    CREATE INDEX IF NOT EXISTS proy_dcp_ingresos_suc_idx ON proy_dcp_ingresos(sucursal_id, fecha_ingreso);

    -- Un renglón por destino elegido (TMS o una sala). cargado_en vacío:
    -- todavía no se cargó ahí.
    CREATE TABLE IF NOT EXISTS proy_dcp_cargas (
      id ${idType},
      ingreso_id INTEGER NOT NULL REFERENCES proy_dcp_ingresos(id) ON DELETE CASCADE,
      destino TEXT NOT NULL CHECK (destino IN ('tms','sala')),
      sala_id INTEGER REFERENCES proy_salas(id),
      cargado_por ${userRef},
      cargado_en TEXT
    );
    CREATE INDEX IF NOT EXISTS proy_dcp_cargas_idx ON proy_dcp_cargas(ingreso_id);
  `);
  // Foto del conteo diario: lo que había ingresado en ese período. Queda
  // vacío en los conteos anteriores a este cambio (no se sabe cuánto entró).
  await addColumnIfMissing('inv_conteo_items', 'ingreso', num, isPg);
  await addColumnIfMissing('inv_lotes', 'lote', 'TEXT', isPg);
  // Producto duplicado que se vinculó con otro (queda inactivo, no se borra).
  await addColumnIfMissing('inv_productos', 'vinculado_a', 'INTEGER', isPg);
}

// El código es único. El índice se crea solo si hoy no hay
// códigos repetidos (si los hay, no se toca nada y la app lo valida igual).
async function indiceCodigo() {
  const rep = await db.get("SELECT codigo_externo FROM inv_productos WHERE codigo_externo IS NOT NULL AND codigo_externo != '' GROUP BY codigo_externo HAVING COUNT(*) > 1 LIMIT 1");
  if (rep) { console.warn(`[inventario] hay productos con el código "${rep.codigo_externo}" repetido: no se crea el índice único (se valida en la app).`); return; }
  await db.exec("CREATE UNIQUE INDEX IF NOT EXISTS inv_productos_codigo_uidx ON inv_productos(codigo_externo) WHERE codigo_externo IS NOT NULL AND codigo_externo != ''");
}

// Una sola vez: cada producto que ya estaba en una planilla queda asignado
// a esa planilla, en el orden en que se veía (categoría y nombre).
async function backfillAsignaciones() {
  const MIGRATION = 'inv_planilla_productos_backfill_v1';
  if (await cache.migrationApplied(MIGRATION)) return;
  const rows = await db.all(
    `SELECT pi.planilla_id, pi.producto_id FROM inv_planilla_items pi JOIN inv_productos p ON p.id = pi.producto_id
     ORDER BY pi.planilla_id, p.categoria, p.nombre_norm, p.id`);
  await db.transaction(async (tx) => {
    let planilla = null; let orden = 0;
    for (const r of rows) {
      if (Number(r.planilla_id) !== planilla) { planilla = Number(r.planilla_id); orden = 0; }
      orden += 1;
      const ya = await tx.get('SELECT 1 AS x FROM inv_planilla_productos WHERE planilla_id = ? AND producto_id = ?', [r.planilla_id, r.producto_id]);
      if (!ya) await tx.run('INSERT INTO inv_planilla_productos (planilla_id, producto_id, orden) VALUES (?, ?, ?)', [r.planilla_id, r.producto_id, orden]);
    }
    await tx.run('INSERT INTO schema_migrations (name) VALUES (?)', [MIGRATION]);
  });
  cache.noteMigrationApplied(MIGRATION);
}

async function run(isPg) {
  await createTables(isPg);
  await indiceCodigo();
  await backfillAsignaciones();
}

module.exports = { run };
