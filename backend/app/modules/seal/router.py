"""
模块 1：PDF / Word / 图片 骑缝章与电子签章路由 (/api/seal/*)
复用公共 AppStorage 与 GlobalTaskCenter，支持任务产出自动流转至下一模块。
"""
from __future__ import annotations

import base64
import io
import os
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from PIL import Image
from pydantic import BaseModel

from app.core.storage import AppStorage
from app.core.task_center import GlobalTaskCenter, GlobalTaskRecord
from app.modules.seal.doc_converter import ensure_pdf_for_source, is_supported_file
from app.modules.seal.models import (
    BatchFileItem,
    BatchTaskRequest,
    CrossPageConfig,
    ExtractMode,
    OutputConfig,
    SealCategory,
    SimpleSealRequest,
    StampJobConfig,
)
from app.modules.seal.pdf_engine import (
    generate_cross_page_verify_preview,
    get_pdf_info,
    render_pdf_page_png,
    stamp_pdf_document,
)
from app.modules.seal.pdf_security import encrypt_pdf_file, generate_self_signed_pfx, inspect_pfx_certificate, sign_pdf_file
from app.modules.seal.seal_image import extract_seal, generate_simple_seal, image_to_png_bytes


class ScanDirReq(BaseModel):
    dir_path: str
    recursive: bool = False


class DocInfoReq(BaseModel):
    path: str
    open_password: str = ""


class CrossVerifyReq(BaseModel):
    total_pages: int
    config: CrossPageConfig


class CertInspectReq(BaseModel):
    pfx_path: str
    password: str = ""


class CertGenReq(BaseModel):
    common_name: str = "FeiOStudio 电子签章"
    organization: str = "本地签章中心"
    password: str = "123456"
    valid_days: int = 3650


def _resolve_output_path(source_path: str, output_cfg: OutputConfig, index: int, force_ext: str = ".pdf") -> str:
    src = Path(source_path)
    out_dir = src.parent if (output_cfg.save_in_source_dir or not output_cfg.output_dir.strip()) else Path(output_cfg.output_dir.strip())
    out_dir.mkdir(parents=True, exist_ok=True)
    now = datetime.now()
    tpl = (output_cfg.naming_template or "{name}_已盖章").strip()
    rendered = (
        tpl.replace("{name}", src.stem)
        .replace("{date}", now.strftime("%Y%m%d"))
        .replace("{time}", now.strftime("%H%M%S"))
        .replace("{index}", f"{index:03d}")
    )
    for bad in '<>:"/\\|?*':
        rendered = rendered.replace(bad, "_")
    if not rendered.lower().endswith(force_ext):
        rendered += force_ext
    cand = out_dir / rendered
    if cand.resolve() == src.resolve() or cand.exists():
        stem = cand.stem
        c = 1
        while True:
            alt = out_dir / f"{stem}({c}){force_ext}"
            if alt.resolve() != src.resolve() and not alt.exists():
                cand = alt
                break
            c += 1
    return str(cand)


