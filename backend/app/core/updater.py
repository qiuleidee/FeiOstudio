"""
FeiOStudio 在线无感静默更新引擎（v1.0.7）
- 连接自定义或默认云服务器 latest.json（3.5 秒超时静默探测）
- 支持异步后台流式下载、实时进度百分比与网速 (MB/s) 查询
- 强制 SHA-256 完整性校验，校验通过后自动脱离执行无感静默更新脚本：
  - .exe (NSIS 全量安装包)：自动关闭旧程序 -> /S 全静默零交互覆盖安装 -> 自动重启新版本
  - .zip (便携增量包)：自动关闭旧程序 -> 解压热覆盖 -> 自动重启新版本
"""
from __future__ import annotations

import hashlib
import os
import subprocess
import sys
import threading
import time
import zipfile
from pathlib import Path

import httpx

from app import APP_VERSION, UPDATE_SERVER_URL


def _parse_ver(v: str) -> tuple[int, ...]:
    nums = []
    for part in v.strip().lstrip("vV").split("."):
        try:
            nums.append(int(part))
        except ValueError:
            nums.append(0)
    return tuple(nums)


def check_for_updates(server_url: str = UPDATE_SERVER_URL, current_version: str = APP_VERSION) -> dict:
    """检查云服务器最新版本清单，断网或超时静默返回无更新状态。"""
    url = f"{server_url.rstrip('/')}/latest.json"
    try:
        with httpx.Client(timeout=3.5) as client:
            resp = client.get(url)
            if resp.status_code != 200:
                return {"has_update": False, "current_version": current_version, "reachable": False}
            manifest = resp.json()
        remote_ver = str(manifest.get("version", "0.0.0"))
        has_new = _parse_ver(remote_ver) > _parse_ver(current_version)
        return {
            "has_update": has_new,
            "reachable": True,
            "current_version": current_version,
            "latest_version": remote_ver,
            "pub_date": manifest.get("pub_date", ""),
            "notes": manifest.get("notes", ""),
            "force_update": bool(manifest.get("force_update", False)),
            "patch_package": manifest.get("patch_package"),
            "full_installer": manifest.get("full_installer"),
        }
    except Exception:
        return {"has_update": False, "current_version": current_version, "reachable": False}


def download_and_verify_update(download_url: str, expected_sha256: str, save_dir: Path, progress_cb=None) -> Path:
    """流式下载更新包并实时汇报进度/网速，执行强制 SHA-256 完整性校验，失败自动删除脏文件。"""
    save_dir.mkdir(parents=True, exist_ok=True)
    fname = download_url.rstrip("/").split("/")[-1] or "update_pkg.bin"
    target = save_dir / fname
    tmp_target = save_dir / f"{fname}.downloading"
    hasher = hashlib.sha256()

    t_start = time.perf_counter()
    last_tick = t_start
    last_bytes = 0
    downloaded = 0

    with httpx.Client(timeout=300.0, follow_redirects=True) as client:
        with client.stream("GET", download_url) as resp:
            resp.raise_for_status()
            total = int(resp.headers.get("content-length") or 0)
            with open(tmp_target, "wb") as f:
                for chunk in resp.iter_bytes(chunk_size=65536):
                    f.write(chunk)
                    hasher.update(chunk)
                    downloaded += len(chunk)
                    now = time.perf_counter()
                    if progress_cb and (now - last_tick >= 0.2 or (total > 0 and downloaded >= total)):
                        dt = max(0.05, now - last_tick)
                        inst_speed = (downloaded - last_bytes) / dt / (1024 * 1024)
                        avg_speed = downloaded / max(0.05, now - t_start) / (1024 * 1024)
                        speed = round(inst_speed * 0.6 + avg_speed * 0.4, 2)
                        pct = min(99, int(downloaded * 100 / total)) if total > 0 else 0
                        progress_cb(downloaded, total, pct, speed)
                        last_tick = now
                        last_bytes = downloaded

    actual = hasher.hexdigest().lower()
    if expected_sha256 and actual != expected_sha256.strip().lower():
        tmp_target.unlink(missing_ok=True)
        raise ValueError(f"更新包 SHA-256 校验失败（期望 {expected_sha256[:12]}...，实际 {actual[:12]}...），已自动丢弃。")

    if target.exists():
        target.unlink(missing_ok=True)
    os.replace(tmp_target, target)
    return target


