# Informe — Ronda 23

Se construye sobre la Ronda 22 (30/11). Misma arquitectura: Node.js sin dependencias, SQLite en local y Postgres en producción (Render).
Todos los cambios de base son **aditivos**: no se borró ninguna tabla, columna ni dato.

**Antes de desplegar, leé la sección 12 (pendientes).** Lo más importante:

- Todo se probó contra SQLite, no contra Postgres.
- No se probó en un iPhone ni en un Android reales: el celular se emuló en el navegador.

Las capturas están en `docs/ronda23/capturas/antes` y `docs/ronda23/capturas/despues` (computadora 1366 px y celular 375 px).

---

## 1. Resumen

| Punto | Estado |
|---|---|
| 1. Ranking: rediseño completo | Hecho y probado |
| 1. Selector de complejo nuevo (Ranking, Tareas, Mantenimiento, Reportes > Ranking) | Hecho y probado |
| 2. Reportes del ranking en Reportes, vista por persona | Hecho y probado (pantalla + Excel) |
| 3. Ranking de supervisores | Hecho y probado (permisos por API) |
| 4.1 Bug de la foto en Objetivos | Causa reproducida y corregida; ver 5.1 |
| 4.2 Percap | Hecho y probado |
| 4.3 Medidor de metas | Hecho |
| 4.4 Comentarios tipo conversación | Hecho y probado |
| 4.5 Rediseño de Objetivos | Hecho |
| 5. Métricas (antes Tendencia): cálculo individual y diseño | Hecho y probado |
| 6. Proyección (estructura, "Próximamente") | Hecho |

## 2. Problemas encontrados y sus causas

| Punto | Problema | Causa real |
|---|---|---|
| 4.1 | Supervisores que no pueden subir la foto del objetivo de reseñas | **Reproducido.** Cuando el navegador no puede abrir la foto (formato HEIC/HEIF: iPhone, o Samsung con "imágenes de alta eficiencia"), `compressImage()` falla. El error se tragaba sin aviso, la foto quedaba descartada y al tocar "Guardar" aparecía "La foto de evidencia es obligatoria". No se guardaba nada. Ver 5.1 para las otras dos causas posibles que también se corrigieron. |
| 5 | En Tendencia, Magela, Leonel y Johana aparecían con el mismo promedio | El desglose `by_supervisor` usaba `computeObjectiveProgress(o)`, que es el progreso **general** del objetivo. En un objetivo compartido, los tres recibían el mismo número. Reproducido con datos de prueba: los tres daban 20 %. |
| 1 | En el celular, la barra "Positivos / Negativos / Guardar evaluación" quedaba pegada encima del podio, aunque no se estuviera evaluando | El estilo de la barra tenía `display` dos veces en la misma línea (`display:none; … display:flex`). Ganaba el segundo, así que la barra nunca se ocultaba. Se ve en `antes/ranking-mobile.png`. |
| 4.2 | Percap mostraba un promedio | `computeDailyAverage()` promediaba todos los valores cargados. |

## 3. Qué se implementó

### 3.1 Ranking (punto 1)

**Pantalla** (`public/ranking.html`, reescrita):

- Pestañas **Ranking / Evaluar / Ítems**. Reportes se mudó a Reportes > Ranking.
- Encabezado del mes: nombre del mes, si está en curso o cerrado, y "Arranque del mes N pts".
- **Podio como entradas de cine**: tres tarjetas con troquel perforado y un talón con la posición. El 1.º es más alto y lleva detalle dorado; el 2.º, plateado; el 3.º, bronce. El color es solo un detalle del talón y siempre va con el número de posición. Cada tarjeta tiene iniciales, nombre y puntaje grande.
- **Resto de la tabla en filas limpias**: posición, iniciales, nombre, una barra fina con el puntaje relativo al primero, y puntos. Los empates mantienen la misma posición, como antes (100, 100, 90 → 1, 1, 3), y se marcan con "=".
- **Filtro de período** con el selector de mes nuevo (‹ mes › y un desplegable de meses).
- **Evaluar** con el mismo estilo: categorías en botones que bajan de línea, positivos en un bloque verde y negativos en rojo suave, casillas de 24 px dentro de filas de 56 px, cantidad con − y +, y la barra de total fija abajo (ahora sí aparece solo cuando hay alguien elegido). La confirmación y los motivos de anulación usan los diálogos de la app en vez de los del navegador.
- **En el celular**: el podio pasa a una columna de entradas horizontales, los controles ocupan todo el ancho y todos los botones miden 44 px o más (verificado automáticamente, ver 8).

