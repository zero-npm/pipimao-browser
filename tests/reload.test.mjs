import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { reloadPage } from "../src/main/reload-page.ts";
import {
  createReloadPageStep,
  createDefaultScriptConfig,
  createClickTextStep,
  parseScriptConfig,
} from "../src/shared/scripts.ts";
import { ScriptRunner } from "../src/main/script-runner.ts";
class Contents extends EventEmitter {
  url = "https://fixture.invalid/";
  loading = false;
  dead = false;
  reloads = 0;
  stops = 0;
  hook = () => {
    this.emit("did-start-navigation", {
      isMainFrame: true,
      isSameDocument: false,
    });
    this.emit("did-finish-load");
  };
  getURL() {
    return this.url;
  }
  isDestroyed() {
    return this.dead;
  }
  isLoadingMainFrame() {
    return this.loading;
  }
  reload() {
    this.reloads++;
    queueMicrotask(() => this.hook());
  }
  stop() {
    this.stops++;
  }
}
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (c) => assert.deepEqual(c.eventNames(), []);
test("reload schema accepts empty/0/max delay and rejects invalid values without changing old steps", () => {
  const cfg = createDefaultScriptConfig(),
    old = structuredClone(cfg.steps[0]);
  for (const value of [null, undefined, 0, 60000]) {
    cfg.steps = [{ ...createReloadPageStep("r"), delayMs: value }];
    assert.equal(parseScriptConfig(cfg).steps[0].delayMs, value ?? null);
  }
  for (const value of [-1, 60001, 1.2, "0", false]) {
    cfg.steps = [{ ...createReloadPageStep("r"), delayMs: value }];
    assert.throws(() => parseScriptConfig(cfg), /刷新前等待/);
  }
  cfg.steps = [old, createReloadPageStep("r")];
  assert.deepEqual(parseScriptConfig(cfg).steps[0], old);
});
test("reload completes only after its own main navigation starts; subframe errors are ignored", async () => {
  const c = new Contents();
  let resolved = false;
  c.hook = () => {
    c.emit("did-finish-load");
    c.emit("did-fail-load", {}, -2, "child", "", false);
    setTimeout(() => {
      assert.equal(resolved, false);
      c.emit("did-start-navigation", {}, c.url, false, true);
      c.emit("did-finish-load");
    }, 10);
  };
  await reloadPage(c, 200, new AbortController().signal).then(
    () => (resolved = true),
  );
  assert.equal(c.reloads, 1);
  clean(c);
});
test("reload waits for an existing load without accepting its finish as the refresh result", async () => {
  const c = new Contents();
  c.loading = true;
  const p = reloadPage(c, 200, new AbortController().signal);
  c.emit("did-finish-load");
  assert.equal(c.reloads, 0);
  c.loading = false;
  c.emit("did-stop-loading");
  await p;
  assert.equal(c.reloads, 1);
  clean(c);
});
for (const mode of ["requested", "waiting"])
  test(`reload timeout ${mode} removes handlers and only stops its own load`, async () => {
    const c = new Contents();
    c.loading = mode === "waiting";
    c.hook = () => {};
    await assert.rejects(
      reloadPage(c, 20, new AbortController().signal),
      /超时/,
    );
    assert.equal(c.reloads, mode === "waiting" ? 0 : 1);
    assert.equal(c.stops, mode === "waiting" ? 0 : 1);
    clean(c);
  });
for (const mode of ["before", "during"])
  test(`reload abort ${mode} dispatch has no continuation or leaked handlers`, async () => {
    const c = new Contents(),
      controller = new AbortController();
    c.hook = () => {};
    if (mode === "before") controller.abort();
    const p = reloadPage(c, 200, controller.signal);
    controller.abort();
    await assert.rejects(p, /停止/);
    assert.equal(c.reloads, mode === "before" ? 0 : 1);
    assert.equal(c.stops, mode === "before" ? 0 : 1);
    clean(c);
  });
for (const event of ["destroyed", "render-process-gone"])
  test(`reload handles ${event}`, async () => {
    const c = new Contents();
    c.hook = () => {};
    const p = reloadPage(c, 200, new AbortController().signal);
    c.emit(event);
    await assert.rejects(p);
    assert.equal(c.reloads, 1);
    clean(c);
  });
