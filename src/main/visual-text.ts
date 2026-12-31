import type { WebContents } from "electron";
import type { Settings } from "../shared/types.ts";
import { ocrTree } from "../core/browser/ocr-tree.ts";
export { ocrTree } from "../core/browser/ocr-tree.ts";
import { locateUiText } from "../shared/ui-tree.ts";
import type { ClickTextStep } from "../shared/scripts.ts";
import { recognizeImage } from "./script-ocr.ts";
import { ScriptHaltError } from "./script-runner.ts";
import { bounded, WORLD } from "./page-world.ts";
import { randomInt, createHash } from "node:crypto";
let settings: () => Settings = () => ({}) as Settings;
export function configureTextRecognition(get: () => Settings) {
  settings = get;
}
export function visualSettings() {
  return settings();
}
export function requireAiIfEnabled() {
  if (settings().aiEnabled)
    throw new ScriptHaltError(
      "已到达 AI 识别兜底，但当前只提供接口配置，尚未接入模型服务；请关闭 AI 或配置可识别的 DOM/Egret/OCR 目标",
    );
}
const metadata = async (c: WebContents, end: number, signal: AbortSignal) =>
  bounded(
    c.executeJavaScriptInIsolatedWorld(WORLD, [
      {
        code: "({documentId:String(performance.timeOrigin),width:innerWidth,height:innerHeight,url:location.href,mobile:/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)})",
      },
    ]),
    end,
    signal,
  ) as Promise<{
    documentId: string;
    width: number;
    height: number;
    url: string;
    mobile: boolean;
  }>;
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
export async function captureTextFrame(
  c: WebContents,
  end: number,
  signal: AbortSignal,
) {
  const meta = await metadata(c, end, signal);
  if (
    meta.width < 1 ||
    meta.height < 1 ||
    meta.width > 4096 ||
    meta.height > 4096
  )
    throw new ScriptHaltError("OCR视口尺寸不支持");
  const image = await bounded(c.capturePage(), end, signal);
  const factor = Math.min(1, 1600 / Math.max(meta.width, meta.height)),
    width = Math.round(meta.width * factor),
    height = Math.round(meta.height * factor);
  const png = image.resize({ width, height, quality: "best" }).toPNG();
  const after = await metadata(c, end, signal);
  if (JSON.stringify(meta) !== JSON.stringify(after))
    throw new ScriptHaltError("截图时网页发生变化，未继续识别");
  return { meta, png, width, height, fingerprint: hash(png) };
}
export async function readOcrTree(
  c: WebContents,
  end: number,
  signal: AbortSignal,
) {
  if (!settings().ocrEnabled) return null;
  const frame = await captureTextFrame(c, end, signal);
  const result = await recognizeImage(
    frame.png,
    Math.max(1, end - Date.now()),
    signal,
    true,
  );
  if (!result.available)
    throw new ScriptHaltError(result.message || "本机OCR不可用");
  return { tree: ocrTree(result.lines || [], frame,process.platform==='linux'?'Tesseract OCR':'Windows OCR'), frame };
}
export async function tryVisualClick(
  c: WebContents,
  step: ClickTextStep,
  end: number,
  signal: AbortSignal,
) {
  const first = await readOcrTree(c, end, signal);
  if (first) {
    const selected = locateUiText(first.tree, step, (n) => randomInt(n));
    if (selected.node) {
      if (!step.verifyText?.trim())
        throw new ScriptHaltError(
          "OCR点击必须填写“点击后验证文字”；未派发点击",
        );
      const second = await readOcrTree(c, end, signal);
      if (
        !second ||
        second.frame.fingerprint !== first.frame.fingerprint ||
        second.tree.documentId !== first.tree.documentId
      )
        throw new ScriptHaltError("OCR复核时画面已变化；未派发点击");
      const check = locateUiText(
        second.tree,
        { ...step, index: selected.selectedIndex! },
        () => 0,
      );
      if (
        !check.node ||
        check.node.text !== selected.node.text ||
        Math.abs(check.node.point.x - selected.node.point.x) > 1 ||
        Math.abs(check.node.point.y - selected.node.point.y) > 1
      )
        throw new ScriptHaltError("OCR两次结果不一致；未派发点击");
      const fresh = await captureTextFrame(c, end, signal);
      if (
        fresh.fingerprint !== first.frame.fingerprint ||
        JSON.stringify(fresh.meta) !== JSON.stringify(first.frame.meta)
      )
        throw new ScriptHaltError("OCR点击前画面发生变化；未派发点击");
      if (c.debugger.isAttached())
        throw new ScriptHaltError("请关闭该页开发者工具后进行OCR点击");
      let down = false;
      try {
        c.debugger.attach("1.3");
        const p = check.node.point;
        if (signal.aborted) throw Error("脚本已停止");
        down = true;
        await bounded(
          c.debugger.sendCommand(
            first.frame.meta.mobile
              ? "Input.dispatchTouchEvent"
              : "Input.dispatchMouseEvent",
            first.frame.meta.mobile
              ? { type: "touchStart", touchPoints: [{ x: p.x, y: p.y, id: 1 }] }
              : {
                  type: "mousePressed",
                  x: p.x,
                  y: p.y,
                  button: "left",
                  clickCount: 1,
                },
          ),
          end,
          signal,
        );
        await bounded(
          c.debugger.sendCommand(
            first.frame.meta.mobile
              ? "Input.dispatchTouchEvent"
              : "Input.dispatchMouseEvent",
            first.frame.meta.mobile
              ? { type: "touchEnd", touchPoints: [] }
              : {
                  type: "mouseReleased",
                  x: p.x,
                  y: p.y,
                  button: "left",
                  clickCount: 1,
                },
          ),
          end,
          signal,
        );
        down = false;
      } catch (error) {
        throw new ScriptHaltError((error as Error).message);
      } finally {
        if (down)
          await c.debugger
            .sendCommand(
              first.frame.meta.mobile
                ? "Input.dispatchTouchEvent"
                : "Input.dispatchMouseEvent",
              first.frame.meta.mobile
                ? { type: "touchCancel", touchPoints: [] }
                : {
                    type: "mouseReleased",
                    x: check.node.point.x,
                    y: check.node.point.y,
                    button: "left",
                    clickCount: 1,
                  },
            )
            .catch(() => {});
        try {
          c.debugger.detach();
        } catch {}
      }
      return {
        found: true,
        message: `已派发OCR文字“${step.text}”点击，等待结果验证`,
      };
    }
  }
  requireAiIfEnabled();
  return { found: false, message: "" };
}
