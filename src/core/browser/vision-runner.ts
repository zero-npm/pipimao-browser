import {
  colorAt,
  locate,
  regionSpec,
  selectionBox,
  type Selection,
  type VisionWork,
  regionChanged,
  type Pixels,
  type Box,
} from "../../shared/vision.ts";
import type { AdvancedStep } from "../../shared/advanced-scripts.ts";
import {
  runVariableStep,
  type RuntimeValues,
} from "../../shared/runtime-values.ts";
import { scriptDelay, ScriptHaltError } from "../execution/script-runner.ts";

export const viewportCode =
  "({doc:performance.timeOrigin,url:location.href,width:visualViewport.width,height:visualViewport.height,left:visualViewport.pageLeft,top:visualViewport.pageTop,scale:visualViewport.scale})";
export const hasVisibleTextCode = (text: string) =>
  "(document.body?.innerText||'').includes(" + JSON.stringify(text) + ")";
export interface Viewport {
  doc: number;
  url: string;
  width: number;
  height: number;
  left: number;
  top: number;
  scale: number;
}
interface VisionPort {
  viewport(): Promise<Viewport>;
  pixels(
    selection: Selection,
  ): Promise<
    Pixels & {
      crop?: { x: number; y: number; fullWidth: number; fullHeight: number };
    }
  >;
  tap(x: number, y: number): Promise<void>;
  hasText(text: string): Promise<boolean>;
  ocr(frame: Pixels, box: Box): Promise<string>;
  sample?(kind: "frame" | "match", ms: number): void;
}
const viewKey = (v: Viewport) =>
  JSON.stringify([v.doc, v.url, v.width, v.height, v.left, v.top, v.scale]);
