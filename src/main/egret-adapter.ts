import type { WebContents } from "electron";
import { randomUUID, randomInt } from "node:crypto";
import { bounded } from "./page-world.ts";
import { egretPage } from "./egret-page.ts";
import { ScriptHaltError, scriptDelay } from "./script-runner.ts";
import { locateUiText } from "../shared/ui-tree.ts";
import type { UiTreeSnapshot, UiTextNode } from "../shared/ui-tree.ts";
import type { ClickTextStep } from "../shared/scripts.ts";
export async function egretOperation(
  c: WebContents,
  args: Parameters<typeof egretPage>[0],
  deadline: number,
  signal: AbortSignal,
): Promise<any> {
  if (c.isDestroyed()) throw Error("目标网页已关闭");
  const result: any = await bounded(
    c.executeJavaScript(
      `(()=>{try{return {value:(${egretPage.toString()})(${JSON.stringify(args)})}}catch(error){return {error:String(error.message||error)}}})()`,
    ),
    deadline,
    signal,
  );
  if (result?.error)
    throw Error("Egret 适配器读取失败：" + result.error.slice(0, 150));
  return result?.value;
}
export async function readEgretTree(
  c: WebContents,
  deadline: number,
  signal: AbortSignal,
): Promise<UiTreeSnapshot> {
  return egretOperation(c, {}, deadline, signal);
}
const inputs = new WeakSet<WebContents>();
export async function clickEgretNode(
  c: WebContents,
  snapshot: UiTreeSnapshot,
  node: UiTextNode,
  deadline: number,
  signal: AbortSignal,
) {
  const nonce = randomUUID();
  let attached = false,
    down = false,
    mobile = false,
    point = node.point;
  if (inputs.has(c))
    throw new ScriptHaltError("该页面已有画布点击，未重复派发");
  inputs.add(c);
  const send = (method: string, params: Record<string, unknown>) =>
    bounded(c.debugger.sendCommand(method, params), deadline, signal);
  try {
    if (c.debugger.isAttached())
      throw Error("页面调试通道已被占用，请关闭该页开发者工具后重试");
    c.debugger.attach("1.3");
    attached = true;
    await scriptDelay(40, signal);
    const arm = await egretOperation(
      c,
      {
        op: "arm",
        nonce,
        expected: { ...node, documentId: snapshot.documentId },
      },
      deadline,
      signal,
    );
    if (!arm?.valid) throw Error(arm?.reason || "画布点击目标已变化");
    point = arm.point;
    mobile = arm.mobile;
    if (signal.aborted) throw Error("脚本已停止");
    down = true;
    if (mobile) {
      await send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [
          { x: point.x, y: point.y, id: 1, radiusX: 1, radiusY: 1, force: 1 },
        ],
      });
      await send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    } else {
      await send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: point.x,
        y: point.y,
        button: "left",
        clickCount: 1,
      });
      await send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: point.x,
        y: point.y,
        button: "left",
        clickCount: 1,
      });
    }
    down = false;
    await scriptDelay(60, signal);
    const ack = await egretOperation(c, { op: "ack", nonce }, deadline, signal);
    if (!ack?.acknowledged)
      throw Error("未确认 Egret 目标接收到点击，已阻止后续动作；不会自动重试");
  } catch (error) {
    throw new ScriptHaltError((error as Error).message);
  } finally {
    if (attached && !c.isDestroyed()) {
      if (down)
        await Promise.race([
          c.debugger
            .sendCommand(
              mobile ? "Input.dispatchTouchEvent" : "Input.dispatchMouseEvent",
              mobile
                ? { type: "touchCancel", touchPoints: [] }
                : {
                    type: "mouseReleased",
                    x: point.x,
                    y: point.y,
                    button: "left",
                    clickCount: 1,
                  },
            )
            .catch(() => {}),
          new Promise((r) => setTimeout(r, 300)),
        ]);
      try {
        c.debugger.detach();
      } catch {}
      await egretOperation(
        c,
        { op: "release" },
        Date.now() + 400,
        new AbortController().signal,
      ).catch(() => {});
    }
    inputs.delete(c);
  }
}
export async function tryEgretClick(
  c: WebContents,
  step: ClickTextStep,
  deadline: number,
  signal: AbortSignal,
) {
  const snapshot = await readEgretTree(c, deadline, signal);
  if (snapshot.status !== "ready")
    return { found: false, matches: 0, reason: snapshot.reason };
  let selected: ReturnType<typeof locateUiText>;
  try {
    selected = locateUiText(snapshot, step, (upper) => randomInt(upper));
  } catch (error) {
    return { found: false, matches: 0, reason: (error as Error).message };
  }
  if (!selected.node)
    return { found: false, matches: selected.matches, reason: selected.reason };
  await clickEgretNode(c, snapshot, selected.node, deadline, signal);
  return {
    found: true,
    matches: selected.matches,
    message: `已点击 Egret 文字“${step.text.slice(0, 60)}”（第 ${selected.selectedIndex}/${selected.matches} 个）；引擎触摸事件已确认，业务结果以页面为准`,
  };
}
