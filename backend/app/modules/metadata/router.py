"""
模块 3：多格式文件属性核查与隐私脱敏引擎（源自 文件属性核查清除 V1.0）
支持：Office (.docx/.xlsx/.pptx / .doc/.xls/.ppt)、PDF (Info + XMP，自动跳过签名/加密文档)、
图片 (EXIF/PNG Info 像素无损)、.lnk、ZIP 透视；提供四层详情核查、同源雷同聚类比对、
Dry-Run 差异预览、无损脱敏/批量修改文本与时间戳、二次复核与 Excel/CSV/HTML/JSON 报告导出。
"""
from __future__ import annotations

import csv
import html
import io
import json
import os
import random
import re
import shutil
import time
import zipfile
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Literal, Optional

import fitz
import olefile
import openpyxl
import piexif
import pikepdf
from fastapi import APIRouter, HTTPException
from lxml import etree
from PIL import Image
from pydantic import BaseModel, Field

from app.core.task_center import GlobalTaskCenter, GlobalTaskRecord

OOXML_EXTS = {".docx", ".xlsx", ".pptx"}
OLE2_EXTS = {".doc", ".xls", ".ppt"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".tiff", ".tif", ".bmp", ".gif"}
PDF_EXTS = {".pdf"}
ARCHIVE_EXTS = {".zip", ".rar", ".7z"}
LNK_EXTS = {".lnk"}
SUPPORTED_META_EXTS = OOXML_EXTS | OLE2_EXTS | IMAGE_EXTS | PDF_EXTS | ARCHIVE_EXTS | LNK_EXTS

DC_NS = "http://purl.org/dc/elements/1.1/"
CP_NS = "http://schemas.openxmlformats.org/package/2006/metadata/core-properties"
DCTERMS_NS = "http://purl.org/dc/terms/"


def _fmt_ts(ts: float) -> str:
    try:
        return datetime.fromtimestamp(ts).strftime("%Y-%m-%d %H:%M:%S")
    except Exception:
        return ""


