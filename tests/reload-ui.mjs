import assert from "node:assert/strict";
import path from "node:path";
import {
  createReloadPageStep,
  createClickTextStep,
  createDefaultScriptConfig,
} from "../src/shared/scripts.ts";
const make = (id, options = {}) => {
  const reload = { ...createReloadPageStep("reload"), ...options.step };
  const next = { ...createClickTextStep("after"), text: "刷新后点击" };
  const config = {
    ...createDefaultScriptConfig(),
    global: {
      intervalMs: 0,
      timeoutMs: 1800,
      cycles: 1,
      onError: "stop",
      ...options.global,
    },
    steps: options.beforeClick
      ? [{ ...createClickTextStep("before"), text: "刷新前点击" }, reload, next]
      : options.reloadOnly
        ? [reload]
        : [reload, next],
  };
  return {
    id: "RL-" + id,
    title: options.title,
    phase: "reload",
    config,
    mode: options.mode || "normal",
    stop: options.stop,
    switchTab: options.switchTab,
    stepId: options.single ? "reload" : undefined,
    home: options.home,
    expected: {
      status: "completed",
      nativeCalls: 1,
      loads: 2,
      hits: 1,
      ...options.expected,
    },
    minDelay: options.minDelay,
  };
};
export const reloadCases = [
  make("001", { title: "留空等待时间刷新一次后继续点击" }),
  make("002", { title: "显式0立即刷新", step: { delayMs: 0 } }),
  make("003", {
    title: "首项刷新前等待150ms",
    step: { delayMs: 150 },
    minDelay: 130,
  }),
  make("004", {
    title: "刷新前等待中停止不派发",
    step: { delayMs: 800 },
    stop: "delay",
    expected: { status: "stopped", nativeCalls: 0, loads: 1, hits: 0 },
  }),
  make("005", { title: "等待主页面延迟响应后才继续", mode: "slow" }),
  make("006", {
    title: "刷新超时不执行下一项",
    mode: "slow",
    global: { timeoutMs: 180 },
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make("007", {
    title: "刷新加载中停止不执行下一项",
    mode: "slow",
    stop: "loading",
    expected: { status: "stopped", loads: 1, hits: 0 },
  }),
  make("008", {
    title: "刷新后HTTP500不继续",
    mode: "http500",
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make("009", {
    title: "刷新网络错误不重试和继续",
    mode: "network",
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make("010", { title: "刷新重定向完成后继续", mode: "redirect" }),
  make("011", { title: "子框架失败不误判主页面失败", mode: "subframe" }),
  make("012", {
    title: "切换标签后仍刷新绑定标签",
    mode: "slow",
    switchTab: true,
  }),
  make("013", {
    title: "手动导航取消刷新",
    mode: "slow",
    stop: "navigate",
    expected: { status: "stopped", loads: 1, hits: 0 },
  }),
  make("014", { title: "先点击后刷新再点击顺序连续", beforeClick: true }),
  make("015", {
    title: "留空继承前一步全局间隔",
    beforeClick: true,
    global: { intervalMs: 120 },
    minDelay: 100,
  }),
  make("016", {
    title: "显式0覆盖全局间隔而不额外等待",
    beforeClick: true,
    step: { delayMs: 0 },
    global: { intervalMs: 120 },
  }),
  make("017", {
    title: "显式等待覆盖前置全局间隔",
    beforeClick: true,
    step: { delayMs: 150 },
    global: { intervalMs: 0 },
    minDelay: 130,
  }),
  make("018", {
    title: "多轮刷新每轮一次",
    reloadOnly: true,
    global: { cycles: 2 },
    expected: { nativeCalls: 2, loads: 3, hits: 0 },
  }),
  make("019", {
    title: "单项测试忽略全局多轮且不点其他步骤",
    single: true,
    global: { cycles: 4 },
    expected: { loads: 2, hits: 0 },
  }),
  make("020", {
    title: "禁用刷新项跳过且仍执行下一项",
    step: { enabled: false },
    expected: { nativeCalls: 0, loads: 1, hits: 1 },
  }),
  make("021", {
    title: "首页拒绝刷新脚本",
    home: true,
    expected: { status: "rejected", nativeCalls: 0, loads: 1, hits: 0 },
  }),
  make("022", {
    title: "保留页面未保存内容时刷新失败",
    mode: "block",
    expected: { status: "failed", loads: 1, hits: 0 },
  }),
  make("023", { title: "用户同意离开后刷新继续", mode: "allow" }),
  make("024", { title: "刷新类型新增、编辑保存取消和摘要" }),
];
const requests = new Map();
export function handleReloadFixture(req, res) {
  const u = new URL(req.url, "http://fixture.invalid");
  if (u.pathname === "/reload-check") {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<title>刷新检查页</title>");
    return true;
  }
  if (u.pathname === "/reload-subframe-error") {
    res.writeHead(500, { "Content-Type": "text/html" });
    res.end("child error");
    return true;
  }
  if (!u.pathname.startsWith("/reload-case/")) return false;
  const key = u.pathname.split("/")[2],
    mode = u.searchParams.get("mode"),
    n = (requests.get(key) || 0) + 1;
  requests.set(key, n);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (n > 1 && mode === "network") {
    req.socket.destroy();
    return true;
  }
  if (n > 1 && mode === "http500") {
    res.statusCode = 500;
    res.end("<title>HTTP500</title>");
    return true;
  }
  if (n === 2 && mode === "redirect") {
    res.writeHead(302, { Location: "/reload-case/" + key + "/landing" });
    res.end();
    return true;
  }
  const requestedAt = Date.now(),
    safe = JSON.stringify(key).replaceAll("<", "\\u003c");
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>刷新测试</title><h1>刷新网页测试</h1><input id="activation"><button id="after">刷新后点击</button><button id="before">刷新前点击</button><p>请求${n}</p>${mode === "subframe" ? '<iframe src="/reload-subframe-error"></iframe>' : ""}<script>(()=>{const key=${safe};const prefix='reload:'+key+':';sessionStorage.setItem(prefix+'loads',String(Number(sessionStorage.getItem(prefix+'loads')||0)+1));document.getElementById('after').addEventListener('click',()=>sessionStorage.setItem(prefix+'hits',String(Number(sessionStorage.getItem(prefix+'hits')||0)+1)));document.getElementById('before').addEventListener('click',()=>sessionStorage.setItem(prefix+'before',String(Date.now())));window.reloadRequestAt=${requestedAt};})()</script>`;

  if (n > 1 && mode === "slow")
    setTimeout(() => {
      if (!res.destroyed) res.end(html);
    }, 600);
  else res.end(html);
  return true;
}
export async function runReloadCase(
  { page, go, url, state, read, poll, delay, evaluate, out },
  c,
) {
  const key = c.id,
    target = await go(url + "/reload-case/" + key + "?mode=" + c.mode),
    tab = (await state()).activeId;
  await read(
    target,
    "document.cookie='reloadIdentity=fixture;path=/';localStorage.setItem('reloadIdentity','fixture')",
  );
  await evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id);
    wc.__testReloadOriginal = wc.reload;
    wc.__testReloadCount = 0;
    wc.reload = function () {
      wc.__testReloadCount++;
      return wc.__testReloadOriginal.call(wc);
    };
    return true;
  }, target);
  let other = null,
    result,
    actual;
  try {
    if (c.mode === "block" || c.mode === "allow") {
      await evaluate(
        ({ dialog }, choice) => {
          global.__reloadSavedDialog = dialog.showMessageBoxSync;
          dialog.showMessageBoxSync = () => choice;
          return true;
        },
        c.mode === "allow" ? 1 : 0,
      );
      const point = await read(
        target,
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
        { id: target, point },
      );
      await read(target, "window.onbeforeunload=()=>{return ''};true");
    }
    if (c.home) await page.evaluate(() => window.pipimao.action("home"));
    const begin = Date.now();
    let rejection = "";
    try {
      await page.evaluate(
        ({ config, stepId }) => window.pipimao.startScript(config, stepId),
        { config: c.config, stepId: c.stepId },
      );
    } catch (e) {
      rejection = e.message;
    }
    if (c.home) {
      assert.ok(rejection);
      result = { status: "rejected", logs: [] };
    } else {
      if (c.switchTab) {
        await page.evaluate(() => window.pipimao.action("new-tab"));
        other = (await state()).activeId;
        await poll(async () => {
          try {
            return await read(
              target,
              `Number(sessionStorage.getItem('reload:${key}:loads'))>=2`,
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
                ({ webContents }, id) =>
                  webContents.fromId(id).__testReloadCount,
                target,
              ),
            1,
          );
        if (c.stop === "navigate") await go(url + "/reload-check");
        else await page.evaluate((id) => window.pipimao.stopScript(id), tab);
      }
      await poll(async () => {
        const r = (await state()).script.run;
        return r && r.status !== "running";
      });
      result = (await state()).script.run;
    }
    const calls = await evaluate(
      ({ webContents }, id) => webContents.fromId(id).__testReloadCount,
      target,
    );
    let metrics;
    const probe = `(()=>({loads:Number(sessionStorage.getItem('reload:${key}:loads')||0),hits:Number(sessionStorage.getItem('reload:${key}:hits')||0),before:Number(sessionStorage.getItem('reload:${key}:before')||0),requestedAt:window.reloadRequestAt||0,cookie:document.cookie.includes('reloadIdentity=fixture'),storage:localStorage.getItem('reloadIdentity')}))()`;
    try {
      metrics = await read(target, probe);
    } catch {
      await go(url + "/reload-check");
      metrics = await read(target, probe);
    }
    actual = {
      status: result.status,
      nativeCalls: calls,
      ...metrics,
      message: result.message,
    };
    assert.equal(actual.status, c.expected.status, "刷新执行状态");
    assert.equal(calls, c.expected.nativeCalls, "原生刷新派发次数");
    assert.equal(metrics.loads, c.expected.loads, "实际加载次数");
    assert.equal(metrics.hits, c.expected.hits, "后续点击次数");
    if (c.minDelay)
      assert.ok(
        metrics.requestedAt - (metrics.before || begin) >= c.minDelay,
        "刷新前等待时间",
      );
    if (c.id === "RL-016")
      assert.ok(
        !result.logs.some(
          (l) =>
            l.message.includes("等待 120 毫秒") && l !== result.logs.at(-1),
        ) ||
          result.logs.filter((l) => l.message.includes("等待 120 毫秒"))
            .length === 1,
        "仅刷新后的普通步骤使用全局间隔",
      );
    if (c.expected.status === "completed") {
      assert.equal(metrics.cookie, true);
      assert.equal(metrics.storage, "fixture");
    }
    if (c.id === "RL-001") {
      await page.getByTestId("script-toggle").click();
      await page
        .getByRole("button", { name: "编辑脚本项 1", exact: true })
        .click();
      await page.screenshot({ path: path.join(out, "10-reload-editor.png") });
      await page.getByRole("button", { name: "取消", exact: true }).click();
      await page.getByTestId("script-toggle").click();
    }
    if (c.id === "RL-024") {
      await page.getByTestId("script-toggle").click();
      await page.getByTestId("script-add-type").selectOption("reload-page");
      await page.getByTestId("script-add").click();
      assert.equal(
        await page
          .getByRole("heading", { name: "添加刷新网页", exact: true })
          .count(),
        1,
      );
      await page.getByLabel("刷新前等待 3", { exact: true }).fill("120");
      await page.getByTestId("script-editor-save").click();
      await page.getByTestId("script-editor").waitFor({ state: "hidden" });
      const saved = (await state()).script.config.steps.at(-1);
      assert.equal(saved.type, "reload-page");
      assert.equal(saved.delayMs, 120);
      assert.ok(
        (
          await page.getByTestId(`script-step-${saved.id}`).innerText()
        ).includes("等待 120 ms"),
      );
      await page
        .getByRole("button", { name: "编辑脚本项 3", exact: true })
        .click();
      await page.getByLabel("刷新前等待 3", { exact: true }).fill("240");
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal((await state()).script.config.steps.at(-1).delayMs, 120);
      await page.getByTestId("script-add").click();
      await page.getByRole("button", { name: "取消", exact: true }).click();
      assert.equal((await state()).script.config.steps.length, 3);
      await page.getByTestId("script-toggle").click();
      actual.editorCreated = true;
      actual.cancelPreserved = true;
    }
    return actual;
  } catch (error) {
    error.message = `${error.message}; actual=${JSON.stringify(actual ?? {})}`;
    throw error;
  } finally {
    if (c.mode === "block" || c.mode === "allow") {
      await read(target, "window.onbeforeunload=null;true").catch(() => {});
      await evaluate(({ dialog }) => {
        dialog.showMessageBoxSync = global.__reloadSavedDialog;
        delete global.__reloadSavedDialog;
        return true;
      });
    }
    await evaluate(({ webContents }, id) => {
      const wc = webContents.fromId(id);
      if (wc && !wc.isDestroyed()) {
        wc.reload = wc.__testReloadOriginal;
        delete wc.__testReloadOriginal;
        delete wc.__testReloadCount;
      }
      return true;
    }, target);
    if (other)
      await page.evaluate((id) => window.pipimao.tab("close", id), other);
  }
}
