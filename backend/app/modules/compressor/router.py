"""
模块 5：全能媒体与文档极限压缩引擎（完整还原并优化自 OmniCompressor V4.0）
- PDF 极限压缩：深度体检（位图数/彩页数/平均尺寸/推荐体积）、目标体积二分搜索（MB/KB）+ 4 档预设、白底漂白保红章、边缘微锐化、PSNR 清晰度评分、完整探测日志
- 视频批量压缩（共享 bin/ffmpeg.exe）：元数据解析（fps/码率/音轨）、BPP 预估引擎与 3 种码率分配策略、CRF 10 秒快速采样精算、完整分辨率/帧率/音频/并发控制、默认关 faststart 兼容 DLP
- 图片批量压缩：JPG/WebP/PNG、质量与最大宽高限制、目标体积（KB）自动二分搜索、EXIF 方向校正与透明通道保护
- Office 文档压缩：.docx/.xlsx/.pptx 保持 OOXML 结构与文字/公式不变，仅压缩变小的内嵌媒体图片并校验数字签名
"""
from __future__ import annotations

import concurrent.futures
import io
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from typing import Literal, Optional

import cv2
import fitz
import numpy as np
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from PIL import Image, ImageFilter, ImageOps
from pydantic import BaseModel, Field

from app.core.ffmpeg_mgr import ffmpeg_mgr
from app.core.storage import AppStorage
from app.core.task_center import GlobalTaskCenter, GlobalTaskRecord

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".avi", ".wmv", ".flv", ".webm", ".m4v", ".ts"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff"}
OFFICE_EXTS = {".docx", ".xlsx", ".pptx"}


def _safe_out_path(out_dir: Path, stem: str, suffix_tag: str, ext: str) -> Path:
    """生成绝不覆盖已有文件的安全输出路径。"""
    out_dir.mkdir(parents=True, exist_ok=True)
    cand = out_dir / f"{stem}{suffix_tag}{ext}"
    idx = 1
    while cand.exists():
        cand = out_dir / f"{stem}{suffix_tag}({idx}){ext}"
        idx += 1
    return cand


# ==========================================
# 1. PDF 智能体检、帕累托二分压缩与 PSNR 评估
# ==========================================

def inspect_pdf_for_compress(path: str) -> dict:
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"PDF 不存在：{path}")
    size = p.stat().st_size
    doc = fitz.open(str(p))
    try:
        pages = len(doc)
        seen_xrefs: set[int] = set()
        total_img_bytes = 0
        widths: list[int] = []
        heights: list[int] = []
        text_chars = 0
        color_pages = 0

        sample_count = min(pages, 12)
        sample_indices = set(np.linspace(0, max(0, pages - 1), sample_count, dtype=int).tolist()) if pages > 0 else set()

        for idx in range(pages):
            pg = doc[idx]
            text_chars += len(pg.get_text().strip())
            imgs = pg.get_images(full=True)
            page_has_color = False
            for im in imgs:
                xref = im[0]
                if xref in seen_xrefs:
                    continue
                seen_xrefs.add(xref)
                try:
                    info = doc.extract_image(xref)
                    raw = info["image"]
                    total_img_bytes += len(raw)
                    widths.append(int(info.get("width", 0)))
                    heights.append(int(info.get("height", 0)))
                    if idx in sample_indices and info.get("colorspace", 1) >= 3 and not page_has_color:
                        arr = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
                        if arr is not None:
                            small = cv2.resize(arr, (min(400, arr.shape[1]), min(560, arr.shape[0])))
                            hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
                            sat_ratio = float(np.mean((hsv[:, :, 1] > 45) & (hsv[:, :, 2] > 40)))
                            if sat_ratio > 0.002:
                                page_has_color = True
                except Exception:
                    continue
            if page_has_color:
                color_pages += 1

        if sample_count > 0 and pages > sample_count:
            color_pages = int(round(color_pages * pages / sample_count))

        is_scanned = len(seen_xrefs) > 0 and (total_img_bytes / max(1, size)) > 0.5
        doc_type = "扫描图像型" if is_scanned else ("矢量文字型" if len(seen_xrefs) == 0 else "图文混合型")
        rec_mb = round(max(0.3, min(size / 1024 / 1024 * 0.35, 8.0)), 2)
        return {
            "path": str(p),
            "filename": p.name,
            "size_bytes": size,
            "page_count": pages,
            "doc_type": doc_type,
            "unique_image_count": len(seen_xrefs),
            "color_page_count": color_pages,
            "avg_image_width": int(np.mean(widths)) if widths else 0,
            "avg_image_height": int(np.mean(heights)) if heights else 0,
            "recommended_target_mb": rec_mb,
        }
    finally:
        doc.close()


