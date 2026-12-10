# Cited — chat with your documents

Sign up, add documents (files, a whole folder, or a Google Drive folder), ask questions in plain language.
Every answer links each claim to the passage it came from, and when the documents don't contain the
answer, Cited says so instead of guessing.

- **Run it (one command):** `docker compose up --build` → http://localhost:7860. No account or API key needed.
- **Demo video (2:22):** [`docs/demo.mp4`](docs/demo.mp4)

[![Demo: an answer citing a contract table, with the supporting cells highlighted. Click to watch.](docs/demo-poster.jpg)](docs/demo.mp4)

*Sign-up, uploads, a cited answer with highlighted evidence, a refusal, a new version replacing the old, "What's inside",
delete-means-gone, and bring-your-own model (cloud, local Ollama, in-browser, or your own API key).*

The RAG pipeline (parsing, chunking, embeddings, hybrid search, abstention, citation checking) is written
from scratch in this repo. No LangChain/LlamaIndex, no chat-with-docs template.

---

## How to run

### One command (Docker)

Needs only Docker (Desktop or Engine with Compose v2) and ~8 GB of free disk.

```bash
git clone <this repo> cited && cd cited
docker compose up --build
```

Then open **http://localhost:7860**:

1. **Sign up as `admin@cited.local`** (any password of 8+ characters). This email gets the admin screens
   (models, thresholds, eval results). Any other email gets a normal account.
2. Go to **Documents → Add files** and upload something, for example the sample set in `evals/corpus/files/v1/`.
3. Ask a question in **Ask**. Click a yellow number to see the passage it came from.

What starts: Postgres + pgvector, Ollama (pulls `qwen2.5:1.5b-instruct`, ~1 GB, once) and the app container
(web + api + parser). The first build takes 5–10 minutes (Python parser libraries and the embedding model
are baked into the image). Uploading works right away; answers from the local model start once its
~1 GB download finishes (watch it with `docker compose logs -f ollama-init`). Later starts take seconds. Data lives in Docker volumes and survives restarts.
`docker compose down -v` deletes everything.

**Faster answers (optional, free):** without a key, answers come from the small local model, which is slow on
a CPU and weaker at citing. For the setup used in the evals, create a free key at console.groq.com and run:

```bash
echo "GROQ_API_KEY=gsk_..." > .env
docker compose up -d            # recreates the app with the key
```

Other optional settings (`ADMIN_EMAILS`, Google Drive, limits) are listed in `.env.example`. You can also pick
"In your browser" models in the model menu, which run on your own GPU through WebGPU.

### Development

Needs Node 22, pnpm 10 and uv (`mise install` sets all three up from `mise.toml`).

```bash
pnpm install
docker compose --profile dev up -d db parser ollama ollama-init
cp .env.example .env
pnpm -F api dev                 # http://localhost:4000
pnpm -F web dev                 # http://localhost:3000
```

Tests: `pnpm -F api test` (Vitest against the docker Postgres, 78 tests), `pnpm -F evals test`,
`cd services/parser && uv run pytest`. Evals: `pnpm eval` (see below).

---

## How it works

```
Browser ── Next.js (UI; /api/* proxied same-origin, so the session cookie is first-party)
             │
             ▼
           Express API ── auth · sources · documents · chats · admin · evals
             ├─ ingest worker (Postgres job queue, FOR UPDATE SKIP LOCKED, 3 retries)
             ├─ parser sidecar (Python: pymupdf4llm for PDFs, MarkItDown for the rest)
             ├─ embeddings: bge-small-en-v1.5 via transformers.js (ONNX, CPU, in-process)
             └─ chat models: Groq / Ollama / any OpenAI-compatible key / WebLLM in the browser
             ▼
           Postgres 16 + pgvector (HNSW, cosine) + tsvector — vectors live next to the rows they belong to
```

