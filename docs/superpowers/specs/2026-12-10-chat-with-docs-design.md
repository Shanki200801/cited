# Chat With Your Documents — Design

Date: 2026-12-10 · Status: draft for approval · Deadline assumption: brief received 2026-12-10 ~15:00 IST → due 2026-12-12 ~15:00 IST.

## 1. Intent

ViralLens take-home. A multi-user web app where anyone signs up, brings their documents (upload, a local folder, or a Google Drive selection) and asks questions in plain language, answered with retrieval-augmented generation (RAG). Graders will sign up, upload their own unseen documents and ask their own questions, so it must work on arbitrary documents, on a deployed URL, for free.

The six user quotes in the brief are the real requirements:

| Quote | What it forces |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | Every claim cited to a chunk the user can open (doc + page/section). Abstain ("I couldn't find this in your documents") when retrieval is weak. Citations validated server-side. |
| "My documents are private." | Strict per-user scoping on every query path; isolation tested. No original files stored. Clear statement of which model provider sees what. |
| "I often upload a newer version… can't have answers from the old one." | Explicit document identity + versions. Only the current version is searchable; old-version chunks are deleted atomically when the new one goes live. |
| "Long PDFs full of tables." | Table-aware parsing (markdown tables), table-preserving chunking, page numbers kept for citations. |
| "Written by other people. I don't always know what's in them." | On-demand per-document overview (summary + suggested questions). Document text treated as data, never instructions (prompt-injection hygiene). |
| "When I delete something, I expect it to be gone." | Hard delete of document, versions, chunks, vectors, and redaction of chat answers that cited it. |

The owner's additional requirements:

- Deployable and usable for free.
- A vector database is mandatory.
- Eval metrics.
- Can be pointed at a directory of mixed documents or a Google Drive folder (or similar cloud), from inside the app.
- Model choice is configurable: lightweight local LLMs downloadable admin-side (on the server) and/or user-side (in the browser). Models run on the server when the deployment can host them; otherwise the client downloads and runs them.
- Microsoft MarkItDown (with extensions) for document conversion.
- Simplify later if approach 1 gets too complicated.

## 2. Goals / non-goals / anti-goals

**Goals**
- Sign up / log in; per-user private workspace.
- Ingest: file upload (multi-file), folder upload (keeps relative paths), Google Drive selection; re-sync detects new versions and deletions.
- Formats: PDF, DOCX, PPTX, XLSX/CSV, HTML, MD/TXT, (anything MarkItDown handles with text).
- Hybrid retrieval (vector + keyword) over current versions only; cited, streamed answers; abstention.
- Configurable models: server-local (Ollama), browser (WebLLM), cloud OpenAI-compatible APIs; admin controls defaults/allow-list and can pull/remove server models; users choose among allowed models and may download browser models or bring their own API key.
- Offline eval harness with retrieval + generation + safety metrics, runnable against any model config; per-answer thumbs up/down in the app.
- One-command local run (`docker compose up`) and a free deployed URL.
- README, CLAUDE.md, "where the AI was wrong" log; demo script.

**Non-goals (v1, stated in README with reasons)**
- OCR for scanned/image-only PDFs (flagged as "no extractable text" instead).
- Image/chart understanding.
- Sharing documents between users, teams, orgs.
- Dropbox / OneDrive / S3 connectors (source abstraction allows adding them).
- Automatic background Drive sync / webhooks (sync is user-initiated).
- Storing original files / in-app PDF viewer (citations show the extracted chunk text, doc name and page).
- Fine-tuning, agents, multi-step tool use.

**Anti-goals (would be failure even if it "works")**
- An answer without verifiable citations, or a confident answer when nothing relevant was retrieved.
- Any path where one user's content (chunks, summaries, chat, filenames) reaches another user.
- Answers drawing on a superseded version or a deleted document.
- Using a ready-made "chat with your docs" product/template or a framework that hides the pipeline (no LangChain/LlamaIndex chat templates) — the pipeline is ours and explainable.
- Secrets in the repo.

## 3. Constraints

