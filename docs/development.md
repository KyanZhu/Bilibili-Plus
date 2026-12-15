[返回首页](../README.md) · [使用指南](guide.md)

# 开发与构建

Bilibili Plus 使用 Electron、React、TypeScript 和 SQLite。渲染进程通过预加载脚本调用主进程，由主进程管理网络请求、系统凭据、文件和任务队列。

## 准备环境

- Windows x64、Node.js 22.14 或兼容的更新版本、npm 和 Git。
- 从 [FFmpeg 下载页](https://ffmpeg.org/download.html) 获取 Windows x64 静态构建。将 `ffmpeg.exe` 和 `ffprobe.exe` 放入 `resources/bin/`，并保留对应的许可证和来源说明。仓库不包含这两个二进制文件，打包时该目录会随应用一起复制。

## 启动

在 PowerShell 中克隆仓库并安装依赖。

```powershell
git clone https://github.com/KyanZhu/Bilibili-Plus.git
Set-Location Bilibili-Plus
npm.cmd ci
```

确认 FFmpeg 文件就位后，运行以下命令构建并启动桌面应用。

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

## 打包 Windows 版本

先退出正在使用构建目录的应用，再运行以下命令。

```powershell
npm.cmd run pack -- --publish never
node scripts/smoke.mjs --packaged
```

`release/` 中会生成 NSIS 安装包和 `win-unpacked/`。分发免安装版本时，完整压缩 `win-unpacked/` 的内容，包括主程序、资源和许可证。

## 代码入口

| 模块 | 源文件 |
| --- | --- |
| 主进程与进程间通信 | [main.ts](../src/main.ts)、[preload.ts](../src/preload.ts)、[types.ts](../src/types.ts) |
| 界面与任务列表 | [ui.tsx](../src/ui.tsx)、[pages.tsx](../src/pages.tsx)、[tasks.tsx](../src/tasks.tsx) |
| 任务、定时计划与存储 | [queue.ts](../src/queue.ts)、[scheduler.ts](../src/scheduler.ts)、[store.ts](../src/store.ts) |
| 字幕与缓存 | [api.ts](../src/api.ts)、[download.ts](../src/download.ts)、[cache.ts](../src/cache.ts) |
| 本地字幕选择与报告 | [library.ts](../src/library.ts)、[picker.tsx](../src/picker.tsx)、[chat.ts](../src/chat.ts)、[reports.ts](../src/reports.ts) |

提交改动前，请检查暂存区。测试使用模拟数据，避免提交真实账号、Cookie、API 密钥、应用数据库或个人下载记录。