def register_seal_routes(storage: AppStorage, task_center: GlobalTaskCenter) -> APIRouter:
    router = APIRouter(prefix="/api/seal", tags=["骑缝与电子签章"])

    @router.post("/scan-dir")
    def scan_dir(req: ScanDirReq):
        if not os.path.isdir(req.dir_path):
            raise HTTPException(status_code=400, detail=f"目录不存在：{req.dir_path}")
        found: list[str] = []
        if req.recursive:
            for root, _, files in os.walk(req.dir_path):
                for fn in sorted(files):
                    full = os.path.join(root, fn)
                    if is_supported_file(full):
                        found.append(full)
        else:
            for fn in sorted(os.listdir(req.dir_path)):
                full = os.path.join(req.dir_path, fn)
                if os.path.isfile(full) and is_supported_file(full):
                    found.append(full)
        return {"count": len(found), "files": found}

    @router.post("/info")
    def doc_info(req: DocInfoReq):
        try:
            working_pdf, src_type = ensure_pdf_for_source(req.path, storage.cache_dir)
            info = get_pdf_info(working_pdf, open_password=req.open_password)
            info["path"] = req.path
            info["filename"] = os.path.basename(req.path)
            info["file_size"] = os.path.getsize(req.path)
            info["source_type"] = src_type
            return info
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.get("/render")
    def doc_render(path: str = Query(...), page: int = Query(0, ge=0), dpi: int = Query(120, ge=36, le=300), password: str = Query("")):
        try:
            working_pdf, _ = ensure_pdf_for_source(path, storage.cache_dir)
            png_bytes, w_mm, h_mm = render_pdf_page_png(working_pdf, page_index=page, dpi=dpi, open_password=password)
            return Response(
                content=png_bytes,
                media_type="image/png",
                headers={
                    "X-Page-Width-MM": str(w_mm),
                    "X-Page-Height-MM": str(h_mm),
                    "Access-Control-Expose-Headers": "X-Page-Width-MM, X-Page-Height-MM",
                },
            )
        except PermissionError as exc:
            raise HTTPException(status_code=401, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/seals/extract-preview")
    async def seal_extract_preview(
        file: UploadFile = File(...),
        mode: ExtractMode = Form("smart_red"),
        threshold: int = Form(50),
        auto_crop: bool = Form(True),
    ):
        try:
            raw = await file.read()
            with Image.open(io.BytesIO(raw)) as im:
                res = extract_seal(im, mode=mode, threshold=threshold, auto_crop=auto_crop)
            return Response(content=image_to_png_bytes(res), media_type="image/png")
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/seals/import")
    async def seal_import(
        file: UploadFile = File(...),
        name: str = Form("未命名印章"),
        category: SealCategory = Form("official"),
        default_size_mm: float = Form(40.0),
        mode: ExtractMode = Form("smart_red"),
        threshold: int = Form(50),
        auto_crop: bool = Form(True),
    ):
        try:
            raw = await file.read()
            with Image.open(io.BytesIO(raw)) as im:
                processed = extract_seal(im, mode=mode, threshold=threshold, auto_crop=auto_crop)
            return storage.save_seal(processed, name=name, category=category, default_size_mm=default_size_mm)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.get("/seals")
    def list_seals():
        return storage.list_seals()

    @router.get("/seals/{seal_id}/image")
    def get_seal_image(seal_id: str):
        p = storage.get_seal_image_path(seal_id)
        if not p:
            raise HTTPException(status_code=404, detail="印章图片不存在")
        return FileResponse(str(p), media_type="image/png")

    @router.delete("/seals/{seal_id}")
    def delete_seal(seal_id: str):
        if not storage.delete_seal(seal_id):
            raise HTTPException(status_code=404, detail="未找到印章")
        return {"ok": True}

    @router.post("/seals/generate")
    def generate_seal(req: SimpleSealRequest):
        img = generate_simple_seal(req)
        png_bytes = image_to_png_bytes(img)
        asset = None
        if req.save_to_library:
            cat = "date" if req.style == "date" else ("personal" if req.style == "square" else "official")
            asset = storage.save_seal(img, name=req.asset_name or req.center_text or req.top_text or "简易印章", category=cat, default_size_mm=req.default_size_mm)
        return {
            "preview_base64": "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii"),
            "width_px": img.width,
            "height_px": img.height,
            "asset": asset,
        }

    @router.post("/cross-page/verify-preview")
    def cross_verify(req: CrossVerifyReq):
        if not req.config.seal_id:
            raise HTTPException(status_code=400, detail="请先选择骑缝章印章")
        seal_img = storage.load_seal_image(req.config.seal_id)
        res = generate_cross_page_verify_preview(seal_img, req.total_pages, req.config)
        return {
            "valid": res["valid"],
            "message": res["message"],
            "group_count": res["group_count"],
            "target_pages": res["target_pages"],
            "stitched_base64": "data:image/png;base64," + base64.b64encode(res["stitched_png_bytes"]).decode("ascii") if res["stitched_png_bytes"] else "",
            "exploded_base64": "data:image/png;base64," + base64.b64encode(res["exploded_png_bytes"]).decode("ascii") if res["exploded_png_bytes"] else "",
        }

    @router.post("/cert/inspect")
    def cert_inspect(req: CertInspectReq):
        try:
            return inspect_pfx_certificate(req.pfx_path, req.password)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/cert/generate")
    def cert_gen(req: CertGenReq):
        out_path = storage.certs_dir / f"{req.common_name or 'cert'}.pfx"
        return generate_self_signed_pfx(out_path, common_name=req.common_name, organization=req.organization, password=req.password, valid_days=req.valid_days)

    @router.post("/batch-start")
    def batch_start(req: BatchTaskRequest):
        if not req.files:
            raise HTTPException(status_code=400, detail="待盖章文件列表不能为空")
        rec = task_center.create_task("seal", f"骑缝与电子签章 ({len(req.files)} 个文件)", [f.path for f in req.files])

        def _process_one(task: GlobalTaskRecord, idx: int, item: BatchFileItem) -> None:
            if not task.wait_if_paused():
                with task.lock:
                    task.items[idx].status = "cancelled"
                    task.items[idx].message = "用户取消"
                    task.completed += 1
                return
            task.maybe_gc(idx)
            with task.lock:
                task.items[idx].status = "running"
            t0 = time.perf_counter()
            out_path = ""
            try:
                working_pdf, src_type = ensure_pdf_for_source(item.path, storage.cache_dir)
                keep_img = (
                    src_type == "image"
                    and req.config.output.image_output_format == "keep_image"
                    and req.config.signature.mode == "none"
                    and not req.config.encryption.enabled
                )
                if keep_img:
                    out_path = _resolve_output_path(item.path, req.config.output, idx + 1, force_ext=".png")
                    tmp_pdf = str(storage.cache_dir / f"seal_img_{uuid.uuid4().hex[:8]}.pdf")
                    summary = stamp_pdf_document(working_pdf, tmp_pdf, req.config, storage.load_seal_image, item.open_password)
                    png_bytes, _, _ = render_pdf_page_png(tmp_pdf, page_index=0, dpi=200)
                    Path(out_path).write_bytes(png_bytes)
                    if os.path.exists(tmp_pdf):
                        os.unlink(tmp_pdf)
                else:
                    out_path = _resolve_output_path(item.path, req.config.output, idx + 1, force_ext=".pdf")
                    summary = stamp_pdf_document(working_pdf, out_path, req.config, storage.load_seal_image, item.open_password)
                    if req.config.signature.mode != "none":
                        sign_pdf_file(out_path, out_path, req.config.signature, storage.certs_dir)
                    if req.config.encryption.enabled:
                        encrypt_pdf_file(out_path, out_path, req.config.encryption)
                elapsed = int((time.perf_counter() - t0) * 1000)
                with task.lock:
                    it = task.items[idx]
                    it.status = "success"
                    it.output_path = out_path
                    it.duration_ms = elapsed
                    it.message = f"盖章成功（共 {summary['page_count']} 页）"
                    task.completed += 1
                    task.success_count += 1
                    task.progress_percent = int(task.completed * 100 / max(1, task.total))
            except Exception as exc:
                if out_path and os.path.exists(out_path) and os.path.abspath(out_path) != os.path.abspath(item.path):
                    try:
                        os.unlink(out_path)
                    except OSError:
                        pass
                with task.lock:
                    it = task.items[idx]
                    it.status = "failed"
                    it.message = str(exc)
                    task.completed += 1
                    task.failed_count += 1
                    task.progress_percent = int(task.completed * 100 / max(1, task.total))

        def _worker(task: GlobalTaskRecord) -> None:
            workers = min(req.max_workers, max(1, len(req.files)))
            with ThreadPoolExecutor(max_workers=workers) as pool:
                futs = [pool.submit(_process_one, task, i, f) for i, f in enumerate(req.files)]
                for fu in futs:
                    fu.result()

        def _retry(failed: list[str]) -> dict:
            fset = set(failed)
            sub_items = [f for f in req.files if f.path in fset]
            return batch_start(req.model_copy(update={"files": sub_items}))

        return task_center.run_in_background(rec, _worker, retry_factory=_retry)

    return router
