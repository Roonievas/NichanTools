# Pruebas de validación — Mantenimiento y Matafuegos (pedidos 3 y 4)

Scripts que ejecutaron las **94 pruebas** registradas en la sección 6 de `INFORME_AJUSTES_MANTENIMIENTO_MATAFUEGOS.md` (validación del 04/12/2026). Después de la corrección de vigencias (sección 8 del informe; BC pasó a 30 años y se agregó K) el conjunto quedó en **111 pruebas**: se agregó `v_rules.js` y se ajustaron a los valores nuevos las expectativas que dependían de BC. Con las correcciones de diciembre (el Supervisor ya no carga controles) quedó en **112 pruebas**: B-i pasó a usar al Gerente de Operaciones y se agregó B-i2 (el Supervisor recibe 403 al cargar). Se copiaron de la carpeta temporal de trabajo. Lo único que se adaptó son las rutas y la configuración, más una protección para no tocar la base real (ver "Qué se adaptó").

## ⚠️ Importante antes de correrlas

1. **Usan una base de prueba nueva, nunca la real.**
   - Crean `salida/val.db` desde cero, con las migraciones del proyecto.
   - Los scripts que escriben en la base se niegan a correr si `DATABASE_URL` (Postgres) está definida o si `SQLITE_PATH` apunta a `data/cine.db` (ver `guard.js`).
2. **Dependen de la fecha.**
   - Los datos de prueba usan fechas fijas: fabricación 01/2007 → vence 01/2027, controles del 01/12/2026.
   - Las pruebas de estado "POR VENCER" y de avisos solo dan el resultado esperado **entre el 02/12/2026 y el 31/12/2026**. La app considera "por vencer" lo que vence dentro de los próximos 30 días.
   - Fuera de esas fechas fallan varias pruebas (cálculo de estados, filtro, avisos, tabla en pantalla), **por la fecha y no por un error de la app**.
   - Para que sirvan de forma permanente habría que expresar esas fechas en relación con el día de la ejecución. Eso cambia las pruebas y queda pendiente.
3. **Son de validación, no unitarias.** Corren en un orden fijo y cada conjunto usa los datos que creó el anterior. Hay que correrlas completas con `run-all.sh`.
4. **Solo SQLite.** No se probaron contra Postgres.

## Requisitos

- **Node.js 22 o más nuevo**, el mismo que usa la app.
- **Python 3** con Playwright y Chromium:
  ```bash
  pip install playwright
  python -m playwright install chromium
  ```
- **Bash** (en Windows sirve Git Bash) y `curl`.
- **Puerto 3999 libre.** Se puede cambiar con `PORT=4100 ./run-all.sh`.

## Cómo correrlas

Desde esta carpeta:

```bash
./run-all.sh
```

**Qué hace, en orden:**
1. Crea la base de prueba (`setup-db.js`).
2. Levanta el servidor de la app contra esa base.
3. Corre los conjuntos.
4. Reinicia el servidor para la prueba de reinicio.
5. Hace la prueba de migración sobre una copia (`salida/mig.db`).

**Resultado:**
- Al final muestra el total de PASA y FALLA (esperado: **112 PASA**) y deja el detalle en `salida/resultados.txt`.
- Las capturas quedan en `salida/`.
- La carpeta `salida/` está ignorada por git.

**Variables opcionales:**
- `PORT`: puerto del servidor de prueba.
- `TEST_PASSWORD`: contraseña de los usuarios de prueba. Es solo para la base de prueba local; por defecto, `PruebaSegura2026`.

## Qué cubre cada conjunto

