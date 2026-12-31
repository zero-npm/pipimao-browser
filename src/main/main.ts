import {runAiPageOperation} from "../core/execution/ai-page-operation.ts";
import {prepareLegacyBundle} from '../shared/legacy-bundle.ts';
import {installLegacyFiles} from './legacy-files.ts';
import {LegacyPluginSession} from '../core/execution/legacy-plugin-session.ts';
import {legacyPluginCode} from '../core/execution/legacy-plugin-runtime.ts';
import {legacyDocument} from '../core/browser/legacy-document.ts';
import {pluginRequest} from '../core/execution/plugin-network.ts';
import {decodePluginResponse} from '../platforms/node/plugin-response.ts';
import {WORLD,bounded} from "./page-world.ts";
import {desktopAiAssistant} from "./ai-assistant.ts";
import {WindowSeats,DeviceWindows} from "../core/account/window-seats.ts";
import { remoteWindowLimit, windowLimitMessage, partitionSavedWindows, parkedWindowNotice } from "../shared/window-limit.ts";
import {runVariableStep} from "../shared/runtime-values.ts";
import {captureWindow} from '../core/account/script-library.ts';
import { pluginAction } from "../core/execution/plugin-actions.ts";
import {
  app,
  BrowserWindow,
  WebContentsView,
  View,
  ipcMain,
  Menu,
  session,
  dialog,
  shell,
  clipboard,
  safeStorage,
  Notification,
} from "electron";
import type {
  WebContents,
  Session,
  DownloadItem,
  IpcMainInvokeEvent,
  WebPreferences,
} from "electron";
import path from "node:path";
import fs from "node:fs";
import type { EventEmitter } from "node:events";
import { randomUUID, randomInt } from "node:crypto";
import { generateRandomInput } from "../shared/random-input.ts";
import { normalizeNavigation, isWebUrl } from "../shared/navigation";
import type {
  AuthRequest,
  BrowserCommand,
  BrowserAction,
  BrowserState,
  DownloadRecord,
  Library,
  PageRecord,
  ProxySettings,
  TabState,
  ViewLayout,
} from "../shared/types";
import { Store, sanitizeData } from "./store";
import type { SavedProxy, SavedTab } from "./store";
import {
  parseScriptConfig,
  scriptPlan,
  createClickTextStep,
  createSubmitFormStep,
  createNavigateUrlStep,
  createDefaultScriptConfig,
} from "../shared/scripts.ts";
import { isAdvanced } from "../shared/advanced-scripts.ts";
import type { ScriptTarget } from "./script-runner.ts";
import type { PreparedGroup } from "./local-scripts.ts";
import { materializedConfig } from "./local-scripts.ts";
import {
  parseRuntimeValues,
  resolveFormValues,
} from "../shared/runtime-values.ts";
import type { RuntimeValues } from "../shared/runtime-values.ts";
import type { ScriptConfig } from "../shared/scripts.ts";
import { readPluginFile } from "./plugin-file.ts";
import { executePlugin } from "./script-plugin.ts";
import { domOperation } from "./script-dom.ts";
import { navigateHistory } from "./script-history.ts";
import { recognizeImage } from "./script-ocr.ts";
import { electronVision, type VisionMetrics } from "./vision-target.ts";
import { isVision } from "../shared/vision.ts";
import { configureTextRecognition } from "./visual-text.ts";
import { scriptDelay } from "./script-runner.ts";
import { normalizeScriptUrl } from "../shared/navigation.ts";
import { ScriptRunner, ScriptHaltError } from "./script-runner.ts";
import { clickText } from "./click-text.ts";
import { submitForm } from "./submit-form.ts";
import { reloadPage } from "./reload-page.ts";
import { navigateUrl } from "./navigate-url.ts";
import {
  inspectScriptFile,
  serializeScriptFile,
  readEditableScriptFile,
} from "./local-scripts.ts";
import { createScriptToggle } from "./script-toggle";
import { readEgretTree, egretOperation } from "./egret-adapter.ts";
import { ScriptRecording, recordableUrl } from "../shared/recording.ts";
import { createAdvancedStep } from "../shared/advanced-scripts.ts";
import { createReloadPageStep } from "../shared/scripts.ts";
import { desktopAccount } from "./account.ts";
import {importBookmarks} from '../core/account/bookmarks.ts';
import {beginHistoryVisit,finishHistoryVisit} from '../core/account/history.mjs';
import type {HistoryVisitContext} from '../core/account/history.mjs';
import type {AccountAction} from "../core/account/preferences.ts";
let account:ReturnType<typeof desktopAccount>;
let accountTimer:ReturnType<typeof setInterval>|undefined;

if(process.env.PIPIMAO_TEST_MODE==='1')process.on('uncaughtException',error=>{console.error('PIPIMAO_TEST_UNCAUGHT',error.stack||error);app.exit(1);});
app.setName("皮皮猫浏览器");
app.setAppUserModelId("com.pipimao.browser");
let aiService:ReturnType<typeof desktopAiAssistant>|undefined;
function getAiAssistant(){return aiService??=desktopAiAssistant();}
const cloudDesktop = process.env.PIPIMAO_CLOUD_DESKTOP === "1";
const seats = cloudDesktop ? new WindowSeats('remote',remoteWindowLimit,{
  owner:()=>account?.windowOwner() ?? (cloudDesktop?'managed':null),
  request:body=>account.requestWindows(body),
  ids:()=>tabs.map(t=>t.state.id),
  status:id=>scriptRunner.get(id)?.status||'idle',
  binding:id=>tabs.find(t=>t.state.id===id)?.seatBinding,
  bind:(id,value)=>{const tab=tabs.find(t=>t.state.id===id);if(tab){tab.seatBinding=value;persist();}},
  stop:(id,message)=>{
    const t=tabs.find(t=>t.state.id===id);if(!t)return;
    scriptRunner.stop(id,message);
    t.navigationEpoch=(t.navigationEpoch||0)+1;
    const view=t.view;
    if(view){
      if(t.clip && !win.isDestroyed())win.contentView.removeChildView(t.clip);
      t.view=undefined;t.clip=undefined;
      if(!view.webContents.isDestroyed())view.webContents.close({waitForBeforeUnload:false});
    }
    t.ready=undefined;
    t.state.loading=false;t.state.error=message;t.thumbnail=undefined;tell(message);
  }
}) : new DeviceWindows(id=>tabs.some(t=>t.state.id===id));
let parkedTabs: SavedTab[] = [];
if (cloudDesktop) {
  if(process.env.PIPIMAO_TEST_MODE==="1")(app as EventEmitter).on("pipimao:benchmark-reset-vision",()=>{
    for(const t of tabs)if(t.visionMetrics){for(const bins of Object.values(t.visionMetrics)) bins.length=0;}
  });
  app.commandLine.appendSwitch("force-device-scale-factor", "1");
  app.commandLine.appendSwitch("force-webrtc-ip-handling-policy", "disable_non_proxied_udp");
}
app.setPath(
  "userData",
  path.resolve(
    process.env.PIPIMAO_USER_DATA ||
      path.join(
        app.getPath("appData"),
        process.env.PIPIMAO_DEV_SERVER_URL
          ? "PipimaoBrowser-dev"
          : "PipimaoBrowser",
      ),
  ),
);
interface Tab extends HistoryVisitContext {
  legacyTemporary?:Map<string,string>;
  seatBinding?:SavedTab["seatBinding"];
  visionMetrics?:VisionMetrics;
  navigationEpoch?:number;
  boundScript?: PreparedGroup;
  boundConfig?: ScriptConfig;
  state: TabState;
  view?: WebContentsView;
  clip?: View;
  ready?: Promise<void>;
  closeResult?: (closed: boolean) => void;
  thumbnail?: { url: string; image: string; time: number };
  thumbnailRevision?: number;
  thumbnailPending?: { revision: number; promise: Promise<string | null> };
}
let win: BrowserWindow;
let scriptToggle: Awaited<ReturnType<typeof createScriptToggle>> | undefined;
let store: Store;
let activeId = "",
  notice: string | null = null,
  revision = 0,
  queued = false,
  shutting = false;
let layout: ViewLayout = {
  x: 0,
  y: 60,
  width: 420,
  height: 685,
  visible: false,
};
let find = { active: false, matches: 0, ordinal: 0 };
const tabs: Tab[] = [],
  closedTabs: TabState[] = [];
const sessions = new Map<string, Session>();
const liveDownloads = new Map<string, DownloadItem>();
let privateDownloads: DownloadRecord[] = [];
const authQueue: {
  request: AuthRequest;
  tabId: string;
  callback: (username?: string, password?: string) => void;
}[] = [];
const oncePermissions = new Set<string>();
const privateProxies = new Map<string, SavedProxy>();
const proxyAuthTried = new Set<string>();
const proxyFor = (t: Tab) =>
  t.state.private
    ? privateProxies.get(t.state.profile)
    : store.data.proxies[t.state.profile];
const current = () => tabs.find((t) => t.state.id === activeId) || tabs[0];
const contents = (t = current()) =>
  t?.view && !t.view.webContents.isDestroyed() ? t.view.webContents : undefined;
let cloudObserved = true;
let homeActivation=0;
let cloudProgressTimer: ReturnType<typeof setTimeout> | undefined;
const cloudUiStyles = new Map<WebContents, string>();
let cloudUiQueue = Promise.resolve();
function syncCloudUiMotion() {
  if (!cloudDesktop || process.env.PIPIMAO_RESOURCE_OPTIMIZE === "0") return;
  const observed = cloudObserved;
  cloudUiQueue = cloudUiQueue.then(async () => {
    // Only our trusted shell and native toggle. Never touch a target website's animations.
    for (const c of [win?.webContents, scriptToggle?.view.webContents]) {
      if (!c || c.isDestroyed() || c.isLoadingMainFrame()) continue;
      const key = cloudUiStyles.get(c);
      if (!observed && !key) cloudUiStyles.set(c, await c.insertCSS("*,*::before,*::after{animation-play-state:paused!important}"));
      else if (observed && key) { await c.removeInsertedCSS(key); cloudUiStyles.delete(c); }
    }
  }).catch(() => {});
}
const scriptRunner = new ScriptRunner(() => {seats.statusChanged();publish(false, true);});
if (process.env.PIPIMAO_TEST_MODE === "1") (app as EventEmitter).on("pipimao:execution-state", (_event: unknown, reply?: (value: unknown) => void) => {
  reply?.(tabs.map(t => ({ id: t.state.id, engine: t.view ? "browser" : undefined, run: scriptRunner.get(t.state.id) })));
});
if (cloudDesktop) {
  (app as EventEmitter).on("pipimao:cloud-observed", (_event: unknown, observed?: boolean) => {
    // app.emit is used only by the private main-process controller, never webpage IPC.
    if(observed && !cloudObserved)homeActivation++;
    cloudObserved = observed === true;
    syncCloudUiMotion();
    if (cloudProgressTimer) { clearTimeout(cloudProgressTimer); cloudProgressTimer = undefined; }
    if (cloudObserved) {publish();}
  });
  if (process.env.PIPIMAO_TEST_MODE === "1") (app as EventEmitter).on("pipimao:benchmark-state", (_event: unknown, reply?: (value: unknown) => void) => {
    reply?.(tabs.map(t => ({id:t.state.id,profile:t.state.profile,vision:t.visionMetrics,run:scriptRunner.get(t.state.id)})));
  });
}
let recording:
  | {
      model: ScriptRecording;
      token: string;
      wcId: number;
      events: Promise<void>;
      base: ScriptConfig;
      flushed?: () => void;
      pending?: Promise<void>;
    }
  | undefined;