**Selector de complejo** (`public/js/ui-kit.js`, `renderComplejoPicker`):

- Un botón con el ícono y el nombre del complejo actual. Abre un menú desplegable en la computadora y un **panel desde abajo** en el celular.
- **Buscador** cuando la persona tiene más de 5 sucursales.
- Se maneja con teclado (flechas, Enter, Escape) y con lector de pantalla (`listbox`/`option`).
- **Solo aparece si hay algo para elegir**: Directora y Admin (con "Todos los complejos") o un gerente con varias sucursales. Con una sola sucursal se muestra el nombre como texto fijo.
- **Recuerda el último complejo elegido por cada usuario**, guardado en el servidor (tabla `user_preferences`), así vale en cualquier dispositivo. Nunca amplía acceso: si el complejo guardado ya no le corresponde a esa persona, se ignora y se usa el de defecto.
- Se usa en todas las pantallas que tenían `sucursal-tabs`: **Ranking**, **Operaciones > Tareas** y **Mantenimiento**, y también en **Reportes > Ranking**. En Tareas y Mantenimiento se conserva el paso "Elegí una sucursal" y la memoria por pantalla de la Ronda 22. Si en ese navegador no hay nada guardado, se usa el último complejo elegido en cualquier pantalla.

### 3.2 Reportes del ranking (punto 2)

Nueva pestaña **Ranking** en `public/reportes.html`. Mismos permisos que antes: Supervisor, Gerente de Operaciones, Admin y Directora, cada uno con lo de su sucursal. El Staff no la ve (ni la pestaña ni la API).

- **Vista principal por persona**: una tarjeta por cada staff con iniciales, nombre, total del período y **todos** sus puntos, separados en Positivos y Negativos, con subtotal de cada lado. Cada punto muestra fecha, ítem o motivo, categoría, puntos y quién lo cargó. Incluye las cargas manuales ("Otro motivo").
- **Filtros**: complejo (selector nuevo), mes o rango de fechas, persona, categoría, tipo (positivo/negativo) y quién evaluó. En el celular, los filtros se pliegan detrás de "Mostrar filtros".
- **Mostrar anulados**: los puntos anulados nunca cuentan en los totales. Con la casilla tildada, aparecen tachados y con el motivo de la anulación.
- **Pestañas secundarias** con los resúmenes que ya existían: Por ítem, Por categoría, Por evaluador y Evolución mensual (ahora una tabla de meses por persona).
- **Exportar a Excel** con los filtros aplicados. Hojas: "Detalle por staff" (una fila por punto: persona, fecha, tipo, ítem o motivo, categoría, puntos, cargado por, complejo, estado y motivo de anulación), "Resumen por staff", "Por ítem", "Por categoría", "Por evaluador" y "Evolución mensual". La primera fila de las dos primeras hojas lista los filtros aplicados.
- Para Gerencia y Dirección se puede elegir también **Supervisores** (selector "Staff | Supervisores").

### 3.3 Ranking de supervisores (punto 3)

Se reutilizan las tablas y el código del ranking de staff con una columna `ranking_type` (`staff` / `supervisores`). No se duplicó nada.

| Rol | Qué puede hacer (validado en el backend) |
|---|---|
| Gerente de Operaciones | Ve el ranking completo de los supervisores de **sus** sucursales, los evalúa, ve el detalle y el historial, anula, y administra el catálogo de ítems de supervisores. |
| Directora y Administrador General | Lo mismo, en todos los complejos, con el selector de complejo y "Todos los complejos". |
| Supervisor | Ve **solo su puntaje y su posición** ("Puesto 1 de 4"). No ve la lista de los demás ni el detalle de los puntos: la pantalla lo aclara ("pedíselo a tu Gerente de Operaciones"). Toda pregunta por la API para el detalle, el historial, el catálogo o los reportes de supervisores responde 403. |
| Staff | Nada. No ve el selector y toda la API del ranking de supervisores responde 403. |

