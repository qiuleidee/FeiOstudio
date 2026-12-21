"""
模块 2：白板与纸质文档批量扫描增强引擎（V1.1 双算法彻底重构版）
- 自动读取手机照片 EXIF 方向并扶正
- 引擎 A（whiteboard_color）：反光白板 / 彩字打印增强（LAB 多尺度光照归一化 + 自适应白场纯净化 + 彩字提纯 + 防全白兜底）
- 引擎 B（document_bw）：文本照片转高清黑白扫描件（光照去阴影 + 保边去纸纹 + Sauvola 局部动态软阈值 + 孤立椒盐噪点剔除）
- 橡皮擦纯白涂抹严格在增强后执行，消除涂抹边缘黑边
"""
from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Literal, Optional

import cv2
import fitz
import numpy as np
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

from app.core.task_center import GlobalTaskCenter, GlobalTaskRecord

IMG_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".tif", ".tiff"}


class EraserStroke(BaseModel):
    points: list[tuple[float, float]]
    radius_ratio: float = Field(default=0.025, gt=0.002, le=0.2)


class CropRect(BaseModel):
    """归一化裁切矩形 [0, 1]"""
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    w: float = Field(gt=0.02, le=1.0)
    h: float = Field(gt=0.02, le=1.0)


class FileTransform(BaseModel):
    rotation_deg: int = Field(default=0, description="0 / 90 / 180 / 270")
    crop: Optional[CropRect] = None
    strokes: list[EraserStroke] = Field(default_factory=list)


class EnhanceSettings(BaseModel):
    algorithm_mode: Literal["whiteboard_color", "document_bw"] = "whiteboard_color"
    gamma: float = Field(default=1.0, ge=0.3, le=3.0)
    bg_dilate_size: int = Field(default=21, ge=3, le=61)
    bg_blur_size: int = Field(default=41, ge=11, le=151)
    adaptive_block_size: int = Field(default=41, ge=11, le=151)
    adaptive_C: int = Field(default=16, ge=0, le=50)
    black_clip: int = Field(default=15, ge=0, le=128)
    stroke_weight: int = Field(default=0, ge=-3, le=3)
    denoise_strength: int = Field(default=3, ge=1, le=9)
    usm_amount: float = Field(default=0.8, ge=0.0, le=3.0)


PRESETS: dict[str, EnhanceSettings] = {
    "balanced": EnhanceSettings(
        algorithm_mode="whiteboard_color",
        gamma=1.0, bg_dilate_size=21, bg_blur_size=41, adaptive_block_size=41,
        adaptive_C=16, black_clip=15, stroke_weight=0, denoise_strength=3, usm_amount=0.8,
    ),
    "document_scan": EnhanceSettings(
        algorithm_mode="document_bw",
        gamma=1.0, bg_dilate_size=19, bg_blur_size=39, adaptive_block_size=35,
        adaptive_C=15, black_clip=0, stroke_weight=0, denoise_strength=3, usm_amount=1.0,
    ),
}


def _adjust_gamma(image: np.ndarray, gamma: float) -> np.ndarray:
    if abs(gamma - 1.0) < 1e-3:
        return image
    inv = 1.0 / gamma
    table = np.array([((i / 255.0) ** inv) * 255 for i in range(256)], dtype=np.uint8)
    return cv2.LUT(image, table)


def _apply_geom_transform(img: np.ndarray, transform: Optional[FileTransform]) -> np.ndarray:
    """前置几何变换：旋转 + 框选裁切（不含橡皮擦）。"""
    if transform is None:
        return img
    out = img.copy()
    rot = transform.rotation_deg % 360
    if rot == 90:
        out = cv2.rotate(out, cv2.ROTATE_90_CLOCKWISE)
    elif rot == 180:
        out = cv2.rotate(out, cv2.ROTATE_180)
    elif rot == 270:
        out = cv2.rotate(out, cv2.ROTATE_90_COUNTERCLOCKWISE)

    if transform.crop is not None:
        h, w = out.shape[:2]
        x0 = max(0, min(w - 2, int(round(transform.crop.x * w))))
        y0 = max(0, min(h - 2, int(round(transform.crop.y * h))))
        x1 = max(x0 + 2, min(w, int(round((transform.crop.x + transform.crop.w) * w))))
        y1 = max(y0 + 2, min(h, int(round((transform.crop.y + transform.crop.h) * h))))
        out = out[y0:y1, x0:x1]
    return out


