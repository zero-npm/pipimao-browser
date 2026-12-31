import assert from "node:assert/strict";
import {parseScriptConfig} from "../src/shared/scripts.ts";

export async function checkMatrixEditor({page,c,state,closeDrawer}) {
  let actual;
  const getPath = (obj, key) =>
    key.split(".").reduce((value, k) => value?.[k], obj);
  const editPath = (edit) =>
    edit.path ||
    (edit.label.startsWith("出现文字")
      ? "steps.0.appearText"
      : edit.label.startsWith("范围起点")
        ? "steps.0.range.after"
        : edit.label.startsWith("范围终点")
          ? "steps.0.range.before"
          : edit.label.startsWith("隐藏输入")
            ? "steps.0.inputs.0.secret"
            : "steps.0.keepEmpty");
  await page.evaluate(
    (cfg) => window.pipimao.saveScript(cfg),
    c.config,
  );
  await page.getByTestId("script-toggle").click();
  await page.getByTestId("script-panel").waitFor();
  const openEditor = async () => {
    if (c.globalEditor)
      await page.getByTestId("script-global-edit").click();
    else
      await page
        .getByRole("button", { name: "编辑脚本项 1", exact: true })
        .click();
    if (
      c.edits.some(edit=>["启动等待（毫秒）","轮间额外等待（毫秒）","本组失败上限（次）"].includes(edit.label))
    )await page.getByText("启动、循环与失败上限",{exact:true}).click();
    if(c.edits.some(edit=>["本项操作超时（毫秒）","本项出错时"].includes(edit.label)))
      await page.getByText("超时与出错处理",{exact:true}).click();
    if (
      c.edits.some((edit) =>
        [
          "本项执行前等待",
          "每次执行重复次数",
          "本次运行最多执行次数",
        ].includes(edit.label),
      )
    )
      await page.getByText("重复与次数限制", { exact: true }).click();
  };
  await openEditor();
  for (const edit of c.edits) {
    const control = page.getByLabel(edit.label, { exact: true });
    if ("checked" in edit) await control.setChecked(edit.checked);
    else if ("option" in edit)
      await control.selectOption(edit.option);
    else await control.fill(edit.value);
  }
  if (c.cancel)
    await page
      .getByRole("button", { name: "取消", exact: true })
      .click();
  else await page.getByTestId("script-editor-save").click();
  if (c.invalid) {
    assert.ok(
      (
        await page
          .getByTestId("script-editor")
          .getByRole("alert")
          .innerText()
      ).includes(c.expected.message),
    );
    assert.deepEqual(
      (await state()).script.config,
      parseScriptConfig(c.config),
    );
    actual = {
      validation: await page
        .getByTestId("script-editor")
        .getByRole("alert")
        .innerText(),
      unchanged: true,
    };
    await closeDrawer();
  } else {
    await page
      .getByTestId("script-editor")
      .waitFor({ state: "hidden" });
    const saved = (await state()).script.config;
    if (c.cancel)
      assert.deepEqual(saved, parseScriptConfig(c.config));
    else {
      for (const edit of c.edits) {
        const path = editPath(edit),
          value =
            "checked" in edit
              ? edit.checked
              : "option" in edit
                ? edit.option
                : edit.value;
        const expected = edit.numeric
          ? String(value).trim() === ""
            ? null
            : Number(value)
          : path.includes(".range.") || path.endsWith(".url")
            ? String(value).trim()
            : /(index|intervalMs|timeoutMs|cycles|delayMs)$/.test(
                  path,
                )
              ? path.endsWith("delayMs") &&
                String(value).trim() === ""
                ? null
                : Number(value)
              : value;
        assert.deepEqual(
          getPath(saved, path),
          expected,
          "弹窗保存字段 " + path,
        );
      }
      for (const [key, value] of Object.entries(
        c.expected.paths ?? {},
      ))
        assert.deepEqual(getPath(saved, key), value);
      if (c.expected.rangeMode)
        assert.equal(saved.steps[0].range.mode, c.expected.rangeMode);
      if ("secret" in c.expected)
        assert.equal(
          saved.steps[0].inputs[0].secret,
          c.expected.secret,
        );
      if ("keepEmpty" in c.expected)
        assert.equal(saved.steps[0].keepEmpty, c.expected.keepEmpty);
    }
    await openEditor();
    for (const edit of c.edits) {
      const control = page.getByLabel(edit.label, { exact: true }),
        value = getPath(saved, editPath(edit));
      if ("checked" in edit)
        assert.equal(await control.isChecked(), value);
      else
        assert.equal(
          await control.inputValue(),
          value == null ? "" : String(value),
        );
    }
    actual = { saved, canceled: !!c.cancel };
    await closeDrawer();
  }
  return actual;
}
