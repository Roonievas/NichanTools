# Módulo Concesiones · Plan de implementación

> Para Claude Code. Respetá **CLAUDE.md** en todo momento (no rehacer, migraciones aditivas e idempotentes en SQLite y Postgres, permisos en backend y frontend, no inventar datos, no afirmar lo no probado, informe final, sin commits ni push sin autorización, solo lo pedido).
> Se trabaja **por rondas**. Hacé solo la ronda que se pida y al terminar entregá el informe (archivos, pruebas reales con resultado, pendientes).

## 1. Objetivo

Sumar a NichanTools una sección **Concesiones** que reemplace al sistema aparte "Diferencias Candy" (hoy en Render + Supabase). Controla las diferencias de stock de candy por sucursal a partir de los Excel que exporta el sistema de boletería, y calcula pérdida a costo, venta perdida y porcentaje de pérdida.

Referencias en este repo:

- `docs/concesiones/origen/index.html`: el sistema actual completo, en un solo archivo. El bloque entre `/*__LOGIC_START__*/` y `/*__LOGIC_END__*/` (objeto `L`) tiene los **lectores de reportes y todos los cálculos**: es JavaScript puro y **se reutiliza sin cambiar la lógica**. El resto (vistas, eventos) es la referencia de cómo se ve y se comporta cada pantalla. En esa versión el guardado usaba otro mecanismo; eso se reemplaza por la API de NichanTools.
- `docs/concesiones/muestras/`: tres reportes reales para probar (no se suben a la base real):
  - `contagem_estoque_-_2026-10-29T144317.895.xls`: conteo diario (formato `.xls` viejo, BIFF8).
  - `consulta_produtos_anto_2.xls`: catálogo con precios (BIFF8).
  - `dashboard_vendas_15.xlsx`: ventas (`.xlsx`).

## 2. Decisiones ya tomadas por Rocío

1. **Lectura de Excel:** lector propio de `.xls` (BIFF8), sin librerías externas, como ya está hecho `src/xlsx-reader.js`. No se usa SheetJS ni ninguna librería de npm ni CDN (además la CSP solo permite scripts propios).
2. **Eliminar es recuperable:** todo lo que se elimina pasa a una **papelera** con el registro completo y se puede restaurar.
3. **Selector propio:** la pantalla tiene su propio selector de sucursal y período; no depende del selector de la barra superior.
4. **Permisos por ahora:** acceso total solo para **Administrador General** y **Directora de Operaciones** (`ADMIN_ROLES`). El resto no ve la sección y la API responde 403. Dejarlo preparado para sumar más adelante, por ejemplo, gerentes con solo lectura de sus sucursales (usar `user_sucursales`).
5. No se migran las pantallas "Usuarios" ni "Mi cuenta" del sistema viejo: se usa el login y los usuarios de NichanTools.

## 3. Cómo encaja en NichanTools (relevado)

- Roles: `src/roles.js` y su espejo `public/js/roles.js`. Agregar `CONC_ROLES = ADMIN_ROLES` en ambos (mismo valor, nombrado aparte para poder cambiarlo luego).
- Menú: `navDefinition()` en `public/js/api.js`. Agregar un grupo **Concesiones** (icono nuevo en `NAV_ICONS` o uno existente) con hijos que apuntan a `/concesiones.html?vista=...` (mismo mecanismo `vista` que Mantenimiento): `resumen`, `diarias` (Diferencias diarias), `importar` (Importar reportes), `costos`, `recetas`, `metodo` (Cómo se calcula). Rol: `CONC_ROLES`.
- Rutas: nuevo `src/routes/concesiones.js` con `register(router)`, registrado en `src/server.js`. Seguir el patrón de `src/routes/controles.js` (`handle`, `ValidationError`, `requireRole`). Auditoría con `src/audit.js` (`log`) para importaciones, eliminaciones y restauraciones.
- Esquema: nuevo `src/schema_concesiones.js`, llamado desde `src/schema.js` después de `schema_ronda23`. Usar `ddl`/`addColumnIfMissing` de `schema_ronda22.js` y `schema_migrations` para los datos que se cargan una sola vez.
- Sucursales: la tabla `sucursales` identifica por nombre ("Alto Verde", "Ruta 20", "Alta Gracia", "Salsipuedes", "60 Cuadras"). Los reportes traen código (`001 - ALTO VERDE`). Se agrega una tabla de equivalencias código ↔ sucursal.
- Límite de cuerpo de pedido: 20 MB (`src/http-lite.js`), alcanza para subir los Excel y la copia de seguridad.
- Excel de salida: usar `src/xlsx-writer.js` (`buildXlsxBuffer`) desde el servidor. En la versión vieja las descargas se armaban en el navegador con SheetJS; acá **no**.

