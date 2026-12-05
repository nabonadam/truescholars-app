"""Results out of the app: APA tables to Word and Excel, the working dataset to .dta / .csv."""

from __future__ import annotations

import io
import os
import tempfile

from .data import Dataset

FONT = "Times New Roman"


def _word():
    from docx import Document
    from docx.oxml.ns import qn
    from docx.shared import Pt

    doc = Document()
    st = doc.styles["Normal"]
    st.font.name, st.font.size = FONT, Pt(12)
    st.element.rPr.rFonts.set(qn("w:eastAsia"), FONT)
    return doc


def _add_table(doc, t: dict, k: int):
    """An APA 7 table: bold table number, italic title, horizontal rules only, note below."""
    import re

    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Inches, Pt

    def border(cell, *sides):
        tcPr = cell._tc.get_or_add_tcPr()
        b = OxmlElement("w:tcBorders")
        for side in sides:
            el = OxmlElement(f"w:{side}")
            el.set(qn("w:val"), "single")
            el.set(qn("w:sz"), "6")
            el.set(qn("w:color"), "000000")
            b.append(el)
        tcPr.append(b)

    title = re.sub(r"^Table\s*\d*\.?\s*", "", t["title"])
    p = doc.add_paragraph()
    p.add_run(f"Table {k}").bold = True
    p.paragraph_format.space_after = Pt(0)
    p = doc.add_paragraph()
    p.add_run(title).italic = True
    cols = t["columns"]
    tbl = doc.add_table(rows=1 + len(t["rows"]), cols=len(cols))
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    tbl.autofit = False
    # widths from content: first column holds labels, the rest share what is left of 6.5 in
    lens = [max([len(str(c))] + [len(str(r[j])) for r in t["rows"] if j < len(r)]) for j, c in enumerate(cols)]
    first = min(max(lens[0] * (0.085 if len(cols) <= 6 else 0.07), 1.3), 2.8 if len(cols) <= 6 else 2.0) if len(cols) > 1 else 6.5
    rest = sum(max(x, 4) for x in lens[1:]) or 1
    widths = [first] + [(6.5 - first) * max(x, 4) / rest for x in lens[1:]]
    for j, w in enumerate(widths):
        tbl.columns[j].width = Inches(w)
        for row in tbl.rows:
            row.cells[j].width = Inches(w)
    groups = set(t.get("groups") or [])
    italic = {"N", "M", "SD", "Mdn", "p", "r", "b", "SE", "t", "F"}
    size = Pt(10.5) if len(cols) <= 6 else Pt(9) if len(cols) <= 9 else Pt(8)
    for j, c in enumerate(cols):
        cell = tbl.rows[0].cells[j]
        cell.text = ""
        run = cell.paragraphs[0].add_run(c)
        run.font.size = size
        run.italic = c in italic
        cell.paragraphs[0].paragraph_format.space_after = Pt(1)
        cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.LEFT if j == 0 else WD_ALIGN_PARAGRAPH.CENTER
        border(cell, "top", "bottom")
    for i, row in enumerate(t["rows"]):
        last = i == len(t["rows"]) - 1
        for j in range(len(cols)):
            val = str(row[j]) if j < len(row) else ""
            cell = tbl.rows[i + 1].cells[j]
            cell.text = ""
            run = cell.paragraphs[0].add_run(val)
            run.font.size = size
            if i in groups and j == 0:
                run.italic = True
            para = cell.paragraphs[0]
            para.paragraph_format.space_after = Pt(1)
            if j == 0 and val.startswith(" "):
                para.paragraph_format.left_indent = Inches(0.2)
                run.text = val.strip()
            para.alignment = WD_ALIGN_PARAGRAPH.LEFT if j == 0 else WD_ALIGN_PARAGRAPH.CENTER
            if last:
                border(cell, "bottom")
    if t.get("note"):
        p = doc.add_paragraph()
        p.add_run("Note. ").italic = True
        p.add_run(re.sub(r"^Note\.\s*", "", t["note"])).font.size = Pt(10)
    doc.add_paragraph()


