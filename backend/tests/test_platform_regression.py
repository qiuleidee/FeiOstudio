"""
FeiOStudio 平台级回归测试（v1.1.0 第一阶段）：
覆盖系统设置、预设、安全锁、备份、更新检查容错、错误日志与诊断包、
视频压缩（真 FFmpeg）、Office 压缩、各模块基础接口冒烟，防止「修好一个坏一个」。
"""
import io
import time
import zipfile
from pathlib import Path

import fitz
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import APP_VERSION
from app.core.ffmpeg_mgr import ffmpeg_mgr
from app.main import create_app


def _wait_task(client: TestClient, task_id: str, timeout: float = 120.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        st = client.get(f"/api/tasks/{task_id}").json()
        if st["status"] != "running":
            return st
        time.sleep(0.2)
    raise TimeoutError(f"任务超时: {task_id}")


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    return TestClient(create_app(data_dir=tmp_path / "feio_data"))


def test_health_and_system_basics(client: TestClient):
    h = client.get("/api/health").json()
    assert h["status"] == "ok" and h["version"] == APP_VERSION

    stats = client.get("/api/system/stats").json()
    assert "data_dir" in stats and "preferences" in stats

    saved = client.post("/api/system/preferences", json={"theme": "dark", "default_module": "watermark"}).json()
    assert saved["theme"] == "dark" and saved["default_module"] == "watermark"

    assert client.post("/api/system/clear-cache").json()["ok"] is True
    assert client.get("/api/tasks").status_code == 200
    assert client.get("/api/tasks/not-exist").status_code == 404


def test_presets_crud_and_lock(client: TestClient):
    p = client.post("/api/presets", json={"module": "watermark", "name": "回归预设", "config": {"a": 1}}).json()
    pid = p.get("id") or p.get("preset", {}).get("id")
    lst = client.get("/api/presets", params={"module": "watermark"}).json()
    assert any(x.get("name") == "回归预设" for x in (lst if isinstance(lst, list) else lst.get("presets", [])))
    if pid:
        assert client.delete(f"/api/presets/{pid}").status_code == 200

    r = client.post("/api/security/lock-config", json={"enabled": True, "new_password": "abc123"})
    assert r.status_code == 200
    assert client.post("/api/security/lock-verify", json={"password": "wrong"}).json()["ok"] is False
    assert client.post("/api/security/lock-verify", json={"password": "abc123"}).json()["ok"] is True
    r = client.post("/api/security/lock-config", json={"enabled": False, "current_password": "abc123"})
    assert r.status_code == 200


def test_backup_roundtrip(client: TestClient):
    client.post("/api/presets", json={"module": "seal", "name": "备份测试", "config": {}})
    r = client.get("/api/system/backup/export")
    assert r.status_code == 200 and len(r.content) > 0
    up = client.post("/api/system/backup/import", files={"file": ("b.feibak", r.content, "application/zip")})
    assert up.status_code == 200


def test_update_check_unreachable_is_graceful(client: TestClient):
    res = client.get("/api/update/check", params={"server_url": "http://127.0.0.1:9"}).json()
    assert res["has_update"] is False
    assert res["server_url"] == "http://127.0.0.1:9"


def test_error_logs_and_diagnostics(client: TestClient, tmp_path: Path):
    assert client.post("/api/system/client-log", json={"level": "error", "message": "回归测试界面错误"}).json()["ok"]
    logs = client.get("/api/system/error-logs").json()
    assert any("回归测试界面错误" in ln for ln in logs["client"])
    assert any("引擎启动" in ln for ln in logs["engine"])

    # 设置安全锁，确认诊断包不包含密码文件
    client.post("/api/security/lock-config", json={"enabled": True, "new_password": "secret99"})
    out = client.post("/api/system/diagnostics/export", params={"open_folder": False}).json()
    zp = Path(out["path"])
    try:
        assert zp.exists() and out["size_bytes"] > 0
        with zipfile.ZipFile(zp) as zf:
            names = zf.namelist()
            assert "环境信息.json" in names and "最近任务.json" in names
            assert any(n.startswith("logs/") for n in names)
            assert not any("security" in n or "seal" in n.lower() for n in names)
            assert b"secret99" not in b"".join(zf.read(n) for n in names)
    finally:
        zp.unlink(missing_ok=True)


def test_module_list_endpoints_smoke(client: TestClient, tmp_path: Path):
    folder = tmp_path / "scan"
    folder.mkdir()
    Image.new("RGB", (300, 200), (250, 250, 250)).save(folder / "a.jpg")
    doc = fitz.open()
    doc.new_page().insert_text((60, 80), "smoke")
    doc.save(str(folder / "b.pdf"))
    doc.close()

    assert client.get("/api/watermark/fonts").status_code == 200
    assert client.get("/api/whiteboard/presets").status_code == 200
    assert client.get("/api/seal/seals").status_code == 200
    for prefix in ("seal", "whiteboard", "meta", "invoice", "compress", "watermark"):
        r = client.post(f"/api/{prefix}/scan-dir", json={"path": str(folder), "recursive": True})
        assert r.status_code in (200, 422), f"{prefix} scan-dir 异常：{r.status_code} {r.text[:200]}"
        assert r.status_code != 500


def test_office_compress(client: TestClient, tmp_path: Path):
    docx = pytest.importorskip("docx")
    img_path = tmp_path / "big.png"
    Image.effect_noise((2400, 1600), 60).convert("RGB").save(img_path)
    d = docx.Document()
    d.add_paragraph("FeiOStudio Office 压缩回归测试")
    d.add_picture(str(img_path))
    src = tmp_path / "sample.docx"
    d.save(str(src))

    task = client.post("/api/compress/office/start", json={"files": [str(src)], "output_dir": str(tmp_path / "out")}).json()
    done = _wait_task(client, task["task_id"])
    assert done["status"] == "completed" and done["success_count"] == 1
    out = Path(done["output_files"][0])
    assert out.exists() and zipfile.is_zipfile(out)


@pytest.mark.skipif(not ffmpeg_mgr.get_ffmpeg_path(), reason="本机未放置 bin/ffmpeg.exe")
def test_video_probe_and_compress(client: TestClient, tmp_path: Path):
    import subprocess

    # 注意：企业透明加密环境会对 ffmpeg.exe 直接写出的文件加密，
    # 因此让 ffmpeg 输出到管道、由 Python 落盘，确保测试素材为明文。
    src = tmp_path / "测试视频.mkv"
    gen = subprocess.run(
        [ffmpeg_mgr.get_ffmpeg_path(), "-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25",
         "-f", "lavfi", "-i", "sine=frequency=440", "-t", "3", "-c:v", "libx264", "-b:v", "3000k", "-c:a", "aac",
         "-shortest", "-f", "matroska", "pipe:1"],
        check=True,
        capture_output=True,
    )
    src.write_bytes(gen.stdout)
    probe = client.post("/api/compress/video/probe", json=[str(src)]).json()
    assert probe[0]["duration_sec"] > 2 and probe[0]["width"] == 640

    task = client.post(
        "/api/compress/video/start",
        json={"files": [str(src)], "mode": "crf", "crf": 30, "preset": "veryfast", "output_dir": str(tmp_path / "vout")},
    ).json()
    done = _wait_task(client, task["task_id"], timeout=180)
    assert done["status"] == "completed" and done["success_count"] == 1, done
    out = Path(done["output_files"][0])
    assert out.exists() and out.stat().st_size > 0


def test_batch_pause_resume_and_retry_failed(client: TestClient, tmp_path: Path):
    """验证 B5：批量任务支持暂停/继续，且部分失败后可单独重试失败项。"""
    good_img = tmp_path / "good.png"
    bad_img = tmp_path / "missing_will_create_later.png"
    Image.new("RGB", (400, 300), (230, 235, 240)).save(good_img)

    # 1. 故意包含 1 个正常文件 + 1 个不存在的坏文件，验证部分失败与 can_retry
    task = client.post(
        "/api/compress/image/start",
        json={"files": [str(good_img), str(bad_img)], "format": "jpg", "quality": 80, "output_dir": str(tmp_path / "out1")},
    ).json()
    done = _wait_task(client, task["task_id"])
    assert done["status"] == "completed"
    assert done["success_count"] == 1 and done["failed_count"] == 1
    assert done["can_retry"] is True

    # 2. 补齐原缺失文件后，调用 retry-failed 应仅重跑 1 个失败项并成功
    Image.new("RGB", (400, 300), (200, 210, 220)).save(bad_img)
    retried = client.post(f"/api/tasks/{task['task_id']}/retry-failed").json()
    assert retried["total"] == 1
    done2 = _wait_task(client, retried["task_id"])
    assert done2["status"] == "completed" and done2["success_count"] == 1 and done2["failed_count"] == 0

    # 3. 批量暂停/继续接口健壮性验证
    imgs = []
    for i in range(6):
        p = tmp_path / f"batch_{i}.png"
        Image.new("RGB", (800, 600), (180 + i * 5, 200, 220)).save(p)
        imgs.append(str(p))
    bt = client.post(
        "/api/compress/image/start",
        json={"files": imgs, "format": "webp", "quality": 80, "output_dir": str(tmp_path / "out2")},
    ).json()
    p_res = client.post(f"/api/tasks/{bt['task_id']}/pause")
    assert p_res.status_code == 200
    r_res = client.post(f"/api/tasks/{bt['task_id']}/resume")
    assert r_res.status_code == 200
    done3 = _wait_task(client, bt["task_id"])
    assert done3["status"] == "completed" and done3["success_count"] == 6
