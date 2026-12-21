"""
FeiOStudio 文件与压缩包整理后端路由 (/api/filetools)
涵盖：
  - N4: 智能批量重命名（实时预览 + 一键撤销）、多级目录平铺提取 / 按类型自动归类
  - N22: 压缩包批量解压（防中文乱码、去单层套娃、多密码试解）、按目标体积分卷打包
"""
from __future__ import annotations

import shutil
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field


# 内存保留最近 10 次重命名映射栈，支持多步安全撤销
_RENAME_UNDO_STACK: list[list[tuple[str, str]]] = []  # [[(new_path, old_path), ...]]


def _unique_path(target: Path) -> Path:
    if not target.exists():
        return target
    c = 1
    while True:
        cand = target.with_name(f"{target.stem}({c}){target.suffix}")
        if not cand.exists():
            return cand
        c += 1


def _decode_zip_name(info: zipfile.ZipInfo) -> str:
    """自动修复 Windows GBK 编码 ZIP 的中文文件名乱码。"""
    if info.flag_bits & 0x800:
        return info.filename
    try:
        return info.filename.encode("cp437").decode("gbk")
    except Exception:
        return info.filename


class RenameRuleReq(BaseModel):
    files: list[str]
    prefix: str = ""
    suffix: str = ""
    find_text: str = ""
    replace_text: str = ""
    add_index: bool = False
    index_start: int = 1
    index_pad: int = Field(default=3, ge=1, le=6)
    add_date: bool = False
    case_mode: Literal["keep", "lower", "upper"] = "keep"


class DirOrganizeReq(BaseModel):
    source_dir: str
    output_dir: str = ""
    mode: Literal["flatten", "classify"] = "classify"


class ArchiveExtractReq(BaseModel):
    files: list[str]
    output_dir: str = ""
    passwords: list[str] = Field(default_factory=list)
    strip_single_folder: bool = True


class ArchiveSplitReq(BaseModel):
    files: list[str]
    output_dir: str = ""
    archive_name: str = "分卷归档"
    volume_mb: float = Field(default=15.0, ge=0.5, le=2048.0)


def _compute_rename_plan(req: RenameRuleReq) -> list[dict]:
    today = datetime.now().strftime("%Y%m%d")
    plan: list[dict] = []
    target_counts: dict[str, int] = {}
    for i, raw in enumerate(req.files):
        p = Path(raw)
        stem = p.stem
        if req.find_text:
            stem = stem.replace(req.find_text, req.replace_text)
        if req.case_mode == "lower":
            stem = stem.lower()
        elif req.case_mode == "upper":
            stem = stem.upper()
        parts: list[str] = []
        if req.prefix:
            parts.append(req.prefix)
        if req.add_date:
            parts.append(today + "_")
        parts.append(stem)
        if req.suffix:
            parts.append(req.suffix)
        if req.add_index:
            parts.append("_" + str(req.index_start + i).zfill(req.index_pad))
        new_name = "".join(parts) + p.suffix
        new_path = str(p.parent / new_name)
        low_key = new_path.lower()
        target_counts[low_key] = target_counts.get(low_key, 0) + 1
        plan.append({"old_path": str(p), "old_name": p.name, "new_name": new_name, "new_path": new_path, "changed": new_name != p.name, "conflict": False})
    for it in plan:
        if target_counts.get(it["new_path"].lower(), 0) > 1:
            it["conflict"] = True
    return plan


