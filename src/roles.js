// Roles del sistema y grupos usados para los chequeos de permisos.
// Centralizado acá para que un cambio de permisos futuro se haga en un
// solo lugar en vez de buscar por todos los archivos de rutas.
//
// Roles:
//   admin_general        - todo lo administrativo (usuarios, contraseñas,
//                           áreas, sucursales, logo, respaldo) + ve/gestiona
//                           todo lo demás sin restricción, incluidas TODAS
//                           las sucursales.
//   gerente_mantenimiento - gestiona el módulo de Mantenimiento de punta a
//                           punta (revisa, completa, asigna al Staff de
//                           Mantenimiento), sin restricción de sucursal.
//   gerente_operaciones   - Ronda 15, punto 1: YA NO ve/gestiona todas las
//                           sucursales — queda acotado a las sucursales que
//                           tiene asignadas (user_sucursales), en TODOS los
//                           módulos (antes era "sin restricción" junto con
//                           Admin/Directora; ver isSucursalUnrestricted()
//                           más abajo, que ahora solo incluye a esos dos).
//                           Sigue SIN restricción de ÁREA (no se pidió
//                           acotar eso) y sigue pudiendo cargar anomalías
//                           de mantenimiento (pero no gestionarlas). Dentro
//                           de Administración, puede gestionar usuarios
//                           supervisor/staff_operaciones de SU sucursal
//                           (ver USER_MANAGE_ROLES/GERENTE_MANAGEABLE_ROLES).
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

// Administración del sistema (usuarios, contraseñas, áreas, sucursales,
// logo/marca de agua, respaldo): Administrador General. Ronda 6, sección 5:
// "Directora de Operaciones" es un rol nuevo con EXACTAMENTE los mismos
// permisos funcionales que Administrador General (no es un alias de
// nombre: se agrega explícitamente a cada grupo de roles de este archivo,
// no solo acá, para que cualquier chequeo que use alguno de estos arrays
// directamente — no solo los que pasan por isAdmin() — también la incluya).
const ADMIN_ROLES = ['admin_general', 'directora_operaciones'];

// Ronda 15, punto 1: "sin restricción de SUCURSAL quedan SOLO admin_general
// y directora_operaciones" — literalmente ADMIN_ROLES, pero se nombra
// aparte (en vez de usar ADMIN_ROLES directo en cada archivo) para que quede
// claro en cada call-site que el chequeo es específicamente sobre sucursal,
// no sobre el resto de los permisos de administración. isOpsUnrestricted()
// (más abajo) sigue existiendo con su alcance ORIGINAL — área — porque a
// Gerente de Operaciones NO se le pidió restringir eso, solo sucursal.
const SUCURSAL_UNRESTRICTED_ROLES = ADMIN_ROLES;

// Quiénes ven Operaciones/Calendario/Objetivos en la navegación (espejo de
// OPS_NAV_ROLES del frontend, para poder aplicar el mismo criterio acá,
// ej. quién puede ver el Calendario).
const OPS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario'];

// Pueden crear/editar tareas de Operaciones y ver sus tableros.
const OPS_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// De esos, quiénes ven TODAS las ÁREAS de Operaciones sin que se las tengan
// que asignar (Admin, Directora de Operaciones y Gerente de Operaciones,
// como responsables generales de las áreas). Esto NO cambió en la Ronda 15
// — lo que cambió es la SUCURSAL (ver SUCURSAL_UNRESTRICTED_ROLES arriba):
// Gerente de Operaciones sigue sin necesitar que le asignen áreas, pero
// ahora SÍ necesita que le asignen sucursales para verlas. Supervisor sigue
// acotado a lo suyo en ambas.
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
const NOTIF_REACT_ROLES = ['staff_operaciones', 'staff_mantenimiento', 'proyeccionista', 'staff_inventario'];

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

