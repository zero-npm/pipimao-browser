import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ScriptRunner } from "../src/main/script-runner.ts";
import {
  prepareScript,
  parseScriptFileText,
  serializeScriptFile,
  inspectScriptFile,
  firstPreparedStep,
  readEditableScriptFile,
} from "../src/main/local-scripts.ts";
import {
  createDefaultScriptConfig,
  createClickTextStep,
  createRunLocalScriptStep,
  createNavigateUrlStep,
  parseScriptConfig,
  scriptPlan,
} from "../src/shared/scripts.ts";
const dir = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-local-script-"));
const click = (text, id = "click") => ({ ...createClickTextStep(id), text });
const local = (filePath, id = "local") => ({
  ...createRunLocalScriptStep(id),
  filePath,
});
const cfg = (steps, patch = {}) => ({
  ...createDefaultScriptConfig(),
  global: {
    intervalMs: 0,
    timeoutMs: 1000,
    cycles: 1,
    onError: "stop",
    ...patch,
  },
  steps,
});
const write = (folder, name, config) => {
  const file = path.join(folder, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, serializeScriptFile(config, name));
  return file;
};
const prepare = (c) =>
  prepareScript(c, undefined, new AbortController().signal);
test("editable import and export preserve empty drafts and rebase relative disabled references without executing them", async () => {
  const folder = dir(),
    empty = write(folder, "empty.json", cfg([]));
  assert.deepEqual((await readEditableScriptFile(empty)).config, cfg([]));
  const source = cfg([{ ...local("./missing.json"), enabled: false }]);
  const file = write(folder, "references.json", source),
    loaded = await readEditableScriptFile(file);
  assert.equal(
    loaded.config.steps[0].filePath,
    path.join(folder, "missing.json"),
  );
  assert.equal(loaded.config.steps[0].enabled, false);
  assert.equal(loaded.name, "references.json");
});
test("editable import refuses malformed, non-UTF8 and oversized files before returning any configuration", async () => {
  const folder = dir();
  for (const [name, content] of [
    ["broken.json", "{"],
    ["encoding.json", Buffer.from([0xff, 0xfe, 0x82])],
    ["large.json", "x".repeat(1024 * 1024 + 1)],
    ["unknown.json", JSON.stringify({ version: 99 })],
  ]) {
    const file = path.join(folder, name);
    fs.writeFileSync(file, content);
    await assert.rejects(() => readEditableScriptFile(file));
  }
  await assert.rejects(() => readEditableScriptFile("relative.json"));
});
async function done(runner, id) {
  for (let i = 0; i < 300; i++) {
    const r = runner.get(id);
    if (r && r.status !== "running") return r;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw Error("runner did not settle");
}
test("local file schema requires chosen path on run, validates delay/path and preserves old steps", () => {
  const c = cfg([local("C:/test.json")]);
  assert.equal(parseScriptConfig(c).steps[0].type, "run-local-script");
  for (const patch of [
    { filePath: 1 },
    { filePath: "x".repeat(4097) },
    { filePath: "a\u0000.json" },
    { delayMs: -1 },
    { delayMs: 60001 },
    { delayMs: "0" },
    { enabled: "true" },
  ])
    assert.throws(() => parseScriptConfig(cfg([{ ...c.steps[0], ...patch }])));
  assert.throws(() => scriptPlan(cfg([local("")])));
  for (const value of [null, 0, 60000])
    assert.equal(
      parseScriptConfig(cfg([{ ...c.steps[0], delayMs: value }])).steps[0]
        .delayMs,
      value,
    );
});
test("file parser accepts branded/raw/BOM UTF8, refuses malformed/unknown/old code", () => {
  const c = cfg([click("next")]);
  assert.deepEqual(parseScriptFileText(serializeScriptFile(c, "test")), c);
  assert.deepEqual(parseScriptFileText("\uFEFF" + JSON.stringify(c)), c);
  for (const value of [
    "{password:secret}",
    '{"format":"other","version":1}',
    JSON.stringify({ ...c, version: 2 }),
    JSON.stringify(cfg([{ id: "a", type: "javascript", code: "alert(1)" }])),
  ])
    assert.throws(() => parseScriptFileText(value));
  assert.throws(
    () => parseScriptFileText('{"password":"DO_NOT_EXPOSE"'),
    (e) => !e.message.includes("DO_NOT_EXPOSE"),
  );
});
test("prepare resolves relative nested files, permits repeated non-cyclic references and scopes repeated ids", async () => {
  const folder = dir();
  write(folder, "sub/leaf.json", cfg([click("leaf")]));
  const child = write(folder, "child.json", cfg([local("./sub/leaf.json")]));
  const p = await prepare(cfg([local(child, "a"), local(child, "b")]));
  assert.equal(firstPreparedStep(p).text, "leaf");
  assert.equal(p.cost, 6);
  assert.equal(p.nodes[0].child.nodes[0].child.fileName, "leaf.json");
});
for (const variant of ["direct", "indirect", "normalized"])
  test("cycles rejected before execution: " + variant, async () => {
    const folder = dir(),
      a = path.join(folder, "a.json"),
      b = path.join(folder, "b.json");
    write(
      folder,
      "a.json",
      cfg([
        local(
          variant === "direct"
            ? "a.json"
            : variant === "normalized"
              ? "./sub/../a.json"
              : "b.json",
        ),
      ]),
    );
    if (variant === "indirect") write(folder, "b.json", cfg([local("a.json")]));
    if (variant === "normalized") fs.mkdirSync(path.join(folder, "sub"));
    await assert.rejects(prepare(cfg([local(a)])), /循环引用/);
  });
for (const variant of [
  "missing",
  "old-extension",
  "invalid-json",
  "invalid-encoding",
  "directory",
  "relative-root",
  "too-big",
])
  test("unusable file is rejected: " + variant, async () => {
    const folder = dir();
    let file = path.join(folder, "file.json");
    if (variant === "old-extension") {
      file = path.join(folder, "legacy.zds");
      fs.writeFileSync(file, "{}");
    }
    if (variant === "invalid-json") fs.writeFileSync(file, "broken");
    if (variant === "invalid-encoding")
      fs.writeFileSync(file, Buffer.from([0xff, 0xfe, 0x7b]));
    if (variant === "directory") fs.mkdirSync(file);
    if (variant === "relative-root") file = "relative.json";
    if (variant === "too-big")
      fs.writeFileSync(file, " ".repeat(1024 * 1024 + 1));
    await assert.rejects(prepare(cfg([local(file)])));
  });
test("disabled missing reference does not read file", async () => {
  const p = await prepare(
    cfg([{ ...local("missing.json"), enabled: false }, click("valid")]),
  );
  assert.equal(p.nodes.length, 1);
});
test("depth, unique file count, expanded action and total byte limits are enforced", async () => {
  for (const limit of ["depth", "files", "visits", "bytes"]) {
    const folder = dir();
    let root;
    if (limit === "depth") {
      for (let i = 0; i < 9; i++)
        write(
          folder,
          i + ".json",
          cfg(i === 8 ? [click("leaf")] : [local(i + 1 + ".json")]),
        );
      root = cfg([local(path.join(folder, "0.json"))]);
    }
    if (limit === "files") {
      const refs = [];
      for (let i = 0; i < 33; i++)
        refs.push(
          local(write(folder, i + ".json", cfg([click("leaf")])), "r" + i),
        );
      root = cfg(refs);
    }
    if (limit === "visits") {
      const file = write(
        folder,
        "many.json",
        cfg(
          Array.from({ length: 11 }, (_, i) => click("leaf", "s" + i)),
          { cycles: 1000 },
        ),
      );
      root = cfg([local(file)]);
    }
    if (limit === "bytes") {
      const refs = [];
      for (let i = 0; i < 5; i++) {
        const file = write(folder, i + ".json", cfg([click("leaf")]));
        fs.appendFileSync(file, " ".repeat(900000));
        refs.push(local(file, "r" + i));
      }
      root = cfg(refs);
    }
    await assert.rejects(
      prepare(root),
      limit === "depth"
        ? /8层/
        : limit === "files"
          ? /32个/
          : limit === "visits"
            ? /10000/
            : /4 MiB/,
    );
  }
});
test("abort before preparation does not read or execute", async () => {
  const signal = new AbortController();
  signal.abort();
  await assert.rejects(
    prepareScript(cfg([local("C:/missing.json")]), undefined, signal.signal),
    /停止/,
  );
});
test("export inspection reports file summary without executing it", async () => {
  const file = write(dir(), "child.json", cfg([click("next")], { cycles: 2 }));
  assert.deepEqual(await inspectScriptFile(file), {
    filePath: file,
    name: "child.json",
    stepCount: 1,
    cycles: 2,
  });
});
test("nested execution returns to parent and honors child cycles without resetting the target", async () => {
  const file = write(dir(), "child.json", cfg([click("child")], { cycles: 2 })),
    calls = [],
    runner = new ScriptRunner(() => {});
  runner.start(
    cfg([click("before", "before"), local(file), click("after", "after")]),
    {
      id: "target",
      available: () => true,
      clickText: async (step) => {
        calls.push(step.text);
        return "clicked";
      },
    },
  );
  const r = await done(runner, "target");
  assert.equal(r.status, "completed");
  assert.deepEqual(calls, ["before", "child", "child", "after"]);
  assert.equal(r.completedSteps, 3);
  assert.equal(r.totalSteps, 3);
  assert.ok(r.logs.some((l) => l.message.includes("child.json")));
});
test("invalid dependency preflight prevents earlier parent actions", async () => {
  const runner = new ScriptRunner(() => {});
  let calls = 0;
  runner.start(
    cfg([click("before"), local(path.join(dir(), "missing.json"))]),
    {
      id: "t",
      available: () => true,
      clickText: async () => {
        calls++;
        return "clicked";
      },
    },
  );
  assert.equal((await done(runner, "t")).status, "failed");
  assert.equal(calls, 0);
});
for (const parentPolicy of ["stop", "continue"])
  for (const childPolicy of ["stop", "continue"])
    test(`nested failure propagates: parent ${parentPolicy}, child ${childPolicy}`, async () => {
      const file = write(
          dir(),
          "child.json",
          cfg([click("fail", "fail"), click("child-after", "after")], {
            onError: childPolicy,
          }),
        ),
        calls = [],
        runner = new ScriptRunner(() => {});
      runner.start(
        cfg([local(file), click("parent-after", "after")], {
          onError: parentPolicy,
        }),
        {
          id: "t",
          available: () => true,
          clickText: async (s) => {
            calls.push(s.text);
            if (s.text === "fail") throw Error("not found");
            return "clicked";
          },
        },
      );
      const r = await done(runner, "t");
      assert.equal(r.status, "failed");
      assert.equal(r.failures, 1);
      assert.deepEqual(calls, [
        "fail",
        ...(childPolicy === "continue" ? ["child-after"] : []),
        ...(parentPolicy === "continue" ? ["parent-after"] : []),
      ]);
    });
test("stop during nested wait aborts the child and prevents following parent steps", async () => {
  const file = write(dir(), "child.json", cfg([click("wait")])),
    calls = [],
    runner = new ScriptRunner(() => {});
  runner.start(cfg([local(file), click("after", "after")]), {
    id: "t",
    available: () => true,
    clickText: async (s, _timeout, signal) => {
      calls.push(s.text);
      await new Promise((resolve, reject) =>
        signal.addEventListener("abort", () => reject(Error("stopped")), {
          once: true,
        }),
      );
      return "never";
    },
  });
  for (let i = 0; i < 100 && !calls.length; i++)
    await new Promise((r) => setTimeout(r, 5));
  runner.stop("t");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(runner.get("t").status, "stopped");
  assert.deepEqual(calls, ["wait"]);
});
test("run uses one immutable file snapshot; next run sees updates", async () => {
  const folder = dir(),
    file = write(folder, "child.json", cfg([click("old")])),
    calls = [],
    runner = new ScriptRunner(() => {});
  let changed = false;
  const target = {
    id: "t",
    available: () => true,
    clickText: async (s) => {
      calls.push(s.text);
      if (!changed) {
        changed = true;
        write(folder, "child.json", cfg([click("new")]));
      }
      return "clicked";
    },
  };
  const config = cfg([local(file)], { cycles: 2 });
  runner.start(config, target);
  assert.equal((await done(runner, "t")).status, "completed");
  assert.deepEqual(calls, ["old", "old"]);
  runner.start(cfg([local(file)]), target);
  await done(runner, "t");
  assert.deepEqual(calls, ["old", "old", "new"]);
});
test("single local-item test retains child cycles but ignores parent cycles", async () => {
  const file = write(dir(), "child.json", cfg([click("child")], { cycles: 2 })),
    calls = [],
    runner = new ScriptRunner(() => {});
  runner.start(
    cfg([local(file), click("skip", "skip")], { cycles: 3 }),
    {
      id: "t",
      available: () => true,
      clickText: async (s) => {
        calls.push(s.text);
        return "clicked";
      },
    },
    "local",
  );
  assert.equal((await done(runner, "t")).status, "completed");
  assert.deepEqual(calls, ["child", "child"]);
});
