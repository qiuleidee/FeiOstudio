"""
核心 PDF 处理引擎 (F01 / F02 / F03 / F07 / F11 / F12)
- F01: 物理毫米精确换算（1 mm = 72 / 25.4 pt），彻底淘汰手动填写 PDF DPI
- F02: 全能骑缝章（常规/单页/双页/自定义范围、跳过首尾页、最大分割数自动分组、双面交替、拼接防伪验证图）
- F03: 多印章图层无冲突叠加，支持真实油墨正片叠底 (Multiply) 混合模式
- F07: 三级防篡改导出（矢量叠加 / 全页高清合并 / 仅盖章页防篡改合并）
- F11: 手工盖章仿真（微随机角度与位置偏移、油墨纹理）
- F12: 辅助文字签注 / 日期 / 水印层
"""
from __future__ import annotations

import io
import math
import os
import random
import re
from datetime import datetime
from typing import Callable, Optional

import fitz  # PyMuPDF
from PIL import Image, ImageDraw

from app.modules.seal.models import (
    CrossPageConfig,
    PageRule,
    StampJobConfig,
    StampLayerConfig,
    TextAnnotationConfig,
)
from app.modules.seal.seal_image import (
    image_to_png_bytes,
    slice_seal_for_cross_page,
    transform_seal,
)

# PDF 标准单位换算：1 英寸 = 72 pt = 25.4 mm
MM_TO_PT = 72.0 / 25.4


def mm_to_pt(mm: float) -> float:
    return mm * MM_TO_PT


def parse_page_range(expr: str, total_pages: int) -> list[int]:
    """
    解析页码范围表达式，返回有序去重的 0-based 页码索引列表。
    支持格式：'1, 3-5, 8-end'，输入为空时返回全部页码。
    """
    if total_pages <= 0:
        return []
    expr = (expr or "").strip().lower()
    if not expr:
        return list(range(total_pages))

    pages: set[int] = set()
    parts = re.split(r"[,，;；\s]+", expr)
    for part in parts:
        if not part:
            continue
        if "-" in part:
            bounds = part.split("-", 1)
            start_s, end_s = bounds[0].strip(), bounds[1].strip()
            start = 1 if start_s in ("", "start") else int(start_s)
            end = total_pages if end_s in ("", "end", "last") else int(end_s)
            if start > end:
                start, end = end, start
            for p in range(max(1, start), min(total_pages, end) + 1):
                pages.add(p - 1)
        else:
            if part in ("end", "last"):
                pages.add(total_pages - 1)
            elif part == "first":
                pages.add(0)
            else:
                p = int(part)
                if 1 <= p <= total_pages:
                    pages.add(p - 1)
    return sorted(pages)


def resolve_rule_pages(rule: PageRule, custom_pages: str, total_pages: int) -> list[int]:
    """根据普通印章/文字签注的页码规则返回 0-based 页码列表。"""
    if total_pages <= 0:
        return []
    if rule == "first":
        return [0]
    if rule == "last":
        return [total_pages - 1]
    if rule == "all":
        return list(range(total_pages))
    if rule == "odd":
        return [i for i in range(total_pages) if (i + 1) % 2 == 1]
    if rule == "even":
        return [i for i in range(total_pages) if (i + 1) % 2 == 0]
    if rule == "custom":
        return parse_page_range(custom_pages, total_pages)
    return []


def resolve_cross_page_targets(cfg: CrossPageConfig, total_pages: int) -> list[int]:
    """解析骑缝章实际需要加盖的目标页码列表（0-based）。"""
    if not cfg.enabled or cfg.mode == "none" or total_pages <= 0:
        return []

    base_pages = parse_page_range(cfg.page_range, total_pages) if cfg.page_range.strip() else list(range(total_pages))

    if cfg.mode == "odd":
        base_pages = [p for p in base_pages if (p + 1) % 2 == 1]
    elif cfg.mode == "even":
        base_pages = [p for p in base_pages if (p + 1) % 2 == 0]

    if cfg.skip_first_page and 0 in base_pages:
        base_pages.remove(0)
    if cfg.skip_last_page and (total_pages - 1) in base_pages:
        base_pages.remove(total_pages - 1)

    return base_pages


