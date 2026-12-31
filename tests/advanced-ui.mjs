import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import {
  advancedCatalog,
  advancedFieldVisible,
  createAdvancedStep,
} from "../src/shared/advanced-scripts.ts";
import {
  createDefaultScriptConfig,
  createClickTextStep,
  createNavigateUrlStep,
  createSubmitFormStep,
  createFormInput,
} from "../src/shared/scripts.ts";
const adv = (type, params = {}, id = type) => {
  const s = createAdvancedStep(type, id);
  return { ...s, params: { ...s.params, ...params } };
};
const click = (text, id = "parent") => ({ ...createClickTextStep(id), text });
const cfg = (steps, patch = {}) => ({
  ...createDefaultScriptConfig(),
  global: {
    intervalMs: 0,
    timeoutMs: 500,
    cycles: 1,
    onError: "stop",
    ...patch,
  },
  steps,
});
let sequence = 0;
const make = (type, title, params = {}, options = {}) => ({
  id: "ADV-" + String(++sequence).padStart(3, "0"),
  phase: "advanced",
  type,
  title,
  params,
  ...options,
  expected: { status: "completed", clicks: ["parent"], ...options.expected },
});
export const advancedCases = [];
for (const type of Object.keys(advancedCatalog).filter(
  (type) => type !== "fill-random",
))
  advancedCases.push(
    make(
      type,
      "编辑保存取消：" + advancedCatalog[type].name,
      {},
      { mode: "editor" },
    ),
  );
advancedCases.push(
  make(
    "change-script",
    "替换放弃原剩余项与轮次",
    {},
    { expected: { clicks: ["child"] }, cycles: 3 },
  ),
);
advancedCases.push(
  make(
    "change-script",
    "替换缺失文件阻止父动作",
    {},
    { mode: "missing", expected: { status: "failed", clicks: [] } },
  ),
);
for (const mode of [
  "click",
  "form",
  "navigation",
  "node-denied",
  "network-denied",
  "error",
  "timeout",
  "stop",
  "unawaited",
  "packed",
])
  advancedCases.push(
    make(
      "run-plugin",
      "插件：" + mode,
      {},
      {
        mode,
        expected: {
          status: ["error", "timeout", "packed"].includes(mode)
            ? "failed"
            : mode === "stop"
              ? "stopped"
              : "completed",
          clicks:
            mode === "click" || mode === "unawaited"
              ? ["child", "parent"]
              : ["error", "timeout", "stop", "packed"].includes(mode)
                ? []
                : ["parent"],
        },
      },
    ),
  );
for (let bits = 0; bits < 8; bits++)
  advancedCases.push(
    make(
      "if-text",
      "文字选填范围/大小写组合 " + bits,
      {
        text: "READY",
        after: bits & 1 ? "区域开始" : "",
        before: bits & 2 ? "区域结束" : "",
        caseSensitive: !!(bits & 4),
      },
      { expected: { clicks: [bits & 4 ? "no" : "yes", "parent"] } },
    ),
  );
for (const mode of [
  "false",
  "or",
  "missing-boundary",
  "reverse",
  "empty-branches",
])
  advancedCases.push(
    make(
      "if-text",
      "文字条件：" + mode,
      {
        text:
          mode === "false"
            ? "不存在"
            : mode === "or"
              ? "不存在;ready"
              : "ready",
        after:
          mode === "missing-boundary"
            ? "缺失"
            : mode === "reverse"
              ? "区域结束"
              : "",
        before: mode === "reverse" ? "区域开始" : "",
      },
      {
        mode,
        expected: {
          status: ["missing-boundary", "reverse"].includes(mode)
            ? "failed"
            : "completed",
          clicks: ["missing-boundary", "reverse"].includes(mode)
            ? []
            : mode === "empty-branches"
              ? ["parent"]
              : [mode === "false" ? "no" : "yes", "parent"],
        },
      },
    ),
  );
for (const [time, yes] of [
  ["2000-01-01 00:00:00", true],
  ["2999-01-01 00:00:00", false],
  ["00:00:00", true],
  ["+01:00:00", false],
])
  advancedCases.push(
    make(
      "if-time",
      "时间条件 " + time,
      { time },
      { expected: { clicks: [yes ? "yes" : "no", "parent"] } },
    ),
  );
