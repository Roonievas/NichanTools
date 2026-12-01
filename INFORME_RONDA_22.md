# Informe — Ronda 22

Sigue siendo el mismo sistema, con la misma arquitectura: Node.js sin dependencias y SQLite o Postgres.
Todos los cambios de base son aditivos. No se borró ninguna tabla, columna ni dato.

**Antes de desplegar, leé la sección 15 (pendientes)**. Lo más importante:

- Todo se probó contra SQLite, no contra Postgres.
- En el plan gratuito de Render, los avisos de vencimiento solo se generan mientras el servicio está despierto.

---

## 1. Problemas detectados y sus causas

| Punto | Problema | Causa real |
|---|---|---|
| 1.1 | Los grupos del menú lateral quedaban abiertos después de cerrar sesión | El estado se guardaba en `localStorage` y ningún camino de salida lo borraba. |
| 1.2 | Cierres de sesión mucho antes de los 120 minutos | **Las sesiones vivían solo en memoria del proceso.** En Render (plan gratuito), el servicio se duerme tras unos 15 minutos sin tráfico, y cada redeploy o reinicio arranca un proceso con la lista de sesiones vacía. Por eso se perdían todas las sesiones, sin importar el tiempo transcurrido. Causa secundaria: el temporizador de inactividad era **por pestaña**. Una pestaña olvidada en segundo plano llegaba a los 120 minutos y llamaba a `/api/logout`, lo que cerraba la sesión compartida aunque la persona estuviera trabajando en otra pestaña. |
| 2 | El checkbox "Recordar mi usuario" era enorme y su texto se salía del recuadro | La regla `.login-card input { width: 100% }` también se aplicaba al checkbox. |
| 3.1 | "Nueva tarea personal" no funcionaba | (a) Al Gerente de Mantenimiento el formulario le ofrecía **todas** las sucursales, pero el backend rechazaba cualquier elección con un 403. La regla de la lista y la de la validación no coincidían. (b) El botón se conectaba recién **después** de cargar los datos de la pantalla. Si alguna carga fallaba, el botón quedaba sin evento. (c) Un error al abrir el formulario no se mostraba. |
| 4.4 | Era difícil volver a ver todas las tareas después de filtrar | Al plegar la barra de "Filtros", los filtros seguían aplicados sin ninguna señal visible. El botón "Limpiar" estaba dentro de la barra oculta, sobre todo en celular, donde la barra arranca cerrada. |
| 4.5 | Admin General y Directora también cambiaban el estado de lectura | La regla de marcado usaba `MAINT_MANAGE_ROLES` (Admin, Directora y Gerente de Mantenimiento). |
| 5.3 | Las opciones desactivadas seguían apareciendo al cargar | El frontend las listaba con la etiqueta "(desactivado)". El backend ya las rechazaba, así que se veían pero fallaban al guardar. |
| 5.5 | Se podía cargar el mismo matafuego dos veces en una fecha | Solo se controlaban duplicados dentro de una misma carga, no contra lo ya guardado. |
| 7.5 | Una rutina reprogramada no se podía marcar como realizada | (a) Reprogramar deja la rutina en estado `reprogramada`, y "Empezar", "Marcar como realizada" y el checklist solo aceptaban `pendiente/asignada/en_curso/rehacer`. (b) La nueva fecha se pedía con un `prompt` de texto libre y **no se validaba**. Si se escribía "15/12/2026", la rutina "desaparecía" del calendario porque ninguna celda coincidía. (c) Si el Staff completaba la tarea vinculada de una rutina reprogramada, la rutina no se enteraba. |
| 7.7 | Las rutinas del día se daban por vencidas antes del cierre del turno | "Hoy" se calculaba con la fecha **UTC** del servidor, que en Argentina cambia de día a las **21:00**. Desde esa hora las rutinas del día pasaban a "No hecha" o al día de respaldo. |

## 2. Qué se implementó, punto por punto

