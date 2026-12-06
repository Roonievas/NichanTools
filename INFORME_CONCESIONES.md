# Informe — Módulo Concesiones (Rondas C1 a C8)

Nueva sección **Concesiones** de NichanTools. Reemplaza al sistema aparte "Diferencias Candy", que hoy corre en Render con Supabase.

Controla las diferencias de stock de candy por sucursal a partir de los Excel del sistema de boletería y calcula:
- la pérdida a costo;
- la venta perdida;
- el porcentaje de pérdida.

Planes: `docs/concesiones/PLAN.md` (C1 a C6) y `docs/concesiones/PLAN-2.md` (C7 en adelante). Checklist para después del despliegue: `CHECKLIST_PRUEBAS_CONCESIONES.md`.

Todos los cambios de base son **aditivos**: no se borró ni se modificó ninguna tabla, columna ni dato existente.

**Antes de desplegar, leé la sección 7 (pendientes).** Lo más importante:
- **El paso de la copia real** del sistema anterior se verificó aparte, en Postgres 16 (sección 5.2). En producción todavía no se hizo: al hacerlo, el informe tendría que dar los mismos números.
- El celular se **emuló** en el navegador (375 px). No se probó en un iPhone ni en un Android reales.
- **Los reportes de la C7 y las justificaciones de la C8 no se probaron en Postgres** (secciones 5.4 y 5.5).

---

## 1. Resumen por ronda

| Ronda | Contenido | Estado |
|---|---|---|
| C1 · Base y permisos | Tablas `conc_*`, `CONC_ROLES` en el backend y el frontend, menú, `GET /meta` y la página con las 6 pestañas | Hecho y probado |
| C2 · Lector `.xls` y lógica compartida | `src/xls-reader.js` (BIFF8 sin dependencias), objeto `L` en `public/js/concesiones-calculo.js` y `POST /importar` | Hecho y probado |
| C3 · API completa y papelera | Ventas, costos, recetas, ajustes, configuración, códigos de sucursal, papelera y restauración, con auditoría | Hecho y probado |
| C4 · Pantallas | Resumen, Diferencias diarias, Importar reportes, Costos, Recetas y Cómo se calcula | Hecho y probado (navegador, escritorio y celular emulado) |
| C5 · Exportaciones y paso de datos | Excel de Resumen, Diarias y planilla de costos generados en el servidor; `POST /restaurar-copia` | Hecho y probado (copia de prueba en esta ronda; copia real verificada aparte en Postgres 16, ver 5.2) |
| C6 · Verificación final | Pruebas de punta a punta, este informe, el checklist y el README | Hecho |
| C7 · Reportes nuevos (PLAN-2) | Pestaña **Reportes** con R1 Stock del día, R2 Insumos vendidos, R3 Composición de ventas y R4 Rendimiento por períodos, cada uno con descarga a Excel desde el servidor | Hecho y probado en SQLite (sección 5.4) |
| C8 · Motivos y justificaciones (PLAN-2) | Motivos de justificación, importación del conteo por supervisores, justificaciones con foto, aprobación con notificaciones y efecto en los números | Hecho y probado en SQLite (sección 5.5) |

## 2. Qué hace el módulo

### 2.1 Pantallas

Una sola página, `public/concesiones.html`, con 9 vistas según `?vista=`. Usa el mismo mecanismo que Mantenimiento. Cada rol ve solo las suyas (2.3).

| Vista | Qué tiene |
|---|---|
| Resumen | Selector propio de sucursal y período, con atajos (últimos 7 días, este mes, mes anterior, todo). Indicadores, gráficos SVG propios, tablas ordenables y descarga a Excel |
| Diferencias diarias | Matriz de días por ítem. Editor de ajuste con justificación obligatoria e historial. Descarga a Excel |
| Justificaciones (C8) | Lista con filtros, totales y total por motivo, ver la foto, aprobar o rechazar, descarga a Excel, y el panel para justificar las diferencias de un conteo. Detalle en 2.5 |
| Motivos (C8) | Alta, edición, orden y desactivación de los motivos (solo Administrador General) |
| Reportes (C7) | Cuatro sub-vistas (`?vista=reportes&r=stock\|insumos\|composicion\|rendimiento`), con selección de una o más sucursales y descarga a Excel. Detalle en 2.4 |
| Importar reportes | Arrastrar o elegir archivos, con un resultado por archivo. Ventas con período, calendario de conteos, listado de ventas (excluir o incluir) y papelera. Para el Administrador General, también el paso de datos del sistema anterior |
| Costos | Historial por ítem: agregar, corregir, anular, reactivar y eliminar. Unidad del ítem. Descarga y subida de la planilla de costos |
| Recetas | Insumos y cantidades por producto, y la marca de "revisada" |
| Cómo se calcula | Explicación del cálculo, método (sumar o variación) y tabla de códigos de sucursal |

### 2.2 Reglas que se respetan

- Un renglón de conteo con el conteo vacío significa **no contado**, no faltante.
- Cada día se valoriza con el **costo vigente a esa fecha**. Los costos anulados no se usan.
- Reimportar el conteo de un día, o las ventas del mismo período y sucursal, marca el anterior como `reemplazado`. **No se borra.**
- Los ajustes nunca modifican el reporte: cada cambio es un registro nuevo, con una justificación de al menos 10 caracteres. Volver al valor del reporte también queda registrado.
- Eliminar costos, conteos, ventas, ajustes, líneas de receta o códigos de sucursal manda la fila completa a `conc_papelera`, en una transacción. Restaurar la reinserta con el mismo id.
  - Si restaurar dejaría datos inconsistentes, se rechaza (409). Por ejemplo, dos conteos vigentes del mismo día.
