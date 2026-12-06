#!/usr/bin/env bash
# Corre las 94 pruebas de validación (pedidos 3 y 4) en el mismo orden en
# que se ejecutaron el 04/12/2026, sobre una base SQLite de prueba NUEVA.
# No toca data/cine.db ni Postgres. Ver README.md de esta carpeta.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="$HERE/salida"
export PORT="${PORT:-3999}"
export BASE="http://localhost:$PORT"
export OUT_DIR="$OUT"
export PYTHONIOENCODING=utf-8
unset DATABASE_URL            # nunca Postgres
export SQLITE_PATH="$OUT/val.db"
# Límite de pedidos relajado SOLO para este servidor de prueba (la app
# limita a 300 pedidos / 5 min por IP y las pruebas hacen más).
export RATE_LIMIT_API_MAX=100000
export RATE_LIMIT_LOGIN_MAX=100000

if curl -s -o /dev/null "$BASE/login.html"; then
  echo "ABORTADO: ya hay algo escuchando en el puerto $PORT. Detenelo o usá PORT=otro ./run-all.sh"; exit 2
fi

mkdir -p "$OUT"
rm -f "$OUT"/val.db* "$OUT"/mig.db* "$OUT"/*.log
cd "$HERE"

start_server() {
  node "$REPO/src/server.js" > "$OUT/$1" 2>&1 &
  SERVER_PID=$!
  for _ in $(seq 1 40); do curl -s -o /dev/null "$BASE/login.html" && return 0; sleep 1; done
  echo "El servidor no arrancó; ver $OUT/$1"; kill "$SERVER_PID" 2>/dev/null; exit 1
}
stop_server() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }
trap 'stop_server' EXIT

echo "== Preparando base de prueba: $SQLITE_PATH"
node setup-db.js || exit 1

echo "== Servidor de prueba en $BASE"
start_server server1.log

{
  echo "== Vigencias por tipo (15)"; node v_rules.js
  echo "== API (60)";               node v_api.js
  echo "== Avisos (7)";             node v_alerts.js
  echo "== Avisos por sucursal (2)"; node v_alerts_scope.js
  echo "== Navegador (23)";         python v_browser.py
  echo "== Celular (3)";            python v_mobile.py
  echo "== Reinicio (1)";           node v_restart_a.js
} 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee "$OUT/resultados.txt"

stop_server
start_server server2.log
node v_restart_b.js 2>&1 | tee -a "$OUT/resultados.txt"
stop_server
trap - EXIT

echo "== Migración (1)" | tee -a "$OUT/resultados.txt"
cp "$OUT/val.db" "$OUT/mig.db"
SQLITE_PATH="$OUT/mig.db" node v_migration.js 2>&1 | grep -v -E "ExperimentalWarning|--trace-warnings" | tee -a "$OUT/resultados.txt"

echo
echo "== Total"
PASA=$(grep -c '^PASA' "$OUT/resultados.txt")
FALLA=$(grep -c '^FALLA' "$OUT/resultados.txt")
echo "PASA: $PASA | FALLA: $FALLA | (esperado: 112 PASA)"
echo "Detalle: $OUT/resultados.txt"
