"""
模块 6：图片 / 视频 / PDF 全能批量水印引擎（V1.1 深度移植 WatermarkTool V4.0）
核心升级：
- SmartScalingAlgorithm（智能自适应缩放）：以 1200px 基准参考宽等比缩放字号、描边、底色、阴影、平铺间距与单点偏移，彻底实现预览图与 6000px 原图 100% 所见即所得
- 修复平铺渲染左边界重叠发黑 Bug（安全裁切粘贴）
- 全量扫描 Windows 系统与用户目录字体（含友好中文名映射）
- 支持多行文字与对齐、文字投影阴影、图片质量、重名策略（递增/覆盖/跳过）、多核并发处理
"""
from __future__ import annotations

import concurrent.futures
import io
import math
import os
import subprocess
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Literal, Optional

import fitz
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from PIL import ExifTags, Image, ImageDraw, ImageFont, ImageOps
from pydantic import BaseModel, Field

from app.core.ffmpeg_mgr import ffmpeg_mgr
from app.core.storage import AppStorage
from app.core.task_center import GlobalTaskCenter, GlobalTaskRecord

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".avi", ".wmv", ".webm"}
PDF_EXTS = {".pdf"}
ALL_EXTS = IMAGE_EXTS | VIDEO_EXTS | PDF_EXTS
REF_CANVAS_WIDTH = 1200.0

FRIENDLY_FONTS = [
    ("华文彩云", "stcaiyun.ttf"),
    ("微软雅黑 粗体", "msyhbd.ttc"),
    ("微软雅黑 常规", "msyh.ttc"),
    ("黑体 SimHei", "simhei.ttf"),
    ("宋体 SimSun", "simsun.ttc"),
    ("新宋体 NSimSun", "simsunb.ttf"),
    ("楷体 KaiTi", "simkai.ttf"),
    ("仿宋 FangSong", "simfang.ttf"),
    ("等线 粗体", "dengb.ttf"),
    ("等线 常规", "deng.ttf"),
    ("华文行楷", "stxingka.ttf"),
    ("华文楷体", "stkaiti.ttf"),
    ("华文宋体", "stsong.ttf"),
    ("方正舒体", "fzstk.ttf"),
    ("方正姚体", "fzytk.ttf"),
    ("隶书 LiSu", "simli.ttf"),
    ("幼圆 YouYuan", "simyou.ttf"),
    ("Arial Bold", "arialbd.ttf"),
    ("Arial", "arial.ttf"),
    ("Times New Roman", "times.ttf"),
    ("Georgia", "georgia.ttf"),
    ("Verdana", "verdana.ttf"),
    ("Consolas", "consola.ttf"),
]


class WatermarkLayer(BaseModel):
    id: str = "wm-1"
    name: str = "文字水印"
    enabled: bool = True
    kind: Literal["text", "image"] = "text"
    # 文字属性
    text: str = "FeiOStudio 内部资料 {date}"
    font_path: str = ""
    font_size: int = Field(default=32, ge=8, le=300)
    bold: bool = False
    italic: bool = False
    underline: bool = False
    text_align: Literal["left", "center", "right"] = "center"
    color: str = "#DC2626"
    stroke_width: int = Field(default=0, ge=0, le=12)
    stroke_color: str = "#FFFFFF"
    shadow_enabled: bool = False
    bg_enabled: bool = False
    bg_color: str = "#000000"
    bg_opacity: int = Field(default=40, ge=5, le=100)
    # 图片水印属性
    image_path: str = ""
    scale_percent: int = Field(default=20, ge=3, le=100)
    # 智能缩放与排布
    smart_scaling: bool = True
    opacity: int = Field(default=45, ge=5, le=100)
    rotation: float = Field(default=-30.0, ge=-180.0, le=180.0)
    tile_mode: Literal["single", "grid", "brick"] = "brick"
    tile_gap_x: int = Field(default=160, ge=20, le=800)
    tile_gap_y: int = Field(default=120, ge=20, le=800)
    anchor: Literal["tl", "tc", "tr", "ml", "mc", "mr", "bl", "bc", "br"] = "mc"
    offset_x: int = 0
    offset_y: int = 0


