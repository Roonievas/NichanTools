# CLAUDE.md — Cine Gestión (NichanTools)

Reglas de trabajo para cualquier sesión de Claude Code en este repositorio.

## Reglas obligatorias

1. **No rehacer la aplicación.** Se mejora y corrige sobre lo existente; no se reemplazan módulos ni se reescriben pantallas enteras salvo pedido expreso.
2. **No perder datos existentes.** No se borran tablas, columnas ni filas. Los valores de catálogos (`ctl_catalog_items`) se **desactivan**, nunca se eliminan; los registros históricos conservan sus valores.
3. **Migraciones seguras y compatibles.**
   - Solo aditivas (`CREATE TABLE IF NOT EXISTS`, `addColumnIfMissing`, índices `IF NOT EXISTS`).
   - Idempotentes: pueden correr en cada arranque sin efectos repetidos.
   - Los cambios de datos (backfills, ajustes de catálogo) corren **una sola vez**, marcados en `schema_migrations` con un nombre único.
   - Tienen que funcionar en SQLite (local) y en Postgres (producción, Render).
4. **Validar permisos en frontend y en backend.** El frontend oculta o deshabilita; el backend (`requireRole` / listas de `src/roles.js`) es el que decide. Las listas de roles del frontend (`public/js/roles.js`) son espejo de las del backend y se mantienen iguales.
5. **No usar datos simulados ni estimados.** Si falta un dato (p. ej. fecha de fabricación), no se inventa un valor.
6. **No afirmar funcionalidades que no se probaron.** En el informe se distingue entre "probado" (y cómo), "implementado sin probar" y "no implementado".
7. **Informe final en cada entrega:** archivos creados o modificados, pruebas realizadas (con resultado real) y limitaciones o pendientes.
8. **No hacer commits ni push sin autorización expresa** del usuario.
   **Todo el trabajo se hace en la rama `main`.** No crear ramas salvo que el usuario lo pida.
9. Hacer **solo lo pedido**: no cambiar otras partes del módulo ni de la app "de paso".

## Contexto técnico útil

- Node.js 22+ sin dependencias de framework: servidor HTTP propio (`src/http-lite.js`), sin Express.
- Base: `src/db.js` abstrae SQLite (`node:sqlite`) y Postgres (`pg`). API: `db.run/get/all/exec/transaction`.
- Migraciones: `src/schema.js` llama en orden a `schema_ronda21.js`, `schema_ronda22.js` y `schema_ronda23.js`; al final, a `schema_ajustes_dic2026.js`, `schema_transferencias_dcp.js` y `schema_novedades.js`.
- Novedades (muro de la intranet): `src/novedades.js` (permisos en el servidor; listas `NOV_*` de `src/roles.js`). Pantalla `public/novedades.html` + `js/novedades.js`; tarjeta del Inicio `js/novedades-card.js`.
- Inventario: los productos entran **solo** con "Importar Excel" en Planillas (`src/inventario/productos.js`; clave `codigo_externo`). No hay sección "Catálogo". No hay alta manual: `POST /api/inventario/productos` responde 410. Cada planilla muestra lo asignado en `inv_planilla_productos`. En las pruebas, los productos se crean con `tests/inventario/productos.js`.
- Producción en Render (plan gratuito): el servidor se duerme por inactividad. Por eso las sesiones se guardan en la tabla `auth_sessions` y los trabajos periódicos (p. ej. avisos de vencimiento) solo corren mientras el servidor está despierto.
- Pruebas locales: `SQLITE_PATH=<base de prueba> PORT=<puerto> node src/server.js`. No usar la base real para pruebas.
- Nombres de rondas: `INFORME_RONDA_23.md` es la Ronda 23 **del equipo** (Ranking, Objetivos y Proyección). Los ajustes posteriores de Mantenimiento y Matafuegos están en `INFORME_AJUSTES_MANTENIMIENTO_MATAFUEGOS.md`. En el código, algunos comentarios dicen "Ronda 23, punto 1.x / 3.x" y se refieren a esos ajustes, no a la Ronda 23 del equipo.

## Documentación

- `README.md`: resumen por ronda.
- `INFORME_RONDA_*.md` y `CHECKLIST_PRUEBAS_RONDA_*.md`: detalle de cada ronda.
- `INFORME_AJUSTES_MANTENIMIENTO_MATAFUEGOS.md`: ajustes de diciembre 2026 (Mantenimiento, Procedimientos y manuales, vida útil de matafuegos).
- `INFORME_AJUSTES_DIC_2026_B.md`: segunda tanda de diciembre 2026 (rutinas por número de día, servidores, reporte de Objetivos, selector de asignados y rendimiento). Para ver pedidos lentos: `LOG_SLOW=1`.
- `INFORME_TRANSFERENCIAS_DCP.md`: transferencias entre planillas, productos por planilla, vencimientos por Excel y Carga de DCP (Proyección). Pruebas: `bash tests/transferencias-dcp/run.sh` (puerto 3994).
- `INFORME_PRODUCTOS_EXCEL.md`: corrección de lo anterior: sin sección Catálogo, Importar Excel desde Planillas, Asignar y Mover productos, importador común y vencimientos. Lectura de Excel para importar: `src/excel-import.js`.
- `INFORME_NOVEDADES.md`: Fase 3 (Novedades, Servidores "También en", DCP ↔ Servidores, Vencimientos Próximo, Anomalías y Pósters). Pruebas: `bash tests/novedades/run.sh` (puerto 3996).
- `docs/controles/LEEME.md`: importación de los Excel de Controles.
