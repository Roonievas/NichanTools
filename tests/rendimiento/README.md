# Medición de rendimiento

Sirve para medir antes y después de un cambio, sobre una base SQLite de prueba con volumen. Nunca usa `data/cine.db` ni Postgres.

1. **Base con volumen** — `SQLITE_PATH=<base nueva> node tests/proyeccion/setup-db.js` y después `SQLITE_PATH=<la misma> node tests/rendimiento/setup-db.js` (usuarios, tareas, observaciones de mantenimiento con foto, objetivos, notificaciones, rutinas y contenidos de servidores).
2. **Servidor con registro de pedidos** — `LOG_SLOW=1 SQLITE_PATH=<base> PORT=<puerto> node src/server.js > servidor.log`. Cada pedido deja una línea: `[req] MÉTODO ruta estado ms q=<consultas> <bytes>`, con `[LENTA]` si pasa de 500 ms (`SLOW_MS`) y `[N+1?]` si hace más de 30 consultas (`SLOW_QUERIES`). Sin `LOG_SLOW` no se registra nada.
3. **Medir** — `BASE=http://localhost:<puerto> LOG=servidor.log OUT=resultado.json node tests/rendimiento/medir.js`. Por cada pedido de las pantallas principales: mediana de 3 corridas (ms), consultas, tamaño de la respuesta y tamaño que viaja por la red (comprimido).

Los tiempos son locales (SQLite, sin red). En producción (Render + Postgres) cada consulta suma un viaje de red, así que lo que más pesa ahí es la **cantidad de consultas** y el **tamaño** de la respuesta.
