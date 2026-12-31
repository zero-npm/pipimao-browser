import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const runtime = path.join(root, "node_modules/electron/dist/electron.exe");
const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
const appEnv = { ...process.env };
delete appEnv.ELECTRON_RUN_AS_NODE;
const run = (args, env = nodeEnv) => {
  const r = spawnSync(runtime, args, {
    cwd: root,
    env,
    stdio: "inherit",
  });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status || 1);
};
const compile = () => run(["scripts/build-main.mjs", ...(task==="dev"?["--development"]:[])]);
const check = () => run(["node_modules/typescript/bin/tsc", "--noEmit"]);
const build = () => {
  check();
  compile();
  run(["node_modules/vite/bin/vite.js", "build"]);
};
const start = (env = appEnv) =>
  spawn(runtime, ["."], { cwd: root, env, stdio: "inherit" });
const task = process.argv[2] || "dev";
if (task === "typecheck") check();
else if (task === "android:assets") { build(); run(["scripts/build-android.mjs"]); }
else if (task === "test:android") run(["tests/android-smoke.mjs"]);
else if (task === "test:account:devices") run(["tests/account-devices.mjs"]);
else if (task === "test:ocr") run(["tests/ocr-native.mjs"]);
else if (task === "test:ocr:linux") run(["tests/ocr-linux-smoke.mjs"]);
else if (task === "build") build();
else if (task === "start") {
  build();
  start();
} else if (task === "test")
  run([
    "--test",
    "tests/navigation.test.mjs",
      "tests/ai-assistant.test.mjs",
      "tests/ai-page.test.mjs",
      "tests/item-hooks.test.mjs",
      "tests/download-storage.test.mjs",
    "tests/legacy.test.mjs",
    "tests/android-capabilities.test.mjs",
    "tests/android-timers.test.mjs",
    "tests/account-sync.test.mjs",
    "tests/window-seats.test.mjs",
    "tests/promotions.test.mjs",
    "tests/store.test.mjs",
    "tests/scripts.test.mjs",
    "tests/ui-tree.test.mjs",
    "tests/visual-text.test.mjs",
    "tests/vision.test.mjs",
    "tests/reload.test.mjs",
    "tests/navigate.test.mjs",
    "tests/local-scripts.test.mjs",
    "tests/advanced.test.mjs",
    "tests/runtime-values.test.mjs",
    "tests/random-input.test.mjs",
    "tests/recording.test.mjs",
    "tests/package.test.mjs",
    "tests/release-audit.test.mjs",
  ]);
else if (task === "test:ui") {
  build();
  run(["tests/ui.mjs"]);
} else if (task === "pack" || task === "pack:candidate") {
  if(task==="pack")run(["scripts/check-platforms.mjs"]);
  if(task==="pack" && !process.env.PIPIMAO_ANDROID_KEYSTORE)
    throw Error("正式打包需要配置 Android 发布签名");
  const variant = task==="pack" ? "Release" : "Candidate";
  const gradle = spawnSync("cmd.exe", ["/d", "/c", "android\\gradlew.bat", "-p", "android", ":app:assemble" + variant],
    {cwd:root, env:appEnv, stdio:"inherit"});
  if(gradle.error || gradle.status!==0) throw gradle.error || Error("Android 安装包构建失败");
  build();
  run(["scripts/package-hardened.mjs", task==="pack"?"--sign":"--candidate"],{...nodeEnv,ELECTRON_NO_ASAR:"1"});
} else if (task === "dev") {
  compile();
  const vite = spawn(runtime, ["node_modules/vite/bin/vite.js"], {
    env: nodeEnv,
    cwd: root,
    stdio: "inherit",
  });
  let app;
  const stop = () => {
    app?.kill();
    vite.kill();
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch("http://127.0.0.1:5173");
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!ready) {
    stop();
    throw new Error("Vite failed to start.");
  }
  app = start({ ...appEnv, PIPIMAO_DEV_SERVER_URL: "http://127.0.0.1:5173" });
  app.on("exit", () => vite.kill());
} else throw new Error(`Unknown task: ${task}`);