- Los Excel se leen y se generan **en el servidor**, sin librerías de npm ni CDN:
  - `.xls`: con el lector propio;
  - `.xlsx`: con `src/xlsx-reader.js` y `src/xlsx-writer.js`.
- Si falta un dato, no se inventa. Un código nuevo que llega en un conteo entra al catálogo **sin precio**, y un costo con fecha inválida del sistema anterior queda **anulado**.

### 2.3 Permisos

| Rol | Acceso |
|---|---|
| Administrador General | Todo, incluidos "Pasar datos desde una copia (.json)" (`CONC_COPIA_ROLES`), Motivos (`CONC_MOTIVOS_ROLES`) y aprobar justificaciones de cualquier sucursal |
| Directora de Operaciones | Todo, menos el paso de datos y Motivos. Ve las justificaciones, pero no las aprueba |
| Gerente de Operaciones (C8) | Solo **Justificaciones** de sus sucursales: las ve (con montos) y las aprueba o rechaza |
| Supervisor (C8) | Solo **Importar** (el conteo diario de sus sucursales) y **Justificaciones** de sus sucursales: carga, ve sin montos y retira las suyas pendientes |
| Cualquier otro rol | No ve el menú. Si entra por URL, la página lo devuelve a su inicio. La API responde 403 |

- Quien decide es el backend: `requireRole(CONC_ROLES)` en cada ruta.
- `CONC_ROLES` vale lo mismo que `ADMIN_ROLES`, pero tiene nombre propio en `src/roles.js` y en su espejo `public/js/roles.js`. Así, más adelante se le pueden sumar roles sin tocar el resto.
- C8: listas nuevas en los dos archivos (`CONC_MOTIVOS_ROLES`, `CONC_CONTEO_ROLES`, `CONC_JUSTIFICAR_ROLES`, `CONC_APRUEBA_ROLES`, `CONC_JUST_VIEW_ROLES`, `CONC_SCOPED_ROLES` y `CONC_ACCESS_ROLES`). Para el Supervisor y el Gerente de Operaciones, el backend filtra por `user_sucursales` en cada ruta.

### 2.4 Reportes (Ronda C7)

Van en una sola pestaña, **Reportes**, con cuatro sub-vistas. Cuatro pestañas más dejarían diez en la tira, demasiadas para el celular.

El cálculo está en `public/js/concesiones-reportes.js`. Lo usan la pantalla y la descarga a Excel del servidor, así los dos dan los mismos números. Se arma **alrededor** del objeto `L`, que no cambió:
- montos de diferencias, venta perdida, prorrateo de ventas por días y precio de venta salen de `L.compute`;
- se corre una vez por sucursal y se suma. Así, en el modo "variación", cada sucursal se compara con su propio conteo anterior.

| Reporte | Qué muestra |
|---|---|
| R1 · Stock del día | Una fecha y una o más sucursales. Filas = ítems de los conteos de ese día; columnas = sucursales; última columna = total. Dato a elegir: **Conteo** (por defecto), **Stock del sistema** o **Diferencia** (la vigente: si hay un ajuste manual, ese valor, marcado "aj."). Filtro por tipo y búsqueda |
| R2 · Insumos vendidos | Unidades vendidas de cada producto × cantidad de cada insumo de su receta. Los combos y los productos con receta propia se expanden; un ciclo se corta con aviso. Por insumo: unidades, unidad, costo vigente al final del período, $ a costo y qué productos lo consumieron |
| R3 · Composición de ventas | Por grupo del catálogo y por producto: unidades, $ vendido y % del total. Venta perdida del Resumen por grupo, y como % de lo vendido |
| R4 · Rendimiento por períodos | Período A contra B. Por ítem, diferencia neta en unidades y valorizada (vendibles a precio de venta, insumos a costo vigente de cada fecha). Variación en $ y %. Totales de vendibles, de insumos y general |

**Reglas de cada reporte:**
- **R1, celdas:**
  - **Conteo y Diferencia:** "s/c" = el ítem está en el conteo pero no se contó; no suma en el total y la fila se marca "con s/c".
  - **Stock del sistema:** se muestra el stock de **todos** los ítems del conteo, contados o no, y todos suman en el total. Ahí no hay "s/c".
  - "—" = el ítem no figura en el conteo de esa sucursal. "Sin conteo" = esa sucursal no tiene conteo ese día (también se avisa arriba).
- **R2, lo que no se estima:**
  - Si a una receta le falta una cantidad o tiene un ciclo, ese producto no suma nada.
  - Si falta el costo de un insumo, sus unidades se suman pero su $ no. El total queda marcado como parcial.
  - Todos esos productos se listan en **Recetas incompletas**.
- **R2, vendidos sin receta, en dos apartados:**
  - **Se venden tal cual:** productos que aparecen como ítem en algún conteo y no son insumos. Se cuentan directo en el stock y no necesitan receta.
  - **Sin receta:** el resto. Falta cargar la receta, o el producto no se cuenta.
