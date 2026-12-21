# bin 目录说明

本目录存放视频压缩/水印所需的 FFmpeg 组件：

- `ffmpeg.exe`
- `ffprobe.exe`

由于单个文件约 100 MB，超过 GitHub 单文件 100 MB 限制，**未纳入 Git 仓库**。

## 获取方式
1. 从 FFmpeg 官方推荐的 Windows 构建（如 https://www.gyan.dev/ffmpeg/builds/ 的 release full 版本）下载压缩包；
2. 解压后将 `bin` 目录下的 `ffmpeg.exe`、`ffprobe.exe` 复制到本目录；
3. 运行 `scripts/release.ps1` 时会自动检查这两个文件是否存在，缺失将中止构建。
