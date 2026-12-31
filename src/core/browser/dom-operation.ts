import type { UiTreeSnapshot } from "../../shared/ui-tree.ts";
import { evaluateUiText } from "../../shared/ui-tree.ts";
import { ScriptHaltError, scriptDelay } from "../execution/script-runner.ts";
export interface DomOperationPort {
 available(): boolean;
 evaluate(args: {op:string;p:Record<string,any>;nonce:string;value?:string;expires:number},deadline:number,signal:AbortSignal): Promise<any>;
 readEgret(deadline:number,signal:AbortSignal): Promise<UiTreeSnapshot>;
 readOcr?(deadline:number,signal:AbortSignal): Promise<{tree:UiTreeSnapshot}|null>;
 requireAi?(): void;
}
export async function runDomOperation(port: DomOperationPort, op:string,p:Record<string,any>,timeout:number,signal:AbortSignal,nonce='',value?:string): Promise<any> {
  p = { ...p, recognition: "auto" };
  const end = Date.now() + timeout;
  do {
    if (signal.aborted) throw Error("脚本已停止");
    if (!port.available()) throw Error("目标网页已关闭");
    let result: any, domError: unknown;
    if (
      p.recognition !== "egret" ||
      !["get-text", "if-text", "if-number", "compare-click"].includes(op)
    )
      try {
        result = await port.evaluate({ op, p, nonce, value, expires: end }, end, signal);
      } catch (error) {
        domError = error;
      }
    if (
      ["get-text", "if-text", "if-number", "compare-click"].includes(op) &&
      p.recognition !== "dom" &&
      (p.recognition === "egret" ||
        domError ||
        (op === "if-text" && !result?.condition) ||
        (op === "get-text" && !result?.text?.trim()) ||
        (["if-number", "compare-click"].includes(op) && !result?.found))
    ) {
      const snapshot = await port.readEgret(end, signal);
      if (snapshot.status === "ready") {
        try {
          result = evaluateUiText(snapshot, op, p);
          domError = undefined;
        } catch (error) {
          throw new ScriptHaltError((error as Error).message);
        }
      }
      if (p.recognition === "egret" || snapshot.status === "unsupported")
        throw new ScriptHaltError(snapshot.reason);
    }
    if (
      ["get-text", "if-text", "if-number", "compare-click"].includes(op) &&
      (domError ||
        (op === "get-text" && !result?.text?.trim()) ||
        (op === "if-text" && !result?.condition) ||
        (["if-number", "compare-click"].includes(op) && !result?.found))
    ) {
      const visual = await port.readOcr?.(end, signal);
      if (visual) {
        try {
          const detected = evaluateUiText(visual.tree, op, p);
          if (
            op === "get-text"
              ? detected.text?.trim()
              : op === "if-text"
                ? detected.condition
                : detected.found
          )
            return detected;
          result = detected;
          domError = undefined;
        } catch (error) {
          throw new ScriptHaltError((error as Error).message);
        }
      }
      port.requireAi?.();
    }
    if (domError) throw domError;
    if (signal.aborted) throw Error("脚本已停止");
    if (
      result?.found !== false ||
      ![
        "click-image",
        "replace-text",
        "captcha",
        "prepare-input",
        "captcha-text",
      ].includes(op)
    )
      return result;
    if (Date.now() >= end) break;
    await scriptDelay(Math.min(80, end - Date.now()), signal);
  } while (Date.now() <= end);
  throw Error("未找到范围内的目标，等待超时");
}
