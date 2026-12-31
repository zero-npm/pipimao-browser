// Serialized into the page main world. It only reads the visible engine display tree.
// Never expose Node, IPC, arbitrary object paths, hidden game state or user credentials here.
export function egretPage(args: {
  op?: string;
  expected?: any;
  nonce?: string;
  x?: number;
  y?: number;
  session?: string;
}) {
  const root = globalThis as any,
    engine = root.egret,
    start = performance.now();
  const state = (root.__pipimaoEgretUi ||= {
    documentId: String(performance.timeOrigin),
    ids: new WeakMap(),
    next: 0,
    refs: new Map(),
    arm: null,
    record: null,
  });
  const id = (object: object) => {
    let value = state.ids.get(object);
    if (!value) {
      value = "egret-" + ++state.next;
      state.ids.set(object, value);
    }
    return value;
  };
  const removeArm = () => {
    const arm = state.arm;
    if (arm) {
      arm.stage.removeEventListener("touchTap", arm.listener, arm, true);
      state.arm = null;
    }
  };
  if (args.op === "release") {
    removeArm();
    return { released: true };
  }
  if (args.op === "ack") {
    const arm = state.arm;
    return { acknowledged: arm?.nonce === args.nonce && arm.ack === true };
  }
  if (args.op === "record-stop") {
    if (state.record) {
      document.removeEventListener("pointerdown", state.record.listener, true);
      state.record = null;
    }
    return { stopped: true };
  }
  if (args.op === "record-start") {
    if (state.record)
      document.removeEventListener("pointerdown", state.record.listener, true);
    const record = {
      session: args.session,
      candidate: null as any,
      listener: null as any,
    };
    record.listener = (event: PointerEvent) => {
      if (
        !event.isTrusted ||
        event.button !== 0 ||
        !(event.target instanceof HTMLCanvasElement)
      )
        return;
      try {
        const snapshot = egretPage({}) as any;
        if (snapshot.status !== "ready" || snapshot.truncated) return;
        const nodes = snapshot.nodes.filter((n: any) => {
          if (
            !n.clickable ||
            event.clientX < n.rect.x ||
            event.clientX > n.rect.x + n.rect.width ||
            event.clientY < n.rect.y ||
            event.clientY > n.rect.y + n.rect.height
          )
            return false;
          const ref = state.refs.get(n.id),
            handler = ref?.touchHandler;
          if (typeof handler?.getLocation !== "function") return false;
          const actual = handler.getLocation(event),
            sx = actual.x,
            sy = actual.y,
            hit = ref.visibleAt?.(sx, sy)?.hit;
          return hit && id(hit) === n.targetId;
        });
        const targets = [...new Set(nodes.map((n: any) => n.targetId))];
        if (targets.length !== 1) {
          record.candidate = null;
          return;
        }
        const node = nodes[0],
          matching = snapshot.nodes.filter(
            (n: any) => n.clickable && n.text === node.text,
          ),
          seen = new Set();
        const ordered = matching.filter((n: any) => {
          if (seen.has(n.targetId)) return false;
          seen.add(n.targetId);
          return true;
        });
        record.candidate = {
          text: node.text,
          index:
            ordered.findIndex((n: any) => n.targetId === node.targetId) + 1,
          x: event.clientX,
          y: event.clientY,
          time: Date.now(),
          session: record.session,
        };
      } catch {
        record.candidate = null;
      }
    };
    state.record = record;
    document.addEventListener("pointerdown", record.listener, true);
    return { started: true };
  }
  if (args.op === "record-consume") {
    const candidate = state.record?.candidate;
    if (state.record) state.record.candidate = null;
    return candidate &&
      candidate.session === args.session &&
      Date.now() - candidate.time < 2000 &&
      Math.abs(candidate.x - Number(args.x)) < 6 &&
      Math.abs(candidate.y - Number(args.y)) < 6
      ? candidate
      : null;
  }
  const snapshot: any = {
    source: "egret",
    status: "absent",
    documentId: state.documentId,
    version: String(engine?.Capabilities?.engineVersion || ""),
    nodes: [],
    truncated: false,
    visited: 0,
    elapsedMs: 0,
    reason: "页面未检测到 Egret",
  };
  const allContainers = [
    ...document.querySelectorAll<HTMLElement>(".egret-player"),
  ];
  const containers = allContainers.slice(0, 8);
  if (allContainers.length > 8) snapshot.truncated = true;
  if (!engine || !containers.length) return snapshot;
  snapshot.status = "loading";
  snapshot.reason = "Egret 舞台尚未就绪";
  const refs = new Map<string, any>();
  state.refs = refs;
  const domVisible = (el: HTMLElement) => {
    if (!el.isConnected || !el.getClientRects().length) return false;
    for (let p: HTMLElement | null = el; p; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (
        style.display === "none" ||
        style.visibility !== "visible" ||
        Number(style.opacity) === 0 ||
        p.hasAttribute("inert") ||
        p.getAttribute("aria-hidden") === "true"
      )
        return false;
    }
    return true;
  };
  const inside = (r: any, x: number, y: number) =>
    x >= r.x && y >= r.y && x <= r.x + r.width && y <= r.y + r.height;
  const rectangle = (r: any) =>
    r &&
    [r.x, r.y, r.width, r.height].every(Number.isFinite) &&
    r.width > 0 &&
    r.height > 0;
  const related = (a: any, b: any) => {
    for (let p = a, depth = 0; p && depth++ < 64; p = p.parent)
      if (p === b) return true;
    return false;
  };
  let supported = 0;
  for (const container of containers) {
    if (!domVisible(container)) continue;
    const player = (container as any)["egret-player"],
      stage =
        player?.stage ||
        player?.player?.stage ||
        (containers.length === 1
          ? engine.lifecycle?.stage || engine.sys?.$TempStage
          : null);
    const canvas =
      player?.canvas ||
      stage?.$screen?.canvas ||
      container.querySelector("canvas");
    if (!stage || !(canvas instanceof HTMLCanvasElement) || !domVisible(canvas))
      continue;
    if (
      typeof stage.$hitTest !== "function" ||
      typeof stage.getChildAt !== "function"
    ) {
      snapshot.status = "unsupported";
      snapshot.reason = "该 Egret 版本未提供可验证的显示树和命中接口";
      snapshot.truncated = true;
      continue;
    }
    const sw = Number(stage.stageWidth),
      sh = Number(stage.stageHeight),
      box = canvas.getBoundingClientRect();
    if (
      ![sw, sh, box.width, box.height].every((n) => Number.isFinite(n) && n > 0)
    )
      continue;
    let matrix = new DOMMatrix(),
      valid = true;
    const cs = getComputedStyle(canvas);
    if (
      [
        cs.paddingLeft,
        cs.paddingTop,
        cs.paddingRight,
        cs.paddingBottom,
        cs.borderLeftWidth,
        cs.borderTopWidth,
        cs.borderRightWidth,
        cs.borderBottomWidth,
      ].some((v) => parseFloat(v) > 0)
    )
      valid = false;
    for (let e: HTMLElement | null = canvas; e; e = e.parentElement) {
      const style = getComputedStyle(e);
      const m = new DOMMatrix(
        style.transform === "none" ? undefined : style.transform,
      );
      if (!m.is2D || style.perspective !== "none") {
        valid = false;
        break;
      }
      matrix = m.multiply(matrix);
    }
    const cw = canvas.clientWidth,
      ch = canvas.clientHeight;
    if (
      !valid ||
      !cw ||
      !ch ||
      Math.abs(matrix.a * matrix.d - matrix.b * matrix.c) < 1e-8
    ) {
      snapshot.status = "unsupported";
      snapshot.reason = "画布采用暂不支持的3D或退化变换";
      snapshot.truncated = true;
      continue;
    }
    const corners = [
      [0, 0],
      [cw, 0],
      [0, ch],
      [cw, ch],
    ].map(([x, y]) => ({
      x: matrix.a * x + matrix.c * y,
      y: matrix.b * x + matrix.d * y,
    }));
    const minX = Math.min(...corners.map((p) => p.x)),
      minY = Math.min(...corners.map((p) => p.y)),
      maxX = Math.max(...corners.map((p) => p.x)),
      maxY = Math.max(...corners.map((p) => p.y));
    const kx = box.width / (maxX - minX),
      ky = box.height / (maxY - minY);
    const screen = (x: number, y: number) => ({
      x:
        box.left +
        ((matrix.a * cw * x) / sw + (matrix.c * ch * y) / sh - minX) * kx,
      y:
        box.top +
        ((matrix.b * cw * x) / sw + (matrix.d * ch * y) / sh - minY) * ky,
    });
    const stageId = id(stage),
      all: any[] = [],
      texts: any[] = [];
    const walk = (
      node: any,
      depth: number,
      ancestors: any[],
      alpha: number,
    ) => {
      if (
        snapshot.visited++ >= 5000 ||
        performance.now() - start > 100 ||
        depth > 64
      ) {
        snapshot.truncated = true;
        return;
      }
      if (
        !node ||
        node.visible === false ||
        !Number.isFinite(Number(node.alpha)) ||
        alpha * Number(node.alpha) < 0.01 ||
        node.$maskedObject ||
        node.stage !== stage
      )
        return;
      const chain = [...ancestors, node];
      let bounds: any;
      try {
        bounds = node.getTransformedBounds(stage);
      } catch {
        return;
      }
      const entry = { node, chain, bounds, order: all.length };
      all.push(entry);
      refs.set(id(node), {
        ...entry,
        stage,
        canvas,
        sw,
        sh,
        screen,
        touchHandler: player?.webTouchHandler,
      });
      const secret = chain.some(
        (p) => p.displayAsPassword === true || p.type === "input",
      );
      const text =
        !secret && typeof node.text === "string"
          ? node.text.replace(/\s+/g, " ").trim()
          : "";
      if (text && rectangle(bounds)) {
        texts.push({ ...entry, text: text.slice(0, 2000) });
        if (text.length > 2000) snapshot.truncated = true;
      }
      const count = Number(node.numChildren || 0);
      if (!Number.isInteger(count) || count < 0 || count > 5000) {
        snapshot.truncated = true;
        return;
      }
      for (let i = 0; i < count && !snapshot.truncated; i++) {
        let child;
        try {
          child = node.getChildAt(i);
        } catch {
          snapshot.truncated = true;
          break;
        }
        walk(child, depth + 1, chain, alpha * Number(node.alpha));
      }
    };
    for (let i = 0; i < stage.numChildren && !snapshot.truncated; i++)
      walk(stage.getChildAt(i), 0, [], 1);
    const visiblePoint = (entry: any, sx: number, sy: number) => {
      if (sx < 0 || sy < 0 || sx > sw || sy > sh) return null;
      for (const ancestor of entry.chain) {
        const local = ancestor.globalToLocal(sx, sy),
          scroll = ancestor.scrollRect,
          mask = ancestor.mask;
        if (scroll && !inside(scroll, local.x, local.y)) return null;
        if (mask) {
          if (typeof mask.hitTestPoint === "function") {
            if (!mask.hitTestPoint(sx, sy, true)) return null;
          } else if (!inside(mask, local.x, local.y)) return null;
        }
      }
      const point = screen(sx, sy);
      if (
        point.x < 0 ||
        point.y < 0 ||
        point.x >= innerWidth ||
        point.y >= innerHeight ||
        document.elementFromPoint(point.x, point.y) !== canvas
      )
        return null;
      const hit = stage.$hitTest(sx, sy);
      if (
        hit &&
        hit !== stage &&
        !related(entry.node, hit) &&
        !related(hit, entry.node)
      )
        return null;
      // Non-interactive shapes and bitmaps can visually cover an otherwise hittable label.
      for (const later of all) {
        if (performance.now() - start > 150) {
          snapshot.truncated = true;
          return null;
        }
        if (
          later.order <= entry.order ||
          !rectangle(later.bounds) ||
          related(later.node, entry.node) ||
          related(entry.node, later.node)
        )
          continue;
        const isGraphic =
          (engine.Shape && later.node instanceof engine.Shape) ||
          (engine.Bitmap && later.node instanceof engine.Bitmap) ||
          !!later.node.$graphics;
        if (
          isGraphic &&
          inside(later.bounds, sx, sy) &&
          later.node.hitTestPoint(sx, sy, true)
        )
          return null;
      }
      return { point, hit };
    };
    for (const entry of texts) {
      if (performance.now() - start > 150) {
        snapshot.truncated = true;
        break;
      }
      refs.get(id(entry.node)).visibleAt = (sx: number, sy: number) =>
        visiblePoint(entry, sx, sy);
      const r = entry.bounds,
        left = Math.max(0, r.x),
        top = Math.max(0, r.y),
        right = Math.min(sw, r.x + r.width),
        bottom = Math.min(sh, r.y + r.height);
      if (left >= right || top >= bottom) continue;
      const samples = [
        [0.5, 0.5],
        [0.25, 0.5],
        [0.75, 0.5],
        [0.5, 0.25],
        [0.5, 0.75],
      ];
      let chosen: any;
      for (const [x, y] of samples) {
        const sx = left + (right - left) * x,
          sy = top + (bottom - top) * y;
        const match = visiblePoint(entry, sx, sy);
        if (match) {
          chosen = { ...match, sx, sy };
          break;
        }
      }
      if (!chosen) continue;
      const points = [
          [left, top],
          [right, top],
          [left, bottom],
          [right, bottom],
        ].map(([x, y]) => screen(x, y)),
        xs = points.map((p) => p.x),
        ys = points.map((p) => p.y);
      const disabled = entry.chain.some((n: any) => n.enabled === false),
        hit = chosen.hit === stage ? null : chosen.hit;
      snapshot.nodes.push({
        id: id(entry.node),
        stageId,
        parentId: id(entry.node.parent || stage),
        source: "egret",
        role: hit ? "button" : "text",
        text: entry.text,
        rect: {
          x: Math.min(...xs),
          y: Math.min(...ys),
          width: Math.max(...xs) - Math.min(...xs),
          height: Math.max(...ys) - Math.min(...ys),
        },
        stageRect: {
          x: left,
          y: top,
          width: right - left,
          height: bottom - top,
        },
        point: chosen.point,
        stagePoint: { x: chosen.sx, y: chosen.sy },
        targetId: hit ? id(hit) : null,
        clickable: !!hit && !disabled,
        order: entry.order,
      });
    }
    supported++;
  }
  if (supported) {
    snapshot.status = "ready";
    snapshot.reason = "";
  }
  snapshot.nodes.sort(
    (a: any, b: any) =>
      a.stageId.localeCompare(b.stageId, undefined, { numeric: true }) ||
      a.rect.y - b.rect.y ||
      a.rect.x - b.rect.x ||
      a.order - b.order,
  );
  let total = 0;
  snapshot.nodes = snapshot.nodes.filter((n: any, i: number) => {
    total += n.text.length;
    if (total > 100000 || i >= 1500) {
      snapshot.truncated = true;
      return false;
    }
    return true;
  });
  snapshot.elapsedMs = performance.now() - start;
  if (args.op === "arm") {
    removeArm();
    const expected = args.expected,
      node = snapshot.nodes.find((n: any) => n.id === expected?.id);
    const equal =
      node &&
      expected.documentId === snapshot.documentId &&
      !snapshot.truncated &&
      node.text === expected.text &&
      node.targetId === expected.targetId &&
      node.clickable &&
      ["x", "y", "width", "height"].every(
        (key) => Math.abs(node.rect[key] - expected.rect[key]) < 1,
      ) &&
      Math.abs(node.point.x - expected.point.x) < 1 &&
      Math.abs(node.point.y - expected.point.y) < 1;
    if (!equal) return { valid: false, reason: "Egret 目标、画面或位置已变化" };
    const ref = refs.get(node.id),
      handler = ref.touchHandler;
    if (typeof handler?.getLocation !== "function")
      return {
        valid: false,
        reason: "该版本未提供可验证的原生输入坐标映射，未派发点击",
      };
    const native = handler.getLocation({
      pageX: node.point.x + scrollX,
      pageY: node.point.y + scrollY,
      identifier: 0,
    });
    const hit = native && ref.stage.$hitTest(native.x, native.y);
    if (
      !native ||
      !hit ||
      Math.abs(native.x - node.stagePoint.x) > 1 ||
      Math.abs(native.y - node.stagePoint.y) > 1 ||
      id(hit) !== node.targetId
    )
      return {
        valid: false,
        reason: "画布视觉坐标与引擎输入坐标不一致，未派发点击",
      };
    // Chromium rounds native mouse coordinates. Every possible rounding must still
    // land on the same visible recipient, particularly on a scaled/rotated stage.
    for (const x of [Math.floor(node.point.x), Math.ceil(node.point.x)])
      for (const y of [Math.floor(node.point.y), Math.ceil(node.point.y)]) {
        const p = handler.getLocation({
            pageX: x + scrollX,
            pageY: y + scrollY,
            identifier: 0,
          }),
          visible = ref.visibleAt(p.x, p.y);
        if (!visible?.hit || id(visible.hit) !== node.targetId)
          return {
            valid: false,
            reason: "目标在原生像素取整后无法稳定命中，未派发点击",
          };
      }
    const arm = {
      nonce: args.nonce,
      stage: ref.stage,
      listener: null as any,
      ack: false,
    };
    arm.listener = (event: any) => {
      const point = ref.screen(Number(event.stageX), Number(event.stageY));
      if (
        event.target &&
        id(event.target) === node.targetId &&
        Math.abs(point.x - node.point.x) <= 2 &&
        Math.abs(point.y - node.point.y) <= 2
      ) {
        arm.ack = true;
      }
    };
    // Input acknowledgement checks the exact hit recipient captured before dispatch.
    ref.stage.addEventListener("touchTap", arm.listener, arm, true);
    state.arm = arm;
    return {
      valid: true,
      point: node.point,
      mobile: engine.Capabilities?.isMobile === true,
    };
  }
  return snapshot;
}
