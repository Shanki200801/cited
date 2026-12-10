# All-in-one image: web (Next.js) on $PORT, api on 127.0.0.1:4000, parser on 127.0.0.1:8001.
# Postgres + pgvector is external (DATABASE_URL). Used by the Hugging Face Space and `docker compose --profile app`.
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates supervisor curl \
  && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
RUN corepack enable && corepack prepare pnpm@10 --activate

ENV UV_PYTHON_INSTALL_DIR=/opt/python UV_LINK_MODE=copy
WORKDIR /app

# Parser (Python): dependencies first for layer caching.
COPY services/parser/pyproject.toml services/parser/uv.lock services/parser/.python-version services/parser/
RUN cd services/parser && uv sync --frozen --no-dev
COPY services/parser/app services/parser/app

# Node workspace dependencies.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY evals/package.json evals/
RUN pnpm install --frozen-lockfile

COPY packages packages
COPY apps apps
# Rewrites are resolved at build time: the web server proxies /api to the api in the same container.
RUN cd apps/web && API_ORIGIN=http://127.0.0.1:4000 NODE_ENV=production pnpm build

ENV MODELS_DIR=/app/.models
RUN cd apps/api && node_modules/.bin/tsx src/embed/warm.ts

COPY deploy/supervisord.conf /etc/supervisor/conf.d/cited.conf
# Hugging Face runs containers as uid 1000 (the `node` user here).
RUN mkdir -p /tmp/cited && chown -R node:node /app/.models /tmp/cited
USER node

ENV NODE_ENV=production PORT=7860 PARSER_URL=http://127.0.0.1:8001 HF_HUB_OFFLINE=0
EXPOSE 7860
CMD ["supervisord", "-n", "-c", "/etc/supervisor/conf.d/cited.conf"]
