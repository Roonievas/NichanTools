// Roles del sistema y grupos usados para los chequeos de permisos.
// Centralizado acá para que un cambio de permisos futuro se haga en un
// solo lugar en vez de buscar por todos los archivos de rutas.
//
// Roles:
//   admin_general        - todo lo administrativo (usuarios, contraseñas,
//                           áreas, sucursales, logo, respaldo) + ve/gestiona
//                           todo lo demás sin restricción.
//   gerente_mantenimiento - gestiona el módulo de Mantenimiento de punta a
//                           punta (revisa, completa, asigna al Staff de
//                           Mantenimiento).
//   gerente_operaciones   - Operaciones sin restricción de área/sucursal +
//                           puede cargar anomalías de mantenimiento (pero
//                           no gestionarlas ni asignarlas).
//   supervisor            - Operaciones acotado a sus áreas/sucursales
//                           asignadas (como ya funcionaba) + puede cargar
//                           anomalías de mantenimiento de sus sucursales.
//   staff_operaciones     - solo sus tareas de Operaciones asignadas (como
//                           ya funcionaba el rol "staff" antes).
//   staff_mantenimiento   - navegación limitada a Mantenimiento (solo sus
//                           tareas asignadas) + Notificaciones.

const ROLES = [
  'admin_general',
  'gerente_mantenimiento',
  'gerente_operaciones',
  'supervisor',
  'staff_operaciones',
  'staff_mantenimiento',
  'directora_operaciones',
];

const ROLE_LABEL = {
  admin_general: 'Administrador General',
  gerente_mantenimiento: 'Gerente de Mantenimiento',
  gerente_operaciones: 'Gerente de Operaciones',
  supervisor: 'Supervisor',
  staff_operaciones: 'Staff de Operaciones',
  staff_mantenimiento: 'Staff de Mantenimiento',
  directora_operaciones: 'Directora de Operaciones',
};

// Administración del sistema (usuarios, contraseñas, áreas, sucursales,
// logo/marca de agua, respaldo): Administrador General. Ronda 6, sección 5:
// "Directora de Operaciones" es un rol nuevo con EXACTAMENTE los mismos
// permisos funcionales que Administrador General (no es un alias de
// nombre: se agrega explícitamente a cada grupo de roles de este archivo,
// no solo acá, para que cualquier chequeo que use alguno de estos arrays
// directamente — no solo los que pasan por isAdmin() — también la incluya).
const ADMIN_ROLES = ['admin_general', 'directora_operaciones'];

// Quiénes ven Operaciones/Calendario/Objetivos en la navegación (espejo de
// OPS_NAV_ROLES del frontend, para poder aplicar el mismo criterio acá,
// ej. quién puede ver el Calendario).
const OPS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'staff_operaciones'];

// Pueden crear/editar tareas de Operaciones y ver sus tableros.
const OPS_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// De esos, quiénes ven TODAS las áreas/sucursales de Operaciones sin que
// se las tengan que asignar (Admin, Directora de Operaciones y Gerente de
// Operaciones, como responsables generales). Supervisor sigue acotado a lo suyo.
const OPS_UNRESTRICTED_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];

// Quién puede cargar una anomalía de mantenimiento.
const MAINT_CREATE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
// Quién gestiona (materiales/fechas/notas) y asigna al Staff de
// Mantenimiento, y cuya apertura del detalle marca "Leída".
const MAINT_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento'];
// Quién ve TODAS las anomalías sin restricción de sucursal.
const MAINT_UNRESTRICTED_VIEW_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento'];
// Quién ve anomalías acotadas a sus sucursales asignadas (mismo criterio
// que ya se usaba para Supervisor).
const MAINT_SCOPED_VIEW_ROLES = ['gerente_operaciones', 'supervisor'];
// Ronda 6, sección 3: Gerente de Mantenimiento y Staff de Mantenimiento
// pasan a tener acceso de SOLO LECTURA al Calendario (consultar, cambiar de
// mes, ver detalle de eventos) — nunca crear/editar/eliminar, eso sigue
// siendo exclusivo de OPS_MANAGE_ROLES.
const CALENDAR_READONLY_ROLES = ['gerente_mantenimiento', 'staff_mantenimiento'];
// Todos los roles que pueden al menos leer el Calendario (gestión + solo lectura).
const CALENDAR_VIEW_ROLES = [...OPS_NAV_ROLES, ...CALENDAR_READONLY_ROLES];