for (const type of ["if-number", "compare-click"])
  for (const [operator, value, yes] of [
    ["lt", 99, true],
    ["lt", 98, false],
    ["eq", 98, true],
    ["eq", 97, false],
    ["gt", 97, true],
    ["gt", 98, false],
  ])
    advancedCases.push(
      make(
        type,
        "数值 " + type + " " + operator + " " + value,
        { after: "生命值", before: "数值结束", operator, value },
        { expected: { clicks: [yes ? "yes" : "no", "parent"] } },
      ),
    );
for (const [index, value] of [
  [2, -5],
  [-1, 1234.5],
  [0, 0],
])
  advancedCases.push(
    make(
      "if-number",
      "数值序号 " + index,
      {
        after: "生命值",
        before: "数值结束",
        index,
        operator: index === 0 ? "gt" : "eq",
        value: index === 0 ? -10 : value,
      },
      { expected: { clicks: ["yes", "parent"] } },
    ),
  );
advancedCases.push(
  make(
    "if-number",
    "无数值走不成立",
    { after: "区域开始", before: "区域结束", operator: "eq", value: 0 },
    { expected: { clicks: ["no", "parent"] } },
  ),
);
advancedCases.push(
  make(
    "if-number",
    "数值范围缺失报错",
    { after: "缺失" },
    { expected: { status: "failed", clicks: [] } },
  ),
);
for (const index of [null, 1, -1, 0])
  advancedCases.push(
    make(
      "replace-text",
      "替换序号 " + index,
      { oldText: "原文", newText: "新文", index },
      { mode: "replace" },
    ),
  );
advancedCases.push(
  make(
    "replace-text",
    "替换为空删除文本",
    { oldText: "原文", newText: "", index: null },
    { mode: "replace" },
  ),
);
advancedCases.push(
  make(
    "replace-text",
    "替换缺失目标失败",
    { oldText: "不存在", newText: "x" },
    { expected: { status: "failed", clicks: [] } },
  ),
);
for (const mode of ["resume", "stop", "notify"])
  advancedCases.push(
    make(
      "pause-script",
      "暂停 " + mode,
      { notify: mode === "notify" },
      {
        mode,
        expected: {
          status: mode === "stop" ? "stopped" : "completed",
          clicks: mode === "stop" ? [] : ["parent"],
        },
      },
    ),
  );
for (const notify of [false, true])
  advancedCases.push(
    make(
      "stop-script",
      "停止脚本通知 " + notify,
      { notify },
      { expected: { status: "stopped", clicks: [] } },
    ),
  );
for (const mode of [
  "background",
  "foreground",
  "bound-run",
  "bound-later",
  "proxy",
])
  advancedCases.push(make("new-window", "新窗口 " + mode, {}, { mode }));
advancedCases.push(
  make("delay", "延时完成", { durationMs: 120 }, { minDuration: 100 }),
);
advancedCases.push(
  make(
    "delay",
    "延时中停止",
    { durationMs: 2000 },
    { mode: "stop", expected: { status: "stopped", clicks: [] } },
  ),
);
advancedCases.push(make("go-back", "后退后父点击", {}, { mode: "history" }));
advancedCases.push(make("go-forward", "前进后父点击", {}, { mode: "history" }));
advancedCases.push(
  make(
    "go-forward",
    "没有前进记录报错",
    {},
    { expected: { status: "failed", clicks: [] } },
  ),
);
for (const index of [1, 2, -1, 0])
  advancedCases.push(
    make(
      "click-image",
      "图片序号 " + index,
      { after: "图片开始", before: "图片结束", index },
      {
        expected: {
          clicks: [
            index === 2 || index === -1
              ? "image2"
              : index === 0
                ? "random-image"
                : "image1",
            "parent",
          ],
        },
      },
    ),
  );
