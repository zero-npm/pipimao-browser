import {
  createDefaultScriptConfig,
  createNavigateUrlStep,
  parseScriptConfig,
} from "./scripts.ts";
import type { ScriptConfig, ScriptStep } from "./scripts.ts";
export interface RecordingState {
  id: string;
  tabId: string;
  status: "recording" | "review";
  steps: ScriptStep[];
  warnings: string[];
}
export function recordableUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      value.length > 8192
    )
      return null;
    if (
      [...url.searchParams.keys()].some((key) =>
        /pass|pwd|token|auth|session|sid|ticket|secret|code/i.test(key),
      )
    )
      return null;
    if (url.hash && /[?=&]/.test(url.hash)) return null;
    return url.href;
  } catch {
    return null;
  }
}
// Recorder state is bounded and stays in memory until the user accepts the preview.
export class ScriptRecording {
  state: RecordingState;
  private lastKey = "";
  private makeId:()=>string;
  constructor(
    id: string,
    tabId: string,
    makeId: () => string,
    url: string,
  ) {
    this.makeId=makeId;
    this.state = { id, tabId, status: "recording", steps: [], warnings: [] };
    const safe = recordableUrl(url);
    if (safe) this.add({ ...createNavigateUrlStep(makeId()), url: safe });
    else
      this.warn(
        "起始网址含登录参数或不受支持，未录入网址；请从目标页面运行或手动补充。",
      );
  }
  warn(message: string) {
    if (
      !this.state.warnings.includes(message) &&
      this.state.warnings.length < 20
    )
      this.state.warnings.push(message.slice(0, 300));
  }
  add(step: ScriptStep, key = "") {
    if (this.state.status !== "recording") return;
    const allowed = [
      "click-text",
      "submit-form",
      "navigate-url",
      "reload-page",
      "go-back",
      "go-forward",
      "click-image",
    ];
    if (!allowed.includes(step?.type)) throw Error("不支持的录制动作");
    const parsed = parseScriptConfig({
      ...createDefaultScriptConfig(),
      steps: [{ ...step, id: this.makeId() }],
    }).steps[0];
    const last = this.state.steps.at(-1);
    if (
      key &&
      key === this.lastKey &&
      last?.type === "submit-form" &&
      last.submit === false &&
      parsed.type === "submit-form"
    ) {
      this.state.steps[this.state.steps.length - 1] = parsed;
    } else {
      if (this.state.steps.length >= 100) {
        this.warn("已达到100项上限，后续动作未录入；请结束录制并检查。");
        return;
      }
      this.state.steps.push(parsed);
    }
    this.lastKey = key;
  }
  finish() {
    this.state.status = "review";
  }
  apply(
    config: ScriptConfig,
    mode: "new" | "merge",
    position: number,
  ): ScriptConfig {
    if (this.state.status !== "review") throw Error("请先结束录制并检查预览");
    if (!this.state.steps.length) throw Error("没有可保存的录制动作");
    if (!["new", "merge"].includes(mode)) throw Error("保存方式无效");
    if (
      !Number.isInteger(position) ||
      position < 0 ||
      position > config.steps.length
    )
      throw Error("插入位置无效");
    const recorded = this.state.steps.map((step) => ({
      ...step,
      id: this.makeId(),
    }));
    return parseScriptConfig({
      ...config,
      steps:
        mode === "new"
          ? recorded
          : [
              ...config.steps.slice(0, position),
              ...recorded,
              ...config.steps.slice(position),
            ],
    });
  }
}
