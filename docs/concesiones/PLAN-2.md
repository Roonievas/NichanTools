# Concesiones · Plan 2 (reportes nuevos y justificaciones)

> Para Claude Code. Respetá **CLAUDE.md** y lo ya construido en `docs/concesiones/PLAN.md` (rondas C1 a C6). Una ronda por vez, informe al final de cada una (archivos, pruebas reales con resultado, pendientes), sin commit.
> Reglas que siguen vigentes: los cálculos de `public/js/concesiones-calculo.js` (objeto `L`) no se cambian; lo nuevo se arma alrededor. Nada se borra sin pasar por la papelera. No se inventan datos: si falta una receta o un costo, se muestra el faltante.

## Ronda C7 · Reportes nuevos

Acceso: `CONC_ROLES` (Admin General y Directora). Cada reporte con su pantalla y su descarga a Excel desde el servidor (`xlsx-writer`). Pueden ir como pestañas nuevas dentro de Concesiones o como apartado "Reportes" con sub-vistas; elegí lo más claro y explicalo en el informe.

### R1 · Stock del día por sucursal
- Filtros: una **fecha** y **una o más sucursales**.
- Tabla: **filas = ítems** (los que aparecen en algún conteo de esa fecha en las sucursales elegidas), **columnas = sucursales**, **última columna = total** de la fila.
- Selector del dato a mostrar: **Conteo** (por defecto), **Stock del sistema** o **Diferencia**. La diferencia usa el valor vigente (ajuste manual si existe).
- Si un ítem no se contó en una sucursal ese día: "s/c". El total suma solo lo contado y marca la fila si tiene algún "s/c". Si una sucursal no tiene conteo ese día, la columna lo dice.
- Agrupar o poder filtrar por tipo (insumo / reventa) y buscar ítem.

### R2 · Insumos vendidos por período
- Filtros: período y una o más sucursales (las ventas del período, con el mismo prorrateo por días que ya usa `L.compute`).
- Convertir las ventas del dashboard en **consumo teórico de insumos** usando las recetas: unidades vendidas de cada producto × cantidad de cada insumo de su receta.
- Si en las ventas aparece un **combo** como tal y tiene receta, se expande con esa receta; una receta de combo puede incluir productos, que se expanden con las suyas (detectar ciclos y cortar con aviso).
- Resultado por insumo: unidades consumidas, unidad, costo vigente, $ a costo, y el detalle de qué productos lo consumieron.
- Listar aparte los productos vendidos **sin receta o con receta incompleta** (cantidad o costo faltante): no se estiman.

### R3 · Composición de ventas y venta perdida
- Filtros: período y sucursal(es).
- **Composición de ventas:** por grupo (Pochoclo, Bebidas, Snacks, etc., el `grupo` del catálogo) y por producto: unidades, $ vendido y % del total.
- **Comparación con venta perdida (la de `L.compute`):**
  - productos de reventa: su venta perdida va a su propio grupo;
  - insumos: su venta perdida se reparte entre los grupos de los productos que lo usan, en la misma proporción que usa `L.compute` para el factor (ventas × precio de cada producto).
- Por grupo: $ vendido, $ venta perdida, y venta perdida como % de lo vendido.

### R4 · Rendimiento por períodos
- Objetivo: comparar **períodos completos** (por ejemplo, un mes contra otro), porque en un período completo se compensan los errores de carga de stock de días puntuales.
- Filtros: sucursal, **Período A** y **Período B** (cada uno con desde/hasta; atajos: mes actual vs anterior, mismo mes del año anterior).
- Por ítem: diferencia neta en unidades en A y en B, valorizada:
  - **vendibles (reventa): a precio de venta** (el promedio vendido en el período, o el de lista si no hubo ventas, igual que `L.compute`);
  - **insumos (no vendibles): a costo** vigente.
- Columnas: neto A, neto B, variación ($ y %). Totales separados para vendibles y para insumos, y total general.
- Usa los mismos datos que el Resumen (conteos vigentes, ajustes, modo de acumulación).

Pruebas: con las muestras y con una copia de datos de prueba de varios días y sucursales; comparar a mano al menos un caso de cada reporte contra el Resumen.

