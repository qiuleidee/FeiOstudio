"""
FeiOStudio 文档万能工具后端路由 (/api/doctools)
涵盖：
  - C1: PDF 合并、拆分、提取页、单页旋转/删除/重排
  - C2: 多图合 PDF、Word(.docx) 纯本地转 PDF、PDF 转逐页高清图/长图
  - N11: PDF 规则表格一键提取转 Excel (.xlsx)
  - N1: 合同/文档智能比对 (Word / PDF 左右差异高亮 + 导出 HTML 差异报告)
  - N20: 文档/文本关键信息一键提取 (手机号/邮箱/身份证/信用代码/金额/网址/日期 -> Excel)
  - N21: 公文/复制文本一键清洗 (修断行/去空行去重/规范标点/批量词表替换)
"""
from __future__ import annotations

import difflib
import html
import io
import re
from datetime import datetime
from pathlib import Path
from typing import Literal, Optional

import fitz
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from app.core.task_center import GlobalTaskCenter
from app.modules.seal.doc_converter import convert_word_to_pdf


def _safe_out(out_dir: Path, stem: str, suffix: str, ext: str) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    cand = out_dir / f"{stem}{suffix}{ext}"
    c = 1
    while cand.exists():
        cand = out_dir / f"{stem}{suffix}({c}){ext}"
        c += 1
    return cand


def _parse_page_ranges(range_str: str, total_pages: int) -> list[int]:
    """解析 '1-3,5,8-10' 为 0-based 页码列表。"""
    pages: list[int] = []
    seen: set[int] = set()
    for part in re.split(r"[,，;；\s]+", (range_str or "").strip()):
        if not part:
            continue
        if "-" in part:
            a_s, b_s = part.split("-", 1)
            a = max(1, int(a_s.strip()))
            b = min(total_pages, int(b_s.strip()))
            step = 1 if a <= b else -1
            for p in range(a, b + step, step):
                idx = p - 1
                if 0 <= idx < total_pages and idx not in seen:
                    seen.add(idx)
                    pages.append(idx)
        else:
            p = int(part.strip())
            idx = p - 1
            if 0 <= idx < total_pages and idx not in seen:
                seen.add(idx)
                pages.append(idx)
    return pages


def _extract_doc_lines(path: str) -> list[str]:
    """统一读取 .docx / .pdf / .txt 文本行，供文档比对与信息提取复用。"""
    p = Path(path)
    if not p.is_file():
        raise ValueError(f"文件不存在：{path}")
    ext = p.suffix.lower()
    lines: list[str] = []
    if ext == ".docx":
        import docx

        d = docx.Document(str(p))
        for para in d.paragraphs:
            t = para.text.strip()
            if t:
                lines.append(t)
        for tb in d.tables:
            for row in tb.rows:
                row_txt = " | ".join(cell.text.strip().replace("\n", " ") for cell in row.cells)
                if row_txt.strip(" |"):
                    lines.append(row_txt)
    elif ext == ".pdf":
        doc = fitz.open(str(p))
        try:
            for pg in doc:
                txt = pg.get_text("text") or ""
                for ln in txt.splitlines():
                    s = ln.strip()
                    if s:
                        lines.append(s)
        finally:
            doc.close()
    else:
        raw = p.read_bytes()
        for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk"):
            try:
                text = raw.decode(enc)
                lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
                break
            except UnicodeDecodeError:
                continue
    return lines


# ---------------- 请求模型 ----------------

class PdfInspectReq(BaseModel):
    path: str


class PdfMergeReq(BaseModel):
    files: list[str]
    output_dir: str = ""
    output_name: str = "合并文档.pdf"


class PdfSplitReq(BaseModel):
    path: str
    mode: Literal["range", "every_n"] = "range"
    page_range: str = "1-2"
    every_n: int = Field(default=1, ge=1, le=500)
    output_dir: str = ""


class PageOpItem(BaseModel):
    index: int
    rotate: int = 0


class PdfOrganizeReq(BaseModel):
    path: str
    pages: list[PageOpItem]
    output_dir: str = ""


class ImagesToPdfReq(BaseModel):
    files: list[str]
    page_mode: Literal["a4", "original"] = "a4"
    output_dir: str = ""
    output_name: str = "图片合成文档.pdf"


