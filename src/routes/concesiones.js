const db = require('../db');
const { requireRole } = require('../middleware/auth');
const roles = require('../roles');

// ---------------------------------------------------------------------
// Módulo Concesiones (docs/concesiones/PLAN.md).
//
// Ronda C1: solo la base. Registro de rutas y GET /api/concesiones/meta
// mínimo. El resto de la API (importar, ventas, costos, recetas, ajustes,
// papelera, exportaciones, paso de datos) se suma en las rondas C2 a C5.
//
// Permisos: todas las rutas con requireRole(CONC_ROLES). Por ahora
// CONC_ROLES = ADMIN_ROLES (Admin General y Directora); el resto recibe 403.
// ---------------------------------------------------------------------

class ValidationError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// Envuelve un handler: las ValidationError se devuelven como 400/403 con su
// mensaje; cualquier otro error sigue al manejador general (500).
function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof ValidationError) { res.json({ error: e.message }, e.status); return; }
      throw e;
    }
  };
}

// JSON guardado como texto: si está dañado se devuelve el valor por defecto
// en vez de romper toda la respuesta.
function parseJson(text, fallback) {
  if (text === null || text === undefined || text === '') return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

function register(router) {
  const CONC = roles.CONC_ROLES;

  // Datos base para armar la pantalla: sucursales habilitadas (las que
  // tienen código de reporte) con su código, modo de cálculo, catálogo,
  // costos y recetas.
  router.get('/api/concesiones/meta', handle(async (req, res) => {
    const user = requireRole(req, res, CONC);
    if (!user) return;

    const sucursales = await db.all(`
      SELECT c.codigo, s.id, s.name, s.display_order
        FROM conc_sucursal_codigos c
        JOIN sucursales s ON s.id = c.sucursal_id
       WHERE s.is_system = 0
       ORDER BY c.codigo`);
    const modoRow = await db.get("SELECT valor_json FROM conc_config WHERE clave = 'modo'");
    const productos = await db.all('SELECT codigo, descripcion, precio_lista, linea, grupo, tipo, unidad FROM conc_productos ORDER BY codigo');
    const costos = await db.all(`
      SELECT id, codigo, costo, vigente_desde, anulado, anulado_at, motivo, original_json, created_at
        FROM conc_costos ORDER BY codigo, vigente_desde, id`);
    const recetas = await db.all('SELECT producto, comps_json, revisada FROM conc_recetas ORDER BY producto');

    res.json({
      sucursales: sucursales.map((s) => ({ id: s.id, name: s.name, codigo: s.codigo, display_order: s.display_order })),
      modo: parseJson(modoRow && modoRow.valor_json, 'sumar'),
      productos,
      costos: costos.map((c) => ({ ...c, anulado: !!Number(c.anulado), original: parseJson(c.original_json, null), original_json: undefined })),
      recetas: recetas.map((r) => ({ producto: r.producto, comps: parseJson(r.comps_json, []), revisada: !!Number(r.revisada) })),
    });
  }));
}

module.exports = { register, ValidationError, handle };
