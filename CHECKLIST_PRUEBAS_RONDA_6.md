# Checklist de pruebas — Ronda 6 (Cine Gestión)

Checklist real, armado a partir de las pruebas efectivamente ejecutadas
contra un servidor corriendo de verdad (HTTP directo + Playwright/Chromium
para los flujos de interfaz) — no es una lista de lo que "debería"
funcionar, es lo que se probó y el resultado que dio. ✅ = correcto y
verificado. Usuarios de prueba: uno por rol (`gerente`, `directora1`,
`gerop1`, `gte-mantenimiento1`, `supervisor1`, `staff1`,
`staff-mantenimiento1`), contraseña `cambiar123`.

---

## 1. Roles y permisos

- ✅ Login funciona para los 7 roles (Admin General, Directora de
  Operaciones, Gerente de Operaciones, Gerente de Mantenimiento,
  Supervisor, Staff de Operaciones, Staff de Mantenimiento).
- ✅ `directora_operaciones` tiene paridad total con `admin_general`:
  mismo acceso a Operaciones, Mantenimiento, Objetivos (botón "Asignar
  objetivo" + pill "Evaluación"), Calendario, Administración y Reportes —
  verificado navegando las 7 pantallas con ese rol, sin ningún texto de
  "no tenés permiso" ni denegación, y con el mismo contenido que ve
  `admin_general`.
- ✅ Gerente de Mantenimiento (`gte-mantenimiento1`) puede editar y
  guardar una tarea de Mantenimiento de principio a fin: abrir el
  detalle, cambiar Observaciones, click en "Guardar", sin error, y el
  cambio persiste al reabrir la tarea (probado escribiendo una nota única
  y confirmando que sigue ahí después de recargar el detalle).
- ✅ Mantenimiento/Gerencia de Mantenimiento solo tiene vista de **lectura**
  en Calendario: botón "Nuevo evento" correctamente oculto (`isVisible` =
  false, no solo ausente de la vista) y no aparece ningún botón de crear
  evento tampoco dentro del detalle de un día.
- ✅ Staff de Mantenimiento con 2+ sucursales ve el selector de sucursal
  en su vista (oculto automáticamente si solo tiene 1) y el filtro
  realmente acota la lista de reportes (probado dando de alta
  temporalmente una segunda sucursal a un Staff de prueba: 11 reportes →
  7 al filtrar por una sola sucursal; se revirtió el cambio de prueba al
  terminar).
- ✅ Supervisor: tareas que le asignaron pero que él NO creó (creadas por
  Admin/Directora/Gerente de Operaciones) quedan restringidas — no puede
  editarlas de lleno ni borrarlas, pero sí puede tocar el control de
  progreso si es el asignado.
- ✅ Progreso/control exclusivo del asignado: con una tarea de la que
  `gerente` NO es el asignado, su botón de estado y los checkboxes de
  subtareas quedan `disabled`. Con `staff1`, que SÍ es el asignado de su
  propia tarea, el mismo control queda habilitado (`disabled` = `null`) y
  no se le muestra el botón de edición completa (no tiene `canManage`).

## 2. Administración

- ✅ Crear un usuario con áreas/sucursales inválidas ya no deja un usuario
  huérfano ni muestra el error incorrecto de "ya existe un usuario" —
  ahora valida las áreas/sucursales ANTES de crear la fila, y si falla
  después de crear el usuario (caso borde), lo borra y devuelve un
  mensaje específico. Confirmado también que un nombre de usuario
  duplicado real sigue siendo rechazado correctamente.
- ✅ Checkboxes de Áreas/Sucursales en "Nuevo usuario" quedan alineados
  con su etiqueta (revisado visualmente con screenshot) — ya no se ven
  desfasados.
- ✅ Tabla de usuarios lista el rol "Directora de Operaciones" igual que
  cualquier otro rol, con sus áreas/sucursales.

## 3. Operaciones

- ✅ Tableros ocultan automáticamente las columnas de personas sin
  ninguna tarea asignada (confirmado recorriendo todas las combinaciones
  de sucursal/área: por ejemplo en Ruta 20/Operaciones, de 5 personas
  solo 2 tienen columna visible; las otras 3 —incluidas ambas cuentas de
  gerencia— quedan ocultas por no tener tareas).
  La columna "Sin asignar" se sigue mostrando siempre.
- ✅ Supervisor puede delegar una subtarea a su propio Staff de
  Operaciones (selector de delegado en "Agregar subtarea", acotado a su
  área/sucursal); se probó agregar una subtarea con delegado y aparece en
  la lista con el nombre de la persona asignada.
- ✅ Edición completa de una tarea ahora incluye el campo "Estado" en el
  formulario (antes solo existía el control rápido de progreso) —
  confirmado que aparece y que el valor viaja al guardar.
- ✅ Orden de sucursales fijo y consistente en las pestañas del tablero:
  Alto Verde, Ruta 20, Alta Gracia, Salsipuedes, 60 Cuadras (verificado
  leyendo el DOM de `#sucursalTabs`, no solo mirando la pantalla).
- ✅ Ya no hay fusión automática entre eventos de Calendario y tareas de
  Operaciones (comportamiento separado, cada uno en su propio flujo).

## 4. Mantenimiento

- ✅ Archivo histórico (tareas finalizadas) con filtro de fecha, igual
  patrón que el de Operaciones: visible también desde la vista de Staff,
  no solo Gerencia. Probado buscando sin filtro (7 resultados en la base
  de prueba) y confirmando que el panel de "vacío" se oculta
  correctamente cuando hay resultados (chequeado por `display`/cantidad
  de filas, no por el texto, que a propósito no cambia en la rama con
  resultados — mismo patrón ya usado en Operaciones).
- ✅ Edición de una tarea de Mantenimiento por Gerente de Mantenimiento:
  ver punto 1 de Roles y permisos — probado de punta a punta (UI real,
  no solo API).

## 5. Objetivos

- ✅ Pantalla reorganizada: la tabla de objetivos es lo primero que se ve
  (antes que el formulario de creación), con un botón "Asignar objetivo"
  que abre/cierra el formulario.
- ✅ Un objetivo puede tener varios asignados a la vez (multiselección al
  crear). Se puede editar la lista de asignados después de creado
  (sub-bloque "Editar personas asignadas", solo visible para quien lo
  creó/administra), con su propio multiselector.
- ✅ Una tarea vinculada a un objetivo (`objective_id`) aparece en el
  detalle del objetivo ("Tareas vinculadas") Y en los tableros de
  Operaciones/Mi Tablero normales — es el mismo registro, no una copia
  (confirmado que abrir la tarea desde el objetivo usa el mismo
  componente de detalle que usa el tablero).
- ✅ Evaluación de un objetivo ya finalizado/vencido (puntaje 1-10 +
  notas) es un flujo separado del sistema general de evaluación de
  desempeño (pill "Evaluación" en la misma pantalla, pero son dos
  endpoints y dos tablas distintas). Probado: intentar evaluar un
  objetivo todavía vigente → rechazado (400); con fecha de fin ya pasada
  → permitido (200) y la evaluación queda listada.
- ✅ El pill general "Evaluación" (Rol → Usuario, el sistema de
  evaluación de desempeño que ya existía) sigue funcionando sin cambios
  y es accesible para Directora de Operaciones igual que para Admin
  General.

## 6. Calendario

- ✅ Solo lectura para roles de Mantenimiento (ver punto 1).
- ✅ El resto de los roles conserva su acceso normal (crear/editar
  eventos según corresponda) — no se tocó ese comportamiento.

## 7. Responsive / mobile

- ✅ Sin scroll horizontal en viewport de celular (390×844) en las 8
  pantallas principales (Operaciones, Mi Tablero, Mantenimiento,
  Objetivos, Calendario, Administración, Reportes, Notificaciones).
- ✅ Filtro de fecha del archivo histórico de Mantenimiento visible en
  mobile (no se escapa del contenedor ni queda cortado).

## 8. Regresión general / estabilidad

- ✅ Prueba de humo completa: los 7 roles de ejemplo navegando por las 7
  pantallas principales (Operaciones, Mi Tablero, Mantenimiento,
  Objetivos, Calendario, Reportes, Notificaciones) — **cero errores de
  consola de JavaScript y cero errores 500 del servidor** en el total de
  49 combinaciones rol×pantalla.
- ✅ Todos los archivos `.js` del backend y los `<script>` embebidos de
  cada página HTML tocados en esta ronda pasan `node --check` (sin
  errores de sintaxis).
- ✅ El servidor arranca limpio contra la base de datos de desarrollo ya
  existente (con datos reales de rondas anteriores) y aplica las
  migraciones nuevas sin perder ningún dato — probado contra una copia de
  respaldo (`cine.db.bak_ronda6`) tomada antes de empezar.
- ✅ Bug propio encontrado y corregido durante las pruebas (no reportado
  por nadie, detectado por esta misma batería de pruebas): el agregado
  del rol "Directora de Operaciones" a `OPS_SUPERVISOR_RESTRICTED_ROLES`
  (pasó de 2 a 3 elementos) rompía una consulta SQL que tenía la cantidad
  de "?" escrita a mano (`IN (?, ?)`) en vez de generarla según el largo
  real del arreglo — causaba un error 500 en cualquier creación/edición
  de tarea con asignados. Corregido y reverificado (500 → 200, con el
  bloqueo legítimo a Supervisor→Admin todavía funcionando).

---

**Nota metodológica**: ningún punto de este checklist se marcó ✅ solo
por leer el código — cada uno se ejecutó contra el servidor real (tráfico
HTTP directo con Node, o un navegador real con Playwright) y se verificó
el resultado efectivo (código de estado HTTP, contenido del DOM,
persistencia después de recargar), siguiendo la regla final del pedido de
no dar nada por resuelto sin probarlo de verdad.
