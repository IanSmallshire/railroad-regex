#!/usr/bin/env bash
# Serve the page on the LAN. Usage: ./serve.sh [PORT] [BIND]   (defaults: 9081 on all interfaces)
# Sent with Cache-Control: no-cache, so a browser always checks for a newer page and scripts (no stale copies).
set -euo pipefail
cd "$(dirname "$0")"
exec python3 -c '
import http.server, sys
class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()
port, bind = int(sys.argv[1]), sys.argv[2]
print(f"Serving on http://{bind}:{port}/", flush=True)
http.server.ThreadingHTTPServer((bind, port), NoCache).serve_forever()
' "${1:-9081}" "${2:-0.0.0.0}"
