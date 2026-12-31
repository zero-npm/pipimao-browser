# 第三方来源

`seccomp_profile.json` 以 Microsoft Playwright v1.66.1 的规则为基础：
https://raw.githubusercontent.com/microsoft/playwright/v1.66.1/utils/docker/seccomp_profile.json

Playwright 项目许可证为 Apache-2.0；源仓库：
https://github.com/microsoft/playwright/tree/v1.66.1

该规则以默认拒绝为基础，允许 Chromium 建立沙箱所需的用户命名空间。项目额外允许 `chroot` 系统调用：原规则仅在容器保留 SYS_CHROOT capability 时允许该调用，而本项目 drop ALL 后，Chromium 在自己的新用户命名空间内进行 chroot 也会被外层 seccomp 拦截。此规则不向 Worker 授予宿主 SYS_CHROOT 权限，内核的 capability 检查仍生效。

运行时仍为非 root、无额外 capability，并启用 no-new-privileges；不共享宿主 IPC，也不发布浏览器调试端口。禁止以 no-sandbox、privileged 或 SYS_ADMIN 代替必要的沙箱验证。
