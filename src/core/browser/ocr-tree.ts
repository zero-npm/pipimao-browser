import type { UiTreeSnapshot, UiTextNode } from "../../shared/ui-tree.ts";
export function ocrTree(
  lines: any[],
  frame: {
    meta: { documentId: string; width: number; height: number };
    width: number;
    height: number;
  },
  version = "Windows OCR",
): UiTreeSnapshot {
  const nodes: UiTextNode[] = [];
  let truncated = lines.length > 1500;
  for (const [i, line] of lines.slice(0, 1500).entries()) {
    if (
      typeof line.text !== "string" ||
      !Array.isArray(line.words) ||
      !line.words.length
    )
      continue;
    const words = line.words.filter(
      (w: any) =>
        typeof w.text === "string" &&
        [w.x, w.y, w.width, w.height].every(Number.isFinite) &&
        w.x >= 0 &&
        w.y >= 0 &&
        w.width > 0 &&
        w.height > 0 &&
        w.x + w.width <= frame.width + 1 &&
        w.y + w.height <= frame.height + 1,
    );
    if (words.length !== line.words.length) continue;
    const sx = frame.meta.width / frame.width,
      sy = frame.meta.height / frame.height;
    const candidates = [
      { text: line.text, words },
      ...words.map((w: any) => ({ text: w.text, words: [w] })),
    ];
    const seen = new Set();
    for (const candidate of candidates) {
      const text = candidate.text.replace(/\s+/g, " ").trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      if (text.length > 2000) {
        truncated = true;
        continue;
      }
      const left = Math.min(...candidate.words.map((w: any) => w.x)),
        top = Math.min(...candidate.words.map((w: any) => w.y)),
        right = Math.max(...candidate.words.map((w: any) => w.x + w.width)),
        bottom = Math.max(...candidate.words.map((w: any) => w.y + w.height));
      const w = candidate.words[Math.floor(candidate.words.length / 2)],
        point = { x: (w.x + w.width / 2) * sx, y: (w.y + w.height / 2) * sy },
        rect = {
          x: left * sx,
          y: top * sy,
          width: (right - left) * sx,
          height: (bottom - top) * sy,
        };
      nodes.push({
        id: `ocr-${i}-${nodes.length}`,
        stageId: "viewport",
        parentId: "viewport",
        source: "ocr",
        role: "text",
        text,
        readText: candidate.words === words,
        rect,
        stageRect: rect,
        point,
        stagePoint: point,
        targetId: `ocr-line-${i}`,
        clickable: true,
        order: i,
      });
    }
  }
  nodes.sort(
    (a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x || a.order - b.order,
  );
  return {
    source: "ocr",
    status: "ready",
    documentId: frame.meta.documentId,
    version,
    nodes,
    truncated,
    visited: lines.length,
    elapsedMs: 0,
    reason: "",
  };
}
