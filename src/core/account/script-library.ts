import {parseScriptConfig} from '../../shared/scripts.ts';
import type {ScriptConfig} from '../../shared/scripts.ts';
import {isAdvanced} from '../../shared/advanced-scripts.ts';
import {isVision,validateVision} from '../../shared/vision.ts';
import {portableBookmark} from './bookmark-format.mjs';

export interface WindowTemplate {
  name:string;
  url:string;
  mobile:boolean;
  zoom:number;
  userAgent:string;
}
export type ScriptVersion={id:string;name:string;time:number;config:ScriptConfig;window?:WindowTemplate};
export type ScriptChange={sequence:number;save:ScriptVersion}|{sequence:number;remove:string};
export type ScriptLibrary={client:string;sequence:number;revision:number;base:ScriptVersion[];outbox:ScriptChange[]};
export type ScriptCommand={owner:string;action:'save'|'save-window';name:string}|{owner:string;action:'load'|'open-window'|'remove';id:string};
export const isVersionId=(value:unknown):value is string=>typeof value==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const scriptBytes=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)).length;
const publicUrl=(url:string)=>portableBookmark({id:'url',url,time:0,title:''});
function checkText(value:string){
  if(/(?:\b(?:authorization|cookie|set-cookie)\s*:|\bbearer\s+\S+|(?:^|[?&;\s{",])(?:_?pwd|password|(?:access[_-]?|refresh[_-]?)?token|api[_-]?key|client[_-]?secret|sessionid|jsessionid)["']?\s*[:=])/i.test(value) ||
     (value.match(/https?:\/\/[^\s<>"']+/gi) ?? []).some(url=>!publicUrl(url)))throw Error('含有登录参数或非公开网址');
}
function checkWindow(value:WindowTemplate,device=false):WindowTemplate{
  if(!value || Object.keys(value).some(key=>!['name','url','mobile','zoom','userAgent'].includes(key)) ||
    typeof value.name!=='string' || value.name.length>500 || typeof value.url!=='string' ||
    typeof value.mobile!=='boolean' || !Number.isFinite(value.zoom) || value.zoom<0.25 || value.zoom>3 ||
    typeof value.userAgent!=='string' || value.userAgent.length>500 || /[\u0000-\u001f\u007f]/u.test(value.userAgent))
    throw Error('窗口模板格式无效');
  if(value.url && (device?!/^https?:\/\//i.test(value.url):!publicUrl(value.url)))throw Error('当前网址含会话参数或不支持共享，请先切换到公开入口或首页');
  if(!device){checkText(value.name);checkText(value.userAgent);}
  return {name:value.name,url:value.url,mobile:value.mobile,zoom:value.zoom,userAgent:value.userAgent};
}
export function captureWindow(state:import('../../shared/types.ts').TabState,device=false):WindowTemplate{
  if(state.private)throw Error('隐私窗口仅保存在本机');
  return checkWindow({name:state.name ?? '',url:state.mode==='web'?state.url:'',
    mobile:state.mobile,zoom:state.zoom,userAgent:state.userAgent ?? ''},device);
}
function checkStrings(value:unknown):void{
  if(typeof value==='string')checkText(value);
  else if(value && typeof value==='object')Object.values(value).forEach(checkStrings);
}
export function checkScriptVersion(raw:ScriptVersion){return validateVersion(raw,false);}
export function checkDeviceScriptVersion(raw:ScriptVersion){return validateVersion(raw,true);}
function validateVersion(raw:ScriptVersion,device:boolean):ScriptVersion{
  if(!raw || !isVersionId(raw.id) || typeof raw.name!=='string' || !raw.name.trim() ||
     raw.name.length>80 || !Number.isSafeInteger(raw.time) || raw.time<0)throw Error('脚本版本名称或标识无效');
  if(!device)checkText(raw.name);
  const config=parseScriptConfig(raw.config);
  if(!device && [config.global.beforeEach,config.global.afterEach].some(hook=>hook?.kind==='file'))
    throw Error('全局前后置脚本引用了本机文件，请使用本地脚本导入导出');
  for(const [i,step] of config.steps.entries()){
    try{
      if(isAdvanced(step) && isVision(step.type))validateVision(step.type,step.params);
      if(device)continue;
      if(step.type==='run-local-script' && step.filePath || isAdvanced(step) &&
        ['thenFile','elseFile','filePath','proxy'].some(key=>step.params[key]))throw Error('引用了本机文件或代理，请使用本地脚本导入导出');
      if(step.type==='submit-form' && step.inputs.some(field=>
        (field.secret || (field.control ?? 'input')==='input') && (field.value || field.values?.length)))
        throw Error('含有固定的输入框内容，请改用变量或保留本机输入');
      const url=step.type==='navigate-url'?step.url:isAdvanced(step) && step.type==='new-window'?step.params.url:'';
      if(url){
        const resolved=new URL(String(url),'https://relative.invalid/').href;
        if(!publicUrl(resolved))throw Error('网址含有不适合跨设备保存的参数');
      }
      checkStrings(step);
    }catch(error){throw Error(`第 ${i+1} 项${(error as Error).message}`);}
  }
  const result={id:raw.id,name:raw.name.trim(),time:raw.time,config,...(raw.window!==undefined?{window:checkWindow(raw.window,device)}:{})};
  if(scriptBytes(result)>1024*1024)throw Error('单个脚本版本超过 1 MiB');
  return result;
}
export function checkLibrarySize(rows:ScriptVersion[]){
  if(rows.length>100 || scriptBytes(rows)>4*1024*1024)throw Error('账号脚本库最多保存 100 个版本，共 4 MiB');
}
export function applyScriptChange(rows:ScriptVersion[],change:ScriptChange){
  if('remove' in change)return rows.filter(row=>row.id!==change.remove);
  const prior=rows.find(row=>row.id===change.save.id);
  if(prior){
    if(JSON.stringify(prior)!==JSON.stringify(change.save))throw Error('脚本版本标识重复');
    return rows;
  }
  return [change.save,...rows];
}
export const visibleScripts=(lib?:ScriptLibrary)=>lib?lib.outbox.reduce(applyScriptChange,lib.base):[];
export function restoreScriptLibrary(raw:ScriptLibrary|undefined):ScriptLibrary|undefined{
  if(!raw)return;
  if(!isVersionId(raw.client) || !Number.isSafeInteger(raw.sequence) || raw.sequence<0 ||
     !Number.isSafeInteger(raw.revision) || raw.revision<0 || !Array.isArray(raw.base) || !Array.isArray(raw.outbox))throw Error('本机账号脚本库格式无效');
  const base=raw.base.map(row=>checkScriptVersion(row));
  const outbox=raw.outbox.map((op,i)=>{
    if(op.sequence!==raw.sequence+i+1)throw Error('本机脚本同步批次不连续');
    if('save' in op)return {sequence:op.sequence,save:checkScriptVersion(op.save)};
    if(!isVersionId(op.remove))throw Error('本机脚本版本标识无效');
    return {sequence:op.sequence,remove:op.remove};
  });
  return {client:raw.client,sequence:raw.sequence,revision:raw.revision,base,outbox};
}
