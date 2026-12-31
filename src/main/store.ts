import fs from "node:fs";
import path from "node:path";
import type { DownloadRecord, PageRecord, Settings } from "../shared/types";
import {
  createDefaultScriptConfig,
  parseScriptConfig,
} from "../shared/scripts.ts";
import type { ScriptConfig } from "../shared/scripts.ts";


export type { SavedTab, SavedProxy, SavedData } from "../shared/persistence.ts";
import { sanitizeData as sanitizePortableData } from "../shared/persistence.ts";
export const sanitizeData = (raw: unknown, downloadPath: string) => sanitizePortableData(raw, downloadPath, path.isAbsolute);
import type { SavedData } from "../shared/persistence.ts";
export class Store {
  data: SavedData;
  private timer?: ReturnType<typeof setTimeout>;
  error: string | null = null;
  readonly file: string;
  constructor(file: string, downloadPath: string) {
    this.file = file;
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e: any) {
      if (e.code !== "ENOENT") {
        try {
          fs.copyFileSync(file, file + ".corrupt-" + Date.now());
        } catch {}
        this.error = "原有浏览数据损坏，已尝试保留备份";
      }
    }
    this.data = sanitizeData(raw, downloadPath);
  }
  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 350);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = undefined;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + ".tmp", JSON.stringify(this.data, null, 2));
      fs.renameSync(this.file + ".tmp", this.file);
      this.error = null;
    } catch {
      this.error = "浏览数据暂时无法保存，请检查磁盘空间和目录权限";
    }
  }
}
