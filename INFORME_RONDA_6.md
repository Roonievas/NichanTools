# Informe final — Ronda 6 (Cine Gestión)

Sobre el documento "PROMPT — NUEVA RONDA DE MODIFICACIONES DE CINE
GESTIÓN" (23 secciones). Siguiendo la regla final del pedido ("REGLA
FINAL"): se investigó primero cómo está implementado hoy cada punto, se
documentan las contradicciones encontradas en vez de resolverlas en
silencio, y nada se marca como terminado sin haberlo probado de verdad
contra el sistema corriendo (no solo leyendo el código). El checklist de
pruebas detallado está en `CHECKLIST_PRUEBAS_RONDA_6.md`, aparte de este
informe.

---

## A. Cambios implementados

1. **Permisos de edición de Mantenimiento para Gerente de Mantenimiento**
   (sección 2): investigado a fondo — el flujo de edición
   (`MAINT_MANAGE_ROLES` en `mantenimiento.html`) ya funcionaba
   correctamente en el código, pero se probó de punta a punta por primera
   vez con un navegador real (no solo con la API): login, abrir una tarea
   ajena, editar Observaciones, Guardar, recargar, reabrir — el cambio
   persiste sin error. No se encontró el bug reportado; queda documentado
   así en vez de "marcarlo resuelto" sin evidencia.
2. **Calendario de solo lectura para roles de Mantenimiento** (sección 3):
   el botón "Nuevo evento" y cualquier botón de creación dentro del
   detalle de un día quedan ocultos para Gerente de Mantenimiento y Staff
   de Mantenimiento — verificado con `isVisible()` (no solo con
   `count()`, que cuenta también elementos ocultos en el DOM y había dado
   un falso positivo en una prueba intermedia).
3. **Selector de sucursal para Staff de Mantenimiento** (sección 4): nuevo
   filtro, visible solo cuando el Staff tiene 2 o más sucursales
   asignadas (si tiene una sola, no se muestra — no hace falta elegir).
   Acota la lista de reportes a la sucursal elegida.
4. **Rol "Directora de Operaciones"** (sección 5): rol nuevo con permisos
   equivalentes a Administrador General en todos los módulos
   (Operaciones, Mantenimiento, Objetivos, Calendario, Administración,
   Reportes, Notificaciones). Se agregó a **todos** los arreglos de
   roles relevantes (backend `src/roles.js` y frontend
   `public/js/roles.js`), no solo a uno — se verificó específicamente que
   no quedara ningún lugar que siguiera comprobando `admin_general` en
   solitario sin incluir también a `directora_operaciones`.
5. **Error falso al crear un usuario** (sección 6): causa real encontrada
   y corregida (ver sección B).
6. **Persistencia de la sucursal elegida en Operaciones** (sección 7):
   la selección de sucursal del tablero se guarda y se recupera entre
   sesiones/recargas.
7. **Archivo histórico en Mantenimiento** (sección 8): panel de tareas
   finalizadas con filtro por rango de fechas, mismo patrón ya usado en
   Operaciones — disponible tanto para Gerencia como para la vista de
   Staff.
8. **Orden fijo de sucursales** (sección 9): Alto Verde, Ruta 20, Alta
   Gracia, Salsipuedes, 60 Cuadras — orden consistente en todas las
   pantallas que listan sucursales, en vez de depender del orden de
   inserción en la base.
9. **Delegación de subtareas por el Supervisor** (sección 10): un
   Supervisor puede asignar una subtarea a su propio Staff de
   Operaciones (selector de delegado al agregar una subtarea, acotado a
   su área/sucursal).
10. **Control de progreso exclusivo del asignado** (sección 11): el botón
    de estado rápido y los checkboxes de subtareas solo quedan
    habilitados para la persona asignada a la tarea/subtarea — el resto
    (incluida Gerencia, que conserva la edición completa por separado) lo
    ve deshabilitado. Se agregó también un campo "Estado" al formulario
    de edición completa, para que Gerencia pueda seguir cambiando el
    estado desde ahí sin depender del control rápido.