_TYPE_GROUPS = {
    "文档": {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".md", ".csv", ".ofd"},
    "图片": {".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".tif", ".tiff", ".ico", ".svg"},
    "音视频": {".mp4", ".mov", ".mkv", ".avi", ".wmv", ".mp3", ".wav", ".flac", ".m4a"},
    "压缩包": {".zip", ".rar", ".7z", ".tar", ".gz"},
}


def register_filetools_routes() -> APIRouter:
    router = APIRouter(prefix="/api/filetools", tags=["文件与压缩包整理"])

    @router.post("/rename/preview")
    def rename_preview(req: RenameRuleReq):
        return {"ok": True, "plan": _compute_rename_plan(req), "can_undo": len(_RENAME_UNDO_STACK) > 0, "undo_depth": len(_RENAME_UNDO_STACK)}

    @router.post("/rename/apply")
    def rename_apply(req: RenameRuleReq):
        plan = _compute_rename_plan(req)
        renamed: list[tuple[str, str]] = []
        errors: list[str] = []
        for item in plan:
            if not item["changed"]:
                continue
            src = Path(item["old_path"])
            dst = _unique_path(Path(item["new_path"]))
            try:
                src.rename(dst)
                renamed.append((str(dst), str(src)))
            except Exception as exc:
                errors.append(f"{src.name}: {exc}")
        if renamed:
            _RENAME_UNDO_STACK.append(renamed)
            if len(_RENAME_UNDO_STACK) > 10:
                _RENAME_UNDO_STACK.pop(0)
        return {"ok": True, "renamed_count": len(renamed), "errors": errors, "can_undo": len(_RENAME_UNDO_STACK) > 0, "undo_depth": len(_RENAME_UNDO_STACK)}

    @router.post("/rename/undo")
    def rename_undo():
        if not _RENAME_UNDO_STACK:
            raise HTTPException(status_code=400, detail="没有可撤销的最近重命名记录")
        batch = _RENAME_UNDO_STACK.pop()
        restored = 0
        errors: list[str] = []
        for new_p, old_p in reversed(batch):
            try:
                if Path(new_p).exists() and not Path(old_p).exists():
                    Path(new_p).rename(old_p)
                    restored += 1
            except Exception as exc:
                errors.append(str(exc))
        return {"ok": True, "restored_count": restored, "errors": errors, "can_undo": len(_RENAME_UNDO_STACK) > 0, "undo_depth": len(_RENAME_UNDO_STACK)}

    @router.post("/archive/inspect")
    def archive_inspect(req: dict):
        raw = str(req.get("path") or "")
        p = Path(raw)
        if not p.is_file():
            raise HTTPException(status_code=400, detail="压缩包不存在")
        entries: list[dict] = []
        ext = p.suffix.lower()
        try:
            if ext == ".zip":
                with zipfile.ZipFile(p, "r") as zf:
                    for info in zf.infolist()[:500]:
                        entries.append({
                            "name": _decode_zip_name(info),
                            "size_bytes": info.file_size,
                            "is_dir": info.is_dir(),
                            "encrypted": bool(info.flag_bits & 0x1),
                        })
            elif ext == ".7z":
                import py7zr
                with py7zr.SevenZipFile(p, mode="r") as sz:
                    for info in sz.list()[:500]:
                        entries.append({
                            "name": info.filename,
                            "size_bytes": info.uncompressed,
                            "is_dir": info.is_directory,
                            "encrypted": False,
                        })
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"读取压缩包目录失败：{exc}")
        return {"ok": True, "filename": p.name, "count": len(entries), "entries": entries}

    @router.post("/organize")
    def organize_dir(req: DirOrganizeReq):
        src_root = Path(req.source_dir)
        if not src_root.is_dir():
            raise HTTPException(status_code=400, detail="源目录不存在")
        out_root = Path(req.output_dir.strip()) if req.output_dir.strip() else (src_root.parent / f"{src_root.name}_{'平铺提取' if req.mode == 'flatten' else '分类归档'}")
        out_root.mkdir(parents=True, exist_ok=True)
        copied = 0
        for f in src_root.rglob("*"):
            if not f.is_file():
                continue
            if req.mode == "flatten":
                dst = _unique_path(out_root / f.name)
            else:
                ext = f.suffix.lower()
                grp = next((k for k, exts in _TYPE_GROUPS.items() if ext in exts), "其他文件")
                sub = out_root / grp
                sub.mkdir(parents=True, exist_ok=True)
                dst = _unique_path(sub / f.name)
            shutil.copy2(f, dst)
            copied += 1
        return {"ok": True, "output_dir": str(out_root), "copied_count": copied}

    @router.post("/archive/extract")
    def archive_extract(req: ArchiveExtractReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="请选择至少 1 个压缩包")
        pwds = [p for p in req.passwords if p] + [""]
        extracted_dirs: list[str] = []
        errors: list[str] = []
        for raw in req.files:
            p = Path(raw)
            out_base = Path(req.output_dir.strip()) if req.output_dir.strip() else p.parent
            target = _unique_path(out_base / p.stem)
            target.mkdir(parents=True, exist_ok=True)
            ext = p.suffix.lower()
            try:
                if ext == ".zip":
                    ok = False
                    last_err: Exception | None = None
                    with zipfile.ZipFile(p, "r") as zf:
                        for pw in pwds:
                            try:
                                pwd_b = pw.encode("utf-8") if pw else None
                                for info in zf.infolist():
                                    name = _decode_zip_name(info)
                                    if name.startswith("/") or ".." in Path(name).parts:
                                        continue
                                    dest = target / name
                                    if info.is_dir():
                                        dest.mkdir(parents=True, exist_ok=True)
                                    else:
                                        dest.parent.mkdir(parents=True, exist_ok=True)
                                        with zf.open(info, pwd=pwd_b) as src_f, open(dest, "wb") as dst_f:
                                            shutil.copyfileobj(src_f, dst_f)
                                ok = True
                                break
                            except RuntimeError as e:
                                last_err = e
                                continue
                    if not ok:
                        raise last_err or RuntimeError("密码不匹配或压缩包损坏")
                elif ext == ".7z":
                    import py7zr

                    ok = False
                    for pw in pwds:
                        try:
                            with py7zr.SevenZipFile(p, mode="r", password=pw or None) as sz:
                                sz.extractall(path=target)
                            ok = True
                            break
                        except Exception:
                            continue
                    if not ok:
                        raise RuntimeError("7z 解压失败（密码不匹配或格式不支持）")
                else:
                    raise RuntimeError(f"暂不支持直接解压该格式：{ext}（目前完整支持 .zip / .7z）")

                # 自动剔除多余的单层套娃目录
                if req.strip_single_folder:
                    children = list(target.iterdir())
                    if len(children) == 1 and children[0].is_dir():
                        inner = children[0]
                        for item in list(inner.iterdir()):
                            shutil.move(str(item), str(_unique_path(target / item.name)))
                        inner.rmdir()
                extracted_dirs.append(str(target))
            except Exception as exc:
                errors.append(f"{p.name}: {exc}")
        return {"ok": len(extracted_dirs) > 0, "output_dirs": extracted_dirs, "errors": errors}

    @router.post("/archive/split-pack")
    def archive_split_pack(req: ArchiveSplitReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="请选择要打包的文件")
        first = Path(req.files[0])
        out_dir = Path(req.output_dir.strip()) if req.output_dir.strip() else first.parent
        out_dir.mkdir(parents=True, exist_ok=True)
        stem = req.archive_name.strip() or "分卷归档"
        tmp_zip = out_dir / f".{stem}_full.zip.tmp"
        vol_bytes = int(req.volume_mb * 1024 * 1024)
        parts: list[str] = []
        try:
            with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for raw in req.files:
                    fp = Path(raw)
                    if fp.is_file():
                        zf.write(fp, arcname=fp.name)
            total_sz = tmp_zip.stat().st_size
            if total_sz <= vol_bytes:
                final_z = _unique_path(out_dir / f"{stem}.zip")
                tmp_zip.rename(final_z)
                parts.append(str(final_z))
            else:
                idx = 1
                with open(tmp_zip, "rb") as rf:
                    while True:
                        chunk = rf.read(vol_bytes)
                        if not chunk:
                            break
                        part_p = out_dir / f"{stem}.zip.{idx:03d}"
                        part_p.write_bytes(chunk)
                        parts.append(str(part_p))
                        idx += 1
                tmp_zip.unlink(missing_ok=True)
        finally:
            if tmp_zip.exists():
                tmp_zip.unlink(missing_ok=True)
        return {"ok": True, "parts": parts, "part_count": len(parts)}

    return router
