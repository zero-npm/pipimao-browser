import { contextBridge, ipcRenderer } from "electron";
const channel = process.argv
  .find((x) => x.startsWith("--pipimao-plugin-channel="))
  ?.slice("--pipimao-plugin-channel=".length);
if (channel)
  contextBridge.exposeInMainWorld(
    "pluginApi",
    Object.freeze({
      getText: (range?: unknown) =>
        ipcRenderer.invoke(channel, "getText", range),
      clickText: (step: unknown) =>
        ipcRenderer.invoke(channel, "clickText", step),
      submitForm: (step: unknown) =>
        ipcRenderer.invoke(channel, "submitForm", step),
      navigate: (url: string) => ipcRenderer.invoke(channel, "navigate", url),
      delay: (ms: number) => ipcRenderer.invoke(channel, "delay", ms),
      legacy:(payload:unknown)=>ipcRenderer.invoke(channel,'legacy',payload),
    }),
  );
