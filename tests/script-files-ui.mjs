import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createDefaultScriptConfig,
  createClickTextStep,
} from "../src/shared/scripts.ts";
import { createAdvancedStep } from "../src/shared/advanced-scripts.ts";
export async function exerciseScriptFiles({
  page,
  go,
  url,
  state,
  read,
  poll,
  delay,
  evaluate,
  checks,
  out,
}) {
  const original = (await state()).activeId,
    originalConfig = structuredClone((await state()).script.config);
  const folder = fs.mkdtempSync(path.join(out, "files-controls-")),
    source = path.resolve(folder, "source.json"),
    saved = path.resolve(folder, "saved.json"),
    empty = path.resolve(folder, "empty.json"),
    broken = path.resolve(folder, "broken.json");
  const delayStep = createAdvancedStep("delay", "file-delay");
  delayStep.params.durationMs = 700;
  const config = {
    ...createDefaultScriptConfig(),
    global: { intervalMs: 0, timeoutMs: 600, cycles: 1, onError: "continue" },
    steps: [
      delayStep,
      { ...createClickTextStep("file-click"), text: "点击目标" },
      {
        ...createClickTextStep("file-extra"),
        text: "下一页",
        match: "contains",
      },
    ],
  };
  fs.writeFileSync(
    source,
    JSON.stringify({ format: "pipimao-script-set", version: 1, config }),
  );
  fs.writeFileSync(broken, "{broken");
  await page.evaluate(() => window.pipimao.action("new-tab"));
  const tab = (await state()).activeId,
    id = await go(url + "/script");
  const open = async () => {
    if (!(await page.getByTestId("script-panel").count()))
      await page.getByTestId("script-toggle").click();
    await page.getByTestId("script-panel").waitFor();
  };
  const dialogs = async (input, output, cancel = false) =>
    evaluate(
      ({ dialog }, value) => {
        global.__filesOpen ??= dialog.showOpenDialog;
        global.__filesSave ??= dialog.showSaveDialog;
        dialog.showOpenDialog = async () => ({
          canceled: value.cancel,
          filePaths: value.cancel ? [] : [value.input],
        });
        dialog.showSaveDialog = async () => ({
          canceled: value.cancel,
          filePath: value.output,
        });
        return true;
      },
      { input, output, cancel },
    );
  const idle = async () => {
    await poll(() => page.getByTestId("script-import").isEnabled());
    assert.equal(await page.getByTestId("script-run").count(), 1);
    assert.equal(await page.getByTestId("script-pause").count(), 0);
    assert.equal(await page.getByTestId("script-stop").count(), 0);
  };
  const pause = async () => {
    await page.getByTestId("script-pause").click();
    await poll(async () => (await state()).script.run?.status, "paused");
    await page.getByTestId("script-resume").waitFor({state:"visible"});
    assert.equal(await page.getByTestId("script-resume").count(), 1);
    assert.equal(await page.getByTestId("script-pause").count(), 0);
    assert.equal(await page.getByTestId("script-import").count(), 0);
    assert.equal(await page.getByTestId("script-export").count(), 0);
    assert.equal(await page.getByTestId("script-clear").count(), 0);
  };
  const results = {};
  try {
    await open();
    await idle();
    await dialogs(source, saved);
    await page.getByTestId("script-import").click();
    await poll(
      async () => (await state()).script.config.steps[0].id,
      "file-delay",
    );
    await idle();
    assert.equal(await read(id, "hits.one"), 0, "读取文件不能自动执行");
    assert.equal(await page.locator(".automation-step").count(), 3);
    const loaded = structuredClone((await state()).script.config);
    await dialogs(source, saved, true);
    await page.getByTestId("script-import").click();
    await idle();
    assert.deepEqual((await state()).script.config, loaded);
    await dialogs(broken, saved);
    await page.getByTestId("script-import").click();
    await idle();
    assert.deepEqual((await state()).script.config, loaded);
    assert.match(
      (await page.getByRole("alert").allTextContents()).join(" "),
      /JSON/,
    );
    await page.evaluate(() => window.pipimao.action("dismiss-notice"));
    await page.getByLabel("删除脚本项 3", { exact: true }).click();
    await poll(async () => (await state()).script.config.steps.length, 2);
    assert.equal(
      JSON.parse(fs.readFileSync(source, "utf8")).config.steps.length,
      3,
      "删除项不删除源文件内容",
    );
    await dialogs(source, saved);
    await page.getByTestId("script-export").click();
    await poll(() => fs.existsSync(saved));
    await idle();
    const savedConfig = JSON.parse(fs.readFileSync(saved, "utf8")).config;
    assert.equal(savedConfig.steps.length, 2);
    results.loadedAndSaved = savedConfig;
    await page.getByTestId("script-clear").click();
    await page.getByRole("button", { name: "取消清空", exact: true }).click();
    assert.equal((await state()).script.config.steps.length, 2);
    await page.getByTestId("script-clear").click();
    await page.getByTestId("script-clear-confirm").click();
    await poll(async () => (await state()).script.config.steps.length, 0);
    await idle();
    assert.equal(await page.getByTestId("script-run").isDisabled(), true);
    assert.equal(fs.existsSync(source), true);
    await dialogs(saved, empty);
    await page.getByTestId("script-export").click();
    await poll(() => fs.existsSync(empty));
    await idle();
    assert.equal(
      JSON.parse(fs.readFileSync(empty, "utf8")).config.steps.length,
      0,
    );
    await page.evaluate((id) => window.pipimao.tab("activate", id), original);
    assert.deepEqual(
      (await state()).script.config,
      originalConfig,
      "导入和清空仅影响目标窗口",
    );
    await page.evaluate((id) => window.pipimao.tab("activate", id), tab);
    await page.getByTestId("script-panel").waitFor({state:"hidden"});
    await open();
    await dialogs(saved, empty);
    await page.getByTestId("script-import").click();
    await poll(async () => (await state()).script.config.steps.length, 2);
    await idle();
    checks.push(
      "local script read/save, cancel/invalid-file isolation, row deletion, clear confirmation, empty draft and tab isolation",
    );
    await page.getByTestId("script-run").click();
    await poll(async () => (await state()).script.run?.status, "running");
    await page.getByTestId("script-panel").waitFor({ state: "visible" });
    await page.getByTestId("script-pause").waitFor({state:"visible"});
    assert.equal(await page.getByTestId("script-pause").count(), 1);
    assert.equal(await page.getByTestId("script-stop").count(), 1);
    assert.equal(await page.getByTestId("script-run").count(), 0);
    await pause();
    const runId = (await state()).script.run.id;
    await assert.rejects(() =>
      page.evaluate(() => window.pipimao.importScript()),
    );
    await assert.rejects(() =>
      page.evaluate(() => window.pipimao.clearScript()),
    );
    await delay(850);
    assert.equal(await read(id, "hits.one"), 0);
    await page.screenshot({ path: path.join(out, "17-script-paused.png") });
    await page.getByTestId("script-resume").click();
    await poll(async () => {
      const r = (await state()).script.run;
      return r?.id === runId && !["running", "paused"].includes(r.status);
    });
    assert.equal((await state()).script.run.status, "completed");
    assert.equal(await read(id, "hits.one"), 1);
    await idle();
    results.completed = (await state()).script.run;
    await page.getByTestId("script-run").click();
    await poll(async () => (await state()).script.run?.status, "running");
    await pause();
    await page.getByTestId("script-stop").click();
    await poll(async () => (await state()).script.run?.status, "stopped");
    await idle();
    await delay(750);
    assert.equal(await read(id, "hits.one"), 1);
    await page.screenshot({
      path: path.join(out, "18-script-file-toolbar.png"),
    });
    results.stopped = (await state()).script.run;
    checks.push(
      "icon controls follow running/pause/resume/stop states and paused delays do not dispatch actions",
    );
    fs.writeFileSync(
      path.join(out, "script-files-result.json"),
      JSON.stringify({ passed: true, results }, null, 2),
    );
  } finally {
    await page
      .evaluate((id) => window.pipimao.stopScript(id), tab)
      .catch(() => {});
    await evaluate(({ dialog }) => {
      if (global.__filesOpen) dialog.showOpenDialog = global.__filesOpen;
      if (global.__filesSave) dialog.showSaveDialog = global.__filesSave;
      delete global.__filesOpen;
      delete global.__filesSave;
      return true;
    });
    await page.evaluate((id) => window.pipimao.tab("close", id), tab);
    await page.evaluate((id) => window.pipimao.tab("activate", id), original);
  }
}
