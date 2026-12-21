#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GRAFANA_HOME="$ROOT/.grafana-dl/grafana-13.2.4"

if [ ! -x "$GRAFANA_HOME/bin/grafana" ]; then
  "$ROOT/scripts/setup-grafana.sh"
fi

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  "$ROOT/scripts/sync.sh"
fi

echo "==> starting ChaosLab REST + WebSocket math server on http://127.0.0.1:4100"
(cd "$ROOT/server" && node math-server.mjs) &
MATH_PID=$!

cleanup() {
  if kill -0 "$MATH_PID" 2>/dev/null; then
    kill "$MATH_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

export GF_PATHS_PLUGINS="$ROOT/plugins"
export GF_PATHS_PROVISIONING="$ROOT/grafana/provisioning"
export GF_PATHS_DATA="$ROOT/grafana/data"
export GF_PATHS_LOGS="$ROOT/grafana/logs"
export CHAOSLAB_DASHBOARDS="$ROOT/grafana/dashboards"

mkdir -p "$GF_PATHS_DATA" "$GF_PATHS_LOGS"

echo "==> starting Grafana on http://localhost:3000/d/chaoslab-main"
cd "$ROOT"
"$GRAFANA_HOME/bin/grafana" server --homepath "$GRAFANA_HOME" --config "$ROOT/grafana/custom.ini"
