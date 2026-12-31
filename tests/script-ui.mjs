import assert from "node:assert/strict";
import path from "node:path";
export const scriptFixtureHtml = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>脚本测试页面</title><style>body{font-family:Arial,sans-serif;padding:14px;background:#fafbf7;color:#435138}button{margin:5px;padding:10px;border:1px solid #aabb99;border-radius:7px;background:#eef2e5;color:#596947}h2{font-size:17px}</style><h1>点击文字测试</h1><script>window.hits={one:0,two:0,next:0,case:0,top:0,middle:0,bottom:0,delayed:0,stopped:0,bound:0,quoted:0,hidden:0};</script><button style="display:none" onclick="hits.hidden++">点击目标</button><button disabled onclick="hits.hidden++">点击目标</button><button onclick="hits.one++"><span>点击目标</span></button><button onclick="hits.two++">点击目标</button><button onclick="hits.next++">继续：下一页</button><button onclick="hits.case++">CASE Button</button><div style="display:none">推荐商品</div><button onclick="hits.top++">范围按钮</button><h2>推荐商品</h2><button onclick="hits.middle++"><span>范围按钮</span></button><h2>猜你喜欢</h2><button onclick="hits.bottom++">范围按钮</button><a href="/second">脚本跳转下一页</a>`;

export async function exerciseScriptDrawer({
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
}) {
  let id = await go(url + "/script");
  await poll(() => read(id, "document.title"), "脚本测试页面");
  const targetTab = (await state()).activeId;
  const open = async () => {
    if (!(await page.getByTestId("script-panel").count()))
      await page.getByTestId("script-toggle").click();
    await page.getByTestId("script-panel").waitFor();
  };
  const save = async () => {
    await page.getByTestId("script-editor-save").click();
    await page.getByTestId("script-editor").waitFor({ state: "hidden" });
  };
  const stepField = async (label, action, value) => {
    const index = Number(label.match(/ (\d+)$/)[1]);
    if (!(await page.getByTestId("script-editor").count()))
      await page
        .getByRole("button", { name: `编辑脚本项 ${index}`, exact: true })
        .click();
    await page.getByLabel(label, { exact: true })[action](value);
    await save();
  };
  const globalField = async (name, value) => {
    await page.getByTestId("script-global-edit").click();
    await page.getByTestId(name).fill(value);
    await save();
  };
  const start = async (single = false) => {
    await page
      .getByTestId(
        single
          ? `script-test-${(await state()).script.config.steps[0].id}`
          : "script-run",
      )
      .click();
    await page.getByTestId("script-panel").waitFor({ state: "visible" });
    await poll(
      async () => (await state()).script.run?.status,
      (v) => v && v !== "running",
    );
    return (await state()).script.run;
  };
  await open();
  assert.equal(
    await page.getByTestId("script-stop").count(),
    0,
    "未运行时不显示停止按钮",
  );
  assert.equal(
    await evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.some((v) =>
        v.getVisible(),
      ),
    ),
    true,
  );
  assert.ok(
    await page.getByRole("heading", { name: "全局配置", exact: true }).count(),
  );
  assert.equal(await page.locator(".automation-step-list textarea").count(), 0);
  const initialConfig = structuredClone((await state()).script.config);
  await page.getByRole("button", { name: "编辑脚本项 1", exact: true }).click();
  await page.getByLabel("点击文字内容 1", { exact: true }).fill("点击目标");
  await page.getByLabel("随机匹配 1", { exact: true }).check();
  assert.equal(
    await page.getByLabel("匹配序号 1", { exact: true }).inputValue(),
    "0",
  );
  assert.equal(
    await page.getByLabel("匹配序号 1", { exact: true }).isDisabled(),
    true,
  );
  await save();
  assert.equal((await state()).script.config.steps[0].index, 0);
  assert.ok(
    (
      await page.locator(".automation-summary-meta").first().innerText()
    ).includes("随机匹配"),
  );
  await page.getByRole("button", { name: "编辑脚本项 1", exact: true }).click();
  await page.getByLabel("随机匹配 1", { exact: true }).uncheck();
  assert.equal(
    await page.getByLabel("匹配序号 1", { exact: true }).inputValue(),
    "1",
  );
  await save();
  await page.getByTestId("script-toggle").click();
  await page.evaluate(
    (config) => window.pipimao.saveScript(config),
    initialConfig,
  );
  await open();
  assert.deepEqual((await state()).script.config, initialConfig);
  checks.push(
    "random click selection saves zero, reopens and switches back to fixed index",
  );
  await page.getByRole("button", { name: "编辑脚本项 1", exact: true }).click();
  await page.getByLabel("点击文字内容 1", { exact: true }).fill("取消时不保存");
  await page.keyboard.press("Tab");
  assert.equal(
    await page
      .getByTestId("script-editor")
      .evaluate((el) => el.contains(document.activeElement)),
    true,
  );
  await page.keyboard.press("Escape");
  await page.getByTestId("script-editor").waitFor({ state: "hidden" });
  assert.deepEqual((await state()).script.config, initialConfig);
  assert.equal(
    await page
      .getByRole("button", { name: "编辑脚本项 1", exact: true })
      .evaluate((el) => el === document.activeElement),
    true,
  );
  await page.getByTestId("script-add").click();
  await page.getByTestId("script-editor-save").click();
  assert.ok(
    (await page.getByRole("alert").innerText()).includes("请输入要点击的文字"),
  );
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(
    (await state()).script.config.steps.length,
    initialConfig.steps.length,
  );
  await page.getByTestId("script-global-edit").click();
  await page.getByTestId("script-cycles").fill("0");
  await page.getByTestId("script-editor-save").click();
  assert.ok((await page.getByRole("alert").innerText()).includes("循环次数"));
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert.deepEqual((await state()).script.config, initialConfig);
  checks.push(
    "compact script list, transactional modal save/cancel, Escape focus restoration, invalid draft isolation",
  );
  await globalField("script-interval", "0");
  await globalField("script-timeout", "1000");
  await globalField("script-cycles", "999999");
  assert.equal((await state()).script.config.global.cycles, 999999);
  await globalField("script-cycles", "2");
  await stepField("点击文字内容 1", "fill", "点击目标");
  await stepField("匹配序号 1", "fill", "2");
  assert.equal((await start()).status, "completed");
  assert.equal(await read(id, "hits.two"), 2);
  assert.equal(await read(id, "hits.one"), 0);
  assert.equal(await read(id, "hits.hidden"), 0);
  assert.equal(await guestId(), id);
  checks.push(
    "script drawer globals, real text click, visible enabled target index and cycles",
  );
  await open();
  await globalField("script-cycles", "1");
  await stepField("点击文字内容 1", "fill", "下一页");
  await stepField("匹配序号 1", "fill", "1");
  await stepField("匹配方式 1", "selectOption", "contains");
  assert.equal((await start(true)).status, "completed");
  assert.equal(await read(id, "hits.next"), 1);
  await open();
  await stepField("点击文字内容 1", "fill", "case button");
  await stepField("匹配方式 1", "selectOption", "exact");
  assert.equal((await start(true)).status, "completed");
  assert.equal(await read(id, "hits.case"), 1);
  await open();
  await stepField("区分大小写 1", "check");
  await globalField("script-timeout", "200");
  assert.equal((await start(true)).status, "failed");
  assert.equal(await read(id, "hits.case"), 1);
  await open();
  await stepField("区分大小写 1", "uncheck");
  await globalField("script-timeout", "1000");
  const quoted = '按钮 "引号" \\ 路径';
  await read(
    id,
    `(()=>{const b=document.createElement('button');b.textContent=${JSON.stringify(quoted)};b.onclick=()=>hits.quoted++;document.body.append(b);return true;})()`,
  );
  await stepField("点击文字内容 1", "fill", quoted);
  assert.equal((await start(true)).status, "completed");
  assert.equal(await read(id, "hits.quoted"), 1);
  checks.push(
    "contains/exact, case-sensitive matching, timeout, literal quotes and backslashes",
  );
  await open();
  await stepField("点击文字内容 1", "fill", "点击目标");
  await stepField("出现文字 1", "fill", "不会出现;准备好了");
  await globalField("script-timeout", "3000");
  await page.getByTestId("script-run").click();
  await page.getByTestId("script-panel").waitFor({ state: "visible" });
  await poll(async () => (await state()).script.run?.status, "running");
  await read(
    id,
    "(()=>{const el=document.createElement('div');el.style.display='none';el.textContent='准备好了';document.body.append(el);return true})()",
  );
  await delay(200);
  assert.equal(await read(id, "hits.one"), 0);
  await read(
    id,
    "(()=>{const el=document.createElement('div');el.textContent='准备好了';document.body.append(el);return true})()",
  );
  await poll(async () => (await state()).script.run?.status, "completed");
  assert.equal(await read(id, "hits.one"), 1);
  await open();
  await stepField("出现文字 1", "fill", "始终不出现");
  await globalField("script-timeout", "200");
  assert.equal((await start(true)).status, "failed");
  assert.equal(await read(id, "hits.one"), 1);
  checks.push(
    "appearance precondition waits for visible text, semicolon OR keywords, missing condition never clicks",
  );
  await open();
  await stepField("出现文字 1", "fill", "不存在;推荐商品");
  await globalField("script-timeout", "1000");
  await stepField("点击文字内容 1", "fill", "范围按钮");
  await stepField("范围起点文字 1", "fill", "推荐商品");
  await stepField("范围终点文字 1", "fill", "猜你喜欢");
  await page.locator(".automation-scroll").evaluate((el) => (el.scrollTop = 0));
  const extraTargets = [
    "购买商品",
    "返回列表",
    "展开详情",
    "确认选择",
    "下一页",
  ];
  for (let i = 0; i < extraTargets.length; i++) {
    await page.getByTestId("script-add").click();
    await stepField(`点击文字内容 ${i + 2}`, "fill", extraTargets[i]);
  }
  await page.locator(".automation-scroll").evaluate((el) => (el.scrollTop = 0));
  const rows = await page.locator(".automation-step").all();
  assert.equal(rows.length, 6);
  for (const row of rows) assert.ok((await row.boundingBox()).height <= 74);
  const lastRow = await rows.at(-1).boundingBox();
  const scrollArea = await page.locator(".automation-scroll").boundingBox();
  assert.ok(lastRow.y + lastRow.height <= scrollArea.y + scrollArea.height);
  await page.screenshot({ path: path.join(out, "07-script-config.png") });
  for (let i = 6; i > 1; i--)
    await page.getByLabel(`删除脚本项 ${i}`, { exact: true }).click();
  checks.push(
    "compact rows show six script items in one mobile-sized viewport",
  );
  await page.getByRole("button", { name: "编辑脚本项 1", exact: true }).click();
  await page.screenshot({ path: path.join(out, "08-script-editor.png") });
  assert.equal(
    await page.getByLabel("文字识别来源 1", { exact: true }).count(),
    0,
  );
  assert.ok(
    await page
      .getByTestId("script-editor")
      .evaluate(
        (el) => el.clientHeight - el.querySelector("form").offsetHeight < 3,
      ),
  );
  await evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(360, 560),
  );
  await page
    .getByLabel("范围终点文字 1", { exact: true })
    .scrollIntoViewIfNeeded();
  assert.equal(await page.getByTestId("script-editor-save").isVisible(), true);
  const smallFooter = await page
    .getByTestId("script-editor-save")
    .boundingBox();
  assert.ok(
    smallFooter.y + smallFooter.height <=
      (await page.evaluate(() => innerHeight)),
  );
  await evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setContentSize(420, 820),
  );

  const modal = await page.getByTestId("script-editor").boundingBox();
  const viewport = await page.evaluate(() => ({
    w: innerWidth,
    h: innerHeight,
  }));
  assert.ok(
    modal.x >= 0 &&
      modal.y >= 0 &&
      modal.x + modal.width <= viewport.w &&
      modal.y + modal.height <= viewport.h,
  );
  await page.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal((await start(true)).status, "completed");
  assert.deepEqual(
    await read(id, "[hits.top,hits.middle,hits.bottom]"),
    [0, 1, 0],
  );
  await open();
  await stepField("范围起点文字 1", "fill", "");
  await stepField("范围终点文字 1", "fill", "推荐商品");
  assert.equal((await start(true)).status, "completed");
  assert.deepEqual(
    await read(id, "[hits.top,hits.middle,hits.bottom]"),
    [1, 1, 0],
  );
  await open();
  await stepField("范围终点文字 1", "fill", "");
  await stepField("范围起点文字 1", "fill", "猜你喜欢");
  assert.equal((await start(true)).status, "completed");
  assert.deepEqual(
    await read(id, "[hits.top,hits.middle,hits.bottom]"),
    [1, 1, 1],
  );
  await open();
  await stepField("范围起点文字 1", "fill", "不存在的范围");
  await globalField("script-timeout", "1000");
  const missingRange = await start(true);
  assert.equal(missingRange.status, "failed");
  assert.ok(missingRange.message.includes("范围起点"));
  assert.deepEqual(
    await read(id, "[hits.top,hits.middle,hits.bottom]"),
    [1, 1, 1],
  );
  checks.push(
    "before/after/between text scopes, hidden anchors ignored, no outside-scope fallback",
  );
  await open();
  await stepField("范围起点文字 1", "fill", "  ");
  await stepField("范围终点文字 1", "fill", "  ");
  await stepField("出现文字 1", "fill", " ; ； ");
  assert.equal((await start(true)).status, "completed");
  assert.deepEqual(
    await read(id, "[hits.top,hits.middle,hits.bottom]"),
    [2, 1, 1],
  );
  checks.push(
    "optional conditions: empty/whitespace fields do not restrict clicks; single filled boundary applies alone",
  );
  await open();
  await stepField("范围起点文字 1", "fill", "");
  await stepField("范围终点文字 1", "fill", "");
  await stepField("出现文字 1", "fill", "");
  await globalField("script-timeout", "1000");
  await stepField("点击文字内容 1", "fill", "延迟出现");
  await read(
    id,
    "setTimeout(()=>{const b=document.createElement('button');b.textContent='延迟出现';b.onclick=()=>hits.delayed++;document.body.append(b)},300);true",
  );
  assert.equal((await start(true)).status, "completed");
  assert.equal(await read(id, "hits.delayed"), 1);
  await open();
  await stepField("点击文字内容 1", "fill", "不存在但已禁用");
  await page.getByRole("switch", { name: "启用脚本项 1", exact: true }).click();
  await page.getByTestId("script-add").click();
  await stepField("点击文字内容 2", "fill", "下一页");
  await stepField("匹配方式 2", "selectOption", "contains");
  assert.equal((await start()).status, "completed");
  assert.equal(await read(id, "hits.next"), 2);
  await open();
  await page.getByLabel("上移脚本项 2", { exact: true }).click();
  await poll(async () => (await state()).script.config.steps[0].text, "下一页");
  await page.getByLabel("下移脚本项 1", { exact: true }).click();
  await page.getByLabel("删除脚本项 2", { exact: true }).click();
  await page.getByRole("switch", { name: "启用脚本项 1", exact: true }).click();
  checks.push(
    "dynamic text waiting, sequential item list, disabled items and item reordering",
  );
  await stepField("点击文字内容 1", "fill", "脚本跳转下一页");
  await page.getByTestId("script-add").click();
  await stepField("点击文字内容 2", "fill", "首页");
  await globalField("script-interval", "100");
  assert.equal((await start()).status, "completed");
  await poll(() => read(id, "document.title"), "皮皮猫测试站");
  await go(url + "/script");
  await open();
  await page.getByLabel("删除脚本项 2", { exact: true }).click();
  await globalField("script-interval", "0");
  checks.push(
    "text clicks navigate pages and the next item continues on the same target",
  );
  await stepField("点击文字内容 1", "fill", "停止后不应点击");
  await globalField("script-timeout", "3000");
  assert.equal(
    await page.getByTestId("script-stop").count(),
    0,
    "脚本已结束时隐藏停止按钮",
  );
  await page.getByTestId("script-run").click();
  await page.getByTestId("script-panel").waitFor({ state: "visible" });
  await poll(async () => (await state()).script.run?.status, "running");
  await open();
  assert.equal(
    await page.getByTestId("script-stop").isEnabled(),
    true,
    "运行时显示可用的停止按钮",
  );
  await page.getByTestId("script-stop").click();
  await poll(async () => (await state()).script.run?.status, "stopped");
  await page.getByTestId("script-stop").waitFor({ state: "hidden" });
  await page.getByTestId("script-toggle").click();
  await read(
    id,
    "(()=>{const b=document.createElement('button');b.textContent='停止后不应点击';b.onclick=()=>hits.stopped++;document.body.append(b);return true})()",
  );
  await delay(400);
  assert.equal(await read(id, "hits.stopped"), 0);
  await open();
  await stepField("点击文字内容 1", "fill", "跨标签目标");
  await page.getByTestId("script-run").click();
  await page.getByTestId("script-panel").waitFor({ state: "visible" });
  await poll(async () => (await state()).script.run?.status, "running");
  await page.evaluate((id) => window.pipimao.tab("activate", id), original);
  await read(
    id,
    "(()=>{const b=document.createElement('button');b.textContent='跨标签目标';b.onclick=()=>hits.bound++;document.body.append(b);return true})()",
  );
  await poll(() => read(id, "hits.bound"), 1);
  assert.equal((await state()).activeId, original);
  await page.evaluate((id) => window.pipimao.tab("activate", id), targetTab);
  await poll(async () => (await state()).script.run?.status, "completed");
  await open();
  await stepField("点击文字内容 1", "fill", "手动导航后不应点击");
  await page.getByTestId("script-run").click();
  await page.getByTestId("script-panel").waitFor({ state: "visible" });
  await poll(async () => (await state()).script.run?.status, "running");
  await go(url);
  assert.equal((await state()).script.run.status, "stopped");
  await open();
  await stepField("点击文字内容 1", "fill", "点击目标");
  await globalField("script-timeout", "1000");
  await stepField("匹配序号 1", "fill", "2");
  await page.getByTestId("script-toggle").click();
  checks.push(
    "stop prevents later clicks, execution stays on bound tab, manual navigation cancels run",
  );
}
