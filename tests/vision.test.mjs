import { FrameQueue } from "../src/core/browser/frame-queue.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  createAdvancedStep,
  validateAdvancedRun,
} from "../src/shared/advanced-scripts.ts";
import {
  colorAt,
  locate,
  regionBox,
  selectionBox,
  regionChanged,
  packTemplate,
} from "../src/shared/vision.ts";
import { runVision } from "../src/core/browser/vision-runner.ts";
import { accountTemplates } from "../cloud/desktop/account-scripts.mjs";
import {
  serializeScriptFile,
  parseScriptFileText,
} from "../src/shared/script-files.ts";
import { createDefaultScriptConfig } from "../src/shared/scripts.ts";

function frame(width = 8, height = 4) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}
function paint(f, x, y, r, g, b, a = 255) {
  f.data.set([r, g, b, a], (y * f.width + x) * 4);
}
function step(type, p = {}) {
  const step = createAdvancedStep(type, "visual");
  Object.assign(step.params, p);
  return step;
}
test("colors, connected components, tolerance and offset points respect selected boundaries", () => {
  const f = frame(),
    p = step("if-visual", { color: "#FF0201", tolerance: 2 }).params;
  paint(f, 1, 1, 253, 0, 0);
  paint(f, 2, 1, 255, 2, 1);
  paint(f, 3, 1, 0, 255, 0);
  paint(f, 6, 3, 255, 2, 1);
  assert.equal(colorAt(f, 1, 1), "#FD0000");
  assert.deepEqual(
    locate(f, p, 3).map((h) => [h.x, h.y, h.width]),
    [
      [1, 1, 2],
      [6, 3, 1],
    ],
  );
  p.offsets = "1,0,#00FF00";
  assert.deepEqual(
    locate(f, p, 2).map((h) => [h.tapX, h.tapY]),
    [[2, 1]],
  );
  p.region = "0,0,37.5,100";
  assert.equal(locate(f, p, 2).length, 0);
  assert.throws(() => regionBox(f, "0,0,102,1"));
});
test("template alpha mask, tolerance score, fixed and ranged scale", () => {
  const tile = frame(2, 1),
    f = frame();
  paint(tile, 0, 0, 0, 1, 0, 0);
  paint(tile, 1, 0, 17, 18, 19);
  paint(f, 4, 1, 17, 20, 19);
  const p = step("if-visual", {
    source: "template",
    template: packTemplate(tile, { x: 0, y: 0, width: 2, height: 1 }),
    tolerance: 2,
  }).params;
  const [hit] = locate(f, p, 2);
  assert.deepEqual([hit.x, hit.y, hit.width], [3, 1, 2]);
  assert.equal(hit.score, 1 - 2 / 255);
  p.tolerance = 1;
  assert.deepEqual(locate(f, p, 1), []);
  paint(tile, 0, 0, 96, 70, 42);
  paint(f, 0, 0, 96, 70, 42);
  paint(f, 1, 0, 96, 70, 42);
  paint(f, 2, 0, 17, 18, 19);
  paint(f, 3, 0, 17, 18, 19);
  f.data.copyWithin(f.width * 4, 0, 16);
  p.template = packTemplate(tile, { x: 0, y: 0, width: 2, height: 1 });
  p.scale = 200;
  assert.deepEqual(
    locate(f, p, 1).map((h) => [h.x, h.y, h.width, h.height]),
    [[0, 0, 4, 2]],
  );
  p.scale = 150;
  p.scaleEnd = 200;
  assert.ok(locate(f, p, 8).some((h) => h.width === 4));
  assert.throws(() =>
    validateAdvancedRun(
      step("if-visual", { source: "template", template: "missing" }),
    ),
  );
});
test("changes outside the region are ignored; duplicate or stale targets never receive a tap", async () => {
  const f = frame(),
    g = frame();
  paint(g, 7, 3, 255, 0, 0);
  assert.equal(regionChanged(f, g, regionBox(f, "0,0,50,50"), 0), false);
  paint(f, 0, 0, 255, 0, 0);
  paint(g, 0, 0, 255, 0, 0);
  const run = async (
    frames,
    p = {},
    tap = async () => assert.fail("unexpected tap"),
  ) => {
    let index = 0;
    return runVision(
      step("click-visual", p),
      {},
      {
        viewport: async () => ({
          doc: 1,
          url: "mock",
          width: 80,
          height: 40,
          left: 0,
          top: 0,
          scale: 1,
        }),
        pixels: async () => frames[Math.min(index++, frames.length - 1)],
        tap,
      },
      Date.now() + 2000,
      new AbortController().signal,
    );
  };
  await assert.rejects(run([g]), /多个目标/);
  await assert.rejects(run([f, g]), /目标发生变化/);
  const taps = [];
  await run([f, f, frame()], { confirmGone: true, pollMs: 250 }, async (x, y) =>
    taps.push([x, y]),
  );
  assert.deepEqual(taps, [[5, 5]]);
  await assert.rejects(
    run([f], {}, async () => {
      throw Error("transport");
    }),
    /结果不确定/,
  );
});
test("template pixels round-trip offline, are deduplicated within an account, and missing references identify the step", () => {
  const template = "1x1:I2qx/w==",
    config = createDefaultScriptConfig();
  config.steps = [
    step("if-visual", { source: "template", template }),
    { ...step("click-visual", { source: "template", template }), id: "click" },
  ];
  assert.deepEqual(
    parseScriptFileText(serializeScriptFile(config, "take")),
    config,
  );
  const rows = {
    revision: 1,
    scripts: [
      { config, name: "take" },
      { config, name: "next" },
    ],
    clients: {},
  };
  const stored = accountTemplates.encode(rows);
  assert.equal(Object.keys(stored.templates).length, 1);
  assert.deepEqual(accountTemplates.decode(stored), rows);
  assert.deepEqual(accountTemplates.decode(rows), rows);
  assert.deepEqual(
    Object.keys(accountTemplates.encode({ ...rows, scripts: [] }).templates),
    [],
  );
  assert.throws(
    () => accountTemplates.decode({ ...stored, templates: {} }),
    /take 第 1 项/,
  );
  const incomplete = structuredClone(config);
  incomplete.steps[1].params.template = "";
  assert.throws(
    () => parseScriptFileText(JSON.stringify(incomplete)),
    /第 2 项缺少图像模板/,
  );
  assert.throws(
    () => serializeScriptFile(incomplete, "missing"),
    /第 2 项缺少图像模板/,
  );
});

