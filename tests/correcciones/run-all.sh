#!/usr/bin/env bash
# Pruebas de las Correcciones de diciembre 2026 sobre una base SQLite de
# prueba NUEVA. No toca data/cine.db ni Postgres. Ver README.md.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="$HERE/salida"
export PORT="${PORT:-3997}"
export BASE="http://localhost:$PORT"
export OUT_DIR="$OUT"
export PYTHONIOENCODING=utf-8
unset DATABASE_URL            # nunca Postgres
export SQLITE_PATH="$OUT/corr.db"
# Límite de pedidos relajado SOLO para este servidor de prueba.
export RATE_LIMIT_API_MAX=100000
export RATE_LIMIT_LOGIN_MAX=100000

if curl -s -o /dev/null "$BASE/login.html"; then
  echo "ABORTADO: ya hay algo escuchando en el puerto $PORT. Detenelo o usá PORT=otro ./run-all.sh"; exit 2
fi

mkdir -p "$OUT"
rm -f "$OUT"/corr.db* "$OUT"/fk.db* "$OUT"/*.log "$OUT"/*.png "$OUT"/resultados.txt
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
start_server server.log
{
  echo "== API";        node v_api.js
  echo "== Navegador";  python v_browser.py
} 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee "$OUT/resultados.txt"
stop_server

# Red de seguridad de la clave foránea: sobre una copia de la base, con su
# propio servidor (en el mismo proceso que la prueba).
cp "$OUT/corr.db" "$OUT/fk.db"
echo "== Clave foránea fuera de la lista" | tee -a "$OUT/resultados.txt"
SQLITE_PATH="$OUT/fk.db" node v_fk.js > "$OUT/fk.log" 2>&1
grep -E "^PASA|^FALLA|ABORTADO" "$OUT/fk.log" | tee -a "$OUT/resultados.txt"
grep -q -E "^PASA|^FALLA" "$OUT/fk.log" || echo "FALLA la prueba de clave foránea no terminó (ver $OUT/fk.log)" | tee -a "$OUT/resultados.txt"

echo
echo "== Total"
PASA=$(grep -c '^PASA' "$OUT/resultados.txt")
FALLA=$(grep -c '^FALLA' "$OUT/resultados.txt")
echo "PASA: $PASA | FALLA: $FALLA | (esperado: 78 PASA)"
echo "Detalle: $OUT/resultados.txt"
