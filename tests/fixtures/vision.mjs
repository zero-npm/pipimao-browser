import { readFileSync } from "node:fs";
export const visionPage = readFileSync(
  new URL("../../cloud/desktop/vision-fixture.html", import.meta.url),
  "utf8",
);
export function visionSteps(origin) {
  const step = (type, params = {}) => ({
    id: "v-" + type,
    type,
    enabled: true,
    delayMs: null,
    params,
  });
  return [
    {
      id: "v-nav",
      type: "navigate-url",
      enabled: true,
      url: origin + "/vision",
    },
    step("wait-visual", { color: "#236AB1", region: "30,30,40,40" }),
    step("read-color", { x: 50, y: 50 }),
    step("if-variable", {
      variable: "pixelColor",
      operator: "eq",
      expected: "#236AB1",
    }),
    step("if-visual", {
      source: "template",
      template: "1x1:I2qx/w==",
      tolerance: 0,
      region: "40,40,20,20",
    }),
    step("wait-region", { state: "stable", stableMs: 250, pollMs: 250 }),
    step("read-region", { region: "0,0,60,30", numeric: true }),
    {
      ...step("if-variable", {
        variable: "regionText",
        operator: "eq",
        expected: "42",
      }),
      id: "v-number",
    },
    step("click-visual", {
      region: "32,32,36,36",
      color: "#236AB1",
      confirmGone: true,
      confirmText: "42",
      confirmColor: "#FFFFFF",
      pollMs: 250,
    }),
  ];
}
