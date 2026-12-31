import type { ScriptTarget } from './script-runner.ts';
import { scriptDelay } from './script-runner.ts';
import { createDefaultScriptConfig, createClickTextStep, createSubmitFormStep, createNavigateUrlStep, parseScriptConfig, scriptPlan } from '../../shared/scripts.ts';
export async function pluginAction(target: ScriptTarget, readText: (params: Record<string, any>, timeout: number, signal: AbortSignal) => Promise<string>, method: string, payload: any, remaining: number, signal: AbortSignal) {
  if (method === 'delay') {
    if (!Number.isInteger(payload) || payload < 0 || payload > 60000) throw Error('插件延时无效');
    return scriptDelay(payload, signal);
  }
  if (method === 'navigate') return target.navigateUrl({...createNavigateUrlStep('plugin-nav'),url:payload},remaining,signal);
  if (method === 'getText') return readText(payload && typeof payload === 'object' ? payload : {},remaining,signal);
  if (!['clickText','submitForm'].includes(method)) throw Error('插件动作无效');
  const config=createDefaultScriptConfig();
  config.steps=[method==='clickText'?{...createClickTextStep('plugin-click'),...payload,id:'plugin-click',type:'click-text'}:{...createSubmitFormStep('plugin-form'),...payload,id:'plugin-form',type:'submit-form'}];
  const checked=scriptPlan(parseScriptConfig(config))[0];
  if(checked.type==='click-text')return target.clickText(checked,remaining,signal);
  if(checked.type==='submit-form')return target.submitForm(checked,remaining,signal);
  throw Error('插件动作无效');
}