| Punto | Estado |
|---|---|
| 1.1 Menú lateral cerrado al cerrar e iniciar sesión | Hecho y probado en navegador |
| 1.2 Sesión de 120 minutos real (persistida en base) | Hecho y probado (reinicio de servidor + vencimiento real) |
| 2.1 / 2.2 Login: texto dentro del recuadro, checkbox de 16 px | Hecho y probado |
| 3.1 Nueva tarea personal | Hecho y probado (API + navegador) |
| 4.1 Mantenimiento: paso inicial de sucursal | Hecho y probado |
| 4.2 Columna Sucursal oculta en esa vista | Hecho y probado |
| 4.3 Sin tabs internos Tareas/Evaluaciones | Hecho y probado |
| 4.4 Filtros: resumen siempre visible, quitar uno o todos | Hecho y probado |
| 4.5 Lectura solo por Gerente de Mantenimiento (frontend y backend) | Hecho y probado |
| 5.1 Presión: SOBRECARGA | Hecho y probado |
| 5.2 Un solo flujo: "Nuevo control de sucursal" | Hecho y probado |
| 5.3 Opciones desactivadas fuera de los registros nuevos | Hecho y probado |
| 5.4 Foco automático en N° Matafuego | Hecho y probado |
| 5.5 Sin duplicados (frontend, backend e índice en base) | Hecho y probado |
| 5.6 Fecha de fabricación | Hecho y probado |
| 5.7 Avisos automáticos de vencimiento | Hecho y probado; ver la limitación de Render en la sección 15 |
| 6 Respuestas a notificaciones | Hecho y probado |
| 7.1 Sucursal como filtro | Hecho y probado |
| 7.2 Flechas sin texto | Hecho y probado |
| 7.3 Reporte de Rutinas en Reportes | Hecho y probado (vista en pantalla + Excel) |
| 7.4 Sin "Rutinas de hoy" | Hecho y probado |
| 7.5 Reprogramación | Hecho y probado |
| 7.6 Sin "Parcial con nota" | Hecho y probado |
| 7.7 Cierre a las 02:00 (hora Argentina) | Hecho y probado (casos de borde) |
| 7.8 Estadísticas plegables | Hecho y probado |
| 8 Descripciones bajo los títulos | Hecho |
| 9 Rediseño visual | Hecho |
| 10 Responsive | Hecho y revisado en tres tamaños |

## 3. Módulos modificados

- Autenticación y sesiones
- Navegación (menú lateral)
- Login
- Mi Tablero
- Mantenimiento
- Controles
- Notificaciones
- Rutinas
- Reportes
- Estilos de todo el sistema

También hubo ajustes menores de texto en Administración, Operaciones > Tareas, Procedimientos y Ranking (punto 8).

## 4. Archivos modificados

**Nuevos**

- `src/schema_ronda22.js`: migraciones de esta ronda.
- `src/controles_alerts.js`: detección de vencimientos y generación de los avisos.
- `INFORME_RONDA_22.md`: este informe.

**Backend**

- `src/auth.js`
- `src/middleware/auth.js`
- `src/routes/auth.js`
- `src/server.js`
- `src/schema.js`: llama a `schema_ronda22`.
- `src/roles.js`
- `src/routes/tasks.js`
- `src/routes/maintenance.js`
- `src/routes/controles.js`
- `src/controles_catalog.js`
- `src/routes/notifications.js`
- `src/routes/rutinas.js`
- `src/routes/reports.js`

**Frontend**

- `public/js/api.js`
- `public/js/roles.js`
- `public/js/task-form.js`
- `public/css/style.css`
- Páginas: `login`, `mi-tablero`, `mantenimiento`, `controles`, `notificaciones`, `rutinas`, `reportes`, `admin`, `board`, `procedimientos` y `ranking` (todas `.html`).

## 5. Frontend

- **Menú lateral.** El estado de los grupos pasa a `sessionStorage`. Se borra al salir (botón, inactividad o sesión vencida) y al cargar `login.html`. La primera pantalla después de iniciar sesión muestra todos los grupos cerrados. No se toca ninguna otra preferencia guardada, como el logo en caché.
- **Inactividad.** La última actividad se comparte entre pestañas. Antes de cerrar por inactividad, la pantalla consulta al servidor (`/api/auth/status`). Un error de red nunca provoca un cierre de sesión.
- **Mi Tablero.** El botón se conecta antes de cargar los datos. Hay manejo de errores, validación de recurrencia sin fecha, token anti doble clic y aviso de "Tarea personal creada". Al crear la tarea desde "Completadas", la pantalla vuelve a "Pendientes" para mostrarla.
- **Mantenimiento.**
  - Primero se elige la sucursal, en el orden Alto Verde, Ruta 20, Alta Gracia, Salsipuedes y 60 Cuadras. La elección se recuerda.
  - El título muestra la sucursal elegida.
  - Se quitaron la columna y el filtro de Sucursal.
  - Hay un resumen de "Filtrando por…" con chips que se pueden quitar de a uno, más "Limpiar filtros" en el resumen y en el estado vacío.
  - Al cambiar de sucursal se reinician Creador y Asignado. Los demás filtros se conservan.
  - El botón "Marcar como leída / no leída" solo aparece para Gerente de Mantenimiento.
