# Pruebas del módulo Proyección

Scripts de la verificación del módulo (resultados en la sección 6 de `INFORME_PROYECCION.md`) y de la ronda de ajustes R2 (sección 5 de `INFORME_PROYECCION_R2.md`).

## ⚠️ Antes de correrlas

- **Siempre usan una base de prueba nueva, nunca la real.** Crean `salida/proy.db` desde cero. `setup-db.js` no corre si `DATABASE_URL` (Postgres) está definida, si falta `SQLITE_PATH` o si apunta a `data/cine.db` (ver `guard.js`).
- **Solo prueban SQLite.** La verificación en Postgres se hizo aparte (ver el informe).
- **Corren en orden:** el navegador usa los datos que deja la prueba de la API. Hay que correrlas completas con `run-all.sh`.
- Las planillas de Excel que importan las arma la propia prueba; **no** son las planillas reales del cine.

## Requisitos

- Node.js 22 o más nuevo.
- Google Chrome instalado en `C:/Program Files/Google/Chrome/Application/chrome.exe` (la prueba de navegador lo maneja sin ventana; no necesita Python ni Playwright). Si está en otro lugar, cambiar la ruta en `cdp.js`.
- Bash (en Windows sirve Git Bash) y `curl`.
- Los puertos 3995, 9336 y 9339 libres. El primero se cambia con `PORT=4100 ./run-all.sh`.

## Cómo correrlas

```bash
./run-all.sh              # todo
SOLO_API=1 ./run-all.sh   # sin el navegador
```

Lo esperado es **274 PASA, 0 FALLA**:

| Conjunto | Pruebas |
|---|---|
| API (`v_api.js`) | 131 |
| API de la ronda R2 (`v_r2.js`): reportes, duración máxima de publicidades, trailers en todos los complejos | 49 |
| Segundo arranque del servidor sobre la base con datos | 1 |
| Navegador (`v_browser.js`): computadora, celular a 360 px y tareas del Staff | 62 |
| Navegador de la ronda R2 (`v_r2_browser.js`) | 31 |

Las capturas quedan en `salida/capturas/` y el detalle en `salida/resultados.txt`.

## Usuarios de prueba (`setup-db.js`)

Contraseña: `PruebaSegura2026`.

| Usuario | Alcance |
|---|---|
| `t_admin_general`, `t_directora_operaciones` | todos los complejos |
| `t_gerente_operaciones` | Alto Verde y Ruta 20 |
| `t_supervisor`, `t_proyeccionista`, `t_staff_operaciones` | Alto Verde |
| `t_proy_ag` | Proyeccionista de Alta Gracia |
