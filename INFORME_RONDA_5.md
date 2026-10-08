# Informe final — Ronda 5 (Cine Gestión)

Sobre el documento "PROMPT — NUEVAS MODIFICACIONES CINE GESTIÓN" (28
secciones). Siguiendo la regla final del pedido, cada punto se investigó
primero (cómo está implementado hoy) y después se modificó — en los bugs
reportados que no se pudieron reproducir, se documenta honestamente en vez
de "darlos por arreglados".

---

## A. Cambios realizados

1. **Eliminar tareas de Mantenimiento** (sección 1): nuevo `DELETE
   /api/maintenance/:id`, habilitado solo para Admin General y Gerente de
   Mantenimiento. Borra en cascada sus fotos (`maintenance_report_images`)
   y evaluaciones (`maintenance_evaluations`) — no quedan registros
   huérfanos. Botón "Eliminar tarea" (con confirmación) en el detalle,
   visible solo para esos dos roles.
2. **Fotos al crear una tarea** (sección 2): selector de fotos nuevo con
   dos botones — "Elegir de la galería" (input de archivo normal) y "Tomar
   foto" (input con `capture="environment"`, abre la cámara directo en
   celulares). Se puede combinar: elegir varias de la galería y después
   sacar una foto más, o al revés.
3. **Múltiples fotografías** (sección 3): el input de galería ahora acepta
   `multiple` — se pueden elegir varias a la vez (ej. 5), todas se procesan
   y se agregan a una galería (ninguna reemplaza a otra). Se puede seguir
   agregando fotos después de creada la tarea (botón "+ Agregar fotos" en
   el detalle). Las tareas de Operaciones (que ya soportaban varias fotos)
   no se tocaron y siguen funcionando igual.
4. **Evitar tareas duplicadas por doble click** (sección 4): el botón
   "Guardar"/"Cargar observación" se deshabilita apenas se hace click
   (muestra "Guardando...") y la protección real está en el backend: cada
   apertura del formulario genera un `request_token` nuevo, que viaja con
   la creación; la tabla tiene un índice `UNIQUE` sobre esa columna, así
   que si dos requests con el mismo token llegan (incluso casi al mismo
   tiempo), como mucho una crea la fila — la otra recibe la tarea ya creada
   en vez de un error o una fila nueva. Verificado con dos requests
   concurrentes reales (no solo "click rápido" en el navegador).
5. **Gerente de Mantenimiento no puede modificar una tarea** (sección 5):
   investigado a fondo (ver sección B de este informe) — **no se pudo
   reproducir**. El flujo de edición/asignación funciona correctamente para
   ese rol en el código actual, con y sin reload, en tareas propias y
   ajenas.
6. **Área "Lobby"** (sección 6): agregada a la lista fija de áreas físicas
   de Mantenimiento (`MAINT_AREAS`, en `src/routes/maintenance.js`).
   Disponible en creación, edición, filtros y en el selector del formulario
   de autorregistro del Staff. No es una sucursal, es un lugar físico.
7. **Filtros en la tabla de Mantenimiento** (sección 7): filtros por
   Estado, Prioridad, Sucursal, Área, Descripción (texto libre), Creador,
   Asignado, Leída/No leída y rango de fechas de carga. Pill "☰ Filtros"
   para mostrar/ocultar la barra (igual patrón que Operaciones) — ningún
   filtro desaparece permanentemente, solo se oculta la barra completa.
8. **Columna Descripción** (sección 8): ahora se puede agrandar/achicar
   arrastrando el borde de su encabezado (se guarda el ancho elegido por
   navegador); además el ancho por defecto es más grande que antes.
9. **Foto obligatoria al finalizar** (sección 9): el Staff de Mantenimiento
   no puede finalizar una tarea sin adjuntar al menos una foto del trabajo
   terminado — validado en el frontend (feedback inmediato) y, de verdad,
   en el backend (`POST /api/maintenance/:id/complete` devuelve 400 sin
   foto, sin importar qué mande el cliente).
10. **Orden cronológico + filtro de prioridad para el Staff** (sección 10):
    las tareas del Staff se ordenan por la fecha más específica disponible
    (fecha máxima → fecha para realizar → fecha de carga) y se puede
    filtrar por Prioridad (alta/media/baja, las que ya existían).
11. **Selector Lista/Cuadro para el Staff** (sección 11): mismo patrón que
    Operaciones. Tocar una tarea (en cualquiera de las dos vistas) abre el
    mismo detalle completo que usa Gerencia (descripción, sucursal, área,
    prioridad, estado, fecha, asignado, galería de fotos, observaciones).
12. **Parpadeo al recargar Mantenimiento** (sección 12): se cachea en
    `localStorage` la última combinación rol/vista que funcionó en ese
    navegador, y se pinta ANTES de esperar la respuesta de `/api/me` — la
    vista correcta queda en el primer frame en el caso normal (mismo
    usuario recargando), en vez de mostrar un contenedor y después otro.
