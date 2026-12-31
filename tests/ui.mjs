import { handleNavigateFixture } from "./navigate-ui.mjs";
import { advancedFixtureHtml } from "./advanced-ui.mjs";
import { handleReloadFixture } from "./reload-ui.mjs";
import { exerciseScriptMatrix } from "./script-matrix.mjs";
import { matrixFixtureHtml } from "./script-cases.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { scriptFixtureHtml, exerciseScriptDrawer } from "./script-ui.mjs";
import { formFixtureHtml, exerciseFormScript } from "./form-ui.mjs";
import { exerciseScriptFiles } from "./script-files-ui.mjs";
import {
  ensureEgretAssets,
  handleEgretFixture,
  exerciseEgret,
} from "./egret-ui.mjs";
import { probePublicEgret } from "./egret-public-probe.mjs";
import {
  recordingFixtureHtml,
  recordingNextHtml,
  exerciseRecording,
} from "./recording-ui.mjs";
const root = process.cwd(),
  out = path.join(root, "test-results/ui");
fs.mkdirSync(out, { recursive: true });
const data = fs.mkdtempSync(path.join(out, "profile-")),
  downloads = path.join(data, "files");
const errors = [],
  checks = [];
let browser,
  ws,
  child,
  page,
  log = "",
  seq = 0;