advancedCases.push(
  make(
    "click-image",
    "图片边界缺失不点击",
    { after: "不存在" },
    { expected: { status: "failed", clicks: [] } },
  ),
);
advancedCases.push(
  make("script-info", "脚本说明显示记录", { text: "说明内容" }),
);
advancedCases.push(
  make("script-notice", "脚本通知显示内容", { text: "本地验收通知" }),
);
for (const mode of ["enable", "disable", "toggle"])
  advancedCases.push(
    make(
      "control-enable",
      "控制 " + mode,
      { targets: "2", mode },
      {
        mode,
        expected: {
          clicks: mode === "disable" ? ["parent"] : ["child", "parent"],
        },
      },
    ),
  );
advancedCases.push(
  make(
    "reset-limit",
    "重复与限制计数重置",
    {},
    {
      mode: "reset",
      expected: {
        clicks: ["child", "child", "parent", "child", "child", "parent"],
      },
    },
  ),
);
advancedCases.push(
  make(
    "script-info",
    "重复次数受累计限制",
    {},
    {
      mode: "limit",
      expected: { clicks: ["child", "child", "parent", "parent", "parent"] },
    },
  ),
);
for (let bits = 0; bits < 16; bits++)
  advancedCases.push(
    make(
      "captcha",
      "验证码选填范围组合 " + bits,
      {
        imageAfter: bits & 1 ? "图片开始" : "",
        imageBefore: bits & 2 ? "图片结束" : "",
        inputAfter: bits & 4 ? "输入开始" : "",
        inputBefore: bits & 8 ? "输入结束" : "",
      },
      { mode: "captcha" },
    ),
  );
for (const mode of [
  "ocr",
  "ocr-disabled",
  "stop",
  "image-changed",
  "input-changed",
  "rollback",
])
  advancedCases.push(
    make(
      "captcha",
      "验证码 " + mode,
      {
        ocr: mode.startsWith("ocr"),
        imageAfter: "图片开始",
        imageBefore: "图片结束",
        inputAfter: "输入开始",
        inputBefore: "输入结束",
      },
      {
        mode,
        expected: {
          status:
            mode === "stop"
              ? "stopped"
              : ["image-changed", "input-changed", "rollback"].includes(mode)
                ? "failed"
                : "completed",
          clicks:
            mode === "stop" ||
            ["image-changed", "input-changed", "rollback"].includes(mode)
              ? []
              : ["parent"],
        },
      },
    ),
  );
