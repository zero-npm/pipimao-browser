import type { WebContents } from "electron";
import { randomUUID } from "node:crypto";
import type { ClickTextStep, SubmitFormStep } from "../shared/scripts.ts";
import { scriptDelay } from "./script-runner.ts";
import { ScriptHaltError } from "./script-runner.ts";
import { tryEgretClick } from "./egret-adapter.ts";
import { domOperation } from "./script-dom.ts";
import { tryVisualClick } from "./visual-text.ts";
import { WORLD, bounded } from "./page-world.ts";
export { WORLD, bounded } from "./page-world.ts";

// These two functions are serialized into an isolated page world. Keep them self-contained.
export { locateText } from "../core/browser/text-page.ts";
import { locateText, clickLocated } from "../core/browser/text-page.ts";
export async function clickText(
  c: WebContents,
  step: ClickTextStep,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<string> {
  const deadline = Date.now() + timeoutMs,
    nonce = randomUUID();
  let count = 0,
    reason = "";
  const execute = <T>(fn: Function, args: unknown, gesture = false) =>
    bounded<T>(
      c.executeJavaScriptInIsolatedWorld(
        WORLD,
        [{ code: `(${fn.toString()})(${JSON.stringify(args)})` }],
        gesture,
      ),
      deadline,
      signal,
    );
  const verify = async (message: string) => {
    if (!step.verifyText) return message;
    while (Date.now() < deadline) {
      try {
        const result = await domOperation(
          c,
          "if-text",
          {
            text: step.verifyText,
            caseSensitive: step.caseSensitive,
            recognition: "auto",
          },
          Math.max(1, deadline - Date.now()),
          signal,
        );
        if (result.condition) return message + "；点击后文字验证通过";
      } catch (error) {
        if (signal.aborted) throw error;
      }
      await scriptDelay(
        Math.max(1, Math.min(100, deadline - Date.now())),
        signal,
      );
    }
    throw new ScriptHaltError(
      "点击后未出现验证文字，结果未确认，已阻止后续步骤；不会重复点击",
    );
  };
  while (Date.now() < deadline) {
    if (signal.aborted) throw Error("脚本已停止");
    if (c.isDestroyed()) throw Error("目标标签已关闭");
    let result: {
      found: boolean;
      matches: number;
      reason?: string;
      expired?: boolean;
      selectedIndex?: number;
    };
    try {
      result = await execute(locateText, { step, nonce, expires: deadline });
    } catch (error) {
      if (signal.aborted) throw error;
      if (c.isDestroyed()) throw Error("目标标签已关闭");
      if (Date.now() >= deadline) break;
      await scriptDelay(Math.min(150, deadline - Date.now()), signal);
      continue;
    }
    if (result.expired) break;
    count = result.matches;
    reason = result.reason || "";
    if (result.found) {
      if (signal.aborted) throw Error("脚本已停止");
      // Once dispatched, a click is never retried on an execution error: it may already have navigated.
      const clicked = await execute<boolean>(clickLocated, { nonce }, true);
      if (clicked)
        return verify(
          `已点击“${step.text.slice(0, 60)}”（${step.index === 0 ? "随机选择，" : ""}第 ${result.selectedIndex ?? step.index}/${count} 个匹配）`,
        );
    }
    if (!result.found && result.matches === 0) {
      const engine = await tryEgretClick(c, step, deadline, signal);
      count = engine.matches;
      if (engine.found) return verify(engine.message!);
      if (engine.reason && !reason && engine.reason !== "页面未检测到 Egret")
        reason = engine.reason;
      if (engine.matches === 0) {
        const visual = await tryVisualClick(c, step, deadline, signal);
        if (visual.found) return verify(visual.message);
      }
    }
    await scriptDelay(
      Math.min(200, Math.max(1, deadline - Date.now())),
      signal,
    );
  }
  throw Error(
    reason
      ? `${reason}（等待 ${timeoutMs} 毫秒后超时）`
      : `未找到可点击文字“${step.text.slice(0, 60)}”（${timeoutMs} 毫秒内找到 ${count} 个，${step.index === 0 ? "随机匹配无可用目标" : `需第 ${step.index} 个`}）`,
  );
}
