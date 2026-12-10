#!/usr/bin/env bash
# Self-host on any Linux box with Docker: build the all-in-one image, run it with restart-always,
# and (optionally) publish it over HTTPS with Tailscale Funnel.
#
# Reads from .env:  PROD_DATABASE_URL (Postgres with pgvector, e.g. Neon), GROQ_API_KEY,
#                   PROD_ADMIN_EMAILS, PUBLIC_URL (https://host.example), optional GOOGLE_* vars.
# Ollama (optional) is reached on the host at :11434 (`docker compose up -d ollama`).
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
: "${PROD_DATABASE_URL:?set PROD_DATABASE_URL in .env}" "${PUBLIC_URL:?set PUBLIC_URL in .env}"

docker build -t cited:latest .
docker rm -f cited >/dev/null 2>&1 || true
docker run -d --name cited --restart unless-stopped \
  -p 127.0.0.1:7860:7860 \
  --add-host=host.docker.internal:host-gateway \
  -e DATABASE_URL="$PROD_DATABASE_URL" \
  -e GROQ_API_KEY="${GROQ_API_KEY:-}" \
  -e ADMIN_EMAILS="${PROD_ADMIN_EMAILS:-}" \
  -e WEB_ORIGIN="$PUBLIC_URL" \
  -e OLLAMA_URL=http://host.docker.internal:11434 \
  -e TRUST_PROXY="${PROD_TRUST_PROXY:-2}" \
  -e GOOGLE_SERVICE_ACCOUNT_JSON="${GOOGLE_SERVICE_ACCOUNT_JSON:-}" \
  -e GOOGLE_PICKER_CLIENT_ID="${GOOGLE_PICKER_CLIENT_ID:-}" \
  -e GOOGLE_PICKER_API_KEY="${GOOGLE_PICKER_API_KEY:-}" \
  cited:latest >/dev/null

for _ in $(seq 1 60); do curl -fs localhost:7860/api/health >/dev/null && break; sleep 2; done
curl -fs localhost:7860/api/health >/dev/null && echo "cited is up on :7860"
if [ "${FUNNEL:-0}" = 1 ]; then tailscale funnel --bg 7860; fi
echo "public URL: $PUBLIC_URL"
