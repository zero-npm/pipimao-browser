import {runVariableStep} from "../../shared/runtime-values.ts";
import { isVision } from "../../shared/vision.ts";
import type { ScriptTarget } from '../execution/script-runner.ts';
import { ScriptHaltError, scriptDelay } from '../execution/script-runner.ts';
import type {IsolatedAction} from './isolated-actions.ts';
import { normalizeScriptUrl } from '../../shared/navigation.ts';
import { resolveFormValues, parseRuntimeValues } from '../../shared/runtime-values.ts';
import type { RuntimeValues } from '../../shared/runtime-values.ts';
import { generateRandomInput } from '../../shared/random-input.ts';
import { createClickTextStep } from '../../shared/scripts.ts';
import type { AdvancedStep } from '../../shared/advanced-scripts.ts';
import type { PreparedNode } from '../../shared/prepared-scripts.ts';
import { runDomOperation } from './dom-operation.ts';
import type { UiTreeSnapshot } from '../../shared/ui-tree.ts';
export interface BrowserPort {
  vision?(step:AdvancedStep,timeout:number,signal:AbortSignal):Promise<string|boolean>;
  id: string;
  available(): boolean;
  url(): string;
  evaluate<T = any>(code: string, world: 'isolated' | 'page', timeout: number, signal: AbortSignal): Promise<T>;
  navigate(url: string, timeout: number, signal: AbortSignal): Promise<void>;
  reload(timeout: number, signal: AbortSignal): Promise<void>;
  history(offset: number, timeout: number, signal: AbortSignal): Promise<void>;
  capture(rect: any, timeout: number, signal: AbortSignal): Promise<string>;
  extended?(step: AdvancedStep, timeout: number, signal: AbortSignal, context: Parameters<NonNullable<ScriptTarget['advanced']>>[3]): Promise<string | boolean>;
  canvasClick?(step: Parameters<ScriptTarget['clickText']>[0], timeout: number, signal: AbortSignal): Promise<string | null>;
  readEgret(timeout: number, signal: AbortSignal): Promise<UiTreeSnapshot>;
  readOcr?(timeout: number, signal: AbortSignal): Promise<{tree:UiTreeSnapshot}|null>;
  requireAi?(): void;
  recognize?(image: string, timeout: number, signal: AbortSignal): Promise<{text: string; message?: string}>;
}
// The write and its reply run in two WebViews on the same device. Count time
// spent transporting the reply toward the delay for page input handlers.
async function waitForInputHandlers(writtenAt: number, signal: AbortSignal) {
  const elapsed = performance.timeOrigin + performance.now() - writtenAt;
  const waitMs = Math.ceil(100 - Math.max(0, elapsed));
  if (waitMs > 0) await scriptDelay(waitMs, signal);
}
/** Browser mechanics share the exact DOM functions used by the Electron adapter. */
export class PortableBrowserTarget implements ScriptTarget {
  readonly id: string;
  constructor(private port: BrowserPort, private randomInt: (max: number) => number, private uuid: () => string, private values: RuntimeValues) { this.id = port.id; }
  available() { return this.port.available(); }
  private async call<T = any>(action: IsolatedAction, args: unknown, deadline: number, signal: AbortSignal): Promise<T> {
    if (signal.aborted || Date.now() >= deadline) throw Error('脚本已停止或超时');
    const result = await this.port.evaluate<{value?: T; error?: string}>(`(()=>{try{return {value:globalThis.pipimaoIsolatedActions.${action}(${JSON.stringify(args)})}}catch(e){return {error:String(e.message||e)}}})()`, 'isolated', Math.max(1, deadline-Date.now()), signal);
    if (!result || typeof result !== 'object') {
      throw new ScriptHaltError('当前页面未确认操作结果，请核对页面后再运行');
    }
    if (result.error) throw Error(result.error);
    return result.value as T;
  }
  async navigateUrl(step: Parameters<ScriptTarget['navigateUrl']>[0], timeout: number, signal: AbortSignal) {
    await this.port.navigate(normalizeScriptUrl(step.url, this.port.url()), timeout, signal); return '已打开网页，主页面加载完成';
  }
  async reloadPage(_step: Parameters<ScriptTarget['reloadPage']>[0], timeout: number, signal: AbortSignal) {
    await this.port.reload(timeout, signal); return '已刷新网页，主页面加载完成';
  }
  private dom(op: string, p: Record<string, any>, deadline: number, signal: AbortSignal, nonce = this.uuid(), value?: string, action: 'advancedDom'|'fillRandomInput' = 'advancedDom'): Promise<any> {
    return runDomOperation({available:()=>this.port.available(),evaluate:(args,end,signal)=>this.call(action,args,end,signal),
      readEgret:(end,signal)=>this.port.readEgret(Math.max(1,end-Date.now()),signal),
      readOcr:this.port.readOcr?(end,signal)=>this.port.readOcr!(Math.max(1,end-Date.now()),signal):undefined,
      requireAi:()=>this.port.requireAi?.(),
    },op,p,Math.max(1,deadline-Date.now()),signal,nonce,value);
  }

