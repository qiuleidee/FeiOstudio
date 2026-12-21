"""
印章图像处理引擎 (F05 / F11 / F12)
提供智能抠图（红/蓝/黑章 HSV 提取、平滑去白底、自动裁切）、旋转（扩画布不切边/保持切边）、
透明度调整、真实手工油墨做旧仿真，以及内置简易印章生成器。
"""
from __future__ import annotations

import io
import math
import os
import random
from datetime import datetime
from typing import Optional

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.modules.seal.models import ExtractMode, SimpleSealRequest


def _find_chinese_font(bold: bool = True) -> Optional[str]:
    """查找 Windows 常用中文字体路径，确保中文印章渲染不乱码。"""
    font_dirs = [
        r"C:\Windows\Fonts",
        os.path.expanduser(r"~\AppData\Local\Microsoft\Windows\Fonts"),
    ]
    candidates = (
        ["simsun.ttc", "STSONG.TTF", "simhei.ttf", "msyhbd.ttc", "msyh.ttc"]
        if bold
        else ["simsun.ttc", "msyh.ttc", "simhei.ttf"]
    )
    for directory in font_dirs:
        if not os.path.isdir(directory):
            continue
        for fname in candidates:
            full = os.path.join(directory, fname)
            if os.path.isfile(full):
                return full
    return None


