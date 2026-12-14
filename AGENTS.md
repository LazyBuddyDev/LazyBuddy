# LazyBuddy 维护指南

LazyBuddy 是 Windows x64 桌面宿主，唯一入口为 `apps/desktop`。按[架构](docs/architecture.md)定位源码，从[文档导航](docs/README.md)选读相关契约。[TASKS.md](TASKS.md)记录待续功能。

## 改动边界

- 宿主负责公共界面、设置、更新和 API 调度，未安装服务或可选运行时也能启动。耗时操作放在后台，设置按序原子保存，读取失败保留原文件，正常退出等待收尾。
- 业务数据、取源和解码归[独立服务](docs/README.md#服务契约)。按[模块契约](docs/module-api.md)接入。服务运行内容变化时，在所属仓库生成新版本完整包，连同缺少的精确依赖按[开发包约定](docs/cli.md#开发包与统一启动)暂存。
- 复用[公共控件](docs/ui-guidelines.md)。仅当前可见根页面工作，离页或隐藏时按[页面生命周期](docs/architecture.md#页面与生命周期)停止旧任务并隔离迟到结果。托盘、热键和应用更新独立运行。

## 构建与验证

- 用根目录 [start.bat](start.bat) 构建和启动，仅构建加 `-BuildOnly`。保留其他安装实例。开发版与安装版默认共享模块，测试隔离实例、数据目录和凭据。关闭窗口仅隐藏，收尾通过托盘退出或 `app.quit` 退出本次隔离实例。
- 新功能补单元测试。按影响范围和风险选择[验证方式](docs/testing.md)，说明实测结果与未覆盖部分。播放验收按问题核对真实帧、声音或音画同步。
- 按[文件放置规范](docs/file-layout.md)管理产物。[清理](docs/file-layout.md#工作区清理)先预览，禁止 `cargo clean` 或清空整个 `target`。`target/service-exports/` 下的独立 Git 仓库是源码，保护未推送提交，重新导出用新目录。
- 分发遵循[模块签名](docs/module-distribution.md)、[应用更新](docs/app-updates.md)和[安装卸载](docs/uninstall.md)约定。保留已发布签名端点的原始字节。
