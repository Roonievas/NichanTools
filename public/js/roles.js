// Roles y grupos de permisos — espejo de src/roles.js del backend. Se usa
// para decidir qué se muestra en la navegación y en las pantallas (los
// permisos "de verdad" siempre los aplica el backend; esto es solo para
// que la interfaz no muestre botones/links que después el servidor
// rechazaría).

const ROLES = [
  'admin_general',
  'gerente_mantenimiento',
  'gerente_operaciones',
  'supervisor',
  'staff_operaciones',
  'staff_mantenimiento',
  'directora_operaciones',
  'proyeccionista',
  'staff_inventario',
];

const ROLE_LABEL = {
  admin_general: 'Administrador General',
  gerente_mantenimiento: 'Gerente de Mantenimiento',
  gerente_operaciones: 'Gerente de Operaciones',
  supervisor: 'Supervisor',
  staff_operaciones: 'Staff de Operaciones',
  staff_mantenimiento: 'Staff de Mantenimiento',
  directora_operaciones: 'Directora de Operaciones',
  proyeccionista: 'Proyeccionista',
  staff_inventario: 'Staff de operaciones e inventario',
};

// Ronda 6, sección 5: "Directora de Operaciones" tiene EXACTAMENTE los
// mismos permisos que Administrador General — se agrega a cada grupo de
// roles de este archivo (espejo de src/roles.js), no solo acá.
const ADMIN_ROLES = ['admin_general', 'directora_operaciones'];
// Ven y gestionan los tableros de Operaciones sin restricción de área/sucursal.
const OPS_UNRESTRICTED_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Ronda 15, punto 1: gerente_operaciones sigue SIN restricción de ÁREA
// (OPS_UNRESTRICTED_ROLES, arriba, sin cambios) pero YA NO sin restricción
// de SUCURSAL — eso ahora es exclusivo de Admin/Directora. Espejo de
// SUCURSAL_UNRESTRICTED_ROLES/isSucursalUnrestricted en src/roles.js.
const SUCURSAL_UNRESTRICTED_ROLES = ADMIN_ROLES;
function isSucursalUnrestricted(role) { return SUCURSAL_UNRESTRICTED_ROLES.includes(role); }
// Quiénes ven el link "Administración" en la barra: antes exclusivo de
// ADMIN_ROLES, ahora también Gerente de Operaciones (acotado a su propia
// sucursal dentro de esa pantalla — ver admin.html).
const ADMIN_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Roles que un Gerente de Operaciones puede crear/editar/dar de baja desde
// Administración (nunca Gerentes/Admin/Directora).
const GERENTE_MANAGEABLE_ROLES = ['supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario'];
// Ronda 15, punto 2: quién puede cambiar su PROPIA contraseña de forma
// voluntaria (fuera del cambio obligatorio de primer ingreso, que sigue
// abierto a cualquiera). Supervisor/Staff: si la olvidan, se la resetea su
// Gerente/Supervisor desde Administración.
const PASSWORD_SELF_CHANGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Pueden crear tareas de Operaciones (Gerente de Mantenimiento NO).
const OPS_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// Quiénes tienen "Mi Tablero" (tareas personales).
const PERSONAL_TASK_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
// Quiénes pueden cargar anomalías de Mantenimiento.
const MAINT_CREATE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
// Quiénes gestionan (revisan/completan/asignan) anomalías de Mantenimiento.
const MAINT_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento'];
const MAINT_UNRESTRICTED_VIEW_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento'];
const MAINT_SCOPED_VIEW_ROLES = ['gerente_operaciones', 'supervisor'];
// Quiénes ven el módulo de Mantenimiento en la navegación (todos salvo Staff de Operaciones).
const MAINT_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor', 'staff_mantenimiento'];
const NOTIF_CHAT_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
const NOTIF_REACT_ROLES = ['staff_operaciones', 'staff_mantenimiento', 'proyeccionista', 'staff_inventario'];
// Ven Tableros de Operaciones / Calendario / Objetivos (funcionalidad de
// Operaciones no tocada por este pedido: se conserva para
// Admin/Directora de Operaciones/GteOps/Supervisor/StaffOps; Gerente de
// Mantenimiento y Staff de Mantenimiento quedan fuera de estas pantallas de
// GESTIÓN, aunque desde la ronda 6 sí entran al Calendario en solo lectura
// — ver CALENDAR_READONLY_ROLES/CALENDAR_VIEW_ROLES).
const OPS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario'];
// Un Supervisor no puede asignar tareas a estos roles, ni borrar tareas creadas por ellos.
const OPS_SUPERVISOR_RESTRICTED_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Ronda 6, sección 3: acceso de SOLO LECTURA al Calendario para Mantenimiento.
const CALENDAR_READONLY_ROLES = ['gerente_mantenimiento', 'staff_mantenimiento'];
const CALENDAR_VIEW_ROLES = [...OPS_NAV_ROLES, ...CALENDAR_READONLY_ROLES];