def _rgb_to_hsv_np(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """将 float32 [0,1] RGB 数组向量化转换为 HSV（H∈[0,360), S∈[0,1], V∈[0,1]）。"""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    delta = maxc - minc

    v = maxc
    s = np.where(maxc > 1e-6, delta / np.where(maxc > 1e-6, maxc, 1.0), 0.0)

    h = np.zeros_like(maxc)
    mask = delta > 1e-6
    r_mask = mask & (maxc == r)
    g_mask = mask & (maxc == g)
    b_mask = mask & (maxc == b)

    h[r_mask] = (60.0 * (((g[r_mask] - b[r_mask]) / delta[r_mask]) % 6.0))
    h[g_mask] = (60.0 * (((b[g_mask] - r[g_mask]) / delta[g_mask]) + 2.0))
    h[b_mask] = (60.0 * (((r[b_mask] - g[b_mask]) / delta[b_mask]) + 4.0))
    return h, s, v


def auto_crop_transparent(img: Image.Image, padding: int = 2) -> Image.Image:
    """自动裁切四周透明留白，仅保留紧贴印章主体的最小外接矩形。"""
    rgba = img.convert("RGBA")
    alpha = np.array(rgba.getchannel("A"))
    non_empty = np.where(alpha > 8)
    if non_empty[0].size == 0 or non_empty[1].size == 0:
        return rgba
    y_min = max(0, int(non_empty[0].min()) - padding)
    y_max = min(rgba.height, int(non_empty[0].max()) + 1 + padding)
    x_min = max(0, int(non_empty[1].min()) - padding)
    x_max = min(rgba.width, int(non_empty[1].max()) + 1 + padding)
    return rgba.crop((x_min, y_min, x_max, y_max))


def extract_seal(
    img: Image.Image,
    mode: ExtractMode = "smart_red",
    threshold: int = 50,
    auto_crop: bool = True,
) -> Image.Image:
    """
    智能印章抠图：
    - none: 保持原图（仅转 RGBA）
    - white_to_transparent: 平滑去白底（对浅灰/白纸背景柔和过渡，避免锯齿）
    - smart_red: HSV 红色印章提取（精准过滤灰底、阴影、黑色打印字）
    - smart_blue: HSV 蓝色印章提取
    - smart_black: 深色/黑色印章提取（去除浅灰纸张背景）
    """
    rgba = img.convert("RGBA")
    if mode == "none":
        return auto_crop_transparent(rgba) if auto_crop else rgba

    arr = np.array(rgba, dtype=np.float32)
    rgb = arr[..., :3] / 255.0
    orig_alpha = arr[..., 3] / 255.0
    t = np.clip(threshold / 100.0, 0.0, 1.0)

    if mode == "white_to_transparent":
        # 亮度越高越透明，threshold 越大，去灰底越激进
        luma = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
        cutoff = 0.96 - t * 0.28  # t=0.5 -> 0.82
        soft = 0.12
        new_alpha = np.clip((cutoff - luma) / soft, 0.0, 1.0)
        # 保留低亮度或高饱和彩色像素
        sat = np.max(rgb, axis=-1) - np.min(rgb, axis=-1)
        color_boost = np.clip((sat - 0.15) * 4.0, 0.0, 1.0)
        final_alpha = np.maximum(new_alpha, color_boost) * orig_alpha
        arr[..., 3] = np.clip(final_alpha * 255.0, 0, 255)

    elif mode == "smart_red":
        h, s, v = _rgb_to_hsv_np(rgb)
        # 红色色相分布在 [0, 32] 与 [328, 360]
        is_red_hue = (h <= 34.0) | (h >= 326.0)
        # 灵敏度控制饱和度下限与红蓝差下限
        s_min = 0.12 + t * 0.28  # t=0.5 -> 0.26
        s_soft = 0.15
        sat_alpha = np.clip((s - s_min) / s_soft, 0.0, 1.0)
        # 红通道显著高于绿蓝通道，排除偏黄灰纸
        redness = rgb[..., 0] - np.maximum(rgb[..., 1], rgb[..., 2])
        red_alpha = np.clip((redness - (0.06 + t * 0.12)) / 0.12, 0.0, 1.0)
        val_mask = np.clip((v - 0.12) / 0.15, 0.0, 1.0)

        final_alpha = np.where(is_red_hue, np.minimum(sat_alpha, red_alpha) * val_mask, 0.0) * orig_alpha
        # 适度提纯半透明边缘的红色，彻底消除白边发虚
        edge_mask = (final_alpha > 0.02) & (final_alpha < 0.85)
        arr[..., 0] = np.where(edge_mask, np.maximum(arr[..., 0], 195.0), arr[..., 0])
        arr[..., 1] = np.where(edge_mask, np.minimum(arr[..., 1], 45.0), arr[..., 1])
        arr[..., 2] = np.where(edge_mask, np.minimum(arr[..., 2], 45.0), arr[..., 2])
        arr[..., 3] = np.clip(final_alpha * 255.0, 0, 255)

    elif mode == "smart_blue":
        h, s, v = _rgb_to_hsv_np(rgb)
        is_blue_hue = (h >= 185.0) & (h <= 265.0)
        s_min = 0.12 + t * 0.28
        sat_alpha = np.clip((s - s_min) / 0.15, 0.0, 1.0)
        blueness = rgb[..., 2] - np.maximum(rgb[..., 0], rgb[..., 1]) * 0.85
        blue_alpha = np.clip((blueness - (0.04 + t * 0.10)) / 0.12, 0.0, 1.0)
        final_alpha = np.where(is_blue_hue, np.minimum(sat_alpha, blue_alpha), 0.0) * orig_alpha
        arr[..., 3] = np.clip(final_alpha * 255.0, 0, 255)

    elif mode == "smart_black":
        luma = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
        cutoff = 0.85 - t * 0.35  # t=0.5 -> 0.675
        final_alpha = np.clip((cutoff - luma) / 0.15, 0.0, 1.0) * orig_alpha
        arr[..., 3] = np.clip(final_alpha * 255.0, 0, 255)

    result = Image.fromarray(arr.astype(np.uint8), mode="RGBA")
    return auto_crop_transparent(result) if auto_crop else result


def apply_realism_texture(
    img: Image.Image,
    intensity: float = 0.2,
    seed: Optional[int] = None,
) -> Image.Image:
    """
    为印章施加轻度手工油墨不均与纸张纤维纹理效果，提升真实感 (F11)。
    intensity 建议范围 [0.0, 0.8]。
    """
    if intensity <= 0.01:
        return img
    rgba = img.convert("RGBA")
    arr = np.array(rgba, dtype=np.float32)
    h, w = arr.shape[:2]
    rng = np.random.default_rng(seed)

    # 低频斑驳纹理 + 高频纸张纤维微噪点
    low_h, low_w = max(8, h // 14), max(8, w // 14)
    low_noise = rng.uniform(0.0, 1.0, size=(low_h, low_w)).astype(np.float32)
    low_img = Image.fromarray((low_noise * 255).astype(np.uint8), mode="L").resize(
        (w, h), Image.Resampling.BILINEAR
    )
    low_field = np.array(low_img, dtype=np.float32) / 255.0

    high_noise = rng.uniform(0.0, 1.0, size=(h, w)).astype(np.float32)
    combined = 0.72 * low_field + 0.28 * high_noise

    # 仅在随机稀疏斑点处轻微减淡透明度，保留印章清晰可读
    attenuation = 1.0 - np.clip((combined - 0.45) * 2.2, 0.0, 1.0) * intensity
    arr[..., 3] = np.clip(arr[..., 3] * attenuation, 0, 255)
    return Image.fromarray(arr.astype(np.uint8), mode="RGBA")


def transform_seal(
    img: Image.Image,
    rotation: float = 0.0,
    crop_after_rotate: bool = False,
    opacity: int = 100,
    ink_texture: float = 0.0,
    seed: Optional[int] = None,
) -> Image.Image:
    """
    对印章应用旋转（支持不切边扩画布或切边）、不透明度与做旧仿真纹理。
    注：Pillow 的 rotate 为逆时针，此处取负号以符合日常顺时针旋转直觉。
    """
    rgba = img.convert("RGBA")

    if ink_texture > 0.01:
        rgba = apply_realism_texture(rgba, intensity=ink_texture, seed=seed)

    if abs(rotation % 360) > 1e-3:
        rgba = rgba.rotate(
            -rotation,
            resample=Image.Resampling.BICUBIC,
            expand=not crop_after_rotate,
            fillcolor=(0, 0, 0, 0),
        )

    if opacity < 100:
        factor = max(0.0, min(1.0, opacity / 100.0))
        arr = np.array(rgba, dtype=np.float32)
        arr[..., 3] = np.clip(arr[..., 3] * factor, 0, 255)
        rgba = Image.fromarray(arr.astype(np.uint8), mode="RGBA")

    return rgba


def slice_seal_for_cross_page(
    img: Image.Image,
    num_slices: int,
    edge: str = "right",
) -> list[Image.Image]:
    """
    将印章均分为 num_slices 份用于骑缝章 (F02)。
    - edge 为 right/left 时沿水平方向（从左到右）垂直切分；
    - edge 为 top/bottom 时沿垂直方向（从上到下）水平切分。
    确保每份切片至少 1 像素宽/高，避免黑边或空白丢失。
    """
    if num_slices <= 0:
        return []
    rgba = img.convert("RGBA")
    w, h = rgba.size
    slices: list[Image.Image] = []

    if edge in ("right", "left"):
        for i in range(num_slices):
            x0 = int(round(i * w / num_slices))
            x1 = int(round((i + 1) * w / num_slices))
            if x1 <= x0:
                x1 = min(w, x0 + 1)
            slices.append(rgba.crop((x0, 0, x1, h)))
    else:
        for i in range(num_slices):
            y0 = int(round(i * h / num_slices))
            y1 = int(round((i + 1) * h / num_slices))
            if y1 <= y0:
                y1 = min(h, y0 + 1)
            slices.append(rgba.crop((0, y0, w, y1)))
    return slices


def _parse_hex_color(hex_str: str) -> tuple[int, int, int, int]:
    s = hex_str.strip().lstrip("#")
    if len(s) == 6:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16), 255)
    return (217, 33, 33, 255)