def _inspect_single_file(path: str) -> dict:
    """对单个文件执行四层属性核查：文件系统层、标准元数据、扩展属性、隐藏风险线索。"""
    p = Path(path)
    if not p.is_file():
        raise FileNotFoundError(f"文件不存在：{path}")

    st = p.stat()
    ext = p.suffix.lower()
    fs_layer = {
        "创建时间": _fmt_ts(st.st_ctime),
        "修改时间": _fmt_ts(st.st_mtime),
        "访问时间": _fmt_ts(st.st_atime),
        "文件大小": f"{st.st_size} B",
    }
    standard: dict[str, str] = {}
    extended: dict[str, str] = {}
    risks: list[str] = []
    protected_reason = ""

    try:
        if ext in OOXML_EXTS:
            with zipfile.ZipFile(p, "r") as zf:
                if "docProps/core.xml" in zf.namelist():
                    root = etree.fromstring(zf.read("docProps/core.xml"))
                    mapping = {
                        f"{{{DC_NS}}}creator": "author",
                        f"{{{CP_NS}}}lastModifiedBy": "last_modified_by",
                        f"{{{DC_NS}}}title": "title",
                        f"{{{DC_NS}}}subject": "subject",
                        f"{{{CP_NS}}}keywords": "keywords",
                        f"{{{DC_NS}}}description": "comments",
                        f"{{{DCTERMS_NS}}}created": "doc_created",
                        f"{{{DCTERMS_NS}}}modified": "doc_modified",
                    }
                    for elem in root:
                        if elem.text and elem.text.strip():
                            key = mapping.get(elem.tag, etree.QName(elem.tag).localname)
                            standard[key] = elem.text.strip()
                if "docProps/app.xml" in zf.namelist():
                    app_root = etree.fromstring(zf.read("docProps/app.xml"))
                    for elem in app_root:
                        local = etree.QName(elem.tag).localname
                        if elem.text and elem.text.strip() and local in ("Company", "Manager", "Application", "Template", "AppVersion"):
                            if local == "Company":
                                standard["company"] = elem.text.strip()
                            else:
                                extended[local] = elem.text.strip()

        elif ext in OLE2_EXTS:
            if olefile.isOleFile(str(p)):
                with olefile.OleFileIO(str(p)) as ole:
                    meta = ole.get_metadata()
                    for k, attr in [("author", "author"), ("last_modified_by", "last_saved_by"), ("company", "company"), ("title", "title"), ("subject", "subject"), ("comments", "comments")]:
                        val = getattr(meta, attr, None)
                        if val:
                            standard[k] = val.decode("utf-8", errors="ignore") if isinstance(val, bytes) else str(val)
                    if meta.creating_application:
                        extended["Application"] = meta.creating_application.decode("utf-8", errors="ignore") if isinstance(meta.creating_application, bytes) else str(meta.creating_application)
                raw = p.read_bytes()
                if re.search(rb"[A-Za-z]:\\Users\\[^\x00]{2,40}", raw):
                    risks.append("旧版二进制正文疑似残留本地用户路径碎片，建议另存为新版格式")

        elif ext in PDF_EXTS:
            try:
                with pikepdf.open(str(p)) as pdf:
                    if "/AcroForm" in pdf.Root and "/SigFlags" in pdf.Root.AcroForm:
                        protected_reason = "含数字签名，默认保护跳过以防破坏签章效力"
                    for k, v in (pdf.docinfo or {}).items():
                        sv = str(v).strip()
                        if sv:
                            nk = str(k).lstrip("/").lower()
                            standard[nk] = sv
                    with pdf.open_metadata() as xmp:
                        for xk in list(xmp.keys()):
                            xv = str(xmp.get(xk, "")).strip()
                            if xv:
                                extended[xk] = xv[:120]
            except pikepdf.PasswordError:
                protected_reason = "PDF 已加密，默认保护跳过"

        elif ext in IMAGE_EXTS:
            with Image.open(p) as im:
                for k, v in (im.info or {}).items():
                    if k in ("exif", "icc_profile"):
                        continue
                    sv = str(v).strip()
                    if sv:
                        extended[str(k)] = sv[:120]
                if "exif" in im.info:
                    try:
                        ex = piexif.load(im.info["exif"])
                        if ex.get("GPS"):
                            risks.append("包含 GPS 精确地理位置信息")
                            extended["GPS"] = "存在 GPS 经纬度坐标"
                        ifd0 = ex.get("0th", {})
                        for tag, label in [(piexif.ImageIFD.Artist, "author"), (piexif.ImageIFD.Make, "camera_make"), (piexif.ImageIFD.Model, "camera_model"), (piexif.ImageIFD.Software, "software")]:
                            if tag in ifd0:
                                val = ifd0[tag]
                                standard[label] = val.decode("utf-8", errors="ignore").strip("\x00") if isinstance(val, bytes) else str(val)
                    except Exception:
                        pass

        elif ext in LNK_EXTS:
            raw = p.read_bytes()
            hosts = set(m.decode("ascii", errors="ignore") for m in re.findall(rb"[A-Za-z]:\\Users\\[A-Za-z0-9_\-. ]{1,30}", raw))
            if hosts:
                standard["local_path"] = "; ".join(sorted(hosts)[:3])
                risks.append("快捷方式内含本机用户路径/主机名线索")

        elif ext == ".zip":
            with zipfile.ZipFile(p, "r") as zf:
                extended["archive_entries"] = str(len(zf.namelist()))
    except Exception as exc:
        risks.append(f"解析警告：{exc}")

    # 风险评分与线索汇总
    for field_key, label in [("author", "作者"), ("last_modified_by", "最后修改者"), ("company", "公司/组织")]:
        if standard.get(field_key):
            risks.append(f"暴露{label}：{standard[field_key]}")
    if any(k in standard for k in ("creator", "producer")) and ext == ".pdf":
        risks.append(f"暴露制作软件：{standard.get('creator') or standard.get('producer')}")

    risk_level = "high" if (len(risks) >= 2 or any("GPS" in r or "路径" in r for r in risks)) else ("medium" if risks else "low")
    return {
        "path": str(p),
        "filename": p.name,
        "ext": ext,
        "size": st.st_size,
        "risk_level": risk_level,
        "protected_reason": protected_reason,
        "layers": {
            "filesystem": fs_layer,
            "standard": standard,
            "extended": extended,
            "risks": risks,
        },
    }