13. **"Agregar tarea realizada" (Staff)** (sección 13): nuevo botón y
    formulario para que el Staff de Mantenimiento registre un trabajo que
    ya hizo (sucursal, área, descripción, foto obligatoria). Usa un
    endpoint propio (`POST /api/maintenance/self-report`) que **siempre**
    fija `created_by` y `assigned_to` en el propio usuario y el estado en
    "finalizada", sin importar qué otro valor mande el body — así es
    estructuralmente imposible usarlo para crear tareas y asignárselas a
    otra persona.
14. **"Completadas" en Mi Tablero** (sección 14): deja de ser un botón que
    aparece/desaparece — ahora es una pestaña que está siempre visible y
    lista TODO el historial (nunca se borra nada de la base). Lo que
    cambia con el día es la tarea del listado "Pendientes": una tarea
    completada hoy todavía se ve ahí (en su propia columna, "Completadas
    hoy"); desde el día siguiente deja de listarse en "Pendientes" pero
    sigue disponible en "Completadas" para siempre.
15. **Lentitud del sistema** (sección 15): ver sección G de este informe —
    se diagnosticó la causa antes de tocar nada, como pedía el documento.
16. **Cierre automático de sesión por inactividad** (sección 16): a los 10
    minutos sin actividad real (clicks, teclado, movimiento de
    mouse/touch, scroll, navegación) se cierra la sesión sola y se
    redirige a Login.
17. **Seguridad de ese cierre** (sección 17): el cierre es real a nivel
    servidor (ver sección F) — no es "mandar a Login con el token todavía
    válido".
18-26. **Revisión de arquitectura** (Hostinger, Wix, Vercel, Neon vs.
    Supabase, Postman, JWT): análisis completo en la sección H. **No se
    cambió nada de la arquitectura** — es solo el análisis pedido.
27. **Pruebas**: ver sección I.
28. **Este informe** + el paquete `cine-gestion-v9.zip`.

## B. Bugs corregidos (causa + solución)

1. **Solo se podía cargar UNA foto en total, nunca más** (sección 2-3).
   - *Causa*: `maintenance_reports` tenía una sola columna
     `photo_data_url TEXT NOT NULL` — no existía ninguna tabla de galería
     para Mantenimiento (a diferencia de Operaciones/Objetivos, que ya
     usaban el patrón `task_images`/`personal_objective_images`).
   - *Solución*: nueva tabla `maintenance_report_images` (mismo patrón, con
     `kind` = `'inicial'` o `'finalizacion'`), con `ON DELETE CASCADE`. Se
     mantiene `photo_data_url`/`completion_photo_data_url` como "foto de
     portada" para no romper nada que ya las usaba (miniaturas en listado y
     tarjetas), pero la fuente real de la galería es la tabla nueva.

2. **Doble click en "Guardar" creaba tareas duplicadas** (sección 4).
   - *Causa*: no existía ningún mecanismo de deduplicación — ni en el
     frontend (el botón no se deshabilitaba) ni en el backend (cada POST
     insertaba una fila nueva sin preguntar si ya existía una igual).
   - *Solución*: `request_token` generado una vez por apertura del
     formulario + índice `UNIQUE` en la base. El backend, antes de
     insertar, busca si ese token ya existe (devuelve la fila existente); y
     si dos inserts llegan casi al mismo tiempo, el `UNIQUE` hace fallar al
     segundo, que entonces busca y devuelve la fila que el primero sí creó.
     Se probó con dos requests disparadas en simultáneo (`Promise.all`, no
     solo clicks rápidos en el navegador): quedó UNA sola fila.

3. **Foto de finalización no era obligatoria de verdad** (sección 9).
   - *Causa*: `POST /api/maintenance/:id/complete` no pedía ni validaba
     ninguna foto — solo guardaba `staff_notes`.
   - *Solución*: ahora exige al menos una foto válida (`data:image/...`) y
     devuelve 400 si falta, usando la misma validación que la carga
     inicial. Probado: completar sin foto → 400; con foto → 200.

