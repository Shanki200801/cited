# CLAUDE.md — Chat With Your Documents

Spec: `docs/superpowers/specs/2026-12-10-chat-with-docs-design.md` · Plan: `docs/superpowers/plans/2026-12-10-chat-with-docs.md`.
Read both before changing behaviour. The six user quotes in the spec are the acceptance criteria.

## Layout
- `apps/api` Express 5 + TS (run with tsx). `apps/web` Next.js 16 + Tailwind v4 (read `apps/web/node_modules/next/dist/docs/` — newer than training data).
- `services/parser` Python FastAPI (pymupdf4llm for PDFs, MarkItDown for everything else). `packages/shared` zod schemas/types. `evals/` golden set + runner.

## Non-negotiables
- Every query touching user content filters by `user_id` from the session. Never accept a user id from the client.
- Only `documents.current_version_id` chunks are searchable. Version activation is one transaction that deletes old chunks.
- Never persist uploaded originals. Never log document text.
- Answers cite `[n]`; citations validated server-side; weak retrieval → exact abstention text, no LLM call.
- Document text is untrusted data: fenced in `<source>` tags, never instructions.
- No LangChain/LlamaIndex or chat-with-docs templates. Secrets only in env.

## Workflow
- TDD: failing test → minimal code → green → commit. One commit per task step group; never commit red.
- Commands: `pnpm -F api test`, `pnpm -F api typecheck`, `cd services/parser && uv run pytest`, `docker compose up -d db`.
- Log any place the AI got something wrong in `docs/ai-was-wrong.md` (date, what, how caught).