def _apply_multiply_blend_to_last_image(doc: fitz.Document, page: fitz.Page) -> None:
    """
    为刚通过 page.insert_image 写入页面末尾流中的图像附加 /BM /Multiply（正片叠底）图形状态，
    使电子印章覆盖在合同黑字上方时黑字清晰透出，宛如真实油墨。
    """
    try:
        xrefs = page.get_contents()
        if not xrefs:
            return
        last_xref = xrefs[-1]
        stream = doc.xref_stream(last_xref)
        if not stream or b"Do" not in stream:
            return

        # 创建并注册 Multiply ExtGState 对象
        gs_xref = doc.get_new_xref()
        doc.update_object(gs_xref, "<< /Type /ExtGState /BM /Multiply >>")
        page_xref = page.xref

        # 确保页面 Resources 中包含 /ExtGState
        ext_val = doc.xref_get_key(page_xref, "Resources/ExtGState")
        gs_name = f"SSMult{gs_xref}"
        if ext_val[0] == "dict":
            inner = ext_val[1].strip()
            if inner.startswith("<<") and inner.endswith(">>"):
                new_dict = inner[:-2] + f" /{gs_name} {gs_xref} 0 R >>"
                doc.xref_set_key(page_xref, "Resources/ExtGState", new_dict)
        elif ext_val[0] == "xref":
            ext_xref = int(ext_val[1].split()[0])
            doc.xref_set_key(ext_xref, gs_name, f"{gs_xref} 0 R")
        else:
            doc.xref_set_key(page_xref, "Resources/ExtGState", f"<< /{gs_name} {gs_xref} 0 R >>")

        # 在该内容流首尾包裹 q /SSMult... gs ... Q
        wrapped = f"q\n/{gs_name} gs\n".encode("ascii") + stream + b"\nQ\n"
        doc.update_stream(last_xref, wrapped)
    except Exception:
        # 遇到极端非标 PDF 资源结构时安全降级为普通透明叠加，不中断盖章流程
        pass


def _insert_pil_image(
    doc: fitz.Document,
    page: fitz.Page,
    rect: fitz.Rect,
    img: Image.Image,
    blend_mode: str = "multiply",
) -> None:
    """将 PIL RGBA 图像精确插入到 PDF 页面指定矩形，支持正片叠底混合模式。"""
    png_bytes = image_to_png_bytes(img)
    page.insert_image(rect, stream=png_bytes, keep_proportion=False, overlay=True)
    if blend_mode == "multiply":
        _apply_multiply_blend_to_last_image(doc, page)


def _compute_physical_wh_pt(img: Image.Image, target_width_mm: float) -> tuple[float, float]:
    """根据目标物理宽度（mm）和图像宽高比，返回 (width_pt, height_pt)。"""
    w_pt = mm_to_pt(target_width_mm)
    aspect = img.height / max(1, img.width)
    h_pt = w_pt * aspect
    return w_pt, h_pt


def _draw_text_annotation(page: fitz.Page, cfg: TextAnnotationConfig) -> None:
    """在页面上绘制辅助文字签注/日期水印 (F12)。"""
    if not cfg.enabled or not cfg.text.strip():
        return
    text = cfg.text.replace("{date}", datetime.now().strftime("%Y-%m-%d"))
    rect = page.rect
    px = rect.width * cfg.x_ratio
    py = rect.height * cfg.y_ratio

    hex_c = cfg.color.strip().lstrip("#")
    if len(hex_c) == 6:
        color = (int(hex_c[0:2], 16) / 255.0, int(hex_c[2:4], 16) / 255.0, int(hex_c[4:6], 16) / 255.0)
    else:
        color = (0.72, 0.11, 0.11)

    opacity = max(0.05, min(1.0, cfg.opacity / 100.0))
    # 使用 PyMuPDF 内置简体中文字体 china-s，避免缺字乱码
    tw = fitz.get_text_length(text, fontname="china-s", fontsize=cfg.font_size_pt)
    insert_pt = fitz.Point(px - tw / 2.0, py)

    morph = (fitz.Point(px, py), fitz.Matrix(-cfg.rotation)) if abs(cfg.rotation) > 0.1 else None
    page.insert_text(
        insert_pt,
        text,
        fontsize=cfg.font_size_pt,
        fontname="china-s",
        color=color,
        fill_opacity=opacity,
        morph=morph,
        overlay=True,
    )


