#!/usr/bin/env bash
# Pruebas del módulo Proyección sobre una base SQLite de prueba NUEVA.
# No toca data/cine.db ni Postgres. Ver README.md de esta carpeta.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="${OUT_DIR:-$HERE/salida}"
export PORT="${PORT:-3995}"
export BASE="http://localhost:$PORT"
export OUT_DIR="$OUT"
export PYTHONIOENCODING=utf-8
unset DATABASE_URL            # nunca Postgres
export SQLITE_PATH="$OUT/proy.db"
# Límite de pedidos relajado SOLO para este servidor de prueba.
export RATE_LIMIT_API_MAX=100000
export RATE_LIMIT_LOGIN_MAX=100000

if curl -s -o /dev/null "$BASE/login.html"; then
  echo "ABORTADO: ya hay algo escuchando en el puerto $PORT. Detenelo o usá PORT=otro ./run-all.sh"; exit 2
fi

mkdir -p "$OUT"
rm -f "$OUT"/proy.db* "$OUT"/*.log "$OUT"/resultados.txt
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
node setup-db.js 2>&1 | grep -E "^ok|Error|ABORTADO" || true
[ -f "$SQLITE_PATH" ] || exit 1

echo "== Servidor de prueba en $BASE"
start_server server1.log
{
  echo "== API"; node v_api.js
  echo "== API R2 (reportes, duración máxima, trailers en todos los complejos)"; node v_r2.js
} 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee "$OUT/resultados.txt"

# Segundo arranque sobre la base con datos: las migraciones no tienen que fallar.
stop_server
start_server server2.log
if grep -i -E "error|exception" "$OUT/server2.log" > /dev/null; then
  echo "FALLA segundo arranque sobre la base con datos (ver $OUT/server2.log)" | tee -a "$OUT/resultados.txt"
else
  echo "PASA  segundo arranque sobre la base con datos, sin errores" | tee -a "$OUT/resultados.txt"
fi
if [ "${SOLO_API:-0}" != "1" ] && [ -f "$HERE/v_browser.js" ]; then
  { echo "== Navegador"; node v_browser.js; [ -f "$HERE/v_r2_browser.js" ] && { echo "== Navegador R2"; node v_r2_browser.js; }; } 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee -a "$OUT/resultados.txt"
fi
stop_server

echo
echo "== Total"
PASA=$(grep -c '^PASA' "$OUT/resultados.txt")
FALLA=$(grep -c '^FALLA' "$OUT/resultados.txt")
echo "PASA: $PASA | FALLA: $FALLA"
echo "Detalle: $OUT/resultados.txt"
