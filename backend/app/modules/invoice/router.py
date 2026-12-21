"""
模块 4：电子发票批量打印与 A4 智能拼版引擎（源自 发票打印助手，按审阅批示聚焦纯打印拼版）
支持：PDF、图片（JPG/PNG/BMP/WEBP）、ZIP 压缩包自动解包提取、前端渲染传入的 OFD 高清图；
支持每页 1 / 2 / 4 张 A4 智能拼版、纵横向切换、虚线裁剪线、单张位置微调与缩放，一键导出高清打印 PDF。
"""
from __future__ import annotations

import base64
import io
import os
import subprocess
import sys
import time
import uuid
import zipfile
from pathlib import Path
from typing import Literal, Optional

import fitz
import numpy as np
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from app.core.storage import AppStorage
from app.core.task_center import GlobalTaskCenter, GlobalTaskRecord

INVOICE_EXTS = {".pdf", ".jpg", ".jpeg", ".png", ".bmp", ".webp", ".ofd"}


class InvoiceItemConfig(BaseModel):
    path: str = ""
    name: str = ""
    # 若前端已将 OFD 渲染为 PNG base64，可直接传入用于拼版
    image_base64: Optional[str] = None
    dx_mm: float = Field(default=0.0, ge=-80.0, le=80.0)
    dy_mm: float = Field(default=0.0, ge=-80.0, le=80.0)
    scale: float = Field(default=1.0, ge=0.1, le=5.0)


class InvoiceLayoutConfig(BaseModel):
    per_page: Literal[1, 2, 4] = 2
    orientation: Literal["portrait", "landscape"] = "portrait"
    scale_mode: Literal["fit", "fill"] = "fit"
    auto_trim_margin: bool = False
    margin_mm: float = Field(default=8.0, ge=0.0, le=30.0)
    gap_mm: float = Field(default=6.0, ge=0.0, le=20.0)
    show_cut_lines: bool = True
    output_dir: str = ""
    output_name: str = "电子发票合并打印.pdf"


class ScanInvoiceDirReq(BaseModel):
    dir_path: str


class PrintPdfReq(BaseModel):
    pdf_path: str


class ExtractZipReq(BaseModel):
    zip_path: str


class ComposeInvoiceReq(BaseModel):
    items: list[InvoiceItemConfig]
    layout: InvoiceLayoutConfig = Field(default_factory=InvoiceLayoutConfig)


MM_TO_PT = 72.0 / 25.4


def _load_invoice_as_png_bytes(item: InvoiceItemConfig, dpi: int = 200) -> bytes:
    """将单张发票（PDF / 图片 / OFD base64）统一转为高清无损 PNG 字节。"""
    if item.image_base64:
        b64 = item.image_base64.split(",", 1)[-1]
        return base64.b64decode(b64)

    p = Path(item.path)
    if not p.is_file():
        raise FileNotFoundError(f"发票文件不存在：{item.path}")

    ext = p.suffix.lower()
    if ext == ".pdf":
        doc = fitz.open(str(p))
        try:
            if len(doc) == 0:
                raise ValueError("空 PDF 发票文件")
            zoom = dpi / 72.0
            pix = doc[0].get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
            return pix.tobytes("png")
        finally:
            doc.close()
    elif ext in (".jpg", ".jpeg", ".png", ".bmp", ".webp"):
        with Image.open(p) as raw:
            im = ImageOps.exif_transpose(raw).convert("RGB")
            buf = io.BytesIO()
            im.save(buf, format="PNG")
            return buf.getvalue()
    else:
        raise ValueError(f"请先在前端完成 OFD 渲染或导入 PDF/图片发票：{p.name}")


def _trim_white_borders(im: Image.Image) -> Image.Image:
    """自动裁去发票扫描件四周多余纯白留白。"""
    arr = np.array(im.convert("RGB"))
    mask = np.any(arr < 245, axis=-1)
    coords = np.argwhere(mask)
    if coords.size == 0:
        return im
    y0, x0 = coords.min(axis=0)
    y1, x1 = coords.max(axis=0) + 1
    pad = 6
    return im.crop((max(0, int(x0) - pad), max(0, int(y0) - pad), min(im.width, int(x1) + pad), min(im.height, int(y1) + pad)))


