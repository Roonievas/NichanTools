// ---------------------------------------------------------------------
// Módulo Inventario: registro de rutas (/api/inventario/*).
//
//  - src/inventario/planillas.js: planillas diarias y persistentes,
//    productos, importación desde Excel y stock general.
//  - src/inventario/otros.js: inicio, desperdicios, vencimientos, notas y
//    avisos de vencimientos.
//  - src/inventario/reportes.js: reportes para Reportes > Inventario.
//
// Todas las rutas pasan por el mismo control de rol (INV_ROLES) y de
// complejo, en el servidor. El resto de los roles recibe 403.
// ---------------------------------------------------------------------
function register(router) {
  require('../inventario/planillas').register(router);
  require('../inventario/otros').register(router);
}

module.exports = { register };
