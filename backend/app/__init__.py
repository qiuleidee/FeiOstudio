# FeiOStudio 后端核心包
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

APP_VERSION = "1.0.10"
APP_NAME = "FeiOStudio"
UPDATE_SERVER_URL = "http://103.45.143.208:19080"


def _load_local_author() -> str:
    """从环境变量或本地私有 branding.local.json 读取作者署名（不入库）。"""
    env_author = os.environ.get("FEIO_APP_AUTHOR", "").strip()
    if env_author:
        return env_author
    candidates: list[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        candidates.extend([exe_dir / "branding.local.json", exe_dir.parent / "branding.local.json"])
    else:
        candidates.append(Path(__file__).resolve().parents[2] / "branding.local.json")
    for p in candidates:
        try:
            if p.is_file():
                data = json.loads(p.read_text(encoding="utf-8"))
                val = str(data.get("author", "")).strip()
                if val:
                    return val
        except Exception:
            pass
    return ""


APP_AUTHOR = _load_local_author()