// Notificaciones: quién puede mandar/responder por chat vs. quién solo
// reacciona con 👍/👎.
const NOTIF_CHAT_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
const NOTIF_REACT_ROLES = ['staff_operaciones', 'staff_mantenimiento'];

// Roles "gerenciales" de Operaciones/Mantenimiento y Supervisor: pueden
// crear/editar tareas personales (Mi Tablero), igual que antes.
const PERSONAL_TASK_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];

// Un Supervisor no puede borrar una tarea creada por "gerencia o
// administrador" (Gerente de Operaciones / Admin General / Directora de
// Operaciones), ni asignarles tareas a ellos.
const OPS_SUPERVISOR_RESTRICTED_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];

// ---------------------------------------------------------------------
// Objetivos individuales (nueva lógica jerárquica, ronda 3): quién puede
// evaluar a quién. Ger.Op (y Admin/Directora de Operaciones, sin
// restricción) evalúan Supervisores; Supervisor evalúa a SU Staff de
// Operaciones (nunca a otro Supervisor).
// ---------------------------------------------------------------------
const EVAL_SUPERVISOR_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const EVAL_STAFF_ROLES = ['admin_general', 'directora_operaciones', 'supervisor'];
// Quién puede asignar un objetivo individual a un Supervisor.
const OBJ_ASSIGN_TO_SUPERVISOR_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Quién puede asignar un objetivo individual a Staff de Operaciones. Ronda 4
// (sección 15): el Gerente de Operaciones ahora también asigna objetivos
// DIRECTAMENTE a Staff de Operaciones (antes solo lo hacía a través de un
// Supervisor), sin restricción de área (es un rol "sin restricción" como en
// el resto de Operaciones).
const OBJ_ASSIGN_TO_STAFF_ROLES = ['admin_general', 'directora_operaciones', 'supervisor', 'gerente_operaciones'];

// Reportes: todos los roles "gerenciales", nunca Staff (ni de Operaciones
// ni de Mantenimiento), que no tienen paneles de gestión para reportar.
const REPORTS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];

// ---------------------------------------------------------------------
// Rutinas (Ronda 8, parte B): módulo nuevo, separado de Tareas/Tablero y
// del Calendario — obligaciones fijas de limpieza/control medidas por
// cumplimiento.
// ---------------------------------------------------------------------
// Plantillas (alta/edición): el pedido dice textualmente "solo Gerencia
// (admin_general y gerente_operaciones)". Se agrega también
// directora_operaciones por el mismo criterio que ADMIN_ROLES de arriba —
// en este archivo esa igualdad se respeta en cada grupo, no solo en
// ADMIN_ROLES — y queda documentado en el informe de la ronda como una
// interpretación, no como lo que el pedido dijo literalmente.
const RUTINAS_TEMPLATE_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Quién ve la pantalla "Rutinas" (calendario semanal, asignar/validar) en
// la navegación: Gerencia sin restricción de sucursal + Supervisor acotado
// a las suyas (mismo patrón que el resto de Operaciones).
const RUTINAS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// Gestión de INSTANCIAS (asignar a Staff, validar, rehacer, parcial,
// reprogramar) — mismos roles que ven la pantalla; Staff nunca gestiona,
// solo cumple lo que tiene asignado (ver "Mis rutinas de hoy" en Mi Tablero).
const RUTINAS_MANAGE_INSTANCE_ROLES = RUTINAS_NAV_ROLES;
// De esos, quién no tiene restricción de sucursal (Gerencia) vs. acotado a
// las propias (Supervisor) — mismo patrón que OPS_UNRESTRICTED_ROLES.
const RUTINAS_UNRESTRICTED_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];

