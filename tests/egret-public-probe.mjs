import fs from "node:fs";
import path from "node:path";
// Read-only anonymous compatibility probe. No supplied login parameters, resource packs,
// audio, game server requests or user actions are allowed in this session.
export async function probePublicEgret({
  page,
  go,
  url,
  state,
  read,
  delay,
  evaluate,
  out,
}) {
  if (!process.env.PIPIMAO_EGRET_TEST_ORIGIN) return;
  const origin = new URL(process.env.PIPIMAO_EGRET_TEST_ORIGIN).origin;
  const original = (await state()).activeId;
  const result = {
    entry: origin + "/h5/index.html",
    anonymous: true,
    staticOnly: true,
    actions: 0,
    blocked: 0,
  };
  let tab, id;
  try {
    const response = await fetch(origin + "/h5/manifest.json", {
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error("public manifest unavailable");
    const manifest = await response.json();
    const scripts = [...manifest.initial, ...manifest.game].filter((p) =>
      /^js\/[\w.-]+\.js$/.test(p),
    );
    const allow = [
      "/h5/index.html",
      "/h5/manifest.json",
      ...scripts.map((p) => "/h5/" + p),
    ];
    await page.evaluate(() => window.pipimao.action("private-tab"));
    tab = (await state()).activeId;
    // Initialize a guest in the fresh private space before attaching the restrictive filter.
    id = await go(url + "/");
    await evaluate(
      ({ webContents }, arg) => {
        const c = webContents.fromId(arg.id);
        c.__publicProbeBlocked = 0;
        c.session.webRequest.onBeforeRequest(
          { urls: ["<all_urls>"] },
          (d, done) => {
            let ok = false;
            try {
              const u = new URL(d.url);
              ok =
                d.method === "GET" &&
                u.origin === arg.origin &&
                (!u.search ||
                  (u.pathname === "/h5/manifest.json" &&
                    /^\?v=[\d.]+$/.test(u.search))) &&
                arg.allow.includes(u.pathname);
            } catch {}
            if (!ok) c.__publicProbeBlocked++;
            done({ cancel: !ok });
          },
        );
        return true;
      },
      { id, allow, origin },
    );
    await go(result.entry);
    for (let i = 0; i < 24; i++) {
      if (await read(id, "!!document.querySelector('.egret-player canvas')"))
        break;
      await delay(400);
    }
    result.tree = await page.evaluate(() => window.pipimao.inspectUiTree());
    result.runtime = await read(
      id,
      "(()=>{const e=window.egret,p=document.querySelector('.egret-player')?.['egret-player'],s=p?.stage||p?.player?.stage;return {title:document.title,engineVersion:e?.Capabilities?.engineVersion||'',stageAvailable:!!s,canvasAvailable:!!document.querySelector('.egret-player canvas'),stageWidth:s?.stageWidth||0,stageHeight:s?.stageHeight||0}})()",
    );
    result.blocked = await evaluate(
      ({ webContents }, id) => webContents.fromId(id).__publicProbeBlocked || 0,
      id,
    );
    result.completed = true;
  } catch (error) {
    result.completed = false;
    result.error = String(error.message);
  } finally {
    if (id)
      await evaluate(({ webContents }, id) => {
        webContents.fromId(id)?.session.webRequest.onBeforeRequest(null);
        return true;
      }, id).catch(() => {});
    if (tab) await page.evaluate((id) => window.pipimao.tab("close", id), tab);
    await page.evaluate((id) => window.pipimao.tab("activate", id), original);
    fs.writeFileSync(
      path.join(out, "egret-public-probe.json"),
      JSON.stringify(result, null, 2),
    );
  }
  return result;
}