- **Controles.**
  - "Nuevo registro" no se muestra en Matafuegos. "Nuevo control de sucursal" pasa a ser el botón principal y permite cargar uno o varios matafuegos.
  - "Agregar fila" lleva el foco al N° Matafuego de la fila nueva. Enter en la última fila agrega otra.
  - Los números repetidos se marcan en rojo mientras se cargan.
  - Se agregaron la columna, el campo y los filtros de fecha de fabricación, y el filtro de Presión.
  - Al precargar el último control, los valores hoy desactivados quedan vacíos, con aviso.
  - Los filtros se pueden recibir desde la URL, para el enlace "Ver registro" de los avisos.
- **Notificaciones.**
  - Botón "Responder" con un hilo propio de cada destinatario con el remitente.
  - En "Enviadas", cada destinatario es un botón que abre su conversación, con indicador de respuesta nueva.
  - Nueva categoría "Vencimientos" con el botón "Ver registro".
- **Rutinas.**
  - Filtro de sucursal junto a los demás filtros.
  - Navegación de semanas y de meses solo con flechas (con `aria-label`).
  - Solo quedan las pestañas Calendario y Editar rutinas.
  - Se quitaron el botón de exportar y "Parcial".
  - Reprogramar usa un diálogo con selector de fecha (no permite fechas pasadas).
  - Las rutinas reprogramadas muestran "↪ desde dd/mm".
  - El día operativo actual se resalta con la marca "Hoy".
  - Las estadísticas quedan detrás del enlace "Ver estadísticas de la semana", con un resumen de una línea.
- **Reportes.** Nueva pestaña "Rutinas", con filtro de sucursal. Sin fechas, toma la semana actual (jueves a miércoles).

## 6. Backend

- **Sesiones.**
  - Nueva tabla `auth_sessions`.
  - El mapa en memoria pasa a ser una caché: se carga desde la base al arrancar, crear y cerrar sesión escriben en la base, y la última actividad se guarda como mucho una vez por minuto por sesión.
  - La política no cambia: 120 minutos sin actividad cierran la sesión en el servidor (y se borra de la base), y se mantiene el tope absoluto de 30 días del token.
  - Nuevo `GET /api/auth/status`, que consulta el estado sin renovar la sesión.
- **Tareas.**
  - `POST /api/tasks` acepta `request_token`, con un índice UNIQUE para evitar duplicados por doble clic o por pedidos simultáneos.
  - La sucursal de una tarea personal se valida con la misma regla que arma la lista del formulario (`canPickPersonalSucursal`).
- **Mantenimiento.**
  - `GET /api/maintenance?sucursal_id=` (siempre dentro del alcance de cada rol).
  - El marcado automático de "Leída" ocurre solo cuando el detalle lo abre un Gerente de Mantenimiento.
  - Nuevo `PATCH /api/maintenance/:id/read`, exclusivo de ese rol. Cualquier otro rol recibe 403, incluso llamando a la API directamente.
- **Controles.**
  - `SOBRECARGA` en el enum de presión.
  - `fecha_fabricacion` en el equipo. Vacía no se modifica.
  - Validación de duplicados (número + fecha + sucursal) en la carga individual, en la carga por sucursal y al editar. Responde 409 con el mensaje "El matafuego N° X ya fue registrado para RUTA 20 el dd/mm/aaaa".
  - Nuevos filtros `fab_from`, `fab_to`, `sin_fabricacion` y `presion`.
- **Avisos de vencimiento** (`src/controles_alerts.js`).
  - Toma el último control de cada matafuego y revisa sus vencimientos de carga y de prueba hidráulica. Si alguno vence dentro de los próximos 30 días (el mismo criterio "Por vencer" de la tabla), genera el aviso.
  - Se agrupan los de una misma sucursal, tipo y mes. Cada aviso incluye N°, ubicación, sucursal, fecha de vencimiento y enlace.
  - No se repiten: cada combinación de matafuego, tipo y mes queda registrada en `ctl_expiry_alerts`, con un índice UNIQUE.
  - Corre al arrancar el servidor (a los 15 segundos) y después cada 6 horas, sin depender de que alguien entre a Controles.
