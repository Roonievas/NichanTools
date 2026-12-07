# Pruebas — Ajustes de diciembre 2026 (segunda tanda)

Cubren: rutinas por número de día del mes, nombre del servidor y pestaña "Todas" en Contenido de servidores, reporte de Objetivos, selector de asignados y los cambios de rendimiento. Detalle del pedido en `INFORME_AJUSTES_DIC_2026_B.md`.

## Cómo correrlas

```bash
bash tests/ajustes-dic2026/run.sh            # API + navegador
SOLO_API=1 bash tests/ajustes-dic2026/run.sh # solo API
```

- Arma una base SQLite **nueva** en `salida/ajustes.db` (usa `tests/proyeccion/setup-db.js`). Nunca toca `data/cine.db` ni Postgres.
- Levanta el servidor en el puerto 3993 (`PORT=otro` para cambiarlo).
- Las pruebas de navegador usan Chrome sin ventana (`tests/proyeccion/cdp.js`) y dejan capturas en `salida/capturas/`.
- Resultado en `salida/resultados.txt` (`PASA` / `FALLA` por verificación) y los pedidos repetidos por pantalla en `salida/pedidos-por-pantalla.json`.

## Archivos

- `v_api.js`: API (rutinas, servidores, reporte de objetivos, fotos de mantenimiento, compresión y caché).
- `v_browser.js`: pantallas (formulario de rutinas, servidores, reportes, selector de asignados en PC y celular, pedidos repetidos al abrir cada pantalla).
