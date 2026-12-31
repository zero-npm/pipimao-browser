import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createDefaultScriptConfig,
  createClickTextStep,
  createRunLocalScriptStep,
  createNavigateUrlStep,
  createSubmitFormStep,
  createFormInput,
} from "../src/shared/scripts.ts";
const click = (text, id = "same-id") => ({ ...createClickTextStep(id), text });
const call = (filePath, id = "caller") => ({
  ...createRunLocalScriptStep(id),
  filePath,
});
const cfg = (steps, patch = {}) => ({
  ...createDefaultScriptConfig(),
  global: {
    intervalMs: 0,
    timeoutMs: 1000,
    cycles: 1,
    onError: "stop",
    ...patch,
  },
  steps,
});
const make = (id, title, mode = "normal", options = {}) => ({
  id: "LF-" + String(id).padStart(3, "0"),
  title,
  phase: "local-file",
  mode,
  ...options,
  expected: {
    status: "completed",
    clicks: ["case", "top"],
    ...options.expected,
  },
});
export const localFileCases = [
  make(1, "选择导出格式文件、执行子脚本后返回父列表"),
  make(2, "原始配置JSON脚本集", "raw"),
  make(3, "带BOM的UTF8脚本集", "bom"),
  make(4, "子脚本自己的循环次数", "child-cycles", {
    expected: { clicks: ["case", "case", "top"] },
  }),
  make(5, "父脚本循环重复调用一次快照", "parent-cycles", {
    expected: { clicks: ["case", "top", "case", "top"] },
  }),
  make(6, "相对子文件引用及多层返回", "nested"),
  make(7, "同文件多次引用不是循环", "repeated", {
    expected: { clicks: ["case", "case", "top"] },
  }),
  make(8, "父子步骤ID相同仍按文件作用域执行", "scoped"),
  make(9, "缺失文件预校验阻止之前父动作", "missing", {
    before: true,
    expected: { status: "failed", clicks: [] },
  }),
  make(10, "旧版扩展名明确拒绝", "legacy", {
    expected: { status: "failed", clicks: [] },
  }),
  make(11, "格式错误不输出原始内容", "malformed", {
    expected: { status: "failed", clicks: [] },
  }),
  make(12, "未知文件版本拒绝", "version", {
    expected: { status: "failed", clicks: [] },
  }),
  make(13, "不支持任意脚本代码", "javascript", {
    expected: { status: "failed", clicks: [] },
  }),
  make(14, "没有启用步骤的子脚本拒绝", "disabled-child", {
    expected: { status: "failed", clicks: [] },
  }),
  make(15, "文件体积超过1MiB拒绝", "oversize", {
    expected: { status: "failed", clicks: [] },
  }),
  make(16, "UTF16编码文件拒绝", "encoding", {
    expected: { status: "failed", clicks: [] },
  }),
  make(17, "自身循环引用拒绝", "self", {
    expected: { status: "failed", clicks: [] },
  }),
  make(18, "间接循环引用拒绝", "indirect", {
    expected: { status: "failed", clicks: [] },
  }),
  make(19, "归一化同路径循环拒绝", "normalized-cycle", {
    expected: { status: "failed", clicks: [] },
  }),
  make(20, "超过8层嵌套拒绝", "depth", {
    expected: { status: "failed", clicks: [] },
  }),
  make(21, "含循环的展开预算拒绝", "budget", {
    expected: { status: "failed", clicks: [] },
  }),
  make(22, "禁用的缺失调用不读取", "disabled-call", {
    expected: { clicks: ["top"] },
  }),
  make(23, "调用前指定等待", "delay", { minDelay: 100 }),
  make(24, "调用前等待留空继承父间隔", "inherit", {
    before: true,
    minDelay: 100,
    expected: { clicks: ["bare", "case", "top"] },
  }),
  make(25, "调用前显式0覆盖父间隔", "zero", {
    before: true,
    expected: { clicks: ["bare", "case", "top"] },
  }),
  make(26, "子脚本间隔使用自己的配置", "child-interval", {
    expected: { clicks: ["case", "literal", "top"] },
    minChildGap: 100,
  }),
  make(27, "父停止/子停止", "error-ss", {
    expected: { status: "failed", clicks: [] },
  }),
  make(28, "父继续/子停止", "error-cs", {
    expected: { status: "failed", clicks: ["top"] },
  }),
  make(29, "父停止/子继续", "error-sc", {
    expected: { status: "failed", clicks: ["case"] },
  }),
  make(30, "父继续/子继续", "error-cc", {
    expected: { status: "failed", clicks: ["case", "top"] },
  }),
  make(31, "子步骤等待中通过界面停止", "stop-child", {
    expected: { status: "stopped", clicks: [] },
  }),
  make(32, "校验文件期间可停止", "stop-prepare", {
    expected: { status: "stopped", clicks: [] },
  }),
  make(33, "单项测试保留子轮数但不执行父其余项", "single", {
    expected: { clicks: ["case", "case"] },
  }),
  make(34, "文件运行中修改不改变本次快照", "snapshot", {
    expected: { clicks: ["case", "case", "top"] },
  }),
  make(35, "从首页启动导航型子脚本", "home", {
    expected: { clicks: ["case", "top"] },
  }),
  make(36, "首页拒绝以点击开始的子脚本", "home-invalid", {
    expected: { status: "failed", clicks: [] },
  }),
  make(37, "子脚本步骤超时使用子配置", "child-timeout", {
    expected: { status: "failed", clicks: [] },
  }),
  make(38, "父超时预算不截断子步骤", "child-long-timeout"),
  make(39, "子脚本提交表单后返回父列表", "form", {
    expected: { clicks: ["top"], submits: 1 },
  }),
  make(40, "导出当前配置再作为文件执行", "export"),
  make(41, "导出取消不写文件", "export-cancel", { expected: { clicks: [] } }),
  make(42, "选择文件、取消选择和编辑取消保留旧值", "picker", {
    expected: { clicks: [] },
  }),
  make(43, "无文件的编辑项拒绝保存", "picker-empty", {
    expected: { clicks: [] },
  }),
  make(44, "选择错误格式文件保持旧选择", "picker-invalid", {
    expected: { clicks: [] },
  }),
  make(45, "取消编辑后晚到的选择结果不能重开弹窗", "picker-late", {
    expected: { clicks: [] },
  }),
  make(46, "两个标签的本地脚本独立运行", "parallel"),
  make(47, "停止一个标签不影响另一标签", "parallel-stop", {
    expected: { status: "stopped", clicks: [] },
  }),
];
export async function runLocalFileCase(ctx, c) {
  const { page, go, url, state, read, poll, delay, evaluate, out, archive } =
    ctx;
  let id = await go(url + "/matrix"),
    targetTab = (await state()).activeId;
  await read(id, "window.resetMatrix({});true");
  const folder = path.join(archive, "local-files", c.id);
  fs.mkdirSync(folder, { recursive: true });
  const write = (name, config, raw = false) => {
    const file = path.join(folder, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      JSON.stringify(
        raw
          ? config
          : { format: "pipimao-script-set", version: 1, name, config },
        null,
        2,
      ),
    );
    return file;
  };
  let child = cfg([click("Case Target")]),
    file = write("child.json", child),
    root;
  if (c.mode === "raw") file = write("raw.json", child, true);
  if (c.mode === "bom") {
    fs.writeFileSync(file, "\uFEFF" + fs.readFileSync(file, "utf8"));
  }
  if (["child-cycles", "single"].includes(c.mode)) {
    child.global.cycles = 2;
    file = write("child.json", child);
  }
  if (c.mode === "nested") {
    const leaf = write("sub/leaf.json", child);
    file = write("child.json", cfg([call("./sub/leaf.json")]));
  }
  if (c.mode === "scoped")
    file = write("child.json", cfg([click("Case Target", "caller")]));
  if (c.mode === "missing") file = path.join(folder, "missing.json");
  if (c.mode === "legacy") {
    file = path.join(folder, "legacy.zds");
    fs.writeFileSync(file, "{}");
  }
  if (c.mode === "malformed")
    fs.writeFileSync(file, '{"password":"PRIVATE_FIXTURE_DO_NOT_LOG"');
  if (c.mode === "version")
    fs.writeFileSync(
      file,
      JSON.stringify({
        format: "pipimao-script-set",
        version: 999,
        config: child,
      }),
    );
  if (c.mode === "javascript")
    file = write(
      "child.json",
      cfg([{ id: "code", type: "javascript", code: "throw 1" }]),
    );
  if (c.mode === "disabled-child")
    file = write(
      "child.json",
      cfg([{ ...click("Case Target"), enabled: false }]),
    );
  if (c.mode === "oversize")
    fs.writeFileSync(file, " ".repeat(1024 * 1024 + 1));
  if (c.mode === "encoding")
    fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0x7b]));
  if (c.mode === "self") file = write("child.json", cfg([call("child.json")]));
  if (c.mode === "indirect") {
    write("second.json", cfg([call("child.json")]));
    file = write("child.json", cfg([call("second.json")]));
  }
  if (c.mode === "normalized-cycle") {
    fs.mkdirSync(path.join(folder, "sub"));
    file = write("child.json", cfg([call("./sub/../child.json")]));
  }
  if (c.mode === "depth") {
    for (let n = 0; n < 9; n++)
      write(
        n + ".json",
        cfg(n === 8 ? [click("Case Target")] : [call(n + 1 + ".json")]),
      );
    file = path.join(folder, "0.json");
  }
  if (c.mode === "budget")
    file = write(
      "child.json",
      cfg(
        Array.from({ length: 11 }, (_, n) => click("Case Target", "s" + n)),
        { cycles: 1000 },
      ),
    );
  if (c.mode === "child-interval")
    file = write(
      "child.json",
      cfg([click("Case Target", "one"), click('引号" \\ <文字>', "two")], {
        intervalMs: 120,
      }),
    );
  if (c.mode.startsWith("error-")) {
    const childContinue = c.mode.endsWith("c");
    file = write(
      "child.json",
      cfg([click("缺失目标", "fail"), click("Case Target", "after")], {
        timeoutMs: 250,
        onError: childContinue ? "continue" : "stop",
      }),
    );
  }
  if (["stop-child", "parallel", "parallel-stop"].includes(c.mode))
    file = write(
      "child.json",
      cfg([{ ...click("Case Target"), appearText: "稍后就绪" }], {
        timeoutMs: 2000,
      }),
    );
  if (c.mode === "snapshot")
    file = write(
      "child.json",
      cfg([click("Case Target", "one"), click("Case Target", "two")], {
        intervalMs: 250,
      }),
    );
  if (c.mode === "home")
    file = write(
      "child.json",
      cfg([
        { ...createNavigateUrlStep("nav"), url: url + "/local-script-page" },
        click("Case Target"),
      ]),
    );
  if (c.mode === "child-timeout")
    file = write("child.json", cfg([click("缺失目标")], { timeoutMs: 100 }));
  if (c.mode === "child-long-timeout") {
    file = write("child.json", cfg([click("延迟按钮")], { timeoutMs: 1600 }));
    await read(
      id,
      "setTimeout(()=>{const b=document.createElement('button');b.textContent='延迟按钮';b.dataset.hit='case';document.getElementById('fixture').append(b)},600);true",
    );
  }
  if (c.mode === "form")
    file = write(
      "child.json",
      cfg([
        {
          ...createSubmitFormStep("submit"),
          text: "确认提交",
          inputs: [{ ...createFormInput(1), value: "本地表单" }],
        },
      ]),
    );
  const caller = {
    ...call(file),
    delayMs: ["delay", "zero"].includes(c.mode)
      ? c.mode === "zero"
        ? 0
        : 120
      : null,
    enabled: c.mode !== "disabled-call",
  };
  root = cfg(
    [
      ...(c.before ? [click("裸目标", "before")] : []),
      caller,
      ...(c.mode === "repeated" ? [call(file, "caller-again")] : []),
      click("执行目标", "after"),
    ],
    {
      cycles: c.mode === "parent-cycles" ? 2 : c.mode === "single" ? 3 : 1,
      intervalMs: ["inherit", "zero"].includes(c.mode) ? 120 : 0,
      timeoutMs: c.mode === "child-long-timeout" ? 300 : 1000,
      onError: c.mode.startsWith("error-c") ? "continue" : "stop",
    },
  );
  let other = null,
    actual = {},
    dialogs = false,
    slowRead = false;
  const closeDrawer = async () => {
    if (await page.getByTestId("script-editor").count())
      await page.getByRole("button", { name: "取消", exact: true }).click();
    if (await page.getByTestId("script-panel").count())
      await page.getByTestId("script-toggle").click();
  };
  const setDialogs = async (open, save, cancel = false, waitMs = 0) => {
    dialogs = true;
    await evaluate(
      ({ dialog }, a) => {
        if (!global.__localOldOpen)
          global.__localOldOpen = dialog.showOpenDialog;
        if (!global.__localOldSave)
          global.__localOldSave = dialog.showSaveDialog;
        dialog.showOpenDialog = async () => {
          if (a.waitMs) await new Promise((r) => setTimeout(r, a.waitMs));
          return { canceled: a.cancel, filePaths: a.cancel ? [] : [a.open] };
        };
        dialog.showSaveDialog = async () => ({
          canceled: a.cancel,
          filePath: a.save,
        });
        return true;
      },
      { open, save, cancel, waitMs },
    );
  };
  try {
    if (c.mode === "export" || c.mode === "export-cancel") {
      const exported = path.join(folder, "exported.json"),
        source = cfg([click("Case Target")]);
      await page.evaluate((value) => window.pipimao.saveScript(value), source);
      await setDialogs(file, exported, c.mode === "export-cancel");
      await page.getByTestId("script-toggle").click();
      await page.getByTestId("script-export").click();
      if (c.mode === "export-cancel") {
        await delay(100);
        assert.equal(fs.existsSync(exported), false);
        assert.deepEqual((await state()).script.config, source);
        return {
          status: "completed",
          exportCanceled: true,
          events: await read(id, "events"),
        };
      }
      await page.getByText("已保存：" + path.basename(exported), {exact:true}).waitFor();
      const payload = JSON.parse(fs.readFileSync(exported, "utf8"));
      assert.equal(payload.format, "pipimao-script-set");
      assert.deepEqual(payload.config, source);
      assert.deepEqual(await read(id, "events"), []);
      await closeDrawer();
      root = cfg([call(exported), click("执行目标", "after")]);
    }
    if (c.mode.startsWith("picker")) {
      await page.evaluate((value) => window.pipimao.saveScript(value), cfg([]));
      await setDialogs(file, null);
      await page.getByTestId("script-toggle").click();
      await page
        .getByTestId("script-add-type")
        .selectOption("run-local-script");
      await page.getByTestId("script-add").click();
      assert.equal(
        await page
          .getByRole("heading", { name: "添加执行本地脚本集", exact: true })
          .count(),
        1,
      );
      if (c.mode === "picker-empty") {
        await page.getByTestId("script-editor-save").click();
        assert.ok(
          (
            await page
              .getByTestId("script-editor")
              .getByRole("alert")
              .innerText()
          ).includes("请选择"),
        );
        return { status: "completed", emptyBlocked: true };
      }
      if (c.mode === "picker-late") {
        await setDialogs(file, null, false, 200);
        await page.getByTestId("local-script-choose").click();
        await page.getByRole("button", { name: "取消", exact: true }).click();
        await delay(400);
        assert.equal(await page.getByTestId("script-editor").count(), 0);
        assert.equal((await state()).script.config.steps.length, 0);
        return { status: "completed", lateResultIgnored: true };
      }
      await page.getByTestId("local-script-choose").click();
      await poll(
        () => page.getByLabel("本地脚本文件 1", { exact: true }).inputValue(),
        file,
      );
      if (c.mode === "picker-invalid") {
        const invalid = path.join(folder, "bad.json");
        fs.writeFileSync(invalid, "bad");
        await setDialogs(invalid, null);
        await page.getByTestId("local-script-choose").click();
        await page.getByTestId("script-editor").getByRole("alert").waitFor();
        assert.equal(
          await page.getByLabel("本地脚本文件 1", { exact: true }).inputValue(),
          file,
        );
        return { status: "completed", invalidSelectionPreserved: true };
      }
      await setDialogs(file, null, true);
      await page.getByTestId("local-script-choose").click();
      await delay(80);
      assert.equal(
        await page.getByLabel("本地脚本文件 1", { exact: true }).inputValue(),
        file,
      );
      await page.getByLabel("调用前等待 1", { exact: true }).fill("120");
      await page.getByTestId("script-editor-save").click();
      await page.getByTestId("script-editor").waitFor({ state: "hidden" });
      assert.equal((await state()).script.config.steps[0].filePath, file);
      assert.equal((await state()).script.config.steps[0].delayMs, 120);
      await page
        .getByRole("button", { name: "编辑脚本项 1", exact: true })
        .click();
      await page.screenshot({
        path: path.join(out, "12-local-script-editor.png"),
      });
      await page.getByLabel("调用前等待 1", { exact: true }).fill("240");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal((await state()).script.config.steps[0].delayMs, 120);
      return { status: "completed", fileChosen: true, cancelPreserved: true };
    }
    if (["home", "home-invalid"].includes(c.mode))
      await page.evaluate(() => window.pipimao.action("home"));
    if (c.mode === "stop-prepare") {
      slowRead = true;
      await evaluate(() => {
        const fs = process.mainModule.require("node:fs").promises;
        global.__localRealpath = fs.realpath;
        fs.realpath = async (...args) => {
          await new Promise((r) => setTimeout(r, 250));
          return global.__localRealpath(...args);
        };
        return true;
      });
    }
    const started = Date.now(),
      run = await page.evaluate(
        ({ config, stepId }) => window.pipimao.startScript(config, stepId),
        { config: root, stepId: c.mode === "single" ? "caller" : undefined },
      );
    let subStep;
    if (c.mode === "stop-child") {
      await poll(async () => !!(await state()).script.run?.subStep);
      subStep = (await state()).script.run.subStep;
      assert.equal((await state()).script.run.stepId, "caller");
      await page.getByTestId("script-toggle").click();
      assert.equal(await page.getByTestId("script-export").count(), 0);
      await page.getByTestId("script-stop").click();
    }
    if (c.mode === "stop-prepare") {
      await delay(50);
      await page.evaluate((tab) => window.pipimao.stopScript(tab), targetTab);
      await delay(300);
    }
    if (c.mode === "snapshot") {
      await poll(
        async () =>
          (await read(id, "events")).filter((e) => e.kind === "click").length,
        1,
      );
      fs.copyFileSync(file, path.join(folder, "initial-snapshot.json"));
      write("child.json", cfg([click('引号" \\ <文字>')]));
    }
    if (c.mode === "parallel" || c.mode === "parallel-stop") {
      await poll(async () => !!(await state()).script.run?.subStep);
      await page.evaluate(() => window.pipimao.action("new-tab"));
      other = (await state()).activeId;
      const second = await go(url + "/matrix");
      await read(second, "resetMatrix({});true");
      await page.evaluate((value) => window.pipimao.startScript(value), root);
      await poll(async () => !!(await state()).script.run?.subStep);
      if (c.mode === "parallel-stop")
        await page.evaluate((tab) => window.pipimao.stopScript(tab), targetTab);
      for (const wc of [id, second])
        await read(
          wc,
          "(()=>{const p=document.createElement('p');p.textContent='稍后就绪';document.getElementById('fixture').append(p);return true;})()",
        );
      await poll(async () => (await state()).script.run?.status, "completed");
      const eventsB = await read(second, "events");
      assert.deepEqual(
        eventsB.filter((e) => e.kind === "click").map((e) => e.id),
        ["case", "top"],
      );
      actual.secondTab = { status: "completed", events: eventsB };
      await page.evaluate(
        (tab) => window.pipimao.tab("activate", tab),
        targetTab,
      );
    }
    await poll(async () => {
      const r = (await state()).script.run;
      return r?.id === run.id && r.status !== "running";
    });
    const result = (await state()).script.run;
    const events = await read(id, "events");
    actual = {
      ...actual,
      status: result.status,
      failures: result.failures,
      completedSteps: result.completedSteps,
      totalSteps: result.totalSteps,
      events,
      subStep,
      message: result.message,
    };
    assert.equal(result.status, c.expected.status);
    assert.deepEqual(
      events.filter((e) => e.kind === "click").map((e) => e.id),
      c.expected.clicks,
    );
    if (c.expected.submits)
      assert.equal(
        events.filter((e) => e.kind === "submit").length,
        c.expected.submits,
      );
    if (c.mode.startsWith("error-")) assert.equal(result.failures, 1);
    if (c.mode === "malformed")
      assert.ok(!JSON.stringify(result).includes("PRIVATE_FIXTURE_DO_NOT_LOG"));
    if (c.minDelay) {
      const eventsOnly = events.filter((e) => e.kind === "click");
      assert.ok(
        c.before
          ? eventsOnly[1].time - eventsOnly[0].time >= c.minDelay
          : Date.now() - started >= c.minDelay,
      );
    }
    if (c.minChildGap)
      assert.ok(events[1].time - events[0].time >= c.minChildGap);
    if (c.mode === "snapshot") {
      await read(id, "resetMatrix({});true");
      await page.evaluate((value) => window.pipimao.startScript(value), root);
      await poll(async () => (await state()).script.run?.status, "completed");
      actual.nextRun = await read(id, "events");
      assert.deepEqual(
        actual.nextRun.map((e) => e.id),
        ["literal", "top"],
      );
    }
    return actual;
  } catch (error) {
    error.message += `; actual=${JSON.stringify(actual)}`;
    throw error;
  } finally {
    await closeDrawer().catch(() => {});
    if (dialogs)
      await evaluate(({ dialog }) => {
        dialog.showOpenDialog = global.__localOldOpen;
        dialog.showSaveDialog = global.__localOldSave;
        delete global.__localOldOpen;
        delete global.__localOldSave;
        return true;
      });
    if (slowRead)
      await evaluate(() => {
        const fs = process.mainModule.require("node:fs").promises;
        fs.realpath = global.__localRealpath;
        delete global.__localRealpath;
        return true;
      });
    if (other)
      await page.evaluate((tab) => window.pipimao.tab("close", tab), other);
  }
}
