import { firstPreparedStep } from "../../shared/prepared-scripts.ts";
import type { PreparedGroup } from "../../shared/prepared-scripts.ts";
import { parseScriptConfig, scriptPlan, stepName } from "../../shared/scripts.ts";
import type {
  ClickTextStep,
  SubmitFormStep,
  ReloadPageStep,
  NavigateUrlStep,
  ScriptConfig,
  ScriptRunState,
} from "../../shared/scripts.ts";
import { isAdvanced, parseLocalTime } from "../../shared/advanced-scripts.ts";
import type { AdvancedStep } from "../../shared/advanced-scripts.ts";
import type { PreparedNode } from "../../shared/prepared-scripts.ts";
import { ScriptHaltError } from "../../shared/script-errors.ts";
import {preparePortableScript} from './script-planner.ts';
export { ScriptHaltError } from "../../shared/script-errors.ts";

export interface ScriptTarget {
  id: string;
  available(): boolean;
  prepared?(firstStep: import("../../shared/scripts.ts").ScriptStep): void;
  validatePlan?(plan: PreparedGroup): void | Promise<void>;
  advanced?(
    step: AdvancedStep,
    timeout: number,
    signal: AbortSignal,
    context: {
      node: PreparedNode;
      run?: (config: ScriptConfig, files: Record<string,ScriptConfig>, signal: AbortSignal) => Promise<void>;
      review: (
        image: string,
        candidate: string,
        message: string,
      ) => Promise<string>;
    },
  ): Promise<string | boolean>;
  navigateUrl(
    step: NavigateUrlStep,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<string>;
  reloadPage(
    step: ReloadPageStep,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<string>;
  submitForm(
    step: SubmitFormStep,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<string>;
  clickText(
    step: ClickTextStep,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<string>;
}
export function scriptDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(Error("脚本已停止"));
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(Error("脚本已停止"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}
interface RunRecord {
  state: ScriptRunState;
  controller: AbortController;
  resume?: (value?: string) => void;
  wakeDelay?: () => void;
}
export class PortableScriptRunner {
  private records = new Map<string, RunRecord>();
  private notify: () => void;
  private prepareScript: (config: ScriptConfig, stepId: string | undefined, signal: AbortSignal) => Promise<PreparedGroup>;
  private createId: () => string;
  constructor(notify: () => void, prepareScript: (config: ScriptConfig, stepId: string | undefined, signal: AbortSignal) => Promise<PreparedGroup>, createId: () => string) {
    this.notify = notify;
    this.prepareScript = prepareScript;
    this.createId = createId;
  }
  get(tabId: string) {
    return this.records.get(tabId)?.state || null;
  }
  start(
    input: ScriptConfig,
    target: ScriptTarget,
    stepId?: string,
    preparedPlan?: PreparedGroup,
  ): ScriptRunState {
    const config = parseScriptConfig(input),
      steps = scriptPlan(config, stepId);
    if (!target.available()) throw Error("请先在当前标签打开一个网页");
    if (["running", "paused"].includes(this.get(target.id)?.status || ""))
      throw Error("当前标签已有脚本正在运行");
    const cycles = stepId ? 1 : config.global.cycles;
    const record: RunRecord = {
      controller: new AbortController(),
      state: {
        id: this.createId(),
        tabId: target.id,
        status: "running",
        startedAt: Date.now(),
        stepId: null,
        stepIndex: 0,
        cycle: 1,
        cycles,
        completedSteps: 0,
        totalSteps: cycles * steps.length,
        failures: 0,
        message: stepId ? "准备测试当前项" : "准备运行",
        logs: [],
      },
    };
    this.records.set(target.id, record);
    this.notify();
    const log = (level: "info" | "success" | "error", message: string) => {
      record.state.message = message;
      record.state.logs.push({ time: Date.now(), level, message });
      record.state.logs.splice(0, Math.max(0, record.state.logs.length - 60));
      if (this.records.get(target.id) === record) this.notify();
    };
    const check = () => {
      if (
        record.controller.signal.aborted ||
        this.records.get(target.id) !== record
      )
        throw Error("脚本已停止");
      if (!target.available()) throw Error("目标网页已关闭或不可用");
    };
    const execute = async () => {
      let lastFailure = "";
      try {
        if (steps.some((s) => s.type === "run-local-script"))
          log("info", "正在校验本地脚本文件和引用关系");
        const plan =
          preparedPlan ||
          (await this.prepareScript(config, stepId, record.controller.signal));
        record.state.totalSteps =
          plan.config.global.cycles *
          plan.nodes.reduce((sum, node) => sum + (node.step.repeat ?? 1), 0);
        check();
        await target.validatePlan?.(plan);
        check();
        target.prepared?.(firstPreparedStep(plan));
        check();
        const pause = async (
          review?: ScriptRunState["review"],
          reason?: string,
        ): Promise<string> => {
          check();
          delete record.state.pauseRequested;
          record.state.status = "paused";
          record.state.review = review;
          log(
            "info",
            review
              ? "等待确认验证码，确认后才填写"
              : reason || "脚本已暂停，点击继续执行",
          );
          try {
            return await new Promise<string>((resolve, reject) => {
              const abort = () => {
                record.resume = undefined;
                reject(Error("脚本已停止"));
              };
              record.controller.signal.addEventListener("abort", abort, {
                once: true,
              });
              record.resume = (value) => {
                record.controller.signal.removeEventListener("abort", abort);
                record.resume = undefined;
                resolve(value || "");
              };
            });
          } finally {
            delete record.state.review;
            if (!record.controller.signal.aborted) {
              record.state.status = "running";
              log("info", "已继续执行");
            }
          }
        };
        const checkpoint = async () => {
          check();
          if (record.state.pauseRequested) {
            await pause();
            check();
          }
        };
        const waitWithPause = async (duration: number) => {
          let remaining = duration;
          while (remaining > 0) {
            await checkpoint();
            const begun = Date.now(),
              own = new AbortController(),
              abort = () => own.abort();
            record.controller.signal.addEventListener("abort", abort, {
              once: true,
            });
            if (record.controller.signal.aborted) own.abort();
            record.wakeDelay = abort;
            try {
              await scriptDelay(remaining, own.signal);
            } catch (error) {
              if (record.controller.signal.aborted) throw error;
            } finally {
              record.wakeDelay = undefined;
              record.controller.signal.removeEventListener("abort", abort);
            }
            remaining = Math.max(0, remaining - (Date.now() - begun));
          }
          await checkpoint();
        };
        await checkpoint();
        const groupStates = new WeakMap<
          PreparedGroup,
          { enabled: Map<string, boolean>; counts: Map<string, number> }
        >();
        let dispatched = 0, lastYield = Date.now();
        const runGroup = async (
          group: PreparedGroup,
          depth: number,
          scope: string[],
        ): Promise<boolean> => {
          if(depth>8)throw new ScriptHaltError('插件或子脚本嵌套不能超过8层');
          const parentScope = record.state.subStep;
          let failed = false;
          let groupFailures=0;
          let runtime = groupStates.get(group);
          if (!runtime) {
            runtime = {
              enabled: new Map(
                group.nodes.map((n) => [n.step.id, n.step.enabled]),
              ),
              counts: new Map(),
            };
            groupStates.set(group, runtime);
          }
          try {
            if(group.config.global.startDelayMs){
              log("info", `启动前等待 ${group.config.global.startDelayMs} 毫秒`);
              await waitWithPause(group.config.global.startDelayMs);
            }
            for (let cycle = 1; cycle <= group.config.global.cycles; cycle++) {
              if (depth === 0) dispatched = 0;
              // Fast or exhausted steps can finish synchronously for many cycles.
              if (Date.now() - lastYield >= 50) {
                await scriptDelay(0, record.controller.signal);
                lastYield = Date.now();
              }
              check();
              if(cycle>1 && group.config.global.cycleDelayMs){
                log("info", `第 ${cycle} 轮前等待 ${group.config.global.cycleDelayMs} 毫秒`);
                await waitWithPause(group.config.global.cycleDelayMs);
              }
              for (let index = 0; index < group.nodes.length; index++) {
                check();
                const node = group.nodes[index],
                  step = node.step;
                if (!runtime.enabled.get(step.id)) continue;
                const timeout=step.timeoutMs ?? group.config.global.timeoutMs;
                for (
                  let repetition = 0;
                  repetition < (step.repeat ?? 1);
                  repetition++
                ) {
                  await checkpoint();
                  if (
                    step.limit != null &&
                    (runtime.counts.get(step.id) || 0) >= step.limit
                  )
                    break;
                  if (++dispatched > 100000)
                    throw Error("单轮运行超过100000项限制");
                  runtime.counts.set(
                    step.id,
                    (runtime.counts.get(step.id) || 0) + 1,
                  );
                  if (depth === 0) {
                    record.state.cycle = cycle;
                    record.state.stepId = step.id;
                    record.state.stepIndex =
                      config.steps.findIndex((s) => s.id === step.id) + 1;
                    delete record.state.subStep;
                  } else
                    record.state.subStep = {
                      file: group.fileName || "本地脚本",
                      stepIndex: index + 1,
                      totalSteps: group.nodes.length,
                      cycle,
                      cycles: group.config.global.cycles,
                      depth,
                    };
                  const first = cycle === 1 && index === 0 && repetition === 0;
                  const wait =
                    "delayMs" in step && step.delayMs !== null
                      ? step.delayMs
                      : step.waitMs != null
                        ? step.waitMs
                        : first
                          ? 0
                          : group.config.global.intervalMs;
                  const prefix = scope.length ? `[${scope.join(" > ")}] ` : "";
                  if (wait > 0) {
                    log("info", `${prefix}等待 ${wait} 毫秒后执行下一项`);
                    await waitWithPause(wait);
                    check();
                  }
                  const runHook=async(hook:PreparedGroup|undefined,label:string)=>{
                    if(!hook)return;
                    await checkpoint();
                    log('info',prefix+label);
                    const okay=await runGroup(hook,depth+1,[...scope,label]);
                    check();
                    if(!okay)throw new ScriptHaltError(label+'失败，停止当前任务；'+lastFailure);
                  };
                  if(group.beforeEach){await runHook(group.beforeEach,'执行本项前置脚本');await checkpoint();}
                  log(
                    "info",
                    `${prefix}第 ${cycle}/${group.config.global.cycles} 轮 · 第 ${node.position || index + 1} 项：${isAdvanced(step) ? stepName(step) : step.type === "run-local-script" ? "调用本地脚本集" : step.type === "navigate-url" ? "进入网址，等待加载完成" : step.type === "reload-page" ? "刷新网页，等待加载完成" : `${step.type === "submit-form" ? "查找表单" : "查找文字"}“${step.text.slice(0, 60) || "按序号"}”`}`,
                  );
                  let ok = true;
                  try {
                    if (isAdvanced(step)) {
                      if (step.type === "delay")
                        await waitWithPause(Number(step.params.durationMs));
                      else if (step.type === "wait-text") {
                        if(!target.advanced)throw Error("目标不支持检查页面文字");
                        const probe:AdvancedStep={...step,type:"if-text"};
                        let remaining=timeout;
                        while(remaining>0){
                          await checkpoint();
                          const began=Date.now();
                          const present=await target.advanced(probe,remaining,record.controller.signal,{node,review:async()=>""});
                          check();
                          remaining-=Math.max(0,Date.now()-began);
                          if(typeof present!=="boolean")throw Error("未取得网页文字状态");
                          if(remaining>=0 && present===(step.params.state==="present"))break;
                          const delay=Math.min(remaining,Number(step.params.pollMs));
                          if(delay>0){await waitWithPause(delay);remaining-=delay;}
                          if(remaining<=0)throw Error("等待页面文字超时");
                        }
                      }
                      else if (step.type === "pause-script") {
                        if (step.params.notify)
                          await target.advanced?.(
                            step,
                            timeout,
                            record.controller.signal,
                            { node, review: async () => "" },
                          );
                        await pause();
                      } else if (step.type === "stop-script") {
                        if (step.params.notify)
                          await target.advanced?.(
                            step,
                            timeout,
                            record.controller.signal,
                            { node, review: async () => "" },
                          );
                        this.stop(target.id, "已执行停止脚本");
                        check();
                      } else if (step.type === "control-enable") {
                        const targets = String(step.params.targets).trim(),
                          positions = targets
                            ? targets.split(/\s+/).map(Number)
                            : group.config.steps.map((_, i) => i + 1);
                        for (const n of positions) {
                          const selected = group.config.steps[n - 1];
                          if (!selected)
                            throw Error("控制脚本序号超出当前列表");
                          runtime.enabled.set(
                            selected.id,
                            step.params.mode === "enable"
                              ? true
                              : step.params.mode === "disable"
                                ? false
                                : !runtime.enabled.get(selected.id),
                          );
                        }
                      } else if (step.type === "reset-limit")
                        runtime.counts.clear();
                      else if (step.type === "change-script")
                        ok = await runGroup(node.child!, depth + 1, [
                          ...scope,
                          node.child!.fileName || "替换脚本",
                        ]);
                      else if (
                        ["if-text", "if-number", "if-time", "if-variable", "if-visual"].includes(step.type)
                      ) {
                        const condition =
                          step.type === "if-time"
                            ? Date.now() >=
                              parseLocalTime(
                                String(step.params.time),
                                record.state.startedAt,
                              )
                            : await target.advanced?.(
                                step,
                                timeout,
                                record.controller.signal,
                                { node, review: async () => "" },
                              );
                        const branch = condition
                          ? node.branches?.yes
                          : node.branches?.no;
                        log(
                          "info",
                          prefix + `条件${condition ? "成立" : "不成立"}`,
                        );
                        if (branch)
                          ok = await runGroup(branch, depth + 1, [
                            ...scope,
                            branch.fileName || "条件分支",
                          ]);
                      } else {
                        if (!target.advanced) throw Error("目标不支持此脚本项");
                        const message = await target.advanced(
                          step,
                          timeout,
                          record.controller.signal,
                          {
                            node,
                            run:async(config,files,signal)=>{
                              const abort=()=>this.stop(target.id,'插件调用已停止或超时');
                              signal.addEventListener('abort',abort,{once:true});
                              try{
                                if(signal.aborted){abort();throw Error('插件已停止');}
                                const child=await preparePortableScript(config,undefined,signal,{
                                  load:async(file)=>{const value=files[file];if(!value)throw Error('动态脚本只能引用本次明确提供的内嵌脚本');return{key:file,filePath:file,config:value};},
                                  plugin:async()=>{throw Error('动态脚本不能读取额外插件文件，请在脚本列表中明确选择');}
                                });
                                check();await target.validatePlan?.(child);check();
                                if(!await runGroup(child,depth+1,[...scope,'插件脚本']))throw new ScriptHaltError('插件子脚本执行失败，已停止');
                              }finally{signal.removeEventListener('abort',abort);}
                            },
                            review: (image, candidate, message) =>
                              pause({ image, candidate, message }),
                          },
                        );
                        if (typeof message === "string")
                          log("success", prefix + message);
                      }
                      check();
                    } else if (node.child) {
                      ok = await runGroup(node.child, depth + 1, [
                        ...scope,
                        node.child.fileName || "本地脚本",
                      ]);
                      check();
                      log(
                        ok ? "success" : "error",
                        `${prefix}${ok ? "本地脚本执行完成" : "本地脚本执行失败"}，返回父脚本`,
                      );
                    } else {
                      const message =
                        step.type === "navigate-url"
                          ? await target.navigateUrl(
                              step,
                              timeout,
                              record.controller.signal,
                            )
                          : step.type === "reload-page"
                            ? await target.reloadPage(
                                step,
                                timeout,
                                record.controller.signal,
                              )
                            : step.type === "submit-form"
                              ? await target.submitForm(
                                  step,
                                  timeout,
                                  record.controller.signal,
                                )
                              : step.type === "click-text"
                                ? await target.clickText(
                                    step,
                                    timeout,
                                    record.controller.signal,
                                  )
                                : (() => {
                                    throw Error("本地脚本调用未准备完成");
                                  })();
                      check();
                      log("success", prefix + message);
                    }
                  } catch (error) {
                    check();
                    if (error instanceof ScriptHaltError) throw error;
                    record.state.failures++;
                    ok = false;
                    lastFailure = prefix + (error as Error).message;
                    log("error", lastFailure);
                  }
                  // No cleanup actions are dispatched after cancellation or an
                  // uncertain action: those errors have already escaped above.
                  if(group.afterEach)await runHook(group.afterEach,'执行本项后置脚本');
                  if (!ok) {
                    failed = true;
                    groupFailures++;
                    if(group.config.global.failureLimit && groupFailures>=group.config.global.failureLimit)
                      throw new ScriptHaltError(`本组累计失败 ${groupFailures} 次，已达到失败上限；${lastFailure}`);
                    const policy=step.onError ?? group.config.global.onError;
                    if (policy === "stop") return false;
                    if (policy === "pause") await pause(undefined,"本项失败，已暂停；继续将跳过本次执行："+lastFailure);
                  }
                  if (depth === 0) record.state.completedSteps++;
                  await checkpoint();
                  if (isAdvanced(step) && step.type === "change-script")
                    return !failed;
                }
              }
            }
            return !failed;
          } finally {
            record.state.subStep = parentScope;
          }
        };
        const okay = await runGroup(plan, 0, []);
        check();
        record.state.status =
          okay && !record.state.failures ? "completed" : "failed";
        delete record.state.pauseRequested;
        record.state.finishedAt = Date.now();
        log(
          record.state.status === "completed" ? "success" : "error",
          record.state.status === "completed"
            ? `运行完成，共执行 ${record.state.completedSteps} 项`
            : `运行结束，${record.state.failures} 项失败${lastFailure ? `：${lastFailure}` : ""}`,
        );
      } catch (error) {
        if (this.records.get(target.id) !== record) return;
        if (record.controller.signal.aborted) {
          if (["running", "paused"].includes(record.state.status)) {
            record.state.status = "stopped";
            record.state.finishedAt = Date.now();
            log("info", "脚本已停止");
          }
        } else {
          record.state.status = "failed";
          delete record.state.pauseRequested;
          record.state.failures = Math.max(1, record.state.failures);
          record.state.finishedAt = Date.now();
          log("error", (error as Error).message);
        }
      }
    };
    queueMicrotask(() => void execute());
    return record.state;
  }
  stop(tabId: string, message = "脚本已停止") {
    const r = this.records.get(tabId);
    if (!r || !["running", "paused"].includes(r.state.status)) return;
    r.controller.abort();
    delete r.state.pauseRequested;
    delete r.state.review;
    r.state.status = "stopped";
    r.state.finishedAt = Date.now();
    r.state.message = message;
    r.state.logs.push({ time: Date.now(), level: "info", message });
    r.state.logs = r.state.logs.slice(-60);
    this.notify();
  }
  pause(tabId: string, runId: string) {
    const r = this.records.get(tabId);
    if (!r || r.state.id !== runId || r.state.status !== "running")
      throw Error("此运行已结束或不在运行状态");
    if (r.state.pauseRequested) return;
    r.state.pauseRequested = true;
    r.state.message = "正在暂停，等待当前动作结束";
    r.state.logs.push({
      time: Date.now(),
      level: "info",
      message: r.state.message,
    });
    r.state.logs = r.state.logs.slice(-60);
    r.wakeDelay?.();
    this.notify();
  }
  resume(tabId: string, runId: string, value?: string) {
    const r = this.records.get(tabId);
    if (!r || r.state.id !== runId || r.state.status !== "paused" || !r.resume)
      throw Error("此运行已结束或不在暂停状态");
    if (
      r.state.review &&
      (typeof value !== "string" || !value.trim() || value.length > 128)
    )
      throw Error("请输入有效的确认内容，最多128字");
    r.resume(value?.trim());
  }
  forget(tabId: string) {
    this.stop(tabId, "目标标签已关闭");
    this.records.delete(tabId);
  }
  stopAll() {
    for (const id of this.records.keys()) this.stop(id);
  }
}
