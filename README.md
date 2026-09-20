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

## Novedades de esta versión

- Se puede asignar una misma tarea a **varias personas**.
- **Subtareas** con checklist y **barra de progreso** con color (rojo/naranja/amarillo/verde), en todas las tareas tengan o no subtareas.
- **Fotos** por tarea (se comprimen automáticamente antes de guardarse).
- **Comentarios** en cada tarea.
- **Prioridad** (Baja/Media/Alta/Urgente) y **turno** (Mañana/Tarde/Noche).
- El estado de una tarea ahora se cambia con un botón **dentro del detalle de la tarea** (ya no al hacer clic en la tarjeta — eso ahora abre el detalle).
- Vista de **Tablero** (columnas por persona) y vista de **Lista** (tabla), con filtros por prioridad, turno, persona, progreso y rango de fechas.
- Permisos: Staff solo puede tocar el progreso, las subtareas y comentar en sus propias tareas; crear/editar/borrar tareas, asignar personas y subir fotos queda para Supervisor/Gerente.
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

| Usuario | Contraseña | Rol |
|---|---|---|
| `gerente` | `cambiar123` | Gerente (ve todo) |
| `supervisor1` | `cambiar123` | Supervisor (área Operaciones) |
| `staff1` | `cambiar123` | Staff (área Operaciones) |

## 2. Cómo está pensada la app

- **Áreas**: Mantenimiento, Operaciones, Administración (podés agregar,
  editar o borrar áreas desde Administración, con cualquier nombre).
- **Roles**:
  - *Gerente*: ve y administra todo, crea usuarios y áreas, carga los
    objetivos y evalúa a los supervisores.
  - *Supervisor*: ve y gestiona las tareas de las áreas que tiene asignadas,
    puede crear tareas y asignarlas al staff de esa área.
  - *Staff*: ve solo sus propias tareas y puede marcarlas como en progreso o
    completadas.
- **Tablero**: una columna por persona (igual que en Asana/ClickUp). Se
  arrastran las tarjetas entre columnas para reasignar, y con un clic se
  cicla el estado (pendiente → en progreso → completada).
- **Calendario**: lista todas las tareas con fecha, ordenadas.
- **Objetivos**: el gerente carga el período (ej. "Octubre 2026"), el % de
  percap objetivo y el actual, y sub-objetivos (tiempo por cajero, limpieza,
  estrellas de Google, etc). Supervisores y staff lo ven en modo lectura.
  También se cargan evaluaciones con puntaje por supervisor.
- **Respaldo**: desde Administración, un botón descarga un JSON con **todos**
  los datos. Conviene usarlo cada tanto (ver advertencia de la Opción A abajo).

## 3. Desplegarla gratis en la nube (para usarla desde cualquier lado, con una URL)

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

## 4. Estructura del proyecto

```
src/
  server.js       - arranca todo
  db.js           - motor de base de datos (SQLite o Postgres, intercambiable)
  schema.js       - creación de tablas
  auth.js         - hash de contraseñas y tokens de sesión
  http-lite.js    - mini framework HTTP (reemplaza a Express)
  seed.js         - datos iniciales
  routes/         - endpoints de la API (auth, areas, users, tasks, objectives, backup)
public/
  *.html          - páginas (login, tablero, calendario, objetivos, admin)
  js/api.js       - funciones para hablar con la API desde el navegador
  css/style.css   - estilos
```

## 5. Ideas para seguir mejorando (v2)

- Notificaciones cuando una tarea vence.
- Comentarios y adjuntos en las tareas.
- Historial de cambios por tarea (auditoría).
- Gráfico de evolución del percap a lo largo de los períodos.
- Exportar el calendario a PDF o Excel.
