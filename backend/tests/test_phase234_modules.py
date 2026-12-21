"""
FeiOStudio 第 2/3/4 期后端自动化测试：
覆盖电子发票 A4 拼版打印（含 ZIP 解包）、PDF 极限压缩与图片压缩、多图层砖墙交错批量水印。
"""
import time
import zipfile
from pathlib import Path

import fitz
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.main import create_app


def _wait_task(client: TestClient, task_id: str, timeout: int = 80) -> dict:
    for _ in range(timeout):
        st = client.get(f"/api/tasks/{task_id}").json()
        if st["status"] != "running":
            return st
        time.sleep(0.1)
    raise TimeoutError(f"任务超时: {task_id}")


def _make_pdf(path: Path, pages: int = 2) -> None:
    doc = fitz.open()
    for i in range(pages):
        pg = doc.new_page(width=595, height=842)
        pg.insert_text((60, 80), f"FeiOStudio Sample Document Page {i + 1}", fontsize=16)
        # 插入一块模拟大彩色区域以测试压缩体积缩减
        img = Image.new("RGB", (600, 400), (240, 240, 240))
        d = ImageDraw.Draw(img)
        d.ellipse([200, 100, 400, 300], outline=(220, 30, 30), width=12)
        import io
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        pg.insert_image(fitz.Rect(80, 140, 500, 420), stream=buf.getvalue())
    doc.save(str(path))
    doc.close()


def test_phase2_invoice_zip_and_a4_imposition(tmp_path: Path):
    app = create_app(data_dir=tmp_path / "feio_p2")
    client = TestClient(app)

    inv1 = tmp_path / "inv_1.pdf"
    inv2 = tmp_path / "inv_2.jpg"
    _make_pdf(inv1, pages=1)
    Image.new("RGB", (800, 500), (255, 255, 255)).save(inv2, format="JPEG")

    zpath = tmp_path / "invoices.zip"
    with zipfile.ZipFile(zpath, "w") as zf:
        zf.write(inv1, arcname="inv_1.pdf")
        zf.write(inv2, arcname="inv_2.jpg")

    ext = client.post("/api/invoice/extract-zip", json={"zip_path": str(zpath)}).json()
    assert ext["count"] == 2

    # 3 张发票按每页 2 张拼版 -> 应输出 2 页标准 A4 PDF
    items = [{"path": ext["files"][0]}, {"path": ext["files"][1]}, {"path": ext["files"][0], "dx_mm": 2.0, "scale": 0.95}]
    task = client.post(
        "/api/invoice/compose-start",
        json={"items": items, "layout": {"per_page": 2, "orientation": "portrait", "show_cut_lines": True, "output_dir": str(tmp_path / "inv_out")}},
    ).json()
    done = _wait_task(client, task["task_id"])
    assert done["status"] == "completed" and done["success_count"] == 1
    out_pdf = Path(done["output_files"][0])
    assert out_pdf.exists()
    d = fitz.open(str(out_pdf))
    assert len(d) == 2
    d.close()


def test_phase3_pdf_and_image_compressor(tmp_path: Path):
    app = create_app(data_dir=tmp_path / "feio_p3")
    client = TestClient(app)

    pdf_p = tmp_path / "heavy.pdf"
    _make_pdf(pdf_p, pages=3)

    ins = client.post("/api/compress/pdf/inspect", params={"path": str(pdf_p)}).json()
    assert ins["page_count"] == 3 and ins["size_bytes"] > 0

    task = client.post(
        "/api/compress/pdf/start",
        json={"path": str(pdf_p), "mode": "target_size", "target_mb": 0.2, "whiten_strength": 35, "output_dir": str(tmp_path / "comp_out")},
    ).json()
    done = _wait_task(client, task["task_id"])
    assert done["status"] == "completed" and done["success_count"] == 1
    assert done["items"][0]["extra"]["psnr_score"] >= 50.0
    assert Path(done["output_files"][0]).exists()

    # 图片转 WebP 压缩
    big_img = tmp_path / "photo.png"
    Image.new("RGB", (1600, 1200), (180, 200, 220)).save(big_img, format="PNG")
    itask = client.post(
        "/api/compress/image/start",
        json={"files": [str(big_img)], "format": "webp", "quality": 75, "max_width": 800, "output_dir": str(tmp_path / "img_comp")},
    ).json()
    idone = _wait_task(client, itask["task_id"])
    assert idone["status"] == "completed" and Path(idone["output_files"][0]).suffix == ".webp"


def test_phase4_watermark_preview_and_batch(tmp_path: Path):
    app = create_app(data_dir=tmp_path / "feio_p4")
    client = TestClient(app)

    src_img = tmp_path / "pic.jpg"
    src_pdf = tmp_path / "doc.pdf"
    Image.new("RGB", (900, 600), (245, 245, 245)).save(src_img, format="JPEG")
    _make_pdf(src_pdf, pages=2)

    cfg = {
        "layers": [
            {
                "id": "w1",
                "enabled": True,
                "kind": "text",
                "text": "FeiOStudio 版权保护 {date} #{index:000}",
                "font_size": 28,
                "color": "#2563EB",
                "stroke_width": 1,
                "stroke_color": "#FFFFFF",
                "bg_enabled": True,
                "tile_mode": "brick",
                "rotation": -30,
                "opacity": 45,
            }
        ],
        "save_in_source_dir": False,
        "output_dir": str(tmp_path / "wm_out"),
    }

    prev = client.post("/api/watermark/preview", json={"path": str(src_img), "config": cfg})
    assert prev.status_code == 200 and prev.headers["content-type"] == "image/png"

    task = client.post("/api/watermark/batch-start", json={"files": [str(src_img), str(src_pdf)], "config": cfg}).json()
    done = _wait_task(client, task["task_id"])
    assert done["status"] == "completed" and done["success_count"] == 2
    assert all(Path(p).exists() for p in done["output_files"])
