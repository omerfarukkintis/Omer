#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PLUGINS="$ROOT/plugins"

for pkg in omer-chaoslab-datasource omer-chaoslabforecast-panel omer-chaoslabphase-panel; do
  if [ ! -d "$ROOT/$pkg/node_modules" ]; then
    echo "==> installing dependencies for $pkg"
    (cd "$ROOT/$pkg" && npm install)
  fi
  echo "==> building $pkg"
  (cd "$ROOT/$pkg" && npm run build >/dev/null)
done

mkdir -p "$PLUGINS"
for pkg in omer-chaoslab-datasource omer-chaoslabforecast-panel omer-chaoslabphase-panel; do
  rm -rf "$PLUGINS/$pkg"
  cp -R "$ROOT/$pkg/dist" "$PLUGINS/$pkg"
done

echo "==> synced all 3 plugins to $PLUGINS"
