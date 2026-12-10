#!/usr/bin/env bash
# Pruebas de Transferencias entre planillas, Importar Excel (Planillas), Asignar y
# Mover productos, importación de Vencimientos y Carga de DCP, sobre una base
# SQLite de prueba NUEVA. No toca data/cine.db ni Postgres.
# Uso: bash tests/transferencias-dcp/run.sh        (SOLO_API=1 para saltear el navegador)
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="${OUT_DIR:-$HERE/salida}"
export PORT="${PORT:-3994}"
export BASE="http://localhost:$PORT"
export OUT_DIR="$OUT"
unset DATABASE_URL            # nunca Postgres
export SQLITE_PATH="$OUT/td.db"
export RATE_LIMIT_API_MAX=100000
export RATE_LIMIT_LOGIN_MAX=100000

if curl -s -o /dev/null "$BASE/login.html"; then
  echo "ABORTADO: ya hay algo escuchando en el puerto $PORT. Detenelo o usá PORT=otro."; exit 2
fi
mkdir -p "$OUT"
rm -f "$OUT"/td.db* "$OUT"/*.log "$OUT"/resultados.txt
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
node ../inventario/setup-db.js 2>&1 | grep -E "^ok|Error|ABORTADO" || true
[ -f "$SQLITE_PATH" ] || exit 1
# La deja como una base anterior al cambio (productos sin código ya cargados).
node legacy.js 2>&1 | grep -E "^ok|Error|ABORTADO" || true

start_server server1.log
{ echo "== API"; node v_api.js; } 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee "$OUT/resultados.txt"

# Segundo arranque sobre la base con datos: las migraciones no tienen que fallar.
stop_server
start_server server2.log
if grep -i -E "error|exception" "$OUT/server2.log" > /dev/null; then
  echo "FALLA segundo arranque sobre la base con datos (ver $OUT/server2.log)" | tee -a "$OUT/resultados.txt"
else
  echo "PASA  segundo arranque sobre la base con datos, sin errores (migraciones idempotentes)" | tee -a "$OUT/resultados.txt"
fi
if [ "${SOLO_API:-0}" != "1" ] && [ -f "$HERE/v_browser.js" ]; then
  { echo "== Navegador"; node v_browser.js; } 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee -a "$OUT/resultados.txt"
fi
stop_server

echo
echo "== Total"
echo "PASA: $(grep -c '^PASA' "$OUT/resultados.txt") | FALLA: $(grep -c '^FALLA' "$OUT/resultados.txt")"
echo "Detalle: $OUT/resultados.txt"