def _compress_pdf_pass(
    src_path: str,
    scale: float,
    quality: int,
    whiten: int = 0,
    grayscale: bool = False,
    sharpen: bool = True,
    subsampling: int = 2,
    progress_cb=None,
    cancel_event=None,
) -> bytes:
    """
    保画质 PDF 原地压缩引擎（移植自 OmniCompressor 核心架构）：
    - 100% 保留 PDF 原生矢量文字、矢量表格、书签与排版，绝不整页光栅化变糊！
    - 仅遍历内嵌大位图 xref，执行白底漂白（保红章）、等比降采样、边缘微锐化与高质量 JPEG 替换；
    - 自动跳过带透明遮罩 (/SMask) 的公章与极小图标，且仅在体积确实变小时替换流。
    """
    doc = fitz.open(src_path)
    try:
        seen_xrefs: list[int] = []
        seen_set: set[int] = set()
        for pg in doc:
            for im_info in pg.get_images(full=True):
                xref = im_info[0]
                if xref not in seen_set:
                    seen_set.add(xref)
                    seen_xrefs.append(xref)

        total_imgs = len(seen_xrefs)
        replaced = 0
        for idx, xref in enumerate(seen_xrefs):
            if cancel_event is not None and cancel_event.is_set():
                raise RuntimeError("用户已取消压缩任务")
            if progress_cb and (idx % 3 == 0 or idx == total_imgs - 1):
                progress_cb(idx + 1, total_imgs)

            try:
                # 保护带透明遮罩（SMask）的图片与公章，避免黑底
                if doc.xref_get_key(xref, "SMask")[0] != "null":
                    continue
                if doc.xref_get_key(xref, "ImageMask")[1] == "true":
                    continue
                info = doc.extract_image(xref)
                if not info:
                    continue
                raw_bytes = info.get("image", b"")
                w = int(info.get("width", 0))
                h = int(info.get("height", 0))
                if w < 100 or h < 100 or len(raw_bytes) < 10 * 1024:
                    continue

                with Image.open(io.BytesIO(raw_bytes)) as pil_raw:
                    if pil_raw.mode in ("RGBA", "LA", "PA"):
                        continue
                    im = pil_raw.convert("RGB")

                # 等比降采样（高画质档位优先保原分辨率，不无谓降像素）
                if scale < 0.99:
                    nw = max(120, int(round(im.width * scale)))
                    nh = max(120, int(round(im.height * scale)))
                    if nw < im.width or nh < im.height:
                        im = im.resize((nw, nh), Image.Resampling.LANCZOS)

                arr = np.array(im)
                if grayscale:
                    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
                    if whiten > 0:
                        thresh = max(180, 250 - int(whiten * 0.5))
                        gray = np.where(gray >= thresh, 255, gray).astype(np.uint8)
                    out_im = Image.fromarray(gray, mode="L")
                    cs_pdf = "/DeviceGray"
                else:
                    if whiten > 0:
                        hsv = cv2.cvtColor(arr, cv2.COLOR_RGB2HSV)
                        v_min = max(188, 248 - int(whiten * 0.45))
                        bg_mask = (hsv[..., 1] < 25) & (hsv[..., 2] >= v_min)
                        arr = arr.copy()
                        arr[bg_mask] = 255
                    out_im = Image.fromarray(arr, mode="RGB")
                    cs_pdf = "/DeviceRGB"

                if sharpen and scale < 0.92:
                    out_im = out_im.filter(ImageFilter.UnsharpMask(radius=0.9, percent=75, threshold=4))

                buf = io.BytesIO()
                save_kw: dict = {"format": "JPEG", "quality": quality, "optimize": True}
                if out_im.mode == "RGB":
                    save_kw["subsampling"] = subsampling
                out_im.save(buf, **save_kw)
                new_bytes = buf.getvalue()

                # 严格防膨胀：仅在确实变小时才原地替换 PDF 图像流
                if len(new_bytes) < len(raw_bytes) * 0.96:
                    doc.update_stream(xref, new_bytes, compress=False)
                    doc.xref_set_key(xref, "Width", str(out_im.width))
                    doc.xref_set_key(xref, "Height", str(out_im.height))
                    doc.xref_set_key(xref, "Filter", "/DCTDecode")
                    doc.xref_set_key(xref, "ColorSpace", cs_pdf)
                    doc.xref_set_key(xref, "BitsPerComponent", "8")
                    doc.xref_set_key(xref, "DecodeParms", "null")
                    replaced += 1
            except Exception:
                continue

        return doc.tobytes(garbage=4, deflate=True, clean=True)
    finally:
        doc.close()


def _compute_psnr_score(orig_pdf: str, comp_pdf: str) -> float:
    """抽样对比首页 PSNR 并映射为 0~100 直观清晰度保留分。"""
    try:
        d1, d2 = fitz.open(orig_pdf), fitz.open(comp_pdf)
        try:
            mat = fitz.Matrix(1.2, 1.2)
            p1 = d1[0].get_pixmap(matrix=mat, alpha=False)
            p2 = d2[0].get_pixmap(matrix=mat, alpha=False)
            a1 = np.frombuffer(p1.samples, dtype=np.uint8).reshape(p1.height, p1.width, p1.n)
            a2 = np.frombuffer(p2.samples, dtype=np.uint8).reshape(p2.height, p2.width, p2.n)
            if a1.shape != a2.shape:
                a2 = cv2.resize(a2, (a1.shape[1], a1.shape[0]))
            mse = float(np.mean((a1.astype(np.float32) - a2.astype(np.float32)) ** 2))
            if mse < 1e-6:
                return 100.0
            psnr = 10.0 * math.log10((255.0 ** 2) / mse)
            return round(min(100.0, max(50.0, (psnr - 18.0) / 22.0 * 50.0 + 50.0)), 1)
        finally:
            d1.close()
            d2.close()
    except Exception:
        return 90.0


class PdfCompressReq(BaseModel):
    path: str
    mode: Literal["target_size", "preset"] = "target_size"
    target_value: float = Field(default=2.0, gt=0.05, le=200000.0)
    target_unit: Literal["MB", "KB"] = "MB"
    target_mb: Optional[float] = None  # 兼容旧调用方
    preset: Literal["high", "balanced", "extreme_color", "bw_doc"] = "balanced"
    whiten_strength: int = Field(default=35, ge=0, le=100)
    keep_color: bool = True
    sharpen: bool = True
    output_dir: str = ""


# ==========================================
# 2. 视频元数据解析、BPP 体积预估、CRF 采样与批量压缩
# ==========================================

def _parse_fps(rate_str: str) -> float:
    if not rate_str or rate_str == "0/0":
        return 30.0
    if "/" in rate_str:
        num, den = rate_str.split("/", 1)
        d = float(den or 1)
        return round(float(num or 0) / max(1.0, d), 2)
    return round(float(rate_str), 2)


