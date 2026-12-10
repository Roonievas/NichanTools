# Informe — Productos desde Excel: sin Catálogo, Asignar y Mover productos, importador y vencimientos

Corrige parte del commit `d1639ab` ("se modifica inventario y se agrega interfaz de carga de dcp"). Se tocó solo lo pedido en los cinco puntos.

**Estado:** todo en `main`, **sin commitear**. No se borró ninguna tabla, columna ni fila de la base: los productos y sus datos quedan como estaban.

En este informe, **probado** quiere decir que hay una verificación automática que pasó (se indica cuál). Lo que no se pudo probar está en la sección 8.

---

## 1. Se quitó la sección "Catálogo"

- Ya no está en el menú de Inventario ni en Inicio. La dirección vieja (`?vista=catalogo`) abre el Inicio.
- Se quitaron los textos que la nombraban. El aviso de Pedidos ahora dice "los productos nuevos se cargan desde Planillas → Importar Excel".
- Se quitaron los endpoints que solo usaba esa vista (`/api/inventario/catalogo…`, vincular y reactivar): responden 404. Archivo `src/inventario/catalogo.js` reemplazado por `src/inventario/productos.js`.
- No se borró ningún dato: los productos inactivos o "sin código" siguen en la base como estaban.

Probado: `v_api.js` (rutas 404) y `v_browser.js` (menú, Inicio y dirección vieja sin "Catálogo").

## 2. Importar Excel desde Planillas

- Botón **Importar Excel** en la pantalla de inicio de Planillas (solo Supervisor, Gerente, Directora y Admin; el servidor responde 403 al resto).
- Formato: Código / Descripción / Conteo, con filas de título arriba (como el Excel que exporta el sistema).
- El **código** es la clave:
  - código nuevo → se crea el producto, **sin asignar** a ninguna planilla;
  - código que ya existe → se actualiza la descripción;
  - nunca toca stock ni asignaciones;
  - lo que no viene en el Excel queda como está (no se desactiva).
- El **Conteo** se ignora salvo que, en el paso de columnas, se tilde **"Usar Conteo como cantidad en la planilla"** y se elija la planilla. Ahí se elige **Reemplazar** o **Sumar**. Solo se ofrecen planillas que se mantienen de un día a otro (las diarias, como Candy, se cuentan desde su pantalla).
- Al terminar: "Se importaron 162 productos (160 nuevos). Ahora asignalos a sus planillas", con el botón **Asignar productos (160 sin asignar)**, que abre el punto 3 filtrado en "Sin asignar".
- Es el único lugar de alta de productos en Planillas (ver la excepción de Pedidos en la sección 8).
- El mapeo de columnas se recuerda para la próxima vez.

Probado: `v_api.js` secciones 2 y 4f, y `v_browser.js` "Importar Excel desde Planillas" (con un `.xls` de 160 productos y títulos arriba).

## 3. Asignar productos y Mover productos

**Asignar productos** (botón en Planillas y en cada planilla; modal grande, pantalla completa en el celular):

- Lista con buscador por descripción o código y filtro **Sin asignar / Todos / De una planilla**.
- Cada fila: casilla, descripción, código en gris y chips de las planillas donde ya está.
- Se tildan varios, se elige la planilla de destino y **Agregar a Gaveta 1**. Se guarda en el momento; lo asignado queda fijo.
- Un producto puede estar en varias planillas.
- Lado derecho (pestaña en el celular) **"En esta planilla"**: orden arrastrable (mouse, dedo o flechas del teclado) y quitar.
- Quitar algo con stock pide confirmación y sugiere **Mover a otra planilla**, que abre Mover con ese producto ya tildado.
- No aparece la palabra "Catálogo".

**Mover productos** (botón en cada planilla):

- Se eligen productos, la planilla de destino y se confirma. Antes de confirmar dice qué va a pasar (por ejemplo: "Deja de estar en Depósito y pasa a Gaveta 4, con 24 unidades").
- El producto deja de estar en el origen y pasa al destino con su cantidad. Si el destino ya lo tenía, se suman.
- Todo en una transacción. Queda en el historial de las dos planillas ("Movido a Gaveta 2 · Rocio · hoy 17:50" / "Movido desde Depósito") y en Movimientos.
- Texto de ayuda: Mover cambia dónde vive el producto; para pasar solo una parte, Transferir.
- Desde una planilla diaria sale lo disponible (último conteo + lo que ingresó); hacia una diaria entra como "Ingresó" para el próximo conteo.
- Permisos: los mismos que Transferir (Staff de inventario de ese complejo para arriba).

Probado: `v_api.js` secciones 3 y 4e, y `v_browser.js` "Asignar productos" y "Mover productos" (PC y celular).

## 4. Importador común (`public/js/importador.js`)

Lo usan Importar Excel, el Excel de cada planilla, Vencimientos, Pedidos (ventas) y Pósters.

- Busca la fila de encabezado entre las primeras 30 y la muestra: **"Encabezado en la fila 5"**, con un selector para cambiarla.
- Ignora filas vacías, columnas vacías y las filas de totales o pie del final (y lo avisa).
- Cada selector muestra el nombre real de la columna y un ejemplo: "Descripción — ej.: AGUA MINERAL".
- En el paso de columnas, tabla con las primeras 10 filas, con scroll.
- Vista previa con **todas** las filas, scroll y contador ("163 filas"). Cada fila con el número que tiene en el Excel.

Lectores del servidor: se agregó `src/excel-import.js`, que usa `src/xls-reader.js` y `src/xlsx-reader.js` y devuelve todas las filas de la **primera hoja con datos**, con su número de fila y las fechas como AAAA-MM-DD.

