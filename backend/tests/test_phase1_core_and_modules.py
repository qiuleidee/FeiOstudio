"""
FeiOStudio 第 1 期后端自动化测试：
覆盖公共底座（健康/FFmpeg/安全锁/备份）、白板扫描增强、骑缝签章、文件属性核查脱敏及三模块串联链路。
"""
import time
from pathlib import Path

import cv2
import fitz
import numpy as np
from docx import Document as DocxDocument
from fastapi.testclient import TestClient

from app.main import create_app


def _wait_task(client: TestClient, task_id: str, timeout: int = 80) -> dict:
    for _ in range(timeout):
        st = client.get(f"/api/tasks/{task_id}").json()
        if st["status"] != "running":
            return st
        time.sleep(0.1)
    raise TimeoutError(f"任务超时: {task_id}")


def test_phase1_full_chain_whiteboard_to_seal_to_metadata(tmp_path: Path):
    app = create_app(data_dir=tmp_path / "feio_data")
    client = TestClient(app)

    # 1. 健康检查 + FFmpeg + 安全锁 + 偏好设置
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["app"] == "FeiOStudio" and h["author"] == "By.邱磊"
    assert h["ffmpeg"]["available"] is True

    lk = client.post("/api/security/lock-config", json={"enabled": True, "new_password": "feio888", "auto_lock_minutes": 10}).json()
    assert lk["enabled"] is True
    assert client.post("/api/security/lock-verify", json={"password": "feio888"}).json()["ok"] is True
    assert client.post("/api/security/lock-config", json={"enabled": False, "current_password": "feio888"}).json()["enabled"] is False

    # 2. 模块 2：白板扫描增强（生成 2 张模拟白板照片 -> 橡皮擦预览 -> 批量合并为 2 页 PDF）
    wb_dir = tmp_path / "wb_in"
    wb_dir.mkdir()
    img_paths = []
    for i in range(2):
        canvas = np.full((600, 800, 3), 215, dtype=np.uint8)
        cv2.putText(canvas, f"FeiOStudio Board Page {i+1}", (60, 260), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (30, 30, 30), 3)
        p = wb_dir / f"board_{i+1}.jpg"
        cv2.imencode(".jpg", canvas)[1].tofile(str(p))
        img_paths.append(str(p))

    prev = client.post(
        "/api/whiteboard/preview",
        json={"path": img_paths[0], "strokes": [{"points": [[0.1, 0.1], [0.2, 0.1]], "radius_ratio": 0.02}]},
    )
    assert prev.status_code == 200 and prev.headers["content-type"] == "image/png"

    wb_task = client.post(
        "/api/whiteboard/batch-start",
        json={"files": img_paths, "output_mode": "merged_pdf", "save_in_source_dir": False, "output_dir": str(tmp_path / "wb_out"), "merged_pdf_name": "会议白板.pdf"},
    ).json()
    wb_done = _wait_task(client, wb_task["task_id"])
    assert wb_done["status"] == "completed" and wb_done["success_count"] == 2
    merged_pdf = wb_done["output_files"][0]
    assert Path(merged_pdf).exists()

    # 3. 模拟「一键发送到下一模块」：将白板合并 PDF 直接送入模块 1（骑缝与电子签章）
    gen_seal = client.post(
        "/api/seal/seals/generate",
        json={"style": "round", "top_text": "飞鸥科技有限公司", "center_text": "合同专用章", "save_to_library": True},
    ).json()
    seal_id = gen_seal["asset"]["id"]

    seal_task = client.post(
        "/api/seal/batch-start",
        json={
            "files": [{"path": merged_pdf}],
            "config": {
                "cross_page": {"enabled": True, "seal_id": seal_id, "mode": "normal", "edge": "right", "size_mm": 40},
                "stamp_layers": [{"id": "l1", "enabled": True, "seal_id": seal_id, "page_rule": "last", "x_ratio": 0.78, "y_ratio": 0.85, "size_mm": 40}],
                "output": {"merge_mode": "overlay", "save_in_source_dir": False, "output_dir": str(tmp_path / "seal_out"), "naming_template": "{name}_已盖章"},
            },
        },
    ).json()
    seal_done = _wait_task(client, seal_task["task_id"])
    assert seal_done["status"] == "completed" and seal_done["success_count"] == 1
    stamped_pdf = seal_done["output_files"][0]
    assert Path(stamped_pdf).exists()

    # 4. 模拟再次「一键发送到下一模块」：送入模块 3（文件属性核查、同源聚类与脱敏）
    d1 = tmp_path / "bid_1.docx"
    d2 = tmp_path / "bid_2.docx"
    for dp in (d1, d2):
        doc = DocxDocument()
        doc.core_properties.author = "张三"
        doc.core_properties.last_modified_by = "张三"
        doc.add_paragraph("测试正文")
        doc.save(str(dp))

    ins = client.post("/api/meta/inspect", json={"files": [str(d1), str(d2), stamped_pdf]}).json()
    assert len(ins["items"]) == 3
    assert any(c["feature_value"] == "张三" and c["count"] == 2 for c in ins["similarity_clusters"])

    clean_task = client.post(
        "/api/meta/clean-start",
        json={"files": [str(d1), stamped_pdf], "config": {"mode": "privacy_fast", "output_dir": str(tmp_path / "clean_out")}},
    ).json()
    clean_done = _wait_task(client, clean_task["task_id"])
    assert clean_done["status"] == "completed" and clean_done["success_count"] == 2

    # 校验脱敏后 docx 作者已被清空
    re_ins = client.post("/api/meta/inspect", json={"files": [clean_done["output_files"][0]]}).json()
    assert re_ins["items"][0]["layers"]["standard"].get("author", "") == ""

    # 导出核查报告 + .feibak 备份导出
    rep = client.post("/api/meta/export-report", json={"items": ins["items"], "format": "xlsx", "output_dir": str(tmp_path / "reports")}).json()
    assert Path(rep["report_path"]).exists()
    bak = client.get("/api/system/backup/export")
    assert bak.status_code == 200 and len(bak.content) > 200
