# Checklist de pruebas — Ronda 7 (Cine Gestión)

Checklist real, armado a partir de las pruebas efectivamente ejecutadas
contra un servidor corriendo de verdad (HTTP directo + Playwright/Chromium
para los flujos de interfaz) — no es una lista de lo que "debería"
funcionar, es lo que se probó y el resultado que dio. ✅ = correcto y
verificado. Usuarios de prueba: uno por rol (`gerente`, `directora1`,
`gerop_test`, `gte-mantenimiento1`, `supervisor1`, `staff1`,
`staff-mantenimiento1`), contraseña `cambiar123`.

Esta ronda trabajó sobre el mismo código entregado en la Ronda 6
(`cine-gestion-v10.zip`). Se revisó primero cómo estaba implementada cada
funcionalidad antes de tocar nada, y los cambios se hicieron puntuales:
no se modificó diseño, colores, tipografías, menús, roles, jerarquía ni
pantallas no mencionadas en el pedido.

---

## 1. Buscador de usuarios en Administración

- ✅ Caja de búsqueda nueva arriba de la tabla de Usuarios, filtra por
  nombre sin importar mayúsculas/minúsculas (probado con "staff" y
  "STAFF1": el primero encuentra a los dos Staff de ejemplo por nombre,
  el segundo no encuentra nada porque busca por nombre, no por usuario —
  tal como se pidió). Al borrar el texto, la tabla vuelve a mostrar a
  todos. No se tocó ninguna otra columna ni acción de la tabla (Editar,
  Activar/Desactivar, Cambiar contraseña, Eliminar siguen igual).

## 2. Ocultar personas sin tareas en el tablero de Operaciones

- ✅ Se revisó el código (`peopleWithAssignedTasks` en `board.html`) y ya
  filtraba correctamente antes de este pedido — se verificó en vivo, no
  se asumió: con nadie asignado, el tablero no muestra ninguna columna de
  persona (solo "Sin asignar"); apenas se le asigna una tarea a
  `staff1` en esa misma área/sucursal, su columna aparece sola, sin
  recargar. El criterio ya se aplicaba por igual a gerentes, supervisores
  y Staff (se separan en una sección plegable aparte, pero la regla de
  "si no tiene tareas, no aparece" es la misma para todos). Las dos
  capturas que mandaron mostraban una versión vieja publicada, distinta
  de la que ya estaba en este código.

## 3. Selector de asignación de tareas por jerarquía + búsqueda

- ✅ El selector de "Asignados" (al crear una tarea nueva y al editarla)
  ahora pide primero elegir el TIPO de usuario (un desplegable con los
  roles presentes) y recién ahí aparece la lista de personas de ese rol,
  con un buscador de nombre debajo (sin distinguir mayúsculas). Probado
  como Admin: el desplegable ofrece Administrador General, Supervisor,
  Staff de Operaciones y Directora de Operaciones; eligiendo "Staff de
  Operaciones" y buscando "ejemplo" aparece solo la persona que
  corresponde.