def _apply_eraser_strokes(img: np.ndarray, transform: Optional[FileTransform]) -> np.ndarray:
    """后置橡皮擦纯白涂抹：在增强之后执行，彻底避免光照归一化在涂抹边缘产生黑线。"""
    if transform is None or not transform.strokes:
        return img
    out = img.copy()
    h, w = out.shape[:2]
    for st in transform.strokes:
        if not st.points:
            continue
        r = max(3, int(round(st.radius_ratio * max(w, h))))
        pts = [(int(round(x * w)), int(round(y * h))) for x, y in st.points]
        if len(pts) == 1:
            cv2.circle(out, pts[0], r, (255, 255, 255), -1, lineType=cv2.LINE_AA)
        else:
            for i in range(len(pts) - 1):
                cv2.line(out, pts[i], pts[i + 1], (255, 255, 255), thickness=r * 2, lineType=cv2.LINE_AA)
    return out


def _estimate_illumination(gray: np.ndarray, dilate_base: int, blur_base: int) -> np.ndarray:
    """多尺度光照背景估计（缩放核，消除反光斑块与四角阴影，保护粗字迹不被吞噬）。"""
    scale = max(1.0, gray.shape[1] / 1200.0)
    d_sz = max(7, int(dilate_base * scale))
    if d_sz % 2 == 0:
        d_sz += 1
    b_sz = max(15, int(blur_base * scale))
    if b_sz % 2 == 0:
        b_sz += 1
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (d_sz, d_sz))
    # 形态学闭运算抹去深色笔迹，保留平滑纸面与反光分布
    bg_closed = cv2.morphologyEx(gray, cv2.MORPH_CLOSE, kernel)
    bg = cv2.GaussianBlur(bg_closed, (b_sz, b_sz), 0)
    return np.maximum(bg, 1).astype(np.uint8)


def _enhance_whiteboard_color(work: np.ndarray, settings: EnhanceSettings) -> np.ndarray:
    """引擎 A：反光白板 / 彩字打印增强（LAB 空间去反光 + 纯白底拉伸 + 彩字提纯 + 防全白兜底）。"""
    if abs(settings.gamma - 1.0) > 1e-3:
        work = _adjust_gamma(work, settings.gamma)

    lab = cv2.cvtColor(work, cv2.COLOR_BGR2LAB)
    l_ch, a_ch, b_ch = cv2.split(lab)

    bg = _estimate_illumination(l_ch, settings.bg_dilate_size, settings.bg_blur_size)
    # 除法消除玻璃反光与灯光梯度
    norm = np.clip((l_ch.astype(np.float32) / bg.astype(np.float32)) * 255.0, 0, 255).astype(np.uint8)

    # 自适应白场/黑场拉伸（保留灰阶抗锯齿，不硬二值化）
    white_pct = max(72.0, min(97.0, 94.0 - settings.adaptive_C * 0.45))
    p_white = float(np.percentile(norm, white_pct))
    p_black = float(min(p_white - 30.0, settings.black_clip * 1.5))
    stretched = np.clip((norm.astype(np.float32) - p_black) * 255.0 / max(15.0, p_white - p_black), 0, 255).astype(np.uint8)

    # 防全白安全兜底：若前景占比异常低于 0.3%，自动放宽白场阈值重算
    if float(np.mean(stretched < 235)) < 0.003:
        p_white_safe = float(np.percentile(norm, 99.0))
        p_black_safe = float(np.percentile(norm, 1.0))
        stretched = np.clip((norm.astype(np.float32) - p_black_safe) * 255.0 / max(10.0, p_white_safe - p_black_safe), 0, 255).astype(np.uint8)

    # 笔画粗细灰度域微调
    w_val = settings.stroke_weight
    if w_val > 0:
        k = cv2.getStructuringElement(cv2.MORPH_CROSS, (w_val * 2 + 1, w_val * 2 + 1))
        stretched = cv2.erode(stretched, k, iterations=1)
    elif w_val < 0:
        k = cv2.getStructuringElement(cv2.MORPH_CROSS, (abs(w_val) * 2 + 1, abs(w_val) * 2 + 1))
        stretched = cv2.dilate(stretched, k, iterations=1)

    if settings.usm_amount > 0:
        blur_u = cv2.GaussianBlur(stretched, (0, 0), 2.0)
        stretched = np.clip(cv2.addWeighted(stretched, 1.0 + settings.usm_amount * 0.6, blur_u, -settings.usm_amount * 0.6, 0), 0, 255).astype(np.uint8)

    # 纸底纯白去色 + 笔迹适度提纯色彩
    bg_mask = stretched >= 242
    a_f = (a_ch.astype(np.float32) - 128.0) * 1.18 + 128.0
    b_f = (b_ch.astype(np.float32) - 128.0) * 1.18 + 128.0
    a_out = np.where(bg_mask, 128.0, np.clip(a_f, 0, 255)).astype(np.uint8)
    b_out = np.where(bg_mask, 128.0, np.clip(b_f, 0, 255)).astype(np.uint8)

    merged = cv2.merge([stretched, a_out, b_out])
    return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)


