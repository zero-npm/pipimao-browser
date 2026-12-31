import { contextBridge, ipcRenderer } from "electron";
import type {
  BrowserBridge,
  BrowserState,
  BrowserCommand,
} from "../shared/types";
const bridge: BrowserBridge = {
  aiConfiguration:()=>ipcRenderer.invoke('browser:ai-configuration'),
  aiConfigure:value=>ipcRenderer.invoke('browser:ai-configure',value),
  aiAnalyze:value=>ipcRenderer.invoke('browser:ai-analyze',value),
  aiCancel:id=>ipcRenderer.invoke('browser:ai-cancel',id),
  aiApply:value=>ipcRenderer.invoke('browser:ai-apply',value),
  account: (action,input)=>ipcRenderer.invoke('browser:account',action,input),
  accountScript: command=>ipcRenderer.invoke('browser:account-script',command),
  promotions: () => ipcRenderer.invoke("browser:promotions"),
  getState: () => ipcRenderer.invoke("browser:state"),
  navigate: (input) => ipcRenderer.invoke("browser:navigate", input),
  action: (action) => ipcRenderer.invoke("browser:action", action),
  tab: (action, id) => ipcRenderer.invoke("browser:tab", action, id),
  library: (kind, operation, data) =>
    ipcRenderer.invoke("browser:library", kind, operation, data),
  download: (id, action) => ipcRenderer.invoke("browser:download", id, action),
  settings: (value) => ipcRenderer.invoke("browser:settings", value),
  chooseDownloadPath: () => ipcRenderer.invoke("browser:choose-path"),
  clearData: (kind) => ipcRenderer.invoke("browser:clear-data", kind),
  proxy: (value) => ipcRenderer.invoke("browser:proxy", value),
  find: (text, forward, next) =>
    ipcRenderer.invoke("browser:find", text, forward, next),
  auth: (id, value) => ipcRenderer.invoke("browser:auth", id, value),
  setLayout: (layout) => ipcRenderer.invoke("browser:layout", layout),
  capturePreview: () => ipcRenderer.invoke("browser:preview"),
  captureTabPreview: (id) => ipcRenderer.invoke("browser:tab-preview", id),
  chooseScriptFile: () => ipcRenderer.invoke("browser:script-file-choose"),
  choosePluginFile: () => ipcRenderer.invoke("browser:plugin-file-choose"),
  resumeScript: (tabId, runId, value) =>
    ipcRenderer.invoke("browser:script-resume", tabId, runId, value),
  pauseScript: (tabId, runId) =>
    ipcRenderer.invoke("browser:script-pause", tabId, runId),
  importScript: () => ipcRenderer.invoke("browser:script-import"),
  clearScript: () => ipcRenderer.invoke("browser:script-clear"),
  inspectUiTree: () => ipcRenderer.invoke("browser:ui-tree"),
  exportScript: (config) => ipcRenderer.invoke("browser:script-export", config),
  importLegacy: input=>ipcRenderer.invoke('browser:legacy-import',input),
  saveScript: (config) => ipcRenderer.invoke("browser:script-config", config),
  startScript: (config, stepId, values) =>
    ipcRenderer.invoke("browser:script-start", config, stepId, values),
  stopScript: (tabId) => ipcRenderer.invoke("browser:script-stop", tabId),
  recording: (action, options) =>
    ipcRenderer.invoke("browser:recording", action, options),
  scriptPanel: (open, width) =>
    ipcRenderer.invoke("browser:script-panel", open, width),
  onState: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, state: BrowserState) =>
      callback(state);
    ipcRenderer.on("browser:changed", listener);
    return () => ipcRenderer.removeListener("browser:changed", listener);
  },
  onFocusAddress: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("browser:focus-address", listener);
    return () => ipcRenderer.removeListener("browser:focus-address", listener);
  },
  onCommand: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      command: BrowserCommand,
    ) => callback(command);
    ipcRenderer.on("browser:command", listener);
    return () => ipcRenderer.removeListener("browser:command", listener);
  },
};
contextBridge.exposeInMainWorld("pipimao", bridge);
