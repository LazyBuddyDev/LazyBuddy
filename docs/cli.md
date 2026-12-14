# LazyBuddy CLI 与构建

根目录 `start.bat` 先构建前端，再构建 Rust。直接用 Cargo 构建依赖已有的 `apps/desktop/dist`。

```powershell
.\start.bat -BuildOnly
.\start.bat -Release
```

默认输出在 `target/debug` 或 `target/release`；可显式设置 `CARGO_TARGET_DIR`。脚本仅在 node_modules 缺失时安装精确 npm 依赖，使用 npm.cmd。无需媒体 SDK，不自动下载业务运行时。构建前通过CLI正常退出与目标EXE路径匹配的本项目实例，等待退出后直接构建，不生成独立候选文件，不关闭其他安装实例。正常退出或构建失败时停止，不启动旧产物。`-LaunchOnly` 只启动已有新入口，`-ServicePackages <绝对目录>` 是仅限隔离实例的显式开发包入口。

构建工具与SDK按[文件放置规范](file-layout.md)由所属服务独立管理；具体准备入口见[红果服务README](https://github.com/LazyBuddyDev/hongguo-service/blob/main/README.md)，移动宿主安装位置不需要复制这些构建输入。

生产模块和全局配置位于 `%LOCALAPPDATA%/LazyBuddy`，Web 设置文件为 `web-preferences.json`。红果沿用已验证的 `%LOCALAPPDATA%/LazyBuddyShellPreview/hongguo` 与安全存储 scope `shell-preview`，避免复制或导出凭据；这是服务会话命名空间，不再表示另一套宿主入口。隔离实例的红果数据改用其独立数据目录。

同一 Windows 用户的开发版与安装版共享 `%LOCALAPPDATA%/LazyBuddy/modules` 下的注册表和 `packages/<id>/<version>/`，无需重复下载或安装构建工具链。隔离实例同时指定非默认实例名和独立绝对数据目录，目录尚不存在时也会校验真实父路径。凭据范围以 `isolated-` 开头，旧测试会话需重新登录。

```powershell
$env:LAZYBUDDY_INSTANCE='local-qa'
$env:LAZYBUDDY_DATA_DIR=(Join-Path (Get-Location) 'tmp/profiles/local-qa')
.\target\debug\lazybuddy.exe --background
```

Windows桌面宿主的开发及发布构建均使用GUI子系统，不附带控制台；构建脚本的终端退出不会结束宿主，调试输出从宿主日志或CLI读取。开机启动在当前用户登录后以`--background`驻留托盘，不自动打开主窗口；Windows可能延后执行启动项。

隔离实例跳过全局热键、自启动修改和自动更新，托盘仍可退出。`--background` 不激活内容页面。CLI 继承相同实例环境。

## 开发包与统一启动

系统设置导入的TTF保存在当前数据目录的`fonts/`，不安装到Windows。`web-preferences.json`中的`font`保存受控内容ID，`font_sizes`保存宿主用途字号覆盖；旧设置没有这些字段时沿用默认字体和字号。导入副本不依赖原文件路径，恢复系统默认保留字体库；隔离实例使用自己的数据目录。

服务运行内容变化时，在所属仓库构建新版本完整包。将功能包和缺少的精确依赖放到 `target/packages/development/<id>/<version>/module.json` 所在的版本目录，或用 `-ModulePackages <目录>` 指定同结构的根目录。暂存区不进 Git，只放准备安装的包。纯文档修改无需打包。

`start.bat` 正常退出工作区实例后，为每项功能选择最新未安装或较新版本，按依赖顺序调用 `install-local` 再启动宿主。未引用的运行时不单独安装。缺少依赖、版本冲突或循环依赖时停止。脚本不从相邻仓库加载源码，也不在在线安装失败后自动改用本地包。

`-BuildOnly` 仍会退出匹配实例，但不安装模块或启动应用。`-LaunchOnly` 跳过构建，仍应用已暂存的较新功能包。

账号设置在对应内容页的设置页签，隔离凭据不会转入生产环境。阅读模块自 1.0.4 起支持在线安装，书库副本位于数据根下的 `services/reader`，不依赖原文件，卸载模块后保留。翻页行为见[书页导航](ui-guidelines.md#长文本书页导航)。

底栏日志入口使用默认程序打开 `%LOCALAPPDATA%/LazyBuddy/logs/LB.log` 文件，而非日志目录；红果等服务只返回 API 诊断。活动文件大小、运行中轮转和重启归档由[宿主日志契约](module-api.md#宿主日志与服务诊断)统一维护。更新宿主时须配套更新本地开发模块，由唯一 BAT 入口完成。

## 功能包

卸载整个应用使用安装目录内的`uninstall.exe`，可选择是否回收已下载的共享模块；设置和账号默认保留。详见[Windows卸载](uninstall.md)。

```powershell
.\target\debug\lazybuddy-cli.exe modules list
.\target\debug\lazybuddy-cli.exe modules install-local <包含module.json的目录>
.\target\debug\lazybuddy-cli.exe modules install <ID> <HTTPS签名目录URL> <原始Ed25519公钥文件>
.\target\debug\lazybuddy-cli.exe modules uninstall <ID>
```

宿主运行时使用功能页，CLI 拒绝直接修改包。开发时先安装精确依赖，再安装功能包；红果 Web 入口要求 0.2.1 以上服务（当前分发 0.2.22）和其声明的 Python、hongguo-signer 运行时。Web 宿主不使用 media-runtime。更新/卸载会先停止对应服务并等账号事务正常收尾，包完整准备后原子激活；失败保留已安装状态。

随 EXE 提供 `module-catalog.json` 和 `app-update-source.json`，使用维护者公钥验签。不能把未签名本地包作为线上下载失败的回退。

## 宿主控制

```powershell
$request='{"version":1,"command":"status","args":{}}'
& .\target\debug\lazybuddy-cli.exe host $request
```

Web 宿主命令为 `status`、`modules.list`、`window.show`、`window.hide` 、`updates.check/apply` 和 `app.quit`。`status.data.backend` 为 `web`。旧 Iced 专属播放器/截图控制协议已移除；界面验收通过自有隔离 WebView/CDP 驱动进行。独立服务调用仍使用 `lazybuddy-cli call <ID> <JSON请求>`，不输出凭据或媒体能力 URL。