let scriptPanel = { open: false, width: 240 };
const tabConfig = (t: Tab) =>
  t.boundConfig || t.boundScript?.config || store.data.scriptConfig;
async function setupEgretRecording(c: WebContents) {
  const session = recording;
  if (
    !session ||
    session.wcId !== c.id ||
    session.model.state.status !== "recording"
  )
    return;
  try {
    await egretOperation(
      c,
      { op: "record-start", session: session.model.state.id },
      Date.now() + 2000,
      new AbortController().signal,
    );
  } catch {
    session.model.warn("Egret画布录制初始化失败，普通DOM录制仍可使用。");
    publish();
  }
  if (recording !== session || session.model.state.status !== "recording")
    await egretOperation(
      c,
      { op: "record-stop" },
      Date.now() + 400,
      new AbortController().signal,
    ).catch(() => {});
}
async function flushRecording(finish = true) {
  const session = recording;
  if (!session || session.model.state.status !== "recording") return;
  if (session.pending) await session.pending;
  if (session.model.state.status !== "recording") return;
  const target = tabs.find((t) => t.state.id === session.model.state.tabId),
    c = target ? contents(target) : undefined;
  if (c && !c.isDestroyed()) {
    session.pending = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        session.model.warn("结束前最后一个输入未确认，请检查预览。");
        session.flushed = undefined;
        resolve();
      }, 1500);
      session.flushed = () => {
        clearTimeout(timer);
        session.flushed = undefined;
        resolve();
      };
      c.send("recorder:control", {
        token: session.token,
        command: finish ? "finish" : "flush",
      });
    });
    await session.pending;
    session.pending = undefined;
  }
  if (finish) session.model.finish();
  if (finish && c && !c.isDestroyed())
    await egretOperation(
      c,
      { op: "record-stop" },
      Date.now() + 500,
      new AbortController().signal,
    ).catch(() => {});
  publish();
}
function recordNavigation(t: Tab, step: ScriptConfig["steps"][number]) {
  if (
    recording?.model.state.tabId === t.state.id &&
    recording.model.state.status === "recording"
  ) {
    recording.model.add(step);
    publish();
  }
}
let thumbnailWorkers = 0;
const thumbnailQueue: (() => void)[] = [];
function queueThumbnail<T>(task: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      thumbnailWorkers++;
      void task()
        .then(resolve, reject)
        .finally(() => {
          thumbnailWorkers--;
          thumbnailQueue.shift()?.();
        });
    };
    if (thumbnailWorkers < 2) start();
    else thumbnailQueue.push(start);
  });
}
function captureTabPreview(t: Tab): Promise<string | null> {
  const c = contents(t);
  if (
    !c ||
    t.state.mode !== "web" ||
    t.state.error ||
    c.isLoadingMainFrame() ||
    shutting
  )
    return Promise.resolve(null);
  const cached = t.thumbnail;
  if (
    cached?.url === t.state.url &&
    t.state.id !== activeId &&
    Date.now() - cached.time < 5000
  )
    return Promise.resolve(cached.image);
  const revision = t.thumbnailRevision || 0;
  if (t.thumbnailPending?.revision === revision)
    return t.thumbnailPending.promise;
  const url = t.state.url;
  const pending = queueThumbnail(async () => {
    try {
      if (c.isDestroyed() || shutting) return null;
      const image = await c.capturePage(undefined, {
        stayHidden: true,
        stayAwake: false,
      });
      if (
        image.isEmpty() ||
        c.isDestroyed() ||
        t.state.url !== url ||
        (t.thumbnailRevision || 0) !== revision ||
        t.state.mode !== "web" ||
        t.state.error
      )
        return null;
      const size = image.getSize();
      const cropped = image.crop({
        x: 0,
        y: 0,
        width: size.width,
        height: Math.min(size.height, Math.round((size.width * 9) / 16)),
      });
      const result =
        "data:image/jpeg;base64," +
        cropped.resize({ width: 480 }).toJPEG(78).toString("base64");
      t.thumbnail = { url, image: result, time: Date.now() };
      return result;
    } catch {
      return null;
    }
  });
  t.thumbnailPending = { revision, promise: pending };
  void pending.finally(() => {
    if (t.thumbnailPending?.promise === pending) t.thumbnailPending = undefined;
  });
  return pending;
}
const allDownloads = () =>
  [...privateDownloads, ...store.data.downloads].sort(
    (a, b) => b.time - a.time,
  );