// Objetivos individuales (jerarquía) — espejo de src/roles.js.
const EVAL_SUPERVISOR_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const EVAL_STAFF_ROLES = ['admin_general', 'directora_operaciones', 'supervisor'];
// Ronda 16, punto 1: cascada de asignación de objetivos. Directora/Admin
// pueden asignar a Gerente, Supervisor O Staff (cualquiera, sin
// restricción de "un solo escalón" — aclaración explícita de Rocío); el
// Gerente a Supervisor o Staff (de sus sucursales); el Supervisor solo a
// Staff de su área. Ver el comentario largo en src/roles.js.
const OBJ_ASSIGN_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
const OBJ_ASSIGN_TO_GERENTE_ROLES = ['admin_general', 'directora_operaciones'];
const OBJ_ASSIGN_TO_SUPERVISOR_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const OBJ_ASSIGN_TO_STAFF_ROLES = ['admin_general', 'directora_operaciones', 'supervisor', 'gerente_operaciones'];
// Ronda 16, punto 4: quién ve la pantalla "Tendencia" dentro de Objetivos.
const OBJ_TENDENCIA_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Ronda 17, punto 1: Ranking Mensual — mismo alcance que Objetivos
// personales (circuito de Operaciones). Ver el comentario largo en
// src/roles.js.
const RANKING_VIEW_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario'];
const RANKING_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// Ronda 19: administrar el catálogo de ítems (crear/editar puntos/
// reordenar/desactivar, categorías) -- más restringido que evaluar, nunca
// Supervisor. Espejo de RANKING_ITEMS_MANAGE_ROLES en src/roles.js.
const RANKING_ITEMS_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Ronda 23 (espejo de src/roles.js): ranking de supervisores y Proyección.
const RANKING_SUP_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const RANKING_SUP_SELF_ROLES = ['supervisor'];
// Módulo Proyección (espejo de src/roles.js): el Proyeccionista es un Staff
// de Operaciones que además entra a Proyección.
const OPS_STAFF_ROLES = ['staff_operaciones', 'proyeccionista', 'staff_inventario'];
function isOpsStaff(role) { return OPS_STAFF_ROLES.includes(role); }
const PROY_VIEW_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'proyeccionista'];
const PROY_EDIT_ROLES = PROY_VIEW_ROLES;
const PROY_AUTORIZA_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const PROY_CONFIG_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const PROY_SCOPED_ROLES = ['gerente_operaciones', 'supervisor', 'proyeccionista'];
const PROY_GLOBAL_ROLES = ['admin_general', 'directora_operaciones'];
const PROYECCION_ROLES = PROY_VIEW_ROLES;
const PROY_BORRA_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Módulo Inventario (espejo de src/roles.js): staff_inventario es un Staff de
// Operaciones que además entra a Inventario.
const INV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'staff_inventario'];
const INV_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// Espejo de src/roles.js (el backend valida igual).
// Inventario: quién cambia los días de aviso de vencimientos (Próximo,
// Atención, Crítico), para todos los complejos.
const INV_CONFIG_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];