test("queued windows retain order, release after errors, and discard aborted and expired requests", async () => {
  const queue = new FrameQueue(1),
    end = Date.now() + 5000,
    signal = new AbortController().signal;
  const started = [];
  let release;
  const first = queue.run(
    end,
    signal,
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const next = queue.run(end, signal, async () => {
    started.push(1);
    throw Error("capture");
  });
  const stopping = new AbortController();
  const stopped = queue.run(end, stopping.signal, async () =>
    assert.fail("cancelled capture started"),
  );
  const expired = queue.run(Date.now() + 15, signal, async () =>
    assert.fail("expired capture started"),
  );
  const last = queue.run(end, signal, async () => started.push(2));
  stopping.abort();
  await assert.rejects(stopped, /停止/);
  await assert.rejects(expired, /超时/);
  assert.deepEqual(started, []);
  release();
  await first;
  await assert.rejects(next, /capture/);
  await last;
  assert.deepEqual(started, [1, 2]);
});

test("point bounds, existence scans and cropped template clicks retain full viewport coordinates", async () => {
  assert.deepEqual(
    selectionBox({ width: 17, height: 13 }, { point: [100, 100] }),
    { x: 16, y: 12, width: 1, height: 1 },
  );
  const f = frame(8, 4),
    work = {};
  paint(f, 0, 1, 255, 0, 0);
  paint(f, 1, 1, 0, 255, 0);
  const p = step("if-visual", {
    color: "#FF0000",
    offsets: "1,0,#00FF00",
    tolerance: 0,
  }).params;
  assert.equal(locate(f, p, 1, { existenceOnly: true, work }).length, 1);
  assert.equal(work.mask, undefined);
  assert.equal(work.queue, undefined);
  p.region = "0,0,12.5,100";
  assert.equal(locate(f, p, 1, { existenceOnly: true }).length, 0);
  const area = "25,25,50,50",
    crop = { x: 4, y: 2, fullWidth: 16, fullHeight: 8 };
  const tile = frame(1, 1);
  paint(tile, 0, 0, 120, 18, 20);
  for (const y of [1, 2]) for (const x of [2, 3]) paint(f, x, y, 120, 18, 20);
  const taps = [];
  const click = step("click-visual", {
    source: "template",
    region: area,
    relativeScale: true,
    referenceWidth: 8,
    scale: 100,
    template: packTemplate(tile, { x: 0, y: 0, width: 1, height: 1 }),
    tolerance: 0,
  });
  await runVision(
    click,
    {},
    {
      viewport: async () => ({
        doc: 1,
        url: "fixture",
        width: 160,
        height: 80,
        left: 77,
        top: 101,
        scale: 2,
      }),
      pixels: async (selection) => {
        assert.deepEqual(selection.region, [25, 25, 50, 50]);
        return { ...f, crop };
      },
      tap: async (x, y) => taps.push([x, y]),
    },
    Date.now() + 1000,
    new AbortController().signal,
  );
  assert.deepEqual(taps, [[75, 45]]);
});