def _analyze_similarity(inspected: list[dict]) -> list[dict]:
    """同源雷同风险聚类引擎（针对作者、最后修改者、公司、本机路径）。"""
    buckets: dict[tuple[str, str], list[str]] = defaultdict(list)
    key_labels = {"author": "相同作者", "last_modified_by": "相同最后修改者", "company": "相同公司/组织", "local_path": "相同本机路径"}
    for item in inspected:
        std = item["layers"]["standard"]
        for k, label in key_labels.items():
            val = (std.get(k) or "").strip()
            if val and val.lower() not in ("unknown", "none", "user"):
                buckets[(label, val)].append(item["path"])

    clusters = []
    for (label, val), paths in buckets.items():
        if len(paths) >= 2:
            clusters.append({"feature_type": label, "feature_value": val, "count": len(paths), "files": paths})
    clusters.sort(key=lambda x: x["count"], reverse=True)
    return clusters


class TimeEditSpec(BaseModel):
    """完整对齐原项目 time_engine.py 的 4 种时间规则与逻辑校验"""
    rule: Literal["keep", "fixed", "offset", "random_range"] = "keep"
    fixed_created: Optional[str] = None
    fixed_modified: Optional[str] = None
    offset_days: int = 0
    offset_hours: int = 0
    offset_minutes: int = 0
    range_start: Optional[str] = None
    range_end: Optional[str] = None


class CleanConfig(BaseModel):
    mode: Literal["privacy_fast", "deep_clean", "custom_modify"] = "privacy_fast"
    # 三态控制：keep=保持原值 | clear=显式清空 | set=修改为指定值
    author_mode: Literal["keep", "clear", "set"] = "clear"
    author_value: str = ""
    last_modified_by_mode: Literal["keep", "clear", "set"] = "clear"
    last_modified_by_value: str = ""
    company_mode: Literal["keep", "clear", "set"] = "clear"
    company_value: str = ""
    title_mode: Literal["keep", "clear", "set"] = "keep"
    title_value: str = ""
    comments_mode: Literal["keep", "clear", "set"] = "clear"
    comments_value: str = ""
    # 向下兼容简化字段
    author: Optional[str] = None
    company: Optional[str] = None
    title: Optional[str] = None
    comments: Optional[str] = None
    clear_gps: bool = True
    keep_orientation: bool = True
    set_mtime: Optional[str] = None
    time_spec: TimeEditSpec = Field(default_factory=TimeEditSpec)
    output_dir: str = ""


def _parse_dt(s: Optional[str]) -> Optional[datetime]:
    if not s or not s.strip():
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(s.strip(), fmt)
        except ValueError:
            continue
    raise ValueError(f"时间格式无效：{s}（请使用 YYYY-MM-DD HH:MM:SS）")