## 4. Datos

Todas las tablas con prefijo `conc_`. Fechas como texto `AAAA-MM-DD`. JSON guardado como texto. Auditoría de quién y cuándo en cada fila (`created_by`, `created_at`, y `updated_*` donde corresponda).

| Tabla | Contenido |
|---|---|
| `conc_sucursal_codigos` | `codigo` (3 dígitos, PK) → `sucursal_id`. Carga inicial una sola vez por coincidencia de nombre: 001 Alto Verde, 002 Ruta 20, 003 Salsipuedes, 004 Alta Gracia, 005 60 Cuadras. Editable desde "Cómo se calcula". |
| `conc_productos` | `codigo` (PK), descripción, precio de lista, línea, grupo, tipo (`producto`/`insumo`/`combo`), unidad. |
| `conc_costos` | Historial: código, costo, `vigente_desde` (≥ 2020-01-01), `anulado`, `anulado_at`, motivo, `original_json` (valor antes de una corrección). |
| `conc_recetas` | `producto` (PK), `comps_json` (`[{c, q}]`), `revisada`. |
| `conc_conteos` | Un conteo por sucursal y día: `sucursal_id`, fecha, responsable, archivo, `items_json` (`[{c, d, conteo|null, stock, dif}]`), `reemplazado`, `reemplazado_por`. Índice único (sucursal, fecha) **solo para los no reemplazados** (índice parcial, existe en SQLite y Postgres). |
| `conc_ventas` | `sucursal_id`, desde, hasta, archivo, `items_json`, `entradas_json`, `excluida`, `reemplazado`. |
| `conc_ajustes` | Solo inserción (nunca update): sucursal, fecha, código, descripción, conteo, stock, `dif_reporte`, `valor` (null = volver al valor del reporte), `anterior`, `motivo` (≥ 10 caracteres sin espacios de los extremos). El valor vigente es el último registro de cada (sucursal, fecha, código). |
| `conc_config` | `clave` (PK), `valor_json`. Por ahora `modo`: `"sumar"` (por defecto) o `"variacion"`. |
| `conc_papelera` | `tabla`, `registro_id`, `registro_json` (fila completa), `eliminado_por`, `eliminado_at`, `restaurado_por`, `restaurado_at`. |

Índices: `conc_conteos(sucursal_id, fecha)`, `conc_ajustes(sucursal_id, fecha, codigo)`, `conc_costos(codigo, vigente_desde)`, `conc_ventas(sucursal_id, desde)`.

### Reglas que no se pueden perder

- Renglón de conteo con el conteo vacío = **no contado**, no faltante.
- Cada día se valoriza con el **costo vigente a esa fecha**; costos anulados o con fecha inválida no se usan.
- Reimportar el conteo de un día (o ventas del mismo período y sucursal) marca el anterior como `reemplazado`; no se borra.
- Ajustes: nunca modifican el reporte; cada cambio es un registro nuevo con justificación.
- Eliminar (costos, conteos, ventas, ajustes, líneas de receta) = mover a `conc_papelera` + borrar la fila, en una transacción. Restaurar = reinsertar y marcar restaurado.

## 5. Lector de `.xls` (BIFF8)

Nuevo `src/xls-reader.js`, sin dependencias:

