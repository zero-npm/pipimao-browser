import type { DownloadRecord, PageRecord, Settings } from "./types.ts";
import { createDefaultScriptConfig, parseScriptConfig } from "./scripts.ts";
import type { ScriptConfig } from "./scripts.ts";
import type {BookmarkLibrary} from "../core/account/bookmarks.ts";
import {restoreScriptLibrary,checkDeviceScriptVersion} from '../core/account/script-library.ts';
export interface SavedTab {
  seatBinding?:{owner:string;seat:number};
  scriptConfig?: ScriptConfig;
  name?: string;
  userAgent?: string;
  id: string;
  profile: string;
  url: string;
  title: string;
  mode: "home" | "web";
  mobile?: boolean;
  zoom?: number;
}
export interface SavedProxy {
  server: string;
  bypass: string;
  username: string;
  encryptedPassword?: string;
}
export interface SavedData {
  version: 1;
  settings: Settings;
  bookmarks: PageRecord[];
  bookmarkAccounts: Record<string,BookmarkLibrary>;
  history: PageRecord[];
  downloads: DownloadRecord[];
  tabs: SavedTab[];
  activeId: string;
  proxies: Record<string, SavedProxy>;
  permissions: Record<string, boolean>;
  scriptConfig: ScriptConfig;
}
const web = (v: unknown): v is string => {
  try {
    const u = new URL(String(v));
    return (
      ["http:", "https:"].includes(u.protocol) && !u.username && !u.password
    );
  } catch {
    return false;
  }
};
const text = (v: unknown, max = 2048) =>
  typeof v === "string" ? v.slice(0, max) : "";
const identifier = (v: unknown) =>
  typeof v === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(v);
export function sanitizeData(raw: any, downloadPath: string, isAbsolute: (value: string) => boolean): SavedData {
  const boundConfig = (value: unknown) => {
    if (!value) return undefined;
    try {
      return parseScriptConfig(value);
    } catch {
      return undefined;
    }
  };
  const tabIds = new Set<string>();
  const records = (list: any): PageRecord[] =>
    Array.isArray(list)
      ? list
          .filter((p) => p && web(p.url) && identifier(p.id))
          .slice(0, 10000)
          .map((p) => ({
            id: p.id,
            url: p.url,
            title: text(p.title),
            time: Number(p.time) || 0,
          }))
      : [];
  const settings = raw?.settings || {};
  const historyRecords=(list:unknown)=>records(Array.isArray(list)?list.filter(row=>row && !row.private):[]);
  let scriptConfig: ScriptConfig;
  try {
    scriptConfig = parseScriptConfig(
      raw?.scriptConfig || createDefaultScriptConfig(),
    );
  } catch {
    scriptConfig = createDefaultScriptConfig();
  }
  return {
    version: 1,
    scriptConfig,
    settings: {
      ocrEnabled: settings.ocrEnabled === true,
      aiEnabled: settings.aiEnabled === true,
      aiEndpoint: text(settings.aiEndpoint, 2048),
      aiModel: text(settings.aiModel, 200),
      search: ["bing", "baidu", "google"].includes(settings.search)
        ? settings.search
        : "baidu",
      restoreTabs: settings.restoreTabs !== false,
      askDownload: settings.askDownload !== false,
      downloadPath:
        typeof settings.downloadPath === "string" &&
        isAbsolute(settings.downloadPath)
          ? settings.downloadPath
          : downloadPath,
    },
    bookmarks: records(raw?.bookmarks),
    bookmarkAccounts: Object.fromEntries(Object.entries(raw?.bookmarkAccounts || {}).flatMap(([id,value])=>{
      const shelf=value as BookmarkLibrary;
      if(!/^[\da-f-]{36}$/i.test(id) || !shelf || !Array.isArray(shelf.bookmarks) || !Array.isArray(shelf.base))return [];
      const sync=shelf.historySync;
      const pending=sync?.pending;
      const historySync=sync && Number.isSafeInteger(sync.revision) && identifier(sync.client)?{
        revision:sync.revision,client:sync.client,sequence:Number.isSafeInteger(sync.sequence)?sync.sequence:0,base:historyRecords(sync.base),
        pending:pending && Number.isSafeInteger(pending.sequence) && Array.isArray(pending.remove)?{
          sequence:pending.sequence,add:historyRecords(pending.add),update:historyRecords(pending.update),remove:pending.remove.filter(identifier)
        }:undefined
      }:undefined;
      return [[id,{bookmarks:records(shelf.bookmarks),base:records(shelf.base),revision:Number.isSafeInteger(shelf.revision)?shelf.revision:0,history:historyRecords(shelf.history),historySync,deviceScripts:Array.isArray(shelf.deviceScripts)?shelf.deviceScripts.map(checkDeviceScriptVersion):undefined,scripts:restoreScriptLibrary(shelf.scripts)}]];
    })),
    history: historyRecords(raw?.history),
    downloads: Array.isArray(raw?.downloads)
      ? raw.downloads
          .filter(
            (d: any) =>
              d &&
              identifier(d.id) &&
              !d.private &&
              web(d.url) &&
              typeof d.path === "string" &&
              isAbsolute(d.path),
          )
          .slice(0, 500)
          .map((d: any) => ({
            id: d.id,
            url: d.url,
            name: text(d.name),
            path: d.path,
            ...(typeof d.storageNotice==='string'&&d.storageNotice?{storageNotice:text(d.storageNotice,600)}:{}),
            received: Math.max(0, Number(d.received) || 0),
            total: Math.max(0, Number(d.total) || 0),
            status: ["completed", "cancelled", "interrupted"].includes(d.status)
              ? d.status
              : "interrupted",
            time: Number(d.time) || 0,
          }))
      : [],
    tabs: Array.isArray(raw?.tabs)
      ? raw.tabs
          .filter(
            (t: any) =>
              t &&
              identifier(t.id) &&
              !t.private &&
              identifier(t.profile) &&
              (t.mode === "home" || web(t.url)),
          )
          .filter((t: any) => {
            if (tabIds.has(t.id)) return false;
            tabIds.add(t.id);
            return true;
          })
          .map((t: any) => ({
            id: t.id,
            profile: t.profile,
            title: text(t.title),
            name: text(t.name, 500),
            userAgent: text(t.userAgent, 500),
            ...(typeof t.seatBinding?.owner==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(t.seatBinding.owner) &&
              Number.isInteger(t.seatBinding.seat) && t.seatBinding.seat>=1 && t.seatBinding.seat<=100 ?
              {seatBinding:{owner:t.seatBinding.owner,seat:t.seatBinding.seat}}:{}),
            scriptConfig: boundConfig(t.scriptConfig),
            url: web(t.url) ? t.url : "",
            mode: t.mode === "home" ? "home" : "web",
            mobile: t.mobile === true,
            zoom: Math.min(3, Math.max(0.25, Number(t.zoom) || 1)),
          }))
      : [],
    activeId: identifier(raw?.activeId) ? raw.activeId : "",
    proxies: Object.fromEntries(
      Object.entries(raw?.proxies || {})
        .filter(
          ([key, p]: any) =>
            identifier(key) && p && typeof p.server === "string",
        )
        .map(([key, p]: any) => [
          key,
          {
            server: text(p.server, 512),
            bypass: text(p.bypass, 512),
            username: text(p.username, 256),
            encryptedPassword: text(p.encryptedPassword, 8192),
          },
        ]),
    ),
    permissions: Object.fromEntries(
      Object.entries(raw?.permissions || {}).filter(
        ([key, value]) => key.length < 2048 && typeof value === "boolean",
      ),
    ) as Record<string, boolean>,
  };
}