- **R3, reparto de la venta perdida:**
  - La de un producto de reventa va a su propio grupo.
  - La de un insumo se reparte entre los grupos de los productos que lo usan, con los pesos del factor de `L.compute`: ventas × precio, o precio de lista si el factor salió de la lista.
  - Lo que `L.compute` no pudo valorizar (sin precio, sin costo o receta incompleta) se lista como "sin valorizar".
- **R4, atajos:** "mes actual vs. anterior" y "mismo mes del año anterior", sobre el mes calendario de hoy. Al abrir la vista por primera vez se proponen el mes del último conteo cargado y el anterior.

### 2.5 Motivos, justificaciones y aprobación (Ronda C8)

**Motivos** (pantalla **Motivos**, solo Administrador General):
- Tabla `conc_motivos` con nombre, efecto, activo y orden. Se **desactivan**, nunca se borran.
- **Descuenta:** la cantidad justificada y aprobada deja de contar como diferencia.
- **Clasifica:** la diferencia sigue contando como pérdida, pero queda explicada por ese motivo.
- Carga inicial, una sola vez (`conc_motivos_seed_v1`): Pedido de gerencia, Pases cero, Entrega de combo, Evento, Desperdicio y Error de tickeo. Solo "Error de tickeo" descuenta.
- **Cada justificación guarda el efecto que tenía su motivo al aprobarse** (`efecto_aprobado`), y los cálculos usan ese valor. Cambiar el efecto de un motivo vale solo para las que se aprueben después; las ya aprobadas siguen contando igual. Lo avisa la pantalla Motivos.

**Supervisor, solo en sus sucursales** (`user_sucursales`). Ve únicamente **Importar** y **Justificaciones**:
- Importa **solo el conteo diario** de sus sucursales. Un conteo de otra sucursal, el catálogo, las ventas o los costos dan 403.
- Después de importar, la pantalla lista los ítems contados con diferencia distinta de 0. Se puede justificar ahí mismo o más tarde desde Justificaciones (eligiendo sucursal y día).
- Cada justificación lleva:
  - **motivo** (solo los activos);
  - **cantidad**: por defecto toda la diferencia; puede ser parcial. Entre todas las no rechazadas de un ítem y día no pueden pasar la diferencia;
  - **comentario** opcional;
  - **foto de prueba obligatoria**, comprimida en el navegador con el mismo método que Mantenimiento, validada por contenido y tamaño en el servidor y guardada igual que esas fotos.
- No ve Resumen, costos, recetas, reportes ni montos en $ (en Justificaciones ve solo unidades).
- Puede retirar una justificación suya mientras esté pendiente: va a la papelera, completa con la foto, y se puede restaurar. Una resuelta no se borra.

**Aprobación:**
- Aprueban o rechazan el **Gerente de Operaciones con esa sucursal asignada** y el **Administrador General**. La Directora ve todo pero no aprueba. Un Gerente de otra sucursal no la ve y recibe 403.
- **Nadie resuelve una justificación cargada por sí mismo:** 403 con el mensaje "No podés aprobar ni rechazar una justificación que cargaste vos". En la lista, la propia no muestra Aprobar ni Rechazar.
- Rechazar exige escribir el motivo.
- **Notificaciones** (categoría nueva "Concesiones" en la bandeja):
  - al cargar una justificación, a los Gerentes de Operaciones de esa sucursal y a los Administradores Generales (no a quien la cargó);
  - al resolverla, a quien la cargó, con el motivo si se rechazó.
  - Como los avisos de vencimientos, no entran en la limpieza automática de 30 días.

**Efecto en los números** (solo cuentan las **aprobadas**):
- **Descuenta:** se resta de la diferencia del día **al leer los datos**, antes de pasarlos a `L.compute`. No se tocan el conteo ni los ajustes guardados, y no se guarda ningún ajuste.
  - En los Excel aparece como un ajuste calculado con el texto "Justificación aprobada que descuenta…".
  - En las observaciones del Resumen se informa como "día(s) con justificación que descuenta", no como ajuste manual.
  - Solo cuenta en el mismo sentido que la diferencia vigente y nunca más que esa diferencia: si el conteo se reimporta y la diferencia cambia, el descuento se recorta.
- **Clasifica:** la diferencia queda igual.
- **Resumen:** bloque nuevo **Diferencias justificadas por motivo**, con unidades, $ a costo y $ a precio de venta por motivo, y la fila **Sin justificar**. También se muestran las pendientes, que todavía no cuentan. El Excel del Resumen suma la hoja "Justificadas por motivo" solo cuando hay justificaciones en el período.
- **Diferencias diarias:** la celda conserva la diferencia del reporte o del ajuste, con una marca (verde aprobada, naranja pendiente). El editor muestra las justificaciones. Los totales ya descuentan.
- Los reportes R3 y R4 usan los números con descuento. R1 (Stock del día, dato Diferencia) muestra la diferencia del reporte o del ajuste, sin descuentos.

**Pantalla Justificaciones:**
- Filtros: sucursal, período, motivo, estado, ítem y quién la cargó.
- Totales en unidades y en $ a costo (costo vigente a la fecha de cada conteo), y total por motivo. Los montos los ven todos menos el Supervisor.
- Ver la foto; aprobar o rechazar desde la lista; descarga a Excel con los mismos filtros.

## 3. Archivos

### 3.1 Creados

