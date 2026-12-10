"""Document → markdown pages.

PDFs go through pymupdf4llm page by page (keeps page numbers + real markdown tables);
everything else goes through MarkItDown[all]. See docs/notes/parser-spike.md.
"""
from __future__ import annotations

import io
import os
import re
from dataclasses import dataclass, field

import pymupdf
import pymupdf4llm
from markitdown import MarkItDown, StreamInfo

_md = MarkItDown(enable_plugins=os.environ.get("PARSER_PLUGINS") == "1")
_MIN_CHARS = 20  # below this a document counts as "no extractable text"


class ConvertError(Exception):
    pass


@dataclass
class Page:
    page: int
    markdown: str


@dataclass
class ConvertResult:
    title: str
    mime: str
    pages: list[Page]
    warnings: list[str] = field(default_factory=list)


def _clean(md: str) -> str:
    md = md.replace("\x00", "")
    md = re.sub(r"\n{3,}", "\n\n", md)
    return md.strip()


def _ext(filename: str) -> str:
    return os.path.splitext(filename)[1].lower().lstrip(".")


def _title_from(filename: str) -> str:
    return os.path.splitext(os.path.basename(filename))[0]


def _convert_pdf(data: bytes, filename: str) -> ConvertResult:
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as e:  # corrupt / not a pdf
        raise ConvertError(f"could not open PDF: {e}") from e
    if doc.needs_pass:
        raise ConvertError("PDF is password-protected")
    title = (doc.metadata or {}).get("title") or _title_from(filename)
    chunks = pymupdf4llm.to_markdown(doc, page_chunks=True, use_ocr=False, show_progress=False)
    pages = [Page(page=i + 1, markdown=_clean(c.get("text", ""))) for i, c in enumerate(chunks)]
    pages = [p for p in pages if p.markdown]
    warnings: list[str] = []
    empty = doc.page_count - len(pages)
    if empty:
        warnings.append(f"{empty} page(s) had no extractable text (scanned images are not OCR'd)")
    return ConvertResult(title=title, mime="application/pdf", pages=pages, warnings=warnings)


def _convert_other(data: bytes, filename: str) -> ConvertResult:
    ext = _ext(filename)
    try:
        res = _md.convert_stream(io.BytesIO(data), stream_info=StreamInfo(extension=f".{ext}", filename=filename))
    except Exception as e:
        raise ConvertError(f"unsupported or unreadable file: {type(e).__name__}") from e
    text = _clean(res.text_content or "")
    return ConvertResult(title=res.title or _title_from(filename), mime=ext, pages=[Page(page=1, markdown=text)])


def convert(data: bytes, filename: str) -> ConvertResult:
    is_pdf = _ext(filename) == "pdf" or data[:5] == b"%PDF-"
    result = _convert_pdf(data, filename) if is_pdf else _convert_other(data, filename)
    total = sum(len(p.markdown) for p in result.pages)
    if total < _MIN_CHARS:
        raise ConvertError("no extractable text (is it a scanned document?)")
    if not is_pdf and _looks_binary(result.pages[0].markdown):
        raise ConvertError("unsupported or unreadable file")
    return result


def _looks_binary(text: str) -> bool:
    sample = text[:2000]
    bad = sum(1 for ch in sample if ord(ch) < 9 or 13 < ord(ch) < 32 or ch == "�")
    return bad > len(sample) * 0.05
