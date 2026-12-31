import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createDefaultScriptConfig,
  createClickTextStep,
} from "../src/shared/scripts.ts";
export const recordingFixtureHtml = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>录制测试表单</title><style>body{font:14px sans-serif;margin:14px}button,input,select{margin:5px}input[type=text]{width:140px}</style><script>window.events=[];window.hits=[0,0];</script><button type="button" onclick="hits[0]++">重复目标</button><button id="record-second" type="button" onclick="hits[1]++"><svg width="12" height="12"><path d="M0 0L12 12"/></svg><span>重复目标</span></button><form id="record-form"><p>昵称</p><input id="record-name" name="nickname" value="旧昵称"><br><label><input type="radio" name="gender" value="male" id="record-male">男</label><label><input type="radio" name="gender" value="female" checked>女</label><br><label><input type="checkbox" name="hobby" value="a" id="record-check">甲</label><label><input type="checkbox" name="hobby" value="b" checked>乙</label><select name="zone"><option value="1">一区</option><option value="2">二区</option></select><br><button id="record-submit">提交建角</button></form><a id="record-link" href="/record-next" onclick="sessionStorage.setItem('recorded-hits',JSON.stringify(hits))">下一页录制</a><script>document.querySelector('form').addEventListener('submit',e=>{e.preventDefault();const data=[...new FormData(e.target,e.submitter)];events.push(data);sessionStorage.setItem('recorded-form',JSON.stringify(data));})</script>`;
export const recordingNextHtml = `<!doctype html><meta charset="utf-8"><title>录制第二页</title><button id="second-action" onclick="sessionStorage.setItem('recorded-second','yes')">第二页动作</button>`;
export async function exerciseRecording({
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
  original,
}) {
  const previous = structuredClone((await state()).script.config);
  let id = await go(url + "/record");
  const target = (await state()).activeId;
  const open = async () => {
    if (!(await page.getByTestId("script-panel").count()))
      await page.getByTestId("script-toggle").click();
    await page.getByTestId("script-panel").waitFor();
  };
  const click = async (selector) => {
    const point = await read(
      id,
      `(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'center'});const r=el.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`,
    );
    await evaluate(
      ({ BrowserWindow, webContents }, arg) => {
        BrowserWindow.getAllWindows()[0].focus();
        const c = webContents.fromId(arg.id);
        c.focus();
        for (const type of ["mouseDown", "mouseUp"])
          c.sendInputEvent({
            type,
            button: "left",
            clickCount: 1,
            ...arg.point,
          });
        return true;
      },
      { id, point },
    );
    await delay(70);
  };
  const fill = async (selector, value) => {
    await click(selector);
    await poll(() =>
      read(
        id,
        `document.activeElement===document.querySelector(${JSON.stringify(selector)})`,
      ),
    );
    await evaluate(
      async ({ webContents }, arg) => {
        const c = webContents.fromId(arg.id);
        c.selectAll();
        return true;
      },
      { id, value },
    );
    await poll(() =>
      read(
        id,
        `(()=>{const e=document.querySelector(${JSON.stringify(selector)});return e.selectionStart===0&&e.selectionEnd===e.value.length})()`,
      ),
    );
    await evaluate(
      async ({ webContents }, arg) => {
        await webContents.fromId(arg.id).insertText(arg.value);
        return true;
      },
      { id, value },
    );
  };
  const rec = async () => (await state()).script.recording;
  const close = async () => {
    if (await page.getByTestId("script-panel").count())
      await page.getByTestId("script-toggle").click();
  };
  const results = [];
  try {
    const base = {
      ...createDefaultScriptConfig(),
      global: { intervalMs: 0, timeoutMs: 1500, cycles: 1, onError: "stop" },
      steps: [
        { ...createClickTextStep("existing-a"), text: "原步骤A" },
        { ...createClickTextStep("existing-b"), text: "原步骤B" },
      ],
    };
    await page.evaluate((config) => window.pipimao.saveScript(config), base);
    await open();
    await poll(() =>
      page
        .getByTestId("browser-stage")
        .boundingBox()
        .then((r) => r.width >= 320),
    );
    const panel = await page.getByTestId("script-panel").boundingBox(),
      stage = await page.getByTestId("browser-stage").boundingBox();
    assert.ok(panel.width <= 245);
    assert.ok(panel.x < stage.x + stage.width);
    assert.equal(Math.round(stage.width), await page.evaluate(() => innerWidth));
    const bounds = await evaluate(({ BrowserWindow, webContents }, id) => {
      const container = BrowserWindow.getAllWindows()[0].contentView.children.find(v => v.children.some(c => c.webContents?.id === id));
      const v = container.children.find(v => v.webContents?.id === id);
      return { visible: container.getVisible() && v.getVisible(), ...v.getBounds(), clip:container.getBounds() };
    }, id);
    assert.equal(bounds.visible, true);
    assert.equal(bounds.width, Math.round(stage.width));
    assert.ok(bounds.clip.x + bounds.clip.width <= panel.x + 1);
    await page
      .getByRole("separator", { name: "调整脚本侧栏宽度" })
      .press("ArrowLeft");
    await poll(() =>
      page
        .getByTestId("script-panel")
        .boundingBox()
        .then((r) => r.width >= 250),
    );
    await page
      .getByRole("separator", { name: "调整脚本侧栏宽度" })
      .press("ArrowRight");
    await page
      .getByRole("button", { name: "编辑脚本项 1", exact: true })
      .click();
    const editor = await page.getByTestId("script-editor").boundingBox();
    assert.ok(editor.x >= panel.x - 1);
    await click("#record-second");
    await page.getByRole("button", { name: "取消", exact: true }).click();
    checks.push(
      "floating resizable script panel covers the native page without shrinking its viewport",
    );
    await page.getByTestId("script-record").click();
    await poll(async () => !!(await rec()));
    await delay(60);
    await read(id, "document.querySelector('#record-second').click();true");
    await delay(60);
    assert.equal(
      (await rec()).steps.length,
      1,
      "programmatic clicks are not recorded",
    );
    await click("#record-second");
    await poll(async () => (await rec()).steps.length, 2);
    await fill("#record-name", "录制昵称");
    await click("#record-male");
    await click("#record-check");
    await click("#record-submit");
    await click("#record-link");
    await poll(() => read(id, "document.title"), "录制第二页");
    await click("#second-action");
    await page.evaluate(() => window.pipimao.action("back"));
    await poll(() => read(id, "document.title"), "录制测试表单");
    await open();
    await page.getByTestId("recording-finish").click();
    await poll(async () => (await rec()).status, "review");
    const recorded = structuredClone(await rec());
    assert.deepEqual(
      recorded.steps.map((s) => s.type),
      [
        "navigate-url",
        "click-text",
        "submit-form",
        "click-text",
        "click-text",
        "go-back",
      ],
    );
    assert.equal(recorded.steps[1].index, 2);
    const form = recorded.steps[2];
    assert.equal(form.submit, true);
    assert.equal(
      form.inputs.find((f) => f.control === "input").value,
      "录制昵称",
    );
    assert.deepEqual(form.inputs.find((f) => f.control === "radio").values, [
      "male",
    ]);
    assert.deepEqual(form.inputs.find((f) => f.control === "checkbox").values, [
      "a",
      "b",
    ]);
    assert.deepEqual(
      (await state()).script.config,
      base,
      "recording preview does not change saved configuration",
    );
    await page.getByLabel("录制插入位置", { exact: true }).selectOption("1");
    await page.screenshot({ path: path.join(out, "16-recording-preview.png") });
    await page.getByTestId("recording-apply").click();
    await poll(async () => await rec(), null);
    const merged = (await state()).script.config;
    assert.equal(merged.steps[0].text, "原步骤A");
    assert.equal(merged.steps.at(-1).text, "原步骤B");
    assert.equal(merged.steps[1].type, "navigate-url");
    await close();
    const replay = {
      ...base,
      global: { ...base.global, intervalMs: 150 },
      steps: merged.steps.slice(1, -1),
    };
    await read(id, "sessionStorage.clear();true");
    const started = await page.evaluate(
      (config) => window.pipimao.startScript(config),
      replay,
    );
    await poll(async () => (await state()).script.run?.completedSteps >= 1);
    await open();
    assert.equal(
      await page.locator(".page-preview").count(),
      0,
      "配置面板不能用静态网页预览",
    );
    assert.equal(
      await evaluate(
        ({ BrowserWindow }, id) =>
          BrowserWindow.getAllWindows()[0]
            .contentView.children.flatMap(v => v.webContents ? [v] : v.children).find((v) => v.webContents?.id === id)
            .getVisible(),
        id,
      ),
      true,
    );
    await read(
      id,
      "document.body.dataset.live='0';window.liveTimer=setInterval(()=>document.body.dataset.live=String(Number(document.body.dataset.live||0)+1),20);true",
    );
    await delay(70);
    assert.ok(
      Number(await read(id, "document.body.dataset.live")) > 0,
      "脚本运行且面板展开时网页持续更新",
    );
    await poll(async () => {
      const r = (await state()).script.run;
      return r?.id === started.id && !["running", "paused"].includes(r.status);
    });
    assert.equal((await state()).script.run.status, "completed");
    if (await read(id, "document.title") !== "录制测试表单") {
      fs.writeFileSync(path.join(out, "recording-replay-failure.json"), JSON.stringify({
        script: replay, run: (await state()).script.run,
        page: await read(id, "({url:location.href,title:document.title,html:document.documentElement.outerHTML})"),
        history: await evaluate(({webContents}, id) => webContents.fromId(id).navigationHistory.getAllEntries(), id),
      }, null, 2));
    }
    assert.equal(await read(id, "document.title"), "录制测试表单");
    assert.deepEqual(
      await read(id, "JSON.parse(sessionStorage.getItem('recorded-hits'))"),
      [0, 1],
    );
    assert.equal(
      await read(id, "sessionStorage.getItem('recorded-second')"),
      "yes",
    );
    const submitted = await read(
      id,
      "JSON.parse(sessionStorage.getItem('recorded-form'))",
    );
    assert.equal(Object.fromEntries(submitted).nickname, "录制昵称");
    assert.equal(Object.fromEntries(submitted).gender, "male");
    assert.deepEqual(
      submitted.filter(([key]) => key === "hobby").map(([, value]) => value),
      ["a", "b"],
    );
    results.push({
      recorded,
      merged,
      replayStatus: (await state()).script.run.status,
    });
    checks.push(
      "trusted clicks, duplicate text, native form choices and cross-page navigation record and replay in order",
    );
    await go(url + "/record");
    id = await go(url + "/record");
    await read(
      id,
      "(()=>{const p=document.createElement('input');p.type='password';p.id='record-password';p.name='password';document.querySelector('form').append(p);const code=document.createElement('input');code.name='captcha';code.value='captcha-fixture-do-not-store';document.querySelector('form').append(code);return true})()",
    );
    await open();
    await page.getByTestId("script-record").click();
    await poll(async () => !!(await rec()));
    await delay(60);
    await fill("#record-password", "fixture-do-not-store");
    await assert.rejects(() =>
      page.evaluate((config) => window.pipimao.startScript(config), base),
    );
    await open();
    await page.getByTestId("recording-finish").click();
    await poll(async () => (await rec()).status, "review");
    const redacted = structuredClone(await rec());
    assert.ok(!JSON.stringify(redacted).includes("fixture-do-not-store"));
    assert.equal(
      redacted.steps
        .find((s) => s.type === "submit-form")
        .inputs.find((f) => f.binding === "recorded.secret2").value,
      "",
    );
    const secret = redacted.steps
      .find((s) => s.type === "submit-form")
      .inputs.find((f) => f.secret);
    assert.equal(secret.value, "");
    assert.equal(secret.binding, "recorded.secret1");
    assert.equal(redacted.steps.at(-1).submit, false);
    await page.getByLabel("录制保存方式", { exact: true }).selectOption("new");
    await page.getByTestId("recording-apply").click();
    await poll(async () => await rec(), null);
    assert.equal((await state()).script.config.steps.length, 2);
    assert.equal((await state()).script.config.steps[0].type, "navigate-url");
    results.push({ redacted, newConfig: (await state()).script.config });
    checks.push(
      "password redaction, end-of-recording input flush, fill-only forms and new window-bound script",
    );
    await page.evaluate((id) => window.pipimao.tab("activate", id), original);
    assert.equal(
      (await state()).script.config.steps.some(
        (s) =>
          s.type === "submit-form" &&
          s.inputs.some((f) => f.binding === "recorded.secret1"),
      ),
      false,
    );
    await page.evaluate((id) => window.pipimao.tab("activate", id), target);
    // Activation also sends the renderer a command to return to the browser.
    // Wait for that command to close the old drawer before opening the new one.
    await page.getByTestId("script-panel").waitFor({state:"hidden"});
    await open();
    const beforeDiscard = structuredClone((await state()).script.config);
    await page.getByTestId("script-record").click();
    await poll(async () => !!(await rec()));
    await page.getByTestId("recording-discard").click();
    await poll(async () => await rec(), null);
    assert.deepEqual((await state()).script.config, beforeDiscard);
    checks.push(
      "recorded script remains bound to its tab and discard leaves configuration unchanged",
    );
    fs.writeFileSync(
      path.join(out, "recorder-result.json"),
      JSON.stringify({ passed: true, results }, null, 2),
    );
  } finally {
    const r = await rec();
    if (r)
      await page.evaluate(
        (id) => window.pipimao.recording("discard", { id }),
        r.id,
      );
    await close();
    await page.evaluate(
      (config) => window.pipimao.saveScript(config),
      previous,
    );
    await page.evaluate((id) => window.pipimao.tab("activate", id), original);
    await page.evaluate(
      (config) => window.pipimao.saveScript(config),
      previous,
    );
    await page.evaluate((id) => window.pipimao.tab("activate", id), target);
    await go(url);
  }
}