## Ronda C8 · Motivos de justificación y carga por supervisores

### Motivos (solo Administrador General)
- Tabla `conc_motivos`: nombre, **efecto**, activo, orden. Se **desactivan**, nunca se borran.
- Efecto por motivo (decidido por Rocío: "depende del motivo"):
  - **Descuenta**: la cantidad justificada y aprobada deja de contar como diferencia (como un ajuste).
  - **Clasifica**: la diferencia sigue contando como pérdida, pero queda explicada por ese motivo.
- Carga inicial (una sola vez, en `schema_migrations`): Pedido de gerencia, Pases cero, Entrega de combo, Evento, Desperdicio, Error de tickeo. Efecto inicial: **Error de tickeo = Descuenta**; el resto **Clasifica**. Rocío lo revisa y lo cambia desde la pantalla.
- Pantalla de administración de motivos dentro de Concesiones (solo Admin General).

### Supervisor: importar el conteo diario y justificar
- Nuevo acceso para `supervisor`, **solo en sus sucursales** (`user_sucursales`). Ve únicamente:
  - **Importar conteo**: solo el conteo diario (no catálogo, ventas ni costos); un conteo de otra sucursal se rechaza.
  - **Justificaciones**: las de sus sucursales.
  No ve Resumen, costos, recetas ni reportes. Todo controlado en el backend, con su espejo en el frontend.
- Después de importar, la pantalla lista los ítems contados con diferencia distinta de 0 y permite justificar cada uno:
  - **motivo** (desplegable con los motivos activos);
  - **cantidad** justificada (por defecto, toda la diferencia; puede ser parcial, nunca mayor);
  - **comentario** (opcional);
  - **foto de prueba obligatoria**, comprimida en el navegador con el mismo método que usa Mantenimiento para sus fotos, y guardada igual que esas fotos.
  También se puede justificar después, desde la pestaña Justificaciones.
- Tabla `conc_justificaciones`: sucursal, fecha, código, descripción, diferencia al momento de justificar, cantidad, motivo, comentario, foto, **estado** (pendiente, aprobada, rechazada), cargado por/cuándo, resuelto por/cuándo, motivo del rechazo.
- Quien la cargó puede retirarla mientras esté pendiente (va a la papelera). Una resuelta no se borra.

### Aprobación
- Aprueban o rechazan (decidido por Rocío): el **Gerente de Operaciones con esa sucursal asignada** y el **Administrador General**. La Directora ve todo pero no aprueba.
- Al cargar una justificación: **notificación** a esos gerentes y a los Admin General, con el sistema de notificaciones existente (`notifications` / `notification_recipients`).
- Al resolverla: notificación a quien la cargó. Rechazar exige escribir el motivo.
- El Gerente de Operaciones accede a Concesiones solo para ver y resolver las justificaciones de sus sucursales.

### Efecto en los números
- Solo cuentan las **aprobadas**.
- Motivo que **descuenta**: se resta de la diferencia del día, sin tocar el conteo ni los ajustes guardados. Se calcula al leer los datos, antes de pasarlos a `L.compute`, igual que hoy se aplican los ajustes.
- Motivo que **clasifica**: la diferencia queda igual, pero se informa como "justificada por <motivo>".
- En **Resumen**: agregar un bloque **Diferencias justificadas por motivo** (unidades, $ a costo, $ a precio de venta) y **Sin justificar**.
- En **Diferencias diarias**: marcar las celdas con justificación (pendiente o aprobada) y mostrarla en el editor.

### Pantalla Justificaciones
- Filtros: sucursal, período, motivo, estado, ítem y quién la cargó.
- Totales en unidades y en $ a costo; total por motivo; ver la foto.
- Aprobar o rechazar desde la lista (para quien tenga permiso).
- Descarga a Excel.

Pruebas: supervisor de una sucursal (importa su conteo, no puede importar otra sucursal ni ver costos, justifica con foto), gerente de esa sucursal (recibe la notificación, aprueba o rechaza), gerente de otra sucursal (no la ve, 403), admin general (aprueba cualquiera), directora (ve, no aprueba). Efecto en el Resumen con un motivo que descuenta y uno que clasifica. Probar contra Postgres si es posible; si no, aclararlo.
