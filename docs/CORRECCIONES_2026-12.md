# Correcciones · diciembre 2026

> Para Claude Code. Respetá **CLAUDE.md**. Hacé solo lo que está acá. Informe final con archivos, pruebas reales con su resultado y pendientes. Sin commit.

## 1. Error interno al eliminar usuarios (Administración → Usuarios)

**Qué pasa:** al eliminar los usuarios de ejemplo, en producción (Postgres) responde "Error interno del servidor".

**Causa (relevada):** `DELETE /api/users/:id` (`src/routes/users.js`) solo limpia algunas referencias (tareas, comentarios, objetivos, evaluaciones, mantenimiento) y después borra el usuario. Hay unas 30 columnas que apuntan a `users(id)` **sin regla de borrado** y que esa ruta no limpia: entre otras `rutina_instances` (assigned_to, assigned_by, supervisor_id, completed_by, validated_by), `rutina_templates.created_by`, `rutina_instance_history.changed_by`, `rutina_instance_comments.user_id`, `ranking_evaluations` (created_by, voided_by), `ranking_point_movements`, `ranking_evaluation_items.voided_by`, `feedback_entries` (author_id, hidden_by), `people_profiles.created_by`, `personal_objective_reviews.reviewed_by`, `calendar_events.created_by`, `subtasks` (assigned_to, created_by), `maintenance_report_images.uploaded_by`, `tasks.owner_id`. Si el usuario tiene algún registro ahí, Postgres rechaza el borrado y la ruta no lo atrapa. En una base recién sembrada (sin registros de esos usuarios) el borrado funciona, por eso no se ve en pruebas locales simples. En SQLite puede no aparecer si las claves foráneas no se hacen cumplir.

Además, varias columnas tienen `ON DELETE CASCADE` (evaluaciones, asignaciones), así que borrar un usuario con historial **perdería datos**, lo que va contra la regla 2 de CLAUDE.md.

**Qué hacer (decidido por Rocío):**
- Antes de borrar, comprobar si el usuario tiene **historial**: cualquier registro que lo referencie en las tablas de datos (tareas, rutinas, ranking, evaluaciones, objetivos, mantenimiento, controles, calendario, feedback, perfiles, concesiones, etc.; no cuentan las tablas de pertenencia como `user_areas`, `user_sucursales`, `auth_sessions`, ni destinatarios de notificaciones). La comprobación tiene que ser explícita: que no dependa de que la base rechace el borrado.
- **Con historial:** no se borra. Responder 409 con un mensaje claro, por ejemplo: *"Este usuario tiene registros cargados (rutinas, ranking…). Para no perder el historial no se puede eliminar: desactivalo."* En la pantalla, ofrecer en ese mismo aviso el botón **Desactivar** (la desactivación ya existe: `PATCH /api/users/:id` con `active: false`).
- **Sin historial:** se borra como hoy.
- Nunca más un error 500: cualquier rechazo de la base por clave foránea se informa como 409 con el mismo mensaje.
- Verificar que un usuario desactivado no pueda entrar y no aparezca en los selectores para asignar (tareas, rutinas, ranking, evaluaciones, objetivos). Si aparece en alguno, informarlo como pendiente; no cambiarlo sin avisar.
- Probar: un usuario de ejemplo **con** una rutina o un registro de ranking (409 y se puede desactivar) y uno **sin** nada (se borra). Si podés, probarlo también contra Postgres; si no, aclararlo.

## 2. Mantenimiento → Controles: el Supervisor no puede cargar

**Qué pasa:** el Supervisor puede cargar controles nuevos (matafuegos, rondas, handys, maquinarias, luces). Tiene que poder **solo ver**.

**Causa (relevada):** en `src/routes/controles.js` las rutas `POST` de carga usan `CONTROLES_VIEW_ROLES` (= `MAINT_CREATE_ROLES`, que incluye `supervisor`).

**Qué hacer:**
- Crear en `src/roles.js` y su espejo `public/js/roles.js` una lista `CONTROLES_CREATE_ROLES` = la de ver **sin** `supervisor` (queda Admin General, Directora, Gerente de Mantenimiento y Gerente de Operaciones; este último sigue cargando solo en sus sucursales, como hoy).
- Usarla en todas las rutas de carga: `POST /api/controles/matafuegos`, `/matafuegos/ronda`, `/handys/movimientos`, `/maquinarias`, `/luces`, `/luces/ronda`.
- En la pantalla, ocultar al Supervisor todos los botones y formularios de carga; conserva la consulta y los filtros.
- No cambiar nada más de Controles.
- Probar: el Supervisor ve los listados y recibe 403 en cada `POST`; el Gerente de Operaciones sigue cargando en su sucursal.

## 3. Procedimientos y manuales: qué ve cada rol

**Hoy (`procAreasForRole` en `src/roles.js`):** el Staff de Operaciones **y** el Staff de Mantenimiento ven solo el área OPERACIONES.

**Tiene que quedar:**

| Rol | Ve |
|---|---|
| Staff de Mantenimiento | solo manuales y procedimientos del área **MANTENIMIENTO** |
| Staff de Operaciones | solo manuales y procedimientos del área **OPERACIONES** |
| Supervisor, Gerentes (Operaciones y Mantenimiento), Directora, Admin General | todos |

- Cambiar la asignación de áreas por rol en el backend y en el espejo del frontend. Revisar que el filtro se aplique tanto a la lista como a la descarga o apertura de cada documento (un staff no puede abrir por dirección un documento de otra área).
- No cambiar quién puede cargar u organizar.
- Probar con un usuario de cada uno de los dos staff.