export const advancedFixtureHtml = `<!doctype html><meta charset="utf-8"><title>APK脚本验收页</title><style>body{font:14px sans-serif}img{display:block;width:220px;height:64px}button,input{margin:2px}p{margin:5px}form{margin:4px}</style><body><main id="fixture"><p>区域开始</p><span>ready</span><p>区域结束</p><p>生命值</p><span>98 -5 1,234.5</span><p>数值结束</p><button data-hit="yes">成立</button><button data-hit="no">不成立</button><button data-hit="child">子目标</button><button data-hit="parent">父目标</button><p id="replace1">原文 原文</p><span id="replace2">原文</span><span id="hidden" style="display:none">原文</span><p>图片开始</p><a id="image1" href="#image1"><img alt="测试验证码"></a><a id="image2" href="#image2"><img alt="第二张图片"></a><p>图片结束</p><p>输入开始</p><input id="captcha" name="challenge"><p>输入结束</p><form id="main"><input name="field"><button>确认提交</button></form></main><script>
window.events=[];window.imageClicks=[];document.addEventListener('click',e=>{const hit=e.target.closest('[data-hit]');if(hit)events.push({kind:'click',id:hit.dataset.hit,time:performance.now()});const a=e.target.closest('#image1,#image2');if(a){e.preventDefault();events.push({kind:'click',id:a.id,time:performance.now()})}});document.addEventListener('submit',e=>{e.preventDefault();events.push({kind:'submit',id:e.target.id,values:Object.fromEntries(new FormData(e.target))})});const canvas=document.createElement('canvas');canvas.width=440;canvas.height=128;const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,440,128);ctx.fillStyle='black';ctx.font='bold 70px Arial';ctx.fillText('TEST 1234',10,90);for(const img of document.images)img.src=canvas.toDataURL();
</script></body>`;
advancedCases.push(
  make(
    "captcha",
    "验证码变化在出错继续下仍阻止后续",
    {
      imageAfter: "图片开始",
      imageBefore: "图片结束",
      inputAfter: "输入开始",
      inputBefore: "输入结束",
    },
    {
      mode: "continue-image-changed",
      expected: { status: "failed", clicks: [] },
    },
  ),
);
export async function runAdvancedCase(ctx, c) {
  const { page, go, url, state, read, poll, delay, evaluate, archive, out } =
    ctx;
  const folder = path.join(archive, "advanced-files", c.id);
  fs.mkdirSync(folder, { recursive: true });
  const write = (name, config) => {
    const f = path.join(folder, name);
    fs.writeFileSync(
      f,
      JSON.stringify({ format: "pipimao-script-set", version: 1, config }),
    );
    return f;
  };
  const yes = write("yes.json", cfg([click("成立", "yes")])),
    no = write("no.json", cfg([click("不成立", "no")])),
    child = write("child.json", cfg([click("子目标", "child")]));
  let id = await go(url + "/advanced"),
    tab = (await state()).activeId,
    proxy,
    other,
    dialogs = false,
    noticeMock = false,
    actual = {};
  const close = async () => {
    if (await page.getByTestId("script-editor").count())
      await page.getByRole("button", { name: "取消", exact: true }).click();
    if (await page.getByTestId("script-panel").count())
      await page.getByTestId("script-toggle").click();
  };
  try {
    await poll(() =>
      read(id, "[...document.images].every(i=>i.complete&&i.naturalWidth>0)"),
    );
    await evaluate(({ Notification }) => {
      if (!global.__advancedShow) {
        global.__advancedShow = Notification.prototype.show;
        Notification.prototype.show = function () {};
      }
      return true;
    });
    noticeMock = true;
    let params = { ...c.params };
    if (["if-text", "if-time", "if-number"].includes(c.type)) {
      params = { thenFile: yes, elseFile: no, ...params };
      if (c.mode === "empty-branches")
        params = { ...params, thenFile: "", elseFile: "" };
    }
    if (c.type === "compare-click")
      params = { trueText: "成立", falseText: "不成立", ...params };
    if (c.type === "change-script")
      params.filePath =
        c.mode === "missing" ? path.join(folder, "missing.json") : child;
    if (c.type === "run-plugin") {
      const code =
        {
          click:
            "const text=await api.getText();if(!text.includes('ready'))throw Error('wrong');await api.clickText({text:'子目标'});",
          form: "await api.submitForm({text:'确认提交',inputs:[{index:1,value:'fixture-input',range:{mode:'page',after:'',before:''},secret:false}]});",
          navigation: "await api.navigate(argument);",
          "node-denied":
            "if(typeof require!=='undefined'||typeof process!=='undefined')throw Error('Node exposed');",
          "network-denied":
            "let blocked=false;try{await fetch('http://127.0.0.1:1/blocked')}catch{blocked=true}if(!blocked)throw Error('network exposed');",
          error: "throw Error('fixture error')",
          timeout: "while(true){}",
          stop: "await api.delay(2000);await api.clickText({text:'子目标'})",
          unawaited: "api.clickText({text:'子目标'});",
          packed: "not a supported packed file",
        }[c.mode] || "await api.delay(1);";
      params.filePath = path.join(
        folder,
        c.mode === "packed" ? "plugin.zdp" : "plugin.js",
      );
      fs.writeFileSync(params.filePath, code);
      params.argument = url + "/advanced";
    }
    if (c.type === "new-window") {
      params = {
        name: "验收窗口",
        ua: "Pipimao-Acceptance/1.0",
        url: url + "/advanced",
        filePath: ["bound-run", "bound-later"].includes(c.mode) ? child : "",
        runNow: c.mode !== "bound-later",
        background: c.mode !== "foreground",
        ...params,
      };
      await read(
        id,
        "document.cookie='pp-acceptance=parent;Max-Age=60;path=/';true",
      );
      if (c.mode === "proxy") {
        proxy = http.createServer((req, res) => {
          actual.proxyRequests = (actual.proxyRequests || 0) + 1;
          actual.proxyUa = req.headers["user-agent"];
          res.setHeader("Content-Type", "text/html;charset=utf-8");
          res.end(advancedFixtureHtml);
        });
        proxy.listen(0, "127.0.0.1");
        await once(proxy, "listening");
        params.proxy = "http://127.0.0.1:" + proxy.address().port;
        params.url = "http://pipimao-acceptance.invalid/advanced";
      }
    }
    if (c.mode === "editor") {
      params = {
        ...(c.type==="ai-page-operation"?{goal:"点击ready按钮"}:{}),
        text: "ready",
        variable: "fixtureValue",
        time: "00:00:00",
        oldText: "原文",
        trueText: "成立",
        filePath: child,
        ...params,
      };
      if (c.type === "run-plugin") {
        params.filePath = path.join(folder, "plugin.js");
        fs.writeFileSync(params.filePath, "await api.delay(1)");
      }
      dialogs = true;
      await evaluate(({ dialog }, file) => {
        global.__advancedOpen = dialog.showOpenDialog;
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [file],
        });
        return true;
      }, params.filePath);
      await page.evaluate(
        (config) => window.pipimao.saveScript(config),
        cfg([]),
      );
      await page.getByTestId("script-toggle").click();
      await page.getByTestId("script-add-type").selectOption(c.type);
      await page.getByTestId("script-add").click();
      for (const f of advancedCatalog[c.type].fields.filter((f) =>
        advancedFieldVisible(c.type, f.key, {
          ...adv(c.type).params,
          ...params,
        }),
      )) {
        const value = params[f.key] ?? f.value;
        if (f.kind === "script" || f.kind === "plugin") {
          if (f.required) {
            await page
              .getByRole("button", { name: "选择" + f.label, exact: true })
              .click();
            await poll(
              () => page.getByLabel(f.label, { exact: true }).inputValue(),
              params.filePath,
            );
          }
        } else if (f.kind === "boolean")
          await page.getByLabel(f.label, { exact: true }).setChecked(!!value);
        else if (f.options)
          await page
            .getByLabel(f.label, { exact: true })
            .selectOption(String(value));
        else
          await page
            .getByLabel(f.label, { exact: true })
            .fill(value === null ? "" : String(value));
      }
      await page.getByTestId("script-editor-save").click();
      await page.getByTestId("script-editor").waitFor({ state: "hidden" });
      const saved = (await state()).script.config.steps[0];
      assert.equal(saved.type, c.type);
      await page
        .getByRole("button", { name: "编辑脚本项 1", exact: true })
        .click();
      if (["if-text", "new-window", "captcha"].includes(c.type))
        await page.screenshot({
          path: path.join(out, "advanced-" + c.type + ".png"),
        });
      await page.getByLabel("执行前等待 1", { exact: true }).fill("240");
      const editable = advancedCatalog[c.type].fields.find(
        (f) => !["script", "plugin"].includes(f.kind),
      );
      if (editable) {
        const control = page.getByLabel(editable.label, { exact: true });
        if (editable.kind === "boolean")
          await control.setChecked(!saved.params[editable.key]);
        else if (editable.options)
          await control.selectOption(
            editable.options.find(
              ([key]) => key !== saved.params[editable.key],
            )?.[0] || editable.options[0][0],
          );
        else
          await control.fill(
            editable.kind === "number" ? "2" : "取消应丢弃的修改",
          );
      }
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.deepEqual((await state()).script.config.steps[0], saved);
      return { status: "completed", editorSaved: true, config: saved };
    }
    if (c.mode === "history") {
      await go(url + "/advanced?next=1");
      if (c.type === "go-forward") {
        await page.evaluate(() => window.pipimao.action("back"));
        await poll(() => read(id, "location.search"), "");
      }
    }
    let steps = [adv(c.type, params), click("父目标")],
      global = { cycles: c.cycles || 1 };
    if (c.type === "control-enable")
      steps = [
        adv(c.type, params),
        { ...click("子目标", "controlled"), enabled: c.mode === "disable" },
        click("父目标"),
      ];
    if (c.mode === "reset") {
      steps = [
        { ...click("子目标", "limited"), repeat: 3, limit: 2 },
        adv("reset-limit"),
        click("父目标"),
      ];
      global.cycles = 2;
    }
    if (c.mode === "limit") {
      steps = [
        { ...click("子目标", "limited"), repeat: 3, limit: 2 },
        click("父目标"),
      ];
      global.cycles = 3;
    }
    if (c.mode === "missing" || c.mode === "packed")
      steps.unshift(click("子目标", "before"));
    if (c.mode === "rollback")
      await read(
        id,
        "document.getElementById('captcha').addEventListener('input',e=>setTimeout(()=>e.target.value='reset',20));true",
      );
    if (c.type === "captcha")
      await page.evaluate(
        (value) => window.pipimao.settings({ ocrEnabled: value }),
        c.mode === "ocr",
      );
    const config = cfg(steps, global);
    if (c.mode === "continue-image-changed") config.global.onError = "continue";
    if (c.mode === "ocr") config.global.timeoutMs = 10000;
    fs.writeFileSync(
      path.join(folder, "parent-config.json"),
      JSON.stringify(config, null, 2),
    );
    const started = Date.now(),
      run = await page.evaluate(
        (config) => window.pipimao.startScript(config),
        config,
      );
    if (c.type === "new-window") {
      await poll(async () =>
        (await state()).tabs.some((t) => t.id !== tab && t.name === "验收窗口"),
      );
      if (c.mode === "foreground") {
        actual.foregroundObserved = (await state()).activeId !== tab;
        assert.equal(actual.foregroundObserved, true);
        await poll(async () => {
          const s = await state();
          return s.tabs.some(
            (t) =>
              t.id !== tab &&
              t.name === "验收窗口" &&
              !t.loading &&
              t.mode === "web",
          );
        });
        await delay(80);
        await page.evaluate((id) => window.pipimao.tab("activate", id), tab);
      }
    }
    if (c.type === "pause-script" || c.type === "captcha") {
      await poll(async () => (await state()).script.run?.status, "paused");
      assert.equal(
        await page.getByTestId("script-stop").isEnabled(),
        true,
        "暂停时仍可停止",
      );
      assert.deepEqual(
        (await read(id, "events")).filter((e) => e.kind === "click"),
        [],
      );
      const paused = (await state()).script.run;
      actual.paused = true;
      if (c.type === "captcha") {
        assert.ok(paused.review.image.startsWith("data:image/png"));
        if (c.mode === "ocr") {
          actual.ocrCandidate = paused.review.candidate;
          assert.match(paused.review.candidate, /TEST|1234/i);
        }
        if (c.mode === "image-changed" || c.mode === "continue-image-changed")
          await read(
            id,
            'document.querySelector(\'img\').src=\'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><text y="30">changed</text></svg>\';true',
          );
        if (c.mode === "input-changed")
          await read(
            id,
            "document.getElementById('captcha').value='changed';true",
          );
      }
      if (c.mode === "stop") await page.getByTestId("script-stop").click();
      else {
        await page.getByTestId("script-resume").waitFor();
        if (c.type === "captcha")
          await page.getByTestId("script-review-value").fill("TEST1234");
        await page.getByTestId("script-resume").click();
      }
    } else if (c.mode === "stop") {
      await delay(80);
      await page.evaluate((tab) => window.pipimao.stopScript(tab), tab);
    }
    await poll(async () => {
      const r = (await state()).script.run;
      return r?.id === run.id && !["running", "paused"].includes(r.status);
    });
    const result = (await state()).script.run;
    await close();
    const events = await read(id, "events");
    actual = {
      ...actual,
      status: result.status,
      completedSteps: result.completedSteps,
      failures: result.failures,
      events,
      message: result.message,
      config,
    };
    assert.equal(result.status, c.expected.status);
    let hits = events.filter((e) => e.kind === "click").map((e) => e.id);
    if (c.expected.clicks[0] === "random-image") {
      assert.ok(["image1", "image2"].includes(hits[0]));
      hits[0] = "random-image";
    }
    assert.deepEqual(hits, c.expected.clicks);
    if (c.minDuration) assert.ok(Date.now() - started >= c.minDuration);
    if (c.type === "replace-text" && c.mode === "replace") {
      const text = await read(
        id,
        "({a:document.getElementById('replace1').textContent,b:document.getElementById('replace2').textContent,hidden:document.getElementById('hidden').textContent})",
      );
      assert.equal(text.hidden, "原文");
      const changed = (text.a + text.b).split("原文").length - 1;
      assert.equal(changed, c.params.index == null ? 0 : 2);
      actual.replaced = text;
    }
    if (c.type === "run-plugin" && c.mode === "form")
      assert.equal(
        events.find((e) => e.kind === "submit").values.field,
        "fixture-input",
      );
    if (c.type === "script-info" && c.mode !== "limit")
      assert.ok(result.logs.some((l) => l.message.includes("说明内容")));
    if (c.type === "script-notice")
      assert.equal((await state()).notice, "本地验收通知");
    if (c.type === "captcha") {
      const value = await read(id, "document.getElementById('captcha').value");
      if (c.expected.status === "completed") assert.equal(value, "TEST1234");
      else if (c.mode === "stop") assert.equal(value, "");
      actual.inputValue = value;
      assert.ok(!JSON.stringify(result).includes("TEST1234"));
    }
    if (c.type === "new-window") {
      const tabs = (await state()).tabs,
        created = tabs.find((t) => t.id !== tab && t.name === "验收窗口");
      assert.ok(created);
      other = created.id;
      assert.notEqual(created.profile, tabs.find((t) => t.id === tab).profile);
      if (c.mode === "background") assert.equal((await state()).activeId, tab);
      await page.evaluate((id) => window.pipimao.tab("activate", id), other);
      await poll(
        async () =>
          !!(await evaluate(
            ({ BrowserWindow }) =>
              BrowserWindow.getAllWindows()[0].contentView.children.filter(v => v.getVisible()).flatMap(v => v.webContents ? [v] : v.children).find(v => v.getVisible())?.webContents.id,
          )),
      );
      const wc = await evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].contentView.children.filter(v => v.getVisible()).flatMap(v => v.webContents ? [v] : v.children).find(v => v.getVisible()).webContents.id,
      );
      assert.equal(
        await read(wc, "navigator.userAgent"),
        "Pipimao-Acceptance/1.0",
      );
      assert.ok(
        !(await read(wc, "document.cookie")).includes("pp-acceptance=parent"),
      );
      if (c.mode === "bound-run")
        await poll(async () => (await state()).script.run?.status, "completed");
      if (c.mode === "bound-later") {
        assert.equal((await state()).script.config.steps[0].text, "子目标");
        await page.evaluate(
          (config) => window.pipimao.startScript(config),
          (await state()).script.config,
        );
        await poll(async () => (await state()).script.run?.status, "completed");
      }
      if (c.mode.startsWith("bound"))
        assert.deepEqual(
          (await read(wc, "events"))
            .filter((e) => e.kind === "click")
            .map((e) => e.id),
          ["child"],
        );
      if (c.mode === "proxy") {
        assert.ok(actual.proxyRequests > 0);
        assert.equal(actual.proxyUa, "Pipimao-Acceptance/1.0");
      }
      actual.childTab = {
        profileIndependent: true,
        ua: await read(wc, "navigator.userAgent"),
        bound: c.mode.startsWith("bound"),
      };
      await page.evaluate((id) => window.pipimao.tab("activate", id), tab);
    }
    return actual;
  } catch (error) {
    error.message += `; actual=${JSON.stringify(actual)}`;
    throw error;
  } finally {
    await read(
      id,
      "document.cookie='pp-acceptance=;Max-Age=0;path=/';true",
    ).catch(() => {});
    await close().catch(() => {});
    await page.evaluate(() => window.pipimao.settings({ ocrEnabled: false }));
    if (dialogs)
      await evaluate(({ dialog }) => {
        dialog.showOpenDialog = global.__advancedOpen;
        delete global.__advancedOpen;
        return true;
      });
    if (noticeMock)
      await evaluate(({ Notification }) => {
        Notification.prototype.show = global.__advancedShow;
        delete global.__advancedShow;
        return true;
      });
    if (other)
      await page.evaluate((id) => window.pipimao.tab("close", id), other);
    if (proxy) {
      proxy.closeAllConnections();
      proxy.close();
    }
  }
}