- Misma mecánica que el de staff: categorías, ítems positivos y negativos, carga por checklist, carga manual, **puntos iniciales del mes propios** (configurables aparte), reinicio mensual, anulación con motivo y reportes.
- **Catálogo separado**. Quedaron tres categorías de ejemplo **desactivadas y sin ítems** ("Liderazgo del turno", "Gestión del equipo", "Controles y reportes"). Los ítems se cargan desde **Ítems** (solo Gerencia).
- Un ítem del catálogo de supervisores no sirve para evaluar staff, ni al revés; tampoco se puede mover un ítem de un catálogo al otro.
- En Ranking, el selector **Staff | Supervisores** aparece solo para quien tiene acceso a los dos.
- Nadie puede evaluarse ni cargarse puntos a sí mismo.

### 3.4 Objetivos (punto 4)

**4.1 Fotos.** Nueva función `prepareImageForUpload()`:

- Abre la foto sin pasarla antes a texto base64 (`createImageBitmap` o una URL temporal), respeta la orientación de la cámara, la achica por su lado más largo (1600 px) y la convierte **siempre a JPEG comprimido** (menos de 1,4 MB; en las pruebas, una foto de cámara de 10 MB quedó en unos cientos de KB).
- Si el navegador puede abrir HEIC (Safari en iPhone), la foto HEIC se convierte a JPEG y se sube normalmente.
- Si no puede, aparece un **mensaje claro en pantalla** con qué hacer: usar "Sacar foto", o cambiar el formato de la cámara en el iPhone o el Samsung.
- Dos botones: **Sacar foto** (abre la cámara) y **Elegir de la galería**.
- **Vista previa** de la foto antes de guardar, con su peso y un botón "Quitar".
- Si se toca "Guardar" mientras la foto todavía se procesa, se espera a que termine ("Procesando foto…") en vez de responder que falta la foto.
- El texto, el valor y la foto ya elegidos **ya no se pierden** si la pantalla se redibuja (por ejemplo, al responder un comentario o cambiar el estado).
- La misma función se usa para las imágenes de referencia de Objetivos y, en las pantallas que cargan `ui-kit.js`, para `compressImage()` (salvo el logo, que conserva la transparencia).

**4.2 Percap.**

- "Promedio diario" pasa a llamarse **Percap** en el formulario, las tarjetas, el detalle y el Excel.
- **No se promedia**: el valor vigente es siempre el **último cargado** (el de la fecha más reciente). Los 4 niveles de meta y sus colores se comparan contra ese valor.
- **Un valor por fecha**: cargar de nuevo una fecha la pisa (ya estaba garantizado en la base con un índice único). Al pisar, el aviso dice "Percap del dd/mm reemplazado". Corregir un día anterior no cambia el vigente.
- **Historial por día**: fecha, valor, estado, quién lo cargó y quién lo corrigió, con Editar, Borrar y Responder. El vigente lleva la marca "vigente".
- **Línea de evolución** (SVG) con las metas como líneas de referencia rotuladas y el valor de cada día al pasar el mouse o con el teclado.
- Formulario de metas en orden **Meta base, Meta, Meta buena, Meta destacada**. "Meta de referencia" pasa a llamarse **Meta**.
- Se conservan los días sin carga con el botón "preguntar", que ahora completa el cuadro de la conversación.

**4.3 Medidor de metas.** El semáforo (🔴🟡🟢) se reemplaza por una barra horizontal con los tramos marcados (debajo de la base, cumplida, buena, destacada), el valor actual como marcador con su número, los valores de cada meta debajo y el estado en un **chip con texto** ("Meta buena"). Los rótulos que quedan muy juntos bajan a una segunda línea. Los numéricos con meta pero sin niveles muestran "Al día", "Algo atrasado" o "Atrasado" comparando el acumulado con lo esperado a hoy (mismo criterio de 90 % / 50 % de antes), siempre con texto.

**4.4 Conversación.** Iniciales, nombre y rol en una línea, fecha relativa ("hace 2 h", con la fecha exacta al pasar el mouse), burbujas suaves (las propias en celeste) y **respuestas anidadas con sangría** (nueva columna `parent_id`; responder a una respuesta queda en el mismo hilo). "Responder", "Editar" y "Borrar" son acciones de texto con ícono. Editar se hace en el lugar y Borrar pide confirmación. **Caja de texto fija abajo** que crece al escribir, con botón de enviar (y Ctrl+Enter). Responder a una observación o a un valor del Percap usa la misma caja, que muestra "Respondiendo a…" con opción de cancelar.

