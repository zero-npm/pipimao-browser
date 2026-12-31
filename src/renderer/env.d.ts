import type { BrowserBridge } from "../shared/types";
declare global {
  interface Window {
    pipimao: BrowserBridge;
  }
}
export {};
