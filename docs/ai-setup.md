# AI setup

Built with Claude Code (Claude Opus) as the main pair, in one long session. This file is how it was set up
and steered; `docs/ai-was-wrong.md` is where it went wrong.

## Process

1. **Brief → design, before any code.** The six user quotes in the brief became the acceptance criteria
   table at the top of `docs/superpowers/specs/2026-12-10-chat-with-docs-design.md`. Open questions were
   asked, not assumed: ingestion approach, model strategy (I asked for configurable local models,
   server-side and in-browser), default deployed model, host, deadline. The design records which calls
   were mine and which were the AI's.
2. **Design → plan.** `docs/superpowers/plans/2026-12-10-chat-with-docs.md` breaks the work into 16
   tasks, each with the tests that prove it and a commit at the end, so any step can be reverted.
3. **A spike where the answer wasn't knowable from docs.** PDF parsing quality decided the parser, so the
   AI ran MarkItDown, pdfplumber and pymupdf4llm on real PDFs first (`docs/notes/parser-spike.md`).
4. **Test-first implementation.** Each behaviour that a quote depends on has a test: per-user isolation
   on every route, version swap (including an older version finishing after a newer one), delete +
   answer redaction, abstention without an LLM call, citation validation, prompt-injection fencing,
   Drive folder ownership. The LLM is a local mock server speaking the OpenAI streaming format; the
   embedder has a deterministic fake for fast tests plus one slow test with the real model.
5. **Real-browser checks.** The AI drove Chrome against the running app through a tunnel (sign up, folder
   sync of the eval corpus, questions, citations). That is how the "small model ignores citations" problem
   was found, which led to the citation reminder and the conservative automatic matcher.
6. **Evals to set numbers.** The abstention threshold comes from a sweep over the golden set with the gate
   switched off, not from a guess.

## Instructions given to the AI

- `CLAUDE.md` (repo root) — the non-negotiables: filter every query by the session's `user_id`; only the
  current version is searchable; never store originals or log document text; citations validated
  server-side; document text is untrusted data; no LangChain/LlamaIndex or templates; secrets only in env;
  TDD and small commits; log mistakes in `docs/ai-was-wrong.md`.
- Working rules for the session: develop on a separate Linux box (the AI edited a local mirror and
  synced it over SSH), commit incrementally, ask before decisions that are mine to make.

## Where a human decision overrode the AI's default

- I asked for downloadable lightweight local models, admin-side and/or user-side; the AI laid out three
  approaches (pluggable providers, browser-only, server-only) and I picked pluggable providers.
- I asked for MarkItDown; the spike showed it was poor on PDFs, so it's used for everything except PDFs.
- The default model (Groq free tier) was my call; so was not hosting a public demo, in favour of a one-command local run.

## How the demo video was made

Recorded from the real app, not mocked: [Ultrademo](https://github.com/new-xp/ultrademo) (the original, Apache-2.0
pipeline) drove a headless browser through a clean local copy of Cited with Playwright, following a scene-by-scene
script I approved. Narration is [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0, run locally on CPU,
voice "am_fenrir"), and Remotion rendered the MP4. Every claim in the narration is visible on screen in its own scene.
