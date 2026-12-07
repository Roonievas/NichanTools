# Informe — Ajustes de diciembre 2026 (segunda tanda)

Seis pedidos: rutinas por número de día, nombre del servidor en Contenido de servidores, pestaña "Todas" compacta, reporte de Objetivos, rediseño del selector de asignados y chequeo de rendimiento.

**Estado:** todo en `main`, **sin commitear**. No se borró ni se modificó ningún dato existente.

En este informe, **probado** quiere decir que hay una verificación automática que pasó (se indica cuál). Lo que no se pudo probar está en la sección 8.

---

## 1. Rutinas por número de día del mes

- En **Mensual** y **Quincenal** el formulario pregunta "¿Cómo se repite?": **Por día de la semana** (lo de siempre) o **Por número de día**.
- "Por número de día" muestra una grilla del 1 al 31 más **"Último día del mes"**. Debajo se lee el resultado: "Todos los 1 y 15 del mes".
- Si el mes no tiene ese día (31 en abril, 30 en febrero), la rutina cae el último día de ese mes.
- **Quincenal por fecha:** dos días fijos; por defecto el 15 y el último día, editables.
- Lo anterior sigue igual: semanal por día de la semana, quincenal A/B, mensual "2.º martes". Las rutinas que ya existían quedan en "Por día de la semana".
- Datos: columnas nuevas `rutina_templates.monthly_mode` (`ordinal` | `dia_mes`) y `month_days` (texto: `1,15`, `15,L`; `L` = último día).
- El aviso de sobrecarga por día de la semana no cuenta las rutinas por fecha (no caen en un día de la semana fijo).

## 2. Contenido de servidores: nombre del servidor

- Las tarjetas muestran el **servidor**, no el proyector: "Sala 3 · Doremi IMS3000", con el n.º de serie en chico.
- Orden de preferencia: nombre propio → modelo del servidor (ficha del equipo de la sala) → "Servidor sala N". El TMS se llama "TMS" o "TMS · nombre".
- El **nombre propio** es opcional y se edita desde el mismo botón de capacidad (columna nueva `proy_servidores.nombre`). Lo pueden cambiar los mismos roles que ya editaban la capacidad; queda en la auditoría.
- El reporte de servidores y los avisos de espacio usan el mismo nombre.

## 3. Pestaña "Todas" compacta

- Cada servidor es una tarjeta compacta: nombre, barra de espacio, "N contenidos · X autorizados para borrar" y botón **Ver contenido / Ocultar contenido**, con animación.
- Arriba, **Desplegar todo / Plegar todo**.
- Recuerda cuáles están abiertas mientras se sigue en la pantalla (no se guarda en la base).
- 3 columnas en PC, 2 en pantallas medianas, 1 en el celular; las tarjetas plegadas tienen la misma altura.
- Las demás pestañas no cambian. Desplegada, la tarjeta conserva los checks de "Autorizar borrado".

## 4. Reportes → Objetivos

**Causa del reporte vacío:** el filtro pedía que el objetivo *empezara* dentro del rango. Un objetivo que venía de antes, o que seguía activo después, quedaba afuera.

- Ahora se incluye todo objetivo cuyo período **se cruza** con el rango (empieza antes del "hasta" y termina después del "desde").
- Filtro de estado corregido: sin tildar nada, o con los tres tildados, devuelve todo. "Pendientes" incluye también los vencidos.
- Hojas del reporte (las mismas en pantalla y en el Excel):
  1. **Objetivos individuales** — los 3 tipos, los 4 niveles de meta y el estado de la meta.
  2. **Cargas diarias** — valores diarios y seguimientos del rango: fecha, objetivo, persona, valor, nota.
  3. **Subtareas** — ítems de lista y subtareas, con su estado.
  4. **Tendencia** — por persona: cantidad de objetivos, avance promedio y cuántos en cada nivel.
  5. **Eval. Supervisores** y **Eval. Staff**.
  6. **Percap** y **Sub-objetivos** (ver limitaciones).
- En pantalla hay **una pestaña por hoja**, con la cantidad de filas. La vista previa se pagina de a 100 filas; el Excel y el PDF llevan todas.
- Sin resultados, el mensaje dice el período: "No hay objetivos activos entre el 01/11 y el 07/12."

## 5. Selector de asignados

Es el mismo componente en Tareas (crear y editar), Objetivos y Notificaciones.