// Novedades (muro de la intranet). Todos entran; qué ve cada uno lo decide
// el servidor (src/novedades.js) según complejo y público.
//  - NOV_GLOBAL_ROLES: publican para todos los complejos o los que elijan y
//    ven todo. Pueden dejar "a decisión del gerente" si la ve el Staff.
//  - NOV_PUBLICA_ROLES: publican (los Gerentes, solo para sus complejos).
//  - NOV_COMENTA_ROLES: comentan y contestan (los que publican y Supervisor).
//  - NOV_GERENTE_ROLES: ven todo lo de sus complejos y deciden, en cada uno,
//    si el Staff ve lo que Dirección dejó "a decisión del gerente".
//  - NOV_STAFF_ROLES: solo ven lo habilitado para Staff (o para su rol).
//  - NOV_MODERA_ROLES: editan o borran publicaciones y comentarios ajenos.
const NOV_VIEW_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'gerente_mantenimiento', 'supervisor', 'staff_operaciones', 'staff_mantenimiento', 'staff_inventario', 'proyeccionista'];
const NOV_GLOBAL_ROLES = ['admin_general', 'directora_operaciones'];
const NOV_GERENTE_ROLES = ['gerente_operaciones', 'gerente_mantenimiento'];
const NOV_PUBLICA_ROLES = [...NOV_GLOBAL_ROLES, ...NOV_GERENTE_ROLES];
const NOV_COMENTA_ROLES = [...NOV_PUBLICA_ROLES, 'supervisor'];
const NOV_STAFF_ROLES = ['staff_operaciones', 'staff_mantenimiento', 'staff_inventario', 'proyeccionista'];
const NOV_MODERA_ROLES = ['admin_general', 'directora_operaciones'];
// Espejo de OBJ_CASCADE_RANK/isAboveInObjectiveCascade (src/roles.js) —
// solo para mostrar/ocultar "Editar"/"Eliminar objetivo" en la pantalla;
// el backend vuelve a validar esto en cada request, nunca es el único
// control real de permisos.
const OBJ_CASCADE_RANK = { staff_operaciones: 0, proyeccionista: 0, staff_inventario: 0, supervisor: 1, gerente_operaciones: 2, directora_operaciones: 3 };
function isAboveInObjectiveCascade(userRole, assignerRole) {
  if (!(userRole in OBJ_CASCADE_RANK) || !(assignerRole in OBJ_CASCADE_RANK)) return false;
  return OBJ_CASCADE_RANK[userRole] > OBJ_CASCADE_RANK[assignerRole];
}
const REPORTS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
// Proyección R2: quiénes entran a la pantalla Reportes. Los de siempre más el
// Proyeccionista, que ve solo los reportes de Proyección.
const REPORTS_PAGE_ROLES = [...REPORTS_NAV_ROLES, 'proyeccionista', 'staff_inventario'];

// Rutinas (Ronda 8, parte B) — espejo de src/roles.js.
const RUTINAS_TEMPLATE_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const RUTINAS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
const RUTINAS_MANAGE_INSTANCE_ROLES = RUTINAS_NAV_ROLES;
const RUTINAS_UNRESTRICTED_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Ronda 9, punto 2: se revierte el acceso de Staff de Operaciones a Mi
// Tablero (B3c de la ronda 8) — Staff ya no tiene pantalla de rutinas ni
// entra a Mi Tablero; sus rutinas asignadas le llegan como tareas comunes
// de Operaciones. Mi Tablero vuelve a ser exactamente PERSONAL_TASK_ROLES.
const MI_TABLERO_ACCESS_ROLES = PERSONAL_TASK_ROLES;

