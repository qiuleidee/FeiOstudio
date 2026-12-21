"""FeiOStudio 独立便携引擎入口（供 PyInstaller --onedir 打包，启动 < 1 秒）"""
from __future__ import annotations

import multiprocessing
import os
import sys

if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")

# 时区兜底保护：若极端环境缺失 tzdata 时区键，避免 pyhanko 导入期崩溃
try:
    import zoneinfo as _zi
    from datetime import timezone as _dt_tz, timedelta as _dt_td

    _orig_zi_cls = _zi.ZoneInfo

    def _safe_zoneinfo(key: str):
        try:
            return _orig_zi_cls(key)
        except Exception:
            return _dt_tz(_dt_td(hours=1 if "Europe" in key else 8))

    _orig_zi_cls("Europe/Brussels")
except Exception:
    import zoneinfo as _zi  # noqa: F811
    _zi.ZoneInfo = _safe_zoneinfo  # type: ignore[misc]

import uvicorn
from app.main import app


def main() -> None:
    multiprocessing.freeze_support()
    port = int(os.environ.get("FEIO_PORT", "19800"))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