// ---------------------------------------------------------------------
// Ronda 16, punto 1: quién puede ASIGNAR y EDITAR objetivos individuales.
// El pedido original (PDF) describe una cascada estricta de un solo
// escalón (Directora -> Gerente, Gerente -> Supervisor, Supervisor ->
// Staff, sin saltear ninguno). Rocío aclaró EXPLÍCITAMENTE por chat, al
// mandar el pedido, que esto no es así: Directora de Operaciones,
// Administrador General y Gerente de Operaciones pueden asignar objetivos
// a Staff Y a Supervisor directamente (sin restricción de "un solo
// escalón") — la única regla dura es que nunca se puede asignar de abajo
// para arriba. Esta aclaración de Rocío prevalece sobre el ejemplo
// literal del PDF (que incluso decía explícitamente "la Directora no le
// asigna directo a un Supervisor o a Staff, un Gerente no le asigna
// directo a Staff" — eso es justo lo que Rocío corrigió). Documentado acá
// y en el informe de la ronda.
//
// Administrador General: sin restricción (como ya tenía) — puede asignar
// y editar CUALQUIER objetivo, de cualquier rol.
// Directora de Operaciones: NO es "sin restricción" en este módulo en
// particular (a diferencia del resto de la app, donde Directora = Admin).
// Acá queda en la cascada, en la punta de arriba: puede asignar a
// Gerente, Supervisor o Staff (cualquiera de los tres, sin restricción de
// sucursal — eso no cambió en ningún lado para Directora).
// Gerente de Operaciones: puede asignar a Supervisor o Staff (de SUS
// sucursales — Ronda 15, punto 1), nunca a otro Gerente ni a Directora.
// Supervisor: solo a Staff de Operaciones de sus áreas (como ya existía).
// ---------------------------------------------------------------------
const OBJ_ASSIGN_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// Target = Gerente de Operaciones (nuevo en la Ronda 16: antes un objetivo
// nunca se le podía asignar a un Gerente). Solo Directora/Admin.
const OBJ_ASSIGN_TO_GERENTE_ROLES = ['admin_general', 'directora_operaciones'];
// Target = Supervisor.
const OBJ_ASSIGN_TO_SUPERVISOR_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Target = Staff de Operaciones.
const OBJ_ASSIGN_TO_STAFF_ROLES = ['admin_general', 'directora_operaciones', 'supervisor', 'gerente_operaciones'];
// Rango de la cascada para la regla de edición ("lo edita quien lo
// asignó, o un rol por encima de él en la cascada") — admin_general queda
// afuera de este mapa a propósito porque es un caso aparte, sin
// restricción, resuelto directo en el código con un chequeo de rol.
const OBJ_CASCADE_RANK = { staff_operaciones: 0, proyeccionista: 0, staff_inventario: 0, supervisor: 1, gerente_operaciones: 2, directora_operaciones: 3 };
// Ronda 16, punto 4: pantalla nueva de Tendencia (evolución de los
// objetivos en el tiempo) — el pedido la da como "accesible para Directora
// de Operaciones, Administrador General y Gerente [de Operaciones]",
// nunca Supervisor ni Staff.
const OBJ_TENDENCIA_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];

// ---------------------------------------------------------------------
// Ronda 17, punto 1: Ranking Mensual — Empleado del Mes. El pedido lo
// plantea para "personal" en general, pero el resto del seguimiento
// individual de desempeño de la app (Objetivos personales) ya es
// exclusivo del circuito de Operaciones (Gerente/Supervisor/Staff de
// Operaciones) — se adopta el mismo alcance acá por consistencia, en vez
// de inventar un criterio nuevo para "todo el personal" de cualquier área
// (Mantenimiento incluido). Documentado como interpretación en el informe.
// Quién puede VER el ranking (podio + puntos + posición): todo el circuito
// de Operaciones, Staff incluido (el pedido es explícito: "Staff puede
// visualizar el ranking completo").
const RANKING_VIEW_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario'];
// Quién puede sumar/restar puntos y ver motivos/historial — nunca Staff.
const RANKING_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
// Ronda 19: administrar el CATÁLOGO de ítems de evaluación (crear/editar
// puntos/reordenar/desactivar ítems, crear/renombrar categorías) es más
// restringido que cargar evaluaciones — pedido explícito: Supervisor
// evalúa con el catálogo tal cual está, pero no lo edita.
const RANKING_ITEMS_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Ronda 23, punto 3: ranking de SUPERVISORES. Gerencia (Gerente de
// Operaciones de su sucursal; Admin General y Directora en todos los
// complejos) ve el ranking completo, evalúa, ve el detalle y administra su
// catálogo de ítems. El Supervisor solo ve SU propio puntaje y su posición,
// sin el detalle de los puntos. Staff: nada (ni pantalla ni API).
const RANKING_SUP_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const RANKING_SUP_SELF_ROLES = ['supervisor'];

// Módulo Proyección (docs/proyeccion/). El rol Proyeccionista es un Staff de
// Operaciones que además entra a Proyección.
const OPS_STAFF_ROLES = ['staff_operaciones', 'proyeccionista', 'staff_inventario'];
//  - PROY_VIEW_ROLES: ven Proyección. Admin General y Directora, todos los
//    complejos; el resto, solo sus sucursales (PROY_SCOPED_ROLES).
//  - PROY_EDIT_ROLES: cargan y editan datos (los mismos que ven).
//  - PROY_AUTORIZA_ROLES: autorizan qué contenido se borra de los servidores.
//    Supervisor y Proyeccionista solo ven y confirman el borrado.
//  - PROY_CONFIG_ROLES: frecuencias de limpieza y umbral de lámparas
//    (Gerencia y Dirección).
//  - PROY_GLOBAL_ROLES: cargan publicidades para varios complejos y buscan
//    en todos a la vez (Dirección y Admin).
const PROY_VIEW_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'proyeccionista'];
const PROY_EDIT_ROLES = PROY_VIEW_ROLES;
const PROY_AUTORIZA_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const PROY_CONFIG_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
const PROY_SCOPED_ROLES = ['gerente_operaciones', 'supervisor', 'proyeccionista'];
const PROY_GLOBAL_ROLES = ['admin_general', 'directora_operaciones'];
const PROYECCION_ROLES = PROY_VIEW_ROLES;
// Proyección: quién borra anomalías y pósters (Directora, Admin y Gerentes).
const PROY_BORRA_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];

