# Cine Gestión

App de gestión de tareas por área (estilo Asana/ClickUp) hecha a medida para
Cines Dino - Ruta 20. Tableros tipo Kanban con una columna por persona,
calendario, panel de objetivos (percap, sub-objetivos) y evaluación de
supervisores.

**Cero dependencias externas obligatorias**: está escrita solo con módulos
nativos de Node.js (no usa Express, ni bcrypt, ni ninguna librería de npm),
así que corre en cualquier lado con solo tener Node.js 22 o más nuevo
instalado. Guarda los datos en SQLite (un archivo) por defecto, y también
puede usar una base PostgreSQL gratuita (Supabase) si querés que los datos
persistan sí o sí en un hosting gratuito.

## Novedades de esta versión (v4)

- **Mi Tablero con las mismas opciones que los tableros normales**: ahora las
  tareas personales son tareas de verdad (misma tabla, mismo formulario) con
  descripción, **fuente**, foto, subtareas y todo lo demás — dejaron de ser un
  formulario aparte. Siguen siendo 100% privadas: ni siquiera Gerencia puede
  verlas.
- **Campo "Fuente"** en todas las tareas (de dónde surge el pedido), visible
  y editable igual que la descripción.
- **Listas desplegables de personas rediseñadas**: ahora lo elegido se
  muestra como etiquetas de colores que se sacan con una X, y el panel de
  abajo es más compacto (con un puntito de color por persona), en vez de la
  lista de casilleros de antes.
- Las tarjetas de tarea **ya no tienen el cursor de "mano" al pasar por
  encima** (daba la sensación de que se podían arrastrar). Ahora el cursor es
  el de un botón normal, y quien puede reasignar arrastrando tiene un
  ícono chiquito (⠿) en la esquina de la tarjeta para eso, bien
  diferenciado de abrir la tarea.
- **Jerarquía visual del detalle de tarea**: el título es más grande y en
  negrita, y los títulos de cada sección (Descripción, Fuente, Subtareas,
  etc.) también son más grandes y en negrita que el contenido, para que se
  entienda mejor dónde empieza y termina cada parte.
- **Administración de usuarios ampliada**: Gerencia puede cambiarle la
  contraseña a cualquier usuario (no puede *verla*: se guarda de forma
  irreversible por seguridad, así que "ver la contraseña actual" no es
  técnicamente posible en ningún sistema serio — en su lugar se puede
  definir una nueva en cualquier momento) y **eliminar usuarios**, con
  confirmación antes de borrar. La opción de activar/desactivar ya existía.
- **Notificaciones entre Gerencia y Supervisores ahora son una
  conversación**: se pueden responder, como un chat corto debajo de cada
  aviso. Esas conversaciones se autoeliminan (con sus respuestas) al mes de
  creadas.
- **Notificaciones al Staff con 👍/👎**: en vez de responder por texto, el
  Staff confirma que vio el aviso con un pulgar arriba o abajo.
- **Nuevo: Módulo de Mantenimiento**, con su propio flujo de trabajo:
  1. Supervisor o Gerente carga una observación (descripción, área del lugar
     físico —Cocina/Cabina/Oficina/Pasillos/Salas/Baños/Cuarto de
     aseo/Depósito—, si es urgente/peligrosa/a la vista del cliente/si
     impide operar, prioridad y **una foto obligatoria**).
  2. Aparece para Gerencia como "🔴 No leída" hasta que Gerencia abre el
     detalle (recién ahí pasa a "🟢 Leída" — no antes).
  3. Gerencia completa materiales necesarios, fecha para realizarla, fecha
     máxima de resolución y observaciones, y asigna un integrante del Staff.
  4. Recién en ese momento la tarea aparece para esa persona del Staff (antes
     de asignarla, el Staff no la ve, ni a esa ni a ninguna otra observación
     sin asignar).
  5. El Staff la marca como finalizada y puede agregar su propia observación
     final.
  - El Supervisor ve las observaciones de las sucursales que tiene asignadas
    (mismo criterio que ya se usaba para tareas); solo Gerencia puede
    gestionarlas (materiales, fechas, asignación).

## Novedades de la versión anterior (v3)

- **Sucursales**: además de las Áreas, ahora existen Sucursales (Ruta 20, Alto
  Verde, 60 Cuadras, Alta Gracia, Salsipuedes, o las que cargue el gerente).
  Cada usuario tiene sus sucursales asignadas y el tablero se organiza primero
  por sucursal y adentro por área, así no se mezclan las tareas de una
  sucursal con las de otra.
