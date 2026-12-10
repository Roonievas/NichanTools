# Informe — Transferencias, productos por planilla, catálogo, vencimientos por Excel y Carga de DCP

> **Corregido después:** la sección "Catálogo", el "Importar catálogo (Excel)", el panel "Productos de esta planilla" y la importación de vencimientos cambiaron. Lo vigente está en `INFORME_PRODUCTOS_EXCEL.md` (puntos 2, 3 y 4 de este informe). `src/inventario/catalogo.js` fue reemplazado por `src/inventario/productos.js`.

Cinco pedidos sobre lo que ya existía en Inventario y Proyección. No se rehízo ninguna pantalla: se agregó lo pedido y se quitó "Agregar producto".

**Estado:** todo en `main`, **sin commitear**. No se borró ninguna tabla, columna ni fila.

En este informe, **probado** quiere decir que hay una verificación automática que pasó (se indica cuál). Lo que no se pudo probar está en la sección 9.

---

## 1. Transferencias entre planillas

- Botón **Transferir** en cada planilla y en Stock general. Abre un panel centrado (pantalla completa en el celular) con **Desde** (la planilla actual, precargada) → **Hacia** (otra planilla del mismo complejo).
- Se pueden pasar **varios productos** en una transferencia. Buscador por nombre o **código**.
- Cada renglón muestra "Hay 1.200" y, al escribir, "Quedan 960 · en Candy arriba pasan a 240". Acepta **cajas + sueltas** en los productos que vienen en caja.
- No deja pasar más de lo que hay, ni decimales, ni cero. El servidor valida lo mismo.
- Si el producto no está asignado a la planilla de destino, avisa y ofrece **asignarlo y transferir**.
- Todo se guarda en una sola transacción: o salen y entran todos los productos, o ninguno.
- **Historial** en las dos planillas: "−240 Baldes · transferido a Candy arriba · Rocio · hoy 11:40" y "+240 Baldes · recibido de Depósito…".
- **Candy (planilla diaria):** la transferencia no toca el conteo. Se acumula en **Ingresó** desde el último conteo guardado. Al guardar el conteo, la foto del día guarda conteo + ingresó y el acumulado vuelve a 0.
  - Stock de Candy = último conteo + ingresó.
  - **Salida** = conteo anterior + ingresó − conteo actual. Se ve en la planilla y en Reportes ("Conteos diarios").
  - Lo que entra después de guardar el conteo de hoy figura como "+N para el próximo conteo".
- **Anular** (Supervisor para arriba): genera el movimiento inverso. La transferencia original no se borra: queda marcada como anulada.
- Vista **Movimientos** (menú de Inventario), con filtros por fecha, planilla, producto y usuario.
- **Reportes → Inventario → Transferencias:** por fechas, con hojas "Transferencias", "Por planilla" y "Por producto". Excel y PDF (impresión). En "Buscar" se puede poner una planilla o un producto.
- Tablas nuevas: `inv_transferencias`, `inv_transferencia_items`, `inv_planilla_ingresos`. Columna nueva `inv_conteo_items.ingreso` (vacía en los conteos anteriores).

## 2. Productos por planilla

- Botón **Productos de esta planilla** → modal grande (hoja completa en el celular, con pestañas "Catálogo" y "En la planilla").
- De un lado el catálogo: buscador por nombre o código, filtro por categoría, "Mostrar solo no asignados", casilla por producto, código en gris y chips con las otras planillas donde está.
- Del otro, lo asignado: contador, **orden arrastrable** (mouse, dedo o flechas del teclado) y quitar.
- "Asignar todos los filtrados" y "Copiar productos de otra planilla". Pie fijo "12 productos · Guardar".
- La planilla muestra **solo** los productos asignados, en ese orden.
- Quitar un producto con stock pide confirmación y sugiere **transferirlo antes**. Si se quita igual, esas unidades dejan de contarse en esa planilla y queda en el historial.
- Stock general sigue sumando todas las planillas.
- Tabla nueva `inv_planilla_productos (planilla_id, producto_id, orden)`. Al arrancar, una migración de una sola vez (`inv_planilla_productos_backfill_v1`) asigna a cada planilla lo que ya tenía.

## 3. Productos solo desde el Excel del catálogo