**4.5 Rediseño.** El tablero pasa de una tabla de 10 columnas a **tarjetas**: tipo, título, estado, valor principal grande, barra de progreso o medidor, chip de estado, iniciales de las personas asignadas, período y comentarios sin leer. Hay un buscador por título o persona y se suma un filtro por estado. El detalle tiene un encabezado con el valor principal y el medidor, datos en bloques y el aporte de cada persona en los objetivos compartidos.

### 3.5 Métricas (punto 5)

"Tendencia" pasa a llamarse **Métricas**. Tiene un acceso propio en el menú (Operaciones > Métricas), con los mismos permisos de antes: Admin, Directora y Gerente de Operaciones.

**Cálculo del aporte individual.** Se toma solo lo que cargó cada supervisor (`created_by`, o quién tildó el ítem), dentro de la **ventana exigible**: los días del período del objetivo que caen en el mes elegido, hasta hoy (hora de Argentina).

| Tipo | Fórmula del aporte de cada supervisor |
|---|---|
| Observaciones diarias (numérico sin meta) | días con al menos una observación suya ÷ días de la ventana |
| Numérico con meta | lo que sumó él ÷ su parte de la meta, con tope de 100 %. Su parte de la meta es la meta dividida por la cantidad de personas asignadas. |
| Lista de ítems | ítems que marcó él como "hecho" ÷ ítems totales |
| Percap | días que cargó él ÷ días de la ventana |

El **promedio de cada supervisor** es el promedio simple de sus aportes. Además se muestran los **días cargados**: días distintos con alguna carga suya, sobre los días exigibles de todos sus objetivos con seguimiento diario. Para cada objetivo se listan los **días que le faltaron**.

Con los mismos datos de prueba de la captura "antes" (donde los tres daban 20 %), ahora da Magela 55 %, Johana 15 % y Leonel 0 %.

**Diseño.**

- Tarjetas por supervisor, de mayor a menor, con el porcentaje grande, la barra, "Cargó X de Y días" y un "Ver detalle" con cada objetivo, su fórmula aplicada y los días faltantes.
- Gráfico **Avance contra meta por objetivo**: barras horizontales con el valor al final y una marca punteada con lo esperado a hoy.
- Gráfico **Comparación entre supervisores**: por cada objetivo, una barra por supervisor, rotulada con su nombre (no depende del color para identificar a nadie), más "Ver como tabla".
- El combo de "Período" se reemplazó por el selector de mes nuevo.

Los gráficos siguen las reglas de la skill de visualización: una sola serie por gráfico (un solo color, sin leyenda), marcas finas, valores rotulados, texto en colores de texto y nunca en el color del dato, y alternativa en tabla.

### 3.6 Proyección (punto 6)

`public/proyeccion.html` con el diseño de la app y el mensaje "Próximamente". Tiene entrada propia en el menú (con ícono de proyector) para Admin General, Directora, Gerente de Operaciones y Supervisor. No se crearon tablas ni lógica. Cualquier otro rol que entre por URL vuelve a su pantalla de inicio.

## 4. Archivos

**Nuevos**

- `src/schema_ronda23.js`: migraciones de la ronda.
- `src/routes/preferences.js`: preferencias por usuario (último complejo).
- `public/js/ui-kit.js`: selector de complejo, selector de mes, iniciales, fecha relativa, preparación de fotos y diálogo de texto.
- `public/proyeccion.html`.
- `docs/ronda23/capturas/`: capturas antes y después.
- `INFORME_RONDA_23.md`, `CHECKLIST_PRUEBAS_RONDA_23.md`.

**Backend modificado**

- `src/routes/ranking.js`: reescrito con `ranking_type`, el reporte por persona y el Excel nuevo.
- `src/routes/personal_objectives.js`: Percap con el último valor, autor de los ítems de lista, respuestas anidadas y Métricas.
- `src/routes/reports.js`: pestaña Ranking y Percap en el Excel de Objetivos.
- `src/roles.js`, `src/schema.js`, `src/server.js`.
- `src/http-lite.js`: `blob:` en `img-src` (ver 6).

