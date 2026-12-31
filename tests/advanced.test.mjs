import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createAdvancedStep,
  parseLocalTime,
} from "../src/shared/advanced-scripts.ts";
import {
  createDefaultScriptConfig,
  createClickTextStep,
  parseScriptConfig,
  scriptPlan,
} from "../src/shared/scripts.ts";
import {
  prepareScript,
  serializeScriptFile,
  firstPreparedStep,
} from "../src/main/local-scripts.ts";
import { ScriptRunner, ScriptHaltError } from "../src/main/script-runner.ts";
import { readPluginFile } from "../src/main/plugin-file.ts";
const advanced = (type, params = {}, id = type) => {
  const step = createAdvancedStep(type, id);
  return { ...step, params: { ...step.params, ...params } };
};
const click = (id, patch = {}) => ({
  ...createClickTextStep(id),
  text: id,
  ...patch,
});
const cfg = (steps, global = {}) => ({
  ...createDefaultScriptConfig(),
  global: {
    intervalMs: 0,
    timeoutMs: 1000,
    cycles: 1,
    onError: "stop",
    ...global,
  },
  steps,
});
const wait = async (fn) => {
  for (let i = 0; i < 200; i++) {
    const value = fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error("runner timeout");
};
const folder = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-advanced-"));
const file = (dir, name, config) => {
  const dest = path.join(dir, name);
  fs.writeFileSync(dest, serializeScriptFile(config, name));
  return dest;
};
const run = (config, handler = async () => true) => {
  const hits = [],
    r = new ScriptRunner(() => {}),
    target = {
      id: "t",
      available: () => true,
      clickText: async (s) => {
        hits.push(s.text);
        return "clicked";
      },
      advanced: handler,
    };
  r.start(config, target);
  return {
    r,
    hits,
    done: () =>
      wait(() => {
        const s = r.get("t");
        return !["running", "paused"].includes(s.status) && s;
      }),
  };
};
test("per-item click delay overrides its first global wait", async () => {
  const started = Date.now(),
    x = run(cfg([click("delayed", { waitMs: 120 })]));
  await x.done();
  assert.ok(Date.now() - started >= 100);
  assert.deepEqual(x.hits, ["delayed"]);
});

test("the maximum cycle count is planned once and can run past 100000 actions and stop", async () => {
  const config = cfg([click("action", { repeat: 1000 })], { cycles: 999999 });
  for (const cycles of [0, 1000000, 1.5]) {
    assert.throws(() => parseScriptConfig({ ...config, global: { ...config.global, cycles } }), /循环次数/);
  }
  const plan = await prepareScript(config, undefined, new AbortController().signal);
  assert.equal(plan.cost, 999999000);
  assert.equal(plan.nodes.length, 1);
  let calls = 0;
  const runner = new ScriptRunner(() => {});
  runner.start(config, {
    id: "long-run",
    available: () => true,
    clickText: async () => {
      if (++calls === 100001) runner.stop("long-run");
      return "ok";
    }
  });
  await wait(() => runner.get("long-run").status !== "running");
  assert.equal(calls, 100001);
  assert.equal(runner.get("long-run").status, "stopped");
  assert.equal(runner.get("long-run").cycle, 101);
  assert.ok(runner.get("long-run").logs.length <= 60);
});
test("APK active menu inventory has 24 entries with a mapped implementation", () => {
  const xml = fs.readFileSync(
      "analysis/zdllq_v3.4.1/decoded/res/values/arrays.xml",
      "utf8",
    ),
    body = /<string-array name="script_type">([\s\S]*?)<\/string-array>/.exec(
      xml,
    )[1],
    keys = [...body.matchAll(/@string\/(type_[a-z_]+)/g)].map((m) => m[1]);
  assert.equal(keys.length, 24);
  const map = {
    type_click: "click-text",
    type_submit: "submit-form",
    type_reload: "reload-page",
    type_enter_site: "navigate-url",
    type_run_local_scripts: "run-local-script",
    type_change_script: "change-script",
    type_run_plugin: "run-plugin",
    type_logic_textappear: "if-text",
    type_logic_comparetime: "if-time",
    type_logic_compare_num: "if-number",
    type_captcha_img_rec: "captcha",
    type_compare_num: "compare-click",
    type_text_replace: "replace-text",
    type_pause_scripts: "pause-script",
    type_stop_scripts: "stop-script",
    type_new_window: "new-window",
    type_time_delay: "delay",
    type_goback: "go-back",
    type_goforward: "go-forward",
    type_click_img: "click-image",
    type_script_info: "script-info",
    type_script_notice: "script-notice",
    type_control_enable: "control-enable",
    type_reset_limitcount: "reset-limit",
  };
  assert.equal(new Set(keys.map((k) => map[k])).size, 24);
  for (const key of keys) assert.ok(map[key]);
});
test("24 APK types preserve strict schema and shared repeat/limit fields", () => {
  const types = [
    "change-script",
    "run-plugin",
    "if-text",
    "if-time",
    "if-number",
    "captcha",
    "compare-click",
    "replace-text",
    "pause-script",
    "stop-script",
    "new-window",
    "delay",
    "go-back",
    "go-forward",
    "click-image",
    "script-info",
    "script-notice",
    "control-enable",
    "reset-limit",
  ];
  for (const type of types) {
    const s = advanced(type);
    assert.equal(parseScriptConfig(cfg([s])).steps[0].type, type);
    assert.throws(() => parseScriptConfig(cfg([{ ...s, enabled: "yes" }])));
    assert.throws(() => parseScriptConfig(cfg([{ ...s, delayMs: 0.5 }])));
    assert.throws(() => parseScriptConfig(cfg([{ ...s, repeat: 0 }])));
    assert.throws(() => parseScriptConfig(cfg([{ ...s, limit: -1 }])));
  }
  assert.throws(() => scriptPlan(cfg([advanced("if-text")])));
  assert.throws(() =>
    parseScriptConfig(cfg([advanced("new-window", { url: "javascript:1" })])),
  );
  assert.throws(() =>
    parseScriptConfig(cfg([advanced("captcha", { inputIndex: 0 })])),
  );
});
test("local time parses full date, today and relative run-start; rejects impossible dates", () => {
  const start = new Date(2026, 11, 26, 12, 0, 0).getTime();
  assert.equal(parseLocalTime("+02:00:00", start), start + 7200000);
  assert.equal(parseLocalTime("12:00:00", start), start);
  assert.equal(parseLocalTime("2026-12-26 12:00:00", start), start);
  for (const value of [
    "2026-02-30 00:00:00",
    "25:00:00",
    "+01:61:00",
    "garbage",
  ])
    assert.throws(() => parseLocalTime(value, start));
});
test("replacement runs its file and abandons current remaining steps and cycles", async () => {
  const dir = folder(),
    child = file(dir, "replacement.json", cfg([click("replacement")]));
  const x = run(
    cfg(
      [advanced("change-script", { filePath: child }), click("should-not-run")],
      { cycles: 3 },
    ),
  );
  assert.equal((await x.done()).status, "completed");
  assert.deepEqual(x.hits, ["replacement"]);
});
for (const yes of [true, false])
  test("conditional selects exactly one file branch: " + yes, async () => {
    const dir = folder(),
      a = file(dir, "yes.json", cfg([click("yes")])),
      b = file(dir, "no.json", cfg([click("no")]));
    const x = run(
      cfg([
        advanced("if-text", { text: "ready", thenFile: a, elseFile: b }),
        click("parent"),
      ]),
      async () => yes,
    );
    assert.equal((await x.done()).status, "completed");
    assert.deepEqual(x.hits, [yes ? "yes" : "no", "parent"]);
  });
test("all conditional file branches validated before any parent effects", async () => {
  const x = run(
    cfg([
      click("before"),
      advanced("if-text", {
        text: "ready",
        elseFile: path.join(folder(), "missing.json"),
      }),
    ]),
  );
  assert.equal((await x.done()).status, "failed");
  assert.deepEqual(x.hits, []);
});
test("pause, stale resume rejection, real resume and stop while paused", async () => {
  const x = run(cfg([advanced("pause-script"), click("after")]));
  const paused = await wait(
    () => x.r.get("t").status === "paused" && x.r.get("t"),
  );
  assert.deepEqual(x.hits, []);
  assert.throws(() => x.r.resume("t", "stale"));
  assert.throws(() =>
    x.r.start(cfg([click("overlap")]), { id: "t", available: () => true }),
  );
  x.r.resume("t", paused.id);
  assert.equal((await x.done()).status, "completed");
  assert.deepEqual(x.hits, ["after"]);
  const y = run(cfg([advanced("pause-script"), click("no")]));
  await wait(() => y.r.get("t").status === "paused");
  y.r.stop("t");
  assert.equal((await y.done()).status, "stopped");
  assert.deepEqual(y.hits, []);
});
test("stop script aborts the entire chain without a following action", async () => {
  const x = run(cfg([advanced("stop-script"), click("no")]));
  assert.equal((await x.done()).status, "stopped");
  assert.deepEqual(x.hits, []);
});
test("explicit delay can be cancelled before any next effect", async () => {
  const x = run(cfg([advanced("delay", { durationMs: 1000 }), click("no")]));
  await new Promise((r) => setTimeout(r, 20));
  x.r.stop("t");
  assert.equal((await x.done()).status, "stopped");
  assert.deepEqual(x.hits, []);
});
test("enable disabled step, disable enabled step and toggle stay within current group", async () => {
  const plan = await prepareScript(
    cfg([
      click("disabled", { enabled: false }),
      advanced("control-enable", { targets: "1", mode: "enable" }),
    ]),
    undefined,
    new AbortController().signal,
  );
  assert.equal(firstPreparedStep(plan).type, "control-enable");
  for (const mode of ["enable", "disable", "toggle"]) {
    const x = run(
      cfg([
        advanced("control-enable", { targets: "2", mode }),
        click("controlled", { enabled: mode === "disable" }),
        click("parent"),
      ]),
    );
    assert.equal((await x.done()).status, "completed");
    assert.deepEqual(
      x.hits,
      mode === "disable" ? ["parent"] : ["controlled", "parent"],
    );
  }
  const x = run(
    cfg([click("before"), advanced("control-enable", { targets: "99" })]),
  );
  assert.equal((await x.done()).status, "failed");
  assert.deepEqual(x.hits, []);
});
test("repeat and limit accumulate across cycles; reset clears current group counters", async () => {
  const x = run(
    cfg([click("limited", { repeat: 3, limit: 2 })], { cycles: 3 }),
  );
  assert.equal((await x.done()).status, "completed");
  assert.deepEqual(x.hits, ["limited", "limited"]);
  const y = run(
    cfg([click("limited", { repeat: 3, limit: 2 }), advanced("reset-limit")], {
      cycles: 2,
    }),
  );
  await y.done();
  assert.deepEqual(y.hits, ["limited", "limited", "limited", "limited"]);
});
test("captcha review blocks, requires confirmed value, resumes once and never logs it", async () => {
  let filled;
  const x = run(
    cfg([advanced("captcha"), click("after")]),
    async (_s, _t, _signal, context) => {
      filled = await context.review(
        "data:image/png;base64,AA",
        "candidate",
        "check",
      );
      return "filled";
    },
  );
  await wait(() => x.r.get("t").status === "paused");
  assert.equal(filled, undefined);
  assert.throws(() => x.r.resume("t", x.r.get("t").id, ""));
  x.r.resume("t", x.r.get("t").id, "fixture-code");
  await x.done();
  assert.equal(filled, "fixture-code");
  assert.deepEqual(x.hits, ["after"]);
  assert.ok(!JSON.stringify(x.r.get("t")).includes("fixture-code"));
});
test("uncertain captcha halts nested parents even when both error policies continue", async () => {
  const dir = folder(),
    child = file(
      dir,
      "captcha.json",
      cfg([advanced("captcha"), click("no-child")], { onError: "continue" }),
    ),
    x = run(
      cfg(
        [advanced("change-script", { filePath: child }), click("no-parent")],
        { onError: "continue" },
      ),
      async () => {
        throw new ScriptHaltError("captcha changed");
      },
    );
  assert.equal((await x.done()).status, "failed");
  assert.deepEqual(x.hits, []);
});
test("plugin preflight reads only bounded UTF8 plaintext files; missing/packed/oversize rejected", async () => {
  const dir = folder(),
    js = path.join(dir, "ok.js");
  fs.writeFileSync(js, "await api.delay(1)");
  const p = await readPluginFile(
    js,
    undefined,
    new AbortController().signal,
    1000,
  );
  assert.equal(p.code, "await api.delay(1)");
  const prepared = await prepareScript(
    cfg([advanced("run-plugin", { filePath: js })]),
    undefined,
    new AbortController().signal,
  );
  assert.equal(prepared.nodes[0].plugin.code, p.code);
  for (const name of ["missing.js", "old.zdp", "large.js"]) {
    if (name === "large.js")
      fs.writeFileSync(path.join(dir, name), "x".repeat(256 * 1024 + 1));
    await assert.rejects(
      readPluginFile(
        path.join(dir, name),
        undefined,
        new AbortController().signal,
        1000,
      ),
    );
  }
});
