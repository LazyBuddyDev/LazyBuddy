# 文档导航

[开始使用](../README.md) · [维护指南](../AGENTS.md) · [待续任务](../TASKS.md)

| 要做什么 | 说明 |
| --- | --- |
| 文件归位与方案交接 | [文件放置规范](file-layout.md) · [开发方案](file-layout.md#开发方案) |
| 预览和执行本地工作区清理 | [工作区清理](file-layout.md#工作区清理) |
| 理解宿主、模块和独立服务的边界 | [架构](architecture.md) |
| 开发一致的外观、控件和公共交互 | [UI规范](ui-guidelines.md) |
| 本地构建、启动、管理模块或调用CLI | [构建与CLI](cli.md) |
| 实现可接入的模块包与私有传输 | [宿主模块契约](module-api.md) |
| 选择局部验证入口 | [定向测试](testing.md) |
| 维护模块包与可信下载目录 | [模块分发](module-distribution.md) |
| 维护主程序更新与替换 | [应用更新](app-updates.md) |
| 构建安装向导、安装及卸载主程序 | [Windows安装与卸载](uninstall.md) |

## 服务契约

业务接口分别由[新闻服务](https://github.com/LazyBuddyDev/news-service/blob/main/docs/module-api.md)、[红果服务](https://github.com/LazyBuddyDev/hongguo-service/blob/main/docs/module-api.md)、[阅读服务](https://github.com/LazyBuddyDev/reader-service/blob/main/docs/module-api.md)及[B站服务](https://github.com/LazyBuddyDev/bilibili-service/blob/main/docs/module-api.md)维护，宿主不保留整份副本。红果的资源会话与取源约束另见[浏览器播放契约](https://github.com/LazyBuddyDev/hongguo-service/blob/main/docs/browser-playback.md)。

新增小说来源前，遵循阅读服务的[来源接入与验收规范](https://github.com/LazyBuddyDev/reader-service/blob/main/docs/module-api.md#来源接入与验收规范)，分别验证网页、App等实际接入端的免费范围与章节权限。

## 下载站点

[下载站点](https://lazybuddydev.github.io/LazyBuddy/) 使用静态 [index.html](index.html) 和 icon.svg，.nojekyll 关闭 Jekyll。发版核对 Release 安装程序链接、版本、大小和说明。

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) 从 main 分支的 /docs 发布。推送时保留完整目录，尤其是 `modules/`、`updates/` 及其签名的精确字节。
