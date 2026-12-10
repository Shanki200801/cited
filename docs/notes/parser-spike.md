# Parser spike (2026-12-10)

Corpus: "Attention Is All You Need" (arXiv 1706.03762), page 8 (Table 2, BLEU/FLOPs).

| Option | Result |
|---|---|
| MarkItDown `convert()` on PDF (pdfminer) | No page markers; words glued together ("basedsolelyonattentionmechanisms"); table flattened. Unusable for citations or tables. |
| pdfplumber `extract_tables()` (default and text/lines strategies) | 0 tables detected (booktabs-style table without vertical rules). `extract_text()` keeps rows but no columns. |
| **pymupdf4llm `to_markdown(page_chunks=True)`** | Proper markdown table with header rows, headings as `#`, bold/italic kept, per-page output, 0.8 s/page. |

Decision: PDFs → pymupdf4llm (per page, page numbers preserved). Everything else (DOCX, PPTX, XLSX, HTML, CSV, EPUB, MSG …) → MarkItDown[all].
Trade-off: PyMuPDF is AGPL-3.0 — acceptable for this open-source repo; flagged in README. OCR for scanned PDFs is possible later via pymupdf4llm + RapidOCR (not enabled in v1).
