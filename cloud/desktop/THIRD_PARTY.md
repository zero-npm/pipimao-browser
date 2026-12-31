# 第三方组件

- Electron 45.8.2：MIT，应用二进制及其 Chromium 等依赖的许可文件随 npm 安装的 runtime 保留。
- noVNC 1.7.0：MPL-2.0，未修改其源文件；薄客户端通过正常导入构建。完整对应源包：https://registry.npmjs.org/@novnc/novnc/-/novnc-1.7.0.tgz 。许可文件位于 npm 包 `docs/LICENSE*`。
- Playwright 1.66.1：Apache-2.0；React 19.3.1：MIT；ws 8.18.3：MIT；esbuild 0.28.2：MIT。
- Xvfb、x11vnc、Openbox、D-Bus、xdotool 来自基础镜像的 Ubuntu 包，相关版权与许可记录保留在镜像 `/usr/share/doc/`。

镜像复用 `cloud/deploy/seccomp_profile.json` 的受限沙箱规则，来源和最小修改说明见 `cloud/deploy/THIRD_PARTY.md`。
