import test from "node:test";
import assert from "node:assert/strict";
import {
  locateUiText,
  scopedUiNodes,
  evaluateUiText,
} from "../src/shared/ui-tree.ts";
import {
  createClickTextStep,
  parseScriptConfig,
  createDefaultScriptConfig,
} from "../src/shared/scripts.ts";
const node = (text, id, patch = {}) => ({
  id,
  stageId: "s1",
  targetId: id,
  clickable: true,
  text,
  ...patch,
});
const tree = (nodes, patch = {}) => ({
  status: "ready",
  nodes,
  truncated: false,
  ...patch,
});
const step = (patch = {}) => ({
  ...createClickTextStep("test"),
  text: "目标",
  ...patch,
});
test("Egret matching normalizes whitespace, respects case, index and deduplicates recipients", () => {
  const t = tree([
    node("  目标 \n A", "a"),
    node("目标 A", "b", { targetId: "a" }),
    node("目标 a", "c"),
  ]);
  assert.equal(
    locateUiText(t, step({ text: "目标 A", match: "exact", index: 2 }), () => 0)
      .node.id,
    "c",
  );
  assert.equal(
    locateUiText(
      t,
      step({ text: "目标 A", match: "exact", caseSensitive: true }),
      () => 0,
    ).matches,
    1,
  );
  assert.equal(locateUiText(t, step({ index: 3 }), () => 0).node, undefined);
});
test("Egret random selection operates on enabled, scoped unique targets only", () => {
  const t = tree([
    node("目标", "outside"),
    node("开始", "start"),
    node("目标", "a"),
    node("目标", "disabled", { clickable: false }),
    node("目标", "b"),
    node("结束", "end"),
  ]);
  let upper;
  const r = locateUiText(
    t,
    step({ index: 0, range: { after: "开始", before: "结束" } }),
    (n) => {
      upper = n;
      return n - 1;
    },
  );
  assert.equal(upper, 2);
  assert.equal(r.node.id, "b");
});
test("empty optional conditions do not restrict and appearance is OR matching", () => {
  const t = tree([node("页面就绪", "r"), node("目标", "a")]);
  assert.equal(
    locateUiText(t, step({ appearText: " ;； " }), () => 0).node.id,
    "a",
  );
  assert.equal(
    locateUiText(t, step({ appearText: "不存在；页面就绪" }), () => 0).node.id,
    "a",
  );
  assert.equal(
    locateUiText(t, step({ appearText: "不存在" }), () => 0).node,
    undefined,
  );
});
test("each boundary is optional, exclusive and cannot cross stages or reverse order", () => {
  const t = tree([
    node("开始", "a"),
    node("目标", "b"),
    node("结束", "c"),
    node("开始", "d", { stageId: "s2" }),
    node("其他", "e", { stageId: "s2" }),
  ]);
  assert.deepEqual(
    scopedUiNodes(t, { after: "开始", before: "结束" }).map((n) => n.id),
    ["b"],
  );
  assert.deepEqual(
    scopedUiNodes(t, { before: "结束" }).map((n) => n.id),
    ["a", "b"],
  );
  assert.deepEqual(
    scopedUiNodes(t, { after: "开始" }).map((n) => n.id),
    ["b", "c", "e"],
  );
  assert.throws(
    () => scopedUiNodes(t, { after: "结束", before: "开始" }),
    /边界/,
  );
  assert.throws(() => scopedUiNodes(t, { after: "不存在" }), /边界/);
});
test("truncated trees cannot be used for conditionals, reads or clicks", () => {
  const t = tree([node("目标", "a")], { truncated: true });
  assert.throws(() => locateUiText(t, step(), () => 0), /不完整/);
  assert.throws(() => evaluateUiText(t, "if-text", { text: "目标" }), /不完整/);
  assert.throws(() => evaluateUiText(t, "get-text", {}), /不完整/);
});
test("numeric conditions honor scopes, indices, operators, decimal and thousands", () => {
  const t = tree([node("余额 1,234.5 / -9", "a")]);
  assert.equal(
    evaluateUiText(t, "if-number", { index: 1, operator: "eq", value: 1234.5 })
      .condition,
    true,
  );
  assert.equal(
    evaluateUiText(t, "compare-click", { index: -1, operator: "lt", value: 0 })
      .condition,
    true,
  );
  assert.equal(
    evaluateUiText(t, "if-number", { index: 3, operator: "gt", value: 0 })
      .found,
    false,
  );
  assert.equal(
    evaluateUiText(t, "if-text", { text: "其他；余额" }).condition,
    true,
  );
});
test("recognition source and postcondition are validated and preserved without changing legacy defaults", () => {
  const c = createDefaultScriptConfig();
  c.steps = [step({ recognition: "egret", verifyText: "  完成  " })];
  const parsed = parseScriptConfig(c);
  assert.equal(parsed.steps[0].recognition, "auto");
  assert.equal(parsed.steps[0].verifyText, "完成");
  c.steps = [step()];
  assert.equal(
    Object.hasOwn(parseScriptConfig(c).steps[0], "recognition"),
    false,
  );
  c.steps = [step({ recognition: "unknown" })];
  assert.throws(() => parseScriptConfig(c));
});
