import {
  createNavigateUrlStep,
  createRunLocalScriptStep,
} from "../src/shared/scripts.ts";
import { createReloadPageStep } from "../src/shared/scripts.ts";
import {
  createDefaultScriptConfig,
  createSubmitFormStep,
  createFormInput,
  parseScriptConfig,
} from "../src/shared/scripts.ts";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Store, sanitizeData } from "../src/main/store.ts";
import { createAdvancedStep } from "../src/shared/advanced-scripts.ts";
test("bound script, custom name/UA and OCR preference survive disk restore", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-bound-store-")),
    file = path.join(dir, "data.json"),
    store = new Store(file, dir),
    config = createDefaultScriptConfig();
  config.steps = [createAdvancedStep("pause-script", "pause")];
  store.data.tabs = [
    {
      id: "bound-tab",
      profile: "bound-profile",
      title: "test",
      url: "https://example.com",
      mode: "web",
      name: "named",
      userAgent: "Custom/1.0",
      scriptConfig: config,
    },
  ];
  store.data.settings.ocrEnabled = true;
  store.flush();
  const restored = new Store(file, dir);
  assert.equal(restored.data.tabs[0].name, "named");
  assert.equal(restored.data.tabs[0].userAgent, "Custom/1.0");
  assert.deepEqual(restored.data.tabs[0].scriptConfig, config);
  assert.equal(restored.data.settings.ocrEnabled, true);
});
test("data loading rejects privileged URLs and invalid profiles, interrupts unfinished downloads", () => {
  const dir = path.join(os.tmpdir(), "pipimao-downloads");
  const data = sanitizeData(
    {
      settings: { search: "unsafe", downloadPath: "relative" },
      bookmarks: [
        { id: "a", url: "https://example.com", title: "Safe" },
        { id: "b", url: "file:///C:/Windows" },
        { id: "c", url: "https://user:pass@example.com" },
      ],
      tabs: [
        {
          id: "tab-1",
          profile: "profile-1",
          url: "https://example.com",
          mode: "web",
        },
        { id: "tab-2", profile: "../outside", mode: "home" },
      ],
      downloads: [
        {
          id: "d1",
          url: "https://example.com/file",
          path: path.join(dir, "file.txt"),
          status: "progressing",
        },
        {
          id: "d2",
          url: "https://example.com/file",
          path: path.join(dir, "secret.txt"),
          private: true,
        },
      ],
    },
    dir,
  );
  assert.equal(data.settings.search, "baidu");
  assert.equal(data.settings.downloadPath, dir);
  assert.equal(data.bookmarks.length, 1);
  assert.equal(data.tabs.length, 1);
  assert.equal(data.downloads.length, 1);
  assert.equal(data.downloads[0].status, "interrupted");
});
test("settings and library survive atomic writes and a fresh Store", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-store-")),
    file = path.join(dir, "browser-data.json");
  const store = new Store(file, dir);
  assert.equal(store.data.settings.search, "baidu");
  store.data.settings.search = "bing";
  store.data.scriptConfig.steps[0].text = "下一页";
  store.data.scriptConfig.global.cycles = 3;
  store.data.bookmarks.push({
    id: "bookmark-1",
    url: "https://example.com",
    title: "Example",
    time: 123,
  });
  store.flush();
  assert.equal(store.error, null);
  assert.equal(fs.existsSync(file + ".tmp"), false);
  const restored = new Store(file, dir);
  assert.equal(restored.data.settings.search, "bing");
  assert.equal(restored.data.scriptConfig.steps[0].text, "下一页");
  assert.equal(restored.data.scriptConfig.global.cycles, 3);
  assert.equal(restored.data.bookmarks[0].title, "Example");
});
test("corrupt data is preserved before returning safe defaults", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-corrupt-")),
    file = path.join(dir, "browser-data.json");
  fs.writeFileSync(file, "{broken");
  const store = new Store(file, dir);
  assert.ok(store.error);
  assert.deepEqual(store.data.tabs, []);
  const backup = fs
    .readdirSync(dir)
    .find((f) => f.startsWith("browser-data.json.corrupt-"));
  assert.ok(backup);
  assert.equal(fs.readFileSync(path.join(dir, backup), "utf8"), "{broken");
});
test("write failures are surfaced without crashing the application", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-readonly-")),
    file = path.join(dir, "blocked");
  fs.writeFileSync(file, "occupied");
  const store = new Store(path.join(file, "browser-data.json"), dir);
  store.flush();
  assert.ok(store.error?.includes("无法保存"));
});

test("all form optional fields persist through disk and a new Store", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-form-store-")),
    file = path.join(dir, "browser-data.json");
  const store = new Store(file, dir),
    config = createDefaultScriptConfig();
  const step = createSubmitFormStep("persist-form");
  step.text = "提交测试";
  step.index = -1;
  step.caseSensitive = true;
  step.match = "contains";
  step.keepEmpty = false;
  step.appearText = "就绪;另一条件";
  step.range = { mode: "between", after: "表单开始", before: "表单结束" };
  step.inputs = [
    {
      ...createFormInput(-1),
      value: "fixture-secret",
      secret: true,
      range: { mode: "between", after: "输入开始", before: "输入结束" },
    },
  ];
  config.steps = [step];
  store.data.scriptConfig = config;
  store.flush();
  assert.equal(store.error, null);
  assert.deepEqual(
    new Store(file, dir).data.scriptConfig,
    parseScriptConfig(config),
  );
});

test("reload optional delay persists as null and zero through disk", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-reload-store-")),
    file = path.join(dir, "browser-data.json"),
    store = new Store(file, dir);
  const cfg = createDefaultScriptConfig();
  cfg.steps = [
    createReloadPageStep("inherit"),
    { ...createReloadPageStep("immediate"), delayMs: 0 },
    { ...createReloadPageStep("delayed"), delayMs: 120 },
  ];
  store.data.scriptConfig = cfg;
  store.flush();
  assert.deepEqual(new Store(file, dir).data.scriptConfig, cfg);
});

test("navigate URL relative/empty fields and explicit zero delay survive disk reload", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-nav-store-")),
    file = path.join(dir, "browser-data.json"),
    store = new Store(file, dir),
    config = createDefaultScriptConfig();
  config.steps = [
    createNavigateUrlStep("home"),
    { ...createNavigateUrlStep("next"), url: "/next?x=1", delayMs: 0 },
  ];
  store.data.scriptConfig = config;
  store.flush();
  assert.deepEqual(new Store(file, dir).data.scriptConfig, config);
});
test("local script paths and optional delay persist through a new Store", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-local-store-")),
    file = path.join(dir, "browser-data.json"),
    store = new Store(file, dir),
    config = createDefaultScriptConfig();
  config.steps = [
    { ...createRunLocalScriptStep("absolute"), filePath: "D:/脚本/child.json" },
    {
      ...createRunLocalScriptStep("relative"),
      filePath: "./子脚本/child.json",
      delayMs: 0,
    },
  ];
  store.data.scriptConfig = config;
  store.flush();
  assert.deepEqual(new Store(file, dir).data.scriptConfig, config);
});
