// Run against a disposable, loopback-only Docker test project and dedicated emulator.
import fs from 'node:fs/promises';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {_electron as electron} from 'playwright-core';
import {checkLocalWindowLimit} from './window-quota.mjs';

const serial=process.env.PIPIMAO_ANDROID_SERIAL;
if(!serial)throw Error('Set PIPIMAO_ANDROID_SERIAL to a dedicated test instance.');
const adb=process.env.PIPIMAO_ADB ?? 'adb';
const port=18237,base='http://127.0.0.1:'+port,project='pipimao-account-test-'+process.pid;
const pkg='cn.woodhxxy.pipimao',apk=process.env.PIPIMAO_TEST_APK||'android/app/build/outputs/apk/debug/app-debug.apk';
const marker='files/account-test-origin',cache='files/account-'+port+'.bin';
const envFile=path.resolve('.tools/pipimao-cloud.env');
const config=Object.fromEntries((await fs.readFile(envFile,'utf8')).trim().split(/\r?\n/).map(line=>line.split('=')));
const env={...process.env,PIPIMAO_PORT:String(port),PIPIMAO_TEST_MODE:'1'};
const credentials={username:'account-test',password:randomUUID()};
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'pipimao-account-windows-'));
const out=path.join('test-results/account-sync',new Date().toISOString().replace(/[:.]/g,'-'));
await fs.mkdir(out,{recursive:true});
const checks=[];
function mark(name){checks.push(name);console.log('PASS '+name);}
function run(binary,args,options={}){
  const r=spawnSync(binary,args,{encoding:'utf8',timeout:120000,env,...options});
  if(r.status!==0)throw Error(r.error?.message||r.stderr||r.stdout||'command failed');
  return r.stdout.trim();
}
const device=(...args)=>run(adb,['-s',serial,...args]);
const compose=(...args)=>run('docker',['compose','-p',project,'--env-file',envFile,'-f','cloud/desktop/compose.yaml',...args]);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=30000){
  let last;const end=Date.now()+ms;
  do{try{const result=await fn();if(result)return result;}catch(error){last=error;}await delay(250);}while(Date.now()<end);
  throw Error(label+' timed out'+(last?' ('+last.message+')':''));
}
async function worker(action,extra={}){
  const r=await fetch(base+'/__test/a',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+config.PIPIMAO_DESKTOP_ADMIN},body:JSON.stringify({action,...extra}),signal:AbortSignal.timeout(25000)});
  const value=await r.json();if(!r.ok)throw Error(value.error);return value;
}
async function androidClient(url){
  const socket=new WebSocket(url),pending=new Map();let sequence=0;
  await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
  socket.addEventListener('message',event=>{
    const msg=JSON.parse(event.data),item=pending.get(msg.id);if(!item)return;
    pending.delete(msg.id);clearTimeout(item.timer);
    const error=msg.error?.message||msg.result?.exceptionDetails?.exception?.description;
    if(error)item.reject(Error(error));else item.resolve(msg.result.result.value);
  });
  return {close:()=>socket.close(),evaluate:(fn,arg)=>new Promise((resolve,reject)=>{
    const id=++sequence;
    pending.set(id,{resolve,reject,timer:setTimeout(()=>{pending.delete(id);reject(Error('WebView did not answer'));},30000)});
    socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression:'('+String(fn)+')('+JSON.stringify(arg)+')',awaitPromise:true,returnByValue:true}}));
  })};
}
let app,android,original,forward,adSite,adReverse,createdMarker=false,createdReverse=false;
const portable=s=>({search:s.search,askDownload:s.askDownload,restoreTabs:s.restoreTabs,ocrEnabled:s.ocrEnabled===true});
const result={checks,serial,apkSha256:createHash('sha256').update(await fs.readFile(apk)).digest('hex')};
try{
  compose('up','-d','--pull','never');
  await until(()=>fetch(base+'/healthz').then(r=>r.ok),'test portal',180000);
  const appEnv={...env,PIPIMAO_ACCOUNT_TEST_ORIGIN:base,PIPIMAO_USER_DATA:profile};
  delete appEnv.ELECTRON_RUN_AS_NODE;delete appEnv.PIPIMAO_DEV_SERVER_URL;delete appEnv.PIPIMAO_CLOUD_DESKTOP;
  app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:[process.cwd()],env:appEnv,chromiumSandbox:true});
  app.process().stderr?.on('data',chunk=>{
    const line=String(chunk);if(line.includes('PIPIMAO_TEST_UNCAUGHT'))console.error(line.split('\n').filter(s=>s.includes('PIPIMAO_TEST_UNCAUGHT')||s.trim().startsWith('at ')).join('\n'));
  });
  const win=await until(()=>app.windows().find(p=>p.url().includes('index.html')),'Windows UI');
  await win.getByTestId('toolbar-menu').click();
  await win.getByRole('button',{name:'设置',exact:true}).click();
  await win.getByLabel('用户名',{exact:true}).fill(credentials.username);
  await win.getByLabel('账号密码').fill(credentials.password);
  await win.getByRole('button',{name:'注册账号'}).click();
  await win.getByRole('button',{name:'退出账号'}).waitFor();
  await win.getByLabel('默认搜索引擎').selectOption('google');
  await win.evaluate(()=>window.pipimao.account('sync'));
  mark('Windows original settings UI registered an account and saved its search engine locally');

  device('install','-r',apk);
  // Never replace an existing override or a persisted test account.
  device('shell','run-as',pkg,'test','!','-e',marker);
  device('shell','run-as',pkg,'test','!','-e',cache);
  device('shell','am','force-stop',pkg);
  device('shell','run-as',pkg,'mkdir','-p','files');
  run(adb,['-s',serial,'shell','-T','run-as',pkg,'tee',marker],{input:base});createdMarker=true;
  const reverse=device('reverse','--list').split(/\r?\n/).map(line=>line.trim().split(/\s+/));
  const entry=reverse.find(row=>row[1]==='tcp:'+port);
  if(entry)assert.equal(entry[2],'tcp:'+port);
  else{device('reverse','tcp:'+port,'tcp:'+port);createdReverse=true;}
  device('shell','am','start','-W','-n',pkg+'/.MainActivity');
  const pid=await until(()=>device('shell','pidof',pkg),'Android PID');
  forward=device('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);
  const target=await until(async()=>(await(await fetch('http://127.0.0.1:'+forward+'/json/list')).json()).find(p=>p.url.endsWith('/ui/index.html')),'Android UI');
  android=await androidClient(target.webSocketDebuggerUrl);
  await until(()=>android.evaluate(()=>!!window.pipimao),'Android bridge');
  original=portable(await android.evaluate(async()=>(await window.pipimao.getState()).settings));
  const login=await android.evaluate(input=>window.pipimao.account('login',input),credentials);
  assert.equal(login.username,credentials.username);
  assert.equal(login.deviceOnly,true);
  assert.equal(await android.evaluate(async()=>(await window.pipimao.getState()).settings.search),original.search);
  await android.evaluate(()=>window.pipimao.settings({search:'bing'}));
  assert.equal(await win.getByLabel('默认搜索引擎').inputValue(),'google');
  mark('the same account uses independent search settings');
  const loginResponse=await fetch(base+'/api/auth/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(credentials)});
  assert.equal(loginResponse.status,200);
  const post=(route,data,cookie)=>fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(data)});
  const cookie=r=>r.headers.getSetCookie()[0].split(';')[0];
  const adminLogin=await post('/api/admin/login',{password:config.PIPIMAO_ACTIVATION_ADMIN});
  assert.equal(adminLogin.status,200);
  const grant=await post('/api/admin/issue',{count:1,username:credentials.username},cookie(adminLogin));
  assert.equal(grant.status,200);
  const activation=await post('/api/auth/activate',{code:(await grant.json()).codes[0].value},cookie(loginResponse));
  assert.equal(activation.status,200);
  const adminCookie=cookie(adminLogin);
  const readPlan=async platform=>{
    const state=await fetch(base+'/api/admin/state',{headers:{Cookie:adminCookie}}).then(r=>r.json());
    return state.users.find(u=>u.id===login.scriptOwner).windows[platform];
  };
  const fixture=base+'/healthz?visit='+randomUUID();
  await win.evaluate(url=>window.pipimao.navigate(url),fixture);
  await until(()=>win.evaluate(async url=>{const s=await window.pipimao.getState();return s.url===url && !s.loading;},fixture),'Windows fixture loaded');
  await win.evaluate(()=>window.pipimao.action('bookmark'));
  const names=['电脑本机','安卓本机'];
  for(const [index,[platform,client]] of [['windows',win],['android',android]].entries()){
    const account=await client.evaluate(()=>window.pipimao.account('status'));
    assert.equal(account.scriptOwner,login.scriptOwner);
    assert.equal(account.deviceOnly,true);
    await client.evaluate(({owner,name})=>window.pipimao.accountScript({owner,action:'save-window',name}),{owner:login.scriptOwner,name:names[index]});
    await checkLocalWindowLimit(fn=>client.evaluate(fn));
    const delayed={version:1,global:{intervalMs:250,timeoutMs:30000,cycles:1,onError:'stop'},
      steps:[{type:'delay',id:'wait',enabled:true,delayMs:null,params:{durationMs:25000}}]};
    if(index)await client.evaluate(url=>window.pipimao.navigate(url),base+'/healthz');
    await client.evaluate(config=>window.pipimao.startScript(config),delayed);
    try{
      await until(()=>client.evaluate(async()=>(await window.pipimao.getState()).script.run?.status==='running'),'local running script');
      const plan=await readPlan(platform);
      assert.equal(plan.running,0);
      assert.equal(plan.online,0);
    }finally{await client.evaluate(async()=>window.pipimao.stopScript((await window.pipimao.getState()).activeId));}
  }
  for(const [index,client] of [win,android].entries()){
    const versions=(await client.evaluate(()=>window.pipimao.account('sync'))).scripts;
    assert.ok(versions.some(row=>row.name===names[index]));
    assert.ok(!versions.some(row=>row.name===names[1-index]));
    for(const kind of ['bookmarks','history']){
      const records=await client.evaluate(kind=>window.pipimao.library(kind,'list'),kind);
      assert.equal(records.some(row=>row.url===fixture),index===0);
    }
  }
  await win.evaluate(()=>window.pipimao.settings({search:'bing'}));
  mark('local templates, history, bookmarks, and 13 windows stayed independent; active scripts did not register seats');
  // Use a separate destination, as a published site has a different origin from the admin portal.
  adSite=http.createServer((request,response)=>{
    response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Connection':'close'});
    response.end('<!doctype html><title>首页导航验收</title><h1>网站已打开</h1>');
  });
  await new Promise(resolve=>adSite.listen(0,'127.0.0.1',resolve));
  const sitePort=adSite.address().port,siteOrigin='http://127.0.0.1:'+sitePort;
  device('reverse','--no-rebind','tcp:'+sitePort,'tcp:'+sitePort);
  adReverse='tcp:'+sitePort;
  const adUrl=siteOrigin+'/featured';
  const posted=await post('/api/admin/promotions',{revision:0,columns:3,rowColumns:[1,2],items:['跨端推广验收','第二行甲','第二行乙'].map(title=>({id:null,title,url:adUrl,enabled:true}))},adminCookie);
  assert.equal(posted.status,200);
  for(const [platform,client] of [['windows',win],['android',android]]){
    await client.evaluate(()=>window.pipimao.action('new-tab'));
    const homeId=(await client.evaluate(()=>window.pipimao.getState())).activeId;
    await client.evaluate(()=>document.querySelector('[data-testid="toolbar-home"]').click());
    await until(()=>client.evaluate(async url=>{
      const link=document.querySelector('.promotion-links a');
      if(link?.textContent==='跨端推广验收' && link.href===url &&
        getComputedStyle(link.parentElement).gridTemplateColumns.split(' ').length===1 && getComputedStyle(link.parentElement.nextElementSibling).gridTemplateColumns.split(' ').length===2)return true;
      const feed=await window.pipimao.promotions();
      throw Error(JSON.stringify({hidden:document.hidden,mode:(await window.pipimao.getState()).mode,
        home:!!document.querySelector('.promotion-links'),expectedLink:link?.href===url,
        renderedColumns:link && getComputedStyle(link.parentElement).gridTemplateColumns,receivedColumns:feed.columns,receivedItems:feed.items.length}));
    },adUrl),'independent one- and two-column rows in '+platform);
    await client.evaluate(()=>document.querySelector('.promotion-links a').click());
    await until(()=>client.evaluate(async url=>{
      const s=await window.pipimao.getState();
      if(s.mode==='web' && s.url===url)return true;
      throw Error(JSON.stringify({mode:s.mode,url:s.url?.split('?')[0],notice:s.notice,error:document.querySelector('[role=alert]')?.textContent||s.error}));
    },adUrl),'advertiser navigation in '+platform);
    await client.evaluate(()=>document.querySelector('[data-testid="toolbar-home"]').click());
    await until(()=>client.evaluate(()=>!!document.querySelector('.promotion-links a')),'ad home before manual navigation');
    for(const [title,number] of [['联系作者','0000000000'],['Bug 反馈','000000000']]){
      await client.evaluate(()=>document.querySelector('[data-testid="toolbar-menu"]').click());
      await until(()=>client.evaluate(title=>{const b=[...document.querySelectorAll('.menu-grid button')].find(n=>n.textContent===title);if(!b)return false;b.click();return true},title),title+' entry');
      await until(()=>client.evaluate(number=>document.querySelector('.contact-page strong')?.textContent===number,number),title+' number');
      await client.evaluate(()=>document.querySelector('[data-testid="toolbar-back"]').click());
    }
    const personal=siteOrigin+'/manual';
    await client.evaluate(async url=>{
      const field=document.querySelector('[data-testid="address-input"]');field.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,url);
      field.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(requestAnimationFrame);field.form.requestSubmit();
    },personal.replace('http://',''));
    await until(()=>client.evaluate(async url=>(await window.pipimao.getState()).url===url,personal),'typed address on ad home in '+platform);
    const proxy=http.createServer((req,res)=>{res.writeHead(503);res.end();});
    const hosts=new Set();proxy.on('connect',(req,socket)=>{hosts.add(req.url);socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');});
    await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
    const proxyPort=proxy.address().port,androidProxy='tcp:'+proxyPort;
    let reverseAdded=false,privateId;
    try{
      if(platform==='android'){device('reverse','--no-rebind',androidProxy,androidProxy);reverseAdded=true;}
      await client.evaluate(()=>window.pipimao.action('private-tab'));
      privateId=(await client.evaluate(()=>window.pipimao.getState())).activeId;
      await until(()=>client.evaluate(()=>!!document.querySelector('.promotion-links a')),'promotion visible before keyword search');
      await client.evaluate(server=>window.pipimao.proxy({server,bypass:'',username:''}),'http://127.0.0.1:'+proxyPort);
      await client.evaluate(async()=>{
        const field=document.querySelector('[data-testid="address-input"]');field.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'皮皮猫 搜索');
        field.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(requestAnimationFrame);field.form.requestSubmit();
      });
      await until(()=>hosts.has('www.bing.com:443'),platform+' keywords requested the configured Bing engine');
    }finally{
      if(privateId)await client.evaluate(id=>window.pipimao.tab('close',id),privateId);
      if(reverseAdded)device('reverse','--remove',androidProxy);
      proxy.closeAllConnections();await new Promise(resolve=>proxy.close(resolve));
    }
    mark(platform+' ad home opened its link, accepted a separate address and submitted typed keywords to the selected search engine');
    await client.evaluate(id=>window.pipimao.tab('close',id),homeId);
  }
  await android.evaluate(()=>window.pipimao.account('logout'));
  if(!await win.getByRole('button',{name:'退出账号'}).isVisible()){
    await win.getByTestId('toolbar-menu').click();
    await win.getByRole('button',{name:'设置',exact:true}).click();
  }
  await win.getByRole('button',{name:'退出账号'}).click();
  await win.getByRole('button',{name:'注册账号'}).waitFor();
  mark('devices returned to guest mode');
  result.passed=true;
}finally{
  try{
    if(android && original){
      await android.evaluate(()=>window.pipimao.account('logout'));
      await android.evaluate(value=>window.pipimao.settings(value),original);
    }
  }finally{
    android?.close();
    if(adReverse)device('reverse','--remove',adReverse);
    if(adSite){adSite.closeAllConnections();await new Promise(resolve=>adSite.close(resolve));}
    if(forward)device('forward','--remove','tcp:'+forward);
    if(createdReverse)device('reverse','--remove','tcp:'+port);
    if(createdMarker){device('shell','am','force-stop',pkg);device('shell','run-as',pkg,'rm','-f',marker,cache);}
    if(app)await app.close();
    compose('down','-v','--remove-orphans');
    await fs.rm(profile,{recursive:true,force:true});
    await fs.writeFile(path.join(out,'result.json'),JSON.stringify(result,null,2));
  }
}