**Frontend modificado**

- `public/ranking.html` y `public/objetivos.html`: reescritos.
- `public/reportes.html`, `public/board.html`, `public/mantenimiento.html`.
- `public/js/api.js`: menú (Métricas, Proyección) y `compressImage`.
- `public/js/roles.js`, `public/css/style.css` (sección "RONDA 23" al final).

## 5. Detalle del bug de la foto (punto 4.1)

### 5.1 Qué se probó y qué se encontró

Prueba automática en el navegador (Edge), con un celular emulado de 375 px y el procesador frenado 6 veces, sobre la versión anterior y la nueva:

| Caso | Versión anterior | Versión nueva |
|---|---|---|
| Foto HEIC que el navegador no puede abrir | Error silencioso en la consola ("Archivo de imagen inválido"), ninguna señal en pantalla. Al guardar: "La foto de evidencia es obligatoria". **No se guarda.** | Mensaje claro debajo de los botones con qué hacer. No se guarda hasta elegir otra foto. |
| Foto de cámara de 10 MB (4032×3024) y "Guardar" enseguida | Se guardó. | Se guardó, comprimida a JPEG. |

Capturas: `antes/foto-heic-old.png`, `despues/foto-heic-new.png`, `despues/foto-vista-previa-mobile.png`.

**Causa confirmada:** fotos en un formato que el navegador del celular no sabe abrir (HEIC/HEIF). Pasa en Android con fotos que vienen de un iPhone y en celulares Samsung con "Imágenes de alta eficiencia" activado. En Safari de iPhone, HEIC sí se abre, y ahora además se convierte a JPEG.

**Otras dos causas posibles, corregidas igual:**

1. **Guardar antes de que termine la compresión.** La compresión es asíncrona y el botón no la esperaba. En la prueba automática **no se pudo reproducir**, ni con una foto de 10 MB, así que no la presento como causa probada. Ahora el botón espera igual.
2. **La foto elegida se perdía si el detalle se redibujaba** (por ejemplo, al responder un comentario antes de guardar). Ahora el borrador sobrevive.

### 5.2 Corrección extra que apareció en la prueba

La primera versión de la corrección usaba una URL temporal (`blob:`) para abrir la foto cuando `createImageBitmap` no puede. La política de seguridad del servidor (CSP) bloqueaba esas imágenes. Se agregó `blob:` **solo** en `img-src`. Esas URL las genera la propia página, así que no permite cargar imágenes de otros sitios.

## 6. Base de datos

Todas las migraciones son idempotentes y aditivas (`src/schema_ronda23.js`).

| Cambio | Detalle |
|---|---|
| `ranking_type` en `ranking_categories`, `ranking_points`, `ranking_evaluations` y `ranking_point_movements` | `TEXT NOT NULL DEFAULT 'staff'`. Todo lo existente queda como staff. |
| Índice único de `ranking_points` | Se crea `ranking_points_type_uidx (user_id, month, ranking_type)` y se elimina `ranking_points_uidx (user_id, month)`. El nuevo es más amplio, así que ningún dato existente puede violarlo. Sirve para que alguien que pase de Staff a Supervisor a mitad de mes tenga los dos puntajes sin pisarse. |
| `app_settings.ranking_initial_points_supervisores` | Default 100. |
| 3 categorías de ejemplo de supervisores | Inactivas y sin ítems. Se crean una sola vez. |
| `personal_objective_items.status_changed_by` y `status_changed_at` | Quién tildó cada ítem. **Los ítems marcados antes de esta ronda quedan sin autor** (no se inventa), así que en Métricas no suman a nadie hasta que se vuelvan a marcar. |
| `objective_comments.parent_id` | Respuestas anidadas. |
| Tabla `user_preferences` | `(user_id, pref_key)` como clave. Por ahora solo guarda `complejo`. |

## 7. Permisos

Todo se valida en el backend, no solo ocultando botones.

