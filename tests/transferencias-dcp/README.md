# Pruebas — Transferencias, Importar Excel, Asignar y Mover productos, vencimientos por Excel y Carga de DCP

Detalle del pedido y resultados en `INFORME_TRANSFERENCIAS_DCP.md` e `INFORME_PRODUCTOS_EXCEL.md`.

## Cómo correrlas

```bash
bash tests/transferencias-dcp/run.sh            # API + navegador
SOLO_API=1 bash tests/transferencias-dcp/run.sh # solo API
```

- Arma una base SQLite **nueva** en `salida/td.db` (usa `tests/inventario/setup-db.js`). Nunca toca `data/cine.db` ni Postgres.
- `legacy.js` la deja como una base **anterior al cambio** (productos sin código ya cargados en planillas y un conteo de Candy de ayer), para probar la migración.
- Levanta el servidor en el puerto 3994 (`PORT=otro` para cambiarlo) y lo reinicia una vez para comprobar que las migraciones son idempotentes.
- Las pruebas de navegador usan Chrome sin ventana (`tests/inventario/cdp.js`), en PC y en celular.
- Resultado en `salida/resultados.txt` (`PASA` / `FALLA` por verificación).
- Los Excel de prueba y las capturas se generan en `salida/`, que **no se sube a git**.

## Archivos

- `v_api.js`: migración, Importar Excel (Código / Descripción / Conteo), asignar, mover, transferencias (Candy: Ingresó y Salida), anular, reportes, importación de vencimientos, Carga de DCP y lectores de Excel del servidor (.xls viejo y .xlsx), con sus permisos.
- `v_browser.js`: las pantallas (Inicio sin Catálogo, Importar Excel con un .xls de 160 productos y títulos arriba, Asignar productos, Mover productos, Transferir, Movimientos, importar vencimientos, Carga de DCP y Reportes), en PC y celular.
- `excel-armar.js`: arma en memoria un .xls (BIFF8) y un .xlsx como los que exporta el sistema (títulos arriba, hoja vacía adelante, fechas con formato). No se guardan Excel en el repositorio.
- `legacy.js`: prepara la base "de antes".

Las demás suites crean productos con `tests/inventario/productos.js` (los importa como lo hace "Importar Excel" y los asigna a la planilla), porque "Agregar producto" ya no existe.