- ✅ Jerarquía reforzada: como Supervisor, el desplegable de tipos de
  usuario ofrece ÚNICAMENTE "Staff de Operaciones" (antes también se
  podía elegir a otro Supervisor). Confirmado también contra el
  servidor directamente (sin pasar por la interfaz): un Supervisor que
  intenta asignar una tarea a otro Supervisor recibe 403 ("Un Supervisor
  solo puede asignar tareas a Staff de Operaciones"); asignar a su
  propio Staff sigue funcionando normalmente.
- ✅ El selector de asignación de objetivos (en la pantalla Objetivos) no
  se tocó — ya tenía su propio buscador por jerarquía correcto desde
  antes y no estaba roto.

## 4. Editar y eliminar un objetivo (solo quien lo creó)

- ✅ El backend ya restringía esto correctamente desde antes (se revisó
  el código de `PATCH`/`DELETE /api/personal-objectives/:id`); lo que
  faltaba era el botón. Se agregaron "Editar objetivo" y "Eliminar
  objetivo" en el detalle del objetivo, visibles solo para quien lo creó
  (o Admin) — probado: como `supervisor1` (quien lo creó) los dos
  botones aparecen, edita el título y se guarda; como `staff1` (la
  persona asignada, no quien lo creó) ninguno de los dos botones aparece.
  Eliminar borra el objetivo y lo saca de la lista.

## 5. Corregir la creación/asignación de objetivos ("no permite continuar")

- ✅ **Encontrado y corregido un bug real** (no era un reporte sin base):
  al tocar "Asignar objetivo", el formulario tiraba un error de
  JavaScript sin avisar nada en pantalla (`poAssigneeMs is not defined`)
  y el click no hacía absolutamente nada — exactamente el síntoma
  reportado. La causa era una variable declarada dentro del bloque que
  arma el formulario, pero usada desde una función aparte que quedaba
  fuera de ese alcance. Se movió la declaración al nivel del resto del
  estado de la pantalla. Probado después del arreglo: crear un objetivo
  nuevo funciona de punta a punta para Admin, Directora de Operaciones,
  Gerente de Operaciones y Supervisor (los 4 roles que pueden asignar
  objetivos).

## 6. Prioridad URGENTE siempre primero

- ✅ El orden de las tareas (que alimenta todos los tableros, Mi Tablero
  y "Asignadas a mí" por ser todos la misma consulta) ahora pone primero
  cualquier tarea con prioridad Urgente, sin importar su fecha de
  vencimiento ni cuándo se creó, y mantiene el orden de siempre (por
  fecha de vencimiento) para el resto. Probado: una tarea Urgente creada
  al final y sin fecha de vencimiento aparece primera, antes de tareas
  más viejas con prioridad Alta/Media y fechas más próximas.
- No se tocó Mantenimiento (tiene su propio sistema de prioridades,
  Baja/Media/Alta, sin "Urgente" — no es lo que pedía este punto).

## 7. Delegar la tarea completa (no solo subtareas)

- ✅ Un Supervisor que tiene una tarea asignada pero no la creó ahora
  puede delegarla ENTERA a un Staff propio desde un botón nuevo
  ("Delegar" + selector) en la sección "Asignados" del detalle de la
  tarea — sin que aparezca el botón "Editar" completo, que sigue
  bloqueado para él. Probado de punta a punta: título, descripción,
  prioridad y subtareas quedan exactamente iguales; el Staff elegido pasa
  a ser el único asignado y la tarea le aparece en su "Asignadas a mí";
  el Supervisor que delegó deja de verla (ya no está asignado).
- ✅ Jerarquía respetada: intentar delegar a alguien que no sea su propio
  Staff de Operaciones (otro Supervisor, Gerente de Operaciones) es
  rechazado por el servidor. Intentar "delegar" una tarea que el
  Supervisor no tiene asignada también es rechazado.

## 8. Corregir la delegación de subtareas (no aparecía, no notificaba)

- ✅ **Dos bugs reales confirmados y corregidos**: delegarle una subtarea
  a un Staff que no era ya asignado de la tarea principal no se lo
  agregaba como asignado de esa tarea (así que la tarea —y la subtarea—
  no le aparecían en ningún lado), y nunca se mandaba ningún aviso.
  Ahora, al delegar una subtarea (al crearla o al redelegarla), esa
  persona queda agregada como asignada de la tarea principal si no lo
  estaba, y recibe una notificación nueva ("Te delegaron una subtarea").
  Probado con un Staff de prueba que no tenía ninguna tarea asignada:
  antes de la delegación no veía nada en "Asignadas a mí"; después, la
  tarea le aparece y tiene la notificación esperándolo.

## 9. Fotos en comentarios (Supervisor y Staff)

- ✅ El cuadro de comentarios de una tarea ahora tiene un botón de adjuntar
  foto (📷), opcional, además del texto de siempre. Probado: un
  comentario de solo texto (como antes) se sigue guardando y mostrando
  igual; un comentario con foto (probado como Supervisor y como Staff
  asignado) se guarda con su imagen y se puede ampliar haciendo click,
  igual que las fotos de la tarea. Una imagen inválida es rechazada por
  el servidor.

## 10. Corregir el cambio de estado de tareas en Mi Tablero

- ✅ **Bug real confirmado y corregido**: el botón "Mover a:" de una
  tarea personal (y el botón de estado del detalle) no hacían nada —
  la causa era que el control de progreso (agregado en la ronda
  anterior) solo revisaba la lista de asignados de la tarea, que las
  tareas personales nunca usan (usan su propio "dueño"). Se corrigió
  tanto en el servidor como en la pantalla para que, en una tarea
  personal, "la persona asignada" sea su dueña. Probado haciendo el
  click de verdad (no solo llamando a la API): en escritorio y en una
  resolución de celular, el botón "Mover a:" avanza el estado
  correctamente (Pendiente → En progreso → Completada), y lo mismo pasa
  con el botón de estado dentro del detalle de la tarea. También se
  agregó manejo de error visible, para que si algo vuelve a fallar algún
  día no quede en silencio.

## 11. Login sin distinguir mayúsculas/minúsculas en el usuario

- ✅ Iniciar sesión con `GERENTE`, `gerente` o `GeReNte` (contraseña
  correcta) entra igual en los tres casos. Una contraseña incorrecta
  sigue rechazándose igual que siempre — no se tocó la validación de la
  contraseña, solo la comparación del nombre de usuario.

## 12. Tiempo de inactividad a 120 minutos

- ✅ El cierre de sesión automático por inactividad (que antes era de 10
  minutos) ahora es de 120 minutos (2 horas), tanto en el servidor (el
  límite real, que es el que de verdad cierra la sesión) como en el
  aviso del frontend y en el mensaje que se muestra al volver a Login
  ("...por 120 minutos de inactividad").

---

## Regresión general

- ✅ Prueba de regresión completa: las 8 pantallas principales
  (`board.html`, `mi-tablero.html`, `mantenimiento.html`,
  `objetivos.html`, `calendario.html`, `notificaciones.html`,
  `reportes.html`, `admin.html`) cargadas con los 7 roles (56
  combinaciones en total) — todas abren sin errores de JavaScript y sin
  redirecciones inesperadas.
- ✅ Todo lo entregado en la Ronda 6 (que no estaba en este pedido) se
  revisó de paso durante la regresión y sigue funcionando igual: roles y
  permisos, Mantenimiento, Calendario, edición de usuarios, filtro de
  sucursal del tablero de Operaciones, checkboxes alineados.
