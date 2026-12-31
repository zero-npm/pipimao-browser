import {exerciseAiUi,exerciseAiPage,handleAiFixture,aiFixtureStats} from './ai-ui.mjs';
import {exerciseItemHooks} from './item-hooks-ui.mjs';
import {exerciseLegacy,handleLegacyFixture} from './legacy-ui.mjs';
import {checkLocalWindowLimit} from './window-quota.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {monitorEventLoopDelay} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createHttpGame} from './fixtures/http-game.mjs';
import {handleEgretFixture} from './egret-ui.mjs';
import {checkAndroidScriptTypes} from './android-script-types.mjs';
import {scriptRoutes} from '../src/shared/script-routing.ts';
import {visionPage,visionSteps} from './fixtures/vision.mjs';
import {checkAndroidMatrix,checkAndroidEditors,checkAndroidFormControls} from './android-matrix.mjs';
import {matrixFixtureHtml} from './script-cases.mjs';
import {advancedFixtureHtml} from './advanced-ui.mjs';
import {createDefaultScriptConfig,createNavigateUrlStep,createSubmitFormStep,createClickTextStep,createReloadPageStep} from '../src/shared/scripts.ts';
import {createAdvancedStep} from '../src/shared/advanced-scripts.ts';

const adb=process.env.PIPIMAO_ADB||'adb';
const serial=process.env.PIPIMAO_ANDROID_SERIAL;
if(!serial)throw Error('Set PIPIMAO_ANDROID_SERIAL to the dedicated Android test instance.');
const out=path.resolve('test-results/android-smoke',new Date().toISOString().replaceAll(':','-'));
await fs.mkdir(out,{recursive:true});
function device(...args){const result=spawnSync(adb,['-s',serial,...args],{encoding:'utf8',timeout:args[0]==='install'?120000:30000});if(result.status!==0)throw Error(result.stderr||result.stdout||'ADB failed');return result.stdout.trim();}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function connect(url){
  const socket=new WebSocket(url),pending=new Map();let sequence=0;
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{const message=JSON.parse(event.data),item=pending.get(message.id);if(!item)return;pending.delete(message.id);clearTimeout(item.timer);message.error?item.reject(Error(message.error.message)):item.resolve(message.result);});
  return {socket,call:(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject,timer:setTimeout(()=>{pending.delete(id);reject(Error('Android CDP request timed out: '+method));},method==='Runtime.evaluate'?75000:20000)});socket.send(JSON.stringify({id,method,params}));}),close:()=>socket.close()};
}
async function evaluate(client,expression){const result=await client.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}).catch(error=>{throw Error(error.message+'; expression='+expression.slice(0,220));});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;}
async function nativeCall(method,data={}){
  return evaluate(runtime,`new Promise((resolve,reject)=>{const id='smoke-'+crypto.randomUUID(),original=globalThis.pipimaoAndroidNativeReceive;let timer;const clean=()=>{globalThis.pipimaoAndroidNativeReceive=original;clearTimeout(timer);};globalThis.pipimaoAndroidNativeReceive=message=>{if(message.id!==id){original(message);return;}clean();message.error?reject(Error(message.error)):resolve(message.value);};timer=setTimeout(()=>{clean();PipimaoNative.postMessage(JSON.stringify({id:'cancel-'+id,method:'cancel',data:{id}}));reject(Error('Native smoke timed out'));},25000);PipimaoNative.postMessage(JSON.stringify({id,method:${JSON.stringify(method)},data:${JSON.stringify(data)}}));})`);
}
const testEgret=process.env.PIPIMAO_ANDROID_EGRET==='1';
let backgroundDomHits=0;
const networkTrace=[],serverTiming={requests:0,finished:0,closedEarly:0,maxMs:0};
const eventLoop=monitorEventLoopDelay({resolution:20});eventLoop.enable();