// Módulo Inventario. El rol "Staff de operaciones e inventario"
// (staff_inventario) es un Staff de Operaciones que además entra a Inventario.
//  - INV_ROLES: ven y modifican todo Inventario. Admin General y Directora,
//    todos los complejos; el resto, solo sus sucursales (user_sucursales).
//  - INV_MANAGE_ROLES: editan o borran notas ajenas (de Supervisor para arriba).
// Staff de Operaciones, Proyeccionista y Mantenimiento no ven nada (403).
const INV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor', 'staff_inventario'];
const INV_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones', 'supervisor'];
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

// Reportes: todos los roles "gerenciales", nunca Staff (ni de Operaciones
// ni de Mantenimiento), que no tienen paneles de gestión para reportar.
const REPORTS_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones', 'supervisor'];

// Proyección R2: quiénes entran a la pantalla Reportes. Los de siempre más el
// Proyeccionista, que ve solo los reportes de Proyección.
const REPORTS_PAGE_ROLES = [...REPORTS_NAV_ROLES, 'proyeccionista', 'staff_inventario'];

// ---------------------------------------------------------------------
// Administración (Ronda 15, punto 1): antes, exclusivo de ADMIN_ROLES.
// Ahora Gerente de Operaciones también entra, pero en un modo ACOTADO: ve
// y gestiona usuarios SOLO de su(s) sucursal(es), y SOLO con rol
// supervisor o staff_operaciones (nunca crea/edita/borra otro gerente,
// admin o directora, ni asigna otra sucursal, ni toca Áreas/Sucursales/
// Logo/Respaldo — eso sigue siendo exclusivo de ADMIN_ROLES).
// ---------------------------------------------------------------------
const ADMIN_NAV_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];
// Roles que un Gerente de Operaciones puede crear/editar/desactivar desde
// Administración (nunca a sí mismo ni a nadie de rango igual o superior).
const GERENTE_MANAGEABLE_ROLES = ['supervisor', 'staff_operaciones', 'proyeccionista', 'staff_inventario'];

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
// Ronda 21, punto 7: el módulo Devoluciones se eliminó del sistema (ya no
// hay ruta, pantalla ni navegación). Las tablas people_profiles /
// feedback_entries se conservan intactas en la base (no se borra
// información), pero ningún rol tiene acceso a ellas.

