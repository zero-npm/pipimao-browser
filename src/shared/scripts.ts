export const maxScriptCycles = 999999;
import { normalizeScriptUrl } from "./navigation.ts";
import {
  isAdvanced,
  parseAdvancedStep,
  validateAdvancedRun,
  advancedCatalog,
} from "./advanced-scripts.ts";
import type { AdvancedStep, ExecutionOptions } from "./advanced-scripts.ts";
import { normalizeRandomSettings } from "./random-input.ts";
export interface ClickTextStep extends ExecutionOptions {
  alternatives?: boolean;
  linksOnly?: boolean;
  recognition?: "auto" | "dom" | "egret";
  verifyText?: string;
  id: string;
  type: "click-text";
  enabled: boolean;
  text: string;
  match: "exact" | "contains";
  caseSensitive: boolean;
  index: number;
  appearText: string;
  range: {
    mode: "page" | "after" | "before" | "between";
    after: string;
    before: string;
  };
}
export interface FormInput {
  control?: "input" | "radio" | "checkbox" | "select";
  mode?: "fixed" | "variable" | "random" | "keep";
  matchBy?: "value" | "text" | "index";
  values?: string[];
  minChoices?: number;
  maxChoices?: number;
  random?: Record<string, string | number | boolean | null>;
  binding?: string;
  index: number;
  value: string;
  range: ClickTextStep["range"];
  secret: boolean;
}
export interface SubmitFormStep extends Omit<ClickTextStep, "type"> {
  type: "submit-form";
  submit?: boolean;
  keepEmpty: boolean;
  inputs: FormInput[];
}
export interface ReloadPageStep extends ExecutionOptions {
  id: string;
  type: "reload-page";
  enabled: boolean;
  delayMs: number | null;
}
export function createReloadPageStep(id: string): ReloadPageStep {
  return { id, type: "reload-page", enabled: true, delayMs: null };
}
export interface NavigateUrlStep extends Omit<ReloadPageStep, "type"> {
  type: "navigate-url";
  url: string;
}
export function createNavigateUrlStep(id: string): NavigateUrlStep {
  return { id, type: "navigate-url", enabled: true, delayMs: null, url: "" };
}
export interface RunLocalScriptStep extends Omit<ReloadPageStep, "type"> {
  type: "run-local-script";
  filePath: string;
}
export function createRunLocalScriptStep(id: string): RunLocalScriptStep {
  return {
    id,
    type: "run-local-script",
    enabled: true,
    delayMs: null,
    filePath: "",
  };
}
export type ScriptStep =
  | ClickTextStep
  | SubmitFormStep
  | ReloadPageStep
  | NavigateUrlStep
  | RunLocalScriptStep
  | AdvancedStep;
