# Pruebas del módulo Concesiones (Rondas C6 a C8)

Son los scripts de la verificación final del módulo (C6; resultados en la sección 5.1 de `INFORME_CONCESIONES.md`) de los reportes nuevos R1 a R4 (C7) y de motivos, justificaciones y aprobación (C8), estas dos en `docs/concesiones/PLAN-2.md`.

## ⚠️ Antes de correrlas

- **Siempre usan una base de prueba nueva, nunca la real.**
  - Crean `salida/conc.db` desde cero.
  - Los scripts que escriben en la base no corren si `DATABASE_URL` (Postgres) está definida, si falta `SQLITE_PATH` o si `SQLITE_PATH` apunta a `data/cine.db` (ver `guard.js`).
- **Solo prueban SQLite.** La verificación en Postgres se hizo aparte (sección 5.2 del informe).
- **Corren en orden.** El navegador usa los datos que carga la prueba de la API. Hay que correrlas completas con `run-all.sh`.
- **Cargan los archivos de muestra** de `docs/concesiones/muestras/` y una copia del sistema anterior **inventada para la prueba**. No usan la copia real.

## Requisitos

- Node.js 22 o más nuevo.
- Python 3 con Playwright y Chromium: `pip install playwright` y `python -m playwright install chromium`.
- Bash (en Windows sirve Git Bash) y `curl`.
- El puerto 3998 libre. Se puede cambiar con `PORT=4100 ./run-all.sh`.

## Cómo correrlas

Desde esta carpeta:

```bash
./run-all.sh
```

Al final muestra el total. Lo esperado es **332 PASA, 0 FALLA**:

| Conjunto | Pruebas |
|---|---|
| API | 96 |
| Reportes R1 a R4 (C7) | 53 |
| Justificaciones (C8) | 81 |
| Segundo arranque del servidor sobre la base con datos | 1 |
| Navegador | 30 |
| Reportes en el navegador (C7) | 34 |
| Justificaciones en el navegador (C8) | 37 |

El detalle queda en `salida/resultados.txt`, con las capturas de las 6 vistas en escritorio y celular. Git ignora la carpeta `salida/`.

**Variables opcionales:**
- `PORT`: puerto del servidor de prueba.
- `TEST_PASSWORD`: contraseña de los usuarios de prueba `t_<rol>`. Por defecto es `PruebaSegura2026`. Solo existe en la base de prueba.

## Archivos

| Archivo | Qué hace |
|---|---|
| `run-all.sh` | Crea la base de prueba, levanta el servidor, corre los conjuntos, lo reinicia una vez y suma los resultados |
| `setup-db.js` | Corre el esquema dos veces (tiene que ser idempotente), crea las 4 sucursales que faltan y un usuario `t_<rol>` por cada rol |
| `v_api.js` | Lectores `.xls` y `.xlsx` con las muestras, permisos por rol, importar, ventas, costos, recetas, ajustes, códigos de sucursal, papelera, exportaciones a Excel, paso de una copia y auditoría |
| `v_reportes.js` | C7: carga por copia datos de prueba de dos sucursales (003 y 004, agosto y septiembre de 2026) y compara cada reporte descargado en Excel con valores calculados a mano (en los comentarios del script) y con el Excel del Resumen. También corre los reportes con las muestras reales, validaciones y el 403 del Supervisor |
| `v_reportes_browser.py` | C7: las 4 sub-vistas de Reportes a 1366 px y 375 px (contenido, sin desplazamiento horizontal, cambio de dato y de sucursales, atajo de períodos, descarga del Excel, sin errores de consola) |
| `v_justificaciones.js` | C8: crea usuarios acotados a una sucursal (Supervisor y Gerente de Operaciones) y prueba motivos (carga inicial, alta, desactivar, permisos), la importación del Supervisor (solo su conteo diario), justificar con foto (validaciones, cantidad máxima, token), notificaciones, quién ve y quién aprueba (403 a otra sucursal, a la Directora y a quien la cargó), rechazo con motivo, el efecto guardado al aprobar (cambiar el motivo no cambia las ya aprobadas), retiro a la papelera y restauración, el efecto en el Resumen y en Diferencias diarias con un motivo que descuenta y uno que clasifica (cuentas a mano en los comentarios), el Excel y la auditoría |
| `v_justificaciones_browser.py` | C8: Supervisor (1366 y 375 px) justifica con una foto real, Gerente aprueba, rechaza y ve la foto, Admin ve el bloque del Resumen, las marcas de Diferencias diarias y Motivos; la Directora ve sin aprobar |
| `v_browser.py` | Las 6 vistas a 1366 px y 375 px con Admin General (contenido, sin desplazamiento horizontal, sin errores de consola) y, para el Supervisor, solo Importar y Justificaciones (C8) |
| `guard.js` | La protección de la base real |
