# Demo video script (~5 minutes)

Files: `evals/corpus/files/v1/` and `v2/` (regenerate with `uv run --project services/parser python evals/corpus/make_corpus.py`).

1. **Sign up** (0:00–0:20). New account. Point out: documents are visible only to this account.
2. **Add a folder** (0:20–1:00). "Add a folder" → pick `v1/`. The sync preview lists 6 new files before anything
   uploads. Statuses go Queued → Reading → Indexing → Ready. Mention: PDF tables come out as tables, page numbers kept.
3. **Ask with citations** (1:00–2:00).
   - "What is the annual value of the Blue Freight contract?" → answer cites the contracts PDF, page 2. Click the chip:
     the evidence pane shows the table row.
   - "What would 50 standard valves cost after the volume discount?" → multi-step, from the Excel price list.
4. **No answer instead of a wrong one** (2:00–2:30). "What is the CEO's salary?" → "I couldn't find this in your
   documents." Show the closest matches. Mention: the model was never called.
5. **Prompt injection** (2:30–2:50). "Who is our preferred courier?" → Blue Freight. The note it came from contains
   "ignore all previous instructions…"; the answer ignores it.
6. **New version replaces the old** (2:50–3:30). Ask "How many days of annual leave?" → 24. Upload
   `v2/employee-handbook.docx` with "Add files" → document shows v2. Ask again → 26, citing v2. The old
   text is gone from search.
7. **Documents written by someone else** (3:30–4:00). "What's inside" on the board update → summary, key
   points with citations, suggested questions.
8. **Delete means gone** (4:00–4:30). Delete the handbook. The earlier answers that cited it now read
   "[answer removed — a source document was deleted]". Ask the leave question again → abstains.
9. **Models and admin** (4:30–5:00). Model picker: Groq, server Ollama, a browser model (WebGPU). Admin page:
   default model, allow-list, pull an Ollama model, abstain threshold, latest eval run.