- **Tareas recurrentes**: se puede repetir una tarea (diaria/semanal —
  eligiendo los días—/mensual/anual) hasta una fecha límite. Al completar una
  ocurrencia, la siguiente se crea sola, con los mismos asignados.
- **Notificaciones** dentro de la app, con campanita y contador de no
  leídas. Gerente y Supervisor pueden mandarlas (el supervisor solo a gente
  de sus áreas) y ver quién las leyó y quién no.
- **Alertas de prioridad** al entrar: si tenés tareas vencidas o urgentes por
  vencer, aparece un aviso arriba de todo apenas entrás.
- **Mi Tablero**: un espacio privado (Gerente/Supervisor) para organizar
  tareas propias del día a día, separado de las tareas que te asignaron;
  ahí también ves, juntas, todas tus tareas asignadas de todas las
  sucursales.
- Los **asignados de una tarea** ahora se eligen desde una lista desplegable
  (antes eran checkboxes sueltos), y se pueden agregar o sacar personas
  editando la tarea después de creada — no solo al crearla.
- El panel de detalle de tarea ahora se puede **editar por completo**
  (título, descripción, sucursal, área, fecha, prioridad, turno, asignados y
  repetición) con un botón "Editar", y ocupa la mitad de la pantalla para
  leer mejor.
- Se puede asignar una misma tarea a **varias personas**.
- **Subtareas** con checklist y **barra de progreso** con color (rojo/naranja/amarillo/verde), en todas las tareas tengan o no subtareas.
- **Fotos** por tarea (se comprimen automáticamente antes de guardarse), con
  un botón de subida más prolijo.
- **Comentarios** en cada tarea, ahora con fecha y hora.
- **Prioridad** (Baja/Media/Alta/Urgente) y **turno** (Mañana/Tarde/Noche).
- Vista de **Tablero** (columnas por persona) y vista de **Lista** (tabla), con filtros por prioridad, turno, persona, progreso y rango de fechas.
- **Diseño responsive**: usable desde el celular, no solo desde la compu.
- **Paleta de colores clara**, más liviana para leer.
- **Logo de la empresa configurable** desde Administración (reemplaza el
  "🎬 Cine Gestión" de arriba de todo — útil si en algún momento se ofrece
  esta app a otro negocio).
- Solo el **Gerente** puede tocar configuraciones generales, áreas,
  sucursales y usuarios (Supervisor y Staff no ven ni pueden usar esas
  rutas, esto ya estaba así y se revisó que siga cumpliéndose).
- **Seguridad**: bloqueo temporal de una cuenta después de 5 intentos de
  login fallidos (protege contra que alguien intente adivinar contraseñas),
  y un aviso en los logs del servidor si falta configurar `SESSION_SECRET`
  en producción. Ver la sección "Seguridad" más abajo para más
  recomendaciones.
- Permisos: Staff solo puede tocar el progreso, las subtareas y comentar en sus propias tareas; crear/editar/borrar tareas, asignar personas, subir fotos y mover tareas de sucursal/área queda para Supervisor/Gerente.
- Login: botón para mostrar/ocultar la contraseña, y opción de recordar el usuario.

## 1. Probarla en tu computadora

