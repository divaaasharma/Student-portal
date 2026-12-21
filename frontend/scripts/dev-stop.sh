#!/usr/bin/env bash
# Stop local student portal dev servers on 8000 (API) and 3000 (Vite).
set -euo pipefail
for PORT in 8000 3000; do
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "${PORT}/tcp" 2>/dev/null || true
    continue
  fi
  if command -v ss >/dev/null 2>&1; then
    PID=$(ss -tlnp 2>/dev/null | awk -v p=":${PORT}" '$0 ~ p { if (match($0, /pid=([0-9]+)/, m)) print m[1]; exit }')
    if [[ -n "${PID:-}" ]]; then
      kill "$PID" 2>/dev/null || true
      echo "Stopped process $PID on port $PORT"
    fi
  fi
done
echo "Ports 8000 and 3000 should be free. Start again with: npm run dev:all"