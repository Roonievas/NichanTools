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
];

const ROLE_LABEL = {
  admin_general: 'Administrador General',
  gerente_mantenimiento: 'Gerente de Mantenimiento',
  gerente_operaciones: 'Gerente de Operaciones',
  supervisor: 'Supervisor',
  staff_operaciones: 'Staff de Operaciones',
  staff_mantenimiento: 'Staff de Mantenimiento',
};

// Administración del sistema (usuarios, contraseñas, áreas, sucursales,
// logo/marca de agua, respaldo): solo Administrador General.
const ADMIN_ROLES = ['admin_general'];

// Quiénes ven Operaciones/Calendario/Objetivos en la navegación (espejo de
// OPS_NAV_ROLES del frontend, para poder aplicar el mismo criterio acá,
// ej. quién puede ver el Calendario).
const OPS_NAV_ROLES = ['admin_general', 'gerente_operaciones', 'supervisor', 'staff_operaciones'];

// Pueden crear/editar tareas de Operaciones y ver sus tableros.
const OPS_MANAGE_ROLES = ['admin_general', 'gerente_operaciones', 'supervisor'];
// De esos, quiénes ven TODAS las áreas/sucursales de Operaciones sin que
// se las tengan que asignar (Admin y Gerente de Operaciones, como
// responsables generales). Supervisor sigue acotado a lo suyo.
const OPS_UNRESTRICTED_ROLES = ['admin_general', 'gerente_operaciones'];

// Quién puede cargar una anomalía de mantenimiento.
const MAINT_CREATE_ROLES = ['admin_general', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
// Quién gestiona (materiales/fechas/notas) y asigna al Staff de
// Mantenimiento, y cuya apertura del detalle marca "Leída".
const MAINT_MANAGE_ROLES = ['admin_general', 'gerente_mantenimiento'];
// Quién ve TODAS las anomalías sin restricción de sucursal.
const MAINT_UNRESTRICTED_VIEW_ROLES = ['admin_general', 'gerente_mantenimiento'];
// Quién ve anomalías acotadas a sus sucursales asignadas (mismo criterio
// que ya se usaba para Supervisor).
const MAINT_SCOPED_VIEW_ROLES = ['gerente_operaciones', 'supervisor'];

// Notificaciones: quién puede mandar/responder por chat vs. quién solo
// reacciona con 👍/👎.
const NOTIF_CHAT_ROLES = ['admin_general', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
const NOTIF_REACT_ROLES = ['staff_operaciones', 'staff_mantenimiento'];

// Roles "gerenciales" de Operaciones/Mantenimiento y Supervisor: pueden
// crear/editar tareas personales (Mi Tablero), igual que antes.
const PERSONAL_TASK_ROLES = ['admin_general', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];

// Un Supervisor no puede borrar una tarea creada por "gerencia o
// administrador" (Gerente de Operaciones / Admin General), ni asignarles
// tareas a ellos.
const OPS_SUPERVISOR_RESTRICTED_ROLES = ['admin_general', 'gerente_operaciones'];

// ---------------------------------------------------------------------
// Objetivos individuales (nueva lógica jerárquica, ronda 3): quién puede
// evaluar a quién. Ger.Op (y Admin, sin restricción) evalúan Supervisores;
// Supervisor evalúa a SU Staff de Operaciones (nunca a otro Supervisor).
// ---------------------------------------------------------------------
const EVAL_SUPERVISOR_ROLES = ['admin_general', 'gerente_operaciones'];
const EVAL_STAFF_ROLES = ['admin_general', 'supervisor'];
// Quién puede asignar un objetivo individual a un Supervisor.
const OBJ_ASSIGN_TO_SUPERVISOR_ROLES = ['admin_general', 'gerente_operaciones'];
// Quién puede asignar un objetivo individual a Staff de Operaciones. Ronda 4
// (sección 15): el Gerente de Operaciones ahora también asigna objetivos
// DIRECTAMENTE a Staff de Operaciones (antes solo lo hacía a través de un
// Supervisor), sin restricción de área (es un rol "sin restricción" como en
// el resto de Operaciones).
const OBJ_ASSIGN_TO_STAFF_ROLES = ['admin_general', 'supervisor', 'gerente_operaciones'];

// Reportes: todos los roles "gerenciales", nunca Staff (ni de Operaciones
// ni de Mantenimiento), que no tienen paneles de gestión para reportar.
const REPORTS_NAV_ROLES = ['admin_general', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];

// Jerarquía de Notificaciones: quién puede mandarle un mensaje a quién.
// Entre sí, sin restricción: Admin, Gerente de Mantenimiento, Gerente de
// Operaciones y Supervisor. Hacia abajo, cada uno solo llega a "su" Staff:
// Gerente de Mantenimiento -> Staff de Mantenimiento; Gerente de
// Operaciones/Supervisor -> Staff de Operaciones. Admin General no tiene
// esta restricción (llega a cualquiera).
const NOTIF_PEER_ROLES = ['admin_general', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];
const NOTIF_DOWNWARD_TARGETS = {
  gerente_mantenimiento: ['staff_mantenimiento'],
  gerente_operaciones: ['staff_operaciones'],
  supervisor: ['staff_operaciones'],
};

function isAdmin(role) { return ADMIN_ROLES.includes(role); }
function isOpsUnrestricted(role) { return OPS_UNRESTRICTED_ROLES.includes(role); }
function isMaintUnrestricted(role) { return MAINT_UNRESTRICTED_VIEW_ROLES.includes(role); }
function isStaffRole(role) { return role === 'staff_operaciones' || role === 'staff_mantenimiento'; }

module.exports = {
  ROLES, ROLE_LABEL,
  ADMIN_ROLES, OPS_MANAGE_ROLES, OPS_UNRESTRICTED_ROLES, OPS_SUPERVISOR_RESTRICTED_ROLES, OPS_NAV_ROLES,
  MAINT_CREATE_ROLES, MAINT_MANAGE_ROLES, MAINT_UNRESTRICTED_VIEW_ROLES, MAINT_SCOPED_VIEW_ROLES,
  NOTIF_CHAT_ROLES, NOTIF_REACT_ROLES, PERSONAL_TASK_ROLES,
  NOTIF_PEER_ROLES, NOTIF_DOWNWARD_TARGETS,
  EVAL_SUPERVISOR_ROLES, EVAL_STAFF_ROLES, OBJ_ASSIGN_TO_SUPERVISOR_ROLES, OBJ_ASSIGN_TO_STAFF_ROLES,
  REPORTS_NAV_ROLES,
  isAdmin, isOpsUnrestricted, isMaintUnrestricted, isStaffRole,
};