function snapshot(): BrowserState {
  const t = current()?.state;
  const c = contents();
  return {
    homeActivation,
    mode: t?.mode || "home",
    url: t?.url || "",
    title: t?.title || "皮皮猫浏览器",
    loading: t?.loading || false,
    canGoBack:
      !!(t?.mode === "home" && t.url) || !!c?.navigationHistory.canGoBack(),
    canGoForward: t?.mode === "web" && (!!c?.navigationHistory.canGoForward()),
    error: t?.error || null,
    notice: notice || store.error,
    recent: account.library(store.data).history
      .slice(0, 6)
      .map(({ url, title }) => ({ url, title })),
    version: app.getVersion(),
    tabs: tabs.map((t) => ({ ...t.state })),
    activeId,
    bookmarked:
      t?.mode === "web" && account.library(store.data).bookmarks.some((p) => p.url === t.url),
    settings: { ...store.data.settings },
    downloads: allDownloads(),
    libraryRevision: revision,
    find: { ...find },
    auth: authQueue[0]?.request || null,
    script: {
      config:
        current()?.boundConfig ||
        current()?.boundScript?.config ||
        store.data.scriptConfig,
      run: scriptRunner.get(activeId),
      recording: recording?.model.state || null,
    },
  };
}
function savedTabs(): SavedTab[] {
  const open: SavedTab[] = tabs
    .filter((t) => !t.state.private)
    .map(({ state: s, boundConfig, boundScript, seatBinding }) => ({
      seatBinding,
      id: s.id,
      profile: s.profile,
      url: s.url,
      title: s.title,
      mode: s.mode,
      mobile: s.mobile,
      zoom: s.zoom,
      name: s.name,
      userAgent: s.userAgent,
      scriptConfig: boundConfig || boundScript?.config,
    }));
  return open.concat(parkedTabs);
}
function persist() {
  if (!shutting) {
    store.data.tabs = savedTabs();
    store.data.activeId = current()?.state.private
      ? store.data.tabs[0]?.id || ""
      : activeId;
  }
  store.schedule();
}
function publish(save = false, progressOnly = false) {
  if (save) persist();
  if (cloudDesktop && process.env.PIPIMAO_RESOURCE_OPTIMIZE !== "0" && progressOnly) {
    if (!cloudObserved || cloudProgressTimer) return;
    cloudProgressTimer = setTimeout(() => { cloudProgressTimer = undefined; publish(); }, 100);
    return;
  }
  if (queued) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    syncCloudUiMotion();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send("browser:changed", snapshot());
    scriptToggle?.setRunning(scriptRunner.get(activeId)?.status === "running");
    if (win && !win.isDestroyed())
      win.setTitle(
        `${current()?.state.mode === "web" ? current()?.state.title || "网页" : "新标签"} · 皮皮猫浏览器`,
      );
  });
}
function tell(message: string) {
  notice = message;
  publish();
}
function applyLayout() {
  if (!win || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  const x = Math.max(0, Math.min(layout.x, width)),
    y = Math.max(0, Math.min(layout.y, height));
  for (const t of tabs)
    if (t.view) {
      const visible =
        t.state.id === activeId &&
        layout.visible &&
        t.state.mode === "web" &&
        !t.state.error;
      const bounds = t.view.getBounds();
      if (
        (visible || bounds.width < 2 || bounds.height < 2) &&
        !win.isMinimized()
      )
      {
        const pageWidth = Math.max(1, Math.min(layout.width, width - x)),
          pageHeight = Math.max(1, Math.min(layout.height, height - y)),
          overlay = scriptPanel.open ? Math.min(scriptPanel.width, Math.max(0, pageWidth - 40)) : 0;
        // Clip the covered native surface without resizing its webpage viewport.
        t.clip?.setBounds({ x, y, width: Math.max(1, pageWidth - overlay), height: pageHeight });
        t.view.setBounds({ x: 0, y: 0, width: pageWidth, height: pageHeight });
      }
      t.clip?.setVisible(!!visible);
      t.view.setVisible(!!visible);
    }
  if (scriptToggle) {
    if (!win.isMinimized())
      scriptToggle.view.setBounds({
        x: Math.max(x, x + Math.min(layout.width, width - x) - (scriptPanel.open ? Math.min(scriptPanel.width, Math.max(0, layout.width - 40)) : 0) - 32),
        y:
          y +
          Math.max(
            0,
            Math.round((Math.min(layout.height, height - y) - 88) / 2),
          ),
        width: 32,
        height: 88,
      });
    scriptToggle.view.setVisible(
      !!(
        layout.visible &&
        scriptToggle.isReady() &&
        current()?.state.mode === "web" &&
        !current()?.state.error &&
        contents()
      ),
    );
  }
}
function focusShell(command?: BrowserCommand) {
  win.focus();
  win.webContents.focus();
  if (command) win.webContents.send("browser:command", command);
}
function permissionKey(profile: string, origin: string, permission: string) {
  return `${profile}|${origin}|${permission}`;
}
const permissionNames: Record<string, string> = {
  geolocation: "位置",
  notifications: "通知",
  media: "摄像头或麦克风",
  "clipboard-read": "读取剪贴板",
  fullscreen: "全屏",
  pointerLock: "锁定鼠标",
  "local-network-access": "本地网络",
  "local-network": "本地网络",
};
const postPages = new Map<number, string>();
function isPostPage(c: WebContents) {
  return postPages.get(c.id) === c.getURL().split('#')[0];
}
async function reloadPost(c: WebContents, timeout: number, signal: AbortSignal) {
  if (c.debugger.isAttached()) throw new ScriptHaltError("请先关闭开发者工具再刷新表单页");
  signal.throwIfAborted();
  c.debugger.attach("1.3");
  try { await bounded(c.debugger.sendCommand("Page.reload"), Date.now()+timeout, signal); }
  finally { if (!c.isDestroyed() && c.debugger.isAttached()) c.debugger.detach(); }
}
function setupSession(profile: string, privateMode: boolean): Session {
  const partition = `${privateMode ? "" : "persist:"}profile-${profile}`;
  const existing = sessions.get(partition);
  if (existing) return existing;
  const s = session.fromPartition(partition);
  sessions.set(partition, s);
  s.webRequest.onBeforeRequest((details, callback) => {
    if (details.resourceType === 'mainFrame' && details.webContentsId !== undefined) {
      if (details.method === 'POST') postPages.set(details.webContentsId, details.url.split('#')[0]);
      else postPages.delete(details.webContentsId);
    }
    callback({});
  });
  s.setPermissionCheckHandler((_c, permission, origin) => {
    const key = permissionKey(profile, origin, permission);
    return (
      oncePermissions.has(key) ||
      (!privateMode && store.data.permissions[key] === true)
    );
  });
  s.setPermissionRequestHandler((c, permission, callback, details) => {
    const origin = (() => {
      try {
        return new URL(details.requestingUrl || c.getURL()).origin;
      } catch {
        return "";
      }
    })();
    if (
      !origin.startsWith("http") ||
      !permissionNames[permission] ||
      c.isDestroyed()
    ) {
      callback(false);
      return;
    }
    const key = permissionKey(profile, origin, permission);
    const saved = privateMode ? undefined : store.data.permissions[key];
    if (saved !== undefined || oncePermissions.has(key)) {
      callback(saved === true || oncePermissions.has(key));
      return;
    }
    void dialog
      .showMessageBox(win, {
        type: "question",
        title: "网站权限",
        message: `${origin} 请求使用${permissionNames[permission]}`,
        detail: "只向你信任的网站授予权限。",
        buttons: ["拒绝", "本次允许", ...(privateMode ? [] : ["记住允许"])],
        defaultId: 0,
        cancelId: 0,
      })
      .then(({ response }) => {
        const allow = response > 0;
        if (allow) oncePermissions.add(key);
        if (response === 2 && !privateMode) {
          store.data.permissions[key] = true;
          persist();
        }
        callback(allow && !c.isDestroyed());
      })
      .catch(() => callback(false));
  });
  s.on("will-download", (event, item, c) => {
    const owner = tabs.find((t) => contents(t)?.id === c?.id);
    if (!owner) {
      event.preventDefault();
      return;
    }
    if (c && isWebUrl(c.getURL())) owner.state.url = c.getURL();
    const id = randomUUID(),
      settings = store.data.settings;
    let safeName =
      path
        .basename(item.getFilename())
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "download";
    safeName = safeName.replace(/[. ]+$/g, "") || "download";
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safeName))
      safeName = "_" + safeName;
    try {
      fs.mkdirSync(settings.downloadPath, { recursive: true });
    } catch {
      event.preventDefault();
      tell("下载目录无法写入，请在设置中更换目录");
      return;
    }
    let destination = path.join(settings.downloadPath, safeName),
      suffix = 1;
    const parsed = path.parse(destination);
    while (
      fs.existsSync(destination) ||
      allDownloads().some(
        (d) => liveDownloads.has(d.id) && d.path === destination,
      )
    )
      destination = path.join(
        parsed.dir,
        `${parsed.name} (${suffix++})${parsed.ext}`,
      );
    if (settings.askDownload)
      item.setSaveDialogOptions({ defaultPath: destination });
    else item.setSavePath(destination);
    const d: DownloadRecord = {
      id,
      name: safeName,
      url: item.getURL(),
      path: destination,
      received: 0,
      total: item.getTotalBytes(),
      status: "progressing",
      time: Date.now(),
      private: owner.state.private,
    };
    (owner.state.private ? privateDownloads : store.data.downloads).unshift(d);
    liveDownloads.set(id, item);
    const update = () => {
      d.received = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      d.path = item.getSavePath() || destination;
      d.name = path.basename(d.path);
      publish(true);
    };
    item.on("updated", (_e, state) => {
      d.status =
        state === "interrupted"
          ? "interrupted"
          : item.isPaused()
            ? "paused"
            : "progressing";
      update();
    });
    item.once("done", (_e, state) => {
      d.status = state;
      update();
      liveDownloads.delete(id);
      tell(
        state === "completed"
          ? `下载完成：${d.name}`
          : state === "interrupted"
            ? `下载中断：${d.name}`
            : "下载已取消",
      );
    });
    publish(true);
  });
  return s;
}
async function configureProxy(t: Tab) {
  const p = proxyFor(t);
  const s = setupSession(t.state.profile, t.state.private);
  if (p?.server)
    await s.setProxy({
      mode: "fixed_servers",
      proxyRules: p.server,
      proxyBypassRules: p.bypass,
    });
  else if (cloudDesktop && process.env.PIPIMAO_CLOUD_PROXY)
    await s.setProxy({ mode: "fixed_servers", proxyRules: process.env.PIPIMAO_CLOUD_PROXY, proxyBypassRules: "<-loopback>" });
  else await s.setProxy({ mode: "system" });
}
function userAgent(mobile: boolean) {
  const chrome = process.versions.chrome;
  return mobile
    ? `Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Mobile Safari/537.36`
    : `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
}
function materialize(
  t: Tab,
  inherited?: WebPreferences,
  popupContents?: WebContents,
) {
  if(!seats.allowed(t.state.id))throw Error('请联网领取窗口名额');
  if (t.view) return t.view;
  t.view = new WebContentsView({
    ...(popupContents ? { webContents: popupContents } : {}),
    webPreferences: {
      ...inherited,
      session: setupSession(t.state.profile, t.state.private),
      preload: path.join(__dirname, "recorder.cjs"),
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      backgroundThrottling: true,
    },
  });
  t.clip = new View();
  t.clip.addChildView(t.view);
  win.contentView.addChildView(t.clip, 0);
  t.view.setVisible(false);
  const targetView=t.view, c=targetView.webContents, contentsId=c.id;
  c.once("destroyed", () => postPages.delete(contentsId));
  c.setUserAgent(t.state.userAgent || userAgent(t.state.mobile));
  c.setZoomMode("isolated");
  c.setZoomFactor(t.state.zoom);
  t.ready = configureProxy(t).catch(() =>
    tell("代理设置失败，请检查当前标签的网络设置"),
  );
  // Normal links, forms and window.open navigate their originating document.
  // A residual popup must never create an unmanaged window or consume a seat.
  c.setWindowOpenHandler(({url}) => {
    if (url !== "about:blank" && !isWebUrl(url)) void external(url);
    return { action: "deny" };
  });
  const guard = (event: Electron.Event, url: string) => {
    if (!isWebUrl(url) && url !== "about:blank") {
      event.preventDefault();
      void external(url);
    }
  };
  c.on("will-navigate", guard);
  c.on("will-redirect", guard);
  c.on("will-attach-webview", (e) => e.preventDefault());
  c.on("did-start-navigation", (_e, url, _inPlace, main) => {
    if (main && isWebUrl(url)) {
      beginHistoryVisit(t,account.library(store.data));
      t.thumbnailRevision = (t.thumbnailRevision || 0) + 1;
      t.thumbnail = undefined;
      t.state.mode = "web";
      t.state.url = url;
      t.state.error = null;
      if (t === current()) find = { active: false, matches: 0, ordinal: 0 };
      applyLayout();
      publish();
    }
  });
  c.on("did-start-loading", () => {
    t.state.loading = true;
    publish();
  });
  c.on("did-stop-loading", () => {
    t.state.loading = false;
    publish(true);
  });
  const navigated = (_e: Electron.Event, url: string) => {
    if (isWebUrl(url)) {
      t.state.url = url;
      t.state.error = null;
      remember(t, true);
    }
    applyLayout();
    publish(true);
  };
  c.on("did-navigate", navigated);
  c.on("did-navigate-in-page", (e, url, main) => {
    if (main) navigated(e, url);
  });
  c.on("page-title-updated", (_e, title) => {
    t.state.title = title;
    remember(t, false);
    publish(true);
  });
  c.on("did-finish-load", () => {
    if(c.getURL()===t.state.url && c.getTitle()){
      t.state.title=c.getTitle();
      remember(t,false);
    }
    t.thumbnail = undefined;
    c.setZoomFactor(t.state.zoom);
    for (const key of proxyAuthTried)
      if (key.startsWith(c.id + "|")) proxyAuthTried.delete(key);
  });
  c.on("dom-ready", () => {
    void setupEgretRecording(c);
  });
  c.on("did-fail-load", (_e, code, description, url, main) => {
    if (!main || code === -3 || code === -27) return;
    t.state.url = isWebUrl(url) ? url : t.state.url;
    t.state.loading = false;
    t.state.error = description.includes("CERT")
      ? "无法安全连接到这个网站，证书验证未通过"
      : `网页无法打开（${description}）`;
    applyLayout();
    publish(true);
  });
  c.on("render-process-gone", () => {
    if (recording?.wcId === contentsId) {
      recording.model.warn("网页进程退出，录制已结束，请检查已捕获动作。");
      recording.model.finish();
    }
    scriptRunner.stop(t.state.id, "网页进程已退出，脚本已停止");
    t.state.loading = false;
    t.state.error = "网页进程已退出，请重新加载";
    applyLayout();
    publish();
  });
  c.on("found-in-page", (_e, result) => {
    if (t === current()) {
      find = {
        active: true,
        matches: result.matches,
        ordinal: result.activeMatchOrdinal,
      };
      publish();
    }
  });
  c.on("zoom-changed", (e, direction) => {
    e.preventDefault();
    zoom(t, direction === "in" ? 0.1 : -0.1);
  });
  c.on("will-prevent-unload", (event) => {
    const result = dialog.showMessageBoxSync(win, {
      type: "question",
      message: "此页面可能有未保存的内容",
      detail: t.state.title,
      buttons: ["留在页面", "离开页面"],
      defaultId: 0,
      cancelId: 0,
    });
    if (result === 1) event.preventDefault();
    else {
      const done = t.closeResult;
      t.closeResult = undefined;
      done?.(false);
    }
  });
  c.on("destroyed", () => {
    if (recording?.wcId === contentsId) {
      recording.model.warn("录制标签已关闭，临时记录已结束。");
      recording.model.finish();
      recording.flushed?.();
    }
    if(t.view!==targetView)return;
    scriptRunner.forget(t.state.id);
    if (t.view && !win.isDestroyed()) {
      t.view.setVisible(false);
      if (t.clip) win.contentView.removeChildView(t.clip);
    }
    const i = tabs.indexOf(t);
    if (i >= 0) tabs.splice(i, 1);
    seats.heartbeat();
    for (let j = authQueue.length - 1; j >= 0; j--)
      if (authQueue[j].tabId === t.state.id) {
        authQueue.splice(j, 1)[0].callback();
      }
    const done = t.closeResult;
    t.closeResult = undefined;
    done?.(true);
    if (shutting) return;
    restoreParkedTab();
    if (t.state.id === activeId) {
      activeId = tabs[Math.max(0, i - 1)]?.state.id || "";
      if (!tabs.length) createTab();
      else activate(activeId);
    }
    publish(true);
  });
  c.on("context-menu", (_e, p) => {
    const template: Electron.MenuItemConstructorOptions[] = [];
    if (p.linkURL && isWebUrl(p.linkURL))
      template.push(
        {
          label: "在当前窗口打开链接",
          click: () => void c.loadURL(p.linkURL).catch(e=>tell(e.message)),
        },
        { label: "复制链接地址", click: () => clipboard.writeText(p.linkURL) },
        { label: "链接另存为…", click: () => c.downloadURL(p.linkURL) },
        { type: "separator" },
      );
    if (p.isEditable)
      template.push(
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      );
    else if (p.selectionText)
      template.push(
        { label: "复制", click: () => clipboard.writeText(p.selectionText) },
        {
          label: "搜索选中文字",
          click: () => {
            void openTab({ profile: t.state.profile, private: t.state.private }).then(()=>navigate(p.selectionText)).catch(e=>tell(e.message));
          },
        },
      );
    else
      template.push(
        {
          label: "后退",
          enabled: c.navigationHistory.canGoBack(),
          click: () => c.navigationHistory.goBack(),
        },
        {
          label: "前进",
          enabled: c.navigationHistory.canGoForward(),
          click: () => c.navigationHistory.goForward(),
        },
        { label: "重新加载", click: () => c.reload() },
      );
    if (p.mediaType === "image" && p.srcURL && isWebUrl(p.srcURL))
      template.push({
        label: "图片另存为…",
        click: () => c.downloadURL(p.srcURL),
      });
    template.push(
      { type: "separator" },
      { label: "查找…", click: () => focusShell("find") },
      { label: "打印…", click: () => print(t) },
    );
    Menu.buildFromTemplate(template).popup({ window: win });
  });
  shortcuts(c);
  applyLayout();
  return t.view;
}
function remember(t: Tab, visit: boolean) {
  // At navigation commit the tab may still carry the previous document's title.
  const page=visit?{...t.state,title:''}:t.state;
  if(finishHistoryVisit(t,account.library(store.data),page,visit,randomUUID))revision++;
}
function unusedHome() {
  const t=current();
  if (!t || t.state.private || t.state.mode!=='home' || t.state.url || t.view ||
      t.boundConfig || t.boundScript || t.state.name || t.state.userAgent ||
      t.state.zoom!==1 || store.data.proxies[t.state.profile] ||
      ['running','paused'].includes(scriptRunner.get(t.state.id)?.status || '') ||
      recording?.model.state.tabId === t.state.id) return false;
  return true;
}
function restoreParkedTab() {
  if (parkedTabs.length && tabs.length < seats.limit) createTab(parkedTabs.shift(), false, false);
}
async function openTab(value:Partial<TabState> & {scriptConfig?:ScriptConfig}={},select=true,load=true,replace=false){
  const id=value.id||randomUUID(),old=replace && unusedHome()?current():undefined;
  try{return await seats.open(id,()=>{
    if(old && tabs.includes(old))tabs.splice(tabs.indexOf(old),1);
    return createTab({...value,id},select,load);
  },old?.state.id);}catch(error){tell((error as Error).message);throw error;}
}
function createTab(
  value: Partial<TabState> & { scriptConfig?: ScriptConfig; seatBinding?:SavedTab["seatBinding"] } = {},
  select = true,
  load = true,
): Tab {
  const id = value.id || randomUUID();
  const t: Tab = {
    boundConfig: value.scriptConfig,seatBinding:value.seatBinding,
    state: {
      id,
      profile: value.profile || randomUUID(),
      private: value.private === true,
      mode: value.mode || "home",
      url: value.url || "",
      title: value.title || "新标签",
      loading: false,
      error: null,
      mobile: value.mobile === true,
      zoom: value.zoom || 1,
      name: value.name,
      userAgent: value.userAgent,
    },
  };
  tabs.push(t);
  if (select) {
    activeId = id;
    find = { active: false, matches: 0, ordinal: 0 };
    if (load) activate(id);
    focusShell("browser");
  }
  if (load && t.state.mode === "web" && t.state.url && !t.view)
    void loadTab(t, t.state.url).catch(error=>tell(error.message));
  publish(true);
  return t;
}
function activate(id: string) {
  const t = tabs.find((t) => t.state.id === id);
  if (!t) return;
  const previous = current();
  if (previous && previous !== t && previous.thumbnail)
    previous.thumbnail.time = 0;
  contents()?.stopFindInPage("clearSelection");
  activeId = id;
  find = { active: false, matches: 0, ordinal: 0 };
  if (t.state.mode === "web" && !t.view && t.state.url)
    void loadTab(t, t.state.url).catch(error=>tell(error.message));
  applyLayout();
  publish(true);
}
async function loadTab(t: Tab, url: string) {
  await seats.require(t.state.id);
  const epoch=t.navigationEpoch=(t.navigationEpoch||0)+1;
  const c = materialize(t).webContents;
  t.state.mode = "web";
  t.state.url = url;
  t.state.error = null;
  t.state.loading = true;
  t.state.title = new URL(url).hostname;
  applyLayout();
  publish(true);
  await t.ready;
  if (c.isDestroyed()) return;
  if(t.navigationEpoch!==epoch)return;
  void c.loadURL(url).catch(() => {});
}
async function navigate(input: string) {
  try {
    const url = normalizeNavigation(input, store.data.settings.search);
    if (recording?.model.state.tabId === current().state.id)
      await flushRecording(false);
    if (recording?.model.state.tabId === current().state.id) {
      const safe = recordableUrl(url);
      if (safe)
        recordNavigation(current(), {
          ...createNavigateUrlStep(randomUUID()),
          url: safe,
        });
      else
        recording.model.warn("该网址含登录参数，未录入网址动作，请手动配置。");
    }
    scriptRunner.stop(current().state.id, "已手动切换网页，脚本已停止");
    notice = null;
    await loadTab(current(), url);
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, message: (e as Error).message };
  }
}
async function closeTab(t: Tab, rememberClosed = true) {
  scriptRunner.stop(t.state.id, "正在关闭标签，脚本已停止");
  if (t.closeResult) return false;
  const saved = { ...t.state, id: randomUUID() };
  const record = (closed: boolean) => {
    if (closed && rememberClosed && !saved.private) {
      closedTabs.unshift(saved);
      closedTabs.splice(20);
    }
    return closed;
  };
  const c = contents(t);
  if (!c) {
    const i = tabs.indexOf(t);
    tabs.splice(i, 1);
    seats.heartbeat();
    if (!shutting) {
      restoreParkedTab();
      if (!tabs.length) createTab();
      else if (activeId === t.state.id)
        activate(tabs[Math.max(0, i - 1)].state.id);
      publish(true);
    }
    return record(true);
  }
  return new Promise<boolean>((resolve) => {
    t.closeResult = (closed) => resolve(record(closed));
    c.close({ waitForBeforeUnload: true });
  });
}
function zoom(t: Tab, delta: number, reset = false) {
  t.state.zoom = reset
    ? 1
    : Math.round(Math.min(3, Math.max(0.25, t.state.zoom + delta)) * 100) / 100;
  contents(t)?.setZoomFactor(t.state.zoom);
  publish(true);
}
function print(t = current()) {
  contents(t)?.print({}, (ok, reason) => {
    if (!ok && !reason.toLowerCase().includes("cancel"))
      tell("打印未完成：" + reason);
  });
}
function makeScriptTarget(
  t: Tab,
  c: WebContents,
  initialNavigation = false,
  values: RuntimeValues = Object.create(null),
): ScriptTarget {
  let initiating = initialNavigation;
  const search = store.data.settings.search;
  const web = () => {
    if (c.isDestroyed() || t.state.mode !== "web" || t.state.error)
      throw Error("请先在当前标签打开一个网页");
  };
  const target: ScriptTarget = {
    id: t.state.id,
    available: () =>
      seats.allowed(t.state.id) && contents(t) === c &&
      (initiating || (t.state.mode === "web" && !t.state.error)),
    prepared: (first) => {
      initiating =
        first.type === "navigate-url" ||
        (isAdvanced(first) && !isVision(first.type) &&
          ![
            "ai-page-operation",
            "if-text",
            "capture-text",
            "wait-text",
            "if-number",
            "compare-click",
            "replace-text",
            "captcha",
            "click-image",
            "go-back",
            "go-forward",
            "fill-random",
          ].includes(first.type));
      if (!initiating) web();
    },
    navigateUrl: async (step, timeout, signal) => {
      try {
        await t.ready;
        if (signal.aborted) throw Error("脚本已停止");
        return await navigateUrl(c, step, timeout, signal, search);
      } finally {
        initiating = false;
      }
    },
    reloadPage: async (step, timeout, signal) => {
      web();
      const post=isPostPage(c);
      
      try{return await reloadPage(c, timeout, signal,post?()=>reloadPost(c,timeout,signal):undefined);}
      catch(error){if(post)throw new ScriptHaltError((error as Error).message);throw error;}
    },
    submitForm: async (step, timeout, signal) => {
      web();
      try {
        const resolved = resolveFormValues(step, values, (upper) =>
          randomInt(upper),
        );
        const result = await submitForm(c, resolved.step, timeout, signal);
        Object.assign(values, resolved.outputs);
        return result;
      } catch (error) {
        if (step.inputs.some((f) => f.control || f.mode))
          throw new ScriptHaltError((error as Error).message);
        throw error;
      }
    },
    clickText: async (step, timeout, signal) => {
      web();
      return clickText(c, step, timeout, signal);
    },
    advanced: async (step, timeout, signal, context) => {
      if(step.type==="ai-page-operation"){
        web();
        return runAiPageOperation({
          available:()=>!c.isDestroyed()&&tabs.includes(t)&&seats.allowed(t.state.id),
          evaluate:(code,remaining,signal)=>bounded(c.executeJavaScriptInIsolatedWorld(WORLD,[{code}]),Date.now()+remaining,signal),
          decide:(context,image,signal)=>getAiAssistant().pageDecision(context,image,signal),
          capture:async()=>{const image=await c.capturePage();return image.toDataURL();},
          tap:async(x,y,_timeout,signal)=>{
            if(signal.aborted)throw Error("脚本已停止");
            c.sendInputEvent({type:"mouseDown",x:Math.round(x),y:Math.round(y),button:"left",clickCount:1});
            c.sendInputEvent({type:"mouseUp",x:Math.round(x),y:Math.round(y),button:"left",clickCount:1});
          }
        },step,timeout,signal);
      }

      if(isVision(step.type)){
        web();
        const metrics=process.env.PIPIMAO_TEST_MODE==="1"?(t.visionMetrics??={frame:[],match:[],queue:[],capture:[],convert:[]}):undefined;
        return electronVision(c,step,values,timeout,signal,!!store.data.settings.ocrEnabled,()=>t.view!.getBounds(),metrics);
      }
      if(step.type==="capture-text" || step.type==="if-variable")return runVariableStep(step,values,async()=>String((await domOperation(c,"get-text",step.params,timeout,signal)).text),signal);
      if (signal.aborted) throw Error("脚本已停止");
      const p = step.params;
      if (
        [
          "script-info",
          "script-notice",
          "pause-script",
          "stop-script",
        ].includes(step.type)
      ) {
        const text = String(
          p.text ||
            (step.type === "pause-script"
              ? "脚本已暂停"
              : step.type === "stop-script"
                ? "脚本已停止"
                : "脚本通知"),
        );
        if (step.type !== "script-info") {
          tell(text);
          if (Notification.isSupported())
            try {
              new Notification({ title: "皮皮猫浏览器", body: text }).show();
            } catch {}
        }
        return step.type === "script-info"
          ? `脚本说明：${String(p.text || "（空）")}`
          : "通知已记录";
      }
      if (step.type === "new-window") {
        const url = normalizeScriptUrl(String(p.url), t.state.url || c.getURL(), search),
          child = await openTab(
            {
              private: t.state.private,
              name: String(p.name),
              userAgent: String(p.ua),
            },
            !p.background,
            false,
          );
        try {
          if (p.proxy) {
            const proxy = { server: String(p.proxy), bypass: "", username: "" };
            if (child.state.private)
              privateProxies.set(child.state.profile, proxy);
            else store.data.proxies[child.state.profile] = proxy;
          }
          const wc = materialize(child).webContents;
          await child.ready;
          if (p.proxy)
            await setupSession(
              child.state.profile,
              child.state.private,
            ).setProxy({
              mode: "fixed_servers",
              proxyRules: String(p.proxy),
              proxyBypassRules: "",
            });
          if (signal.aborted) throw Error("脚本已停止");
          const childTarget=makeScriptTarget(child,wc,true);
          if(p.proxy)await navigateUrl(wc,{...createNavigateUrlStep('open'),url},timeout,signal,search);
          else await childTarget.navigateUrl({...createNavigateUrlStep('open'),url},timeout,signal);
          if (context.node.child) {
            child.boundScript = {
              ...context.node.child,
              config: materializedConfig(context.node.child),
            };
            child.boundConfig = child.boundScript.config;
          }
          if (context.node.child && p.runNow){
            await seats.requireStart(child.state.id);
            scriptRunner.start(
              child.boundScript!.config,
              p.proxy?makeScriptTarget(child,wc,true):childTarget,
              undefined,
              child.boundScript,
            );
          }
          if (!p.background) activate(child.state.id);
          publish(true);
          return "已新建独立账号标签";
        } catch (error) {
          if (!child.state.private)
            delete store.data.proxies[child.state.profile];
          await closeTab(child, false);
          throw error;
        }
      }
      if (step.type === "run-plugin") {
        if (!context.node.plugin) throw Error("插件未校验");
        const deadline=Date.now()+timeout,own=new AbortController(),abort=()=>own.abort();
        signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
        const remaining=()=>{if(own.signal.aborted||Date.now()>=deadline)throw new ScriptHaltError('插件已停止或超时');return Math.max(1,deadline-Date.now());};
        const documentCall=async(value:unknown)=>{web();remaining();return bounded(c.executeJavaScriptInIsolatedWorld(WORLD,[{code:'('+legacyDocument.toString()+')('+JSON.stringify(value)+')'}]),deadline,own.signal);};
        const legacy=p.compatibility==='zd'?new LegacyPluginSession({
          snapshot:()=>documentCall({op:'snapshot'}),applyDocument:documentCall,
          metadata:()=>({current:t.state.id,showing:current()?.state.id||t.state.id,windows:tabs.map((w,index)=>({id:w.state.id,index,name:w.state.name||w.state.title,ua:w.state.userAgent||userAgent(w.state.mobile)}))}),
          run:async(config,files)=>{if(!context.run)throw Error('缺少插件脚本执行能力');await context.run(config,files,own.signal);},
          request:input=>pluginRequest(input,async(request,requestSignal)=>{
            remaining();const response=await bounded(c.session.fetch(request.url,{method:request.method,headers:request.headers,body:request.body,credentials:'include',redirect:'manual',signal:requestSignal}),deadline,requestSignal);
            const reader=response.body?.getReader(),chunks:Uint8Array[]=[];let size=0;
            if(reader)try{for(;;){const next=await bounded(reader.read(),deadline,requestSignal);if(next.done)break;size+=next.value.length;if(size>1024*1024)throw Error('插件响应超过1 MiB');chunks.push(next.value);}}finally{await reader.cancel().catch(()=>{});}
            const headers:Record<string,string[]>={};response.headers.forEach((value,key)=>{headers[key]=[value];});return{status:response.status,headers,body:Buffer.concat(chunks)};
          },decodePluginResponse,own.signal),
          window:async input=>{
            remaining();const w=tabs.find(w=>w.state.id===input.id);if(!w)throw Error('窗口已关闭');
            if(w!==t&&['running','paused'].includes(scriptRunner.get(w.state.id)?.status||''))throw Error('请先停止其他窗口脚本再修改');
            if(input.action==='close'){if(w!==t&&['running','paused'].includes(scriptRunner.get(w.state.id)?.status||''))throw Error('请先停止其他窗口脚本再关闭');await closeTab(w,false);return;}
            if(input.action==='proxy'){
              const v=input.value;if(typeof v?.host!=='string'||!Number.isInteger(v.port)||v.port<1||v.port>65535||typeof v.user!=='string'||typeof v.password!=='string')throw Error('代理配置无效');
              await proxy({server:'http://'+v.host+':'+v.port,bypass:'',username:v.user,password:v.password},w);return;
            }
            if(typeof input.value!=='string'||input.value.length>500||/[\r\n]/.test(input.value))throw Error('窗口名称或UA无效');
            if(input.action==='name')w.state.name=input.value;else{w.state.userAgent=input.value;contents(w)?.setUserAgent(input.value||userAgent(w.state.mobile));}publish(true);
          },status:value=>tell(value)
        },t.legacyTemporary??=new Map(),{network:!!p.allowNetwork,windows:!!p.allowWindows}):undefined;
        try{
        const plugin=legacy?{...context.node.plugin,code:legacyPluginCode(context.node.plugin.code,String(p.argument||'[]'),await legacy.state())}:context.node.plugin;
        const result=await executePlugin(
          plugin,
          String(p.argument),
          timeout,
          signal,
          async (method, payload, remaining, pluginSignal) => {
            if(method==='legacy'){if(!legacy)throw Error('未开启参考插件兼容模式');return legacy.reply(payload);}
            if (!["delay", "navigate"].includes(method)) web();
            return pluginAction(target, async (params, timeout, signal) =>
              (await domOperation(c, "get-text", params, timeout, signal)).text,
              method, payload, remaining, pluginSignal);

          },
        );
        if(legacy?.fatal)throw new ScriptHaltError(legacy.fatal);return result;
        }catch(error){if(legacy?.mutated)throw new ScriptHaltError((error as Error).message+'；兼容插件已派发操作，请检查页面后再运行');throw error;}
        finally{own.abort();signal.removeEventListener('abort',abort);}
      }
      web();
      if (step.type === "fill-random") {
        try {
          const value = generateRandomInput(p, (upper) => randomInt(upper)),
            nonce = randomUUID(),
            key = String(p.saveAs || "");
          if (key) parseRuntimeValues({ ...values, [key]: value });
          await domOperation(c, "prepare-input", p, timeout, signal, nonce);
          await domOperation(
            c,
            "commit-input",
            {},
            timeout,
            signal,
            nonce,
            value,
          );
          await scriptDelay(100, signal);
          await domOperation(
            c,
            "verify-input",
            {},
            timeout,
            signal,
            nonce,
            value,
          );
          if (key) values[key] = value;
          return `已填写随机内容（${Array.from(value).length}字），回查通过`;
        } catch (error) {
          if (signal.aborted) throw error;
          throw new ScriptHaltError(
            "随机填写未完成，已阻止后续父子步骤：" + (error as Error).message,
          );
        }
      }
      if (step.type === "go-back" || step.type === "go-forward")
        return navigateHistory(
          c,
          step.type === "go-back" ? -1 : 1,
          timeout,
          signal,
        );
      if (step.type === "captcha") {
        try {
          if (String(p.recognition || "image-review").startsWith("text-")) {
            const nonce = randomUUID(),
              selected = await domOperation(
                c,
                "captcha-text",
                p,
                timeout,
                signal,
                nonce,
              );
            const value =
              p.recognition === "text-auto"
                ? selected.candidate
                : await context.review(
                    (await c.capturePage()).toDataURL(),
                    selected.candidate,
                    "请核对页面可见的文字验证码，确认后只填写，不提交。",
                  );
            if (!new RegExp(`^[0-9]{${Number(p.codeLength)}}$`).test(value))
              throw Error("确认内容与验证码位数不符");
            await domOperation(
              c,
              "captcha-text-check",
              {},
              timeout,
              signal,
              nonce,
            );
            await domOperation(
              c,
              "commit-input",
              {},
              timeout,
              signal,
              nonce,
              value,
            );
            await scriptDelay(100, signal);
            await domOperation(
              c,
              "verify-input",
              {},
              timeout,
              signal,
              nonce,
              value,
            );
            return p.recognition === "text-auto"
              ? "已自动填写唯一的可见文字验证码，回查通过，未提交"
              : "已填写确认的文字验证码，未提交";
          }
          const nonce = randomUUID(),
            selected = await domOperation(
              c,
              "captcha",
              p,
              timeout,
              signal,
              nonce,
            ),
            image = await c.capturePage(selected.rect),
            bytes = image.toPNG();
          if (signal.aborted) throw Error("脚本已停止");
          let candidate = "",
            message = "请确认图片并输入验证码，确认后才填写，不自动提交。";
          if (p.ocr && store.data.settings.ocrEnabled) {
            const result = await recognizeImage(bytes, timeout, signal);
            candidate = result.text;
            message = result.available
              ? "本机 OCR 候选可能不准确，请核对后确认。"
              : result.message || "OCR 不可用，请手动输入。";
          } else if (p.ocr)
            message = "本机 OCR 在设置中处于关闭状态，请手动确认输入。";
          const value = await context.review(
            image.toDataURL(),
            candidate,
            message,
          );
          if (signal.aborted) throw Error("脚本已停止");
          const current = await domOperation(
              c,
              "captcha-check",
              {},
              timeout,
              signal,
              nonce,
            ),
            now = await c.capturePage(current.rect);
          if (!bytes.equals(now.toPNG()))
            throw Error("验证码图片已改变，请重新运行确认");
          await domOperation(
            c,
            "fill-captcha",
            {},
            timeout,
            signal,
            nonce,
            value,
          );
          await scriptDelay(100, signal);
          const filled = await domOperation(
            c,
            "captcha-value",
            {},
            timeout,
            signal,
            nonce,
          );
          if (filled.value !== value)
            throw Error("网页未保留已确认的验证码，后续步骤已阻止");
          return "已填写确认的验证码，未自动提交";
        } catch (error) {
          if (signal.aborted) throw error;
          throw new ScriptHaltError(
            "验证码步骤未完成，已阻止后续父子步骤：" + (error as Error).message,
          );
        }
      }
      const result = await domOperation(c, step.type, p, timeout, signal);
      if (step.type === "if-text" || step.type === "if-number")
        return result.condition === true;
      if (step.type === "compare-click") {
        const text = String(result.condition ? p.trueText : p.falseText);
        if (text)
          await target.clickText(
            {
              ...createClickTextStep(step.id),
              text,
              recognition: (p.recognition || "auto") as
                "auto" | "dom" | "egret",
            },
            timeout,
            signal,
          );
        return `数值条件${result.condition ? "成立" : "不成立"}，分支已执行`;
      }
      return step.type === "replace-text"
        ? `已替换 ${result.count} 处可见文字`
        : "图片链接已点击";
    },
  };
  return target;
}
async function action(value: BrowserAction) {
  const t = current(),
    c = contents(t);
  if (
    recording?.model.state.tabId === t.state.id &&
    ["back", "forward", "reload"].includes(value)
  )
    await flushRecording(false);
  if (recording?.model.state.tabId === t.state.id && value === "home") {
    recording.model.warn("返回浏览器首页未转换为网页脚本；录制已结束。");
    await flushRecording();
  }
  if (["back", "forward", "reload", "stop", "home", "mobile"].includes(value))
    scriptRunner.stop(t.state.id, "已操作网页导航，脚本已停止");
  notice = null;
  switch (value) {
    case "new-tab":
      await openTab().catch(()=>{});
      return;
    case "private-tab":
      await openTab({private:true},true,true,tabs.length>=seats.limit).catch(()=>{});
      return;
    case "close-tab":
      void closeTab(t);
      return;
    case "reopen-tab": {
      const old = closedTabs[0];
      if (old) {await openTab(old,true,true,tabs.length>=seats.limit);closedTabs.shift();}
      else tell("没有可恢复的标签");
      return;
    }
    case "bookmark":
      if (t.state.mode === "web" && isWebUrl(t.state.url)) {
        const list=account.library(store.data).bookmarks;
        const i = list.findIndex((p) => p.url === t.state.url);
        if (i >= 0) list.splice(i, 1);
        else
          list.unshift({
            id: randomUUID(),
            url: t.state.url,
            title: t.state.title,
            time: Date.now(),
          });
        revision++;account.tick();
      }
      break;
    case "home":
      c?.stop();
      t.state.mode = "home";
      t.state.loading = false;
      t.state.error = null;
      break;
    case "stop":
      c?.stop();
      t.state.loading = false;
      break;
    case "reload":
      if (t.state.url) {
        recordNavigation(t, createReloadPageStep(randomUUID()));
        t.state.mode = "web";
        if (t.state.error || !c) void loadTab(t, t.state.url).catch(error=>tell(error.message));
        else { const post=isPostPage(c);if(post)void reloadPost(c,30000,new AbortController().signal).catch(error=>tell(error.message));else c.reload(); }
      }
      break;
    case "back":
      if (t.state.mode === "home" && t.state.url) {
        t.state.mode = "web";
        if (!c) void loadTab(t, t.state.url).catch(error=>tell(error.message));
      } else if (c?.navigationHistory.canGoBack()) {
        recordNavigation(t, createAdvancedStep("go-back", randomUUID()));
        t.state.mode = "web";
        t.state.error = null;
        c.navigationHistory.goBack();
      }
      break;
    case "forward":
      if (c?.navigationHistory.canGoForward()) {
        recordNavigation(t, createAdvancedStep("go-forward", randomUUID()));
        t.state.mode = "web";
        t.state.error = null;
        c.navigationHistory.goForward();
      }
      break;
    case "zoom-in":
      zoom(t, 0.1);
      break;
    case "zoom-out":
      zoom(t, -0.1);
      break;
    case "zoom-reset":
      zoom(t, 0, true);
      break;
    case "print":
      print(t);
      break;
    case "fullscreen":
      win.setFullScreen(!win.isFullScreen());
      break;
    case "mobile":
      t.state.mobile = !t.state.mobile;
      c?.setUserAgent(userAgent(t.state.mobile));
      if (t.state.mode === "web") c?.reload();
      break;
    case "find-close":
      c?.stopFindInPage("clearSelection");
      find = { active: false, matches: 0, ordinal: 0 };
      break;
  }
  applyLayout();
  publish(true);
}
async function external(url: string) {
  try {
    const u = new URL(url);
    if (!["mailto:", "tel:"].includes(u.protocol)) {
      tell("这个链接类型暂不支持");
      return;
    }
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      message: "使用外部应用打开链接？",
      detail: url.slice(0, 500),
      buttons: ["取消", "打开"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response === 1) await shell.openExternal(url);
  } catch {
    tell("无法打开这个链接");
  }
}
function shortcuts(c: WebContents) {
  c.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown") return;
    const ctrl = input.control || input.meta,
      key = input.key.toLowerCase();
    let command: BrowserAction | undefined;
    if ((ctrl && key === "l") || key === "f6") {
      e.preventDefault();
      focusShell();
      win.webContents.send("browser:focus-address");
      return;
    }
    if (ctrl && key === "f") {
      e.preventDefault();
      focusShell("find");
      return;
    }
    if (ctrl && (key === "h" || key === "j" || (input.shift && key === "o"))) {
      e.preventDefault();
      focusShell(
        key === "h" ? "history" : key === "j" ? "downloads" : "bookmarks",
      );
      return;
    }
    if (ctrl && key === "t") command = input.shift ? "reopen-tab" : "new-tab";
    else if (ctrl && key === "n")
      command = input.shift ? "private-tab" : "new-tab";
    else if (ctrl && key === "w") command = "close-tab";
    else if ((ctrl && key === "r") || key === "f5") command = "reload";
    else if (ctrl && key === "d") command = "bookmark";
    else if (ctrl && key === "p") command = "print";
    else if (ctrl && ["+", "=", "add"].includes(key)) command = "zoom-in";
    else if (ctrl && ["-", "subtract"].includes(key)) command = "zoom-out";
    else if (ctrl && key === "0") command = "zoom-reset";
    else if (key === "f11") command = "fullscreen";
    else if (input.alt && key === "arrowleft") command = "back";
    else if (input.alt && key === "arrowright") command = "forward";
    else if (input.alt && key === "home") command = "home";
    else if (key === "escape" && find.active) {
      e.preventDefault();
      action("find-close");
      focusShell("browser");
      return;
    } else if (ctrl && key === "tab") {
      e.preventDefault();
      const i = tabs.indexOf(current());
      activate(
        tabs[(i + (input.shift ? -1 : 1) + tabs.length) % tabs.length].state.id,
      );
      focusShell("browser");
      return;
    }
    if (command) {
      e.preventDefault();
      action(command);
    }
  });
}
async function library(
  kind: Library,
  operation: string,
  data: { id?: string; title?: string; url?: string; query?: string } = {},
) {
  const shelf=account.library(store.data);
  let list = shelf[kind];
  if (operation === "remove") list = list.filter((p) => p.id !== data.id);
  else if (operation === "clear") {
    const ids=new Set(list.map(row=>row.id));
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      message: `清空全部${kind === "history" ? "浏览历史" : "书签"}？${cloudDesktop && shelf!==store.data?'删除将同步到同一账号的其他设备。':''}`,
      buttons: ["取消", "清空"],
      defaultId: 0,
      cancelId: 0,
    });
    list=shelf[kind];
    if (response === 1) list = list.filter(row=>!ids.has(row.id));
  } else if (operation === "edit" && kind === "bookmarks") {
    const p = list.find((p) => p.id === data.id);
    if (p && typeof data.title === "string" && typeof data.url === "string") {
      const url = normalizeNavigation(data.url);
      p.title = data.title.slice(0, 2048) || new URL(url).hostname;
      p.url = url;
    }
  } else if (operation === "export" && kind === "bookmarks") {
    const result = await dialog.showSaveDialog(win, {
      title: "导出书签",
      defaultPath: "皮皮猫书签.json",
      filters: [{ name: "书签 JSON", extensions: ["json"] }],
    });
    if (!result.canceled && result.filePath)
      fs.writeFileSync(
        result.filePath,
        JSON.stringify({ version: 1, bookmarks: list }, null, 2),
      );
  } else if (operation === "import" && kind === "bookmarks") {
    const result = await dialog.showOpenDialog(win, {
      title: "导入书签 JSON",
      properties: ["openFile"],
      filters: [{ name: "书签 JSON", extensions: ["json"] }],
    });
    list=shelf.bookmarks;
    if (!result.canceled && result.filePaths[0]) {
      const file = result.filePaths[0];
      if (fs.statSync(file).size > 5 * 1024 * 1024)
        throw Error("书签文件不能超过 5 MB");
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      const imported = sanitizeData(
        { bookmarks: raw.bookmarks },
        store.data.settings.downloadPath,
      ).bookmarks;
      list=importBookmarks(list,imported,randomUUID);
      tell(`已读取 ${imported.length} 条书签`);
    }
  }
  if (operation !== "list" && operation !== "export") {
    shelf[kind]=list.slice(0,10000);account.tick();
    revision++;
    publish(true);
  }
  const q = (typeof data.query === "string" ? data.query : "").toLowerCase();
  return shelf[kind]
    .filter((p) => !q || (p.title + " " + p.url).toLowerCase().includes(q))
    .slice(0, 500);
}
async function proxy(value?: {
  server: string;
  bypass: string;
  username: string;
  password?: string;
}, selected?:Tab): Promise<ProxySettings> {
  const t = selected||current(),
    key = t.state.profile;
  if (value) {
    if (
      typeof value.server !== "string" ||
      typeof value.bypass !== "string" ||
      typeof value.username !== "string"
    )
      throw Error("代理设置无效");
    const server = value.server.trim();
    if (server && !/^(https?|socks5?):\/\/[^\s/@:]+:\d{1,5}$/.test(server))
      throw Error("格式应为 http://主机:端口 或 socks5://主机:端口");
    if (
      server &&
      (Number(server.split(":").pop()) > 65535 ||
        Number(server.split(":").pop()) < 1)
    )
      throw Error("代理端口必须在 1–65535 之间");
    if (value.password && !safeStorage.isEncryptionAvailable())
      throw Error("系统凭据加密不可用，无法保存代理密码");
    const old = proxyFor(t);
    const updated = {
      server,
      bypass: value.bypass.slice(0, 512),
      username: value.username.slice(0, 256),
      encryptedPassword:
        value.password === undefined
          ? old?.encryptedPassword
          : value.password
            ? safeStorage.encryptString(value.password).toString("base64")
            : "",
    };
    if (t.state.private) privateProxies.set(key, updated);
    else store.data.proxies[key] = updated;
    await configureProxy(t);
    await setupSession(key, t.state.private).closeAllConnections();
    publish(true);
    tell("当前账号空间的代理已更新，重新加载网页后生效");
  }
  const p = proxyFor(t);
  return {
    server: p?.server || "",
    bypass: p?.bypass || "",
    username: p?.username || "",
    hasPassword: !!p?.encryptedPassword,
  };
}
function trusted(e: IpcMainInvokeEvent) {
  if (
    !win ||
    e.sender !== win.webContents ||
    e.senderFrame !== win.webContents.mainFrame
  )
    throw Error("Untrusted sender");
}
function setupIpc() {
  const guest = (e: Electron.IpcMainEvent | IpcMainInvokeEvent) =>
    !!recording &&
    e.sender.id === recording.wcId &&
    e.senderFrame === e.sender.mainFrame &&
    tabs.some((t) => contents(t) === e.sender);
  ipcMain.handle("recorder:ready", (e) =>
    guest(e) && recording?.model.state.status === "recording"
      ? recording.token
      : "",
  );
  ipcMain.on("recorder:flushed", async (e, token) => {
    const session = recording;
    if (session && guest(e) && token === session.token) {
      await session.events;
      session.flushed?.();
    }
  });
  ipcMain.on("recorder:event", (e, token, payload) => {
    if (
      !guest(e) ||
      token !== recording?.token ||
      recording?.model.state.status !== "recording"
    )
      return;
    const session = recording;
    session.events = session.events.then(async () => {
      if (session.model.state.status !== "recording") return;
      try {
        if (typeof payload?.warning === "string")
          session.model.warn(payload.warning);
        else if (
          payload?.step &&
          ["click-text", "submit-form"].includes(payload.step.type)
        )
          session.model.add(
            payload.step,
            typeof payload.key === "string" ? payload.key.slice(0, 100) : "",
          );
        else throw Error("不支持的页面动作");
      } catch {
        session.model.warn("有动作超出可录制范围，未录入；请检查并手动补充。");
      }
      publish();
    });
  });
  ipcMain.on("recorder:canvas", (e, token, point) => {
    if (
      !guest(e) ||
      token !== recording?.token ||
      recording?.model.state.status !== "recording" ||
      !point ||
      ![point.x, point.y].every(Number.isFinite)
    )
      return;
    const session = recording;
    session.events = session.events.then(async () => {
      if (session.model.state.status !== "recording") return;
      try {
        const candidate = await egretOperation(
          e.sender,
          {
            op: "record-consume",
            session: session.model.state.id,
            x: point.x,
            y: point.y,
          },
          Date.now() + 2000,
          new AbortController().signal,
        );
        if (!candidate?.text || !candidate.index)
          throw Error("没有唯一可见文字目标");
        session.model.add({
          ...createClickTextStep("egret-recorded"),
          text: candidate.text,
          index: candidate.index,
          caseSensitive: true,
          recognition: "auto",
        });
      } catch {
        session.model.warn(
          "该画布动作未能对应唯一Egret文字控件，未录入；请手动配置。",
        );
      }
      publish();
    });
  });
  const handle = (channel: string, fn: (...args: any[]) => any) =>
    ipcMain.handle(`browser:${channel}`, async (e, ...args) => {
      trusted(e);
      try {
        return await fn(...args);
      } catch (error) {
        tell((error as Error).message);
        throw error;
      }
    });
  handle("state", snapshot);
  handle("promotions",()=>account.promotions());
  handle("account", (action:AccountAction,input?:{username:string;password:string})=>account.run(action,input).finally(()=>seats.refresh().catch(()=>{})));
  const aiAssistant=getAiAssistant();
  handle("ai-configuration",()=>aiAssistant.configuration());
  handle("ai-configure",(value)=>aiAssistant.configure(value));
  handle("ai-analyze",(value)=>aiAssistant.analyze(value));
  handle("ai-cancel",(id)=>aiAssistant.cancel(id));
  handle("ui-tree", () => {
    const c = contents();
    if (!c || current().state.mode !== "web") throw Error("请先打开网页");
    return readEgretTree(c, Date.now() + 3000, new AbortController().signal);
  });
  handle("script-panel", (open: unknown, width: unknown) => {
    if (
      typeof open !== "boolean" ||
      typeof width !== "number" ||
      !Number.isInteger(width) ||
      width < 220 ||
      width > 380
    )
      throw Error("侧栏宽度无效");
    scriptPanel = { open, width };
    scriptToggle?.setOpen(open);
    applyLayout();
  });
  handle("recording", async (action: unknown, options: unknown) => {
    const value =
      options && typeof options === "object"
        ? (options as {
            id?: string;
            mode?: "new" | "merge";
            position?: number;
          })
        : {};
    if (action === "start") {
      if (recording) throw Error("请先保存或丢弃现有录制");
      const t = current(),
        c = contents(t);
      if (t.state.mode !== "web" || !c || t.state.loading || t.state.error)
        throw Error("请先打开并等待网页加载完成");
      if (
        ["running", "paused"].includes(
          scriptRunner.get(t.state.id)?.status || "",
        )
      )
        throw Error("脚本执行中不能录制");
      recording = {
        model: new ScriptRecording(
          randomUUID(),
          t.state.id,
          randomUUID,
          c.getURL(),
        ),
        token: randomUUID(),
        wcId: c.id,
        events: Promise.resolve(),
        base: structuredClone(tabConfig(t)),
      };
      await setupEgretRecording(c);
      c.send("recorder:control", { command: "start", token: recording!.token });
      publish();
      return;
    }
    if (!recording || value.id !== recording.model.state.id)
      throw Error("录制已失效，请重新打开面板");
    if (action === "finish") {
      await flushRecording();
      return;
    }
    if (action === "discard") {
      const c = contents(
        tabs.find((t) => t.state.id === recording!.model.state.tabId),
      );
      c?.send("recorder:control", {
        command: "discard",
        token: recording.token,
      });
      recording.flushed?.();
      if (c)
        await egretOperation(
          c,
          { op: "record-stop" },
          Date.now() + 500,
          new AbortController().signal,
        ).catch(() => {});
      recording = undefined;
      publish();
      return;
    }
    if (action !== "apply") throw Error("录制操作无效");
    const t = current();
    if (t.state.id !== recording.model.state.tabId)
      throw Error("请切回录制所属标签再保存");
    if (JSON.stringify(tabConfig(t)) !== JSON.stringify(recording.base))
      throw Error(
        "原脚本已修改，请先导出预览或丢弃本次录制后重录，避免覆盖变更",
      );
    const config = recording.model.apply(
      tabConfig(t),
      value.mode!,
      value.position!,
    );
    t.boundScript = undefined;
    t.boundConfig = config;
    recording = undefined;
    publish(true);
  });
  handle("navigate", (input: unknown) =>
    navigate(typeof input === "string" ? input : ""),
  );
  const actions: BrowserAction[] = [
    "back",
    "forward",
    "reload",
    "stop",
    "home",
    "dismiss-notice",
    "new-tab",
    "private-tab",
    "close-tab",
    "reopen-tab",
    "bookmark",
    "zoom-in",
    "zoom-out",
    "zoom-reset",
    "print",
    "fullscreen",
    "mobile",
    "find-close",
  ];
  handle("action", (value: BrowserAction) => {
    if (actions.includes(value)) return action(value);
  });
  handle("tab", (operation: string, id: string) => {
    const t = tabs.find((t) => t.state.id === id);
    if (!t) return;
    if (operation === "activate") {
      activate(id);
      focusShell("browser");
    } else if (operation === "close") return closeTab(t);
    else if (operation === "duplicate")
      return openTab({ ...t.state, id: randomUUID() }).then(()=>{},()=>{});
  });
  handle("layout", (value: ViewLayout) => {
    if (
      !value ||
      ![value.x, value.y, value.width, value.height].every(
        (n) => typeof n === "number" && Number.isFinite(n),
      ) ||
      value.width < 0 ||
      value.height < 0 ||
      value.width > 20000 ||
      value.height > 20000
    )
      return;
    layout = {
      x: Math.round(value.x),
      y: Math.round(value.y),
      width: Math.round(value.width),
      height: Math.round(value.height),
      visible: value.visible === true,
    };
    applyLayout();
  });
  handle("preview", async () => {
    const c = contents();
    if (!c || current().state.mode !== "web" || current().state.error)
      return null;
    try {
      return (await c.capturePage(undefined, { stayHidden: true })).toDataURL();
    } catch {
      return null;
    }
  });
  handle("tab-preview", (id: unknown) => {
    const t =
      typeof id === "string" ? tabs.find((t) => t.state.id === id) : undefined;
    return t ? captureTabPreview(t) : null;
  });
  const saveScriptConfig=(value:unknown)=>{
    const config = parseScriptConfig(value),
      t = current();
    if (t.boundConfig || t.boundScript) {
      if (JSON.stringify(config) !== JSON.stringify(t.boundScript?.config))
        t.boundScript = undefined;
      t.boundConfig = config;
    } else store.data.scriptConfig = config;
    publish(true);
  };
  handle("script-config",saveScriptConfig);
  const editableScripts = (t: Tab) => {
    if (
      ["running", "paused"].includes(
        scriptRunner.get(t.state.id)?.status || "",
      ) ||
      recording?.model.state.tabId === t.state.id
    )
      throw Error("请先停止脚本或结束录制，再修改脚本列表");
  };
  handle("ai-apply",(value)=>{
    const t=current();editableScripts(t);
    if(t.state.id!==value.tabId||JSON.stringify(tabConfig(t))!==JSON.stringify(parseScriptConfig(value.base)))throw Error("窗口或脚本已变化，请重新分析");
    saveScriptConfig(value.config);
  });
  handle("account-script",(command:import('../core/account/script-library.ts').ScriptCommand)=>{
    const t=current();
    if(t.state.private && command.action==='save')throw Error('隐私窗口脚本只保存在本机');
    const before=JSON.stringify(tabConfig(t));
    const template=command.action==='save-window'?captureWindow(t.state,!cloudDesktop):undefined;
    return account.script(command,(command.action==='save'||template)?parseScriptConfig(tabConfig(t)):undefined,async (value,definition)=>{
      if(definition){
        const full = tabs.length >= seats.limit;
        if (full && current() !== t) throw Error(windowLimitMessage(seats.limit));
        const child=await openTab({...definition,mode:definition.url?'web':'home',title:definition.name||'新标签',scriptConfig:value},full,false,full);
        store.flush();
        if(store.error){
          const error=store.error;
          if(full){tabs.splice(tabs.indexOf(child),1,t);activeId=t.state.id;publish(true);}
          else await closeTab(child,false);
          throw Error(error);
        }
        if(full)activate(child.state.id);
        return;
      }
      if(current()!==t || JSON.stringify(tabConfig(t))!==before)throw Error('窗口或脚本已变化，请重新载入');
      editableScripts(t);
      const priorConfig=t.boundConfig,priorFile=t.boundScript;
      t.boundScript=undefined;t.boundConfig=value;
      persist();store.flush();
      if(store.error){
        const error=store.error;t.boundConfig=priorConfig;t.boundScript=priorFile;publish(true);
        throw Error(error);
      }
      publish();
    },template);
  });
  handle('legacy-import',async(input:import('../shared/legacy-bundle.ts').LegacyImportInput)=>{
    const t=current();editableScripts(t);
    const before=JSON.stringify(tabConfig(t));
    const check=()=>{editableScripts(t);if(current()!==t||!tabs.includes(t)||input.tabId!==t.state.id||before!==JSON.stringify(tabConfig(t))||JSON.stringify(parseScriptConfig(input.base))!==before)throw Error('窗口或脚本已变化，未覆盖，请重新打开转换窗口');};
    check();const bundle=prepareLegacyBundle(input);if(!bundle.config)throw Error(bundle.issues.filter(i=>i.level==='error').map(i=>i.path+'：'+i.message).join('\n'));
    const installed=await installLegacyFiles(path.join(app.getPath('userData'),'scripts'),bundle);
    try{check();t.boundScript=undefined;t.boundConfig=installed.config;publish(true);return {config:installed.config,name:input.entry,filePath:installed.filePath};}
    catch(error){await installed.cleanup();throw error;}
  });
  handle("script-import", async () => {
    const t = current();
    editableScripts(t);
    const before = JSON.stringify(tabConfig(t));
    const result = await dialog.showOpenDialog(win, {
      title: "读取本地脚本",
      properties: ["openFile"],
      filters: [{ name: "皮皮猫 JSON 脚本集", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const loaded = await readEditableScriptFile(result.filePaths[0]);
    editableScripts(t);
    if (
      current() !== t ||
      !tabs.includes(t) ||
      JSON.stringify(tabConfig(t)) !== before
    )
      throw Error("窗口或脚本已变化，未覆盖当前配置，请重新读取");
    t.boundScript = undefined;
    t.boundConfig = loaded.config;
    publish(true);
    return loaded;
  });
  handle("script-clear", () => {
    const t = current();
    editableScripts(t);
    const config = { ...tabConfig(t), steps: [] };
    t.boundScript = undefined;
    t.boundConfig = config;
    publish(true);
    return config;
  });
  handle("script-file-choose", async () => {
    const result = await dialog.showOpenDialog(win, {
      title: "选择本地脚本集",
      properties: ["openFile"],
      filters: [
        { name: "皮皮猫 JSON 脚本集", extensions: ["json"] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return inspectScriptFile(result.filePaths[0]);
  });
  handle("plugin-file-choose", async () => {
    const selected = await dialog.showOpenDialog(win, {
      title: "选择明文 JS 插件",
      properties: ["openFile"],
      filters: [{ name: "JS 插件", extensions: ["js", "zdjs"] }],
    });
    if (selected.canceled || !selected.filePaths[0]) return null;
    const plugin = await readPluginFile(
      selected.filePaths[0],
      undefined,
      new AbortController().signal,
      10000,
    );
    return { filePath: plugin.filePath };
  });
  handle("script-resume", async (tabId: unknown, runId: unknown, value: unknown) => {
    if (typeof tabId !== "string" || typeof runId !== "string")
      throw Error("运行参数无效");
    await seats.requireStart(tabId);
    scriptRunner.resume(
      tabId,
      runId,
      typeof value === "string" ? value : undefined,
    );
  });
  handle("script-pause", (tabId: unknown, runId: unknown) => {
    if (typeof tabId !== "string" || typeof runId !== "string")
      throw Error("运行参数无效");
    scriptRunner.pause(tabId, runId);
  });
  handle("script-export", async (value: unknown) => {
    const config = parseScriptConfig(value),
      text = serializeScriptFile(config, "皮皮猫脚本集");
    const result = await dialog.showSaveDialog(win, {
      title: "保存脚本到本地",
      defaultPath: "皮皮猫脚本集.pipimao.json",
      filters: [{ name: "皮皮猫 JSON 脚本集", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePath) return null;
    if (path.extname(result.filePath).toLowerCase() !== ".json")
      throw Error("请将脚本集导出为 .json 文件");
    await fs.promises.writeFile(result.filePath, text, { encoding: "utf8" });
    return { filePath: result.filePath, name: path.basename(result.filePath) };
  });
  handle(
    "script-start",
    async (value: unknown, stepId: unknown, runtimeInput: unknown) => {
      const values = parseRuntimeValues(runtimeInput);
      if (recording?.model.state.tabId === current().state.id)
        throw Error("请先保存或丢弃录制，再运行脚本");
      const config = parseScriptConfig(value),
        selected = scriptPlan(
          config,
          typeof stepId === "string" ? stepId : undefined,
        ),
        t = current();
      await seats.requireStart(t.state.id);
      let initiatingNavigation =
        selected[0].type === "navigate-url" ||
        selected[0].type === "run-local-script" ||
        isAdvanced(selected[0]);
      if (!initiatingNavigation && (t.state.mode !== "web" || t.state.error))
        throw Error("请先在当前标签打开一个网页");
      const c =
        contents(t) ||
        (initiatingNavigation ? materialize(t).webContents : undefined);
      if (!c || c.isDestroyed()) throw Error("目标标签不可用");
      if (["running", "paused"].includes(scriptRunner.get(t.state.id)?.status || "")) throw Error("当前标签已有脚本正在运行");
      const result = scriptRunner.start(
        config,
        makeScriptTarget(t, c, initiatingNavigation, values),
        typeof stepId === "string" ? stepId : undefined,
        !stepId &&
          t.boundScript &&
          JSON.stringify(config) === JSON.stringify(t.boundScript.config)
          ? t.boundScript
          : undefined,
      );
      if (t.boundConfig || t.boundScript) t.boundConfig = config;
      else store.data.scriptConfig = config;
      publish(true);
      return result;
    },
  );
  handle("script-stop", (tabId: unknown) => {
    if (typeof tabId === "string" && tabs.some((t) => t.state.id === tabId))
      scriptRunner.stop(tabId);
  });
  handle("library", (kind: Library, operation: string, data: any) => {
    if (
      !["history", "bookmarks"].includes(kind) ||
      !["list", "remove", "clear", "edit", "import", "export"].includes(
        operation,
      )
    )
      throw Error("操作无效");
    return library(kind, operation, data || {});
  });
  handle("download", async (id: string, operation: string) => {
    const d = allDownloads().find((d) => d.id === id),
      item = liveDownloads.get(id);
    if (!d) return;
    if (operation === "pause" && item) {
      item.pause();
      d.status = item.isPaused() ? "paused" : "progressing";
    } else if (operation === "resume") {
      if (item?.canResume()) {
        item.resume();
        d.status = "progressing";
      } else tell("这个任务无法续传，请重新下载");
    } else if (operation === "retry" && isWebUrl(d.url)) {
      const c = contents();
      if (c) c.downloadURL(d.url);
      else tell("请先打开一个网页，再重新下载");
    } else if (operation === "cancel") item?.cancel();
    else if (operation === "show") shell.showItemInFolder(d.path);
    else if (operation === "open" && d.status === "completed") {
      const { response } = await dialog.showMessageBox(win, {
        type: "question",
        message: "使用系统应用打开下载文件？",
        detail: d.path,
        buttons: ["取消", "打开"],
        defaultId: 0,
        cancelId: 0,
      });
      if (response === 1) {
        const error = await shell.openPath(d.path);
        if (error) tell(error);
      }
    } else if (operation === "remove" && !item) {
      store.data.downloads = store.data.downloads.filter((d) => d.id !== id);
      privateDownloads = privateDownloads.filter((d) => d.id !== id);
    }
    publish(true);
  });
  handle("settings", (value: any) => {
    if (!value || typeof value !== "object") return;
    const s = store.data.settings;
    if (["bing", "baidu", "google"].includes(value.search))
      s.search = value.search;
    if (typeof value.restoreTabs === "boolean")
      s.restoreTabs = value.restoreTabs;
    if (typeof value.askDownload === "boolean")
      s.askDownload = value.askDownload;
    if (typeof value.ocrEnabled === "boolean") s.ocrEnabled = value.ocrEnabled;
    if (typeof value.aiEnabled === "boolean") s.aiEnabled = value.aiEnabled;
    if (typeof value.aiEndpoint === "string") {
      const input = value.aiEndpoint.trim();
      if (input) {
        const u = new URL(input);
        if (
          u.protocol !== "https:" ||
          u.username ||
          u.password ||
          u.search ||
          u.hash
        )
          throw Error("AI接口请输入不含密钥的HTTPS地址");
      }
      s.aiEndpoint = input.slice(0, 2048);
    }
    if (typeof value.aiModel === "string")
      s.aiModel = value.aiModel.trim().slice(0, 200);
    publish(true);
    account.tick();
  });
  handle("choose-path", async () => {
    const result = await dialog.showOpenDialog(win, {
      title: "选择下载目录",
      defaultPath: store.data.settings.downloadPath,
      properties: ["openDirectory", "createDirectory"],
    });
    if (!result.canceled && result.filePaths[0]) {
      store.data.settings.downloadPath = result.filePaths[0];
      publish(true);
    }
  });
  handle("clear-data", async (kind: string) => {
    if (!["cache", "cookies", "permissions"].includes(kind)) return;
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      message: `清除当前账号空间的${kind === "cache" ? "缓存" : kind === "cookies" ? "Cookie 和网站存储" : "网站权限"}？`,
      detail:
        kind === "cookies"
          ? "此空间已登录的网站将退出登录。"
          : "其他账号空间不受影响。",
      buttons: ["取消", "清除"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1) return;
    const t = current(),
      s = setupSession(t.state.profile, t.state.private);
    if (kind === "cache") await s.clearCache();
    else if (kind === "cookies") await s.clearStorageData();
    else {
      const prefix = t.state.profile + "|";
      for (const key of Object.keys(store.data.permissions))
        if (key.startsWith(prefix)) delete store.data.permissions[key];
      for (const key of oncePermissions)
        if (key.startsWith(prefix)) oncePermissions.delete(key);
    }
    tell("已清除");
    publish(true);
  });
  handle("proxy", proxy);
  handle("find", (text: string, forward = true, next = false) => {
    const c = contents();
    if (!c || typeof text !== "string") return;
    if (!text) {
      c.stopFindInPage("clearSelection");
      find = { active: true, matches: 0, ordinal: 0 };
      publish();
      return;
    }
    find.active = true;
    c.findInPage(text.slice(0, 1024), {
      forward: forward !== false,
      findNext: next === true,
    });
    publish();
  });
  handle(
    "auth",
    (id: string, value: { username: string; password: string } | null) => {
      const index = authQueue.findIndex((a) => a.request.id === id);
      if (index < 0) return;
      const [a] = authQueue.splice(index, 1);
      if (
        value &&
        typeof value.username === "string" &&
        typeof value.password === "string"
      )
        a.callback(value.username, value.password);
      else a.callback();
      publish();
    },
  );
}
app.on("login", (event, c, _details, authInfo, callback) => {
  const t = tabs.find((t) => contents(t)?.id === c?.id);
  if (!t || !c) return;
  event.preventDefault();
  const p = proxyFor(t),
    attempt = `${c.id}|${authInfo.host}:${authInfo.port}`;
  if (
    authInfo.isProxy &&
    p?.username &&
    p.encryptedPassword &&
    !proxyAuthTried.has(attempt)
  ) {
    try {
      proxyAuthTried.add(attempt);
      callback(
        p.username,
        safeStorage.decryptString(Buffer.from(p.encryptedPassword, "base64")),
      );
      return;
    } catch {}
  }
  if (authQueue.length >= 10) {
    callback();
    return;
  }
  authQueue.push({
    tabId: t.state.id,
    request: {
      id: randomUUID(),
      host: `${authInfo.host}:${authInfo.port}`,
      realm: authInfo.realm,
      proxy: authInfo.isProxy,
    },
    callback,
  });
  focusShell();
  publish();
});
async function shutdown() {
  if (shutting) return;
  shutting = true;
  if (liveDownloads.size) {
    const result = await dialog.showMessageBox(win, {
      type: "question",
      message: "还有下载正在进行，退出将中断下载",
      buttons: ["继续下载", "退出"],
      defaultId: 0,
      cancelId: 0,
    });
    if (result.response === 0) {
      shutting = false;
      return;
    }
  }
  const saved = savedTabs(),
    selected = saved.some((t) => t.id === activeId)
      ? activeId
      : saved[0]?.id || "";
  for (const t of [...tabs])
    if (!(await closeTab(t, false))) {
      shutting = false;
      activate(t.state.id);
      focusShell("browser");
      publish(true);
      return;
    }
  store.data.tabs = saved;
  store.data.activeId = selected;
  store.flush();
  win.destroy();
}
async function createWindow() {
  store = new Store(
    path.join(app.getPath("userData"), "browser-data.json"),
    process.env.PIPIMAO_DOWNLOAD_PATH || app.getPath("downloads"),
  );
  notice = store.error;
  if(!account){
    const persist=()=>{
      store.flush();if(store.error)throw Error(store.error);publish();
    };
    account=desktopAccount(cloudDesktop,()=>store.data.settings,persist,{data:()=>store.data,changed:async()=>{revision++;persist();}},()=>{if(cloudDesktop)seats.heartbeat();else for(const t of tabs)scriptRunner.stop(t.state.id,'账号已切换，请重新运行脚本');},()=>seats.beforeLogout(),()=>seats.afterLogout());
    await account.run('status').catch(error=>{notice=error.message;});
    if(cloudDesktop)setInterval(()=>seats.heartbeat(),12000).unref();
    account.tick();
    if(cloudDesktop)accountTimer=setInterval(()=>account.tick(),45000);
    accountTimer?.unref();
  }
  configureTextRecognition(() => store.data.settings);
  win = new BrowserWindow({
    title: "皮皮猫浏览器",
    icon: path.join(__dirname, "../dist-renderer/pipimao.png"),
    width: 420,
    height: 820,
    useContentSize: true,
    minWidth: 360,
    minHeight: 600,
    backgroundColor: "#faf9f6",
    show: false,
    ...(cloudDesktop ? { frame: false, x: 0, y: 0, resizable: false, fullscreen: true } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webviewTag: false,
    },
  });
  Menu.setApplicationMenu(null);
  scriptToggle = createScriptToggle(
    win,
    () => focusShell("scripts"),
    () => { applyLayout(); syncCloudUiMotion(); },
  );
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  shortcuts(win.webContents);
  if(account.windowOwner())await seats.refresh().catch(()=>{});
  const saved = [...store.data.tabs],
    selected = store.data.activeId;
  if (store.data.settings.restoreTabs && saved.length) {
    const restored = partitionSavedWindows(saved, selected, Math.max(1,seats.limit));
    parkedTabs = restored.parked;
    for (const t of restored.open) createTab(t, false, false);
    if (parkedTabs.length) notice = parkedWindowNotice(parkedTabs.length);
    activate(
      tabs.find((t) => t.state.id === selected)?.state.id || tabs[0].state.id,
    );
  } else createTab({ profile: "default" });
  seats.heartbeat();
  win.on("focus",()=>{if(current()?.state.mode==="home"){homeActivation++;publish();}});
  win.on("resize", applyLayout);
  win.on("restore", applyLayout);
  win.on("close", (e) => {
    e.preventDefault();
    void shutdown();
  });
  const dev = !app.isPackaged && process.env.PIPIMAO_DEV_SERVER_URL;
  if (dev && new URL(dev).origin === "http://127.0.0.1:5173")
    await win.loadURL(dev);
  else await win.loadFile(path.join(__dirname, "../dist-renderer/index.html"));
  win.show();
}
if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(() => {
      setupIpc();
      return createWindow();
    })
    .catch((error) => {
      console.error(error);
      app.quit();
    });
app.on("second-instance", () => {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});
app.on("window-all-closed", () => app.quit());
