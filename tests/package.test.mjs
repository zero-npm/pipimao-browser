import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { packageApp } from "../scripts/package-app.mjs";

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-package-"));
  for (const dir of [
    "runtime",
    "dist-electron",
    "dist-renderer",
    "release/win-unpacked/resources/app/dist-electron",
  ])
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  const runtime = path.join(root, "runtime/electron.exe"),
    legacy = path.join(root, "release/win-unpacked"),
    app = path.join(legacy, "resources/app");
  fs.writeFileSync(runtime, "known-test-runtime");
  fs.writeFileSync(path.join(root, "runtime/version"), "test-runtime");
  fs.copyFileSync(runtime, path.join(legacy, "皮皮猫浏览器.exe"));
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ version: "0.3.1" }),
  );
  fs.writeFileSync(
    path.join(root, "dist-electron/main.cjs"),
    "new application code",
  );
  fs.writeFileSync(
    path.join(root, "dist-renderer/index.html"),
    "new full-width UI",
  );
  fs.writeFileSync(
    path.join(app, "dist-electron/main.cjs"),
    "old running code",
  );
  fs.writeFileSync(
    path.join(app, "package.json"),
    JSON.stringify({
      name: "pipimao-browser",
      version: "0.3.0",
      main: "dist-electron/main.cjs",
    }),
  );
  return { root, runtime, legacy, app };
}
test("publishes a versioned bundle to both entrypoints without replacing running code or runtime", async () => {
  const f = fixture(),
    binary = path.join(f.legacy, "皮皮猫浏览器.exe"),
    time = fs.statSync(binary).mtimeMs;
  await packageApp(f.root, f.runtime);
  for (const directory of [
    f.legacy,
    path.join(f.root, "release/win-unpacked-latest"),
  ]) {
    const app = path.join(directory, "resources/app"),
      manifest = JSON.parse(
        fs.readFileSync(path.join(app, "package.json"), "utf8"),
      );
    assert.equal(manifest.version, "0.3.1");
    assert.ok(manifest.main.startsWith("bundles/0.3.1-"));
    assert.equal(
      fs.readFileSync(path.join(app, manifest.main), "utf8"),
      "new application code",
    );
  }
  assert.equal(
    fs.readFileSync(path.join(f.app, "dist-electron/main.cjs"), "utf8"),
    "old running code",
  );
  assert.equal(fs.statSync(binary).mtimeMs, time);
  assert.equal(
    JSON.parse(
      fs.readFileSync(path.join(f.app, "package.previous.json"), "utf8"),
    ).version,
    "0.3.0",
  );
  await packageApp(f.root, f.runtime);
  assert.equal(fs.readdirSync(path.join(f.app, "bundles")).length, 1);
  assert.equal(fs.statSync(binary).mtimeMs, time);
});
test("a missing build cannot replace the old entrypoint manifest", async () => {
  const f = fixture(),
    manifest = path.join(f.app, "package.json"),
    before = fs.readFileSync(manifest, "utf8");
  const from = path.resolve(f.root, "dist-renderer"),
    to = path.resolve(f.root, "unbuilt-renderer");
  assert.ok(
    from.startsWith(path.resolve(f.root) + path.sep) &&
      to.startsWith(path.resolve(f.root) + path.sep),
  );
  fs.renameSync(from, to);
  await assert.rejects(packageApp(f.root, f.runtime));
  assert.equal(fs.readFileSync(manifest, "utf8"), before);
});
test("release directory junctions cannot redirect application writes outside release", async () => {
  const f = fixture(),
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "pipimao-outside-"));
  fs.symlinkSync(
    outside,
    path.join(f.root, "release/win-unpacked-latest"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await assert.rejects(packageApp(f.root, f.runtime), /outside/);
  assert.deepEqual(fs.readdirSync(outside), []);
});
