"""
FeiOStudio 更新服务器运维工具
  校验线上版本：python scripts/server_tools.py verify --version 1.0.11 --installer release/FeiOStudio_Setup_1.0.11.exe
  预览清理计划：python scripts/server_tools.py cleanup --keep 3
  执行清理：    python scripts/server_tools.py cleanup --keep 3 --apply
清理规则：保留版本号最新的 N 个 NSIS 安装包 + latest.json 当前指向的安装包；
         删除全部旧绿色补丁包（*_patch_*.zip）与上传残留的 *.tmp。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import urllib.request
from pathlib import Path

import paramiko

ROOT = Path(__file__).resolve().parents[1]
SETUP_RE = re.compile(r"^FeiOStudio_Setup_(\d+)\.(\d+)\.(\d+)\.exe$")


def load_env() -> dict[str, str]:
    cfg: dict[str, str] = {}
    for line in (ROOT / ".env.deploy").read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            cfg[k.strip()] = v.strip()
    return cfg


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def base_url(env: dict[str, str]) -> str:
    return f"http://{env['DEPLOY_HOST']}:{env.get('UPDATE_HTTP_PORT', '19080')}"


def verify(version: str, installer: str) -> None:
    env = load_env()
    with urllib.request.urlopen(f"{base_url(env)}/latest.json", timeout=10) as resp:
        manifest = json.loads(resp.read().decode("utf-8"))
    if manifest.get("version") != version:
        raise SystemExit(f"线上版本不符：期望 {version}，实际 {manifest.get('version')}")
    inst = manifest.get("full_installer") or {}
    url = inst.get("url", "")
    req = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(req, timeout=10) as hresp:
        if hresp.status != 200:
            raise SystemExit(f"安装包不可下载：HTTP {hresp.status}")
        remote_len = int(hresp.headers.get("Content-Length", 0))
    if installer:
        p = Path(installer)
        if remote_len != p.stat().st_size:
            raise SystemExit(f"安装包大小不一致：本地 {p.stat().st_size}，线上 {remote_len}")
        if inst.get("sha256") != sha256_file(p):
            raise SystemExit("latest.json 中的 SHA-256 与本地安装包不一致")
    print(f"RELEASE_VERIFIED: v{version} {url} {round(remote_len / 1048576, 2)}MB")


def cleanup(keep: int, apply: bool) -> None:
    env = load_env()
    remote_dir = env.get("REMOTE_UPDATE_DIR", "/opt/feio-updates").rstrip("/")
    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(env["DEPLOY_HOST"], port=int(env["DEPLOY_PORT"]), username=env["DEPLOY_USER"], password=env["DEPLOY_PASS"], timeout=15)
    try:
        sftp = ssh.open_sftp()
        names = sftp.listdir(remote_dir)
        current = ""
        if "latest.json" in names:
            with sftp.open(f"{remote_dir}/latest.json", "r") as f:
                m = json.loads(f.read().decode("utf-8"))
            current = ((m.get("full_installer") or {}).get("url") or "").rsplit("/", 1)[-1]

        setups = sorted(
            [n for n in names if SETUP_RE.match(n)],
            key=lambda n: tuple(int(x) for x in SETUP_RE.match(n).groups()),  # type: ignore[union-attr]
            reverse=True,
        )
        keep_set = set(setups[:keep]) | ({current} if current else set())
        to_delete = [n for n in setups if n not in keep_set]
        to_delete += [n for n in names if "_patch_" in n and n.endswith(".zip")]
        to_delete += [n for n in names if n.endswith(".tmp")]

        freed = 0
        for n in to_delete:
            freed += sftp.stat(f"{remote_dir}/{n}").st_size or 0
        print("保留：", ", ".join(sorted(keep_set)) or "（无）")
        print("待删除：", ", ".join(to_delete) or "（无）")
        print(f"可释放：{round(freed / 1048576, 1)} MB")
        if apply:
            for n in to_delete:
                sftp.remove(f"{remote_dir}/{n}")
            print(f"CLEANUP_DONE: 已删除 {len(to_delete)} 个文件")
        else:
            print("（预览模式，未删除任何文件；加 --apply 执行）")
        sftp.close()
    finally:
        ssh.close()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("verify")
    v.add_argument("--version", required=True)
    v.add_argument("--installer", default="")
    c = sub.add_parser("cleanup")
    c.add_argument("--keep", type=int, default=3)
    c.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    if a.cmd == "verify":
        verify(a.version, a.installer)
    else:
        if a.keep < 1:
            sys.exit("--keep 至少为 1")
        cleanup(a.keep, a.apply)