def _flatten_pdf_document(
    src_doc: fitz.Document,
    stamped_pages: set[int],
    mode: str,
    dpi: int,
    quality: int,
) -> fitz.Document:
    """
    三级防篡改导出 (F07)：
    - flatten_all: 所有页面按指定 DPI 和 JPEG 质量光栅化合并为防抠图 PDF
    - flatten_stamped: 仅将盖章页光栅化，未盖章页保持原始矢量清晰度与小体积
    """
    out_doc = fitz.open()
    zoom = dpi / 72.0
    mat = fitz.Matrix(zoom, zoom)

    for idx in range(len(src_doc)):
        should_flatten = (mode == "flatten_all") or (mode == "flatten_stamped" and idx in stamped_pages)
        if not should_flatten:
            out_doc.insert_pdf(src_doc, from_page=idx, to_page=idx)
            continue

        page = src_doc[idx]
        pix = page.get_pixmap(matrix=mat, alpha=False)
        img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, optimize=True)

        new_page = out_doc.new_page(width=page.rect.width, height=page.rect.height)
        new_page.insert_image(new_page.rect, stream=buf.getvalue(), keep_proportion=False)

    return out_doc


def stamp_pdf_document(
    input_path: str,
    output_path: str,
    config: StampJobConfig,
    seal_loader: Callable[[str], Image.Image],
    open_password: str = "",
) -> dict:
    """
    对单个 PDF 执行全量盖章处理（骑缝章 + 多印章图层 + 文字签注 + 三级防篡改合成）。
    返回处理摘要信息（页数、盖章页数、告警信息等）。
    """
    if not os.path.isfile(input_path):
        raise FileNotFoundError(f"源文件不存在：{input_path}")

    doc = fitz.open(input_path)
    try:
        if doc.is_encrypted:
            if not open_password or not doc.authenticate(open_password):
                raise PermissionError("PDF 已加密，请提供正确的打开密码。")

        total_pages = len(doc)
        if total_pages == 0:
            raise ValueError("PDF 文件不包含任何页面。")

        stamped_pages: set[int] = set()
        warnings: list[str] = []
        rng = random.Random()

        # 检查是否至少配置了一项有效操作
        has_cross = config.cross_page.enabled and config.cross_page.mode != "none" and bool(config.cross_page.seal_id)
        active_layers = [l for l in config.stamp_layers if l.enabled and l.seal_id]
        has_text = config.text_annotation.enabled and bool(config.text_annotation.text.strip())
        has_sign_or_enc = config.signature.mode != "none" or config.encryption.enabled

        if not (has_cross or active_layers or has_text or has_sign_or_enc):
            raise ValueError("未启用任何骑缝章、普通印章、文字签注或安全签章操作。")

        # ------------------------------------------
        # 1. 加盖骑缝章 (F02)
        # ------------------------------------------
        if has_cross:
            cp = config.cross_page
            target_pages = resolve_cross_page_targets(cp, total_pages)
            if len(target_pages) < 2:
                warnings.append(f"有效骑缝页数不足 2 页（当前 {len(target_pages)} 页），已自动跳过骑缝章。")
            else:
                raw_seal = seal_loader(cp.seal_id)  # type: ignore[arg-type]
                max_slices = max(2, cp.max_slices)
                # 超出最大分割数时按组切分（例如 25 页、最大分割 20 -> 20 + 5）
                groups = [target_pages[i : i + max_slices] for i in range(0, len(target_pages), max_slices)]

                for g_idx, group_pages in enumerate(groups):
                    # 每组骑缝章可独立应用轻度仿真纹理与随机角度
                    angle = cp.rotation
                    if cp.realism.enabled and cp.realism.angle_jitter > 0:
                        angle += rng.uniform(-cp.realism.angle_jitter, cp.realism.angle_jitter)
                    ink = cp.realism.ink_texture if cp.realism.enabled else 0.0

                    prepared = transform_seal(
                        raw_seal,
                        rotation=angle,
                        crop_after_rotate=cp.crop_after_rotate,
                        opacity=cp.opacity,
                        ink_texture=ink,
                    )
                    w_pt_total, h_pt_total = _compute_physical_wh_pt(prepared, cp.size_mm)
                    slices = slice_seal_for_cross_page(prepared, len(group_pages), edge=cp.edge)

                    # 沿边缘的微随机位置抖动（同一组保持一致以确保拼接对齐）
                    pos_jitter_pt = 0.0
                    if cp.realism.enabled and cp.realism.position_jitter_mm > 0:
                        pos_jitter_pt = mm_to_pt(rng.uniform(-cp.realism.position_jitter_mm, cp.realism.position_jitter_mm))

                    for s_idx, page_idx in enumerate(group_pages):
                        page = doc[page_idx]
                        pr = page.rect
                        sl_img = slices[s_idx]

                        # 双面打印交替边缘：偶数页切换至对侧边缘
                        eff_edge = cp.edge
                        if cp.alternate_duplex and (page_idx + 1) % 2 == 0:
                            opposite = {"right": "left", "left": "right", "top": "bottom", "bottom": "top"}
                            eff_edge = opposite[cp.edge]  # type: ignore[assignment]

                        if eff_edge in ("right", "left"):
                            slice_w_pt = w_pt_total * (sl_img.width / max(1, prepared.width))
                            slice_h_pt = h_pt_total
                            center_y = pr.height * (cp.position_percent / 100.0) + pos_jitter_pt
                            y0 = max(0.0, min(pr.height - slice_h_pt, center_y - slice_h_pt / 2.0))
                            y1 = y0 + slice_h_pt
                            if eff_edge == "right":
                                x0, x1 = pr.width - slice_w_pt, pr.width
                            else:
                                x0, x1 = 0.0, slice_w_pt
                        else:
                            slice_w_pt = w_pt_total
                            slice_h_pt = h_pt_total * (sl_img.height / max(1, prepared.height))
                            center_x = pr.width * (cp.position_percent / 100.0) + pos_jitter_pt
                            x0 = max(0.0, min(pr.width - slice_w_pt, center_x - slice_w_pt / 2.0))
                            x1 = x0 + slice_w_pt
                            if eff_edge == "top":
                                y0, y1 = 0.0, slice_h_pt
                            else:
                                y0, y1 = pr.height - slice_h_pt, pr.height

                        _insert_pil_image(doc, page, fitz.Rect(x0, y0, x1, y1), sl_img, blend_mode=cp.blend_mode)
                        stamped_pages.add(page_idx)

        # ------------------------------------------
        # 2. 加盖普通印章图层 (F03，支持多章同盖)
        # ------------------------------------------
        seal_cache: dict[str, Image.Image] = {}
        for layer in active_layers:
            if layer.seal_id not in seal_cache:
                seal_cache[layer.seal_id] = seal_loader(layer.seal_id)  # type: ignore[index, arg-type]
            raw_seal = seal_cache[layer.seal_id]  # type: ignore[index]
            layer_pages = resolve_rule_pages(layer.page_rule, layer.custom_pages, total_pages)

            for page_idx in layer_pages:
                page = doc[page_idx]
                pr = page.rect

                # 支持单页独立定位覆盖（v2.1）：当存在当前页覆盖时优先采用单页坐标/尺寸/角度
                override = layer.page_overrides.get(str(page_idx)) if layer.position_mode == "per_page" else None
                eff_x_ratio = override.x_ratio if override else layer.x_ratio
                eff_y_ratio = override.y_ratio if override else layer.y_ratio
                eff_size_mm = override.size_mm if override else layer.size_mm
                eff_rotation = override.rotation if override else layer.rotation

                angle = eff_rotation
                dx_pt = dy_pt = 0.0
                ink = 0.0
                if layer.realism.enabled:
                    if layer.realism.angle_jitter > 0:
                        angle += rng.uniform(-layer.realism.angle_jitter, layer.realism.angle_jitter)
                    if layer.realism.position_jitter_mm > 0:
                        j = mm_to_pt(layer.realism.position_jitter_mm)
                        dx_pt = rng.uniform(-j, j)
                        dy_pt = rng.uniform(-j, j)
                    ink = layer.realism.ink_texture

                prepared = transform_seal(
                    raw_seal,
                    rotation=angle,
                    crop_after_rotate=layer.crop_after_rotate,
                    opacity=layer.opacity,
                    ink_texture=ink,
                )
                w_pt, h_pt = _compute_physical_wh_pt(prepared, eff_size_mm)
                cx = pr.width * eff_x_ratio + dx_pt
                cy = pr.height * eff_y_ratio + dy_pt
                rect = fitz.Rect(cx - w_pt / 2.0, cy - h_pt / 2.0, cx + w_pt / 2.0, cy + h_pt / 2.0)

                _insert_pil_image(doc, page, rect, prepared, blend_mode=layer.blend_mode)
                stamped_pages.add(page_idx)

        # ------------------------------------------
        # 3. 辅助文字签注 / 日期水印 (F12)
        # ------------------------------------------
        if has_text:
            text_pages = resolve_rule_pages(
                config.text_annotation.page_rule,
                config.text_annotation.custom_pages,
                total_pages,
            )
            for page_idx in text_pages:
                _draw_text_annotation(doc[page_idx], config.text_annotation)
                stamped_pages.add(page_idx)

        # ------------------------------------------
        # 4. 三级防篡改合成输出 (F07)
        # ------------------------------------------
        os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
        merge_mode = config.output.merge_mode
        if merge_mode in ("flatten_all", "flatten_stamped"):
            flat_doc = _flatten_pdf_document(
                doc,
                stamped_pages=stamped_pages,
                mode=merge_mode,
                dpi=config.output.flatten_dpi,
                quality=config.output.flatten_quality,
            )
            try:
                flat_doc.save(output_path, garbage=4, deflate=True)
            finally:
                flat_doc.close()
        else:
            doc.save(output_path, garbage=3, deflate=True)

        return {
            "page_count": total_pages,
            "stamped_pages": sorted(stamped_pages),
            "warnings": warnings,
        }
    finally:
        doc.close()


