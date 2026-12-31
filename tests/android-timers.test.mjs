import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";

test("Android intervals have a single native alarm and cancel inside their callback", () => {
  const messages = [];
  const host = {PipimaoNative:{postMessage: raw => messages.push(JSON.parse(raw))}};
  runInNewContext(readFileSync(new URL("../src/platforms/android/bootstrap.js", import.meta.url), "utf8"),host);
  let count = 0;
  const id = host.setInterval(() => {
    if (++count === 2) host.clearInterval(id);
  }, 10);
  assert.deepEqual(messages.map(m => m.method), ["timer.schedule"]);
  host.pipimaoAndroidTimer(id);
  host.pipimaoAndroidTimer(id);
  host.pipimaoAndroidTimer(id);
  assert.equal(count,2);
  assert.deepEqual(messages.map(m => m.method),["timer.schedule","timer.schedule","timer.cancel"]);
  let fired=0;
  const once=host.setTimeout(()=>fired++,5);
  host.clearTimeout(once);
  host.pipimaoAndroidTimer(once);
  assert.equal(fired,0);
});
