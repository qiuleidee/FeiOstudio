"""
FeiOStudio（飞鸥办公助手）统一本地核心引擎入口
仅监听 127.0.0.1:19800，纯本地离线处理文档，仅在用户检测更新时连接专属更新服务器。
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from app import APP_AUTHOR, APP_NAME, APP_VERSION, UPDATE_SERVER_URL
from app.core.diagnostics import (
    build_diagnostic_zip,
    collect_env_info,
    get_logger,
    setup_logging,
    tail_lines,
    write_client_log,
)
from app.core.ffmpeg_mgr import ffmpeg_mgr
from app.core.storage import AppStorage
from app.core.task_center import GlobalTaskCenter
from app.core.updater import check_for_updates, download_and_verify_update, launch_portable_update, update_mgr
from app.modules.metadata.router import register_metadata_routes
from app.modules.seal.router import register_seal_routes
from app.modules.whiteboard.router import register_whiteboard_routes


class AppLockVerifyReq(BaseModel):
    password: str


class AppLockConfigReq(BaseModel):
    enabled: bool
    new_password: str = ""
    current_password: str = ""
    auto_lock_minutes: int = 0


class SavePresetReq(BaseModel):
    id: Optional[str] = None
    module: str = "seal"
    name: str
    description: str = ""
    config: dict


class OpenFolderReq(BaseModel):
    path: str


class UpdateDownloadReq(BaseModel):
    url: str
    sha256: str = ""


class ClientLogReq(BaseModel):
    level: str = "error"
    message: str
    context: Optional[dict] = None


class PrefsPatchReq(BaseModel):
    default_module: Optional[str] = None
    theme: Optional[str] = None
    update_server_url: Optional[str] = None


def create_app(data_dir: Optional[str | Path] = None) -> FastAPI:
    app = FastAPI(title=f"{APP_NAME} 本地核心引擎" + (f" ({APP_AUTHOR})" if APP_AUTHOR else ""), version=APP_VERSION)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(Exception)
    async def _global_exception_handler(request: Request, exc: Exception):
        try:
            get_logger().error("接口异常 %s %s", request.method, request.url.path, exc_info=exc)
        except Exception:
            pass
        return JSONResponse(
            status_code=500,
            content={"detail": f"引擎处理异常：{exc}"},
            headers={"Access-Control-Allow-Origin": "*"},
        )

    storage = AppStorage(base_dir=data_dir)
    logs_dir = setup_logging(storage.base_dir / "logs")
    get_logger().info("引擎启动：%s v%s，数据目录 %s", APP_NAME, APP_VERSION, storage.base_dir)
    task_center = GlobalTaskCenter(storage=storage)

    @app.get("/api/health")
    def health():
        running = [t for t in task_center.list_tasks(limit=10) if t.get("status") in ("running", "paused")]
        active_pct = int(sum(int(t.get("progress_percent", 0)) for t in running) / len(running)) if running else 0
        return {
            "status": "ok",
            "app": APP_NAME,
            "version": APP_VERSION,
            "author": APP_AUTHOR,
            "data_dir": str(storage.base_dir),
            "ffmpeg": ffmpeg_mgr.status(),
            "active_tasks": len(running),
            "active_progress": active_pct,
        }

    # ---------- 全局任务中心 (S02) ----------
    @app.get("/api/tasks")
    def list_tasks(limit: int = Query(30, ge=1, le=50), module: Optional[str] = Query(None)):
        return {"active_count": task_center.active_count(), "tasks": task_center.list_tasks(limit=limit, module=module)}

    @app.get("/api/tasks/{task_id}")
    def get_task(task_id: str):
        st = task_center.get_task(task_id)
        if not st:
            raise HTTPException(status_code=404, detail="未找到指定任务")
        return st

    @app.post("/api/tasks/{task_id}/cancel")
    def cancel_task(task_id: str):
        st = task_center.cancel_task(task_id)
        if not st:
            raise HTTPException(status_code=404, detail="未找到指定任务")
        return st

    @app.post("/api/tasks/{task_id}/pause")
    def pause_task(task_id: str):
        st = task_center.pause_task(task_id)
        if not st:
            raise HTTPException(status_code=404, detail="未找到指定任务")
        return st

    @app.post("/api/tasks/{task_id}/resume")
    def resume_task(task_id: str):
        st = task_center.resume_task(task_id)
        if not st:
            raise HTTPException(status_code=404, detail="未找到指定任务")
        return st

    @app.post("/api/tasks/{task_id}/retry-failed")
    def retry_failed_task(task_id: str):
        try:
            st = task_center.retry_failed(task_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if not st:
            raise HTTPException(status_code=404, detail="未找到指定任务")
        return st

    # ---------- 安全锁、偏好设置、缓存清理与 .feibak 备份 (S03) ----------
    @app.get("/api/security/lock-status")
    def lock_status():
        return storage.get_app_lock_status()

    @app.post("/api/security/lock-verify")
    def lock_verify(req: AppLockVerifyReq):
        ok, msg = storage.verify_app_lock_password(req.password)
        return {"ok": ok, "message": msg}

    @app.post("/api/security/lock-config")
    def lock_config(req: AppLockConfigReq):
        try:
            return storage.set_app_lock(req.enabled, req.new_password, req.current_password, req.auto_lock_minutes)
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail=str(exc))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.get("/api/system/stats")
    def system_stats():
        return {**storage.get_storage_stats(), "preferences": storage.get_preferences(), "ffmpeg": ffmpeg_mgr.status()}

    @app.post("/api/system/preferences")
    def save_prefs(req: PrefsPatchReq):
        patch = {k: v for k, v in req.model_dump().items() if v is not None}
        return storage.save_preferences(patch)

    @app.post("/api/system/clear-cache")
    def clear_cache():
        freed = storage.clear_cache()
        return {"ok": True, "freed_bytes": freed}

    @app.get("/api/system/backup/export")
    def export_backup():
        target = storage.updates_dir / f"FeiOStudio_Backup_{APP_VERSION}.feibak"
        storage.export_backup_zip(target)
        return FileResponse(str(target), filename=target.name, media_type="application/zip")

    @app.post("/api/system/backup/import")
    async def import_backup(file: UploadFile = File(...)):
        try:
            data = await file.read()
            return storage.import_backup_zip(data)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"导入备份失败：{exc}")

    @app.post("/api/system/open-folder")
    def open_folder(req: OpenFolderReq):
        target = req.path
        if os.path.isfile(target):
            target = os.path.dirname(target)
        if not os.path.isdir(target):
            raise HTTPException(status_code=400, detail=f"目录不存在：{target}")
        if sys.platform == "win32":
            os.startfile(target)  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["xdg-open", target])
        return {"ok": True}

    # ---------- 错误日志与一键诊断包 ----------
    @app.post("/api/system/client-log")
    def client_log(req: ClientLogReq):
        write_client_log(req.level, req.message, req.context)
        return {"ok": True}

    @app.get("/api/system/error-logs")
    def error_logs(lines: int = Query(200, ge=1, le=2000)):
        return {
            "logs_dir": str(logs_dir),
            "engine": tail_lines(logs_dir / "engine.log", lines),
            "client": tail_lines(logs_dir / "client.log", lines),
        }

    @app.post("/api/system/diagnostics/export")
    def export_diagnostics(open_folder: bool = Query(True)):
        out = build_diagnostic_zip(
            target_dir=None,
            fallback_dir=storage.updates_dir,
            logs_dir=logs_dir,
            extra_log_files=[storage.updates_dir / "silent_update.log"],
            env_info=collect_env_info(APP_NAME, APP_VERSION, storage.base_dir, ffmpeg_mgr.status()),
            preferences=storage.get_preferences(),
            tasks=task_center.list_tasks(limit=20),
        )
        if open_folder and sys.platform == "win32":
            try:
                subprocess.Popen(["explorer", f"/select,{out}"])
            except Exception:
                pass
        return {"ok": True, "path": str(out), "size_bytes": out.stat().st_size}

    # ---------- 通用预设与审计日志 ----------
    @app.get("/api/presets")
    def list_presets(module: Optional[str] = Query(None)):
        return storage.list_presets(module=module)

    @app.post("/api/presets")
    def save_preset(req: SavePresetReq):
        return storage.save_preset(req.name, req.description, req.config, module=req.module, preset_id=req.id)

    @app.delete("/api/presets/{preset_id}")
    def delete_preset(preset_id: str):
        if not storage.delete_preset(preset_id):
            raise HTTPException(status_code=404, detail="预设不存在")
        return {"ok": True}

    @app.get("/api/logs")
    def list_logs(limit: int = Query(80, ge=1, le=300)):
        return storage.list_audit_logs(limit=limit)

    @app.delete("/api/logs")
    def clear_logs():
        storage.clear_audit_logs()
        return {"ok": True}

    # ---------- 在线无缝更新接口 ----------
    @app.get("/api/update/check")
    def update_check(server_url: Optional[str] = Query(None)):
        effective_url = (server_url or "").strip() or storage.get_preferences().get("update_server_url") or UPDATE_SERVER_URL
        res = check_for_updates(server_url=effective_url, current_version=APP_VERSION)
        res["server_url"] = effective_url
        res["default_server_url"] = UPDATE_SERVER_URL
        return res

    @app.post("/api/update/download")
    def update_download(req: UpdateDownloadReq):
        try:
            saved = download_and_verify_update(req.url, req.sha256, storage.updates_dir)
            return {"ok": True, "saved_path": str(saved)}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/update/apply")
    def update_apply(req: UpdateDownloadReq):
        try:
            saved = download_and_verify_update(req.url, req.sha256, storage.updates_dir)
            return launch_portable_update(saved)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/update/start")
    def update_start(req: UpdateDownloadReq):
        return update_mgr.start(req.url, req.sha256, storage.updates_dir)

    @app.get("/api/update/status")
    def update_status():
        return update_mgr.status()

    # ---------- 挂载业务模块路由 ----------
    app.include_router(register_seal_routes(storage, task_center))
    app.include_router(register_whiteboard_routes(task_center))
    app.include_router(register_metadata_routes(task_center))

    # 按期动态挂载后续模块（2/3/4 期无缝扩展）
    try:
        from app.modules.invoice.router import register_invoice_routes
        app.include_router(register_invoice_routes(storage, task_center))
    except ImportError:
        pass

    try:
        from app.modules.compressor.router import register_compressor_routes
        app.include_router(register_compressor_routes(storage, task_center))
    except ImportError:
        pass

    try:
        from app.modules.watermark.router import register_watermark_routes
        app.include_router(register_watermark_routes(storage, task_center))
    except ImportError:
        pass

    # v1.1.0 新增业务路由：文档工具 / 财税速算 / 图像工具 / 文件工具
    try:
        from app.modules.doctools.router import register_doctools_routes
        app.include_router(register_doctools_routes(task_center))
    except ImportError:
        pass

    try:
        from app.modules.finance.router import register_finance_routes
        app.include_router(register_finance_routes())
    except ImportError:
        pass

    try:
        from app.modules.imagetools.router import register_imagetools_routes
        app.include_router(register_imagetools_routes())
    except ImportError:
        pass

    try:
        from app.modules.filetools.router import register_filetools_routes
        app.include_router(register_filetools_routes())
    except ImportError:
        pass

    return app


app = create_app()