- Leer el contenedor **Compound File Binary** (cabecera, FAT, DIFAT, directorio, mini-stream) y extraer el stream `Workbook` (o `Book`).
- Recorrer los registros BIFF8 de la primera hoja: `BOF`, `BOUNDSHEET`, `SST` (+ `CONTINUE`, con strings partidos entre registros y flags de compresión/rich/ext), `LABELSST`, `LABEL`, `NUMBER`, `RK`, `MULRK`, `FORMULA` (+ `STRING` para resultado de texto), `BOOLERR`, `BLANK`/`MULBLANK`, `EOF`.
- Devolver una matriz de filas (array de arrays, con `null` en celdas vacías), el mismo formato que esperan los lectores del objeto `L` (`sheet_to_json(..., {header:1, defval:null})`).
- Fechas: si una celda numérica tiene formato de fecha, devolverla como número de serie; `L.toISO` ya convierte números de serie y textos `dd/mm/aaaa`.
- Probar con los dos `.xls` de `docs/concesiones/muestras/`. Resultados esperados (verificados con LibreOffice):
  - Conteo: arriba `Cine: 001 - ALTO VERDE`, `Persona responsable: malano`, `Fecha: 29/10/2026` (texto); después 43 renglones con encabezado `Código | Descripción | Conteo | Stock | Diferencia`, de los cuales 12 tienen el conteo vacío (insumos a granel como maíz, aceite, azúcar, jarabe, gas, queso, sal).
  - Catálogo: 95 productos; encabezado `Código | Descripción | Referencia | Precio | Color | Tam. | Est.Fil. | Est.Tot. | Cod.Lin | Línea | Cod.Grupo | Grupo | Sub Grupo`. Los acentos tienen que salir bien ("Código", "Línea").
  - Si algo no coincide, informarlo; no adaptar los datos para que "den".
- El `.xlsx` de ventas se lee con el `src/xlsx-reader.js` existente. Verificar que devuelva los textos con formato `3.500,00` tal cual (el parser `L.num` ya los interpreta).

## 6. Lógica compartida

- Mover el objeto `L` a `public/js/concesiones-calculo.js` **sin cambiar su lógica** (mantener el `module.exports` final para que el servidor lo pueda `require`). Lo usan el navegador (pantallas) y el servidor (detección y parseo de reportes, armado de Excel de descarga).

## 7. API (`/api/concesiones/...`, todas con `requireRole(CONC_ROLES)`)

- `GET  /meta`: sucursales habilitadas con su código, modo, catálogo, costos, recetas.
- `GET  /datos?sucursal_id=&desde=&hasta=`: conteos (no reemplazados) del período **más el último conteo anterior al período** de esa sucursal (lo necesita el modo "variación"), ventas que se superponen con el período, ajustes del período. Sin `sucursal_id` = todas.
- `POST /importar`: recibe el archivo (nombre + contenido en base64). Detecta el tipo con `L.detect` y:
  - conteo → valida que la sucursal exista en `conc_sucursal_codigos`, agrega códigos nuevos al catálogo, reemplaza el conteo del mismo día si existía;
  - catálogo → actualiza `conc_productos`;
  - planilla de costos → agrega costos (fechas inválidas: vigentes desde hoy, informándolo);
  - ventas → **no guarda**: devuelve los renglones leídos para que la pantalla pida el período.
  Varios archivos a la vez: una llamada por archivo, informe por archivo.
- `POST /ventas`: guarda ventas con período y sucursal (reemplaza el mismo período). `PATCH /ventas/:id` (excluir/incluir).
- Costos: `POST /costos`, `PATCH /costos/:id` (corregir, guardando `original_json`; anular/reactivar). Unidad: `PATCH /productos/:codigo`.
- Recetas: `PUT /recetas/:producto`.
- Ajustes: `POST /ajustes` (valida justificación ≥ 10).
- Config: `PUT /config/modo`; `PUT /sucursal-codigos/:codigo`.
- Papelera: `DELETE /{costos|conteos|ventas|ajustes}/:id` (mueve a papelera), `GET /papelera`, `POST /papelera/:id/restaurar`.
- Exportaciones (con `xlsx-writer`): `GET /export/resumen` (hojas Resumen, Detalle por ítem, Diferencias diarias, Evolución diaria, Costos, Recetas) y `GET /export/diarias` (Matriz diaria, Detalle diario, Ajustes manuales), ambas con `sucursal_id`, `desde`, `hasta`. Mismo contenido que las descargas de la versión vieja (`exportXlsx` y `exportDiarias`).
- `POST /restaurar-copia`: pasa una copia de seguridad del sistema viejo (ver punto 9). Solo `admin_general`.

## 8. Pantalla `public/concesiones.html`