def _add_image(doc, im: dict, k: int):
    import base64

    from docx.shared import Inches, Pt

    p = doc.add_paragraph()
    p.add_run(f"Figure {k}").bold = True
    p.paragraph_format.space_after = Pt(0)
    doc.add_paragraph().add_run(im.get("title", "")).italic = True
    doc.add_picture(io.BytesIO(base64.b64decode(im["png"])), width=Inches(5.5))
    doc.add_paragraph()


def docx_bytes(title: str, tables: list[dict], images: list[dict] | None = None) -> bytes:
    from docx.shared import Pt

    doc = _word()
    if title:
        h = doc.add_paragraph()
        r = h.add_run(title)
        r.bold, r.font.size = True, Pt(13)
    for k, t in enumerate(tables, 1):
        _add_table(doc, t, k)
    for k, im in enumerate(images or [], 1):
        _add_image(doc, im, k)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def report_docx(title: str, sections: list[dict]) -> bytes:
    """A results write-up: headed sections of paragraphs, with tables and figures numbered through the document.
    section: {heading, paragraphs: [str], tables: [table], images: [image]}"""
    from docx.shared import Pt

    doc = _word()
    h = doc.add_paragraph()
    r = h.add_run(title)
    r.bold, r.font.size = True, Pt(14)
    nt = nf = 0
    for sec in sections:
        if sec.get("heading"):
            p = doc.add_paragraph()
            p.add_run(sec["heading"]).bold = True
        for para in sec.get("paragraphs") or []:
            if para.strip():
                doc.add_paragraph(para.strip())
        for t in sec.get("tables") or []:
            nt += 1
            _add_table(doc, t, nt)
        for im in sec.get("images") or []:
            nf += 1
            _add_image(doc, im, nf)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def xlsx_bytes(tables: list[dict], logs: list[tuple[str, str]] | None = None) -> bytes:
    """One sheet with every table, numbers stored as numbers; optional sheet with the Stata log."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, Side

    wb = Workbook()
    ws = wb.active
    ws.title = "Tables"
    thin = Side(style="thin", color="000000")
    r = 1
    widths: dict[int, int] = {}
    for k, t in enumerate(tables, 1):
        ws.cell(r, 1, f"Table {k}").font = Font(bold=True, name="Calibri")
        ws.cell(r + 1, 1, t["title"]).font = Font(italic=True, name="Calibri")
        r += 2
        for j, c in enumerate(t["columns"], 1):
            cell = ws.cell(r, j, c)
            cell.font = Font(bold=True)
            cell.border = Border(top=thin, bottom=thin)
            cell.alignment = Alignment(horizontal="left" if j == 1 else "center")
            widths[j] = max(widths.get(j, 0), len(c))
        for i, row in enumerate(t["rows"]):
            r += 1
            for j, v in enumerate(row, 1):
                s = str(v)
                num = s.replace("−", "-").replace(",", "")
                val: object = s
                try:
                    if j > 1 and num and num[-1].isdigit():
                        val = float(num)
                except ValueError:
                    pass
                cell = ws.cell(r, j, val)
                if isinstance(val, float):
                    dec = len(num.split(".")[1]) if "." in num else 0
                    cell.number_format = "0" if dec == 0 else "0." + "0" * dec
                    cell.alignment = Alignment(horizontal="center")
                if i == len(t["rows"]) - 1:
                    cell.border = Border(bottom=thin)
                if j == 1 and i in (t.get("groups") or []):
                    cell.font = Font(italic=True)
                widths[j] = max(widths.get(j, 0), len(s))
        if t.get("note"):
            r += 1
            ws.cell(r, 1, f"Note. {t['note']}").font = Font(size=9, italic=True)
        r += 3
    for j, w in widths.items():
        ws.column_dimensions[ws.cell(1, j).column_letter].width = min(max(w + 2, 8), 48)
    if logs:
        lg = wb.create_sheet("Stata log")
        row = 1
        for cmd, text in logs:
            lg.cell(row, 1, f". {cmd}").font = Font(name="Consolas", bold=True)
            row += 1
            for line in text.splitlines():
                lg.cell(row, 1, line).font = Font(name="Consolas")
                row += 1
            row += 1
        lg.column_dimensions["A"].width = 100
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def dataset_bytes(ds: Dataset, fmt: str) -> bytes:
    if fmt == "csv":
        df = ds.df.copy()
        return df.to_csv(index=False).encode("utf-8")
    import pyreadstat

    df = ds.df.copy()
    for c in df.columns:  # .dta needs plain types
        if df[c].dtype == bool:
            df[c] = df[c].astype(int)
    labels = {v: {float(k) if not isinstance(k, str) else k: str(lab) for k, lab in m.items()} for v, m in ds.value_labels.items() if v in df.columns and m}
    with tempfile.NamedTemporaryFile(suffix=".dta", delete=False) as tmp:
        path = tmp.name
    try:
        pyreadstat.write_dta(
            df,
            path,
            column_labels=[ds.var_labels.get(c, "") for c in df.columns],
            variable_value_labels={v: {int(k) if isinstance(k, float) and k.is_integer() else k: lab for k, lab in m.items()} for v, m in labels.items()},
            version=15,
        )
        with open(path, "rb") as fh:
            return fh.read()
    finally:
        os.unlink(path)


def build_file(columns: list[dict], rows: list[list], fmt: str, title: str = "data") -> bytes:
    """A dataset built from rows the app supplies (Paper to Data), with variable and value labels.

    columns: [{name, label, kind: "num"|"str", labels: {code: label} | None}]
    """
    import pandas as pd
    import pyreadstat

    names = [c["name"] for c in columns]
    df = pd.DataFrame([list(r) + [None] * (len(names) - len(r)) for r in rows], columns=names)
    for c in columns:
        if c.get("kind") == "num":
            df[c["name"]] = pd.to_numeric(df[c["name"]], errors="coerce").astype("float64")
        else:
            df[c["name"]] = df[c["name"]].map(lambda x: "" if x is None else str(x)).astype(object)
    # whole-number columns stay whole numbers in Stata and SPSS
    for c in columns:
        s = df[c["name"]]
        if c.get("kind") == "num" and s.notna().any() and (s.dropna() % 1 == 0).all() and s.dropna().abs().max() < 2**31:
            df[c["name"]] = s.astype("Int64").astype("float64") if s.isna().any() else s.astype("int64")
    var_labels = [str(c.get("label") or "")[:80] for c in columns]
    value_labels = {c["name"]: {int(float(k)): str(v)[:80] for k, v in (c.get("labels") or {}).items()} for c in columns if c.get("labels") and c.get("kind") == "num"}
    if fmt == "xlsx":
        buf = io.BytesIO()
        with pd.ExcelWriter(buf, engine="openpyxl") as xw:
            out = df.copy()
            out.to_excel(xw, sheet_name="Data", index=False)
            labelled = df.copy()
            for name, m in value_labels.items():
                labelled[name] = labelled[name].map(lambda x, m=m: m.get(int(x), x) if pd.notna(x) else None)
            labelled.to_excel(xw, sheet_name="Data (labels)", index=False)
            book = pd.DataFrame(
                [
                    {"variable": c["name"], "label": var_labels[i], "codes": "; ".join(f"{k} = {v}" for k, v in (value_labels.get(c["name"]) or {}).items())}
                    for i, c in enumerate(columns)
                ]
            )
            book.to_excel(xw, sheet_name="Codebook", index=False)
        return buf.getvalue()
    suffix = {"dta": ".dta", "sav": ".sav"}.get(fmt)
    if not suffix:
        raise ValueError("unknown format")
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        path = tmp.name
    try:
        if fmt == "dta":
            pyreadstat.write_dta(df, path, file_label=title[:80], column_labels=var_labels, variable_value_labels=value_labels, version=15)
        else:
            pyreadstat.write_sav(df, path, file_label=title[:64], column_labels=var_labels, variable_value_labels=value_labels)
        with open(path, "rb") as fh:
            return fh.read()
    finally:
        os.unlink(path)
