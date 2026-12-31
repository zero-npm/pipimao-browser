import test from "node:test";
import assert from "node:assert/strict";
import {
  compileRandomInput,
  generateRandomInput,
} from "../src/shared/random-input.ts";
import { createAdvancedStep } from "../src/shared/advanced-scripts.ts";
import {
  createDefaultScriptConfig,
  parseScriptConfig,
  scriptPlan,
} from "../src/shared/scripts.ts";
const p = (patch) => ({
  ...createAdvancedStep("fill-random", "fill").params,
  ...patch,
});
for (const [name, patch, expected] of [
  ["digits", { mode: "digits", minLength: 4, maxLength: 4 }, "0000"],
  [
    "nonzero",
    { mode: "digits", nonzero: true, minLength: 1, maxLength: 1 },
    "1",
  ],
  ["lower", {}, "aaaaaa"],
  ["upper", { letterCase: "upper" }, "AAAAAA"],
  ["mixed", { mode: "mixed" }, "aaaaaa"],
  [
    "text",
    { mode: "text", characters: "春夏秋冬", minLength: 3, maxLength: 3 },
    "春春春",
  ],
  ["prefix", { prefix: "小号_", suffix: "_尾" }, "小号_aaaaaa_尾"],
  ["format", { mode: "format", pattern: "pp_[a-z]{4}[0-9]{3}" }, "pp_aaaa000"],
  [
    "tokens",
    {
      mode: "format",
      characters: "清风",
      pattern: "{文字:2}_{数字:2}_{大写:2}",
    },
    "清清_00_AA",
  ],
  ["range", { mode: "format", pattern: "[a-z]{2,4}" }, "aa"],
  ["escape", { mode: "format", pattern: String.raw`\d{4}\[x\]` }, "0000[x]"],
])
  test("random generator " + name, () => {
    assert.equal(
      generateRandomInput(p(patch), () => 0),
      expected,
    );
    const plan = compileRandomInput(p(patch));
    assert.ok(
      Array.from(expected).length >= plan.min &&
        Array.from(expected).length <= plan.max,
    );
  });
test("maximum endpoint honors range and alphabet", () => {
  assert.equal(
    generateRandomInput(
      p({ mode: "format", pattern: "[a-z]{2,4}[0-9]{1,3}" }),
      (upper) => upper - 1,
    ),
    "zzzz999",
  );
});
for (const pattern of [
  "[",
  "[]",
  "[z-a]",
  "[a-z]{2,1}",
  "[a-z]{1001}",
  "[a-z]{1,1000}[a-z]{1,1000}[a-z]{1,1000}[a-z]{1,1000}[a-z]{1,1000}[a-z]",
  "{未知:3}",
  "(abc)*",
  "[a-z]{0}",
  "",
])
  test("malformed or unbounded format rejected: " + pattern, () =>
    assert.throws(() => compileRandomInput(p({ mode: "format", pattern }))),
  );
test("length range and input target validated before actions", () => {
  const config = createDefaultScriptConfig();
  for (const params of [
    p({ minLength: 7, maxLength: 6 }),
    p({ inputIndex: 0 }),
    p({ saveAs: "constructor" }),
    p({ saveAs: "bad key" }),
  ]) {
    config.steps = [{ ...createAdvancedStep("fill-random", "fill"), params }];
    assert.throws(() => parseScriptConfig(config));
  }
  config.steps = [
    {
      ...createAdvancedStep("fill-random", "fill"),
      params: p({ mode: "format", pattern: "" }),
    },
  ];
  assert.throws(() => scriptPlan(parseScriptConfig(config)), /格式/);
});
