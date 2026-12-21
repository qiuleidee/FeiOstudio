"""
共享 FFmpeg / FFprobe 管理与进程树安全回收器
全能压缩与批量水印共用同一份 bin/ffmpeg.exe，避免重复打包 100MB+ 二进制。
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from typing import Optional


class FFmpegManager:
    def __init__(self) -> None:
        self._procs: set[subprocess.Popen] = set()
        self._lock = threading.Lock()

    def _search_candidates(self, exe_name: str) -> Optional[str]:
        candidates: list[Path] = []
        if getattr(sys, "frozen", False):
            exe_dir = Path(sys.executable).resolve().parent
            candidates.extend([exe_dir / "bin" / exe_name, exe_dir.parent / "bin" / exe_name, exe_dir / exe_name])
        else:
            repo_root = Path(__file__).resolve().parents[3]
            candidates.extend([repo_root / "bin" / exe_name, repo_root / exe_name])

        for c in candidates:
            if c.is_file():
                return str(c)
        found = shutil.which(exe_name)
        return found

    def get_ffmpeg_path(self) -> Optional[str]:
        return self._search_candidates("ffmpeg.exe" if sys.platform == "win32" else "ffmpeg")

    def get_ffprobe_path(self) -> Optional[str]:
        return self._search_candidates("ffprobe.exe" if sys.platform == "win32" else "ffprobe")

    def status(self) -> dict:
        ff = self.get_ffmpeg_path()
        fp = self.get_ffprobe_path()
        return {
            "available": bool(ff),
            "ffmpeg_path": ff or "",
            "ffprobe_path": fp or "",
        }

    def spawn(self, args: list[str], **kwargs) -> subprocess.Popen:
        creationflags = 0x08000000 if sys.platform == "win32" else 0
        proc = subprocess.Popen(args, creationflags=creationflags, **kwargs)
        with self._lock:
            self._procs.add(proc)
        return proc

    def untrack(self, proc: subprocess.Popen) -> None:
        with self._lock:
            self._procs.discard(proc)

    def kill_all(self) -> None:
        with self._lock:
            active = list(self._procs)
            self._procs.clear()
        for p in active:
            try:
                p.terminate()
                p.wait(timeout=2)
            except Exception:
                try:
                    p.kill()
                except Exception:
                    pass


ffmpeg_mgr = FFmpegManager()