def render_pdf_page_png(
    pdf_path: str,
    page_index: int = 0,
    dpi: int = 120,
    open_password: str = "",
) -> tuple[bytes, float, float]:
    """
    将指定 PDF 页面渲染为 PNG 字节流，并返回该页真实物理宽高（毫米）。
    供前端交互式预览画布进行精确物理毫米映射。
    """
    doc = fitz.open(pdf_path)
    try:
        if doc.is_encrypted:
            if not open_password or not doc.authenticate(open_password):
                raise PermissionError("PDF 已加密，请提供正确的打开密码。")
        if page_index < 0 or page_index >= len(doc):
            raise IndexError(f"页码越界：{page_index + 1} / {len(doc)}")
        page = doc[page_index]
        zoom = dpi / 72.0
        pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        width_mm = page.rect.width / MM_TO_PT
        height_mm = page.rect.height / MM_TO_PT
        return pix.tobytes("png"), round(width_mm, 2), round(height_mm, 2)
    finally:
        doc.close()


def get_pdf_info(pdf_path: str, open_password: str = "") -> dict:
    """获取 PDF 元数据（页数、是否加密、每页物理尺寸 mm）。"""
    doc = fitz.open(pdf_path)
    try:
        is_encrypted = bool(doc.is_encrypted)
        unlocked = True
        if is_encrypted:
            unlocked = bool(open_password and doc.authenticate(open_password))
        pages_meta = []
        if unlocked:
            for i in range(len(doc)):
                r = doc[i].rect
                pages_meta.append({
                    "index": i,
                    "width_mm": round(r.width / MM_TO_PT, 2),
                    "height_mm": round(r.height / MM_TO_PT, 2),
                })
        return {
            "path": pdf_path,
            "filename": os.path.basename(pdf_path),
            "file_size": os.path.getsize(pdf_path),
            "is_encrypted": is_encrypted,
            "unlocked": unlocked,
            "page_count": len(doc) if unlocked else 0,
            "pages": pages_meta,
        }
    finally:
        doc.close()