// Ronda 21, punto 1: cambio de estado manual de una tarea de Mantenimiento
// (Pendiente / En curso / Finalizada, incluida la reversión de una
// finalizada) SIN foto obligatoria. Mismo grupo que ya gestiona el módulo
// (MAINT_MANAGE_ROLES): Gerente de Mantenimiento + Administrador General
// (y Directora, que comparte todos los permisos de Admin General). El
// Staff de Mantenimiento sigue finalizando por su propio endpoint, con la
// foto obligatoria de siempre.
const MAINT_STATUS_CHANGE_ROLES = MAINT_MANAGE_ROLES;
// Ronda 22, punto 4.5: el estado de LECTURA (Leída / No leída) de las tareas
// de Mantenimiento lo cambia ÚNICAMENTE Gerente de Mantenimiento — ni Admin
// General ni Directora (que siguen gestionando todo lo demás). Aplica tanto
// al marcado automático al abrir el detalle como al cambio manual.
const MAINT_READ_STATE_ROLES = ['gerente_mantenimiento'];
// Ronda 23, puntos 1.1 y 1.2: Gerente de Mantenimiento y Administrador
// General pueden (a) cargar una observación sin foto y (b) corregir los
// datos de una observación ya cargada. El resto de los roles conserva sus
// requisitos (foto obligatoria) y no edita.
const MAINT_PHOTO_OPTIONAL_ROLES = ['admin_general', 'gerente_mantenimiento'];
const MAINT_EDIT_DATA_ROLES = ['admin_general', 'gerente_mantenimiento'];

// Ronda 21, punto 2: Controles periódicos (Matafuegos, Handys, Maquinarias,
// Luces de emergencia). Mismo esquema que Mantenimiento:
//  - CONTROLES_MANAGE_ROLES (= MAINT_MANAGE_ROLES): ver, cargar, editar,
//    eliminar y administrar catálogos, en todas las sucursales.
//  - CONTROLES_VIEW_ROLES (= MAINT_CREATE_ROLES): ver y cargar. Gerente de
//    Operaciones y Supervisor quedan acotados a SUS sucursales
//    (MAINT_SCOPED_VIEW_ROLES), igual que en Mantenimiento.
//  - Staff (de Operaciones y de Mantenimiento): sin acceso.
const CONTROLES_MANAGE_ROLES = MAINT_MANAGE_ROLES;
const CONTROLES_VIEW_ROLES = MAINT_CREATE_ROLES;
const CONTROLES_SCOPED_ROLES = MAINT_SCOPED_VIEW_ROLES;
// Correcciones 2026-12, punto 2: cargar controles nuevos. Igual que
// CONTROLES_VIEW_ROLES sin Supervisor (que solo consulta). Gerente de
// Operaciones sigue cargando solo en sus sucursales.
const CONTROLES_CREATE_ROLES = CONTROLES_VIEW_ROLES.filter((r) => r !== 'supervisor');

// Ronda 21, punto 3: Procedimientos (PDF por área).
//  - PROC_MANAGE_ROLES: Administrador General y Gerentes (más Directora,
//    que comparte los permisos de Admin General) — cargan, titulan,
//    organizan y eliminan; ven todas las áreas.
//  - Supervisor: ve todas las áreas (solo lectura).
//  - Staff: solo el área de su rol (Correcciones 2026-12, punto 3; antes los
//    dos Staff veían solo OPERACIONES): Staff de Operaciones -> OPERACIONES,
//    Staff de Mantenimiento -> MANTENIMIENTO.
const PROC_AREAS = ['ADMINISTRACION', 'OPERACIONES', 'CONCESIONES', 'MANTENIMIENTO', 'RRHH'];
const PROC_MANAGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_mantenimiento', 'gerente_operaciones'];
const PROC_FULL_VIEW_ROLES = [...PROC_MANAGE_ROLES, 'supervisor'];
const PROC_STAFF_AREAS = { staff_operaciones: ['OPERACIONES'], proyeccionista: ['OPERACIONES'], staff_inventario: ['OPERACIONES'], staff_mantenimiento: ['MANTENIMIENTO'] };
function procAreasForRole(role) {
  if (PROC_FULL_VIEW_ROLES.includes(role)) return PROC_AREAS;
  return PROC_STAFF_AREAS[role] || [];
}

// Ronda 21, punto 4: el Gerente de Mantenimiento ya no ve los reportes de
// Operaciones ni de Objetivos (sí Mantenimiento, Controles y Mi Tablero).
const REPORTS_OPS_ROLES = REPORTS_NAV_ROLES.filter((r) => r !== 'gerente_mantenimiento');