- **Elegidos:** chips con avatar de iniciales, nombre y "×". Con más de 6, "+N más" los despliega.
- **Panel** (debajo del botón en PC, hoja inferior en el celular):
  1. Buscador grande con lupa; toma el foco al abrir. No distingue mayúsculas ni tildes.
  2. Filtro por **complejo**, solo si la lista trae gente de más de un complejo.
  3. Filtro por **rol** en píldoras con contador, solo de los roles que tienen gente. Reemplaza al desplegable.
  4. Lista agrupada por rol con encabezado fijo. Cada fila: check, avatar, nombre, rol y complejo. Filas de 44 px.
  5. **Seleccionar todo el grupo** en cada grupo (reemplaza a los botones "Todos: …").
  6. Pie fijo: "3 seleccionados", **Limpiar** y **Listo**.
- **Teclado:** flecha abajo entra a la lista; flechas, Inicio y Fin para moverse; Espacio o Enter tildan; Esc cierra y devuelve el foco al botón.
- **Se mantiene el arreglo anterior:** ningún control del selector viaja como id. La selección se guarda aparte de la pantalla y ya no existe un check "Seleccionar todos" dentro del selector.
- Quién puede ser asignado no cambió: la lista llega filtrada por permisos y el backend valida igual que antes.

## 6. Informe de rendimiento

### Cómo se midió

- Registro temporal de pedidos en el servidor: método, ruta, milisegundos y cantidad de consultas; marca los que pasan de 500 ms. Se enciende con `LOG_SLOW=1`; apagado por defecto.
- Base de prueba con volumen: 1.500 tareas, 300 observaciones de mantenimiento con foto, 120 objetivos, 40 rutinas, 40 series recurrentes. **No es la base real**: la local casi no tiene datos y a la de producción no hay acceso.
- Mediana de 3 corridas, en esta PC, con SQLite. En producción (Render + Postgres) cada consulta suma un viaje de red: ahí pesan sobre todo la **cantidad de consultas** y el **tamaño** de la respuesta.

### Qué encontré y qué arreglé

| Causa | Dónde | Arreglo |
|---|---|---|
| Fotos en base64 dentro de la lista | Mantenimiento: la lista traía todas las fotos (54 MB con 300 observaciones) | La lista ya no trae fotos; cada una se pide aparte y queda en la caché del navegador |
| Una consulta por cada fila (N+1) | Tareas, Objetivos, Ranking, reporte de Operaciones | Consultas agrupadas |
| Trabajo repetido en cada apertura | El tablero recalculaba las tareas recurrentes cada vez (2 consultas por serie) | Una vez por día, y de nuevo cuando se crea o edita una tarea |
| Respuestas sin comprimir | Todo | Compresión gzip de páginas, scripts, estilos y respuestas |
| Archivos sin caché | `/css`, `/js`, `/img` | ETag: si no cambiaron, el navegador no los vuelve a bajar. Imágenes con caché de 7 días |
| Índices faltantes | 16 columnas por las que se filtra o se une | Migración idempotente |
| Pedidos repetidos | La configuración (trae el logo, 80 KB) se pedía hasta 3 veces por pantalla | Se comparte la misma respuesta |
| Pool de Postgres | Sin tope explícito ni manejo de errores de conexión | Tope de 10 (`PG_POOL_MAX`) y manejo de errores |

### Mejora (antes → después)

| Pedido | Tiempo | Consultas | Tamaño que viaja |
|---|---|---|---|
| Mantenimiento, lista (admin) | 817 → 98 ms | 1 → 1 | 54.193 → 4 KB |
| Mantenimiento, lista (supervisor) | 123 → 33 ms | 2 → 2 | 10.839 → 1 KB |
| Tareas (admin) | 88 → 101 ms | 89 → 8 | 1.648 → 28 KB |
| Tareas (supervisor) | 33 → 32 ms | 91 → 10 | 353 → 6 KB |
| Objetivos, lista | 106 → 107 ms | 245 → 8 | 85 → 4 KB |
| Ranking | 26 → 16 ms | 63 → 7 | 2 → 0,4 KB |
| Reporte de Operaciones | 232 → 30 ms | 899 → 5 | 85 → 4 KB |
| Reporte de Mantenimiento | 141 → 61 ms | 1 → 1 | 14 → 1 KB |
| Configuración (logo) | 11 → 14 ms | 1 → 1 | 80 → 0,2 KB |

- Los tiempos locales de Tareas y Objetivos casi no cambian porque acá una consulta cuesta microsegundos. La mejora esperable en producción viene de hacer 8 consultas en vez de 89 o 245; **no la pude medir en Postgres**.
- Los tamaños comprimidos son optimistas: los datos de prueba son muy repetitivos y comprimen más que los reales.
- Pedidos de más de 500 ms: 4 → 1. El que queda es la primera apertura del tablero del día, que genera las repeticiones pendientes (igual que antes).

### Mismos resultados

