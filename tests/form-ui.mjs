import assert from "node:assert/strict";
import path from "node:path";
import {
  createSubmitFormStep,
  createFormInput,
  createClickTextStep,
  parseScriptConfig,
} from "../src/shared/scripts.ts";
export const formFixtureHtml = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>表单脚本测试</title>
<style>body{font:14px sans-serif;background:#fafbf7}form{border:1px solid #ddd;padding:8px;margin:8px}input,select,textarea{display:block;margin:6px}button{margin:5px}</style>
<form style="display:none"><input><button>隐藏表单</button></form>
<form id="decoy"><input name="decoy"><button>检索</button></form>
<form id="login"><input name="token" type="hidden" value="hidden-kept"><input disabled><input readonly value="read-only"><input style="display:none"><label>账号<input name="user" required value="原账号"></label><h3>密码区域</h3><input name="pass" type="password" required value="原密码"><h3>密码结束</h3><select name="zone"><option value="a">一区</option><option value="b">二区</option><option value="blocked" disabled>不可选</option></select><textarea name="note">默认备注</textarea><button name="operation" value="login">登录测试</button><button name="operation" value="other">另行提交</button></form>
<form id="last"><input name="last" value="保留"><button>保存测试</button></form>
<form id="post" method="post" action="/form-result"><input name="payload" value="默认"><button name="submitter" value="ok">发送表单</button></form>
<script>window.submissions=[];window.inputEvents=0;document.addEventListener('input',e=>{inputEvents++;if(window.resetInput)setTimeout(()=>e.target.value='网站回滚',20);});document.addEventListener('submit',e=>{if(e.target.id==='post')return;e.preventDefault();submissions.push({form:e.target.id,fields:Object.fromEntries(new FormData(e.target,e.submitter)),button:e.submitter?.value});});</script>`;
export async function exerciseFormScript({
  page,
  go,
  url,
  state,
  read,
  poll,
  checks,
  out,
  delay,
}) {
  const previous = structuredClone((await state()).script.config);
  let id = await go(url + "/forms");
  await page.getByTestId("script-toggle").click();
  await page.getByTestId("script-add-type").selectOption("submit-form");
  await page.getByTestId("script-add").click();
  assert.equal(
    await page
      .getByRole("heading", { name: "添加表单提交", exact: true })
      .count(),
    1,
  );
  const n = previous.steps.length + 1;
  await page.getByLabel(`提交按钮文字 ${n}`, { exact: true }).fill("登录测试");
  await page.getByLabel("输入框内容 1", { exact: true }).fill("测试账号");
  await page.getByTestId("form-input-add").click();
  await page.getByLabel("隐藏输入内容 2", { exact: true }).check();
  await page
    .getByLabel("输入框内容 2", { exact: true })
    .fill("fixture-password");
  assert.equal(
    await page.getByLabel("输入框内容 2", { exact: true }).getAttribute("type"),
    "password",
  );
  await page.screenshot({ path: path.join(out, "09-form-editor.png") });
  await page.getByTestId("script-editor-save").click();
  await page.getByTestId("script-editor").waitFor({ state: "hidden" });
  const formId = (await state()).script.config.steps.at(-1).id;
  assert.equal(
    (await page.getByTestId(`script-step-${formId}`).innerText()).includes(
      "fixture-password",
    ),
    false,
  );
  await page.getByTestId(`script-test-${formId}`).click();
  await poll(async () => (await state()).script.run?.status, "completed");
  assert.equal(await read(id, "submissions.length"), 1);
  assert.deepEqual(await read(id, "submissions[0]"), {
    form: "login",
    fields: {
      token: "hidden-kept",
      user: "测试账号",
      pass: "fixture-password",
      zone: "a",
      note: "默认备注",
      operation: "login",
    },
    button: "login",
  });
  assert.equal(
    JSON.stringify((await state()).script.run.logs).includes(
      "fixture-password",
    ),
    false,
  );
  checks.push(
    "form editor type, ordered fields, masked display, actual submit event, hidden values and submitter retained",
  );
  const base = createSubmitFormStep("form-test");
  base.text = "登录测试";
  base.inputs = [
    { ...createFormInput(1), value: "新账号" },
    { ...createFormInput(2), value: "新密码" },
  ];
  const config = (step = base) =>
    parseScriptConfig({
      ...previous,
      global: { ...previous.global, intervalMs: 0, cycles: 1, timeoutMs: 600 },
      steps: [step],
    });
  const run = async (step = base) => {
    await page.evaluate((c) => window.pipimao.startScript(c), config(step));
    await poll(
      async () => (await state()).script.run?.status,
      (v) => v && v !== "running",
    );
    return (await state()).script.run;
  };
  assert.equal((await run({ ...base, index: 2 })).status, "completed");
  assert.equal(
    (await run({ ...base, index: 2, text: "不存在的按钮" })).status,
    "failed",
  );
  assert.equal(await read(id, "submissions.length"), 2);
  await read(
    id,
    "document.querySelector('#decoy button').textContent='登录测试'",
  );
  assert.equal((await run()).status, "failed");
  assert.equal(await read(id, "submissions.length"), 2);
  assert.equal(
    (await run({ ...base, index: -2, text: "保存测试", inputs: [] })).status,
    "completed",
  );
  assert.equal(await read(id, "submissions.at(-1).form"), "last");
  checks.push(
    "form index priority, negative index, ambiguous forms and missing buttons never fall back",
  );
  await read(id, "document.querySelector('#decoy button').textContent='检索'");
  const preserve = { ...base, inputs: [{ ...createFormInput(1), value: "" }] };
  assert.equal((await run(preserve)).status, "completed");
  assert.equal(await read(id, "submissions.at(-1).fields.user"), "新账号");
  const before = await read(id, "submissions.length");
  assert.equal((await run({ ...preserve, keepEmpty: false })).status, "failed");
  assert.equal(await read(id, "submissions.length"), before);
  assert.equal(
    await read(id, "document.querySelector('[name=user]').value"),
    "",
  );
  assert.equal((await run()).status, "completed");
  const scoped = {
    ...base,
    inputs: [
      {
        ...createFormInput(1),
        value: "范围密码",
        range: { mode: "between", after: "密码区域", before: "密码结束" },
      },
      { ...createFormInput(-1), value: '多行\n引号" <b>纯文本</b>' },
      { ...createFormInput(3), value: "b" },
    ],
  };
  assert.equal((await run(scoped)).status, "completed");
  assert.equal(await read(id, "submissions.at(-1).fields.pass"), "范围密码");
  assert.equal(
    await read(id, "submissions.at(-1).fields.note"),
    scoped.inputs[1].value,
  );
  assert.equal(await read(id, "submissions.at(-1).fields.zone"), "b");
  assert.equal(
    (
      await run({
        ...base,
        inputs: [{ ...createFormInput(3), value: "blocked" }],
      })
    ).status,
    "failed",
  );
  assert.equal(
    (
      await run({
        ...base,
        inputs: [
          {
            ...createFormInput(1),
            value: "不能写",
            range: { mode: "after", after: "未出现边界", before: "" },
          },
        ],
      })
    ).status,
    "failed",
  );
  checks.push(
    "form empty/current-value policy, browser validation, input ranges, selects and literal multiline text",
  );
  const submitted = await read(id, "submissions.length");
  await read(id, "window.resetInput=true;window.inputEvents=0");
  assert.equal(
    (
      await run({
        ...base,
        inputs: [{ ...createFormInput(1), value: "网站会重置" }],
      })
    ).status,
    "failed",
  );
  assert.equal(await read(id, "inputEvents"), 1);
  assert.equal(await read(id, "submissions.length"), submitted);
  await read(id, "window.resetInput=false");
  await page.evaluate(
    (c) => window.pipimao.startScript(c),
    config({ ...base, appearText: "永远不出现" }),
  );
  await poll(async () => (await state()).script.run?.status, "running");
  await page.evaluate(async () =>
    window.pipimao.stopScript((await window.pipimao.getState()).activeId),
  );
  await delay(250);
  assert.equal(await read(id, "submissions.length"), submitted);
  checks.push(
    "form readback detects site rollback, no repeated mutations, cancellation prevents submission",
  );
  const next = { ...createClickTextStep("after-form"), text: "返回测试" };
  const post = {
    ...base,
    index: 4,
    text: "发送表单",
    inputs: [{ ...createFormInput(1), value: "post-body" }],
  };
  await page.evaluate((c) => window.pipimao.startScript(c), {
    ...config(post),
    global: { ...config(post).global, intervalMs: 200, timeoutMs: 2500 },
    steps: [post, next],
  });
  await poll(
    async () => (await state()).script.run?.status,
    (v) => v && v !== "running",
  );
  assert.equal((await state()).script.run.status, "completed");
  await poll(() => read(id, "document.title"), "表单脚本测试");
  checks.push(
    "native POST form submission navigates and following click executes on the bound tab",
  );
  await page.evaluate((c) => window.pipimao.saveScript(c), previous);
  await go(url);
}
