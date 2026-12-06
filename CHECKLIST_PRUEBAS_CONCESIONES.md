# Checklist de pruebas — Módulo Concesiones

Para hacer después de desplegar, en **computadora** y en **celular real** (idealmente un Android y un iPhone).
Marcá cada ítem. Si algo falla, anotá el usuario, el equipo, el archivo que subiste y una captura.

**Usuarios:**
- un **Administrador General**;
- una **Directora de Operaciones**;
- un usuario de un rol sin acceso (por ejemplo, **Staff de Operaciones** o **Gerente de Mantenimiento**) para comprobar que no entra;
- para la sección 11 (justificaciones): un **Supervisor** y un **Gerente de Operaciones** con una sola sucursal, y un Gerente de otra sucursal.

**Archivos para probar:**
- los tres de `docs/concesiones/muestras/`: conteo `.xls`, catálogo `.xls` y ventas `.xlsx`;
- uno o dos conteos reales más recientes de otras sucursales.

> **Cuidado con la base real.** Los archivos de muestra son reales, pero corresponden a una prueba. Si probás en producción, después eliminá lo cargado (va a la papelera) o hacé la prueba en una copia de la base.

**Capturas de referencia:** `docs/concesiones/capturas-c4/` (pantallas), `docs/concesiones/capturas-c5/` (descargas y paso de datos) `docs/concesiones/capturas-c7/` (Reportes) y `docs/concesiones/capturas-c8/` (Justificaciones y Motivos), estas dos con datos de prueba.

---

## 1. Acceso y permisos

- [ ] Como **Administrador General**, el menú lateral muestra el grupo **Concesiones** con: Resumen, Diferencias diarias, Reportes, Importar reportes, Justificaciones, Costos, Recetas, Cómo se calcula y Motivos.
- [ ] Como **Directora de Operaciones**, ve lo mismo, salvo Motivos y el bloque "Pasar datos del sistema anterior" en Importar.
- [ ] Como **Supervisor**, ve solo Importar reportes y Justificaciones; como **Gerente de Operaciones**, solo Justificaciones (sección 11).
- [ ] Como **Staff** o **Gerente de Mantenimiento**, **no** aparece Concesiones en el menú.
- [ ] Con el Staff o el Gerente de Mantenimiento, escribí a mano `/concesiones.html?vista=resumen` en la barra de direcciones: te devuelve a tu pantalla de inicio sin mostrar datos.
- [ ] Cerrá sesión, volvé a entrar como Admin y abrí Concesiones: carga normal.

## 2. Códigos de sucursal (Cómo se calcula)

![Cómo se calcula](docs/concesiones/capturas-c4/escritorio-metodo.png)

- [ ] La tabla de códigos muestra 001 Alto Verde, 002 Ruta 20, 003 Salsipuedes, 004 Alta Gracia y 005 60 Cuadras.
  - Si falta alguno, es porque esa sucursal no existe en NichanTools con ese nombre exacto. Asociala a mano.
- [ ] Cambiar la sucursal de un código y volver a dejarla como estaba funciona.
- [ ] Asignarle a una sucursal un segundo código da un aviso de que ya tiene uno.
- [ ] Quitar un código lo manda a la papelera (en Importar) y se puede restaurar desde ahí.
- [ ] Cambiar el método entre **sumar** y **variación** queda guardado al recargar la página.

## 3. Importar reportes

![Importar](docs/concesiones/capturas-c4/escritorio-importar.png)

- [ ] Arrastrar el **catálogo** (`consulta_produtos_anto_2.xls`): informa **95 productos**.
- [ ] Arrastrar el **conteo** (`contagem_estoque_…xls`): informa Alto Verde, 29/10/2026, **43 ítems (12 sin contar)**.
- [ ] Volver a subir el mismo conteo: avisa que **reemplazó al anterior**. En el calendario sigue habiendo un solo conteo ese día.
- [ ] Subir **varios archivos a la vez**: aparece un resultado por archivo.
- [ ] Subir las **ventas** (`dashboard_vendas_15.xlsx`): pide período y sucursal antes de guardar.
  - Guardalas.
  - Volvé a guardarlas con el mismo período: reemplazan a las anteriores.