| Archivo | Ronda | Para qué |
|---|---|---|
| `src/schema_concesiones.js` | C1 | Tablas `conc_*`, índices (incluido el índice único parcial de conteos vigentes) y carga única de los códigos 001–005 |
| `src/routes/concesiones.js` | C1–C5 | Toda la API `/api/concesiones/...` |
| `public/concesiones.html` | C1, C4 | Página del módulo |
| `src/xls-reader.js` | C2 | Lector de `.xls` (BIFF8 y contenedor Compound File), sin dependencias |
| `src/concesiones-lectura.js` | C2 | Reconoce `.xls` o `.xlsx` por el contenido y devuelve la matriz de filas que esperan los lectores de `L` |
| `public/js/concesiones-calculo.js` | C2 | Objeto `L` del sistema anterior: lectores y cálculos, sin cambios de lógica. Lo usan el navegador y el servidor |
| `public/js/concesiones.js` | C4, C5 | Pantallas |
| `src/concesiones-export.js` | C5 | Armado de las hojas de Excel (mismo contenido que las descargas del sistema anterior) |
| `src/concesiones-copia.js` | C5 | Paso de datos desde la copia `.json` del sistema anterior |
| `docs/concesiones/PLAN.md`, `origen/`, `muestras/` | C1 | Plan, sistema anterior de referencia y reportes de muestra |
| `docs/concesiones/capturas-c4/`, `capturas-c5/` | C4, C5 | Capturas de las pantallas |
| `CHECKLIST_PRUEBAS_CONCESIONES.md` | C6 | Checklist para después del despliegue |
| `INFORME_CONCESIONES.md` | C6 | Este informe |
| `tests/concesiones/` | C6, C7 | Scripts de la verificación (`run-all.sh`, `setup-db.js`, `v_api.js`, `v_browser.py`, `guard.js`; en C7 se sumaron `v_reportes.js` y `v_reportes_browser.py`), con un README de cómo correrlos sobre una base de prueba |
| `public/js/concesiones-reportes.js` | C7, C8 | Cálculo de los reportes R1 a R4, compartido entre la pantalla y el servidor. En C8, también el descuento de las justificaciones aprobadas antes de `L.compute` y el bloque "justificadas por motivo" |
| `tests/concesiones/v_justificaciones.js`, `v_justificaciones_browser.py` | C8 | Pruebas de la C8 |
| `docs/concesiones/capturas-c7/`, `capturas-c8/` | C7, C8 | Capturas de Reportes y de Justificaciones, con datos de prueba |

### 3.2 Modificados

| Archivo | Ronda | Cambio |
|---|---|---|
| `src/schema.js` | C1 | Llama a `schema_concesiones` después de `schema_ronda23` |
| `src/server.js` | C1 | Registra las rutas de Concesiones |
| `src/roles.js` | C1, C5 | `CONC_ROLES` y `CONC_COPIA_ROLES` |
| `public/js/roles.js` | C1, C5 | Espejo de los dos anteriores |
| `public/js/api.js` | C1 | Grupo **Concesiones** en el menú, con un ícono nuevo (`candy`) |
| `src/xlsx-reader.js` | C2 | Nueva `readWorkbookBuffer` (leer desde memoria). `readWorkbook` sigue igual y ahora usa esa función |
| `public/css/style.css` | C4 | Estilos `cc-*` del módulo |
| `src/routes/backup.js` | C5 | El respaldo general incluye las 9 tablas `conc_*` |
| `README.md` | C6, C7 | Sección del módulo |
| `public/js/concesiones.js` | C7 | Pestaña Reportes con sus 4 sub-vistas |
| `public/concesiones.html` | C7 | Carga `concesiones-reportes.js` |
| `public/js/api.js` | C7 | Entrada **Reportes** en el menú de Concesiones |
| `public/css/style.css` | C7 | Estilos de las sub-vistas, de las dos fechas de R4 y de la fila de totales |
| `src/routes/concesiones.js` | C7 | `GET /api/concesiones/export/reporte` (con `CONC_ROLES`, validación de sucursales, fechas y períodos, y auditoría) |
| `src/concesiones-export.js` | C7 | Hojas de Excel de los 4 reportes |
| `src/schema_concesiones.js` | C8 | Tablas `conc_motivos` y `conc_justificaciones`, columna `efecto_aprobado`, carga inicial de motivos y relleno único del efecto guardado |
| `src/roles.js`, `public/js/roles.js` | C8 | Listas de roles nuevas (2.3) |
| `src/routes/concesiones.js` | C8 | Importar para el Supervisor; rutas de motivos, justificaciones, resolución, retiro, foto y Excel; justificaciones en `GET /datos`; las retiradas van a la papelera |
| `src/concesiones-export.js` | C8 | El Resumen y Diferencias diarias usan los números con descuento; hoja "Justificadas por motivo" |
| `public/js/concesiones.js` | C8 | Vistas Justificaciones y Motivos, importación del Supervisor, formulario con foto, bloque del Resumen y marcas en Diferencias diarias; cada rol ve solo sus vistas |
| `public/js/api.js` | C8 | Menú: Justificaciones y Motivos; Importar también para el Supervisor |
| `public/css/style.css` | C8 | Marcas de justificación |
| `src/routes/notifications.js`, `public/notificaciones.html` | C8 | Categoría "Concesiones" visible en la bandeja y fuera de la limpieza de 30 días |
| `src/routes/backup.js` | C8 | El respaldo incluye `conc_motivos` y `conc_justificaciones` (con las fotos) |
| `src/user-history.js` | C8 | Las columnas nuevas que apuntan a usuarios cuentan como historial al eliminar usuarios (correcciones de diciembre) |