- **Notificaciones.**
  - Categoría `vencimientos` agregada explícitamente al módulo. Sus avisos no entran en la limpieza automática de 30 días.
  - Respuestas por hilo (`thread_user_id`).
  - Las notificaciones de cumpleaños no admiten respuestas (403). Se reconocen por la categoría, por el tipo de evento `cumpleanos_*` o por el título.
  - Responder solo cambia la lectura de quien corresponde.
  - El remitente debe indicar a qué destinatario responde.
- **Rutinas.**
  - `operationalTodayStr()` usa la hora de Argentina menos 2 horas. Se aplica a la generación, al cierre de vencidas, a "esta semana" y a las acciones de campo.
  - Antes de "Empezar", "Marcar como realizada" o tildar el checklist, se aplica el cierre del día y se vuelve a leer la instancia. Pasadas las 02:00 se aplica el comportamiento habitual ("No hecha" o día de respaldo).
  - `reprogramada` se acepta en las acciones de campo y en la sincronización con la tarea vinculada.
  - Reprogramar valida la fecha (formato real, no pasada, distinta de la actual) y el estado. Actualiza la **misma** instancia, sin duplicarla, y deja en el historial "Reprogramada del X al Y".
  - Se puede reprogramar una rutina "No hecha" para recuperarla.
  - `PATCH …/parcial` responde 410 (opción eliminada).
  - El armado del reporte se movió a `buildRutinasReport`, que comparten Reportes y el endpoint viejo de exportación.

## 7. Base de datos

Todas las migraciones son idempotentes y aditivas (`src/schema_ronda22.js`).

**Tablas nuevas**

| Tabla | Para qué |
|---|---|
| `auth_sessions` | Sesiones persistidas |
| `ctl_expiry_alerts` | Vencimientos ya avisados (con índice UNIQUE) |

**Columnas nuevas**

| Columna | Detalle |
|---|---|
| `tasks.request_token` | Con índice UNIQUE parcial |
| `ctl_extinguishers.fecha_fabricacion` | Vacía en los equipos existentes. **No se inventaron datos**: se completa desde la carga o la edición. |
| `notifications.link_url` | Enlace "Ver registro" de los avisos |
| `notification_replies.thread_user_id` | Hilo de cada destinatario |
| `notification_replies.seen_at` | Cuándo vio la respuesta la otra parte |

**Índice UNIQUE parcial `ctl_ext_checks_ext_fecha_manual_uidx`**

- Es `(extinguisher_id, fecha_control) WHERE import_key IS NULL`. Garantiza en la base que no haya duplicados por concurrencia entre cargas manuales.
- No incluye lo importado de los Excel, porque esa importación conserva a propósito filas históricas repetidas.
- Si una base ya tuviera duplicados manuales, el índice no se crea. Queda un aviso en el log y la validación de la aplicación sigue funcionando.

**Datos existentes**

- Las instancias de rutina en estado `parcial` se conservan, se siguen mostrando y en el reporte figuran como "Parcial (histórico)".
- Las respuestas viejas, que eran un hilo compartido, se conservan como "Conversación anterior".

## 8. Permisos

| Acción | Quién puede |
|---|---|
| Cambiar el estado de lectura en Mantenimiento | **Solo Gerente de Mantenimiento**. Admin General y Directora lo pierden; todo lo demás de Mantenimiento sigue igual. |
| Responder notificaciones | Supervisor, Gerente de Operaciones, Gerente de Mantenimiento, Directora y Admin General. Staff sigue reaccionando con 👍/👎. |
| Recibir avisos de vencimiento | Admin General, Directora y Gerente de Mantenimiento (todas las sucursales). Gerente de Operaciones y Supervisor, solo de sus sucursales. Es el mismo alcance que el módulo Controles. |
| Ver el reporte de Rutinas en Reportes | Los mismos roles que gestionan Rutinas. Gerente de Mantenimiento no lo ve, igual que no ve Rutinas. |
| Elegir sucursal en una tarea personal | Gerente de Mantenimiento ahora puede elegir cualquiera de las sucursales que el formulario le ofrece. Antes el backend se lo impedía. |

Ningún otro permiso cambió.

## 9. Filtros revisados y corregidos

| Pantalla | Cambios |
|---|---|
| Mantenimiento | Sucursal como paso inicial; los demás filtros se combinan entre sí; resumen visible; limpieza total o de a uno; reinicio de los filtros dependientes al cambiar de sucursal; `autocomplete=off` para que el navegador no restaure valores viejos. |
| Controles | Filtros nuevos (fabricación y presión); "Limpiar filtros" también en el estado vacío; las opciones desactivadas siguen disponibles **en los filtros**, para buscar registros históricos. |
| Rutinas | La sucursal pasa a ser un filtro; el filtro de supervisor se reinicia al cambiar de sucursal. |
| Reportes | Sucursal en Rutinas. |

