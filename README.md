<p align="center">
  <img src="assets/lazybuddy.svg" alt="LazyBuddy" width="96" height="96">
</p>

<h1 align="center">LazyBuddy</h1>

<p align="center"><strong>摸鱼，也要有个搭子。</strong><br>你的 Windows 桌面摸鱼搭子，喜欢什么就装什么。</p>

<p align="center">
  <a href="https://github.com/LazyBuddyDev/LazyBuddy/releases/tag/v1.0.18"><img src="https://img.shields.io/badge/release-v1.0.18-24745a?style=flat-square" alt="版本 1.0.18"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20x64-5869e8?style=flat-square" alt="Windows x64">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-24745a?style=flat-square" alt="MIT License"></a>
  <a href="https://github.com/LazyBuddyDev/LazyBuddy/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/LazyBuddyDev/LazyBuddy/checks.yml?branch=main&style=flat-square&label=checks" alt="构建检查状态"></a>
</p>

<p align="center">
  <a href="https://lazybuddydev.github.io/LazyBuddy/"><strong>下载 Windows 版</strong></a> ·
  <a href="https://github.com/LazyBuddyDev/LazyBuddy/releases/tag/v1.0.18">发布说明</a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="https://github.com/LazyBuddyDev/LazyBuddy/issues">反馈问题</a>
</p>

---

用快捷键呼出 LazyBuddy，看看新闻、短剧、小说或 B 站视频。忙起来时把窗口贴边收起。

## 为什么用 LazyBuddy

| | |
| --- | --- |
| **按需安装** | 各项功能独立安装、更新和卸载，所需运行时由应用统一管理。 |
| **随手可用** | 托盘、全局快捷键、窗口置顶与左右贴边收起。 |
| **安静待命** | 切换功能时保留页面状态，非当前页面暂停任务，隐藏或收起时安静待命。 |
| **调成你的样子** | 浅深主题、背景与卡片透明度、快捷键设置。 |
| **开源可接入** | Tauri 2 / Svelte 5 / Rust 宿主，功能服务独立，通过明确 API 接入。 |

## 下载与开始使用

**[前往下载页 →](https://lazybuddydev.github.io/LazyBuddy/)**　或直接下载 **[Windows x64 安装程序](https://github.com/LazyBuddyDev/LazyBuddy/releases/download/v1.0.18/LazyBuddy-Setup-windows-x86_64.exe)**。

1. 运行 EXE 安装向导，选择新的安装目录。界面需要 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/#download-section)，基础宿主不需要 Python、Go 或媒体 SDK。
2. 在「功能」中按需安装新闻速览、红果短剧、小说阅读或 B 站视频，从左上角菜单切换。小说支持本地 TXT、EPUB 和在线阅读。B 站支持扫码登录、搜索、推荐、关注动态和选集。
3. 在设置中调整外观与快捷键。窗口的「×」隐藏到托盘；彻底退出使用托盘菜单中的「退出」。

仅支持 **Windows x64**。首次安装用 EXE，ZIP 供应用内部更新。1.0.7 及更早版本需先退出并[卸载原宿主](docs/uninstall.md)，再手动安装新版一次。默认保留设置、账号与共享模块。

红果部分短剧曾出现取源失败，仍待复现。已知限制见[发布说明](https://github.com/LazyBuddyDev/LazyBuddy/releases/tag/v1.0.18)。

## 从源码运行

准备 Rust/MSVC、Windows SDK、Node.js 24 和 WebView2 Runtime，然后在仓库根目录运行统一入口：

```bash
./start.bat
```

仅构建加 `-BuildOnly`，发布构建加 `-Release`。脚本会正常退出目标实例，构建失败时不会启动旧程序。参数与开发包用法见[构建与 CLI](docs/cli.md)。

## 文档与参与

| 入口 | 内容 |
| --- | --- |
| [文档导航](docs/README.md) | 安装、开发、测试与分发的完整入口 |
| [架构](docs/architecture.md) · [模块契约](docs/module-api.md) | 宿主边界、模块生命周期与服务接入 |
| [UI 规范](docs/ui-guidelines.md) · [定向测试](docs/testing.md) | 公共交互和验证方式 |
| [维护指南](AGENTS.md) | 开始贡献前阅读的长期协作规范 |
| [GitHub Issues](https://github.com/LazyBuddyDev/LazyBuddy/issues) | 报告问题、讨论需求 |

当前功能服务各自维护业务实现、依赖和文档：[news-service](https://github.com/LazyBuddyDev/news-service) · [hongguo-service](https://github.com/LazyBuddyDev/hongguo-service) · [reader-service](https://github.com/LazyBuddyDev/reader-service) · [bilibili-service](https://github.com/LazyBuddyDev/bilibili-service)。

## 许可

自有代码采用 [MIT License](LICENSE)，Copyright © 2026 Leager。第三方组件保留原许可。
