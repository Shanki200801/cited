#!/usr/bin/env bash
# Starts db/parser/ollama in Docker and api + web (production build) on the host. Logs in .run/
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
mkdir -p "$RUN"
cd "$ROOT"
docker compose --profile dev up -d db parser ollama ollama-init >/dev/null
for name in api web; do
  # Each server runs in its own session (setsid), so kill the whole group: pnpm -> sh -> node.
  if [ -f "$RUN/$name.pid" ]; then kill -- "-$(cat "$RUN/$name.pid")" 2>/dev/null || true; fi
done
for port in 4000 3000; do
  for _ in 1 2 3 4 5 6 7 8 9 10; do ss -ltn "sport = :$port" | grep -q LISTEN || break; sleep 1; done
  if ss -ltn "sport = :$port" | grep -q LISTEN; then echo "port $port still in use; stop that process first" >&2; exit 1; fi
done
set -a; source "$ROOT/.env"; set +a
cd "$ROOT/apps/api"
setsid nohup pnpm start > "$RUN/api.log" 2>&1 < /dev/null &
echo $! > "$RUN/api.pid"
cd "$ROOT/apps/web"
env -u NODE_ENV pnpm build > "$RUN/web-build.log" 2>&1
setsid nohup env -u NODE_ENV pnpm start -p 3000 > "$RUN/web.log" 2>&1 < /dev/null &
echo $! > "$RUN/web.pid"
echo "api pid $(cat "$RUN/api.pid"), web pid $(cat "$RUN/web.pid")"
