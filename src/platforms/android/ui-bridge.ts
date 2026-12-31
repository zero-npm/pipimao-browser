import type { BrowserBridge, BrowserState, BrowserCommand } from '../../shared/types.ts';
const pending = new Map<string, {resolve(value: any): void; reject(error: Error): void}>();
const listeners = new Map<string, Set<(value: any) => void>>();
let sequence = 0;
const client=Array.from(crypto.getRandomValues(new Uint32Array(4)),v=>v.toString(16)).join('');
const invoke = (method: string, ...args: unknown[]) => new Promise<any>((resolve, reject) => {
  const id = client+'-'+String(++sequence); pending.set(id, { resolve, reject });
  PipimaoNative.postMessage(JSON.stringify({ id, method, args }));
});
const on = (name: string, callback: (value: any) => void) => {
  const set = listeners.get(name) || new Set(); listeners.set(name, set); set.add(callback);
  return () => { set.delete(callback); };
};
(globalThis as any).pipimaoAndroidReceive = (message: any) => {
  if (message.event) { for (const fn of listeners.get(message.event) || []) fn(message.value); return; }
  const item = pending.get(message.id); if (!item) return; pending.delete(message.id);
  message.error ? item.reject(Error(message.error)) : item.resolve(message.value);
};
const bridge: BrowserBridge = {
  aiConfiguration:()=>invoke('aiConfiguration'),
  aiConfigure:value=>invoke('aiConfigure',value),
  aiAnalyze:value=>invoke('aiAnalyze',value),
  aiCancel:id=>invoke('aiCancel',id),
  aiApply:value=>invoke('aiApply',value),
  account: (action,input)=>invoke('account',action,input),
  accountScript: command=>invoke('accountScript',command),
  promotions:()=>invoke('promotions'),
  getState: () => invoke('getState'), navigate: input => invoke('navigate', input), action: value => invoke('action', value),
  tab: (action, id) => invoke('tab', action, id), library: (kind, operation, data) => invoke('library', kind, operation, data),
  download: (id, action) => invoke('download', id, action), settings: value => invoke('settings', value),
  chooseDownloadPath: () => invoke('chooseDownloadPath'), clearData: kind => invoke('clearData', kind), proxy: value => invoke('proxy', value),
  find: (text, forward, next) => invoke('find', text, forward, next), auth: (id, value) => invoke('auth', id, value),
  setLayout: layout => invoke('setLayout', layout), capturePreview: () => invoke('capturePreview'), captureTabPreview: id => invoke('captureTabPreview', id),
  chooseScriptFile: () => invoke('chooseScriptFile'), choosePluginFile: () => invoke('choosePluginFile'),
  resumeScript: (tab, run, value) => invoke('resumeScript', tab, run, value), pauseScript: (tab, run) => invoke('pauseScript', tab, run),
  importScript: () => invoke('importScript'), clearScript: () => invoke('clearScript'), inspectUiTree: () => invoke('inspectUiTree'),
  importLegacy: input=>invoke('importLegacy',input),
  exportScript: config => invoke('exportScript', config), saveScript: config => invoke('saveScript', config),
  startScript: (config, step, values) => invoke('startScript', config, step, values), stopScript: id => invoke('stopScript', id),
  recording: (action, options) => invoke('recording', action, options), scriptPanel: (open, width) => invoke('scriptPanel', open, width),
  onState: (fn: (state: BrowserState) => void) => on('state', fn), onFocusAddress: fn => on('focusAddress', fn), onCommand: (fn: (command: BrowserCommand) => void) => on('command', fn),
};
Object.defineProperty(window, 'pipimao', { value: Object.freeze(bridge), configurable: false, writable: false });
