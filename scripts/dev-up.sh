#!/usr/bin/env bash
# Starts db/parser/ollama in Docker and api + web (production build) on the host. Logs in .run/
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RUN="$ROOT/.run"
mkdir -p "$RUN"
cd "$ROOT"
docker compose up -d db parser ollama >/dev/null
for name in api web; do
  if [ -f "$RUN/$name.pid" ] && kill -0 "$(cat "$RUN/$name.pid")" 2>/dev/null; then
    pkill -P "$(cat "$RUN/$name.pid")" 2>/dev/null || true
    kill "$(cat "$RUN/$name.pid")" 2>/dev/null || true
    sleep 1
  fi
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