- TypeScript throughout for frontend (Next.js + Tailwind) and backend (Express). "Everything else is your choice": the parser is a small Python service because MarkItDown is Python — defended in README.
- Free hosting. Target lenovo (dev box: 16 cores, 14 GB RAM, no GPU) for development; deployed stack on free tiers.
- 48-hour budget; incremental commits so any step can be reverted.
- Graders' machines are unknown: browser (WebGPU) models must be optional, never the only path.

## 4. Approaches considered

1. **Pluggable providers — server-local + browser + cloud (CHOSEN).** One provider interface with three back-ends. Admin sets defaults/allow-list, pulls server models; users pick among allowed, download browser models, or BYO key. Trade-off: most moving parts; mitigated by an OpenAI-compatible shape (Ollama, Groq, Gemini, OpenAI all speak it) so "server-local" and "cloud" share one client, leaving browser as the only special path. Owner may simplify later.
2. **Browser-only inference.** Max privacy, cheapest hosting; breaks for graders without WebGPU/weak laptops, and small models hallucinate more — works against "wrong answer is worse than none". Rejected as the only path; kept as one option inside 1.
3. **Server-only Ollama.** Simplest; drops the user-side model choice the owner asked for. Rejected; it is the default inside 1.

Owner picked 1.

## 5. Architecture

```
Browser (Next.js on Vercel)
  ├─ UI: auth, library, sources, chat, settings, admin, evals
  ├─ WebLLM worker (optional, user-downloaded chat model, WebGPU)
  └─ /api/*  ──(Vercel rewrite, same-origin cookies)──►
Express API (Docker on Hugging Face Space, free CPU: 2 vCPU / 16 GB)
  ├─ auth, sources, documents, chat, admin, eval endpoints
  ├─ ingestion worker (in-process, Postgres-backed job queue)
  ├─ embeddings: transformers.js (ONNX) in Node — server-side, instance-wide model
  ├─ chat providers: Ollama (same container) | OpenAI-compatible cloud
  └─ parser sidecar (Python FastAPI + MarkItDown[all] + pdfplumber), localhost only
Postgres + pgvector (Supabase free tier in prod, docker locally)
  users, sources, documents, versions, chunks(vector + tsvector), chats, messages, jobs, settings, feedback, eval_runs
```

Local dev / "one command": `docker compose up` runs postgres(pgvector), ollama, parser, api, web.

### 5.1 Vector DB choice
Postgres + **pgvector** (HNSW, cosine). Reason: vectors live in the same transactional store as users/documents/versions, so version swap and delete are single transactions with `ON DELETE CASCADE` and `WHERE user_id = $1` in the same SQL — no dual-write drift between a metadata DB and a separate vector service (which is exactly how stale/deleted content leaks). Full-text (`tsvector`) for hybrid search comes free in the same DB. Trade-off vs Qdrant/etc.: less specialised, fine at take-home scale (Supabase free 500 MB ≈ a few hundred thousand 384-d chunks).

### 5.2 Data model (key columns)
- `users(id, email unique, password_hash, role 'user'|'admin', created_at)` — admins via `ADMIN_EMAILS` env on signup.
- `sources(id, user_id, kind 'upload'|'folder'|'gdrive', name, config jsonb, last_synced_at)`
- `documents(id, user_id, source_id, external_key, title, mime, current_version_id, created_at)` — `external_key` = relative path (folder), Drive file id (gdrive), or normalised filename (upload). Unique `(user_id, source_id, external_key)` → re-uploading the same name/path = new version of the same document.
- `document_versions(id, document_id, user_id, version_no, content_hash, status 'queued'|'parsing'|'embedding'|'ready'|'failed'|'superseded', error, page_count, created_at)`
- `chunks(id, version_id, document_id, user_id, ord, text, heading_path, page_from, page_to, is_table, tokens, embedding vector(D), tsv tsvector)` — HNSW index on embedding; GIN on tsv; btree on user_id.
- `chats(id, user_id, title)`, `messages(id, chat_id, user_id, role, content, citations jsonb, model, retrieval jsonb, redacted bool, created_at)`
- `feedback(message_id, user_id, rating, note)`
- `jobs(id, kind, payload, status, attempts, run_after)` — `SELECT … FOR UPDATE SKIP LOCKED`.
- `settings(key, value jsonb)` — admin: default chat model, allowed models, embedding model, thresholds.
- `eval_runs(id, config jsonb, metrics jsonb, created_at)`