def _draw_five_point_star(draw: ImageDraw.ImageDraw, cx: float, cy: float, radius: float, fill: tuple[int, int, int, int]) -> None:
    """绘制标准五角星"""
    points = []
    inner_r = radius * math.sin(math.radians(18)) / math.sin(math.radians(54))
    for i in range(10):
        angle = math.radians(-90 + i * 36)
        r = radius if i % 2 == 0 else inner_r
        points.append((cx + r * math.cos(angle), cy + r * math.sin(angle)))
    draw.polygon(points, fill=fill)


def generate_simple_seal(req: SimpleSealRequest) -> Image.Image:
    """
    内置简易印章生成器 (F12)
    支持：round（标准圆形章）、square（方形私章）、oval（椭圆财务/业务章）、date（日期审阅章）。
    """
    size = req.size_px
    color = _parse_hex_color(req.color)
    font_path = _find_chinese_font(bold=True)
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    def load_font(px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
        if font_path:
            try:
                return ImageFont.truetype(font_path, px)
            except Exception:
                pass
        return ImageFont.load_default()

    cx, cy = size / 2.0, size / 2.0

    if req.style == "round":
        ring_w = max(6, int(size * 0.032))
        margin = int(size * 0.04)
        draw.ellipse(
            [margin, margin, size - margin, size - margin],
            outline=color,
            width=ring_w,
        )
        # 中央五角星
        _draw_five_point_star(draw, cx, cy, size * 0.145, color)

        # 顶部弧形文字
        top_text = req.top_text.strip()
        if top_text:
            char_font_size = max(18, int(size * (0.115 if len(top_text) <= 12 else 0.095)))
            font_arc = load_font(char_font_size)
            arc_r = size * 0.345
            n = len(top_text)
            total_span = min(250.0, max(90.0, n * 19.0))
            start_angle = -90.0 - total_span / 2.0
            step = total_span / max(1, n - 1) if n > 1 else 0.0

            for idx, ch in enumerate(top_text):
                angle_deg = start_angle + idx * step if n > 1 else -90.0
                angle_rad = math.radians(angle_deg)
                # 渲染单字并旋转
                glyph_box = int(char_font_size * 1.6)
                glyph_img = Image.new("RGBA", (glyph_box, glyph_box), (0, 0, 0, 0))
                gd = ImageDraw.Draw(glyph_img)
                bbox = gd.textbbox((0, 0), ch, font=font_arc)
                tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
                gd.text(
                    ((glyph_box - tw) / 2 - bbox[0], (glyph_box - th) / 2 - bbox[1]),
                    ch,
                    font=font_arc,
                    fill=color,
                )
                rot_glyph = glyph_img.rotate(-(angle_deg + 90.0), resample=Image.Resampling.BICUBIC, expand=True)
                px = cx + arc_r * math.cos(angle_rad) - rot_glyph.width / 2
                py = cy + arc_r * math.sin(angle_rad) - rot_glyph.height / 2
                img.alpha_composite(rot_glyph, (int(round(px)), int(round(py))))

        # 底部横向主文字（如“合同专用章”）
        if req.center_text.strip():
            f_center = load_font(max(16, int(size * 0.085)))
            bbox = draw.textbbox((0, 0), req.center_text, font=f_center)
            tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
            draw.text((cx - tw / 2 - bbox[0], cy + size * 0.19 - th / 2), req.center_text, font=f_center, fill=color)

        # 底部编号文字
        if req.sub_text.strip():
            f_sub = load_font(max(12, int(size * 0.05)))
            bbox = draw.textbbox((0, 0), req.sub_text, font=f_sub)
            tw = bbox[2] - bbox[0]
            draw.text((cx - tw / 2 - bbox[0], cy + size * 0.31), req.sub_text, font=f_sub, fill=color)

    elif req.style == "square":
        border = max(8, int(size * 0.05))
        margin = int(size * 0.06)
        draw.rectangle([margin, margin, size - margin, size - margin], outline=color, width=border)
        text = (req.top_text or req.center_text or "法人印").strip()[:4]
        if len(text) == 2:
            text = text + "之印"
        elif len(text) == 3:
            text = text + "印"
        font_sq = load_font(int(size * 0.34))
        # 传统四字田字排布（右上、右下、左上、左下）
        positions = [
            (size * 0.67, size * 0.32),
            (size * 0.67, size * 0.68),
            (size * 0.33, size * 0.32),
            (size * 0.33, size * 0.68),
        ]
        for idx, ch in enumerate(text[:4]):
            bbox = draw.textbbox((0, 0), ch, font=font_sq)
            tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
            px, py = positions[idx]
            draw.text((px - tw / 2 - bbox[0], py - th / 2 - bbox[1]), ch, font=font_sq, fill=color)

    elif req.style == "oval":
        h_oval = int(size * 0.68)
        img = Image.new("RGBA", (size, h_oval), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        ring_w = max(5, int(size * 0.028))
        margin = int(size * 0.04)
        draw.ellipse([margin, margin, size - margin, h_oval - margin], outline=color, width=ring_w)
        f_top = load_font(max(16, int(size * 0.08)))
        f_mid = load_font(max(16, int(size * 0.09)))
        if req.top_text.strip():
            bb = draw.textbbox((0, 0), req.top_text, font=f_top)
            draw.text(((size - (bb[2] - bb[0])) / 2 - bb[0], h_oval * 0.24), req.top_text, font=f_top, fill=color)
        if req.center_text.strip():
            bb = draw.textbbox((0, 0), req.center_text, font=f_mid)
            draw.text(((size - (bb[2] - bb[0])) / 2 - bb[0], h_oval * 0.54), req.center_text, font=f_mid, fill=color)

    elif req.style == "date":
        h_date = int(size * 0.48)
        img = Image.new("RGBA", (size, h_date), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        ring_w = max(5, int(size * 0.025))
        margin = int(size * 0.04)
        draw.rounded_rectangle(
            [margin, margin, size - margin, h_date - margin],
            radius=int(size * 0.06),
            outline=color,
            width=ring_w,
        )
        # 分隔横线
        draw.line([(margin + ring_w, h_date * 0.48), (size - margin - ring_w, h_date * 0.48)], fill=color, width=max(3, ring_w // 2))
        title = req.top_text.strip() or "已审核"
        date_str = req.sub_text.strip() or datetime.now().strftime("%Y.%m.%d")
        f_title = load_font(max(18, int(size * 0.11)))
        f_date = load_font(max(16, int(size * 0.10)))
        bb1 = draw.textbbox((0, 0), title, font=f_title)
        draw.text(((size - (bb1[2] - bb1[0])) / 2 - bb1[0], h_date * 0.14), title, font=f_title, fill=color)
        bb2 = draw.textbbox((0, 0), date_str, font=f_date)
        draw.text(((size - (bb2[2] - bb2[0])) / 2 - bb2[0], h_date * 0.58), date_str, font=f_date, fill=color)

    return auto_crop_transparent(img, padding=4)


def image_to_png_bytes(img: Image.Image) -> bytes:
    """将 PIL 图像编码为无损 PNG 字节流"""
    buf = io.BytesIO()
    img.convert("RGBA").save(buf, format="PNG")
    return buf.getvalue()
