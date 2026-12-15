[返回首页](../README.md) · [使用指南](guide.md)

# 开发与构建

Bilibili Plus 使用 Electron、React、TypeScript 和 SQLite。渲染进程通过预加载脚本调用主进程，由主进程管理网络请求、系统凭据、文件和任务队列。

## 准备环境

- Windows x64、Node.js 22.14 或兼容的更新版本、npm 和 Git。
- 构建和打包无需提前安装 FFmpeg。要测试真实转换，请在 `PATH` 中提供 `ffmpeg.exe` 和 `ffprobe.exe`，或将环境变量 `BPLUS_FFMPEG_DIR` 指向同时包含两者的目录。

## 启动

在 PowerShell 中克隆仓库并安装依赖。

```powershell
git clone https://github.com/KyanZhu/Bilibili-Plus.git
Set-Location Bilibili-Plus
npm.cmd ci
```

运行以下命令构建并启动桌面应用。

```powershell
npm.cmd start
```

## 验证

| 命令 | 检查内容 |
| --- | --- |
| `npm.cmd run check` | TypeScript 类型检查 |
| `npm.cmd test` | 本地字幕、定时任务、模型响应、任务队列及真实 FFmpeg 转换等测试 |
| `npm.cmd run build` | 编译主进程、预加载脚本和渲染进程，生成 `dist/` |
| `npm.cmd run smoke` | 运行上一次构建的 Electron 界面，验证主要操作流程 |

界面测试使用独立临时配置、示例订阅、本地模拟的模型接口和生成的音视频。截图位于 `output/playwright/`。自动化测试无需真实账号或 API 密钥。

缺少 FFmpeg 时，单元测试会跳过真实转换，界面测试则需要它来创建样例。要离线测试完整安装流程，可将 `BPLUS_FFMPEG_ARCHIVE` 指向 [Gyan Essentials 9.1](https://github.com/GyanD/codexffmpeg/releases/tag/9.1) 的原始 `.7z` 文件，再执行 `npm.cmd test`。运行 `node scripts/smoke.mjs --install-ffmpeg` 会在临时用户目录中实际下载、验证和安装该版本，再进行转换测试。

## 打包 Windows 版本

先退出正在使用构建目录的应用，再运行以下命令。

```powershell
npm.cmd run pack -- --publish never
node scripts/smoke.mjs --packaged
```

`release/` 中会生成 NSIS 安装包和 `win-unpacked/`。分发免安装版本时，完整压缩 `win-unpacked/` 的内容，包括主程序、资源和许可证。

从 v1.2.0 起，打包只额外复制 `7zip-bin` 中的 Windows x64 解压工具和 `resources/7zip/` 中的许可文件。Electron 自带的 `ffmpeg.dll` 保持原样。应用按需下载的版本和字节数在 [types.ts](../src/types.ts) 中，固定下载地址和 SHA-256 在 [media-tools.ts](../src/media-tools.ts) 中。升级时需同步核对发布方的校验值，并对新压缩包重新运行安装和转换测试。

## 代码入口

| 模块 | 源文件 |
| --- | --- |
| 主进程与进程间通信 | [main.ts](../src/main.ts)、[preload.ts](../src/preload.ts)、[types.ts](../src/types.ts) |
| 界面与任务列表 | [ui.tsx](../src/ui.tsx)、[pages.tsx](../src/pages.tsx)、[tasks.tsx](../src/tasks.tsx) |
| 任务、定时计划与存储 | [queue.ts](../src/queue.ts)、[scheduler.ts](../src/scheduler.ts)、[store.ts](../src/store.ts) |
| 字幕与缓存 | [api.ts](../src/api.ts)、[download.ts](../src/download.ts)、[cache.ts](../src/cache.ts) |
| 本地字幕选择与报告 | [library.ts](../src/library.ts)、[picker.tsx](../src/picker.tsx)、[chat.ts](../src/chat.ts)、[reports.ts](../src/reports.ts) |

提交改动前，请检查暂存区。测试使用模拟数据，避免提交真实账号、Cookie、API 密钥、应用数据库或个人下载记录。
