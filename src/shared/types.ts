import type { ScriptFileInfo } from "./scripts";
import type { ScriptConfig, ScriptRunState } from "./scripts";
import type { RecordingState } from "./recording";
import type { UiTreeSnapshot } from "./ui-tree";
export interface RecentPage {
  url: string;
  title: string;
}
export interface PageRecord extends RecentPage {
  id: string;
  time: number;
}
export interface TabState extends RecentPage {
  name?: string;
  userAgent?: string;
  id: string;
  profile: string;
  private: boolean;
  mode: "home" | "web";
  loading: boolean;
  error: string | null;
  mobile: boolean;
  zoom: number;
}
export interface DownloadRecord {
  id: string;
  name: string;
  url: string;
  path: string;
  storageNotice?: string;
  received: number;
  total: number;
  status: "progressing" | "paused" | "completed" | "cancelled" | "interrupted";
  time: number;
  private?: boolean;
}
export interface Settings {
  ocrEnabled?: boolean;
  aiEnabled?: boolean;
  aiEndpoint?: string;
  aiModel?: string;
  search: "bing" | "baidu" | "google";
  restoreTabs: boolean;
  askDownload: boolean;
  downloadPath: string;
}
export interface ProxySettings {
  server: string;
  bypass: string;
  username: string;
  hasPassword: boolean;
}
export interface AuthRequest {
  id: string;
  host: string;
  realm: string;
  proxy: boolean;
}
export interface BrowserState {
  homeActivation?:number;
  mode: "home" | "web";
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
  notice: string | null;
  recent: RecentPage[];
  version: string;
  tabs: TabState[];
  activeId: string;
  bookmarked: boolean;
  settings: Settings;
  downloads: DownloadRecord[];
  libraryRevision: number;
  find: { active: boolean; matches: number; ordinal: number };
  auth: AuthRequest | null;
  script: {
    config: ScriptConfig;
    run: ScriptRunState | null;
    recording?: RecordingState | null;
  };
}
export interface ViewLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}
export type BrowserAction =
  | "back"
  | "forward"
  | "reload"
  | "stop"
  | "home"
  | "dismiss-notice"
  | "new-tab"
  | "private-tab"
  | "close-tab"
  | "reopen-tab"
  | "bookmark"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  | "print"
  | "fullscreen"
  | "mobile"
  | "find-close";
export type NavigationResult = { ok: true } | { ok: false; message: string };
export type Library = "bookmarks" | "history";
export type BrowserCommand =
  "find" | "browser" | "history" | "bookmarks" | "downloads" | "scripts";
export interface BrowserBridge {
  aiConfiguration():Promise<import('../core/ai-assistant.ts').AiConfiguration>;
  aiConfigure(value:import('../core/ai-assistant.ts').AiConfigurationInput):Promise<import('../core/ai-assistant.ts').AiConfiguration>;
  aiAnalyze(value:import('../core/ai-assistant.ts').AiAnalysisInput):Promise<import('../core/ai-assistant.ts').AiAnalysisResult>;
  aiCancel(id:string):Promise<void>;
  aiApply(value:{tabId:string;base:ScriptConfig;config:ScriptConfig}):Promise<void>;
  promotions():Promise<import('./promotions.mjs').PromotionFeed>;
  account(action:import('../core/account/preferences.ts').AccountAction,input?:{username:string;password:string}):Promise<import('../core/account/preferences.ts').AccountStatus>;
  accountScript(command:import('../core/account/script-library.ts').ScriptCommand):Promise<import('../core/account/preferences.ts').AccountStatus>;
  getState(): Promise<BrowserState>;
  navigate(input: string): Promise<NavigationResult>;
  action(action: BrowserAction): Promise<void>;
  tab(action: "activate" | "close" | "duplicate", id: string): Promise<void>;
  library(
    kind: Library,
    operation: "list" | "remove" | "clear" | "edit" | "import" | "export",
    data?: { id?: string; title?: string; url?: string; query?: string },
  ): Promise<PageRecord[]>;
  download(
    id: string,
    action:
      "pause" | "resume" | "retry" | "cancel" | "open" | "show" | "remove",
  ): Promise<void>;
  settings(value: Partial<Settings>): Promise<void>;
  chooseDownloadPath(): Promise<void>;
  clearData(kind: "cache" | "cookies" | "permissions"): Promise<void>;
  proxy(value?: {
    server: string;
    bypass: string;
    username: string;
    password?: string;
  }): Promise<ProxySettings>;
  find(text: string, forward?: boolean, next?: boolean): Promise<void>;
  auth(
    id: string,
    value: { username: string; password: string } | null,
  ): Promise<void>;
  setLayout(layout: ViewLayout): Promise<void>;
  capturePreview(): Promise<string | null>;
  captureTabPreview(id: string): Promise<string | null>;
  chooseScriptFile(): Promise<ScriptFileInfo | null>;
  choosePluginFile(): Promise<{ filePath: string } | null>;
  importLegacy(input:import('./legacy-bundle').LegacyImportInput):Promise<{config:ScriptConfig;name:string;filePath:string}>;
  resumeScript(tabId: string, runId: string, value?: string): Promise<void>;
  pauseScript(tabId: string, runId: string): Promise<void>;
  importScript(): Promise<{
    config: ScriptConfig;
    filePath: string;
    name: string;
  } | null>;
  clearScript(): Promise<ScriptConfig>;
  inspectUiTree(): Promise<UiTreeSnapshot>;
  exportScript(
    config: ScriptConfig,
  ): Promise<{ filePath: string; name: string } | null>;
  saveScript(config: ScriptConfig): Promise<void>;
  startScript(
    config: ScriptConfig,
    stepId?: string,
    values?: Record<string, string>,
  ): Promise<ScriptRunState>;
  stopScript(tabId: string): Promise<void>;
  recording(
    action: "start" | "finish" | "discard" | "apply",
    options?: { id?: string; mode?: "new" | "merge"; position?: number },
  ): Promise<void>;
  scriptPanel(open: boolean, width: number): Promise<void>;
  onState(callback: (state: BrowserState) => void): () => void;
  onFocusAddress(callback: () => void): () => void;
  onCommand(callback: (command: BrowserCommand) => void): () => void;
}
