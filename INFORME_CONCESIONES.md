# Informe — Módulo Concesiones (Rondas C1 a C6)

Nueva sección **Concesiones** de NichanTools. Reemplaza al sistema aparte "Diferencias Candy", que hoy corre en Render con Supabase.

Controla las diferencias de stock de candy por sucursal a partir de los Excel del sistema de boletería y calcula:
- la pérdida a costo;
- la venta perdida;
- el porcentaje de pérdida.

Plan completo: `docs/concesiones/PLAN.md`. Checklist para después del despliegue: `CHECKLIST_PRUEBAS_CONCESIONES.md`.

Todos los cambios de base son **aditivos**: no se borró ni se modificó ninguna tabla, columna ni dato existente.

**Antes de desplegar, leé la sección 7 (pendientes).** Lo más importante:
- **El paso de la copia real** del sistema anterior se verificó aparte, en Postgres 16 (sección 5.2). En producción todavía no se hizo: al hacerlo, el informe tendría que dar los mismos números.
- El celular se **emuló** en el navegador (375 px). No se probó en un iPhone ni en un Android reales.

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

## 2. Qué hace el módulo

### 2.1 Pantallas

Una sola página, `public/concesiones.html`, con 6 vistas según `?vista=`. Usa el mismo mecanismo que Mantenimiento.

| Vista | Qué tiene |
|---|---|
| Resumen | Selector propio de sucursal y período, con atajos (últimos 7 días, este mes, mes anterior, todo). Indicadores, gráficos SVG propios, tablas ordenables y descarga a Excel |
| Diferencias diarias | Matriz de días por ítem. Editor de ajuste con justificación obligatoria e historial. Descarga a Excel |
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
| Administrador General | Todo, incluido "Pasar datos desde una copia (.json)" (`CONC_COPIA_ROLES`) |
| Directora de Operaciones | Todo, menos el paso de datos |
| Cualquier otro rol | No ve el menú. Si entra por URL, la página lo devuelve a su inicio. La API responde 403 |

- Quien decide es el backend: `requireRole(CONC_ROLES)` en cada ruta.
- `CONC_ROLES` vale lo mismo que `ADMIN_ROLES`, pero tiene nombre propio en `src/roles.js` y en su espejo `public/js/roles.js`. Así, más adelante se le pueden sumar roles sin tocar el resto.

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
| `tests/concesiones/` | C6 | Scripts de la verificación de la sección 5.1 (`run-all.sh`, `setup-db.js`, `v_api.js`, `v_browser.py`, `guard.js`), con un README de cómo correrlos sobre una base de prueba |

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
| `README.md` | C6 | Sección del módulo |

## 4. Base de datos

Nueve tablas nuevas, todas con prefijo `conc_`:

- `conc_sucursal_codigos`
- `conc_productos`
- `conc_costos`
- `conc_recetas`
- `conc_conteos`
- `conc_ventas`
- `conc_ajustes`
- `conc_config`
- `conc_papelera`

El detalle de cada una está en el punto 4 del plan.

- Las migraciones usan `CREATE TABLE IF NOT EXISTS` y `CREATE INDEX IF NOT EXISTS` y corren en cada arranque.
- La carga inicial de los códigos de sucursal se marca en `schema_migrations` como `conc_sucursal_codigos_seed_v1`. Se marca recién cuando los 5 códigos quedaron cargados, porque en una base nueva las sucursales se crean después del esquema.
  - Nunca pisa un código editado a mano.
  - Si no existe una sucursal con ese nombre, no la inventa.
- El modo de cálculo se inserta como "sumar" solo si no existe la clave.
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

## 6. Implementado sin probar / no implementado

**Implementado, sin probar en esta ronda:**
- El respaldo general (`/api/backup`) incluye las tablas `conc_*`. El cambio está en el código, pero en esta ronda no se descargó un respaldo para comprobarlo. Está en el checklist.
- Mensaje de un `.xls` protegido con contraseña: el lector lo detecta y avisa, pero no había un archivo así para probarlo.
- Contenido celda por celda de los Excel descargados frente a los del sistema anterior. En esta ronda se comprobaron las hojas. Aparte se compararon los 8 indicadores del Resumen (5.2). El resto de las hojas del Resumen y el Excel de Diferencias diarias no se compararon valor por valor.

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