def _sauvola_soft_binarize(norm: np.ndarray, win: int, k: float) -> np.ndarray:
    """Sauvola 局部动态软阈值：无字纸底纯白、密集小字清晰不断笔，保留边缘抗锯齿。"""
    f = norm.astype(np.float32)
    mean = cv2.boxFilter(f, cv2.CV_32F, (win, win), borderType=cv2.BORDER_REPLICATE)
    sq_mean = cv2.boxFilter(f * f, cv2.CV_32F, (win, win), borderType=cv2.BORDER_REPLICATE)
    std = np.sqrt(np.maximum(sq_mean - mean * mean, 0.0))
    thresh = mean * (1.0 + k * (std / 128.0 - 1.0))

    # 软阈值线性过渡（抗锯齿打印效果）：低于 thresh-14 全黑，高于 thresh+6 全白
    soft = np.clip((f - (thresh - 14.0)) / 20.0 * 255.0, 0, 255).astype(np.uint8)
    return soft


def _enhance_document_bw(work: np.ndarray, settings: EnhanceSettings) -> np.ndarray:
    """引擎 B：手机拍纸质文档转高清黑白打印扫描件（Sauvola 动态软阈值 + 连通域去孤立椒盐点）。"""
    if abs(settings.gamma - 1.0) > 1e-3:
        work = _adjust_gamma(work, settings.gamma)

    gray = cv2.cvtColor(work, cv2.COLOR_BGR2GRAY)
    bg = _estimate_illumination(gray, settings.bg_dilate_size, settings.bg_blur_size)
    norm = np.clip((gray.astype(np.float32) / bg.astype(np.float32)) * 255.0, 0, 255).astype(np.uint8)

    # 轻度保边双边滤波去除纸张纹理噪点
    norm = cv2.bilateralFilter(norm, 5, 25, 25)

    if settings.black_clip > 0:
        bp = settings.black_clip
        norm = np.clip((norm.astype(np.int16) - bp) * 255 / max(1, 255 - bp), 0, 255).astype(np.uint8)

    if settings.usm_amount > 0:
        blur_u = cv2.GaussianBlur(norm, (0, 0), 2.0)
        norm = np.clip(cv2.addWeighted(norm, 1.0 + settings.usm_amount * 0.5, blur_u, -settings.usm_amount * 0.5, 0), 0, 255).astype(np.uint8)

    win = max(15, settings.adaptive_block_size if settings.adaptive_block_size % 2 == 1 else settings.adaptive_block_size + 1)
    k = max(0.04, min(0.40, 0.05 + settings.adaptive_C * 0.008))
    out = _sauvola_soft_binarize(norm, win, k)

    # 防全白兜底
    if float(np.mean(out < 200)) < 0.002:
        out = _sauvola_soft_binarize(norm, win, 0.04)

    # 笔画粗细微调
    w_val = settings.stroke_weight
    if w_val > 0:
        ker = cv2.getStructuringElement(cv2.MORPH_CROSS, (w_val * 2 + 1, w_val * 2 + 1))
        out = cv2.erode(out, ker, iterations=1)
    elif w_val < 0:
        ker = cv2.getStructuringElement(cv2.MORPH_CROSS, (abs(w_val) * 2 + 1, abs(w_val) * 2 + 1))
        out = cv2.dilate(out, ker, iterations=1)

    # 连通域剔除微小孤立椒盐黑点（保留标点与精细汉字笔画）
    if settings.denoise_strength > 1:
        dark_mask = (out < 180).astype(np.uint8)
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(dark_mask, connectivity=8)
        min_area = max(2, settings.denoise_strength)
        if num_labels > 1:
            small_ids = np.where(stats[1:, cv2.CC_STAT_AREA] < min_area)[0] + 1
            if len(small_ids) > 0:
                remove_mask = np.isin(labels, small_ids)
                out[remove_mask] = 255

    return cv2.cvtColor(out, cv2.COLOR_GRAY2BGR)


