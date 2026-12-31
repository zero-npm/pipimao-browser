import type { ClickTextStep, SubmitFormStep } from "../../shared/scripts.ts";
export function locateText(args: {
  step: ClickTextStep | SubmitFormStep;
  nonce: string;
  expires: number;
}) {
  const { step, nonce, expires } = args;
  if (Date.now() > expires) return { found: false, matches: 0, expired: true };
  const root = globalThis as typeof globalThis & {
    __pipimaoTextTarget?: {
      nonce: string;
      element: HTMLElement;
      expires: number;
    };
  };
  delete root.__pipimaoTextTarget;
  const normalize = (s: string) => {
    const value = s.replace(/\s+/g, " ").trim();
    return step.caseSensitive ? value : value.toLocaleLowerCase();
  };
  const wanted = normalize(step.text);
  const wantedList=step.alternatives?step.text.split(/[;；]/).map(normalize).filter(Boolean):[wanted];
  const matches = (s: string) =>
    !wantedList.length&&step.linksOnly || wantedList.some(w=>step.match==='exact'?normalize(s)===w:normalize(s).includes(w));
  const visible = (el: HTMLElement, clickable = true) => {
    if (!el.isConnected || el.getClientRects().length === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    for (let node: HTMLElement | null = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.visibility === "collapse" ||
        Number(style.opacity) === 0 ||
        node.inert ||
        node.getAttribute("aria-hidden") === "true"
      )
        return false;
    }
    return (
      !clickable ||
      (!el.matches(":disabled") &&
        !el.closest('[aria-disabled="true"],[inert]') &&
        getComputedStyle(el).pointerEvents !== "none")
    );
  };
  const elements = Array.from(document.querySelectorAll("body *"))
    .slice(0, 50000)
    .filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement &&
        !["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "IFRAME"].includes(
          el.tagName,
        ),
    );
  const smallest = (items: HTMLElement[]) => {
    const ancestors = new Set<HTMLElement>();
    for (const el of items)
      for (let parent = el.parentElement; parent; parent = parent.parentElement)
        ancestors.add(parent);
    return items.filter((el) => !ancestors.has(el));
  };
  // Anchor the matched text itself, not its parent form/div. Bare labels separated by
  // <br> and several labels inside one container must define distinct boundaries.
  const anchor = (text: string, after?: Range): Range | undefined => {
    const needle = text.trim();
    if (!needle) return undefined;
    const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(
      needle.split(/\s+/).map(escape).join("\\s+"),
      step.caseSensitive ? "u" : "iu",
    );
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    let node: Node | null,
      visited = 0;
    while ((node = walker.nextNode()) && visited++ < 50000) {
      const parent = node.parentElement;
      if (
        !parent ||
        parent.closest("script,style,noscript,template,textarea,select") ||
        !visible(parent, false)
      )
        continue;
      const found = pattern.exec(node.textContent || "");
      if (!found) continue;
      const range = document.createRange();
      range.setStart(node, found.index);
      range.setEnd(node, found.index + found[0].length);
      if (
        Array.from(range.getClientRects()).some(
          (r) => r.width > 0 && r.height > 0,
        )
      )
        ranges.push(range);
    }
    // Preserve labels whose phrase spans inline elements, e.g. 开始<span>区域</span>.
    for (const el of smallest(
      elements.filter(
        (el) =>
          normalize(el.textContent || "").includes(normalize(text)) &&
          normalize(el.innerText || "").includes(normalize(text)) &&
          visible(el, false),
      ),
    )) {
      if (ranges.some((r) => el.contains(r.commonAncestorContainer))) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      ranges.push(range);
    }
    ranges.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b));
    return ranges.find((range) => {
      if (!after) return true;
      const start = range.cloneRange();
      start.collapse(true);
      const end = after.cloneRange();
      end.collapse(false);
      return start.compareBoundaryPoints(Range.START_TO_START, end) >= 0;
    });
  };
  const appearWords = step.appearText
    .split(/[;；]/)
    .map((v) => v.trim())
    .filter(Boolean);
  if (appearWords.length && !appearWords.some((word) => !!anchor(word)))
    return {
      found: false,
      matches: 0,
      reason: `等待出现文字“${appearWords.join("；").slice(0, 80)}”`,
    };
  const buildScope = (
    range: ClickTextStep["range"],
  ): Range | string | undefined => {
    if (range.mode === "page") return undefined;
    const scope = document.createRange();
    scope.selectNodeContents(document.body);
    let after: Range | undefined;
    if (["after", "between"].includes(range.mode)) {
      after = anchor(range.after);
      if (!after) return `未出现范围起点“${range.after.slice(0, 60)}”`;
      scope.setStart(after.endContainer, after.endOffset);
    }
    if (["before", "between"].includes(range.mode)) {
      const before = anchor(range.before, after);
      if (!before)
        return `未出现范围终点“${range.before.slice(0, 60)}”，或起止顺序不正确`;
      scope.setEnd(before.startContainer, before.startOffset);
    }
    return scope;
  };
  const scope = buildScope(step.range);
  if (typeof scope === "string")
    return { found: false, matches: 0, reason: scope };
  const inScope = (el: HTMLElement, scope: Range | undefined) => {
    if (!scope) return true;
    const area = document.createRange();
    area.selectNode(el);
    return (
      area.compareBoundaryPoints(Range.START_TO_START, scope) >= 0 &&
      area.compareBoundaryPoints(Range.END_TO_END, scope) <= 0
    );
  };
  const within = (el: HTMLElement) => inScope(el, scope);
  if (step.type === "submit-form") {
    const root = globalThis as typeof globalThis & {
      __pipimaoFormTarget?: unknown;
    };
    delete root.__pipimaoFormTarget;
    const missing = (reason: string, matches = 0) => ({
      found: false,
      matches,
      reason,
    });
    const controls = Array.from(
      document.querySelectorAll("input,textarea,select,button"),
    ).filter(
      (
        el,
      ): el is
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement
        | HTMLButtonElement =>
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLButtonElement,
    );
    const submitButtons = (form: HTMLFormElement) =>
      controls.filter(
        (el): el is HTMLInputElement | HTMLButtonElement =>
          (el instanceof HTMLInputElement || el instanceof HTMLButtonElement) &&
          el.type === "submit" &&
          el.form === form &&
          visible(el),
      );
    const buttonMatches = (el: HTMLInputElement | HTMLButtonElement) =>
      matches(el instanceof HTMLInputElement ? el.value : el.innerText) ||
      (!!el.getAttribute("aria-label") &&
        matches(el.getAttribute("aria-label")!));
    const forms = Array.from(document.forms).filter(
      (form) => visible(form, false) && within(form),
    );
    let form: HTMLFormElement | undefined;
    if (step.index)
      form = forms[step.index > 0 ? step.index - 1 : forms.length + step.index];
    else {
      const candidates = wanted
        ? forms.filter((f) => submitButtons(f).some(buttonMatches))
        : forms;
      if (candidates.length !== 1)
        return missing(
          candidates.length > 1
            ? "找到多个表单，请指定表单序号或唯一按钮文字"
            : "未找到目标表单",
          candidates.length,
        );
      form = candidates[0];
    }
    if (!form) return missing("未找到指定序号的表单", forms.length);
    const buttons = (step.submit === false ? [] : submitButtons(form)).filter(
      (el) => !wanted || buttonMatches(el),
    );
    if (step.submit !== false && wanted && !buttons.length)
      return missing("指定表单内未找到匹配的提交按钮");
    if (buttons.length > 1)
      return missing("表单内匹配到多个提交按钮，请使用唯一按钮文字");
    if (
      step.submit !== false &&
      !buttons.length &&
      controls.some(
        (el) =>
          (el instanceof HTMLInputElement || el instanceof HTMLButtonElement) &&
          el.type === "submit" &&
          el.form === form,
      )
    )
      return missing("表单提交按钮不可用，等待按钮显示并启用");
    const submitter = buttons[0] || null;
    const fields = controls.filter(
      (
        el,
      ): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement => {
        if (el.form !== form || !visible(el)) return false;
        if (el instanceof HTMLInputElement)
          return (
            [
              "text",
              "search",
              "email",
              "url",
              "tel",
              "password",
              "number",
            ].includes(el.type) && !el.readOnly
          );
        if (el instanceof HTMLTextAreaElement) return !el.readOnly;
        return el instanceof HTMLSelectElement && !el.multiple;
      },
    );
    const seen = new Set<HTMLElement>();
    const mapped = [];
    const at = <T>(items: T[], index: number) =>
      items[index > 0 ? index - 1 : items.length + index];
    const optionLabel = (el: HTMLInputElement | HTMLOptionElement) =>
      el instanceof HTMLOptionElement
        ? el.label
        : el.getAttribute("aria-label") ||
          [...(el.labels || [])].map((l) => l.innerText).join(" ") ||
          el.nextSibling?.textContent ||
          "";
    const chooseOptions = <T extends HTMLInputElement | HTMLOptionElement>(
      items: T[],
      field: (typeof step.inputs)[number],
      multiple: boolean,
    ): T[] | undefined => {
      if (field.mode === "random") {
        const min = multiple ? (field.minChoices ?? 1) : 1,
          max = multiple ? Math.min(field.maxChoices ?? 1, items.length) : 1;
        if (min > max || max > items.length || (!multiple && !items.length))
          return undefined;
        const n = min + Math.floor(Math.random() * (max - min + 1)),
          pool = [...items],
          chosen: T[] = [];
        for (let i = 0; i < n; i++) {
          const at = Math.floor(Math.random() * pool.length);
          chosen.push(pool.splice(at, 1)[0]);
        }
        return chosen;
      }
      const wanted =
        field.values !== undefined
          ? field.values
          : field.value.split(/\r?\n/).filter((v) => v !== "");
      if (!multiple && wanted.length !== 1) return undefined;
      const selected: T[] = [];
      for (const value of wanted) {
        let candidate: T | undefined;
        if (field.matchBy === "index") {
          const index = Number(value);
          if (!Number.isInteger(index) || index === 0) return undefined;
          candidate = at(items, index);
        } else {
          const matching = items.filter((item) =>
            field.matchBy === "text"
              ? normalize(optionLabel(item)) === normalize(value)
              : item.value === value,
          );
          if (matching.length !== 1) return undefined;
          candidate = matching[0];
        }
        if (!candidate || selected.includes(candidate)) return undefined;
        selected.push(candidate);
      }
      return selected;
    };
    for (const field of step.inputs) {
      const area = buildScope(field.range);
      if (typeof area === "string") return missing(area);
      const control = field.control || "input";
      if (control === "radio" || control === "checkbox") {
        const options = controls.filter(
          (el): el is HTMLInputElement =>
            el instanceof HTMLInputElement &&
            el.type === control &&
            el.form === form &&
            visible(el),
        );
        const byName = new Map<string | HTMLInputElement, HTMLInputElement[]>();
        for (const option of options) {
          const key = option.name || option;
          const group = byName.get(key) || [];
          group.push(option);
          byName.set(key, group);
        }
        const groups = [...byName.values()].filter((g) =>
            g.every((el) => inScope(el, area)),
          ),
          group = at(groups, field.index);
        if (!group)
          return missing(
            `范围内未找到第 ${field.index} 个${control === "radio" ? "单选" : "复选"}组`,
          );
        const keep = field.mode === "keep",
          chosen = keep
            ? group.filter((el) => el.checked)
            : chooseOptions(group, field, control === "checkbox");
        if (!chosen) return missing("指定控件组内没有唯一可用选项，未修改表单");
        for (const element of group) {
          if (seen.has(element)) return missing("多个字段配置指向同一个控件组");
          seen.add(element);
          mapped.push({
            element,
            original: element.value,
            value: element.value,
            originalChecked: element.checked,
            checked: chosen.includes(element),
            write: control !== "radio" || chosen.includes(element),
            keep,
            name: element.name,
            type: element.type,
          });
        }
        continue;
      }
      if (control === "select") {
        const selects = controls.filter(
            (el): el is HTMLSelectElement =>
              el instanceof HTMLSelectElement &&
              el.form === form &&
              visible(el) &&
              inScope(el, area),
          ),
          element = at(selects, field.index);
        if (!element) return missing("范围内未找到指定下拉框");
        if (seen.has(element)) return missing("多个字段配置指向同一个控件");
        seen.add(element);
        const options = [...element.options],
          available = options.filter(
            (o) =>
              !o.disabled &&
              !(
                o.parentElement instanceof HTMLOptGroupElement &&
                o.parentElement.disabled
              ),
          ),
          keep = field.mode === "keep",
          chosen = keep
            ? [...element.selectedOptions]
            : chooseOptions(available, field, element.multiple);
        if (!chosen) return missing("下拉框中没有唯一可用的指定选项");
        mapped.push({
          element,
          original: element.value,
          value: element.value,
          options,
          originalSelection: options.map((o) => o.selected),
          optionValues: options.map((o) => o.value),
          selected: options.map((o) => chosen.includes(o)),
          keep,
          name: element.name,
          type: element.type,
        });
        continue;
      }
      const candidates = fields.filter((el) => inScope(el, area));
      const element =
        candidates[
          field.index > 0 ? field.index - 1 : candidates.length + field.index
        ];
      if (!element)
        return missing(
          `未找到第 ${field.index} 个输入框（范围内共 ${candidates.length} 个）`,
        );
      if (seen.has(element))
        return missing("多个输入配置指向同一个控件，请调整序号或范围");
      seen.add(element);
      mapped.push({
        element,
        original: element.value,
        value: field.value,
        keep: field.mode === "keep" || (step.keepEmpty && field.value === ""),
        name: element.name,
        type: element.type,
      });
    }
    root.__pipimaoFormTarget = {
      nonce,
      form,
      submitter,
      fields: mapped,
      expires,
      submit: step.submit,
    };
    return { found: true, matches: forms.length };
  }
  const candidates: HTMLElement[] = [];
  for (const el of elements) {
    if(step.linksOnly&&!el.matches('a[href]'))continue;
    const value =
      el instanceof HTMLInputElement &&
      ["button", "submit", "reset"].includes(el.type)
        ? el.value
        : el.textContent || "";
    if (wantedList.length&&!wantedList.some(w=>normalize(value).includes(w))) continue;
    const rendered = el instanceof HTMLInputElement ? el.value : el.innerText;
    if (matches(rendered) && visible(el) && within(el)) candidates.push(el);
  }
  const targets: HTMLElement[] = [],
    seen = new Set<HTMLElement>();
  for (const el of smallest(candidates)) {
    const target =
      el.closest<HTMLElement>(
        'button,a,[role="button"],input,label,summary,[onclick],[tabindex]',
      ) || el;
    if ((!step.linksOnly||target.matches('a[href]'))&&!seen.has(target) && visible(target) && within(target)) {
      seen.add(target);
      targets.push(target);
    }
  }
  const selectedIndex =
    step.index === 0
      ? Math.floor(Math.random() * targets.length)
      : step.index<0?targets.length+step.index:step.index - 1;
  const element = targets[selectedIndex];
  if (element) root.__pipimaoTextTarget = { nonce, element, expires };
  return {
    found: !!element,
    matches: targets.length,
    selectedIndex: element ? selectedIndex + 1 : undefined,
  };
}
export function clickLocated(args: { nonce: string }) {
  const root = globalThis as typeof globalThis & {
    __pipimaoTextTarget?: {
      nonce: string;
      element: HTMLElement;
      expires: number;
    };
  };
  const target = root.__pipimaoTextTarget;
  delete root.__pipimaoTextTarget;
  if (
    !target ||
    target.nonce !== args.nonce ||
    Date.now() > target.expires ||
    !target.element.isConnected
  )
    return false;
  const el = target.element;
  if (
    el.matches(":disabled") ||
    el.closest('[aria-disabled="true"],[inert]') ||
    !el.getClientRects().length
  )
    return false;
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  el.click();
  return true;
}