def _build_a4_imposition_pdf(items: list[InvoiceItemConfig], layout: InvoiceLayoutConfig, out_pdf_path: str) -> int:
    """将发票列表按每页 1 / 2 / 4 张高精度拼版为标准 A4 打印 PDF，返回输出页数。"""
    w_pt, h_pt = (595.28, 841.89) if layout.orientation == "portrait" else (841.89, 595.28)
    margin = layout.margin_mm * MM_TO_PT
    gap = layout.gap_mm * MM_TO_PT

    if layout.per_page == 1:
        cols, rows = 1, 1
    elif layout.per_page == 2:
        cols, rows = (1, 2) if layout.orientation == "portrait" else (2, 1)
    else:
        cols, rows = 2, 2

    cell_w = (w_pt - margin * 2 - gap * (cols - 1)) / cols
    cell_h = (h_pt - margin * 2 - gap * (rows - 1)) / rows

    doc = fitz.open()
    try:
        per_page = layout.per_page
        for start in range(0, len(items), per_page):
            batch = items[start : start + per_page]
            page = doc.new_page(width=w_pt, height=h_pt)

            if layout.show_cut_lines and per_page > 1:
                shape = page.new_shape()
                if rows == 2:
                    mid_y = h_pt / 2.0
                    shape.draw_line(fitz.Point(margin, mid_y), fitz.Point(w_pt - margin, mid_y))
                if cols == 2:
                    mid_x = w_pt / 2.0
                    shape.draw_line(fitz.Point(mid_x, margin), fitz.Point(mid_x, h_pt - margin))
                shape.finish(color=(0.65, 0.68, 0.72), width=0.6, dashes="[4 4] 0")
                shape.commit()

            for idx_in_page, inv in enumerate(batch):
                r = idx_in_page // cols
                c = idx_in_page % cols
                cx0 = margin + c * (cell_w + gap)
                cy0 = margin + r * (cell_h + gap)

                png_b = _load_invoice_as_png_bytes(inv, dpi=220)
                with Image.open(io.BytesIO(png_b)) as raw_im:
                    im = _trim_white_borders(raw_im) if layout.auto_trim_margin else raw_im
                    iw, ih = im.size
                    if layout.auto_trim_margin:
                        buf = io.BytesIO()
                        im.save(buf, format="PNG")
                        png_b = buf.getvalue()

                aspect = iw / max(1, ih)
                if layout.scale_mode == "fill":
                    if cell_w / max(1, cell_h) < aspect:
                        draw_h = cell_h * inv.scale
                        draw_w = draw_h * aspect
                    else:
                        draw_w = cell_w * inv.scale
                        draw_h = draw_w / max(0.01, aspect)
                else:
                    if cell_w / max(1, cell_h) > aspect:
                        draw_h = cell_h * inv.scale
                        draw_w = draw_h * aspect
                    else:
                        draw_w = cell_w * inv.scale
                        draw_h = draw_w / max(0.01, aspect)

                center_x = cx0 + cell_w / 2.0 + inv.dx_mm * MM_TO_PT
                center_y = cy0 + cell_h / 2.0 + inv.dy_mm * MM_TO_PT
                rect = fitz.Rect(center_x - draw_w / 2.0, center_y - draw_h / 2.0, center_x + draw_w / 2.0, center_y + draw_h / 2.0)
                page.insert_image(rect, stream=png_b, keep_proportion=False)

        Path(out_pdf_path).parent.mkdir(parents=True, exist_ok=True)
        doc.save(out_pdf_path, garbage=3, deflate=True)
        return len(doc)
    finally:
        doc.close()


