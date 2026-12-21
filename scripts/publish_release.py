"""
FeiOStudio 一键发版与云服务器在线更新部署脚本
读取本地私有 .env.deploy（已加入 .gitignore），自动计算 SHA-256、生成 latest.json 并上传至 103.45.143.208:19080。
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
from datetime import datetime
from pathlib import Path

import paramiko


def load_env(env_path: Path) -> dict[str, str]:
    cfg: dict[str, str] = {}
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        cfg[k.strip()] = v.strip()
    return cfg


def _atomic_upload(sftp: paramiko.SFTPClient, local_path: Path, remote_dir: str, final_name: str) -> None:
    """严格原子化上传：先上传 .tmp 临时文件，校验字节大小一致后再原子改名为正式文件，杜绝半截包。"""
    tmp_remote = f"{remote_dir}/{final_name}.tmp"
    final_remote = f"{remote_dir}/{final_name}"
    sftp.put(str(local_path), tmp_remote)
    remote_stat = sftp.stat(tmp_remote)
    if remote_stat.st_size != local_path.stat().st_size:
        raise RuntimeError(f"远端文件大小不一致：{final_name}")
    sftp.posix_rename(tmp_remote, final_remote)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def ensure_server_service(ssh: paramiko.SSHClient, remote_dir: str, http_port: int) -> None:
    setup_cmd = f"""
set -e
mkdir -p {remote_dir}
cat > /etc/systemd/system/feio-updater.service << 'EOF'
[Unit]
Description=FeiOStudio Online Update Static Server
After=network.target

[Service]
Type=simple
WorkingDirectory={remote_dir}
ExecStart=/usr/bin/python3 -m http.server {http_port} --bind 0.0.0.0
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable feio-updater.service
systemctl restart feio-updater.service
# 放行防火墙端口（若启用 ufw 或 firewalld）
if command -v ufw >/dev/null 2>&1; then ufw allow {http_port}/tcp || true; fi
if command -v firewall-cmd >/dev/null 2>&1; then firewall-cmd --permanent --add-port={http_port}/tcp || true; firewall-cmd --reload || true; fi
systemctl is-active feio-updater.service
"""
    _, stdout, stderr = ssh.exec_command(setup_cmd)
    out = stdout.read().decode("utf-8", errors="ignore").strip()
    err = stderr.read().decode("utf-8", errors="ignore").strip()
    print("SERVER_SETUP_OUT:", out)
    if err:
        print("SERVER_SETUP_ERR:", err)


def publish(
    version: str = "1.0.0",
    notes: str = "FeiOStudio 飞鸥办公助手正式版发布",
    patch_file: str = "",
    installer_file: str = "",
) -> None:
    root = Path(__file__).resolve().parents[1]
    env = load_env(root / ".env.deploy")
    host = env["DEPLOY_HOST"]
    port = int(env["DEPLOY_PORT"])
    user = env["DEPLOY_USER"]
    pwd = env["DEPLOY_PASS"]
    http_port = int(env.get("UPDATE_HTTP_PORT", "19080"))
    remote_dir = env.get("REMOTE_UPDATE_DIR", "/opt/feio-updates")

    ssh = paramiko.SSHClient()
    ssh.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    ssh.connect(hostname=host, port=port, username=user, password=pwd, timeout=15)
    try:
        ensure_server_service(ssh, remote_dir, http_port)
        sftp = ssh.open_sftp()
        try:
            manifest = {
                "version": version,
                "pub_date": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                "notes": notes,
                "force_update": False,
                "patch_package": None,
                "full_installer": None,
            }
            # 1. 严格先上传程序本体（临时文件 -> 原子改名），完全就绪后再更新 latest.json
            if patch_file and os.path.isfile(patch_file):
                pf = Path(patch_file)
                remote_name = f"FeiOStudio_{version}_{pf.name}"
                _atomic_upload(sftp, pf, remote_dir, remote_name)
                manifest["patch_package"] = {
                    "url": f"http://{host}:{http_port}/{remote_name}",
                    "sha256": sha256_file(pf),
                    "size_mb": round(pf.stat().st_size / 1024 / 1024, 2),
                }

            if installer_file and os.path.isfile(installer_file):
                inf = Path(installer_file)
                remote_inst = f"FeiOStudio_Setup_{version}.exe"
                _atomic_upload(sftp, inf, remote_dir, remote_inst)
                manifest["full_installer"] = {
                    "url": f"http://{host}:{http_port}/{remote_inst}",
                    "sha256": sha256_file(inf),
                    "size_mb": round(inf.stat().st_size / 1024 / 1024, 2),
                }

            # 2. 最后一步才原子上传 latest.json，确保客户端一旦检测到更新即可 100% 完整下载
            local_manifest = root / "release" / "latest.json"
            local_manifest.parent.mkdir(parents=True, exist_ok=True)
            local_manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
            _atomic_upload(sftp, local_manifest, remote_dir, "latest.json")
            print("PUBLISHED_MANIFEST_OK:", f"http://{host}:{http_port}/latest.json")
        finally:
            sftp.close()
    finally:
        ssh.close()


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("version", nargs="?", default="1.0.0")
    parser.add_argument("patch_file", nargs="?", default="")
    parser.add_argument("--notes", default="")
    parser.add_argument("--notes-file", default="")
    parser.add_argument("--installer", default="")
    args = parser.parse_args()
    notes_text = args.notes
    if args.notes_file and os.path.isfile(args.notes_file):
        notes_text = Path(args.notes_file).read_text(encoding="utf-8").strip()
    if not notes_text:
        notes_text = f"FeiOStudio 飞鸥办公助手 v{args.version} 正式发布"
    publish(version=args.version, notes=notes_text, patch_file=args.patch_file, installer_file=args.installer)
