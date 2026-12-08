# Pruebas — Transferencias, productos por planilla, catálogo, vencimientos por Excel y Carga de DCP

Detalle del pedido y resultados en `INFORME_TRANSFERENCIAS_DCP.md`.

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

- `v_api.js`: migración, catálogo, vincular, asignación por planilla, transferencias (Candy: Ingresó y Salida), anular, reportes, importación de vencimientos y Carga de DCP, con sus permisos.
- `v_browser.js`: las pantallas nuevas (Transferir, Productos de la planilla, Movimientos, Catálogo, importar vencimientos, Carga de DCP y Reportes).
- `legacy.js`: prepara la base "de antes".

Las demás suites crean productos con `tests/inventario/productos.js` (importa el catálogo y asigna a la planilla), porque "Agregar producto" ya no existe.
