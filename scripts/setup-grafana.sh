#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VER="13.2.4"
DL_DIR="$ROOT/.grafana-dl"

if [ -x "$DL_DIR/grafana-$VER/bin/grafana" ]; then
  echo "Grafana $VER already present in $DL_DIR/grafana-$VER"
  exit 0
fi

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"
case "$ARCH" in
  arm64|aarch64) ARCH="arm64" ;;
  x86_64) ARCH="amd64" ;;
  *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;;
esac

URL="https://dl.grafana.com/oss/release/grafana-${VER}.${OS}-${ARCH}.tar.gz"
mkdir -p "$DL_DIR"
echo "==> downloading $URL"
curl -fSL -o "$DL_DIR/grafana.tar.gz" "$URL"
tar -xzf "$DL_DIR/grafana.tar.gz" -C "$DL_DIR"
rm -f "$DL_DIR/grafana.tar.gz"
echo "==> extracted Grafana $VER to $DL_DIR/grafana-$VER"
