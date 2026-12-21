# FeiOStudio 一键构建脚本：同步产出绿色便携版 (--onedir 秒开) + 增量热更新包 + NSIS 全量安装包
# 可选参数：-PortableOnly 仅编译绿色便携包（跳过 NSIS 压缩，适合本地快速验收）
param([switch]$PortableOnly)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$PkgJson = Get-Content "$Root\frontend\package.json" -Raw | ConvertFrom-Json
$Version = $PkgJson.version

Write-Host "=== [1/4] 打包 Python 便携引擎 (--onedir 秒开) ===" -ForegroundColor Cyan
Set-Location "$Root\backend"
.\.venv\Scripts\pyinstaller.exe --noconfirm --clean --onedir --noconsole `
  --name feio-engine `
  --icon "$Root\frontend\src-tauri\icons\icon.ico" `
  --exclude-module onnxruntime `
  --exclude-module pymupdf4llm `
  --exclude-module pymupdf_layout `
  --exclude-module pytest `
  --exclude-module tkinter `
  --collect-submodules pyhanko `
  --collect-submodules pyhanko_certvalidator `
  --collect-data docx `
  --collect-data tzdata `
  run_engine.py
if ($LASTEXITCODE -ne 0) { throw "PyInstaller 打包失败，退出码：$LASTEXITCODE" }

Write-Host "=== [1.5/4] 引擎产物无损瘦身（移除未用的 ONNX 模型、静态库与重复视频 DLL） ===" -ForegroundColor Cyan
$EngineInternal = "$Root\backend\dist\feio-engine\_internal"
$BeforeMB = [math]::Round(((Get-ChildItem "$Root\backend\dist\feio-engine" -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB, 2)
$PrunePatterns = @(
  "$EngineInternal\cv2\opencv_videoio_ffmpeg*.dll"
)
foreach ($pat in $PrunePatterns) {
  Get-Item $pat -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
}
Get-ChildItem "$EngineInternal\pymupdf" -Recurse -File -Include *.onnx,*.lib -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
Get-ChildItem $EngineInternal -Recurse -File -Include *.pdb -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
$AfterMB = [math]::Round(((Get-ChildItem "$Root\backend\dist\feio-engine" -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB, 2)
Write-Host "引擎瘦身完成：$BeforeMB MB -> $AfterMB MB（节省 $([math]::Round($BeforeMB - $AfterMB, 2)) MB）" -ForegroundColor Green

$LocalBranding = "$Root\branding.local.json"
$LocalAuthor = ""
if (Test-Path $LocalBranding) {
  Copy-Item $LocalBranding "$Root\backend\dist\feio-engine\branding.local.json" -Force
  try { $LocalAuthor = ((Get-Content $LocalBranding -Raw -Encoding utf8 | ConvertFrom-Json).author + "").Trim() } catch {}
}

Write-Host "=== [2/4] 构建 Tauri Release 主程序$(if(-not $PortableOnly){'与 NSIS 安装包'}) (v$Version) ===" -ForegroundColor Cyan
Set-Location "$Root\frontend"
$TauriArgs = if ($PortableOnly) { @("tauri", "build", "--no-bundle") } else { @("tauri", "build", "--bundles", "nsis") }
if ($LocalAuthor) {
  $TmpTauriCfg = Join-Path $env:TEMP "feio_tauri_branding.json"
  @{ app = @{ windows = @(@{ title = "飞鸥办公助手 v$Version ($LocalAuthor)" }) } } | ConvertTo-Json -Depth 5 | Set-Content -Path $TmpTauriCfg -Encoding utf8
  try {
    & npx @TauriArgs --config $TmpTauriCfg
    if ($LASTEXITCODE -ne 0) { throw "Tauri 构建失败，退出码：$LASTEXITCODE" }
  } finally {
    Remove-Item $TmpTauriCfg -Force -ErrorAction SilentlyContinue
  }
} else {
  & npx @TauriArgs
  if ($LASTEXITCODE -ne 0) { throw "Tauri 构建失败，退出码：$LASTEXITCODE" }
}

Write-Host "=== [3/4] 组装绿色便携目录版与增量热更新包 ===" -ForegroundColor Cyan
$PortDir = "$Root\release\FeiOStudio_Portable"
if (Test-Path $PortDir) { Remove-Item $PortDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path "$PortDir\engine","$PortDir\bin" | Out-Null
Copy-Item "$Root\frontend\src-tauri\target\release\feio-studio.exe" "$PortDir\FeiOStudio.exe" -Force
Copy-Item "$Root\backend\dist\feio-engine\*" "$PortDir\engine\" -Recurse -Force
if (Test-Path "$Root\bin\ffmpeg.exe") { Copy-Item "$Root\bin\ffmpeg.exe" "$PortDir\bin\" -Force }
if (Test-Path "$Root\bin\ffprobe.exe") { Copy-Item "$Root\bin\ffprobe.exe" "$PortDir\bin\" -Force }

if (-not $PortableOnly) {
  $PatchZip = "$Root\release\patch_$Version.zip"
  if (Test-Path $PatchZip) { Remove-Item $PatchZip -Force }
  Compress-Archive -Path "$PortDir\FeiOStudio.exe","$PortDir\engine" -DestinationPath $PatchZip -CompressionLevel Optimal

  Write-Host "=== [4/4] 归档 NSIS 安装包 ===" -ForegroundColor Cyan
  $NsisSrc = Get-ChildItem "$Root\frontend\src-tauri\target\release\bundle\nsis\*-setup.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if ($NsisSrc) {
    $NsisDst = "$Root\release\FeiOStudio_Setup_$Version.exe"
    Copy-Item $NsisSrc.FullName $NsisDst -Force
    Write-Host "NSIS 安装包已生成：$NsisDst" -ForegroundColor Green
  }
}

Write-Host "=== 构建全部完成：便携版($PortDir) ===" -ForegroundColor Green
