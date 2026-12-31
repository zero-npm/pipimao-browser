import {checkTemplatePng} from '../../src/shared/template-png.mjs';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {_electron as electron} from 'playwright-core';
import {WebSocketServer,WebSocket} from 'ws';
import {body,json,equal,until,sleep} from './http-utils.mjs';
import {ViewerResources} from './viewer-resources.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const data='/home/pwuser/data',userData=path.join(data,'electron'),width=420,height=820;
const token=process.env.PIPIMAO_TOKEN;
if(!token||token.length<32)throw Error('Missing worker credential');
const children=[],connections=new Set();let app,page,ready=false,closing=false,queue=Promise.resolve();
const enqueue=fn=>{const result=queue.then(fn);queue=result.catch(()=>{});return result;};
const runFile=promisify(execFile);
const optimized=process.env.PIPIMAO_RESOURCE_OPTIMIZE!=='0';
let viewerBytesSent=0,viewerDisconnects=0;
let metaCache,metaPending;
async function observe(value){if(app)await app.evaluate(({app},observed)=>app.emit('pipimao:cloud-observed',null,observed),value);}
async function startVnc(){
  const vnc=child('x11vnc',['-display',':99','-listen','127.0.0.1','-rfbport','5900','-forever','-shared','-nopw','-noxdamage','-repeat','-nonap','-sb','0','-wait','12','-defer','6','-wait_ui','2','-setdefer','0','-quiet']);
  try{await until(()=>new Promise((resolve,reject)=>{const s=net.connect(5900,'127.0.0.1',()=>{s.destroy();resolve(true);});s.on('error',reject);}));return vnc;}
  catch(error){vnc.kill();throw error;}
}
const viewing=new ViewerResources({start:startVnc,stop:async child=>{if(child.exitCode===null&&child.signalCode===null){await new Promise(resolve=>{child.once('exit',resolve);child.kill();});}},observe});
async function metadata(){
  if(!optimized)return geometry();
  if(metaCache&&Date.now()-metaCache.time<150)return metaCache.value;
  if(!metaPending)metaPending=geometry().then(value=>{metaCache={time:Date.now(),value};return value;}).finally(()=>{metaPending=null;});
  return metaPending;
}
let selectedEditor=null;
async function inputFocusedAt(point,receipt){return app.evaluate(async({BrowserWindow,webContents},{point,receipt})=>{
  const win=BrowserWindow.getAllWindows().find(w=>w.isVisible()),focused=webContents.getFocusedWebContents();if(!win||!focused)return false;
  let origin=focused.id===win.webContents.id?{x:0,y:0}:null;
  function walk(parent,x,y){for(const v of parent.children)if(v.getVisible()){const b=v.getBounds(),left=x+b.x,top=y+b.y;if(focused.id===v.webContents?.id)origin={x:left,y:top};walk(v,left,top);}}
  walk(win.contentView,0,0);if(!origin)return false;
  const zoom=focused.getZoomFactor(),p={x:(point.x-origin.x)/zoom,y:(point.y-origin.y)/zoom};
  const found=await focused.executeJavaScriptInIsolatedWorld(1314,[{code:`(()=>{
    const field=document.activeElement,point=${JSON.stringify(p)};
    if(!field?.matches('input,textarea,[contenteditable="true"]') || field.disabled || field.readOnly ||
       !field.contains(document.elementFromPoint(point.x,point.y)))return false;
    globalThis.pipimaoSelectedEditor={field,point,receipt:${JSON.stringify(receipt)}};
    return true;
  })()`}]);
  return found?focused.id:false;
},{point,receipt});}
function child(command,args,extra={}){
  const processChild=spawn(command,args,{env:process.env,stdio:['ignore','pipe','pipe'],...extra});children.push(processChild);
  processChild.stderr.on('data',chunk=>{const line=chunk.toString();if(/FATAL|Error|failed/i.test(line))console.error(command+': '+line.trim().slice(0,500));});
  processChild.stdout.resume();processChild.on('error',error=>console.error(command+': '+error.message));
  processChild.once('exit',()=>{const index=children.indexOf(processChild);if(index>=0)children.splice(index,1);if(viewing.resource===processChild)viewing.resource=null;});
  return processChild;
}
async function geometry(){
  if(!app)return{width,height,inputs:[]};
  const inputs=await app.evaluate(async({BrowserWindow})=>{
    const win=BrowserWindow.getAllWindows().find(w=>w.isVisible());if(!win)return[];
    const surfaces=[{contents:win.webContents,x:0,y:0,clip:{x:0,y:0,width:420,height:820}}];
    function walk(parent,x,y,clip){for(const v of parent.children)if(v.getVisible()){
      const b=v.getBounds(),left=x+b.x,top=y+b.y;
      const cut={x:Math.max(clip.x,left),y:Math.max(clip.y,top),width:Math.min(clip.x+clip.width,left+b.width)-Math.max(clip.x,left),height:Math.min(clip.y+clip.height,top+b.height)-Math.max(clip.y,top)};
      if(cut.width<=0||cut.height<=0)continue;
      if(v.webContents&&!v.webContents.isDestroyed())surfaces.push({contents:v.webContents,x:left,y:top,clip:cut});
      walk(v,left,top,cut);
    }}
    walk(win.contentView,0,0,{x:0,y:0,width:420,height:820});
    const found=[];
    for(const s of surfaces){
      try{
        const fields=await s.contents.executeJavaScriptInIsolatedWorld(1314,[{code:`(()=>{
          const bounds=e=>{const {x,y,width,height}=e.getBoundingClientRect();return {x,y,width,height};};
          const results=[];
          for(const e of document.querySelectorAll('input,textarea,[contenteditable="true"]')){
            if(e.disabled||e.readOnly||(e.matches('input')&&!['text','search','url','email','password','tel','number'].includes(e.type)))continue;
            const rect=bounds(e);
            if(rect.width>0&&rect.height>0&&getComputedStyle(e).visibility==='visible')results.push(rect);
          }
          if(${s.contents===win.webContents}){
            const picker=document.querySelector('input[type=file][data-vision-picker]:enabled'),copy=document.querySelector('button[data-copy-contact]');
            if(picker)results.push({...bounds(picker),picker:picker.dataset.visionPicker});
            const scriptPicker=document.querySelector('input[type=file][data-script-picker]:enabled');
            if(scriptPicker)results.push({...bounds(scriptPicker),scriptPicker:scriptPicker.dataset.scriptPicker});
            if(copy)results.push({...bounds(copy),copy:copy.dataset.copyContact});
          }
          return results;
        })()`}]);
        const zoom=s.contents.getZoomFactor();
        for(const f of fields){const left=s.x+f.x*zoom,top=s.y+f.y*zoom,x=Math.max(left,s.clip.x),y=Math.max(top,s.clip.y);found.push({x,y,...(f.picker?{picker:f.picker}:{}),...(f.scriptPicker?{scriptPicker:f.scriptPicker}:{}),...(f.copy?{copy:f.copy}:{}),width:Math.min(left+f.width*zoom,s.clip.x+s.clip.width)-x,height:Math.min(top+f.height*zoom,s.clip.y+s.clip.height)-y});}
      }catch{}
    }
    return found.filter(r=>r.x>=0&&r.y>=0&&r.width>0&&r.height>0&&r.x+r.width<=420.5&&r.y<820&&r.height<400).slice(0,40);
  });
  return{width,height,inputs};
}
const server=http.createServer((request,response)=>{void handle(request,response).catch(error=>json(response,400,{error:error.message.slice(0,300)}));});
async function handle(request,response){
  if(request.url==='/healthz'){json(response,ready?200:503,{ready});return;}
  if(!equal(request.headers.authorization,'Bearer '+token)){json(response,403,{error:'Forbidden'});return;}
  if(!ready){json(response,503,{error:'应用正在启动'});return;}
  if(request.url==='/internal/stop-scripts' && request.method==='POST'){
    await page.evaluate(async()=>{const state=await window.pipimao.getState();for(const t of state.tabs)await window.pipimao.stopScript(t.id);});
    json(response,200,{ok:true});return;
  }
  if(request.url==='/internal/meta'){json(response,200,await metadata());return;}
  if(request.method==='POST'&&request.url==='/internal/scripts'){
    const input=await body(request,6*1024*1024);
    if(!/^[a-f0-9-]{36}$/.test(input.picker)||!Array.isArray(input.files)||input.files.length<1||input.files.length>32)throw Error('脚本选择请求无效');
    let size=0;const names=new Set(),files=input.files.map(file=>{
      if(typeof file.name!=='string'||file.name.length>200||/[\\/\u0000-\u001f]/.test(file.name)||! /\.(?:zds|json|txt|js|zdjs|zip)$/i.test(file.name)||names.has(file.name.toLowerCase())||typeof file.base64!=='string'||file.base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(file.base64))throw Error('上传脚本文件无效');
      names.add(file.name.toLowerCase());const buffer=Buffer.from(file.base64,'base64');size+=buffer.length;if(size>4*1024*1024)throw Error('脚本文件合计不能超过4 MiB');return{name:file.name,mimeType:'application/octet-stream',buffer};
    });
    const picker=page.locator('input[type=file][data-script-picker="'+input.picker+'"]');if(!await picker.isVisible()||!await picker.isEnabled())throw Error('转换窗口已变化');
    await picker.setInputFiles(files,{timeout:3000});json(response,200,{ok:true});return;
  }
  if(request.method==='POST' && request.url==='/internal/template'){
    const input=await body(request,710000);
    if(!/^[a-f0-9-]{36}$/.test(input.picker)||typeof input.png!=='string'||input.png.length>699052)throw Error('模板请求无效');
    const buffer=Buffer.from(input.png,'base64');
    checkTemplatePng(buffer);
    const picker=page.locator('input[type=file][data-vision-picker="'+input.picker+'"]');
    if(!await picker.isVisible()||!await picker.isEnabled())throw Error('脚本编辑窗口已变化');
    await picker.setInputFiles({name:'template.png',mimeType:'image/png',buffer},{timeout:2000});
    json(response,200,{ok:true});return;
  }
  if(request.url==='/internal/text'&&request.method==='POST'){
    const input=await body(request,24000);
    if(typeof input.text!=='string'||input.text.length>5000)throw Error('输入过长');
    await enqueue(async()=>{
      if(input.target!==undefined && (!selectedEditor || selectedEditor.receipt!==input.target))throw Error('输入框已变化，请重新选择');
      const target=input.target===undefined?null:selectedEditor;
      await app.evaluate(async({webContents,BrowserWindow},{text,target})=>{
        const contents=target?webContents.fromId(target.id):webContents.getFocusedWebContents();
        if(!contents)throw Error('请先选择输入框');
        if(target){
          const visible=(view)=>view.getVisible() && (view.webContents?.id===contents.id || view.children.some(visible));
          if(!BrowserWindow.getAllWindows().some(w=>w.isVisible() && (w.webContents.id===contents.id || visible(w.contentView))))
            throw Error('输入框已隐藏，请重新选择');
          contents.focus();
        }
        // Apply the committed IME text to the focused DOM editor at its current
        // selection. Chromium dispatches its normal editing/input events.
        const inserted=await contents.executeJavaScriptInIsolatedWorld(1314,[{code:`(()=>{
          const receipt=${JSON.stringify(target?.receipt ?? null)},saved=globalThis.pipimaoSelectedEditor;
          const field=receipt?saved?.field:document.activeElement;
          if(receipt){
            if(saved?.receipt!==receipt || !field?.isConnected)return false;
            const box=field.getBoundingClientRect();
            const hit=(x,y)=>field.contains(document.elementFromPoint(x,y));
            if(!hit(saved.point.x,saved.point.y) && !hit(box.left+box.width/2,box.top+box.height/2))return false;
          }
          if(!field?.matches('input,textarea,[contenteditable="true"]'))return null;
          if(field.disabled||field.readOnly)return false;
          if(receipt && document.activeElement!==field)field.focus({preventScroll:true});
          if(document.activeElement!==field)return false;
          return document.execCommand('insertText',false,${JSON.stringify(text)});
        })()`}]);
        if(inserted===false)throw Error('当前输入框无法编辑');
        if(inserted===null)await contents.insertText(text);
      },{text:input.text,target});
    });
    metaCache=null;
    json(response,200,{ok:true});return;
  }
  if(request.url==='/internal/focus'&&request.method==='POST'){
    const input=await body(request,2000);
    if(!Number.isFinite(input.x)||!Number.isFinite(input.y)||input.x<0||input.y<0||input.x>width||input.y>height)throw Error('Invalid point');
    const receipt=crypto.randomUUID();
    await enqueue(async()=>{
      selectedEditor=null;
      await runFile('xdotool',['mousemove',String(Math.round(input.x)),String(Math.round(input.y)),'mousedown','1','mouseup','1'],{timeout:3000});
      selectedEditor={id:await until(()=>inputFocusedAt(input,receipt),3000),receipt};
    });
    metaCache=null;
    json(response,200,{ok:true,target:receipt});return;
  }
  // This endpoint exists only in the isolated test project. The portal never exposes it normally.
  if(process.env.PIPIMAO_TEST_MODE==='1'&&request.url==='/internal/test'&&request.method==='POST'){
    const input=await body(request);
    const result=await enqueue(async()=>{
      if(input.action==='screenshot')return app.evaluate(async({BrowserWindow})=>(await BrowserWindow.getAllWindows()[0].capturePage()).toDataURL());
      if(input.action==='markup')return page.evaluate(()=>({html:document.querySelector('#root').innerHTML,sidebar:!!document.querySelector('.windows-panel'),title:document.title}));
      if(input.action==='state')return page.evaluate(()=>window.pipimao.getState());
      if(input.action==='fixture-focus-button')return app.evaluate(async({webContents})=>{
        const fixture=webContents.getAllWebContents().find(c=>c.getURL()==='http://demo.pipimao.test/?id=A2');
        return fixture.executeJavaScript("document.querySelector('#tick').focus(); document.activeElement.id");
      });
      if(input.action==='test-window-template')return page.evaluate(async id=>{
        const account=await window.pipimao.account('sync');
        const before=await window.pipimao.getState();
        await window.pipimao.accountScript({owner:account.scriptOwner,action:'open-window',id});
        const after=await window.pipimao.getState();
        const child=after.tabs.find(tab=>!before.tabs.some(old=>old.id===tab.id));
        return {child,original:before.activeId,active:after.activeId,previousProfiles:before.tabs.map(tab=>tab.profile)};
      },input.id);
      if(input.action==='test-account-script')return page.evaluate(async id=>{
        const account=await window.pipimao.account('sync');
        if(!id)return account.scripts;
        const before=await window.pipimao.getState();
        await window.pipimao.accountScript({owner:account.scriptOwner,action:'load',id});
        const after=await window.pipimao.getState();
        return {before:before.script.config,config:after.script.config,run:after.script.run};
      },input.id);
      if(input.action==='synced-history')return page.evaluate(async()=>{
        await window.pipimao.account('sync');
        return window.pipimao.library('history','list');
      });
      if(input.action==='synced-bookmarks')return page.evaluate(async()=>{
        await window.pipimao.account('sync');
        return window.pipimao.library('bookmarks','list');
      });
      if(input.action==='remove-bookmark')return page.evaluate(async id=>{
        await window.pipimao.library('bookmarks','remove',{id});
        await window.pipimao.account('sync');
        return window.pipimao.library('bookmarks','list');
      },input.id);
      if(input.action==='ui-motion')return app.evaluate(async({BrowserWindow,webContents})=>{const win=BrowserWindow.getAllWindows()[0],own=[win.webContents,...webContents.getAllWebContents().filter(c=>c.getTitle()==='脚本悬浮按钮')];return Promise.all(own.map(c=>c.executeJavaScript('document.getAnimations().map(a=>a.playState)')));});
      if(input.action==='diagnostics')return app.evaluate(async({app})=>{let gpu,gpuError;try{gpu=await app.getGPUInfo('basic');}catch(error){gpuError=error.message;}return{gpu,gpuError,features:app.getGPUFeatureStatus(),processes:app.getAppMetrics().map(p=>({type:p.type,cpu:p.cpu.percentCPUUsage,memory:p.memory}))};});
      if(input.action==='sandbox'){
        const flags=await app.evaluate(({app,webContents})=>({noSandbox:app.commandLine.hasSwitch('no-sandbox'),pids:[...new Set(webContents.getAllWebContents().map(c=>c.getOSProcessId()).filter(p=>p>0))]}));
        const renderers=[];
        for(const pid of flags.pids){
          const status=await fs.readFile(`/proc/${pid}/status`,'utf8');
          renderers.push({levels:status.match(/NSpid:\s*([^\n]+)/)[1].trim().split(/\s+/).length,filters:Number(status.match(/Seccomp_filters:\s*(\d+)/)?.[1]||0)});
        }
        return{noSandbox:flags.noSandbox,renderers};
      }
      if(input.action==='locate')return page.locator(input.selector).boundingBox();
      if(input.action==='close-tab')return page.evaluate(()=>window.pipimao.action('close-tab'));
      if(input.action==='new-tab')return page.evaluate(()=>window.pipimao.action('new-tab'));
      if(input.action==='navigate')return page.evaluate(url=>window.pipimao.navigate(url),input.url);
      if(input.action==='activate')return page.evaluate(id=>window.pipimao.tab('activate',id),input.id);
      if(input.action==='start')return page.evaluate(config=>window.pipimao.startScript(config),input.config);
      if(input.action==='test-vision-editor'){
        await page.evaluate(async config=>{await window.pipimao.settings({ocrEnabled:true});await window.pipimao.saveScript(config);},input.config);
        await page.getByTestId('script-toggle').click();
        await page.getByTestId('script-edit-picker').click();
        await page.locator('[data-vision-picker]').scrollIntoViewIfNeeded();
        return {ok:true};
      }
      if(input.action==='test-save-vision-editor'){
        await page.getByTestId('script-editor-save').click();
        await page.getByTestId('script-editor').waitFor({state:'hidden'});
        return {ok:true};
      }
      if(input.action==='stop')return page.evaluate(id=>window.pipimao.stopScript(id),input.id);
      if(input.action==='pause')return page.evaluate(payload=>window.pipimao.pauseScript(payload.id,payload.runId),input);
      if(input.action==='button')return page.locator(input.selector).click().then(()=>({ok:true}));
      if(input.action==='fill')return page.locator(input.selector).fill(input.value).then(()=>({ok:true}));
      if(input.action==='fixture')return app.evaluate(async({webContents})=>{
        const list=[];
        for(const c of webContents.getAllWebContents())if(c.getURL().startsWith('http://demo.pipimao.test/')){
          list.push({url:c.getURL(),...(await c.executeJavaScript(`({count:Number(localStorage.getItem('count')||0),value:document.querySelector('#field')?.value})`))});
        }
        return list;
      });
      if(input.action==='viewport')return app.evaluate(async({BrowserWindow,webContents})=>{
        const win=BrowserWindow.getAllWindows()[0],page=webContents.getAllWebContents().find(c=>c.getURL().startsWith('http://demo.pipimao.test/'));
        if(!page)throw Error('No fixture page');
        return{size:win.getContentSize(),page:await page.executeJavaScript('({width:innerWidth,height:innerHeight,scrollX,scrollY})')};
      });
      if(input.action==='fixture-color'&&['red','blue'].includes(input.color))return app.evaluate(async({webContents},color)=>{
        for(const c of webContents.getAllWebContents())if(c.getURL().startsWith('http://demo.pipimao.test/'))await c.executeJavaScript(`document.body.style.background=${JSON.stringify(color)};true`);
        return{ok:true};
      },input.color);
      if(input.action==='benchmark-main-profile')return app.evaluate(async()=>{
        const {Session}=process.getBuiltinModule('node:inspector');
        const session=new Session();
        const post=(method,params={})=>new Promise((resolve,reject)=>session.post(method,params,(error,value)=>error?reject(error):resolve(value)));
        session.connect();
        try{
          await post('Profiler.enable');
          await post('Profiler.setSamplingInterval',{interval:2000});
          await post('Profiler.start');
          await new Promise(resolve=>setTimeout(resolve,5000));
          const {profile}=await post('Profiler.stop'),nodes=new Map(profile.nodes.map(node=>[node.id,node]));
          const times=new Map();
          profile.samples.forEach((id,i)=>{
            const frame=nodes.get(id).callFrame,key=[frame.url.split('/').pop(),frame.lineNumber+1,frame.functionName].join(' ');
            times.set(key,(times.get(key)||0)+profile.timeDeltas[i]);
          });
          return {sampleUs:profile.endTime-profile.startTime,top:[...times].sort((a,b)=>b[1]-a[1]).slice(0,20)};
        }finally{session.disconnect();}
      });
      if(input.action==='benchmark-static-state'){
        const from=Number(input.from),to=Number(input.to);
        if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from>=to)throw Error('Invalid measurement interval');
        const runs=await app.evaluate(({app})=>{
          let result;app.emit('pipimao:execution-state',null,rows=>{result=rows;});return result;
        });
        const proxy=new URL(process.env.PIPIMAO_CLOUD_PROXY);
        const pages=await new Promise((resolve,reject)=>{
          const req=http.get({hostname:proxy.hostname,port:proxy.port,path:`http://demo.pipimao.test/static-capacity/stats?from=${from}&to=${to}`},res=>{
            let data='';res.setEncoding('utf8');res.on('data',part=>data+=part);
            res.on('error',reject);res.on('end',()=>{try{resolve(JSON.parse(data));}catch(error){reject(error);}});
          });
          req.setTimeout(5000,()=>req.destroy(Error('Fixture metrics timed out')));req.on('error',reject);
        });
        return {runs,pages};
      }
      if(input.action==='benchmark-state'){
        const result=await app.evaluate(async({app,webContents})=>{
        let runs=null;app.emit('pipimao:benchmark-state',null,value=>{runs=value;});
        const pages=[];
        for(const c of webContents.getAllWebContents())if(c.getURL().startsWith('http://demo.pipimao.test/'))pages.push({url:c.getURL(),...(await c.executeJavaScript('(()=>{const b=document.querySelector("#tick"),r=b?.getBoundingClientRect();return window.__capacity ? ({...window.__capacity,measuredAt:Date.now(),diagnostic:{readyState:document.readyState,visibility:document.visibilityState,buttonText:b?.innerText,buttonRect:r?{x:r.x,y:r.y,width:r.width,height:r.height}:null}}) : ({count:Number(localStorage.getItem("count")||0)})})()'))});
        return{runs,pages};
        });
        // Older comparison images lack the native telemetry hook. Query every tab only
        // after the measured interval, then restore the original active window.
        if(!result.runs)result.runs=await page.evaluate(async()=>{const s=await window.pipimao.getState(),runs=[];for(const t of s.tabs){await window.pipimao.tab('activate',t.id);const v=await window.pipimao.getState();runs.push({id:t.id,profile:t.profile,run:v.script.run});}await window.pipimao.tab('activate',s.activeId);return runs;});
        return result;
      }
      if(input.action==='benchmark-reset')return app.evaluate(async({webContents,app})=>{
        app.emit('pipimao:benchmark-reset-vision');
        for(const c of webContents.getAllWebContents())if(c.getURL().startsWith('http://demo.pipimao.test/capacity'))await c.executeJavaScript('window.__capacity.reset(); true');
        return{ok:true};
      });
      if(input.action==='resources')return{viewers:connections.size,vnc:children.some(c=>c.spawnfile==='x11vnc'&&c.exitCode===null&&c.signalCode===null),controllerRss:process.memoryUsage().rss,optimized,viewerBytesSent,viewerDisconnects,measuredAt:Date.now()};
      throw Error('Unsupported test action');
    });json(response,200,result??{ok:true});return;
  }
  json(response,404,{error:'Not found'});
}
const wss=new WebSocketServer({noServer:true,maxPayload:1024*1024,perMessageDeflate:false});
server.on('upgrade',(request,socket,head)=>{void upgrade(request,socket,head).catch(()=>socket.destroy());});
async function upgrade(request,socket,head){
  if(request.url!=='/rfb'||!ready||!equal(request.headers.authorization,'Bearer '+token)){socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
  const release=optimized?await viewing.acquire():()=>{};
  if(socket.destroyed){release();return;}
  try{
  wss.handleUpgrade(request,socket,head,ws=>{
    for(const old of connections)old.close(4001,'已在另一个页面连接');connections.add(ws);
    const upstream=net.connect({host:'127.0.0.1',port:5900});
    upstream.setNoDelay(true);
    ws.on('message',(chunk,binary)=>{if(!binary){ws.close(1003);return;}if(upstream.writableLength>1024*1024){ws.close(1013);return;}upstream.write(chunk);});
    upstream.on('data',chunk=>{if(ws.readyState!==WebSocket.OPEN)return;if(ws.bufferedAmount>2*1024*1024){ws.close(1013);return;}if(process.env.PIPIMAO_TEST_MODE==='1')viewerBytesSent+=chunk.length;ws.send(chunk,{binary:true});});
    ws.on('close',()=>{if(process.env.PIPIMAO_TEST_MODE==='1')viewerDisconnects++;connections.delete(ws);upstream.destroy();release();});ws.on('error',()=>upstream.destroy());
    upstream.on('error',()=>ws.close(1011));upstream.on('close',()=>ws.close());
  });
  }catch(error){release();throw error;}
}
async function shutdown(code=0){
  if(closing)return;closing=true;ready=false;
  const timer=setTimeout(()=>process.exit(1),15000);timer.unref();
  for(const c of connections)c.close(1001);
  await viewing.close().catch(()=>{});
  if(app)await app.close().catch(()=>{});
  for(const c of children.reverse())c.kill();server.close();process.exit(code);
}
process.on('SIGTERM',()=>void shutdown());process.on('SIGINT',()=>void shutdown());
server.listen(3000,'0.0.0.0');
try{
  const held=await fs.realpath('/proc/self/fd/3');if(held!==await fs.realpath(path.join(data,'.desktop.lock')))throw Error('Exclusive data-volume lease required');
  await fs.mkdir(userData,{recursive:true});
  for(const name of['SingletonLock','SingletonSocket','SingletonCookie']){
    const file=path.join(userData,name);try{if(!(await fs.lstat(file)).isSymbolicLink())throw Error('Invalid profile lock');await fs.unlink(file);}catch(error){if(error.code!=='ENOENT')throw error;}
  }
  process.env.DISPLAY=':99';process.env.DBUS_SESSION_BUS_ADDRESS='unix:path=/tmp/pipimao-bus';
  child('Xvfb',[':99','-screen','0',`${width}x${height}x24`,'-nolisten','tcp','-ac']);
  await until(()=>fs.stat('/tmp/.X11-unix/X99'));
  child('dbus-daemon',['--session','--nofork','--address='+process.env.DBUS_SESSION_BUS_ADDRESS]);
  await until(()=>fs.stat('/tmp/pipimao-bus'));
  child('openbox',['--sm-disable']);await sleep(250);
  const env={...process.env,PIPIMAO_CLOUD_DESKTOP:'1',PIPIMAO_USER_DATA:userData,PIPIMAO_DOWNLOAD_PATH:path.join(data,'downloads')};
  delete env.ELECTRON_RUN_AS_NODE;delete env.PIPIMAO_DEV_SERVER_URL;
  const graphics=['angle-gl','mesa'].includes(process.env.PIPIMAO_GL_BACKEND)?['--use-gl=angle','--use-angle=gl',...(process.env.PIPIMAO_GL_BACKEND==='mesa'?['--ignore-gpu-blocklist']:[])]:[];
  // Xvfb has no hardware compositor. Keep ANGLE for game WebGL and composite the desktop in software.
  app=await electron.launch({executablePath:path.join(here,'node_modules/electron/dist/electron'),args:[...graphics,'--disable-gpu-compositing',path.join(here,'runtime')],env,timeout:60000,chromiumSandbox:true});
  if(process.env.PIPIMAO_TEST_MODE==='1')app.process().stderr?.on('data',chunk=>{const value=String(chunk);if(/gpu|egl|angle|vulkan/i.test(value))console.error('[rendering]',value.replace(/https?:\/\/\S+/g,'[url]'));});
  page=await until(()=>app.windows().find(w=>w.url().startsWith('file:')&&w.url().includes('index.html')));
  await page.waitForFunction(()=>!!window.pipimao);await page.evaluate(()=>window.pipimao.getState());
  if(optimized)await observe(false);else await startVnc();
  ready=true;console.log('Original Pipimao application ready; renderer unchanged');
  app.on('close',()=>{if(!closing)void shutdown(1);});
}catch(error){console.error('Desktop startup failed:',error.message);await shutdown(1);}
