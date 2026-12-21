"""
FeiOStudio 全局异步任务中心 (S02)
统一管理 6 大业务模块的后台长耗时任务，支持跨模块状态查询、随时安全取消、
产出文件汇总（供一键发送到下一模块使用）以及退出前活跃任务防误关检测。
"""
from __future__ import annotations

import gc
import threading
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable, Optional

from app.core.diagnostics import get_logger
from app.core.storage import AppStorage


def _now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _make_running_event() -> threading.Event:
    ev = threading.Event()
    ev.set()
    return ev


@dataclass
class GlobalTaskItem:
    source_path: str
    output_path: str = ""
    status: str = "pending"  # pending | running | success | failed | cancelled
    message: str = ""
    duration_ms: int = 0
    extra: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "source_path": self.source_path,
            "output_path": self.output_path,
            "status": self.status,
            "message": self.message,
            "duration_ms": self.duration_ms,
            "extra": self.extra,
        }


@dataclass
class GlobalTaskRecord:
    task_id: str
    module: str
    title: str
    total: int
    status: str = "running"  # running | paused | completed | cancelled | failed
    completed: int = 0
    success_count: int = 0
    failed_count: int = 0
    progress_percent: int = 0
    created_at: str = field(default_factory=_now)
    finished_at: Optional[str] = None
    items: list[GlobalTaskItem] = field(default_factory=list)
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)
    pause_event: threading.Event = field(default_factory=_make_running_event, repr=False)
    retry_factory: Optional[Callable[[list[str]], dict]] = field(default=None, repr=False)
    lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def wait_if_paused(self) -> bool:
        """若任务处于暂停状态则原地等待；返回 True 表示继续，False 表示已取消。"""
        while not self.pause_event.is_set():
            if self.cancel_event.is_set():
                return False
            self.pause_event.wait(timeout=0.25)
        return not self.cancel_event.is_set()

    def maybe_gc(self, index: int, every: int = 10) -> None:
        """大批量处理时定期触发轻量内存回收，避免高分辨率图像/PDF 滞留。"""
        if index > 0 and index % every == 0:
            gc.collect()

    def to_dict(self) -> dict:
        with self.lock:
            out_files = [it.output_path for it in self.items if it.status == "success" and it.output_path]
            can_retry = bool(
                self.retry_factory is not None
                and self.failed_count > 0
                and self.status not in ("running", "paused")
            )
            return {
                "task_id": self.task_id,
                "module": self.module,
                "title": self.title,
                "status": self.status,
                "total": self.total,
                "completed": self.completed,
                "success_count": self.success_count,
                "failed_count": self.failed_count,
                "progress_percent": self.progress_percent,
                "created_at": self.created_at,
                "finished_at": self.finished_at,
                "can_retry": can_retry,
                "output_files": out_files,
                "items": [it.to_dict() for it in self.items],
            }