// Ronda 21 — espejo de src/roles.js (el frontend no puede require-arlo).
// Devoluciones se eliminó del sistema (sin constantes, pantalla ni link).
const MAINT_STATUS_CHANGE_ROLES = MAINT_MANAGE_ROLES;
// Ronda 22, punto 4.5 (espejo de src/roles.js; el backend valida igual).
const MAINT_READ_STATE_ROLES = ['gerente_mantenimiento'];
// Ronda 23, puntos 1.1 y 1.2 (espejo de src/roles.js; el backend valida igual).
const MAINT_PHOTO_OPTIONAL_ROLES = ['admin_general', 'gerente_mantenimiento'];
const MAINT_EDIT_DATA_ROLES = ['admin_general', 'gerente_mantenimiento'];
const CONTROLES_MANAGE_ROLES = MAINT_MANAGE_ROLES;
const CONTROLES_VIEW_ROLES = MAINT_CREATE_ROLES;
const CONTROLES_SCOPED_ROLES = MAINT_SCOPED_VIEW_ROLES;
// Correcciones 2026-12, punto 2 (espejo de src/roles.js; el backend valida igual).
const CONTROLES_CREATE_ROLES = CONTROLES_VIEW_ROLES.filter((r) => r !== 'supervisor');
const PROC_AREAS = ['ADMINISTRACION', 'OPERACIONES', 'CONCESIONES', 'MANTENIMIENTO', 'RRHH'];
const PROC_AREA_LABEL = { ADMINISTRACION: 'Administración', OPERACIONES: 'Operaciones', CONCESIONES: 'Concesiones', MANTENIMIENTO: 'Mantenimiento', RRHH: 'RRHH' };
const PROC_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones'];
const PROC_FULL_VIEW_ROLES = [...PROC_MANAGE_ROLES, 'supervisor'];
const PROC_VIEW_ROLES = ROLES;
// Correcciones 2026-12, punto 3 (espejo de src/roles.js; el backend valida
// igual y filtra la lista y la descarga): cada Staff ve solo el área de su rol.
const PROC_STAFF_AREAS = { staff_operaciones: ['OPERACIONES'], proyeccionista: ['OPERACIONES'], staff_inventario: ['OPERACIONES'], staff_mantenimiento: ['MANTENIMIENTO'] };
function procAreasForRole(role) {
  if (PROC_FULL_VIEW_ROLES.includes(role)) return PROC_AREAS;
  return PROC_STAFF_AREAS[role] || [];
}
const REPORTS_OPS_ROLES = REPORTS_NAV_ROLES.filter((r) => r !== 'gerente_mantenimiento');
// Módulo Concesiones, Ronda C1 (espejo de src/roles.js; el backend valida
// igual). Mismo valor que ADMIN_ROLES, nombrado aparte.
const CONC_ROLES = ADMIN_ROLES;
// Ronda C5 (espejo de src/roles.js): pasar datos desde una copia del sistema anterior.
const CONC_COPIA_ROLES = ['admin_general'];
// Ronda C8 (espejo de src/roles.js; el backend valida igual).
const CONC_MOTIVOS_ROLES = ['admin_general'];
const CONC_CONTEO_ROLES = [...CONC_ROLES, 'supervisor'];
const CONC_JUSTIFICAR_ROLES = [...CONC_ROLES, 'supervisor'];
const CONC_APRUEBA_ROLES = ['admin_general', 'gerente_operaciones'];
const CONC_JUST_VIEW_ROLES = [...CONC_ROLES, 'gerente_operaciones', 'supervisor'];
const CONC_SCOPED_ROLES = ['gerente_operaciones', 'supervisor'];
const CONC_ACCESS_ROLES = CONC_JUST_VIEW_ROLES;

function isAdmin(role) { return ADMIN_ROLES.includes(role); }
function isOpsUnrestricted(role) { return OPS_UNRESTRICTED_ROLES.includes(role); }
function isMaintUnrestricted(role) { return MAINT_UNRESTRICTED_VIEW_ROLES.includes(role); }
function isStaffRole(role) { return role === 'staff_operaciones' || role === 'staff_mantenimiento' || role === 'proyeccionista' || role === 'staff_inventario'; }
function canManageRutinaTemplates(role) { return RUTINAS_TEMPLATE_MANAGE_ROLES.includes(role); }

// Página a la que mandar a alguien que entró (por link directo o botón
// "atrás") a una pantalla que no le corresponde. Gerente/Staff de
// Mantenimiento no tienen tableros de Operaciones, así que su "home" es
// Mantenimiento; el resto cae en Operaciones como antes.
function roleHome(role) {
  if (role === 'gerente_mantenimiento' || role === 'staff_mantenimiento') return '/mantenimiento.html';
  return '/board.html';
}