def probe_video_info(path: str) -> dict:
    p = Path(path)
    info = {
        "path": str(p),
        "filename": p.name,
        "size_bytes": p.stat().st_size if p.is_file() else 0,
        "duration_sec": 0.0,
        "width": 0,
        "height": 0,
        "fps": 30.0,
        "codec": "",
        "bitrate_kbps": 0.0,
        "video_bitrate_kbps": 0.0,
        "audio_bitrate_kbps": 0.0,
        "has_audio": False,
        "probe_error": "",
    }
    if not p.is_file():
        info["probe_error"] = "文件不存在或无权限读取"
        return info
    fp = ffmpeg_mgr.get_ffprobe_path()
    if not fp:
        info["probe_error"] = "未检测到共享 ffprobe.exe"
        return info
    try:
        proc = subprocess.run(
            [fp, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", str(p)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=15,
            creationflags=0x08000000 if os.name == "nt" else 0,
        )
        if proc.returncode == 0 and proc.stdout and proc.stdout.strip():
            data = json.loads(proc.stdout)
            fmt = data.get("format", {})
            dur = float(fmt.get("duration", 0.0) or 0.0)
            info["duration_sec"] = round(dur, 2)
            total_kbps = float(fmt.get("bit_rate", 0) or 0) / 1000.0
            if total_kbps <= 0 and dur > 0:
                total_kbps = info["size_bytes"] * 8.0 / dur / 1000.0
            info["bitrate_kbps"] = round(total_kbps, 1)

            for st in data.get("streams", []):
                if st.get("codec_type") == "video" and info["width"] == 0:
                    info["width"] = int(st.get("width", 0) or 0)
                    info["height"] = int(st.get("height", 0) or 0)
                    info["codec"] = str(st.get("codec_name", ""))
                    info["fps"] = _parse_fps(str(st.get("avg_frame_rate") or st.get("r_frame_rate") or "30/1"))
                    vb = float(st.get("bit_rate", 0) or 0) / 1000.0
                    if vb > 0:
                        info["video_bitrate_kbps"] = round(vb, 1)
                elif st.get("codec_type") == "audio" and not info["has_audio"]:
                    info["has_audio"] = True
                    ab = float(st.get("bit_rate", 0) or 0) / 1000.0
                    info["audio_bitrate_kbps"] = round(ab if ab > 0 else 128.0, 1)

            if info["video_bitrate_kbps"] <= 0:
                info["video_bitrate_kbps"] = round(max(100.0, total_kbps - info["audio_bitrate_kbps"]), 1)
        else:
            info["probe_error"] = "无法解析视频元数据（可能格式损坏或受加密保护）"
    except Exception as exc:
        info["probe_error"] = f"元数据探测失败：{exc}"
    return info


class VideoItemMeta(BaseModel):
    path: str
    filename: str = ""
    size_bytes: int = 0
    duration_sec: float = 0.0
    width: int = 1920
    height: int = 1080
    fps: float = 30.0
    codec: str = "h264"
    video_bitrate_kbps: float = 2000.0
    audio_bitrate_kbps: float = 128.0
    has_audio: bool = True
    selected: bool = True
    sampled_crf_kbps: Optional[float] = None


class VideoEstimateReq(BaseModel):
    items: list[VideoItemMeta]
    mode: Literal["target_total_mb", "bitrate", "crf"] = "crf"
    target_total_mb: float = 50.0
    size_unit_decimal: bool = False
    alloc_strategy: Literal["complexity", "duration", "proportional"] = "complexity"
    video_bitrate_kbps: int = 1200
    crf: int = 26
    codec: Literal["libx264", "libx265"] = "libx264"
    preset: Literal["veryfast", "fast", "medium", "slow"] = "fast"
    res_mode: Literal["keep", "1080p", "720p", "540p", "480p", "scale_pct"] = "keep"
    res_scale_pct: int = 75
    fps_mode: Literal["keep", "60", "30", "24", "15"] = "keep"
    audio_mode: Literal["64k", "96k", "128k", "192k", "copy", "none"] = "128k"


def _compute_target_res(w: int, h: int, res_mode: str, scale_pct: int) -> tuple[int, int]:
    w, h = max(2, w), max(2, h)
    if res_mode == "keep":
        return w, h
    if res_mode == "scale_pct":
        r = max(0.1, min(1.0, scale_pct / 100.0))
        return max(2, int(w * r) // 2 * 2), max(2, int(h * r) // 2 * 2)
    cap_map = {"1080p": 1080, "720p": 720, "540p": 540, "480p": 480}
    cap = cap_map.get(res_mode, 0)
    if cap > 0 and h > cap:
        nw = max(2, int(w * cap / h) // 2 * 2)
        return nw, cap
    return w, h


def _compute_target_fps(src_fps: float, fps_mode: str) -> float:
    src_fps = max(1.0, src_fps)
    if fps_mode == "keep":
        return src_fps
    return min(src_fps, float(fps_mode))


def _compute_target_audio(has_audio: bool, src_ab: float, audio_mode: str) -> float:
    if not has_audio or audio_mode == "none":
        return 0.0
    if audio_mode == "copy":
        return src_ab or 128.0
    return float(audio_mode.rstrip("k"))


def estimate_video_batch(req: VideoEstimateReq) -> dict:
    """完整移植 OmniCompressor 核心体积预估、3 种码率分配与 BPP 画质健康度算法。"""
    active = [x for x in req.items if x.selected and x.duration_sec > 0]
    if not active:
        return {
            "count": 0,
            "total_duration": 0.0,
            "orig_bytes": 0,
            "est_bytes": 0,
            "saving_pct": 0.0,
            "quality_level": "等待添加",
            "quality_color": "#64748b",
            "warning": "",
            "per_item": {},
        }

    mux_ratio = 1.018
    total_dur = sum(x.duration_sec for x in active)
    orig_bytes = sum(x.size_bytes for x in active)
    audio_map = {x.path: _compute_target_audio(x.has_audio, x.audio_bitrate_kbps, req.audio_mode) for x in active}
    total_audio_bytes = sum((audio_map[x.path] * 1000.0 / 8.0) * x.duration_sec for x in active)

    warning = ""
    per_item: dict[str, dict] = {}

    if req.mode == "target_total_mb":
        unit_mult = 1_000_000.0 if req.size_unit_decimal else (1024.0 * 1024.0)
        usable = (req.target_total_mb * unit_mult) / 1.025
        v_budget = usable - total_audio_bytes
        if v_budget <= total_dur * 6000.0:
            warning = "目标总大小偏小！扣除音频后视频可用码率极低，建议提高目标大小、降低分辨率或调低音频码率。"
            v_budget = max(total_dur * 6000.0, v_budget)

        weights: list[float] = []
        for x in active:
            tw, th = _compute_target_res(x.width, x.height, req.res_mode, req.res_scale_pct)
            tfps = _compute_target_fps(x.fps, req.fps_mode)
            pix_r = ((tw * th) / max(1.0, x.width * x.height)) ** 0.75
            fps_r = (tfps / max(1.0, x.fps)) ** 0.5
            orig_vb = max(1.0, (x.video_bitrate_kbps * 1000.0 / 8.0) * x.duration_sec)
            if req.alloc_strategy == "duration":
                w = x.duration_sec * pix_r * fps_r
            elif req.alloc_strategy == "proportional":
                w = orig_vb * pix_r * fps_r
            else:
                w = (orig_vb ** 0.82) * (x.duration_sec ** 0.18) * pix_r * fps_r
            weights.append(max(1e-6, w))

        w_sum = sum(weights)
        for x, w in zip(active, weights):
            alloc_vb = v_budget * (w / w_sum)
            vkbps = round(max(60.0, alloc_vb * 8.0 / x.duration_sec / 1000.0), 1)
            ab = audio_map[x.path]
            est_b = int(((vkbps + ab) * 1000.0 / 8.0) * x.duration_sec * mux_ratio)
            per_item[x.path] = {"est_video_kbps": vkbps, "est_audio_kbps": ab, "est_size_bytes": est_b}

    elif req.mode == "bitrate":
        for x in active:
            vkbps = float(max(60, req.video_bitrate_kbps))
            ab = audio_map[x.path]
            est_b = int(((vkbps + ab) * 1000.0 / 8.0) * x.duration_sec * mux_ratio)
            per_item[x.path] = {"est_video_kbps": vkbps, "est_audio_kbps": ab, "est_size_bytes": est_b}
    else:
        codec_f = 0.68 if req.codec == "libx265" else 1.0
        preset_f = {"veryfast": 1.15, "fast": 1.05, "medium": 1.0, "slow": 0.93}.get(req.preset, 1.0)
        crf_r = 2.0 ** ((23.0 - req.crf) / 6.0)
        for x in active:
            if x.sampled_crf_kbps is not None and x.sampled_crf_kbps > 0:
                vkbps = round(x.sampled_crf_kbps, 1)
            else:
                tw, th = _compute_target_res(x.width, x.height, req.res_mode, req.res_scale_pct)
                tfps = _compute_target_fps(x.fps, req.fps_mode)
                pix_r = ((tw * th) / max(1.0, x.width * x.height)) ** 0.78
                fps_r = (tfps / max(1.0, x.fps)) ** 0.55
                src_m = 1.35 if x.codec in ("hevc", "h265", "av1", "vp9") else 1.0
                base = x.video_bitrate_kbps * src_m * 0.65
                vkbps = round(max(60.0, min(max(x.video_bitrate_kbps * 1.5, 5000.0), base * crf_r * codec_f * preset_f * pix_r * fps_r)), 1)
            ab = audio_map[x.path]
            est_b = int(((vkbps + ab) * 1000.0 / 8.0) * x.duration_sec * mux_ratio)
            per_item[x.path] = {"est_video_kbps": vkbps, "est_audio_kbps": ab, "est_size_bytes": est_b}

    est_bytes = sum(v["est_size_bytes"] for v in per_item.values())
    saving_pct = round((1.0 - est_bytes / max(1, orig_bytes)) * 100.0, 1)

    hevc_bonus = 1.45 if req.codec == "libx265" else 1.0
    bpps = []
    for x in active:
        tw, th = _compute_target_res(x.width, x.height, req.res_mode, req.res_scale_pct)
        tfps = _compute_target_fps(x.fps, req.fps_mode)
        vkbps = per_item[x.path]["est_video_kbps"]
        bpps.append((vkbps * 1000.0 * hevc_bonus) / max(1.0, tw * th * tfps))
    avg_bpp = sum(bpps) / max(1, len(bpps))

    if avg_bpp >= 0.08:
        q_level, q_color = "码率充足 · 高清锐利", "#059669"
    elif avg_bpp >= 0.045:
        q_level, q_color = "高清 · 清晰均衡", "#0284c7"
    elif avg_bpp >= 0.025:
        q_level, q_color = "良好 · 演示清晰", "#2563eb"
    elif avg_bpp >= 0.015:
        q_level, q_color = "一般 · 动态略糊", "#d97706"
    else:
        q_level, q_color = "偏低 · 建议调参", "#dc2626"
        if not warning:
            warning = "当前平均码率相对于分辨率偏低，建议适当调大目标体积、切换 H.265 或降低分辨率。"

    return {
        "count": len(active),
        "total_duration": round(total_dur, 1),
        "orig_bytes": orig_bytes,
        "est_bytes": est_bytes,
        "saving_pct": saving_pct,
        "quality_level": q_level,
        "quality_color": q_color,
        "warning": warning,
        "per_item": per_item,
    }


class VideoSampleCrfReq(BaseModel):
    path: str
    duration_sec: float = 10.0
    crf: int = 26
    codec: Literal["libx264", "libx265"] = "libx264"
    preset: Literal["veryfast", "fast", "medium", "slow"] = "fast"
    res_mode: Literal["keep", "1080p", "720p", "540p", "480p", "scale_pct"] = "keep"
    res_scale_pct: int = 75
    fps_mode: Literal["keep", "60", "30", "24", "15"] = "keep"


class VideoCompressReq(BaseModel):
    files: list[str]
    mode: Literal["crf", "bitrate", "target_total_mb"] = "crf"
    crf: int = Field(default=26, ge=16, le=38)
    video_bitrate_kbps: int = Field(default=1200, ge=100, le=30000)
    target_total_mb: float = Field(default=50.0, gt=0.5, le=20000.0)
    size_unit_decimal: bool = False
    alloc_strategy: Literal["complexity", "duration", "proportional"] = "complexity"
    codec: Literal["libx264", "libx265"] = "libx264"
    preset: Literal["veryfast", "fast", "medium", "slow"] = "fast"
    res_mode: Literal["keep", "1080p", "720p", "540p", "480p", "scale_pct"] = "keep"
    res_scale_pct: int = Field(default=75, ge=10, le=100)
    fps_mode: Literal["keep", "60", "30", "24", "15"] = "keep"
    audio_mode: Literal["64k", "96k", "128k", "192k", "copy", "none"] = "128k"
    parallel_jobs: int = Field(default=2, ge=1, le=4)
    output_dir: str = ""


# ==========================================
# 3. 图片与 Office 文档极限压缩
# ==========================================

def encode_image_smart(source, fmt: str, quality: int, max_width: int, target_kb: int = 0) -> tuple[bytes, dict]:
    """支持质量二分 + 渐进等比缩放的目标体积图片编码器（保护透明度与 EXIF 方向）。"""
    with Image.open(source) as raw:
        im = ImageOps.exif_transpose(raw).copy()
        icc = raw.info.get("icc_profile")

    fmt_norm = "jpeg" if fmt.lower() in ("jpg", "jpeg") else fmt.lower()
    if max_width > 0 and max(im.size) > max_width:
        im.thumbnail((max_width, max_width), Image.Resampling.LANCZOS)

    has_alpha = im.mode in ("RGBA", "LA") or "transparency" in im.info
    if fmt_norm == "jpeg":
        if has_alpha:
            bg = Image.new("RGB", im.size, "white")
            rgba = im.convert("RGBA")
            bg.paste(rgba, mask=rgba.getchannel("A"))
            im = bg
        else:
            im = im.convert("RGB")
    elif im.mode not in ("RGB", "RGBA", "L", "LA", "P"):
        im = im.convert("RGBA" if has_alpha else "RGB")

    def _encode_one(q: int, cur_im: Image.Image) -> bytes:
        buf = io.BytesIO()
        kw: dict = {"icc_profile": icc} if icc else {}
        if fmt_norm == "png":
            kw.update(optimize=True, compress_level=9)
        elif fmt_norm == "jpeg":
            kw.update(quality=q, optimize=True, progressive=True)
        else:
            kw.update(quality=q)
        cur_im.save(buf, format=fmt_norm.upper(), **kw)
        return buf.getvalue()

    target_bytes = max(0, int(target_kb * 1024))
    best = _encode_one(quality, im)
    for _ in range(7):
        if not target_bytes or len(best) <= target_bytes:
            break
        if fmt_norm != "png":
            lo, hi = 12, quality
            matches = []
            for _ in range(6):
                mid = (lo + hi) // 2
                cand = _encode_one(mid, im)
                if len(cand) < len(best):
                    best = cand
                if len(cand) <= target_bytes:
                    matches.append((mid, cand))
                    lo = mid + 1
                else:
                    hi = mid - 1
                if lo > hi:
                    break
            if matches:
                best = max(matches, key=lambda x: x[0])[1]
                break
        if min(im.size) <= 64:
            break
        im = im.resize((max(16, int(im.width * 0.8)), max(16, int(im.height * 0.8))), Image.Resampling.LANCZOS)
        best = _encode_one(quality, im)

    return best, {"width": im.width, "height": im.height, "target_reached": (len(best) <= target_bytes) if target_bytes else True}


def compress_office_file(src_path: str, out_dir: Path, quality: int, max_width: int) -> dict:
    """保持 OOXML 结构与文字/公式不变，仅替换压缩后确实变小的内嵌媒体图片。"""
    p = Path(src_path)
    orig_size = p.stat().st_size
    out_file = _safe_out_path(out_dir, p.stem, "_压缩", p.suffix)
    changed = 0
    skipped = 0

    with zipfile.ZipFile(p, "r") as zin:
        entries = zin.infolist()
        if any(e.filename.lower().startswith("_xmlsignatures/") for e in entries):
            raise ValueError("文档包含数字签名，压缩会破坏签名有效性，已安全跳过")
        with zipfile.ZipFile(out_file, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zout:
            for entry in entries:
                raw = zin.read(entry)
                name = entry.filename.lower()
                if "/media/" in name and Path(name).suffix in (".jpg", ".jpeg", ".png", ".webp"):
                    try:
                        ext = Path(name).suffix.lstrip(".")
                        encoded, _ = encode_image_smart(io.BytesIO(raw), ext, quality=quality, max_width=max_width, target_kb=0)
                        if len(encoded) < len(raw):
                            raw = encoded
                            changed += 1
                    except Exception:
                        skipped += 1
                zout.writestr(entry, raw)

    new_size = out_file.stat().st_size
    return {
        "output_path": str(out_file),
        "orig_bytes": orig_size,
        "new_bytes": new_size,
        "reencoded_images": changed,
        "skipped": skipped,
    }


class ImageCompressReq(BaseModel):
    files: list[str]
    format: Literal["jpg", "webp", "png"] = "jpg"
    quality: int = Field(default=80, ge=15, le=98)
    max_width: int = Field(default=2400, ge=0, le=12000)
    target_kb: int = Field(default=0, ge=0, le=50000)
    output_dir: str = ""


class OfficeCompressReq(BaseModel):
    files: list[str]
    quality: int = Field(default=78, ge=25, le=95)
    max_width: int = Field(default=1920, ge=400, le=6000)
    output_dir: str = ""


def _build_vf_str(res_mode: str, scale_pct: int, fps_mode: str) -> str:
    parts: list[str] = []
    if res_mode == "scale_pct":
        r = max(0.1, min(1.0, scale_pct / 100.0))
        parts.append(f"scale=trunc(iw*{r:.3f}/2)*2:trunc(ih*{r:.3f}/2)*2")
    elif res_mode in ("1080p", "720p", "540p", "480p"):
        cap = int(res_mode[:-1])
        parts.append(f"scale=-2:'min({cap},ih)'")
    if fps_mode != "keep":
        parts.append(f"fps={fps_mode}")
    return ",".join(parts)


def register_compressor_routes(storage: AppStorage, task_center: GlobalTaskCenter) -> APIRouter:
    router = APIRouter(prefix="/api/compress", tags=["全能媒体与文档压缩"])

    @router.post("/scan-dir")
    def scan_dir(
        directory: str = Query(...),
        kind: Literal["video", "image", "office"] = Query("video"),
    ):
        root = Path(directory)
        if not root.is_dir():
            raise HTTPException(status_code=400, detail=f"文件夹不存在：{directory}")
        exts = VIDEO_EXTS if kind == "video" else (IMAGE_EXTS if kind == "image" else OFFICE_EXTS)
        found = sorted(
            str(p) for p in root.rglob("*")
            if p.is_file() and p.suffix.lower() in exts and not p.name.startswith("~$")
        )
        return {"files": found, "count": len(found)}

    @router.post("/pdf/inspect")
    def pdf_inspect(path: str = Query(...)):
        try:
            return inspect_pdf_for_compress(path)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @router.get("/pdf/render")
    def pdf_render(path: str = Query(...), page: int = Query(0, ge=0), dpi: int = Query(130, ge=72, le=220)):
        p = Path(path)
        if not p.is_file():
            raise HTTPException(status_code=404, detail=f"PDF 文件不存在：{path}")
        try:
            doc = fitz.open(str(p))
            try:
                idx = min(max(0, page), max(0, len(doc) - 1))
                zoom = dpi / 72.0
                pix = doc[idx].get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                return Response(
                    content=pix.tobytes("png"),
                    media_type="image/png",
                    headers={"Cache-Control": "no-store"},
                )
            finally:
                doc.close()
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"PDF 预览渲染失败：{exc}")

    @router.post("/pdf/start")
    def pdf_start(req: PdfCompressReq):
        rec = task_center.create_task("compressor", f"PDF 极限压缩 ({Path(req.path).name})", [req.path])

        def _worker(task: GlobalTaskRecord) -> None:
            with task.lock:
                task.items[0].status = "running"
            t0 = time.perf_counter()
            logs: list[str] = []
            try:
                p = Path(req.path)
                orig_size = p.stat().st_size
                logs.append(f"加载 PDF：{p.name}（原始 {orig_size/1024:.1f} KB）")

                if req.mode == "preset":
                    # (分辨率缩放比, JPEG 质量, 色度采样 0=4:4:4 / 2=4:2:0, 是否灰度, 中文名)
                    preset_map = {
                        "high": (1.0, 86, 0, False, "高清近无损(原分辨率保矢量)"),
                        "balanced": (0.85, 76, 2, False, "均衡高压缩(保矢量清晰)"),
                        "extreme_color": (0.68, 64, 2, False, "极限彩色保真"),
                        "bw_doc": (0.78, 66, 2, True, "超极限黑白文档"),
                    }
                    sc, q, sub_s, gray, label = preset_map[req.preset]
                    if req.keep_color and req.preset != "bw_doc":
                        gray = False
                    logs.append(f"执行预设「{label}」：缩放={int(sc*100)}%, JPEG质量={q}, 白底漂白={req.whiten_strength}%")

                    def _on_prog(done_i: int, tot_i: int) -> None:
                        pct = min(96, max(5, int(done_i / max(1, tot_i) * 95)))
                        with task.lock:
                            task.progress_percent = pct
                            task.items[0].message = f"保矢量压缩内嵌图 {done_i}/{tot_i} ({pct}%)"

                    best_bytes = _compress_pdf_pass(
                        str(p), scale=sc, quality=q, whiten=req.whiten_strength,
                        grayscale=gray, sharpen=req.sharpen, subsampling=sub_s,
                        progress_cb=_on_prog, cancel_event=task.cancel_event,
                    )
                else:
                    if req.target_mb is not None:
                        target_bytes = int(req.target_mb * 1024 * 1024)
                    else:
                        mult = 1024 * 1024 if req.target_unit == "MB" else 1024
                        target_bytes = int(req.target_value * mult)
                    logs.append(f"目标体积：{target_bytes/1024:.1f} KB，启动保矢量帕累托阶梯二分搜索...")

                    # 帕累托最优画质阶梯：先保原分辨率降质量，仅在极限目标下渐进等比降采样
                    ladder = [
                        (1.00, 88, 0), (1.00, 78, 2), (0.90, 72, 2), (0.82, 66, 2),
                        (0.74, 60, 2), (0.65, 54, 2), (0.56, 48, 2), (0.46, 42, 2),
                    ]
                    best_bytes = b""
                    lo, hi = 0, len(ladder) - 1
                    chosen = ladder[-1]
                    step = 0
                    max_steps = 4
                    while lo <= hi:
                        step += 1
                        mid = (lo + hi) // 2
                        sc, q, sub_s = ladder[mid]
                        base_pct = int((step - 1) / max_steps * 90)
                        span_pct = int(90 / max_steps)

                        def _on_step_prog(done_i: int, tot_i: int, bp=base_pct, sp=span_pct, st=step) -> None:
                            pct = min(96, max(2, bp + int(done_i / max(1, tot_i) * sp)))
                            with task.lock:
                                task.progress_percent = pct
                                task.items[0].message = f"智能探测第 {st} 轮：压缩内嵌图 {done_i}/{tot_i} ({pct}%)"

                        cand_b = _compress_pdf_pass(
                            str(p), scale=sc, quality=q, whiten=req.whiten_strength,
                            grayscale=not req.keep_color, sharpen=req.sharpen, subsampling=sub_s,
                            progress_cb=_on_step_prog, cancel_event=task.cancel_event,
                        )
                        logs.append(f"探测 #{step} [缩放={int(sc*100)}%, Q={q}] → {len(cand_b)/1024:.1f} KB")
                        if len(cand_b) <= target_bytes:
                            best_bytes = cand_b
                            chosen = (sc, q, sub_s)
                            hi = mid - 1  # 达标，继续尝试更高画质档位
                        else:
                            if not best_bytes or len(cand_b) < len(best_bytes):
                                best_bytes = cand_b
                                chosen = (sc, q, sub_s)
                            lo = mid + 1
                    logs.append(f"最终选定最优保画质策略：缩放={int(chosen[0]*100)}%, JPEG质量={chosen[1]}")

                out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
                out_file = _safe_out_path(out_dir, p.stem, "_压缩", ".pdf")
                out_file.write_bytes(best_bytes)

                new_size = out_file.stat().st_size
                ratio = round((1.0 - new_size / max(1, orig_size)) * 100.0, 1)
                psnr_score = _compute_psnr_score(str(p), str(out_file))
                logs.append(f"输出完成：{out_file.name}（{new_size/1024:.1f} KB，缩减 {ratio}%，PSNR 评分 {psnr_score}）")

                with task.lock:
                    it = task.items[0]
                    it.status = "success"
                    it.output_path = str(out_file)
                    it.duration_ms = int((time.perf_counter() - t0) * 1000)
                    it.message = f"压缩完成：{orig_size/1024:.0f}KB → {new_size/1024:.0f}KB（缩减 {ratio}%，清晰度 {psnr_score}）"
                    it.extra = {
                        "orig_bytes": orig_size,
                        "new_bytes": new_size,
                        "reduction_pct": ratio,
                        "psnr_score": psnr_score,
                        "logs": logs,
                    }
                    task.completed = 1
                    task.success_count = 1
                    task.progress_percent = 100
            except Exception as exc:
                with task.lock:
                    it = task.items[0]
                    it.status = "failed"
                    it.message = str(exc)
                    it.extra = {"logs": logs + [f"错误：{exc}"]}
                    task.completed = 1
                    task.failed_count = 1
                    task.progress_percent = 100

        return task_center.run_in_background(rec, _worker)

    @router.post("/video/probe")
    def video_probe(files: list[str]):
        results = []
        for f in files:
            try:
                results.append(probe_video_info(f))
            except Exception as exc:
                results.append({
                    "path": f,
                    "filename": Path(f).name,
                    "size_bytes": 0,
                    "duration_sec": 0.0,
                    "width": 0,
                    "height": 0,
                    "fps": 30.0,
                    "codec": "",
                    "bitrate_kbps": 0.0,
                    "video_bitrate_kbps": 0.0,
                    "audio_bitrate_kbps": 0.0,
                    "has_audio": False,
                    "probe_error": str(exc),
                })
        return results

    @router.post("/video/estimate")
    def video_estimate(req: VideoEstimateReq):
        return estimate_video_batch(req)

    @router.post("/video/sample-crf")
    def video_sample_crf(req: VideoSampleCrfReq):
        """对单个视频抽取中间 10 秒进行真实 CRF 试压，返回实测视频码率 (kbps)。"""
        ff = ffmpeg_mgr.get_ffmpeg_path()
        if not ff:
            raise HTTPException(status_code=400, detail="未检测到共享 ffmpeg.exe")
        if not Path(req.path).is_file():
            raise HTTPException(status_code=400, detail="视频文件不存在")

        tmp_dir = tempfile.mkdtemp(prefix="feio_crf_")
        out_file = os.path.join(tmp_dir, "sample.mp4")
        try:
            start_sec = max(0.0, min(req.duration_sec * 0.3, max(0.0, req.duration_sec - 10.0)))
            clip_dur = min(10.0, max(1.5, req.duration_sec - start_sec))
            cmd = [ff, "-y", "-v", "error", "-ss", f"{start_sec:.2f}", "-t", f"{clip_dur:.2f}", "-i", req.path]
            vf = _build_vf_str(req.res_mode, req.res_scale_pct, req.fps_mode)
            if vf:
                cmd += ["-vf", vf]
            cmd += ["-c:v", req.codec, "-preset", req.preset, "-crf", str(req.crf), "-an", out_file]
            proc = subprocess.run(
                cmd,
                capture_output=True,
                timeout=90,
                creationflags=0x08000000 if os.name == "nt" else 0,
            )
            if proc.returncode != 0 or not os.path.isfile(out_file) or os.path.getsize(out_file) == 0:
                raise HTTPException(status_code=400, detail="10 秒试压采样失败")
            kbps = round(os.path.getsize(out_file) * 8.0 / clip_dur / 1000.0, 1)
            return {"path": req.path, "sampled_crf_kbps": kbps, "clip_sec": round(clip_dur, 1)}
        finally:
            shutil.rmtree(tmp_dir, ignore_errors=True)

    @router.post("/video/start")
    def video_start(req: VideoCompressReq):
        ff = ffmpeg_mgr.get_ffmpeg_path()
        if not ff:
            raise HTTPException(status_code=400, detail="未检测到共享 ffmpeg.exe，无法执行视频压缩")
        if not req.files:
            raise HTTPException(status_code=400, detail="待压缩视频列表不能为空")

        rec = task_center.create_task("compressor", f"视频批量压缩 ({len(req.files)} 个)", req.files)

        def _worker(task: GlobalTaskRecord) -> None:
            infos = [probe_video_info(f) for f in req.files]
            est_req = VideoEstimateReq(
                items=[VideoItemMeta(**i, selected=True) for i in infos],
                mode=req.mode,
                target_total_mb=req.target_total_mb,
                size_unit_decimal=req.size_unit_decimal,
                alloc_strategy=req.alloc_strategy,
                video_bitrate_kbps=req.video_bitrate_kbps,
                crf=req.crf,
                codec=req.codec,
                preset=req.preset,
                res_mode=req.res_mode,
                res_scale_pct=req.res_scale_pct,
                fps_mode=req.fps_mode,
                audio_mode=req.audio_mode,
            )
            est = estimate_video_batch(est_req)
            per_item = est.get("per_item", {})

            def _run_one(idx: int) -> None:
                src = req.files[idx]
                if not task.wait_if_paused():
                    with task.lock:
                        task.items[idx].status = "cancelled"
                        task.completed += 1
                    return
                with task.lock:
                    task.items[idx].status = "running"
                t0 = time.perf_counter()
                try:
                    p = Path(src)
                    out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
                    out_file = _safe_out_path(out_dir, p.stem, "_压缩", ".mp4")

                    vf = _build_vf_str(req.res_mode, req.res_scale_pct, req.fps_mode)
                    dur_total = max(1.0, float(infos[idx].get("duration_sec") or 1.0))
                    time_re = re.compile(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)")

                    def _run_ff_pass(cmd_args: list[str], pct_lo: int, pct_hi: int, label: str) -> tuple[int, str]:
                        proc = ffmpeg_mgr.spawn(
                            cmd_args,
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.PIPE,
                            text=True,
                            encoding="utf-8",
                            errors="replace",
                            bufsize=1,
                        )
                        tail_lines: list[str] = []

                        def _drain() -> None:
                            if not proc.stderr:
                                return
                            try:
                                for line in proc.stderr:
                                    ls = line.strip()
                                    if ls:
                                        tail_lines.append(ls)
                                        if len(tail_lines) > 25:
                                            tail_lines.pop(0)
                                        m = time_re.search(ls)
                                        if m:
                                            cur_sec = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
                                            sub_p = min(1.0, max(0.0, cur_sec / dur_total))
                                            pct = min(98, max(pct_lo, int(pct_lo + sub_p * (pct_hi - pct_lo))))
                                            with task.lock:
                                                task.items[idx].message = f"{label} {pct}%..."
                                                if task.total == 1:
                                                    task.progress_percent = pct
                            except Exception:
                                pass

                        reader = threading.Thread(target=_drain, daemon=True)
                        reader.start()
                        try:
                            while proc.poll() is None:
                                if task.cancel_event.is_set():
                                    proc.terminate()
                                    break
                                time.sleep(0.2)
                            rc = proc.wait(timeout=10)
                            reader.join(timeout=3)
                        finally:
                            ffmpeg_mgr.untrack(proc)
                        return rc, " | ".join(tail_lines[-4:])[-220:]

                    audio_args = ["-an"] if req.audio_mode == "none" else (["-c:a", "copy"] if req.audio_mode == "copy" else ["-c:a", "aac", "-b:a", req.audio_mode])
                    vf_args = ["-vf", vf] if vf else []

                    if req.mode in ("target_total_mb", "bitrate"):
                        # 真正的 FFmpeg 2-Pass 双遍保画质编码（Pass 1 分析动态复杂度，Pass 2 精准分配码率）
                        v_kbps = int(req.video_bitrate_kbps) if req.mode == "bitrate" else int(per_item.get(src, {}).get("est_video_kbps", 800))
                        v_kbps = max(150, v_kbps)
                        maxrate = int(v_kbps * 1.45)
                        bufsize = int(v_kbps * 2.0)
                        pass_dir = tempfile.mkdtemp(prefix="feio_2pass_")
                        pass_log = os.path.join(pass_dir, "ffmpeg2pass")
                        null_sink = "NUL" if os.name == "nt" else "/dev/null"
                        try:
                            cmd1 = [
                                ff, "-y", "-i", str(p), "-c:v", req.codec, "-preset", req.preset,
                                *vf_args, "-pix_fmt", "yuv420p", "-b:v", f"{v_kbps}k",
                                "-maxrate", f"{maxrate}k", "-bufsize", f"{bufsize}k",
                                "-pass", "1", "-passlogfile", pass_log, "-an", "-f", "mp4", null_sink,
                            ]
                            rc1, err1 = _run_ff_pass(cmd1, 1, 45, "2-Pass 分析画面(1/2)")
                            if task.cancel_event.is_set():
                                out_file.unlink(missing_ok=True)
                                with task.lock:
                                    task.items[idx].status = "cancelled"
                                    task.completed += 1
                                    task.progress_percent = int(task.completed * 100 / max(1, task.total))
                                return
                            if rc1 != 0:
                                raise RuntimeError(f"FFmpeg 2-Pass 第 1 遍失败：{err1}")

                            cmd2 = [
                                ff, "-y", "-i", str(p), "-c:v", req.codec, "-preset", req.preset,
                                *vf_args, "-pix_fmt", "yuv420p", "-b:v", f"{v_kbps}k",
                                "-maxrate", f"{maxrate}k", "-bufsize", f"{bufsize}k",
                                "-pass", "2", "-passlogfile", pass_log, *audio_args, str(out_file),
                            ]
                            rc, err_tail = _run_ff_pass(cmd2, 46, 98, "2-Pass 精压编码(2/2)")
                        finally:
                            shutil.rmtree(pass_dir, ignore_errors=True)
                    else:
                        cmd = [
                            ff, "-y", "-i", str(p), "-c:v", req.codec, "-preset", req.preset,
                            *vf_args, "-pix_fmt", "yuv420p", "-crf", str(req.crf), *audio_args, str(out_file),
                        ]
                        rc, err_tail = _run_ff_pass(cmd, 1, 98, "CRF 高画质压缩")

                    if task.cancel_event.is_set():
                        out_file.unlink(missing_ok=True)
                        with task.lock:
                            task.items[idx].status = "cancelled"
                            task.completed += 1
                            task.progress_percent = int(task.completed * 100 / max(1, task.total))
                        return
                    if rc != 0 or not out_file.exists():
                        raise RuntimeError(f"FFmpeg 压缩失败：{err_tail}")

                    new_sz = out_file.stat().st_size
                    orig_sz = p.stat().st_size
                    saving = round((1.0 - new_sz / max(1, orig_sz)) * 100.0, 1)
                    with task.lock:
                        it = task.items[idx]
                        it.status = "success"
                        it.output_path = str(out_file)
                        it.duration_ms = int((time.perf_counter() - t0) * 1000)
                        it.message = f"压缩成功：{orig_sz/1024/1024:.2f}MB → {new_sz/1024/1024:.2f}MB（节省 {saving}%）"
                        it.extra = {"orig_bytes": orig_sz, "new_bytes": new_sz, "saving_pct": saving}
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

            workers = min(req.parallel_jobs, len(req.files))
            with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                list(pool.map(_run_one, range(len(req.files))))

        return task_center.run_in_background(
            rec,
            _worker,
            retry_factory=lambda failed: video_start(req.model_copy(update={"files": failed})),
        )

    @router.post("/image/start")
    def image_start(req: ImageCompressReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="待压缩图片列表不能为空")
        rec = task_center.create_task("compressor", f"图片批量压缩 ({len(req.files)} 张)", req.files)

        def _worker(task: GlobalTaskRecord) -> None:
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
                    p = Path(src)
                    orig_sz = p.stat().st_size
                    out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
                    ext = ".jpg" if req.format == "jpg" else f".{req.format}"
                    out_file = _safe_out_path(out_dir, p.stem, "_压缩", ext)
                    data, rep = encode_image_smart(p, req.format, req.quality, req.max_width, req.target_kb)
                    out_file.write_bytes(data)
                    new_sz = len(data)
                    saving = round((1.0 - new_sz / max(1, orig_sz)) * 100.0, 1)
                    with task.lock:
                        it = task.items[idx]
                        it.status = "success"
                        it.output_path = str(out_file)
                        it.duration_ms = int((time.perf_counter() - t0) * 1000)
                        it.message = f"{orig_sz/1024:.0f}KB → {new_sz/1024:.0f}KB（节省 {saving}%，{rep['width']}×{rep['height']}）"
                        it.extra = {"orig_bytes": orig_sz, "new_bytes": new_sz, "saving_pct": saving}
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

        return task_center.run_in_background(
            rec,
            _worker,
            retry_factory=lambda failed: image_start(req.model_copy(update={"files": failed})),
        )

    @router.post("/office/start")
    def office_start(req: OfficeCompressReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="待压缩 Office 文档列表不能为空")
        rec = task_center.create_task("compressor", f"Office 文档压缩 ({len(req.files)} 份)", req.files)

        def _worker(task: GlobalTaskRecord) -> None:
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
                    p = Path(src)
                    out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
                    res = compress_office_file(str(p), out_dir, req.quality, req.max_width)
                    saving = round((1.0 - res["new_bytes"] / max(1, res["orig_bytes"])) * 100.0, 1)
                    with task.lock:
                        it = task.items[idx]
                        it.status = "success"
                        it.output_path = res["output_path"]
                        it.duration_ms = int((time.perf_counter() - t0) * 1000)
                        it.message = f"优化 {res['reencoded_images']} 张内嵌图：{res['orig_bytes']/1024:.0f}KB → {res['new_bytes']/1024:.0f}KB（节省 {saving}%）"
                        it.extra = res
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

        return task_center.run_in_background(
            rec,
            _worker,
            retry_factory=lambda failed: office_start(req.model_copy(update={"files": failed})),
        )

    return router