## 4. Base de datos

Once tablas nuevas, todas con prefijo `conc_` (las dos últimas, de la C8):

- `conc_sucursal_codigos`
- `conc_productos`
- `conc_costos`
- `conc_recetas`
- `conc_conteos`
- `conc_ventas`
- `conc_ajustes`
- `conc_config`
- `conc_papelera`
- `conc_motivos`
- `conc_justificaciones` (con `efecto_aprobado`, agregado con `addColumnIfMissing`)

El detalle de cada una está en el punto 4 del plan.

- Las migraciones usan `CREATE TABLE IF NOT EXISTS` y `CREATE INDEX IF NOT EXISTS` y corren en cada arranque.
- La carga inicial de los códigos de sucursal se marca en `schema_migrations` como `conc_sucursal_codigos_seed_v1`. Se marca recién cuando los 5 códigos quedaron cargados, porque en una base nueva las sucursales se crean después del esquema.
  - Nunca pisa un código editado a mano.
  - Si no existe una sucursal con ese nombre, no la inventa.
- El modo de cálculo se inserta como "sumar" solo si no existe la clave.
- C8: la carga inicial de motivos corre una sola vez (`conc_motivos_seed_v1`). El relleno de `efecto_aprobado` en las justificaciones ya aprobadas también corre una sola vez (`conc_just_efecto_aprobado_v1`), con el efecto que tenga su motivo al migrar, que es el que se les venía aplicando.
- Importes en `REAL` (SQLite) o `DOUBLE PRECISION` (Postgres). El `REAL` de Postgres es de 4 bytes y redondearía los precios.

## 5. Pruebas

### 5.1 Ronda C6: probado en esta ronda (05/12/2026)

Se corrieron contra una **base SQLite de prueba nueva**, con un servidor local. Nunca se usó la base real ni Postgres.

Los scripts están en `tests/concesiones/` y se corren con `./run-all.sh` (ver su README). Se volvieron a correr desde esa carpeta: **127 PASA, 0 FALLA**. Son las 96 pruebas de la API, las 30 del navegador y el segundo arranque sobre la base con datos.

**Arranque y migraciones**

| Prueba | Resultado |
|---|---|
| `schema.init()` dos veces seguidas sobre una base vacía | Sin errores |
| Primer arranque del servidor después de crear las sucursales | Carga los 5 códigos (antes del arranque había 1: solo existía Ruta 20) y marca `conc_sucursal_codigos_seed_v1` |
| Segundo arranque sobre la base ya con datos de prueba | Sin errores; los 5 códigos siguen igual |

**API: 96 pruebas, 96 PASA, 0 FALLA**

| Grupo | Qué se comprobó |
|---|---|
| Lectores (11) | **Conteo `.xls`:** las filas `Cine: \| 001 - ALTO VERDE`, `Persona responsable: \| malano` y `Fecha: \| 29/10/2026` (etiqueta y valor en celdas separadas, fecha como texto); el encabezado `Código \| Descripción \| Conteo \| Stock \| Diferencia` con acentos; 43 renglones, de los cuales 12 tienen el conteo vacío; fecha 2026-10-29. **Catálogo `.xls`:** los 13 encabezados con acentos ("Código", "Línea") y 95 productos. **Ventas `.xlsx`:** devuelve los importes como texto con formato `3.500,00`. `L.detect` reconoce los tres reportes |
| Permisos (11) | Admin General y Directora: 200. Al arrancar quedan cargados los códigos 001–005 y el modo "sumar". Gerente de Operaciones, Gerente de Mantenimiento, Supervisor, Staff de Operaciones y Staff de Mantenimiento: 403 en las 9 rutas probadas de cada uno (lectura, importar, papelera, eliminar, exportar, copia y configuración). Sin sesión: 401. Directora en `restaurar-copia`: 403 |
| Importar (8) | Conteo, reemplazo del mismo día, catálogo, ventas (devuelve renglones y no guarda nada), archivo que no es Excel (400) y un único conteo vigente |
| Ventas (5) | Guardar, reemplazo del mismo período, desde > hasta (400), excluir e incluir |
| Costos (9) | Agregar, no duplicar el mismo costo, anular el anterior con la misma fecha, fecha anterior a 2020 (400), costo negativo (400), corregir guardando el original, anular, reactivar y unidad |
| Recetas (3) | Guardar, quitar una línea (va a la papelera) y producto como insumo de sí mismo (400) |
| Ajustes (7) | Justificación corta con espacios (400), volver al reporte sin un ajuste previo (400), ajuste, volver al reporte, historial en `GET /datos`, último conteo anterior al período (`anterior: true`) y período invertido (400) |
| Configuración y códigos (7) | Modo variación, modo inválido (400), quitar un código (papelera), asignar un segundo código a una sucursal (400), reasignar, restaurar y los 5 códigos de nuevo |
| Papelera (13) | Eliminar un conteo (deja de aparecer), restauración bloqueada (409) con otro conteo vigente del mismo día, restaurar con el mismo id, restaurar dos veces (409), eliminar y restaurar costos, ventas y ajustes, restaurar una línea de receta (la receta vuelve a tener sus 2 insumos) y eliminar algo que no existe (404) |
| Exportaciones (6) | **Resumen:** `.xlsx` con las hojas Resumen, Detalle por ítem, Diferencias diarias, Evolución diaria, Costos y Recetas. **Diarias:** Matriz diaria, Detalle diario y Ajustes manuales. Diarias sin sucursal: 400. **Planilla de costos:** se descarga, y al volver a subirla se reconoce como "costos" |
| Paso de datos (6) | Con una copia **armada para la prueba**: pasa conteo, ventas, receta, 2 ajustes y 2 costos, e informa el conteo de una sucursal sin código. El costo con año 0202 queda anulado, desde 2020-01-01, con la fecha original en el motivo, y no se puede reactivar sin corregirla. La justificación corta recibe el prefijo "(sistema anterior) " y se conserva la fecha original del ajuste. Pasar la misma copia dos veces no duplica nada. Un formato inválido da 400 y no pasa nada |
| Auditoría (10) | Hay registros en `audit_log` de importar conteo, catálogo y costos; guardar ventas; agregar costo; ajuste; eliminar; restaurar; paso de la copia y exportación |