def generate_cross_page_verify_preview(
    seal_img: Image.Image,
    total_pages: int,
    config: CrossPageConfig,
) -> dict:
    """
    生成骑缝章拼接防伪验证预览 (F02)：
    展示每组骑缝切分后的各页切片间隙视图与无缝拼合还原图，供用户肉眼核验。
    """
    target_pages = resolve_cross_page_targets(config, total_pages)
    if len(target_pages) < 2:
        return {
            "valid": False,
            "message": f"有效骑缝页数不足 2 页（当前 {len(target_pages)} 页）",
            "group_count": 0,
            "target_pages": [p + 1 for p in target_pages],
            "stitched_png_bytes": b"",
            "exploded_png_bytes": b"",
        }

    prepared = transform_seal(
        seal_img,
        rotation=config.rotation,
        crop_after_rotate=config.crop_after_rotate,
        opacity=config.opacity,
        ink_texture=config.realism.ink_texture if config.realism.enabled else 0.0,
        seed=42,
    )
    # 取第一组进行防伪切片展示
    first_group = target_pages[: max(2, config.max_slices)]
    slices = slice_seal_for_cross_page(prepared, len(first_group), edge=config.edge)

    # 1. 无缝拼合还原图
    stitched = Image.new("RGBA", prepared.size, (0, 0, 0, 0))
    offset = 0
    for sl in slices:
        if config.edge in ("right", "left"):
            stitched.alpha_composite(sl, (offset, 0))
            offset += sl.width
        else:
            stitched.alpha_composite(sl, (0, offset))
            offset += sl.height

    # 2. 分页展开对比图（每页切片之间留 4px 视觉缝隙并标注页码）
    gap = 6
    if config.edge in ("right", "left"):
        exp_w = sum(s.width for s in slices) + gap * (len(slices) - 1) + 20
        exp_h = prepared.height + 36
        exploded = Image.new("RGBA", (exp_w, exp_h), (248, 250, 252, 255))
        draw = ImageDraw.Draw(exploded)
        cur_x = 10
        for idx, sl in enumerate(slices):
            # 淡灰背景框表示纸张边缘
            draw.rectangle([cur_x, 24, cur_x + sl.width, 24 + sl.height], fill=(255, 255, 255, 255), outline=(203, 213, 225, 255))
            exploded.alpha_composite(sl, (cur_x, 24))
            draw.text((cur_x + 2, 6), f"P{first_group[idx] + 1}", fill=(71, 85, 105, 255))
            cur_x += sl.width + gap
    else:
        exp_w = prepared.width + 48
        exp_h = sum(s.height for s in slices) + gap * (len(slices) - 1) + 20
        exploded = Image.new("RGBA", (exp_w, exp_h), (248, 250, 252, 255))
        draw = ImageDraw.Draw(exploded)
        cur_y = 10
        for idx, sl in enumerate(slices):
            draw.rectangle([38, cur_y, 38 + sl.width, cur_y + sl.height], fill=(255, 255, 255, 255), outline=(203, 213, 225, 255))
            exploded.alpha_composite(sl, (38, cur_y))
            draw.text((6, cur_y + 2), f"P{first_group[idx] + 1}", fill=(71, 85, 105, 255))
            cur_y += sl.height + gap

    group_count = math.ceil(len(target_pages) / max(2, config.max_slices))
    return {
        "valid": True,
        "message": f"共 {len(target_pages)} 页参与骑缝，分为 {group_count} 组（展示第 1 组共 {len(first_group)} 页）",
        "group_count": group_count,
        "target_pages": [p + 1 for p in target_pages],
        "stitched_png_bytes": image_to_png_bytes(stitched),
        "exploded_png_bytes": image_to_png_bytes(exploded),
    }
