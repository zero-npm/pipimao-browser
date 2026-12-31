import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createDefaultScriptConfig,createClickTextStep,createNavigateUrlStep} from '../src/shared/scripts.ts';

const serial=process.env.PIPIMAO_ANDROID_SERIAL,regression=process.env.PIPIMAO_TEST_APK,release=process.argv[2];
if(!serial || !regression || !release)throw Error('Specify the test device, regression APK and QA-signed release APK');
const pkg='cn.woodhxxy.pipimao',component=pkg+'/.MainActivity',wait=ms=>new Promise(r=>setTimeout(r,ms));
const out=path.resolve('test-results/android-release',new Date().toISOString().replace(/[:.]/g,'-'));
await fs.mkdir(out,{recursive:true});
function adb(...args){
  const r=spawnSync(process.env.PIPIMAO_ADB||'adb',['-s',serial,...args],{encoding:'utf8',timeout:60000});
  if(r.error||r.status!==0)throw r.error||Error(r.stderr||r.stdout);
  return r.stdout.trim();
}
async function until(work,label){
  const end=Date.now()+30000;let last;
  do{try{const value=await work();if(value)return value;}catch(e){last=e;}await wait(250);}while(Date.now()<end);
  throw Error(label+': '+(last?.message||'timed out'));
}
async function debugUI(){
  const pid=adb('shell','pidof',pkg);
  const port=adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);
  try{
    const target=await until(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(p=>p.url.endsWith('/ui/index.html')),'regression WebView');
    const ws=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    let id=0;
    return {eval:expression=>new Promise((resolve,reject)=>{
      const sequence=++id;
      const timer=setTimeout(()=>reject(Error('regression fixture setup timed out')),30000);
      ws.onmessage=e=>{
        const msg=JSON.parse(e.data);if(msg.id!==sequence)return;clearTimeout(timer);
        if(msg.result?.exceptionDetails||msg.error)reject(Error(msg.result?.exceptionDetails?.exception?.description||msg.error.message));
        else resolve(msg.result.result.value);
      };
      ws.send(JSON.stringify({method:'Runtime.evaluate',id:sequence,params:{expression,returnByValue:true,awaitPromise:true}}));
    }),close(){ws.close();adb('forward','--remove','tcp:'+port);}};
  }catch(error){adb('forward','--remove','tcp:'+port);throw error;}
}
async function tap(label){
  const box=await until(()=>{
    const xml=adb('exec-out','uiautomator','dump','/dev/tty');
    const node=xml.match(/<node\b[^>]+>/g)?.find(n=>n.includes('text="'+label+'"')||n.includes('content-desc="'+label+'"'));
    const bounds=node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    return bounds && [Math.floor((+bounds[1]+ +bounds[3])/2),Math.floor((+bounds[2]+ +bounds[4])/2)];
  },label);
  adb('shell','input','tap',...box.map(String));
}
let starts=0,hits=0;
const server=http.createServer((req,res)=>{
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8','Connection':'close'});
  if(req.url==='/start'){starts++;res.end('<title>入口</title><a href="/done">领取测试奖励</a>');}
  else {if(req.url==='/done')hits++;res.end('<title>完成</title><p>完成</p>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port,reverse='tcp:'+port;
const launch=()=>adb('shell','am','start','-W','-n',component);
let ui,previous,testId,added=false;
try{
  adb('reverse','--no-rebind',reverse,reverse);added=true;
  adb('install','-r',regression);launch();ui=await debugUI();
  previous=await ui.eval('window.pipimao.getState().then(s=>({id:s.activeId,restore:s.settings.restoreTabs}))');
  const cfg=createDefaultScriptConfig();cfg.global.cycles=1;cfg.global.intervalMs=100;
  cfg.steps=[{...createNavigateUrlStep('open'),url:'http://127.0.0.1:'+port+'/start'},{...createClickTextStep('claim'),text:'领取测试奖励'}];
  await ui.eval('window.pipimao.settings({restoreTabs:true})');
  await ui.eval("window.pipimao.action('new-tab')");
  testId=await ui.eval('window.pipimao.getState().then(s=>s.activeId)');
  await ui.eval('window.pipimao.saveScript('+JSON.stringify(cfg)+')');
  await wait(1200);
  ui.close();ui=null;
  adb('install','-r',release);launch();
  const flags=adb('shell','dumpsys','package',pkg).split(/\r?\n/).find(line=>/^\s*flags=\[/.test(line));
  assert.ok(flags && !flags.includes('DEBUGGABLE'),'release must disable debugging');
  await tap('展开脚本配置');
  assert.equal(starts,0,'restoring a window must not run the saved script');
  await tap('开始运行');await until(()=>hits===1,'release script destination');
  assert.equal(starts,1);assert.equal(hits,1);
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,serial,debuggable:false,restoredWithoutAutostart:true,requests:{starts,hits},apkSha256:createHash('sha256').update(await fs.readFile(release)).digest('hex')},null,2));
  console.log('PASS non-debuggable R8 release restored the window and ran its saved navigation and text-click script on manual start; '+out);
} finally {
  ui?.close();
  try{
    if(previous){
      adb('install','-r',regression);launch();const cleanup=await debugUI();
      try{
        if(testId)await cleanup.eval("window.pipimao.tab('close',"+JSON.stringify(testId)+")");
        await cleanup.eval("window.pipimao.tab('activate',"+JSON.stringify(previous.id)+")");
        await cleanup.eval('window.pipimao.settings({restoreTabs:'+previous.restore+'})');
        await wait(500);
      }finally{cleanup.close();}
      adb('install','-r',release);launch();
    }
  }finally{
    if(added)adb('reverse','--remove',reverse);
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
}
