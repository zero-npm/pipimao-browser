import { ipcMain, WebContentsView } from "electron";
import type { BrowserWindow } from "electron";
import path from "node:path";

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; object-src 'none'; base-uri 'none'"><title>脚本悬浮按钮</title><style>
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;font-family:'Segoe UI','Microsoft YaHei UI',sans-serif}
button{width:100%;height:100%;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:5px;background:#fffdf7;color:#ad916c;border:1px solid #e6ddd0;border-right:0;border-radius:12px 0 0 12px;padding:0;cursor:pointer;position:relative}
button:hover{background:#f7ead9}button:focus-visible{outline:2px solid #da8a4e;outline-offset:-3px}button span{font-size:9px;letter-spacing:1px}
svg{flex-shrink:0}button.running{color:#6d8e59;border-color:#bdcba9}button.running::after{content:'';width:5px;height:5px;border-radius:50%;background:#8ca973;position:absolute;right:6px;top:8px;animation:pulse 1.5s ease-in-out infinite}@keyframes pulse{50%{opacity:.3}}
</style></head><body><button id="script-toggle" aria-label="展开脚本配置" title="展开脚本配置"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="4"/><path d="m8 9 3 3-3 3M13 15h3"/></svg><span>脚本</span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m14 6-6 6 6 6"/></svg></button></body></html>`;

export function createScriptToggle(
  win: BrowserWindow,
  onToggle: () => void,
  onReady: () => void,
) {
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, "script-toggle.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
    },
  });
  view.setBackgroundColor("#00000000");
  view.setBounds({ x: 0, y: 0, width: 32, height: 88 });
  view.setVisible(false);
  win.contentView.addChildView(view);
  const c = view.webContents;
  c.setWindowOpenHandler(() => ({ action: "deny" }));
  c.on("will-navigate", (event) => event.preventDefault());
  c.on("will-attach-webview", (event) => event.preventDefault());
  ipcMain.handle("browser:script-toggle", (event) => {
    if (event.sender !== c || event.senderFrame !== c.mainFrame)
      throw Error("Untrusted sender");
    if (!win.isDestroyed()) onToggle();
  });
  win.once("closed", () => {
    ipcMain.removeHandler("browser:script-toggle");
    if (!c.isDestroyed()) c.close({ waitForBeforeUnload: false });
  });
  let ready = false, isOpen = false, isRunning = false;
  const update = () => { if (!c.isDestroyed()) c.send("script-toggle:state", { running: isRunning, open: isOpen }); };
  void c
    .loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html))
    .then(() => {
      ready = true;
      update();
      onReady();
    })
    .catch(() => {});
  return {
    view,
    isReady: () => ready,
    setRunning(running: boolean) {
      if (isRunning === running) return;
      isRunning = running; update();
    },
    setOpen(open: boolean) { if (isOpen !== open) { isOpen = open; update(); } },
  };
}