- Se quitó **"Agregar producto"** de Inicio, planillas, Stock, Desperdicios y Vencimientos. `POST /api/inventario/productos` responde 410.
- Botón **Importar catálogo (Excel)** (Inicio y vista Catálogo). Reusa el asistente de importación: se elige qué columna es código, descripción, rubro/categoría, unidad, etc., y el mapeo se recuerda.
- La clave es el **código** (`codigo_externo`, único):
  - código nuevo → crea el producto;
  - código existente → actualiza nombre y categoría (nunca stock ni asignaciones);
  - código que ya no viene → queda **inactivo**, con opción de reactivar.
- Vista previa con colores: verde (nuevo), azul (actualiza), gris (queda inactivo), rojo (error).
- Vista **Catálogo** (menú de Inventario): activos con código, sin código e inactivos. Los productos **sin código** (cargados a mano antes) se vinculan con su producto del Excel; la pantalla sugiere por nombre parecido.
- Importan y vinculan: Admin general, Directora, Gerente y Supervisor. El Staff de inventario ve el catálogo sin esos botones (el servidor responde 403).
- El Excel de una planilla ("Importar desde Excel") ahora carga **cantidades**: si el producto no está en el catálogo, la fila sale con error.

## 4. Vencimientos: importar Excel

- En Vencimientos: **Importar Excel** y **Descargar plantilla**.
- Columnas: código (o producto), fecha de vencimiento, cantidad; lote y nota opcionales. El mapeo se recuerda.
- Empareja por código; lo no reconocido se asocia a mano desde la vista previa.
- Fechas dd/mm/aaaa, aaaa-mm-dd y fechas de Excel. Las inválidas salen como error; las ya vencidas se importan marcadas en rojo.
- Dos modos: **Sumar lotes nuevos** o **Reemplazar los lotes cargados de estos productos**. Mismo lote y fecha no se duplican.
- Al reemplazar, los lotes anteriores no se borran: se cierran como agotados, con una nota.
- Al terminar se recalculan los colores y los avisos. Columna nueva `inv_lotes.lote`.

## 5. Proyección: Carga de DCP

- Vista nueva **Carga de DCP** (menú de Proyección y tarjeta en el Inicio).
- Formulario: DCP, fecha de ingreso, n.º de copia, quién lo recibe (usuario, precargado con quien carga), ¿se carga?, salas + TMS con la fecha de carga de cada una, y nota.
- Estados (los calcula el servidor): **Recibido → Cargando → Cargado**, o **No se carga**.
- Tarjetas con un chip por sala y TMS: encendido = cargado. Se tilda desde la tarjeta.
- Al marcar una sala como cargada, ofrece **sumarlo al Contenido de servidores** (no lo duplica si ya estaba).
- Filtros por fecha, estado y sala, y buscador.
- Permisos como el resto de Proyección: cargan y editan los mismos roles; **borran** solo Directora, Admin y Gerentes; Dirección y Admin ven todos los complejos.
- **Reportes → Proyección → Carga de DCP:** por fechas y complejo, hojas "DCP ingresados" y "Cargas por sala". Excel y PDF (impresión).
- Tablas nuevas: `proy_dcp_ingresos`, `proy_dcp_cargas`.

## 6. Migraciones

- Archivo nuevo `src/schema_transferencias_dcp.js`, llamado al final de `src/schema.js`.
- Solo aditivas (`CREATE TABLE IF NOT EXISTS`, columnas e índices si faltan). El único cambio de datos (asignar a cada planilla lo que ya tenía) corre una sola vez, marcado en `schema_migrations`.
- El índice único del código (`inv_productos_codigo_uidx`) se crea solo si no hay códigos repetidos; si los hubiera, no falla el arranque y la unicidad la sigue validando el servidor.
- Escritas para SQLite y Postgres.

## 7. Archivos

**Nuevos**

- `src/schema_transferencias_dcp.js`, `src/inventario/transferencias.js`, `src/inventario/catalogo.js`, `src/proyeccion/dcp.js`
- `public/js/inventario-transferencias.js` (Transferir, Productos de la planilla, Movimientos, Catálogo, importar vencimientos)
- `public/js/proyeccion-dcp.js`
- `tests/transferencias-dcp/` (`run.sh`, `legacy.js`, `v_api.js`, `v_browser.js`, `README.md`, `.gitignore`)
- `tests/inventario/productos.js` (ayudante de pruebas: alta por catálogo + asignación)
- `INFORME_TRANSFERENCIAS_DCP.md`