export async function runVision(
  step: AdvancedStep,
  values: RuntimeValues,
  port: VisionPort,
  end: number,
  signal: AbortSignal,
) {
  const p = step.params,
    check = () => {
      if (signal.aborted) throw Error("视觉步骤已停止");
      if (Date.now() >= end) throw Error("视觉步骤等待超时");
    };
  const selection: Selection =
    step.type === "read-color"
      ? { point: [Number(p.x), Number(p.y)] }
      : { region: regionSpec(String(p.region)) };
  const work: VisionWork = {};
  const capture = async () => {
    for (;;) {
      check();
      const started = performance.now(),
        view = await port.viewport(),
        pixels = await port.pixels(selection),
        identity = viewKey(view);
      port.sample?.("frame", performance.now() - started);
      if (
        !pixels.width ||
        !pixels.height ||
        pixels.data.length !== pixels.width * pixels.height * 4
      )
        throw Error("无法取得有效网页帧");
      if (
        view.width > 0 &&
        view.height > 0 &&
        viewKey(await port.viewport()) === identity
      ) {
        check();
        const crop = pixels.crop ?? {
          x: 0,
          y: 0,
          fullWidth: pixels.width,
          fullHeight: pixels.height,
        };
        const box = selectionBox(
          { width: crop.fullWidth, height: crop.fullHeight },
          selection,
        );
        box.x -= crop.x;
        box.y -= crop.y;
        if (
          box.x < 0 ||
          box.y < 0 ||
          box.x + box.width > pixels.width ||
          box.y + box.height > pixels.height
        )
          throw Error("截图选区与视口尺寸不一致");
        return { pixels, identity, view, box, crop };
      }
      // A freshly materialized HTTP page can commit its viewport after the first frame.
      await scriptDelay(Math.min(100, Math.max(1, end - Date.now())), signal);
    }
  };
  const poll = () =>
    scriptDelay(
      Math.max(1, Math.min(end - Date.now(), Number(p.pollMs))),
      signal,
    );
  let frame = await capture();
  if (step.type === "read-color" || step.type === "read-region") {
    return runVariableStep(
      step,
      values,
      async () => {
        if (step.type === "read-color") {
          return colorAt(frame.pixels, frame.box.x, frame.box.y);
        }
        const result = (await port.ocr(frame.pixels, frame.box)).trim();
        check();
        if (viewKey(await port.viewport()) !== frame.identity)
          throw Error("OCR 期间网页已变化");
        if (!result) throw Error("选区未识别到文字");
        if (!p.numeric) return result;
        const numbers = result.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g);
        if (numbers?.length !== 1) throw Error("OCR 选区需要恰好一个数值");
        return numbers[0];
      },
      signal,
    );
  }
  if (step.type === "wait-region") {
    let reference = frame,
      since = Date.now();
    for (;;) {
      await poll();
      frame = await capture();
      if (
        reference.identity !== frame.identity ||
        JSON.stringify(reference.crop) !== JSON.stringify(frame.crop)
      )
        throw Error("画面比较期间视口已变化");
      const changed = regionChanged(
        reference.pixels,
        frame.pixels,
        frame.box,
        Number(p.tolerance),
      );
      if (changed && p.state === "changed") return "选区画面已变化";
      if (changed) {
        reference = frame;
        since = Date.now();
      } else if (
        p.state === "stable" &&
        Date.now() - since >= Number(p.stableMs)
      )
        return "选区画面已稳定";
    }
  }
  const index = Number(p.index) || 0,
    limit = step.type === "click-visual" ? index || 2 : 1;
  const matches = (
    current: typeof frame,
    limit: number,
    existenceOnly = step.type !== "click-visual",
  ) => {
    const start = performance.now();
    const hits = locate(current.pixels, p, limit, {
      box: current.box,
      fullWidth: current.crop.fullWidth,
      work,
      existenceOnly,
    });
    port.sample?.("match", performance.now() - start);
    return hits;
  };
  for (;;) {
    const hits = matches(frame, limit);
    check();
    if (step.type === "if-visual") return hits.length > 0;
    if (
      step.type === "wait-visual" &&
      hits.length > 0 === (p.state === "present")
    )
      return hits.length ? "识别目标已出现" : "识别目标已消失";
    if (step.type === "click-visual") {
      if (!index && hits.length > 1)
        throw Error("找到多个目标，请指定序号或缩小选区");
      const hit = hits[Math.max(0, index - 1)];
      if (hit) {
        const fresh = await capture();
        const confirmed = matches(fresh, limit);
        const other = confirmed[Math.max(0, index - 1)];
        if (
          frame.identity !== fresh.identity ||
          JSON.stringify(frame.crop) !== JSON.stringify(fresh.crop) ||
          frame.pixels.width !== fresh.pixels.width ||
          frame.pixels.height !== fresh.pixels.height ||
          confirmed.length !== hits.length ||
          !other ||
          other.x !== hit.x ||
          other.y !== hit.y ||
          other.width !== hit.width ||
          other.height !== hit.height ||
          other.tapX !== hit.tapX ||
          other.tapY !== hit.tapY
        )
          throw Error("点击前目标发生变化");
        if (viewKey(await port.viewport()) !== frame.identity)
          throw Error("点击前网页已变化");
        check();
        try {
          await port.tap(
            ((frame.crop.x + hit.tapX + 0.5) * frame.view.width) /
              frame.crop.fullWidth,
            ((frame.crop.y + hit.tapY + 0.5) * frame.view.height) /
              frame.crop.fullHeight,
          );
          if (p.confirmGone || p.confirmColor || p.confirmText) {
            for (;;) {
              await poll();
              check();
              if (p.confirmText && !(await port.hasText(String(p.confirmText))))
                continue;
              if (p.confirmColor || p.confirmGone) {
                frame = await capture();
                if (p.confirmGone && matches(frame, 1, true).length) continue;
                if (
                  p.confirmColor &&
                  !locate(
                    frame.pixels,
                    {
                      ...p,
                      source: "color",
                      color: p.confirmColor,
                      offsets: "",
                    },
                    1,
                    { box: frame.box, existenceOnly: true },
                  ).length
                )
                  continue;
              }
              check();
              break;
            }
          }
        } catch (error) {
          throw new ScriptHaltError(
            "视觉点击已派发或结果不确定，已停止后续步骤：" +
              (error as Error).message,
          );
        }
        return p.confirmGone || p.confirmColor || p.confirmText
          ? "已点击并确认预期结果"
          : "已派发一次视觉点击";
      }
    }
    await poll();
    frame = await capture();
  }
}
