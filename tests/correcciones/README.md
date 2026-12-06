# Pruebas de las Correcciones de diciembre 2026

Son los scripts que validaron `docs/CORRECCIONES_2026-12.md` y sus pendientes:

- **Punto 1:** eliminar usuarios con y sin historial.
- **Punto 2:** el Supervisor solo consulta Controles.
- **Punto 3:** qué ve cada rol en Procedimientos y manuales.
- **Pendientes:**
  - no se puede asignar una rutina a un usuario desactivado;
  - en Objetivos, el filtro "Persona" marca a los desactivados con "(inactivo)".

## ⚠️ Antes de correrlas

- **Siempre usan una base de prueba nueva, nunca la real.** Crean `salida/corr.db` desde cero. No corren si `DATABASE_URL` (Postgres) está definida, si falta `SQLITE_PATH` o si `SQLITE_PATH` apunta a `data/cine.db` (ver `guard.js`).
- **Solo prueban SQLite.** En Postgres no se probaron.
- **Corren en orden.** El navegador usa los datos que deja la prueba de la API. Hay que correrlas completas con `run-all.sh`.

## Requisitos

- Node.js 22 o más nuevo.
- Python 3 con Playwright y Chromium: `pip install playwright` y `python -m playwright install chromium`.
- Bash (en Windows sirve Git Bash) y `curl`.
- El puerto 3997 libre. Se puede cambiar con `PORT=4100 ./run-all.sh`.

## Cómo correrlas

Desde esta carpeta:

```bash
./run-all.sh
```

Lo esperado es **78 PASA, 0 FALLA**. El detalle queda en `salida/resultados.txt` y las capturas en `salida/`. Git ignora la carpeta `salida/`.

**Variables opcionales:**
- `PORT`: puerto del servidor de prueba.
- `TEST_PASSWORD`: contraseña de los usuarios de prueba. Por defecto es `PruebaSegura2026`. Solo existe en la base de prueba.

## Archivos

| Archivo | Pruebas | Qué hace |
|---|---|---|
| `setup-db.js` | — | Crea las sucursales y un usuario `t_<rol>` por rol (el Gerente de Operaciones, solo en Ruta 20). Suma usuarios de ejemplo: con una rutina, con un movimiento de ranking, sin nada y un Supervisor desactivado. También una rutina de Staff y otra de Supervisor |
| `v_api.js` | 52 | **Punto 1:** 409 con historial, borrado sin historial, desactivado sin acceso y fuera del ranking, y que las listas de `src/user-history.js` cubran todas las claves foráneas a `users`. **Pendiente 1:** asignar rutinas a desactivados da 400 y a activos 200. **Punto 2:** el Supervisor ve los listados y recibe 403 en los 6 POST de carga; los demás roles siguen cargando. **Punto 3:** áreas por rol en la lista y en el PDF abierto por dirección |
| `v_browser.py` | 25 | Aviso con el botón "Desactivar" y borrado sin historial en Administración. Filtro "Persona" de Objetivos. Botones de carga de Controles para el Supervisor y el Gerente de Operaciones. Procedimientos de cada Staff a 375 px |
| `v_fk.js` | 1 | Simula una columna fuera de la lista de historial (sobre una copia de la base, con su propio servidor): la base rechaza el borrado y la ruta responde 409, no 500 |
| `run-all.sh` | — | Corre todo en orden y suma los resultados |
| `guard.js` | — | La protección de la base real |
