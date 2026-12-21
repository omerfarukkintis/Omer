#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/dist-submission"

"$ROOT/scripts/sync.sh"

rm -rf "$OUT"
mkdir -p "$OUT/chaoslab-plugins"

for pkg in omer-chaoslab-datasource omer-chaoslabforecast-panel omer-chaoslabphase-panel; do
  mkdir -p "$OUT/chaoslab-plugins/$pkg"
  cp -R "$ROOT/$pkg/src" "$OUT/chaoslab-plugins/$pkg/"
  cp -R "$ROOT/$pkg/dist" "$OUT/chaoslab-plugins/$pkg/"
  cp -R "$ROOT/$pkg/.config" "$OUT/chaoslab-plugins/$pkg/"
  cp "$ROOT/$pkg/package.json" "$ROOT/$pkg/package-lock.json" "$ROOT/$pkg/tsconfig.json" "$ROOT/$pkg/jest.config.js" "$ROOT/$pkg/jest-setup.js" "$ROOT/$pkg/eslint.config.mjs" "$ROOT/$pkg/README.md" "$OUT/chaoslab-plugins/$pkg/"
done

cp -R "$ROOT/plugins" "$OUT/chaoslab-plugins/"
cp -R "$ROOT/server" "$OUT/chaoslab-plugins/"
rm -rf "$OUT/chaoslab-plugins/server/node_modules"
cp -R "$ROOT/grafana" "$OUT/chaoslab-plugins/"
rm -rf "$OUT/chaoslab-plugins/grafana/data" "$OUT/chaoslab-plugins/grafana/logs"
cp -R "$ROOT/scripts" "$OUT/chaoslab-plugins/"
cp "$ROOT/docker-compose.yml" "$ROOT/README.md" "$OUT/chaoslab-plugins/"
if [ -d "$ROOT/docs" ]; then
  cp -R "$ROOT/docs" "$OUT/chaoslab-plugins/"
fi

rm -f "$ROOT/chaoslab-submission.zip"
(cd "$OUT" && zip -rq "$ROOT/chaoslab-submission.zip" chaoslab-plugins)
echo "==> packaged $ROOT/chaoslab-submission.zip"
