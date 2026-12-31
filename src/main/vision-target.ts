import { FrameQueue } from "../core/browser/frame-queue.ts";
import { selectionBox } from "../shared/vision.ts";
import { nativeImage, screen, type WebContents } from "electron";
import type { AdvancedStep } from "../shared/advanced-scripts.ts";
import type { RuntimeValues } from "../shared/runtime-values.ts";
import {
  hasVisibleTextCode,
  runVision,
  viewportCode,
} from "../core/browser/vision-runner.ts";
import { recognizeImage } from "./script-ocr.ts";
import { bounded, WORLD } from "./page-world.ts";

const slots = process.env.PIPIMAO_VISION_CAPTURE_SLOTS;
const queue = new FrameQueue(slots === "0" ? 0 : slots === "2" ? 2 : 1);
export interface VisionMetrics {
  queue: number[];
  capture: number[];
  convert: number[];
  frame: number[];
  match: number[];
}
export function electronVision(
  c: WebContents,
  step: AdvancedStep,
  values: RuntimeValues,
  timeout: number,
  signal: AbortSignal,
  ocrEnabled: boolean,
  size: () => { width: number; height: number },
  metrics?: VisionMetrics,
) {
  const end = Date.now() + timeout;
  let latest: Electron.NativeImage;
  const sample = (kind: keyof VisionMetrics, ms: number) => {
    if (!metrics) return;
    const bin = Math.min(999, Math.floor(ms / 5));
    metrics[kind][bin] = (metrics[kind][bin] || 0) + 1;
  };
  return runVision(
    step,
    values,
    {
      sample,
      viewport: () =>
        bounded(
          c.executeJavaScriptInIsolatedWorld(WORLD, [{ code: viewportCode }]),
          end,
          signal,
        ),
      hasText: (text) =>
        bounded(
          c.executeJavaScriptInIsolatedWorld(WORLD, [
            { code: hasVisibleTextCode(text) },
          ]),
          end,
          signal,
        ),
      pixels: async (selection) => {
        const queued = performance.now();
        return bounded(
          queue.run(end, signal, async () => {
            sample("queue", performance.now() - queued);
            const started = performance.now();
            const bounds = size();
            // capturePage rectangles are DIP. With mixed-density displays take the
            // editor's original bitmap representation before resolving percentage coordinates.
            const direct =
              bounds.width > 0 &&
              bounds.height > 0 &&
              screen
                .getAllDisplays()
                .every((display) => display.scaleFactor === 1);
            let box = direct ? selectionBox(bounds, selection) : undefined;
            let fullWidth = bounds.width,
              fullHeight = bounds.height;
            let capture = await c.capturePage(box, {
              stayHidden: true,
              stayAwake: true,
            });
            if (
              box &&
              (!capture.getScaleFactors().includes(1) ||
                capture.getSize(1).width !== box.width ||
                capture.getSize(1).height !== box.height)
            ) {
              capture = await c.capturePage(undefined, {
                stayHidden: true,
                stayAwake: true,
              });
              box = undefined;
            }
            sample("capture", performance.now() - started);
            const convert = performance.now();
            latest = capture.getScaleFactors().includes(1)
              ? capture
              : nativeImage.createFromBuffer(capture.toPNG());
            if (!box) {
              ({ width: fullWidth, height: fullHeight } = latest.getSize(1));
              if (!fullWidth || !fullHeight) throw Error("无法取得有效网页帧");
              box = selectionBox(
                { width: fullWidth, height: fullHeight },
                selection,
              );
              latest = latest.crop(box);
            }
            const { width, height } = latest.getSize(1);
            if (width * height > 8_000_000) throw Error("截图超过像素预算");
            const data = latest.toBitmap({ scaleFactor: 1 });
            for (let i = 0; i < data.length; i += 4) {
              const b = data[i];
              data[i] = data[i + 2];
              data[i + 2] = b;
            }
            sample("convert", performance.now() - convert);
            return {
              width,
              height,
              data,
              crop: { x: box.x, y: box.y, fullWidth, fullHeight },
            };
          }),
          end,
          signal,
        );
      },
      tap: async (x, y) => {
        if (c.debugger.isAttached()) throw Error("请先关闭目标网页调试器");
        c.debugger.attach("1.3");
        try {
          await bounded(
            c.debugger.sendCommand("Input.dispatchMouseEvent", {
              type: "mousePressed",
              button: "left",
              buttons: 1,
              clickCount: 1,
              x,
              y,
            }),
            end,
            signal,
          );
        } finally {
          try {
            await bounded(
              c.debugger.sendCommand("Input.dispatchMouseEvent", {
                type: "mouseReleased",
                button: "left",
                buttons: 0,
                clickCount: 1,
                x,
                y,
              }),
              end,
              new AbortController().signal,
            );
          } finally {
            if (c.debugger.isAttached()) c.debugger.detach();
          }
        }
      },
      ocr: async () => {
        if (!ocrEnabled) throw Error("请先开启本机 OCR");
        const result = await recognizeImage(
          latest.toPNG(),
          Math.max(1, end - Date.now()),
          signal,
        );
        if (!result.available) throw Error(result.message || "本机 OCR 不可用");
        return result.text;
      },
    },
    end,
    signal,
  );
}