| Acción | Quién |
|---|---|
| Ranking de staff | Sin cambios. |
| Ranking de supervisores: ver completo, evaluar, historial, anular, catálogo | Gerente de Operaciones (sus sucursales), Admin y Directora (todas). |
| Ranking de supervisores: puntaje propio y posición | Supervisor. |
| Ranking de supervisores | Staff: sin acceso (403). |
| Reportes > Ranking (staff) | Supervisor, Gerente, Admin y Directora, cada uno con lo suyo (sin cambios). |
| Reportes > Ranking (supervisores) | Gerente, Admin y Directora. |
| Métricas | Admin, Directora y Gerente de Operaciones (sin cambios). |
| Proyección | Admin, Directora, Gerente de Operaciones y Supervisor. Es una página estática sin datos: el control está en la propia página, porque no hay ninguna API que proteger todavía. |
| Preferencia de complejo | Cada uno guarda la suya. Nunca amplía acceso. |

Las 42 pruebas de permisos y de lógica por API están en la sección 8.

## 8. Pruebas realizadas

Sobre una base SQLite nueva, con el seed del proyecto y datos de demo: 3 supervisores (Magela, Leonel y Johana) en Ruta 20; una Gerente de Operaciones con dos sucursales; 8 staff; evaluaciones; y 4 objetivos compartidos por los tres supervisores (numérico con metas, observaciones, lista y Percap). Magela carga casi todos los días, Johana día por medio y Leonel una vez.

**Por API: 42 de 42 pruebas pasan.** Entre ellas:

- Ranking de supervisores:
  - La gerente ve el catálogo y evalúa a un supervisor (+10 −3 = 107).
  - Un supervisor no puede evaluar a otro (403).
  - Un ítem de supervisores no sirve para evaluar staff (400), y no se puede cargar a un Staff en el ranking de supervisores (403).
  - El supervisor ve solo su puntaje (107, puesto 1 de 4), y el detalle y los movimientos le dan 403.
  - El Staff recibe 403 en el ranking, el catálogo y los reportes de supervisores.
  - La gerente no puede pedir "Todos los complejos" (403).
  - Anular un ítem lo devuelve a 110.
- Reportes:
  - El anulado aparece tachado solo con "Mostrar anulados" y no suma.
  - El Excel responde 200 con sesión y 401 sin sesión; el Staff recibe 403.
  - El supervisor ve solo su sucursal.
- Percap:
  - Cargar la misma fecha pisa el valor.
  - El vigente es el último (no el promedio).
  - El estado se calcula contra el último valor.
  - Corregir un día anterior no cambia el vigente.
- Métricas:
  - Un ítem tildado por Leonel suma solo para Leonel.
  - Los tres supervisores ya no tienen el mismo promedio (55, 15 y 5 %).
  - El supervisor recibe 403.
- Comentarios:
  - La respuesta anidada guarda `parent_id`.
  - La respuesta a una respuesta queda en el mismo hilo.
  - Responder a un comentario inexistente da 404, y editar el de otro da 403.
- Preferencias: se guarda el complejo y un valor inválido da 400.

El contenido del Excel se leyó y se verificó: la hoja de detalle por persona con los filtros aplicados en la primera fila.

**En el navegador (Edge con Playwright):**

| Prueba | Resultado |
|---|---|
| 18 pantallas o estados nuevos, en 1366 px y 375 px (36 capturas) | 0 errores de consola, 0 desborde horizontal |
| Las mismas, a 360 px | 0 errores de consola, 0 desborde horizontal |
| Áreas táctiles en Ranking, Evaluar, Reportes > Ranking y Métricas (celular) | Todos los botones, campos y enlaces miden 44 px o más |
| Regresión: Mi Tablero, Tareas (con elección de sucursal y área), Rutinas, Controles, Notificaciones, Calendario, Administración, Procedimientos, Reportes > Operaciones, y Ranking, Objetivos y Proyección con Staff; Mantenimiento con Staff y con Gerente de Mantenimiento | 0 errores de consola y 0 desborde. En el celular, Reportes > Operaciones necesita abrir "Filtros" para ver "Ver reporte", igual que en la versión anterior (diseño de la Ronda 22). |
| Bug de la foto, versión anterior y nueva | Ver sección 5 |

Para el barrido automático, el servidor de prueba se levantó con `RATE_LIMIT_API_MAX` y `RATE_LIMIT_LOGIN_MAX` más altos, porque los cientos de inicios de sesión automáticos chocaban con el límite del propio sistema. Los límites de producción no se cambiaron.

## 9. Criterios propios (decisiones que el pedido dejaba abiertas)

