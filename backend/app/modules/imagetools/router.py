"""
FeiOStudio 图像实用工具后端路由 (/api/imgtools)
涵盖：
  - N7: 多图竖向/横向/宫格无缝拼接、身份证/证件正反面一键 A4 防盗水印排版
  - N13: 图片批量格式互转 (JPG/PNG/WebP/BMP/TIFF) & 多尺寸 ICO 图标制作
"""
from __future__ import annotations

import io
import math
from pathlib import Path
from typing import Literal

import fitz
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from PIL import Image, ImageDraw, ImageFont, ImageOps
from pydantic import BaseModel, Field


def _safe_out(out_dir: Path, stem: str, suffix: str, ext: str) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    cand = out_dir / f"{stem}{suffix}{ext}"
    c = 1
    while cand.exists():
        cand = out_dir / f"{stem}{suffix}({c}){ext}"
        c += 1
    return cand


def _hex_to_rgb(hex_color: str, default: tuple[int, int, int] = (255, 255, 255)) -> tuple[int, int, int]:
    s = (hex_color or "").strip().lstrip("#")
    if len(s) == 6:
        try:
            return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
        except ValueError:
            pass
    return default


def _load_cn_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for cand in (
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\simsun.ttc",
    ):
        if Path(cand).is_file():
            try:
                return ImageFont.truetype(cand, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


class StitchReq(BaseModel):
    files: list[str]
    mode: Literal["vertical", "horizontal", "grid"] = "vertical"
    grid_cols: int = Field(default=2, ge=1, le=6)
    gap: int = Field(default=12, ge=0, le=120)
    bg_color: str = "#FFFFFF"
    output_format: Literal["png", "jpg"] = "png"
    output_dir: str = ""


class IdCardA4Req(BaseModel):
    front_path: str
    back_path: str = ""
    watermark_text: str = "仅供办理指定业务使用，他用无效"
    wm_angle: int = Field(default=24, ge=-90, le=90)
    wm_opacity: int = Field(default=95, ge=10, le=220)
    wm_size: int = Field(default=34, ge=16, le=72)
    wm_color: str = "#B41E1E"
    output_format: Literal["pdf", "png"] = "pdf"
    output_dir: str = ""


def _render_idcard_canvas(req: IdCardA4Req) -> Image.Image:
    a4_w, a4_h = 1654, 2339
    card_w, card_h = 674, 425
    canvas = Image.new("RGBA", (a4_w, a4_h), (255, 255, 255, 255))

    def _place_card(img_path: str, center_y: int) -> None:
        with Image.open(img_path) as raw:
            im = ImageOps.exif_transpose(raw).convert("RGBA")
        if im.height > im.width:
            im = im.rotate(90, expand=True)
        im = ImageOps.fit(im, (card_w, card_h), Image.Resampling.LANCZOS)
        x0 = (a4_w - card_w) // 2
        y0 = center_y - card_h // 2
        canvas.paste(im, (x0, y0), im)
        draw = ImageDraw.Draw(canvas)
        draw.rectangle([x0, y0, x0 + card_w, y0 + card_h], outline=(180, 180, 180, 255), width=2)

    _place_card(req.front_path, 760)
    if req.back_path and Path(req.back_path).is_file():
        _place_card(req.back_path, 1460)

    wm = (req.watermark_text or "").strip()
    if wm:
        overlay = Image.new("RGBA", (a4_w, a4_h), (0, 0, 0, 0))
        font = _load_cn_font(req.wm_size)
        r_c, g_c, b_c = _hex_to_rgb(req.wm_color, (180, 30, 30))
        tile = Image.new("RGBA", (1100, 140), (0, 0, 0, 0))
        td = ImageDraw.Draw(tile)
        td.text((20, 30), wm, font=font, fill=(r_c, g_c, b_c, req.wm_opacity))
        rot = tile.rotate(req.wm_angle, expand=True, resample=Image.Resampling.BICUBIC)
        for y in (520, 760, 1220, 1460):
            overlay.alpha_composite(rot, ((a4_w - rot.width) // 2, y - rot.height // 2))
        canvas = Image.alpha_composite(canvas, overlay)
    return canvas.convert("RGB")


class ImageConvertReq(BaseModel):
    files: list[str]
    target_format: Literal["jpg", "png", "webp", "bmp", "tiff"] = "jpg"
    quality: int = Field(default=92, ge=30, le=100)
    bg_color: str = "#FFFFFF"
    output_dir: str = ""


class MakeIcoReq(BaseModel):
    path: str
    sizes: list[int] = Field(default_factory=lambda: [16, 32, 48, 64, 128, 256])
    output_dir: str = ""


def register_imagetools_routes() -> APIRouter:
    router = APIRouter(prefix="/api/imgtools", tags=["图像实用工具"])

    @router.post("/stitch")
    def stitch_images(req: StitchReq):
        if len(req.files) < 2:
            raise HTTPException(status_code=400, detail="请至少选择 2 张图片进行拼接")
        bg = _hex_to_rgb(req.bg_color)
        imgs: list[Image.Image] = []
        for f in req.files:
            with Image.open(f) as raw:
                imgs.append(ImageOps.exif_transpose(raw).convert("RGB"))

        gap = req.gap
        if req.mode == "vertical":
            target_w = max(im.width for im in imgs)
            resized = [im.resize((target_w, max(1, int(im.height * target_w / max(1, im.width)))), Image.Resampling.LANCZOS) for im in imgs]
            total_h = sum(im.height for im in resized) + gap * (len(resized) - 1)
            canvas = Image.new("RGB", (target_w, total_h), bg)
            y = 0
            for im in resized:
                canvas.paste(im, (0, y))
                y += im.height + gap
        elif req.mode == "horizontal":
            target_h = max(im.height for im in imgs)
            resized = [im.resize((max(1, int(im.width * target_h / max(1, im.height))), target_h), Image.Resampling.LANCZOS) for im in imgs]
            total_w = sum(im.width for im in resized) + gap * (len(resized) - 1)
            canvas = Image.new("RGB", (total_w, target_h), bg)
            x = 0
            for im in resized:
                canvas.paste(im, (x, 0))
                x += im.width + gap
        else:
            cols = min(req.grid_cols, len(imgs))
            rows = math.ceil(len(imgs) / cols)
            cell_w = max(im.width for im in imgs)
            cell_h = max(im.height for im in imgs)
            canvas = Image.new("RGB", (cols * cell_w + (cols - 1) * gap, rows * cell_h + (rows - 1) * gap), bg)
            for idx, im in enumerate(imgs):
                r, c = divmod(idx, cols)
                fit = ImageOps.contain(im, (cell_w, cell_h), Image.Resampling.LANCZOS)
                ox = c * (cell_w + gap) + (cell_w - fit.width) // 2
                oy = r * (cell_h + gap) + (cell_h - fit.height) // 2
                canvas.paste(fit, (ox, oy))

        first = Path(req.files[0])
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else first.parent
        ext = ".jpg" if req.output_format == "jpg" else ".png"
        out_p = _safe_out(out_dir, first.stem, "_拼接", ext)
        canvas.save(out_p, format="JPEG" if ext == ".jpg" else "PNG", quality=93)
        return {"ok": True, "output_path": str(out_p), "width": canvas.width, "height": canvas.height}

    @router.get("/thumb")
    def img_thumb(path: str = Query(...), size: int = Query(360, ge=32, le=1200)):
        p = Path(path)
        if not p.is_file():
            raise HTTPException(status_code=404, detail="图片不存在")
        with Image.open(p) as raw:
            im = ImageOps.exif_transpose(raw).convert("RGBA")
            im.thumbnail((size, size), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            im.save(buf, format="PNG")
            return Response(content=buf.getvalue(), media_type="image/png")

    @router.post("/idcard-a4-preview")
    def idcard_a4_preview(req: IdCardA4Req):
        if not req.front_path or not Path(req.front_path).is_file():
            raise HTTPException(status_code=400, detail="请先选择证件正面照片")
        rgb = _render_idcard_canvas(req)
        rgb.thumbnail((680, 960), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="PNG")
        return Response(content=buf.getvalue(), media_type="image/png")

    @router.post("/idcard-a4")
    def idcard_a4(req: IdCardA4Req):
        fp = Path(req.front_path)
        if not fp.is_file():
            raise HTTPException(status_code=400, detail="请选择证件正面照片")
        rgb = _render_idcard_canvas(req)
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else fp.parent
        if req.output_format == "png":
            out_p = _safe_out(out_dir, "证件A4排版", "", ".png")
            rgb.save(out_p, format="PNG")
        else:
            out_p = _safe_out(out_dir, "证件A4排版", "", ".pdf")
            buf = io.BytesIO()
            rgb.save(buf, format="JPEG", quality=94)
            doc = fitz.open()
            try:
                pg = doc.new_page(width=595, height=842)
                pg.insert_image(pg.rect, stream=buf.getvalue())
                doc.save(str(out_p), garbage=3, deflate=True)
            finally:
                doc.close()
        return {"ok": True, "output_path": str(out_p)}

    @router.post("/convert-format")
    def convert_format(req: ImageConvertReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="请选择待转换的图片")
        bg = _hex_to_rgb(req.bg_color)
        ext_map = {"jpg": ".jpg", "png": ".png", "webp": ".webp", "bmp": ".bmp", "tiff": ".tiff"}
        fmt_map = {"jpg": "JPEG", "png": "PNG", "webp": "WEBP", "bmp": "BMP", "tiff": "TIFF"}
        outputs: list[str] = []
        for f in req.files:
            p = Path(f)
            out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
            out_p = _safe_out(out_dir, p.stem, "_转换", ext_map[req.target_format])
            with Image.open(p) as raw:
                im = ImageOps.exif_transpose(raw)
                if req.target_format in ("jpg", "bmp"):
                    if im.mode in ("RGBA", "LA", "P"):
                        rgba = im.convert("RGBA")
                        flat = Image.new("RGB", rgba.size, bg)
                        flat.paste(rgba, mask=rgba.split()[3])
                        im = flat
                    else:
                        im = im.convert("RGB")
                im.save(out_p, format=fmt_map[req.target_format], quality=req.quality)
            outputs.append(str(out_p))
        return {"ok": True, "output_files": outputs, "count": len(outputs)}

    @router.post("/make-ico")
    def make_ico(req: MakeIcoReq):
        p = Path(req.path)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="图片文件不存在")
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
        out_p = _safe_out(out_dir, p.stem, "_icon", ".ico")
        valid_sizes = sorted({max(16, min(256, int(s))) for s in req.sizes}) or [16, 32, 48, 64, 128, 256]
        with Image.open(p) as raw:
            rgba = ImageOps.exif_transpose(raw).convert("RGBA")
            side = max(rgba.width, rgba.height)
            sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
            sq.paste(rgba, ((side - rgba.width) // 2, (side - rgba.height) // 2), rgba)
            sq.save(out_p, format="ICO", sizes=[(s, s) for s in valid_sizes])
        return {"ok": True, "output_path": str(out_p), "sizes": valid_sizes}

    return router