class GlobalTaskCenter:
    """全局异步任务管理器"""

    def __init__(self, storage: AppStorage) -> None:
        self.storage = storage
        self._tasks: dict[str, GlobalTaskRecord] = {}
        self._order: list[str] = []
        self._lock = threading.Lock()
        self._load_persisted_history()

    def _load_persisted_history(self) -> None:
        """启动时恢复最近 50 条历史任务记录（若上次中断遗留 running/paused 自动归档为 cancelled）。"""
        try:
            saved = self.storage.load_task_history(limit=50)
        except Exception:
            saved = []
        for raw in saved:
            tid = str(raw.get("task_id") or "")
            if not tid or tid in self._tasks:
                continue
            status = str(raw.get("status") or "completed")
            if status in ("running", "paused"):
                status = "cancelled"
            items = [
                GlobalTaskItem(
                    source_path=str(it.get("source_path") or ""),
                    output_path=str(it.get("output_path") or ""),
                    status=str(it.get("status") or "success"),
                    message=str(it.get("message") or ""),
                    duration_ms=int(it.get("duration_ms") or 0),
                    extra=it.get("extra") if isinstance(it.get("extra"), dict) else {},
                )
                for it in (raw.get("items") or [])[:200]
                if isinstance(it, dict)
            ]
            rec = GlobalTaskRecord(
                task_id=tid,
                module=str(raw.get("module") or "unknown"),
                title=str(raw.get("title") or "历史任务"),
                total=int(raw.get("total") or len(items)),
                status=status,
                completed=int(raw.get("completed") or len(items)),
                success_count=int(raw.get("success_count") or 0),
                failed_count=int(raw.get("failed_count") or 0),
                progress_percent=int(raw.get("progress_percent") or 100),
                created_at=str(raw.get("created_at") or _now()),
                finished_at=raw.get("finished_at"),
                items=items,
            )
            self._tasks[tid] = rec
            self._order.append(tid)

    def _persist_history(self) -> None:
        try:
            with self._lock:
                ids = list(self._order[:50])
            snaps = [self._tasks[i].to_dict() for i in ids if i in self._tasks]
            self.storage.save_task_history(snaps, limit=50)
        except Exception:
            pass

    def create_task(self, module: str, title: str, source_paths: list[str]) -> GlobalTaskRecord:
        tid = uuid.uuid4().hex[:12]
        rec = GlobalTaskRecord(
            task_id=tid,
            module=module,
            title=title,
            total=len(source_paths),
            items=[GlobalTaskItem(source_path=p) for p in source_paths],
        )
        with self._lock:
            self._tasks[tid] = rec
            self._order.insert(0, tid)
            # 最多保留最近 50 个任务记录
            if len(self._order) > 50:
                old_id = self._order.pop()
                self._tasks.pop(old_id, None)
        return rec

    def run_in_background(
        self,
        rec: GlobalTaskRecord,
        runner: Callable[[GlobalTaskRecord], None],
        retry_factory: Optional[Callable[[list[str]], dict]] = None,
    ) -> dict:
        rec.retry_factory = retry_factory

        def _wrap() -> None:
            try:
                runner(rec)
            except Exception as exc:
                try:
                    get_logger().error("任务异常终止 [%s] %s", rec.module, rec.title, exc_info=exc)
                except Exception:
                    pass
                with rec.lock:
                    rec.status = "failed"
                    rec.finished_at = _now()
                    for it in rec.items:
                        if it.status in ("pending", "running"):
                            it.status = "failed"
                            it.message = str(exc)
            finally:
                with rec.lock:
                    if rec.status in ("running", "paused"):
                        rec.status = "cancelled" if rec.cancel_event.is_set() else "completed"
                    rec.pause_event.set()
                    rec.progress_percent = 100
                    rec.finished_at = rec.finished_at or _now()
                    sample_out = next((i.output_path for i in rec.items if i.output_path), "")
                    try:
                        failed_items = [i for i in rec.items if i.status == "failed"]
                        if failed_items:
                            get_logger().warning(
                                "任务存在失败项 [%s] %s：%s",
                                rec.module,
                                rec.title,
                                "；".join(f"{i.source_path} -> {i.message}" for i in failed_items[:10]),
                            )
                    except Exception:
                        pass
                    self.storage.append_audit_log(
                        {
                            "task_id": rec.task_id,
                            "module": rec.module,
                            "title": rec.title,
                            "status": rec.status,
                            "total": rec.total,
                            "success_count": rec.success_count,
                            "failed_count": rec.failed_count,
                            "output_dir": str(sample_out),
                        }
                    )
                self._persist_history()

        t = threading.Thread(target=_wrap, daemon=True)
        t.start()
        return rec.to_dict()

    def get_task(self, task_id: str) -> Optional[dict]:
        rec = self._tasks.get(task_id)
        return rec.to_dict() if rec else None

    def list_tasks(self, limit: int = 20, module: Optional[str] = None) -> list[dict]:
        with self._lock:
            ids = list(self._order)
        res = []
        for i in ids:
            rec = self._tasks.get(i)
            if not rec:
                continue
            if module and rec.module != module:
                continue
            res.append(rec.to_dict())
            if len(res) >= limit:
                break
        return res

    def active_count(self) -> int:
        with self._lock:
            recs = list(self._tasks.values())
        return sum(1 for r in recs if r.status in ("running", "paused"))

    def pause_task(self, task_id: str) -> Optional[dict]:
        rec = self._tasks.get(task_id)
        if not rec:
            return None
        with rec.lock:
            if rec.status == "running":
                rec.status = "paused"
                rec.pause_event.clear()
        return rec.to_dict()

    def resume_task(self, task_id: str) -> Optional[dict]:
        rec = self._tasks.get(task_id)
        if not rec:
            return None
        with rec.lock:
            if rec.status == "paused":
                rec.status = "running"
                rec.pause_event.set()
        return rec.to_dict()

    def cancel_task(self, task_id: str) -> Optional[dict]:
        rec = self._tasks.get(task_id)
        if not rec:
            return None
        rec.cancel_event.set()
        rec.pause_event.set()
        return rec.to_dict()

    def retry_failed(self, task_id: str) -> Optional[dict]:
        rec = self._tasks.get(task_id)
        if not rec:
            return None
        with rec.lock:
            if rec.status in ("running", "paused"):
                raise ValueError("任务仍在执行中，无法重试")
            if rec.retry_factory is None:
                raise ValueError("该任务类型不支持单独重试失败项")
            failed_paths: list[str] = []
            seen: set[str] = set()
            for it in rec.items:
                if it.status == "failed" and it.source_path and it.source_path not in seen:
                    seen.add(it.source_path)
                    failed_paths.append(it.source_path)
            factory = rec.retry_factory
        if not failed_paths:
            raise ValueError("当前任务没有失败项可重试")
        return factory(failed_paths)
