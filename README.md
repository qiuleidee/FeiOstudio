# FeiOStudio（飞鸥办公助手）— By.邱磊

六合一全能本地离线办公与文档处理工作台，纯本地运行（合同、标书、发票、内部资料绝不出本机），支持跨模块「处理完一键发送到下一模块」与云服务器在线无缝更新。

## 六大核心功能模块
1. **骑缝与电子签章**：支持 PDF / Word（`.docx` 纯 Python 原生渲染）/ 图片、物理毫米精确换算、常规/奇偶/双面交替骑缝章、多印章图层与「同步全页 / 仅当前页」切换、智能红/蓝/黑章抠图、正片叠底、三级防篡改、数字签名与 AES-256 加密。
2. **白板与纸质文档扫描增强**：动态分辨率自适应去反光去阴影、高斯自适应二值化、笔画微调与抗锯齿、交互式橡皮擦、一键合并为多页 PDF。
3. **多格式文件属性核查与隐私脱敏**：覆盖 Office 新旧版 / PDF / 图片 / `.lnk` / ZIP-RAR-7Z 四层元数据体检、标书同源雷同聚类、无损脱敏与时间戳修改、自动二次复核与报告导出。
4. **电子发票批量打印助手**：聚焦纯打印拼版，支持 PDF / OFD / 图片 / ZIP 自动解包、每页 1/2/4 张 A4 实时拖拽拼版、虚线裁剪线与高清导出打印。
5. **全能媒体与文档极限压缩**：共享 `bin/ffmpeg.exe`，支持视频 2-Pass/CRF 压缩、PDF 目标体积二分搜索自适应压缩、保留彩色公章、左右对比预览与图片压缩。
6. **图片 / 视频 / PDF 全能批量水印**：多图层文字/图片水印、动态变量、2× 超采样描边与圆角底色、3×3 九宫格定位与砖墙交错无缝旋转平铺。

## 特色系统能力
- **跨模块一键流转接力**：每个模块底部均提供「处理完自动发送到 →」事前下拉接力菜单与事后一键转发菜单。
- **绿色便携目录版（`--onedir` 秒开）**：位于 `release/FeiOStudio_Portable/`，双击 `FeiOStudio.exe` 秒级启动。
- **在线无缝更新**：连接专属更新服务器 `http://103.45.143.208:19080/latest.json`，支持 SHA-256 校验与一键发版脚本 `scripts/publish_release.py`。
- **安全与备份**：支持 PBKDF2 应用访问安全锁、全局任务中心、一键清理缓存与 `.feibak` 全套配置导入导出。

## 常用工程命令
- 运行全量后端回归测试：`cd backend && .\.venv\Scripts\python.exe -m pytest -v`
- 前端类型检查与构建：`cd frontend && npm run build`
- 一键全流程发版（改版本号 → 测试 → 构建 → 原子上传 → 校验 → 打标签推送 → 清理旧版）：
  `.\scripts\release.ps1 -Version 1.0.11 -NotesFile .\docs\notes.md`
- 本地仅构建不上传：`.\scripts\release.ps1 -Version 1.0.11 -NotesFile .\docs\notes.md -SkipPublish`
- 服务器旧版本预览/清理：`.\backend\.venv\Scripts\python.exe .\scripts\server_tools.py cleanup --keep 3`（加 `--apply` 执行）
- 校验线上版本可用性：`.\backend\.venv\Scripts\python.exe .\scripts\server_tools.py verify --version 1.0.10`
