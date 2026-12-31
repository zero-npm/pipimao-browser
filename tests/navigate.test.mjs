import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  normalizeScriptUrl,
  searchHomepages,
} from "../src/shared/navigation.ts";
import { navigateUrl } from "../src/main/navigate-url.ts";
import {
  createNavigateUrlStep,
  createDefaultScriptConfig,
  parseScriptConfig,
  createClickTextStep,
} from "../src/shared/scripts.ts";
import { ScriptRunner } from "../src/main/script-runner.ts";
const base = "https://example.com/dir/page?q=old";
for (const [input, expected] of [
  ["https://other.example/a", "https://other.example/a"],
  ["example.com/path", "https://example.com/path"],
  ["localhost:8080/a", "http://localhost:8080/a"],
  ["127.0.0.1:8080/a", "http://127.0.0.1:8080/a"],
  ["/next", "https://example.com/next"],
  ["./next", "https://example.com/dir/next"],
  ["../next", "https://example.com/next"],
  ["?x=1", "https://example.com/dir/page?x=1"],
  ["#part", "https://example.com/dir/page?q=old#part"],
  ["//other.example/x", "https://other.example/x"],
])
  test("script URL resolves " + input, () =>
    assert.equal(normalizeScriptUrl(input, base), expected),
  );
test("empty script URL follows selected search homepage", () => {
  for (const search of ["baidu", "bing", "google"])
    for (const value of ["", " \t "])
      assert.equal(
        normalizeScriptUrl(value, "", search),
        searchHomepages[search],
      );
});
test("script URL rejects unsafe schemes, embedded credentials, keywords, controls and missing relative base", () => {
  for (const value of [
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///c:/file",
    "about:blank",
    "ftp://example.com",
    "https://u:p@example.com/",
    "//u:p@example.com",
    "搜索内容",
    "https://exa\nmple.com",
    "http:/bad",
    "x".repeat(8193),
  ])
    assert.throws(() => normalizeScriptUrl(value, base));
  assert.throws(() => normalizeScriptUrl("/next", ""), /相对网址/);
});
test("navigate schema preserves optional blank URL/delay and normalizes without resolving relative URLs", () => {
  const cfg = createDefaultScriptConfig();
  cfg.steps = [{ ...createNavigateUrlStep("n"), url: " /next ", delayMs: 0 }];
  assert.deepEqual(parseScriptConfig(cfg).steps[0], {
    id: "n",
    type: "navigate-url",
    enabled: true,
    url: "/next",
    delayMs: 0,
  });
  for (const patch of [
    { url: 1 },
    { url: "javascript:alert(1)" },
    { delayMs: -1 },
    { delayMs: 60001 },
    { delayMs: "0" },
    { delayMs: 1.2 },
    { enabled: "yes" },
  ])
    assert.throws(() =>
      parseScriptConfig({ ...cfg, steps: [{ ...cfg.steps[0], ...patch }] }),
    );
});
class Contents extends EventEmitter {
  url = base;
  dead = false;
  calls = [];
  stops = 0;
  hook = async () => {};
  getURL() {
    return this.url;
  }
  isDestroyed() {
    return this.dead;
  }
  loadURL(url) {
    this.calls.push(url);
    return this.hook(url);
  }
  stop() {
    this.stops++;
  }
}
const clean = (c) => assert.deepEqual(c.eventNames(), []);
test("navigate waits for its own load promise, ignoring old-page aborted events", async () => {
  const c = new Contents();
  let finish;
  c.hook = () => new Promise((r) => (finish = r));
  let completed = false;
  const p = navigateUrl(
    c,
    { ...createNavigateUrlStep("n"), url: "/target" },
    300,
    new AbortController().signal,
  ).then(() => (completed = true));
  c.emit("did-fail-load", {}, -3, "old abort", base, true);
  c.emit("did-finish-load");
  await Promise.resolve();
  assert.equal(completed, false);
  finish();
  await p;
  assert.equal(c.calls.length, 1);
  clean(c);
});
test("same-document navigation can complete without a new main-frame load event", async () => {
  const c = new Contents();
  await navigateUrl(
    c,
    { ...createNavigateUrlStep("n"), url: "#part" },
    300,
    new AbortController().signal,
  );
  assert.equal(c.calls[0], base + "#part");
  clean(c);
});
for (const when of ["before", "during", "timeout"])
  test(
    "navigate " + when + " cancellation has no retry or leaked handlers",
    async () => {
      const c = new Contents(),
        controller = new AbortController();
      c.hook = () => new Promise(() => {});
      if (when === "before") controller.abort();
      const p = navigateUrl(
        c,
        { ...createNavigateUrlStep("n"), url: "/next" },
        20,
        controller.signal,
      );
      if (when === "during") controller.abort();
      await assert.rejects(p);
      assert.equal(c.calls.length, when === "before" ? 0 : 1);
      assert.equal(c.stops, when === "before" ? 0 : 1);
      clean(c);
    },
  );
for (const mode of ["load-fail", "http500", "destroyed", "crash", "blocked"])
  test("navigate handles " + mode, async () => {
    const c = new Contents();
    c.hook = () =>
      new Promise((resolve, reject) =>
        queueMicrotask(() => {
          if (mode === "load-fail") {
            reject(Error("private url must not be logged"));
            return;
          }
          if (mode === "http500") {
            c.emit("did-start-navigation", { isMainFrame: true });
            c.emit("did-navigate", {}, "", 500);
          }
          if (mode === "destroyed") c.emit("destroyed");
          if (mode === "crash") c.emit("render-process-gone");
          if (mode === "blocked")
            c.emit("will-prevent-unload", { defaultPrevented: false });
          resolve();
        }),
      );
    await assert.rejects(
      navigateUrl(
        c,
        { ...createNavigateUrlStep("n"), url: "/next" },
        100,
        new AbortController().signal,
      ),
      (error) => !error.message.includes("private url"),
    );
    assert.equal(c.calls.length, 1);
    clean(c);
  });
test("navigate explicit delay overrides preceding interval and cancellation prevents dispatch", async () => {
  const cfg = createDefaultScriptConfig();
  cfg.steps = [
    { ...createClickTextStep("first"), text: "click" },
    { ...createNavigateUrlStep("n"), url: "/next", delayMs: 0 },
  ];
  cfg.global.intervalMs = 300;
  const runner = new ScriptRunner(() => {}),
    calls = [];
  runner.start(cfg, {
    id: "t",
    available: () => true,
    clickText: async () => {
      calls.push("click");
      return "ok";
    },
    navigateUrl: async () => {
      calls.push("nav");
      return "ok";
    },
  });
  for (let i = 0; i < 40 && runner.get("t").status === "running"; i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.equal(runner.get("t").status, "completed");
  assert.deepEqual(calls, ["click", "nav"]);
  assert.ok(
    !runner.get("t").logs.some((l) => l.message.includes("等待 300 毫秒")),
  );
  cfg.steps = [{ ...createNavigateUrlStep("n"), delayMs: 200 }];
  let n = 0;
  runner.start(cfg, {
    id: "u",
    available: () => true,
    navigateUrl: async () => {
      n++;
      return "ok";
    },
  });
  await new Promise((r) => setTimeout(r, 10));
  runner.stop("u");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(n, 0);
  assert.equal(runner.get("u").status, "stopped");
});
