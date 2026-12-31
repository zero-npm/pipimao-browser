import test from "node:test";
import assert from "node:assert/strict";
import { ScriptRecording, recordableUrl } from "../src/shared/recording.ts";
import {
  createClickTextStep,
  createSubmitFormStep,
  createDefaultScriptConfig,
  parseScriptConfig,
} from "../src/shared/scripts.ts";
const fixture = () => {
  let id = 0;
  return new ScriptRecording(
    "session",
    "tab",
    () => `recorded-${++id}`,
    "https://fixture.test/form",
  );
};
test("recording never stores credential URLs", () => {
  for (const url of [
    "javascript:alert(1)",
    "https://u:p@fixture.test/",
    "https://fixture.test/?pwd=secret",
    "https://fixture.test/?SESSION=secret",
    "https://fixture.test/#access_token=secret",
  ])
    assert.equal(recordableUrl(url), null);
  assert.equal(
    recordableUrl("https://fixture.test/path?q=abc"),
    "https://fixture.test/path?q=abc",
  );
  const r = new ScriptRecording(
    "s",
    "t",
    () => "x",
    "https://fixture.test/?pwd=secret",
  );
  assert.equal(r.state.steps.length, 0);
  assert.ok(r.state.warnings.length);
  assert.ok(!JSON.stringify(r.state).includes("secret"));
});
test("successive form edits coalesce until submit; clicks preserve order", () => {
  const r = fixture(),
    f = createSubmitFormStep("f");
  r.add({ ...f, submit: false }, "form1");
  r.add({ ...f, submit: false }, "form1");
  assert.equal(r.state.steps.length, 2);
  r.add({ ...f, submit: true }, "form1");
  assert.equal(r.state.steps.length, 2);
  assert.equal(r.state.steps[1].submit, true);
  r.add({ ...createClickTextStep("click"), text: "下一步" });
  r.add({ ...f, submit: false }, "form1");
  assert.equal(r.state.steps.length, 4);
  r.finish();
  r.add(f);
  assert.equal(r.state.steps.length, 4);
});
test("preview acceptance merges at chosen position with fresh IDs and preserves source", () => {
  const r = fixture(),
    base = createDefaultScriptConfig();
  base.steps[0].text = "原步骤";
  const before = structuredClone(base);
  assert.throws(() => r.apply(base, "merge", 0));
  r.finish();
  for (const pos of [0, 1]) {
    const merged = r.apply(base, "merge", pos);
    assert.equal(merged.steps[pos].type, "navigate-url");
    assert.equal(merged.steps[1 - pos].text, "原步骤");
    assert.equal(new Set(merged.steps.map((s) => s.id)).size, 2);
  }
  assert.deepEqual(base, before);
  assert.equal(r.apply(base, "new", 0).steps.length, 1);
  assert.throws(() => r.apply(base, "merge", 2));
  assert.throws(() => r.apply(base, "bad", 0));
});
test("recorder rejects executable plugin payloads and bounds captures and warnings", () => {
  const r = fixture();
  assert.throws(() => r.add({ type: "run-plugin", id: "x" }));
  for (let i = 0; i < 120; i++)
    r.add({ ...createClickTextStep("x"), text: "目标" + i });
  assert.equal(r.state.steps.length, 100);
  assert.ok(r.state.warnings.some((s) => s.includes("100")));
  for (let i = 0; i < 30; i++) r.warn("w" + i);
  assert.equal(r.state.warnings.length, 20);
  r.finish();
  assert.throws(() => r.apply(createDefaultScriptConfig(), "merge", 0));
});
test("fill-only forms round trip without changing old submit defaults", () => {
  const cfg = createDefaultScriptConfig(),
    form = createSubmitFormStep("form");
  cfg.steps = [form];
  assert.equal(parseScriptConfig(cfg).steps[0].submit, undefined);
  cfg.steps[0].submit = false;
  assert.equal(parseScriptConfig(cfg).steps[0].submit, false);
  cfg.steps[0].submit = "no";
  assert.throws(() => parseScriptConfig(cfg));
});