## 10. Mejoras visuales

- **Cabina de proyección.** El menú lateral lleva un borde de perforaciones de película y conserva el "haz" de la sección activa.
- **Ícono de cada módulo junto al título de la pantalla**, el mismo del menú, para reconocer de un vistazo dónde se está. Se dibuja con CSS, así que no se pierde cuando la pantalla cambia el texto del título.
- **Tablas.** Encabezado tintado y marca azul en la fila bajo el cursor.
- **Kanban.** Las columnas tienen un borde superior por estado.
- **Botones.** Principales con más presencia.
- **Modales y paneles.** Aparecen con una transición breve, que responde a una acción.
- **Notificaciones.** Franja de color por categoría y respuestas en forma de conversación.
- **Rutinas.** Barra de herramientas ordenada, día actual destacado y medidor de cumplimiento.
- **Controles.** Tarjetas con ícono por tipo de control.
- **Login.** Haz superior en la tarjeta.

Se respetaron la paleta (navy, azul y violeta) y todos los nombres de clase. Se mantuvo `prefers-reduced-motion`.

## 11. Responsive

- **Rutinas.** En tablet y celular, la semana pasa a un carrusel de días que se desplazan de a uno, en vez de 7 columnas aplastadas. Los filtros van de a dos por fila.
- **Modales.** En celular pasan a ser una hoja inferior a todo el ancho, con desplazamiento propio y botones grandes.
- **Paneles de detalle.** Ocupan todo el ancho.
- **Notificaciones.** El formulario de respuesta y las acciones se apilan.
- **Selectores de vista.** Ocupan todo el ancho en celular.
- **Táctil.** Las áreas táctiles miden 44 px o más.
- **Sin depender del hover.** En pantallas táctiles, filas y tarjetas responden al toque.

**Verificado con Playwright** en 1366×860, 820×1100 y 390×844, en 13 pantallas, con los roles Admin General, Supervisor, Gerente de Mantenimiento y Staff de Mantenimiento:

- Sin errores de consola.
- Sin desborde horizontal de la página.

En el barrido masivo, el límite de pedidos propio del sistema (300 cada 5 minutos por IP) devolvía 429 por la cantidad de pedidos automáticos. Para ese barrido, el servidor de prueba se levantó con `RATE_LIMIT_API_MAX` más alto. El límite de producción no se cambió.

## 12. Pruebas realizadas

Todas se hicieron sobre una base SQLite nueva con el seed del proyecto y usuarios de prueba por rol.

**Por API**

| Tema | Qué se probó |
|---|---|
| Sesiones | Persisten tras reiniciar el servidor (misma cookie, 200). Con un TTL de prueba de 4 segundos: actividad a los 2 s → 200; 5 s inactiva → 401 "se cerró por inactividad" y registro borrado de la base. |
| Tarea personal | Admin, Supervisor y Gerente de Mantenimiento. Antes del cambio, Gerente de Mantenimiento con sucursal → 403; después → 200. |
| Lectura en Mantenimiento | `PATCH /read` → 403 para Admin, Directora, Gerente de Operaciones, Supervisor y Staff; 200 para Gerente de Mantenimiento. Abrir el detalle como Admin ya no la marca como leída. |
| Matafuegos | Duplicado dentro de una carga → 400. Duplicado contra lo guardado (carga por sucursal e individual) → 409 con mensaje claro. Mismo número en otra fecha u otra sucursal → 200. Opción desactivada en un registro nuevo → 400; editar un registro viejo que la usa → 200. La opción desactivada no llega a un Supervisor. Filtro por fabricación → OK. Inserción duplicada directa en SQLite → rechazada por el índice UNIQUE. |
| Vencimientos | Primera corrida: 1 aviso que agrupa 2 matafuegos. Segunda y tercera corrida: 0 (sin duplicados). Destinatarios según rol y sucursal. |
| Respuestas | El hilo de cada destinatario es privado. Responder no cambia la lectura de otros. Cuando responde el remitente, solo esa persona vuelve a tener la notificación pendiente. Staff → 403. Cumpleaños → 403 y `can_reply=false`. El remitente sin destinatario elegido → 400. |
| Rutinas | Reprogramar con "15/12/2026" → 400; con una fecha pasada → 400; con una fecha válida → aparece en el día de destino y desaparece del de origen. "Empezar" en una reprogramada → 200. Tildar el último ítem → "validada". Historial: `reprogramada (del X al Y — motivo) > en_curso > validada`. "Marcar como realizada" en una reprogramada → 200. "Parcial" → 410. Fuera de plazo (rutina del día anterior) → 400 "venció… hasta las 02:00", y queda "No hecha". Recuperar una "No hecha" reprogramándola → 200. |
| Día operativo | Lunes 21:30 → lunes (antes daba martes). Martes 01:59 → lunes. Martes 02:00 → martes. |
| Reportes | El módulo Rutinas aparece para Admin. La vista en pantalla devuelve 2 hojas. El Excel se descarga (200). Gerente de Mantenimiento → 403. |

