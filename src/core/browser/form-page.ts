type Field = {
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  original: string;
  value: string;
  keep: boolean;
  name?: string;
  type?: string;
  originalChecked?: boolean;
  checked?: boolean;
  write?: boolean;
  options?: HTMLOptionElement[];
  originalSelection?: boolean[];
  optionValues?: string[];
  selected?: boolean[];
};
type LocatedForm = {
  nonce: string;
  form: HTMLFormElement;
  submitter: HTMLInputElement | HTMLButtonElement | null;
  fields: Field[];
  expires: number;
  submit?: boolean;
};
// Serialized into the isolated page world. No references to main-process helpers.
export function prepareForm({ nonce }: { nonce: string }) {
  const root = globalThis as typeof globalThis & {
    __pipimaoFormTarget?: LocatedForm;
    __pipimaoPreparedForm?: LocatedForm;
  };
  const target = root.__pipimaoFormTarget;
  delete root.__pipimaoFormTarget;
  delete root.__pipimaoPreparedForm;
  const visible = (el: HTMLElement) => {
    if (
      !el.isConnected ||
      !el.getClientRects().length ||
      el.matches(":disabled") ||
      el.closest('[inert],[aria-disabled="true"]')
    )
      return false;
    for (let p: HTMLElement | null = el; p; p = p.parentElement) {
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
  if (
    !target ||
    target.nonce !== nonce ||
    Date.now() > target.expires ||
    !target.form.isConnected
  )
    return false;
  const { form, submitter, fields } = target;
  if (
    submitter &&
    (submitter.form !== form ||
      !visible(submitter) ||
      submitter.type !== "submit")
  )
    return false;
  if (
    fields.some(
      (f) =>
        f.element.form !== form ||
        !visible(f.element) ||
        f.element.value !== f.original ||
        (f.name !== undefined && f.element.name !== f.name) ||
        (f.type !== undefined && f.element.type !== f.type) ||
        (f.originalChecked !== undefined &&
          (f.element as HTMLInputElement).checked !== f.originalChecked) ||
        (f.options &&
          (!(f.element instanceof HTMLSelectElement) ||
            f.element.options.length !== f.options.length ||
            f.options.some(
              (o, i) =>
                f.element instanceof HTMLSelectElement &&
                (f.element.options[i] !== o ||
                  o.selected !== f.originalSelection![i] ||
                  o.value !== f.optionValues![i]),
            ))) ||
        ("readOnly" in f.element && f.element.readOnly),
    )
  )
    return false;
  // Validate all select choices before changing any input.
  for (const f of fields) {
    if (
      !f.keep &&
      !f.selected &&
      f.checked === undefined &&
      "maxLength" in f.element &&
      f.element.maxLength >= 0 &&
      f.value.length > f.element.maxLength
    )
      throw Error("填写内容超过输入框长度限制，未修改表单");
  }
  for (const f of fields)
    if (
      !f.keep &&
      !f.selected &&
      f.element instanceof HTMLSelectElement &&
      !Array.from(f.element.options).some(
        (o) =>
          o.value === f.value &&
          !o.disabled &&
          !(
            o.parentElement instanceof HTMLOptGroupElement &&
            o.parentElement.disabled
          ),
      )
    )
      throw Error("下拉框中没有可用的指定值，未提交表单");
  for (const f of fields)
    if (
      !f.keep &&
      f.options &&
      f.selected?.some(
        (yes, i) =>
          yes &&
          (f.options![i].disabled ||
            (f.options![i].parentElement instanceof HTMLOptGroupElement &&
              f.options![i].parentElement!.hasAttribute("disabled"))),
      )
    )
      throw Error("指定下拉选项不可用，未修改表单");
  for (const f of fields) {
    const el = f.element;
    if (f.keep) continue;
    if (f.checked !== undefined) {
      if (f.write === false) continue;
      if (
        !visible(el) ||
        el.form !== form ||
        !(el instanceof HTMLInputElement) ||
        el.type !== f.type ||
        el.name !== f.name ||
        el.value !== f.original ||
        el.checked !== f.originalChecked
      )
        throw Error("选择控件在执行过程中变化，未提交表单");
      if (el.checked !== f.checked) {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "checked",
        )!.set!.call(el, f.checked);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      continue;
    }
    if (f.selected) {
      if (
        !(el instanceof HTMLSelectElement) ||
        !visible(el) ||
        el.form !== form ||
        el.name !== f.name ||
        el.options.length !== f.options!.length ||
        f.options!.some(
          (o, i) =>
            el.options[i] !== o ||
            o.selected !== f.originalSelection![i] ||
            o.value !== f.optionValues![i],
        )
      )
        throw Error("下拉控件在执行过程中变化，未提交表单");
      f.options!.forEach((o, i) => (o.selected = f.selected![i]));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      continue;
    }
    if (!visible(el) || el.form !== form || el.value !== f.original)
      throw Error("输入框在填写过程中发生变化，未提交表单");
    el.scrollIntoView({ block: "center", behavior: "instant" });
    el.focus({ preventScroll: true });
    if (
      !el.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          composed: true,
          cancelable: true,
          inputType: "insertReplacementText",
          data: f.value,
        }),
      )
    )
      throw Error("网站阻止了输入，未提交表单");
    if (
      !visible(el) ||
      el.form !== form ||
      el.value !== f.original ||
      ("readOnly" in el && el.readOnly)
    )
      throw Error("输入框在输入前发生变化，未提交表单");
    const proto =
      el instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLSelectElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, f.value);
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        composed: true,
        inputType: "insertReplacementText",
        data: f.value,
      }),
    );
    el.dispatchEvent(new Event("change", { bubbles: true }));
    if (el.value !== f.value) throw Error("网站未接受输入内容，未提交表单");
  }
  root.__pipimaoPreparedForm = target;
  return true;
}
export function commitForm({ nonce }: { nonce: string }) {
  const root = globalThis as typeof globalThis & {
    __pipimaoPreparedForm?: LocatedForm;
  };
  const target = root.__pipimaoPreparedForm;
  delete root.__pipimaoPreparedForm;
  if (!target || target.nonce !== nonce || Date.now() > target.expires)
    throw Error("表单准备已失效，未提交");
  const { form, submitter, fields } = target;
  const available = (el: HTMLElement) => {
    if (
      !el.isConnected ||
      !el.getClientRects().length ||
      el.matches(":disabled") ||
      el.closest('[inert],[aria-disabled="true"]')
    )
      return false;
    for (let p: HTMLElement | null = el; p; p = p.parentElement) {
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
  if (
    !form.isConnected ||
    fields.some(
      (f) =>
        !available(f.element) ||
        f.element.form !== form ||
        ("readOnly" in f.element && f.element.readOnly) ||
        (f.name !== undefined && f.element.name !== f.name) ||
        (f.type !== undefined && f.element.type !== f.type) ||
        (f.checked !== undefined
          ? f.element.value !== f.original ||
            (f.element as HTMLInputElement).checked !==
              (f.keep ? f.originalChecked : f.checked)
          : f.selected
            ? !(f.element instanceof HTMLSelectElement) ||
              f.element.options.length !== f.options!.length ||
              f.options!.some(
                (o, i) =>
                  f.element instanceof HTMLSelectElement &&
                  (f.element.options[i] !== o ||
                    o.value !== f.optionValues![i] ||
                    (!f.keep &&
                      f.selected![i] &&
                      (o.disabled ||
                        (o.parentElement instanceof HTMLOptGroupElement &&
                          o.parentElement.disabled))) ||
                    o.selected !==
                      (f.keep ? f.originalSelection![i] : f.selected![i])),
              )
            : f.element.value !== (f.keep ? f.original : f.value)),
    )
  )
    throw Error("填写后的值或目标控件已变化，未提交表单");
  if (
    submitter &&
    (!available(submitter) ||
      submitter.form !== form ||
      submitter.type !== "submit")
  )
    throw Error("提交按钮已变化，未提交表单");
  if (target.submit === false) return true;
  if (
    !form.noValidate &&
    !submitter?.formNoValidate &&
    !HTMLFormElement.prototype.checkValidity.call(form)
  )
    throw Error("表单校验未通过，请检查必填项或格式");
  let observed = false;
  const record = () => {
    observed = true;
  };
  form.addEventListener("submit", record, { capture: true, once: true });
  try {
    HTMLFormElement.prototype.requestSubmit.call(form, submitter || undefined);
  } finally {
    form.removeEventListener("submit", record, true);
  }
  if (!observed)
    throw Error("未观察到表单提交事件，请检查页面处理结果；不会自动重试");
  return true;
}
