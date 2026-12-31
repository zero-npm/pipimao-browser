import type { WebContents } from "electron";
import { isWebUrl } from "../shared/navigation.ts";

/** Reload once on the bound WebContents; completion belongs to a new main-frame load. */
export function reloadPage(
  c: WebContents,
  timeoutMs: number,
  signal: AbortSignal,
  reload?: () => void | Promise<unknown>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let requested = false,
      started = false,
      settled = false;
    const clean = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      c.removeListener("did-start-navigation", start);
      c.removeListener("did-finish-load", loaded);
      c.removeListener("did-fail-load", failed);
      c.removeListener("did-fail-provisional-load", failed);
      c.removeListener("did-navigate", navigated);
      c.removeListener("did-stop-loading", idle);
      c.removeListener("will-prevent-unload", prevented);
      c.removeListener("destroyed", destroyed);
      c.removeListener("render-process-gone", crashed);
    };
    const finish = (error?: Error, stop = false) => {
      if (settled) return;
      settled = true;
      clean();
      // Never stop a pre-existing load that this operation was only waiting for.
      if (stop && requested && !c.isDestroyed()) c.stop();
      if (error) reject(error);
      else resolve("已刷新网页，主页面加载完成");
    };
    const abort = () => finish(Error("脚本已停止"), true);
    const destroyed = () => finish(Error("目标标签已关闭"));
    const crashed = () => finish(Error("网页进程已退出，刷新失败"));
    const start = (
      event: Electron.Event & {
        isMainFrame?: boolean;
        isSameDocument?: boolean;
      },
      _url?: string,
      inPlace?: boolean,
      main?: boolean,
    ) => {
      if (
        requested &&
        (main ?? event.isMainFrame) &&
        !(inPlace ?? event.isSameDocument)
      )
        started = true;
    };
    const loaded = () => {
      if (started) finish();
    };
    const failed = (
      _event: Electron.Event,
      code: number,
      _description: string,
      _url: string,
      main: boolean,
    ) => {
      if (requested && main) finish(Error(`刷新加载失败（${code}）`));
    };
    const navigated = (
      _event: Electron.Event,
      _url: string,
      status: number,
    ) => {
      if (started && status >= 400) finish(Error(`刷新返回 HTTP ${status}`));
    };
    const prevented = (event: Electron.Event) => {
      // The browser's existing leave/stay confirmation runs first. Respect its result.
      if (requested && !event.defaultPrevented)
        finish(Error("页面阻止刷新，请先处理未保存内容"));
    };
    const begin = () => {
      if (settled || requested) return;
      if (signal.aborted) {
        abort();
        return;
      }
      if (c.isDestroyed()) {
        destroyed();
        return;
      }
      if (c.isLoadingMainFrame()) return;
      if (!isWebUrl(c.getURL())) {
        finish(Error("仅支持刷新 HTTP 或 HTTPS 网页"));
        return;
      }
      requested = true;
      try {
        const result=reload?reload():c.reload();
        if(result instanceof Promise)void result.catch(error=>finish(error));
      } catch {
        finish(Error("无法启动网页刷新"));
      }
    };
    const idle = () => {
      if (!requested) queueMicrotask(begin);
    };
    const timer = setTimeout(
      () => finish(Error(`刷新等待 ${timeoutMs} 毫秒后超时`), true),
      timeoutMs,
    );
    signal.addEventListener("abort", abort, { once: true });
    c.on("did-start-navigation", start);
    c.on("did-finish-load", loaded);
    c.on("did-fail-load", failed);
    c.on("did-fail-provisional-load", failed);
    c.on("did-navigate", navigated);
    c.on("did-stop-loading", idle);
    c.on("will-prevent-unload", prevented);
    c.on("destroyed", destroyed);
    c.on("render-process-gone", crashed);
    if (signal.aborted) {
      abort();
      return;
    }
    if (c.isDestroyed()) {
      destroyed();
      return;
    }
    if (!c.isLoadingMainFrame()) begin();
  });
}
