import {
  createClickTextStep,
  createSubmitFormStep,
  createFormInput,
} from "../../shared/scripts.ts";
import type { FormInput, SubmitFormStep } from "../../shared/scripts.ts";
export interface RecorderPort {
 send(channel: string, ...args: any[]): void;
 on(channel: string, callback: (event: unknown, message: {token: string; command: string}) => void): void;
 invoke(channel: string): Promise<unknown>;
}
export function installRecorder(ipcRenderer: RecorderPort) {
let token = "",
  dirty: HTMLFormElement | null = null,
  controlled = false,
  gestureAt = -Infinity;
let canvasDown: { x: number; y: number; pointerId: number } | null = null;
document.addEventListener(
  "pointerdown",
  (event) => {
    if (
      !token ||
      !event.isTrusted ||
      event.button !== 0 ||
      !(event.target instanceof HTMLCanvasElement) ||
      event.target.closest('a,button,[onclick],[role="button"]')
    )
      return;
    canvasDown = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
  },
  true,
);
document.addEventListener(
  "pointerup",
  (event) => {
    const down = canvasDown;
    canvasDown = null;
    if (
      !token ||
      !event.isTrusted ||
      !down ||
      down.pointerId !== event.pointerId
    )
      return;
    if (
      Math.abs(event.clientX - down.x) > 6 ||
      Math.abs(event.clientY - down.y) > 6
    ) {
      ipcRenderer.send("recorder:event", token, {
        warning: "画布拖动暂未转换为脚本项，请手动配置。",
      });
      return;
    }
    ipcRenderer.send("recorder:canvas", token, { x: down.x, y: down.y });
  },
  true,
);
document.addEventListener(
  "pointercancel",
  () => {
    canvasDown = null;
  },
  true,
);
const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
const visible = (element: HTMLElement) => {
  if (
    !element.isConnected ||
    !element.getClientRects().length ||
    element.matches(":disabled") ||
    element.closest('[inert],[aria-disabled="true"]')
  )
    return false;
  const rect = element.getBoundingClientRect();
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    getComputedStyle(element).pointerEvents === "none"
  )
    return false;
  for (let p: HTMLElement | null = element; p; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (
      s.display === "none" ||
      s.visibility !== "visible" ||
      Number(s.opacity) === 0 ||
      p.getAttribute("aria-hidden") === "true"
    )
      return false;
  }
  return true;
};
const emit = (value: unknown) => {
  if (token && location.protocol.startsWith("http"))
    ipcRenderer.send("recorder:event", token, value);
};
const warn = (warning: string) => emit({ warning });
const controls = () => [
  ...document.querySelectorAll<
    | HTMLInputElement
    | HTMLTextAreaElement
    | HTMLSelectElement
    | HTMLButtonElement
  >("input,textarea,select,button"),
];
const editable = (
  el: HTMLElement,
): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
  visible(el) &&
  (el instanceof HTMLInputElement
    ? ["text", "search", "email", "url", "tel", "password", "number"].includes(
        el.type,
      ) && !el.readOnly
    : el instanceof HTMLTextAreaElement
      ? !el.readOnly
      : el instanceof HTMLSelectElement && !el.multiple);