1. **Posición del supervisor en su propio ranking: se muestra** ("Puesto 1 de 4"). Se calcula entre los supervisores que comparten alguna sucursal con él, sin mostrar sus nombres ni sus puntos. Si preferís ocultarla, es un cambio de una línea.
2. **"Su parte de la meta"** en numéricos compartidos es la meta dividida por la cantidad de personas asignadas (no solo supervisores).
3. **Ventana de días** en Métricas: solo hasta hoy. Un día futuro del mes no cuenta como faltante.
4. **El nombre de una categoría de ranking es único entre los dos catálogos.** La base ya tenía esa restricción y cambiarla en SQLite obliga a reconstruir la tabla. Si se intenta repetir un nombre, el mensaje lo explica. Las categorías de ejemplo usan nombres que no existen en el catálogo de staff.
5. **Reportes > Ranking incluye a todas las personas del complejo**, aunque no tengan puntos en el período: primero las que tienen puntos (de mayor a menor) y después las que no, en una versión compacta.
6. **"Recordar el complejo"**: en Tareas y Mantenimiento manda la memoria propia de cada pantalla, que ya existía (por navegador). Si no hay, se usa la preferencia guardada en el servidor.
7. En el ranking de supervisores, **nadie se puede evaluar a sí mismo** (en la práctica no pasa, porque quien evalúa nunca tiene rol Supervisor, pero queda bloqueado igual).

## 10. Lo que no se probó

- **Postgres.** Todo se escribió para los dos motores, con el mismo patrón de las rondas anteriores, pero solo se ejecutó contra SQLite. Lo más sensible es la migración del índice de `ranking_points`: usa `DROP INDEX IF EXISTS`, que es válido en Postgres.
- **Celulares reales.** El celular se emuló en Edge (Chromium), sin Safari de iPhone ni un Android físico. La conversión de HEIC en Safari no se pudo probar acá.
- **Datos de producción.**

## 11. Funcionalidades no implementadas

Ninguna de las pedidas quedó sin implementar. Las salvedades están en las secciones 9, 10 y 12.

## 12. Pendientes y limitaciones

1. **Probar la foto en los celulares de quienes reportaron el problema** (ver el checklist, sección 4). Si el celular es un Samsung con "Imágenes de alta eficiencia", el mensaje nuevo indica cómo desactivarlo. La opción "Sacar foto" evita el problema en todos los casos.
2. **Ítems de lista marcados antes de esta ronda**: no tienen autor y no suman a nadie en Métricas. Para que cuenten, alguien tiene que volver a marcarlos.
3. **Catálogo de supervisores vacío**: hasta que Gerencia cargue ítems y active alguna categoría, "Evaluar" muestra "Todavía no hay ítems para evaluar".
4. **Proyección** no tiene API ni datos. Cuando se definan, la protección por rol se suma en el backend.
5. Los Api helpers viejos del ranking (`Api.ranking`, `Api.rankingReportes`, …) se conservan por compatibilidad, aunque las pantallas nuevas llaman directo a la API con el tipo de ranking.

## 13. Capturas antes y después

Computadora a 1366 px y celular a 375 px. Las de "antes" son de la versión de la Ronda 22 con los mismos datos de prueba.

### Ranking

| Antes | Después |
|---|---|
| ![Ranking antes, computadora](docs/ronda23/capturas/antes/ranking-desktop.png) | ![Ranking después, computadora](docs/ronda23/capturas/despues/ranking-desktop.png) |
| ![Ranking antes, celular](docs/ronda23/capturas/antes/ranking-mobile.png) | ![Ranking después, celular](docs/ronda23/capturas/despues/ranking-mobile.png) |
| ![Evaluar antes, celular](docs/ronda23/capturas/antes/ranking-evaluar-mobile.png) | ![Evaluar después, celular](docs/ronda23/capturas/despues/ranking-evaluar-mobile.png) |
| ![Evaluar antes, computadora](docs/ronda23/capturas/antes/ranking-evaluar-desktop.png) | ![Evaluar después, computadora](docs/ronda23/capturas/despues/ranking-evaluar-desktop.png) |

Selector de complejo (menú en computadora, panel desde abajo en celular):

![Selector de complejo, computadora](docs/ronda23/capturas/despues/ranking-complejo-abierto-desktop.png)
![Selector de complejo, celular](docs/ronda23/capturas/despues/ranking-complejo-abierto-mobile.png)