  async readText(params: Record<string, any>, timeout: number, signal: AbortSignal) {
    return String((await this.dom('get-text',params,Date.now()+timeout,signal)).text||'');
  }
  async clickText(step: Parameters<ScriptTarget['clickText']>[0], timeout: number, signal: AbortSignal) {
    const deadline = Date.now()+timeout, nonce = this.uuid();
    do {
      const result = await this.call<{clicked:boolean;matches:number}>('click', {step, nonce, expires: deadline}, deadline, signal);
      if (result.clicked) {
        if (step.verifyText) {
          let verificationError = "";
          let initialRead = true;
          do {
            try {
              // A read on the outgoing document can lose its reply during navigation.
              // Reserve time for a fresh read without dispatching the click again.
              const readDeadline = initialRead ? Math.min(deadline,Date.now()+1500) : deadline;
              initialRead = false;
              if ((await this.dom('if-text', {text:step.verifyText,caseSensitive:step.caseSensitive},readDeadline,signal)).condition) return '点击后文字验证通过'; }
            catch (error) { if (signal.aborted) throw error; verificationError = (error as Error).message; }
            await scriptDelay(Math.max(1,Math.min(100,deadline-Date.now())),signal);
          } while (Date.now()<deadline);
          throw new ScriptHaltError('点击后未出现验证文字，结果未确认；不会重复点击'+(verificationError?'（'+verificationError+'）':''));
        }
        return '已点击目标文字，业务结果以页面为准';
      }
      if (!result.matches && this.port.canvasClick) {
        const clicked = await this.port.canvasClick(step, Math.max(1,deadline-Date.now()), signal);
        if (clicked) {
          if (!step.verifyText) return clicked;
          while (Date.now()<deadline) {
            if ((await this.dom('if-text',{text:step.verifyText,caseSensitive:step.caseSensitive},deadline,signal)).condition) return clicked+'；点击后文字验证通过';
            await scriptDelay(Math.max(1,Math.min(100,deadline-Date.now())),signal);
          }
          throw new ScriptHaltError('画布点击后验证未确认；不会重复点击');
        }
      }
      await scriptDelay(Math.max(1,Math.min(150,deadline-Date.now())),signal);
    } while(Date.now()<deadline);
    throw Error('未找到可点击文字，等待超时');
  }
  async submitForm(step: Parameters<ScriptTarget['submitForm']>[0], timeout: number, signal: AbortSignal) {
    const deadline=Date.now()+timeout,nonce=this.uuid();
    try {
      const resolved=resolveFormValues(step,this.values,this.randomInt);
      do {
        const preparedAt=await this.call<number|null>('fill',{step:resolved.step,nonce,expires:deadline},deadline,signal);
        if(preparedAt!==null) {
          await waitForInputHandlers(preparedAt,signal);
          // Once fields have changed, a failure is never retried.
          try { await this.call('commitForm',{nonce},deadline,signal); }
          catch(error) { throw new ScriptHaltError('填写或提交结果需核对；不会重试：'+(error as Error).message); }
          Object.assign(this.values,resolved.outputs);return step.submit===false?'已填写并回查表单，未提交':'已触发表单提交，业务结果以页面为准';
        }
        await scriptDelay(Math.max(1,Math.min(150,deadline-Date.now())),signal);
      }while(Date.now()<deadline);
      throw Error('未找到目标表单，等待超时');
    } catch(error) { if(step.inputs.some(f=>f.control||f.mode)) throw new ScriptHaltError((error as Error).message); throw error; }
  }
  async advanced(step: AdvancedStep, timeout: number, signal: AbortSignal, context: Parameters<NonNullable<ScriptTarget['advanced']>>[3]): Promise<string|boolean> {
    if(isVision(step.type)){
      if(!this.port.vision)throw Error("平台缺少视觉取样能力");
      return this.port.vision(step,timeout,signal);
    }
    const p=step.params,nonce=this.uuid();
      if(step.type==="capture-text" || step.type==="if-variable")return runVariableStep(step,this.values,()=>this.readText(step.params,timeout,signal),signal);
    let deadline=Date.now()+timeout;
    if(['ai-page-operation','script-info','script-notice','pause-script','stop-script','new-window','run-plugin'].includes(step.type)) {
      if (!this.port.extended) throw new ScriptHaltError('平台宿主缺少此能力');
      return this.port.extended(step,timeout,signal,context);
    }
    if(step.type==='go-back'||step.type==='go-forward') {await this.port.history(step.type==='go-back'?-1:1,timeout,signal);return step.type==='go-back'?'后退完成':'前进完成';}
    if(step.type==='fill-random') {
      try {
        const value=generateRandomInput(p,this.randomInt);
        if(p.saveAs)parseRuntimeValues({...this.values,[String(p.saveAs)]:value});
        const result=await this.dom('prepare-input',p,deadline,signal,nonce,value,'fillRandomInput');
        await waitForInputHandlers(result.writtenAt,signal);
        await this.dom('verify-input',{},deadline,signal,nonce,value);
        if(p.saveAs)this.values[String(p.saveAs)]=value;
        return `已填写随机内容（${Array.from(value).length}字），回查通过`;
      }catch(error){throw new ScriptHaltError('随机填写未完成，已阻止后续父子步骤：'+(error as Error).message);}
    }
    if(step.type==='captcha') {
      try {
        // Like Electron's capturePage + review flow, generating the human preview
        // and waiting for approval are separate from the subsequent website action.
        const previewTimeout = 30_000;
        const review = async (image: string, candidate: string, message: string) => {
          const confirmed = await context.review(image,candidate,message);
          deadline = Date.now()+timeout;
          return confirmed;
        };
        if(String(p.recognition||'image-review').startsWith('text-')) {
          const selected=await this.dom('captcha-text',p,deadline,signal,nonce);
          const value=p.recognition==='text-auto'?selected.candidate:await review(await this.port.capture(null,previewTimeout,signal),selected.candidate,'请核对页面可见的文字验证码，确认后只填写，不提交。');
          if(!new RegExp(`^[0-9]{${Number(p.codeLength)}}$`).test(value))throw Error('确认内容与验证码位数不符');
          // commit-input checks the original field and the current visible code before writing.
          await this.dom('commit-input',{},deadline,signal,nonce,value);await scriptDelay(100,signal);
          await this.dom('verify-input',{},deadline,signal,nonce,value);return '已填写文字验证码，回查通过，未提交';
        }
        const selected=await this.dom('captcha',p,deadline,signal,nonce);
        const previewDeadline=Date.now()+previewTimeout;
        const image=await this.port.capture(selected.rect,previewTimeout,signal);
        const detected=p.ocr&&this.port.recognize?await this.port.recognize(image,Math.max(1,previewDeadline-Date.now()),signal):{text:'',message:'请确认图片并输入验证码，确认后才填写，不自动提交。'};
        const value=await review(image,detected.text,detected.message||'本机 OCR 候选可能不准确，请核对后确认。');
        const current=await this.dom('captcha-check',{},deadline,signal,nonce);
        if(await this.port.capture(current.rect,timeout,signal)!==image)throw Error('验证码图片已改变，请重新运行确认');
        await this.dom('fill-captcha',{},deadline,signal,nonce,value);await scriptDelay(100,signal);
        if((await this.dom('captcha-value',{},deadline,signal,nonce)).value!==value)throw Error('网页未保留确认的验证码');
        return '已填写确认的验证码，未自动提交';
      }catch(error){throw new ScriptHaltError('验证码步骤未完成，已阻止后续父子步骤：'+(error as Error).message);}
    }
    const result=await this.dom(step.type,p,deadline,signal);
    if(step.type==='if-text'||step.type==='if-number')return result.condition===true;
    if(step.type==='compare-click') {
      const text=String(result.condition?p.trueText:p.falseText);
      if(text)await this.clickText({...createClickTextStep(step.id),text,recognition:(p.recognition||'auto') as 'auto'|'dom'|'egret'},Math.max(1,deadline-Date.now()),signal);
      return `数值条件${result.condition?'成立':'不成立'}，分支已执行`;
    }
    return result.message||'页面操作完成';
  }
}
