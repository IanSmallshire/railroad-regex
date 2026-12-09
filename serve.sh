#!/usr/bin/env bash
# Serve the page on the LAN. Usage: ./serve.sh [PORT] [BIND]   (defaults: 9081 on all interfaces)
set -euo pipefail
cd "$(dirname "$0")"
exec python3 -m http.server "${1:-9081}" --bind "${2:-0.0.0.0}"
