"""
FeiOStudio 统一本地数据持久化与安全存储中心
- 统一存储路径：%APPDATA%/FeiOStudio/data（自动兼容迁移旧版 SealStudio 印章与配置）
- 管理：印章资产库、全模块场景预设、全局审计日志、PBKDF2 应用安全锁、缓存清理、.feibak 备份导入/导出
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import shutil
import time
import uuid
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from PIL import Image


def now_str() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


class AppStorage:
    """FeiOStudio 统一持久化存储管理器"""

    def __init__(self, base_dir: Optional[str | Path] = None) -> None:
        if base_dir is None:
            appdata = os.environ.get("APPDATA")
            if appdata:
                base_dir = Path(appdata) / "FeiOStudio" / "data"
            else:
                base_dir = Path.home() / ".feiostudio" / "data"

        self.base_dir = Path(base_dir)
        self.seals_dir = self.base_dir / "seals"
        self.certs_dir = self.base_dir / "certs"
        self.cache_dir = self.base_dir / "doc_cache"
        self.updates_dir = self.base_dir / "updates"

        self.seals_meta_path = self.base_dir / "seals.json"
        self.presets_path = self.base_dir / "presets.json"
        self.logs_path = self.base_dir / "audit_logs.json"
        self.security_path = self.base_dir / "security.json"
        self.prefs_path = self.base_dir / "preferences.json"
        self.task_history_path = self.base_dir / "task_history.json"

        for d in (self.seals_dir, self.certs_dir, self.cache_dir, self.updates_dir):
            d.mkdir(parents=True, exist_ok=True)

        self._migrate_from_seal_studio()
        self._ensure_default_presets()
        self._lock_fail_count = 0
        self._lock_cooldown_until = 0.0

    def _ensure_default_presets(self) -> None:
        if self.presets_path.exists() and len(self._read_json(self.presets_path, [])) > 0:
            return
        defaults = [
            {
                "id": "preset-contract",
                "module": "seal",
                "name": "标准商务合同（右侧骑缝 + 尾页公章）",
                "description": "右侧居中加盖 40mm 骑缝章，同时在尾页右下角加盖 40mm 公章，启用正片叠底不遮字",
                "config": {
                    "cross_page": {"enabled": True, "seal_id": None, "mode": "normal", "edge": "right", "position_percent": 50, "size_mm": 40, "max_slices": 20, "page_range": "", "skip_first_page": False, "skip_last_page": False, "alternate_duplex": False, "rotation": 0, "crop_after_rotate": False, "opacity": 100, "blend_mode": "multiply", "realism": {"enabled": False, "angle_jitter": 2.5, "position_jitter_mm": 1.5, "ink_texture": 0.2}},
                    "stamp_layers": [{"id": "layer-tail", "name": "尾页公章", "enabled": True, "seal_id": None, "page_rule": "last", "custom_pages": "", "position_mode": "global", "page_overrides": {}, "x_ratio": 0.77, "y_ratio": 0.84, "size_mm": 40, "rotation": 0, "crop_after_rotate": False, "opacity": 100, "blend_mode": "multiply", "realism": {"enabled": False, "angle_jitter": 2.5, "position_jitter_mm": 1.5, "ink_texture": 0.2}}],
                    "text_annotation": {"enabled": False, "text": "仅供本次业务使用 {date}", "page_rule": "all", "custom_pages": "", "x_ratio": 0.5, "y_ratio": 0.96, "font_size_pt": 11, "color": "#B91C1C", "opacity": 80, "rotation": 0},
                    "output": {"merge_mode": "overlay", "flatten_dpi": 200, "flatten_quality": 85, "save_in_source_dir": True, "output_dir": "", "naming_template": "{name}_已盖章", "image_output_format": "pdf"},
                    "signature": {"mode": "none", "signer_name": "FeiOStudio 电子签章", "organization": "本地签章中心", "pfx_path": "", "pfx_password": "", "reason": "文件已确认", "location": "本地客户端"},
                    "encryption": {"enabled": False, "user_password": "", "owner_password": "", "allow_print": True, "allow_copy": False, "allow_modify": False},
                },
                "updated_at": now_str(),
            },
            {
                "id": "preset-bid",
                "module": "seal",
                "name": "招投标文件（跳过封面骑缝 + 仅盖章页防篡改）",
                "description": "跳过第1页封面，正文右侧每20页分组骑缝，导出时仅将盖章页光栅化防抠图",
                "config": {
                    "cross_page": {"enabled": True, "seal_id": None, "mode": "normal", "edge": "right", "position_percent": 50, "size_mm": 42, "max_slices": 20, "page_range": "", "skip_first_page": True, "skip_last_page": False, "alternate_duplex": False, "rotation": 0, "crop_after_rotate": False, "opacity": 100, "blend_mode": "multiply", "realism": {"enabled": False, "angle_jitter": 2.5, "position_jitter_mm": 1.5, "ink_texture": 0.2}},
                    "stamp_layers": [],
                    "text_annotation": {"enabled": False, "text": "", "page_rule": "all", "custom_pages": "", "x_ratio": 0.5, "y_ratio": 0.96, "font_size_pt": 11, "color": "#B91C1C", "opacity": 80, "rotation": 0},
                    "output": {"merge_mode": "flatten_stamped", "flatten_dpi": 200, "flatten_quality": 88, "save_in_source_dir": True, "output_dir": "", "naming_template": "{name}_投标骑缝", "image_output_format": "pdf"},
                    "signature": {"mode": "none", "signer_name": "FeiOStudio 电子签章", "organization": "本地签章中心", "pfx_path": "", "pfx_password": "", "reason": "文件已确认", "location": "本地客户端"},
                    "encryption": {"enabled": False, "user_password": "", "owner_password": "", "allow_print": True, "allow_copy": False, "allow_modify": False},
                },
                "updated_at": now_str(),
            },
            {
                "id": "preset-duplex",
                "module": "seal",
                "name": "双面打印合同（奇偶交替骑缝）",
                "description": "奇数页右侧边缘、偶数页左侧边缘交替加盖骑缝章，适配双面装订文件",
                "config": {
                    "cross_page": {"enabled": True, "seal_id": None, "mode": "normal", "edge": "right", "position_percent": 50, "size_mm": 40, "max_slices": 20, "page_range": "", "skip_first_page": False, "skip_last_page": False, "alternate_duplex": True, "rotation": 0, "crop_after_rotate": False, "opacity": 100, "blend_mode": "multiply", "realism": {"enabled": False, "angle_jitter": 2.5, "position_jitter_mm": 1.5, "ink_texture": 0.2}},
                    "stamp_layers": [{"id": "layer-last", "name": "尾页签章", "enabled": True, "seal_id": None, "page_rule": "last", "custom_pages": "", "position_mode": "global", "page_overrides": {}, "x_ratio": 0.75, "y_ratio": 0.85, "size_mm": 40, "rotation": 0, "crop_after_rotate": False, "opacity": 100, "blend_mode": "multiply", "realism": {"enabled": False, "angle_jitter": 2.5, "position_jitter_mm": 1.5, "ink_texture": 0.2}}],
                    "text_annotation": {"enabled": False, "text": "", "page_rule": "all", "custom_pages": "", "x_ratio": 0.5, "y_ratio": 0.96, "font_size_pt": 11, "color": "#B91C1C", "opacity": 80, "rotation": 0},
                    "output": {"merge_mode": "overlay", "flatten_dpi": 200, "flatten_quality": 85, "save_in_source_dir": True, "output_dir": "", "naming_template": "{name}_双面盖章", "image_output_format": "pdf"},
                    "signature": {"mode": "none", "signer_name": "FeiOStudio 电子签章", "organization": "本地签章中心", "pfx_path": "", "pfx_password": "", "reason": "文件已确认", "location": "本地客户端"},
                    "encryption": {"enabled": False, "user_password": "", "owner_password": "", "allow_print": True, "allow_copy": False, "allow_modify": False},
                },
                "updated_at": now_str(),
            },
        ]
        self._write_json(self.presets_path, defaults)

    def _read_json(self, path: Path, default: Any) -> Any:
        if not path.exists():
            return default
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return default

    def _write_json(self, path: Path, data: Any) -> None:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)

    def _migrate_from_seal_studio(self) -> None:
        """首次启动若印章库为空，自动迁移旧版 %APPDATA%/SealStudio/data 中的印章与安全设置。"""
        if self.seals_meta_path.exists() and len(self._read_json(self.seals_meta_path, [])) > 0:
            return
        appdata = os.environ.get("APPDATA")
        if not appdata:
            return
        old_dir = Path(appdata) / "SealStudio" / "data"
        if not old_dir.exists() or old_dir.resolve() == self.base_dir.resolve():
            return
        old_meta = old_dir / "seals.json"
        old_seals = old_dir / "seals"
        if old_meta.exists() and old_seals.exists():
            entries = self._read_json(old_meta, [])
            if entries:
                for f in old_seals.glob("*.png"):
                    dst = self.seals_dir / f.name
                    if not dst.exists():
                        shutil.copy2(f, dst)
                self._write_json(self.seals_meta_path, entries)

    # ---------- 印章资产库 ----------

    def list_seals(self) -> list[dict]:
        raw = self._read_json(self.seals_meta_path, [])
        return [x for x in raw if (self.seals_dir / x.get("filename", "")).exists()]

    def get_seal_image_path(self, seal_id: str) -> Optional[Path]:
        for s in self.list_seals():
            if s.get("id") == seal_id:
                p = self.seals_dir / s["filename"]
                return p if p.exists() else None
        return None

    def load_seal_image(self, seal_id: str) -> Image.Image:
        p = self.get_seal_image_path(seal_id)
        if not p:
            raise FileNotFoundError(f"未找到指定印章资产（ID: {seal_id}）")
        with Image.open(p) as im:
            return im.convert("RGBA")

    def save_seal(self, img: Image.Image, name: str, category: str = "official", default_size_mm: float = 40.0) -> dict:
        seal_id = uuid.uuid4().hex[:12]
        filename = f"{seal_id}.png"
        rgba = img.convert("RGBA")
        rgba.save(self.seals_dir / filename, format="PNG")
        asset = {
            "id": seal_id,
            "name": name.strip() or f"印章_{seal_id[:4]}",
            "category": category,
            "default_size_mm": default_size_mm,
            "filename": filename,
            "width_px": rgba.width,
            "height_px": rgba.height,
            "created_at": now_str(),
        }
        items = self.list_seals()
        items.insert(0, asset)
        self._write_json(self.seals_meta_path, items)
        return asset

    def delete_seal(self, seal_id: str) -> bool:
        items = self.list_seals()
        remaining = [s for s in items if s.get("id") != seal_id]
        if len(remaining) == len(items):
            return False
        self._write_json(self.seals_meta_path, remaining)
        for s in items:
            if s.get("id") == seal_id:
                (self.seals_dir / s["filename"]).unlink(missing_ok=True)
        return True

    # ---------- 通用预设方案 ----------

    def list_presets(self, module: Optional[str] = None) -> list[dict]:
        items = self._read_json(self.presets_path, [])
        if module:
            return [x for x in items if x.get("module", "seal") == module]
        return items

    def save_preset(self, name: str, description: str, config: dict, module: str = "seal", preset_id: Optional[str] = None) -> dict:
        items = self._read_json(self.presets_path, [])
        pid = preset_id or f"preset-{uuid.uuid4().hex[:8]}"
        new_item = {
            "id": pid,
            "module": module,
            "name": name.strip() or "未命名预设",
            "description": description.strip(),
            "config": config,
            "updated_at": now_str(),
        }
        replaced = False
        for i, p in enumerate(items):
            if p.get("id") == pid:
                items[i] = new_item
                replaced = True
                break
        if not replaced:
            items.insert(0, new_item)
        self._write_json(self.presets_path, items)
        return new_item

    def delete_preset(self, preset_id: str) -> bool:
        items = self._read_json(self.presets_path, [])
        filtered = [p for p in items if p.get("id") != preset_id]
        if len(filtered) == len(items):
            return False
        self._write_json(self.presets_path, filtered)
        return True

    # ---------- 全局操作审计日志 ----------

    def append_audit_log(self, record: dict) -> None:
        logs = self._read_json(self.logs_path, [])
        entry = {"id": uuid.uuid4().hex[:10], "timestamp": now_str(), **record}
        logs.insert(0, entry)
        self._write_json(self.logs_path, logs[:300])

    def list_audit_logs(self, limit: int = 80) -> list[dict]:
        return self._read_json(self.logs_path, [])[:limit]

    def clear_audit_logs(self) -> None:
        self._write_json(self.logs_path, [])

    # ---------- 偏好设置（启动默认页等） ----------

    def get_preferences(self) -> dict:
        from app import UPDATE_SERVER_URL
        default = {"default_module": "dashboard", "theme": "light", "update_server_url": UPDATE_SERVER_URL}
        saved = self._read_json(self.prefs_path, {})
        merged = {**default, **saved}
        if not str(merged.get("update_server_url") or "").strip():
            merged["update_server_url"] = UPDATE_SERVER_URL
        return merged

    def save_preferences(self, patch: dict) -> dict:
        cur = self.get_preferences()
        cur.update(patch)
        self._write_json(self.prefs_path, cur)
        return cur

    # ---------- PBKDF2 应用访问安全锁 ----------

    @staticmethod
    def _hash_password(password: str, salt_hex: str) -> str:
        return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 120_000).hex()

    def get_app_lock_status(self) -> dict:
        cfg = self._read_json(self.security_path, {})
        return {
            "enabled": bool(cfg.get("enabled", False) and cfg.get("password_hash")),
            "auto_lock_minutes": int(cfg.get("auto_lock_minutes", 0)),
        }

    def verify_app_lock_password(self, password: str) -> tuple[bool, str]:
        now = time.time()
        if now < self._lock_cooldown_until:
            return False, f"密码错误次数过多，请 {int(self._lock_cooldown_until - now) + 1} 秒后再试。"
        cfg = self._read_json(self.security_path, {})
        if not cfg.get("enabled") or not cfg.get("password_hash"):
            return True, "未启用应用锁"
        calc = self._hash_password(password, cfg.get("salt", ""))
        if hmac.compare_digest(calc, cfg.get("password_hash", "")):
            self._lock_fail_count = 0
            self._lock_cooldown_until = 0.0
            return True, "解锁成功"
        self._lock_fail_count += 1
        if self._lock_fail_count >= 5:
            self._lock_cooldown_until = now + 30.0
            self._lock_fail_count = 0
            return False, "连续输错 5 次密码，已临时锁定 30 秒。"
        return False, f"密码错误（剩余 {5 - self._lock_fail_count} 次机会）。"

    def set_app_lock(self, enabled: bool, new_password: str = "", current_password: str = "", auto_lock_minutes: int = 0) -> dict:
        cur = self._read_json(self.security_path, {})
        was_enabled = bool(cur.get("enabled", False) and cur.get("password_hash"))
        if was_enabled:
            ok, msg = self.verify_app_lock_password(current_password)
            if not ok:
                raise PermissionError(msg)
        if not enabled:
            self._write_json(self.security_path, {"enabled": False, "auto_lock_minutes": 0})
            return self.get_app_lock_status()
        if not new_password and not was_enabled:
            raise ValueError("首次启用应用锁请设置至少 4 位密码。")
        if new_password:
            if len(new_password) < 4:
                raise ValueError("密码长度至少为 4 位。")
            salt = secrets.token_hex(16)
            pwd_hash = self._hash_password(new_password, salt)
        else:
            salt = cur.get("salt", "")
            pwd_hash = cur.get("password_hash", "")
        self._write_json(
            self.security_path,
            {
                "enabled": True,
                "salt": salt,
                "password_hash": pwd_hash,
                "auto_lock_minutes": max(0, int(auto_lock_minutes)),
                "updated_at": now_str(),
            },
        )
        return self.get_app_lock_status()

    # ---------- 缓存统计、清理与 .feibak 配置备份 ----------

    def get_storage_stats(self) -> dict:
        def _dir_size(p: Path) -> int:
            return sum(f.stat().st_size for f in p.rglob("*") if f.is_file()) if p.exists() else 0

        return {
            "data_dir": str(self.base_dir),
            "cache_bytes": _dir_size(self.cache_dir),
            "total_bytes": _dir_size(self.base_dir),
            "seal_count": len(self.list_seals()),
            "preset_count": len(self.list_presets()),
        }

    def clear_cache(self) -> int:
        freed = 0
        if self.cache_dir.exists():
            for f in self.cache_dir.rglob("*"):
                if f.is_file():
                    try:
                        sz = f.stat().st_size
                        f.unlink()
                        freed += sz
                    except OSError:
                        pass
        return freed

    def export_backup_zip(self, target_zip: Path) -> Path:
        """导出全量用户资产与配置备份包（.feibak，不含临时缓存）。"""
        target_zip.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(target_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for rel_name in ("seals.json", "presets.json", "preferences.json", "audit_logs.json"):
                fp = self.base_dir / rel_name
                if fp.exists():
                    zf.write(fp, arcname=rel_name)
            for f in self.seals_dir.glob("*.png"):
                zf.write(f, arcname=f"seals/{f.name}")
        return target_zip

    def import_backup_zip(self, zip_bytes: bytes) -> dict:
        """从 .feibak 备份包恢复印章库与预设配置。"""
        import io

        restored_files = 0
        with zipfile.ZipFile(io.BytesIO(zip_bytes), "r") as zf:
            for member in zf.namelist():
                if member.startswith("/") or ".." in member:
                    continue
                if member in ("seals.json", "presets.json", "preferences.json", "audit_logs.json"):
                    (self.base_dir / member).write_bytes(zf.read(member))
                    restored_files += 1
                elif member.startswith("seals/") and member.lower().endswith(".png"):
                    fname = Path(member).name
                    (self.seals_dir / fname).write_bytes(zf.read(member))
                    restored_files += 1
        return {"restored_files": restored_files, "seal_count": len(self.list_seals())}

    # ---------- 全局任务历史持久化 (D1) ----------

    def load_task_history(self, limit: int = 50) -> list[dict]:
        data = self._read_json(self.task_history_path, [])
        if not isinstance(data, list):
            return []
        return data[:limit]

    def save_task_history(self, records: list[dict], limit: int = 50) -> None:
        self._write_json(self.task_history_path, records[:limit])
