import { ipcRenderer } from "electron";

let running = false;
let open = false;
function update() {
  const button = document.getElementById("script-toggle");
  button?.classList.toggle("running", running);
  button?.setAttribute(
    "title",
    open ? "收起脚本配置" : running ? "脚本运行中，展开配置" : "展开脚本配置",
  );
  button?.setAttribute("aria-label", open ? "收起脚本配置" : "展开脚本配置");
  button?.setAttribute("aria-expanded", String(open));
  const arrows = button?.querySelectorAll("svg");
  arrows?.[1]?.setAttribute("style", open ? "transform:rotate(180deg)" : "");
}
ipcRenderer.on("script-toggle:state", (_event, state: unknown) => {
  running =
    !!state &&
    typeof state === "object" &&
    (state as { running?: unknown }).running === true;
  open = !!state && typeof state === "object" && (state as { open?: unknown }).open === true;
  update();
});
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("script-toggle")?.addEventListener("click", () => {
    void ipcRenderer.invoke("browser:script-toggle").catch(() => {});
  });
  update();
});
