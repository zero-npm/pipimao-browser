import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRuntimeValues,
  bindFormValues,
  resolveFormValues,
} from "../src/shared/runtime-values.ts";
import {
  createSubmitFormStep,
  parseScriptConfig,
  createDefaultScriptConfig,
} from "../src/shared/scripts.ts";
test("runtime values are bounded named strings and reject prototype keys", () => {
  assert.equal(
    parseRuntimeValues({ "account.password": "fixture-secret" })[
      "account.password"
    ],
    "fixture-secret",
  );
  for (const value of [
    [],
    { constructor: "x" },
    { x: 1 },
    { a: "x".repeat(5001) },
    Object.fromEntries(Array.from({ length: 51 }, (_, i) => ["x" + i, "x"])),
  ])
    assert.throws(() => parseRuntimeValues(value));
});
test("ordered random form values are generated once, reusable and not written to the template", () => {
  const step = createSubmitFormStep("ordered");
  step.inputs = [
    {
      ...step.inputs[0],
      control: "input",
      mode: "random",
      random: {
        mode: "format",
        pattern: "pp_[a-z]{3}[0-9]{2}",
        saveAs: "role.name",
      },
    },
    { ...step.inputs[0], index: 2, mode: "variable", binding: "role.name" },
  ];
  const template = structuredClone(step),
    values = parseRuntimeValues({}),
    resolved = resolveFormValues(step, values, () => 0);
  assert.equal(resolved.step.inputs[0].value, "pp_aaa00");
  assert.equal(resolved.step.inputs[1].value, "pp_aaa00");
  assert.equal(resolved.outputs["role.name"], "pp_aaa00");
  assert.equal(values["role.name"], undefined);
  assert.deepEqual(step, template);
  step.inputs.reverse();
  assert.throws(() => resolveFormValues(step, values, () => 0), /缺少运行变量/);
});
test("form controls schema validates choice bounds, random formats and total option size", () => {
  const cfg = createDefaultScriptConfig(),
    step = createSubmitFormStep("schema");
  cfg.steps = [step];
  const base = {
    ...step.inputs[0],
    control: "checkbox",
    mode: "random",
    minChoices: 0,
    maxChoices: 2,
  };
  step.inputs = [base];
  assert.deepEqual(parseScriptConfig(cfg).steps[0].inputs, [base]);
  for (const patch of [
    { control: "bad" },
    { mode: "bad" },
    { matchBy: "bad" },
    { minChoices: 3 },
    { maxChoices: 101 },
    { values: [1] },
    { mode: "variable" },
    { control: "input", random: { mode: "format", pattern: "[" } },
    { values: Array(11).fill("x".repeat(5000)) },
  ]) {
    step.inputs = [{ ...base, ...patch }];
    assert.throws(() => parseScriptConfig(cfg));
  }
});
test("form binding resolves only at dispatch and leaves stored template empty", () => {
  const step = createSubmitFormStep("bound");
  step.inputs[0] = {
    ...step.inputs[0],
    value: "",
    binding: "account.password",
  };
  const cfg = createDefaultScriptConfig();
  cfg.steps = [step];
  const template = parseScriptConfig(cfg),
    bound = bindFormValues(
      template.steps[0],
      parseRuntimeValues({ "account.password": "fixture-secret" }),
    );
  assert.equal(bound.inputs[0].value, "fixture-secret");
  assert.equal(bound.inputs[0].secret, true);
  assert.equal(template.steps[0].inputs[0].value, "");
  assert.ok(!JSON.stringify(template).includes("fixture-secret"));
  assert.throws(
    () => bindFormValues(step, parseRuntimeValues({})),
    /缺少运行变量/,
  );
});