function formStep(
  form: HTMLFormElement,
  submitter: HTMLElement | null,
  submit: boolean,
) {
  const forms = [...document.forms].filter((f) => visible(f)),
    formIndex = forms.indexOf(form) + 1;
  if (!formIndex) {
    warn("表单不可见，未录入该动作。");
    return;
  }
  const elements = controls().filter((el) => el.form === form && visible(el)),
    inputs: FormInput[] = [];
  let secrets = 0;
  const edits = elements.filter(editable);
  for (const [i, el] of edits.entries()) {
    if (el instanceof HTMLSelectElement) continue;
    const secret =
      el instanceof HTMLInputElement &&
      (el.type === "password" ||
        /password|one-time-code|cc-/.test(el.autocomplete) ||
        /^(?:pwd|password|token|secret|otp|captcha|yanzhengma|verify_?code|verification_?code)$/i.test(
          el.name,
        ));
    if (secret) {
      secrets++;
      inputs.push({
        ...createFormInput(i + 1),
        control: "input",
        mode: "variable",
        value: "",
        secret: true,
        binding: `recorded.secret${secrets}`,
      });
    } else
      inputs.push({
        ...createFormInput(i + 1),
        control: "input",
        mode: "fixed",
        value: el.value,
      });
  }
  for (const type of ["radio", "checkbox"] as const) {
    const groups = new Map<string | HTMLInputElement, HTMLInputElement[]>();
    for (const el of elements) {
      if (!(el instanceof HTMLInputElement) || el.type !== type) continue;
      const key = el.name || el;
      groups.set(key, [...(groups.get(key) || []), el]);
    }
    let index = 0;
    for (const group of groups.values()) {
      index++;
      const byIndex =
        new Set(group.map((el) => el.value)).size !== group.length;
      const selected = group.flatMap((el, i) =>
        el.checked ? [byIndex ? String(i + 1) : el.value] : [],
      );
      inputs.push({
        ...createFormInput(index),
        control: type,
        mode: type === "radio" && !selected.length ? "keep" : "fixed",
        values: selected,
        matchBy: byIndex ? "index" : "value",
      });
    }
  }
  let selectIndex = 0;
  for (const el of elements) {
    if (!(el instanceof HTMLSelectElement)) continue;
    selectIndex++;
    const available = [...el.options].filter(
      (o) =>
        !o.disabled &&
        !(
          o.parentElement instanceof HTMLOptGroupElement &&
          o.parentElement.disabled
        ),
    );
    const byIndex =
      new Set(available.map((o) => o.value)).size !== available.length;
    const selected = available.flatMap((o, i) =>
      o.selected ? [byIndex ? String(i + 1) : o.value] : [],
    );
    inputs.push({
      ...createFormInput(selectIndex),
      control: "select",
      mode: !el.multiple && !selected.length ? "keep" : "fixed",
      values: selected,
      matchBy: byIndex ? "index" : "value",
    });
  }
  if (secrets)
    warn(
      "密码、验证码和支付敏感字段未保存原值，已改用 recorded.secretN 运行变量；运行前请编辑或提供变量。",
    );
  if (inputs.length > 50) {
    warn("表单超过50个可录制字段，未录入，需手动配置。");
    return;
  }
  const caption =
    submitter instanceof HTMLInputElement
      ? submitter.value
      : submitter?.innerText || submitter?.getAttribute("aria-label") || "";
  const step: SubmitFormStep = {
    ...createSubmitFormStep("recorded-form"),
    index: formIndex,
    text: submit ? normalize(caption) : "",
    inputs,
    keepEmpty: false,
    submit,
  };
  emit({ step, key: `${performance.timeOrigin}:${formIndex}` });
}
function flush() {
  if (dirty?.isConnected) formStep(dirty, null, false);
  dirty = null;
}
function click(event: MouseEvent) {
  if (!token || !event.isTrusted || event.button !== 0) return;
  gestureAt = performance.now();
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const el = target.closest<HTMLElement>(
    'button,a,input,label,summary,[role="button"],[onclick]',
  );
  if (!el || !visible(el)) {
    return;
  }
  if (
    el instanceof HTMLInputElement &&
    !["button", "submit", "reset", "image"].includes(el.type)
  )
    return;
  if (el instanceof HTMLLabelElement && el.control) return;
  if (
    (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) &&
    el.type === "submit" &&
    el.form
  )
    return;
  flush();
  if (
    (el instanceof HTMLInputElement && el.type === "reset") ||
    (el instanceof HTMLButtonElement && el.type === "reset")
  ) {
    warn("重置表单动作需手动配置，未录入点击。");
    return;
  }
  const text = normalize(
    el instanceof HTMLInputElement ? el.value : el.innerText,
  );
  if (!text || text.length > 500) {
    warn("无文字或文字过长的点击未录入，请手动配置图片等对应项。");
    return;
  }
  const matches = [...document.querySelectorAll<HTMLElement>("body *")]
    .slice(0, 50000)
    .filter(
      (node) =>
        node instanceof HTMLElement &&
        visible(node) &&
        normalize(
          node instanceof HTMLInputElement
            ? ["button", "submit", "reset"].includes(node.type)
              ? node.value
              : ""
            : node.innerText || "",
        ) === text,
    );
  const smallest = matches.filter(
    (node) => !matches.some((other) => other !== node && node.contains(other)),
  );
  const targets: HTMLElement[] = [];
  for (const node of smallest) {
    const candidate =
      node.closest<HTMLElement>(
        'button,a,[role="button"],input,label,summary,[onclick],[tabindex]',
      ) || node;
    if (visible(candidate) && !targets.includes(candidate))
      targets.push(candidate);
  }
  const index = targets.indexOf(el) + 1;
  if (!index) {
    warn("该点击无法唯一映射为文字目标，未录入。");
    return;
  }
  emit({
    step: {
      ...createClickTextStep("recorded-click"),
      text,
      index,
      caseSensitive: true,
    },
  });
}
document.addEventListener("click", click, true);
document.addEventListener(
  "keydown",
  (event) => {
    if (token && event.isTrusted) gestureAt = performance.now();
  },
  true,
);
document.addEventListener(
  "input",
  (event) => {
    if (!token || !event.isTrusted) return;
    const el = event.target;
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      if (el.form) dirty = el.form;
      else warn("表单外输入暂不能转换为原生表单项，请手动配置。");
    }
  },
  true,
);
document.addEventListener(
  "change",
  (event) => {
    if (!token || !event.isTrusted) return;
    const el = event.target;
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ) {
      if (el.form) {
        dirty = null;
        formStep(el.form, null, false);
      }
    }
  },
  true,
);
document.addEventListener(
  "submit",
  (event) => {
    if (
      !token ||
      !event.isTrusted ||
      performance.now() - gestureAt > 2000 ||
      !(event.target instanceof HTMLFormElement)
    )
      return;
    dirty = null;
    formStep(event.target, event.submitter as HTMLElement | null, true);
  },
  true,
);
ipcRenderer.on(
  "recorder:control",
  (_event, message: { token: string; command: string }) => {
    controlled = true;
    if (message.command === "start") {
      token = message.token;
      dirty = null;
    } else if (message.token === token) {
      if (message.command === "finish" || message.command === "flush") flush();
      const old = token;
      if (message.command !== "flush") {
        token = "";
        dirty = null;
      }
      ipcRenderer.send("recorder:flushed", old);
    }
  },
);
ipcRenderer
  .invoke("recorder:ready")
  .then((value) => {
    if (!controlled && typeof value === "string") token = value;
  })
  .catch(() => {});

}
