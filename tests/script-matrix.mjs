import {checkMatrixSchema,checkMatrixRejectedStart,checkMatrixRuntime} from "./matrix-assertions.mjs";
import { runLocalFileCase } from "./local-file-ui.mjs";
import { runAdvancedCase, advancedFixtureHtml } from "./advanced-ui.mjs";
import { runRandomInputCase } from "./random-input-ui.mjs";
import { runFormControlCase } from "./form-controls-ui.mjs";
import { runNavigateCase } from "./navigate-ui.mjs";
import { runReloadCase } from "./reload-ui.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import {checkMatrixEditor} from "./matrix-editor.mjs";
import { scriptCases } from "./script-cases.mjs";
const cell = (v) =>
  String(v ?? "")
    .replaceAll("|", "／")
    .replaceAll("\n", " ");
function summarize(c) {
  const e = c.expected;
  return c.phase === "schema"
    ? c.accept
      ? "接受并归一化"
      : "拒绝且原配置不变"
    : c.phase === "ui"
      ? c.invalid
        ? "拒绝保存并保留原值"
        : c.cancel
          ? "取消并保留原值"
          : "保存、重开一致"
      : `${e.status}；点击 ${JSON.stringify(e.clicks ?? [])}；提交 ${JSON.stringify(e.submits ?? [])}`;
}
export async function exerciseScriptMatrix({
  page,
  go,
  url,
  state,
  read,
  poll,
  delay,
  checks,
  evaluate,
  out: previewOut,
}) {
  assert.equal(
    new Set(scriptCases.map((c) => c.id)).size,
    scriptCases.length,
    "用例编号必须唯一",
  );
  const casesToRun = process.env.PIPIMAO_MATRIX_FILTER
    ? scriptCases.filter((c) =>
        new RegExp(process.env.PIPIMAO_MATRIX_FILTER).test(c.id),
      )
    : scriptCases;
  assert.ok(casesToRun.length, "没有匹配的测试用例");
  const previous = structuredClone((await state()).script.config);
  const out = path.resolve("docs/测试用例");
  fs.mkdirSync(out, { recursive: true });
  const startedAt = new Date().toISOString(),
    runId = startedAt.replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 6);
  const archive = path.join(out, "runs", runId);
  fs.mkdirSync(archive, { recursive: true });
  const records = [];
  fs.writeFileSync(
    path.join(archive, "cases.json"),
    JSON.stringify(casesToRun, null, 2),
  );
  fs.copyFileSync(
    path.resolve("tests/form-controls-ui.mjs"),
    path.join(archive, "form-controls-fixture.mjs"),
  );
  const { matrixFixtureHtml } = await import("./script-cases.mjs");
  fs.writeFileSync(path.join(archive, "fixture.html"), matrixFixtureHtml);
  fs.writeFileSync(
    path.join(archive, "advanced-fixture.html"),
    advancedFixtureHtml,
  );
  fs.copyFileSync(
    path.resolve("tests/random-input-ui.mjs"),
    path.join(archive, "random-input-fixture.mjs"),
  );
  fs.copyFileSync(
    path.resolve("tests/advanced-ui.mjs"),
    path.join(archive, "advanced-fixture.mjs"),
  );
  fs.copyFileSync(
    path.resolve("tests/reload-ui.mjs"),
    path.join(archive, "reload-fixture.mjs"),
  );

  fs.copyFileSync(
    path.resolve("tests/navigate-ui.mjs"),
    path.join(archive, "navigate-fixture.mjs"),
  );
  fs.copyFileSync(
    path.resolve("tests/local-file-ui.mjs"),
    path.join(archive, "local-file-fixture.mjs"),
  );
  const id = await go(url + "/matrix");
  const closeDrawer = async () => {
    if (await page.getByTestId("script-editor").count())
      await page.getByRole("button", { name: "取消", exact: true }).click();
    if (await page.getByTestId("script-panel").count())
      await page.getByTestId("script-toggle").click();
  };
  const snapshot = () => read(id, "window.matrixSnapshot()");
  try {
    for (const c of casesToRun) {
      const begin = Date.now();
      let actual = {},
        passed = false,
        error = "";
      try {
        await closeDrawer();
        if (c.phase === "form-controls")
          actual = await runFormControlCase(
            {
              page,
              go,
              url,
              state,
              read,
              poll,
              delay,
              evaluate,
              out: previewOut,
              archive,
            },
            c,
          );
        else if (c.phase === "random-input")
          actual = await runRandomInputCase(
            {
              page,
              go,
              url,
              state,
              read,
              poll,
              delay,
              evaluate,
              out: previewOut,
              archive,
            },
            c,
          );
        else if (c.phase === "advanced")
          actual = await runAdvancedCase(
            {
              page,
              go,
              url,
              state,
              read,
              poll,
              delay,
              evaluate,
              out: previewOut,
              archive,
            },
            c,
          );
        else if (c.phase === "local-file") {
          actual = await runLocalFileCase(
            {
              page,
              go,
              url,
              state,
              read,
              poll,
              delay,
              evaluate,
              out: previewOut,
              archive,
            },
            c,
          );
        } else if (c.phase === "navigate") {
          actual = await runNavigateCase(
            {
              page,
              go,
              url,
              state,
              read,
              poll,
              delay,
              evaluate,
              out: previewOut,
            },
            c,
          );
        } else if (c.phase === "reload") {
          actual = await runReloadCase(
            {
              page,
              go,
              url,
              state,
              read,
              poll,
              delay,
              evaluate,
              out: previewOut,
            },
            c,
          );
        } else {
          if (await read(id, "typeof window.resetMatrix !== 'function'"))
            await go(url + "/matrix");
          await read(
            id,
            `window.resetMatrix(${JSON.stringify(c.setup ?? {})});true`,
          );
          if (c.randomValue !== undefined)
            await evaluate(
              ({ webContents }, args) =>
                webContents
                  .fromId(args.id)
                  .executeJavaScriptInIsolatedWorld(1313, [
                    {
                      code: `globalThis.__originalRandom=Math.random;Math.random=()=>${args.value};true`,
                    },
                  ]),
              { id, value: c.randomValue },
            );
          if (c.phase === "schema") {
            actual = await checkMatrixSchema({c, page, state});
          } else if (c.phase === "ui") {
            actual=await checkMatrixEditor({page,c,state,closeDrawer});
          } else if (c.phase === "reject-start") {
            actual = await checkMatrixRejectedStart({c, page, state, snapshot});
          } else {
            actual = await checkMatrixRuntime({c, page, state, poll, snapshot, delay});
          }
        }
        passed = true;
      } catch (e) {
        error = e.message;
        try {
          const s = await state();
          await page.evaluate(
            (tab) => window.pipimao.stopScript(tab),
            s.activeId,
          );
          actual = { ...actual, snapshot: await snapshot() };
        } catch {}
      }
      if (c.randomValue !== undefined)
        await evaluate(
          ({ webContents }, id) =>
            webContents.fromId(id).executeJavaScriptInIsolatedWorld(1313, [
              {
                code: "Math.random=globalThis.__originalRandom;delete globalThis.__originalRandom;true",
              },
            ]),
          id,
        );
      records.push({
        id: c.id,
        title: c.title,
        phase: c.phase,
        passed,
        durationMs: Date.now() - begin,
        expected: c.phase === "schema" ? { accepted: c.accept } : c.expected,
        actual,
        error,
      });
      if (!passed) console.log(`Matrix FAIL ${c.id}: ${error.split("\n")[0]}`);
      if (records.length % 20 === 0)
        console.log(
          `Script matrix ${records.length}/${casesToRun.length}; failures ${records.filter((r) => !r.passed).length}`,
        );
    }
  } finally {
    await closeDrawer().catch(() => {});
    await page.evaluate((cfg) => window.pipimao.saveScript(cfg), previous);
  }
  let manifest = null;
  let packagedRoot;
  if (process.env.PIPIMAO_TEST_EXECUTABLE) {
    const resources=path.join(path.dirname(process.env.PIPIMAO_TEST_EXECUTABLE),"resources");
    packagedRoot=path.join(resources,fs.existsSync(path.join(resources,"app.asar"))?"app.asar":"app");
    manifest = JSON.parse(fs.readFileSync(path.join(packagedRoot,"package.json"), "utf8"));
  }
  const report = {
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    version: (await state()).version,
    executable: process.env.PIPIMAO_TEST_EXECUTABLE || "development Electron",
    manifest,
    engineSha256: createHash("sha256")
      .update(
        fs.readFileSync(
          process.env.PIPIMAO_TEST_EXECUTABLE
            ? path.join(
                packagedRoot,
                path.dirname(manifest.main),
                "main.cjs",
              )
            : path.resolve("dist-electron/main.cjs"),
        ),
      )
      .digest("hex"),
    scope: process.env.PIPIMAO_MATRIX_FILTER || "full",
    total: records.length,
    passed: records.every((r) => r.passed),
    passedCount: records.filter((r) => r.passed).length,
    failedCount: records.filter((r) => !r.passed).length,
    records,
  };
  const json = JSON.stringify(report, null, 2);
  fs.writeFileSync(path.join(archive, "results.json"), json);
  fs.writeFileSync(path.join(out, "最新自测结果.json"), json);
  fs.writeFileSync(
    path.join(out, "脚本配置用例.json"),
    JSON.stringify(casesToRun, null, 2),
  );
  const intro = `# 脚本配置测试用例\n\n生成时间：${startedAt}。当前实现包含 APK 公开菜单对应的 24 类脚本，类型与兼容差异详见 docs/APK脚本项验收.md。用例与自动化共用 tests/script-cases.mjs，每条编号对应实际断言。测试使用本地可重置页面，不含真实凭据。\n\n覆盖方法：点击的出现文字/前/后三个选填项枚举全部 8 种填写组合；表单的按钮、显式序号、出现文字、表单前/后、输入框前/后七个选填维度枚举全部 128 种填写组合。其他字段按选项、等价类、边界值、冲突与关键交互覆盖；不是任意文字和全部参数值的笛卡尔积穷举。\n\n复现：npm run test:ui。打包版验证先 npm run pack，再设置 PIPIMAO_TEST_EXECUTABLE 为原 EXE 的绝对路径并执行同一命令。实际网站用例另见网站验证记录，不在每轮本地测试中重复登录。\n\n每个 runtime 用例：重置 /matrix 页面 → 按完整 JSON 下发配置 → 执行一轮或指定单项 → 对比状态、点击/提交的对象和次数、控件实际值；负例必须确认没有越界点击或提交。每个 schema 用例通过实际 IPC 保存验证接受/拒绝，拒绝时校验原配置未改变。UI 用例在真实弹窗中编辑、保存或取消并重新打开核对。完整配置和预期见 [脚本配置用例.json](./脚本配置用例.json)，网页模板见 tests/script-cases.mjs 的 matrixFixtureHtml。\n\n| 编号 | 情况 | 执行层 | 预期 | 最新结果 |\n| --- | --- | --- | --- | --- |\n`;
  fs.writeFileSync(
    path.join(out, "脚本配置用例.md"),
    intro +
      casesToRun
        .map(
          (c) =>
            `| ${c.id} | ${cell(c.title)} | ${c.phase} | ${cell(summarize(c))} | ${records.find((r) => r.id === c.id)?.passed ? "通过" : "失败"} |`,
        )
        .join("\n") +
      "\n",
  );
  const csv = [
    ["编号", "情况", "层", "通过", "耗时ms", "预期", "错误"],
    ...records.map((r) => [
      r.id,
      r.title,
      r.phase,
      r.passed,
      r.durationMs,
      JSON.stringify(r.expected),
      r.error,
    ]),
  ]
    .map((row) =>
      row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(","),
    )
    .join("\r\n");
  fs.writeFileSync(path.join(archive, "results.csv"), "\uFEFF" + csv);
  const md = `# 脚本配置自测结果\n\n版本 ${report.version}，${report.executable}。\n\n共 ${report.total} 例，通过 ${report.passedCount}，失败 ${report.failedCount}。执行时间 ${report.startedAt} 至 ${report.finishedAt}。\n\n历史记录：[本轮 JSON](./runs/${runId}/results.json)、[CSV](./runs/${runId}/results.csv)。用例：[配置矩阵](./脚本配置用例.md)。历史目录保留失败批次；最新结论只使用本轮。\n\n${
    records
      .filter((r) => !r.passed)
      .map((r) => "- " + r.id + " " + r.title + "：" + r.error.split("\n")[0])
      .join("\n") ||
    "本轮所有预期均满足，包括预期失败、无动作及取消的负向用例。"
  }\n`;
  fs.writeFileSync(path.join(out, "最新自测结果.md"), md);
  fs.writeFileSync(
    path.join(archive, "summary.md"),
    md
      .replaceAll(`./runs/${runId}/`, "./")
      .replace("(./脚本配置用例.md)", "(./cases.json)"),
  );
  console.log(
    `Script matrix archived: ${report.passedCount}/${report.total} ${archive}`,
  );
  assert.equal(
    report.failedCount,
    0,
    "脚本配置矩阵存在失败用例，详见 " + path.join(out, "最新自测结果.md"),
  );
  checks.push(
    `script configuration matrix ${report.total} individually recorded cases`,
  );
  await go(url);
}
