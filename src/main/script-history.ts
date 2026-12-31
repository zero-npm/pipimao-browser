import type { WebContents } from "electron";
export function navigateHistory(
  c: WebContents,
  offset: number,
  timeout: number,
  signal: AbortSignal,
): Promise<string> {
  if (signal.aborted) return Promise.reject(Error("脚本已停止"));
  if (!c.navigationHistory.canGoToOffset(offset))
    return Promise.reject(
      Error(offset < 0 ? "没有可后退的记录" : "没有可前进的记录"),
    );
  const target = c.navigationHistory.getActiveIndex() + offset;
  return new Promise((resolve, reject) => {
    let settled = false,
      requested = false;
    const clean = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      c.removeListener("did-finish-load", loaded);
      c.removeListener("did-navigate-in-page", inPage);
      c.removeListener("did-fail-load", failed);
      c.removeListener("destroyed", destroyed);
      c.removeListener("render-process-gone", destroyed);
      c.removeListener("will-prevent-unload", prevented);
    };
    const finish = (error?: Error, stop = false) => {
      if (settled) return;
      settled = true;
      clean();
      if (stop && requested && !c.isDestroyed()) c.stop();
      error ? reject(error) : resolve(offset < 0 ? "后退完成" : "前进完成");
    };
    const abort = () => finish(Error("脚本已停止"), true),
      destroyed = () => finish(Error("网页已关闭或进程退出"));
    const loaded = () => {
      if (requested && c.navigationHistory.getActiveIndex() === target)
        finish();
    };
    const inPage = (_e: Electron.Event, _url: string, main: boolean) => {
      if (main) loaded();
    };
    const failed = (
      _e: Electron.Event,
      code: number,
      _desc: string,
      _url: string,
      main: boolean,
    ) => {
      if (requested && main && code !== -3) finish(Error("历史页面加载失败"));
    };
    const prevented = (e: Electron.Event) => {
      if (!e.defaultPrevented) finish(Error("页面阻止历史导航"));
    };
    const timer = setTimeout(
      () => finish(Error("历史页面加载超时"), true),
      timeout,
    );
    signal.addEventListener("abort", abort, { once: true });
    c.on("did-finish-load", loaded);
    c.on("did-navigate-in-page", inPage);
    c.on("did-fail-load", failed);
    c.on("destroyed", destroyed);
    c.on("render-process-gone", destroyed);
    c.on("will-prevent-unload", prevented);
    requested = true;
    try {
      c.navigationHistory.goToIndex(target);
    } catch {
      finish(Error("无法执行历史导航"));
    }
  });
}
