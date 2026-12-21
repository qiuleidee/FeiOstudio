"""
FeiOStudio 本地错误日志与一键诊断包
- 引擎运行日志：<数据目录>/logs/engine.log（单文件 2MB，滚动保留 5 份）
- 界面端错误：通过 /api/system/client-log 写入 <数据目录>/logs/client.log
- 诊断包：打包日志 + 运行环境信息 + 最近任务摘要，不包含印章、证书、密码等隐私数据
"""
from __future__ import annotations

import json
import logging
import platform
import sys
import zipfile
from datetime import datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Iterable, Optional

LOGGER_NAME = "feio"
CLIENT_LOGGER_NAME = "feio.client"
_FMT = "%(asctime)s [%(levelname)s] %(name)s: %(message)s"

# 诊断包中允许包含的偏好字段（白名单，避免泄露隐私）
_SAFE_PREF_KEYS = ("default_module", "theme", "update_server_url")


def get_logger(name: str = LOGGER_NAME) -> logging.Logger:
    return logging.getLogger(name)


def _attach_file_handler(logger: logging.Logger, path: Path) -> None:
    target = str(path.resolve())
    for h in list(logger.handlers):
        if isinstance(h, RotatingFileHandler):
            if getattr(h, "baseFilename", "") == target:
                return
            logger.removeHandler(h)
            try:
                h.close()
            except Exception:
                pass
    handler = RotatingFileHandler(target, maxBytes=2 * 1024 * 1024, backupCount=5, encoding="utf-8", delay=True)
    handler.setFormatter(logging.Formatter(_FMT))
    logger.addHandler(handler)


def setup_logging(logs_dir: Path) -> Path:
    """初始化日志（可重复调用，同一路径不会重复挂载）。返回日志目录。"""
    try:
        logs_dir.mkdir(parents=True, exist_ok=True)
        engine_logger = get_logger(LOGGER_NAME)
        engine_logger.setLevel(logging.INFO)
        _attach_file_handler(engine_logger, logs_dir / "engine.log")

        client_logger = get_logger(CLIENT_LOGGER_NAME)
        client_logger.setLevel(logging.INFO)
        client_logger.propagate = False
        _attach_file_handler(client_logger, logs_dir / "client.log")
    except Exception:
        # 日志初始化失败绝不影响主功能
        pass
    return logs_dir


def write_client_log(level: str, message: str, context: Optional[dict] = None) -> None:
    lvl = {"error": logging.ERROR, "warning": logging.WARNING, "warn": logging.WARNING}.get(
        (level or "").lower(), logging.INFO
    )
    text = (message or "").strip()[:4000]
    if context:
        try:
            text += " | " + json.dumps(context, ensure_ascii=False)[:2000]
        except Exception:
            pass
    get_logger(CLIENT_LOGGER_NAME).log(lvl, text)


def tail_lines(path: Path, max_lines: int = 200) -> list[str]:
    if not path.exists():
        return []
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            lines = f.readlines()
        return [ln.rstrip("\n") for ln in lines[-max_lines:]]
    except Exception:
        return []


def collect_env_info(app_name: str, app_version: str, data_dir: Path, ffmpeg_status: Any) -> dict:
    return {
        "app": app_name,
        "version": app_version,
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "os": platform.platform(),
        "machine": platform.machine(),
        "python": sys.version.split()[0],
        "frozen": bool(getattr(sys, "frozen", False)),
        "executable": sys.executable,
        "data_dir": str(data_dir),
        "ffmpeg": ffmpeg_status,
    }


def _default_export_dir(fallback: Path) -> Path:
    desktop = Path.home() / "Desktop"
    return desktop if desktop.is_dir() else fallback


def build_diagnostic_zip(
    *,
    target_dir: Optional[Path],
    fallback_dir: Path,
    logs_dir: Path,
    extra_log_files: Iterable[Path],
    env_info: dict,
    preferences: dict,
    tasks: list[dict],
) -> Path:
    out_dir = target_dir or _default_export_dir(fallback_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    out = out_dir / f"FeiOStudio_诊断包_{stamp}.zip"

    safe_prefs = {k: preferences.get(k) for k in _SAFE_PREF_KEYS if k in preferences}
    task_summary = [
        {
            k: t.get(k)
            for k in ("task_id", "module", "title", "status", "total", "success_count", "failed_count", "created_at", "finished_at")
        }
        | {"failed_messages": [i.get("message", "")[:500] for i in t.get("items", []) if i.get("status") == "failed"][:10]}
        for t in tasks
    ]

    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("环境信息.json", json.dumps(env_info | {"preferences": safe_prefs}, ensure_ascii=False, indent=2))
        zf.writestr("最近任务.json", json.dumps(task_summary, ensure_ascii=False, indent=2))
        if logs_dir.exists():
            for f in sorted(logs_dir.glob("*.log*")):
                if f.is_file():
                    zf.write(f, arcname=f"logs/{f.name}")
        for f in extra_log_files:
            try:
                if f.is_file():
                    zf.write(f, arcname=f"logs/{f.name}")
            except Exception:
                pass
    get_logger().info("已导出诊断包：%s", out)
    return out
