"""深度升级全量回归测试：覆盖压缩（PDF 体检/视频 BPP 预估/图片目标 KB/Office 内嵌图）与水印（字体/多图层/PDF 页码范围）。"""
from __future__ import annotations

import io
import time
import zipfile
from pathlib import Path

import fitz
from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app


def _wait_task(client: TestClient, task_id: str, timeout: float = 15.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        res = client.get(f"/api/tasks/{task_id}")
        assert res.status_code == 200
        data = res.json()
        if data["status"] != "running":
            return data
        time.sleep(0.15)
    raise TimeoutError(f"任务超时：{task_id}")


def test_compressor_deep_features(tmp_path: Path):
    client = TestClient(create_app())

    # 1. PDF 深度体检
    pdf_path = tmp_path / "sample.pdf"
    doc = fitz.open()
    pg = doc.new_page()
    pg.insert_text((72, 72), "FeiOStudio PDF Compress Test")
    doc.save(str(pdf_path))
    doc.close()

    r = client.post(f"/api/compress/pdf/inspect?path={pdf_path}")
    assert r.status_code == 200
    meta = r.json()
    assert meta["page_count"] == 1
    assert "unique_image_count" in meta and "color_page_count" in meta

    # 2. 视频 BPP 预估与三种码率分配策略
    est_payload = {
        "items": [
            {"path": "a.mp4", "filename": "a.mp4", "size_bytes": 50_000_000, "duration_sec": 60, "width": 1920, "height": 1080, "fps": 30, "codec": "h264", "video_bitrate_kbps": 6000, "audio_bitrate_kbps": 128, "has_audio": True, "selected": True},
            {"path": "b.mp4", "filename": "b.mp4", "size_bytes": 20_000_000, "duration_sec": 30, "width": 1280, "height": 720, "fps": 30, "codec": "h264", "video_bitrate_kbps": 4000, "audio_bitrate_kbps": 128, "has_audio": True, "selected": True},
        ],
        "mode": "target_total_mb",
        "target_total_mb": 20.0,
        "alloc_strategy": "complexity",
        "codec": "libx264",
    }
    r_est = client.post("/api/compress/video/estimate", json=est_payload)
    assert r_est.status_code == 200
    est = r_est.json()
    assert est["count"] == 2
    assert est["est_bytes"] > 0
    assert "a.mp4" in est["per_item"] and "b.mp4" in est["per_item"]

    # 3. 图片目标体积 KB 自动二分压缩
    img_path = tmp_path / "big.png"
    Image.effect_noise((800, 600), 50).convert("RGB").save(img_path)
    r_img = client.post(
        "/api/compress/image/start",
        json={"files": [str(img_path)], "format": "jpg", "quality": 90, "max_width": 800, "target_kb": 40, "output_dir": str(tmp_path / "out")},
    )
    assert r_img.status_code == 200
    done_img = _wait_task(client, r_img.json()["task_id"])
    assert done_img["success_count"] == 1
    assert Path(done_img["output_files"][0]).stat().st_size <= 45 * 1024

    # 4. Office (.docx) 内嵌大图无损结构压缩
    docx_path = tmp_path / "demo.docx"
    raw_png = io.BytesIO()
    Image.effect_noise((1200, 900), 40).convert("RGB").save(raw_png, format="PNG")
    with zipfile.ZipFile(docx_path, "w") as zf:
        zf.writestr("[Content_Types].xml", "<Types></Types>")
        zf.writestr("word/media/image1.png", raw_png.getvalue())

    r_off = client.post(
        "/api/compress/office/start",
        json={"files": [str(docx_path)], "quality": 70, "max_width": 600, "output_dir": str(tmp_path / "out")},
    )
    assert r_off.status_code == 200
    done_off = _wait_task(client, r_off.json()["task_id"])
    assert done_off["success_count"] == 1
    out_docx = Path(done_off["output_files"][0])
    assert out_docx.is_file() and out_docx.stat().st_size < docx_path.stat().st_size


def test_watermark_deep_features(tmp_path: Path):
    client = TestClient(create_app())

    # 1. 系统字体枚举
    r_fonts = client.get("/api/watermark/fonts")
    assert r_fonts.status_code == 200
    assert len(r_fonts.json()["fonts"]) >= 1

    # 2. 多图层预览 + 原图对比 + PDF 自定义页码范围批量加水印
    pdf_path = tmp_path / "wm_doc.pdf"
    doc = fitz.open()
    for i in range(3):
        pg = doc.new_page()
        pg.insert_text((72, 72), f"Page {i + 1}")
    doc.save(str(pdf_path))
    doc.close()

    layers = [
        {"id": "l1", "name": "斜铺文字", "enabled": True, "kind": "text", "text": "机密 {date} {index:000}", "bold": True, "italic": True, "underline": True, "stroke_width": 1, "bg_enabled": True, "tile_mode": "brick"},
        {"id": "l2", "name": "单点角标", "enabled": True, "kind": "text", "text": "{filename}", "tile_mode": "single", "anchor": "br", "offset_x": -10, "offset_y": -10},
    ]
    r_prev = client.post("/api/watermark/preview", json={"path": str(pdf_path), "page": 0, "skip_watermark": False, "config": {"layers": layers}})
    assert r_prev.status_code == 200 and r_prev.headers["content-type"] == "image/png"

    r_orig = client.post("/api/watermark/preview", json={"path": str(pdf_path), "page": 0, "skip_watermark": True, "config": {"layers": layers}})
    assert r_orig.status_code == 200 and r_orig.content != r_prev.content

    r_batch = client.post(
        "/api/watermark/batch-start",
        json={
            "files": [str(pdf_path)],
            "config": {
                "layers": layers,
                "pdf_page_mode": "custom",
                "pdf_page_range": "1,3",
                "prefix": "已加密_",
                "suffix": "_WM",
                "save_in_source_dir": False,
                "output_dir": str(tmp_path / "wm_out"),
            },
        },
    )
    assert r_batch.status_code == 200
    done = _wait_task(client, r_batch.json()["task_id"])
    assert done["success_count"] == 1
    out_pdf = Path(done["output_files"][0])
    assert out_pdf.name.startswith("已加密_") and out_pdf.is_file()


def test_v11_bugfixes_regression(tmp_path: Path):
    """V1.1 针对性回归：白板双算法防全白、6000px 水印智能缩放一致性、中文路径视频容错探测。"""
    import cv2
    import numpy as np
    from app.modules.watermark.router import WatermarkLayer, build_watermark_overlay
    from app.modules.whiteboard.router import EnhanceSettings, enhance_board_image

    # 1. 白板双算法防全白校验（模拟带反光梯度 + 深灰细字纸张）
    h, w = 600, 800
    grad = np.linspace(185, 250, w, dtype=np.uint8)
    paper = np.tile(grad, (h, 1))
    img = cv2.cvtColor(paper, cv2.COLOR_GRAY2BGR)
    for y in range(80, 520, 45):
        cv2.putText(img, "FeiOStudio Scan Test 123456", (60, y), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (70, 70, 70), 2)

    out_wb = enhance_board_image(img, EnhanceSettings(algorithm_mode="whiteboard_color"))
    out_bw = enhance_board_image(img, EnhanceSettings(algorithm_mode="document_bw"))
    # 断言绝不全白：深色字迹像素占比 > 0.5%，且纸底均值 > 210
    assert float(np.mean(cv2.cvtColor(out_wb, cv2.COLOR_BGR2GRAY) < 180)) > 0.005
    assert float(np.mean(cv2.cvtColor(out_bw, cv2.COLOR_BGR2GRAY) < 180)) > 0.005
    assert float(np.mean(cv2.cvtColor(out_wb, cv2.COLOR_BGR2GRAY))) > 210.0

    # 2. 水印 6000x3000 与 1200x600 智能缩放占比一致性校验
    layer = WatermarkLayer(text="智能缩放校验", font_size=36, smart_scaling=True, tile_mode="brick", opacity=80)
    ov_small = build_watermark_overlay(1200, 600, [layer])
    ov_large = build_watermark_overlay(3600, 1800, [layer])
    ratio_small = float(np.mean(np.array(ov_small)[..., 3] > 20))
    ratio_large = float(np.mean(np.array(ov_large)[..., 3] > 20))
    assert ratio_small > 0.01
    assert abs(ratio_large - ratio_small) / ratio_small < 0.25

    # 3. 中文路径视频探测容错（绝不抛 500）
    client = TestClient(create_app())
    fake_cn_video = tmp_path / "测试中文视频_无损坏容错.mp4"
    fake_cn_video.write_bytes(b"not a real mp4")
    r_probe = client.post("/api/compress/video/probe", json=[str(fake_cn_video)])
    assert r_probe.status_code == 200
    items = r_probe.json()
    assert len(items) == 1 and items[0]["filename"] == fake_cn_video.name
    assert items[0]["probe_error"] != ""