// Módulo Concesiones (docs/concesiones/PLAN.md, Ronda C1): por ahora acceso
// total solo para Administrador General y Directora de Operaciones. Tiene
// el mismo valor que ADMIN_ROLES pero se nombra aparte para poder sumar
// otros roles más adelante (p. ej. gerentes con solo lectura de sus
// sucursales, vía user_sucursales) sin tocar los demás chequeos.
const CONC_ROLES = ADMIN_ROLES;
// Ronda C5: "Pasar datos desde una copia (.json)" del sistema anterior:
// solo Administrador General (PLAN.md, punto 7).
const CONC_COPIA_ROLES = ['admin_general'];
// Ronda C8 (docs/concesiones/PLAN-2.md): motivos, conteos de supervisores y
// justificaciones. Los acotados a sucursal (Supervisor y Gerente de
// Operaciones) solo ven y actúan sobre sus sucursales (user_sucursales).
//  - CONC_MOTIVOS_ROLES: administrar los motivos de justificación.
//  - CONC_CONTEO_ROLES: importar el conteo diario (el Supervisor, solo ese
//    reporte y solo de sus sucursales).
//  - CONC_JUSTIFICAR_ROLES: cargar justificaciones.
//  - CONC_APRUEBA_ROLES: aprobar o rechazar (la Directora ve, no aprueba).
//  - CONC_JUST_VIEW_ROLES: ver justificaciones.
//  - CONC_SCOPED_ROLES: los que quedan acotados a sus sucursales.
//  - CONC_ACCESS_ROLES: entran a la página de Concesiones (cada uno ve solo
//    sus vistas).
const CONC_MOTIVOS_ROLES = ['admin_general'];
const CONC_CONTEO_ROLES = [...CONC_ROLES, 'supervisor'];
const CONC_JUSTIFICAR_ROLES = [...CONC_ROLES, 'supervisor'];
const CONC_APRUEBA_ROLES = ['admin_general', 'gerente_operaciones'];
const CONC_JUST_VIEW_ROLES = [...CONC_ROLES, 'gerente_operaciones', 'supervisor'];
const CONC_SCOPED_ROLES = ['gerente_operaciones', 'supervisor'];
const CONC_ACCESS_ROLES = CONC_JUST_VIEW_ROLES;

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
  gerente_operaciones: ['staff_operaciones', 'proyeccionista', 'staff_inventario'],
  supervisor: ['staff_operaciones', 'proyeccionista', 'staff_inventario'],
};

// ---------------------------------------------------------------------
// Ronda 15, punto 2: cambio de contraseña. Antes, PATCH /api/me/password
// (cambio VOLUNTARIO de la propia clave) estaba abierto a cualquiera. Ahora
// solo Gerencia/Administración/Dirección pueden cambiar la propia clave por
// su cuenta; Supervisor y Staff (de Operaciones o Mantenimiento) dependen
// de que alguien con permiso de Administración se la resetee. La EXCEPCIÓN
// es el cambio OBLIGATORIO de primer ingreso (must_change_password=1): ese
// sigue andando para cualquier rol, para que nadie quede con la clave que
// le pusieron — se chequea aparte, leyendo la fila actual, no con este grupo.
const PASSWORD_SELF_CHANGE_ROLES = ['admin_general', 'directora_operaciones', 'gerente_operaciones'];

function isAdmin(role) { return ADMIN_ROLES.includes(role); }
// Ronda 15, punto 1: chequeo específico de sucursal — SOLO Admin/Directora.
function isSucursalUnrestricted(role) { return SUCURSAL_UNRESTRICTED_ROLES.includes(role); }
function isOpsUnrestricted(role) { return OPS_UNRESTRICTED_ROLES.includes(role); }
function isMaintUnrestricted(role) { return MAINT_UNRESTRICTED_VIEW_ROLES.includes(role); }
function isStaffRole(role) { return role === 'staff_operaciones' || role === 'staff_mantenimiento' || role === 'proyeccionista' || role === 'staff_inventario'; }
// Módulo Proyección, punto 1: el Proyeccionista funciona igual que el Staff
// de Operaciones en todo lo que no es Proyección (tareas, ranking, rutinas,
// objetivos, notificaciones).
function isOpsStaff(role) { return OPS_STAFF_ROLES.includes(role); }
function canManageRutinaTemplates(role) { return RUTINAS_TEMPLATE_MANAGE_ROLES.includes(role); }
function isRutinasUnrestricted(role) { return RUTINAS_UNRESTRICTED_ROLES.includes(role); }

