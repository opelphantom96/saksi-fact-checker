#!/usr/bin/env bash
# SAKSI keep-alive — Day 3. Restart the local Node server if port 3000 dies
# (the VM has killed it before on restart). Read-only watchdog: never
# touches jobs, never deploys, never claims anything. Run under nohup.
#   nohup bash tools/keep-alive.sh >> keep-alive.log 2>&1 &
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1
log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >> "$ROOT/keep-alive.log"; }
log "keep-alive started (pid $$)"
while true; do
  if ! (command -v ss >/dev/null && ss -ltn 2>/dev/null | grep -q ":3000 ") \
     && ! curl -sf --max-time 5 http://localhost:3000/api/health >/dev/null 2>&1; then
    log "port 3000 down — restarting server"
    # Kill any stale node holding the port first (only our own dist/server.js).
    pkill -f "node dist/server.js" 2>/dev/null
    sleep 2
    (nohup node dist/server.js >> "$ROOT/server.log" 2>&1 &)
    sleep 5
    if curl -sf --max-time 5 http://localhost:3000/api/health >/dev/null 2>&1; then
      log "server back up"
    else
      log "server restart FAILED — will retry in 60s"
    fi
  fi
  sleep 60
done
