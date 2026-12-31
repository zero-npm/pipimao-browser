import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createAdvancedStep } from "../src/shared/advanced-scripts.ts";
import {
  createDefaultScriptConfig,
  createClickTextStep,
  createSubmitFormStep,
  createFormInput,
} from "../src/shared/scripts.ts";
const adv = (type, params, id = "random") => {
  const step = createAdvancedStep(type, id);
  return { ...step, params: { ...step.params, ...params } };
};
let n = 0;
const make = (title, params = {}, mode = "normal", expected = {}) => ({
  id: "RI-" + String(++n).padStart(3, "0"),
  phase: "random-input",
  title,
  params,
  mode,
  expected: { status: "completed", clicks: ["parent"], ...expected },
});
export const randomInputCases = [
  make(
    "随机数字固定长度",
    { mode: "digits", minLength: 6, maxLength: 6 },
    "normal",
    { pattern: "^[0-9]{6}$" },
  ),
  make(
    "数字非零首位及长度区间",
    { mode: "digits", nonzero: true, minLength: 3, maxLength: 8 },
    "normal",
    { pattern: "^[1-9][0-9]{2,7}$" },
  ),
  make("随机小写字母", {}, "normal", { pattern: "^[a-z]{6}$" }),
  make("随机大写字母", { letterCase: "upper" }, "normal", {
    pattern: "^[A-Z]{6}$",
  }),
  make("随机大小写字母", { letterCase: "mixed" }, "normal", {
    pattern: "^[a-zA-Z]{6}$",
  }),
  make("随机字母数字", { mode: "mixed" }, "normal", {
    pattern: "^[a-z0-9]{6}$",
  }),
  make(
    "自定义随机文字",
    { mode: "text", characters: "春夏秋冬", minLength: 2, maxLength: 4 },
    "normal",
    { pattern: "^[春夏秋冬]{2,4}$" },
  ),
  make("前后缀", { prefix: "号_", suffix: "_尾" }, "normal", {
    pattern: "^号_[a-z]{6}_尾$",
  }),
  make(
    "自定义格式",
    { mode: "format", pattern: "pp_[a-z]{4}[0-9]{3}" },
    "normal",
    { pattern: "^pp_[a-z]{4}[0-9]{3}$" },
  ),
  make(
    "占位符及区间格式",
    {
      mode: "format",
      characters: "清风明月",
      pattern: "{文字:2}_{大写:2}_{数字:2,4}",
    },
    "normal",
    { pattern: "^[清风明月]{2}_[A-Z]{2}_[0-9]{2,4}$" },
  ),
  make("随机填写后提交引用同一变量", { saveAs: "generated.name" }, "binding", {
    pattern: "^[a-z]{6}$",
  }),
  make("输入框负序号", { inputIndex: -1 }, "last", { pattern: "^[a-z]{6}$" }),
  make(
    "范围选填且跳过隐藏只读控件",
    { after: "输入开始", before: "输入结束" },
    "hidden",
    { pattern: "^[a-z]{6}$" },
  ),
  make(
    "文本域填写",
    { after: "文本域开始", before: "文本域结束" },
    "textarea",
    { pattern: "^[a-z]{6}$" },
  ),
  make(
    "最大长度超限不填写",
    { after: "输入开始", before: "输入结束" },
    "maxlength",
    { status: "failed", clicks: [] },
  ),
  make(
    "只读范围无目标不越界",
    { after: "输入开始", before: "输入结束" },
    "readonly",
    { status: "failed", clicks: [] },
  ),
  make("回滚在出错继续时仍阻止后续", {}, "rollback", {
    status: "failed",
    clicks: [],
  }),
  make("目标被移除仍阻止后续", {}, "removed", { status: "failed", clicks: [] }),
  make("等待时停止不填写", {}, "stop", { status: "stopped", clicks: [] }),
  make("随机填写弹窗模式长度格式保存取消", {}, "editor", { clicks: [] }),
];
for (const mode of [
  "auto",
  "missing",
  "ambiguous",
  "hidden",
  "wrong-length",
  "changed",
  "rollback",
  "review",
])
  randomInputCases.push(
    make(
      "可见文字验证码 " + mode,
      {
        recognition: mode === "review" ? "text-review" : "text-auto",
        textAfter: "验证码范围开始",
        textBefore: "验证码范围结束",
        inputIndex: 1,
        codeLength: 4,
      },
      "code-" + mode,
      {
        status: [
          "missing",
          "ambiguous",
          "hidden",
          "wrong-length",
          "changed",
          "rollback",
        ].includes(mode)
          ? "failed"
          : "completed",
        clicks: [
          "missing",
          "ambiguous",
          "hidden",
          "wrong-length",
          "changed",
          "rollback",
        ].includes(mode)
          ? []
          : ["parent"],
      },
    ),
  );
