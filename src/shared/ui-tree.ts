export type TextRecognition = "auto" | "dom" | "egret";
export interface UiRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface UiTextNode {
  id: string;
  stageId: string;
  parentId: string;
  source: "egret" | "ocr" | "ai";
  role: "text" | "button";
  text: string;
  readText?: boolean;
  rect: UiRect;
  stageRect: UiRect;
  point: { x: number; y: number };
  stagePoint: { x: number; y: number };
  targetId: string | null;
  clickable: boolean;
  order: number;
}
export interface UiTreeSnapshot {
  source: "egret" | "ocr" | "ai";
  status: "absent" | "loading" | "ready" | "unsupported";
  documentId: string;
  version: string;
  nodes: UiTextNode[];
  truncated: boolean;
  visited: number;
  elapsedMs: number;
  reason: string;
}
const norm = (value: string, sensitive = false) => {
  const s = value.replace(/\s+/g, " ").trim();
  return sensitive ? s : s.toLocaleLowerCase();
};
export function scopedUiNodes(
  snapshot: UiTreeSnapshot,
  p: { after?: string; before?: string; caseSensitive?: boolean },
): UiTextNode[] {
  if (snapshot.truncated)
    throw Error("控件树超出读取预算，不能基于不完整结果执行");
  const result: UiTextNode[] = [],
    stages = [...new Set(snapshot.nodes.map((n) => n.stageId))];
  let validScope = false;
  for (const stage of stages) {
    const nodes = snapshot.nodes.filter((n) => n.stageId === stage);
    const matches = (n: UiTextNode, text: string) =>
      norm(n.text, p.caseSensitive).includes(norm(text, p.caseSensitive));
    let from = 0,
      to = nodes.length;
    if (p.after) {
      const at = nodes.findIndex((n) => matches(n, p.after!));
      if (at < 0) continue;
      from = nodes.reduce(
        (end, n, i) =>
          n.targetId && n.targetId === nodes[at].targetId ? i + 1 : end,
        at + 1,
      );
    }
    if (p.before) {
      const at = nodes.findIndex((n, i) => i >= from && matches(n, p.before!));
      if (at < 0) continue;
      to = at;
    }
    validScope = true;
    result.push(...nodes.slice(from, to));
  }
  if (!validScope && (p.after || p.before))
    throw Error("Egret 范围边界未出现或前后顺序不正确");
  return result;
}
export function locateUiText(
  snapshot: UiTreeSnapshot,
  step: {
    text: string;
    alternatives?:boolean;
    linksOnly?:boolean;
    match: "exact" | "contains";
    index: number;
    appearText: string;
    caseSensitive: boolean;
    range: { after: string; before: string };
  },
  choose: (upper: number) => number,
) {
  if(step.linksOnly)return {matches:0,reason:'仅匹配普通网页链接，不使用画布候选'};
  const words = step.appearText
    .split(/[;；]/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (
    words.length &&
    !words.some((w) =>
      snapshot.nodes.some((n) =>
        norm(n.text, step.caseSensitive).includes(norm(w, step.caseSensitive)),
      ),
    )
  )
    return { matches: 0, reason: "等待 Egret 出现文字条件" };
  const nodes = scopedUiNodes(snapshot, {
    ...step.range,
    caseSensitive: step.caseSensitive,
  });
  const seen = new Set<string>(),
    matches = nodes.filter((n) => {
      const text = norm(n.text, step.caseSensitive),
        wanted = norm(step.text, step.caseSensitive),words=step.alternatives?step.text.split(/[;；]/).map(w=>norm(w,step.caseSensitive)).filter(Boolean):[wanted];
      if (
        !n.clickable ||
        !n.targetId ||
        !words.some(w=>step.match==='exact'?text===w:text.includes(w)) ||
        seen.has(n.targetId)
      )
        return false;
      seen.add(n.targetId);
      return true;
    });
  const index =
    step.index === 0
      ? matches.length
        ? choose(matches.length)
        : 0
      : step.index<0?matches.length+step.index:step.index - 1;
  return {
    matches: matches.length,
    node: matches[index],
    selectedIndex: matches[index] ? index + 1 : undefined,
    reason: "",
  };
}
export function evaluateUiText(
  snapshot: UiTreeSnapshot,
  op: string,
  p: Record<string, any>,
) {
  const text = scopedUiNodes(snapshot, p)
    .filter((n) => n.readText !== false)
    .map((n) => n.text)
    .join("\n");
  return { ...evaluateTextCondition(text, op, p), source: snapshot.source };
}

export function evaluateTextCondition(
  text: string,
  op: string,
  p: Record<string, any>,
  choose: (max: number) => number = max => Math.floor(Math.random() * max),
) {
  if (op === "get-text") return { text };
  if (op === "if-text")
    return {
      condition: String(p.text)
        .split(/[;；]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .some((w) =>
          norm(text, p.caseSensitive).includes(norm(w, p.caseSensitive)),
        ),
    };
  const numbers =
    text.match(/[-+]?(?:\d+(?:,\d{3})*)(?:\.\d+)?(?:[eE][-+]?\d+)?/g) || [];
  const i = Number(p.index),
    at =
      i === 0
        ? numbers.length
          ? choose(numbers.length)
          : 0
        : i < 0
          ? numbers.length + i
          : i - 1;
  const value =
    numbers[at] === undefined
      ? undefined
      : Number(numbers[at].replaceAll(",", ""));
  return {
    found: value !== undefined,
    condition:
      value !== undefined &&
      Number.isFinite(value) &&
      (p.operator === "lt"
        ? value < Number(p.value)
        : p.operator === "eq"
          ? value === Number(p.value)
          : value > Number(p.value)),
  };
}