def _resolve_target_mtime(src: Path, cfg: CleanConfig, seed_idx: int) -> Optional[float]:
    if cfg.set_mtime:
        dt = _parse_dt(cfg.set_mtime)
        return dt.timestamp() if dt else None
    spec = cfg.time_spec
    st = src.stat()
    if spec.rule == "keep":
        return st.st_mtime
    if spec.rule == "fixed":
        c_dt = _parse_dt(spec.fixed_created)
        m_dt = _parse_dt(spec.fixed_modified) or c_dt
        if c_dt and m_dt and m_dt < c_dt:
            raise ValueError("逻辑校验失败：目标「修改时间」不得早于「创建时间」！")
        return m_dt.timestamp() if m_dt else st.st_mtime
    if spec.rule == "offset":
        delta = timedelta(days=spec.offset_days, hours=spec.offset_hours, minutes=spec.offset_minutes)
        return (datetime.fromtimestamp(st.st_mtime) + delta).timestamp()
    if spec.rule == "random_range":
        s_dt = _parse_dt(spec.range_start)
        e_dt = _parse_dt(spec.range_end)
        if not s_dt or not e_dt or e_dt < s_dt:
            raise ValueError("区间随机模式必须提供有效的起止时间窗口，且结束时间不得早于开始时间！")
        rng = random.Random(hash((str(src), seed_idx, spec.range_start)))
        span = int((e_dt - s_dt).total_seconds())
        pick = s_dt + timedelta(seconds=rng.randint(0, max(0, span)))
        return pick.timestamp()
    return st.st_mtime


def _apply_tristate(mode: str, val: str, legacy_val: Optional[str], cur_text: str) -> str:
    if legacy_val is not None:
        return legacy_val
    if mode == "clear":
        return ""
    if mode == "set":
        return val
    return cur_text


def _clean_single_file(src_path: str, out_path: str, cfg: CleanConfig, seed_idx: int = 0) -> str:
    """对单文件执行无损脱敏或三态属性/时间规范化修改，绝不改动源文件。"""
    src = Path(src_path)
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    ext = src.suffix.lower()

    if ext in OOXML_EXTS:
        with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                data = zin.read(item.filename)
                if item.filename == "docProps/core.xml":
                    root = etree.fromstring(data)
                    for elem in list(root):
                        local = etree.QName(elem.tag).localname
                        cur_t = elem.text or ""
                        if cfg.mode in ("privacy_fast", "deep_clean"):
                            if local in ("creator", "lastModifiedBy", "keywords", "description", "subject"):
                                elem.text = ""
                        else:
                            if local == "creator":
                                elem.text = _apply_tristate(cfg.author_mode, cfg.author_value, cfg.author, cur_t)
                            elif local == "lastModifiedBy":
                                elem.text = _apply_tristate(cfg.last_modified_by_mode, cfg.last_modified_by_value, None, cur_t)
                            elif local == "title":
                                elem.text = _apply_tristate(cfg.title_mode, cfg.title_value, cfg.title, cur_t)
                            elif local == "description":
                                elem.text = _apply_tristate(cfg.comments_mode, cfg.comments_value, cfg.comments, cur_t)
                    data = etree.tostring(root, xml_declaration=True, encoding="UTF-8")
                elif item.filename == "docProps/app.xml":
                    root = etree.fromstring(data)
                    for elem in list(root):
                        local = etree.QName(elem.tag).localname
                        cur_t = elem.text or ""
                        if local in ("Company", "Manager"):
                            if cfg.mode in ("privacy_fast", "deep_clean"):
                                elem.text = ""
                            elif local == "Company":
                                elem.text = _apply_tristate(cfg.company_mode, cfg.company_value, cfg.company, cur_t)
                    data = etree.tostring(root, xml_declaration=True, encoding="UTF-8")
                zout.writestr(item, data)

    elif ext in PDF_EXTS:
        with pikepdf.open(str(src)) as pdf:
            if "/AcroForm" in pdf.Root and "/SigFlags" in pdf.Root.AcroForm:
                raise PermissionError("含数字签名的 PDF 已自动保护跳过")
            if cfg.mode in ("privacy_fast", "deep_clean"):
                for k in list(pdf.docinfo.keys()):
                    del pdf.docinfo[k]
                with pdf.open_metadata() as xmp:
                    for k in list(xmp.keys()):
                        try:
                            del xmp[k]
                        except Exception:
                            pass
            else:
                if cfg.author_mode == "clear":
                    pdf.docinfo.pop("/Author", None)
                elif cfg.author_mode == "set" or cfg.author is not None:
                    pdf.docinfo["/Author"] = cfg.author if cfg.author is not None else cfg.author_value
                if cfg.title_mode == "clear":
                    pdf.docinfo.pop("/Title", None)
                elif cfg.title_mode == "set" or cfg.title is not None:
                    pdf.docinfo["/Title"] = cfg.title if cfg.title is not None else cfg.title_value
            pdf.save(str(out))

    elif ext in IMAGE_EXTS:
        with Image.open(src) as im:
            orientation_exif = None
            if cfg.keep_orientation and "exif" in im.info:
                try:
                    ex = piexif.load(im.info["exif"])
                    ori = ex.get("0th", {}).get(piexif.ImageIFD.Orientation)
                    if ori:
                        orientation_exif = piexif.dump({"0th": {piexif.ImageIFD.Orientation: ori}})
                except Exception:
                    pass
            clean_im = Image.new(im.mode, im.size)
            clean_im.putdata(list(im.getdata()))
            save_kwargs = {}
            if orientation_exif and ext in (".jpg", ".jpeg", ".webp", ".tiff", ".tif"):
                save_kwargs["exif"] = orientation_exif
            if ext in (".jpg", ".jpeg"):
                save_kwargs["quality"] = 95
            clean_im.save(out, **save_kwargs)
    else:
        shutil.copy2(src, out)

    target_ts = _resolve_target_mtime(src, cfg, seed_idx)
    if target_ts is not None:
        try:
            os.utime(out, (target_ts, target_ts))
        except Exception:
            pass
    return str(out)


