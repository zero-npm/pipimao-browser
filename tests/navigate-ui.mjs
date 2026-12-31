import assert from "node:assert/strict";
import path from "node:path";
import {
  createNavigateUrlStep,
  createClickTextStep,
  createReloadPageStep,
  createDefaultScriptConfig,
  createSubmitFormStep,
  createFormInput,
} from "../src/shared/scripts.ts";
import { searchHomepages } from "../src/shared/navigation.ts";
const make = (n, title, options = {}) => {
  const id = "NU-" + String(n).padStart(3, "0"),
    target = "/nav-case/" + id + "/target?mode=" + (options.mode || "normal");
  const navigate = {
    ...createNavigateUrlStep("navigate"),
    url: target,
    ...options.step,
  };
  const after = { ...createClickTextStep("after-nav"), text: "跳转后点击" };
  const form = {
    ...createSubmitFormStep("submit-after-nav"),
    text: "跳转后提交",
    inputs: [{ ...createFormInput(1), value: "fixture-user" }],
  };
  let steps = options.only
    ? [navigate]
    : options.form
      ? [navigate, form]
      : options.reload
        ? [navigate, createReloadPageStep("reload-after-nav"), after]
        : [navigate, after];
  if (options.before)
    steps = [
      { ...createClickTextStep("before-nav"), text: "跳转前点击" },
      ...steps,
    ];
  return {
    id,
    title,
    phase: "navigate",
    config: {
      ...createDefaultScriptConfig(),
      global: {
        intervalMs: 0,
        timeoutMs: 1800,
        cycles: 1,
        onError: "stop",
        ...options.global,
      },
      steps,
    },
    ...options,
    expected: {
      status: "completed",
      nativeCalls: 1,
      loads: options.reload ? 3 : options.fresh ? 1 : 2,
      hits: options.only || options.form ? 0 : 1,
      submits: options.form ? 1 : 0,
      ...options.expected,
    },
  };
};
export const navigateCases = [
  make(1, "相对根路径导航完成后点击"),
  make(2, "完整HTTP网址", { kind: "absolute" }),
  make(3, "无协议本地域名", { kind: "domain" }),
  make(4, "./相对路径", { kind: "dot" }),
  make(5, "../相对路径", { kind: "parent" }),
  make(6, "查询参数导航", { kind: "query" }),
  make(7, "同文档中文锚点完成不挂起", {
    kind: "fragment",
    expected: { loads: 1 },
  }),
  make(8, "协议相对地址", { kind: "protocol-relative" }),
  make(9, "留空打开所选搜索引擎首页（离线映射）", { kind: "homepage" }),
  make(10, "空白网址按留空处理（离线映射）", { kind: "homepage-space" }),
  make(11, "跳转前显式等待150ms", { step: { delayMs: 150 }, minDelay: 130 }),
  make(12, "等待中停止不派发", {
    step: { delayMs: 800 },
    stop: "delay",
    expected: { status: "stopped", nativeCalls: 0, loads: 1, hits: 0 },
  }),
  make(13, "慢页面加载结束才点击", { mode: "slow" }),
  make(14, "加载超时不继续且不重试", {
    mode: "slow",
    global: { timeoutMs: 180 },
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make(15, "加载中停止后不点击", {
    mode: "slow",
    stop: "loading",
    expected: { status: "stopped", loads: 1, hits: 0 },
  }),
  make(16, "HTTP500不执行后续", {
    mode: "http500",
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make(17, "网络错误不重复派发", {
    mode: "network",
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make(18, "服务器重定向完成后继续", { mode: "redirect" }),
  make(19, "切换标签仍进入绑定标签", { mode: "slow", switchTab: true }),
  make(20, "手动导航取消当前脚本", {
    mode: "slow",
    stop: "navigate",
    expected: { status: "stopped", loads: 1, hits: 0 },
  }),
  make(21, "全新浏览器首页通过界面运行", { fresh: true, only: true }),
  make(22, "从错误页恢复进入网址", { recover: true }),
  make(23, "已有标签首页可开始导航", { home: true }),
  make(24, "新增进入网址、摘要、编辑保存取消", { editor: true }),
  make(25, "跳转后刷新再点击", { reload: true }),
  make(26, "跳转后继续提交表单", { form: true }),
  make(27, "同网址进入完成不挂起", { kind: "same", expected: { loads: null } }),
  make(28, "先点击、留空继承全局间隔", {
    before: true,
    global: { intervalMs: 120 },
    minDelay: 100,
  }),
  make(29, "显式0覆盖本项前全局间隔", {
    before: true,
    step: { delayMs: 0 },
    global: { intervalMs: 120 },
  }),
  make(30, "循环每轮进入一次", {
    only: true,
    global: { cycles: 2 },
    expected: { nativeCalls: 2, loads: 3, hits: 0 },
  }),
  make(31, "禁用进入网址项不跳转", {
    step: { enabled: false },
    expected: { nativeCalls: 0, loads: 1, hits: 1 },
  }),
  make(32, "单项测试仅执行进入网址一次", {
    single: true,
    global: { cycles: 4 },
    expected: { hits: 0 },
  }),
  make(33, "未保存内容选择留下则不跳转", {
    mode: "blocked",
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make(34, "未保存内容选择离开可跳转", { mode: "allowed" }),
];
export function handleNavigateFixture(req, res) {
  const u = new URL(req.url, "http://fixture.invalid");
  if (u.pathname === "/nav-check") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<title>网址测试检查</title>");
    return true;
  }
  if (!u.pathname.startsWith("/nav-case/")) return false;
  const [, , key, stage] = u.pathname.split("/"),
    mode = u.searchParams.get("mode");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (stage === "error" || (stage === "target" && mode === "network")) {
    req.socket.destroy();
    return true;
  }
  if (stage === "target" && mode === "http500") {
    res.statusCode = 500;
    res.end("<title>HTTP500</title>");
    return true;
  }
  if (stage === "target" && mode === "redirect") {
    res.writeHead(302, { Location: "/nav-case/" + key + "/landing" });
    res.end();
    return true;
  }
  const keyJs = JSON.stringify(key).replaceAll("<", "\\u003c"),
    stageJs = JSON.stringify(stage),
    at = Date.now();
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>进入网址测试</title><h1>${stage}</h1><input id="activation"><button id="after">跳转后点击</button><button id="before">跳转前点击</button><form><input name="user" value="原值"><input type="hidden" name="token" value="保留"><button>跳转后提交</button></form><script>(()=>{const key=${keyJs},stage=${stageJs},p='nav:'+key+':';sessionStorage.setItem(p+'loads',String(Number(sessionStorage.getItem(p+'loads')||0)+1));document.getElementById('after').onclick=()=>{sessionStorage.setItem(p+'hits',String(Number(sessionStorage.getItem(p+'hits')||0)+1));sessionStorage.setItem(p+'clickStage',stage)};document.getElementById('before').onclick=()=>sessionStorage.setItem(p+'before',String(Date.now()));document.forms[0].onsubmit=e=>{e.preventDefault();sessionStorage.setItem(p+'submits',String(Number(sessionStorage.getItem(p+'submits')||0)+1));sessionStorage.setItem(p+'formUser',document.forms[0].elements.user.value)};window.navStage=stage;window.navRequestAt=${at};})()</script>`;
  if (stage === "target" && mode === "slow")
    setTimeout(() => {
      if (!res.destroyed) res.end(html);
    }, 600);
  else res.end(html);
  return true;
}
export async function runNavigateCase(ctx, c) {
  const { page, go, url, state, read, poll, delay, evaluate, out } = ctx;
  const initial = await go(url + "/nav-case/" + c.id + "/start"),
    parentTab = (await state()).activeId;
  await read(
    initial,
    "document.cookie='navIdentity=fixture;path=/';localStorage.setItem('navIdentity','fixture')",
  );
  const target = "/nav-case/" + c.id + "/target?mode=" + (c.mode || "normal"),
    start = "/nav-case/" + c.id + "/start";
  const config = structuredClone(c.config),
    step = config.steps.find((s) => s.type === "navigate-url");
  if (c.kind === "absolute") step.url = url + target;
  if (c.kind === "domain") step.url = new URL(url).host + target;
  if (c.kind === "dot") step.url = "./target?mode=normal";
  if (c.kind === "parent") step.url = "../" + c.id + "/target?mode=normal";
  if (c.kind === "query") step.url = "?mode=normal&marker=one";
  if (c.kind === "fragment") step.url = "#目标";
  if (c.kind === "protocol-relative")
    step.url = "//" + new URL(url).host + target;
  if (c.kind === "homepage" || c.kind === "homepage-space")
    step.url = c.kind === "homepage" ? "" : "  ";
  if (c.kind === "same") step.url = url + start;
  let actual,
    targetWC = initial,
    tab = parentTab,
    other = null,
    newTab = null;
  try {
    if (c.recover) {
      await page.evaluate(
        (address) => window.pipimao.navigate(address),
        url + "/nav-case/" + c.id + "/error",
      );
      await poll(async () => !!(await state()).error);
    }
    if (c.home) await page.evaluate(() => window.pipimao.action("home"));
    if (c.fresh) {
      await page.evaluate(() => window.pipimao.action("new-tab"));
      newTab = (await state()).activeId;
      tab = newTab;
      step.url = url + target;
    }
    await evaluate(
      ({ app, webContents }, a) => {
        global.__navCapturedId = null;
        const install = (wc) => {
          global.__navCapturedId = wc.id;
          wc.__navOriginalLoad = wc.loadURL;
          wc.__navCalls = [];
          wc.loadURL = function (address) {
            wc.__navCalls.push(address);
            const mapped = a.homeSites.includes(address)
              ? a.localHome
              : address;
            return wc.__navOriginalLoad.call(wc, mapped);
          };
        };
        if (a.fresh) {
          global.__navCreateListener = (_event, wc) => install(wc);
          app.once("web-contents-created", global.__navCreateListener);
        } else install(webContents.fromId(a.id));
        return true;
      },
      {
        id: initial,
        fresh: !!c.fresh,
        homeSites: Object.values(searchHomepages),
        localHome: url + "/nav-case/" + c.id + "/home",
      },
    );
    if (c.mode === "blocked" || c.mode === "allowed") {
      await evaluate(
        ({ dialog }, choice) => {
          global.__navSavedDialog = dialog.showMessageBoxSync;
          dialog.showMessageBoxSync = () => choice;
          return true;
        },
        c.mode === "allowed" ? 1 : 0,
      );
      const point = await read(
        targetWC,
        "(()=>{const r=document.getElementById('activation').getBoundingClientRect();return {x:Math.round(r.x+5),y:Math.round(r.y+5)}})()",
      );
      await evaluate(
        ({ webContents }, a) => {
          const wc = webContents.fromId(a.id);
          wc.focus();
          for (const type of ["mouseDown", "mouseUp"])
            wc.sendInputEvent({
              type,
              button: "left",
              clickCount: 1,
              ...a.point,
            });
          return true;
        },
        { id: targetWC, point },
      );
      await read(targetWC, "window.onbeforeunload=()=>'';true");
    }
    const begin = Date.now(),
      oldRun = (await state()).script.run?.id;
    if (c.fresh) {
      await page.evaluate((value) => window.pipimao.saveScript(value), config);
      await page.getByTestId("script-toggle").click();
      await page.getByTestId("script-panel").waitFor();
      assert.equal(await page.getByTestId("script-run").isEnabled(), true);
      await page.getByTestId("script-run").click();
    } else
      await page.evaluate(
        ({ config, stepId }) => window.pipimao.startScript(config, stepId),
        { config, stepId: c.single ? "navigate" : undefined },
      );
    if (c.fresh)
      targetWC = await poll(
        () => evaluate(() => global.__navCapturedId),
        (value) => typeof value === "number",
      );
    if (c.switchTab) {
      await page.evaluate(() => window.pipimao.action("new-tab"));
      other = (await state()).activeId;
      await poll(async () => {
        try {
          return await read(
            targetWC,
            `Number(sessionStorage.getItem('nav:${c.id}:loads'))>=2`,
          );
        } catch {
          return false;
        }
      });
      await page.evaluate((id) => window.pipimao.tab("activate", id), tab);
    }
    if (c.stop) {
      if (c.stop === "delay") await delay(50);
      else
        await poll(
          () =>
            evaluate(
              ({ webContents }, id) => webContents.fromId(id).__navCalls.length,
              targetWC,
            ),
          1,
        );
      if (c.stop === "navigate") await go(url + "/nav-check");
      else await page.evaluate((id) => window.pipimao.stopScript(id), tab);
    }
    await poll(async () => {
      const run = (await state()).script.run;
      return run && run.id !== oldRun && run.status !== "running";
    });
    const result = (await state()).script.run;
    const calls = await evaluate(
        ({ webContents }, id) => webContents.fromId(id).__navCalls,
        targetWC,
      ),
      ownCalls = calls.filter((address) => address !== url + "/nav-check");
    const probe = `(()=>{const p='nav:${c.id}:';return {loads:Number(sessionStorage.getItem(p+'loads')||0),hits:Number(sessionStorage.getItem(p+'hits')||0),submits:Number(sessionStorage.getItem(p+'submits')||0),clickStage:sessionStorage.getItem(p+'clickStage'),before:Number(sessionStorage.getItem(p+'before')||0),requestAt:window.navRequestAt||0,formUser:sessionStorage.getItem(p+'formUser'),cookie:document.cookie.includes('navIdentity=fixture'),storage:localStorage.getItem('navIdentity'),pathname:location.pathname,hash:location.hash,search:location.search}})()`;
    let metrics;
    try {
      metrics = await read(targetWC, probe);
    } catch {
      await go(url + "/nav-check");
      metrics = await read(targetWC, probe);
    }
    actual = {
      status: result.status,
      nativeCalls: ownCalls.length,
      requested: ownCalls,
      effectiveConfig: config,
      ...metrics,
    };
    assert.equal(result.status, c.expected.status, "导航状态");
    assert.equal(ownCalls.length, c.expected.nativeCalls, "导航派发次数");
    if (c.expected.loads !== null)
      assert.equal(metrics.loads, c.expected.loads, "真实文档加载数");
    assert.equal(metrics.hits, c.expected.hits, "后续点击数");
    assert.equal(metrics.submits, c.expected.submits, "后续表单提交数");
    if (c.expected.status === "completed") {
      if (c.kind?.startsWith("homepage"))
        assert.equal(
          ownCalls[0],
          searchHomepages[(await state()).settings.search],
        );
      else if (c.kind === "fragment")
        assert.equal(decodeURIComponent(metrics.hash), "#目标");
      else if (c.kind === "query")
        assert.equal(new URLSearchParams(metrics.search).get("marker"), "one");
      if (c.expected.hits && c.expected.nativeCalls)
        assert.equal(
          metrics.clickStage,
          ["fragment", "query", "same"].includes(c.kind)
            ? "start"
            : c.kind?.startsWith("homepage")
              ? "home"
              : c.mode === "redirect"
                ? "landing"
                : "target",
          "点击必须发生在导航后的目标文档",
        );
      if (!c.fresh) {
        assert.equal(metrics.cookie, true);
        assert.equal(metrics.storage, "fixture");
      } else {
        assert.equal(metrics.cookie, false);
        assert.equal(metrics.storage, null);
      }
      if (c.form) assert.equal(metrics.formUser, "fixture-user");
      if (c.minDelay)
        assert.ok(
          metrics.requestAt - (metrics.before || begin) >= c.minDelay,
          "跳转前等待",
        );
      if (c.id === "NU-029")
        assert.equal(
          result.logs.filter((l) => l.message.includes("等待 120 毫秒")).length,
          1,
          "只有跳转后的普通步骤使用全局间隔",
        );
    }
    if (c.editor) {
      await page.getByTestId("script-toggle").click();
      await page.getByTestId("script-add-type").selectOption("navigate-url");
      await page.getByTestId("script-add").click();
      assert.equal(
        await page
          .getByRole("heading", { name: "添加进入网址", exact: true })
          .count(),
        1,
      );
      await page.getByLabel("目标网址 3", { exact: true }).fill("/next");
      await page.getByLabel("跳转前等待 3", { exact: true }).fill("120");
      await page.getByTestId("script-editor-save").click();
      await page.getByTestId("script-editor").waitFor({ state: "hidden" });
      const saved = (await state()).script.config.steps.at(-1);
      assert.equal(saved.url, "/next");
      assert.equal(saved.delayMs, 120);
      await page
        .getByRole("button", { name: "编辑脚本项 3", exact: true })
        .click();
      await page.screenshot({ path: path.join(out, "11-navigate-editor.png") });
      await page.getByLabel("目标网址 3", { exact: true }).fill("/discard");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal((await state()).script.config.steps.at(-1).url, "/next");
      await page.getByTestId("script-toggle").click();
      actual.editorCreated = true;
    }
    return actual;
  } catch (error) {
    error.message += `; actual=${JSON.stringify(actual ?? {})}`;
    throw error;
  } finally {
    if (c.mode === "blocked" || c.mode === "allowed") {
      await read(targetWC, "window.onbeforeunload=null;true").catch(() => {});
      await evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = global.__navSavedDialog;
        delete global.__navSavedDialog;
        return true;
      });
    }
    await evaluate(({ app, webContents }) => {
      if (global.__navCreateListener) {
        app.removeListener("web-contents-created", global.__navCreateListener);
        delete global.__navCreateListener;
      }
      const wc = webContents.fromId(global.__navCapturedId);
      if (wc && !wc.isDestroyed() && wc.__navOriginalLoad) {
        wc.loadURL = wc.__navOriginalLoad;
        delete wc.__navOriginalLoad;
        delete wc.__navCalls;
      }
      delete global.__navCapturedId;
      return true;
    });
    if (other)
      await page.evaluate((id) => window.pipimao.tab("close", id), other);
    if (newTab) {
      await page.evaluate((id) => window.pipimao.tab("close", id), newTab);
      await page.evaluate(
        (id) => window.pipimao.tab("activate", id),
        parentTab,
      );
    }
  }
}
