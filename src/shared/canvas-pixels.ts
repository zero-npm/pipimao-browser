import type { Box, Pixels } from "./vision.ts";

export async function imagePixels(url: string): Promise<ImageData> {
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(Error("图片解码失败"));
    img.src = url;
  });
  if (!img.naturalWidth || img.naturalWidth * img.naturalHeight > 8_000_000)
    throw Error("截图超过像素预算");
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("无法读取网页像素");
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
export function cropCanvas(frame: Pixels, box: Box) {
  const canvas = document.createElement("canvas");
  canvas.width = box.width;
  canvas.height = box.height;
  const ctx = canvas.getContext("2d")!;
  const crop = ctx.createImageData(box.width, box.height);
  for (let y = 0; y < box.height; y++) {
    const i = ((y + box.y) * frame.width + box.x) * 4;
    crop.data.set(frame.data.subarray(i, i + box.width * 4), y * box.width * 4);
  }
  ctx.putImageData(crop, 0, 0);
  return canvas;
}
