"""
FeiOStudio 统一版本号修改工具
用法：python scripts/bump_version.py 1.0.11
一次性同步修改 5 处版本号：
  frontend/package.json、frontend/src-tauri/Cargo.toml、frontend/src-tauri/tauri.conf.json（版本+窗口标题）、
  frontend/src/types/common.ts、backend/app/__init__.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VER_RE = re.compile(r"^\d+\.\d+\.\d+$")


def _sub_once(path: Path, pattern: str, repl: str, flags: int = 0) -> None:
    text = path.read_text(encoding="utf-8")
    new, n = re.subn(pattern, repl, text, count=1, flags=flags)
    if n != 1:
        raise RuntimeError(f"未能在 {path.relative_to(ROOT)} 中找到版本号位置")
    path.write_text(new, encoding="utf-8", newline="")


def current_version() -> str:
    return json.loads((ROOT / "frontend" / "package.json").read_text(encoding="utf-8"))["version"]


def parse(v: str) -> tuple[int, ...]:
    return tuple(int(x) for x in v.split("."))


def bump(new_ver: str) -> None:
    if not VER_RE.match(new_ver):
        raise SystemExit(f"版本号格式错误：{new_ver}（应为 X.Y.Z）")
    old = current_version()
    if parse(new_ver) <= parse(old):
        raise SystemExit(f"新版本号 {new_ver} 必须大于当前版本 {old}")

    _sub_once(ROOT / "frontend" / "package.json", r'("version"\s*:\s*")[^"]+(")', rf"\g<1>{new_ver}\g<2>")
    _sub_once(ROOT / "frontend" / "src-tauri" / "Cargo.toml", r'(?m)^(version\s*=\s*")[^"]+(")', rf"\g<1>{new_ver}\g<2>")
    conf = ROOT / "frontend" / "src-tauri" / "tauri.conf.json"
    _sub_once(conf, r'("version"\s*:\s*")[^"]+(")', rf"\g<1>{new_ver}\g<2>")
    _sub_once(conf, r'("title"\s*:\s*"[^"]*?v)\d+\.\d+\.\d+', rf"\g<1>{new_ver}")
    _sub_once(ROOT / "frontend" / "src" / "types" / "common.ts", r"(APP_VERSION\s*=\s*'v)[^']+(')", rf"\g<1>{new_ver}\g<2>")
    _sub_once(ROOT / "backend" / "app" / "__init__.py", r'(APP_VERSION\s*=\s*")[^"]+(")', rf"\g<1>{new_ver}\g<2>")
    print(f"VERSION_BUMPED: {old} -> {new_ver}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("用法：python scripts/bump_version.py <新版本号>")
    bump(sys.argv[1].strip().lstrip("vV"))