**Navegador (Playwright, Chromium): 30 pruebas, 30 PASA, 0 FALLA**

| Prueba | Resultado |
|---|---|
| Admin General a 1366 px y a 375 px: Concesiones en el menú | Sí |
| Las 6 vistas cargan contenido, a 1366 px y a 375 px | Sí |
| Desplazamiento horizontal de la página | No hay en ninguna vista, en ningún ancho |
| Errores de consola después de ingresar | Ninguno |
| Supervisor: Concesiones en el menú | No aparece |
| Supervisor entrando a `/concesiones.html` por URL | Lo redirige a `/board.html` sin mostrar datos |

**Cálculo (revisión visual de la pantalla)**

Datos que pasó la copia de prueba para Ruta 20, el 01/11/2026:
- diferencia de −1 en un ítem;
- dos costos: 500 vigente, y 400 anulado por fecha inválida;
- precio de lista 1500.

El Resumen mostró:
- pérdida en insumos: −$ 500 (usa el costo vigente e ignora el anulado);
- venta perdida: −$ 1.500;
- ganancia no obtenida: −$ 1.000.

Es una sola comprobación puntual, no una validación del cálculo completo.

### 5.2 Verificado aparte, fuera de esta ronda

- **Compatibilidad con Postgres:** la importación, la papelera con transacciones y los permisos se verificaron aparte, no en las pruebas de esta ronda. Todo lo de la sección 5.1 corrió sobre SQLite.
- **Copia real del sistema anterior (05/12/2026), en Postgres 16:**
  - **Primera pasada:** la copia pasó completa:

    | Tipo | Registros |
    |---|---|
    | Conteos | 91 |
    | Ventas | 3 |
    | Costos | 182 |
    | Recetas | 24 |
    | Productos | 96 |
    | Ajustes | 1 |

  - **Segunda pasada** con la misma copia: no agregó nada.
  - **Excel de Resumen:** los 8 indicadores coincidieron con los del sistema anterior en 16 combinaciones de sucursal y período (128 de 128).
- **Lector `.xls` contra LibreOffice:** el resultado del lector con los dos `.xls` de muestra se comparó aparte con lo que muestra LibreOffice. En esta ronda se comprobaron los valores esperados que lista el punto 5 del plan, que vienen de esa verificación.

### 5.3 Rondas anteriores

En C4 y C5 se probaron las pantallas en el navegador, en escritorio y celular emulado, con los datos de las muestras. Las capturas están en `docs/concesiones/capturas-c4/` y `capturas-c5/`.

### 5.4 Ronda C7: reportes (06/12/2026)

Mismo criterio que 5.1: **base SQLite de prueba nueva**, nunca la real. **No se probó en Postgres.** Los reportes no agregan consultas nuevas a la base: leen los datos con la misma función que el Resumen.

Con la C7, `tests/concesiones/run-all.sh` da **214 PASA, 0 FALLA**:

| Conjunto | Pruebas |
|---|---|
| API (C6) | 96 |
| Reportes (C7) | 53 |
| Navegador (C6) | 30 |
| Reportes en el navegador (C7) | 34 |
| Segundo arranque sobre la base con datos | 1 |

**Datos de prueba.** Se cargaron con "Pasar datos desde una copia" en dos sucursales que el resto de las pruebas no usa (003 Salsipuedes y 004 Alta Gracia), en agosto y septiembre de 2026:
- conteos de varios días;
- ventas de un mes completo y de medio mes;
- un costo que cambia a mitad de septiembre;
- recetas con un combo que incluye un producto con receta, un ciclo, una cantidad faltante y un insumo sin costo;
- un ajuste manual.

Cada reporte se descargó en Excel y se comparó con cuentas hechas **a mano** (están en los comentarios de `tests/concesiones/v_reportes.js`) y con el **Excel del Resumen**:

| Reporte | Caso comparado a mano y contra el Resumen o Diferencias diarias |
|---|---|
| R1 | Salsipuedes, 02/09, dato Diferencia: la gaseosa da −4 (ajuste; el reporte decía 0), igual que la matriz de Diferencias diarias. Maíz −1 y −2, total −3. En modo Stock, la sal sin contar muestra su stock (3) y suma; en modo Conteo y Diferencia queda "s/c" |
| R2 | Salsipuedes, septiembre: maíz 8,4 kg × $ 1.100 (costo vigente al 30/09) = $ 9.240; total $ 30.640, marcado parcial. El consumo coincide con el "Consumo/venta teórica" del Resumen salvo la parte del combo, que el Resumen no expande (aceite 1,95 − 0,25 = 1,7). El prorrateo de medio mes da la mitad; dos sucursales suman. El agua (figura en los conteos) va a "Se venden tal cual" y el chocolate (no figura) a "Sin receta" |
| R3 | Salsipuedes, septiembre: total vendido $ 196.500; POCHOCLO $ 94.500. Venta perdida: POCHOCLO $ 22.388,06, SNACKS $ 4.975,12, BEBIDAS $ 3.600 (7,5 % de lo vendido). El total de venta perdida y el de ventas son iguales a los del Resumen |
| R4 | Salsipuedes, agosto contra septiembre: insumos −$ 5.100 → −$ 9.900 (iguales a los Resúmenes de cada mes); vendibles $ 0 → −$ 3.600 (el agua, a precio de venta) |

También se probaron:
- **Permisos y validaciones:** el Supervisor recibe 403. Sin sucursales, con una fecha inexistente, con un período invertido, con un reporte desconocido o con una sucursal inexistente: 400.
- **Muestras reales:** R1 del conteo de Alto Verde del 29/10 da 43 ítems; en modo Conteo, 12 "s/c"; en modo Stock, los 43 con su stock. R3 de Alto Verde en octubre coincide con el Resumen. R2 y R4 se descargan.
- **Navegador (1366 px y 375 px):** las 4 sub-vistas sin desplazamiento horizontal ni errores de consola. Cambiar el dato de R1 (incluido el modo Stock), quitar una sucursal, los dos apartados de R2, los atajos de R4 y la descarga.

Los otros dos conjuntos del repositorio siguen pasando: Mantenimiento y Matafuegos 112 de 112, Correcciones 78 de 78.

### 5.5 Ronda C8: motivos y justificaciones (06/12/2026)

Mismo criterio: **base SQLite de prueba nueva**, nunca la real. **No se probó en Postgres** (Docker no tenía el motor corriendo).

Con la C8, `tests/concesiones/run-all.sh` da **332 PASA, 0 FALLA**: a lo de 5.4 se suman 81 pruebas por API (`v_justificaciones.js`) y 37 en el navegador (`v_justificaciones_browser.py`). Tres pruebas anteriores se actualizaron porque la C8 cambia el comportamiento a propósito: el Supervisor ahora importa su conteo y ve Concesiones con Importar y Justificaciones.

Usuarios de prueba acotados a **una** sucursal: un Supervisor de Salsipuedes, uno de Alto Verde, un Gerente de Operaciones de Salsipuedes y uno de Alta Gracia.

| Grupo | Qué se comprobó |
|---|---|
| Motivos | Carga inicial (6, solo Error de tickeo descuenta); agregar, nombre repetido (400), desactivar (sigue en la tabla); la Directora y el Supervisor no administran (403); el Supervisor ve solo los activos |
| Supervisor | 403 en Resumen, datos, cargas, costos, reportes y papelera. Importa su conteo (43 ítems) y recibe 403 con el de otra sucursal, el catálogo o las ventas. Después de importar ve los ítems con diferencia; el conteo de otra sucursal, 403 |
| Justificar | Sin foto, foto inválida, cantidad mayor que la diferencia, motivo desactivado, ítem sin diferencia: 400; otra sucursal: 403. El mismo token no duplica. Lo que queda sin justificar se descuenta |
| Notificaciones | Le llega al Gerente de la sucursal y al Admin (y la ven en su bandeja); no al Gerente de otra sucursal ni a quien la cargó. Al resolver, le llega a quien la cargó (con el motivo del rechazo) |
| Ver y resolver | El Supervisor ve solo su sucursal, sin montos. El Gerente de otra sucursal no ve nada y recibe 403 al filtrar, aprobar o ver la foto. La Directora ve todo con montos y no aprueba (403); el Supervisor tampoco. Rechazar sin motivo: 400. Resolver dos veces: 409. **Nadie resuelve la propia:** el Admin no aprueba ni rechaza una justificación que cargó él (403 con mensaje), la lista no se la ofrece y otra persona con permiso sí la resuelve |
| Retirar | Otro usuario: 403; una aprobada: 409; quien la cargó la retira y queda en la papelera con la foto; se restaura como pendiente |
| Efecto en los números | Cuentas a mano (Salsipuedes, septiembre), contra el Excel del Resumen: faltantes a costo −$ 9.900 con pendientes; al aprobar "Error de tickeo" (1 u de maíz × $ 1.000) pasa a −$ 8.900; "Desperdicio" (clasifica) no cambia nada. Bloque por motivo: Error de tickeo −1 u −$ 1.000; Desperdicio −1 u −$ 2.000; sin justificar −12 u −$ 6.900. Diferencias diarias: la celda conserva −1 y el total descuenta; no se guardó ningún ajuste |
| Efecto guardado | Al aprobar se guarda el efecto (y no en la rechazada). Si "Desperdicio" pasa a descontar, la ya aprobada sigue clasificando (−$ 8.900 sin cambios); otra de Desperdicio aprobada después del cambio descuenta (−$ 8.900 → −$ 7.500); si el motivo vuelve a clasificar, las dos conservan su efecto. El Excel muestra el efecto guardado de cada una |
| Excel y auditoría | El Excel del Supervisor sin montos y el del Admin con montos y total por motivo. Auditoría de cargar, aprobar, rechazar, retirar y motivos |
| Navegador | El Supervisor (1366 y 375 px) justifica con una foto real: sin foto no deja guardar, se ve la vista previa, queda pendiente, sin desplazamiento horizontal. El Gerente ve la foto, aprueba y rechaza (pide el motivo). El Admin ve el bloque del Resumen (un motivo sin precio de venta muestra "—", no $ 0), las marcas de Diferencias diarias con el editor y Motivos. La Directora ve con montos y sin Aprobar. Sin errores de consola |

