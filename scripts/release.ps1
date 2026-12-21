# FeiOStudio 一键发版脚本（第一阶段 A3）
# 用法示例：
#   .\scripts\release.ps1 -Version 1.0.11 -NotesFile .\docs\notes\1.0.11.md
# 可选开关：
#   -SkipPublish  只构建不上传服务器（本地验证用）
#   -SkipTests    跳过自动化测试（不建议）
#   -AllowDirty   允许在有未提交改动时发版
#   -NoPush       不推送到 GitHub
#   -KeepOnServer 服务器保留的安装包数量（默认 3）
# 完整流程：预检 → 统一改版本号 → 自动化测试 → 构建引擎与 NSIS 安装包 → 产物自检
#          → 原子上传（先安装包，后 latest.json）→ 线上校验 → 更新日志 → Git 提交/打标签/推送 → 清理服务器旧版本
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [Parameter(Mandatory = $true)][string]$NotesFile,
  [switch]$SkipPublish,
  [switch]$SkipTests,
  [switch]$AllowDirty,
  [switch]$NoPush,
  [int]$KeepOnServer = 3
)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Py = "$Root\backend\.venv\Scripts\python.exe"
$Version = $Version.TrimStart('v', 'V')
$NotesPath = (Resolve-Path $NotesFile -ErrorAction SilentlyContinue)
$Installer = "$Root\release\FeiOStudio_Setup_$Version.exe"
$Bumped = $false

function Step($n, $text) { Write-Host "`n=== [$n] $text ===" -ForegroundColor Cyan }
function Check($ok, $msg) { if (-not $ok) { throw $msg } }

try {
  Step "1/9" "发版前预检"
  Set-Location $Root
  Check ($Version -match '^\d+\.\d+\.\d+$') "版本号格式错误：$Version（应为 X.Y.Z）"
  Check ($NotesPath) "找不到更新日志文件：$NotesFile"
  Check (Test-Path $Py) "未找到后端虚拟环境：$Py"
  Check (Test-Path "$Root\bin\ffmpeg.exe") "缺少 bin\ffmpeg.exe（见 bin\README.md）"
  Check (Test-Path "$Root\bin\ffprobe.exe") "缺少 bin\ffprobe.exe（见 bin\README.md）"
  if (-not $SkipPublish) { Check (Test-Path "$Root\.env.deploy") "缺少 .env.deploy 服务器配置" }
  $dirty = git status --porcelain
  if ($dirty -and -not $AllowDirty) { throw "工作区有未提交的改动，请先提交，或加 -AllowDirty" }
  Check (-not (git tag -l "v$Version")) "Git 标签 v$Version 已存在"

  Step "2/9" "统一修改版本号 -> $Version"
  & $Py "$Root\scripts\bump_version.py" $Version
  if ($LASTEXITCODE -ne 0) { throw "版本号修改失败" }
  $Bumped = $true

  if (-not $SkipTests) {
    Step "3/9" "运行自动化回归测试（后端 + 前端类型检查与构建）"
    Set-Location "$Root\backend"
    & $Py -m pytest -q
    if ($LASTEXITCODE -ne 0) { throw "后端自动化测试未通过，已中止发版" }
    Set-Location "$Root\frontend"
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "前端构建未通过，已中止发版" }
  } else {
    Write-Host "已跳过自动化测试（-SkipTests）" -ForegroundColor Yellow
  }

  Step "4/9" "构建处理引擎与 NSIS 安装包"
  Set-Location $Root
  & "$Root\scripts\build_portable.ps1"

  Step "5/9" "安装包产物自检"
  Check (Test-Path $Installer) "未生成安装包：$Installer"
  $sizeMB = [math]::Round((Get-Item $Installer).Length / 1MB, 2)
  Check ($sizeMB -gt 50) "安装包体积异常（$sizeMB MB），疑似打包不完整"
  Check (Test-Path "$Root\backend\dist\feio-engine\_internal\python313.dll") "引擎缺少 python313.dll"
  Check (Test-Path "$Root\backend\dist\feio-engine\_internal\tzdata") "引擎缺少 tzdata 时区数据"
  Write-Host "安装包：$Installer（$sizeMB MB）" -ForegroundColor Green

  if (-not $SkipPublish) {
    Step "6/9" "原子上传更新服务器（先安装包，最后 latest.json）"
    & $Py "$Root\scripts\publish_release.py" $Version --installer $Installer --notes-file $NotesPath
    if ($LASTEXITCODE -ne 0) { throw "上传服务器失败" }

    Step "7/9" "线上版本校验"
    & $Py "$Root\scripts\server_tools.py" verify --version $Version --installer $Installer
    if ($LASTEXITCODE -ne 0) { throw "线上校验未通过" }
  } else {
    Write-Host "已跳过上传（-SkipPublish）" -ForegroundColor Yellow
  }

  Step "8/9" "写入更新日志并提交 Git"
  $changelog = "$Root\docs\CHANGELOG.md"
  $notes = (Get-Content $NotesPath -Raw -Encoding utf8).Trim()
  $entry = "## v$Version（$(Get-Date -Format 'yyyy-MM-dd')）`n`n$notes`n`n"
  $old = if (Test-Path $changelog) { Get-Content $changelog -Raw -Encoding utf8 } else { "# 更新日志`n`n" }
  $marker = "# 更新日志`n`n"
  if ($old.StartsWith($marker)) { $new = $marker + $entry + $old.Substring($marker.Length) } else { $new = $marker + $entry + $old }
  [System.IO.File]::WriteAllText($changelog, $new, (New-Object System.Text.UTF8Encoding($false)))
  git add -A
  git commit -q -m "发布 v$Version"
  git tag -a "v$Version" -m "v$Version 正式版"
  if (-not $NoPush) {
    git push origin HEAD --tags
    if ($LASTEXITCODE -ne 0) { Write-Host "推送 GitHub 失败，请稍后手动执行：git push origin HEAD --tags" -ForegroundColor Yellow }
  }

  if (-not $SkipPublish) {
    Step "9/9" "清理服务器旧版本（保留最新 $KeepOnServer 个）"
    & $Py "$Root\scripts\server_tools.py" cleanup --keep $KeepOnServer --apply
  }

  Write-Host "`n发版完成：v$Version" -ForegroundColor Green
}
catch {
  Write-Host "`n发版失败：$($_.Exception.Message)" -ForegroundColor Red
  if ($Bumped) {
    Write-Host "版本号已被修改但未完成发版。如需撤销，请执行：git checkout -- frontend backend" -ForegroundColor Yellow
  }
  exit 1
}
finally {
  Set-Location $Root
}