11. **Ocultar del tablero a personas sin tareas** (sección 12): las
    columnas de personas sin ninguna tarea asignada en la vista actual no
    se muestran (la columna "Sin asignar" se sigue mostrando siempre).
12. **Objetivos con múltiples asignados** (sección 13): un objetivo
    personal puede tener más de un asignado a la vez, con una tabla
    puente nueva (`personal_objective_assignees`) como fuente real de
    verdad; se mantiene la columna singular vieja (`assigned_to`)
    sincronizada con el primer asignado solo por compatibilidad con
    cualquier código que todavía la lea directamente (se encontró y
    corrigió uno: `reports.js`, ver sección B).
13. **Tareas vinculadas a un objetivo, visibles en ambos lados** (sección
    14): una tarea puede tener un `objective_id`; esa misma fila aparece
    tanto en el detalle del objetivo como en los tableros normales de
    Operaciones/Mi Tablero — no hay duplicación de datos.
14. **Objetivos: tablero primero, "Asignar objetivo" como acción**
    (sección 15): la pantalla ahora muestra primero la tabla de
    objetivos existentes; crear uno nuevo es una acción explícita (botón
    "Asignar objetivo") que abre un panel aparte, en vez de tener el
    formulario siempre visible arriba de todo.
15. **Evaluación de objetivos, separada de la evaluación de desempeño**
    (sección 16): nueva tabla/endpoint (`personal_objective_reviews`,
    `POST /api/personal-objectives/:id/reviews`) para puntuar (1-10) y
    comentar el resultado de un objetivo ya finalizado o vencido — es un
    sistema distinto del ya existente "Evaluación" de desempeño por
    rol/usuario (`evaluations`/`staff_evaluations`), que se dejó sin
    tocar y sigue funcionando igual.
16. **Alineación de checkboxes en Administración** (sección 17):
    corregido el desfasaje visual entre los checkboxes de
    Áreas/Sucursales y su etiqueta en el formulario "Nuevo usuario".
17. **Filtro de fecha del archivo visible en mobile** (sección 18):
    confirmado que el filtro de fecha del histórico (tanto el de
    Operaciones como el nuevo de Mantenimiento) no se corta ni queda
    oculto en viewport de celular.
18. **Fin de la fusión automática Calendario/Operaciones** (sección 19):
    los eventos de Calendario y las tareas de Operaciones dejaron de
    combinarse automáticamente — cada uno es su propio flujo
    independiente.
19. **Restricciones estrictas para el Supervisor en tareas ajenas**
    (sección 20): un Supervisor que es asignado a una tarea pero no la
    creó (creada por Admin General, Directora de Operaciones o Gerente de
    Operaciones) no puede editarla de lleno ni borrarla — sí puede tocar
    el control de progreso si es el asignado (consistente con la sección
    11).
20. **Migraciones de base de datos seguras** (sección 21): todo lo nuevo
    se agregó con el mismo patrón ya usado en rondas anteriores —
    funciones `migrateXxx` idempotentes, que miran el estado real de la
    base (no una bandera aparte) antes de decidir si hace falta migrar,
    compatibles con SQLite y Postgres. Probado contra una copia de la
    base de desarrollo con datos reales de rondas anteriores
    (`cine.db.bak_ronda6`): arranca limpio, no pierde ningún dato.
21. **Checklist de pruebas real** (sección 22): ver
    `CHECKLIST_PRUEBAS_RONDA_6.md` — cada punto se probó contra el
    sistema corriendo de verdad, no se dio nada por hecho.
22. **Este informe** (sección 23).

## B. Bugs corregidos (causa + solución)