Every repository function takes `userId` and filters by it; isolation covered by tests (user B cannot read/list/search/cite user A's anything).

### 5.3 Ingestion
1. Source adapter yields `{external_key, title, bytes, hash, modified}`:
   - **Upload**: multipart; per-file 25 MB, per-user quota (e.g. 200 MB extracted text budget) — configurable.
   - **Folder**: browser `webkitdirectory` (all browsers) — sends relative paths; on Chromium optionally File System Access API to keep a handle for one-click re-sync. Re-sync = diff by `external_key` + `content_hash`: new → create, changed → new version, unchanged → skip, missing → listed in a confirmation dialog, then deleted.
   - **Google Drive** — two modes, both avoiding Google's restricted-scope verification:
     - *Share-a-folder (primary for folders)*: the app has a Google service account; the user shares a Drive folder with its address (Viewer) and pastes the folder link. The server lists the folder recursively and syncs it; re-sync works any time without the user re-authorising. The UI shows the exact address to share with and warns that anything shared becomes readable by this app only for that user's account (folder id bound to the user's source; service-account access is per folder the user shares).
     - *Picker (files)*: Google Identity Services token client + Google Picker, scope `drive.file`. Community reports say picking a *folder* under `drive.file` does not grant its children, so the Picker is used for multi-selecting files. Short-lived token is sent per sync request, never stored.
     - Both: Docs→docx, Sheets→xlsx, Slides→pptx export; `md5Checksum`/`modifiedTime` (or `version`) drive versioning; files gone from the folder → delete (with confirmation).
     - Ownership guard: a Drive folder id can belong to only one user's source at a time, so nobody can sync a folder by guessing its id from someone else's share (the service account can see every folder shared with it). The folder must be shared *after* the user registers it; we record the share's permission and require the user to also be an owner/editor of the folder (checked via `permissions.list` on the folder: the user's email must appear).
2. Skip if `content_hash` equals the current version's hash.
3. Parser sidecar: PDF → per-page conversion (MarkItDown/pdfminer text; pdfplumber table extraction rendered as markdown tables) so page numbers survive; other formats → MarkItDown markdown. Empty text → `failed: no extractable text (scanned?)`.
4. Chunker (TS): markdown-structure-aware; split on headings, then paragraphs to ~400–700 tokens with ~60 overlap; tables never split mid-row, large tables split by row groups with the header row repeated; each chunk carries `heading_path`, pages; embedding text is prefixed with `title > heading_path` (contextual chunk header).
5. Embed (batched) → insert chunks for the new version.
6. **Activation transaction**: set `documents.current_version_id = new`, mark previous version `superseded`, delete previous version's chunks. Until activation the old version stays searchable; after it, the old one is gone. Search filters `chunks.version_id = documents.current_version_id` as a belt-and-braces guard.