export interface ScriptFileInfo {
  filePath: string;
  name: string;
  stepCount: number;
  cycles: number;
}
export function stepName(step: Pick<ScriptStep, "type">) {
  if (isAdvanced(step)) return advancedCatalog[step.type].name;
  return step.type === "run-local-script"
    ? "执行本地脚本集"
    : step.type === "navigate-url"
      ? "进入网址"
      : step.type === "reload-page"
        ? "刷新网页"
        : step.type === "submit-form"
          ? "表单提交"
          : "点击文字";
}
export function createFormInput(index = 1): FormInput {
  return {
    index,
    value: "",
    range: { mode: "page", after: "", before: "" },
    secret: false,
  };
}
export function createSubmitFormStep(id: string): SubmitFormStep {
  return {
    ...createClickTextStep(id),
    type: "submit-form",
    index: 0,
    keepEmpty: true,
    inputs: [createFormInput()],
  };
}
export type ScriptItemHook = { kind: "step"; stepId: string } | { kind: "file"; filePath: string };
function parseItemHook(value: any, label: string): ScriptItemHook | undefined {
  if (value === undefined || value === null) return undefined;
  if (value?.kind === "step" && typeof value.stepId === "string" && value.stepId.trim() && value.stepId.length <= 100)
    return {kind:"step",stepId:value.stepId};
  if (value?.kind === "file" && typeof value.filePath === "string" && value.filePath.trim() && value.filePath.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value.filePath))
    return {kind:"file",filePath:value.filePath.trim()};
  throw Error(label+"请选择列表脚本项或本地脚本集");
}
export interface ScriptConfig {
  version: 1;
  global: {
    intervalMs: number;
    timeoutMs: number;
    cycles: number;
    onError: "stop" | "continue" | "pause";
    startDelayMs?: number;
    cycleDelayMs?: number;
    failureLimit?: number;
    beforeEach?: ScriptItemHook;
    afterEach?: ScriptItemHook;
  };
  steps: ScriptStep[];
}
export interface ScriptRunState {
  id: string;
  tabId: string;
  status: "running" | "paused" | "completed" | "failed" | "stopped";
  pauseRequested?: boolean;
  review?: { image: string; candidate: string; message: string };
  startedAt: number;
  finishedAt?: number;
  stepId: string | null;
  stepIndex: number;
  cycle: number;
  cycles: number;
  completedSteps: number;
  totalSteps: number;
  failures: number;
  message: string;
  subStep?: {
    file: string;
    stepIndex: number;
    totalSteps: number;
    cycle: number;
    cycles: number;
    depth: number;
  };
  logs: {
    time: number;
    level: "info" | "success" | "error";
    message: string;
  }[];
}
export function createClickTextStep(id: string): ClickTextStep {
  return {
    id,
    type: "click-text",
    enabled: true,
    text: "",
    match: "exact",
    caseSensitive: false,
    index: 1,
    appearText: "",
    range: { mode: "page", after: "", before: "" },
  };
}
export function createDefaultScriptConfig(): ScriptConfig {
  return {
    version: 1,
    global: {
      intervalMs: 1000,
      timeoutMs: 10000,
      cycles: 1,
      onError: "continue",
    },
    steps: [createClickTextStep("step-1")],
  };
}
export function normalizeTextRange(value: unknown): ClickTextStep["range"] {
  if (value == null) return { mode: "page", after: "", before: "" };
  if (typeof value !== "object" || Array.isArray(value))
    throw Error("范围配置无效");
  const raw = value as Partial<ClickTextStep["range"]>;
  const mode = raw.mode ?? "between",
    after = raw.after ?? "",
    before = raw.before ?? "";
  if (
    !["page", "after", "before", "between"].includes(mode) ||
    typeof after !== "string" ||
    typeof before !== "string" ||
    after.length > 500 ||
    before.length > 500
  )
    throw Error("范围配置无效，边界文字最多 500 字");
  // Discard inactive values from older configurations; the editor now sets both fields independently.
  const activeAfter = mode === "page" || mode === "before" ? "" : after.trim();
  const activeBefore = mode === "page" || mode === "after" ? "" : before.trim();
  return {
    mode: activeAfter
      ? activeBefore
        ? "between"
        : "after"
      : activeBefore
        ? "before"
        : "page",
    after: activeAfter,
    before: activeBefore,
  };
}
function integer(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    throw Error(`${name}需为 ${min}–${max} 之间的整数`);
  return value;
}
export function parseScriptConfig(value: unknown): ScriptConfig {
  const raw = value as ScriptConfig;
  if (!raw || raw.version !== 1 || !raw.global || !Array.isArray(raw.steps))
    throw Error("脚本配置格式无效");
  if (raw.steps.length > 100) throw Error("最多添加 100 个脚本项");
  if (!["stop", "continue", "pause"].includes(raw.global.onError))
    throw Error("出错处理选项无效");
  const ids = new Set<string>();
  const steps = raw.steps
    .map((s, i): ScriptStep => {
      if (
        !s ||
        (![
          "click-text",
          "submit-form",
          "reload-page",
          "navigate-url",
          "run-local-script",
        ].includes(s.type) &&
          !isAdvanced(s))
      )
        throw Error(`第 ${i + 1} 项不是支持的脚本类型`);
      if (
        typeof s.id !== "string" ||
        !/^[a-zA-Z0-9_-]{1,80}$/.test(s.id) ||
        ids.has(s.id)
      )
        throw Error("脚本项标识无效或重复");
      ids.add(s.id);
      if (isAdvanced(s)) {
        try{return parseAdvancedStep(s);}
        catch(error){throw Error(`第 ${i+1} 项：`+(error as Error).message);}
      }
      if (
        s.type === "reload-page" ||
        s.type === "navigate-url" ||
        s.type === "run-local-script"
      ) {
        if (typeof s.enabled !== "boolean")
          throw Error(`第 ${i + 1} 项启用状态无效`);
        const delayMs =
          s.delayMs == null
            ? null
            : integer(
                s.delayMs,
                s.type === "run-local-script"
                  ? "调用前等待（毫秒）"
                  : s.type === "navigate-url"
                    ? "跳转前等待（毫秒）"
                    : "刷新前等待（毫秒）",
                0,
                60000,
              );
        if (s.type === "run-local-script") {
          if (
            typeof s.filePath !== "string" ||
            s.filePath.length > 4096 ||
            /[\u0000-\u001f\u007f]/.test(s.filePath)
          )
            throw Error("本地脚本文件路径无效，最多4096字");
          return {
            id: s.id,
            type: "run-local-script",
            enabled: s.enabled,
            delayMs,
            filePath: s.filePath.trim(),
          };
        }
        if (s.type === "navigate-url") {
          if (typeof s.url !== "string") throw Error("目标网址必须是文字");
          normalizeScriptUrl(s.url, "https://validation.invalid/");
          return {
            id: s.id,
            type: "navigate-url",
            enabled: s.enabled,
            delayMs,
            url: s.url.trim(),
          };
        }
        return { id: s.id, type: "reload-page", enabled: s.enabled, delayMs };
      }

      if (
        typeof s.text !== "string" ||
        s.text.length > 500 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s.text)
      )
        throw Error(`第 ${i + 1} 项文字无效，最多 500 字`);
      if (
        !["exact", "contains"].includes(s.match) ||
        typeof s.enabled !== "boolean" ||
        typeof s.caseSensitive !== "boolean"
      )
        throw Error(`第 ${i + 1} 项参数无效`);
      const range = normalizeTextRange(s.range);
      const appearText = s.appearText ?? "";
      if (
        typeof appearText !== "string" ||
        appearText.length > 500 ||
        appearText.split(/[;；]/).filter((v) => v.trim()).length > 50
      )
        throw Error(`第 ${i + 1} 项出现文字无效，最多 500 字、50 个关键词`);
      const common = {
        id: s.id,
        enabled: s.enabled,
        text: s.text,
        match: s.match,
        caseSensitive: s.caseSensitive,
        index: integer(
          s.index,
          s.type === "submit-form" ? "表单序号" : "匹配序号",
          -1000,
          1000,
        ),
        appearText,
        range,
      };
      for(const key of ['alternatives','linksOnly'] as const)if(s[key]!==undefined){if(s.type!=='click-text'||typeof s[key]!=='boolean')throw Error('链接匹配选项仅适用于点击文字');Object.assign(common,{[key]:s[key]});}
      if (s.recognition !== undefined) {
        if (!["auto", "dom", "egret"].includes(s.recognition))
          throw Error("文字识别方式无效");
        Object.assign(common, { recognition: "auto" });
      }
      if (s.verifyText !== undefined) {
        if (typeof s.verifyText !== "string" || s.verifyText.length > 500)
          throw Error("点击后验证文字最多500字");
        Object.assign(common, { verifyText: s.verifyText.trim() });
      }
      if (s.type === "submit-form") {
        if (
          typeof s.keepEmpty !== "boolean" ||
          !Array.isArray(s.inputs) ||
          s.inputs.length > 50
        )
          throw Error(`第 ${i + 1} 项输入框配置无效，最多 50 个`);
        let size = 0;
        const inputs = s.inputs.map((field, j): FormInput => {
          if (
            !field ||
            typeof field.value !== "string" ||
            field.value.length > 5000 ||
            /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(field.value)
          )
            throw Error(
              `第 ${i + 1} 项第 ${j + 1} 个输入内容无效，最多 5000 字`,
            );
          size += field.value.length;
          const index = integer(field.index, "输入框序号", -1000, 1000);
          if (!index) throw Error("输入框序号不能为 0");
          if (field.secret != null && typeof field.secret !== "boolean")
            throw Error("隐藏输入内容选项无效");
          if (
            field.binding !== undefined &&
            (typeof field.binding !== "string" ||
              !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(field.binding))
          )
            throw Error("输入框运行变量名称无效");
          if (
            field.control !== undefined &&
            !["input", "radio", "checkbox", "select"].includes(field.control)
          )
            throw Error("字段控件类型无效");
          if (
            field.mode !== undefined &&
            !["fixed", "variable", "random", "keep"].includes(field.mode)
          )
            throw Error("字段填写模式无效");
          if (
            field.matchBy !== undefined &&
            !["value", "text", "index"].includes(field.matchBy)
          )
            throw Error("选项匹配方式无效");
          if (
            field.values !== undefined &&
            (!Array.isArray(field.values) ||
              field.values.length > 100 ||
              field.values.some(
                (v) => typeof v !== "string" || v.length > 5000,
              ))
          )
            throw Error("选项列表无效，最多100项");
          size += field.values?.reduce((sum, v) => sum + v.length, 0) || 0;
          if (field.mode === "variable" && !field.binding)
            throw Error("请填写字段运行变量名称");
          const extra: Partial<FormInput> = {};
          for (const key of ["control", "mode", "matchBy", "values"] as const)
            if (field[key] !== undefined) (extra as any)[key] = field[key];
          if (field.minChoices !== undefined)
            extra.minChoices = integer(field.minChoices, "最少选择数", 0, 100);
          if (field.maxChoices !== undefined)
            extra.maxChoices = integer(field.maxChoices, "最多选择数", 0, 100);
          if ((extra.minChoices ?? 1) > (extra.maxChoices ?? 1))
            throw Error("选择数量区间顺序无效");
          if (
            field.random !== undefined ||
            (field.mode === "random" && (field.control ?? "input") === "input")
          )
            extra.random = normalizeRandomSettings(field.random);
          return {
            index,
            value: field.value,
            range: normalizeTextRange(field.range),
            secret: field.secret ?? false,
            ...(field.binding !== undefined ? { binding: field.binding } : {}),
            ...extra,
          };
        });
        if (size > 50000) throw Error("单个表单输入内容合计最多 50000 字");
        return {
          ...common,
          type: "submit-form",
          ...(s.submit === undefined
            ? {}
            : {
                submit:
                  typeof s.submit === "boolean"
                    ? s.submit
                    : (() => {
                        throw Error("提交开关无效");
                      })(),
              }),
          keepEmpty: s.keepEmpty,
          inputs,
        };
      }
      return { ...common, type: "click-text" };
    })
    .map((step, i) => {
      const options: ExecutionOptions = {},
        source = raw.steps![i];
      if(source.timeoutMs !== undefined)
        options.timeoutMs=integer(source.timeoutMs,"本项超时（毫秒）",100,60000);
      if(source.onError !== undefined){
        if(!["stop","continue","pause"].includes(source.onError))throw Error("本项出错处理无效");
        options.onError=source.onError;
      }
      if (source.repeat !== undefined)
        options.repeat = integer(source.repeat, "重复次数", 1, 1000);
      if (source.limit !== undefined)
        options.limit =
          source.limit === null
            ? null
            : integer(source.limit, "限制次数", 1, 1000000);
      if (source.waitMs !== undefined)
        options.waitMs =
          source.waitMs === null
            ? null
            : integer(source.waitMs, "本项执行前等待", 0, 60000);
      return { ...step, ...options };
    });
  return {
    version: 1,
    global: {
      intervalMs: integer(raw.global.intervalMs, "步骤间隔（毫秒）", 0, 60000),
      timeoutMs: integer(raw.global.timeoutMs, "查找超时（毫秒）", 100, 60000),
      cycles: integer(raw.global.cycles, "循环次数", 1, maxScriptCycles),
      onError: raw.global.onError,
      ...(raw.global.startDelayMs===undefined?{}:{startDelayMs:integer(raw.global.startDelayMs,"启动等待（毫秒）",0,86400000)}),
      ...(raw.global.cycleDelayMs===undefined?{}:{cycleDelayMs:integer(raw.global.cycleDelayMs,"轮间等待（毫秒）",0,86400000)}),
      ...(raw.global.failureLimit===undefined?{}:{failureLimit:integer(raw.global.failureLimit,"本组失败上限",1,100000)}),
      ...(raw.global.beforeEach==null?{}:{beforeEach:parseItemHook(raw.global.beforeEach,"每项执行前：")}),
      ...(raw.global.afterEach==null?{}:{afterEach:parseItemHook(raw.global.afterEach,"每项执行后：")}),
    },
    steps,
  };
}
export function scriptPlan(config: ScriptConfig, stepId?: string) {
  const selected = stepId
    ? config.steps.filter((s) => s.id === stepId && s.enabled)
    : config.steps.filter((s) => s.enabled);
  if (!selected.length)
    throw Error(
      stepId ? "此脚本项不存在或尚未启用" : "请添加并启用至少一个脚本项",
    );
  for (const s of selected) {
    if (isAdvanced(s)) validateAdvancedRun(s);
    if (s.type === "run-local-script" && !s.filePath.trim())
      throw Error(`第 ${config.steps.indexOf(s) + 1} 项：请选择本地脚本集文件`);
    if (s.type === "click-text" && !s.text.trim() && !s.linksOnly)
      throw Error(`第 ${config.steps.indexOf(s) + 1} 项：请输入要点击的文字`);
  }
  return selected;
}