- [ ] En el listado de ventas, **Excluir** e **Incluir** cambian el estado y el Resumen se recalcula.
- [ ] Subir un archivo que no es un reporte (un PDF, una imagen u otro Excel): mensaje claro de que no se reconoce, sin error del servidor.
- [ ] El **calendario de conteos** muestra el día cargado en la sucursal correcta.
- [ ] Desde el celular, se pueden elegir los archivos con el botón (sin arrastrar).

## 4. Resumen

![Resumen](docs/concesiones/capturas-c4/escritorio-resumen.png)

- [ ] El selector propio de **sucursal y período** funciona y no depende del selector de la barra superior.
- [ ] Los atajos **Últimos 7 días**, **Este mes**, **Mes anterior** y **Todo** cambian las fechas.
- [ ] Los indicadores (pérdida en insumos, venta perdida, % de pérdida) muestran valores cuando hay costos cargados.
- [ ] Los ítems sin costo aparecen señalados, no se toman como cero.
- [ ] Los gráficos se ven y muestran el detalle al pasar el mouse o tocar.
- [ ] Las tablas se ordenan al tocar el encabezado.
- [ ] **Descargar Excel** baja un archivo con las hojas Resumen, Detalle por ítem, Diferencias diarias, Evolución diaria, Costos y Recetas.
  - Abrilo en Excel y revisá que los números coincidan con la pantalla.

## 5. Diferencias diarias

![Diarias](docs/concesiones/capturas-c4/escritorio-diarias-editor.png)

- [ ] La matriz muestra los días con conteo de la sucursal elegida.
- [ ] Los renglones **sin contar** se ven como tales, no como faltante.
- [ ] Al tocar una celda se abre el editor de ajuste.
  - Con una justificación de menos de 10 caracteres **no deja guardar**.
  - Con una justificación válida guarda, y la celda queda marcada como ajustada.
- [ ] El **historial** del ajuste muestra cada cambio con quién, cuándo y por qué.
- [ ] **Volver al valor del reporte** crea un registro nuevo (el historial no se borra).
- [ ] **Descargar Excel** baja las hojas Matriz diaria, Detalle diario y Ajustes manuales.

## 6. Costos

![Costos](docs/concesiones/capturas-c4/escritorio-costos.png)

- [ ] Cargar un costo con fecha.
  - Si cargás el mismo costo y la misma fecha, no se duplica.
  - Si cargás otro valor con la misma fecha, el anterior queda anulado en el historial.
- [ ] Una fecha anterior a 2020 o más de 60 días en el futuro da un aviso.
- [ ] **Corregir** un costo guarda el valor original, que se ve en el historial.
- [ ] **Anular** y **reactivar** funcionan. Un costo anulado no se usa en el Resumen.
- [ ] **Eliminar** un costo lo manda a la papelera, y se puede restaurar.
- [ ] Cambiar la **unidad** de un ítem queda guardado.
- [ ] **Descargar planilla de costos**, completarla en Excel y subirla en Importar: se cargan los costos.
  - Si alguna fecha es inválida, se avisa que quedó vigente desde hoy.

## 7. Recetas

![Recetas](docs/concesiones/capturas-c4/escritorio-recetas.png)

- [ ] Abrir una receta, agregar insumos con cantidad y guardar.
- [ ] Marcarla como revisada.
- [ ] Quitar un insumo y guardar: el insumo aparece en la papelera y se puede restaurar.
- [ ] No deja poner un producto como insumo de sí mismo ni repetir un insumo.

## 8. Papelera (en Importar)

![Papelera](docs/concesiones/capturas-c4/escritorio-importar-papelera.png)

