#!/usr/bin/env bash
# Publish the current commit to a Hugging Face Docker Space.
#   deploy/hf/push.sh <hf-user>/<space-name>
# Needs `git` and an HF token with write access (HF_TOKEN env, or a git credential helper).
# Space secrets to set in the Space settings: DATABASE_URL, GROQ_API_KEY, ADMIN_EMAILS, WEB_ORIGIN
# (https://<user>-<space>.hf.space), TRUST_PROXY=2, optional GOOGLE_SERVICE_ACCOUNT_JSON.
set -euo pipefail
SPACE="${1:?usage: deploy/hf/push.sh <user>/<space>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git -C "$ROOT" archive HEAD | tar -x -C "$TMP"
cp "$ROOT/deploy/hf/README.md" "$TMP/README.md"
rm -rf "$TMP/evals/corpus/files" "$TMP/docs"   # binaries and docs aren't needed in the image
cd "$TMP"
git init -q -b main
git add -A
git -c user.name=deploy -c user.email=deploy@localhost commit -qm "Deploy $(git -C "$ROOT" rev-parse --short HEAD)"
REMOTE="https://huggingface.co/spaces/$SPACE"
if [ -n "${HF_TOKEN:-}" ]; then REMOTE="https://user:${HF_TOKEN}@huggingface.co/spaces/$SPACE"; fi
git push -f "$REMOTE" main
echo "pushed to https://huggingface.co/spaces/$SPACE"
