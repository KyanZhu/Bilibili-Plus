<p align="center">
  <img src="src/logo.svg" width="76" height="76" alt="">
</p>

<h1 align="center">Bilibili Plus</h1>

<p align="center">
  按天归档 B 站字幕，用 AI 汇总多期视频，或将本地缓存离线转为 MP4。
</p>

<p align="center">
  <strong><a href="https://github.com/KyanZhu/Bilibili-Plus/releases/download/v1.1.2/Bilibili-Plus-Setup-1.1.2.exe">下载安装版（EXE）</a></strong>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <strong><a href="https://github.com/KyanZhu/Bilibili-Plus/releases/download/v1.1.2/Bilibili-Plus-1.1.2-win-x64-Portable.zip">下载免安装版（ZIP）</a></strong>
</p>

<p align="center">
  Windows x64 &nbsp;·&nbsp; <a href="https://github.com/KyanZhu/Bilibili-Plus/releases/tag/v1.1.2">v1.1.2 发布说明</a> &nbsp;·&nbsp; <a href="docs/guide.md">使用指南</a> &nbsp;·&nbsp; <a href="https://github.com/KyanZhu/Bilibili-Plus/issues">问题反馈</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/subscriptions-dark.png">
    <img src="docs/images/subscriptions-light.png" alt="每日订阅界面，显示五位 UP 主的分组、更新状态和一份已生成的合集总结" width="100%">
  </picture>
</p>

## 主要功能

| 功能 | 使用场景 | 输出 |
| --- | --- | --- |
| [每日订阅](docs/guide.md#每日订阅) | 按分组定时更新多位 UP 主的字幕，或按发布日期补齐往期内容 | 每天一份 TXT 合集 |
| [批量下载](docs/guide.md#字幕下载) | 按视频链接、UP 主或合集下载字幕，保留各分 P 的内容 | JSON、ASS，可选 TXT |
| [AI 总结](docs/guide.md#ai-总结) | 跨日期勾选本地字幕，用一次模型请求整理多期视频的共识与分歧 | 附来源的 Markdown 报告 |
| [缓存转换](docs/guide.md#缓存转换) | 直接封装已有音视频轨道，无需重新编码，保留原始缓存 | MP4，可选同名字幕 |

## 快速开始

1. 运行安装包，或完整解压 ZIP 后双击 `Bilibili Plus.exe`。两个版本均已包含 FFmpeg。
2. 打开 **字幕下载 → 链接批量下载**，每行粘贴一个 BV 号或视频链接。想把多条字幕合成一个文本文件，可将「纯文本」设为「逐条生成并汇总」。
3. 点击 **开始下载**。完成后，在 **任务中心** 点击文件夹图标即可查看结果。默认字幕目录位于 Windows「下载」下的 `Bilibili Plus` 文件夹。

部分字幕需要登录。复制自己的 B 站 Cookie 后，点击左下角「从剪贴板导入 Cookie」。下载字幕和转换缓存都无需配置 AI。

## 把几期视频合成一份笔记

以拍摄双子座流星雨为例。把讲解星座定位、流星辐射点和快门设置的三期视频放进同一份报告，就能对照目视观测和相机拍摄各自需要做的准备。点击来源中的 BV 号可回看原视频。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/report-dark.png">
    <img src="docs/images/report-light.png" alt="合集报告示例，对照目视观测和相机拍摄的准备工作，并列出三条视频来源" width="680">
  </picture>
  <br>
  <sub>截图中的账号、视频和报告均为示例。</sub>
</p>

在「设置」中连接自己的 OpenAI 兼容接口后，即可从「每日订阅」或「字幕下载」中选择已有字幕，无需重新下载。[查看配置与选片步骤 →](docs/guide.md#ai-总结)

> [!NOTE]
> 生成总结会将所选字幕和视频信息发送给你配置的模型服务，可能产生费用。B 站 Cookie 不参与模型请求。请只使用可信的服务，并在反馈问题前移除密钥和个人信息。

## 下载与支持

- [所有版本](https://github.com/KyanZhu/Bilibili-Plus/releases) · 当前 Windows 版本未签名，可使用 [SHA-256 校验值](https://github.com/KyanZhu/Bilibili-Plus/releases/download/v1.1.2/SHA256SUMS.txt) 核对文件。
- [使用指南](docs/guide.md) · [常见问题](docs/guide.md#常见问题) · [从源码构建](docs/development.md)
- [提交问题](https://github.com/KyanZhu/Bilibili-Plus/issues/new) · 请附上应用版本、操作步骤和错误提示。

Bilibili Plus 是独立开发的第三方工具，与哔哩哔哩官方无关联。请仅处理你有权访问和保存的内容。
