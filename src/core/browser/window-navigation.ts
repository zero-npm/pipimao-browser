/** Installed in each guest document, without access to the application bridge. */
export function installWindowNavigation() {
  const localTarget = (value: string) => {
    const target = value.toLowerCase();
    if (["", "_self", "_parent", "_top"].includes(target)) return value;
    // A named frame already in the page is part of the same app window.
    if (target !== "_blank" && Array.from(document.querySelectorAll("iframe[name],frame[name]"))
      .some(frame => frame.getAttribute("name") === value)) return value;
    return "_self";
  };
  const normalize = (element: Element, attr: string, fallback: string) => {
    const target = element.getAttribute(attr) ?? fallback;
    if (localTarget(target) !== target) element.setAttribute(attr, "_self");
  };
  const baseTarget = () => document.querySelector("base[target]")?.getAttribute("target") || "";
  function link(event: Event) {
    const anchor = event.composedPath().find(node => node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement);
    if (anchor instanceof Element && !anchor.hasAttribute("download")) normalize(anchor,"target",baseTarget());
  }
  function form(element: HTMLFormElement, submitter?: HTMLElement | null) {
    normalize(element,"target",baseTarget());
    if(submitter?.hasAttribute("formtarget")) normalize(submitter,"formtarget","");
  }
  document.addEventListener("click",link,true);
  document.addEventListener("click",link,false);
  function modifiedClick(event: MouseEvent) {
    if (event.defaultPrevented || event.altKey ||
        !(event.button === 1 || (event.button === 0 && (event.ctrlKey || event.metaKey || event.shiftKey)))) return;
    const source = event.composedPath().find(node => node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement);
    if (!(source instanceof HTMLAnchorElement || source instanceof HTMLAreaElement) ||
        source.hasAttribute("download") || !["http:", "https:"].includes(source.protocol)) return;
    event.preventDefault();
    const anchor = document.createElement("a");
    anchor.href = source.href;
    anchor.target = "_self";
    anchor.referrerPolicy = source.referrerPolicy;
    anchor.rel = source.rel;
    anchor.click();
  }
  window.addEventListener("click", modifiedClick);
  window.addEventListener("auxclick", modifiedClick);
  document.addEventListener("submit",event => {
    if(event.target instanceof HTMLFormElement) form(event.target,event.submitter);
  },true);
  const submit = HTMLFormElement.prototype.submit;
  HTMLFormElement.prototype.submit = function() { form(this); return submit.call(this); };
  const open = window.open;
  window.open = function(url, target, features) {
    return open.call(window,url,localTarget(String(target || "_blank")),features);
  };
}