4. **Reporte de "Gerente de Mantenimiento no puede modificar una tarea"**
   (sección 5) — **no reproducido**.
   - Se probó, con tráfico real (HTTP directo + un browser real con
     Playwright): login como Gerente de Mantenimiento, editar una tarea
     propia, editar una tarea creada por Admin, asignar Staff, guardar,
     recargar y reabrir — todo funcionó, con y sin reload, en tres
     escenarios independientes.
   - El síntoma más probable (sucursal/Staff asignado en blanco en el
     detalle) coincide con un bug de la ronda anterior que **ya estaba
     corregido** antes de este pedido (al detalle le faltaba un JOIN que sí
     tenía el listado). Es posible que el reporte sea sobre una build
     anterior a esa corrección.
   - No se "marcó como resuelto" sin evidencia: se deja documentado así,
     tal como pide la regla final del pedido ("no soluciones solamente el
     síntoma... no marques una funcionalidad como terminada si no se
     verificó de verdad").

5. **Dos problemas de rendimiento N+1 reales** (sección 15, ver detalle en
   G): `GET /api/users` y `GET /api/tasks` hacían varias queries SQL POR
   FILA dentro de un loop, en vez de una sola consulta para todas las
   filas.

6. **El cierre de sesión por inactividad no existía** (secciones 16-17): no
   había ningún mecanismo de expiración por inactividad — el token de
   sesión (firmado, sin estado) era válido durante 30 días sin condición.
   Se agregó un seguimiento de actividad real del lado del servidor (ver
   F) — no es un simple timer del frontend.

## C. Archivos modificados

| Archivo | Motivo |
|---|---|
| `src/schema.js` | Tabla nueva `maintenance_report_images`; columnas nuevas en `maintenance_reports` (`request_token`, `completion_photo_data_url`, `self_reported`); índice `UNIQUE` sobre `request_token`; índices de rendimiento en `tasks`, `maintenance_reports` y otras tablas que no tenían ninguno. |
| `src/routes/maintenance.js` | `MAINT_AREAS` + "Lobby"; fotos múltiples (crear y agregar después); `request_token`/idempotencia; `DELETE` nuevo; foto de finalización obligatoria; endpoint `self-report`; detalle con galería completa. |
| `src/routes/users.js` | `attachAreas` reescrita para no hacer N+1 (sección G). |
| `src/routes/tasks.js` | `attachExtras` reescrita para no hacer N+1 (sección G). |
| `src/routes/auth.js` | Login/logout ahora crean/destruyen una sesión real (`sid`) en memoria; endpoint nuevo `POST /api/auth/touch`. |
| `src/auth.js` | Seguimiento de actividad por sesión (`createSession`/`touchSession`/`isSessionActive`/`destroySession`), configurable por `INACTIVITY_TTL_MS` (10 min por defecto). |
| `src/middleware/auth.js` | `requireAuth` ahora también valida y renueva la actividad de la sesión en cada request. |
| `src/http-lite.js` | Límite de tamaño de body subido de 5MB a 20MB (varias fotos juntas en un mismo POST superaban el límite viejo). |
| `public/mantenimiento.html` | Reescritura grande: filtros + pill, columna redimensionable, selector de fotos múltiple/cámara reutilizable, Lista/Cuadro + orden/filtro para Staff, caché anti-parpadeo, botón Eliminar, "Agregar fotos", formulario de autorregistro, galería en el detalle. |
| `public/mi-tablero.html` | Pestaña "Completadas" permanente + lógica de "completada hoy sigue en Pendientes, desde mañana solo en Completadas". |
| `public/login.html` | Mensaje al volver por cierre de sesión (inactividad o sesión inválida); ya no intenta saltar directo al tablero cuando viene de uno de esos motivos. |
| `public/js/api.js` | Seguimiento de inactividad del lado del cliente (`requireSession`/`startSessionWatch`), redirect automático a Login en cualquier 401, nuevos métodos de `Api.*` para lo de Mantenimiento. |
| `public/css/style.css` | Estilos para el separador de columna redimensionable, estado deshabilitado de botones, y `table-layout:fixed` acotado a la tabla de Mantenimiento (ver nota en D/G). |

## D. Base de datos

- **Tabla nueva**: `maintenance_report_images` (`id`,
  `maintenance_report_id` FK `ON DELETE CASCADE`, `data_url`, `kind`
  `'inicial'|'finalizacion'`, `uploaded_by`, `created_at`).
- **Columnas nuevas en `maintenance_reports`**: `request_token` (texto,
  con índice `UNIQUE` que ignora `NULL` — las filas viejas no tienen),
  `completion_photo_data_url`, `self_reported` (0/1).
- **Índices nuevos** (no existía ninguno más allá de las claves primarias
  en toda la base): `tasks` por `area_id`, `sucursal_id`, `assignee_id`,
  `status`, `owner_id`; `task_assignees` por `user_id`;
  `maintenance_reports` por `sucursal_id`, `assigned_to`, `status`,
  `created_by`; `maintenance_report_images` por `maintenance_report_id`;
  `notification_recipients` por `user_id`; `personal_objectives` por
  `assigned_to`; `staff_evaluations` por `staff_id`;
  `maintenance_evaluations` por `maintenance_report_id`.
- Todo se agregó con el mismo patrón ya usado en rondas anteriores
  (funciones `migrateXxx` idempotentes llamadas desde `schema.js:init()`,
  compatibles con SQLite y Postgres) — una base ya existente se actualiza
  sola al reiniciar el servidor, sin perder datos.
- **No se migró la base a otro motor** (ver sección H) — sigue siendo
  SQLite por defecto / Postgres opcional vía `DATABASE_URL`, como ya
  funcionaba.

## E. Permisos (qué puede hacer cada rol, lo nuevo de esta ronda)

| Acción | Admin General | Ger. Mantenimiento | Ger. Operaciones / Supervisor | Staff Mantenimiento |
|---|---|---|---|---|
| Eliminar tarea de Mantenimiento | ✅ | ✅ | ❌ (403) | ❌ (403) |
| Cargar observación (con fotos) | ✅ | ✅ | ✅ | ❌ (403) |
| Agregar más fotos a una ya cargada | ✅ | ✅ | ✅ | ❌ |
| Asignar/gestionar (materiales, fechas, Staff) | ✅ | ✅ | ❌ | ❌ |
| Finalizar tarea asignada (con foto obligatoria) | — | — | — | ✅ (solo la suya) |
| "Agregar tarea realizada" (self-report) | ❌ | ❌ | ❌ | ✅ (solo para sí mismo, nunca para otro) |
| Ver filtros de la tabla / exportar | ✅ | ✅ | ✅ (acotado a sus sucursales) | n/a (tiene su propia vista) |

Todo lo anterior está aplicado en el backend (no solo ocultando botones en
el frontend) — verificado llamando a la API directamente con cada rol (ver
sección I).

## F. Seguridad (validaciones de backend agregadas)

- **Eliminar Mantenimiento**: `requireRole(MAINT_MANAGE_ROLES)` — 403 para
  cualquier otro rol, sin excepción, aunque el frontend no muestre el
  botón.
- **Fotos**: cada foto se valida que sea `data:image/...` y que no supere
  un tamaño máximo (2.8MB ya comprimida), hasta 8 fotos por request — tanto
  al crear como al agregar después como al finalizar como al autorregistrar.
- **Duplicados**: índice `UNIQUE` en la base sobre `request_token` — la
  protección no depende de que el frontend llegue a deshabilitar el botón
  a tiempo.
- **Foto de finalización obligatoria**: validada en el endpoint de
  completar, rechaza con 400 si falta, sin importar qué mande el cliente.
- **Self-report**: `created_by`/`assigned_to`/`status` se fijan siempre en
  el servidor a partir del usuario autenticado — el body que mande el
  cliente para esos campos se ignora por completo (probado mandando
  `assigned_to: 999` a propósito: la tarea quedó igual, asignada al propio
  Staff).
- **Sesión por inactividad (real)**: cada sesión tiene un identificador
  (`sid`) guardado en el servidor junto al momento de su última actividad.
  `requireAuth` (usado por TODAS las rutas protegidas) revisa esto en cada
  request: si pasaron más de 10 minutos desde la última actividad, la
  sesión se borra del lado del servidor y la request se rechaza con 401 —
  el token en sí mismo (firmado, con 30 días de vencimiento como límite
  absoluto) deja de aceptarse mucho antes de esos 30 días si no hay
  actividad real. Esto es justamente lo que pedía la sección 17: nunca es
  "mandar a Login con el token todavía válido indefinidamente" — se
  verificó con un endpoint distinto al de login (`/api/me` y también
  `/api/maintenance`) para confirmar que CUALQUIER endpoint protegido deja
  de aceptar la sesión vencida, no solo uno en particular.

## G. Rendimiento

**Diagnóstico ANTES de tocar nada** (como pedía la sección 15):

1. **`GET /api/users` hacía 1 + 2×N queries** (N = cantidad de usuarios):
   un loop que, por cada usuario, hacía una consulta de sus áreas y otra
   de sus sucursales. Este endpoint se llama todo el tiempo — cada vez que
   se abre un tablero de Operaciones, cada vez que se abre el detalle de
   una tarea de Mantenimiento (para la lista de Staff a asignar), en
   Administración. Con 6 usuarios de prueba eran 13 queries por llamada;
   con una plantilla real de personal (30-50 personas) serían 60-100
   queries SQL para una sola pantalla.
   - *Causa*: loop `for` con `await db.all(...)` adentro, en vez de una
     consulta con `WHERE user_id IN (...)`.
   - *Solución*: 2 consultas en total (una de áreas, una de sucursales),
     agrupadas en JavaScript — sin importar cuántos usuarios haya.
   - *Resultado*: de `1 + 2N` queries a `2` queries fijas. Verificado que
     el resultado final (forma de los datos que recibe el frontend) es
     idéntico al de antes.

2. **`GET /api/tasks` hacía 1 + 4×N queries** (N = cantidad de tareas del
   listado): por cada tarea, una consulta de asignados, una de subtareas,
   una de cantidad de fotos y una de cantidad de comentarios. Es el
   endpoint que carga cada tablero de Operaciones y Mi Tablero — con 20
   tareas en un área, eran ~80 queries solo para pintar esa pantalla.
   - *Causa*: mismo patrón, loop `for` con 4 queries `await` adentro.
   - *Solución*: 4 consultas en total (con `WHERE task_id IN (...)` y
     `GROUP BY` donde corresponde), agrupadas en JS.
   - *Resultado*: de `1 + 4N` a `4` queries fijas. Esta es, con bastante
     seguridad, la causa más importante de la "lentitud" reportada: es el
     endpoint que más se llama (cada cambio de pestaña de área/sucursal) y
     el que más N+1 tenía.

3. **Ninguna tabla tenía un índice propio** más allá de su clave primaria.
   Toda consulta filtrada por sucursal, área, asignado o estado (las más
   comunes: tableros, Mantenimiento, "mis tareas") hacía un recorrido
   completo de la tabla. Se agregaron índices en las columnas realmente
   usadas para filtrar (ver sección D) — no cambia ningún resultado, solo
   la velocidad con la que la base los encuentra, y se nota más a medida
   que crecen los datos (con la base de prueba, chica, el efecto es menor
   que el de los dos puntos anteriores).
4. **Fotos de Mantenimiento**: ya existía compresión en el cliente
   (`compressImage`, redimensiona a 1000px de ancho y comprime a calidad
   0.6 antes de subir) para la foto única de antes — se mantuvo exactamente
   el mismo criterio para todas las fotos nuevas (múltiples, cámara,
   finalización, autorregistro), así que varias fotos juntas no disparan
   el peso de la request. Se subió el límite de tamaño de body del
   servidor (5MB → 20MB) porque con el límite viejo, 4-5 fotos juntas en un
   mismo POST podían llegar a superarlo y fallar — no es que las fotos
   pesen más que antes, es que ahora se manda más de una por request.
5. **No se encontró** carga de listas completas innecesaria, polling en
   segundo plano (no hay ningún `setInterval` haciendo fetch en toda la
   app) ni reloads de página completos fuera de un único caso en
   Administración (guardar el logo), que no es un flujo frecuente.

**Importante**: ninguno de estos cambios altera ningún resultado ni
comportamiento visible — se verificó que la forma y el contenido de las
respuestas es idéntica a la de antes (ver sección I), solo cambia cuántas
consultas SQL hace falta ejecutar para llegar a esa misma respuesta.

## H. Arquitectura (análisis pedido por el profesor — secciones 18-26)

**Aclaración, como pide el documento**: esto es un análisis técnico. **No
se migró ni se cambió nada** de lo que sigue — la app sigue funcionando
exactamente con la misma arquitectura que tenía antes de esta ronda.

### Arquitectura actual (punto de partida del análisis)

- **Backend**: Node.js puro (sin Express ni otras dependencias obligatorias),
  con un router propio (`src/http-lite.js`) que también sirve los archivos
  estáticos del frontend. Un solo proceso Node sirve todo (API + HTML/CSS/JS).
- **Base de datos**: SQLite (un archivo) por defecto, o PostgreSQL (vía
  `DATABASE_URL`, ej. Supabase) si se necesita persistencia garantizada en
  un hosting gratuito con disco efímero. El motor se elige solo con una
  variable de entorno, sin tocar código.
- **Autenticación**: cookie HTTP-only firmada con HMAC (no es JWT, aunque
  es un diseño parecido — ver más abajo), más (desde esta ronda) una
  sesión en memoria del lado del servidor para el cierre real por
  inactividad.
- **Despliegue ya documentado** (README, sección 4): Render (gratis) para
  el backend+frontend juntos, con SQLite o con Supabase Postgres.

### Hostinger

Hostinger es, sobre todo, hosting compartido/VPS orientado a sitios
WordPress/PHP y páginas estáticas. Para correr esta app (un proceso Node.js
persistente escuchando un puerto, con WebSockets no usados pero con
necesidad de un proceso de larga duración) hace falta su plan de **VPS**,
no el hosting compartido tradicional — eso ya cambia la comparación de
"gratis" a "de pago" (los planes VPS de Hostinger son de pago desde el
nivel más básico).
- **Ventajas**: control total del servidor (se podría instalar Node 22
  directo, igual que en cualquier VPS); dominio propio incluido en varios
  planes.
- **Desventajas**: no tiene plan gratuito real para esto (a diferencia de
  Render); hay que administrar el servidor a mano (actualizaciones,
  reinicios del proceso, certificados — Render hace todo esto solo); sin
  ninguna ventaja funcional sobre lo que ya se tiene funcionando gratis.
- **¿Hace falta?** No. Es una opción válida el día de mañana si Cines Dino
  quiere un dominio propio pagando un VPS y tiene a alguien administrándolo,
  pero no aporta nada que Render no dé ya gratis para el uso actual
  (académico/validación).

### Workspace / Wix

Wix (y Google Workspace, que parece ser a lo que se refiere "Workspace")
son constructores de sitios institucionales (landing pages, sitios
corporativos con editor visual) — no están pensados para alojar una
aplicación con lógica de negocio propia, base de datos relacional, sesiones
y permisos por rol como esta. No tienen forma de correr el backend de Node
ni de conectarse a la base de datos de la forma en que lo necesita Cine
Gestión.
- **¿Tiene sentido para esto?** No, y no es una cuestión de preferencia:
  técnicamente **no es compatible** con lo que es esta app (un sistema web
  a medida, no una página institucional). Sería contraproducente intentar
  forzarlo — en el mejor caso quedaría un sitio aparte sin ninguna de las
  funcionalidades reales del sistema.
- Dicho esto, Wix (o Google Sites) sí podría tener sentido para algo
  completamente distinto y fuera del alcance de este proyecto: una página
  pública informativa de Cines Dino (horarios, cartelera, contacto) que no
  necesite login ni base de datos — pero esa no es la función de Cine
  Gestión.

### Vercel (frontend)

Vercel está pensado para frontends (y funciones serverless de vida corta),
no para un servidor Node.js tradicional con estado en memoria y un proceso
de larga duración.
- **Compatibilidad con el frontend actual**: el frontend (`public/`) es
  HTML/CSS/JS plano sin build — se podría servir desde Vercel sin problema
  como sitio estático.
- **El problema es el backend**: esta app NO separa frontend/backend en dos
  proyectos — un solo proceso Node sirve ambos. Partirla para Vercel
  significaría: (a) mover el backend a otro lado (Render, Railway, un VPS)
  y (b) reescribir la autenticación, porque el diseño actual guarda la
  sesión activa en memoria del propio proceso Node (`src/auth.js`,
  `activeSessions`) — algo que con funciones serverless de Vercel (que se
  crean y destruyen por request, sin memoria compartida entre invocaciones)
  deja de funcionar tal como está. Habría que mover esa sesión a una base
  de datos o un servicio externo (ej. Redis) antes de poder separar el
  frontend así.
- **Variables de entorno / comunicación con el backend**: viable (Vercel
  soporta env vars y se podría apuntar el frontend a la URL del backend
  en Render vía `fetch`), pero complica el despliegue sin necesidad: hoy
  es "un solo servicio, una sola URL"; separarlo sería "dos servicios, dos
  URLs, y hay que resolver CORS y cookies entre dominios distintos"
  (las cookies `httpOnly` entre dominios diferentes necesitan
  `SameSite=None` + `Secure`, más configuración que hoy no hace falta
  porque todo es el mismo origen).
- **¿Conviene?** No para esta app tal como está armada — el ahorro (en
  velocidad de CDN del frontend) no justifica la complejidad y el riesgo
  de tener que rediseñar la sesión. Tendría más sentido si en el futuro el
  frontend se reescribiera como una SPA con build propio (React/Vue) y el
  backend se independizara de verdad.

### Neon vs. Supabase (y la pregunta real: ¿migrar la base?)

La app ya soporta Postgres (es justamente lo que permite usar Supabase
hoy, documentado en el README) — así que "migrar a Neon o Supabase" es,
en los hechos, solo cambiar la variable `DATABASE_URL`, no reescribir
código.

| | Neon | Supabase |
|---|---|---|
| Motor | Postgres | Postgres |
| Escalabilidad / cómputo | Serverless, autoscale, "scale to zero" en el plan gratis | Instancia fija en el plan gratis (pausa tras inactividad prolongada) |
| Conexión | Connection pooling nativo (bueno para serverless) | Connection pooling (pgbouncer) también disponible |
| Costo | Plan gratis generoso para un proyecto chico | Plan gratis similar |
| Además de la base | Solo base de datos | Auth propia, Storage de archivos, API autogenerada, Realtime |
| Facilidad de integrar con esta app | Directa (ya soporta Postgres vía `DATABASE_URL`) | Directa, igual — y ya está documentada en el README |

- **¿Hace falta migrar?** No, para el uso actual. Ya existe el camino
  (Render + Supabase, documentado) que da persistencia garantizada sin
  tocar código. Neon sería una alternativa válida al mismo nivel (mismo
  motor, mismo `DATABASE_URL`), pero no resuelve ningún problema que
  Supabase no resuelva ya.
- **Beneficio real de evaluar esto**: ninguno adicional hoy — ambos
  logran lo mismo para esta app (persistencia real en un hosting gratis).
  Supabase tiene la ventaja extra de Storage/Auth por si en el futuro se
  quisiera sacar las fotos de la base (hoy van como `data:` base64 adentro
  de las columnas, que funciona pero no es lo más eficiente a largo plazo
  con muchos años de fotos acumuladas) — ahí sí Supabase Storage sería más
  conveniente que Neon (que es solo base de datos).
- **Riesgo de migrar sin necesidad**: ninguno grave dado que es solo
  cambiar una variable de entorno, pero tampoco hay ninguna razón para
  hacerlo todavía. **No se migró nada**, como pide la sección 22.

### Postman

Se preparó una colección de ejemplo (`postman_collection.json`, en la raíz
del proyecto) con: login correcto/incorrecto, acceso a `/api/me` con y sin
sesión, el endpoint nuevo `/api/auth/touch`, los endpoints nuevos/cambiados
de Mantenimiento (crear con varias fotos, crear sin foto → 400, finalizar
sin foto → 400, eliminar con y sin permiso → 403/200, self-report
intentando asignar a otra persona), y ejemplos de Tareas/Notificaciones.
Cada request incluye un test básico de Postman (`pm.test`) que chequea el
código de estado esperado (200/400/401/403) — una estrategia real para
automatizar la verificación de permisos: correr la misma request con la
cookie de sesión de distintos roles y confirmar que el código de estado
cambia como corresponde. No se instaló Postman dentro de la app (no hace
falta, ni tendría sentido) — es un archivo para importar en el Postman de
cualquiera que necesite probar la API.

### JWT

**Lo que ya existía** (antes de esta ronda): un token firmado con HMAC
(`src/auth.js`), guardado en una cookie `httpOnly`, con un payload en
base64url (usuario, rol, vencimiento) + firma — conceptualmente muy similar
a un JWT (de hecho sigue casi la misma idea: header/payload/firma), pero
hecho a mano en vez de con la librería/estándar JWT, y **sin estado** (el
servidor no guardaba qué sesiones estaban activas).

**Lo que se agregó en esta ronda** (secciones 16-17, no es JWT, es una
mejora al esquema existente): un seguimiento de actividad por sesión
guardado en el servidor (`sid` → último momento de actividad), para poder
cerrar sesiones de verdad por inactividad — algo que un JWT puro (sin
backend con estado) tampoco puede hacer mejor, porque un JWT es
precisamente "sin estado": revocarlo antes de su vencimiento normalmente
necesita sí o sí algo con estado del lado del servidor (una lista de
revocación, o justamente lo que se agregó acá).

- **Ventajas de pasar a JWT "de estándar"** (con una librería como
  `jsonwebtoken`): formato más interoperable si en el futuro otro backend
  o app necesitara verificar el mismo token; soporte nativo de `exp`,
  `iat`, claims estándar.
- **Desventajas / riesgos**: agrega una dependencia externa (hoy la app es
  deliberadamente cero-dependencias); no resuelve nada que el esquema
  actual no resuelva ya (ambos son "firma + payload", la diferencia es el
  formato, no la seguridad); un JWT sin revocación del lado del servidor
  es, para el cierre por inactividad pedido en la sección 16, un paso
  atrás respecto de lo que se implementó ahora (que sí puede cerrar una
  sesión de verdad antes de que el token "expire" por su cuenta).
- **Impacto en frontend/backend/auto-logout/refresh tokens**: si se
  migrara a JWT con refresh tokens, habría que: (a) manejar dos tokens
  (access + refresh) en vez de uno, (b) un endpoint de refresh, (c)
  lógica de renovación automática en el frontend — más superficie para
  bugs de seguridad, para un sistema que ya resuelve el requisito real
  (cierre por inactividad verificable del lado del servidor) con menos
  piezas.
- **Recomendación**: no migrar a JWT estándar. El esquema actual (HMAC
  propio + sesión en memoria para inactividad) ya cumple lo pedido, con
  menos dependencias y menos superficie de ataque. Si en algún momento se
  necesitara que OTRO sistema (una app externa, un panel separado) verifique
  la identidad del usuario sin pasar por este mismo backend, ahí sí JWT
  estándar (o mejor, un proveedor de identidad externo) empezaría a tener
  sentido — no es el caso hoy.

### Recomendación de arquitectura (sección 25)

- **Opción A — Mantener la arquitectura actual.** ✅ **Es la recomendada
  para Cine Gestión en este momento.**
  - Es un proyecto académico que podría pasar a uso real en Cines Dino —
    para eso, estabilidad y simplicidad pesan más que adoptar
    infraestructura de punta. La arquitectura actual (cero dependencias
    obligatorias, un solo proceso, SQLite o Postgres intercambiable sin
    tocar código, deploy gratis ya documentado en Render) ya cubre:
    **estabilidad** (menos piezas, menos puntos de falla), **seguridad**
    (sesión con cierre real por inactividad, agregada en esta ronda),
    **velocidad** (los cuellos de botella reales eran N+1 de código, no la
    arquitectura — ya corregidos en esta ronda), **mantenibilidad** (un
    solo repo, un solo lenguaje, sin build step) y **costo** (gratis hoy,
    con un camino claro a "gratis con persistencia garantizada" vía
    Supabase si hace falta).
  - **Growth path sin reescribir nada**: si el uso real crece, el primer
    paso natural es activar `DATABASE_URL` con Supabase (ya soportado,
    cero cambios de código) y, si hiciera falta más cómputo, pasar de
    Render Free a un plan pago de Render (mismo proveedor, mismo
    deploy) — sin tocar arquitectura.
- **Opción B (migrar solo algunas partes)**: tendría sentido en el futuro
  SOLO en un caso puntual — sacar las fotos (hoy `data:` base64 en la
  base) a un storage de objetos (Supabase Storage, o un bucket S3-compatible)
  el día que el volumen de fotos acumuladas en años empiece a pesar en el
  tamaño de la base. Hoy, con la compresión ya aplicada, no es urgente.
- **Opción C (migración grande: Vercel + base separada + JWT + Hostinger)**:
  **no se recomienda**. Agrega complejidad real (CORS entre dominios,
  sesión sin estado compartido entre funciones serverless, administración
  de servidor manual en un VPS) sin resolver ningún problema concreto que
  tenga HOY este sistema — los problemas reales reportados (lentitud,
  duplicados, permisos) eran bugs de código, no limitaciones de la
  arquitectura, y ya se corrigieron en esta misma ronda sin migrar nada.

## I. Pruebas (qué se probó y el resultado)

Toda la verificación se hizo con tráfico HTTP real contra un servidor
corriendo de verdad (no simulado), más un navegador real (Playwright/
Chromium) para los flujos de interfaz. Resumen (✅ = correcto):

- ✅ `MAINT_AREAS` incluye "Lobby".
- ✅ Crear una observación con 3 fotos → las 3 quedan en la galería del
  detalle (`GET /api/maintenance/:id`).
- ✅ Reenviar el mismo `request_token` → devuelve la tarea ya creada
  (`idempotent: true`), no crea una segunda.
- ✅ Dos requests de creación disparadas en simultáneo con el mismo
  `request_token` → queda UNA sola fila en la base (confirmado
  consultando el listado completo después).
- ✅ Staff de Mantenimiento intenta `DELETE` → 403. Admin General → 200,
  y la tarea deja de existir (404 al volver a pedirla).
- ✅ Gerente de Mantenimiento puede `PATCH` (materiales) y asignar Staff,
  en una tarea propia y en una creada por Admin (sección 5 — no
  reproducido el bug reportado).
- ✅ Finalizar sin foto → 400 ("La foto de finalización es obligatoria").
  Finalizar con foto → 200, galería de finalización con 1 foto.
- ✅ `self-report`: crea la tarea ya finalizada, asignada y creada por el
  mismo Staff; mandando `assigned_to`/`created_by` distintos a propósito
  en el body, se ignoran — queda igual, asignada al propio usuario. Un
  Staff que intenta usar el `POST /api/maintenance` normal (el de
  gerencia) recibe 403.
- ✅ Cierre de sesión por inactividad: con un TTL de prueba reducido, tras
  superar el tiempo sin actividad, `/api/me` y `/api/maintenance` (un
  endpoint protegido distinto) devuelven 401 — confirmado tanto por HTTP
  directo como con una pestaña de navegador real abierta y sin
  interacción.
- ✅ Tocar la sesión (actividad simulada) antes de que venza el TTL →
  sigue viva; sin esa actividad, se cierra sola.
- ✅ Filtros de la tabla de Gerencia: por Prioridad y por texto en
  Descripción, cada uno aísla correctamente las filas esperadas; "Limpiar
  filtros" vuelve a mostrar todo.
- ✅ Columna Descripción: arrastrar el separador la agranda de verdad (se
  verificó el ancho en píxeles antes/después).
- ✅ Staff: orden cronológico correcto (una tarea con vencimiento más
  próximo aparece antes que una con vencimiento más lejano) y el filtro de
  Prioridad aísla correctamente.
- ✅ Selector Cuadro/Lista del Staff cambia de vista sin errores.
- ✅ Mi Tablero: la pestaña "Completadas" está visible desde el arranque;
  una tarea completada HOY se ve en "Pendientes" (columna "Completadas
  hoy") Y en "Completadas"; una tarea todavía pendiente NO aparece en
  "Completadas"; volver a "Pendientes" no hace desaparecer la pestaña
  "Completadas".
- ✅ Regresión de rendimiento: tras reescribir `attachAreas`/`attachExtras`
  sin N+1, la forma de los datos que devuelven `/api/users` y `/api/tasks`
  es idéntica a la de antes (mismos campos, mismo contenido).
- ✅ Prueba de humo en los 5 usuarios de ejemplo (uno por rol), navegando
  por todas las pantallas a las que tienen acceso: sin errores de consola
  ni de JavaScript en ninguna.
- ✅ Todos los archivos `.js` del proyecto (backend) y los `<script>`
  embebidos de cada página pasan `node --check` (sin errores de sintaxis).

## J. Pendientes

- **Nada de lo pedido en las 28 secciones quedó sin resolver**, con la
  salvedad honesta de la sección 5 (no se pudo reproducir el bug — ver
  sección B), que no es algo pendiente de arreglar sino algo que se
  investigó y no se encontró roto.
- **Fuera de alcance de este pedido, pero vale mencionarlo**: `reports.js`
  (Reportes/exportación a Excel) tiene loops parecidos a los de
  `tasks.js`/`users.js` antes de esta ronda, pero no se tocó porque una
  ronda anterior pidió explícitamente no modificar el comportamiento de
  Reportes — si en el futuro Reportes se siente lento, el mismo patrón de
  solución (agrupar en pocas consultas con `IN (...)` en vez de un loop)
  aplicaría igual.
- Las fotos siguen guardándose como `data:` base64 adentro de las columnas
  de la base (no en un storage de archivos aparte). Funciona bien para el
  volumen actual gracias a la compresión, pero si en unos años se acumulan
  muchísimas fotos, migrar a un storage de objetos (ver sección H, Opción
  B) sería el siguiente paso natural — no es necesario todavía.
