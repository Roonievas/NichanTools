# Pruebas del módulo Inventario

Scripts de la verificación de Inventario y de las áreas Anomalías y Pósters de Proyección. Los resultados están en la sección 6 de `INFORME_INVENTARIO.md`.

## Antes de correrlas

- **Siempre usan una base de prueba nueva, nunca la real.** Crean `salida/inv.db` desde cero. `setup-db.js` no corre si `DATABASE_URL` (Postgres) está definida, si falta `SQLITE_PATH` o si apunta a `data/cine.db` (ver `guard.js`).
- **`run-all.sh` solo prueba SQLite.** La verificación en Postgres se hizo aparte, con un contenedor descartable (ver el informe).
- **Corren en orden:** el navegador usa los datos que deja la prueba de la API. Hay que correrlas completas con `run-all.sh`.
- Los Excel que importan los arma la propia prueba; **no** son planillas reales del cine.

## Requisitos

- Node.js 22 o más nuevo.
- Google Chrome en `C:/Program Files/Google/Chrome/Application/chrome.exe` (la prueba lo maneja sin ventana; no necesita Python ni Playwright). Si está en otro lugar, cambiar la ruta en `cdp.js`.
- Bash (en Windows sirve Git Bash) y `curl`.
- Los puertos 3992 y 9342 libres. El primero se cambia con `PORT=4100 ./run-all.sh`.

## Cómo correrlas

```bash
./run-all.sh              # todo
SOLO_API=1 ./run-all.sh   # sin el navegador
```

Lo esperado es **175 PASA, 0 FALLA**:

| Conjunto | Pruebas |
|---|---|
| API (`v_api.js`) | 117 |
| Segundo arranque del servidor sobre la base con datos | 1 |
| Navegador (`v_browser.js`): computadora a 1440 px, y 360, 390 y 768 px | 57 |

Las capturas quedan en `salida/capturas/` y el detalle en `salida/resultados.txt`. La carpeta `salida/` está ignorada por git.

## Usuarios de prueba (`setup-db.js`)

Contraseña: `PruebaSegura2026`.

| Usuario | Alcance |
|---|---|
| `t_<rol>` | Uno por rol. Admin y Directora ven todo |
| `t_gerente_operaciones` | Alto Verde y Ruta 20 |
| `t_supervisor`, `t_proyeccionista`, `t_staff_operaciones`, `t_staff_inventario` | Solo Alto Verde |
| `t_inv_r20` | Staff de operaciones e inventario, solo Ruta 20 |
