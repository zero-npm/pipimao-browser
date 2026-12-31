# 皮皮猫浏览器

## 下载安装

[下载最新版 Windows 安装包（EXE）和 Android 安装包（APK）](https://github.com/zero-npm/pipimao-browser/releases/latest)。在发布页的 **Assets** 中选择对应系统的文件。各版本的源码和安装包可在[历史版本](https://github.com/zero-npm/pipimao-browser/releases)查看。


Windows 桌面应用、Android 本地应用和供 iOS 浏览器访问的远程桌面共用 React 界面与脚本定义。Windows 和远程使用 Chromium，Android 使用系统 WebView。桌面和 Android 的脚本、书签及窗口配置存储在本机。

从 0.4.24 开始，同一 APK 支持 Android 9 及以上版本。雷电 Android 9 的 WebView 91 会自动使用兼容模式，可在普通网页跨页录制、点击文字和填写表单。独立账号继续使用各自的网页进程和 Cookie。依赖隔离脚本环境的高级步骤会在执行前提示所需能力。

## 本地开发

在 Windows 上使用 Node.js 22.12 或更高版本安装依赖。运行 `npm ci` 后，`npm run dev` 启动桌面应用，`npm test` 执行共享测试，`npm run typecheck` 检查类型。Android 构建需要 JDK 17 和 Android SDK 36，在本地配置 SDK 路径后运行 `android\gradlew.bat -p android :app:assembleCandidate`。远程版开发环境使用 Docker Compose，通过 `npm run cloud:up` 启动。

## 自行部署

账号服务域名使用 `browser.example.invalid` 占位。构建自己的发行版时，将桌面和 Android 账号适配层指向自己的 HTTPS 服务。远程访问密钥由部署脚本生成到本地。签名材料与构建凭据由发布者自行提供。

可选的 Egret 界面测试需要自有兼容性测试素材，测试源站由 `PIPIMAO_EGRET_TEST_ORIGIN` 指定。第三方组件说明见 [远程版依赖](cloud/desktop/THIRD_PARTY.md) 和 [容器沙箱配置](cloud/deploy/THIRD_PARTY.md)。

## 联系方式

联系作者 QQ：1198320557。Bug 反馈 QQ 群：831095482。