- [ ] Eliminar un conteo, unas ventas, un costo y un ajuste: los cuatro aparecen en la papelera con quién y cuándo.
- [ ] **Restaurar** cada uno: vuelve a aparecer en su pantalla con los mismos datos.
- [ ] Eliminá un conteo, subí de nuevo el conteo de ese día y después intentá restaurar el eliminado: avisa que ya hay otro vigente y no restaura.
- [ ] "Ver también lo restaurado" muestra lo ya restaurado, con quién y cuándo.

## 9. Pasar datos del sistema anterior (solo Administrador General)

![Copia](docs/concesiones/capturas-c5/escritorio-importar-copia.png)

> Hacelo **primero en una copia de la base o en local**, con la copia `.json` real del sistema "Diferencias Candy", y revisá el informe antes de hacerlo en producción.

- [ ] "Pasar datos desde una copia (.json)" muestra al final cuántos registros pasó de cada tipo y la lista de avisos.
- [ ] Los costos con fechas inválidas (años 0002, 0020, 0202…) aparecen **anulados**, vigentes desde 01/01/2020, con el motivo "fecha inválida en el sistema anterior: …".
- [ ] Esos costos **no se pueden reactivar** sin corregir antes la fecha.
- [ ] Los ajustes muestran todo su historial, con las fechas originales.
- [ ] Volver a pasar **la misma copia** no duplica nada: el informe da 0 pasados.
- [ ] Compará, para una sucursal y un mes, el Resumen de NichanTools con el del sistema anterior: los totales coinciden.

## 10. Reportes (Ronda C7)

Conviene tener cargados conteos de **dos o más sucursales del mismo día**, ventas de un mes y costos.

![Reportes: Stock del día](docs/concesiones/capturas-c7/escritorio-stock.png)

**Stock del día**
- [ ] Elegí una fecha y dos o más sucursales: una columna por sucursal y una de **Total**.
- [ ] Dato **Conteo**: un ítem que no se contó (por ejemplo, maíz a granel) muestra "s/c", no suma en el total y la fila dice "con s/c".
- [ ] Dato **Stock del sistema**: ese mismo ítem muestra su stock (sin "s/c") y suma en el total.
- [ ] Dato **Diferencia**: un ítem con ajuste manual muestra el valor ajustado con "aj." y coincide con Diferencias diarias.
- [ ] Una sucursal sin conteo ese día lo dice en su columna y en el aviso de arriba.
- [ ] El filtro por tipo y la búsqueda de ítem funcionan, y quitar una sucursal saca su columna.

**Insumos vendidos**

![Reportes: Insumos vendidos](docs/concesiones/capturas-c7/escritorio-insumos.png)

- [ ] Con un mes con ventas, cada insumo muestra unidades, unidad, costo vigente y $ a costo. "Lo consumieron" detalla los productos.
- [ ] Un combo con receta suma los insumos de los productos que incluye.
- [ ] Una receta con una cantidad vacía o un insumo sin costo aparece en **Recetas incompletas**.
- [ ] Un producto que se cuenta en el stock (por ejemplo, una botella de agua) aparece en **Se venden tal cual**. En **Sin receta** quedan solo los demás.
- [ ] Revisá a mano un insumo: unidades vendidas de un producto × cantidad de la receta.

**Composición de ventas**
- [ ] Los grupos suman el total vendido del período (100 %).
- [ ] El total de **venta perdida** es igual al del Resumen del mismo período y sucursal.

**Rendimiento por períodos**
- [ ] Elegí el mes anterior como A y el actual como B. Los totales de **insumos** de cada período coinciden con el "Resultado neto" a costo del Resumen de ese mes (si no hay vendibles con diferencia).
- [ ] Los atajos "Mes actual vs. anterior" y "Mismo mes del año anterior" cambian las fechas.

**Descargas**
- [ ] Cada reporte baja su Excel con los mismos números que la pantalla.

## 11. Justificaciones (Ronda C8)

Usuarios: un **Supervisor** y un **Gerente de Operaciones** con **una sola** sucursal asignada (la misma), y un **Gerente de Operaciones de otra sucursal**. Además, el Administrador General y la Directora.

