import type { AdvancedStep } from "./advanced-scripts.ts";

export const visionTypes = [
  "read-color",
  "if-visual",
  "wait-visual",
  "click-visual",
  "wait-region",
  "read-region",
] as const;
export type VisionType = (typeof visionTypes)[number];
export const isVision = (type: string): type is VisionType =>
  visionTypes.some((key) => key === type);
export interface Pixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Hit extends Box {
  tapX: number;
  tapY: number;
  score?: number;
}
type Params = AdvancedStep["params"];

function numbers(raw: string, count: number) {
  const parts = raw.trim().split(/[ ,，]+/);
  const values = parts.map(Number);
  if (
    parts.length !== count ||
    parts.some((v) => !v.length) ||
    values.some((v) => !Number.isFinite(v))
  )
    throw Error("坐标格式无效");
  return values;
}
export function regionSpec(raw: string) {
  const [x, y, w, h] = numbers(raw, 4);
  if (
    x < 0 ||
    y < 0 ||
    w <= 0 ||
    h <= 0 ||
    x + w > 100.00001 ||
    y + h > 100.00001
  )
    throw Error("识别区域需在网页的 0–100% 范围内");
  return [x, y, w, h];
}
type Size = Pick<Pixels, "width" | "height">;
export type Selection = { point: number[] } | { region: number[] };
export function selectionBox(frame: Size, selection: Selection): Box {
  if ("point" in selection) {
    const pos = (value: number, size: number) =>
      Math.min(size - 1, Math.floor((value * size) / 100));
    return {
      x: pos(selection.point[0], frame.width),
      y: pos(selection.point[1], frame.height),
      width: 1,
      height: 1,
    };
  }
  const [x, y, w, h] = selection.region;
  const left = Math.floor((frame.width * x) / 100),
    top = Math.floor((frame.height * y) / 100);
  return {
    x: left,
    y: top,
    width:
      Math.min(frame.width, Math.ceil((frame.width * (x + w)) / 100)) - left,
    height:
      Math.min(frame.height, Math.ceil((frame.height * (y + h)) / 100)) - top,
  };
}
export function regionBox(frame: Size, raw: string): Box {
  return selectionBox(frame, { region: regionSpec(raw) });
}
export function colorAt(frame: Pixels, x: number, y: number) {
  const i = (y * frame.width + x) * 4;
  return (
    "#" +
    Array.from(frame.data.subarray(i, i + 3), (v) =>
      v.toString(16).padStart(2, "0"),
    )
      .join("")
      .toUpperCase()
  );
}
function rgb(text: string) {
  if (!/^#[\da-f]{6}$/i.test(text)) throw Error("颜色格式应为 #RRGGBB");
  return [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16));
}
function colorPattern(p: Params) {
  const pattern = [{ dx: 0, dy: 0, color: rgb(String(p.color)) }];
  for (const term of String(p.offsets || "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [dx, dy, color, ...extra] = term.split(",").map((s) => s.trim());
    if (
      extra.length ||
      !/^-?\d{1,4}$/.test(dx) ||
      !/^-?\d{1,4}$/.test(dy) ||
      pattern.length >= 17
    )
      throw Error("辅助色点格式为 dx,dy,#RRGGBB，最多 16 点");
    pattern.push({ dx: Number(dx), dy: Number(dy), color: rgb(color) });
  }
  return pattern;
}
// Compact, portable RGBA for an explicitly selected small template. Transparent pixels are ignored.
export function packTemplate(frame: Pixels, box: Box) {
  if (box.width > 64 || box.height > 64 || box.width < 1 || box.height < 1)
    throw Error("模板尺寸限 1–64 像素，请缩小选区");
  let bytes = "";
  for (let y = box.y; y < box.y + box.height; y++) {
    const i = (y * frame.width + box.x) * 4;
    bytes += String.fromCharCode(...frame.data.subarray(i, i + box.width * 4));
  }
  const result = box.width + "x" + box.height + ":" + btoa(bytes);
  unpackTemplate(result);
  return result;
}
export function unpackTemplate(raw: string): Pixels {
  const m = /^(\d{1,2})x(\d{1,2}):([A-Za-z0-9+/]+=*)$/.exec(raw);
  if (!m) throw Error("请先截取或导入模板");
  const w = Number(m[1]),
    h = Number(m[2]);
  if (
    w < 1 ||
    h < 1 ||
    w > 64 ||
    h > 64 ||
    m[3].length !== 4 * Math.ceil((w * h * 4) / 3)
  )
    throw Error("模板尺寸或内容无效");
  const data = Uint8Array.from(atob(m[3]), (v) => v.charCodeAt(0));
  if (
    data.length !== w * h * 4 ||
    !data.some((v, i) => i % 4 === 3 && v >= 128)
  )
    throw Error("模板缺少可识别像素");
  return { width: w, height: h, data };
}
export function validateVision(type: VisionType, p: Params) {
  if (type === "click-visual" && p.confirmColor) rgb(String(p.confirmColor));
  if (type !== "read-color") regionSpec(String(p.region));
  if (["click-visual", "if-visual", "wait-visual"].includes(type)) {
    if (p.source === "template") {
      unpackTemplate(String(p.template));
      if (p.scaleEnd != null && Number(p.scaleEnd) < Number(p.scale))
        throw Error("截止缩放应大于或等于起始缩放");
      if (p.relativeScale && !p.referenceWidth)
        throw Error("随视口缩放需要填写取样时视口宽度");
    } else colorPattern(p);
  }
}
function sameColor(
  data: Pixels["data"],
  i: number,
  r: number,
  g: number,
  b: number,
  t: number,
) {
  return (
    Math.abs(data[i] - r) <= t &&
    Math.abs(data[i + 1] - g) <= t &&
    Math.abs(data[i + 2] - b) <= t
  );
}
type Sample = { offset: number; r: number; g: number; b: number };
// Owned by one running step. Source parameters stay fixed until that step finishes.
export interface VisionWork {
  template?: Pixels;
  samples?: { key: string; data: Sample[] };
  pattern?: ReturnType<typeof colorPattern>;
  mask?: Uint8Array;
  queue?: Int32Array;
}
export function locate(
  frame: Pixels,
  p: Params,
  limit: number,
  options: {
    box?: Box;
    fullWidth?: number;
    existenceOnly?: boolean;
    work?: VisionWork;
  } = {},
): Hit[] {
  const work = options.work ?? {};
  const box = options.box ?? regionBox(frame, String(p.region)),
    right = box.x + box.width,
    bottom = box.y + box.height;
  const t = Number(p.tolerance),
    hits: Hit[] = [];
  if (p.source === "template") {
    const template = (work.template ??= unpackTemplate(String(p.template)));
    const factor = p.relativeScale
      ? (options.fullWidth ?? frame.width) / Number(p.referenceWidth)
      : 1;
    let budget = 32_000_000,
      previousSize = "";
    const first = Number(p.scale),
      last = Number(p.scaleEnd ?? p.scale);
    if (!Number.isFinite(factor) || factor <= 0 || last < first)
      throw Error("模板缩放配置无效");
    for (let percent = first; ; percent = Math.min(last, percent + 10)) {
      const scale = (percent * factor) / 100,
        w = Math.max(1, Math.round(template.width * scale)),
        h = Math.max(1, Math.round(template.height * scale));
      if (w > box.width || h > box.height) break;
      if (w * h > 262144) throw Error("缩放后的模板超过像素预算");
      const size = w + "x" + h;
      if (size === previousSize) {
        if (percent === last) break;
        continue;
      }
      previousSize = size;
      const key = size + "/" + frame.width;
      const cached = work.samples?.key === key ? work.samples.data : undefined;
      const samples: Sample[] = cached ?? [];
      if (!cached) {
        for (let dy = 0; dy < h; dy++)
          for (let dx = 0; dx < w; dx++) {
            const k =
              (Math.floor((dy * template.height) / h) * template.width +
                Math.floor((dx * template.width) / w)) *
              4;
            if (template.data[k + 3] >= 128)
              samples.push({
                offset: (dy * frame.width + dx) * 4,
                r: template.data[k],
                g: template.data[k + 1],
                b: template.data[k + 2],
              });
          }
        if (samples.length <= 16384) work.samples = { key, data: samples };
      }
      if (!samples.length) throw Error("缩放后模板为空");
      for (let y = box.y; y + h <= bottom; y++)
        for (let x = box.x; x + w <= right; x++) {
          const i = (y * frame.width + x) * 4;
          let matched = true,
            worst = 0;
          for (const s of samples) {
            if (--budget === 0) throw Error("模板查找范围过大，请缩小识别区域");
            const k = i + s.offset;
            worst = Math.max(
              worst,
              Math.abs(frame.data[k] - s.r),
              Math.abs(frame.data[k + 1] - s.g),
              Math.abs(frame.data[k + 2] - s.b),
            );
            if (worst > t) {
              matched = false;
              break;
            }
          }
          if (matched) {
            const tapX = x + Math.floor(w / 2),
              tapY = y + Math.floor(h / 2);
            if (hits.some((hit) => hit.tapX === tapX && hit.tapY === tapY))
              continue;
            hits.push({
              x,
              y,
              width: w,
              height: h,
              tapX,
              tapY,
              score: 1 - worst / 255,
            });
            if (hits.length >= limit) return hits;
          }
        }
      if (percent === last) break;
    }
    return hits;
  }
  const pattern = (work.pattern ??= colorPattern(p));
  const [r, g, b] = pattern[0].color;
  const count = box.width * box.height;
  let mask: Uint8Array | undefined;
  if (!options.existenceOnly) {
    mask = work.mask?.length === count ? work.mask : new Uint8Array(count);
    mask.fill(0);
    if (count <= 1048576) work.mask = mask;
  }
  for (let y = box.y; y < bottom; y++) {
    for (let x = box.x; x < right; x++) {
      if (!sameColor(frame.data, (y * frame.width + x) * 4, r, g, b, t))
        continue;
      let matched = true;
      for (let j = 1; j < pattern.length; j++) {
        const { dx, dy, color } = pattern[j],
          u = x + dx,
          v = y + dy;
        if (
          u < box.x ||
          v < box.y ||
          u >= right ||
          v >= bottom ||
          !sameColor(
            frame.data,
            (v * frame.width + u) * 4,
            color[0],
            color[1],
            color[2],
            t,
          )
        ) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;
      if (!mask) return [{ x, y, width: 1, height: 1, tapX: x, tapY: y }];
      mask[(y - box.y) * box.width + x - box.x] = 1;
    }
  }
  if (!mask) return [];
  // A solid button is one candidate. Keep the click inside the component even for hollow shapes.
  let queue = work.queue?.length === count ? work.queue : undefined;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      queue ??= new Int32Array(mask.length);
      if (count <= 1048576) work.queue = queue;
      queue[0] = i;
      mask[i] = 0;
      let tail = 1,
        minX = box.width,
        maxX = 0,
        minY = box.height,
        maxY = 0;
      const push = (k: number) => {
        if (mask[k]) {
          mask[k] = 0;
          queue![tail++] = k;
        }
      };
      for (let head = 0; head < tail; head++) {
        const k = queue[head],
          x = k % box.width,
          y = Math.floor(k / box.width);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        if (x > 0) push(k - 1);
        if (x + 1 < box.width) push(k + 1);
        if (y > 0) push(k - box.width);
        if (y + 1 < box.height) push(k + box.width);
      }
      let best = i,
        distance = Infinity;
      for (let j = 0; j < tail; j++) {
        const k = queue[j],
          d =
            (2 * (k % box.width) - minX - maxX) ** 2 +
            (2 * Math.floor(k / box.width) - minY - maxY) ** 2;
        if (d < distance) {
          distance = d;
          best = k;
        }
      }
      hits.push({
        x: box.x + minX,
        y: box.y + minY,
        width: maxX - minX + 1,
        height: maxY - minY + 1,
        tapX: box.x + (best % box.width),
        tapY: box.y + Math.floor(best / box.width),
      });
      if (hits.length >= limit) break;
    }
  return hits;
}
export function regionChanged(
  a: Pixels,
  b: Pixels,
  box: Box,
  tolerance: number,
) {
  if (a.width !== b.width || a.height !== b.height) return true;
  for (let y = box.y; y < box.y + box.height; y++)
    for (let x = box.x; x < box.x + box.width; x++) {
      const i = (y * a.width + x) * 4;
      if (
        !sameColor(
          b.data,
          i,
          a.data[i],
          a.data[i + 1],
          a.data[i + 2],
          tolerance,
        )
      )
        return true;
    }
  return false;
}
