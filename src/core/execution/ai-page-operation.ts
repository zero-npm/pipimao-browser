import {aiPage} from '../browser/ai-page.ts';
import type {AiPageSnapshot,AiPageAction} from '../browser/ai-page.ts';
import {ScriptHaltError,scriptDelay} from './script-runner.ts';
import type {AdvancedStep} from '../../shared/advanced-scripts.ts';
export interface AiPagePort {
  available():boolean;
  evaluate(code:string,timeout:number,signal:AbortSignal):Promise<any>;
  decide(context:unknown,image:string|undefined,signal:AbortSignal):Promise<string>;
  capture?(timeout:number,signal:AbortSignal):Promise<string>;
  tap?(x:number,y:number,timeout:number,signal:AbortSignal):Promise<void>;
}
export function parseAiPageAction(text:string,snapshot:AiPageSnapshot,vision:boolean):AiPageAction{
  const value=JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,'').replace(/\x60\x60\x60$/,''));
  const action=value?.action;
  if(action==='done'||action==='fail'){if(typeof value.reason!=='string'||value.reason.length>2000)throw Error('AI 完成说明无效');return {action,reason:value.reason};}
  if(action==='wait'){if(!Number.isInteger(value.milliseconds)||value.milliseconds<100||value.milliseconds>3000)throw Error('AI 等待时间无效');return {action,milliseconds:value.milliseconds};}
  if(action==='scroll'){if(!['up','down'].includes(value.direction))throw Error('AI 滚动方向无效');return {action,direction:value.direction};}
  if(action==='click-point'){
    if(!vision||!Number.isFinite(value.x)||!Number.isFinite(value.y)||value.x<=0||value.x>=100||value.y<=0||value.y>=100)throw Error('AI 点击坐标无效或尚未启用截图');
    return {action,x:value.x,y:value.y};
  }
  if(!['click','fill','select'].includes(action)||typeof value.target!=='string'||!snapshot.targets.some(t=>t.id===value.target))throw Error('AI 选择了未知的操作或目标');
  if(action==='click')return {action,target:value.target};
  if(typeof value.value!=='string'||value.value.length>4000)throw Error('AI 填写内容无效');
  return {action,target:value.target,value:value.value};
}
export async function runAiPageOperation(port:AiPagePort,step:AdvancedStep,timeout:number,signal:AbortSignal){
  const controller=new AbortController(),abort=()=>controller.abort(signal.reason);
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  const deadline=Date.now()+timeout,timer=setTimeout(()=>controller.abort(Error('AI 页面操作超时')),timeout);
  const remaining=()=>{if(controller.signal.aborted||!port.available()||Date.now()>=deadline)throw new ScriptHaltError('AI 页面操作已停止、页面关闭或超时');return Math.max(1,deadline-Date.now());};
  const evaluate=(op:string,token?:string,action?:AiPageAction)=>port.evaluate('('+aiPage.toString()+')('+JSON.stringify({op,token,action,expires:deadline})+')',remaining(),controller.signal);
  const history:{action:string;target?:string}[]=[],dispatched=new Set<string>();
  const vision=step.params.screenshot===true,max=Number(step.params.maxActions);
  let mutations=0;
  try{
    for(let index=0;index<=max;index++){
      remaining();
      const page=await evaluate('snapshot') as AiPageSnapshot;
      let image:string|undefined;
      if(vision){if(!port.capture||!port.tap)throw Error('当前执行宿主未提供截图与点击能力');image=await port.capture(remaining(),controller.signal);if(image.length>5*1024*1024)throw Error('截图过大，请缩小网页视口');}
      const text=await port.decide({mode:'page-action',goal:String(step.params.goal),successText:String(step.params.successText||''),page:{...page,signature:undefined,token:undefined},history,remainingActions:max-index},image,controller.signal);
      remaining();
      const action=parseAiPageAction(text,page,vision);
      if(action.action==='fail')throw Error(action.reason);
      if(action.action==='done'){
        const current=await evaluate('snapshot') as AiPageSnapshot;
        if(step.params.successText&&!current.text.includes(String(step.params.successText)))throw Error('AI 已声明完成，但页面未出现指定完成文字');
        return 'AI 判断目标已完成，执行 '+mutations+' 次页面操作'+(step.params.successText?'，完成文字验证通过':'；'+action.reason.slice(0,300));
      }
      if(index===max)throw Error('AI 已达到最多操作步数，目标尚未确认完成');
      if(action.action==='wait'){await scriptDelay(Math.min(action.milliseconds,remaining()),controller.signal);continue;}
      const key=JSON.stringify([page.signature,action]);
      if(dispatched.has(key))throw Error('页面未变化，AI 请求重复派发相同操作，已停止供核对');
      dispatched.add(key);
      // A dispatched action is never retried after an uncertain reply.
      try{
        const result=await evaluate('action',page.token,action);
        if(action.action==='click-point'){remaining();await port.tap!(result.x,result.y,remaining(),controller.signal);}
      }catch(error){throw new ScriptHaltError('AI 页面操作结果需核对；不会重试：'+(error as Error).message);}
      mutations++;history.push({action:action.action,...('target' in action?{target:action.target}:{})});
      await scriptDelay(Math.min(Number(step.params.settleMs),remaining()),controller.signal);
    }
    throw Error('AI 目标未完成');
  }catch(error){
    const message='AI 页面操作停止：'+(error as Error).message;
    if(mutations||error instanceof ScriptHaltError||controller.signal.aborted)throw new ScriptHaltError(message);
    throw Error(message);
  }
  finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
}