1. **Error 500 al crear/asignar tareas con cualquier asignado** — bug
   propio, introducido en esta misma ronda y encontrado por las propias
   pruebas (no reportado por nadie).
   - *Causa*: `findRestrictedAssignee()` en `src/routes/tasks.js` tenía
     la consulta SQL con la cantidad de `?` escrita a mano (`role IN (?,
     ?)`, dos signos de pregunta) para `OPS_SUPERVISOR_RESTRICTED_ROLES`
     — un arreglo que, al agregar `directora_operaciones` en esta ronda
     (sección 5), pasó de 2 a 3 elementos. La consulta quedaba con menos
     parámetros `?` que valores para esos parámetros → error de SQLite
     ("column index out of range").
   - *Solución*: generar la cantidad de `?` dinámicamente a partir del
     largo real del arreglo (`roles.OPS_SUPERVISOR_RESTRICTED_ROLES.map(()
     => '?').join(',')`), igual que ya se hace en el resto del archivo
     con `ids`. Se revisó el resto del código en busca del mismo patrón
     de "cantidad de `?` fija" por si había otro caso escondido — se
     encontró un único caso más, en `notifications.js`, pero ese usa un
     arreglo de largo fijo que no cambió en esta ronda, así que no
     representaba un riesgo real.
   - Verificado: antes de la corrección, cualquier creación/edición de
     tarea con asignados devolvía 500; después, 200 — y el bloqueo
     legítimo (Supervisor intentando asignarle una tarea a un Admin)
     sigue devolviendo 403 como corresponde.
2. **Error falso "ya existe un usuario" + usuario huérfano al crear uno
   nuevo** (sección 6).
   - *Causa*: `POST /api/users` insertaba la fila del usuario y después,
     en el mismo `try/catch`, insertaba sus áreas y sucursales — un
     `area_id`/`sucursal_id` inválido o ya borrado hacía fallar esa
     segunda parte, pero el `catch` único mostraba siempre el mismo
     mensaje genérico de "nombre de usuario duplicado", que era
     incorrecto, Y el usuario ya creado en la primera parte quedaba en la
     base, huérfano (sin ninguna de sus áreas/sucursales), sin que nadie
     se enterara.
   - *Solución*: se separaron los dos pasos en `try/catch` distintos, con
     mensajes de error específicos y precisos; se agregó además una
     validación previa que confirma que todas las áreas/sucursales
     elegidas existen antes de intentar crear nada; y si el segundo paso
     falla igual (caso borde), se borra el usuario recién creado en vez
     de dejarlo huérfano.
   - Verificado reproduciendo el bug (crear un usuario con un
     `area_id` inexistente a propósito: antes quedaba un usuario
     fantasma en la base con el error equivocado; después, mensaje
     correcto y sin usuario huérfano) y confirmando que la detección de
     usuario duplicado real sigue funcionando sin cambios.
3. **`reports.js` todavía leía el campo singular viejo de objetivos**
   (consecuencia directa de la sección 13, no un bug reportado
   aparte, pero necesario corregir para que la sección 13 sea realmente
   correcta de punta a punta).
   - *Causa*: la hoja "Objetivos individuales" del export CSV de Reportes
     filtraba y mostraba el asignado de un objetivo usando la columna
     singular vieja `po.assigned_to`, que con objetivos de múltiples
     asignados (sección 13) solo refleja al primero — un Reportes
     generado después de esta ronda hubiera mostrado mal la visibilidad y
     los nombres de objetivos con más de un asignado.
   - *Solución*: reescritas esas condiciones para usar la tabla puente
     `personal_objective_assignees` (con `EXISTS`), y se arma el nombre
     mostrado como la lista completa de asignados (separados por coma),
     no solo el primero.

## C. Archivos modificados

