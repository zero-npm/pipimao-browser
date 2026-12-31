export function advancedDom(args: {
  op: string;
  p: Record<string, any>;
  nonce: string;
  value?: string;
  expires?: number;
}) {
  if (args.expires && Date.now() > args.expires) throw Error("网页操作已超时");
  const { op, p, nonce } = args,
    root = globalThis as any;
  const visible = (el: Element) => {
    if (!el.isConnected || !el.getClientRects().length) return false;
    for (let e: Element | null = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (
        s.display === "none" ||
        s.visibility !== "visible" ||
        Number(s.opacity) === 0 ||
        e.hasAttribute("inert") ||
        e.getAttribute("aria-hidden") === "true"
      )
        return false;
    }
    return true;
  };
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walker.nextNode()) && nodes.length < 50000)
    if (
      n.parentElement &&
      !n.parentElement.closest(
        "script,style,noscript,template,textarea,select",
      ) &&
      visible(n.parentElement)
    )
      nodes.push(n as Text);
  const anchor = (needle: string, after?: Range) => {
    if (!needle.trim()) return;
    const pattern = new RegExp(
      needle
        .trim()
        .split(/\s+/)
        .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("\\s+"),
      p.caseSensitive ? "u" : "iu",
    );
    for (const node of nodes) {
      const m = pattern.exec(node.data);
      if (m) {
        const r = document.createRange();
        r.setStart(node, m.index);
        r.setEnd(node, m.index + m[0].length);
        const start = r.cloneRange();
        start.collapse(true);
        const end = after?.cloneRange();
        end?.collapse(false);
        if (!end || start.compareBoundaryPoints(Range.START_TO_START, end) >= 0)
          return r;
      }
    }
  };
  const scope = (after: string, before: string) => {
    const a = anchor(after || ""),
      b = anchor(before || "", a);
    if (after && !a) throw Error("范围起点文字未出现");
    if (before && !b) throw Error("范围终点文字未出现或顺序不正确");
    const r = document.createRange();
    r.selectNodeContents(document.body);
    if (a) r.setStart(a.endContainer, a.endOffset);
    if (b) r.setEnd(b.startContainer, b.startOffset);
    return r;
  };
  const inside = (el: Node, r: Range) => {
    const e = document.createRange();
    e.selectNode(el);
    return (
      e.compareBoundaryPoints(Range.START_TO_START, r) >= 0 &&
      e.compareBoundaryPoints(Range.END_TO_END, r) <= 0
    );
  };
  const scopedText = (r: Range) =>
    nodes
      .filter((t) => r.intersectsNode(t))
      .map((t) => {
        let s = 0,
          e = t.length;
        if (r.startContainer === t) s = r.startOffset;
        if (r.endContainer === t) e = r.endOffset;
        return t.data.slice(s, e);
      })
      .join(" ");
  const pick = <T>(items: T[], index: number): T | undefined =>
    items[
      index === 0
        ? Math.floor(Math.random() * items.length)
        : index < 0
          ? items.length + index
          : index - 1
    ];
  const images = (after: string, before: string, clickable = false) => {
    const r = scope(after, before);
    return [...document.querySelectorAll<HTMLImageElement>("img")].filter(
      (el) =>
        visible(el) &&
        el.complete &&
        el.naturalWidth > 0 &&
        inside(el, r) &&
        (!clickable ||
          !!el.closest('a[href],button,[role="button"],[onclick]')),
    );
  };
  const inputs = (after: string, before: string) => {
    const r = scope(after, before);
    return [...document.querySelectorAll<HTMLInputElement>("input")].filter(
      (el) =>
        ![
          "hidden",
          "file",
          "checkbox",
          "radio",
          "button",
          "submit",
          "reset",
          "image",
        ].includes(el.type) &&
        !el.disabled &&
        !el.readOnly &&
        visible(el) &&
        inside(el, r),
    );
  };
  const editableInputs = (after: string, before: string) => {
    const area = scope(after || "", before || "");
    return [
      ...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input,textarea",
      ),
    ].filter(
      (el) =>
        (el instanceof HTMLTextAreaElement ||
          [
            "text",
            "search",
            "tel",
            "url",
            "email",
            "password",
            "number",
          ].includes(el.type)) &&
        !el.matches(":disabled") &&
        !el.readOnly &&
        visible(el) &&
        inside(el, area),
    );
  };
  const codeInRange = (settings: Record<string, any>) => {
    const area = scope(settings.textAfter, settings.textBefore || ""),
      text = scopedText(area),
      length = Number(settings.codeLength),
      matches =
        text.match(new RegExp(`(?<![0-9])[0-9]{${length}}(?![0-9])`, "g")) ||
        [];
    if (matches.length > 1)
      throw Error("验证码范围内存在多个候选，已阻止自动填写");
    return matches[0];
  };
  if (op === "prepare-input" || op === "captcha-text") {
    const input = pick(
      editableInputs(
        op === "captcha-text" ? p.inputAfter : p.after,
        op === "captcha-text" ? p.inputBefore : p.before,
      ),
      Number(p.inputIndex),
    );
    if (!input) return { found: false };
    const code = op === "captcha-text" ? codeInRange(p) : undefined;
    if (op === "captcha-text" && !code) return { found: false };
    root.__pipimaoInputTarget = {
      nonce,
      input,
      original: input.value,
      name: input.name,
      id: input.id,
      type: input.type,
      code,
      settings: p,
    };
    return { found: true, candidate: code };
  }
  if (["commit-input", "verify-input", "captcha-text-check"].includes(op)) {
    const target = root.__pipimaoInputTarget,
      input = target?.input;
    const valid =
      target?.nonce === nonce &&
      input?.isConnected &&
      visible(input) &&
      !input.matches(":disabled") &&
      !input.readOnly &&
      input.name === target.name &&
      input.id === target.id &&
      input.type === target.type;
    if (op === "verify-input") {
      delete root.__pipimaoInputTarget;
      if (
        !valid ||
        input.value !== args.value ||
        (target.code && codeInRange(target.settings) !== target.code) ||
        !input.validity.valid
      )
        throw Error("网页未保留已填写内容或输入规则不符，后续步骤已阻止");
      return { verified: true };
    }
    if (!valid || input.value !== target.original)
      throw Error("输入目标或原值已改变，已阻止填写");
    if (target.code && codeInRange(target.settings) !== target.code)
      throw Error("验证码已改变，已阻止填写");
    if (op === "captcha-text-check") return { verified: true };
    const value = args.value || "";
    if (input.maxLength >= 0 && value.length > input.maxLength)
      throw Error("生成内容超过输入框长度限制");
    const prototype =
      input instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(
      input,
      value,
    );
    input.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: value,
      }),
    );
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return { filled: true };
  }
  // Capture only pixels fully inside the image. Rounding outward includes
  // pixels from neighbouring controls when inline layout uses subpixels.
  const captchaRect = (image: HTMLImageElement) => {
    const bounds = image.getBoundingClientRect();
    const x = Math.max(0, Math.ceil(bounds.left));
    const y = Math.max(0, Math.ceil(bounds.top));
    const width = Math.floor(Math.min(bounds.right, innerWidth)) - x;
    const height = Math.floor(Math.min(bounds.bottom, innerHeight)) - y;
    if (width < 1 || height < 1) throw Error("验证码图片不在可见范围内");
    return {x, y, width, height};
  };
  if (
    op === "fill-captcha" ||
    op === "captcha-check" ||
    op === "captcha-value"
  ) {
    const t = root.__pipimaoCaptcha;
    if (op === "captcha-value") {
      delete root.__pipimaoCaptcha;
      return { value: t?.input?.value };
    }
    if (
      !t ||
      t.nonce !== nonce ||
      !visible(t.input) ||
      !visible(t.image) ||
      t.image.currentSrc !== t.src ||
      t.input.value !== t.value ||
      t.input.name !== t.name ||
      t.input.type !== t.type ||
      t.input.disabled ||
      t.input.readOnly
    )
      throw Error("验证码图片或输入框已改变，请重新运行确认");
    if (op === "captcha-check") {
      return {rect: captchaRect(t.image)};
    }
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(t.input, args.value || "");
    t.input.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: args.value,
      }),
    );
    t.input.dispatchEvent(new Event("change", { bubbles: true }));
    return { filled: true };
  }
  if (op === "captcha") {
    const image = pick(images(p.imageAfter, p.imageBefore), p.imageIndex),
      input = pick(inputs(p.inputAfter, p.inputBefore), p.inputIndex);
    if (!image || !input) return { found: false };
    image.scrollIntoView({ block: "center", inline: "center" });
    const r = image.getBoundingClientRect();
    if (r.width > 4096 || r.height > 4096) throw Error("验证码图片过大");
    root.__pipimaoCaptcha = {
      nonce,
      image,
      input,
      src: image.currentSrc,
      value: input.value,
      name: input.name,
      type: input.type,
    };
    return {
      found: true,
      rect: captchaRect(image),
    };
  }
  const r = scope(p.after || "", p.before || ""),
    text = scopedText(r);
  if (op === "get-text") return { text: text.slice(0, 100000) };
  if (op === "if-text") {
    const words = String(p.text)
        .split(/[;；]/)
        .map((x) => x.trim())
        .filter(Boolean),
      hay = p.caseSensitive ? text : text.toLocaleLowerCase();
    return {
      condition: words.some((w) =>
        hay.includes(p.caseSensitive ? w : w.toLocaleLowerCase()),
      ),
    };
  }
  if (op === "if-number" || op === "compare-click") {
    const matches =
        text.match(/[-+]?(?:\d+(?:,\d{3})*)(?:\.\d+)?(?:[eE][-+]?\d+)?/g) || [],
      found = pick(matches, Number(p.index));
    const value =
      found === undefined ? undefined : Number(found.replaceAll(",", ""));
    return {
      condition:
        value !== undefined &&
        Number.isFinite(value) &&
        (p.operator === "lt"
          ? value < p.value
          : p.operator === "eq"
            ? value === p.value
            : value > p.value),
      found: value !== undefined,
    };
  }
  if (op === "click-image") {
    const image = pick(images(p.after, p.before, true), Number(p.index));
    if (!image) return { found: false };
    image.scrollIntoView({ block: "center", inline: "center" });
    const target = image.closest<HTMLElement>(
      'a[href],button,[role="button"],[onclick]',
    )!;
    if (
      target.matches(":disabled") ||
      target.closest('[aria-disabled="true"],[inert]')
    )
      throw Error("图片链接不可点击");
    target.click();
    return { found: true };
  }
  if (op === "replace-text") {
    const old = String(p.oldText),
      replacement = String(p.newText);
    if (!old) throw Error("原文字不能为空");
    const matches: { node: Text; index: number }[] = [];
    for (const node of nodes) {
      let offset = 0,
        index;
      while ((index = node.data.indexOf(old, offset)) >= 0) {
        matches.push({ node, index });
        offset = index + old.length;
        if (matches.length > 10000) throw Error("替换匹配超过10000处");
      }
    }
    const selected =
      p.index == null
        ? matches
        : ([pick(matches, Number(p.index))].filter(Boolean) as typeof matches);
    if (!selected.length) return { found: false, count: 0 };
    for (const m of [...selected].reverse())
      m.node.replaceData(m.index, old.length, replacement);
    return { found: true, count: selected.length };
  }
  throw Error("未知网页操作");
}