Necesitás tener [Node.js](https://nodejs.org) versión 22 o superior instalado.

```bash
npm install        # no instala nada extra, es solo para dejar todo listo
npm run seed        # crea la base de datos con áreas y usuarios de ejemplo
npm start            # levanta el servidor
```

Abrí `http://localhost:3000` en el navegador. Usuarios de arranque (cambiá
las contraseñas apenas entres, desde Administración > Usuarios):

| Usuario | Contraseña | Rol | Sucursal |
|---|---|---|---|
| `gerente` | `cambiar123` | Gerente (ve todo) | Todas |
| `supervisor1` | `cambiar123` | Supervisor (área Operaciones) | Ruta 20 |
| `staff1` | `cambiar123` | Staff (área Operaciones) | Ruta 20 |

Se crean 5 sucursales de arranque (Ruta 20, Alto Verde, 60 Cuadras, Alta
Gracia, Salsipuedes). Asigná el resto de los usuarios a la sucursal que
corresponda desde Administración.

## 2. Cómo está pensada la app

- **Sucursales**: Ruta 20, Alto Verde, 60 Cuadras, Alta Gracia, Salsipuedes
  (podés agregar, editar o borrar desde Administración). Cada usuario tiene
  una o más sucursales asignadas, y el tablero muestra primero las
  sucursales del usuario como pestañas — así las tareas de una sucursal
  nunca se mezclan con las de otra.
- **Áreas**: Mantenimiento, Operaciones, Administración (podés agregar,
  editar o borrar áreas desde Administración, con cualquier nombre). Dentro
  de cada sucursal, las tareas se organizan además por área, como pestañas
  anidadas.
- **Roles**:
  - *Gerente*: ve y administra todo (incluidas configuraciones generales,
    áreas, sucursales y usuarios — nadie más puede tocar esas pantallas),
    crea usuarios, carga los objetivos y evalúa a los supervisores.
  - *Supervisor*: ve y gestiona las tareas de las áreas y sucursales que
    tiene asignadas, puede crear tareas y asignarlas al staff de esas áreas.
  - *Staff*: ve solo sus propias tareas y puede marcarlas como en progreso o
    completadas (y tocar sus subtareas y comentar).
- **Tablero**: una columna por persona (igual que en Asana/ClickUp). Se
  arrastran las tarjetas entre columnas para reasignar, y el detalle de la
  tarea se puede editar por completo (título, fecha, prioridad, asignados,
  repetición, etc) con el botón "Editar".
- **Mi Tablero** (Gerente/Supervisor): un espacio privado para organizar
  tareas propias del día a día, y ver juntas todas las tareas que te
  asignaron en cualquier sucursal.
- **Tareas recurrentes**: al crear o editar una tarea, se puede marcar
  "Es una tarea recurrente" (diaria, semanal con días elegidos, mensual o
  anual) con una fecha de fin. La siguiente ocurrencia se crea sola cuando
  se completa la anterior.
- **Notificaciones**: Gerente y Supervisor pueden mandar avisos a otros
  usuarios y ver quién los leyó; todos los reciben con una campanita y
  contador de no leídos en la barra de arriba.
- **Alertas de prioridad**: al entrar a Tableros, si tenés tareas vencidas o
  urgentes por vencer, aparece un aviso arriba de todo.
- **Calendario**: lista todas las tareas con fecha, ordenadas.
- **Objetivos**: el gerente carga el período (ej. "Octubre 2026"), el % de
  percap objetivo y el actual, y sub-objetivos (tiempo por cajero, limpieza,
  estrellas de Google, etc). Supervisores y staff lo ven en modo lectura.
  También se cargan evaluaciones con puntaje por supervisor.
- **Respaldo**: desde Administración, un botón descarga un JSON con **todos**
  los datos. Conviene usarlo cada tanto (ver advertencia de la Opción A abajo).
- **Mantenimiento**: ver el flujo completo en "Novedades de esta versión"
  arriba. Gerencia ve y gestiona todas las observaciones; Supervisor ve y
  crea las de sus sucursales; Staff solo ve lo que Gerencia le asignó.

## 3. Seguridad

Algunas cosas que ya están resueltas, y otras que quedan en tus manos:

- **Ya incluido en el código**: las contraseñas nunca se guardan en texto
  plano (se guardan con hash + salt); las cookies de sesión son `HttpOnly`
  y firmadas (no se pueden leer ni falsificar desde el navegador); después
  de 5 intentos de login fallidos con el mismo usuario, esa cuenta queda
  bloqueada 15 minutos; el servidor avisa en sus logs si en producción falta
  configurar `SESSION_SECRET`.
- **Recomendaciones para vos**:
  - Configurá la variable de entorno `SESSION_SECRET` en Render (Environment
    → cualquier texto largo al azar) — si no la configurás, se usa una clave
    por defecto que cualquiera podría ver en este mismo código.
  - Cada persona con su propio usuario (ya es así), y contraseñas
    individuales, no compartidas.
  - Cambiá las contraseñas de arranque (`cambiar123`) apenas entres.
  - Descargá el respaldo (JSON) cada tanto, sobre todo si usás la Opción A
    (SQLite) más abajo.
  - No compartas el link de "Connection string" de Supabase con nadie: es
    la llave a toda la base de datos.

## 4. Desplegarla gratis en la nube (para usarla desde cualquier lado, con una URL)

Hay dos maneras, las dos 100% gratis. La diferencia es solo qué tan segura
es la persistencia de los datos con el paso del tiempo.

### Opción A — Más simple (Render + SQLite)

1. Subí esta carpeta a un repositorio de GitHub (gratis).
2. Entrá a [render.com](https://render.com), creá una cuenta gratis y elegí
   **New > Web Service**, conectá el repositorio.
3. Configuración: *Build Command* → `npm install`, *Start Command* →
   `npm start`. Plan: **Free**.
4. Render te da una URL pública (algo como
   `https://cine-gestion.onrender.com`) — esa es la que compartís.
5. Entrá una vez a esa URL y corré el seed manualmente (Render tiene una
   consola de "Shell" en el dashboard del servicio): `npm run seed`.

⚠️ **Importante**: en el plan gratuito de Render, el disco no es
permanente: si volvés a desplegar la app (subís un cambio) o el servicio
se reinicia después de mucha inactividad, **los datos pueden perderse**.
Para esta opción, usá seguido el botón de "Descargar respaldo" en
Administración, así nunca perdés el trabajo de más de un día.

### Opción B — Recomendada para uso real (Render + Supabase)

Acá los datos quedan guardados en una base de datos aparte que **sí es
permanente**, aunque el servidor se reinicie o vuelvas a desplegar.

1. Creá una cuenta gratis en [supabase.com](https://supabase.com) y un
   proyecto nuevo (elegí una contraseña para la base y guardala).
2. En el proyecto, andá a **Project Settings > Database > Connection
   string** y copiá la que dice "Connection pooling" (modo `URI`).
3. En Render (mismo paso 1-4 de la Opción A), agregá una variable de
   entorno: `DATABASE_URL` = esa cadena de conexión que copiaste.
4. Además, agregá `pg` como dependencia real antes de subir el proyecto,
   corriendo esto una vez en tu computadora:
   ```bash
   npm install pg --save
   ```
   (esto sí necesita internet en tu computadora, pero es gratis, es solo
   una librería).
5. Desplegá. Como ahora hay un `DATABASE_URL`, la app va a usar Postgres
   automáticamente en vez de SQLite — no hay que tocar nada más del código.
6. Entrá a la URL una vez y corré `npm run seed` desde la consola de Render
   (con `DATABASE_URL` configurada, el seed carga los datos ahí).

Con esta opción los datos quedan seguros para siempre, gratis, incluso si
Render reinicia el servicio.

## 5. Estructura del proyecto

```
src/
  server.js           - arranca todo
  db.js               - motor de base de datos (SQLite o Postgres, intercambiable)
  schema.js           - creación de tablas y migraciones automáticas
  auth.js             - hash de contraseñas y tokens de sesión
  http-lite.js        - mini framework HTTP (reemplaza a Express)
  seed.js             - datos iniciales (áreas, sucursales, usuarios)
  routes/             - endpoints de la API:
    auth.js             login/logout/me (con bloqueo por intentos fallidos)
    areas.js            áreas
    sucursales.js       sucursales
    users.js            usuarios (roles, áreas y sucursales asignadas)
    tasks.js            tareas (subtareas, fotos, comentarios, recurrencia,
                         fuente, tareas personales de Mi Tablero)
    personal_tasks.js   tabla vieja de Mi Tablero (ya no se usa, se
                         migró sola a "tasks"; se deja el archivo por las dudas)
    notifications.js    notificaciones, respuestas en hilo, reacciones
                         👍/👎 del Staff y autoborrado al mes
    maintenance.js      módulo de Mantenimiento (observación → revisión →
                         asignación → finalización)
    settings.js         configuración general (logo)
    objectives.js       objetivos y evaluaciones
    backup.js           respaldo en JSON
public/
  *.html              - páginas (login, tablero, mi tablero, calendario,
                         notificaciones, mantenimiento, objetivos, admin)
  js/api.js           - funciones para hablar con la API + helpers (fechas,
                         selector múltiple con etiquetas de colores, barra superior)
  js/task-detail.js   - panel de detalle/edición de tarea (compartido)
  js/task-form.js     - formulario de "nueva tarea" (compartido entre el
                         tablero general y Mi Tablero, mismas opciones)
  css/style.css       - estilos (paleta clara + responsive)
```

## 6. Ideas para seguir mejorando

- Notificaciones también por email o push (hoy son solo dentro de la app).
- Historial de cambios por tarea (auditoría).
- Gráfico de evolución del percap a lo largo de los períodos.
- Exportar el calendario a PDF o Excel.
- Autenticación de dos pasos (2FA) para Gerente/Supervisor.