class WordToPdfReq(BaseModel):
    files: list[str]
    output_dir: str = ""


class PdfToImagesReq(BaseModel):
    path: str
    fmt: Literal["png", "jpg"] = "png"
    dpi: int = Field(default=150, ge=72, le=300)
    merge_long: bool = False
    output_dir: str = ""


class PdfTablesReq(BaseModel):
    path: str
    merge_sheets: bool = True
    output_dir: str = ""


class ExportEditedTablesReq(BaseModel):
    source_path: str
    tables: list[dict]  # [{"page": 1, "name": "第1页_表1", "rows": [[...]]}]
    merge_sheets: bool = True
    fmt: Literal["xlsx", "csv"] = "xlsx"
    output_dir: str = ""


def _inline_char_diff(old_s: str, new_s: str) -> tuple[list[dict], list[dict]]:
    """计算两行文本的字词级精准差异，供前端深红/深绿高亮展示。"""
    sm = difflib.SequenceMatcher(None, old_s, new_s)
    old_chunks: list[dict] = []
    new_chunks: list[dict] = []
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "equal":
            old_chunks.append({"op": "eq", "text": old_s[i1:i2]})
            new_chunks.append({"op": "eq", "text": new_s[j1:j2]})
        elif tag == "delete":
            old_chunks.append({"op": "del", "text": old_s[i1:i2]})
        elif tag == "insert":
            new_chunks.append({"op": "ins", "text": new_s[j1:j2]})
        elif tag == "replace":
            if i2 > i1:
                old_chunks.append({"op": "del", "text": old_s[i1:i2]})
            if j2 > j1:
                new_chunks.append({"op": "ins", "text": new_s[j1:j2]})
    return old_chunks, new_chunks


class DocCompareReq(BaseModel):
    old_path: str
    new_path: str
    export_html: bool = False
    output_dir: str = ""


class ExtractInfoReq(BaseModel):
    files: list[str] = Field(default_factory=list)
    raw_text: str = ""
    categories: list[str] = Field(default_factory=lambda: ["phone", "email", "idcard", "amount", "url"])
    custom_regex: str = ""
    export_excel: bool = False
    output_dir: str = ""


class CleanTextReq(BaseModel):
    text: str
    fix_pdf_breaks: bool = True
    remove_blank_lines: bool = True
    trim_spaces: bool = True
    dedup_lines: bool = False
    sort_lines: bool = False
    normalize_punct: bool = True
    replace_rules: str = ""  # 每行格式：旧词=>新词