**En navegador (Playwright)**

| Tema | Resultado |
|---|---|
| Menú lateral | 0 grupos abiertos tras el login; 2 abiertos en la misma sesión; 0 después de salir y volver a entrar. |
| Login | Checkbox de 16×16 con el texto dentro de la tarjeta. |
| Mi Tablero | Se abre el formulario, se crea la tarea y aparece en el tablero. |
| Mantenimiento | Sin tabs, sucursales en el orden pedido, 13 columnas sin Sucursal. Filtro → 0 filas → resumen visible con la barra plegada → limpiar → vuelven las filas. El botón de lectura solo aparece para Gerente de Mantenimiento. |
| Controles | Sin "Nuevo registro". Foco en N° Matafuego de la fila nueva. Duplicado marcado en rojo. SOBRECARGA en la lista. Enter agrega una fila. |
| Notificaciones | Se responde y la respuesta aparece en la conversación. |
| Rutinas | Solo Calendario y Editar rutinas. Sin textos "Semana anterior/siguiente". Sin exportar. Estadísticas ocultas que se abren con el enlace. El filtro de sucursal funciona. Sin botón Parcial. |

## 13. Pruebas que pasaron

Todas las listadas en la sección 12.

## 14. Lo que no se probó

- **Postgres (Supabase).** Todo se escribió para los dos motores, con el mismo patrón de las rondas anteriores, pero solo se ejecutó contra SQLite.
- **Dispositivos físicos.** Se emularon tamaños de pantalla en Chromium, sin iPhone ni Android reales ni Safari.
- **Datos reales.** No se probó con la base de producción.

## 15. Pendientes y limitaciones

1. **Avisos de vencimiento en Render gratuito.** El proceso periódico corre solo mientras el servicio está despierto. Al despertar (con la primera visita del día), corre a los 15 segundos, así que los avisos no se pierden, pero pueden llegar con horas de demora si nadie entra. Para que sean puntuales, hay que mantener el servicio despierto: un plan pago, o un "ping" externo cada 10–14 minutos (por ejemplo, UptimeRobot).
2. **Sesiones en Render.** Para que sobrevivan a los reinicios, la base tiene que persistir, es decir, usar Postgres/Supabase (opción B del README). Con SQLite en el disco efímero del plan gratuito, un redeploy borra la base completa, sesiones incluidas.
3. **Vencidos al momento del despliegue.** El aviso se genera en la ventana "Por vencer" (los 30 días previos). Los matafuegos que **ya estaban vencidos** el día del despliegue no generan un aviso retroactivo. Siguen marcados "Vencido" en la tabla.
4. **Fecha de fabricación.** Se guarda como mes y año, igual que las demás fechas de matafuegos. Desde el formulario de edición no se puede borrar un valor ya cargado, solo reemplazarlo.
5. **Rehacer en Rutinas.** Una rutina en estado "Rehacer" cuya tarea vinculada completa el Staff sigue sin sincronizarse. Ya era así antes, no se pidió cambiarlo y quedó igual.
6. **Notificaciones automáticas sin remitente (Sistema).** Quien responde un aviso de vencimiento deja su respuesta registrada con nombre, fecha y hora, pero no hay un remitente que la reciba. Si se quiere que esas respuestas le lleguen a alguien (por ejemplo, a Gerencia de Mantenimiento), hay que definir a quién.
7. **El endpoint viejo `/api/rutinas/export`** se conserva por compatibilidad. Ya no tiene botón en la interfaz.

## 16. Funcionalidades no implementadas

Ninguna de las pedidas quedó sin implementar. Las limitaciones de la sección 15 son las únicas salvedades.
