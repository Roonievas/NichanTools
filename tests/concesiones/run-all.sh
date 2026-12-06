#!/usr/bin/env bash
# Pruebas del módulo Concesiones (Ronda C6) sobre una base SQLite de prueba
# NUEVA. No toca data/cine.db ni Postgres. Ver README.md de esta carpeta.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="$HERE/salida"
export PORT="${PORT:-3998}"
export BASE="http://localhost:$PORT"
export OUT_DIR="$OUT"
export PYTHONIOENCODING=utf-8
unset DATABASE_URL            # nunca Postgres
export SQLITE_PATH="$OUT/conc.db"
# Límite de pedidos relajado SOLO para este servidor de prueba.
export RATE_LIMIT_API_MAX=100000
export RATE_LIMIT_LOGIN_MAX=100000

if curl -s -o /dev/null "$BASE/login.html"; then
  echo "ABORTADO: ya hay algo escuchando en el puerto $PORT. Detenelo o usá PORT=otro ./run-all.sh"; exit 2
fi

mkdir -p "$OUT"
rm -f "$OUT"/conc.db* "$OUT"/*.log "$OUT"/*.png "$OUT"/resultados.txt
cd "$HERE"

SERVER_PID=""
start_server() {
  node "$REPO/src/server.js" > "$OUT/$1" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 40); do curl -s -o /dev/null "$BASE/login.html" && return 0; sleep 1; done
  echo "El servidor no arrancó; ver $OUT/$1"; kill "$SERVER_PID" 2>/dev/null; exit 1
}
stop_server() { [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; SERVER_PID=""; }
trap 'stop_server' EXIT

echo "== Preparando base de prueba: $SQLITE_PATH"
node setup-db.js 2>&1 | grep -E "códigos|Error|ABORTADO" || true
[ -f "$SQLITE_PATH" ] || exit 1

echo "== Servidor de prueba en $BASE"
start_server server1.log

{
  echo "== API (96)";       node v_api.js
  echo "== Reportes C7";    node v_reportes.js
  echo "== Justificaciones C8"; node v_justificaciones.js
} 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee "$OUT/resultados.txt"

# Segundo arranque sobre la base con datos: las migraciones no tienen que fallar.
stop_server
start_server server2.log
if grep -i -E "error|exception" "$OUT/server2.log" > /dev/null; then
  echo "FALLA segundo arranque sobre la base con datos (ver $OUT/server2.log)" | tee -a "$OUT/resultados.txt"
else
  echo "PASA  segundo arranque sobre la base con datos, sin errores" | tee -a "$OUT/resultados.txt"
fi

{
  echo "== Navegador (30)"; python v_browser.py
  echo "== Reportes en el navegador"; python v_reportes_browser.py
  echo "== Justificaciones en el navegador"; python v_justificaciones_browser.py
} 2>&1 | tee -a "$OUT/resultados.txt"

stop_server

echo
echo "== Total"
PASA=$(grep -c '^PASA' "$OUT/resultados.txt")
FALLA=$(grep -c '^FALLA' "$OUT/resultados.txt")
echo "PASA: $PASA | FALLA: $FALLA | (esperado: 332 PASA)"
echo "Detalle: $OUT/resultados.txt"