| Archivo | Motivo |
|---|---|
| `src/roles.js` | Rol nuevo `directora_operaciones`: agregado a todos los arreglos de permisos relevantes (`ADMIN_ROLES`, `OPS_*`, `MAINT_*`, `EVAL_*`, `OBJ_*`, `REPORTS_NAV_ROLES`, `NOTIF_*`, etc.). |
| `public/js/roles.js` | Mismo rol nuevo, reflejado en el espejo de permisos del frontend. |
| `src/routes/tasks.js` | Corrección del bug de placeholders SQL dinámicos (ver B.1); lógica de restricción estricta del Supervisor en tareas ajenas (sección 20); soporte de delegado al crear subtareas (sección 10); `objective_id` en la creación de tareas (sección 14). |
| `src/routes/users.js` | Corrección del usuario huérfano / error falso al crear (ver B.2). |
| `src/routes/personal_objectives.js` | Reescritura grande: asignados múltiples vía tabla puente, helper de acceso/permiso actualizado, endpoint nuevo de evaluación de objetivos, tareas vinculadas en el detalle del objetivo. |
| `src/routes/reports.js` | Corrección para leer asignados múltiples de objetivos (ver B.3). |
| `src/schema.js` | Migración nueva: tabla `personal_objective_reviews` + índice; (de una ronda anterior a esta pero dentro del mismo arco de trabajo) migración del `CHECK` de `users.role` para permitir `directora_operaciones`. Todo con el patrón `migrateXxx` idempotente ya usado. |
| `public/mantenimiento.html` | Selector de sucursal para Staff (sección 4) con su filtro; panel de archivo histórico con filtro de fecha (sección 8), reutilizando el patrón ya usado en Operaciones. |
| `public/js/api.js` | `addSubtask` ahora acepta un delegado opcional; método nuevo `addObjectiveReview`. |
| `public/js/task-detail.js` | Permisos de progreso exclusivos del asignado (sección 11); restricción del Supervisor en tareas ajenas reflejada en la UI (botones de editar/borrar); selector de delegado al agregar subtarea (sección 10); campo "Estado" en el formulario de edición completa. |
| `public/objetivos.html` | Reescritura grande: tablero primero + botón "Asignar objetivo" (sección 15); multiselector de asignados al crear y al editar un objetivo ya creado (sección 13); sección "Tareas vinculadas" con creación de tareas desde el objetivo (sección 14); sección "Evaluación del objetivo" nueva y separada del pill general de evaluación de desempeño (sección 16). |

## D. Base de datos

- **Tabla nueva**: `personal_objective_reviews` (`id`, `objective_id` FK
  `ON DELETE CASCADE` a `personal_objectives`, `reviewed_by` FK a
  `users`, `score` 1-10, `notes`, `created_at`), con índice sobre
  `objective_id`.
- **Tabla puente** `personal_objective_assignees` (de la base ya
  existente, usada en esta ronda como fuente real de verdad para
  asignados múltiples — ver sección A.12/B.3): sin cambios de esquema,
  solo pasó a ser la fuente de lectura/escritura principal en vez de la
  columna singular `assigned_to`, que se mantiene sincronizada con el
  primer asignado por compatibilidad hacia atrás.
- **`CHECK` de `users.role`** actualizado para aceptar
  `directora_operaciones` (reconstruyendo la tabla en SQLite, que no
  permite modificar un `CHECK` existente con `ALTER TABLE`; en Postgres,
  sacando y poniendo el `CHECK` directo) — mismo patrón ya usado en la
  migración anterior de 3 a 6 roles.
- Todo se agregó con el mismo patrón de rondas anteriores: funciones
  `migrateXxx` idempotentes, que detectan si hace falta migrar mirando el
  estado real de la base (no una bandera separada), llamadas desde
  `schema.js:init()`, compatibles con SQLite y Postgres sin tocar código
  según el motor. Probado arrancando el servidor contra una copia de la
  base de desarrollo con datos reales de rondas anteriores
  (`data/cine.db.bak_ronda6`) — arranca limpio, sin perder ningún dato
  existente.

## E. Permisos (resumen de lo nuevo/cambiado esta ronda)

| Acción | Admin General / Directora de Operaciones | Gerente de Operaciones | Supervisor | Staff de Operaciones | Gerente de Mantenimiento | Staff de Mantenimiento |
|---|---|---|---|---|---|---|
| Editar una tarea de Mantenimiento | ✅ | — | — | — | ✅ | ❌ |
| Crear/editar eventos de Calendario | ✅ | ✅ | ✅ | n/a | ❌ (solo lectura) | ❌ (solo lectura) |
| Editar de lleno una tarea de Operaciones que le asignaron pero no creó | — | ✅ | ❌ (403) | n/a | — | — |
| Tocar el control rápido de progreso de una tarea/subtarea | solo si es el asignado | solo si es el asignado | solo si es el asignado | ✅ (si es el asignado) | n/a | n/a |
| Delegar una subtarea a su Staff de Operaciones | ✅ | ✅ | ✅ (a su propio Staff) | ❌ | n/a | n/a |
| Asignar un objetivo a varias personas a la vez | ✅ | ✅ (a Staff/Supervisor según corresponda) | — | — | n/a | n/a |
| Evaluar un objetivo ya finalizado/vencido | ✅ | ✅ | — | ❌ (nunca el propio asignado) | n/a | n/a |
| Ver filtro de sucursal propio (2+ sucursales) | n/a | n/a | n/a | n/a | n/a | ✅ |