// ---------------------------------------------------------------------
// Devoluciones (Ronda 10, punto 6): notas de desempeño del día a día,
// separadas de Objetivos (que usa puntaje). Mismo criterio jerárquico que
// ya usa Objetivos para "quién evalúa a quién" (EVAL_SUPERVISOR_ROLES):
// Gerencia (Admin General, Directora de Operaciones, Gerente de
// Operaciones) ve y escribe TODO, incluidas las fichas de Supervisores;
// Supervisor ve y escribe únicamente las fichas de SU Staff de Operaciones
// (misma sucursal); Staff no tiene acceso de ninguna forma (ni API ni
// navegación) — ni a la suya ni a la de nadie. Mantenimiento (Gerente de
// Mantenimiento/Staff de Mantenimiento) queda fuera del alcance de este
// módulo en esta ronda: el pedido solo nombra Staff/Supervisor/Gerencia, y
// Mantenimiento no tiene un rol "Supervisor" equivalente — se deja
// documentado como alcance en el informe, no como lo que se pidió.
const DEVOLUCIONES_GERENCIA_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const DEVOLUCIONES_NAV_ROLES = [...DEVOLUCIONES_GERENCIA_ROLES, 'supervisor'];

// Jerarquía de Notificaciones: quién puede mandarle un mensaje a quién.
// Entre sí, sin restricción: Admin, Directora de Operaciones, Gerente de
// Mantenimiento, Gerente de Operaciones y Supervisor. Hacia abajo, cada uno
// solo llega a "su" Staff: Gerente de Mantenimiento -> Staff de
// Mantenimiento; Gerente de Operaciones/Supervisor -> Staff de Operaciones.
// Admin General y Directora de Operaciones no tienen esta restricción
// (llegan a cualquiera).
const NOTIF_PEER_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
const NOTIF_DOWNWARD_TARGETS = {
  gerente_mantenimiento: ['staff_mantenimiento'],
  gerente_operaciones: ['staff_operaciones'],
  supervisor: ['staff_operaciones'],
};

function isAdmin(role) { return ADMIN_ROLES.includes(role); }
function isOpsUnrestricted(role) { return OPS_UNRESTRICTED_ROLES.includes(role); }
function isMaintUnrestricted(role) { return MAINT_UNRESTRICTED_VIEW_ROLES.includes(role); }
function isStaffRole(role) { return role === 'staff_operaciones' || role === 'staff_mantenimiento'; }
function canManageRutinaTemplates(role) { return RUTINAS_TEMPLATE_MANAGE_ROLES.includes(role); }
function isRutinasUnrestricted(role) { return RUTINAS_UNRESTRICTED_ROLES.includes(role); }

module.exports = {
  ROLES, ROLE_LABEL,
  ADMIN_ROLES, OPS_MANAGE_ROLES, OPS_UNRESTRICTED_ROLES, OPS_SUPERVISOR_RESTRICTED_ROLES, OPS_NAV_ROLES,
  MAINT_CREATE_ROLES, MAINT_MANAGE_ROLES, MAINT_UNRESTRICTED_VIEW_ROLES, MAINT_SCOPED_VIEW_ROLES,
  CALENDAR_READONLY_ROLES, CALENDAR_VIEW_ROLES,
  NOTIF_CHAT_ROLES, NOTIF_REACT_ROLES, PERSONAL_TASK_ROLES,
  NOTIF_PEER_ROLES, NOTIF_DOWNWARD_TARGETS,
  EVAL_SUPERVISOR_ROLES, EVAL_STAFF_ROLES, OBJ_ASSIGN_TO_SUPERVISOR_ROLES, OBJ_ASSIGN_TO_STAFF_ROLES,
  REPORTS_NAV_ROLES,
  RUTINAS_TEMPLATE_MANAGE_ROLES, RUTINAS_NAV_ROLES, RUTINAS_MANAGE_INSTANCE_ROLES, RUTINAS_UNRESTRICTED_ROLES,
  DEVOLUCIONES_GERENCIA_ROLES, DEVOLUCIONES_NAV_ROLES,
  isAdmin, isOpsUnrestricted, isMaintUnrestricted, isStaffRole, canManageRutinaTemplates, isRutinasUnrestricted,
};
