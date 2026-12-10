# Pruebas de la Fase 3 (Novedades y ajustes de Proyección e Inventario)

`bash tests/novedades/run.sh` arma una base SQLite nueva en `salida/nv.db`, levanta el servidor en el puerto 3996 y corre:

- `v_api.js`: Novedades (permisos, decisión del gerente, lecturas, comentarios, fotos, filtros y reporte) y los puntos 1 a 5 (Servidores "También en", Carga de DCP ↔ Servidores, Vencimientos "Próximo", Anomalías y Pósters).
- `v_browser.js`: Chrome sin ventana, en 360, 390, 768 y 1440 px. Las capturas quedan en `salida/capturas` (fuera de git).

`SOLO_API=1` saltea el navegador. Nunca usa `data/cine.db` ni Postgres.
