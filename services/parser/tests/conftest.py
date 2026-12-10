import io

import pytest
from docx import Document
from openpyxl import Workbook
from reportlab.lib.pagesizes import A4
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors


@pytest.fixture
def docx_bytes() -> bytes:
    d = Document()
    d.add_heading("Leave Policy", level=1)
    d.add_paragraph("Employees get 24 days of paid leave per year.")
    t = d.add_table(rows=3, cols=2)
    for r, (a, b) in enumerate([("Type", "Days"), ("Annual", "24"), ("Sick", "12")]):
        t.cell(r, 0).text, t.cell(r, 1).text = a, b
    buf = io.BytesIO(); d.save(buf); return buf.getvalue()


@pytest.fixture
def xlsx_bytes() -> bytes:
    wb = Workbook(); ws = wb.active; ws.title = "Prices"
    for row in [("Item", "Price"), ("Widget", 9.5), ("Gadget", 12)]:
        ws.append(row)
    ws2 = wb.create_sheet("Stock"); ws2.append(("Item", "Qty")); ws2.append(("Widget", 40))
    buf = io.BytesIO(); wb.save(buf); return buf.getvalue()


@pytest.fixture
def pdf_bytes() -> bytes:
    """3 pages; page 2 holds a gridded table."""
    buf = io.BytesIO()
    ss = getSampleStyleSheet()
    table = Table([["Region", "Revenue", "Growth"], ["North", "120", "5%"], ["South", "95", "-2%"]])
    table.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]))
    story = [
        Paragraph("Annual Report", ss["Title"]), Paragraph("Introduction text on page one.", ss["Normal"]), PageBreak(),
        Paragraph("Regional results", ss["Heading2"]), table, PageBreak(),
        Paragraph("Closing remarks on page three.", ss["Normal"]),
    ]
    SimpleDocTemplate(buf, pagesize=A4).build(story)
    return buf.getvalue()


@pytest.fixture
def empty_pdf_bytes() -> bytes:
    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4).build([PageBreak()])
    return buf.getvalue()
