import { preparePortableScript } from "../core/execution/script-planner.ts";
import fs from "node:fs/promises";
import path from "node:path";
import { isAdvanced } from "../shared/advanced-scripts.ts";
import { readPluginFile } from "./plugin-file.ts";
import {
  parseScriptConfig,
  scriptPlan,
  createDefaultScriptConfig,
  createRunLocalScriptStep,
} from "../shared/scripts.ts";
import type {
  ScriptConfig,
  ScriptStep,
  ScriptFileInfo,
} from "../shared/scripts.ts";
export const localScriptLimits = {
  fileBytes: 1024 * 1024,
  totalBytes: 4 * 1024 * 1024,
  files: 32,
  depth: 8,
  visits: 10000,
};
import type { PreparedNode, PreparedGroup } from "../shared/prepared-scripts.ts";
export type { PreparedNode, PreparedGroup } from "../shared/prepared-scripts.ts";
export { firstPreparedStep, materializedConfig } from "../shared/prepared-scripts.ts";
const abortCheck = (signal: AbortSignal) => {
  if (signal.aborted) throw Error("脚本已停止");
};
async function budget<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
  signal: AbortSignal,
): Promise<T> {
  abortCheck(signal);
  const own = new AbortController();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error: unknown, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(value as T);
    };
    const abort = () => {
      own.abort();
      finish(Error("脚本已停止"));
    };
    const timer = setTimeout(() => {
      own.abort();
      finish(Error("读取本地脚本超时"));
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
    work(own.signal).then(
      (value) => finish(null, value),
      (error) => finish(error),
    );
  });
}
export { parseScriptFileText, serializeScriptFile } from "../shared/script-files.ts";
import { parseScriptFileText, mapScriptReferences } from "../shared/script-files.ts";
export async function readEditableScriptFile(
  filePath: string,
): Promise<{ config: ScriptConfig; filePath: string; name: string }> {
  if (
    !path.isAbsolute(filePath) ||
    path.extname(filePath).toLowerCase() !== ".json"
  )
    throw Error("请选择本地 JSON 脚本文件");
  const real = await fs.realpath(filePath),
    handle = await fs.open(real, "r");
  let text: string;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > localScriptLimits.fileBytes)
      throw Error("脚本需为不超过1 MiB的普通文件");
    const buffer = Buffer.alloc(localScriptLimits.fileBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const result = await handle.read(
        buffer,
        offset,
        buffer.length - offset,
        null,
      );
      if (!result.bytesRead) break;
      offset += result.bytesRead;
    }
    if (offset > localScriptLimits.fileBytes) throw Error("脚本超过1 MiB限制");
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        buffer.subarray(0, offset),
      );
    } catch {
      throw Error("脚本文件必须为UTF-8编码");
    }
  } finally {
    await handle.close();
  }
  const config = parseScriptFileText(text),
    absolute = (value: string) =>
      value && !path.isAbsolute(value)
        ? path.resolve(path.dirname(real), value)
        : value;
  const resolved = mapScriptReferences(config, absolute);
  return {
    config: parseScriptConfig(resolved),
    filePath: real,
    name: path.basename(real),
  };
}
export async function prepareScript(
  config: ScriptConfig,
  stepId: string | undefined,
  signal: AbortSignal,
): Promise<PreparedGroup> {
  const checked = parseScriptConfig(config),
    selected = scriptPlan(checked, stepId),
    hasLocal = selected.some(
      (s) => s.type === "run-local-script" || isAdvanced(s),
    );
  const cache = new Map<string, { config: ScriptConfig; filePath: string; bytes: number }>();
  const plugins = new Map<string, { code: string; filePath: string }>();
  let totalBytes = 0;
  async function load(
    filePath: string,
    parent: string | undefined,
    timeout: number,
  ) {
    if (path.extname(filePath).toLowerCase() !== ".json")
      throw Error("目前只支持皮皮猫 JSON 脚本集；旧版 zds/zdpk 尚未兼容");
    if (!parent && !path.isAbsolute(filePath))
      throw Error("主列表请先选择本地脚本集文件的完整路径");
    const absolute = parent
      ? path.resolve(path.dirname(parent), filePath)
      : filePath;
    return budget(
      async (ioSignal) => {
        let real: string;
        try {
          real = await fs.realpath(absolute);
        } catch {
          throw Error("本地脚本文件不存在或无法访问");
        }
        abortCheck(ioSignal);
        if (path.extname(real).toLowerCase() !== ".json")
          throw Error("本地脚本必须为 JSON 文件");
        const key = process.platform === "win32" ? real.toLowerCase() : real;
        if (cache.has(key)) return { key, ...cache.get(key)! };
        if (cache.size + plugins.size >= localScriptLimits.files)
          throw Error("单次运行最多引用32个脚本文件");
        let handle: Awaited<ReturnType<typeof fs.open>>;
        try {
          handle = await fs.open(real, "r");
        } catch {
          throw Error("无法读取本地脚本文件");
        }
        let data: Buffer;
        try {
          const stat = await handle.stat();
          abortCheck(ioSignal);
          if (!stat.isFile()) throw Error("请选择普通脚本文件");
          if (stat.size > localScriptLimits.fileBytes)
            throw Error("单个脚本文件不能超过1 MiB");
          const buffer = Buffer.alloc(localScriptLimits.fileBytes + 1);
          let offset = 0;
          while (offset < buffer.length) {
            abortCheck(ioSignal);
            const result = await handle.read(
              buffer,
              offset,
              buffer.length - offset,
              null,
            );
            if (!result.bytesRead) break;
            offset += result.bytesRead;
          }
          abortCheck(ioSignal);
          if (offset > localScriptLimits.fileBytes)
            throw Error("单个脚本文件不能超过1 MiB");
          totalBytes += offset;
          if (totalBytes > localScriptLimits.totalBytes)
            throw Error("引用文件总大小不能超过4 MiB");
          data = buffer.subarray(0, offset);
        } finally {
          await handle.close();
        }
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(data);
        } catch {
          throw Error("脚本文件需要使用 UTF-8 JSON 编码");
        }
        const parsed = parseScriptFileText(text);
        abortCheck(ioSignal);
        cache.set(key, { config: parsed, filePath: real, bytes: data.length });
        return { key, config: parsed, filePath: real, bytes: data.length };
      },
      timeout,
      signal,
    );
  }
  return preparePortableScript(checked, stepId, signal, {
    load: (file, parent, timeout) => load(file, parent, timeout),
    plugin: (file, parent, signal, timeout) => readPluginFile(file, parent, signal, timeout),
  });
}

export async function inspectScriptFile(
  filePath: string,
): Promise<ScriptFileInfo> {
  const config = createDefaultScriptConfig();
  config.steps = [{ ...createRunLocalScriptStep("inspect"), filePath }];
  const group = await prepareScript(
      config,
      undefined,
      new AbortController().signal,
    ),
    child = group.nodes[0].child!;
  return {
    filePath: path.resolve(filePath),
    name: child.fileName!,
    stepCount: child.nodes.length,
    cycles: child.config.global.cycles,
  };
}