`directora_operaciones` se comporta exactamente igual que
`admin_general` en absolutamente todas las filas de esta tabla y en
cualquier otro permiso del sistema — fue el criterio de diseño explícito
de la sección 5, verificado módulo por módulo (ver checklist).

## F. Seguridad

- Todos los permisos de esta tabla están aplicados en el **backend**
  (`requireRole`/chequeos explícitos en cada ruta), no solo ocultando
  botones en el frontend — se verificó llamando a la API directamente
  con la cookie de sesión de cada rol, sin pasar por la interfaz, para
  confirmar que el código de estado (200/400/403) es el esperado en cada
  caso, incluidos los casos de bloqueo (Supervisor intentando asignar una
  tarea a un Admin → 403; Supervisor intentando editar de lleno una tarea
  ajena → bloqueado).
- El bug de la sección B.1 (placeholders SQL con cantidad fija) es, en sí
  mismo, un recordatorio de por qué ese patrón es riesgoso más allá del
  error 500 que causó: una cantidad de `?` fija que no coincide con el
  arreglo real puede, en otros motores o consultas, generar
  comportamientos inesperados en los parámetros que sí llegan a
  ejecutarse. Se corrigió generándolos siempre a partir del largo real
  del arreglo.
- Validación de áreas/sucursales existentes agregada en `POST
  /api/users` (sección B.2) evita que una creación de usuario a medio
  terminar quede en un estado inconsistente en la base.
- No se tocó nada del esquema de autenticación/sesión (cookie HMAC +
  seguimiento de actividad por sesión) agregado en la ronda anterior —
  sigue funcionando exactamente igual, no era parte de este pedido.

## G. Objetivos y Operaciones (cómo quedó integrado)

- Un objetivo personal ahora puede tener **varios asignados**, con la
  tabla puente `personal_objective_assignees` como fuente real de verdad
  tanto para crear como para editar después quién está asignado.
- Una tarea puede **vincularse a un objetivo** (`tasks.objective_id`): esa
  misma fila de la base aparece en el detalle del objetivo ("Tareas
  vinculadas", con su propio mini-formulario de creación con
  área/sucursal/prioridad/asignados) Y en los tableros normales de
  Operaciones y Mi Tablero — abrir esa tarea desde cualquiera de los dos
  lugares abre exactamente el mismo componente de detalle, con los mismos
  datos, no una copia separada.
- La **evaluación de un objetivo** (puntaje + notas sobre el resultado
  final de ESE objetivo, una vez finalizado o vencido) es un sistema
  nuevo y separado del sistema general de "Evaluación" de desempeño por
  persona que ya existía — ambos conviven en la misma pantalla de
  Objetivos pero son dos tablas y dos endpoints distintos, y nunca puede
  evaluar un objetivo la propia persona asignada a él (sería
  autoevaluación).