Probado: `v_api.js` sección 7, con un `.xls` viejo (BIFF8) y un `.xlsx` armados igual al real (hoja vacía adelante, 3 filas de título, una vacía, Código / Descripción / Conteo, 160 productos y total), un `.xls` de 1.200 filas con textos largos y caracteres especiales, fechas con formato de Excel y con formato propio, y el `.xls` real de conteo que ya estaba en `docs/concesiones/muestras/`.

## 5. Importar vencimientos

- Columnas: **Producto** (obligatorio si no hay código), **Código** (opcional; si viene, manda sobre el nombre), **Fecha** (obligatoria) y **Cantidad** (opcional; si no viene, 1). Nada más es obligatorio.
- El producto se reconoce sin importar mayúsculas, acentos ni espacios.
- Si no coincide con ninguno, o se parece a varios, la fila queda **sin reconocer** con sugerencias, y se elige a mano. Esa elección **se recuerda** (por complejo): la próxima vez el mismo texto ya se reconoce.
- Vista previa de todas las filas con su estado: **OK**, **Sin reconocer**, **Fecha inválida**.
- La plantilla descargable tiene Producto / Código / Fecha de vencimiento / Cantidad.
- Tabla nueva `inv_lote_alias` para lo recordado.

Probado: `v_api.js` sección 5 y `v_browser.js` "Vencimientos: importar Excel".

## 6. Migraciones

- Única tabla nueva: `inv_lote_alias` (`CREATE TABLE IF NOT EXISTS` + índice único `IF NOT EXISTS`), en `src/schema_transferencias_dcp.js`. Escrita para SQLite y Postgres.
- No hay cambios de datos.

Probado (solo SQLite): la suite reinicia el servidor sobre la base con datos y verifica que arranca sin errores.

## 7. Archivos

Nuevos:
- `src/inventario/productos.js` (asignación, mover, importar productos, mapeo, vencimientos por Excel)
- `src/excel-import.js` (lectura de Excel para los importadores)
- `tests/transferencias-dcp/excel-armar.js` (arma `.xls` y `.xlsx` de prueba en memoria)
- `INFORME_PRODUCTOS_EXCEL.md`

Borrado: `src/inventario/catalogo.js` (código; no datos).

Modificados:
- Servidor: `src/inventario/planillas.js`, `src/proyeccion/core.js`, `src/proyeccion/anomalias.js`, `src/xls-reader.js`, `src/schema_transferencias_dcp.js`, `src/user-history.js`, `src/routes/inventario.js`
- Pantallas: `public/js/importador.js`, `inventario.js`, `inventario-transferencias.js`, `inventario-otros.js`, `inventario-pedidos.js`, `proyeccion-extra.js`, `api.js` (menú), `public/inventario.html` (comentario), `public/css/inventario.css`
- Pruebas: `tests/transferencias-dcp/v_api.js`, `v_browser.js`, `run.sh`, `README.md`; `tests/inventario/productos.js`, `v_api.js`, `v_pedidos.js`, `v_browser.js`
- Documentación: `README.md`, `CLAUDE.md`, `INFORME_TRANSFERENCIAS_DCP.md` (nota al principio)

No se agregó a git ningún Excel, foto ni captura: los que generan las pruebas quedan en `tests/*/salida/`, que está en `.gitignore`.

## 8. Pruebas realizadas

Sobre bases SQLite de prueba nuevas (nunca `data/cine.db` ni Postgres), el 8 y 9/12/2026.

| Suite | Resultado |
|---|---|
| `bash tests/transferencias-dcp/run.sh` | **269 pasan, 0 fallan**: API 145, segundo arranque 1, navegador 123 |
| `bash tests/inventario/run-all.sh` | 274 pasan, 0 fallan |
| `bash tests/proyeccion/run-all.sh` | 272 pasan, 2 fallan: las 2 fallas que ya existían antes (carga rápida de lámparas desde el celular: espera 4 filas y hay 5) |
| `bash tests/ajustes-dic2026/run.sh` | 107 pasan, 0 fallan |

- El navegador (Chrome sin ventana) recorre las pantallas en PC (1440 px) y celular (390 px): sin desbordes de costado, filas y botones de 44 px o más en el celular y sin errores de consola.

## 9. Limitaciones y pendientes

- **Postgres (producción) no se probó.** La tabla nueva y las consultas están escritas para los dos motores, pero solo corrieron en SQLite.
- **No se probó con el Excel real de productos que se va a usar.** Se probó con archivos armados igual (títulos, Código / Descripción / Conteo, 160 y 1.200 filas) y con el `.xls` real de conteo que ya estaba en el repositorio (47 filas). Si el real trae otros encabezados, se eligen a mano y quedan recordados.
- **La descripción sigue siendo única.** Si el Excel trae dos códigos con la misma descripción, la segunda fila sale con error en la vista previa.
- Los productos nuevos entran con categoría "Insumos" y unidad "un."; se cambian desde la edición del producto.
- **Pedidos → "Crear producto nuevo"** (al asociar ventas no reconocidas) sigue existiendo: el pedido decía que Importar Excel es el único lugar de alta, pero Pedidos no estaba entre los puntos a tocar. Si se quiere sacar esa opción, hay que pedirlo.
- Lo que se quitó de Catálogo (reactivar y vincular productos sin código) ya no tiene pantalla. Un código que vuelve a venir en el Excel reactiva su producto, y un producto viejo sin código con la misma descripción recibe el código.
- Mover desde una planilla diaria deja el ajuste como "Ingresó" negativo hasta el próximo conteo (así se calcula lo disponible sin tocar el conteo guardado).