| Script | Pruebas | Cubre |
|---|---|---|
| `v_rules.js` | 15 | Vigencia de cada tipo desde la fabricación (ABC, ABCK y sus variantes de escritura, BC, B-C, C3, K, AK, A-K), tipo sin vigencia definida, sin fecha de fabricación, umbral de 30 días para "POR VENCER". No usa base ni servidor |
| `v_api.js` | 60 | Por API: carga sin foto según el rol, validación de fotos y sucursal, estado inicial leído/no leído, corrección de datos (permisos, validaciones, historial, conservación de fotos y estado), filtro por sucursal, tipos ofrecidos, rechazo de tipos desactivados, cálculo y estado del vencimiento por fabricación, filtro `estado_fabricacion`, edición de equipos históricos |
| `v_alerts.js` | 7 | Ejecuta la detección real de avisos (`src/controles_alerts.js`): a quién se avisa y a quién no, sin duplicados, segunda ejecución sin avisos nuevos, agrupado, texto, destinatarios por rol |
| `v_alerts_scope.js` | 2 | Destinatarios por sucursal (un Gerente de Operaciones sin la sucursal no recibe el aviso) y aviso visible en la bandeja |
| `v_browser.py` | 23 | Navegador a 1366 px, con Gerente de Mantenimiento, Admin General, Supervisor y Gerente de Operaciones: sucursal recordada, formulario de nueva observación, carga sin foto, "Editar datos" y "Correcciones de datos", "Procedimientos y manuales", columna y filtro de fabricación, tipos en "Nuevo control de sucursal" (Gerente de Mantenimiento y Gerente de Operaciones), 403 del Supervisor al cargar un control, errores de consola |
| `v_mobile.py` | 3 | Celular a 375 px: tarjeta sin foto, diálogo "Editar datos" sin desplazamiento horizontal, errores de consola |
| `v_restart_a.js` + `v_restart_b.js` | 1 | Un tipo reactivado desde el catálogo sigue activo después de reiniciar el servidor (la migración no lo pisa) |
| `v_migration.js` | 1 | Migración `ronda24_mf_tipo_opciones` sobre una base con datos previos |

**Total: 112.** `v_mobile.py` repite a propósito la prueba del diálogo en celular que también está al final de `v_browser.py`. Así se contaron en la validación original: 22 + 3 (hoy 23 + 3).

**Archivos de apoyo:**
- `client.js`: cliente HTTP con sesión.
- `br.py`: inicio de sesión en el navegador y captura de errores de consola.
- `setup-db.js`: base de prueba, sucursales y usuarios `t_<rol>`.
- `guard.js`: la protección de la base.

## Qué se adaptó respecto de los scripts originales

| Archivo | Adaptación |
|---|---|
| `client.js` | Contraseña de prueba tomada de `TEST_PASSWORD` (mismo valor por defecto) |
| `br.py` | `BASE` y contraseña tomadas de variables de entorno; carpeta de salida `OUT` |
| `v_api.js` | Archivo auxiliar de ids escrito en `salida/` (antes en la carpeta temporal) |
| `v_alerts.js`, `v_alerts_scope.js` | Ruta del repositorio calculada sola (antes se pasaba como argumento); se agregó `require('./guard')` |
| `v_browser.py`, `v_mobile.py` | Capturas escritas en `salida/` (antes en `../shots/`) |
| `v_restart_a.js`, `v_restart_b.js` | Sin cambios |
| `setup-db.js` (nuevo) | Une el `setup.js` original con el alta de las 4 sucursales, que se había hecho con un comando en línea. Se agregó `guard`. |
| `v_migration.js` (nuevo) | Pasa a archivo los comandos en línea de la prueba B-k, con el mismo criterio de aprobación |
| `run-all.sh` (nuevo) | Reemplaza los pasos que se hicieron a mano (levantar y reiniciar el servidor, copiar la base). Usa rutas relativas. |

No se cambió la lógica ni lo que verifica ninguna prueba.

**No se copiaron:**
- `restart.sh`: tenía rutas absolutas de la máquina; lo reemplaza `run-all.sh`.
- `gm_cookie.txt`: una cookie de sesión de una prueba anterior.
- `stale.txt` y `__pycache__/`: archivos auxiliares.
- `t_*.py`: pruebas de rondas anteriores, que no forman parte de este conjunto.