- La reorganización de la pantalla (tablero de objetivos primero, "Asignar
  objetivo" como acción explícita) no cambió ningún dato ni permiso — es
  puramente de presentación.

## H. Pruebas realizadas

Resumen; el detalle completo, punto por punto, está en
`CHECKLIST_PRUEBAS_RONDA_6.md`. Toda la verificación se hizo con tráfico
HTTP real contra un servidor corriendo de verdad (no simulado) más un
navegador real (Playwright/Chromium) para los flujos de interfaz —
incluyendo, en varios casos, dar de alta datos de prueba temporales
(una segunda sucursal, un rol nuevo) para poder probar un escenario que
no existía todavía en la base de desarrollo, y revertirlos después.

- ✅ Prueba de humo completa: los 7 roles de ejemplo navegando las 7
  pantallas principales (49 combinaciones) — cero errores de consola y
  cero errores 500 del servidor.
- ✅ Gerente de Mantenimiento edita y guarda una tarea de Mantenimiento de
  punta a punta, con persistencia confirmada al reabrir.
- ✅ Calendario de solo lectura para roles de Mantenimiento, verificado
  con `isVisible()` (se corrigió en el camino un falso positivo de una
  prueba anterior que usaba `count()`, que cuenta también elementos
  ocultos).
- ✅ Filtro de sucursal del Staff de Mantenimiento, probado dándole
  temporalmente una segunda sucursal a un usuario de prueba: aparece el
  selector con ambas opciones y el filtro reduce correctamente la lista
  (11 → 7 reportes); se revirtió el dato de prueba al terminar.
- ✅ `directora_operaciones` con paridad total con `admin_general`,
  verificado navegando las 7 pantallas y comparando con el mismo
  recorrido como `admin_general` — mismo acceso, mismo contenido, cero
  denegaciones.
- ✅ Bug de creación de usuario huérfano, reproducido antes de corregir
  (usuario fantasma confirmado en la base) y confirmado corregido
  después (mensaje correcto, sin usuario huérfano, duplicados reales
  todavía detectados).
- ✅ Bug de error 500 en creación/asignación de tareas, reproducido antes
  de corregir y confirmado corregido después, con el bloqueo legítimo
  (Supervisor → Admin) todavía funcionando.
- ✅ Archivo histórico de Mantenimiento: búsqueda sin filtro encuentra
  los 7 reportes finalizados de la base de prueba; panel "vacío" se
  oculta correctamente (verificado por `display`/cantidad de filas, no
  solo por texto).
- ✅ Columnas de personas sin tareas ocultas en el tablero, verificado
  recorriendo todas las combinaciones de sucursal/área de la base de
  prueba.
- ✅ Control de progreso exclusivo del asignado, verificado en ambos
  sentidos: no-asignado (deshabilitado) y asignado (habilitado, sin
  botón de edición completa visible por no tener ese permiso).
- ✅ Objetivos: creación con múltiples asignados, edición de asignados ya
  creado, tarea vinculada visible en ambos lados, evaluación de objetivo
  bloqueada mientras está vigente y permitida una vez vencido — todo
  probado contra la API real, con un objetivo de fecha futura para
  confirmar el caso "todavía no evaluable" después de que un primer
  intento diera un falso positivo por usar sin querer un objetivo de
  prueba que ya tenía fecha pasada.
- ✅ Alineación de checkboxes en Administración, confirmada visualmente
  con una captura de pantalla.
- ✅ Sin scroll horizontal en viewport de celular en las 8 pantallas
  principales.
- ✅ Todos los archivos `.js` tocados (backend) y los `<script>`
  embebidos de cada página HTML tocada pasan `node --check`.

## I. Problemas pendientes

- **Nada de lo pedido en las 23 secciones quedó sin resolver**, con la
  salvedad honesta de la sección 2 (ver A.1): se investigó a fondo y se
  probó de punta a punta por primera vez con navegador real, pero el bug
  reportado específicamente no se pudo reproducir en el código actual —
  no es algo pendiente de arreglar, es algo que se investigó y no se
  encontró roto.
- **Fuera de alcance de este pedido, pero vale dejarlo anotado**: la
  columna singular vieja `assigned_to` en `personal_objectives` se
  mantiene sincronizada con el primer asignado solo por compatibilidad —
  si en el futuro se encuentra algún otro lugar del código (además de
  `reports.js`, ya corregido) que todavía la lea directamente en vez de
  usar la tabla puente `personal_objective_assignees`, va a mostrar
  información incompleta en objetivos con más de un asignado. No se hizo
  una búsqueda exhaustiva de absolutamente todo el código por fuera de lo
  tocado en esta ronda, ya que el pedido no incluía una auditoría
  general del sistema.
- Como ya quedó anotado en el informe de la ronda anterior y sigue sin
  haber cambiado: las fotos se siguen guardando como `data:` base64
  dentro de las columnas de la base, no en un storage de archivos aparte
  — no es parte de esta ronda, pero sigue siendo el paso natural el día
  que el volumen de fotos acumuladas empiece a pesar.