export async function runRandomInputCase(ctx, c) {
  const { page, go, url, state, read, poll, delay, archive, out } = ctx,
    id = await go(url + "/advanced");
  await read(
    id,
    "(()=>{const a=document.createElement('p');a.textContent='文本域开始';document.getElementById('fixture').append(a);const t=document.createElement('textarea');t.id='random-area';document.getElementById('fixture').append(t);const b=document.createElement('p');b.textContent='文本域结束';document.getElementById('fixture').append(b);return true})()",
  );
  const previous = structuredClone((await state()).script.config);
  const close = async () => {
    if (await page.getByTestId("script-editor").count())
      await page.getByRole("button", { name: "取消", exact: true }).click();
    if (await page.getByTestId("script-panel").count())
      await page.getByTestId("script-toggle").click();
  };
  try {
    if (c.mode === "editor") {
      await page.evaluate((config) => window.pipimao.saveScript(config), {
        ...createDefaultScriptConfig(),
        steps: [],
      });
      await page.getByTestId("script-toggle").click();
      await page.getByTestId("script-add-type").selectOption("fill-random");
      await page.getByTestId("script-add").click();
      await page
        .getByLabel("随机内容类型", { exact: true })
        .selectOption("format");
      await page
        .getByLabel("自定义格式", { exact: true })
        .fill("角_[a-z]{4}[0-9]{3}");
      assert.equal(
        await page.getByLabel("随机部分最短长度", { exact: true }).count(),
        0,
      );
      await page
        .getByLabel("保存到运行变量（选填）", { exact: true })
        .fill("role.name");
      await page.getByTestId("script-editor-save").click();
      await page.getByTestId("script-editor").waitFor({ state: "hidden" });
      const saved = (await state()).script.config;
      assert.equal(saved.steps[0].params.mode, "format");
      await page
        .getByRole("button", { name: "编辑脚本项 1", exact: true })
        .click();
      assert.equal(
        await page.getByLabel("自定义格式", { exact: true }).inputValue(),
        "角_[a-z]{4}[0-9]{3}",
      );
      await page.screenshot({
        path: path.join(out, "14-random-input-editor.png"),
      });
      await page.getByLabel("自定义格式", { exact: true }).fill("[");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.deepEqual((await state()).script.config, saved);
      return { status: "completed", saved };
    }
    if (c.mode === "maxlength")
      await read(id, "document.getElementById('captcha').maxLength=2;true");
    if (c.mode === "readonly")
      await read(id, "document.getElementById('captcha').readOnly=true;true");
    if (c.mode === "hidden")
      await read(
        id,
        "(()=>{const h=document.createElement('input');h.style.display='none';document.getElementById('captcha').before(h);return true})()",
      );
    if (c.mode === "rollback" || c.mode === "code-rollback")
      await read(
        id,
        "document.getElementById('captcha').addEventListener('input',e=>setTimeout(()=>e.target.value='rolledback',20));true",
      );
    if (c.mode === "removed")
      await read(
        id,
        "document.getElementById('captcha').addEventListener('input',e=>e.target.remove());true",
      );
    if (c.mode.startsWith("code-")) {
      const content =
        c.mode === "code-missing"
          ? "无数字"
          : c.mode === "code-ambiguous"
            ? "7271 8224"
            : c.mode === "code-hidden"
              ? '<span hidden>7271</span><input type="hidden" value="7271">'
              : c.mode === "code-wrong-length"
                ? "727133"
                : "7271";
      await read(
        id,
        `(()=>{const p=document.createElement('div');p.innerHTML='<span>验证码范围开始</span><span id="visible-code">${content}</span><span>验证码范围结束</span>';document.getElementById('fixture').prepend(p);return true})()`,
      );
      if (c.mode === "code-changed")
        await read(
          id,
          "document.getElementById('captcha').addEventListener('input',()=>document.getElementById('visible-code').textContent='9999');true",
        );
    }
    const step = adv(
      c.mode.startsWith("code-") ? "captcha" : "fill-random",
      c.params,
    );
    if (c.mode === "stop") step.delayMs = 1500;
    const steps = [step, { ...createClickTextStep("parent"), text: "父目标" }];
    if (c.mode === "binding")
      steps.splice(1, 0, {
        ...createSubmitFormStep("bound-submit"),
        text: "确认提交",
        inputs: [
          { ...createFormInput(1), binding: "generated.name", value: "" },
        ],
      });
    const config = {
      ...createDefaultScriptConfig(),
      global: {
        intervalMs: 0,
        timeoutMs: 450,
        cycles: 1,
        onError: [
          "rollback",
          "removed",
          "code-changed",
          "code-rollback",
        ].includes(c.mode)
          ? "continue"
          : "stop",
      },
      steps,
    };
    fs.writeFileSync(
      path.join(archive, c.id + "-config.json"),
      JSON.stringify(config, null, 2),
    );
    const start = await page.evaluate(
      (config) => window.pipimao.startScript(config),
      config,
    );
    if (c.mode === "stop") {
      await delay(40);
      await page.evaluate((tab) => window.pipimao.stopScript(tab), start.tabId);
    }
    if (c.mode === "code-review") {
      await poll(async () => (await state()).script.run?.status, "paused");
      // A user's review may take longer than one execution timeout.
      await delay(config.global.timeoutMs + 100);
      assert.equal(
        await read(id, "document.getElementById('captcha').value"),
        "",
      );
      await page.getByTestId("script-review-value").fill("7271");
      await page.getByTestId("script-resume").click();
    }
    await poll(async () => {
      const r = (await state()).script.run;
      return r?.id === start.id && !["running", "paused"].includes(r.status);
    });
    const result = (await state()).script.run;
    assert.equal(result.status, c.expected.status);
    const target =
      c.mode === "textarea"
        ? "random-area"
        : c.mode === "last"
          ? "main input"
          : "captcha";
    const value = await read(
      id,
      `(()=>{const e=${target === "main input" ? 'document.querySelector("textarea")' : `document.getElementById(${JSON.stringify(target)})`};return e?.value??null})()`,
    );
    const events = await read(id, "events");
    assert.deepEqual(
      events.filter((e) => e.kind === "click").map((e) => e.id),
      c.expected.clicks,
    );
    if (c.expected.status === "completed") {
      if (c.mode.startsWith("code-")) assert.equal(value, "7271");
      else assert.match(value, new RegExp(c.expected.pattern));
    }
    if (c.mode === "binding")
      assert.equal(events.find((e) => e.kind === "submit").values.field, value);
    if (c.mode === "maxlength" || c.mode === "readonly" || c.mode === "stop")
      assert.equal(value, "");
    assert.ok(!JSON.stringify((await state()).script.config).includes("7271"));
    return {
      status: result.status,
      failures: result.failures,
      message: result.message,
      value,
      events,
    };
  } finally {
    await close();
    await page.evaluate(
      (config) => window.pipimao.saveScript(config),
      previous,
    );
  }
}