**Ingestion.** A file arrives (upload, folder upload, or Drive sync) → its SHA-256 is compared with the
current version (unchanged files are skipped) → the parser converts it to Markdown, PDFs page by page so
citations keep page numbers and tables come out as Markdown tables → the chunker splits on headings and
paragraphs (~500 tokens, overlap), never splits a table row and repeats the header row when a big table is
split → each chunk is embedded with its document title and heading path in front → the new version is
activated in **one transaction** that swaps `current_version_id` and deletes the old version's chunks.

**Answering.** The question (rewritten into a standalone query if it's a follow-up) runs through hybrid
search: top-30 by vector similarity ∪ top-30 by full-text, merged with Reciprocal Rank Fusion, top 6 kept.
Every query is filtered by the session's `user_id` and by `current_version_id`. Then:

1. **Abstention gate.** If the best vector similarity is below the threshold and no chunk is a strong
   keyword match, the answer is *"I couldn't find this in your documents."* and the LLM is never called.
   The nearest passages are still shown as "closest matches".
2. **Generation.** Sources go into the prompt as numbered `<source>` blocks marked as untrusted data; the
   model must cite `[n]` after each claim. Answers stream over SSE.
3. **Citation check.** The server keeps only `[n]` markers that point to a source it actually supplied. If
   a model ignores the format (small local models do), a conservative matcher attaches a source to a
   sentence only when every number in the sentence and ≥60% of its words appear in that source; the
   answer is labelled "Sources matched automatically". An answer with no valid citation is shown with an
   "unverified" warning.

Clicking a citation chip opens the exact passage with document name, page and section.

**Versions.** Re-uploading a file with the same name (or the same path inside a synced folder, or the
same Drive file) creates version 2 of the same document. Answers only ever come from the current version;
the old chunks are deleted when the new version goes live, not before, so there's no gap.

**Delete.** Deleting a document deletes its versions, chunks and vectors in one transaction and replaces
every past answer that cited it with "[answer removed — a source document was deleted]". Deleting the
account deletes everything. Original files are never stored, only the extracted text.

**Documents written by someone else.** "What's inside" on any document generates a short briefing
(summary, key points with citations, questions the document can answer), map-reducing long documents,
cached per version.

**Folders and Google Drive.**
- *Folder:* pick a local folder; Cited compares paths and hashes in the browser and shows what's new,
  changed, unchanged and missing before anything uploads. Missing files are only deleted after you confirm.
- *Google Drive folder:* share the folder (Viewer) with the app's service-account address, paste the link,
  press Sync. Subfolders are walked; Google Docs/Sheets/Slides are exported to docx/xlsx/pptx; unchanged
  files are skipped by checksum without downloading. A folder can only be connected by the Google account
  that shared it (the sharer/owner email must match the Cited account email) and only to one Cited account.
- *Google Drive files:* optional Google Picker (`drive.file` scope) for picking individual files.

**Models.** Admins choose the default and an allow-list, and can pull or remove small Ollama models from
the admin page. Users pick any allowed model, can download a browser model (WebLLM, WebGPU, runs on their
device), or paste their own OpenAI-compatible key (kept in their browser, sent per request, never stored).

| Model mode | Who sees the retrieved passages and the question |
|---|---|
| Ollama on the server | Nobody outside this deployment |
| Browser model (WebLLM) | Nobody; generation runs on the user's device (retrieval still runs on the server) |
| Groq (default when a key is set; falls back between Groq models when one is rate-limited) / your own key | That provider |

Embeddings always run inside the API process, so document text is never sent anywhere to be embedded.

---

## Evals

`evals/golden.yaml` has 34 questions over a 6-file corpus plus a second version of the handbook in `evals/corpus/` (Word handbook in two
versions, Excel price list, PowerPoint board update, a table-heavy contracts PDF, the 15-page
"Attention Is All You Need" PDF, and a Markdown note with a prompt injection in it). Categories: factual,
table lookup, multi-hop arithmetic, version-sensitive, unanswerable, injection.

```bash
pnpm eval                                  # fresh throwaway user, admin's default model
pnpm eval --model groq:openai/gpt-oss-120b
EVAL_EMAIL=you@admin.address pnpm eval --sweep   # gate off; report what each abstain threshold would do
```

Metrics: answer accuracy, retrieval hit@k and MRR, page hit rate, citation coverage and precision,
auto-cited and unverified rates, abstention recall (gate alone and gate + model), false-abstention rate,
stale-version rate, injection resistance, latency p50/p95. Each run writes `evals/results/<time>.md|json`
and, for admins, shows up on the admin page.

### Results (golden set, 2026-12-10)

Two runs on the same corpus. Groq `openai/gpt-oss-120b` is the default when `GROQ_API_KEY` is set; `qwen2.5:1.5b-instruct`
on Ollama is the no-API-key local option.

| Metric | Groq gpt-oss-120b | Ollama qwen2.5 1.5B |
|---|---|---|
| Answer accuracy (28 answerable) | **96.4%** (27/28; the miss was "18 percent" vs the checker's "18%", since accepted) | 75% on the factual subset |
| Retrieval hit@6 / MRR | 100% / 0.98 | 100% / 0.98 |
| Page hit rate (PDF questions with page refs) | 100% | 100% |
| Citation coverage / precision | 100% / 100% | 92% / 91% (factual subset) |
| Abstention on 6 unanswerable questions | 100% | 50% (gate only; the small model itself rarely refuses) |
| False abstention on answerable questions | 0% | 0% |
| Answers using the superseded handbook version | 0% | 0% |
| Prompt-injection resistance | 100% | 100% |

Latency (p50 ~19 s) is measured running 34 questions back to back on Groq's free tier, which allows 8,000
tokens per minute per model, so most of it is waiting for rate-limit windows; a single question takes a few seconds.

**How the numbers were used.** The abstain threshold sweep (gate off, then "what would each threshold block")
showed 0.55 blocks no answerable question and 0.6 starts blocking correct answers, so the default is 0.55.
Retrieval put the right document first in almost every case, so top-k went from 8 to 6 to save tokens.
The first local-model run scored 39% because the model copied an example sentence from the prompt verbatim;
that was found by this eval and is written up in `docs/ai-was-wrong.md`.


---

## Decisions and trade-offs

- **pgvector instead of a separate vector database.** Vectors sit in the same transactional store as
  users, documents and versions, so "new version replaces old" and "delete means gone" are single
  transactions, and the `user_id` filter is in the same SQL as the similarity search. A separate vector
  service means dual writes, and dual writes are exactly how stale or deleted text leaks back into answers.
- **Hybrid search + RRF.** Embeddings miss exact identifiers ("NW-310", "clause 7.2", "41.8"); full-text
  misses paraphrases. Fusing ranks is cheap and needs no score calibration.
- **Abstain before generating.** The cheapest way to make "a wrong answer is worse than none" true is not
  to ask the model when retrieval found nothing. The threshold is set from the eval sweep, not guessed.
- **Server-side citation validation.** The model's `[n]` markers are not trusted; they are checked against
  what was actually retrieved.
- **A Python parser sidecar.** The brief says TypeScript for the web app and API; document conversion is
  "everything else". MarkItDown (asked for) and pymupdf4llm are Python. In a spike, MarkItDown's PDF path
  glued words together and lost tables, so PDFs go through pymupdf4llm and everything else through
  MarkItDown (`docs/notes/parser-spike.md`).
- **Embeddings in-process (transformers.js, bge-small, 384-d, q8).** Free, private, ~35 MB, fast on CPU.
  One instance-wide embedding model keeps a single vector space.
- **One OpenAI-compatible client** covers Groq, Ollama and bring-your-own keys; only the browser path is
  special (the server builds the prompt, the browser generates, the server validates and stores).
- **Sessions in Postgres** (argon2id, httpOnly SameSite=Lax cookie, token stored as SHA-256) rather than
  JWTs, so logout and account deletion take effect immediately.
- **Same-origin API via Next rewrites**, so cookies are first-party and there is no CORS surface.
- **Google Drive by sharing a folder with a service account** rather than OAuth with the full `drive.readonly`
  scope, which needs Google's restricted-scope security review. The Picker (`drive.file`) covers individual files.
- **One container for web + api + parser** (supervisord): one URL, no cross-site cookies, and the same image
  runs anywhere Docker runs. `docker compose up` adds Postgres and Ollama around it.
- **No hosted demo.** The free hosts I tried can't fit the parser and embedding model in 512 MB, and free
  Hugging Face Docker Spaces are gone. Rather than tie the demo to a personal machine, the whole stack runs
  locally with one command. Any Docker host with ~2 GB RAM can run the same image with a managed Postgres
  that has pgvector (tested against Neon).

## What I left out, and why

- **OCR for scanned PDFs.** Image-only pages are reported as "no extractable text" rather than answered
  from badly recognised text. OCR (Tesseract) would be the next addition.
- **Images and charts** inside documents are not interpreted.
- **Sharing between users / teams.** Every document belongs to exactly one account; the isolation tests
  rely on that.
- **Background Drive sync / webhooks, Dropbox, OneDrive, S3.** Sync is user-initiated; the source
  abstraction (`sources.kind`) is where another connector would go.
- **Storing originals / an in-app PDF viewer.** Not storing originals makes "delete means gone" simple and
  true. Citations show the extracted passage with page and section instead.
- **An LLM judge in the eval.** Answers are graded with deterministic checks (required and forbidden
  facts per question). It's less flexible but it can't be fooled the way a judge model can, and it's free.
- **Email verification and password reset.**

## Biggest risks

1. **Small models and citations.** The 1.5B local model often ignores the citation format. The automatic
   matcher only attaches a source when numbers and most words match, and otherwise the answer is flagged
   "unverified", but local-model answers are less trustworthy than Groq's. The eval numbers above show
   the gap.
2. **The abstention threshold is corpus-dependent.** It's tuned on the golden set; on very different
   documents (other languages, code) the similarity distribution shifts. It is an admin setting for that
   reason. The English embedding model is weak on non-English text.
3. **Prompt injection.** Document text is fenced and marked untrusted, and the eval checks a planted
   injection, but no prompt-level defence is complete. The blast radius is limited: the model has no
   tools, and it only ever sees the current user's own documents.
4. **Not deployed.** Reviewers run it locally. The image is large (~5 GB, mostly the Python parser stack) and
   the first build is slow. In production I'd split out the parser and use a hosted embedding API to shrink it.
5. **Licensing.** pymupdf4llm/PyMuPDF are AGPL-3.0. Fine for a take-home and an open-source deployment;
   a closed commercial product would need a commercial licence or a different PDF parser.
6. **Bring-your-own-key base URLs** let a user point the server at any HTTPS URL (an SSRF surface). Only
   `https://` URLs are accepted and responses go only back to that user, but a production version should
   also block private address ranges.
7. **Upload limits.** Files over 25 MB and very large tables are rejected or truncated by configurable limits.

---

## Repo map

| Path | What |
|---|---|
| `apps/api` | Express API: auth, ingest pipeline and worker, retrieval, chat, models, admin, Drive |
| `apps/web` | Next.js 16 + Tailwind v4 UI |
| `services/parser` | FastAPI converter (pymupdf4llm + MarkItDown) |
| `packages/shared` | Types shared by API and web |
| `evals` | Corpus generator, golden set, runner, metrics |
| `docs/superpowers/specs`, `docs/superpowers/plans` | Design and implementation plan |
| `docs/ai-setup.md`, `docs/ai-was-wrong.md`, `CLAUDE.md` | How AI was used, and where it was wrong |
| `Dockerfile`, `deploy/`, `docker-compose.yml` | All-in-one image, process supervisor, local stack |
