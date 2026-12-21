#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PLUGINS="$ROOT/plugins"

for pkg in omer-chaoslab-datasource omer-chaoslabforecast-panel omer-chaoslabphase-panel; do
  echo "==> building $pkg"
  (cd "$ROOT/$pkg" && npm run build >/dev/null)
done

mkdir -p "$PLUGINS"
for pkg in omer-chaoslab-datasource omer-chaoslabforecast-panel omer-chaoslabphase-panel; do
  rm -rf "$PLUGINS/$pkg"
  cp -R "$ROOT/$pkg/dist" "$PLUGINS/$pkg"
done

echo "==> synced all 3 plugins to $PLUGINS"
