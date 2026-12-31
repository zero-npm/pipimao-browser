import test from "node:test";
import assert from "node:assert/strict";
import {
  createDefaultScriptConfig,
  createClickTextStep,
  createSubmitFormStep,
  createFormInput,
  parseScriptConfig,
  normalizeTextRange,
  scriptPlan,
} from "../src/shared/scripts.ts";
import { ScriptRunner, scriptDelay } from "../src/main/script-runner.ts";
import { createAdvancedStep } from "../src/shared/advanced-scripts.ts";
const until = async (fn) => {
  for (let i = 0; i < 300; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 3));
  }
  throw Error("等待暂停状态超时");
};
test("manual pause finishes the in-flight action once and blocks subsequent dispatch until resume", async () => {
  const runner = new ScriptRunner(() => {}),
    c = recipe(),
    calls = [];
  c.steps.push({ ...createClickTextStep("second"), text: "第二项" });
  let release;
  const gate = new Promise((r) => (release = r));
  const run = runner.start(c, {
    id: "manual",
    available: () => true,
    clickText: async (s) => {
      calls.push(s.id);
      if (s.id === "step-1") await gate;
      return "done";
    },
  });
  await until(() => calls.length === 1);
  assert.throws(() => runner.pause("manual", "stale"));
  runner.pause("manual", run.id);
  assert.equal(runner.get("manual").status, "running");
  assert.equal(runner.get("manual").pauseRequested, true);
  release();
  await until(() => runner.get("manual").status === "paused");
  assert.deepEqual(calls, ["step-1"]);
  runner.resume("manual", run.id);
  assert.equal((await finished(runner, "manual")).status, "completed");
  assert.deepEqual(calls, ["step-1", "second"]);
});
test("manual pause freezes explicit delay, preserves remaining time and can stop while paused", async () => {
  const c = recipe(),
    delay = createAdvancedStep("delay", "delay");
  delay.params.durationMs = 150;
  c.steps.unshift(delay);
  const runner = new ScriptRunner(() => {}),
    calls = [];
  const run = runner.start(c, {
    id: "delay",
    available: () => true,
    clickText: async () => {
      calls.push(Date.now());
      return "done";
    },
  });
  await until(() => runner.get("delay").stepId === "delay");
  runner.pause("delay", run.id);
  await until(() => runner.get("delay").status === "paused");
  await new Promise((r) => setTimeout(r, 190));
  assert.deepEqual(calls, []);
  const resumed = Date.now();
  runner.resume("delay", run.id);
  assert.equal((await finished(runner, "delay")).status, "completed");
  assert.ok(calls[0] - resumed >= 100);
  calls.length = 0;
  const next = runner.start(c, {
    id: "delay",
    available: () => true,
    clickText: async () => {
      calls.push(1);
      return "done";
    },
  });
  runner.pause("delay", next.id);
  await until(() => runner.get("delay").status === "paused");
  runner.stop("delay");
  assert.throws(() => runner.resume("delay", next.id));
  await new Promise((r) => setTimeout(r, 170));
  assert.deepEqual(calls, []);
  assert.equal(runner.get("delay").status, "stopped");
});
test("manual pause also freezes the global interval without repeating the completed step", async () => {
  const c = recipe();
  c.global.intervalMs = 150;
  c.steps.push({ ...createClickTextStep("second"), text: "第二项" });
  const r = new ScriptRunner(() => {}),
    calls = [];
  const run = r.start(c, {
    id: "interval",
    available: () => true,
    clickText: async (s) => {
      calls.push(s.id);
      return "done";
    },
  });
  await until(() => r.get("interval").stepId === "second");
  r.pause("interval", run.id);
  await until(() => r.get("interval").status === "paused");
  await new Promise((x) => setTimeout(x, 180));
  assert.deepEqual(calls, ["step-1"]);
  r.resume("interval", run.id);
  assert.equal((await finished(r, "interval")).status, "completed");
  assert.deepEqual(calls, ["step-1", "second"]);
});
const recipe = () => {
  const c = createDefaultScriptConfig();
  c.global.intervalMs = 0;
  c.steps[0].text = "下一页";
  return c;
};
test("start and cycle waits, item timeouts and pause-on-failure reach the shared runner", async()=>{
  const c=recipe(), calls=[], runner=new ScriptRunner(()=>{});
  Object.assign(c.global,{cycles:2,startDelayMs:35,cycleDelayMs:35,onError:"stop"});
  Object.assign(c.steps[0],{timeoutMs:321,onError:"pause"});
  const begun=Date.now(), run=runner.start(c,{id:"options",available:()=>true,clickText:async(step,timeout)=>{
    calls.push({at:Date.now(),timeout});
    if(calls.length===1)throw Error("本次失败");
    return "ok";
  }});
  await until(()=>runner.get("options").status==="paused");
  assert.equal(calls.length,1);assert.ok(calls[0].at-begun>=30);
  runner.resume("options",run.id);
  const end=await finished(runner,"options");
  assert.equal(end.failures,1);assert.equal(calls.length,2);
  assert.deepEqual(calls.map(c=>c.timeout),[321,321]);assert.ok(calls[1].at-calls[0].at>=30);
});
test("failure limit interrupts remaining repetitions, malformed option values are rejected",async()=>{
  const c=recipe(),runner=new ScriptRunner(()=>{});let calls=0;
  Object.assign(c.global,{failureLimit:2});c.steps[0].repeat=5;
  runner.start(c,{id:"limit",available:()=>true,clickText:async()=>{calls++;throw Error("失败");}});
  const state=await finished(runner,"limit");assert.equal(state.failures,2);assert.equal(calls,2);assert.match(state.message,/失败上限/);
  for(const patch of [{failureLimit:0},{startDelayMs:-1},{cycleDelayMs:Infinity}])assert.throws(()=>parseScriptConfig({...c,global:{...c.global,...patch}}));
  for(const patch of [{timeoutMs:0},{onError:"retry"}])assert.throws(()=>parseScriptConfig({...c,steps:[{...c.steps[0],...patch}]}));
});
test("waiting probes until text changes without dispatching a click; timeout obeys the item policy",async()=>{
  const c=recipe(),wait=createAdvancedStep("wait-text","wait"), runner=new ScriptRunner(()=>{});let probes=0,clicks=0;
  Object.assign(wait.params,{text:"就绪",pollMs:100});Object.assign(wait,{timeoutMs:600,onError:"stop"});
  c.steps.unshift(wait);
  const target={id:"waiter",available:()=>true,advanced:async step=>{assert.equal(step.type,"if-text");return ++probes===2;},clickText:async()=>{clicks++;return "ok";}};
  runner.start(c,target);assert.equal((await finished(runner,"waiter")).status,"completed");assert.equal(clicks,1);assert.equal(probes,2);
  wait.params.state="absent";wait.timeoutMs=120;target.advanced=async()=>true;
  runner.start(c,target);assert.equal((await finished(runner,"waiter")).status,"failed");assert.equal(clicks,1);
});
async function finished(runner, id) {
  for (let i = 0; i < 200; i++) {
    const state = runner.get(id);
    if (state && !["running", "paused"].includes(state.status)) return state;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error("Runner did not settle");
}
test("configuration rejects executable step types, duplicate ids and invalid limits", () => {
  const c = recipe();
  assert.equal(c.global.onError, "continue", "新建脚本默认失败后继续下一项");
  assert.equal(
    parseScriptConfig({ ...c, global: { ...c.global, onError: "stop" } }).global
      .onError,
    "stop",
    "保留已保存的停止选择",
  );
  assert.equal(parseScriptConfig(c).steps[0].type, "click-text");
  for (const bad of [
    { ...c, version: 2 },
    { ...c, steps: [{ ...c.steps[0], type: "javascript", code: "alert(1)" }] },
    { ...c, steps: [c.steps[0], c.steps[0]] },
    { ...c, global: { ...c.global, timeoutMs: 0 } },
    { ...c, global: { ...c.global, cycles: Infinity } },
  ])
    assert.throws(() => parseScriptConfig(bad));
  c.steps[0].text = "";
  assert.throws(() => scriptPlan(c), /请输入/);
  c.steps.push({ ...createClickTextStep("step-2"), text: "运行" });
  c.steps[0].enabled = false;
  assert.equal(scriptPlan(c).length, 1);
  c.steps[1].range = { mode: "between", after: "", before: "结束" };
  assert.equal(scriptPlan(c).length, 1);
  assert.equal(parseScriptConfig(c).steps[1].range.mode, "before");
  c.steps[1].range.after = "开始";
  assert.equal(scriptPlan(c).length, 1);
  const legacy = recipe();
  delete legacy.steps[0].range;
  delete legacy.steps[0].appearText;
  assert.equal(parseScriptConfig(legacy).steps[0].range.mode, "page");
  assert.equal(parseScriptConfig(legacy).steps[0].appearText, "");
  assert.deepEqual(
    normalizeTextRange({ mode: "between", after: "  ", before: "\t" }),
    { mode: "page", after: "", before: "" },
  );
  assert.deepEqual(normalizeTextRange({ after: "开始" }), {
    mode: "after",
    after: "开始",
    before: "",
  });
  assert.deepEqual(normalizeTextRange({ before: "结束" }), {
    mode: "before",
    after: "",
    before: "结束",
  });
  assert.deepEqual(
    normalizeTextRange({
      mode: "page",
      after: "旧的隐藏字段",
      before: "旧的隐藏字段",
    }),
    { mode: "page", after: "", before: "" },
  );
});
test("runner executes ordered cycles from a snapshot", async () => {
  const c = recipe();
  c.global.cycles = 2;
  c.steps.push({ ...createClickTextStep("step-2"), text: "确认" });
  const calls = [],
    runner = new ScriptRunner(() => {});
  runner.start(c, {
    id: "a",
    available: () => true,
    clickText: async (s) => {
      calls.push(s.text);
      await new Promise((r) => setTimeout(r, 2));
      return "clicked";
    },
  });
  c.steps[0].text = "changed";
  c.global.cycles = 100;
  const state = await finished(runner, "a");
  assert.deepEqual(calls, ["下一页", "确认", "下一页", "确认"]);
  assert.equal(state.status, "completed");
  assert.equal(state.completedSteps, 4);
});
test("stop cancels waiting and prevents later steps; overlapping runs are rejected", async () => {
  const runner = new ScriptRunner(() => {}),
    c = recipe(),
    calls = [];
  c.steps.push({ ...createClickTextStep("step-2"), text: "不应执行" });
  const target = {
    id: "a",
    available: () => true,
    clickText: async (s, _timeout, signal) => {
      calls.push(s.text);
      await scriptDelay(1000, signal);
      return "done";
    },
  };
  runner.start(c, target);
  await new Promise((r) => setTimeout(r, 10));
  assert.throws(() => runner.start(c, target), /正在运行/);
  runner.stop("a");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(runner.get("a").status, "stopped");
  assert.deepEqual(calls, ["下一页"]);
});
test("error policies stop or continue without repeating a dispatched click", async () => {
  for (const onError of ["stop", "continue"]) {
    const c = recipe();
    c.global.onError = onError;
    c.steps.push({ ...createClickTextStep("step-2"), text: "继续" });
    const calls = [],
      runner = new ScriptRunner(() => {});
    runner.start(c, {
      id: onError,
      available: () => true,
      clickText: async (s) => {
        calls.push(s.id);
        if (s.id === "step-1") throw Error("not found");
        return "clicked";
      },
    });
    const result = await finished(runner, onError);
    assert.equal(result.status, "failed");
    assert.equal(result.failures, 1);
    assert.deepEqual(
      calls,
      onError === "stop" ? ["step-1"] : ["step-1", "step-2"],
    );
  }
});
test("runs remain bound to independent targets and single-item tests run once", async () => {
  const c = recipe();
  c.global.cycles = 10;
  const runner = new ScriptRunner(() => {}),
    calls = [];
  runner.start(
    c,
    {
      id: "a",
      available: () => true,
      clickText: async (_s, _timeout, signal) => {
        await scriptDelay(80, signal);
        calls.push("a");
        return "a";
      },
    },
    "step-1",
  );
  runner.start(
    c,
    {
      id: "b",
      available: () => true,
      clickText: async () => {
        calls.push("b");
        return "b";
      },
    },
    "step-1",
  );
  runner.stop("a");
  const b = await finished(runner, "b");
  assert.equal(b.totalSteps, 1);
  assert.equal(b.status, "completed");
  assert.deepEqual(calls, ["b"]);
  assert.equal(runner.get("a").status, "stopped");
});

test("form schema preserves legacy clicks and rejects malformed field mappings", () => {
  const c = recipe();
  const f = createSubmitFormStep("form");
  f.inputs = [{ ...createFormInput(1), value: "fixture-value" }];
  c.steps.push(f);
  assert.deepEqual(
    parseScriptConfig(c).steps[0],
    parseScriptConfig(recipe()).steps[0],
  );
  assert.equal(scriptPlan(parseScriptConfig(c)).length, 2);
  for (const patch of [
    { inputs: [{ ...f.inputs[0], index: 0 }] },
    { inputs: [{ ...f.inputs[0], value: "x".repeat(5001) }] },
    { inputs: Array(51).fill(f.inputs[0]) },
    { keepEmpty: "yes" },
    { index: -1001 },
    { inputs: [{ ...f.inputs[0], secret: "yes" }] },
  ])
    assert.throws(() =>
      parseScriptConfig({ ...c, steps: [{ ...f, ...patch }] }),
    );
  assert.equal(
    parseScriptConfig({ ...c, steps: [{ ...f, index: -1 }] }).steps[0].index,
    -1,
  );
});
test("mixed form/click execution uses one dispatch per step and never logs field values", async () => {
  const c = recipe();
  const form = createSubmitFormStep("form");
  form.inputs[0].value = "sensitive-fixture";
  c.steps = [form, c.steps[0]];
  const runner = new ScriptRunner(() => {}),
    calls = [];
  runner.start(c, {
    id: "form-tab",
    available: () => true,
    submitForm: async () => {
      calls.push("form");
      return "submitted";
    },
    clickText: async () => {
      calls.push("click");
      return "clicked";
    },
  });
  const state = await finished(runner, "form-tab");
  assert.equal(state.status, "completed");
  assert.deepEqual(calls, ["form", "click"]);
  assert.ok(!JSON.stringify(state).includes("sensitive-fixture"));
});
