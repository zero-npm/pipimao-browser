import type { WebContents } from "electron";
import { randomUUID } from "node:crypto";
import type { SubmitFormStep } from "../shared/scripts.ts";
import { bounded, locateText, WORLD } from "./click-text.ts";
import { scriptDelay } from "./script-runner.ts";

import { prepareForm, commitForm } from "../core/browser/form-page.ts";
export async function submitForm(
  c: WebContents,
  step: SubmitFormStep,
  timeoutMs: number,
  signal: AbortSignal,
) {
  const deadline = Date.now() + timeoutMs,
    nonce = randomUUID();
  const execute = async <T>(
    fn: Function,
    args: unknown,
    gesture = false,
  ): Promise<T> => {
    const result = await bounded<{ value?: T; error?: string }>(
      c.executeJavaScriptInIsolatedWorld(
        WORLD,
        [
          {
            code: `(()=>{try{return {value:(${fn.toString()})(${JSON.stringify(args)})}}catch(error){return {error:String(error.message||error)}}})()`,
          },
        ],
        gesture,
      ),
      deadline,
      signal,
    );
    if (result.error) throw Error(result.error);
    return result.value as T;
  };
  let reason = "未找到目标表单";
  while (Date.now() < deadline) {
    if (signal.aborted) throw Error("脚本已停止");
    if (c.isDestroyed()) throw Error("目标标签已关闭");
    let located: { found: boolean; reason?: string; expired?: boolean };
    try {
      located = await execute(locateText, { step, nonce, expires: deadline });
    } catch (error) {
      if (signal.aborted || c.isDestroyed()) throw error;
      await scriptDelay(
        Math.max(1, Math.min(150, deadline - Date.now())),
        signal,
      );
      continue;
    }
    if (located.expired) break;
    if (located.found) {
      if (signal.aborted) throw Error("脚本已停止");
      // From the first input mutation onwards, never retry a failed/unknown action.
      if (await execute<boolean>(prepareForm, { nonce }, true)) {
        await scriptDelay(100, signal);
        await execute(commitForm, { nonce }, true);
        return step.submit === false
          ? `已填写并回查表单（${step.inputs.length} 个字段），未提交`
          : `已触发表单提交（${step.inputs.length} 个输入配置）；业务结果以页面为准`;
      }
    }
    reason = located.reason || "表单在填写前发生变化";
    await scriptDelay(
      Math.max(1, Math.min(200, deadline - Date.now())),
      signal,
    );
  }
  throw Error(`${reason}（等待 ${timeoutMs} 毫秒后超时）`);
}