**Migraciones:**
- Sobre una base creada con el código anterior a la C8 y con datos: crea las dos tablas, carga los 6 motivos una vez y conserva los datos; el segundo arranque no repite nada.
- Relleno de `efecto_aprobado`, simulando justificaciones aprobadas antes del ajuste: completa solo las aprobadas, no toca pendientes ni rechazadas, y el segundo arranque no hace nada.

Los otros dos conjuntos siguen pasando: Correcciones 78 de 78 (incluye que las columnas nuevas estén en la lista de historial de usuarios) y Mantenimiento y Matafuegos 112 de 112.

## 6. Implementado sin probar / no implementado

**Implementado, sin probar en esta ronda:**
- El respaldo general (`/api/backup`) incluye las tablas `conc_*`. El cambio está en el código, pero en esta ronda no se descargó un respaldo para comprobarlo. Está en el checklist.
- Mensaje de un `.xls` protegido con contraseña: el lector lo detecta y avisa, pero no había un archivo así para probarlo.
- Contenido celda por celda de los Excel descargados frente a los del sistema anterior. En esta ronda se comprobaron las hojas. Aparte se compararon los 8 indicadores del Resumen (5.2). El resto de las hojas del Resumen y el Excel de Diferencias diarias no se compararon valor por valor.

- **C7 y C8 en Postgres:** no se probaron contra Postgres. En la C8 conviene revisar sobre todo aprobar y retirar dentro de una transacción, los avisos y las migraciones (`addColumnIfMissing` y los dos rellenos únicos).
- **Fotos de iPhone (HEIC):** el formulario usa la misma compresión que Mantenimiento, que ya avisa si el navegador no puede abrir la foto; no se probó con un iPhone real.

**No implementado (fuera del alcance acordado):**
- Acceso de gerentes en solo lectura a sus sucursales. Quedó preparado: `CONC_ROLES` tiene nombre propio y las tablas guardan `sucursal_id`, para filtrar con `user_sucursales`.
- Pantallas "Usuarios" y "Mi cuenta" del sistema anterior: se usan el login y los usuarios de NichanTools.

## 7. Limitaciones y pendientes

1. **Pasar la copia real en producción** y revisar el informe de la importación. En la verificación aparte en Postgres 16 dio 91 conteos, 3 ventas, 182 costos, 24 recetas, 96 productos y 1 ajuste; si los datos del sistema anterior cambiaron después del 05/12/2026, hay que descargar una copia nueva.
2. **Probar en celulares reales** (Android y iPhone), sobre todo arrastrar o elegir archivos y descargar Excel.
3. **Tamaño de los archivos.** El servidor acepta pedidos de hasta 20 MB y el archivo viaja en base64 (ocupa un tercio más), así que el máximo por archivo es de unos 15 MB. Los reportes de muestra pesan menos de 30 KB.
4. **Formato `.xls`.** El lector solo acepta Excel 97-2003 (BIFF8) y lee la primera hoja. Si el sistema de boletería cambia el formato de exportación, hay que volver a probarlo.
5. **Render gratuito.** El servidor se duerme por inactividad: la primera importación del día puede tardar mientras arranca.
6. **Sistema anterior.** No se tocó nada del sistema "Diferencias Candy" ni de su base en Supabase. Apagarlo es una decisión aparte, después de pasar los datos y validar.
7. **Los archivos de muestra** (`docs/concesiones/muestras/`) son reportes reales. Están en el repositorio para las pruebas y no se cargaron en la base real.
8. **Reportes (C7), para que Rocío confirme:**
   - R2: si a una receta le falta una cantidad, el producto no suma nada; si falta un costo, suman las unidades y no el $.
   - R2: "Se venden tal cual" se decide por si el producto figura en **algún** conteo cargado, de cualquier sucursal y fecha.
   - R3: un producto de reventa que forma parte de un combo (por ejemplo, la gaseosa del combo) el Resumen lo trata como insumo. Si al combo le falta el costo de alguno de sus productos, su venta perdida no se valoriza y aparece como "sin valorizar". Es el cálculo de siempre de `L.compute`, que no se tocó.
   - R4 acepta una o más sucursales (el plan dice "sucursal"), para usar el mismo selector en los cuatro reportes.
9. **Justificaciones (C8), para que Rocío confirme:**
   - El Administrador General y la Directora también pueden cargar justificaciones (el plan solo menciona al Supervisor). Ninguno puede resolver las propias.
   - El Gerente de Operaciones ve los montos en $ en Justificaciones; el Supervisor, solo unidades.
   - El relleno de `efecto_aprobado` toma, para las justificaciones aprobadas antes de este ajuste, el efecto que tenga su motivo al migrar. Como la C8 todavía no se subió al repositorio, en producción no debería haber ninguna.
   - R1 (Stock del día, dato Diferencia) no aplica los descuentos; el Resumen, Diferencias diarias (totales), R3 y R4 sí.