class WatermarkJobConfig(BaseModel):
    layers: list[WatermarkLayer] = Field(default_factory=lambda: [WatermarkLayer()])
    pdf_overlay_top: bool = True
    pdf_page_mode: Literal["all", "first", "odd", "even", "custom"] = "all"
    pdf_page_range: str = ""
    image_format: Literal["keep", "jpg", "png", "webp"] = "keep"
    image_quality: int = Field(default=92, ge=40, le=100)
    clear_exif: bool = False
    conflict_policy: Literal["rename", "overwrite", "skip"] = "rename"
    parallel_jobs: int = Field(default=4, ge=1, le=8)
    save_in_source_dir: bool = True
    output_dir: str = ""
    prefix: str = ""
    suffix: str = "_水印"


def _list_available_fonts() -> list[dict]:
    """扫描系统字体目录与用户字体目录，优先返回友好中文名并附加其他已安装字体。"""
    font_dirs = [Path(r"C:\Windows\Fonts")]
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        user_fonts = Path(local_app) / "Microsoft" / "Windows" / "Fonts"
        if user_fonts.is_dir():
            font_dirs.append(user_fonts)

    found_by_lower: dict[str, Path] = {}
    for d in font_dirs:
        if not d.is_dir():
            continue
        try:
            for p in d.iterdir():
                if p.is_file() and p.suffix.lower() in (".ttf", ".ttc", ".otf"):
                    found_by_lower.setdefault(p.name.lower(), p)
        except Exception:
            continue

    items: list[dict] = []
    used: set[str] = set()
    for label, fname in FRIENDLY_FONTS:
        if fname in found_by_lower:
            items.append({"label": label, "path": str(found_by_lower[fname])})
            used.add(fname)

    # 补充其余已安装字体（最多追加 60 个，保持下拉框轻量流畅）
    extras = []
    for fname, p in sorted(found_by_lower.items()):
        if fname in used:
            continue
        extras.append({"label": p.stem, "path": str(p)})
        if len(extras) >= 60:
            break
    items.extend(extras)
    return items


def _hex_rgba(hex_str: str, opacity_pct: int = 100) -> tuple[int, int, int, int]:
    s = hex_str.strip().lstrip("#")
    a = int(round(max(0, min(100, opacity_pct)) * 2.55))
    if len(s) == 6:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), a)
    return (220, 38, 38, a)


