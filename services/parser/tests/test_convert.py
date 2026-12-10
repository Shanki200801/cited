from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def post(data: bytes, name: str):
    return client.post("/convert", files={"file": (name, data)}, data={"filename": name})


def test_health():
    assert client.get("/health").json() == {"ok": True}


def test_docx_heading_and_table(docx_bytes):
    r = post(docx_bytes, "policy.docx")
    assert r.status_code == 200
    body = r.json()
    assert len(body["pages"]) == 1 and body["pages"][0]["page"] == 1
    md = body["pages"][0]["markdown"]
    assert "# Leave Policy" in md
    assert "| Annual | 24 |" in md


def test_xlsx_sheets_as_tables(xlsx_bytes):
    md = post(xlsx_bytes, "prices.xlsx").json()["pages"][0]["markdown"]
    assert "## Prices" in md and "## Stock" in md
    assert "| Widget | 9.5 |" in md


def test_pdf_pages_numbered(pdf_bytes):
    r = post(pdf_bytes, "report.pdf")
    assert r.status_code == 200
    pages = r.json()["pages"]
    assert [p["page"] for p in pages] == [1, 2, 3]
    assert "Introduction" in pages[0]["markdown"]
    p2 = pages[1]["markdown"]
    assert "|" in p2 and "North" in p2 and "Revenue" in p2
    assert "Closing remarks" in pages[2]["markdown"]


def test_empty_pdf_422(empty_pdf_bytes):
    r = post(empty_pdf_bytes, "scan.pdf")
    assert r.status_code == 422
    assert "no extractable text" in r.json()["error"]


def test_unknown_binary_422():
    r = post(b"\x00\x01\x02garbage\xff" * 50, "blob.bin")
    assert r.status_code == 422


def test_corrupt_pdf_422():
    r = post(b"%PDF-1.4 this is not really a pdf", "broken.pdf")
    assert r.status_code == 422


def test_plain_text(tmp_path):
    r = post("Hello world. Second sentence.".encode(), "note.txt")
    assert r.status_code == 200
    assert "Hello world" in r.json()["pages"][0]["markdown"]