**Modificados**

- Servidor: `src/schema.js`, `src/inventario/base.js`, `planillas.js`, `pedidos.js`, `otros.js`, `reportes.js`, `src/proyeccion/reportes.js`, `src/routes/inventario.js`, `proyeccion.js`, `reports.js`, `src/user-history.js`
- Pantallas: `public/js/inventario.js`, `inventario-otros.js`, `inventario-pedidos.js` (un mensaje), `importador.js`, `proyeccion.js`, `api.js` (menú; los errores de `api()` ahora llevan estado y cuerpo), `public/inventario.html`, `proyeccion.html`, `reportes.html`, `public/css/inventario.css`, `proyeccion.css`
- Pruebas adaptadas: `tests/inventario/v_api.js`, `v_pedidos.js`, `v_browser.js`, `tests/proyeccion/v_browser.js`, `v_r2.js`, `v_r2_browser.js`
- Documentación: `README.md`, `CLAUDE.md`

No se agregó a git ninguna captura, foto ni Excel: los que generan las pruebas quedan en `tests/*/salida/`, que está en `.gitignore`.

## 8. Pruebas realizadas

Todas sobre bases SQLite de prueba nuevas (nunca `data/cine.db` ni Postgres), el 8/12/2026.

| Suite | Resultado |
|---|---|
| `bash tests/transferencias-dcp/run.sh` (nueva) | **207 pasan, 0 fallan**: API 107, segundo arranque 1, navegador 99 |
| `bash tests/inventario/run-all.sh` | 274 pasan, 0 fallan |
| `bash tests/proyeccion/run-all.sh` | 272 pasan, 2 fallan (ver abajo) |
| `bash tests/ajustes-dic2026/run.sh` | 107 pasan, 0 fallan |
| `tests/correcciones`, `tests/concesiones`, `tests/validacion-mantenimiento-matafuegos` | Parte de API: 53, 231 y 86 pasan, 0 fallan. La parte de navegador no corrió (ver sección 9) |

- La suite nueva parte de una base "anterior al cambio" (`legacy.js`: productos sin código ya cargados y un conteo de Candy sin "ingresó") para probar la migración.
- El navegador (Chrome sin ventana) recorre las pantallas nuevas en PC (1440 px) y en celular (390 px): sin desbordes de costado y sin errores de consola.
- Las **2 fallas de Proyección** son las que ya existían antes de este trabajo (carga rápida de lámparas desde el celular: espera 4 filas y hay 5). No tocan nada de lo cambiado acá.
- Se actualizaron las pruebas viejas que usaban "Agregar producto" o contaban reportes y tarjetas (ahora hay un reporte más en Inventario, y un reporte y una tarjeta más en Proyección).

## 9. Limitaciones y pendientes

- **Postgres (producción) no se probó.** Las migraciones y consultas están escritas para los dos motores, pero solo corrieron en SQLite.
- **No se probó con el Excel real del catálogo** ni con un Excel real de vencimientos: las pruebas usan archivos armados con las columnas esperadas. Si el archivo real trae otros encabezados, se eligen a mano en el paso "Elegir columnas" y quedan recordados.
- **El nombre del producto sigue siendo único.** Si el Excel trae dos códigos con el mismo nombre, la segunda fila sale con error en la vista previa.
- **Vincular** un producto sin código solo funciona con un producto del Excel recién importado (sin stock ni movimientos). Si los dos ya tienen movimientos, el servidor lo rechaza.
- **Pedidos → "Crear producto nuevo"** (al asociar ventas no reconocidas) no se tocó: sigue creando un producto sin código. No estaba en el pedido; si se quiere que también pase por el catálogo, hay que decidirlo.
- La parte de navegador de `correcciones`, `concesiones` y `validacion` usa Python con `playwright`, que no está instalado en esta máquina. Esas pantallas no se modificaron.
- Los avisos automáticos de vencimiento siguen corriendo solo mientras el servidor está despierto (plan gratuito de Render), como antes.
- El PDF de los reportes es la impresión del navegador, igual que en los demás reportes: se verificó el Excel y la tabla en pantalla, no el archivo PDF.