def _load_font(font_path: str, size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = []
    if font_path and os.path.isfile(font_path):
        candidates.append(font_path)
    if bold:
        candidates.extend([r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\simhei.ttf"])
    candidates.extend([r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf", r"C:\Windows\Fonts\simsun.ttc"])
    for p in candidates:
        if os.path.isfile(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def _extract_exif_vars(file_path: str) -> tuple[str, str]:
    exif_date = ""
    camera = ""
    try:
        p = Path(file_path)
        if p.suffix.lower() in IMAGE_EXTS and p.is_file():
            with Image.open(p) as im:
                exif = im.getexif()
                if exif:
                    tag_map = {ExifTags.TAGS.get(k, str(k)): v for k, v in exif.items()}
                    dt = str(tag_map.get("DateTimeOriginal") or tag_map.get("DateTime") or "").strip()
                    if dt:
                        exif_date = dt.replace(":", "-", 2)
                    make = str(tag_map.get("Make") or "").strip()
                    model = str(tag_map.get("Model") or "").strip()
                    camera = f"{make} {model}".strip() if make and model and make not in model else (model or make)
    except Exception:
        pass
    return exif_date or datetime.now().strftime("%Y-%m-%d"), camera or "未知设备"


def _resolve_vars(text: str, file_path: str, index: int, w: int, h: int) -> str:
    now = datetime.now()
    p = Path(file_path)
    out = (
        text.replace("{filename}", p.stem)
        .replace("{date}", now.strftime("%Y-%m-%d"))
        .replace("{index:000}", f"{index:03d}")
        .replace("{resolution}", f"{w}x{h}")
    )
    if "{exif_date}" in out or "{camera}" in out:
        exif_date, camera = _extract_exif_vars(file_path)
        out = out.replace("{exif_date}", exif_date).replace("{camera}", camera)
    return out


def _parse_pdf_pages(total_pages: int, mode: str, custom_range: str) -> set[int]:
    if mode == "first":
        return {0} if total_pages > 0 else set()
    if mode == "odd":
        return {i for i in range(total_pages) if i % 2 == 0}
    if mode == "even":
        return {i for i in range(total_pages) if i % 2 == 1}
    if mode == "custom" and custom_range.strip():
        result: set[int] = set()
        for part in custom_range.replace("，", ",").split(","):
            part = part.strip()
            if not part:
                continue
            if "-" in part:
                a, b = part.split("-", 1)
                try:
                    start = max(1, int(a.strip()))
                    end = min(total_pages, int(b.strip()))
                    for pno in range(start, end + 1):
                        result.add(pno - 1)
                except ValueError:
                    continue
            else:
                try:
                    pno = int(part)
                    if 1 <= pno <= total_pages:
                        result.add(pno - 1)
                except ValueError:
                    continue
        if result:
            return result
    return set(range(total_pages))


def _safe_alpha_composite(dst: Image.Image, src: Image.Image, px: int, py: int) -> None:
    """安全裁切透明叠加：允许部分超出画布边缘而不报 ValueError，也绝不错误堆叠在 x=0。"""
    sw, sh = src.size
    dw, dh = dst.size
    src_x0 = max(0, -px)
    src_y0 = max(0, -py)
    dst_x0 = max(0, px)
    dst_y0 = max(0, py)
    w_copy = min(sw - src_x0, dw - dst_x0)
    h_copy = min(sh - src_y0, dh - dst_y0)
    if w_copy > 0 and h_copy > 0:
        piece = src if (src_x0 == 0 and src_y0 == 0 and w_copy == sw and h_copy == sh) else src.crop((src_x0, src_y0, src_x0 + w_copy, src_y0 + h_copy))
        dst.alpha_composite(piece, (dst_x0, dst_y0))


def _smart_scale(layer: WatermarkLayer, canvas_w: int) -> float:
    """智能自适应缩放系数：以 1200px 为基准参考宽，保证预览图与 6000px 大图视觉占比 100% 一致。"""
    if not layer.smart_scaling:
        return 1.0
    return max(0.35, canvas_w / REF_CANVAS_WIDTH)


def _render_layer_stamp(layer: WatermarkLayer, canvas_w: int, canvas_h: int, file_path: str, index: int) -> Optional[Image.Image]:
    if not layer.enabled:
        return None
    if layer.kind == "image":
        if not layer.image_path or not os.path.isfile(layer.image_path):
            return None
        with Image.open(layer.image_path) as raw:
            im = raw.convert("RGBA")
        target_w = max(24, int(canvas_w * layer.scale_percent / 100.0))
        target_h = max(16, int(im.height * target_w / max(1, im.width)))
        im = im.resize((target_w, target_h), Image.Resampling.LANCZOS)
        if layer.opacity < 100:
            alpha = im.getchannel("A").point(lambda v: int(v * layer.opacity / 100))
            im.putalpha(alpha)
        return im

    text = _resolve_vars(layer.text, file_path, index, canvas_w, canvas_h).strip()
    if not text:
        return None

    sf = _smart_scale(layer, canvas_w)
    # 2x 超采样抗锯齿（超大画布时降为 1x 避免无谓内存飙升）
    supersample = 1 if sf >= 2.5 else 2
    eff_font_px = max(10, int(round(layer.font_size * sf * supersample)))
    font = _load_font(layer.font_path, eff_font_px, bold=layer.bold)

    tmp = Image.new("RGBA", (10, 10), (0, 0, 0, 0))
    d0 = ImageDraw.Draw(tmp)
    sw = max(0, int(round(layer.stroke_width * sf * supersample)))
    spacing = max(4, int(round(eff_font_px * 0.25)))
    bb = d0.multiline_textbbox((0, 0), text, font=font, spacing=spacing, align=layer.text_align, stroke_width=sw)
    tw, th = max(1, bb[2] - bb[0]), max(1, bb[3] - bb[1])

    shadow_off = max(2, int(round(2.5 * sf * supersample))) if layer.shadow_enabled else 0
    pad_x = int(round((18 if layer.bg_enabled else 10) * sf * supersample))
    pad_y = int(round((10 if layer.bg_enabled else 8) * sf * supersample))
    italic_pad = int(th * 0.25) if layer.italic else 0
    under_pad = int(round(6 * sf * supersample)) if layer.underline else 0
    box_w = tw + pad_x * 2 + italic_pad + shadow_off
    box_h = th + pad_y * 2 + under_pad + shadow_off

    hi = Image.new("RGBA", (box_w, box_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(hi)
    if layer.bg_enabled:
        rad = max(4, int(round(8 * sf * supersample)))
        draw.rounded_rectangle([0, 0, box_w - 1, box_h - 1], radius=rad, fill=_hex_rgba(layer.bg_color, layer.bg_opacity))

    tx = pad_x - bb[0] + (italic_pad // 2)
    ty = pad_y - bb[1]
    fill_rgba = _hex_rgba(layer.color, layer.opacity)
    stroke_rgba = _hex_rgba(layer.stroke_color, layer.opacity) if sw > 0 else None

    if layer.shadow_enabled:
        shadow_rgba = (0, 0, 0, int(round(layer.opacity * 1.35)))
        draw.multiline_text(
            (tx + shadow_off, ty + shadow_off),
            text,
            font=font,
            fill=shadow_rgba,
            spacing=spacing,
            align=layer.text_align,
        )

    draw.multiline_text(
        (tx, ty),
        text,
        font=font,
        fill=fill_rgba,
        spacing=spacing,
        align=layer.text_align,
        stroke_width=sw,
        stroke_fill=stroke_rgba,
    )

    if layer.bold and not layer.font_path.lower().endswith("bd.ttc") and not layer.font_path.lower().endswith("bd.ttf"):
        draw.multiline_text((tx + max(1, int(round(sf))), ty), text, font=font, fill=fill_rgba, spacing=spacing, align=layer.text_align)

    if layer.underline:
        uy = pad_y + th + max(2, int(round(3 * sf * supersample)))
        uw = max(2, int(round(eff_font_px / 14)))
        draw.line([(pad_x + italic_pad // 2, uy), (pad_x + italic_pad // 2 + tw, uy)], fill=fill_rgba, width=uw)

    if layer.italic:
        hi = hi.transform(
            hi.size,
            Image.Transform.AFFINE,
            (1, 0.22, -int(box_h * 0.11), 0, 1, 0),
            resample=Image.Resampling.BICUBIC,
        )

    if supersample == 1:
        return hi
    return hi.resize((max(1, box_w // supersample), max(1, box_h // supersample)), Image.Resampling.LANCZOS)


def build_watermark_overlay(
    canvas_w: int,
    canvas_h: int,
    layers: list[WatermarkLayer],
    file_path: str = "preview.png",
    index: int = 1,
) -> Image.Image:
    """合成所有启用水印图层：支持智能等比缩放、安全边界裁切与无缝旋转砖墙平铺。"""
    overlay = Image.new("RGBA", (canvas_w, canvas_h), (0, 0, 0, 0))
    for layer in layers:
        stamp = _render_layer_stamp(layer, canvas_w, canvas_h, file_path, index)
        if stamp is None:
            continue
        sf = _smart_scale(layer, canvas_w)

        if layer.tile_mode == "single":
            rot = stamp.rotate(-layer.rotation, resample=Image.Resampling.BICUBIC, expand=True) if abs(layer.rotation) > 0.1 else stamp
            rw, rh = rot.size
            margin = int(round(24 * sf))
            ax_map = {"l": margin, "c": (canvas_w - rw) // 2, "r": canvas_w - rw - margin}
            ay_map = {"t": margin, "m": (canvas_h - rh) // 2, "b": canvas_h - rh - margin}
            px = ax_map[layer.anchor[1]] + int(round(layer.offset_x * sf))
            py = ay_map[layer.anchor[0]] + int(round(layer.offset_y * sf))
            _safe_alpha_composite(overlay, rot, px, py)
        else:
            diag = int(math.hypot(canvas_w, canvas_h)) + int(round(64 * sf))
            tile_canvas = Image.new("RGBA", (diag, diag), (0, 0, 0, 0))
            gap_x = int(round(layer.tile_gap_x * sf))
            gap_y = int(round(layer.tile_gap_y * sf))
            step_x = max(stamp.width + max(12, int(round(20 * sf))), stamp.width + gap_x)
            step_y = max(stamp.height + max(12, int(round(20 * sf))), stamp.height + gap_y)
            row_idx = 0
            for y in range(0, diag, step_y):
                x_shift = (step_x // 2) if (layer.tile_mode == "brick" and row_idx % 2 == 1) else 0
                for x in range(-step_x, diag + step_x, step_x):
                    px = x + x_shift
                    if -stamp.width < px < diag:
                        _safe_alpha_composite(tile_canvas, stamp, px, y)
                row_idx += 1
            if abs(layer.rotation) > 0.1:
                tile_canvas = tile_canvas.rotate(-layer.rotation, resample=Image.Resampling.BICUBIC, expand=False)
            cx0 = (diag - canvas_w) // 2
            cy0 = (diag - canvas_h) // 2
            cropped = tile_canvas.crop((cx0, cy0, cx0 + canvas_w, cy0 + canvas_h))
            overlay.alpha_composite(cropped, (0, 0))

    return overlay


def _extract_video_frame(video_path: str, cache_dir: Path) -> Optional[Image.Image]:
    ff = ffmpeg_mgr.get_ffmpeg_path()
    if not ff:
        return None
    tmp = cache_dir / f"vframe_{uuid.uuid4().hex[:8]}.jpg"
    try:
        proc = subprocess.run(
            [ff, "-y", "-v", "error", "-ss", "0.5", "-i", video_path, "-vframes", "1", "-q:v", "3", str(tmp)],
            capture_output=True,
            timeout=12,
            creationflags=0x08000000 if os.name == "nt" else 0,
        )
        if proc.returncode == 0 and tmp.is_file():
            with Image.open(tmp) as im:
                out = im.convert("RGBA")
                if out.width > 1200:
                    out = out.resize((1200, max(1, int(out.height * 1200 / out.width))), Image.Resampling.LANCZOS)
                return out
    except Exception:
        pass
    finally:
        tmp.unlink(missing_ok=True)
    return None


class WatermarkPreviewReq(BaseModel):
    path: str
    page: int = 0
    skip_watermark: bool = False
    config: WatermarkJobConfig = Field(default_factory=WatermarkJobConfig)


class WatermarkBatchReq(BaseModel):
    files: list[str]
    config: WatermarkJobConfig = Field(default_factory=WatermarkJobConfig)


def register_watermark_routes(storage: AppStorage, task_center: GlobalTaskCenter) -> APIRouter:
    router = APIRouter(prefix="/api/watermark", tags=["全能批量水印"])

    @router.get("/fonts")
    def list_fonts():
        return {"fonts": _list_available_fonts()}

    @router.post("/scan-dir")
    def scan_dir(directory: str = Query(...)):
        root = Path(directory)
        if not root.is_dir():
            raise HTTPException(status_code=400, detail=f"文件夹不存在：{directory}")
        found = sorted(str(p) for p in root.rglob("*") if p.is_file() and p.suffix.lower() in ALL_EXTS)
        return {"files": found, "count": len(found)}

    @router.post("/file-info")
    def file_info(path: str = Query(...)):
        p = Path(path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="文件不存在")
        ext = p.suffix.lower()
        pages = 1
        kind = "image"
        if ext in PDF_EXTS:
            kind = "pdf"
            doc = fitz.open(str(p))
            try:
                pages = len(doc)
            finally:
                doc.close()
        elif ext in VIDEO_EXTS:
            kind = "video"
        return {"path": str(p), "filename": p.name, "kind": kind, "page_count": pages, "size_bytes": p.stat().st_size}

    @router.post("/preview")
    def preview(req: WatermarkPreviewReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail=f"文件不存在：{req.path}")
        ext = p.suffix.lower()
        try:
            if ext in PDF_EXTS:
                doc = fitz.open(str(p))
                try:
                    pg = doc[min(max(0, req.page), len(doc) - 1)]
                    pix = pg.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False)
                    base = Image.frombytes("RGB", [pix.width, pix.height], pix.samples).convert("RGBA")
                finally:
                    doc.close()
            elif ext in IMAGE_EXTS:
                with Image.open(p) as raw:
                    base = ImageOps.exif_transpose(raw).convert("RGBA")
                if base.width > 1200:
                    nh = max(1, int(base.height * 1200 / base.width))
                    base = base.resize((1200, nh), Image.Resampling.LANCZOS)
            elif ext in VIDEO_EXTS:
                frame = _extract_video_frame(str(p), storage.cache_dir)
                base = frame if frame is not None else Image.new("RGBA", (960, 540), (30, 41, 59, 255))
            else:
                base = Image.new("RGBA", (960, 540), (30, 41, 59, 255))

            if not req.skip_watermark:
                ov = build_watermark_overlay(base.width, base.height, req.config.layers, file_path=str(p), index=1)
                base.alpha_composite(ov, (0, 0))
            buf = io.BytesIO()
            base.convert("RGB").save(buf, format="PNG")
            return Response(content=buf.getvalue(), media_type="image/png")
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.post("/batch-start")
    def batch_start(req: WatermarkBatchReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="待加水印文件列表不能为空")
        rec = task_center.create_task("watermark", f"全能批量水印 ({len(req.files)} 个文件)", req.files)

        def _process_one(idx: int, task: GlobalTaskRecord) -> None:
            src = req.files[idx]
            if not task.wait_if_paused():
                with task.lock:
                    task.items[idx].status = "cancelled"
                    task.completed += 1
                return
            task.maybe_gc(idx)
            with task.lock:
                task.items[idx].status = "running"
            t0 = time.perf_counter()
            try:
                p = Path(src)
                ext = p.suffix.lower()
                out_dir = p.parent if (req.config.save_in_source_dir or not req.config.output_dir.strip()) else Path(req.config.output_dir.strip())
                out_dir.mkdir(parents=True, exist_ok=True)
                pre = req.config.prefix or ""
                suf = req.config.suffix if (req.config.suffix or pre) else "_水印"

                def _alloc(target_ext: str) -> Optional[Path]:
                    cand = out_dir / f"{pre}{p.stem}{suf}{target_ext}"
                    # 绝不允许覆盖源文件自身
                    if cand.resolve() == p.resolve():
                        cand = out_dir / f"{pre}{p.stem}_水印{target_ext}"
                    if cand.exists():
                        if req.config.conflict_policy == "skip":
                            return None
                        if req.config.conflict_policy == "overwrite":
                            return cand
                        c = 1
                        while cand.exists():
                            cand = out_dir / f"{pre}{p.stem}{suf}({c}){target_ext}"
                            c += 1
                    return cand

                if ext in IMAGE_EXTS:
                    out_ext = ext if req.config.image_format == "keep" else f".{req.config.image_format}"
                    out_file = _alloc(out_ext)
                    if out_file is None:
                        with task.lock:
                            it = task.items[idx]
                            it.status = "success"
                            it.message = "重名跳过"
                            task.completed += 1
                            task.success_count += 1
                            task.progress_percent = int(task.completed * 100 / max(1, task.total))
                        return
                    with Image.open(p) as raw:
                        exif_bytes = None if req.config.clear_exif else raw.info.get("exif")
                        base = ImageOps.exif_transpose(raw).convert("RGBA")
                    ov = build_watermark_overlay(base.width, base.height, req.config.layers, file_path=str(p), index=idx + 1)
                    base.alpha_composite(ov, (0, 0))
                    if out_ext in (".jpg", ".jpeg"):
                        kw = {"format": "JPEG", "quality": req.config.image_quality, "optimize": True}
                        if exif_bytes:
                            kw["exif"] = exif_bytes
                        base.convert("RGB").save(out_file, **kw)
                    elif out_ext == ".webp":
                        base.convert("RGB").save(out_file, format="WEBP", quality=req.config.image_quality)
                    else:
                        base.save(out_file, format="PNG")

                elif ext in PDF_EXTS:
                    out_file = _alloc(".pdf")
                    if out_file is None:
                        with task.lock:
                            task.items[idx].status = "success"
                            task.items[idx].message = "重名跳过"
                            task.completed += 1
                            task.success_count += 1
                            task.progress_percent = int(task.completed * 100 / max(1, task.total))
                        return
                    doc = fitz.open(str(p))
                    try:
                        target_pages = _parse_pdf_pages(len(doc), req.config.pdf_page_mode, req.config.pdf_page_range)
                        for pno, pg in enumerate(doc):
                            if pno not in target_pages:
                                continue
                            r = pg.rect
                            ov = build_watermark_overlay(int(r.width * 2), int(r.height * 2), req.config.layers, file_path=str(p), index=idx + 1)
                            buf = io.BytesIO()
                            ov.save(buf, format="PNG")
                            pg.insert_image(r, stream=buf.getvalue(), keep_proportion=False, overlay=req.config.pdf_overlay_top)
                        doc.save(str(out_file), garbage=3, deflate=True)
                    finally:
                        doc.close()

                elif ext in VIDEO_EXTS:
                    ff = ffmpeg_mgr.get_ffmpeg_path()
                    if not ff:
                        raise RuntimeError("未找到共享 ffmpeg.exe，无法为视频添加水印")
                    out_file = _alloc(".mp4")
                    if out_file is None:
                        with task.lock:
                            task.items[idx].status = "success"
                            task.items[idx].message = "重名跳过"
                            task.completed += 1
                            task.success_count += 1
                            task.progress_percent = int(task.completed * 100 / max(1, task.total))
                        return
                    ov = build_watermark_overlay(1280, 720, req.config.layers, file_path=str(p), index=idx + 1)
                    wm_png = storage.cache_dir / f"v_wm_{uuid.uuid4().hex[:8]}.png"
                    ov.save(wm_png, format="PNG")
                    cmd = [
                        ff, "-y", "-i", str(p), "-i", str(wm_png),
                        "-filter_complex", "[1:v][0:v]scale2ref[wm][base];[base][wm]overlay=0:0",
                        "-c:v", "libx264", "-preset", "fast", "-crf", "23", "-c:a", "copy", str(out_file),
                    ]
                    proc = ffmpeg_mgr.spawn(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                    try:
                        _, err_b = proc.communicate(timeout=300)
                    finally:
                        ffmpeg_mgr.untrack(proc)
                        wm_png.unlink(missing_ok=True)
                    if proc.returncode != 0:
                        raise RuntimeError(f"视频水印失败：{err_b.decode('utf-8', errors='ignore')[-180:]}")
                else:
                    raise ValueError(f"暂不支持该格式添加水印：{ext}")

                with task.lock:
                    it = task.items[idx]
                    it.status = "success"
                    it.output_path = str(out_file)
                    it.duration_ms = int((time.perf_counter() - t0) * 1000)
                    it.message = "水印添加成功"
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

        def _worker(task: GlobalTaskRecord) -> None:
            # 图片/PDF 支持多核并发，视频顺序执行防资源争抢
            has_video = any(Path(f).suffix.lower() in VIDEO_EXTS for f in req.files)
            workers = 1 if has_video else min(req.config.parallel_jobs, len(req.files))
            if workers <= 1:
                for i in range(len(req.files)):
                    _process_one(i, task)
            else:
                with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                    list(pool.map(lambda i: _process_one(i, task), range(len(req.files))))

        return task_center.run_in_background(
            rec,
            _worker,
            retry_factory=lambda failed: batch_start(req.model_copy(update={"files": failed})),
        )

    return router
