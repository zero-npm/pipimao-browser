import {legacyRecordedStep} from './legacy-recording.ts';
import {runAiPageOperation} from "../../core/execution/ai-page-operation.ts";
import {startWithStorageRecovery} from "../../core/downloads/storage-recovery.ts";
import {prepareLegacyBundle} from '../../shared/legacy-bundle.ts';
import {LegacyPluginSession} from '../../core/execution/legacy-plugin-session.ts';
import {legacyPluginCode} from '../../core/execution/legacy-plugin-runtime.ts';
import {legacyDocument} from '../../core/browser/legacy-document.ts';
import {pluginRequest} from '../../core/execution/plugin-network.ts';
import {AiAssistant} from "../../core/ai-assistant.ts";
import {version as appVersion} from "../../../package.json";
import {DeviceWindows} from "../../core/account/window-seats.ts";
import {partitionSavedWindows, parkedWindowNotice} from '../../shared/window-limit.ts';
import {captureWindow} from '../../core/account/script-library.ts';
import { Buffer } from "buffer";
import {PreferenceAccount,portablePreferences} from '../../core/account/preferences.ts';
import {importBookmarks} from '../../core/account/bookmarks.ts';
import {beginHistoryVisit,finishHistoryVisit} from '../../core/account/history.mjs';
import type {HistoryVisitContext} from '../../core/account/history.mjs';
import type {AccountAction} from '../../core/account/preferences.ts';
import { validateAndroidPlan, webViewNotice } from './capabilities.ts';
import type { AndroidCapabilities } from './capabilities.ts';
import { native, receiveNative } from './native-rpc.ts';
import type { BrowserState, TabState, BrowserBridge, ViewLayout } from '../../shared/types.ts';
import { materializedConfig, type PreparedGroup } from '../../shared/prepared-scripts.ts';
import { sanitizeData } from '../../shared/persistence.ts';
import type { SavedData } from '../../shared/persistence.ts';
import { createDefaultScriptConfig, createNavigateUrlStep, createClickTextStep, createReloadPageStep, createRunLocalScriptStep, parseScriptConfig } from '../../shared/scripts.ts';
import { createAdvancedStep } from '../../shared/advanced-scripts.ts';
import { parseScriptFileText, serializeScriptFile, mapScriptReferences } from '../../shared/script-files.ts';
import { ScriptRecording, recordableUrl } from '../../shared/recording.ts';
import type { ScriptConfig } from '../../shared/scripts.ts';
import { parseRuntimeValues } from '../../shared/runtime-values.ts';
import { normalizeNavigation, normalizeScriptUrl } from '../../shared/navigation.ts';
import { decodePluginResponse } from '../node/plugin-response.ts';
import { PortableScriptRunner, ScriptHaltError, scriptDelay } from '../../core/execution/script-runner.ts';
import { pluginAction } from '../../core/execution/plugin-actions.ts';
import { preparePortableScript } from '../../core/execution/script-planner.ts';
import type { ScriptFiles } from '../../core/execution/script-planner.ts';
import { PortableBrowserTarget } from '../../core/browser/browser-target.ts';
import { hasVisibleTextCode, runVision, viewportCode } from '../../core/browser/vision-runner.ts';
import { FrameQueue } from '../../core/browser/frame-queue.ts';
import { imagePixels } from '../../shared/canvas-pixels.ts';
import { ocrTree } from '../../core/browser/ocr-tree.ts';
import { egretPage } from '../../main/egret-page.ts';
import { locateUiText } from '../../shared/ui-tree.ts';
import type { UiTreeSnapshot } from '../../shared/ui-tree.ts';

