import type { WebContents } from "electron";
import { WORLD, bounded } from "./page-world.ts";
import { readEgretTree } from "./egret-adapter.ts";
import { readOcrTree, requireAiIfEnabled } from "./visual-text.ts";
import { advancedDom } from "../core/browser/advanced-page.ts";
import { runDomOperation } from "../core/browser/dom-operation.ts";
export { advancedDom } from "../core/browser/advanced-page.ts";
export function domOperation(c:WebContents,op:string,p:Record<string,any>,timeout:number,signal:AbortSignal,nonce='',value?:string): Promise<any> {
 return runDomOperation({available:()=>!c.isDestroyed(),
   evaluate:(args,end,signal)=>bounded(c.executeJavaScriptInIsolatedWorld(WORLD,[{code:`(${advancedDom.toString()})(${JSON.stringify(args)})`}]),end,signal),
   readEgret:(end,signal)=>readEgretTree(c,end,signal),readOcr:(end,signal)=>readOcrTree(c,end,signal),requireAi:requireAiIfEnabled,
 },op,p,timeout,signal,nonce,value);
}