const pending = new Map();
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(fn, expected = true, label = "condition") {
  let v;
  for (let i = 0; i < 100; i++) {
    v = await fn();
    if (typeof expected === "function" ? expected(v) : v === expected) return v;
    await delay(80);
  }
  assert.equal(v, expected, label);
}
async function freePort() {
  const s = net.createServer();
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p;
}
async function waitJson(url) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {}
    await delay(100);
  }
  throw Error("Unavailable: " + url);
}
async function evaluate(fn, arg) {
  const id = ++seq;
  const expression = `(async()=>{return (${fn.toString()})(process.mainModule.require('electron'),${JSON.stringify(arg) || "undefined"});})()`;
  const result = new Promise((resolve, reject) =>
    pending.set(id, { resolve, reject }),
  );
  ws.send(
    JSON.stringify({
      id,
      method: "Runtime.evaluate",
      params: { expression, awaitPromise: true, returnByValue: true },
    }),
  );
  return result;
}
async function launch() {
  const devPort = await freePort(),
    nodePort = await freePort();
  const env = {
    ...process.env,
    PIPIMAO_USER_DATA: data,
    PIPIMAO_DOWNLOAD_PATH: downloads,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.PIPIMAO_DEV_SERVER_URL;
  child = spawn(
    process.env.PIPIMAO_TEST_EXECUTABLE ||
      path.join(root, "node_modules/electron/dist/electron.exe"),
    [
      ...(process.env.PIPIMAO_TEST_EXECUTABLE ? [] : [root]),
      `--remote-debugging-port=${devPort}`,
      `--inspect=${nodePort}`,
    ],
    { cwd: root, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const s of [child.stdout, child.stderr])
    s.on("data", (b) => (log = (log + b.toString()).slice(-30000)));
  const nodes = await waitJson(`http://127.0.0.1:${nodePort}/json/list`);
  ws = new WebSocket(nodes[0].webSocketDebuggerUrl);
  await once(ws, "open");
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)),
      p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error || m.result?.exceptionDetails)
      p.reject(Error(JSON.stringify(m.error || m.result.exceptionDetails)));
    else p.resolve(m.result?.result?.value);
  });
  await waitJson(`http://127.0.0.1:${devPort}/json/version`);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${devPort}`);
  await poll(() => {
    page = browser
      .contexts()[0]
      .pages()
      .find((p) => p.url().startsWith("file:"));
    return !!page;
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.getByTestId("address-input").waitFor();
}
async function quit() {
  if (ws?.readyState === 1)
    await evaluate(({ BrowserWindow, dialog }) => {
      dialog.showMessageBox = async () => ({
        response: 1,
        checkboxChecked: false,
      });
      dialog.showMessageBoxSync = () => 1;
      BrowserWindow.getAllWindows().forEach((w) => w.close());
      return true;
    }).catch(() => {});
  ws?.close();
  await browser?.close().catch(() => {});
  if (child?.exitCode === null) {
    const processToClose = child;
    let timer;
    await Promise.race([
      once(processToClose, "exit"),
      new Promise((resolve) => {
        timer = setTimeout(() => {
          if (processToClose.exitCode === null) processToClose.kill();
          resolve();
        }, 5000);
      }),
    ]);
    clearTimeout(timer);
  }
}
const state = () => page.evaluate(() => window.pipimao.getState());
const action = (value) =>
  page.evaluate((value) => window.pipimao.action(value), value);
async function guestId() {
  return poll(
    () =>
      evaluate(
        ({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].contentView.children.filter(v => v.getVisible()).flatMap(v => v.webContents ? [v] : v.children).find(v => v.getVisible())?.webContents.id,
      ),
    (v) => typeof v === "number",
    "visible guest",
  );
}
const read = (id, js) =>
  evaluate(
    ({ webContents }, a) => webContents.fromId(a.id).executeJavaScript(a.js),
    { id, js },
  );
async function go(url) {
  const input = page.getByTestId("address-input");
  await input.fill(url);
  await input.press("Enter");
  // Enter starts an async renderer handler. A previous complete page (especially
  // the same URL) must not satisfy the assertions before that handler navigates.
  // App.open blurs the address input only after its navigation promise resolves.
  await poll(() => input.evaluate(el => document.activeElement !== el), true, "address navigation completed");
  await poll(async () => {
    const s = await state();
    return s.mode === "web" && !s.loading && !s.error;
  });
  const id = await guestId();
  await poll(() => read(id, "location.href"), new URL(url).href);
  await poll(() => read(id, "document.readyState"), "complete");
  return id;
}
async function menu(label) {
  await page.getByTestId("toolbar-menu").click();
  await page.getByTestId("menu-sheet").waitFor();
  await page.getByRole("button", { name: label, exact: true }).click();
}
async function fixture(req, res) {
  if (handleEgretFixture(req, res)) return;
  if (req.url === "/record" || req.url === "/record-next") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(req.url === "/record" ? recordingFixtureHtml : recordingNextHtml);
    return;
  }
  if (req.url.startsWith("/advanced")) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(advancedFixtureHtml);
    return;
  }
  if (handleNavigateFixture(req, res)) return;
  if (handleReloadFixture(req, res)) return;
  if (req.url === "/matrix" || req.url === "/local-script-page") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      matrixFixtureHtml +
        (req.url === "/local-script-page"
          ? "<script>resetMatrix({})</script>"
          : ""),
    );
    return;
  }
  if (req.url === "/forms") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(formFixtureHtml);
    return;
  }
  if (req.url === "/form-result") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(
        req.method === "POST" &&
          new URLSearchParams(body).get("payload") === "post-body" &&
          new URLSearchParams(body).get("submitter") === "ok"
          ? '<title>表单已提交</title><a href="/forms">返回测试</a>'
          : "<title>提交错误</title>",
      );
    });
    return;
  }
  if (req.url === "/script") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(scriptFixtureHtml);
    return;
  }
  if (
    req.url === "/auth" &&
    req.headers.authorization !==
      "Basic " + Buffer.from("cat:secret").toString("base64")
  ) {
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Browser fixture"' });
    res.end("Authentication required");
    return;
  }
  if (req.url === "/file") {
    res.writeHead(200, {
      "Content-Type": "text/plain",
      "Content-Disposition": 'attachment; filename="pipimao-test.txt"',
    });
    res.end("pipimao download fixture");
    return;
  }
  if (req.url === "/slow") {
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="slow.bin"',
      "Content-Length": 10485760,
    });
    const timer = setInterval(() => res.write(Buffer.alloc(65536, 42)), 80);
    res.on("close", () => clearInterval(timer));
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if(req.url==='/popup-post'){
    let body='';for await (const chunk of req)body+=chunk;
    res.end('<title>'+((req.method==='POST' && body==='answer=42')?'表单已提交':'表单错误')+'</title>');return;
  }
  if (req.url.startsWith("/second"))
    res.end(
      '<title>第二个测试页面</title><h1>第二个页面</h1><a href="/">首页</a>',
    );
  else if (req.url === "/auth")
    res.end("<title>验证成功</title><h1>已登录</h1>");
  else
    res.end(
      '<title>皮皮猫测试站</title><meta name="viewport" content="width=device-width,initial-scale=1"><h1 id="site-title">中间网页已经加载</h1><input id="site-input"><p>皮皮猫 皮皮猫 皮皮猫</p><a id="next" href="/second">下一页</a><a id="popup" href="/second" target="_blank">新标签</a><a id="file" href="/file">下载文件</a><a id="slow" href="/slow">慢速下载</a>',
    );
}
await ensureEgretAssets();
const server = http.createServer(fixture);
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = `http://127.0.0.1:${server.address().port}`;
const proxyServer = http.createServer((req, res) => {
  if (
    req.headers["proxy-authorization"] !==
    "Basic " + Buffer.from("proxy-cat:proxy-secret").toString("base64")
  ) {
    res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="Proxy fixture"' });
    res.end("Proxy credentials required");
    return;
  }
  res.setHeader("Content-Type", "text/html");
  res.end("<title>Independent proxy</title><h1>Proxy reached</h1>");
});
proxyServer.listen(0, "127.0.0.1");
await once(proxyServer, "listening");
try {
  await launch();
  await page.getByTestId("home-page").waitFor();
  assert.equal(
    (await state()).version,
    JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"))
      .version,
  );
  assert.equal(await page.getByRole("toolbar").getByRole("button").count(), 5);
  assert.equal(await page.getByTestId("script-toggle").count(), 1);
  assert.equal(await page.locator(".brand-row").count(), 0);
  assert.equal((await state()).settings.search, "baidu");
  assert.equal(
    (await state()).script.config.global.onError,
    "continue",
    "全局默认出错继续",
  );
  await page.screenshot({ path: path.join(out, "01-home.png") });
  await page.getByTestId("script-toggle").click();
  await page.getByTestId("script-panel").waitFor();
  assert.equal(await page.getByTestId("script-run").isDisabled(), true);
  await page.getByTestId("script-toggle").click();
  checks.push("mobile browser shell, five controls, right script drawer");
  let id = await go(url);
  await poll(() => read(id, "document.title"), "皮皮猫测试站");
  assert.equal(await read(id, "typeof require"), "undefined");
  assert.equal(await read(id, "typeof window.pipimao"), "undefined");
  const point = await read(
    id,
    '(()=>{const r=document.getElementById("site-input").getBoundingClientRect();return {x:Math.round(r.x+8),y:Math.round(r.y+8)}})()',
  );
  await evaluate(
    ({ BrowserWindow, webContents }, a) => {
      BrowserWindow.getAllWindows()[0].focus();
      const c = webContents.fromId(a.id);
      c.focus();
      c.sendInputEvent({
        type: "mouseDown",
        button: "left",
        clickCount: 1,
        ...a.point,
      });
      c.sendInputEvent({
        type: "mouseUp",
        button: "left",
        clickCount: 1,
        ...a.point,
      });
      return true;
    },
    { id, point },
  );
  await poll(() => read(id, "document.activeElement.id"), "site-input");
  await evaluate(
    ({ webContents }, id) => webContents.fromId(id).insertText("可以交互"),
    id,
  );
  await poll(
    () => read(id, "document.querySelector('input').value"),
    "可以交互",
  );
  const rect = await page.getByTestId("browser-stage").boundingBox(),
    bounds = await evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]
        .contentView.children.find((v) => v.getVisible())
        .getBounds(),
    );
  assert.ok(
    Math.abs(rect.width - bounds.width) <= 1 &&
      Math.abs(rect.height - bounds.height) <= 1,
  );
  assert.equal(
    Math.round(rect.width),
    await page.evaluate(() => innerWidth),
    "Web page occupies full content width",
  );
  const floating = await evaluate(({ BrowserWindow }) => {
    const children = BrowserWindow.getAllWindows()[0].contentView.children;
    const view = children.find((v) =>
      v.webContents?.getURL().startsWith("data:text/html"),
    );
    return {
      id: view.webContents.id,
      bounds: view.getBounds(),
      visible: view.getVisible(),
      topmost: children.at(-1) === view,
    };
  });
  assert.equal(floating.bounds.width, 32);
  assert.equal(floating.bounds.height, 88);
  assert.equal(floating.bounds.x, Math.round(rect.x + rect.width - 32));
  assert.equal(floating.visible, true);
  assert.equal(floating.topmost, true);
  assert.equal(
    await evaluate(
      ({ webContents }, id) =>
        webContents.fromId(id).executeJavaScript("typeof window.pipimao"),
      floating.id,
    ),
    "undefined",
  );
  await evaluate(({ BrowserWindow, webContents }, id) => {
    BrowserWindow.getAllWindows()[0].focus();
    const c = webContents.fromId(id);
    c.focus();
    for (const type of ["mouseDown", "mouseUp"])
      c.sendInputEvent({ type, button: "left", clickCount: 1, x: 16, y: 44 });
    return true;
  }, floating.id);
  await page.getByTestId("script-panel").waitFor({ timeout: 5000 });
  assert.equal(
    await evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.some((v) =>
        v.getVisible(),
      ),
    ),
    true,
  );
  await evaluate(({ BrowserWindow, webContents }, id) => {
    BrowserWindow.getAllWindows()[0].focus();
    const c = webContents.fromId(id);
    c.focus();
    for (const type of ["mouseDown", "mouseUp"])
      c.sendInputEvent({ type, button: "left", clickCount: 1, x: 16, y: 44 });
    return true;
  }, floating.id);
  await page.getByTestId("script-panel").waitFor({ state: "hidden" });
  await page.getByTestId("script-toggle").click();
  await page.getByTestId("script-panel").waitFor();
  await page.getByTestId("script-toggle").click();
  await guestId();
  assert.equal(
    await read(id, "document.querySelector('input').value"),
    "可以交互",
  );
  checks.push(
    "full-width web content with working native floating script toggle and no reserved rail",
  );
  checks.push("real page interaction, sandbox, native bounds");
  await read(id, "document.querySelector('#next').click()");
  await poll(() => read(id, "document.title"), "第二个测试页面");
  await page.getByTestId("toolbar-back").click();
  await poll(() => read(id, "document.title"), "皮皮猫测试站");
  await page.getByTestId("toolbar-forward").click();
  await poll(() => read(id, "document.title"), "第二个测试页面");
  await go(url);
  checks.push("back, forward, address navigation");
  await menu("添加书签");
  assert.equal((await state()).bookmarked, true);
  await menu("书签");
  await page.getByTestId("bookmarks-page").waitFor();
  await page
    .getByRole("button", { name: "编辑 皮皮猫测试站", exact: true })
    .click();
  await page.getByLabel("书签标题", { exact: true }).fill("我的测试书签");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await poll(
    () =>
      page
        .getByRole("button", { name: "编辑 我的测试书签", exact: true })
        .count(),
    1,
  );
  const exportFile = path.join(data, "exported-bookmarks.json"),
    importFile = path.join(data, "import-bookmarks.json");
  fs.writeFileSync(
    importFile,
    JSON.stringify({
      version: 1,
      bookmarks: [
        {
          id: "import-1",
          title: "导入测试",
          url: "https://example.com/",
          time: 123,
        },
      ],
    }),
  );
  await evaluate(
    ({ dialog }, files) => {
      global.__savedSaveDialog = dialog.showSaveDialog;
      global.__savedOpenDialog = dialog.showOpenDialog;
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: files.exportFile,
      });
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [files.importFile],
      });
      return true;
    },
    { exportFile, importFile },
  );
  await page.getByRole("button", { name: "导出 JSON", exact: true }).click();
  await poll(() => fs.existsSync(exportFile));
  assert.equal(
    JSON.parse(fs.readFileSync(exportFile, "utf8")).bookmarks[0].title,
    "我的测试书签",
  );
  await page.getByRole("button", { name: "导入 JSON", exact: true }).click();
  await poll(() => page.locator(".library-item").count(), 2);
  await page
    .getByRole("button", { name: "删除 导入测试", exact: true })
    .click();
  await poll(() => page.locator(".library-item").count(), 1);
  await evaluate(({ dialog }) => {
    dialog.showSaveDialog = global.__savedSaveDialog;
    dialog.showOpenDialog = global.__savedOpenDialog;
    return true;
  });
  checks.push("bookmark JSON import/export and record removal");
  await page.getByTestId("toolbar-back").click();
  await menu("历史");
  await page.getByTestId("history-page").waitFor({ timeout: 5000 });
  await page.getByLabel("搜索历史").fill("第二个");
  await poll(() => page.locator(".library-item").count(), 1);
  await page.getByTestId("toolbar-back").click();
  checks.push("bookmark add/edit and searchable persistent history");
  await menu("页面查找");
  await page.getByLabel("在页面中查找", { exact: true }).fill("皮皮猫");
  await poll(
    async () => (await state()).find.matches,
    (v) => v >= 3,
  );
  await page.getByLabel("下一个匹配", { exact: true }).click();
  await page.screenshot({ path: path.join(out, "02-find.png") });
  await page.getByLabel("关闭查找", { exact: true }).click();
  await action("zoom-in");
  const zoomed = await state();
  assert.equal(zoomed.tabs.find((t) => t.id === zoomed.activeId).zoom, 1.1);
  await action("zoom-reset");
  await action("mobile");
  assert.ok((await read(id, "navigator.userAgent")).includes("Mobile"));
  await action("mobile");
  await poll(() => read(id, "document.readyState"), "complete");
  checks.push("page find, isolated zoom, mobile/desktop user agent");
  await read(
    id,
    'document.cookie="account=first;path=/";localStorage.setItem("account","first")',
  );
  const original = (await state()).activeId;
  await action("new-tab");
  await page.getByTestId("home-page").waitFor();
  id = await go(url);
  assert.equal(await read(id, "localStorage.getItem('account')"), null);
  assert.equal(
    await read(id, "document.cookie.includes('account=first')"),
    false,
  );
  const second = (await state()).activeId;
  const secondGuestId = id;
  await read(
    id,
    'localStorage.setItem("account","second");document.cookie="account=second;Max-Age=86400;path=/"',
  );
  await read(id, "document.querySelector('#popup').click()");
  await poll(() => read(id, "document.title"), "第二个测试页面");
  assert.equal((await state()).activeId,second);
  assert.equal((await state()).tabs.length,2);
  assert.equal(await read(id, "localStorage.getItem('account')"), "second");
  await read(id,"window.open('/?script-popup','named-window');true");
  await poll(()=>read(id,"location.search"),"?script-popup");
  await read(id,"(()=>{const f=document.createElement('form');f.method='post';f.target='_blank';f.action='/popup-post';f.innerHTML='<input name=answer value=42>';document.body.append(f);f.submit();return true})()");
  await poll(()=>read(id,"document.title"),"表单已提交");
  assert.equal((await state()).tabs.length,2);assert.equal((await state()).activeId,second);
  await go(url);
  await action("new-tab");id=await go(url+"/second");
  await action("close-tab");
  await poll(async () => (await state()).tabs.length, 2);
  await action("reopen-tab");
  await poll(async () => (await state()).tabs.length, 3);
  id = await guestId();
  await poll(() => read(id, "document.title"), "第二个测试页面");
  await action("close-tab");
  await page.evaluate((id) => window.pipimao.tab("activate", id), original);
  id = await guestId();
  assert.equal(await read(id, "localStorage.getItem('account')"), "first");
  await read(
    id,
    'document.documentElement.style.backgroundColor="rgb(255,240,220)"',
  );
  await read(
    secondGuestId,
    'document.documentElement.style.backgroundColor="rgb(230,245,255)"',
  );
  await page.getByTestId("toolbar-windows").click();
  const firstPreview = page.getByTestId(`tab-preview-${original}`),
    secondPreview = page.getByTestId(`tab-preview-${second}`);
  await firstPreview.waitFor();
  await secondPreview.scrollIntoViewIfNeeded();
  await secondPreview.waitFor();
  await poll(() =>
    firstPreview.evaluate((i) => i.complete && i.naturalWidth > 0),
  );
  await poll(() =>
    secondPreview.evaluate((i) => i.complete && i.naturalWidth > 0),
  );
  const firstSource = await firstPreview.getAttribute("src"),
    secondSource = await secondPreview.getAttribute("src");
  assert.notEqual(firstSource, secondSource);
  const previewPixels = await evaluate(
    ({ nativeImage }, sources) =>
      sources.map((source) => {
        const image = nativeImage.createFromDataURL(source);
        return {
          size: image.getSize(),
          pixel: [...image.toBitmap().subarray(0, 4)],
        };
      }),
    [firstSource, secondSource],
  );
  assert.equal(previewPixels[0].size.width, 480);
  assert.ok(
    Math.abs(previewPixels[0].pixel[2] - 255) < 12 &&
      Math.abs(previewPixels[0].pixel[0] - 220) < 12,
  );
  assert.ok(
    Math.abs(previewPixels[1].pixel[2] - 230) < 12 &&
      Math.abs(previewPixels[1].pixel[0] - 255) < 12,
  );
  assert.equal(
    await evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.some((v) =>
        v.getVisible(),
      ),
    ),
    false,
  );
  await firstPreview.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(out, "03-tabs.png") });
  await page.getByTestId("toolbar-windows").click();
  id = await guestId();
  await read(
    id,
    'document.documentElement.style.backgroundColor="rgb(235,250,230)"',
  );
  await page.getByTestId("toolbar-windows").click();
  await page.getByTestId(`tab-preview-${original}`).waitFor();
  await poll(
    () => page.getByTestId(`tab-preview-${original}`).getAttribute("src"),
    (source) => !!source && source !== firstSource,
  );
  await page.getByTestId("toolbar-windows").click();
  checks.push(
    "real per-tab thumbnails, distinct page pixels, refresh and hidden-view preservation",
  );
  checks.push("independent tab cookies/storage, same-window link, named JS navigation, POST and manual close/reopen");
  await menu("设置");
  await page.getByTestId("settings-page").waitFor();
  assert.equal(
    await page.getByRole("switch", { name: "OCR 识别", exact: true }).count(),
    1,
  );
  await page.getByLabel("AI API 地址",{exact:true}).fill("https://ai.example.invalid/v1");
  await page.getByLabel("AI 模型名称",{exact:true}).fill("test-model");
  await page.getByLabel("AI API Key",{exact:true}).fill("test-key");
  await page.getByRole("button",{name:"保存 AI 配置",exact:true}).click();
  await poll(async()=> (await page.evaluate(()=>window.pipimao.aiConfiguration())).model,"test-model");
  assert.equal(
    await page.getByLabel("默认搜索引擎", { exact: true }).inputValue(),
    "baidu",
  );
  await page.getByLabel("默认搜索引擎", { exact: true }).selectOption("bing");
  await poll(async () => (await state()).settings.search, "bing");
  await page.getByRole("switch", { name: "下载前询问保存位置" }).click();
  await page.getByTestId("toolbar-back").click();
  await poll(async () => (await state()).settings.askDownload, false);
  id = await guestId();
  await read(id, "document.querySelector('#file').click()");
  await poll(async () => (await state()).downloads[0]?.status, "completed");
  assert.equal(
    fs.readFileSync(path.join(downloads, "pipimao-test.txt"), "utf8"),
    "pipimao download fixture",
  );
  await read(id, "document.querySelector('#slow').click()");
  await poll(async () => {
    const d = (await state()).downloads[0];
    return d?.name === "slow.bin" && d.received > 0;
  });
  let d = (await state()).downloads[0];
  await page.evaluate((id) => window.pipimao.download(id, "pause"), d.id);
  await poll(async () => (await state()).downloads[0]?.status, "paused");
  await page.evaluate((id) => window.pipimao.download(id, "resume"), d.id);
  await poll(async () => (await state()).downloads[0]?.status, "progressing");
  await page.evaluate((id) => window.pipimao.download(id, "cancel"), d.id);
  await poll(async () => (await state()).downloads[0]?.status, "cancelled");
  await menu("下载");
  await page.getByTestId("downloads-page").waitFor();
  await page.screenshot({ path: path.join(out, "04-downloads.png") });
  await page.getByTestId("toolbar-back").click();
  checks.push("download files, progress, pause/resume/cancel, settings");
  const authNavigate = page.evaluate(
    (url) => window.pipimao.navigate(url),
    url + "/auth",
  );
  await page.getByRole("dialog", { name: "网站登录" }).waitFor();
  await page.getByLabel("验证用户名").fill("cat");
  await page.getByLabel("验证密码").fill("secret");
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await authNavigate;
  id = await guestId();
  await poll(() => read(id, "document.title"), "验证成功");
  checks.push("HTTP authentication prompt");
  await page.evaluate(
    (server) =>
      window.pipimao.proxy({
        server,
        bypass: "",
        username: "proxy-cat",
        password: "proxy-secret",
      }),
    `http://127.0.0.1:${proxyServer.address().port}`,
  );
  id = await go("http://fixture.invalid/");
  await poll(() => read(id, "document.title"), "Independent proxy");
  await page.evaluate((id) => window.pipimao.tab("activate", id), second);
  assert.equal((await page.evaluate(() => window.pipimao.proxy())).server, "");
  id = await guestId();
  assert.equal(await read(id, "document.title"), "皮皮猫测试站");
  checks.push("per-space proxy routing without changing other spaces");
  await exerciseScriptDrawer({
    page,
    go,
    url,
    state,
    read,
    guestId,
    poll,
    delay,
    evaluate,
    checks,
    out,
    original,
  });
  await exerciseFormScript({
    page,
    go,
    url,
    state,
    read,
    poll,
    checks,
    out,
    delay,
  });
  await exerciseScriptMatrix({
    page,
    go,
    url,
    state,
    read,
    poll,
    delay,
    checks,
    evaluate,
    out,
  });
  await exerciseRecording({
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
  });
  await exerciseScriptFiles({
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
  });
  await exerciseEgret({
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
  });
  if (process.env.PIPIMAO_PUBLIC_EGRET_PROBE === "1")
    await probePublicEgret({
      page,
      go,
      url,
      state,
      read,
      delay,
      evaluate,
      out,
    });
  await action("private-tab");
  id = await go(url + "/second?private-only=1");
  await poll(() => read(id, "document.title"), "第二个测试页面");
  await read(id, 'localStorage.setItem("private-only","yes")');
  const privateId = (await state()).activeId;
  const privateProfile = (await state()).tabs.find(
    (t) => t.id === privateId,
  ).profile;
  await page.evaluate(() =>
    window.pipimao.proxy({
      server: "http://127.0.0.1:9999",
      bypass: "",
      username: "private-cat",
      password: "private-secret",
    }),
  );
  const history = await page.evaluate(() =>
    window.pipimao.library("history", "list"),
  );
  assert.ok(!history.some((h) => h.url.includes("private-only")));
  assert.equal(
    (await state()).tabs.find((t) => t.id === privateId).private,
    true,
  );
  await page.getByTestId("toolbar-home").click();
  await evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(360, 640),
  );
  await delay(150);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  await page.screenshot({ path: path.join(out, "05-compact-private.png") });
  checks.push("private browsing and 360px layout");
  await page.evaluate((id) => window.pipimao.tab("activate", id), second);
  await quit();
  const saved = JSON.parse(
    fs.readFileSync(path.join(data, "browser-data.json"), "utf8"),
  );
  assert.ok(!saved.tabs.some((t) => t.id === privateId));
  assert.equal(saved.proxies[privateProfile], undefined);
  assert.ok(!JSON.stringify(saved).includes("proxy-secret"));
  assert.ok(!JSON.stringify(saved).includes("private-secret"));
  assert.ok(!JSON.stringify(saved).includes("data:image"));
  assert.ok(saved.bookmarks.some((p) => p.title === "我的测试书签"));
  assert.equal(saved.settings.search, "bing");
  assert.ok(saved.downloads.some((d) => d.status === "completed"));
  assert.equal(saved.scriptConfig.steps[0].text, "点击目标");
  await launch();
  await poll(async () => (await state()).activeId, second);
  id = await guestId();
  await poll(() => read(id, "document.title"), "皮皮猫测试站");
  assert.equal(await read(id, "localStorage.getItem('account')"), "second");
  assert.equal((await state()).tabs.length, 2);
  assert.equal(
    await read(id, "document.cookie.includes('account=second')"),
    true,
  );
  assert.equal((await state()).settings.search, "bing");
  assert.equal((await state()).script.config.steps[0].text, "点击目标");
  await page.getByTestId("toolbar-menu").click();
  await poll(
    () =>
      evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].contentView.children.some((v) =>
          v.getVisible(),
        ),
      ),
    false,
  );
  await page.screenshot({ path: path.join(out, "06-menu.png") });
  await page.getByTestId("toolbar-menu").click();
  await guestId();
  checks.push(
    "restart restores tabs/settings/bookmarks/downloads/accounts; private tabs excluded",
  );
  await page.evaluate((id) => window.pipimao.tab("activate", id), original);
  id = await guestId();
  await poll(() => read(id, "document.title"), "Independent proxy");
  assert.equal(
    (await page.evaluate(() => window.pipimao.proxy())).hasPassword,
    true,
  );
  await page.evaluate((id) => window.pipimao.tab("activate", id), second);
  id = await guestId();
  checks.push(
    "HTTP proxy authentication, encrypted password restore, private proxy excluded",
  );
  await page.getByTestId("toolbar-home").click();
  await page.getByTestId("home-page").waitFor();
  await page.getByTestId("toolbar-back").click();
  id = await guestId();
  await poll(() => read(id, "document.title"), "皮皮猫测试站");
  await evaluate(({ dialog }) => {
    global.__savedDialog = dialog.showMessageBox;
    dialog.showMessageBox = async (_win, options) => {
      global.__lastPermission = options.message;
      return { response: 2, checkboxChecked: false };
    };
    return true;
  });
  assert.equal(await read(id, "Notification.requestPermission()"), "granted");
  assert.ok((await evaluate(() => global.__lastPermission)).includes(url));
  await evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({
      response: 1,
      checkboxChecked: false,
    });
    return true;
  });
  await page.evaluate(() => window.pipimao.clearData("permissions"));
  await evaluate(({ dialog }) => {
    dialog.showMessageBox = global.__savedDialog;
    return true;
  });
  checks.push(
    "home returns to page, permission requests include origin, permission reset",
  );
  await evaluate(({ dialog }) => {
    global.__savedSyncDialog = dialog.showMessageBoxSync;
    dialog.showMessageBoxSync = () => 0;
    return true;
  });
  await evaluate(
    ({ webContents }, id) =>
      webContents
        .fromId(id)
        .executeJavaScript(
          'window.onbeforeunload=e=>{e.preventDefault();e.returnValue=""};true',
          true,
        ),
    id,
  );
  const point2 = await read(
    id,
    '(()=>{const r=document.querySelector("input").getBoundingClientRect();return {x:Math.round(r.x+5),y:Math.round(r.y+5)}})()',
  );
  await evaluate(
    ({ BrowserWindow, webContents }, arg) => {
      BrowserWindow.getAllWindows()[0].focus();
      const c = webContents.fromId(arg.id);
      c.focus();
      for (const type of ["mouseDown", "mouseUp"])
        c.sendInputEvent({ type, button: "left", clickCount: 1, ...arg.point });
      return true;
    },
    { id, point: point2 },
  );
  const count = (await state()).tabs.length;
  await page.evaluate((id) => window.pipimao.tab("close", id), second);
  assert.equal((await state()).tabs.length, count);
  await read(id, "window.onbeforeunload=null");
  await evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = global.__savedSyncDialog;
    return true;
  });
  await evaluate(({ webContents }, id) => {
    webContents.fromId(id).forcefullyCrashRenderer();
    return true;
  }, id);
  await page.getByTestId("error-page").waitFor();
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  id = await guestId();
  await poll(() => read(id, "document.title"), "皮皮猫测试站");
  assert.equal(await read(id, "localStorage.getItem('account')"), "second");
  checks.push(
    "beforeunload cancellation preserves tab, renderer crash recovers session",
  );
  const input = page.getByTestId("address-input");
  await input.fill("javascript:alert(1)");
  await input.press("Enter");
  await page.getByRole("alert").waitFor();
  await page.getByRole("button", { name: "关闭提示" }).click();
  await evaluate(({ BrowserWindow }) => {
    const c = BrowserWindow.getAllWindows()[0].webContents;
    c.focus();
    c.sendInputEvent({ type: "keyDown", keyCode: "H", modifiers: ["control"] });
    c.sendInputEvent({ type: "keyUp", keyCode: "H", modifiers: ["control"] });
    return true;
  });
  await page.getByTestId("history-page").waitFor({ timeout: 5000 });
  await page.getByTestId("toolbar-back").click();
  await evaluate(({ BrowserWindow }) => {
    const c = BrowserWindow.getAllWindows()[0].webContents;
    c.focus();
    c.sendInputEvent({ type: "keyDown", keyCode: "J", modifiers: ["control"] });
    c.sendInputEvent({ type: "keyUp", keyCode: "J", modifiers: ["control"] });
    return true;
  });
  await page.getByTestId("downloads-page").waitFor({ timeout: 5000 });
  await page.getByTestId("toolbar-back").click();
  assert.deepEqual(errors, []);
  checks.push("unsafe scheme rejected and zero renderer errors");
  fs.writeFileSync(
    path.join(out, "result.json"),
    JSON.stringify(
      { passed: true, checks, pageErrors: errors, profile: data },
      null,
      2,
    ),
  );
  console.log(
    "Browser integration passed: " + checks.length + " groups. " + out,
  );
} catch (error) {
  fs.writeFileSync(path.join(out, "process.log"), log);
  if (page)
    await page
      .screenshot({ path: path.join(out, "failure.png") })
      .catch(() => {});
  throw error;
} finally {
  await quit();
  server.closeAllConnections();
  server.close();
  proxyServer.closeAllConnections();
  proxyServer.close();
}