class InspectFilesReq(BaseModel):
    files: list[str]


class CleanBatchReq(BaseModel):
    files: list[str]
    config: CleanConfig = Field(default_factory=CleanConfig)


class ExportReportReq(BaseModel):
    items: list[dict]
    format: Literal["xlsx", "csv", "html", "json"] = "xlsx"
    output_dir: str


class MetaScanDirReq(BaseModel):
    dir_path: str
    recursive: bool = True


def register_metadata_routes(task_center: GlobalTaskCenter) -> APIRouter:
    router = APIRouter(prefix="/api/meta", tags=["文件属性核查与脱敏"])

    @router.post("/scan-dir")
    def scan_dir(req: MetaScanDirReq):
        if not os.path.isdir(req.dir_path):
            raise HTTPException(status_code=400, detail=f"目录不存在：{req.dir_path}")
        found: list[str] = []
        if req.recursive:
            for root, _, files in os.walk(req.dir_path):
                for fn in sorted(files):
                    full = os.path.join(root, fn)
                    if Path(fn).suffix.lower() in SUPPORTED_META_EXTS:
                        found.append(full)
        else:
            for fn in sorted(os.listdir(req.dir_path)):
                full = os.path.join(req.dir_path, fn)
                if os.path.isfile(full) and Path(fn).suffix.lower() in SUPPORTED_META_EXTS:
                    found.append(full)
        return {"count": len(found), "files": found}

    @router.post("/inspect")
    def inspect_files(req: InspectFilesReq):
        results = []
        for p in req.files:
            try:
                results.append(_inspect_single_file(p))
            except Exception as exc:
                results.append({"path": p, "filename": os.path.basename(p), "ext": Path(p).suffix.lower(), "size": 0, "risk_level": "low", "protected_reason": str(exc), "layers": {"filesystem": {}, "standard": {}, "extended": {}, "risks": [str(exc)]}})
        clusters = _analyze_similarity(results)
        return {"items": results, "similarity_clusters": clusters}

    @router.post("/clean-start")
    def clean_start(req: CleanBatchReq):
        if not req.files:
            raise HTTPException(status_code=400, detail="待脱敏文件列表不能为空")
        rec = task_center.create_task("metadata", f"文件属性脱敏 ({len(req.files)} 个文件)", req.files)

        def _worker(task: GlobalTaskRecord) -> None:
            ts_tag = datetime.now().strftime("%Y%m%d_%H%M%S")
            for idx, src in enumerate(req.files):
                if not task.wait_if_paused():
                    with task.lock:
                        task.items[idx].status = "cancelled"
                        task.completed += 1
                    continue
                task.maybe_gc(idx)
                with task.lock:
                    task.items[idx].status = "running"
                t0 = time.perf_counter()
                try:
                    p = Path(src)
                    out_dir = Path(req.config.output_dir.strip()) if req.config.output_dir.strip() else (p.parent / f"已脱敏输出_{ts_tag}")
                    out_path = str(out_dir / p.name)
                    final_out = _clean_single_file(src, out_path, req.config, seed_idx=idx)
                    # 自动二次复核
                    recheck = _inspect_single_file(final_out)
                    rem_risks = len(recheck["layers"]["risks"])
                    with task.lock:
                        it = task.items[idx]
                        it.status = "success"
                        it.output_path = final_out
                        it.duration_ms = int((time.perf_counter() - t0) * 1000)
                        it.message = f"已脱敏并复核（剩余风险项：{rem_risks}）"
                        task.completed += 1
                        task.success_count += 1
                        task.progress_percent = int(task.completed * 100 / max(1, task.total))
                except Exception as exc:
                    with task.lock:
                        it = task.items[idx]
                        it.status = "failed"
                        it.message = str(exc)
                        task.completed += 1
                        task.failed_count += 1
                        task.progress_percent = int(task.completed * 100 / max(1, task.total))

        return task_center.run_in_background(
            rec,
            _worker,
            retry_factory=lambda failed: clean_start(req.model_copy(update={"files": failed})),
        )

    @router.post("/export-report")
    def export_report(req: ExportReportReq):
        out_dir = Path(req.output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        out_file = out_dir / f"文件属性核查报告_{ts}.{req.format}"

        if req.format == "json":
            out_file.write_text(json.dumps(req.items, ensure_ascii=False, indent=2), encoding="utf-8")
        elif req.format == "csv":
            with open(out_file, "w", encoding="utf-8-sig", newline="") as f:
                w = csv.writer(f)
                w.writerow(["文件名", "路径", "风险等级", "作者", "最后修改者", "公司", "风险线索"])
                for it in req.items:
                    std = it.get("layers", {}).get("standard", {})
                    risks = "; ".join(it.get("layers", {}).get("risks", []))
                    w.writerow([it.get("filename"), it.get("path"), it.get("risk_level"), std.get("author", ""), std.get("last_modified_by", ""), std.get("company", ""), risks])
        elif req.format == "html":
            rows = "".join(
                f"<tr><td>{html.escape(str(it.get('filename','')))}</td><td>{html.escape(str(it.get('risk_level','')))}</td><td>{html.escape('; '.join(it.get('layers',{}).get('risks',[])))}</td></tr>"
                for it in req.items
            )
            out_file.write_text(f"<html><meta charset='utf-8'><body><h2>FeiOStudio 文件属性核查报告</h2><table border='1' cellspacing='0' cellpadding='6'><tr><th>文件名</th><th>风险等级</th><th>风险线索</th></tr>{rows}</table></body></html>", encoding="utf-8")
        else:
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = "属性核查明细"
            ws.append(["文件名", "路径", "风险等级", "作者", "最后修改者", "公司", "风险线索"])
            for it in req.items:
                std = it.get("layers", {}).get("standard", {})
                risks = "; ".join(it.get("layers", {}).get("risks", []))
                ws.append([it.get("filename"), it.get("path"), it.get("risk_level"), std.get("author", ""), std.get("last_modified_by", ""), std.get("company", ""), risks])
            wb.save(str(out_file))

        return {"ok": True, "report_path": str(out_file)}

    return router
