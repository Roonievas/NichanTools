// ---------------------------------------------------------------------
// Ronda "Novedades": días de aviso de vencimientos (Inventario) y la
// sección Novedades (muro de la intranet).
//
// Mismo criterio que el resto: todo aditivo e idempotente (corre en cada
// arranque), igual en SQLite y Postgres. No se borra ninguna tabla,
// columna ni fila. Esta ronda no tiene cambios de datos.
//
// Corre al final de src/schema.js, después de schema_transferencias_dcp.js.
// ---------------------------------------------------------------------
const db = require('./db');
const { ddl } = require('./schema_ronda22');

async function run(isPg) {
  const { idType, ts, now } = ddl(isPg);
  const userRef = 'INTEGER REFERENCES users(id) ON DELETE SET NULL';
  await db.exec(`
    -- Inventario: días de cada nivel de vencimiento (venc_proximo,
    -- venc_atencion, venc_critico). Sin filas = valores de fábrica 60/30/15.
    CREATE TABLE IF NOT EXISTS inv_config (
      clave TEXT PRIMARY KEY,
      valor TEXT,
      updated_by ${userRef},
      updated_at ${ts}
    );

    -- Novedades: una publicación del muro.
    --   categoria: promos | operaciones | rrhh | capacitacion | general
    --   staff_decide = 1: Dirección o Administración dejaron "a decisión del
    --   gerente" si la ve el Staff; cada gerente decide por complejo
    --   (novedad_staff_decision). Hasta que decida, el Staff no la ve.
    --   vence: fecha opcional; después pasa a "Archivo".
    --   borrada_en: se oculta (no se borra la fila).
    CREATE TABLE IF NOT EXISTS novedades (
      id ${idType},
      autor_id ${userRef},
      titulo TEXT NOT NULL,
      cuerpo TEXT NOT NULL DEFAULT '',
      categoria TEXT NOT NULL DEFAULT 'general',
      fijada INTEGER NOT NULL DEFAULT 0,
      vence TEXT,
      staff_decide INTEGER NOT NULL DEFAULT 0,
      todos_complejos INTEGER NOT NULL DEFAULT 0,
      busqueda TEXT,
      created_at ${ts} DEFAULT ${now},
      updated_by ${userRef},
      updated_at ${ts},
      borrada_por ${userRef},
      borrada_en ${ts}
    );
    CREATE INDEX IF NOT EXISTS novedades_created_idx ON novedades(created_at);

    -- Fotos (ya comprimidas en el navegador), en el orden de la galería.
    CREATE TABLE IF NOT EXISTS novedad_fotos (
      id ${idType},
      novedad_id INTEGER NOT NULL REFERENCES novedades(id) ON DELETE CASCADE,
      orden INTEGER NOT NULL DEFAULT 0,
      data_url TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now}
    );
    CREATE INDEX IF NOT EXISTS novedad_fotos_idx ON novedad_fotos(novedad_id, orden);

    -- Complejos a los que va dirigida.
    CREATE TABLE IF NOT EXISTS novedad_sucursales (
      novedad_id INTEGER NOT NULL REFERENCES novedades(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id) ON DELETE CASCADE,
      PRIMARY KEY (novedad_id, sucursal_id)
    );
    CREATE INDEX IF NOT EXISTS novedad_sucursales_suc_idx ON novedad_sucursales(sucursal_id);

    -- Público: gerentes | supervisores | staff (todo el Staff) |
    -- staff:<rol> (solo ese rol de Staff: proyeccionista, staff_inventario,
    -- staff_mantenimiento, staff_operaciones).
    CREATE TABLE IF NOT EXISTS novedad_publico (
      novedad_id INTEGER NOT NULL REFERENCES novedades(id) ON DELETE CASCADE,
      publico TEXT NOT NULL,
      PRIMARY KEY (novedad_id, publico)
    );

    -- Decisión del gerente, por complejo: ¿la ve el Staff?
    CREATE TABLE IF NOT EXISTS novedad_staff_decision (
      novedad_id INTEGER NOT NULL REFERENCES novedades(id) ON DELETE CASCADE,
      sucursal_id INTEGER NOT NULL REFERENCES sucursales(id) ON DELETE CASCADE,
      gerente_id ${userRef},
      visible INTEGER NOT NULL DEFAULT 0,
      fecha ${ts} DEFAULT ${now},
      PRIMARY KEY (novedad_id, sucursal_id)
    );

    -- Comentarios en hilo (parent_id = comentario al que contesta).
    -- borrado_en: se muestra "Comentario eliminado" (no se borra la fila).
    CREATE TABLE IF NOT EXISTS novedad_comentarios (
      id ${idType},
      novedad_id INTEGER NOT NULL REFERENCES novedades(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES novedad_comentarios(id) ON DELETE SET NULL,
      autor_id ${userRef},
      texto TEXT NOT NULL,
      created_at ${ts} DEFAULT ${now},
      editado_en ${ts},
      borrado_por ${userRef},
      borrado_en ${ts}
    );
    CREATE INDEX IF NOT EXISTS novedad_comentarios_idx ON novedad_comentarios(novedad_id, id);

    -- Quién la leyó y cuándo; entendido_en = tocó "👍 Entendido".
    CREATE TABLE IF NOT EXISTS novedad_lecturas (
      novedad_id INTEGER NOT NULL REFERENCES novedades(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      leido_en ${ts} DEFAULT ${now},
      entendido_en ${ts},
      PRIMARY KEY (novedad_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS novedad_lecturas_user_idx ON novedad_lecturas(user_id);
  `);
}

module.exports = { run };