const uuid = () => crypto.randomUUID();
const randomInt = (max: number) => {
  if (!Number.isSafeInteger(max) || max <= 0 || max > 0x100000000) throw Error('随机范围无效');
  const value = new Uint32Array(1), boundary = Math.floor(0x100000000/max)*max;
  do { crypto.getRandomValues(value); } while(value[0]>=boundary);
  return value[0]%max;
};
type Window = HistoryVisitContext & { seatBinding?:SavedData["tabs"][number]["seatBinding"]; webReady?: Promise<void>; needsPage?:boolean; state: TabState; config?: ScriptConfig; back: boolean; forward: boolean; };
let data: SavedData, windows: Window[] = [], activeId = '', notice: string|null = null, layout: ViewLayout|undefined, panel={open:false,width:0};
let parkedTabs: SavedData['tabs'] = [];
function restoredWindow(t: SavedData['tabs'][number]): Window {
  const {seatBinding,...definition}=t;
  return {seatBinding,state:{...definition,private:false,loading:false,error:null,mobile:t.mobile??true,zoom:t.zoom??1},config:t.scriptConfig,needsPage:t.mode==='web',back:false,forward:false};
}
let foreground=false,homeActivation=0;
let revision=0, ready=false, defaultUserAgent='PipimaoBrowser/'+appVersion+' Android';
let findState={active:false,matches:0,ordinal:0},findText='';
const closedWindows:Array<{state:TabState;config?:ScriptConfig}>=[];
const downloadSources=new Map<string,any>();
const localDownloadPath=(value:string)=>value.startsWith('/')||value.startsWith('content://');
const authQueue:NonNullable<BrowserState['auth']>[]=[];
let recording:{model:ScriptRecording;token:string;base:ScriptConfig;events:Promise<void>}|undefined;
const plugins=new Map<string,{chain:Promise<unknown>;deadline:number;controller:AbortController;target:PortableBrowserTarget;legacy?:LegacyPluginSession}>();
const legacyTemporary=new Map<string,Map<string,string>>();
let capabilities:AndroidCapabilities={browser:true,profiles:true,isolated:false,plugins:false};
const current=()=>{const value=windows.find(t=>t.state.id===activeId);if(!value)throw Error('当前窗口不存在');return value;};
const config=(t:Window)=>t.config||data.scriptConfig;
const scriptFiles:ScriptFiles={
  load:async(file,parent,timeout,signal)=>{
    const value=await native('files.read',{file,parent,kind:'script'},signal,timeout);
    return{key:value.filePath,filePath:value.filePath,config:parseScriptFileText(value.text),bytes:value.bytes,name:value.name};
  },plugin:(file,parent,signal,timeout)=>native('files.read',{file,parent,kind:'plugin'},signal,timeout).then(value=>({code:value.text,filePath:value.filePath})),
};
const prepare=(config:ScriptConfig,id:string|undefined,signal:AbortSignal)=>preparePortableScript(config,id,signal,scriptFiles);
const runner=new PortableScriptRunner(()=>publish(),prepare,uuid);
const account=new PreferenceAccount({
  managed:false,deviceOnly:true,windowIdentityChanged:()=>{for(const t of windows)runner.stop(t.state.id,'账号已切换，请重新运行脚本');},current:()=>portablePreferences(data.settings),
  books:{data:()=>data,changed:async()=>{revision++;await persisted();publish();}},
  apply:async value=>{Object.assign(data.settings,value);await persisted();publish();},
  request:(action,body,token)=>native('account.request',{action,body,token}),
  load:()=>native('account.load'),save:cache=>native('account.save',{cache}),
});
const seats=new DeviceWindows(id=>windows.some(t=>t.state.id===id));
function state(): BrowserState {
  const t=current(),s=t.state;
  return{homeActivation,mode:s.mode,url:s.url,title:s.title,loading:s.loading,canGoBack:t.back,canGoForward:t.forward,error:s.error,notice,
    recent:account.library(data).history.slice(0,6).map(({url,title})=>({url,title})),version:appVersion,tabs:windows.map(t=>({...t.state})),activeId,bookmarked:account.library(data).bookmarks.some(b=>b.url===s.url),
    settings:data.settings,downloads:data.downloads,libraryRevision:revision,find:findState,auth:authQueue[0]||null,
    script:{config:config(t),run:runner.get(activeId),recording:recording?.model.state||null}};
}
let writeTail:Promise<unknown>=Promise.resolve(),queuedWrite:Promise<unknown>|undefined;
let backgroundSave: ReturnType<typeof setTimeout>|undefined;
function persisted() {
  if(backgroundSave!==undefined){clearTimeout(backgroundSave);backgroundSave=undefined;}
  if(!queuedWrite){
    queuedWrite=writeTail.catch(()=>{}).then(()=>{
      queuedWrite=undefined;
      return writeSnapshot();
    });
    writeTail=queuedWrite;
  }
  return queuedWrite;
}
function flushBackgroundSave(){
  if(backgroundSave===undefined)return;
  persisted().catch(error=>{notice=error.message;publish();});
}
function writeSnapshot() {
  data.activeId=activeId;data.tabs=windows.filter(t=>!t.state.private).map(t=>({...t.state,seatBinding:t.seatBinding,scriptConfig:t.config}));
  data.tabs.push(...parkedTabs);
  return native('storage.write',{data:{...data,downloads:data.downloads.filter(item=>!item.private)}});
}
let statePending=false, stateDirty=false, stateDelivered=false;
async function sendLatestState(){
  stateDirty=true;
  if(statePending)return;
  statePending=true;
  try{
    do{
      stateDirty=false;
      await native('ui.publish',{event:'state',value:state()});
      stateDelivered=true;
    }while(stateDirty && foreground);
  }finally{statePending=false;}
}
let lastTaskMode: 'idle'|'paused'|'running'|undefined;
let startingTasks=0, taskChange:Promise<unknown>=Promise.resolve();
function updateTaskMode(){
  const awake=startingTasks>0 || windows.some(t=>runner.get(t.state.id)?.status==='running') || data.downloads.some(d=>d.status==='progressing');
  const active=awake || windows.some(t=>runner.get(t.state.id)?.status==='paused') || data.downloads.some(d=>d.status==='paused');
  const mode=awake?'running':active?'paused':'idle';
    if(!awake)flushBackgroundSave();
  if(lastTaskMode===mode)return taskChange;
  lastTaskMode=mode;
  taskChange=native('tasks.active',{active,awake}).catch(error=>{if(lastTaskMode===mode)lastTaskMode=undefined;throw error;});
  return taskChange;
}
async function withTaskAwake<T>(start:()=>T){
  startingTasks++;
  try{await updateTaskMode();return await start();}
  finally{startingTasks--;void updateTaskMode().catch(()=>{});}
}
function publish(save=false) {
  if(!ready)return;
  void updateTaskMode().catch(()=>{});
  if(foreground || !stateDelivered)sendLatestState().catch(()=>{});
  if(save)persisted().catch(error=>{notice=error.message;publish();});
}
function unusedHome(){
  const t=current();
  if(t.state.private || t.state.mode!=='home' || t.state.url || t.webReady ||
    t.config || t.state.name || t.state.userAgent || t.state.zoom!==1 ||
    data.proxies[t.state.profile] || ['running','paused'].includes(runner.get(t.state.id)?.status||'') ||
    recording?.model.state.tabId===t.state.id)return false;
  return true;
}
async function openWindow(privateMode=false,profile?:string,activate=true,replace=false){
  const id=uuid(),old=replace && unusedHome()?current():undefined;
  try{return await seats.open(id,()=>{
    if(old)windows=windows.filter(t=>t!==old);
    return newWindow(privateMode,profile,activate,id);
  },old?.state.id);}catch(error){notice=(error as Error).message;publish();throw error;}
}
function newWindow(privateMode=false,profile?:string,activate=true,id=uuid()) {
  const t:Window={state:{id,profile:profile||uuid(),private:privateMode,mode:'home',url:'',title:'首页',loading:false,error:null,mobile:true,zoom:1},back:false,forward:false};
  windows.push(t);if(activate)activeId=id;return t;
}
async function show(){
  const t=current();
  if(layout)await native('web.layout',{id:activeId,layout,panel});
}
async function loadSelectedPage(t:Window){
  if(!t.needsPage || t.state.mode!=='web')return;
  t.needsPage=false;
  try{
    await ensureWeb(t);
    await show();
    await native('web.navigate',{id:t.state.id,url:t.state.url});
  }catch(error){
    t.needsPage=true;t.state.error=(error as Error).message;publish();
    throw error;
  }
}
async function saveConfig(value:unknown) {const t=current(),checked=parseScriptConfig(value);if(t.config)t.config=checked;else data.scriptConfig=checked;await persisted();publish();}
function editable(t:Window){if(['running','paused'].includes(runner.get(t.state.id)?.status||'')||recording?.model.state.tabId===t.state.id)throw Error('请先停止脚本或结束录制，再修改脚本列表');}
function importedReferences(value:ScriptConfig,file:string){return mapScriptReferences(value,path=>{
  if(!path)return path;
  if(/^[A-Za-z]:|\\/.test(path))throw Error('脚本引用包含其他设备的路径，请在本机重新选择文件或导入保留相对路径的脚本文件夹');
  return path.startsWith('/')?path:file.slice(0,file.lastIndexOf('/')+1)+path;
});}
async function flushRecording(finish=true) {
  const value=recording;if(!value||value.model.state.status!=='recording')return;
  try{await native('web.record.control',{id:value.model.state.tabId,token:value.token,command:finish?'finish':'flush'},undefined,1500);}
  catch{value.model.warn('结束前最后一个输入未确认，请检查预览。');}
  await value.events;
  if(finish){value.model.finish();await native('web.execute',{id:value.model.state.tabId,code:`(${egretPage.toString()})({op:'record-stop'})`,world:'page'}).catch(()=>{});}
  publish();
}
async function ensureWeb(t:Window):Promise<void> {
  await seats.require(t.state.id);
  t.webReady ??= native<void>('web.create',{
    id:t.state.id,profile:t.state.profile,private:t.state.private,ua:t.state.userAgent,mobile:t.state.mobile,zoom:t.state.zoom,
  }).catch(error=>{t.webReady=undefined;throw error;});
  return t.webReady;
}
const visionQueue = new FrameQueue(1);
function makeTarget(t:Window,values=Object.create(null)) {
  const execute=async(code:string,world:string,timeout:number,signal:AbortSignal)=>{
    if(world==='isolated'&&!capabilities.isolated && capabilities.legacyDom)world='legacy-dom';
    if(world==='isolated'&&!capabilities.isolated)throw new ScriptHaltError('此网页操作需要 WebView 隔离执行接口，请更新内核');
    const deadline=Date.now()+timeout;
    await ensureWeb(t);
    for(;;){
      const remaining=deadline-Date.now();
      if(remaining<=0)throw Error('等待网页就绪超时');
      try{return await native('web.execute',{id:t.state.id,code,world},signal,remaining);}
      catch(error){
        // Native returns this marker only before evaluating any JavaScript.
        if((error as Error).message!=='WEB_DOCUMENT_NOT_READY')throw error;
        await scriptDelay(Math.min(50,remaining),signal);
      }
    }
  };
  const readOcr=async(timeout:number,signal:AbortSignal)=>{
    if(!data.settings.ocrEnabled)return null;
    const end=Date.now()+timeout,remaining=()=>{if(signal.aborted||Date.now()>=end)throw new ScriptHaltError('OCR 已停止或超时');return Math.max(1,end-Date.now());};
    const metadata=()=>execute('({documentId:String(performance.timeOrigin),width:innerWidth,height:innerHeight,url:location.href})','isolated',remaining(),signal);
    const meta=await metadata(),image=await native<string>('web.capture',{id:t.state.id},signal,remaining());
    if(JSON.stringify(meta)!==JSON.stringify(await metadata()))throw new ScriptHaltError('截图时网页已变化，未继续 OCR');
    const result=await native('ocr.recognize',{image},signal,remaining());
    if(!result.available)throw new ScriptHaltError(result.message||'本机 OCR 不可用');
    if(JSON.stringify(meta)!==JSON.stringify(await metadata()))throw new ScriptHaltError('OCR 期间网页已变化，未使用旧识别结果');
    const frame={meta,image,width:result.width,height:result.height};
    return{tree:ocrTree(result.lines||[],frame,result.engine),frame};
  };
  const ocrClick=async(step:Parameters<PortableBrowserTarget['clickText']>[0],timeout:number,signal:AbortSignal)=>{
    const end=Date.now()+timeout,remaining=()=>Math.max(1,end-Date.now());
    const first=await readOcr(remaining(),signal);if(!first)return null;
    const selected=locateUiText(first.tree,step,randomInt);if(!selected.node)return null;
    if(!step.verifyText?.trim())throw new ScriptHaltError('OCR 点击必须填写点击后验证文字；未派发点击');
    const second=await readOcr(remaining(),signal);
    if(!second||second.frame.image!==first.frame.image||JSON.stringify(second.frame.meta)!==JSON.stringify(first.frame.meta))throw new ScriptHaltError('OCR 复核时画面已变化；未派发点击');
    const checked=locateUiText(second.tree,{...step,index:selected.selectedIndex!},()=>0);
    if(!checked.node||checked.node.text!==selected.node.text||Math.abs(checked.node.point.x-selected.node.point.x)>1||Math.abs(checked.node.point.y-selected.node.point.y)>1)throw new ScriptHaltError('OCR 点击目标已变化；未派发点击');
    if(signal.aborted||Date.now()>=end)throw new ScriptHaltError('OCR 点击已停止或超时；未派发点击');
    await native('web.tap',{id:t.state.id,...checked.node.point},signal,remaining());
    return '已派发 OCR 文字点击，等待结果验证';
  };
  const browser=new PortableBrowserTarget({id:t.state.id,available:()=>windows.includes(t)&&seats.allowed(t.state.id),url:()=>t.state.url,
    vision:(step,timeout,signal)=>{
      const end=Date.now()+timeout,remaining=()=>Math.max(1,end-Date.now());
      let image = "";
      return runVision(step,values,{
        viewport:()=>execute(viewportCode,'isolated',remaining(),signal),
        hasText:text=>execute(hasVisibleTextCode(text),'isolated',remaining(),signal),
        pixels:selection=>visionQueue.run(end,signal,async()=>{
          const result=await native('web.capture',{id:t.state.id,selection},signal,remaining());
          image=result.image;
          const {width,height,data}=await imagePixels(image);
          return {width,height,data,crop:result.crop};
        }),
        tap:(x,y)=>native('web.tap',{id:t.state.id,x,y},signal,remaining()),
        ocr:async()=>{
          if(!data.settings.ocrEnabled)throw Error('请先开启本机 OCR');
          const result=await native('ocr.recognize',{image},signal,remaining());
          if(!result.available)throw Error(result.message||'本机 OCR 不可用');
          return result.text;
        },
      },end,signal);
    },
    evaluate:execute,navigate:async(url,timeout,signal)=>{await ensureWeb(t);t.needsPage=false;await native('web.navigate',{id:t.state.id,url},signal,timeout);},
    reload:async(timeout,signal)=>{await ensureWeb(t);await native('web.reload',{id:t.state.id},signal,timeout);},
    history:async(offset,timeout,signal)=>{await ensureWeb(t);await native('web.history',{id:t.state.id,offset},signal,timeout);},
    capture:(rect,timeout,signal)=>native('web.capture',{id:t.state.id,rect},signal,timeout),
    canvasClick:async(step,timeout,signal)=>{
      if(step.recognition==='dom')return null;
      const tree=await execute(`(${egretPage.toString()})({})`,'page',timeout,signal) as UiTreeSnapshot;
      const found=locateUiText(tree,step,randomInt);
      if(!found.node)return ocrClick(step,timeout,signal);
      const nonce=uuid(),armed=await execute(`(${egretPage.toString()})(${JSON.stringify({op:'arm',nonce,expected:{...found.node,documentId:tree.documentId}})})`,'page',timeout,signal);
      if(!armed?.valid)throw new ScriptHaltError(armed?.reason||'画布点击目标已变化');
      try{await native('web.tap',{id:t.state.id,...armed.point},signal,timeout);
        const ack=await execute(`(${egretPage.toString()})(${JSON.stringify({op:'ack',nonce})})`,'page',timeout,signal);
        if(!ack?.acknowledged)throw Error('未确认 Egret 目标接收到点击；不会自动重试');
      }catch(error){throw new ScriptHaltError((error as Error).message);}
      return '已点击 Egret 可见文字，业务结果以页面为准';
    },
    readEgret:async(timeout,signal)=>await execute(`(${egretPage.toString()})({})`,'page',timeout,signal) as UiTreeSnapshot,
    readOcr,
    recognize:async(image,timeout,signal)=>{const result=await native('ocr.recognize',{image},signal,timeout);return{text:result.available?result.text:'',message:result.message||'本机 OCR 候选可能不准确，请核对后确认。'};},
    requireAi:()=>{if(data.settings.aiEnabled)throw new ScriptHaltError('已到达 AI 识别兜底，但当前只提供接口配置，尚未接入模型服务；请关闭 AI 或配置可识别的 DOM/Egret/OCR 目标');},
    extended:async(step,timeout,signal,context)=>{
      if(step.type==='ai-page-operation')return runAiPageOperation({
        available:()=>windows.includes(t)&&seats.allowed(t.state.id),
        evaluate:(code,remaining,signal)=>execute(code,'isolated',remaining,signal),
        decide:(context,image,signal)=>aiAssistant.pageDecision(context,image,signal),
        capture:(remaining,signal)=>native('web.capture',{id:t.state.id},signal,remaining),
        tap:(x,y,remaining,signal)=>native('web.tap',{id:t.state.id,x,y},signal,remaining)
      },step,timeout,signal);

      const p=step.params;
      if(['script-info','script-notice','pause-script','stop-script'].includes(step.type)) {
        if(step.type!=='script-info'){notice=String(p.text||'脚本通知');publish();await native('notice',{text:notice});}
        return step.type==='script-info'?`脚本说明：${String(p.text||'（空）')}`:'通知已记录';
      }
      if(step.type==='new-window') {
        const old=activeId,child=await openWindow(t.state.private,undefined,!p.background);child.state.name=String(p.name||'');child.state.userAgent=String(p.ua||'');
        try{
          if(p.proxy)await native('proxy.set',{profile:child.state.profile,private:child.state.private,server:String(p.proxy),bypass:'',username:''},signal,timeout);
          const target=makeTarget(child),url=normalizeScriptUrl(String(p.url),t.state.url,data.settings.search);
          await target.navigateUrl({...createNavigateUrlStep('new-window-nav'),url},timeout,signal);
          if(context.node.child){child.config=materializedConfig(context.node.child);if(p.runNow){await seats.requireStart(child.state.id);runner.start(child.config,target,undefined,context.node.child);}}
          await show();publish(true);return '已新建独立账号标签';
        }catch(error){windows=windows.filter(w=>w!==child);if(activeId===child.state.id)activeId=old;await native('web.close',{id:child.state.id});throw error;}
      }
      if(step.type==='run-plugin') {
        if(!context.node.plugin)throw Error('插件未校验');
        const job=uuid(),controller=new AbortController(),abort=()=>controller.abort();signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
        const deadline=Date.now()+timeout,remaining=()=>{if(controller.signal.aborted||Date.now()>=deadline)throw new ScriptHaltError('插件已停止或超时');return Math.max(1,deadline-Date.now());};
        const documentCall=(value:unknown)=>{if(t.state.mode!=='web'||t.state.error)throw Error('请先在当前标签打开一个网页');return execute('('+legacyDocument.toString()+')('+JSON.stringify(value)+')','isolated',remaining(),controller.signal);};
        if(!legacyTemporary.has(t.state.id))legacyTemporary.set(t.state.id,new Map());
        const legacy=p.compatibility==='zd'?new LegacyPluginSession({
          snapshot:()=>documentCall({op:'snapshot'}),applyDocument:documentCall,
          metadata:()=>({current:t.state.id,showing:activeId,windows:windows.map((w,index)=>({id:w.state.id,index,name:w.state.name||w.state.title,ua:w.state.userAgent||defaultUserAgent}))}),
          run:async(config,files)=>{if(!context.run)throw Error('缺少插件脚本执行能力');await context.run(config,files,controller.signal);},
          request:input=>pluginRequest(input,async(request,requestSignal)=>{
            const cookieContext={profile:t.state.profile,id:t.state.id,private:t.state.private,url:request.url};
            const cookie=await native<string>('cookies.header',{...cookieContext,context:{site:t.state.url||request.url,method:request.method}});
            const headers={...request.headers};for(const key of Object.keys(headers))if(/^cookie$/i.test(key))delete headers[key];if(cookie)headers.Cookie=cookie;
            const response=await native('http',{...request,headers,body:undefined,bodyBase64:request.body===undefined?undefined:Buffer.from(request.body).toString('base64'),profile:t.state.profile,id:t.state.id,maxResponseBytes:1024*1024},requestSignal,remaining());
            if(response.headers['set-cookie'])await native('cookies.accept',{...cookieContext,values:response.headers['set-cookie']});
            return {...response,body:new Uint8Array(Buffer.from(response.bodyBase64,'base64'))};
          },decodePluginResponse,controller.signal),
          window:async input=>{
            remaining();const w=windows.find(w=>w.state.id===input.id);if(!w)throw Error('窗口已关闭');
            if(w!==t&&['running','paused'].includes(runner.get(w.state.id)?.status||''))throw Error('请先停止其他窗口脚本再修改');
            if(input.action==='close'){await methods.tab('close',w.state.id);return;}
            if(input.action==='proxy'){
              const v=input.value;if(typeof v?.host!=='string'||!Number.isInteger(v.port)||v.port<1||v.port>65535||typeof v.user!=='string'||typeof v.password!=='string')throw Error('代理配置无效');
              await native('proxy.set',{profile:w.state.profile,private:w.state.private,server:'http://'+v.host+':'+v.port,bypass:'',username:v.user,password:v.password},controller.signal,remaining());return;
            }
            if(typeof input.value!=='string'||input.value.length>500||/[\r\n]/.test(input.value))throw Error('窗口名称或UA无效');
            if(input.action==='name')w.state.name=input.value;else{await ensureWeb(w);await native('web.ua',{id:w.state.id,ua:input.value},controller.signal,remaining());w.state.userAgent=input.value;}
            publish(true);
          },status:value=>{notice=value;publish();}
        },legacyTemporary.get(t.state.id)!,{network:!!p.allowNetwork,windows:!!p.allowWindows}):undefined;
        const entry={chain:Promise.resolve<unknown>(undefined),deadline,controller,target:browser,legacy};plugins.set(job,entry);
        try{const code=legacy?legacyPluginCode(context.node.plugin.code,String(p.argument||'[]'),await legacy.state()):context.node.plugin.code;
          await native('plugin.run',{job,code,argument:String(p.argument||'')},controller.signal,remaining());await entry.chain;if(legacy?.fatal)throw new ScriptHaltError(legacy.fatal);return '插件执行完成';}
        catch(error){const message=signal.aborted?'脚本已停止':(error as Error).message||'插件执行失败或超时；未自动重试';if(legacy?.mutated)throw new ScriptHaltError(message+'；兼容插件已派发操作，请检查页面后再运行');throw Error(message);}
        finally{controller.abort();plugins.delete(job);signal.removeEventListener('abort',abort);await native('plugin.close',{job});}
      }
      throw new ScriptHaltError('缺少平台能力：'+step.type);
    },
  },randomInt,uuid,values);
  return Object.assign(browser, {
    validatePlan: async (plan: PreparedGroup) => {
      validateAndroidPlan(plan, capabilities);
      await native('profile.ready',{id:t.state.id,profile:t.state.profile},undefined,65000);
      await ensureWeb(t);
    },
  });
}
async function navigate(input:string) {
  const t=current();runner.stop(t.state.id,'已操作网页导航，脚本已停止');
  try{await seats.require(t.state.id);const url=normalizeNavigation(input,data.settings.search);if(typeof url!=='string')throw Error('地址无效');
    if(recording?.model.state.tabId===t.state.id){await flushRecording(false);const safe=recordableUrl(url);if(safe)recording.model.add({...createNavigateUrlStep(uuid()),url:safe});else recording.model.warn('该网址含登录参数，未录入网址动作，请手动配置。');}
    t.state.loading=true;publish();const target=makeTarget(t);await target.navigateUrl({...createNavigateUrlStep('address'),url},30000,new AbortController().signal);return{ok:true};
  }catch(error){notice=(error as Error).message;return{ok:false,message:notice};}finally{t.state.loading=false;publish(true);}
}
const aiAssistant=new AiAssistant({
  load:()=>native('ai.load'),
  save:async value=>{await native('ai.save',value);},
  send:(endpoint,body,signal)=>native('ai.request',{endpoint,body},signal,95000)
});
const methods:Record<string,(...args:any[])=>any>={
  aiConfiguration:()=>aiAssistant.configuration(),
  aiConfigure:value=>aiAssistant.configure(value),
  aiAnalyze:value=>aiAssistant.analyze(value),
  aiCancel:async id=>aiAssistant.cancel(id),
  aiApply:async value=>{
    const t=current();editable(t);
    if(t.state.id!==value.tabId||JSON.stringify(config(t))!==JSON.stringify(parseScriptConfig(value.base)))throw Error('窗口或脚本已变化，请重新分析');
    await saveConfig(value.config);
  },

  account:(action:AccountAction,input?:{username:string;password:string})=>account.run(action,input).finally(()=>seats.refresh().catch(()=>{})),
  accountScript:(command:import('../../core/account/script-library.ts').ScriptCommand)=>{
    const t=current();
    if(t.state.private && command.action==='save')throw Error('隐私窗口脚本只保存在本机');
    const before=JSON.stringify(config(t));
    const template=command.action==='save-window'?captureWindow(t.state,true):undefined;
    return account.script(command,(command.action==='save'||template)?parseScriptConfig(config(t)):undefined,async (value,definition)=>{
      if(definition){
        const full=windows.length>=seats.limit;
        if(full && current()!==t)throw Error("当前窗口已变化");
        const child=await openWindow(false,undefined,full,full);
        Object.assign(child.state,definition,{mode:definition.url?'web':'home',title:definition.name||'新标签'});
        child.config=value;child.needsPage=!!definition.url;
        try{await persisted();}catch(error){windows=windows.filter(w=>w!==child);if(full){windows.push(t);activeId=t.state.id;}publish();throw error;}
        if(full){await loadSelectedPage(child);await show();}
        publish();return;
      }
      if(current()!==t || JSON.stringify(config(t))!==before)throw Error('窗口或脚本已变化，请重新载入');
      editable(t);
      const previous=t.config;t.config=value;
      try{await persisted();}catch(error){if(t.config===value)t.config=previous;publish();throw error;}
      publish();
    },template);
  },
  promotions:()=>account.promotions(),
  getState:()=>state(),navigate,
  action:async(action:string)=>{
    const t=current();
    if(recording?.model.state.tabId===t.state.id&&['back','forward','reload'].includes(action)){
      await flushRecording(false);recording.model.add(action==='reload'?createReloadPageStep(uuid()):createAdvancedStep(action==='back'?'go-back':'go-forward',uuid()));
    }
    if(recording?.model.state.tabId===t.state.id&&action==='home'){recording.model.warn('返回浏览器首页未转换为网页脚本；录制已结束。');await flushRecording();}
    if(action==='dismiss-notice'){notice=null;publish();return;}
    if(action==='new-tab'||action==='private-tab'){await openWindow(action==='private-tab',undefined,true,action==='private-tab'&&windows.length>=seats.limit);await show();publish(true);return;}
    if(action==='close-tab')return methods.tab('close',activeId);
    if(action==='reopen-tab'){const saved=closedWindows[0];if(!saved){notice='没有可恢复的标签';publish();return;}const reopened=await openWindow(saved.state.private,saved.state.profile,true,windows.length>=seats.limit);closedWindows.shift();Object.assign(reopened.state,{name:saved.state.name,userAgent:saved.state.userAgent,mobile:saved.state.mobile,zoom:saved.state.zoom});reopened.config=saved.config;if(saved.state.mode==='web'&&saved.state.url)await navigate(saved.state.url);else {await show();publish(true);}return;}
    if(action==='bookmark'){const list=account.library(data).bookmarks,i=list.findIndex(b=>b.url===t.state.url);if(i<0&&t.state.mode==='web')list.unshift({id:uuid(),url:t.state.url,title:t.state.title,time:Date.now()});else if(i>=0)list.splice(i,1);revision++;publish(true);account.tick();return;}
    if(action==='home'){runner.stop(t.state.id,'已返回首页');t.state.mode='home';await show();publish(true);return;}
    if(['back','forward','reload','stop'].includes(action)) {runner.stop(t.state.id,'已操作网页导航，脚本已停止');await native('web.action',{id:t.state.id,action});return;}
    if(action==='mobile'){t.state.mobile=!t.state.mobile;await native('web.mobile',{id:t.state.id,mobile:t.state.mobile});publish(true);return;}
    if(action.startsWith('zoom-')){t.state.zoom=action==='zoom-reset'?1:Math.max(.25,Math.min(3,t.state.zoom+(action==='zoom-in'?.1:-.1)));await native('web.zoom',{id:t.state.id,zoom:t.state.zoom});publish(true);return;}
    if(action==='find-close')return methods.find('',true,false);
    if(action==='print'){if(t.state.mode!=='web')throw Error('请先打开网页再打印');await ensureWeb(t);return native('web.print',{id:t.state.id});}
    return native('activity.action',{action});
  },
  tab:async(action:string,id:string)=>{const t=windows.find(t=>t.state.id===id);if(!t)throw Error('窗口不存在');
    if(action==='activate'){activeId=id;findText='';findState={active:false,matches:0,ordinal:0};await loadSelectedPage(t);}
    if(action==='close'){legacyTemporary.delete(id);closedWindows.unshift({state:structuredClone(t.state),config:t.config?structuredClone(t.config):undefined});closedWindows.splice(20);runner.stop(id,'窗口已关闭');windows=windows.filter(w=>w!==t);const next=parkedTabs.length && windows.length<seats.limit?restoredWindow(parkedTabs.shift()!):undefined;
      if(next)windows.push(next);
      if(activeId===id)activeId=windows[0]?.state.id||newWindow().state.id;
      await native('web.close',{id});seats.heartbeat();if(next && activeId===next.state.id)await loadSelectedPage(next).catch(error=>{notice=error.message;});}
    if(action==='duplicate'){const child=await openWindow(t.state.private,t.state.profile);child.config=t.config?structuredClone(t.config):undefined;await navigate(t.state.url);}
    await show();publish(true);
  },
  library:async(kind:'bookmarks'|'history',operation:string,input:any={})=>{
    input??={};
    const shelf=account.library(data);
    let list=shelf[kind];
    if(operation==='remove')list=list.filter(r=>r.id!==input.id);
    if(operation==='clear'){
      const ids=new Set(list.map(row=>row.id));
      const confirmed=await native('library.confirmClear',{kind,account:shelf!==data});
      list=confirmed?shelf[kind].filter(row=>!ids.has(row.id)):shelf[kind];
    }
    if(operation==='edit' && kind==='bookmarks'){const record=list.find(r=>r.id===input.id);if(!record)throw Error('记录不存在');record.title=String(input.title||'').slice(0,2048);record.url=normalizeScriptUrl(input.url,'',data.settings.search);}
    if(operation==='import'||operation==='export'){
      const value=await native('library.'+operation,{kind,records:list});
      list=shelf[kind];
      if(operation==='import'&&value)list=importBookmarks(list,sanitizeData({[kind]:value},'',localDownloadPath)[kind],uuid);
    }
    if(operation!=='list' && operation!=='export'){
      shelf[kind]=list;account.tick();
      revision++;publish(true);
    }
    const query=typeof input.query==='string'?input.query.toLowerCase():'';
    return list.filter(r=>!query||`${r.title} ${r.url}`.toLowerCase().includes(query)).slice(0,500);
  },
  download:async(id,action)=>{
    const record=data.downloads.find(item=>item.id===id);if(!record)return;
    const source=downloadSources.get(id);
    if(action==='open'||action==='show'){if(action==='open'&&record.status!=='completed')throw Error('请先完成文件下载');return native('download.view',{...record,action,mime:source?.mime||'application/octet-stream'});}
    if(action==='remove'){if(['progressing','paused'].includes(record.status))throw Error('请先取消下载');data.downloads=data.downloads.filter(item=>item!==record);downloadSources.delete(id);publish(true);return;}
    if(!source)throw Error('原下载会话已结束，请回到原网页重新发起下载');
    if(source.private&&!windows.some(t=>t.state.profile===source.profile))throw Error('无痕下载的账号窗口已关闭，请重新打开原网站下载');
    let destination='';
    if(action==='retry'){
      if(!await native('download.confirm',{id,url:record.url,name:record.name},undefined,300000)){await native('download',{id,profile:source.profile,source,action:'cancel'});return;}
      if(data.settings.askDownload){destination=await native('files.download',{name:record.name,mime:source.mime});if(!destination)return;}
    }
    try{await startWithStorageRecovery({action,destination,directory:data.settings.downloadPath},{
      start:async localFallback=>{await native('download',{id,profile:source.profile,source,action,destination,directory:data.settings.downloadPath,localFallback});},
      confirmLocal:()=>native<boolean>('download.localConfirm',{name:record.name},undefined,300000),
      cancel:async()=>{await native('download',{id,profile:source.profile,source,action:'cancel'});}
    });}
    catch(error){record.status='interrupted';await native('download.release',{id});publish(true);throw error;}
  },settings:async(value)=>{data.settings=sanitizeData({settings:{...data.settings,...value}},data.settings.downloadPath,localDownloadPath).settings;publish(true);account.tick();},
  chooseDownloadPath:async()=>{const path=await native('files.downloadPath');if(path){data.settings.downloadPath=path;publish(true);}},
  clearData:async(kind)=>{if(kind==='permissions')data.permissions={};await native('web.clear',{kind});publish(true);},
  proxy:(value)=>native(value?'proxy.set':'proxy.get',{profile:current().state.profile,private:current().state.private,...value}),find:async(text,forward,next)=>{const t=current();if(!next){findText=String(text||'');findState={active:!!findText,matches:0,ordinal:0};publish();}if(t.state.mode==='web'){await ensureWeb(t);await native('web.find',{id:t.state.id,text,forward,next});}},auth:async(id,value)=>{await native('web.auth',{id,value});const index=authQueue.findIndex(a=>a.id===id);if(index>=0)authQueue.splice(index,1);publish();},
  setLayout:async(value)=>{layout=value;await show();},scriptPanel:async(open,width)=>{panel={open,width};await show();},
  capturePreview:()=>native('web.capture',{id:activeId}),captureTabPreview:(id)=>native('web.capture',{id}),
  chooseScriptFile:async()=>{const file=await native('files.choose',{kind:'script'});if(!file)return null;const wrapper=createDefaultScriptConfig();wrapper.steps=[{...createRunLocalScriptStep('inspect'),filePath:file.filePath}];const group=await prepare(wrapper,undefined,new AbortController().signal),child=group.nodes[0].child!;return{filePath:file.filePath,name:file.name,stepCount:child.nodes.length,cycles:child.config.global.cycles};},
  choosePluginFile:()=>native('files.choose',{kind:'plugin'}),importScript:async()=>{const t=current();editable(t);const before=JSON.stringify(config(t)),file=await native('files.choose',{kind:'script'});if(!file)return null;const loaded=importedReferences(parseScriptFileText(file.text),file.filePath);editable(t);if(current()!==t||!windows.includes(t)||before!==JSON.stringify(config(t)))throw Error('窗口或脚本已变化，未覆盖当前配置，请重新读取');t.config=loaded;publish(true);return{config:loaded,filePath:file.filePath,name:file.name};},exportScript:config=>native('files.export',{text:serializeScriptFile(config,'皮皮猫脚本集'),name:'皮皮猫脚本集.json'}),
  importLegacy:async(input:import('../../shared/legacy-bundle.ts').LegacyImportInput)=>{
    const t=current();editable(t);const before=JSON.stringify(config(t));
    const check=()=>{editable(t);if(t!==current()||!windows.includes(t)||t.state.id!==input.tabId||before!==JSON.stringify(config(t))||JSON.stringify(parseScriptConfig(input.base))!==before)throw Error('窗口或脚本已变化，请重新打开转换窗口');};
    check();const bundle=prepareLegacyBundle(input);if(!bundle.config)throw Error(bundle.issues.filter(i=>i.level==='error').map(i=>i.path+'：'+i.message).join('\n'));
    const installed=await native('files.installConverted',{entry:bundle.entry,files:bundle.files});
    try{check();t.config=parseScriptConfig(installed.config);publish(true);return {config:t.config,filePath:installed.filePath,name:input.entry};}
    catch(error){await native('files.removeConverted',{root:installed.root});throw error;}
  },
  clearScript:async()=>{const t=current();editable(t);const value={...config(t),steps:[]};t.config=value;publish(true);return value;},saveScript:saveConfig,
  startScript:async(config,id,values)=>{const t=current();await seats.requireStart(t.state.id);if(recording?.model.state.tabId===t.state.id&&recording.model.state.status==='recording')throw Error('录制中不能运行脚本');if(['running','paused'].includes(runner.get(t.state.id)?.status||''))throw Error('当前标签已有脚本正在运行');return withTaskAwake(()=>runner.start(parseScriptConfig(config),makeTarget(t,parseRuntimeValues(values)),id));},
  stopScript:id=>runner.stop(id,'已停止'),pauseScript:(tab,id)=>runner.pause(tab,id),resumeScript:async(tab,id,value)=>{await seats.requireStart(tab);return withTaskAwake(()=>runner.resume(tab,id,value));},
  inspectUiTree:async()=>{await ensureWeb(current());return native('web.execute',{id:activeId,code:`(${egretPage.toString()})({})`,world:'page'});},
  recording:async(action:string,options:any={})=>{
    const t=current();
    if(action==='start'){
      if(recording)throw Error('请先保存或丢弃现有录制');if(!capabilities.isolated&&!capabilities.legacyDom)throw Error('当前 WebView 不支持页面录制');
      if(t.state.mode!=='web'||t.state.loading||t.state.error)throw Error('请先打开并等待网页加载完成');
      if(['running','paused'].includes(runner.get(t.state.id)?.status||''))throw Error('脚本执行中不能录制');
      recording={model:new ScriptRecording(uuid(),t.state.id,uuid,t.state.url),token:uuid(),base:structuredClone(config(t)),events:Promise.resolve()};
      await native('web.execute',{id:t.state.id,code:`(${egretPage.toString()})(${JSON.stringify({op:'record-start',session:recording.model.state.id})})`,world:'page'}).catch(()=>{recording?.model.warn('Egret画布录制初始化失败，普通DOM录制仍可使用。');});
      try {
        await native('web.record.control',{id:t.state.id,token:recording.token,command:'start'});
      } catch (error) {
        await native('web.execute',{id:t.state.id,code:`(${egretPage.toString()})({op:'record-stop'})`,world:'page'}).catch(()=>{});
        recording=undefined;
        publish();
        throw error;
      }
      publish();return;
    }
    if(!recording||options.id!==recording.model.state.id)throw Error('录制已失效，请重新打开面板');
    if(action==='finish')return flushRecording();
    if(action==='discard'){
      if(recording.model.state.status==='recording')await flushRecording();
      recording=undefined;
      publish();
      return;
    }
    if(action!=='apply')throw Error('录制操作无效');if(t.state.id!==recording.model.state.tabId)throw Error('请切回录制所属标签再保存');
    if(JSON.stringify(config(t))!==JSON.stringify(recording.base))throw Error('原脚本已修改，请先导出预览或丢弃本次录制后重录，避免覆盖变更');
    t.config=recording.model.apply(config(t),options.mode,options.position);recording=undefined;publish(true);
  },
};
(globalThis as any).pipimaoAndroidNativeReceive=receiveNative;
(globalThis as any).pipimaoAndroidPluginCall=async(message:any)=>{
  const entry=plugins.get(message.job);if(!entry)return;
  const run=entry.chain.then<unknown>(()=>{
    if(entry.controller.signal.aborted||Date.now()>=entry.deadline)throw Error('插件已停止或超时');
    if(message.method==='legacy'){if(!entry.legacy)throw Error('未开启参考插件兼容模式');return entry.legacy.reply(message.payload);}
    return pluginAction(entry.target,(p,timeout,signal)=>entry.target.readText(p,timeout,signal),message.method,message.payload,Math.max(1,entry.deadline-Date.now()),entry.controller.signal);
  });
  entry.chain=run;
  try{await native('plugin.reply',{job:message.job,sequence:message.sequence,value:await run});}
  catch(error){await native('plugin.reply',{job:message.job,sequence:message.sequence,error:(error as Error).message});}
};
(globalThis as any).pipimaoAndroidRecordingEvent=(message:any)=>{
  const value=recording;
  if(!value||message.id!==value.model.state.tabId||message.args?.[0]!==value.token||value.model.state.status!=='recording')return;
  value.events=value.events.then(async()=>{
    try{
      const payload=message.args[1];
      if(message.channel==='recorder:canvas'){
        const candidate=await native('web.execute',{id:message.id,world:'page',code:`(${egretPage.toString()})(${JSON.stringify({op:'record-consume',session:value.model.state.id,x:payload.x,y:payload.y})})`});
        if(!candidate?.text||!candidate.index)throw Error('没有唯一可见文字目标');
        value.model.add({...createClickTextStep(uuid()),text:candidate.text,index:candidate.index,caseSensitive:true,recognition:'auto'});
      }else if(payload?.warning)value.model.warn(String(payload.warning));
      else if(payload?.step&&['click-text','submit-form'].includes(payload.step.type))value.model.add(capabilities.legacyDom?legacyRecordedStep(payload.step):payload.step,typeof payload.key==='string'?payload.key.slice(0,100):'');
      else throw Error('不支持的页面动作');
    }catch{value.model.warn('有动作超出可录制范围，未录入；请检查并手动补充。');}
    publish();
  });
};
(globalThis as any).pipimaoAndroidInvoke=async(message:any)=>{
  try{if(!ready)await initialized;const fn=methods[message.method];if(!fn)throw Error('未知应用命令');await native('ui.reply',{id:message.id,value:await fn(...(message.args||[]))});}
  catch(error){await native('ui.reply',{id:message.id,error:(error as Error).message});}
};
(globalThis as any).pipimaoAndroidForeground=(message:{visible:boolean})=>{
  if(message.visible && !foreground)homeActivation++;
  foreground=message.visible;
  if(ready && foreground){flushBackgroundSave();publish();}
  if(ready && foreground)void show().catch(error=>{notice=error.message;publish();});
};
(globalThis as any).pipimaoAndroidFind=(message:any)=>{if(message.id===activeId&&findText&&message.query===findText){findState={active:true,matches:message.matches,ordinal:message.matches?message.index+1:0};publish();}};
(globalThis as any).pipimaoAndroidNotice=(message:any)=>{notice=String(message.text||'操作未完成');publish();};
(globalThis as any).pipimaoAndroidDownload=(message:any)=>{
  const source=message.source,record=message.record;if(!source?.id||source.id!==record?.id)return;
  downloadSources.set(source.id,source);const current=data.downloads.find(item=>item.id===record.id),previous=current?.status;
  if(current)Object.assign(current,record);else data.downloads.unshift(record);
  data.downloads=data.downloads.slice(0,500);publish(previous!==record.status);
  if(!['progressing','paused'].includes(record.status))native('download.release',{id:record.id}).catch(()=>{});
  if(message.offered)methods.download(record.id,'retry').catch((error:Error)=>{notice=error.message;publish();});
};
(globalThis as any).pipimaoAndroidStopAll=()=>{for(const t of windows)runner.stop(t.state.id,'已从通知停止全部脚本');for(const item of data.downloads)if(['progressing','paused'].includes(item.status))methods.download(item.id,'cancel').catch(()=>{});};
(globalThis as any).pipimaoAndroidAuth=(message:any)=>{if(authQueue.length<10){authQueue.push({id:message.id,host:message.host,realm:message.realm,proxy:!!message.proxy});publish();}};
(globalThis as any).pipimaoAndroidWebsite=(message:any)=>{
  const t=windows.find(w=>w.state.id===message.id);if(!t)return;
  Object.assign(t.state,message.state);if(message.state?.error){t.webReady=undefined;runner.stop(t.state.id,'网页进程已退出，脚本已停止');}t.back=!!message.back;t.forward=!!message.forward;
  const shelf=account.library(data);
  if(message.started)beginHistoryVisit(t,shelf);
  const recorded=!message.started && finishHistoryVisit(t,shelf,t.state,!!message.loaded,uuid);
  if(recorded)revision++;
  if(!foreground && (message.loaded || recorded)){
    backgroundSave ??= setTimeout(flushBackgroundSave,1000);
    publish();
  }else publish(!!message.loaded || recorded);
};
const initialized=(async()=>{
  const initial=await native('initialize');foreground=initial.foreground===true;capabilities=initial.capabilities;defaultUserAgent=initial.userAgent||defaultUserAgent;
  notice=webViewNotice(capabilities);
  data=sanitizeData(initial.data,initial.downloadPath,localDownloadPath);const migratedDownloadPath=data.settings.downloadPath===initial.legacyDownloadPath;if(migratedDownloadPath)data.settings.downloadPath=initial.downloadPath;for(const item of data.downloads)if(["progressing","paused"].includes(item.status))item.status="interrupted";
  await account.run('status');
  if(account.windowOwner())await seats.refresh().catch(()=>{});
  if(data.settings.restoreTabs){
    const restored=partitionSavedWindows(data.tabs,data.activeId,Math.max(1,seats.limit));
    windows=restored.open.map(restoredWindow);parkedTabs=restored.parked;
    if(parkedTabs.length)notice=parkedWindowNotice(parkedTabs.length);
  }
  activeId=windows.find(t=>t.state.id===data.activeId)?.state.id||windows[0]?.state.id||newWindow().state.id;
  if(initial.debug)Object.defineProperty(globalThis,'pipimaoAndroidDiagnostics',{value:()=>({capabilities,windows:windows.map(t=>({id:t.state.id,profile:t.state.profile,engine:t.webReady?"browser":undefined,run:runner.get(t.state.id)}))})});
  
  ready=true;publish(migratedDownloadPath);
  
})();
initialized.catch(error=>native('ui.fatal',{message:error.message}));