- Usa el layout, `api()` y `ui-kit` de NichanTools, con el estilo visual del resto de la app (no el de la versión vieja).
- Una página con 6 vistas según `?vista=`: **Resumen**, **Diferencias diarias**, **Importar reportes**, **Costos**, **Recetas**, **Cómo se calcula** (incluye la tabla de códigos de sucursal y la papelera, o la papelera como apartado dentro de Importar). Comportamiento igual a la versión vieja (ver sus funciones `vResumen`, `vDiarias`, `vImportar`, `vCostos`, `vRecetas`, `vMetodo`, `vEditor`):
  - selector propio de sucursal y período, con atajos (últimos 7 días, este mes, mes anterior, todo);
  - indicadores, gráficos SVG propios (sin librerías), tablas ordenables;
  - matriz de diferencias diarias con editor de ajuste y justificación obligatoria e historial;
  - importación arrastrando archivos (se envían al servidor), calendario de conteos por sucursal, ventas con período;
  - costos con historial (corregir, anular, eliminar), descarga y subida de la planilla de costos (la planilla se genera en el servidor);
  - recetas editables.
- Debe funcionar en el celular.
- El frontend oculta lo que no corresponde, pero quien decide es el backend.

## 9. Pasar los datos del sistema viejo

Botón en Importar (solo Administrador General): "Pasar datos desde una copia (.json)". Formato de la copia que descarga el sistema viejo:

```
{
  exportado, catalogo: { codigo: {d, precio, linea, grupo, tipo} },
  conteos: [ {cine, fecha, resp, archivo, rows:[{c,d,conteo,stock,dif}]} ],
  ventas:  [ {cine, desde, hasta, archivo, rows:[{c,d,q,pu,v,mg}], entradas, excluida} ],
  costos:  { codigo: {unidad, hist:[{desde, costo, anulado, anuladoEl, motivo, original, cargado}]} },
  recetas: { producto: {comps:[{c,q}], revisada} },
  ajustes: [ {cine, fecha, c, d, conteo, stock, difReporte, valor, motivo, en, hist:[{valor, anterior, motivo, en}]} ],
  configuracion: { modo, sucursales:[{cod, nom}] }
}
```

- `cine` viene como "002 - Ruta 20" o "001 - ALTO VERDE": tomar el código de 3 dígitos.
- Costos con fecha inválida (por ejemplo, años 0002/0020/0202 que existen en la copia real): se guardan **anulados**, con `vigente_desde = 2020-01-01` y el motivo "fecha inválida en el sistema anterior: <fecha original>". Nunca se descartan.
- Ajustes: un registro por cada elemento de `hist`, conservando la fecha original (`en`). Si una justificación vieja tiene menos de 10 caracteres, anteponer "(sistema anterior) ".
- Idempotente: no duplica conteos (sucursal+fecha), ventas (sucursal+desde+hasta), ajustes (sucursal+fecha+código ya existentes), costos (ítems que ya tengan costos), recetas existentes.
- Informar al final cuántos registros pasó de cada tipo.

## 10. Rondas

- **Ronda C1 · Base y permisos:** `schema_concesiones.js`, `CONC_ROLES` (backend y frontend), registro de rutas con un `GET /meta` mínimo, ítem de menú y una `concesiones.html` vacía con las 6 pestañas. Probar: arranque en SQLite limpio y con una base que ya tiene datos (corre dos veces sin errores); un usuario `supervisor` no ve el menú y recibe 403.
- **Ronda C2 · Lector `.xls` y lógica compartida:** `src/xls-reader.js`, `public/js/concesiones-calculo.js`, `POST /importar`. Probar con los archivos de muestras y comparar con lo esperado (punto 5).
- **Ronda C3 · API completa y papelera:** resto de rutas del punto 7 con validaciones y auditoría. Probar cada ruta con datos de prueba.
- **Ronda C4 · Pantallas:** las 6 vistas. Probar en navegador (escritorio y celular) con datos de prueba importados de las muestras.
- **Ronda C5 · Exportaciones y paso de datos:** exportaciones a Excel y `POST /restaurar-copia`.
- **Ronda C6 · Verificación final:** checklist de pruebas (`CHECKLIST_PRUEBAS_CONCESIONES.md`) e informe (`INFORME_CONCESIONES.md`); actualizar `README.md`.