Comparé 33 pedidos de las pantallas principales entre el último commit y el código actual, sobre copias idénticas de la base con volumen, con Administrador, Supervisor y Staff: **33 de 33 iguales** (sacando lo que cambió a propósito: las fotos de la lista de mantenimiento y los campos nuevos de rutinas, servidores y destinatarios).

### Lo que revisé y no toqué

- **Trabajos en segundo plano:** ya arrancan escalonados y corren cada 6 horas. No pesan.
- **Generación de rutinas:** ya corría una vez por día.
- **Inicio de Proyección:** recalcula los avisos en cada apertura (24 consultas, 16 ms acá). Queda igual.
- **Notificaciones:** al abrir pide tres veces los pendientes, una detrás de otra. Son pedidos livianos; queda igual.
- **Arranque en frío de Render:** no es un defecto del código. El plan gratuito duerme el servidor por inactividad y el primer pedido espera a que despierte. El arranque de la app en sí tarda alrededor de 1 segundo acá.

## 7. Archivos

**Creados**
- `src/schema_ajustes_dic2026.js` — columnas nuevas e índices.
- `tests/ajustes-dic2026/` — `run.sh`, `v_api.js`, `v_browser.js`, `README.md`, `.gitignore`.
- `tests/rendimiento/` — `setup-db.js`, `medir.js`, `README.md`.
- `INFORME_AJUSTES_DIC_2026_B.md` (este informe).

**Modificados — servidor**
- `src/schema.js` (llama a la migración nueva), `src/db.js`, `src/http-lite.js`, `src/middleware/rate-limit.js`.
- `src/routes/rutinas.js`, `reports.js`, `personal_objectives.js`, `maintenance.js`, `tasks.js`, `ranking.js`, `notifications.js`.
- `src/proyeccion/contenido.js`, `reportes.js`, `avisos.js`.

**Modificados — pantallas**
- `public/js/api.js`, `public/js/proyeccion-contenido.js`, `public/js/proyeccion-util.js`.
- `public/css/style.css`, `public/css/proyeccion.css`.
- `public/rutinas.html`, `reportes.html`, `objetivos.html`, `notificaciones.html`, `mantenimiento.html`.

**Modificados — pruebas y documentación**
- `tests/proyeccion/v_r2.js` (esperaba el nombre viejo del servidor), `tests/proyeccion/cdp.js` (permite escuchar los pedidos de red).
- `README.md`, `CLAUDE.md` (mención de la migración y de este informe).

## 8. Pruebas

Todas sobre bases SQLite de prueba nuevas. Nunca la base real ni Postgres.

| Suite | Resultado |
|---|---|
| `tests/ajustes-dic2026` (nueva): API + navegador | **107 pasan, 0 fallan** |
| `tests/proyeccion`: API + navegador | **272 pasan, 2 fallan** — las mismas 2 fallan en el último commit (carga rápida de lámparas en el celular) |
| `tests/inventario`: API + navegador | **274 pasan, 0 fallan** |
| `tests/correcciones`: solo API | 53 pasan, 0 fallan |
| `tests/validacion-mantenimiento-matafuegos`: solo API | 86 pasan, 0 fallan |
| `tests/concesiones`: solo API | 231 pasan, 0 fallan |
| Comparación de respuestas contra el último commit | 33 de 33 iguales |
| Tareas recurrentes: mismas repeticiones que el último commit | iguales (diaria, semanal y mensual) |

La suite nueva cubre, entre otras cosas:
- Rutinas: creación, edición y validación por API; calendario de 4 meses comparado día por día (1 y 15, día 31, último día, quincenal por fecha, "2.º martes"); formulario en PC y celular.
- Servidores: nombre por API, en la pantalla y en el reporte; permisos; pestaña "Todas" en PC y celular.
- Reporte de Objetivos: rango de 36 días hasta hoy con objetivos que empiezan antes, terminan antes y empiezan al final; hojas; filtro de estado; mensaje vacío; Excel; pestañas en pantalla.
- Selector: Tareas, Notificaciones y Objetivos; teclado; hoja inferior en el celular; una tarea creada desde la pantalla queda con exactamente las personas elegidas.
- Rendimiento: la lista de objetivos da los mismos valores que el detalle; fotos de mantenimiento (imagen idéntica, caché, sesión y permiso); compresión y ETag; segundo arranque sin errores (migraciones idempotentes); 13 pantallas sin errores de JavaScript.

### Implementado sin probar

- **Todo en Postgres.** Las migraciones usan solo `ADD COLUMN` y `CREATE INDEX IF NOT EXISTS`, pero no corrieron contra Postgres. Tampoco el tope del pool.
- **Navegador de `correcciones`, `validación` y `concesiones`:** esas pruebas usan Python con Playwright, que no está instalado en esta PC. Solo corrió su parte de API.
- **Mejora real en producción:** medida solo en local, con datos de prueba.
- **Lectores de pantalla:** los roles y atributos ARIA están puestos y verificados en el código de la página, pero no lo probé con un lector real.