Ranking de supervisores (Gerente), Ítems de supervisores y vista del propio Supervisor:

![Ranking de supervisores, computadora](docs/ronda23/capturas/despues/ranking-supervisores-desktop.png)
![Ítems de supervisores, computadora](docs/ronda23/capturas/despues/ranking-items-supervisores-desktop.png)
![Puntaje propio del supervisor, celular](docs/ronda23/capturas/despues/ranking-supervisores-propio-mobile.png)

### Reportes del ranking

| Antes (dentro de Ranking) | Después (Reportes > Ranking) |
|---|---|
| ![Reportes antes, computadora](docs/ronda23/capturas/antes/ranking-reportes-desktop.png) | ![Reportes después, computadora](docs/ronda23/capturas/despues/reportes-ranking-desktop.png) |
| ![Reportes antes, celular](docs/ronda23/capturas/antes/ranking-reportes-mobile.png) | ![Reportes después, celular](docs/ronda23/capturas/despues/reportes-ranking-mobile.png) |

Con "Mostrar anulados" (ranking de supervisores):

![Reportes con anulados, computadora](docs/ronda23/capturas/despues/reportes-ranking-anulados-desktop.png)
![Reportes con anulados, celular](docs/ronda23/capturas/despues/reportes-ranking-anulados-mobile.png)

### Objetivos

| Antes | Después |
|---|---|
| ![Objetivos antes, computadora](docs/ronda23/capturas/antes/objetivos-desktop.png) | ![Objetivos después, computadora](docs/ronda23/capturas/despues/objetivos-desktop.png) |
| ![Objetivos antes, celular](docs/ronda23/capturas/antes/objetivos-mobile.png) | ![Objetivos después, celular](docs/ronda23/capturas/despues/objetivos-mobile.png) |
| ![Detalle antes, celular](docs/ronda23/capturas/antes/objetivo-detalle-mobile.png) | ![Detalle después, celular](docs/ronda23/capturas/despues/objetivo-detalle-mobile.png) |
| ![Percap antes, computadora](docs/ronda23/capturas/antes/objetivo-percap-desktop.png) | ![Percap después, computadora](docs/ronda23/capturas/despues/objetivo-percap-desktop.png) |

Percap (historial y evolución), conversación, formulario y foto:

![Historial del Percap, celular](docs/ronda23/capturas/despues/objetivo-percap-historial-mobile.png)
![Conversación, computadora](docs/ronda23/capturas/despues/objetivo-conversacion-desktop.png)
![Conversación, celular](docs/ronda23/capturas/despues/objetivo-conversacion-mobile.png)
![Formulario de Percap, computadora](docs/ronda23/capturas/despues/objetivo-nuevo-desktop.png)
![Vista previa de la foto, celular](docs/ronda23/capturas/despues/foto-vista-previa-mobile.png)

Foto HEIC que el navegador no puede abrir:

| Antes | Después |
|---|---|
| ![Foto HEIC antes](docs/ronda23/capturas/antes/foto-heic-old.png) | ![Foto HEIC después](docs/ronda23/capturas/despues/foto-heic-new.png) |

### Métricas (antes Tendencia)

| Antes | Después |
|---|---|
| ![Tendencia antes, computadora](docs/ronda23/capturas/antes/tendencia-desktop.png) | ![Métricas después, computadora](docs/ronda23/capturas/despues/metricas-desktop.png) |
| ![Tendencia antes, celular](docs/ronda23/capturas/antes/tendencia-mobile.png) | ![Métricas después, celular](docs/ronda23/capturas/despues/metricas-mobile.png) |

### Tareas, Mantenimiento y Proyección

| Antes | Después |
|---|---|
| ![Tareas antes, celular](docs/ronda23/capturas/antes/tareas-sucursal-mobile.png) | ![Tareas después, celular](docs/ronda23/capturas/despues/tareas-sucursal-mobile.png) |

![Mantenimiento después, computadora](docs/ronda23/capturas/despues/mantenimiento-sucursal-desktop.png)
![Proyección, computadora](docs/ronda23/capturas/despues/proyeccion-desktop.png)
![Proyección, celular](docs/ronda23/capturas/despues/proyeccion-mobile.png)