def enhance_board_image(img: np.ndarray, settings: EnhanceSettings, transform: Optional[FileTransform] = None) -> np.ndarray:
    """统一扫描增强入口：几何变换 -> 双引擎算法 -> 后置橡皮擦纯白融合。"""
    work = _apply_geom_transform(img, transform)
    if settings.algorithm_mode == "document_bw":
        enhanced = _enhance_document_bw(work, settings)
    else:
        enhanced = _enhance_whiteboard_color(work, settings)
    return _apply_eraser_strokes(enhanced, transform)


def _read_cv_image(path: str) -> np.ndarray:
    """自动校正手机拍摄 EXIF 方向并解码为 OpenCV BGR。"""
    if not os.path.isfile(path):
        raise FileNotFoundError(f"图片文件不存在：{path}")
    try:
        with Image.open(path) as raw:
            fixed = ImageOps.exif_transpose(raw).convert("RGB")
            arr = np.array(fixed)
            return cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
    except Exception:
        data = np.fromfile(path, dtype=np.uint8)
        img = cv2.imdecode(data, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError(f"无法解码图片文件：{path}")
        return img


class ScanDirReq(BaseModel):
    dir_path: str


class PreviewRequest(BaseModel):
    path: str
    settings: EnhanceSettings = Field(default_factory=EnhanceSettings)
    transform: Optional[FileTransform] = None
    strokes: list[EraserStroke] = Field(default_factory=list)
    show_original: bool = False
    max_width: int = Field(default=1400, ge=300, le=3000)


class BatchEnhanceRequest(BaseModel):
    files: list[str]
    settings: EnhanceSettings = Field(default_factory=EnhanceSettings)
    transforms_map: dict[str, FileTransform] = Field(default_factory=dict)
    strokes_map: dict[str, list[EraserStroke]] = Field(default_factory=dict)
    output_mode: Literal["images", "merged_pdf", "both"] = "images"
    output_format: Literal["png", "jpg"] = "png"
    output_suffix: str = "_scan"
    save_in_source_dir: bool = True
    output_dir: str = ""
    merged_pdf_name: str = "白板增强合并文档.pdf"


def register_whiteboard_routes(task_center: GlobalTaskCenter) -> APIRouter:
    router = APIRouter(prefix="/api/whiteboard", tags=["白板扫描增强"])

    @router.post("/scan-dir")
    def scan_dir(req: ScanDirReq):
        if not os.path.isdir(req.dir_path):
            raise HTTPException(status_code=400, detail=f"目录不存在：{req.dir_path}")
        found = [
            os.path.join(req.dir_path, fn)
            for fn in sorted(os.listdir(req.dir_path))
            if os.path.isfile(os.path.join(req.dir_path, fn)) and Path(fn).suffix.lower() in IMG_EXTS
        ]
        return {"count": len(found), "files": found}

    @router.get("/presets")
    def get_presets():
        return {
            "balanced": {"name": "反光白板 / 彩字打印增强", "settings": PRESETS["balanced"].model_dump()},
            "document_scan": {"name": "高清黑白打印扫描件", "settings": PRESETS["document_scan"].model_dump()},
        }

    @router.post("/preview")
    def preview_image(req: PreviewRequest):
        try:
            img = _read_cv_image(req.path)
            if img.shape[1] > req.max_width:
                ratio = req.max_width / img.shape[1]
                img = cv2.resize(img, (req.max_width, max(1, int(img.shape[0] * ratio))), interpolation=cv2.INTER_AREA)
            tf = req.transform or (FileTransform(strokes=req.strokes) if req.strokes else None)
            out = _apply_geom_transform(img, tf) if req.show_original else enhance_board_image(img, req.settings, tf)
            ok, enc = cv2.imencode(".png", out)
            if not ok:
                raise RuntimeError("PNG 编码失败")
            return Response(content=enc.tobytes(), media_type="image/png")
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/batch-start")
    def batch_start(req: BatchEnhanceRequest):
        if not req.files:
            raise HTTPException(status_code=400, detail="待处理图片列表不能为空")

        rec = task_center.create_task("whiteboard", f"白板扫描增强 ({len(req.files)} 张)", req.files)

        def _worker(task: GlobalTaskRecord) -> None:
            enhanced_pngs: list[tuple[str, bytes]] = []
            suf = req.output_suffix or "_scan"
            ext = ".jpg" if req.output_format == "jpg" else ".png"

            for idx, src in enumerate(req.files):
                if not task.wait_if_paused():
                    with task.lock:
                        task.items[idx].status = "cancelled"
                        task.completed += 1
                    continue
                task.maybe_gc(idx)
                with task.lock:
                    task.items[idx].status = "running"
                t0 = time.perf_counter()
                try:
                    img = _read_cv_image(src)
                    tf = req.transforms_map.get(src)
                    if tf is None and src in req.strokes_map:
                        tf = FileTransform(strokes=req.strokes_map[src])
                    out = enhance_board_image(img, req.settings, tf)
                    src_p = Path(src)
                    out_dir = src_p.parent if (req.save_in_source_dir or not req.output_dir.strip()) else Path(req.output_dir.strip())
                    out_dir.mkdir(parents=True, exist_ok=True)

                    saved_path = ""
                    if req.output_mode in ("images", "both"):
                        cand = out_dir / f"{src_p.stem}{suf}{ext}"
                        c = 1
                        while cand.exists():
                            cand = out_dir / f"{src_p.stem}{suf}({c}){ext}"
                            c += 1
                        params = [cv2.IMWRITE_JPEG_QUALITY, 92] if ext == ".jpg" else []
                        ok, enc = cv2.imencode(ext, out, params)
                        if not ok:
                            raise RuntimeError("图片编码失败")
                        cand.write_bytes(enc.tobytes())
                        saved_path = str(cand)

                    if req.output_mode in ("merged_pdf", "both"):
                        ok, enc_p = cv2.imencode(".png", out)
                        if not ok:
                            raise RuntimeError("PDF 页面编码失败")
                        enhanced_pngs.append((src_p.name, enc_p.tobytes()))

                    with task.lock:
                        it = task.items[idx]
                        it.status = "success"
                        it.output_path = saved_path
                        it.duration_ms = int((time.perf_counter() - t0) * 1000)
                        it.message = "扫描增强完成"
                        task.completed += 1
                        task.success_count += 1
                        task.progress_percent = int(task.completed * 100 / max(1, task.total))
                except Exception as exc:
                    with task.lock:
                        it = task.items[idx]
                        it.status = "failed"
                        it.message = str(exc)
                        task.completed += 1
                        task.failed_count += 1
                        task.progress_percent = int(task.completed * 100 / max(1, task.total))

            if req.output_mode in ("merged_pdf", "both") and enhanced_pngs and not task.cancel_event.is_set():
                first_src = Path(req.files[0])
                out_dir = first_src.parent if (req.save_in_source_dir or not req.output_dir.strip()) else Path(req.output_dir.strip())
                out_dir.mkdir(parents=True, exist_ok=True)
                pdf_name = req.merged_pdf_name.strip() or "白板扫描合并文档.pdf"
                if not pdf_name.lower().endswith(".pdf"):
                    pdf_name += ".pdf"
                pdf_path = out_dir / pdf_name
                c = 1
                while pdf_path.exists():
                    pdf_path = out_dir / f"{Path(pdf_name).stem}({c}).pdf"
                    c += 1
                doc = fitz.open()
                try:
                    for _, png_b in enhanced_pngs:
                        im_doc = fitz.open(stream=png_b, filetype="png")
                        rect = im_doc[0].rect
                        pg = doc.new_page(width=rect.width, height=rect.height)
                        pg.insert_image(rect, stream=png_b)
                        im_doc.close()
                    doc.save(str(pdf_path), garbage=3, deflate=True)
                finally:
                    doc.close()
                with task.lock:
                    if req.output_mode == "merged_pdf":
                        for it in task.items:
                            if it.status == "success":
                                it.output_path = str(pdf_path)
                    else:
                        task.items[0].extra["merged_pdf"] = str(pdf_path)

        return task_center.run_in_background(
            rec,
            _worker,
            retry_factory=lambda failed: batch_start(req.model_copy(update={"files": failed})),
        )

    return router
