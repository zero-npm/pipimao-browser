import assert from "node:assert/strict";

export async function checkMatrixSchema({c, page, state}) {
  const original = JSON.stringify((await state()).script.config);
  let rejected = "";
  try {
    await page.evaluate(
      (cfg) => window.pipimao.saveScript(cfg),
      c.config,
    );
  } catch (e) {
    rejected = e.message;
  }
  assert.equal(!!rejected, !c.accept, "配置接受/拒绝结果");
  if (!c.accept)
    assert.equal(
      JSON.stringify((await state()).script.config),
      original,
      "无效配置不能替换原配置",
    );
  const normalized = (await state()).script.config;
  const actual = {
    accepted: !rejected,
    error: rejected,
    steps: normalized.steps.length,
    range: normalized.steps[0]?.range,
    inputs:
      normalized.steps[0]?.type === "submit-form"
        ? normalized.steps[0].inputs.length
        : undefined,
  };
  return actual;
}

export async function checkMatrixRejectedStart({c, page, state, snapshot}) {
  const previousConfig = JSON.stringify(
    (await state()).script.config,
  );
  let rejected = "";
  try {
    await page.evaluate(
      ({ cfg, stepId }) => window.pipimao.startScript(cfg, stepId),
      { cfg: c.config, stepId: c.stepId },
    );
  } catch (e) {
    rejected = e.message;
  }
  assert.ok(rejected, "应拒绝启动");
  assert.equal(
    JSON.stringify((await state()).script.config),
    previousConfig,
    "拒绝后不污染配置",
  );
  const actual = { rejected, snapshot: await snapshot() };
  assert.equal(actual.snapshot.events.length, 0);
  return actual;
}

export async function checkMatrixRuntime({c, page, state, poll, snapshot, delay}) {
  const cfg = {
    ...c.config,
    global: { ...c.config.global, ...c.global },
  };
  const run = await page.evaluate(
    ({ cfg, stepId, values }) =>
      window.pipimao.startScript(cfg, stepId, values),
    { cfg, stepId: c.stepId, values: c.values },
  );
  if (c.stop) {
    if (c.stop === "interval")
      await poll(async () => (await snapshot()).events.length, 1);
    else await delay(70);
    await page.evaluate(
      (tab) => window.pipimao.stopScript(tab),
      run.tabId,
    );
  }
  await poll(async () => {
    const r = (await state()).script.run;
    return r?.id === run.id && r.status !== "running";
  });
  const result = (await state()).script.run,
    shot = await snapshot();
  const actual = {
    status: result.status,
    failures: result.failures,
    completedSteps: result.completedSteps,
    message: result.message,
    ...shot,
  };
  assert.equal(result.status, c.expected.status, "执行状态");
  if (c.expected.clicks)
    assert.deepEqual(
      shot.events.filter((e) => e.kind === "click").map((e) => e.id),
      c.expected.clicks,
      "实际点击目标和次数",
    );
  if (c.expected.submits)
    assert.deepEqual(
      shot.events.filter((e) => e.kind === "submit").map((e) => e.id),
      c.expected.submits,
      "实际提交目标和次数",
    );
  if (c.expected.order)
    assert.deepEqual(
      shot.events.map((e) => e.kind + ":" + e.id),
      c.expected.order,
      "串行顺序",
    );
  if (c.expected.values)
    for (const [name, value] of Object.entries(c.expected.values))
      assert.equal(shot.values[name], value, "实际控件值 " + name);
  if ("inputEvents" in c.expected)
    assert.equal(
      shot.inputEvents,
      c.expected.inputEvents,
      "不可重复输入",
    );
  if ("failures" in c.expected)
    assert.equal(result.failures, c.expected.failures, "失败数量");
  if (c.expected.minGapMs)
    assert.ok(
      shot.events[1].time - shot.events[0].time >=
        c.expected.minGapMs,
      "步骤间隔",
    );
  if (cfg.steps.some((s) => s.type === "submit-form"))
    for (const s of cfg.steps)
      if (s.type === "submit-form")
        for (const input of s.inputs)
          if (input.secret && input.value)
            assert.ok(
              !JSON.stringify(result.logs).includes(input.value),
              "日志不能输出隐藏内容",
            );
  return actual;
}
