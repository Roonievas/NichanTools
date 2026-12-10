// ---------------------------------------------------------------------
// Módulo Inventario: registro de rutas (/api/inventario/*).
//
//  - src/inventario/planillas.js: planillas diarias y persistentes,
//    productos, importación desde Excel y stock general.
//  - src/inventario/otros.js: inicio, desperdicios, vencimientos, notas y
//    avisos de vencimientos.
//  - src/inventario/pedidos.js: proveedores, ventas de la semana y
//    pedidos (vendido vs. pedido vs. recibido). Ver: INV_ROLES; armar,
//    enviar y recibir: INV_MANAGE_ROLES.
//  - src/inventario/transferencias.js: transferencias entre planillas
//    (transferir: INV_ROLES; anular: INV_MANAGE_ROLES).
//  - src/inventario/productos.js: importar productos desde Excel
//    (INV_MANAGE_ROLES), productos de cada planilla (asignar, ordenar,
//    quitar y mover) e importación de vencimientos.
//  - src/inventario/reportes.js: reportes para Reportes > Inventario.
//
// Todas las rutas pasan por el mismo control de rol (INV_ROLES) y de
// complejo, en el servidor. El resto de los roles recibe 403.
// ---------------------------------------------------------------------
function register(router) {
  require('../inventario/planillas').register(router);
  require('../inventario/otros').register(router);
  require('../inventario/pedidos').register(router);
  require('../inventario/transferencias').register(router);
  require('../inventario/productos').register(router);
}

module.exports = { register };