def register_invoice_routes(storage: AppStorage, task_center: GlobalTaskCenter) -> APIRouter:
    router = APIRouter(prefix="/api/invoice", tags=["电子发票批量打印"])

    @router.post("/scan-dir")
    def scan_dir(req: ScanInvoiceDirReq):
        if not os.path.isdir(req.dir_path):
            raise HTTPException(status_code=400, detail=f"目录不存在：{req.dir_path}")
        found = [
            os.path.join(req.dir_path, fn)
            for fn in sorted(os.listdir(req.dir_path))
            if os.path.isfile(os.path.join(req.dir_path, fn)) and Path(fn).suffix.lower() in (INVOICE_EXTS | {".zip"})
        ]
        return {"count": len(found), "files": found}

    @router.post("/open-print")
    def open_print(req: PrintPdfReq):
        if not os.path.isfile(req.pdf_path):
            raise HTTPException(status_code=400, detail="待打印 PDF 文件不存在")
        if sys.platform == "win32":
            os.startfile(req.pdf_path)  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["xdg-open", req.pdf_path])
        return {"ok": True}

    @router.post("/extract-zip")
    def extract_zip(req: ExtractZipReq):
        zp = Path(req.zip_path)
        if not zp.is_file():
            raise HTTPException(status_code=400, detail=f"压缩包不存在：{req.zip_path}")
        out_dir = storage.cache_dir / f"inv_zip_{uuid.uuid4().hex[:8]}"
        out_dir.mkdir(parents=True, exist_ok=True)
        extracted: list[str] = []
        with zipfile.ZipFile(zp, "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                fname = Path(info.filename).name
                if Path(fname).suffix.lower() in INVOICE_EXTS:
                    dst = out_dir / fname
                    c = 1
                    while dst.exists():
                        dst = out_dir / f"{dst.stem}_{c}{dst.suffix}"
                        c += 1
                    dst.write_bytes(zf.read(info.filename))
                    extracted.append(str(dst))
        return {"count": len(extracted), "files": extracted}

    @router.get("/preview-item")
    def preview_item(path: str):
        try:
            png_b = _load_invoice_as_png_bytes(InvoiceItemConfig(path=path), dpi=130)
            return Response(content=png_b, media_type="image/png")
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/compose-start")
    def compose_start(req: ComposeInvoiceReq):
        if not req.items:
            raise HTTPException(status_code=400, detail="待拼版发票列表不能为空")

        src_names = [it.path or it.name or f"invoice_{i+1}" for i, it in enumerate(req.items)]
        rec = task_center.create_task("invoice", f"电子发票 A4 拼版打印 ({len(req.items)} 张)", src_names[:1])

        def _worker(task: GlobalTaskRecord) -> None:
            with task.lock:
                task.items[0].status = "running"
            t0 = time.perf_counter()
            try:
                first_path = next((it.path for it in req.items if it.path and os.path.isfile(it.path)), "")
                out_dir = Path(req.layout.output_dir.strip()) if req.layout.output_dir.strip() else (
                    Path(first_path).parent if first_path else storage.updates_dir
                )
                out_dir.mkdir(parents=True, exist_ok=True)
                name = req.layout.output_name.strip() or "电子发票合并打印.pdf"
                if not name.lower().endswith(".pdf"):
                    name += ".pdf"
                cand = out_dir / name
                c = 1
                while cand.exists():
                    cand = out_dir / f"{cand.stem}({c}).pdf"
                    c += 1

                pages = _build_a4_imposition_pdf(req.items, req.layout, str(cand))
                with task.lock:
                    it = task.items[0]
                    it.status = "success"
                    it.output_path = str(cand)
                    it.duration_ms = int((time.perf_counter() - t0) * 1000)
                    it.message = f"拼版完成：共 {len(req.items)} 张发票合并为 {pages} 页 A4 PDF"
                    task.completed = 1
                    task.success_count = 1
                    task.progress_percent = 100
            except Exception as exc:
                with task.lock:
                    it = task.items[0]
                    it.status = "failed"
                    it.message = str(exc)
                    task.completed = 1
                    task.failed_count = 1
                    task.progress_percent = 100

        return task_center.run_in_background(rec, _worker)

    return router