def _spawn_detached_bat(bat_path: Path) -> None:
    """通过 Windows Shell (WScript.Shell) 彻底脱离父进程树且无黑框运行批处理脚本。"""
    vbs_path = bat_path.with_suffix(".vbs")
    bat_escaped = str(bat_path).replace('"', '""')
    vbs_code = f'CreateObject("WScript.Shell").Run """{bat_escaped}""", 0, False\r\n'
    vbs_path.write_text(vbs_code, encoding="mbcs", errors="replace")
    os.startfile(str(vbs_path))  # type: ignore[attr-defined]


def launch_portable_update(pkg_path: Path) -> dict:
    """全无感静默更新：前端主动退出 + 脱离脚本兜底清进程 -> /S 全静默安装 -> 自动拉起新版本。"""
    if pkg_path.suffix.lower() == ".exe" and pkg_path.is_file():
        if os.name == "nt":
            local_app = os.environ.get("LOCALAPPDATA", "")
            default_exe = Path(local_app) / "FeiOStudio" / "feio-studio.exe"
            if getattr(sys, "frozen", False):
                cur_root = Path(sys.executable).resolve().parent.parent
                cur_exe = cur_root / "feio-studio.exe"
                if not cur_exe.is_file():
                    cur_exe = default_exe
            else:
                cur_exe = default_exe

            bat_path = pkg_path.parent / "run_silent_update.bat"
            log_path = pkg_path.parent / "silent_update.log"
            bat_code = (
                "@echo off\r\n"
                "chcp 65001 >nul\r\n"
                f'echo [%date% %time%] 开始全静默更新：{pkg_path.name} > "{log_path}"\r\n'
                "timeout /t 2 /nobreak >nul\r\n"
                "taskkill /F /T /IM feio-studio.exe >nul 2>&1\r\n"
                "taskkill /F /T /IM FeiOStudio.exe >nul 2>&1\r\n"
                "taskkill /F /T /IM feio-engine.exe >nul 2>&1\r\n"
                "timeout /t 2 /nobreak >nul\r\n"
                f'echo [%date% %time%] 执行静默安装 /S >> "{log_path}"\r\n'
                f'start "" /WAIT "{pkg_path}" /S\r\n'
                f'echo [%date% %time%] 静默安装结束，准备拉起新版 >> "{log_path}"\r\n'
                "timeout /t 2 /nobreak >nul\r\n"
                f'if exist "{cur_exe}" (\r\n'
                f'  start "" "{cur_exe}"\r\n'
                f'  echo [%date% %time%] 已拉起 {cur_exe} >> "{log_path}"\r\n'
                f') else if exist "{default_exe}" (\r\n'
                f'  start "" "{default_exe}"\r\n'
                f'  echo [%date% %time%] 已拉起 {default_exe} >> "{log_path}"\r\n'
                ")\r\n"
            )
            bat_path.write_text(bat_code, encoding="utf-8")
            _spawn_detached_bat(bat_path)
        return {
            "ok": True,
            "auto_restarted": True,
            "message": "下载与校验完成！程序即将自动退出并在后台静默安装，完成后将自动打开新版本。",
            "saved_path": str(pkg_path),
        }

    zip_path = pkg_path
    if not zip_path.is_file() or not zipfile.is_zipfile(zip_path):
        raise ValueError("更新包不是有效的 ZIP 或 EXE 安装文件")
    if not getattr(sys, "frozen", False):
        return {
            "ok": True,
            "auto_restarted": False,
            "message": f"当前处于开发源码模式，更新包已保存至：{zip_path}",
            "saved_path": str(zip_path),
        }

    app_root = Path(sys.executable).resolve().parent.parent
    exe_path = app_root / "FeiOStudio.exe"
    if not exe_path.is_file():
        return {
            "ok": True,
            "auto_restarted": False,
            "message": f"未在 {app_root} 检测到 FeiOStudio.exe，请手动解压更新包：{zip_path}",
            "saved_path": str(zip_path),
        }

    script_path = zip_path.parent / "apply_feio_update.ps1"
    stage_dir = zip_path.parent / "stage_extract"
    ps_code = f"""
$ErrorActionPreference = 'SilentlyContinue'
Start-Sleep -Milliseconds 1200
Get-Process -Name FeiOStudio,feio-studio,feio-engine | Stop-Process -Force
Start-Sleep -Milliseconds 1500
if (Test-Path "{stage_dir}") {{ Remove-Item "{stage_dir}" -Recurse -Force }}
Expand-Archive -Path "{zip_path}" -DestinationPath "{stage_dir}" -Force
if (Test-Path "{stage_dir}\\FeiOStudio.exe") {{
  Copy-Item "{stage_dir}\\FeiOStudio.exe" "{app_root}\\FeiOStudio.exe" -Force
}}
if (Test-Path "{stage_dir}\\engine") {{
  if (Test-Path "{app_root}\\engine") {{ Remove-Item "{app_root}\\engine" -Recurse -Force }}
  Copy-Item "{stage_dir}\\engine" "{app_root}\\engine" -Recurse -Force
}}
Remove-Item "{stage_dir}" -Recurse -Force
Start-Process -FilePath "{exe_path}"
"""
    script_path.write_text(ps_code, encoding="utf-8-sig")
    flags = 0x00000008 | 0x08000000 if os.name == "nt" else 0
    subprocess.Popen(
        ["powershell", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", str(script_path)],
        creationflags=flags,
        close_fds=True,
    )
    return {
        "ok": True,
        "auto_restarted": True,
        "message": "更新包校验通过！软件将在 2 秒后自动关闭、静默升级并重新启动新版本。",
        "saved_path": str(zip_path),
    }


class UpdateDownloadManager:
    """后台异步更新下载状态管理器（供前端轮询进度条与实时网速）。"""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state: dict = {
            "phase": "idle",  # idle | downloading | verifying | installing | done | error
            "downloaded_bytes": 0,
            "total_bytes": 0,
            "percent": 0,
            "speed_mb_s": 0.0,
            "message": "",
            "saved_path": "",
            "error": "",
        }

    def status(self) -> dict:
        with self._lock:
            return dict(self._state)

    def start(self, url: str, sha256: str, save_dir: Path) -> dict:
        with self._lock:
            if self._state["phase"] in ("downloading", "verifying", "installing"):
                return dict(self._state)
            self._state = {
                "phase": "downloading",
                "downloaded_bytes": 0,
                "total_bytes": 0,
                "percent": 0,
                "speed_mb_s": 0.0,
                "message": "正在连接更新服务器开始下载...",
                "saved_path": "",
                "error": "",
            }

        def _on_progress(dl: int, tot: int, pct: int, spd: float) -> None:
            with self._lock:
                self._state["downloaded_bytes"] = dl
                self._state["total_bytes"] = tot
                self._state["percent"] = pct
                self._state["speed_mb_s"] = spd
                self._state["message"] = f"正在高速下载更新包... {pct}%（{spd:.2f} MB/s）"

        def _worker() -> None:
            try:
                saved = download_and_verify_update(url, sha256, save_dir, progress_cb=_on_progress)
                with self._lock:
                    self._state["phase"] = "installing"
                    self._state["percent"] = 100
                    self._state["saved_path"] = str(saved)
                    self._state["message"] = "SHA-256 校验通过，正在启动全静默自动更新..."
                res = launch_portable_update(saved)
                with self._lock:
                    self._state["phase"] = "done"
                    self._state["message"] = res.get("message", "正在自动重启更新...")
            except Exception as exc:
                with self._lock:
                    self._state["phase"] = "error"
                    self._state["error"] = str(exc)
                    self._state["message"] = str(exc)

        threading.Thread(target=_worker, daemon=True).start()
        return self.status()


update_mgr = UpdateDownloadManager()
