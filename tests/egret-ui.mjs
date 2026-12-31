import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  createDefaultScriptConfig,
  createClickTextStep,
} from "../src/shared/scripts.ts";
import { createAdvancedStep } from "../src/shared/advanced-scripts.ts";
import { egretPage } from "../src/main/egret-page.ts";
const engineFiles = [
  "egret.min_cc7ab31a.js",
  "egret.web.min_f6a09338.js",
  "eui.min_493403ce.js",
];
const engineDir = path.resolve("test-results/egret-engine");
export async function ensureEgretAssets() {
  fs.mkdirSync(engineDir, { recursive: true });
  for (const name of engineFiles) {
    const file = path.join(engineDir, name);
    if (fs.existsSync(file) && fs.statSync(file).size > 1000) continue;
    const response = await fetch(new URL("/h5/js/" + name, process.env.PIPIMAO_EGRET_TEST_ORIGIN), {
      signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) throw Error("Egret测试引擎下载失败");
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > 3 * 1024 * 1024 || data.length < 1000)
      throw Error("Egret测试引擎文件大小异常");
    fs.writeFileSync(file, data);
  }
  fs.writeFileSync(
    path.join(engineDir, "sources.json"),
    JSON.stringify(
      {
        source: process.env.PIPIMAO_EGRET_TEST_ORIGIN ? new URL("/h5/manifest.json", process.env.PIPIMAO_EGRET_TEST_ORIGIN).href : "local fixture",
        files: engineFiles,
        purpose: "本地兼容性验证；不加载游戏、账号或音频资源",
      },
      null,
      2,
    ),
  );
}
export function handleEgretFixture(req, res) {
  const name = req.url?.split("?")[0];
  if (name?.startsWith("/egret-engine/")) {
    const base = name.slice("/egret-engine/".length);
    if (!engineFiles.includes(base)) {
      res.writeHead(404);
      res.end();
      return true;
    }
    res.setHeader("Content-Type", "text/javascript; charset=utf-8");
    res.end(fs.readFileSync(path.join(engineDir, base)));
    return true;
  }
  if (name === "/ocr") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      `<!doctype html><meta charset="utf-8"><style>body{margin:0}canvas{display:block}</style><canvas id="ocr-canvas" width="300" height="160"></canvas><span id="status"></span><script>window.hits=0;const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,300,160);ctx.fillStyle='black';ctx.font='bold 36px Arial';ctx.fillText('CONTINUE',20,90);canvas.onclick=e=>{if(e.offsetY>45&&e.offsetY<100){hits++;document.querySelector('#status').textContent='OCRDONE'}};<\/script>`,
    );
    return true;
  }
  if (name !== "/egret") return false;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(egretFixtureHtml);
  return true;
}
export const egretFixtureHtml = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Egret适配测试</title><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}.egret-player{width:100%;height:100%}#dom-hit{position:fixed;bottom:4px;left:5px;z-index:5}#cover{display:none}</style><div class="egret-player" data-entry-class="Main" data-scale-mode="showAll" data-orientation="auto" data-content-width="1080" data-content-height="1920" data-frame-rate="30"></div>${engineFiles.map((name) => '<script src="/egret-engine/' + name + '"></script>').join("")}<script>
window.hits=[];window.refs={};
class Main extends egret.DisplayObjectContainer {
 constructor(){super();this.addEventListener(egret.Event.ADDED_TO_STAGE,this.build,this);}
 build(){
  const root=this,refs=window.refs;
  function label(text,x,y,size=42){const t=new egret.TextField();t.text=text;t.x=x;t.y=y;t.width=650;t.height=64;t.size=size;t.textColor=0x304626;t.touchEnabled=false;root.addChild(t);return t;}
  function button(name,text,x,y){const b=new egret.Sprite();b.x=x;b.y=y;b.graphics.beginFill(0xdceac8);b.graphics.drawRect(0,0,390,88);b.graphics.endFill();b.touchEnabled=true;b.touchChildren=false;const t=new egret.TextField();t.text=text;t.size=42;t.textColor=0x304626;t.width=390;t.height=88;t.verticalAlign='middle';t.textAlign='center';t.touchEnabled=false;b.addChild(t);root.addChild(b);b.addEventListener(egret.TouchEvent.TOUCH_TAP,()=>{hits.push(name);refs.status.text='已完成';},this);refs[name]=b;refs[name+'Label']=t;return b;}
  refs.status=label('页面就绪',70,60);label('范围开始',70,160);
  button('first','重复目标',90,260);button('second','重复目标',90,400);label('范围结束',70,550);
  refs.number=label('余额 12',70,660);const disabled=button('disabled','禁用按钮',90,770);disabled.enabled=false;
  const hidden=button('hidden','隐藏按钮',90,900);hidden.visible=false;
  const transparent=button('transparent','透明按钮',90,1020);transparent.alpha=0;
  const secret=label('fixture-egret-secret',70,1130);secret.displayAsPassword=true;
  class ButtonSkin extends eui.Skin {constructor(){super();this.width=390;this.height=88;const bg=new eui.Rect(390,88,0xdceac8),text=new eui.Label();text.size=42;text.textColor=0x304626;text.width=390;text.height=88;text.verticalAlign='middle';text.textAlign='center';text.touchEnabled=false;this.labelDisplay=text;this.skinParts=['labelDisplay'];this.elementsContent=[bg,text];}}
  const euiButton=new eui.Button();euiButton.skinName=ButtonSkin;euiButton.label='EUI按钮';euiButton.x=90;euiButton.y=1280;euiButton.width=390;euiButton.height=88;root.addChild(euiButton);euiButton.addEventListener(egret.TouchEvent.TOUCH_TAP,()=>hits.push('eui'),this);refs.euiButton=euiButton;
  refs.frame=new egret.Sprite();refs.frame.x=620;refs.frame.y=250;refs.frame.scrollRect=new egret.Rectangle(0,0,400,100);root.addChild(refs.frame);const clipped=new egret.TextField();clipped.text='裁剪文字';clipped.y=200;clipped.size=40;refs.frame.addChild(clipped);
  refs.root=root;refs.ready=true;
 }
}
window.Main=Main;egret.registerClass(Main,'Main');if(location.search.includes('landscape'))document.querySelector('.egret-player').dataset.orientation='landscape';egret.runEgret({renderMode:'webgl'});
window.resetHits=()=>{hits.length=0;refs.status.text='页面就绪'};
window.addModal=()=>{const p=new egret.Sprite();p.graphics.beginFill(0xf0dfd0);p.graphics.drawRect(0,0,1080,1920);p.graphics.endFill();p.touchEnabled=true;p.touchChildren=false;refs.root.addChild(p);const text=new egret.TextField();text.text='弹窗覆盖';text.size=44;text.x=200;text.y=400;p.addChild(text);refs.modal=p};
window.addOpaque=()=>{const p=new egret.Shape();p.graphics.beginFill(0xffffff);p.graphics.drawRect(0,0,500,160);p.graphics.endFill();p.x=50;p.y=230;p.touchEnabled=false;refs.root.addChild(p);refs.opaque=p;};
</script>`;
const click = (patch = {}) => ({
  ...createClickTextStep("egret-click"),
  recognition: "egret",
  text: "重复目标",
  index: 2,
  ...patch,
});
export async function exerciseEgret({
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
  const original = (await state()).activeId;
  await page.evaluate(() => window.pipimao.action("new-tab"));
  const tab = (await state()).activeId,
    originalConfig = structuredClone((await state()).script.config);
  let id;
  const results = [];
  const open = async () => {
    if (!(await page.getByTestId("script-panel").count()))
      await page.getByTestId("script-toggle").click();
  };
  const load = async () => {
    id = await go(url + "/egret");
    await poll(() => read(id, "!!window.refs?.ready"));
    await delay(150);
  };
  const tree = () => page.evaluate(() => window.pipimao.inspectUiTree());
  const config = (steps, timeout = 900) => ({
    ...createDefaultScriptConfig(),
    global: {
      intervalMs: 0,
      timeoutMs: timeout,
      cycles: 1,
      onError: "continue",
    },
    steps,
  });
  const run = async (steps, expected = "completed", timeout = 900) => {
    const c = config(steps, timeout),
      started = await page.evaluate((c) => window.pipimao.startScript(c), c);
    await poll(async () => {
      const r = (await state()).script.run;
      return r?.id === started.id && !["running", "paused"].includes(r.status);
    });
    const result = (await state()).script.run;
    results.push({
      steps,
      status: result.status,
      message: result.message,
      hits: await read(id, "hits"),
    });
    if (result.status !== expected) {
      fs.writeFileSync(
        path.join(out, "egret-failure.json"),
        JSON.stringify(
          {
            results,
            tree: await tree(),
            trace: await read(id, "window.debugTrace||[]"),
          },
          null,
          2,
        ),
      );
    }
    assert.equal(result.status, expected, result.message);
    return result;
  };
  try {
    await load();
    const initial = await tree();
    assert.equal(initial.status, "ready", initial.reason);
    assert.equal(initial.truncated, false);
    assert.ok(initial.nodes.some((n) => n.text === "重复目标" && n.clickable));
    assert.ok(initial.nodes.some((n) => n.text === "余额 12"));
    assert.equal(
      JSON.stringify(initial).includes("fixture-egret-secret"),
      false,
    );
    for (const text of ["隐藏按钮", "透明按钮", "裁剪文字"])
      assert.equal(
        initial.nodes.some((n) => n.text === text),
        false,
        text,
      );
    assert.equal(
      initial.nodes.find((n) => n.text === "禁用按钮").clickable,
      false,
    );
    fs.writeFileSync(
      path.join(out, "egret-initial-tree.json"),
      JSON.stringify(initial, null, 2),
    );
    await run([click({ verifyText: "已完成" })]);
    assert.deepEqual(await read(id, "hits"), ["second"]);
    await read(id, "resetHits();true");
    await run([
      click({
        index: 0,
        appearText: "页面就绪",
        range: { mode: "between", after: "范围开始", before: "范围结束" },
      }),
    ]);
    assert.equal((await read(id, "hits")).length, 1);
    await read(id, "resetHits();true");
    await run([click({ recognition: "auto", index: 1 })]);
    assert.deepEqual(await read(id, "hits"), ["first"]);
    await read(
      id,
      "(()=>{const b=document.createElement('button');b.id='dom-hit';b.textContent='重复目标';b.onclick=()=>hits.push('dom');document.body.append(b);resetHits();return true})()",
    );
    await run([click({ recognition: "auto", index: 1 })]);
    assert.deepEqual(await read(id, "hits"), ["dom"]);
    await read(id, "resetHits();true");
    await run([click({ recognition: "egret", index: 1 })]);
    assert.deepEqual(await read(id, "hits"), ["dom"]);
    await read(id, "resetHits();true");
    await run(
      [click({ recognition: "dom", text: "页面就绪", index: 1 })],
      "failed",
      220,
    );
    assert.deepEqual(await read(id, "hits"), []);
    checks.push(
      "real Egret display tree, visible controls, password exclusion, random/range/appearance and DOM-first text clicks",
    );
    await load();
    const testPlugin = path.resolve(out, "egret-read-plugin.js");
    fs.writeFileSync(
      testPlugin,
      "const t=await api.getText({recognition:'egret',after:'范围结束'});if(!t.includes('余额 12'))throw Error('missing egret text');",
    );
    const plugin = createAdvancedStep("run-plugin", "egret-plugin");
    plugin.params.filePath = testPlugin;
    await run([plugin]);
    const compare = createAdvancedStep("compare-click", "egret-compare");
    Object.assign(compare.params, {
      recognition: "egret",
      after: "范围结束",
      before: "禁用按钮",
      operator: "eq",
      value: 12,
      trueText: "重复目标",
      falseText: "",
    });
    await run([compare]);
    assert.deepEqual(await read(id, "hits"), ["first"]);
    await read(id, "resetHits();addModal();true");
    const covered = await tree();
    assert.equal(
      covered.nodes.some((n) => n.text === "重复目标"),
      false,
    );
    await run([click()], "failed", 220);
    assert.deepEqual(await read(id, "hits"), []);
    await load();
    await read(id, "addOpaque();true");
    const opaque = await tree();
    assert.equal(opaque.nodes.filter((n) => n.text === "重复目标").length, 1);
    await run([click({ index: 1 })]);
    assert.deepEqual(await read(id, "hits"), ["second"]);
    checks.push(
      "Egret numerical branching and plugin text use the visible tree; DOM modal and opaque engine occlusion block hidden targets",
    );
    await load();
    await run([click({ text: "EUI按钮", index: 1 })]);
    assert.deepEqual(await read(id, "hits"), ["eui"]);
    await read(
      id,
      "resetHits();(()=>{const p=document.createElement('div');p.id='dom-cover';p.style.cssText='position:fixed;inset:0;background:white;z-index:999';document.body.append(p)})();true",
    );
    assert.equal((await tree()).nodes.length, 0);
    await run([click()], "failed", 220);
    assert.deepEqual(await read(id, "hits"), []);
    await load();
    await read(
      id,
      "document.querySelector('.egret-player').style.transform='rotate(180deg)';true",
    );
    await delay(60);
    await run([click({ index: 1 })], "failed");
    assert.deepEqual(await read(id, "hits"), []);
    id = await go(url + "/egret?landscape=1");
    await poll(() => read(id, "!!window.refs?.ready"));
    await delay(160);
    await read(
      id,
      "window.debugTrace=[];for(const name of ['mousedown','mouseup'])document.addEventListener(name,e=>{const h=document.querySelector('.egret-player')['egret-player'].webTouchHandler,p=h.getLocation(e);debugTrace.push({name,pageX:e.pageX,pageY:e.pageY,x:p.x,y:p.y,target:e.target.tagName})},true);refs.root.stage.addEventListener('touchTap',e=>debugTrace.push({name:'tap',x:e.stageX,y:e.stageY,text:e.target.text}),null,true);true",
    );
    await run([click({ index: 1 })]);
    assert.equal((await read(id, "hits")).length, 1);
    await load();
    await read(
      id,
      "refs.first.visible=false;setTimeout(()=>{refs.first.visible=true},250);true",
    );
    await run([click({ appearText: "范围开始", index: 2 })]);
    assert.equal((await read(id, "hits")).length, 1);
    checks.push(
      "Actual EUI Button, DOM overlay exclusion, engine orientation and delayed visibility are verified; incompatible CSS transforms are rejected before input",
    );
    await load();
    const guardTree = await tree(),
      guardNode = guardTree.nodes.find((n) => n.text === "重复目标");
    await read(id, "refs.first.x+=20;true");
    const moved = await read(
      id,
      `(${egretPage.toString()})(${JSON.stringify({ op: "arm", nonce: "guard-test", expected: { ...guardNode, documentId: guardTree.documentId } })})`,
    );
    assert.equal(moved.valid, false);
    assert.deepEqual(await read(id, "hits"), []);
    await load();
    const stale = await read(
      id,
      `(${egretPage.toString()})(${JSON.stringify({ op: "arm", nonce: "guard-test", expected: { ...guardNode, documentId: guardTree.documentId } })})`,
    );
    assert.equal(stale.valid, false);
    assert.deepEqual(await read(id, "hits"), []);
    checks.push(
      "Moved controls and snapshots from a previous document fail the immediate pre-click guard",
    );
    await load();
    await page.evaluate(() => window.pipimao.action("zoom-in"));
    await delay(150);
    await run([click()]);
    assert.deepEqual(await read(id, "hits"), ["second"]);
    await page.evaluate(() => window.pipimao.action("zoom-reset"));
    await page.evaluate(() => window.pipimao.action("mobile"));
    await poll(() => read(id, "!!window.refs?.ready"));
    await delay(180);
    await read(id, "resetHits();true");
    await run([click()]);
    assert.deepEqual(await read(id, "hits"), ["second"]);
    await page.evaluate(() => window.pipimao.action("mobile"));
    await load();
    await run(
      [
        click({ verifyText: "不会出现" }),
        click({ id: "should-not-run", index: 1 }),
      ],
      "failed",
      400,
    );
    assert.deepEqual(await read(id, "hits"), ["second"]);
    checks.push(
      "Egret native mouse/touch clicks survive zoom and mobile UA; unconfirmed postconditions halt serial execution without retry",
    );
    await load();
    await open();
    await page.getByTestId("script-ui-inspect").click();
    await page.getByTestId("ui-tree-preview").waitFor();
    assert.ok(
      (await page.getByTestId("ui-tree-preview").innerText()).includes(
        "重复目标",
      ),
    );
    await page
      .getByRole("button", { name: "关闭控件树预览", exact: true })
      .click();
    await page.getByTestId("script-record").click();
    await poll(async () => !!(await state()).script.recording);
    await delay(50);
    const current = await tree(),
      node = current.nodes.filter(
        (n) => n.text === "重复目标" && n.clickable,
      )[1];
    await evaluate(
      ({ BrowserWindow, webContents }, arg) => {
        BrowserWindow.getAllWindows()[0].focus();
        const c = webContents.fromId(arg.id);
        c.focus();
        const z = c.getZoomFactor();
        for (const type of ["mouseDown", "mouseUp"])
          c.sendInputEvent({
            type,
            button: "left",
            clickCount: 1,
            x: Math.round(arg.point.x * z),
            y: Math.round(arg.point.y * z),
          });
        return true;
      },
      { id, point: node.point },
    );
    await delay(100);
    await page.getByTestId("recording-finish").click();
    await poll(async () => (await state()).script.recording?.status, "review");
    const recorded = structuredClone((await state()).script.recording);
    assert.equal(recorded.steps.length, 2, JSON.stringify(recorded.warnings));
    assert.equal(recorded.steps[1].recognition, "auto");
    assert.equal(recorded.steps[1].index, 2);
    await page.getByLabel("录制保存方式", { exact: true }).selectOption("new");
    await page.getByTestId("recording-apply").click();
    await poll(async () => (await state()).script.recording, null);
    const replay = (await state()).script.config;
    await run(replay.steps);
    assert.deepEqual(await read(id, "hits"), ["second"]);
    await page.screenshot({ path: path.join(out, "19-egret-controls.png") });
    checks.push(
      "Egret control preview and pre-action Canvas recording map back to text steps and replay once",
    );
    const oldSettings = structuredClone((await state()).settings);
    try {
      await page.evaluate(() =>
        window.pipimao.settings({ ocrEnabled: false, aiEnabled: false }),
      );
      id = await go(url + "/ocr");
      await run([click({ text: "CONTINUE", index: 1 })], "failed", 250);
      assert.equal(await read(id, "hits"), 0);
      await page.evaluate(() => window.pipimao.settings({ ocrEnabled: true }));
      await run([click({ text: "CONTINUE", index: 1 })], "failed", 12000);
      assert.equal(await read(id, "hits"), 0);
      await run(
        [click({ text: "CONTINUE", index: 1, verifyText: "OCRDONE" })],
        "completed",
        15000,
      );
      assert.equal(await read(id, "hits"), 1);
      await page.evaluate(() =>
        window.pipimao.settings({ ocrEnabled: false, aiEnabled: true }),
      );
      await run([click({ text: "不存在", index: 1 })], "failed", 900);
      assert.equal(await read(id, "hits"), 1);
      checks.push(
        "Fixed DOM→Egret→OCR→AI order, real Windows OCR canvas click with result verification, OCR switch and unconfigured AI halt",
      );
    } finally {
      await page.evaluate((s) => window.pipimao.settings(s), oldSettings);
    }
    fs.writeFileSync(
      path.join(out, "egret-result.json"),
      JSON.stringify(
        { passed: true, version: initial.version, results, recorded },
        null,
        2,
      ),
    );
  } finally {
    const rec = (await state()).script.recording;
    if (rec)
      await page.evaluate(
        (id) => window.pipimao.recording("discard", { id }),
        rec.id,
      );
    await page.evaluate((id) => window.pipimao.stopScript(id), tab);
    await page.evaluate((id) => window.pipimao.tab("close", id), tab);
    await page.evaluate(() => window.pipimao.action("new-tab"));
    const restore = (await state()).activeId;
    await page.evaluate((c) => window.pipimao.saveScript(c), originalConfig);
    await page.evaluate((id) => window.pipimao.tab("close", id), restore);
    await page.evaluate((id) => window.pipimao.tab("activate", id), original);
  }
}
