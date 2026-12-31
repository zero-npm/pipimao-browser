import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createDefaultScriptConfig,
  createSubmitFormStep,
  createFormInput,
  createClickTextStep,
} from "../src/shared/scripts.ts";
const field = (control, index, patch = {}) => ({
  ...createFormInput(index),
  control,
  ...patch,
});
const text = (patch) => field("input", 1, { value: "新昵称", ...patch });
const radio = (patch) => field("radio", 1, { values: ["male"], ...patch });
const check = (patch) => field("checkbox", 1, { values: ["a", "c"], ...patch });
const select = (index, patch) => field("select", index, patch);
let count = 0;
const make = (title, inputs, expected = {}, mode = "normal") => ({
  id: "FC-" + String(++count).padStart(3, "0"),
  phase: "form-controls",
  title,
  inputs,
  mode,
  expected: { status: "completed", ...expected },
});
export const formControlCases = [
  make(
    "随机昵称、单选性别、有序确认后提交",
    [
      text({
        mode: "random",
        random: {
          mode: "text",
          characters: "春夏秋冬",
          minLength: 4,
          maxLength: 4,
          saveAs: "role.name",
        },
      }),
      radio(),
      field("input", 2, { binding: "role.name", mode: "variable" }),
    ],
    { gender: "male", random: true },
  ),
  make("单选按显示文字", [radio({ matchBy: "text", values: ["女"] })], {
    gender: "female",
  }),
  make("单选按负序号", [radio({ matchBy: "index", values: ["-1"] })], {
    gender: "female",
  }),
  make(
    "单选随机忽略隐藏禁用项",
    [radio({ mode: "random", values: undefined })],
    { genderOne: true },
  ),
  make("单选保留当前值", [radio({ mode: "keep" })], { gender: "female" }),
  make("单选无匹配时先不改昵称", [text(), radio({ values: ["missing"] })], {
    status: "failed",
    unchanged: true,
  }),
  make(
    "单选重复文字不猜测",
    [radio({ matchBy: "text", values: ["同名"] })],
    { status: "failed", unchanged: true },
    "duplicate",
  ),
  make("重复字段指向同一组拒绝", [radio(), radio()], {
    status: "failed",
    unchanged: true,
  }),
  make("复选按值多选", [check()], { checks: ["a", "c"] }),
  make("复选按文字多选", [check({ matchBy: "text", values: ["乙", "丙"] })], {
    checks: ["b", "c"],
  }),
  make(
    "复选随机选2个且不重复",
    [check({ mode: "random", minChoices: 2, maxChoices: 2 })],
    { checkCount: 2 },
  ),
  make(
    "复选随机允许选0个",
    [check({ mode: "random", minChoices: 0, maxChoices: 0 })],
    { checks: [] },
  ),
  make("复选空列表清空", [check({ values: [] })], { checks: [] }),
  make("复选保留原勾选", [check({ mode: "keep" })], { checks: ["b"] }),
  make(
    "复选可用数不足停止",
    [text(), check({ mode: "random", minChoices: 4, maxChoices: 4 })],
    { status: "failed", unchanged: true },
  ),
  make("复选禁用选项不能指定", [text(), check({ values: ["blocked"] })], {
    status: "failed",
    unchanged: true,
  }),
  make(
    "单选下拉按显示文字",
    [select(1, { matchBy: "text", values: ["二区"] })],
    { zone: "z2" },
  ),
  make("多选下拉按值", [select(2, { values: ["x", "z"] })], {
    multi: ["x", "z"],
  }),
  make(
    "多选下拉按负序号",
    [select(2, { matchBy: "index", values: ["-1", "1"] })],
    { multi: ["x", "z"] },
  ),
  make(
    "多选下拉随机2个",
    [select(2, { mode: "random", minChoices: 2, maxChoices: 2 })],
    { multiCount: 2 },
  ),
  make("多选下拉清空", [select(2, { values: [] })], { multi: [] }),
  make(
    "下拉禁用选项拒绝且不修改",
    [text(), select(2, { values: ["blocked"] })],
    { status: "failed", unchanged: true },
  ),
  make(
    "选择后被网站回滚阻止串行后续",
    [text(), radio()],
    { status: "failed" },
    "rollback",
  ),
  make(
    "随机输入超过maxlength先拒绝",
    [
      text({ mode: "random", random: { minLength: 20, maxLength: 20 } }),
      radio(),
    ],
    { status: "failed", unchanged: true },
    "maxlength",
  ),
  make("缺少运行变量拒绝", [text({ mode: "variable", binding: "missing" })], {
    status: "failed",
    unchanged: true,
  }),
  make(
    "控件类型独立计数及范围选填",
    [
      field("radio", 1, {
        range: { mode: "between", after: "性别开始", before: "性别结束" },
        values: ["male"],
      }),
    ],
    { gender: "male" },
  ),
  make(
    "范围边界缺失不越界",
    [radio({ range: { mode: "after", after: "不存在边界", before: "" } })],
    { status: "failed", unchanged: true },
  ),
  make("保留输入不依赖缺失变量", [text({ mode: "keep", binding: "missing" })], {
    nickname: "旧昵称",
  }),
  make(
    "选择事件修改选项值阻止提交",
    [select(2, { values: ["x"] })],
    { status: "failed" },
    "option-value",
  ),
  make(
    "选择事件禁用选项阻止提交",
    [select(2, { values: ["x"] })],
    { status: "failed" },
    "option-disabled",
  ),
  make(
    "选择事件修改单选值阻止提交",
    [radio()],
    { status: "failed" },
    "radio-value",
  ),
  make("表单配置控件类型、随机格式、排序、保存与取消", [], {}, "editor"),
];
export const formControlsFixture = `<form id="fc"><p>页面就绪</p><input name="nickname" value="旧昵称"><input name="confirm" value="旧确认"><p>性别开始</p><label><input type="radio" name="gender" value="male">男</label><label><input type="radio" name="gender" value="female" checked>女</label><input type="radio" name="gender" value="hidden" hidden><input type="radio" name="gender" value="blocked" disabled><p>性别结束</p><label><input type="radio" name="other" value="unrelated" checked>另一组</label><label><input type="checkbox" name="hobby" value="a">甲</label><label><input type="checkbox" name="hobby" value="b" checked>乙</label><label><input type="checkbox" name="hobby" value="c">丙</label><input type="checkbox" name="hobby" value="blocked" disabled><select name="zone"><option value="z1">一区</option><option value="z2">二区</option></select><select name="multi" multiple><option value="x">甲</option><option value="y" selected>乙</option><option value="z">丙</option><optgroup disabled><option value="blocked">禁用</option></optgroup></select><button>确认提交</button></form><button id="fc-next" type="button">后续动作</button>`;
export async function runFormControlCase(ctx, c) {
  const { page, go, url, state, read, poll, archive, out } = ctx,
    id = await go(url + "/advanced");
  await read(
    id,
    `(()=>{document.body.innerHTML=${JSON.stringify(formControlsFixture)};window.fcEvents=[];document.querySelector('#fc').addEventListener('submit',e=>{e.preventDefault();fcEvents.push({kind:'submit',values:[...new FormData(e.target,e.submitter)]})});document.querySelector('#fc-next').onclick=()=>fcEvents.push({kind:'next'});window.fcSnapshot=()=>({events:fcEvents,values:[...new FormData(document.querySelector('#fc'))]});return true})()`,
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
      await page.getByTestId("script-add-type").selectOption("submit-form");
      await page.getByTestId("script-add").click();
      await page
        .getByLabel("字段填写方式 1", { exact: true })
        .selectOption("random");
      await page
        .getByLabel("随机字段 1 随机内容类型", { exact: true })
        .selectOption("format");
      await page
        .getByLabel("随机字段 1 自定义格式", { exact: true })
        .fill("角_[a-z]{3}[0-9]{2}");
      await page.getByTestId("form-input-add").click();
      await page
        .getByLabel("字段控件 2", { exact: true })
        .selectOption("radio");
      await page
        .getByLabel("选项匹配方式 2", { exact: true })
        .selectOption("text");
      await page.getByLabel("选项内容 2", { exact: true }).fill("男");
      await page.getByTestId("form-input-add").click();
      await page
        .getByLabel("字段控件 3", { exact: true })
        .selectOption("checkbox");
      await page
        .getByLabel("字段填写方式 3", { exact: true })
        .selectOption("random");
      await page.getByLabel("最少选择数 3", { exact: true }).fill("2");
      await page.getByLabel("最多选择数 3", { exact: true }).fill("3");
      await page
        .getByRole("button", { name: "上移字段 3", exact: true })
        .click();
      await page.getByTestId("script-editor-save").click();
      await page.getByTestId("script-editor").waitFor({ state: "hidden" });
      const saved = (await state()).script.config;
      assert.equal(
        saved.steps[0].inputs[0].random.pattern,
        "角_[a-z]{3}[0-9]{2}",
      );
      assert.equal(saved.steps[0].inputs[1].control, "checkbox");
      assert.deepEqual(saved.steps[0].inputs[2].values, ["男"]);
      await page
        .getByRole("button", { name: "编辑脚本项 1", exact: true })
        .click();
      await page.screenshot({
        path: path.join(out, "15-form-controls-editor.png"),
      });
      await page
        .getByLabel("字段填写方式 1", { exact: true })
        .selectOption("keep");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.deepEqual((await state()).script.config, saved);
      return { status: "completed", saved };
    }
    if (c.mode === "duplicate")
      await read(
        id,
        "document.querySelectorAll('#fc label').forEach(e=>{if(e.querySelector('[name=gender]'))e.lastChild.textContent='同名'});true",
      );
    if (c.mode === "rollback")
      await read(
        id,
        "document.querySelector('[value=male]').addEventListener('change',()=>setTimeout(()=>document.querySelector('[value=female]').checked=true,20));true",
      );
    if (c.mode === "maxlength")
      await read(
        id,
        "document.querySelector('[name=nickname]').maxLength=4;true",
      );
    if (c.mode === "option-value")
      await read(
        id,
        "document.querySelector('[name=multi]').onchange=e=>{e.target.selectedOptions[0].value='changed'};true",
      );
    if (c.mode === "option-disabled")
      await read(
        id,
        "document.querySelector('[name=multi]').onchange=e=>{e.target.selectedOptions[0].disabled=true};true",
      );
    if (c.mode === "radio-value")
      await read(
        id,
        "document.querySelector('[value=male]').onchange=e=>{e.target.value='changed'};true",
      );
    const config = {
      ...createDefaultScriptConfig(),
      global: { intervalMs: 0, timeoutMs: 600, cycles: 1, onError: "continue" },
      steps: [
        {
          ...createSubmitFormStep("form-controls"),
          text: "确认提交",
          inputs: c.inputs,
        },
        { ...createClickTextStep("fc-next"), text: "后续动作" },
      ],
    };
    fs.writeFileSync(
      path.join(archive, c.id + "-config.json"),
      JSON.stringify(config, null, 2),
    );
    const start = await page.evaluate(
      (config) => window.pipimao.startScript(config),
      config,
    );
    await poll(async () => {
      const r = (await state()).script.run;
      return r?.id === start.id && !["running", "paused"].includes(r.status);
    });
    const run = (await state()).script.run,
      snapshot = await read(id, "fcSnapshot()");
    assert.equal(run.status, c.expected.status, run.message);
    const submitted = snapshot.events.filter((e) => e.kind === "submit"),
      obj = Object.fromEntries(snapshot.values);
    const list = (key) =>
      snapshot.values.filter(([k]) => k === key).map(([, v]) => v);
    if (c.expected.status === "completed") {
      assert.equal(submitted.length, 1);
      assert.equal(snapshot.events.at(-1).kind, "next");
      assert.equal(obj.other, "unrelated");
    } else {
      assert.equal(submitted.length, 0);
      assert.equal(snapshot.events.filter((e) => e.kind === "next").length, 0);
    }
    if (c.expected.unchanged) {
      assert.equal(obj.nickname, "旧昵称");
      assert.equal(obj.gender, "female");
      assert.deepEqual(list("hobby"), ["b"]);
    }
    if (c.expected.gender) assert.equal(obj.gender, c.expected.gender);
    if (c.expected.genderOne) {
      assert.equal(list("gender").length, 1);
      assert.ok(["male", "female"].includes(obj.gender));
    }
    if (c.expected.random) {
      assert.match(obj.nickname, /^[春夏秋冬]{4}$/);
      assert.equal(obj.confirm, obj.nickname);
    }
    if (c.expected.checks) assert.deepEqual(list("hobby"), c.expected.checks);
    if (c.expected.checkCount !== undefined) {
      assert.equal(list("hobby").length, c.expected.checkCount);
      assert.equal(new Set(list("hobby")).size, c.expected.checkCount);
    }
    if (c.expected.zone) assert.equal(obj.zone, c.expected.zone);
    if (c.expected.multi) assert.deepEqual(list("multi"), c.expected.multi);
    if (c.expected.multiCount !== undefined)
      assert.equal(list("multi").length, c.expected.multiCount);
    if (c.expected.nickname) assert.equal(obj.nickname, c.expected.nickname);
    return { status: run.status, message: run.message, snapshot };
  } finally {
    await close();
    await page.evaluate(
      (config) => window.pipimao.saveScript(config),
      previous,
    );
  }
}