INFO_PATTERNS: dict[str, tuple[str, str]] = {
    "phone": ("手机号", r"(?<!\d)1[3-9]\d{9}(?!\d)"),
    "tel": ("座机号", r"(?<!\d)0\d{2,3}[-－]\d{7,8}(?!\d)"),
    "email": ("电子邮箱", r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
    "idcard": ("身份证号", r"(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)"),
    "uscc": ("信用代码", r"(?<![0-9A-Z])[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}(?![0-9A-Z])"),
    "amount": ("金额数值", r"(?:¥|￥|RMB)?\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\s?(?:万元|元|万)"),
    "url": ("网址链接", r"https?://[^\s<>\"'，。；）】]+"),
    "date": ("日期", r"\d{4}[-/.年](?:0?[1-9]|1[0-2])[-/.月](?:0?[1-9]|[12]\d|3[01])日?"),
}


def register_doctools_routes(task_center: GlobalTaskCenter) -> APIRouter:
    router = APIRouter(prefix="/api/doctools", tags=["文档万能工具"])

    # ---------- C1: PDF 整理（检视 / 缩略图 / 合并 / 拆分 / 重排旋转） ----------
    @router.post("/pdf/inspect")
    def pdf_inspect(req: PdfInspectReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="PDF 文件不存在")
        doc = fitz.open(str(p))
        try:
            pages = [
                {"index": i, "width": round(pg.rect.width, 1), "height": round(pg.rect.height, 1), "rotation": pg.rotation}
                for i, pg in enumerate(doc)
            ]
            return {"path": str(p), "filename": p.name, "page_count": len(doc), "size_bytes": p.stat().st_size, "pages": pages}
        finally:
            doc.close()

    @router.get("/pdf/thumb")
    def pdf_thumb(path: str = Query(...), page: int = Query(0, ge=0), width: int = Query(180, ge=60, le=600)):
        p = Path(path)
        if not p.is_file():
            raise HTTPException(status_code=404, detail="文件不存在")
        doc = fitz.open(str(p))
        try:
            if page >= len(doc):
                raise HTTPException(status_code=400, detail="页码越界")
            pg = doc[page]
            scale = width / max(1.0, pg.rect.width)
            pix = pg.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            return Response(content=pix.tobytes("png"), media_type="image/png")
        finally:
            doc.close()

    @router.post("/pdf/merge")
    def pdf_merge(req: PdfMergeReq):
        if len(req.files) < 2:
            raise HTTPException(status_code=400, detail="至少需要选择 2 个 PDF 文件进行合并")
        first = Path(req.files[0])
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else first.parent
        stem = Path(req.output_name.strip() or "合并文档.pdf").stem
        out_path = _safe_out(out_dir, stem, "", ".pdf")
        merged = fitz.open()
        total_pages = 0
        try:
            for f in req.files:
                src = fitz.open(f)
                try:
                    merged.insert_pdf(src)
                    total_pages += len(src)
                finally:
                    src.close()
            merged.save(str(out_path), garbage=3, deflate=True)
        finally:
            merged.close()
        return {"ok": True, "output_path": str(out_path), "page_count": total_pages, "size_bytes": out_path.stat().st_size}

    @router.post("/pdf/split")
    def pdf_split(req: PdfSplitReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="PDF 文件不存在")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
        out_dir.mkdir(parents=True, exist_ok=True)
        outputs: list[str] = []
        src = fitz.open(str(p))
        try:
            total = len(src)
            if req.mode == "range":
                idxs = _parse_page_ranges(req.page_range, total)
                if not idxs:
                    raise HTTPException(status_code=400, detail="未解析到有效页码，请输入如 1-3,5")
                out = fitz.open()
                try:
                    for i in idxs:
                        out.insert_pdf(src, from_page=i, to_page=i)
                    out_p = _safe_out(out_dir, p.stem, f"_提取{len(idxs)}页", ".pdf")
                    out.save(str(out_p), garbage=3, deflate=True)
                    outputs.append(str(out_p))
                finally:
                    out.close()
            else:
                step = max(1, req.every_n)
                part = 1
                for start in range(0, total, step):
                    end = min(total - 1, start + step - 1)
                    out = fitz.open()
                    try:
                        out.insert_pdf(src, from_page=start, to_page=end)
                        out_p = _safe_out(out_dir, p.stem, f"_拆分{part:02d}", ".pdf")
                        out.save(str(out_p), garbage=3, deflate=True)
                        outputs.append(str(out_p))
                    finally:
                        out.close()
                    part += 1
        finally:
            src.close()
        return {"ok": True, "output_files": outputs, "count": len(outputs)}

    @router.post("/pdf/organize")
    def pdf_organize(req: PdfOrganizeReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="PDF 文件不存在")
        if not req.pages:
            raise HTTPException(status_code=400, detail="至少保留 1 页")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
        out_p = _safe_out(out_dir, p.stem, "_已整理", ".pdf")
        src = fitz.open(str(p))
        dst = fitz.open()
        try:
            total = len(src)
            for item in req.pages:
                if 0 <= item.index < total:
                    dst.insert_pdf(src, from_page=item.index, to_page=item.index)
                    if item.rotate % 360 != 0:
                        pg = dst[-1]
                        pg.set_rotation((pg.rotation + item.rotate) % 360)
            dst.save(str(out_p), garbage=3, deflate=True)
        finally:
            dst.close()
            src.close()
        return {"ok": True, "output_path": str(out_p), "page_count": len(req.pages)}

    # ---------- C2: 一键格式互转 ----------
    @router.post("/convert/images-to-pdf")
    def images_to_pdf(req: ImagesToPdfReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="请选择至少 1 张图片")
        first = Path(req.files[0])
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else first.parent
        stem = Path(req.output_name.strip() or "图片合成文档.pdf").stem
        out_p = _safe_out(out_dir, stem, "", ".pdf")
        doc = fitz.open()
        try:
            for f in req.files:
                with Image.open(f) as im:
                    rgb = ImageOps.exif_transpose(im).convert("RGB")
                    buf = io.BytesIO()
                    rgb.save(buf, format="JPEG", quality=92)
                    img_bytes = buf.getvalue()
                    w_px, h_px = rgb.size
                if req.page_mode == "a4":
                    pg_w, pg_h = (595.0, 842.0) if h_px >= w_px else (842.0, 595.0)
                    pg = doc.new_page(width=pg_w, height=pg_h)
                    margin = 20.0
                    ratio = min((pg_w - 2 * margin) / max(1, w_px), (pg_h - 2 * margin) / max(1, h_px))
                    dw, dh = w_px * ratio, h_px * ratio
                    x0, y0 = (pg_w - dw) / 2, (pg_h - dh) / 2
                    pg.insert_image(fitz.Rect(x0, y0, x0 + dw, y0 + dh), stream=img_bytes)
                else:
                    pg = doc.new_page(width=w_px * 0.75, height=h_px * 0.75)
                    pg.insert_image(pg.rect, stream=img_bytes)
            doc.save(str(out_p), garbage=3, deflate=True)
        finally:
            doc.close()
        return {"ok": True, "output_path": str(out_p), "page_count": len(req.files)}

    @router.post("/convert/word-to-pdf")
    def word_to_pdf(req: WordToPdfReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="请选择至少 1 个 Word (.docx) 文件")
        outputs: list[str] = []
        errors: list[str] = []
        for f in req.files:
            p = Path(f)
            try:
                out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
                out_p = _safe_out(out_dir, p.stem, "", ".pdf")
                convert_word_to_pdf(str(p), str(out_p))
                outputs.append(str(out_p))
            except Exception as exc:
                errors.append(f"{p.name}: {exc}")
        return {"ok": len(outputs) > 0, "output_files": outputs, "errors": errors}

    @router.post("/convert/pdf-to-images")
    def pdf_to_images(req: PdfToImagesReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="PDF 文件不存在")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else (p.parent / f"{p.stem}_导出图片")
        out_dir.mkdir(parents=True, exist_ok=True)
        scale = req.dpi / 72.0
        ext = ".jpg" if req.fmt == "jpg" else ".png"
        outputs: list[str] = []
        imgs: list[Image.Image] = []
        doc = fitz.open(str(p))
        try:
            for idx, pg in enumerate(doc):
                pix = pg.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
                im = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                if req.merge_long:
                    imgs.append(im)
                else:
                    fp = _safe_out(out_dir, p.stem, f"_第{idx + 1:03d}页", ext)
                    im.save(fp, format="JPEG" if ext == ".jpg" else "PNG", quality=92)
                    outputs.append(str(fp))
            if req.merge_long and imgs:
                max_w = max(im.width for im in imgs)
                total_h = sum(im.height for im in imgs)
                canvas = Image.new("RGB", (max_w, total_h), (255, 255, 255))
                y = 0
                for im in imgs:
                    canvas.paste(im, ((max_w - im.width) // 2, y))
                    y += im.height
                fp = _safe_out(out_dir, p.stem, "_长图", ext)
                canvas.save(fp, format="JPEG" if ext == ".jpg" else "PNG", quality=92)
                outputs.append(str(fp))
        finally:
            doc.close()
        return {"ok": True, "output_files": outputs, "count": len(outputs)}

    # ---------- N11: PDF 表格提取转 Excel ----------
    @router.post("/pdf/extract-tables")
    def pdf_extract_tables(req: PdfTablesReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="PDF 文件不存在")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
        out_p = _safe_out(out_dir, p.stem, "_提取表格", ".xlsx")

        wb = Workbook()
        header_fill = PatternFill("solid", fgColor="E2E8F0")
        bold_font = Font(bold=True)
        table_count = 0
        row_total = 0

        doc = fitz.open(str(p))
        try:
            ws_merged = wb.active
            ws_merged.title = "合并表格"
            first_sheet_used = False

            for pno, pg in enumerate(doc):
                finder = pg.find_tables()
                tables = getattr(finder, "tables", []) or []
                for t_idx, tb in enumerate(tables):
                    rows = tb.extract() or []
                    if not rows:
                        continue
                    table_count += 1
                    if req.merge_sheets:
                        ws = ws_merged
                        if first_sheet_used:
                            ws.append([])
                        ws.append([f"--- 第 {pno + 1} 页 · 表 {t_idx + 1} ---"])
                        first_sheet_used = True
                    else:
                        if not first_sheet_used:
                            ws = ws_merged
                            ws.title = f"第{pno + 1}页_表{t_idx + 1}"
                            first_sheet_used = True
                        else:
                            ws = wb.create_sheet(title=f"第{pno + 1}页_表{t_idx + 1}"[:31])
                    for r_i, row in enumerate(rows):
                        clean_row = [(cell or "").strip().replace("\n", " ") for cell in row]
                        ws.append(clean_row)
                        row_total += 1
                        if r_i == 0:
                            for cell in ws[ws.max_row]:
                                cell.font = bold_font
                                cell.fill = header_fill
        finally:
            doc.close()

        if table_count == 0:
            raise HTTPException(status_code=400, detail="未在该 PDF 中检测到可提取的规则表格（扫描图片型 PDF 需文本层）")
        wb.save(str(out_p))
        return {"ok": True, "output_path": str(out_p), "table_count": table_count, "row_count": row_total}

    @router.post("/pdf/preview-tables")
    def pdf_preview_tables(req: PdfInspectReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="PDF 文件不存在")
        tables_out: list[dict] = []
        doc = fitz.open(str(p))
        try:
            for pno, pg in enumerate(doc):
                finder = pg.find_tables()
                for t_idx, tb in enumerate(getattr(finder, "tables", []) or []):
                    rows = tb.extract() or []
                    if not rows:
                        continue
                    clean_rows = [[(c or "").strip().replace("\n", " ") for c in r] for r in rows]
                    tables_out.append({
                        "page": pno + 1,
                        "name": f"第{pno + 1}页_表{t_idx + 1}",
                        "rows": clean_rows[:200],
                        "row_count": len(clean_rows),
                        "col_count": max((len(r) for r in clean_rows), default=0),
                    })
        finally:
            doc.close()
        return {"ok": True, "tables": tables_out, "table_count": len(tables_out)}

    @router.post("/pdf/export-edited-tables")
    def pdf_export_edited_tables(req: ExportEditedTablesReq):
        if not req.tables:
            raise HTTPException(status_code=400, detail="没有可导出的表格数据")
        p = Path(req.source_path) if req.source_path else Path.home() / "Desktop" / "table.pdf"
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
        if req.fmt == "csv":
            import csv
            out_p = _safe_out(out_dir, p.stem, "_提取表格", ".csv")
            with open(out_p, "w", encoding="utf-8-sig", newline="") as f:
                w = csv.writer(f)
                for tb in req.tables:
                    w.writerow([f"--- {tb.get('name', '表格')} ---"])
                    for r in tb.get("rows", []):
                        w.writerow(r)
            return {"ok": True, "output_path": str(out_p)}

        out_p = _safe_out(out_dir, p.stem, "_提取表格", ".xlsx")
        wb = Workbook()
        header_fill = PatternFill("solid", fgColor="DBEAFE")
        bold_font = Font(bold=True)
        ws_merged = wb.active
        ws_merged.title = "合并表格"
        used = False
        for tb in req.tables:
            rows = tb.get("rows") or []
            if not rows:
                continue
            if req.merge_sheets:
                ws = ws_merged
                if used:
                    ws.append([])
                ws.append([f"--- {tb.get('name', '表格')} ---"])
                used = True
            else:
                if not used:
                    ws = ws_merged
                    ws.title = str(tb.get("name") or "表1")[:31]
                    used = True
                else:
                    ws = wb.create_sheet(title=str(tb.get("name") or "表")[:31])
            for r_i, row in enumerate(rows):
                ws.append(row)
                if r_i == 0:
                    for cell in ws[ws.max_row]:
                        cell.font = bold_font
                        cell.fill = header_fill
        wb.save(str(out_p))
        return {"ok": True, "output_path": str(out_p)}

    # ---------- N1: 合同 / 文档智能比对 ----------
    @router.post("/compare")
    def compare_docs(req: DocCompareReq):
        try:
            old_lines = _extract_doc_lines(req.old_path)
            new_lines = _extract_doc_lines(req.new_path)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        sm = difflib.SequenceMatcher(None, old_lines, new_lines)
        diffs: list[dict] = []
        added = removed = modified = equal_cnt = 0
        for tag, i1, i2, j1, j2 in sm.get_opcodes():
            if tag == "equal":
                equal_cnt += i2 - i1
                for k in range(i2 - i1):
                    diffs.append({"type": "equal", "old_line": i1 + k + 1, "new_line": j1 + k + 1, "old": old_lines[i1 + k], "new": new_lines[j1 + k]})
            elif tag == "replace":
                span = max(i2 - i1, j2 - j1)
                modified += span
                for k in range(span):
                    o_txt = old_lines[i1 + k] if i1 + k < i2 else ""
                    n_txt = new_lines[j1 + k] if j1 + k < j2 else ""
                    oc, nc = _inline_char_diff(o_txt, n_txt)
                    diffs.append({
                        "type": "replace",
                        "old_line": (i1 + k + 1) if o_txt else None,
                        "new_line": (j1 + k + 1) if n_txt else None,
                        "old": o_txt,
                        "new": n_txt,
                        "old_chunks": oc,
                        "new_chunks": nc,
                    })
            elif tag == "delete":
                removed += i2 - i1
                for k in range(i1, i2):
                    diffs.append({"type": "delete", "old_line": k + 1, "new_line": None, "old": old_lines[k], "new": ""})
            elif tag == "insert":
                added += j2 - j1
                for k in range(j1, j2):
                    diffs.append({"type": "insert", "old_line": None, "new_line": k + 1, "old": "", "new": new_lines[k]})

        report_path = ""
        if req.export_html:
            out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else Path(req.new_path).parent
            out_p = _safe_out(out_dir, Path(req.new_path).stem, "_差异核对报告", ".html")
            rows_html = []
            for d in diffs:
                if d["type"] == "equal":
                    continue
                cls = {"insert": "ins", "delete": "del", "replace": "rep"}.get(d["type"], "")
                badge = {"insert": "新增", "delete": "删除", "replace": "修改"}.get(d["type"], "")
                rows_html.append(
                    f"<tr class='{cls}'><td>{badge}</td><td>{d['old_line'] or '-'}</td><td>{html.escape(d['old'])}</td>"
                    f"<td>{d['new_line'] or '-'}</td><td>{html.escape(d['new'])}</td></tr>"
                )
            doc_html = (
                "<!doctype html><html lang='zh-CN'><head><meta charset='utf-8'><title>文档差异核对报告</title>"
                "<style>body{font-family:'Microsoft YaHei',sans-serif;padding:20px;color:#1e293b}table{width:100%;border-collapse:collapse;font-size:13px}"
                "th,td{border:1px solid #cbd5e1;padding:8px;vertical-align:top}th{background:#f1f5f9}.ins{background:#ecfdf5}.del{background:#fef2f2}.rep{background:#fffbeb}</style></head>"
                f"<body><h2>文档差异核对报告</h2><p>旧版：{html.escape(Path(req.old_path).name)} ｜ 新版：{html.escape(Path(req.new_path).name)} ｜ 生成时间：{datetime.now():%Y-%m-%d %H:%M:%S}</p>"
                f"<p>统计：新增 {added} 处 · 删除 {removed} 处 · 修改 {modified} 处 · 未变 {equal_cnt} 行</p>"
                "<table><thead><tr><th width='60'>类型</th><th width='55'>旧行</th><th>旧版内容</th><th width='55'>新行</th><th>新版内容</th></tr></thead>"
                f"<tbody>{''.join(rows_html) or '<tr><td colspan=5>两份文档正文完全一致，无差异。</td></tr>'}</tbody></table></body></html>"
            )
            out_p.write_text(doc_html, encoding="utf-8")
            report_path = str(out_p)

        return {
            "ok": True,
            "summary": {"added": added, "removed": removed, "modified": modified, "equal": equal_cnt, "similarity": round(sm.ratio() * 100, 1)},
            "diffs": diffs[:2000],
            "report_path": report_path,
        }

    # ---------- N20: 关键信息一键提取 ----------
    @router.post("/extract-info")
    def extract_info(req: ExtractInfoReq):
        sources: list[tuple[str, str]] = []
        if req.raw_text.strip():
            sources.append(("粘贴文本", req.raw_text))
        for f in req.files:
            try:
                sources.append((Path(f).name, "\n".join(_extract_doc_lines(f))))
            except Exception as exc:
                sources.append((Path(f).name, f"读取失败: {exc}"))
        if not sources:
            raise HTTPException(status_code=400, detail="请先拖入文件或粘贴待提取文本")

        compiled: list[tuple[str, str, re.Pattern[str]]] = []
        for cat in req.categories:
            if cat in INFO_PATTERNS:
                label, pat = INFO_PATTERNS[cat]
                compiled.append((cat, label, re.compile(pat)))
        if req.custom_regex.strip():
            try:
                compiled.append(("custom", "自定义规则", re.compile(req.custom_regex.strip())))
            except re.error as exc:
                raise HTTPException(status_code=400, detail=f"自定义正则语法有误：{exc}")

        results: list[dict] = []
        seen: set[tuple[str, str]] = set()
        for src_name, text in sources:
            for key, label, rgx in compiled:
                for m in rgx.finditer(text):
                    val = m.group(0).strip()
                    if not val or (key, val) in seen:
                        continue
                    seen.add((key, val))
                    s0 = max(0, m.start() - 18)
                    s1 = min(len(text), m.end() + 18)
                    ctx = text[s0:s1].replace("\n", " ").strip()
                    results.append({"category": label, "value": val, "source": src_name, "context": ctx})

        excel_path = ""
        if req.export_excel and results:
            base_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else (Path(req.files[0]).parent if req.files else Path.home() / "Desktop")
            out_p = _safe_out(base_dir, f"关键信息提取_{datetime.now():%Y%m%d_%H%M%S}", "", ".xlsx")
            wb = Workbook()
            ws = wb.active
            ws.title = "提取结果"
            ws.append(["序号", "信息类别", "提取内容", "来源"])
            for idx, r in enumerate(results, 1):
                ws.append([idx, r["category"], r["value"], r["source"]])
            wb.save(str(out_p))
            excel_path = str(out_p)

        return {"ok": True, "count": len(results), "items": results, "excel_path": excel_path}

    # ---------- N21: 公文 / 复制文本一键清洗 ----------
    @router.post("/clean-text")
    def clean_text(req: CleanTextReq):
        txt = req.text.replace("\r\n", "\n").replace("\r", "\n")
        if req.fix_pdf_breaks:
            # 将非句末标点结尾的单换行合并为连续段落
            txt = re.sub(r"(?<![。！？；：.!?;:\n])\n(?!\n)", "", txt)
        if req.normalize_punct:
            trans = str.maketrans({",": "，", ";": "；", "?": "？", "!": "！", "(": "（", ")": "）"})
            # 仅在包含中文字符的行进行标点规范，避免破坏纯英文/网址
            fixed_lines = []
            for ln in txt.split("\n"):
                if re.search(r"[\u4e00-\u9fff]", ln) and "http://" not in ln and "https://" not in ln:
                    ln = ln.translate(trans)
                fixed_lines.append(ln)
            txt = "\n".join(fixed_lines)
        lines = txt.split("\n")
        if req.trim_spaces:
            lines = [re.sub(r"[ \t\u3000]+", " ", ln).strip() for ln in lines]
        if req.remove_blank_lines:
            lines = [ln for ln in lines if ln.strip()]
        if req.dedup_lines:
            seen: set[str] = set()
            uniq = []
            for ln in lines:
                if ln not in seen:
                    seen.add(ln)
                    uniq.append(ln)
            lines = uniq
        if req.sort_lines:
            lines = sorted(lines)
        result = "\n".join(lines)
        if req.replace_rules.strip():
            for rule in req.replace_rules.splitlines():
                if "=>" in rule:
                    old_s, new_s = rule.split("=>", 1)
                    if old_s:
                        result = result.replace(old_s, new_s)
        return {
            "ok": True,
            "result": result,
            "orig_chars": len(req.text),
            "new_chars": len(result),
            "line_count": len(result.splitlines()) if result else 0,
        }

    return router