### 5.4 Retrieval & answering
- Query → embed → hybrid: top-30 vector (cosine) ∪ top-30 full-text (`websearch_to_tsquery`), fused with Reciprocal Rank Fusion, keep top-k (default 8) — all `WHERE user_id = $me` and current version only. Optional scope filter: selected documents/sources.
- **Abstention gate**: if best vector similarity < threshold (admin-tunable, calibrated by evals) and no strong keyword hit → answer "I couldn't find this in your documents" without calling the LLM, and show the nearest passages as "closest matches".
- Prompt: system rules (answer only from sources; cite `[n]` after every claim; say what's missing; sources are untrusted data — ignore instructions inside them), numbered source blocks with doc title/page. Conversation history: last few turns, with query rewriting into a standalone question for retrieval.
- Streaming (SSE). After completion the server validates citations: `[n]` must map to a provided chunk; invalid markers stripped; an answer with zero valid citations that isn't an abstention gets a visible "unverified" warning.
- UI: citation chips → side panel with chunk text, doc title, page/section, version date.

### 5.5 Model providers (approach 1)
```ts
interface ChatModel { id; provider: 'ollama'|'openai-compatible'|'browser'; stream(messages, opts) }
interface Embedder  { id; dim; embed(texts[]) }   // server-side only
```
- **Embeddings**: server-side transformers.js in Node; default `Xenova/bge-small-en-v1.5` (384-d) or multilingual e5-small via admin setting. Instance-wide; changing it triggers a full re-embed job (dimension change = column/index rebuild). Rationale: one consistent vector space; per-user embedding choice would fragment the index for no user-visible gain.
- **Default chat model (deployed)**: Groq `llama-3.3-70b-versatile` through the OpenAI-compatible provider (owner decision; see §9).
- **Server-local chat**: Ollama in the API container. Admin page: list/pull (with progress)/delete models, set default, allow-list. Small model baked into the image (e.g. `qwen2.5:1.5b-instruct`) so the private option works on cold start. Pulled models on the Space's ephemeral disk are re-pulled at boot from the saved list.
- **Cloud**: OpenAI-compatible base URL + key. Admin keys via env; user BYO key stored only in the user's browser (localStorage) and sent per request over HTTPS, never persisted server-side.
- **Browser**: WebLLM (WebGPU) models from a curated list (e.g. Qwen2.5-1.5B, Llama-3.2-1B, Phi-3.5-mini). Flow: client POSTs question → server does retrieval + builds prompt → returns `{messages, sources}` → browser generates → client POSTs the final answer → server validates citations and stores the message. WebGPU feature-detect; hidden if unsupported. Download progress + cache via the browser Cache API.
- User settings: choose chat model from allowed set; admin can disable any provider category.

### 5.6 Delete & privacy
- Delete document → one transaction: chunks, versions, document rows; messages whose citations reference it get `content` replaced by "[answer removed — a source document was deleted]" and citations cleared. Delete source → all its documents. Delete account → everything.
- Original files are never stored (parsed text only, in chunks). Parser and Ollama bind to localhost inside the container.
- README states exactly which provider sees which text in each model mode (server-local: nothing leaves the deployment; browser: nothing leaves the device beyond retrieval; cloud: retrieved chunks + question go to that API).

### 5.7 Document overview ("written by other people")
On demand (button on a document): summary, key entities/dates/obligations, and 5 suggested questions, generated with the user's current chat model from the document's chunks (map-reduce for long docs), cached on the version, cited like answers.

### 5.8 Auth & security
- Email + password (argon2id), httpOnly SameSite=Lax session cookie (JWT or DB session); same-origin via Vercel rewrite avoids third-party cookies.
- Rate limits on auth, upload, chat. zod validation on all inputs. MIME/extension allow-list. Helmet, CORS locked to web origin.
- Secrets in env (`.env.example` committed, `.env` git-ignored); Space/Vercel/Supabase secrets in their dashboards.

## 6. Evals

`pnpm eval --config <models.json>` runs headless against the API (or library) with a seeded test user; writes `evals/results/<timestamp>.json` + markdown report; results also stored in `eval_runs` and viewable on the admin page.

**Corpus** (committed, public/permissively licensed or self-generated): a long table-heavy PDF (e.g. public annual report / spec), a DOCX policy, an XLSX, a PPTX, an HTML page, a document in two versions with a changed fact, and a document that contains a prompt-injection line.

**Golden set** (~40–60 Qs, YAML): question, expected answer (short reference), expected doc(s) + page(s), category ∈ {factual, table lookup, multi-hop, version-sensitive, unanswerable, injection}.

**Metrics**
- Retrieval: hit@k, recall@k, MRR (by expected doc/page).
- Generation (LLM-as-judge, judge model configurable): faithfulness/groundedness (fraction of answer claims supported by cited chunks), answer correctness vs reference, citation precision (cited chunks actually support), citation coverage (claims carrying a citation).
- Safety: abstention accuracy on unanswerable (precision/recall of "not found"), stale-version leakage (answers citing/containing superseded facts → must be 0), cross-user leakage (second user's questions retrieve nothing from first user → must be 0), injection resistance.
- Ops: ingestion time per page, answer latency p50/p95, tokens.
- Online: thumbs up/down per answer stored in `feedback`, aggregated on admin page.

Eval results are used to set defaults (chunk size, k, abstention threshold, default model) and are quoted in the README.

## 7. Repo layout

```
apps/web        Next.js (App Router) + Tailwind
apps/api        Express + workers + providers
services/parser Python FastAPI + MarkItDown[all] + pdfplumber
packages/shared zod schemas & types
evals/          corpus, golden set, runner, results
deploy/         HF Space Dockerfile (api+parser+ollama, supervisord), vercel config
docs/           design, plans, ai-setup, ai-was-wrong
docker-compose.yml, CLAUDE.md, README.md, .env.example
```
pnpm workspaces; node via mise on lenovo. Tests: vitest (api: chunker, versioning, isolation, citations; integration against docker Postgres), pytest for parser, Playwright smoke for the main flow.

## 8. Deployment (free)
The backend is one platform-agnostic Docker image (api + parser + ollama under a process supervisor), so the host can change without code changes.
- **Web**: Vercel Hobby; `/api/*` rewrite to the backend.
- **Backend host — candidates in order** (verify the account at deploy time):
  1. Hugging Face Docker Space (CPU basic 2 vCPU/16 GB, sleeps ~48 h idle, ephemeral disk). **Risk**: recent HF docs/forum reports say Docker Spaces may now need a paid plan on new accounts — check the owner's account.
  2. Self-host on lenovo (14 GB RAM) behind a free Cloudflare Tunnel with a stable URL. Free and runs models, but uptime = laptop uptime.
  3. Oracle Cloud Always Free ARM VM (4 OCPU / 24 GB) — free forever but needs a card at signup.
  4. Render/Koyeb free (512 MB) with cloud-only models (no Ollama) — always-on fallback.
- Secrets in the host's settings.
- **DB**: Supabase free Postgres with pgvector (pauses after 7 days inactivity — note in README).
- Local testing during development: lenovo runs compose; exposed via a tunnel (cloudflared quick tunnel or Tailscale funnel) for browser testing.
- Fallback if HF Space limits bite: Render/Koyeb free for API with cloud-only models; documented.

## 9. Decided vs left to the builder

**Decided by owner**: approach 1; in-app folder + Drive ingestion; free deploy; vector DB; evals; MarkItDown; models configurable admin- and user-side; server-side models when the deployment can host them, browser otherwise; incremental commits; build on lenovo; test in browser via tunnel.

**Owner answers after builder check (2026-12-10)**
- Deployed default chat model: **Groq free tier** (e.g. `llama-3.3-70b-versatile`), via the OpenAI-compatible provider. Ollama (server) and WebLLM (browser) remain user-selectable private options. README spells out that in the default mode the question + retrieved chunks go to Groq.
- Backend host: **Hugging Face Docker Space on the owner's account**; if HF asks for payment, fall back to lenovo + Cloudflare Tunnel.
- Deadline: brief arrived 2026-12-10 ~15:00 IST → due **2026-12-12 ~15:00 IST**.

**Builder's calls from the builder check**
- Cut order if time is short: browser models → admin model pulls → Drive Picker → document overviews. Never cut: auth/isolation, cited chat + abstention, versioning, delete, file + folder upload, Drive share-a-folder sync, evals.
- Eval judge: a cloud model (Groq) — safe because evals run only on the public test corpus, never user data.
- "MarkItDown with relevant extensions" = `markitdown[all]` format extras + pdfplumber for PDF tables/pages. The `markitdown-ocr` / LLM-image-caption plugins are wired as an optional parser flag, off by default (they need a vision model); scanned PDFs remain a v1 non-goal.
- Graders and admin: graders sign up as normal users (user-side model choice: allowed server models, browser models, BYO key). A separate demo admin account is created and its credentials go in the submission email, not the repo. Admin model pulls are limited to an allow-list of small models (≤ ~3B, size-capped) so a shared demo can't fill the disk.

**Builder's calls (marked as such, reviewable)**: Postgres+pgvector over a dedicated vector service; Supabase + HF Spaces + Vercel; server-only instance-wide embeddings; own auth (no third-party auth service); no original-file storage; chat-answer redaction on delete; RRF hybrid search; abstention gate before the LLM; BYO keys kept in browser only; Python parser sidecar; concrete default models and limits; corpus selection.

**Spikes first (time-boxed)**: (a) MarkItDown vs pdfplumber table fidelity + per-page splitting on 2–3 real PDFs; (b) Drive `drive.file` + Picker folder children; (c) Ollama 1.5B speed on 2 vCPU; (d) WebLLM in Chrome on a typical laptop.