let compatSubmissions=0;
const game=await createHttpGame((req,res)=>{
  if(req.url.startsWith('/compat-record/')){
    const body = req.url.endsWith('/one') ? '<a href="/compat-record/two">Next fixture</a>' :
      req.url.endsWith('/two') ? '<form action="/compat-record/done"><input name="answer" aria-label="Fixture answer"><button>Save fixture</button></form>' :
      '<output>Recorded</output>';
    if(req.url==='/compat-record/done?answer=profile91')compatSubmissions++;
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><style>input,button,a{display:block;font-size:20px;padding:8px}</style>'+body);
    return true;
  }
  if(handleLegacyFixture(req,res))return true;
  if(handleAiFixture(req,res))return true;
  if(process.env.PIPIMAO_ANDROID_MATRIX==='overnight'){
    const epoch=Date.now(),seq=++serverTiming.requests;
    res.once('finish',()=>{
      const ms=Date.now()-epoch;serverTiming.finished++;serverTiming.maxMs=Math.max(serverTiming.maxMs,ms);
      networkTrace.push({seq,epoch,ms,path:req.url?.split('?')[0],kind:'finish'});
      if(networkTrace.length>200)networkTrace.shift();
    });
    res.once('close',()=>{if(!res.writableFinished){serverTiming.closedEarly++;networkTrace.push({seq,epoch,kind:'early-close'});}});
  }
  // Isolate scheduler endurance from stale pooled sockets on the ADB reverse tunnel.
  if(process.env.PIPIMAO_SOAK_CLOSE_CONNECTION==='1')res.setHeader('Connection','close');
  if(req.url==='/background-dom'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(`<meta name="viewport" content="width=device-width"><button onclick="fetch('/background-hit',{method:'POST'})">运行计数</button>`);return true;
  }
  if(req.url==='/background-hit' && req.method==='POST'){backgroundDomHits++;res.writeHead(204);res.end();return true;}

  if(req.url==='/tap-post'){
    let data='';req.on('data',chunk=>data+=chunk);req.on('end',()=>{
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      res.end('<title>'+((req.method==='POST'&&data==='answer=42')?'POST OK':'POST FAILED')+'</title>');
    });return true;
  }
  if(['/tap-link','/tap-landed','/tap-script'].includes(req.url)){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end('<meta name="viewport" content="width=device-width"><a href="/tap-landed" target="_blank">打开链接</a>');return true;
  }
  if(req.url==='/vision'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(visionPage);return true;}
  if(req.url==='/ocr-canvas'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>body{margin:0;background:white}canvas{display:block}</style>
      <canvas width="300" height="150"></canvas><output></output>
      <script>
        const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
        ctx.fillStyle='black';ctx.font='bold 42px sans-serif';ctx.fillText('COLLECT',24,85);
        window.received=[];
        canvas.onclick=e=>{
          window.received.push([e.offsetX,e.offsetY]);
          if(e.offsetX>=24&&e.offsetX<=225&&e.offsetY>=50&&e.offsetY<=86)
            document.querySelector('output').textContent='领取完成';
        };
      </script>`);
    return true;
  }
  if(req.url==='/android-matrix' || req.url==='/advanced'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end(req.url==='/advanced'?advancedFixtureHtml:matrixFixtureHtml);
    return true;
  }
  return testEgret && handleEgretFixture(req,res);
});let port,ui,runtime;
const created=[];
const extraForwards=[];let website;
const appPackage='cn.woodhxxy.pipimao';
function openFromLauncher(){
  return device('shell','am','start','-W','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER','-f','0x10200000','-n',appPackage+'/.MainActivity');
}
const pluginFixtureName='validation-'+randomUUID()+'.js';
const hookFixtureName='hook-validation-'+randomUUID()+'.json';
async function writeHookFile(contents){
  device('shell','run-as',appPackage,'mkdir','-p','files/scripts');
  const file=device('shell','run-as',appPackage,'pwd')+'/files/scripts/'+hookFixtureName;
  const seed=spawnSync(adb,['-s',serial,'shell','-T','run-as',appPackage,'tee',file],{input:Buffer.from(contents),timeout:5000});
  assert.equal(seed.status,0,'write hook file to app library');return file;
}
async function connectWebsite(origin,title){
  // An emulator manager may briefly restart the ADB daemon. Only the
  // discovery commands here are retried, never a page action or submission.
  const discover=async(...args)=>{
    try{return device(...args);}catch(error){
      if(!/cannot connect to daemon|daemon still not running/i.test(error.message))throw error;
      await delay(500);
      return device(...args);
    }
  };
  const processes=(await discover('shell','ps','-A','-o','PID,NAME')).split(/\r?\n/).map(line=>line.trim().split(/\s+/)).filter(([,name])=>/^cn\.woodhxxy\.pipimao:account\d+$/.test(name||''));
  for(const [pid] of processes){
    const forwarded=await discover('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);extraForwards.push(forwarded);
    try{const pages=await(await fetch(`http://127.0.0.1:${forwarded}/json/list`)).json(),page=pages.find(p=>p.url.startsWith(origin)&&p.title.includes(title));if(page)return connect(page.webSocketDebuggerUrl);}catch{}
    try{device('forward','--remove','tcp:'+forwarded);extraForwards.pop();}catch{}
  }
  throw Error('Could not locate the test website in its independent account process');
}
async function newTab(){await evaluate(ui,"window.pipimao.action('new-tab')");const state=await evaluate(ui,'window.pipimao.getState()');created.push(state.activeId);return state.activeId;}
async function closeTestWindows(){
  const {tabs}=await evaluate(ui,'window.pipimao.getState()');
  for(const tab of tabs.filter(tab=>created.includes(tab.id)))
    await evaluate(ui,`window.pipimao.tab('close',${JSON.stringify(tab.id)})`);
}
async function run(config){
  await evaluate(ui,`window.pipimao.saveScript(${JSON.stringify(config)})`);
  const started=await evaluate(ui,`window.pipimao.startScript(${JSON.stringify(config)})`),deadline=Date.now()+30000;
  do{const state=await evaluate(ui,'window.pipimao.getState()');if(state.script.run?.id===started.id&&!['running','paused'].includes(state.script.run.status))return state.script.run;await delay(50);}while(Date.now()<deadline);
  throw Error('Android script did not finish');
}
async function waitPage(url){
  let state;
  for(let i=0;i<200;i++){
    state=await evaluate(ui,'window.pipimao.getState()');
    if(state.url===url&&!state.loading&&!state.error)return;
    await delay(50);
  }
  throw Error('Android page did not load: '+JSON.stringify({expected:url,actual:state.url,error:state.error,notice:state.notice}));
}
async function acceptDownload(label='继续下载'){
  for(let i=0;i<20;i++){
    device('shell','uiautomator','dump','/sdcard/pipimao-smoke-window.xml');
    const xml=device('shell','cat','/sdcard/pipimao-smoke-window.xml');
    const button=xml.match(new RegExp('<node\\b[^>]*text="'+label+'"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"'));
    if(button){device('shell','input','tap',String(Math.round((+button[1]+ +button[3])/2)),String(Math.round((+button[2]+ +button[4])/2)));return;}
    await delay(100);
  }
  throw Error('Native download confirmation did not appear: '+label);
}
async function acceptLocalStorageIfExpected(){if(process.env.PIPIMAO_EXPECT_LOCAL_DOWNLOAD==='1')await acceptDownload('保存到应用本地');}
function readDownloadedFile(uri,name,directory){
  const parsed=new URL(uri),deviceUser=device('shell','am','get-current-user');
  if(parsed.hostname===appPackage+'.downloads'){
    const name=decodeURIComponent(parsed.pathname.split('/').pop());assert.match(name,/^download-[a-zA-Z0-9_-]+\.bin$/);
    return spawnSync(adb,['-s',serial,'exec-out','run-as',appPackage,'cat','files/downloads/'+name],{maxBuffer:16*1024*1024});
  }
  if(name&&directory===`/storage/emulated/${deviceUser}/Download/皮皮猫`){
    assert.ok(!/[\\/]/.test(name));
    if(process.env.PIPIMAO_ANDROID_ROOT_FILE_VERIFY==='1'){
      assert.equal(serial,'emulator-5612');assert.equal(device('shell','id','-u'),'0');
      return spawnSync(adb,['-s',serial,'exec-out','cat',`/data/media/${deviceUser}/Download/皮皮猫/`+name],{maxBuffer:16*1024*1024});
    }
    // The app's scoped-storage URI is authoritative on Android 10+.
    return spawnSync(adb,['-s',serial,'exec-out','content','read','--user',deviceUser,'--uri',uri],{maxBuffer:16*1024*1024});
  }
  return spawnSync(adb,['-s',serial,'exec-out','content','read','--user',deviceUser,'--uri',uri],{maxBuffer:16*1024*1024});
}
async function waitDownload(id,test){let last;for(let i=0;i<300;i++){const state=await evaluate(ui,'window.pipimao.getState()'),item=id?state.downloads.find(d=>d.id===id):state.downloads[0];last=state.downloads;if(item&&test(item))return item;await delay(50);}throw Error('Download state did not reach expected state: '+JSON.stringify(last));}
async function runMatrixChecks(){
    const tab=await newTab(),url=game.origin+'/android-matrix';
    const nav=await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(url)})`);
    assert.equal(nav.ok,true,JSON.stringify(nav));await waitPage(url);
    website=await connectWebsite(url,'');
    const tabs=await evaluate(ui,'window.pipimao.getState().then(state=>state.tabs.map(tab=>({mode:tab.mode,profile:tab.profile})))');
    await fs.writeFile(path.join(out,'matrix-load.json'),JSON.stringify({
      windows:tabs.length,webWindows:tabs.filter(t=>t.mode==='web').length,
      profiles:new Set(tabs.map(t=>t.profile)).size,afterSmoke:process.env.PIPIMAO_ANDROID_MATRIX==='1',egret:testEgret,
      onlineCpus:device('shell','cat','/sys/devices/system/cpu/online'),
      memoryTotalKiB:Number(device('shell','cat','/proc/meminfo').match(/MemTotal:\s+(\d+)/)?.[1]),
    },null,2));
    const report=await checkAndroidMatrix({
      ui:expression=>evaluate(ui,expression),site:expression=>evaluate(website,expression),
      isolated:code=>nativeCall('web.execute',{id:tab,world:'isolated',code}),tab,out,delay,
    });
    website.close();website=null;
    return report;
}
async function checkCanvasOcr(){
  const url=game.origin+'/ocr-canvas';
  const settings=await evaluate(ui,'window.pipimao.getState().then(s=>s.settings)');
  let canvas;
  try{
    await evaluate(ui,'window.pipimao.settings({ocrEnabled:true})');
    const navigation=await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(url)})`);
    assert.equal(navigation.ok,true);
    await waitPage(url);
    canvas=await connectWebsite(url,'');
    const config=createDefaultScriptConfig();
    config.global={intervalMs:0,timeoutMs:20000,cycles:1,onError:'stop'};
    const target={...createClickTextStep('ocr-word'),text:'COLLECT',recognition:'auto'};
    config.steps=[target];
    const blocked=await run(config);
    assert.equal(blocked.status,'failed',blocked.message);
    assert.match(blocked.message,/验证文字/);
    assert.deepEqual(await evaluate(canvas,'window.received'),[]);
    config.steps=[{...target,verifyText:'领取完成'}];
    const completed=await run(config);
    assert.equal(completed.status,'completed',completed.message);
    assert.equal(await evaluate(canvas,"document.querySelector('output').textContent"),'领取完成');
    const hits=await evaluate(canvas,'window.received');
    assert.equal(hits.length,1);
    return hits[0];
  } catch(error) {
    if(canvas){
      try {
        const state=await evaluate(ui,'window.pipimao.getState()');
        const renderState=await nativeCall('web.renderState',{id:state.activeId}).catch(()=>null);
        await fs.writeFile(path.join(out,'ocr-render.json'),JSON.stringify(renderState,null,2));
        const screen=spawnSync(adb,['-s',serial,'exec-out','screencap','-p'],{maxBuffer:16*1024*1024});
        if(!screen.status)await fs.writeFile(path.join(out,'ocr-screen.png'),screen.stdout);
        const pixels=await nativeCall('web.capture',{id:state.activeId});
        await fs.writeFile(path.join(out,'ocr-scene.png'),Buffer.from(pixels.split(',')[1],'base64'));
        const detected=await nativeCall('ocr.recognize',{image:pixels});
        const page=await evaluate(canvas,`(()=>{
          const canvas=document.querySelector('canvas');
          return {url:location.pathname,width:innerWidth,height:innerHeight,scrollY,
            rect:canvas.getBoundingClientRect().toJSON(),visibility:document.visibilityState,
            ink:canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some(n=>n>0),
            hits:window.received};
        })()`);
        const screenshot=await canvas.call('Page.captureScreenshot',{format:'png'});
        await fs.writeFile(path.join(out,'ocr-page.png'),Buffer.from(screenshot.data,'base64'));
        await fs.writeFile(path.join(out,'ocr-scene.json'),JSON.stringify({page,detected,renderState,run:state.script.run?.message},null,2));
      } catch {}
    }
    throw error;
  } finally {
    canvas?.close();
    await evaluate(ui,`window.pipimao.settings({ocrEnabled:${JSON.stringify(settings.ocrEnabled)}})`);
  }
}
async function verify(){
try{
  const sdk=Number(device('shell','getprop','ro.build.version.sdk'));
  assert.ok(sdk>=28,'Android 9 or newer required for independent WebView data directories');
  const apk=path.resolve(process.env.PIPIMAO_TEST_APK||'android/app/build/outputs/apk/debug/app-debug.apk');
  const apkSha256=createHash('sha256').update(await fs.readFile(apk)).digest('hex');
  if(process.env.PIPIMAO_TEST_REUSE_APK==='1'){
    const installed=device('shell','pm','path',appPackage).split(/\r?\n/).find(line=>line.endsWith('/base.apk'))?.replace(/^package:/,'');
    assert.ok(installed,'installed regression APK exists');
    assert.equal(device('shell','sha256sum',installed).split(/\s+/)[0],apkSha256,'reuse only the exact APK under test');
  }else device('install','-r',apk);
  await fs.writeFile(path.join(out,'build.json'),JSON.stringify({apkSha256,serial,sdk},null,2));
  if(sdk>=33)device('shell','pm','grant','cn.woodhxxy.pipimao','android.permission.POST_NOTIFICATIONS');
  device('reverse','tcp:'+new URL(game.origin).port,'tcp:'+new URL(game.origin).port);
  openFromLauncher();
  let pid;
  for(let i=0;i<300;i++){try{pid=device('shell','pidof','cn.woodhxxy.pipimao');if(pid)break;}catch{}await delay(100);}
  assert.ok(pid,'native application process started');
  port=device('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);
  let pages;
  for(let i=0;i<100;i++){try{pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();if(pages.some(p=>p.url.endsWith('/ui/index.html'))&&pages.some(p=>p.url.endsWith('/runtime/index.html')))break;}catch{}await delay(100);}
  ui=await connect(pages.find(p=>p.url.endsWith('/ui/index.html')).webSocketDebuggerUrl);
  runtime=await connect(pages.find(p=>p.url.endsWith('/runtime/index.html')).webSocketDebuggerUrl);
  for(let i=0;i<100;i++){if(await evaluate(runtime,"typeof pipimaoAndroidDiagnostics==='function'"))break;await delay(100);}
  const initial=await evaluate(runtime,'pipimaoAndroidDiagnostics()');
  // A fresh emulator user can recreate its Activity after unlock. Reattach only
  // while checking the read-only bridge, before issuing any test actions.
  for(let attempt=0;attempt<3;attempt++){
    try{await evaluate(ui,'window.pipimao.getState()');break;}
    catch(error){
      if(attempt===2)throw error;
      ui.close();openFromLauncher();await delay(500);
      const currentPages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
      ui=await connect(currentPages.find(p=>p.url.endsWith('/ui/index.html')).webSocketDebuggerUrl);
    }
  }

  const legacyTest=process.env.PIPIMAO_ANDROID_MATRIX==='legacy-compat';
  if(legacyTest){
    assert.equal(initial.capabilities.isolated,false);assert.equal(initial.capabilities.legacyDom,true);
    await newTab();
    const start=game.origin+'/compat-record/one',end=game.origin+'/compat-record/done?answer=profile91';
    await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(start)})`);await waitPage(start);
    await evaluate(ui,"window.pipimao.recording('start')");
    async function tapTarget(label){
      for(let i=0;i<4;i++){
        const xml=device('exec-out','uiautomator','dump','/dev/tty');
        for(const tag of xml.match(/<node\b[^>]+>/g)||[]){
          if(!(tag.includes('text="'+label+'"')||tag.includes('content-desc="'+label+'"')||(label==='Fixture answer'&&tag.includes('class="android.widget.EditText"')&&tag.includes('resource-id=""'))))continue;
          const m=tag.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);if(!m)continue;
          device('shell','input','tap',String((+m[1]+ +m[3])>>1),String((+m[2]+ +m[4])>>1));return;
        }
        await delay(300);
      }
      throw Error('Fixture control was not visible: '+label);
    }
    await tapTarget('Next fixture');await waitPage(game.origin+'/compat-record/two');
    await tapTarget('Fixture answer');device('shell','input','text','profile91');await tapTarget('Save fixture');await waitPage(end);
    const id=(await evaluate(ui,'window.pipimao.getState()')).script.recording.id;
    await evaluate(ui,`window.pipimao.recording('finish',{id:${JSON.stringify(id)}})`);
    const review=(await evaluate(ui,'window.pipimao.getState()')).script.recording;
    assert.deepEqual(review.steps.map(s=>s.type),['navigate-url','click-text','submit-form'],JSON.stringify(review));
    assert.equal(review.steps[2].inputs[0].value,'profile91');assert.equal(review.steps[2].submit,true);
    const recorded=createDefaultScriptConfig();recorded.steps=review.steps;
    await evaluate(ui,`window.pipimao.recording('discard',{id:${JSON.stringify(id)}})`);
    assert.equal((await run(recorded)).status,'completed');await waitPage(end);
    assert.equal(compatSubmissions,2,'one real submission and one replay');
    await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(game.origin+'/compat-record/two')})`);
    await waitPage(game.origin+'/compat-record/two');
    await evaluate(ui,"window.pipimao.recording('start')");
    await tapTarget('Fixture answer');device('shell','input','text','stillfocused');
    const focusedId=(await evaluate(ui,'window.pipimao.getState()')).script.recording.id;
    await evaluate(ui,`window.pipimao.recording('finish',{id:${JSON.stringify(focusedId)}})`);
    const pending=(await evaluate(ui,'window.pipimao.getState()')).script.recording.steps.at(-1);
    assert.equal(pending?.submit,false);assert.equal(pending.inputs[0].value,'stillfocused');
    await evaluate(ui,`window.pipimao.recording('discard',{id:${JSON.stringify(focusedId)}})`);

    await closeTestWindows();
    console.log('PASS cross-page recording and replay');
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='download-diagnostic'){
    await evaluate(ui,'window.pipimao.settings({askDownload:false})');
    const entry=game.origin+'/download-entry';await evaluate(ui,'window.pipimao.navigate('+JSON.stringify(entry)+')');await waitPage(entry);
    const url=game.origin+'/download-file?name=pipimao-diagnostic-'+randomUUID()+'.bin';
    await evaluate(ui,'window.pipimao.navigate('+JSON.stringify(url)+')');const offered=await waitDownload(null,d=>d.url===url);
    await acceptDownload();await acceptLocalStorageIfExpected();const completed=await waitDownload(offered.id,d=>d.status==='completed');assert.equal(completed.received,game.downloadBytes.length);
    const file=readDownloadedFile(completed.path,completed.name,(await evaluate(ui,'window.pipimao.getState()')).settings.downloadPath);assert.equal(file.status,0,file.stderr?.toString());assert.equal(file.stdout.length,game.downloadBytes.length,file.stdout.toString('utf8').slice(0,180));assert.equal(createHash('sha256').update(file.stdout).digest('hex'),createHash('sha256').update(game.downloadBytes).digest('hex'));
    assert.equal(game.downloadRequests.length,2,'only the browser offer and one explicitly confirmed download request');
    if(process.env.PIPIMAO_EXPECT_LOCAL_DOWNLOAD==='1'){
      assert.match(completed.storageNotice,/应用本地/);
      await evaluate(ui,'window.pipimao.navigate('+JSON.stringify(entry)+')');await waitPage(entry);
      const before=game.downloadRequests.length,cancelUrl=game.origin+'/download-file?name=decline-'+randomUUID()+'.bin';
      await evaluate(ui,'window.pipimao.navigate('+JSON.stringify(cancelUrl)+')');const cancel=await waitDownload(null,d=>d.url===cancelUrl);
      await acceptDownload();await acceptDownload('取消下载');await waitDownload(cancel.id,d=>d.status==='cancelled');
      assert.equal(game.downloadRequests.length,before+1,'declining local storage must not request the file again');
    }
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,download:completed,sha256:createHash('sha256').update(file.stdout).digest('hex'),explicitConsent:true,declinedWithoutRequest:process.env.PIPIMAO_EXPECT_LOCAL_DOWNLOAD==='1'},null,2));console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='item-hooks'){
    const itemHooks=await exerciseItemHooks((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),writeHookFile);
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,itemHooks},null,2));console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='ai-assistant'){
    const result=await exerciseAiUi((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),game.origin);
    const operations=await exerciseAiPage((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),game.origin,async code=>nativeCall('web.execute',{id:(await evaluate(ui,'window.pipimao.getState()')).activeId,world:'page',code}));
    const itemHooks=await exerciseItemHooks((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),writeHookFile);

    const background=[];
    for(const screenshot of [false,true]){
      await evaluate(ui,'window.pipimao.navigate('+JSON.stringify(game.origin+'/ai-page')+')');
      const config=createDefaultScriptConfig(),settle=createAdvancedStep('delay','background-settle'),action=createAdvancedStep('ai-page-operation','background-ai');
      settle.params.durationMs=3000;
      Object.assign(action.params,{goal:'fixture-dom 填写文本选择地区并领取奖励',successText:'AI操作完成',screenshot,maxActions:4,settleMs:150});
      config.steps=[settle,action];
      const before=aiFixtureStats.clicks;
      await evaluate(ui,'window.pipimao.saveScript('+JSON.stringify(config)+')');
      await evaluate(ui,'window.pipimao.startScript('+JSON.stringify(config)+')');
      ui.close();runtime.close();ui=runtime=null;
      device('shell','input','keyevent','3');device('shell','input','keyevent','223');
      try{
        const deadline=Date.now()+25000;
        while(aiFixtureStats.clicks===before&&Date.now()<deadline)await delay(100);
        assert.equal(aiFixtureStats.clicks,before+1,'AI click reached the site while screen was off');
        assert.match(device('shell','dumpsys','power'),/mWakefulness=Asleep/);
        await delay(1000);
      }finally{
        device('shell','input','keyevent','224');device('shell','input','keyevent','82');openFromLauncher();
        const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
        ui=await connect(pages.find(p=>p.url.endsWith('/ui/index.html')).webSocketDebuggerUrl);
        runtime=await connect(pages.find(p=>p.url.endsWith('/runtime/index.html')).webSocketDebuggerUrl);
      }
      const run=(await evaluate(ui,'window.pipimao.getState()')).script.run;
      assert.equal(run.status,'completed',JSON.stringify(run));background.push({screenshot,completed:true,siteClicks:1});
    }
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({...result,operations,itemHooks,background},null,2));console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='local-storage'){
    const windowLimit=await checkLocalWindowLimit(fn=>evaluate(ui,'('+fn.toString()+')()'));
    const account=await evaluate(ui,"window.pipimao.account('status')");
    assert.equal(account.deviceOnly,true);
    const saved=await evaluate(ui,`window.pipimao.accountScript(${JSON.stringify({owner:account.scriptOwner,action:'save-window',name:'本机模板'})})`);
    const template=saved.scripts.find(row=>row.name==='本机模板');
    assert.ok(template?.hasWindow);
    assert.equal(saved.scriptsPending,false);
    await evaluate(ui,`window.pipimao.accountScript(${JSON.stringify({owner:account.scriptOwner,action:'open-window',id:template.id})})`);
    const opened=await evaluate(ui,'window.pipimao.getState()');
    assert.ok(opened.tabs.length>1);
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,windowLimit,localTemplate:true}));
    console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='profile-init'){
    const id=randomUUID(), profile=randomUUID(), file='files/proxy-'+profile+'.json';
    const seed=spawnSync(adb,['-s',serial,'shell','-T','run-as',appPackage,'tee',file],{input:Buffer.from('{broken')});
    assert.equal(seed.status,0);
    try {
      const before=Date.now();
      await assert.rejects(nativeCall('profile.ready',{id,profile}),/独立账号初始化失败/);
      assert.ok(Date.now()-before<20000);
    } finally {
      device('shell','run-as',appPackage,'rm','-f',file);
    }
    await nativeCall('profile.ready',{id,profile});
    await nativeCall('download.release',{id});
    assert.equal(game.requests.length,0);
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,initializationFailureAndRecovery:true,sdk}));
    console.log(out);return;
  }
  async function checkVision(){
    const tab=await newTab();
    const old=(await evaluate(ui,'window.pipimao.getState()')).settings.ocrEnabled;
    try{
      await evaluate(ui,'window.pipimao.settings({ocrEnabled:true})');
      const cfg=createDefaultScriptConfig();Object.assign(cfg.global,{intervalMs:0,onError:'stop',timeoutMs:15000});cfg.steps=visionSteps(game.origin);
      const before=game.requests.filter(r=>r.path==='/vision-hit').length,result=await run(cfg);
      assert.equal(result.status,'completed',JSON.stringify(result));
      assert.equal(result.logs.filter(l=>l.message.endsWith('条件成立')).length,3,JSON.stringify(result));
      assert.equal(game.requests.filter(r=>r.path==='/vision-hit').length,before+1);
      // Compare the native cropped surface with the same scrolled, static WebView.
      const site=code=>nativeCall('web.execute',{id:tab,world:'isolated',code});
      assert.equal(await site('location.pathname'),'/vision');
      await site("document.body.style.cssText='height:400vh;background:repeating-linear-gradient(0deg,#223388 0 17px,#cc7744 17px 39px)';window.scrollTo(0,217);true");
      await delay(250);
      const scrollY=await site('window.scrollY');
      assert.ok(scrollY>0);
      const full=await nativeCall('web.capture',{id:tab});
      for(const selection of [{point:[78,83]},{region:[13,11,49,35]}]){
        const part=await nativeCall('web.capture',{id:tab,selection});
        const same=await evaluate(runtime,`(async()=>{
          const decode=async url=>{const i=new Image();i.src=url;await i.decode();return i;};
          const [full,part]=await Promise.all([${JSON.stringify(full)},${JSON.stringify(part.image)}].map(decode));
          const box=${JSON.stringify(part.crop)};
          if(full.width!==box.fullWidth || full.height!==box.fullHeight)return false;
          const c=document.createElement('canvas');c.width=part.width;c.height=part.height;
          const ctx=c.getContext('2d',{willReadFrequently:true});
          ctx.drawImage(full,-box.x,-box.y);
          const original=ctx.getImageData(0,0,c.width,c.height).data;
          ctx.clearRect(0,0,c.width,c.height);ctx.drawImage(part,0,0);
          return ctx.getImageData(0,0,c.width,c.height).data.every((value,i)=>value===original[i]);
        })()`);
        assert.equal(same,true,JSON.stringify({selection,scrollY}));
      }
      return {...Object.fromEntries(cfg.steps.filter(s=>s.type!=='navigate-url' && s.type!=='if-variable').map(s=>[s.type,'实际截图、变量及点击结果验证'])),scrolledCropPixels:true};
    }finally{await evaluate(ui,`window.pipimao.settings({ocrEnabled:${!!old}})`);}
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='vision'){
    const vision=await checkVision();
    const pickerTab=await newTab(),sampleName='vision-'+randomUUID().slice(0,8)+'.png';
    const localPng=path.join(out,sampleName),devicePng='/sdcard/Download/'+sampleName;
    const editor=createDefaultScriptConfig();editor.steps=[createAdvancedStep('if-visual','picker')];editor.steps[0].params.source='template';
    const sample=await evaluate(ui,"(()=>{const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.fillStyle='#236ab1';ctx.fillRect(0,0,1,1);return c.toDataURL().split(',')[1]})()");
    await fs.writeFile(localPng,Buffer.from(sample,'base64'));device('push',localPng,devicePng);
    try{
      device('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file://'+devicePng);
      await evaluate(ui,`window.pipimao.saveScript(${JSON.stringify(editor)})`);
      async function clickUi(selector){
        for(let i=0;i<80;i++){
          const result=await ui.call('Runtime.evaluate',{expression:`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.scrollIntoView();e.click();return true;})()`,userGesture:true,returnByValue:true});
          if(result.result.value)return;await delay(100);
        }
        throw Error('Missing picker control '+selector);
      }
      await clickUi('[data-testid="script-toggle"]');await clickUi('[data-testid="script-edit-picker"]');
      await clickUi('[data-vision-picker]');
      let selected=false;
      const snapshot='/data/local/tmp/'+sampleName+'.xml';
      function tapNode(row){
        const b=row?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
        if(!b)return false;
        device('shell','input','tap',String(Math.floor((+b[1]+ +b[3])/2)),String(Math.floor((+b[2]+ +b[4])/2)));return true;
      }
      try{
      for(let i=0;i<12 && !selected;i++){
        device('shell','uiautomator','dump',snapshot);
        const nodes=device('shell','cat',snapshot).match(/<node\b[^>]*>/g)||[];
        selected=tapNode(nodes.find(node=>node.includes('content-desc="'+sampleName+',') ||
          (node.includes('class="android.widget.TextView"') && node.includes(':id/title"') && (node.includes('text="'+sampleName+'"') || node.includes('text="'+sampleName.slice(0,-4)+'"')))));
        if(!selected){
          const downloads=nodes.find(n=>n.includes(':id/title"') && /text="(?:下载|Downloads)"/i.test(n));
          if(downloads)tapNode(downloads);
          else if(i===0)tapNode(nodes.find(n=>n.includes('class="android.widget.ImageButton"') && /content-desc="[^"]*(?:根目录|导航|Show roots|open navigation)[^"]*"/i.test(n)));
          else if(i===3 && tapNode(nodes.find(n=>n.includes(':id/option_menu_search"')))){
            await delay(200);device('shell','input','text',sampleName.slice(0,-4));device('shell','input','keyevent','66');
          }
        }
        if(!selected)await delay(300);
      }
      }finally{device('shell','rm','-f',snapshot);}
      assert.ok(selected,'test PNG listed in Android document picker');
      for(let i=0;i<100;i++){if(await evaluate(ui,"document.body.innerText.includes('模板已导入')"))break;await delay(100);}
      assert.match(await evaluate(ui,"document.querySelector('.vision-tools')?.innerText || ''"),/模板已导入/);
      await clickUi('[data-testid="script-editor-save"]');
      for(let i=0;i<100;i++){if(!await evaluate(ui,"!!document.querySelector('[data-testid=script-editor]')"))break;await delay(50);}
      assert.equal((await evaluate(ui,'window.pipimao.getState()')).script.config.steps[0].params.template,'1x1:I2qx/w==');
      await evaluate(ui,`window.pipimao.tab('close',${JSON.stringify(pickerTab)})`);
    }finally{device('shell','rm','-f',devicePng);}
    const tab=await newTab(),config=createDefaultScriptConfig();
    Object.assign(config.global,{intervalMs:0,onError:'stop',timeoutMs:20000});
    const delayStep=createAdvancedStep('delay','leave');delayStep.params.durationMs=4000;
    const steps=visionSteps(game.origin);config.steps=[steps[0],delayStep,steps[1],steps.at(-1)];
    const before=game.requests.filter(r=>r.path==='/vision-hit').length;
    await evaluate(ui,`window.pipimao.startScript(${JSON.stringify(config)})`);
    ui.close();runtime.close();ui=runtime=null;device('shell','input','keyevent','3');
    for(const end=Date.now()+45000;Date.now()<end && game.requests.filter(r=>r.path==='/vision-hit').length===before;)await delay(250);
    pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    runtime=await connect(pages.find(p=>p.url.endsWith('/runtime/index.html')).webSocketDebuggerUrl);
    let row;
    for(let i=0;i<80;i++){row=(await evaluate(runtime,'pipimaoAndroidDiagnostics()')).windows.find(w=>w.id===tab);if(row.run.status!=='running')break;await delay(100);}
    openFromLauncher();
    pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    ui=await connect(pages.find(p=>p.url.endsWith('/ui/index.html')).webSocketDebuggerUrl);
    assert.equal(row.run.status,'completed',JSON.stringify(row.run));
    assert.equal(game.requests.filter(r=>r.path==='/vision-hit').length,before+1);
    const windowLimit=await checkLocalWindowLimit(fn=>evaluate(ui,'('+fn.toString()+')()'));
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({vision,windowLimit,pngDocumentPicker:true,backgroundTapCount:1,passed:true},null,2));console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='ocr'){
    await newTab();
    const canvasPoint=await checkCanvasOcr();
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,serial,sdk,canvasPoint},null,2));
    console.log(out);return;
  }
  if(['background-dom','background-cycles'].includes(process.env.PIPIMAO_ANDROID_MATRIX)){
    const extended=process.env.PIPIMAO_ANDROID_MATRIX==='background-cycles';
    const tab=await newTab(),url=game.origin+'/background-dom',count=100;
    assert.ok((await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(url)})`)).ok);await waitPage(url);
    const config=createDefaultScriptConfig();
    const wait=createAdvancedStep('delay','settle');wait.params.durationMs=4000;
    config.global={intervalMs:200,timeoutMs:10000,cycles:extended?999999:1,onError:'stop'};
    config.steps=[wait,{...createClickTextStep('dom'),text:'运行计数',repeat:count}];
    await evaluate(ui,`window.pipimao.saveScript(${JSON.stringify(config)})`);
    assert.equal((await evaluate(ui,'window.pipimao.getState()')).script.config.global.cycles,config.global.cycles);
    const started=await evaluate(ui,`window.pipimao.startScript(${JSON.stringify(config)})`);
    assert.equal(started.cycles,config.global.cycles);
    ui.close();runtime.close();ui=runtime=null;
    device('shell','input','keyevent','3');device('shell','input','keyevent','223');
    try{
      const deadline=Date.now()+100000;
      while(backgroundDomHits<(extended?count+1:count) && Date.now()<deadline)await delay(200);
    }finally{
      device('shell','input','keyevent','224');device('shell','input','keyevent','82');
      pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
      ui=await connect(pages.find(p=>p.url.endsWith('/ui/index.html')).webSocketDebuggerUrl);
    }
    if(extended){
      assert.ok(backgroundDomHits>count,'second cycle runs with screen off');
      await evaluate(ui,`window.pipimao.stopScript(${JSON.stringify(tab)})`);
      assert.equal((await evaluate(ui,'window.pipimao.getState()')).script.run.status,'stopped');
      await delay(500);
      const stoppedAt=backgroundDomHits;await delay(700);assert.equal(backgroundDomHits,stoppedAt);
    }
    const result={cycles:started.cycles,received:backgroundDomHits,tab};
    await fs.writeFile(path.join(out,'background-dom.json'),JSON.stringify(result));console.log(out, result);
    if(!extended)assert.equal(backgroundDomHits,count);return;
  }

  if(process.env.PIPIMAO_ANDROID_MATRIX==='overnight'){
    const durationMs=Number(process.env.PIPIMAO_OVERNIGHT_HOURS||8)*3600000;
    const count=20,ids=[],uidName=device('shell','ps','-A','-o','USER,PID,NAME').split(/\r?\n/).map(l=>l.trim().split(/\s+/)).find(row=>row[1]===pid)?.[0];
    assert.ok(uidName);console.log('OVERNIGHT_OUTPUT '+out);
    await fs.writeFile(path.join(out,'overnight-plan.json'),JSON.stringify({version:'0.4.16',durationMs,count,uidName,serial,apkSha256,hostPid:process.pid,workload:'independent WebView text game, 1000ms interval',memory:device('shell','cat','/proc/meminfo')}));
    for(let index=0;index<count;index++){
      ids.push(await newTab());const config=createDefaultScriptConfig();
      config.global={intervalMs:1000,timeoutMs:30000,cycles:1,onError:'stop'};
      const range={mode:'page',after:'',before:''};
      config.steps=[{...createNavigateUrlStep('navigate'),url:game.origin+'/login'},
        {...createSubmitFormStep('login'),text:'进入江湖',inputs:[{index:1,value:'overnight-'+index,secret:false,range},{index:2,value:'fixture-password',secret:true,range}]},
        ...Array.from({length:40},(_,i)=>({...createClickTextStep('earn-'+i),text:'历练',repeat:1000,verifyText:'金币：'}))];
      await evaluate(ui,'window.pipimao.saveScript('+JSON.stringify(config)+')');
      await evaluate(ui,'window.pipimao.startScript('+JSON.stringify(config)+')');
      console.log('started window '+(index+1));
    }
    for(const tab of (await evaluate(ui,'window.pipimao.getState()')).tabs)
      if(!ids.includes(tab.id))await evaluate(ui,"window.pipimao.tab('close',"+JSON.stringify(tab.id)+")");
    assert.equal((await evaluate(ui,'window.pipimao.getState()')).tabs.length,count);
    ui.close();runtime.close();ui=runtime=null;
    device('shell','input','keyevent','3');device('shell','input','keyevent','223');
    const started=Date.now(),samples=[],lastProgress=Array(count).fill(started),previous=Array(count).fill(0);
    let issue=null;
    await fs.writeFile(path.join(out,'running.json'),JSON.stringify({startedAt:new Date(started).toISOString(),expectedEnd:new Date(started+durationMs).toISOString(),ids,hostPid:process.pid}));
    try{
      while(Date.now()-started<durationMs){
        await delay(Math.min(60000,Math.max(1,durationMs-(Date.now()-started))));
        const procs=device('shell','ps','-A','-o','USER,PID,NAME,TIME').split(/\r?\n/).map(l=>l.trim().split(/\s+/)).filter(row=>row[0]===uidName && (row[2]===appPackage||row[2].startsWith(appPackage+':')));
        const services=device('shell','dumpsys','activity','services',appPackage);
        const rendererPids=[...services.matchAll(/app=ProcessRecord\{\S+ (\d+):([^/}]+)/g)].filter(m=>m[2].includes('sandboxed_process')).map(m=>m[1]);
        const allPids=[...new Set([...procs.map(r=>r[1]),...rendererPids])],ps=device('shell','ps','-A','-o','PID,TIME'),processes=[];
        for(const id of allPids){
          const mem=device('shell','dumpsys','meminfo',id),m=/TOTAL PSS:\s*([\d,]+)/.exec(mem);
          const tm=ps.split(/\r?\n/).map(l=>l.trim().split(/\s+/)).find(r=>r[0]===id)?.[1];
          if(m)processes.push({pid:id,renderer:rendererPids.includes(id),pssKiB:Number(m[1].replaceAll(',','')),cpuSeconds:tm?tm.split(':').reduce((a,v)=>a*60+Number(v),0):null});
        }
        const byUser=Array(count).fill(0);
        for(const op of game.operations){const i=Number(op.user?.slice(10));if(op.user?.startsWith('overnight-')&&i>=0&&i<count)byUser[i]++;}
        const epoch=Date.now();
        for(let i=0;i<count;i++)if(byUser[i]>previous[i])lastProgress[i]=epoch;
        const stalled=byUser.map((n,i)=>epoch-lastProgress[i]>180000?i:null).filter(i=>i!==null);
        const sample={epoch,elapsedMs:epoch-started,asleep:/mWakefulness=Asleep/.test(device('shell','dumpsys','power')),byUser,stalled,processes,systemMemory:device('shell','cat','/proc/meminfo'),actions:game.operations.length,serverTiming:{...serverTiming},host:{heap:process.memoryUsage().heapUsed,cpu:process.cpuUsage(),loopMaxMs:eventLoop.max/1e6},deviceIdle:device('shell','dumpsys','deviceidle'),sockets:device('shell','cat','/proc/net/sockstat')};
        eventLoop.reset();
        await fs.writeFile(path.join(out,'network-tail.json'),JSON.stringify(networkTrace));
        samples.push(sample);previous.splice(0,count,...byUser);
        await fs.appendFile(path.join(out,'overnight-samples.jsonl'),JSON.stringify(sample)+'\n');
        await fs.writeFile(path.join(out,'latest.json'),JSON.stringify(sample));
        console.log('overnight sample '+JSON.stringify({elapsedMs:sample.elapsedMs,asleep:sample.asleep,byUser,processes:processes.length,pssMiB:processes.reduce((a,p)=>a+p.pssKiB,0)/1024,stalled}));
        if(stalled.length){issue='No progress for 180 seconds in windows '+stalled.join(',');break;}
        if(!sample.asleep){issue='Screen woke during endurance test';break;}
      }
    }finally{
      await fs.writeFile(path.join(out,'logcat.txt'),device('shell','logcat','-d','-t','5000'));
      await fs.writeFile(path.join(out,'activity.txt'),device('shell','dumpsys','activity','processes'));
      device('shell','input','keyevent','224');device('shell','input','keyevent','82');
    }
    pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    ui=await connect(pages.find(p=>p.url.endsWith('/ui/index.html')).webSocketDebuggerUrl);
    runtime=await connect(pages.find(p=>p.url.endsWith('/runtime/index.html')).webSocketDebuggerUrl);
    const diagnostics=await evaluate(runtime,'pipimaoAndroidDiagnostics()');
    await fs.writeFile(path.join(out,'overnight-runs.json'),JSON.stringify(diagnostics));
    const runs=diagnostics.windows.filter(w=>ids.includes(w.id));
    for(const id of ids)await evaluate(ui,'window.pipimao.stopScript('+JSON.stringify(id)+')');
    const result={passed:!issue&&Date.now()-started>=durationMs&&runs.length===count&&runs.every(w=>w.run?.status==='running'),issue,count,elapsedMs:Date.now()-started,actions:game.operations.length,last:samples.at(-1),runStatuses:runs.map(w=>({id:w.id,status:w.run?.status,message:w.run?.message,renders:w.renders}))};
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2));
    assert.equal(result.passed,true,JSON.stringify(result));console.log('OVERNIGHT_COMPLETE '+out);return;
  }

  if(process.env.PIPIMAO_ANDROID_MATRIX==='background'){
    const uidName=device('shell','ps','-A','-o','USER,PID,NAME').split(/\r?\n/).map(l=>l.trim().split(/\s+/)).find(row=>row[1]===pid)?.[0];assert.ok(uidName);
    const endurance=process.env.PIPIMAO_BACKGROUND_SOAK==='long';
    const ids=[], repeat=endurance?800:process.env.PIPIMAO_BACKGROUND_SOAK==='1'?900:240;
    const groups=endurance?3:process.env.PIPIMAO_BACKGROUND_SOAK==='1'?2:1,cycles=repeat*groups;
    for(let index=0;index<(endurance?3:2);index++){
    ids.push(await newTab());
    const config=createDefaultScriptConfig();config.global={intervalMs:endurance?750:120,timeoutMs:15000,cycles:1,onError:'stop'};
    const range={mode:'page',after:'',before:''};
    const waitForBackground=createAdvancedStep('delay','wait-for-background');
    waitForBackground.params.durationMs=5000;
    config.steps=[waitForBackground,{...createNavigateUrlStep('navigate'),url:game.origin+'/login'},
      {...createSubmitFormStep('login'),text:'进入江湖',inputs:[{index:1,value:'android-player-'+index,secret:false,range},{index:2,value:'fixture-only-password',secret:true,range}]},
      ...Array.from({length:groups},(_,i)=>({...createClickTextStep('earn-'+i),text:'历练',repeat,verifyText:'金币：'}))];
    await evaluate(ui,`window.pipimao.saveScript(${JSON.stringify(config)})`);
    await evaluate(ui,`window.pipimao.startScript(${JSON.stringify(config)})`);
  }

    ui.close();runtime.close();ui=runtime=null;
    const samples=[],started=Date.now();
    device('shell','input','keyevent','3');device('shell','input','keyevent','223');
    try{
      while(Date.now()-started<(endurance?2400000:600000) && game.operations.length<ids.length*cycles){
        await delay(10000);
        const procs=device('shell','ps','-A','-o','USER,PID,NAME,TIME').split(/\r?\n/).map(l=>l.trim().split(/\s+/)).filter(row=>row[0]===uidName && (row[2]===appPackage || row[2].startsWith(appPackage+':')));
        let pssKiB=0,cpuSeconds=0,missingPss=false;
        for(const [,pid,,time] of procs){
          const text=device('shell','dumpsys','meminfo',pid);
          const match=/TOTAL PSS:\s*([\d,]+)/.exec(text);
          if(match)pssKiB+=Number(match[1].replaceAll(',',''));else missingPss=true;
          assert.match(time,/^\d+:\d+:\d+$/);cpuSeconds+=time.split(':').reduce((a,v)=>a*60+Number(v),0);
        }
        const byUser=ids.map((_,i)=>game.operations.filter(op=>op.user==='android-player-'+i).length);
        const asleep=/mWakefulness=Asleep/.test(device('shell','dumpsys','power'));
        samples.push({asleep,byUser,elapsedMs:Date.now()-started,actions:game.operations.length,pssKiB:missingPss||!procs.length?null:pssKiB,cpuSeconds,pids:procs.map(r=>r[1])});
        await fs.writeFile(path.join(out,'background-samples.json'),JSON.stringify(samples));
        console.log('background sample',JSON.stringify(samples.at(-1)));
        if(samples.length>=7 && samples.at(-7).actions===game.operations.length)break;
      }
    }finally{
      device('shell','input','keyevent','224');device('shell','input','keyevent','82');
      const pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
      ui=await connect(pages.find(p=>p.url.endsWith('/ui/index.html')).webSocketDebuggerUrl);
    }
    pages=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    runtime=await connect(pages.find(p=>p.url.endsWith('/runtime/index.html')).webSocketDebuggerUrl);
    const diagnostics=await evaluate(runtime,'pipimaoAndroidDiagnostics()');
    const runs=diagnostics.windows.filter(w=>ids.includes(w.id)).map(w=>({status:w.run?.status,message:w.run?.message,engine:w.engine}));
    await fs.writeFile(path.join(out,'background-runs.json'),JSON.stringify(runs));
    assert.equal(runs.length,ids.length);
    for(const run of runs){assert.equal(run.status,'completed');assert.equal(run.renders,0);}
    assert.equal(game.operations.length,ids.length*cycles);assert.equal(new Set(game.operations.map(o=>o.sid)).size,ids.length);
    assert.ok(samples.filter(s=>s.pssKiB!==null).length>=samples.length*.9,'PSS coverage');
    const firstAsleep=samples.findIndex(s=>s.asleep);
    assert.ok(firstAsleep>=0 && samples.slice(firstAsleep).every(s=>s.asleep));
    if(endurance)assert.ok(samples.at(-1).elapsedMs-samples[firstAsleep].elapsedMs>=1750000);
    assert.deepEqual(samples.at(-1).byUser,ids.map(()=>cycles));
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,cycles,samples}));console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='links'){
    const state=()=>evaluate(ui,'window.pipimao.getState()');
    const original=(await state()).activeId;
    try{
      const tab=await newTab(),count=(await state()).tabs.length;
      const url=game.origin+'/tap-link';
      assert.ok((await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(url)})`)).ok);
      await waitPage(url);website=await connectWebsite(url,'');
      const point=await evaluate(website,"(()=>{const r=document.querySelector('a').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      for(const type of ['mousePressed','mouseReleased'])await website.call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
      await waitPage(game.origin+'/tap-landed');
      await evaluate(website,"window.open('/tap-script','named');true");await waitPage(game.origin+'/tap-script');
      await evaluate(website,"(()=>{const f=document.createElement('form');f.target='_blank';f.method='post';f.action='/tap-post';f.innerHTML='<input name=answer value=42>';document.body.append(f);f.submit();return true})()");
      await waitPage(game.origin+'/tap-post');assert.equal(await evaluate(website,"document.title"),"POST OK");
      const result=await state();assert.equal(result.activeId,tab);assert.equal(result.tabs.length,count);
      await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,serial,sdk,sameWindowLink:true,windows:count}));console.log(out);
    }finally{await evaluate(ui,`window.pipimao.tab('activate',${JSON.stringify(original)})`).catch(error=>console.warn('恢复原窗口时提示',error.message));}
    return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='forms'){
    const tab=await newTab();
    async function go(url){
      const nav=await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(url)})`);
      assert.equal(nav.ok,true,JSON.stringify(nav));
      await waitPage(url);website??=await connectWebsite(url,'');
      return tab;
    }
    const cases=await checkAndroidFormControls({port,go,read:(_id,code)=>evaluate(website,code),url:game.origin,delay,out});
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,serial,sdk,cases},null,2));
    console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='editor'){
    await newTab();
    const editors=await checkAndroidEditors(port,out);
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,serial,sdk,editors},null,2));
    console.log(out);return;
  }
  if(process.env.PIPIMAO_ANDROID_MATRIX==='only'){
    assert.ok(initial.capabilities.isolated);
    const matrix=await runMatrixChecks();
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,serial,sdk,matrix},null,2));
    console.log(out);
    return;
  }
  const ocrImage=await evaluate(ui,"(()=>{const c=document.createElement('canvas');c.width=720;c.height=230;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,720,230);x.fillStyle='black';x.font='bold 64px sans-serif';x.fillText('TEST 1234',24,85);x.font='56px sans-serif';x.fillText('金币 98',24,180);return c.toDataURL('image/png')})()");
  const ocr=await nativeCall('ocr.recognize',{image:ocrImage});
  assert.equal(ocr.available,true,JSON.stringify(ocr));assert.match(ocr.text,/TEST\s*1234/i);assert.match(ocr.text,/98/);assert.ok(ocr.lines.some(line=>line.words.length>0));
  await fs.writeFile(path.join(out,'ocr-fixture.png'),Buffer.from(ocrImage.split(',')[1],'base64'));
  await fs.writeFile(path.join(out,'ocr-result.json'),JSON.stringify(ocr,null,2));
  const ids=[],cycles=10;
  for(let index=0;index<2;index++){
    ids.push(await newTab());
    const config=createDefaultScriptConfig();config.global={intervalMs:120,timeoutMs:15000,cycles:1,onError:'stop'};
    const range={mode:'page',after:'',before:''};
    const waitForBackground=createAdvancedStep('delay','wait-for-background');
    waitForBackground.params.durationMs=5000;
    config.steps=[waitForBackground,{...createNavigateUrlStep('navigate'),url:game.origin+'/login'},
      {...createSubmitFormStep('login'),text:'进入江湖',inputs:[{index:1,value:'android-player-'+index,secret:false,range},{index:2,value:'fixture-only-password',secret:true,range}]},
      {...createClickTextStep('earn'),text:'历练',repeat:cycles,verifyText:'金币：'}];
    await evaluate(ui,`window.pipimao.saveScript(${JSON.stringify(config)})`);
    await evaluate(ui,`window.pipimao.startScript(${JSON.stringify(config)})`);
  }
  // Detach DevTools while testing background work so attachment cannot keep timers alive.
  ui.close();runtime.close();ui=runtime=null;
  device('shell','input','keyevent','3');
  const deadline=Date.now()+90000;
  while(game.operations.length<ids.length*cycles&&Date.now()<deadline)await delay(100);
  pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  runtime=await connect(pages.find(p=>p.url.endsWith('/runtime/index.html')).webSocketDebuggerUrl);
  assert.equal(game.operations.length,ids.length*cycles,'both account scripts completed while app was in background');
  assert.equal(new Set(game.operations.map(op=>op.sid)).size,2,'website cookies belong to independent account processes');
  assert.equal(new Set(game.operations.map(op=>op.user)).size,2);
  let background;
  for(let i=0;i<100;i++){
    const diagnostics=await evaluate(runtime,'pipimaoAndroidDiagnostics()');
    background=diagnostics.windows.filter(w=>ids.includes(w.id));
    if(background.every(w=>w.run?.status==='completed'))break;
    await delay(50);
  }
  assert.equal(background.length,2);
  for(const window of background){
    assert.equal(window.run.status,'completed');assert.equal(window.engine,'browser');
  }
  runtime.close();runtime=null;
  openFromLauncher();
  pages=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  runtime=await connect(pages.find(p=>p.url.endsWith('/runtime/index.html')).webSocketDebuggerUrl);
  for(let i=0;i<100&&!ui;i++){
    const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    for(const page of targets.filter(p=>p.url.endsWith('/ui/index.html'))){
      let candidate;
      try{
        candidate=await connect(page.webSocketDebuggerUrl);
        if(await evaluate(candidate,"document.visibilityState==='visible' && typeof window.pipimao?.tab==='function'")){
          ui=candidate;break;
        }
      }catch{}finally{if(candidate!==ui)candidate?.close();}
    }
    if(!ui)await delay(100);
  }
  assert.ok(ui,'foreground UI bridge ready after Activity recreation');
  let final;
  for(let i=0;i<100;i++){
    final=await evaluate(runtime,'globalThis.pipimaoAndroidDiagnostics?.()');
    if(ids.every(id=>final?.windows.some(w=>w.id===id&&w.run?.status==='completed')))break;
    await delay(50);
  }
  assert.ok(final,'runtime ready after returning from launcher');
  for(const id of ids){const window=final.windows.find(w=>w.id===id);assert.equal(window.run.status,'completed',JSON.stringify(window.run));assert.equal(window.engine,'browser');}
  for(const id of ids){
    const before=game.operations.length;
    await evaluate(ui,`window.pipimao.tab('activate',${JSON.stringify(id)})`);
    const windowState=await evaluate(ui,'window.pipimao.getState()');
    assert.equal(windowState.activeId,id);
    const visiblePage=await connectWebsite(game.origin,'android-player-'+ids.indexOf(id));
    try{
      assert.match(await evaluate(visiblePage,'document.body.innerText'),/金币：10/);
      if(legacyTest){
        assert.equal(await evaluate(visiblePage,"localStorage.getItem('compat-profile')"),null);
        await evaluate(visiblePage,`localStorage.setItem('compat-profile',${JSON.stringify(id)})`);
      }
    }finally{visiblePage.close();}
    assert.equal(game.operations.length,before,'revealing the saved page cannot repeat the site action');
  }
  if(legacyTest){
    assert.equal(game.operations.length,cycles*2);
    for(const [i,id] of ids.entries()){
      await evaluate(ui,`window.pipimao.tab('activate',${JSON.stringify(id)})`);
      const accountPage=await connectWebsite(game.origin,'android-player-'+i);
      try{assert.equal(await evaluate(accountPage,"localStorage.getItem('compat-profile')"),id);}
      finally{accountPage.close();}
    }
    const result={passed:true,localStorageIsolated:true,provider:initial.capabilities.webViewVersion,sdk,independentProfiles:2,backgroundLogins:2,backgroundClicks:game.operations.length,crossPageRecorded:true,focusedInputFlushed:true,replayedSubmissions:compatSubmissions-1};
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result));console.log(out,result);return;
  }
  await evaluate(ui,"window.pipimao.find('金币')");
  let find;
  for(let i=0;i<100;i++){find=(await evaluate(ui,'window.pipimao.getState()')).find;if(find.matches>0)break;await delay(50);}
  assert.ok(find.active&&find.matches>0&&find.ordinal>0,JSON.stringify(find));
  await evaluate(ui,"window.pipimao.action('find-close')");assert.equal((await evaluate(ui,'window.pipimao.getState()')).find.active,false);
  website=await connectWebsite(game.origin,'android-player-1');
  const beforeDrawer=await evaluate(website,'({width:innerWidth,height:innerHeight})');
  await evaluate(ui,"document.querySelector('[data-testid=script-toggle]').click();true");
  for(let i=0;i<100;i++){if(await evaluate(ui,"document.querySelector('[data-testid=script-toggle]').getAttribute('aria-expanded')==='true'"))break;await delay(20);}
  await delay(500);
  const afterDrawer=await evaluate(website,'({width:innerWidth,height:innerHeight})');
  assert.deepEqual(afterDrawer,beforeDrawer,'the floating script drawer must not resize the website viewport');
  const overlay=spawnSync(adb,['-s',serial,'exec-out','screencap','-p'],{maxBuffer:16*1024*1024});
  if(overlay.status===0)await fs.writeFile(path.join(out,'android-drawer.png'),overlay.stdout);
  await evaluate(ui,"document.querySelector('[data-testid=script-toggle]').click();true");website.close();website=null;
  await delay(1000);
  const screenshot=spawnSync(adb,['-s',serial,'exec-out','screencap','-p'],{maxBuffer:16*1024*1024});
  if(screenshot.status===0)await fs.writeFile(path.join(out,'android-screen.png'),screenshot.stdout);

  openFromLauncher();
  // Native history and explicit refresh must preserve the original POST without a display replay.
  await closeTestWindows();
  await newTab();
  const postConfig=createDefaultScriptConfig();postConfig.global.intervalMs=0;postConfig.global.timeoutMs=15000;postConfig.global.onError='stop';
  postConfig.steps=[{...createNavigateUrlStep('post-form'),url:game.origin+'/post-form'},{...createSubmitFormStep('post'),text:'保存',inputs:[{index:1,value:'fixture',secret:false,range:{mode:'page',after:'',before:''}}]}];
  const postRun=await run(postConfig);assert.equal(postRun.status,'completed',JSON.stringify(postRun));
  const postCount=()=>game.requests.filter(r=>r.path==='/post-page'&&r.method==='POST').length;
  await waitPage(game.origin+'/post-page');
  assert.equal(postCount(),1,'displaying the POST response must not submit it again');
  await evaluate(ui,"window.pipimao.action('back')");await waitPage(game.origin+'/post-form');
  await evaluate(ui,"window.pipimao.action('forward')");await waitPage(game.origin+'/post-page');
  assert.equal(postCount(),1,'history restores the POST response without another submission');
  const reloadConfig=createDefaultScriptConfig();reloadConfig.global.intervalMs=0;reloadConfig.global.timeoutMs=15000;reloadConfig.steps=[createReloadPageStep('reload')];
  const reloadRun=await run(reloadConfig);assert.equal(reloadRun.status,'completed',JSON.stringify(reloadRun));
  assert.equal(postCount(),2,'explicit refresh submits the original POST exactly once');
  assert.equal(game.requests.filter(r=>r.path==='/post-page'&&r.method==='GET').length,0,'POST history must not turn into a GET');
  await closeTestWindows();
  const parent=await newTab();
  const spawnConfig=createDefaultScriptConfig();
  const spawnWindow=createAdvancedStep('new-window','open-child');
  const childName='后台窗口 '+randomUUID();
  spawnWindow.params={...spawnWindow.params,name:childName,url:game.origin+'/login',background:true,runNow:false};
  spawnConfig.steps=[spawnWindow];
  const spawnRun=await run(spawnConfig);
  assert.equal(spawnRun.status,'completed',JSON.stringify(spawnRun));
  const afterSpawn=await evaluate(ui,'window.pipimao.getState()');
  assert.equal(afterSpawn.activeId,parent,'opening a background window keeps the parent selected');
  const child=afterSpawn.tabs.find(tab=>tab.name===childName);
  assert.ok(child,'script created the named child window');
  created.push(child.id);
  assert.notEqual(child.profile,afterSpawn.tabs.find(tab=>tab.id===parent).profile);
  await evaluate(ui,`window.pipimao.tab('activate',${JSON.stringify(child.id)})`);
  await waitPage(game.origin+'/login');
  assert.equal((await evaluate(ui,'window.pipimao.getState()')).script.run,null);
  await closeTestWindows();
  const browserActions=[];
  if(!initial.capabilities.isolated){
    await newTab();const blocked=createDefaultScriptConfig();blocked.steps=[{...createNavigateUrlStep('must-not-navigate'),url:game.origin+'/dynamic'},createAdvancedStep('click-image','requires-isolation')];
    const before=game.requests.length,failed=await run(blocked);
    assert.equal(failed.status,'failed');assert.match(failed.message,/隔离执行/);assert.equal(game.requests.length,before,'known browser requirements fail before any preceding website action');
  }else{
    await newTab();
    const browserConfig=createDefaultScriptConfig();
    browserConfig.global.onError='stop';
    browserConfig.global.timeoutMs=15000;
    browserConfig.steps=[
      {...createNavigateUrlStep('open-dynamic'),url:game.origin+'/browser-actions'},
      {...createClickTextStep('reveal-link'),text:'展开',recognition:'dom',verifyText:'已展开'},
      createAdvancedStep('click-image','click-revealed-image'),
    ];
    const browserRun=await run(browserConfig);
    assert.equal(browserRun.status,'completed',JSON.stringify(browserRun));
    await waitPage(game.origin+'/browser-image-hit');
    for(const path of ['/browser-actions','/browser-image-hit']){
      assert.equal(game.requests.filter(r=>r.path===path).length,1,'browser action must visit '+path+' exactly once');
    }
    browserActions.push('dynamic-dom-click','click-image');
    website=await connectWebsite(game.origin,'图片目标');
    device('shell','run-as',appPackage,'mkdir','-p','files/scripts');
    const pluginPath=device('shell','run-as',appPackage,'pwd')+'/files/scripts/'+pluginFixtureName;
    const seed=spawnSync(adb,['-s',serial,'shell','-T','run-as',appPackage,'tee',pluginPath],{
      input:Buffer.from("await api.clickText({text:'插件操作'});"),timeout:5000,
    });
    assert.equal(seed.status,0,'write test plugin to the debug app library');
    const pluginConfig=createDefaultScriptConfig(),pluginStep=createAdvancedStep('run-plugin','plugin');
    pluginStep.params.filePath=pluginPath;
    pluginConfig.steps=[pluginStep];
    const pluginResult=await run(pluginConfig);
    assert.equal(pluginResult.status,'completed',JSON.stringify(pluginResult));
    assert.equal(await evaluate(website,"document.querySelector('#plugin').dataset.hit"),'1');
    browserActions.push('run-plugin');
    await evaluate(ui,"window.pipimao.recording('start')");
    const rect=await evaluate(website,"(()=>{const r=document.querySelector('#record').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
    for(const type of ['mousePressed','mouseReleased'])await website.call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...rect});
    assert.equal(await evaluate(website,"document.querySelector('#record').dataset.hit"),'1');
    const recordingId=(await evaluate(ui,'window.pipimao.getState()')).script.recording.id;
    await evaluate(ui,`window.pipimao.recording('finish',{id:${JSON.stringify(recordingId)}})`);
    const review=(await evaluate(ui,'window.pipimao.getState()')).script.recording;
    assert.ok(review.steps.some(step=>step.type==='click-text'&&step.text==='录制操作'),JSON.stringify(review));
    await evaluate(ui,`window.pipimao.recording('discard',{id:${JSON.stringify(recordingId)}})`);
    browserActions.push('record-dom-click');
    const codeConfig=createDefaultScriptConfig(),codeStep=createAdvancedStep('captcha','fixture-code');
    codeStep.params.ocr=false;codeConfig.steps=[codeStep];
    await evaluate(runtime,`(()=>{
      const receive=globalThis.pipimaoAndroidNativeReceive,frames=[];
      globalThis.pipimaoAndroidNativeReceive=message=>{
        if(typeof message.value==='string' && message.value.startsWith('data:image/png;base64,') && frames.length<2)frames.push(message.value);
        receive(message);
      };
      globalThis.takeTestReviewFrames=()=>{globalThis.pipimaoAndroidNativeReceive=receive;delete globalThis.takeTestReviewFrames;return frames};
    })()`);
    const started=await evaluate(ui,`window.pipimao.startScript(${JSON.stringify(codeConfig)})`);
    let codeState;
    for(let i=0;i<200;i++){codeState=await evaluate(ui,'window.pipimao.getState()');if(codeState.script.run?.status!=='running')break;await delay(50);}
    assert.equal(codeState.script.run?.status,'paused',JSON.stringify(codeState.script.run?.message));
    assert.ok(codeState.script.run.review?.image?.startsWith('data:image/png'));
    assert.equal(await evaluate(website,'document.querySelector("input").value'),'');
    await evaluate(ui,`window.pipimao.resumeScript(${JSON.stringify(codeState.activeId)},${JSON.stringify(started.id)},'1234')`);
    for(let i=0;i<200;i++){codeState=await evaluate(ui,'window.pipimao.getState()');if(!['running','paused'].includes(codeState.script.run?.status))break;await delay(50);}
    const frames=await evaluate(runtime,'takeTestReviewFrames()');
    for(const [index,frame] of frames.entries())await fs.writeFile(path.join(out,'review-frame-'+index+'.png'),Buffer.from(frame.split(',')[1],'base64'));
    assert.equal(codeState.script.run.status,'completed',JSON.stringify(codeState.script.run));
    assert.equal(frames.length,2,'preview and confirmation both captured');
    const darkPixels=await evaluate(ui,`(async()=>{
      const img=new Image();img.src=${JSON.stringify(frames[0])};await img.decode();
      const c=document.createElement('canvas');c.width=img.width;c.height=img.height;
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
      const data=ctx.getImageData(0,0,c.width,c.height).data;
      let ink=0;for(let i=0;i<data.length;i+=4)if(data[i]<80 && data[i+1]<80 && data[i+2]<80 && data[i+3]>200)ink++;
      return ink;
    })()`);
    assert.ok(darkPixels>100,'the numeric image preview must actually contain its dark glyphs');
    assert.equal(await evaluate(website,'document.querySelector("input").value'),'1234');
    browserActions.push('captcha-image-review');
    website.close();website=null;
    if(process.env.PIPIMAO_ANDROID_OCR_CANVAS!=='0'){
      await checkCanvasOcr();
      browserActions.push('ocr-canvas-click');
    }
    if(testEgret){
      await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(game.origin+'/egret')})`);
      await waitPage(game.origin+'/egret');
      website=await connectWebsite(game.origin,'Egret适配测试');
      for(let i=0;i<200;i++){if(await evaluate(website,'Boolean(window.refs?.second)'))break;await delay(50);}
      const egretConfig=createDefaultScriptConfig();
      egretConfig.steps=[{...createClickTextStep('egret-hit'),text:'重复目标',index:2,recognition:'egret'}];
      const egretResult=await run(egretConfig);
      assert.equal(egretResult.status,'completed',JSON.stringify(egretResult));
      assert.deepEqual(await evaluate(website,'window.hits'),['second']);
      browserActions.push('egret-canvas-click');
      website.close();website=null;
    }
  }
  await closeTestWindows();
  const closed=await newTab();
  const nav=await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(game.origin+'/login')})`);
  assert.equal(nav.ok,true,JSON.stringify(nav));
  await waitPage(game.origin+'/login');
  const closedState=await evaluate(ui,'window.pipimao.getState()'),closedProfile=closedState.tabs.find(t=>t.id===closed).profile;
  await evaluate(ui,`window.pipimao.tab('close',${JSON.stringify(closed)})`);
  await evaluate(ui,"window.pipimao.action('reopen-tab')");await waitPage(game.origin+'/login');
  const reopened=await evaluate(ui,'window.pipimao.getState()');created.push(reopened.activeId);
  assert.notEqual(reopened.activeId,closed);assert.equal(reopened.tabs.find(t=>t.id===reopened.activeId).profile,closedProfile);assert.equal(reopened.script.run,null,'reopening window definitions does not restart its scripts');
  const height=await evaluate(ui,'innerHeight');await evaluate(ui,"window.pipimao.action('fullscreen')");await delay(400);const fullHeight=await evaluate(ui,'innerHeight');assert.ok(fullHeight>=height);await evaluate(ui,"window.pipimao.action('fullscreen')");
  const previousSettings=(await evaluate(ui,'window.pipimao.getState()')).settings;
  await evaluate(ui,"window.pipimao.settings({askDownload:false})");
  await evaluate(ui,"window.pipimao.action('reload')");await delay(200);
  await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(game.origin+'/download-entry')})`);
  const fileName='pipimao-download-'+randomUUID()+'.bin',fileUrl=game.origin+'/download-file?name='+fileName;
  await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(fileUrl)})`);
  const offered=await waitDownload(null,d=>d.name===fileName);
  assert.equal(game.downloadRequests.length,1,'legacy WebView must not repeat the file request before confirmation');
  await acceptDownload();
  await acceptLocalStorageIfExpected();
  const progressing=await waitDownload(offered.id,d=>d.status==='progressing'&&d.received>0);
  await evaluate(ui,`window.pipimao.download(${JSON.stringify(offered.id)},'pause')`);
  const paused=await waitDownload(offered.id,d=>d.status==='paused');assert.ok(paused.received>=progressing.received);
  await evaluate(ui,`window.pipimao.download(${JSON.stringify(offered.id)},'resume')`);
  const completed=await waitDownload(offered.id,d=>d.status==='completed');assert.equal(completed.received,game.downloadBytes.length);
  assert.ok(game.downloadRequests.some(r=>r.range==='bytes='+paused.received+'-'&&r.ifRange==='"pipimao-v1"'));
  assert.ok(game.downloadRequests.every(r=>r.cookie.includes('downloadToken=fixture')));
  const deviceUser=device('shell','am','get-current-user');
  assert.match(completed.path,/^content:\/\//);
  const downloaded=readDownloadedFile(completed.path,completed.name,(await evaluate(ui,'window.pipimao.getState()')).settings.downloadPath);
  assert.equal(downloaded.status,0,downloaded.stderr?.toString());
  assert.equal(downloaded.stdout.length,game.downloadBytes.length,'read the completed MediaStore item');
  const fileHash=createHash('sha256').update(downloaded.stdout).digest('hex');assert.equal(fileHash,createHash('sha256').update(game.downloadBytes).digest('hex'),'resumed file bytes must match exactly');
  await evaluate(ui,`window.pipimao.download(${JSON.stringify(offered.id)},'remove')`);
  await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(game.origin+'/download-entry')})`);
  const cancelName='pipimao-cancel-'+randomUUID()+'.bin';
  await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(game.origin+'/download-file?name='+cancelName)})`);
  const cancelOffer=await waitDownload(null,d=>d.name===cancelName);await acceptDownload();await acceptLocalStorageIfExpected();
  await waitDownload(cancelOffer.id,d=>d.status==='progressing'&&d.received>0);
  await evaluate(ui,`window.pipimao.download(${JSON.stringify(cancelOffer.id)},'pause')`);await waitDownload(cancelOffer.id,d=>d.status==='paused');
  await evaluate(ui,`window.pipimao.download(${JSON.stringify(cancelOffer.id)},'cancel')`);const cancelled=await waitDownload(cancelOffer.id,d=>d.status==='cancelled');
  if(new URL(cancelled.path).hostname===appPackage+'.downloads'){
    const name=decodeURIComponent(new URL(cancelled.path).pathname.split('/').pop());assert.match(name,/^download-[a-zA-Z0-9_-]+\.bin$/);
    assert.equal(device('shell','run-as',appPackage,'test','!','-e','files/downloads/'+name),'','cancelled app-local partial must be deleted');
  }
  assert.equal(device('shell','test','!','-e','/storage/emulated/0/Download/皮皮猫/'+cancelName),'','cancelled owned partial must be removed');
  await evaluate(ui,`window.pipimao.download(${JSON.stringify(cancelOffer.id)},'remove')`);
  await evaluate(ui,`window.pipimao.navigate(${JSON.stringify(game.origin+'/download-entry')})`);
  website=await connectWebsite(game.origin,'下载测试');
  const downloadCount=(await evaluate(ui,'window.pipimao.getState()')).downloads.length;
  await evaluate(website,'document.querySelector("form").requestSubmit();true');
  for(let i=0;i<100&&!game.requests.some(r=>r.path==='/download-post');i++)await delay(50);
  await delay(500);
  assert.equal(game.requests.filter(r=>r.path==='/download-post'&&r.method==='POST').length,1);
  assert.equal(game.requests.filter(r=>r.path==='/download-post'&&r.method!=='POST').length,0,'POST download must never become a GET');
  const rejected=(await evaluate(ui,'window.pipimao.getState()'));assert.equal(rejected.downloads.length,downloadCount);assert.match(rejected.notice,/不能安全重发/);
  website.close();website=null;
  await evaluate(ui,`window.pipimao.settings(${JSON.stringify(previousSettings)})`);
  const scriptTypes=await checkAndroidScriptTypes({
    game,run,newTab,delay,ui:expression=>evaluate(ui,expression),
    writeFile(name,contents){
      device('shell','run-as',appPackage,'mkdir','-p','files/scripts');
      const file=device('shell','run-as',appPackage,'pwd')+'/files/scripts/'+name;
      const seed=spawnSync(adb,['-s',serial,'shell','-T','run-as',appPackage,'tee',file],{input:Buffer.from(contents),timeout:5000});
      assert.equal(seed.status,0,'write test script to app library');
      return file;
    },
    removeFile:name=>device('shell','run-as',appPackage,'rm','-f','files/scripts/'+name),
  });
  Object.assign(scriptTypes,{
    'navigate-url':'两个独立窗口到达测试站',
    'submit-form':'表单 POST 只提交一次，前进后退不重发',
    'click-text':'两个独立账号后台各完成十次操作',
    'reload-page':'显式刷新原 POST 一次',
    'new-window':'脚本新建独立账号后台窗口',
  });
  await closeTestWindows();
  if(initial.capabilities.isolated){
    const {scrolledCropPixels,...verifiedTypes}=await checkVision();
    assert.equal(scrolledCropPixels,true);
    Object.assign(scriptTypes,verifiedTypes);
  }
  for(const [scenario,type] of [['click-image','click-image'],['run-plugin','run-plugin'],['captcha-image-review','captcha']]){
    if(browserActions.includes(scenario))scriptTypes[type]=scenario;
  }
  if(initial.capabilities.isolated){
    await exerciseAiUi((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),game.origin);
    await exerciseAiPage((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),game.origin,async code=>nativeCall('web.execute',{id:(await evaluate(ui,'window.pipimao.getState()')).activeId,world:'page',code}));
    await exerciseItemHooks((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),writeHookFile);
    scriptTypes['ai-page-operation']='真实模型协议模拟、DOM填写点击、截图输入、停止及非法指令拦截';
  }
  const legacy=initial.capabilities.isolated?await exerciseLegacy((fn,arg)=>evaluate(ui,'('+fn.toString()+')('+JSON.stringify(arg)+')'),game.origin):null;
  if(initial.capabilities.isolated)assert.deepEqual(Object.keys(scriptTypes).sort(),Object.keys(scriptRoutes).sort());
  const result={passed:true,scenario:'two local WebView account windows with DevTools detached and app in background',serial,sdk,capabilities:initial.capabilities,
    windows:ids.length,operations:game.operations.filter(op=>op.kind==='earn').length,requests:game.requests.length,profiles:new Set(final.windows.filter(w=>ids.includes(w.id)).map(w=>w.profile)).size,
    uiEntry:'src/renderer/main.tsx',browserTypesVerified:initial.capabilities.isolated && Object.keys(scriptTypes).length===Object.keys(scriptRoutes).length,postHistoryAndReload:true,ocr:{available:ocr.available,engine:ocr.engine},find,reopenWithoutAutostart:true,fullscreen:{height,fullHeight},download:{confirmedGet:true,resumed:true,cancelledPartialRemoved:true,postNotReplayed:true,bytes:completed.received,sha256:fileHash,requests:game.downloadRequests},drawerViewport:{before:beforeDrawer,after:afterDrawer},scriptCreatedIndependentBackgroundWindow:true};

  result.backgroundPages=background.map(w=>({engine:w.engine,shownGold:cycles}));
  result.browserActions=browserActions;
  result.scriptTypes=scriptTypes;
  result.legacy=legacy;
  result.webView=device('shell','dumpsys','webviewupdate').split(/\r?\n/).find(line=>line.includes('Current WebView package'))?.trim();
  result.details='scriptTypes records one verified scenario per listed type. Configuration and load checks are reported separately. System printing requires an installed print spooler.';
  if(process.env.PIPIMAO_ANDROID_MATRIX==='1'){
    await fs.writeFile(path.join(out,'smoke.json'),JSON.stringify(result,null,2));
    await closeTestWindows();
    result.matrix=await runMatrixChecks();
  }
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));console.log(out);
}catch(error){
  const diagnostics={passed:false,error:error.stack,requests:game.requests,operations:game.operations};
  if(ui)try{diagnostics.ui=await evaluate(ui,'window.pipimao.getState().then(s=>({notice:s.notice,downloadPath:s.settings.downloadPath,downloads:s.downloads}))');}catch{}
  if(runtime)try{diagnostics.runtime=await evaluate(runtime,'typeof pipimaoAndroidDiagnostics===\'function\'?pipimaoAndroidDiagnostics():null');}catch{}
  await fs.writeFile(path.join(out,'failure.json'),JSON.stringify(diagnostics,null,2));
  throw error;
}finally{
  if(runtime)try{await evaluate(runtime,'globalThis.takeTestReviewFrames?.();true');}catch{}
  try{device('shell','run-as',appPackage,'rm','-f','files/scripts/'+pluginFixtureName);}catch{}
  try{device('shell','run-as',appPackage,'rm','-f','files/scripts/'+hookFixtureName);}catch{}
  if(ui)for(const id of created)try{await evaluate(ui,`window.pipimao.tab('close',${JSON.stringify(id)})`);}catch{}
  ui?.close();runtime?.close();website?.close();if(port)try{device('forward','--remove','tcp:'+port);}catch{}
  for(const forwarded of extraForwards)try{device('forward','--remove','tcp:'+forwarded);}catch{}
  try{device('reverse','--remove','tcp:'+new URL(game.origin).port);}catch{}
  await game.close();
}
}
await verify();