// Ronda 16, punto 1: ¿userRole puede editar un objetivo que asignó
// assignerRole (sin ser quien lo asignó, ni Admin)? "Por encima en la
// cascada" se resuelve con OBJ_CASCADE_RANK; admin_general se resuelve
// aparte (unrestricted) en cada call-site, nunca entra acá.
function isAboveInObjectiveCascade(userRole, assignerRole) {
  if (!(userRole in OBJ_CASCADE_RANK) || !(assignerRole in OBJ_CASCADE_RANK)) return false;
  return OBJ_CASCADE_RANK[userRole] > OBJ_CASCADE_RANK[assignerRole];
}

module.exports = {
  ROLES, ROLE_LABEL,
  ADMIN_ROLES, SUCURSAL_UNRESTRICTED_ROLES, OPS_MANAGE_ROLES, OPS_UNRESTRICTED_ROLES, OPS_SUPERVISOR_RESTRICTED_ROLES, OPS_NAV_ROLES,
  MAINT_CREATE_ROLES, MAINT_MANAGE_ROLES, MAINT_UNRESTRICTED_VIEW_ROLES, MAINT_SCOPED_VIEW_ROLES,
  CALENDAR_READONLY_ROLES, CALENDAR_VIEW_ROLES,
  NOTIF_CHAT_ROLES, NOTIF_REACT_ROLES, PERSONAL_TASK_ROLES,
  NOTIF_PEER_ROLES, NOTIF_DOWNWARD_TARGETS, PASSWORD_SELF_CHANGE_ROLES,
  EVAL_SUPERVISOR_ROLES, EVAL_STAFF_ROLES,
  OBJ_ASSIGN_ROLES, OBJ_ASSIGN_TO_GERENTE_ROLES, OBJ_ASSIGN_TO_SUPERVISOR_ROLES, OBJ_ASSIGN_TO_STAFF_ROLES, OBJ_CASCADE_RANK, OBJ_TENDENCIA_ROLES,
  RANKING_VIEW_ROLES, RANKING_MANAGE_ROLES, RANKING_ITEMS_MANAGE_ROLES,
  RANKING_SUP_MANAGE_ROLES, RANKING_SUP_SELF_ROLES, PROYECCION_ROLES,
  OPS_STAFF_ROLES, PROY_VIEW_ROLES, PROY_EDIT_ROLES, PROY_AUTORIZA_ROLES, PROY_CONFIG_ROLES, PROY_SCOPED_ROLES, PROY_GLOBAL_ROLES, isOpsStaff,
  INV_ROLES, INV_MANAGE_ROLES, INV_CONFIG_ROLES, PROY_BORRA_ROLES,
  NOV_VIEW_ROLES, NOV_GLOBAL_ROLES, NOV_GERENTE_ROLES, NOV_PUBLICA_ROLES, NOV_COMENTA_ROLES, NOV_STAFF_ROLES, NOV_MODERA_ROLES,
  REPORTS_NAV_ROLES, REPORTS_PAGE_ROLES, ADMIN_NAV_ROLES, GERENTE_MANAGEABLE_ROLES,
  RUTINAS_TEMPLATE_MANAGE_ROLES, RUTINAS_NAV_ROLES, RUTINAS_MANAGE_INSTANCE_ROLES, RUTINAS_UNRESTRICTED_ROLES,
  MAINT_STATUS_CHANGE_ROLES, MAINT_READ_STATE_ROLES, MAINT_PHOTO_OPTIONAL_ROLES, MAINT_EDIT_DATA_ROLES,
  CONTROLES_MANAGE_ROLES, CONTROLES_VIEW_ROLES, CONTROLES_SCOPED_ROLES, CONTROLES_CREATE_ROLES,
  PROC_AREAS, PROC_MANAGE_ROLES, PROC_FULL_VIEW_ROLES, PROC_STAFF_AREAS, procAreasForRole,
  REPORTS_OPS_ROLES,
  CONC_ROLES, CONC_COPIA_ROLES, CONC_MOTIVOS_ROLES, CONC_CONTEO_ROLES, CONC_JUSTIFICAR_ROLES, CONC_APRUEBA_ROLES, CONC_JUST_VIEW_ROLES, CONC_SCOPED_ROLES, CONC_ACCESS_ROLES,
  isAdmin, isSucursalUnrestricted, isOpsUnrestricted, isMaintUnrestricted, isStaffRole, canManageRutinaTemplates, isRutinasUnrestricted,
  isAboveInObjectiveCascade,
};
