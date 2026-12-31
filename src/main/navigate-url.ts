import type { WebContents } from "electron";
import type { NavigateUrlStep } from "../shared/scripts.ts";
import { normalizeScriptUrl } from "../shared/navigation.ts";
export async function navigateUrl(
  c: WebContents,
  step: NavigateUrlStep,
  timeoutMs: number,
  signal: AbortSignal,
  search: "baidu" | "bing" | "google" = "baidu",
  loadOptions?: Electron.LoadURLOptions,
): Promise<string> {
  if (signal.aborted) throw Error("脚本已停止");
  if (c.isDestroyed()) throw Error("目标标签已关闭");
  const url = normalizeScriptUrl(step.url, c.getURL(), search);
  return new Promise((resolve, reject) => {
    let settled = false,
      requested = false,
      started = false;
    const clean = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      c.removeListener("destroyed", destroyed);
      c.removeListener("render-process-gone", crashed);
      c.removeListener("did-navigate", navigated);
      c.removeListener("did-start-navigation", start);
      c.removeListener("will-prevent-unload", prevented);
    };
    const finish = (error?: Error, stop = false) => {
      if (settled) return;
      settled = true;
      clean();
      if (stop && requested && !c.isDestroyed()) c.stop();
      if (error) reject(error);
      else resolve("已进入目标网址，页面导航完成");
    };
    const abort = () => finish(Error("脚本已停止"), true);
    const destroyed = () => finish(Error("目标标签已关闭"));
    const crashed = () => finish(Error("网页进程已退出，跳转失败"));
    const start = (
      event: Electron.Event & { isMainFrame?: boolean },
      _url?: string,
      _sameDocument?: boolean,
      main?: boolean,
    ) => {
      if (requested && (main ?? event.isMainFrame)) started = true;
    };
    const navigated = (
      _event: Electron.Event,
      _url: string,
      status: number,
    ) => {
      if (started && status >= 400)
        finish(Error(`进入网址返回 HTTP ${status}`));
    };
    const prevented = (event: Electron.Event) => {
      if (requested && !event.defaultPrevented)
        finish(Error("页面阻止跳转，请先处理未保存内容"));
    };
    const timer = setTimeout(
      () => finish(Error(`进入网址等待 ${timeoutMs} 毫秒后超时`), true),
      timeoutMs,
    );
    signal.addEventListener("abort", abort, { once: true });
    c.on("destroyed", destroyed);
    c.on("render-process-gone", crashed);
    c.on("did-navigate", navigated);
    c.on("did-start-navigation", start);
    c.on("will-prevent-unload", prevented);
    if (signal.aborted) {
      abort();
      return;
    }
    if (c.isDestroyed()) {
      destroyed();
      return;
    }
    requested = true;
    try {
      // loadURL's own promise identifies this navigation, including same-document URLs.
      // An ERR_ABORTED from the previous page cannot complete or fail this operation.
      void c.loadURL(url, loadOptions).then(
        () => finish(),
        () => finish(Error("目标网址加载失败")),
      );
    } catch {
      finish(Error("无法启动网址跳转"));
    }
  });
}