for (const event of ["did-fail-load", "did-fail-provisional-load"])
  test(`reload handles ${event} and does not retry`, async () => {
    const c = new Contents();
    c.hook = () => c.emit(event, {}, -3, "aborted", c.url, true);
    await assert.rejects(
      reloadPage(c, 200, new AbortController().signal),
      /刷新加载失败/,
    );
    assert.equal(c.reloads, 1);
    clean(c);
  });
test("reload rejects HTTP errors and non-web URLs", async () => {
  const c = new Contents();
  c.hook = () => {
    c.emit("did-start-navigation", { isMainFrame: true });
    c.emit("did-navigate", {}, c.url, 503);
  };
  await assert.rejects(reloadPage(c, 200, new AbortController().signal), /503/);
  clean(c);
  for (const url of ["file:///test.html", "about:blank", ""]) {
    const c = new Contents();
    c.url = url;
    await assert.rejects(
      reloadPage(c, 200, new AbortController().signal),
      /HTTP/,
    );
    assert.equal(c.reloads, 0);
    clean(c);
  }
});
test("reload respects blocked and approved beforeunload decisions", async () => {
  for (const allowed of [false, true]) {
    const c = new Contents();
    c.hook = () => {
      c.emit("will-prevent-unload", { defaultPrevented: allowed });
      if (allowed) {
        c.emit("did-start-navigation", { isMainFrame: true });
        c.emit("did-finish-load");
      }
    };
    const p = reloadPage(c, 200, new AbortController().signal);
    if (allowed) await p;
    else await assert.rejects(p, /阻止刷新/);
    clean(c);
  }
});
async function done(runner, id) {
  for (let i = 0; i < 200; i++) {
    if (runner.get(id)?.status !== "running") return runner.get(id);
    await delay(5);
  }
  throw Error("timeout");
}
test("reload explicit 0 overrides the preceding global interval; empty delay inherits it", async () => {
  for (const value of [0, null]) {
    const config = createDefaultScriptConfig();
    config.steps[0].text = "先点击";
    config.steps.push({ ...createReloadPageStep("reload"), delayMs: value });
    config.global.intervalMs = 25;
    const runner = new ScriptRunner(() => {}),
      order = [];
    runner.start(config, {
      id: "r",
      available: () => true,
      clickText: async () => {
        order.push("click");
        return "clicked";
      },
      reloadPage: async () => {
        order.push("reload");
        return "loaded";
      },
    });
    const result = await done(runner, "r");
    assert.equal(result.status, "completed");
    assert.deepEqual(order, ["click", "reload"]);
    assert.equal(
      result.logs.some((l) => l.message.includes("等待 25 毫秒")),
      value === null,
    );
  }
});
test("reload delay applies before the first dispatch and every cycle; single test runs once", async () => {
  for (const single of [false, true]) {
    const config = createDefaultScriptConfig();
    config.steps = [{ ...createReloadPageStep("reload"), delayMs: 25 }];
    config.global.cycles = 2;
    config.global.intervalMs = 0;
    const runner = new ScriptRunner(() => {}),
      times = [],
      begin = Date.now();
    runner.start(
      config,
      {
        id: "r",
        available: () => true,
        reloadPage: async () => {
          times.push(Date.now());
          return "loaded";
        },
      },
      single ? "reload" : undefined,
    );
    assert.equal((await done(runner, "r")).status, "completed");
    assert.equal(times.length, single ? 1 : 2);
    assert.ok(times[0] - begin >= 20);
    if (!single) assert.ok(times[1] - times[0] >= 20);
  }
});
test("stop during reload initial delay never dispatches refresh", async () => {
  const config = createDefaultScriptConfig();
  config.steps = [{ ...createReloadPageStep("r"), delayMs: 300 }];
  const runner = new ScriptRunner(() => {});
  let calls = 0;
  runner.start(config, {
    id: "r",
    available: () => true,
    reloadPage: async () => {
      calls++;
      return "loaded";
    },
  });
  await delay(10);
  runner.stop("r");
  await delay(30);
  assert.equal(calls, 0);
  assert.equal(runner.get("r").status, "stopped");
});