### No implementado

- **Paginación de historiales y de contenidos.** Solo se paginó la vista previa de reportes. La lista de Tareas tampoco se pagina (ahora viaja comprimida).
- **Percap y Sub-objetivos por fecha.** Esas tablas no tienen fechas, solo una etiqueta de período en texto libre, así que salen completas sin filtrar por rango.
- **Fecha en que se completó una subtarea.** No se guarda; la columna sale vacía para subtareas. Los ítems de lista sí la traen.

## 9. Para decidir

- **Evaluaciones en el reporte de Objetivos:** se siguen filtrando por la fecha en que se cargaron, no por el período evaluado. Avisar si se prefiere lo segundo.
- **Paginación de Tareas e historiales:** cambia cómo se ve y se usa la pantalla; conviene definir dónde hace falta antes de hacerlo.

## 10. Seguimiento: "sigue lento" (arranque del servidor)

No se pudo medir producción (no hay acceso al servicio de Render ni a su base). Se simuló una base remota agregando 40 ms a cada consulta sobre la base de prueba.

- **Hallazgo:** al arrancar, el servidor hacía **333 consultas en fila** antes de atender el primer pedido (revisión de columnas, migraciones y catálogos). Con 40 ms por consulta son 17 s, que se suman a lo que tarda Render en despertar el servicio.
- **Arreglo:** `src/schema_cache.js` lee una sola vez las columnas de cada tabla, las migraciones aplicadas y los valores de catálogo. De memoria solo se responde "ya existe"; si algo no figura, se consulta la base igual que antes. El orden de las sucursales se reescribe solo si cambió.
- **Resultado simulado:** 333 → 139 consultas; 17,2 s → 7,4 s de arranque con 40 ms por consulta.
- **Probado (SQLite):** una base nueva creada con el commit anterior y con este código queda con el mismo esquema y los mismos datos de siembra (397 de 398 comparaciones iguales; la restante son las contraseñas de prueba, que llevan sal aleatoria). Suites de API: ajustes 52/0, Proyección 181/0, Inventario 184/0, incluido el segundo arranque.
- **Sin probar:** Postgres.
- **Con la misma simulación**, las pantallas cargan en 0,25 a 0,9 s, salvo Rutinas en vista mensual (3 s la primera vez que se abre un mes: genera las rutinas de ese mes). Eso no explica un "muy lento" general: hacen falta datos de producción (ver el mensaje de entrega).

## 11. Seguimiento: medición en producción (registro `LOG_SLOW=1`)

Con el registro encendido en Render (servicio en Oregon) se vio:

| Hallazgo | Evidencia en el registro | Arreglo |
|---|---|---|
| Cada consulta a la base tarda unos 65 ms | `/api/me/preferences`: 1 consulta, 65–71 ms siempre; `/api/notifications`: 2 consultas, ~130 ms | **No es de código:** el servicio y la base están en regiones distintas. Ponerlos en la misma región (ver "Para decidir") |
| La configuración (logo y marca de agua) pesa 215 KB y se pide en cada pantalla | `/api/settings`: 350–700 ms, 215.231 bytes | Se guarda en memoria del servidor y lleva ETag: si no cambió, responde 304 sin cuerpo |
| La conexión a la base se cerraba a los 10 s sin uso | Primer pedido tras una pausa: `/api/me` 465–522 ms (normal: 71 ms), `/api/sucursales` 478 ms | Las conexiones quedan abiertas 10 minutos (`PG_IDLE_MS`) con keep-alive |
| El Inicio de Proyección recalculaba los avisos en cada apertura | `/api/proyeccion/inicio`: 25 consultas, 1,2 s | Se recalculan a lo sumo cada 2 minutos por complejo, y siempre después de cualquier cambio en Proyección |

- **Probado (SQLite):** configuración — 304 si no cambió, un logo nuevo se ve en el pedido siguiente, permisos. Suites completas: Proyección 272/2 (las 2 de siempre), ajustes 107/0, Inventario API 184/0.
- **Sin probar:** el ajuste de conexiones (solo aplica a Postgres) y el efecto real en producción. Para verificarlo: desplegar y volver a mirar el registro.

### Para decidir

- **Región.** Es la causa principal: con la base en la misma región que el servicio, cada consulta pasa de ~65 ms a unos pocos. Hay que crear el servicio de Render en la región de la base (o mover la base a Oregon). Render no permite cambiar la región de un servicio existente.