![Justificar desde el celular](docs/concesiones/capturas-c8/celular-justificar.png)

**Motivos (Administrador General)**

![Motivos](docs/concesiones/capturas-c8/escritorio-motivos.png)

- [ ] Concesiones > **Motivos** muestra los 6 iniciales. Solo "Error de tickeo" está en **Descuenta**.
- [ ] Agregar un motivo, cambiarle el nombre o el orden y **Desactivar**: queda "desactivado" y ya no aparece al justificar.
- [ ] La Directora no ve Motivos.

**Supervisor**
- [ ] En el menú de Concesiones ve solo **Importar reportes** y **Justificaciones**.
- [ ] Importar el conteo de **su** sucursal funciona. Después aparece la lista de ítems con diferencia.
- [ ] Importar un conteo de **otra** sucursal, el catálogo o las ventas da un aviso de que no puede.
- [ ] **Justificar** un ítem: el motivo, la cantidad (por defecto toda la diferencia; no deja poner más) y la **foto son obligatorios**. Probalo sacando la foto con la cámara del celular (iPhone y Android).
- [ ] Queda **pendiente** y se ve en Justificaciones, sin montos en $.
- [ ] **Retirar** una pendiente propia: desaparece de la lista (queda en la papelera del Admin).

**Gerente de Operaciones de esa sucursal**

![Justificaciones del gerente](docs/concesiones/capturas-c8/escritorio-justificaciones-gerente.png)

- [ ] Le llega la notificación (categoría "Concesiones") con el enlace a Justificaciones.
- [ ] En el menú de Concesiones ve solo **Justificaciones**. Ve la foto.
- [ ] **Aprobar** y **Rechazar**. Rechazar pide el motivo.
- [ ] Al supervisor le llega el aviso de la resolución (con el motivo, si se rechazó).

**Otros**
- [ ] El Gerente de **otra** sucursal no ve esa justificación.
- [ ] La Directora la ve con montos, pero sin Aprobar ni Rechazar.
- [ ] El Admin General carga una justificación y **no** puede aprobarla ni rechazarla él mismo. Otra persona con permiso sí.

**Efecto en los números** (anotá el Resumen del período antes de aprobar)

![Resumen con justificaciones](docs/concesiones/capturas-c8/escritorio-resumen.png)

- [ ] Aprobada con un motivo que **descuenta** ("Error de tickeo"): la pérdida en insumos del Resumen baja en esas unidades × costo.
- [ ] Aprobada con un motivo que **clasifica**: los totales no cambian.
- [ ] El bloque **Diferencias justificadas por motivo** muestra cada motivo y "Sin justificar".
- [ ] En **Diferencias diarias** la celda tiene la marca (verde aprobada, naranja pendiente), y el editor muestra la justificación.
- [ ] Cambiá el efecto de un motivo con justificaciones ya aprobadas: el Resumen **no** cambia. Una que se apruebe después usa el efecto nuevo.
- [ ] **Descargar Excel** en Justificaciones respeta los filtros y trae el total por motivo.

## 12. Celular (360–390 px)

![Resumen en celular](docs/concesiones/capturas-c4/celular-resumen.png)

- [ ] Las 9 vistas (y las 4 sub-vistas de Reportes) se ven sin desplazamiento horizontal de la página. Las tablas anchas se desplazan dentro de su recuadro.
- [ ] El selector de sucursal abre como panel desde abajo.
- [ ] El editor de ajuste de Diferencias diarias entra entero en la pantalla y el teclado no tapa el botón de guardar.
- [ ] Las descargas de Excel funcionan desde el celular.
- [ ] El formulario de justificación entra entero en la pantalla y deja elegir la foto de la galería o sacarla con la cámara.

## 13. Respaldo

- [ ] En Administración, el respaldo general (JSON) incluye las tablas `conc_*` (buscá `conc_conteos` y `conc_justificaciones` en el archivo descargado).
