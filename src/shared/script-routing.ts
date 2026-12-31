import type { ScriptStep } from "./scripts.ts";

export type ScriptEngine = "control" | "host" | "browser";
// Exhaustive: adding a script type without an execution policy is a type error.
export const scriptRoutes: Record<ScriptStep["type"], ScriptEngine> = {
  "ai-page-operation":"browser",
  "read-color":"browser","if-visual":"browser","wait-visual":"browser","click-visual":"browser","wait-region":"browser","read-region":"browser",
  "capture-text":"browser", "if-variable":"control",
  "navigate-url": "browser", "reload-page": "browser", "click-text": "browser", "submit-form": "browser",
  "run-local-script": "control", "change-script": "control", "delay": "control",
  "pause-script": "control", "stop-script": "control", "control-enable": "control", "reset-limit": "control", "if-time": "control",
  "if-text": "browser", "wait-text": "browser", "if-number": "browser", "compare-click": "browser", "replace-text": "browser", "fill-random": "browser",
  "go-back": "browser", "go-forward": "browser", "click-image": "browser", "captcha": "browser",
  "script-info": "host", "script-notice": "host", "new-window": "host", "run-plugin": "browser",
};
export function scriptEngine(step: ScriptStep): ScriptEngine {
  if (step.type === "new-window" && step.params.proxy) return "browser";
  if ((step.type === "pause-script" || step.type === "stop-script") && step.params.notify) return "host";
  return scriptRoutes[step.type];
}
