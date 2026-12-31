import { BrowserWindow, ipcMain, session } from "electron";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { bounded } from "./click-text.ts";
export async function executePlugin(
  plugin: { code: string; filePath: string },
  argument: string,
  timeout: number,
  signal: AbortSignal,
  call: (
    method: string,
    payload: any,
    remaining: number,
    signal: AbortSignal,
  ) => Promise<unknown>,
) {
  const own = new AbortController(),
    abort = () => own.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) own.abort();
  const channel = "pipimao-plugin:" + randomUUID(),
    sandbox = session.fromPartition("plugin-" + randomUUID());
  sandbox.setPermissionCheckHandler(() => false);
  sandbox.setPermissionRequestHandler((_c, _p, callback) => callback(false));
  sandbox.webRequest.onBeforeRequest((details, callback) =>
    callback({
      cancel:
        !details.url.startsWith("data:") && !details.url.startsWith("about:"),
    }),
  );
  sandbox.on("will-download", (e) => e.preventDefault());
  const host = new BrowserWindow({
    show: false,
    width: 32,
    height: 32,
    skipTaskbar: true,
    webPreferences: {
      session: sandbox,
      preload: path.join(__dirname, "plugin.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      additionalArguments: ["--pipimao-plugin-channel=" + channel],
    },
  });
  host.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  host.webContents.on("will-navigate", (e) => e.preventDefault());
  const deadline = Date.now() + timeout;
  let calls = 0,
    chain = Promise.resolve<unknown>(undefined);
  ipcMain.handle(channel, (e, method, payload) => {
    if (
      e.sender !== host.webContents ||
      own.signal.aborted ||
      Date.now() >= deadline ||
      ++calls > 1000 ||
      !["getText", "clickText", "submitForm", "navigate", "delay", "legacy"].includes(
        method,
      )
    )
      throw Error("插件请求已拒绝");
    chain = chain.then(() => {
      if (own.signal.aborted || Date.now() >= deadline)
        throw Error("插件已停止或超时");
      return call(
        method,
        payload,
        Math.max(1, deadline - Date.now()),
        own.signal,
      );
    });
    return chain;
  });
  try {
    await bounded(
      host.loadURL(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(
            "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-eval' 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><title>皮皮猫插件沙箱</title>",
          ),
      ),
      deadline,
      own.signal,
    );
    await bounded(
      host.webContents.executeJavaScript(
        `(async(api,argument)=>{"use strict";\n${plugin.code}\n})(window.pluginApi,${JSON.stringify(argument)})`,
      ),
      deadline,
      own.signal,
    );
    await bounded(chain, deadline, own.signal);
    return "插件执行完成";
  } catch (error) {
    throw Error(
      signal.aborted ? "脚本已停止" : "插件执行失败或超时；未自动重试："+String((error as Error).message).slice(0,1000),
    );
  } finally {
    own.abort();
    ipcMain.removeHandler(channel);
    signal.removeEventListener("abort", abort);
    if (!host.isDestroyed()) host.destroy();
  }
}
