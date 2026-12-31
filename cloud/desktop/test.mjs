import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {chromium} from 'playwright-core';
import {WebSocket} from 'ws';
import {visionSteps} from '../../tests/fixtures/vision.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),envFile=path.join(root,'.tools/pipimao-cloud.env');
const privateEnv=Object.fromEntries((await fs.readFile(envFile,'utf8')).trim().split(/\r?\n/).map(line=>line.split('=')));
const project='pipimao-desktop-test-'+process.pid,base='http://127.0.0.1:18180',environment={...process.env,PIPIMAO_PORT:'18180',PIPIMAO_TEST_MODE:'1'};
const out=path.join(root,'test-results/cloud-original-ui',new Date().toISOString().replace(/[:.]/g,'-'));await fs.mkdir(out,{recursive:true});
const checks=[];let browser,activePage,publicConfig;
function compose(...args){const r=spawnSync('docker',['compose','-p',project,'--env-file',envFile,'-f','cloud/desktop/compose.yaml',...(publicConfig?['-f',publicConfig]:[]),...args],{cwd:root,env:environment,encoding:'utf8',timeout:90000});if(r.status!==0)throw Error(r.stderr||r.error);return r.stdout;}
async function resetB() {
  const old=(await api('b','state')).activeId;
  await api('b','close-tab');
  await until(()=>api('b','state').then(s=>s.tabs.length===1 && s.activeId!==old),'replace closed window with a clean home');
}
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=60000){const end=Date.now()+ms;let last;while(Date.now()<end){try{const result=await fn();if(result)return result;}catch(e){last=e;}await wait(200);}throw Error('Timed out: '+label+(last?' '+last.message:''));}
async function api(slot,action,extra={}){const response=await fetch(base+'/__test/'+slot,{method:'POST',headers:{Authorization:'Bearer '+privateEnv.PIPIMAO_DESKTOP_ADMIN,'Content-Type':'application/json'},body:JSON.stringify({action,...extra}),signal:AbortSignal.timeout(20000)});const result=await response.json();if(!response.ok)throw Error(result.error);return result;}
const mark=name=>{checks.push(name);console.log('PASS '+name);};
function config(interval=200){return{version:1,global:{cycles:1000,intervalMs:interval,timeoutMs:5000,onError:'stop'},steps:[{id:'click',type:'click-text',enabled:true,text:'执行测试',match:'exact',caseSensitive:false,index:1,appearText:'',range:{mode:'page',after:'',before:''}}]};}
async function canvasClick(page,slot,selector){
  const r=await until(()=>api(slot,'locate',{selector}).then(r=>r&&r.width>0&&r.height>0&&r.x>=0&&r.y>=0&&r.x<420&&r.y<820?r:null),'original element '+selector);
  const c=page.locator('#screen canvas'),b=await c.boundingBox();
  const x=b.x+(r.x+r.width/2)/420*b.width,y=b.y+(r.y+r.height/2)/820*b.height;
  assert.ok(x>=b.x&&x<=b.x+b.width&&y>=b.y&&y<=b.y+b.height,JSON.stringify({selector,r,b,x,y}));
  await page.mouse.click(x,y);
}
try{
  compose('up','-d','--pull','never');await until(()=>fetch(base+'/healthz').then(r=>r.ok),'two original app containers ready',180000);
  assert.equal((await api('a','resources')).vnc,false);
  browser=await chromium.launch({channel:'chrome',headless:true});
  const contextA=await browser.newContext({viewport:{width:1200,height:1000}}),contextB=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const a=await contextA.newPage(),b=await contextB.newPage(),errors=[];activePage=a;a.on('pageerror',e=>errors.push(e.message));b.on('pageerror',e=>errors.push(e.message));
  const manager=await browser.newPage();
  await manager.goto(base+'/admin');
  assert.equal((await manager.request.get(base+'/api/admin/state')).status(),401);
  await manager.locator('#sign-in input').fill(privateEnv.PIPIMAO_ACTIVATION_ADMIN);
  await manager.locator('#sign-in button').click();await manager.locator('#dashboard').waitFor();
  await manager.locator('#quota input').fill('1');await manager.locator('#quota button').click();
  await manager.getByText('人数上限已保存').waitFor();
  await manager.locator('#issue [name=count]').fill('3');await manager.locator('#issue button').click();
  await manager.locator('#new-codes').waitFor();
  const codes=(await manager.locator('#issued').inputValue()).trim().split(/\s+/);
  assert.equal(codes.length,3);
  for(const [title,url] of [
    ['文字冒险集','http://demo.pipimao.test/?page=71'],
    ['休闲游戏指南','http://demo.pipimao.test/?page=72'],
    ...['攻略手册','活动日历','游戏资料库','新手指南','装备图鉴','常见问答','热门专区'].map((name,i)=>[name,'http://demo.pipimao.test/?page='+(73+i)])]){
    await manager.locator('#ad-add').click();
    await manager.getByLabel('网站名称').fill(title);await manager.getByLabel('目标网址').fill(url);
    await manager.getByRole('button',{name:'保存广告'}).click();await manager.locator('#ad-editor').waitFor({state:'hidden'});
  }
  const secondAd=manager.locator('#ad-rows tr').filter({hasText:'休闲游戏指南'});
  await secondAd.getByRole('button',{name:'上移'}).click();
  await until(()=>manager.locator('#ad-rows tr').first().textContent().then(v=>v.includes('休闲游戏指南')),'published ad order');
  await manager.getByLabel('第 1 行列数').selectOption('4');
  assert.equal(await manager.locator('#ad-preview .promotion-row').first().evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length),4);
  await manager.getByLabel('第 2 行列数').selectOption('2');
  const savedLayout=manager.waitForResponse(r=>r.url().endsWith('/api/admin/promotions') && r.status()===200);
  await manager.getByRole('button',{name:'保存布局'}).click();await savedLayout;
  await manager.reload();await manager.locator('#ad-rows tr').first().waitFor();
  assert.equal(await manager.getByLabel('第 1 行列数').inputValue(),'4');assert.equal(await manager.getByLabel('第 2 行列数').inputValue(),'2');
  const register=async(page,name,code)=>{
    await page.goto(base);await page.locator('#guest').click();
    await page.waitForFunction(()=>document.querySelector('#auth-submit').textContent==='注册并进入');
    await page.locator('[name=username]').fill(name);await page.locator('[name=password]').fill('correct horse battery staple 猫');
    await page.locator('#auth-submit').click();await page.locator('#activation').waitFor();
    assert.equal(await page.locator('#screen canvas').count(),0);
    assert.equal(await page.evaluate(()=>fetch('/api/meta').then(r=>r.status)),403);
    await page.locator('#activation input').fill(code);await page.locator('#activation button').click();
  };
  await register(a,'fixed-user',codes[0]);await a.locator('#screen canvas').waitFor();await a.locator('#status').waitFor({state:'hidden'});
  assert.equal(await a.locator('#screen canvas').count(),1);assert.equal(await a.locator('.windows-panel,header,#login,#script-json').count(),0);
  const markup=await api('a','markup');assert.ok(markup.html.includes('data-testid="home-page"'));assert.equal(markup.sidebar,false);
  await api('a','button',{selector:'[data-testid="toolbar-windows"]'});await api('a','button',{selector:'[data-testid="toolbar-home"]'});
  await until(()=>api('a','markup').then(m=>m.html.includes('休闲游戏指南') && m.html.includes('文字冒险集')),'remote advertised home');
  const positions=await Promise.all([[1,1],[1,4],[2,1]].map(([r,i])=>api('a','locate',{selector:'.promotion-row:nth-child('+r+') a:nth-child('+i+')'})));
  assert.equal(positions[0].y,positions[1].y);assert.equal(positions[0].x,positions[2].x);assert.ok(positions[2].y>positions[0].y);
  await wait(350);await a.screenshot({path:path.join(out,'original-home-desktop.png')});mark('one URL offers guest mode and opens original application without replacement dashboard');
  await register(b,'second-user',codes[1]);await until(()=>b.locator('#auth-error').textContent().then(t=>t.includes('名额已满')),'application activation limit');
  await manager.locator('#quota input').fill('2');await manager.locator('#quota button').click();await manager.getByText('人数上限已保存').waitFor();
  await b.locator('#activation input').fill(codes[1]);await b.locator('#activation button').click();await b.locator('#screen canvas').waitFor();await b.locator('#status').waitFor({state:'hidden'});
  const cookieA=(await contextA.cookies()).find(c=>c.name==='pipimao_desktop'),cookieB=(await contextB.cookies()).find(c=>c.name==='pipimao_desktop');assert.notEqual(cookieA.value,cookieB.value);
  await until(()=>api('b','markup').then(m=>m.html.includes('休闲游戏指南')),'fresh ads on mobile viewer connection');
  await wait(350);await b.screenshot({path:path.join(out,'original-home-mobile.png')});mark('the same URL assigns distinct browser sessions to distinct application containers');
  await until(()=>a.locator('.ime').count().then(n=>n>0),'ad home address field');
  const keywords='皮皮猫 搜索';
  await a.locator('.ime').first().click();await a.locator('.ime').first().fill(keywords);await a.locator('.ime').first().press('Enter');
  await until(()=>api('a','state').then(s=>s.url.startsWith('https://www.baidu.com/s?') && new URL(s.url).searchParams.get('wd')===keywords),'ad home submitted a keyword search');
  await api('a','button',{selector:'[data-testid="toolbar-home"]'});
  await until(()=>api('a','markup').then(m=>m.html.includes('休闲游戏指南')),'ad home after search');
  await canvasClick(a,'a','.promotion-row:first-child a:first-child');await until(()=>api('a','state').then(s=>s.url.endsWith('?page=72')&&!s.loading),'first published ad opens in current window');
  await api('a','button',{selector:'[data-testid="toolbar-home"]'});
  await canvasClick(a,'a','[data-testid="toolbar-menu"]');await until(()=>api('a','markup').then(m=>m.html.includes('data-testid="menu-sheet"')),'original menu');
  await wait(350);await a.screenshot({path:path.join(out,'original-menu.png')});
  for(const [index,number] of [[0,'1198320557'],[1,'831095482']]){
    await api('a','button',{selector:'.menu-grid button:nth-last-child('+(2-index)+')'});
    await until(()=>api('a','markup').then(m=>m.html.includes(number)),'contact page number');
    await contextA.grantPermissions(['clipboard-read','clipboard-write']);
    await a.locator('button.ime').click();
    assert.equal(await a.evaluate(()=>navigator.clipboard.readText()),number);
    await api('a','button',{selector:'[data-testid="toolbar-back"]'});
    await api('a','button',{selector:'[data-testid="toolbar-menu"]'});
  }
  await canvasClick(a,'a','[data-testid="toolbar-back"]');
  await canvasClick(a,'a','[data-testid="script-toggle"]');await until(()=>api('a','markup').then(m=>m.html.includes('data-testid="script-panel"')),'original script editor');
  await wait(350);await a.screenshot({path:path.join(out,'original-script-editor.png')});mark('VNC pointer controls original menu and full script editor, not a recreated frontend');
  await canvasClick(a,'a','[data-testid="toolbar-back"]');
  // A native HTML text surface overlays only existing remote input bounds; no extra visible UI.
  await until(()=>a.locator('.ime').count().then(n=>n>0),'transparent input adaptation');
  const address=await api('a','locate',{selector:'[data-testid="address-input"]'});
  const overlay=a.locator('.ime').first();await overlay.click();await overlay.fill('demo.pipimao.test/?id=A1');await overlay.press('Enter');
  await until(()=>api('a','state').then(s=>s.url.includes('?id=A1')&&!s.loading),'real app address navigation');
  const viewportBefore=await api('a','viewport');
  await canvasClick(a,'a','[data-testid="script-toggle"]');await until(()=>api('a','markup').then(m=>m.html.includes('data-testid="script-panel"')),'floating script drawer');
  await wait(350);assert.deepEqual(await api('a','viewport'),viewportBefore);
  await a.screenshot({path:path.join(out,'script-overlay-web.png')});
  await canvasClick(a,'a','[data-testid="toolbar-back"]');await wait(250);assert.deepEqual(await api('a','viewport'),viewportBefore);
  mark('script drawer overlays the webpage without resizing its viewport or application window');
  const first=(await api('a','state')).activeId;await api('a','start',{config:config(200)});
  await api('a','new-tab');
  const capped=await api('a','state');assert.equal(capped.tabs.length,1);assert.equal(capped.activeId,first);
  assert.equal(capped.script.run.status,'running');assert.match(capped.notice,/1 个窗口/);
  await api('a','navigate',{url:'http://demo.pipimao.test/?id=A2'});const second=(await api('a','state')).activeId;await api('a','start',{config:config(500)});
  await api('b','navigate',{url:'http://demo.pipimao.test/?id=B1'});await api('b','start',{config:config(300)});
  try{await until(async()=>{const rows=await api('a','fixture');return rows.length===1&&rows.every(r=>r.count>=3);},'multiple original app scripts running');}
  catch(error){
    const diagnostics={};for(const slot of ['a','b'])diagnostics[slot]={state:await api(slot,'state'),execution:await api(slot,'benchmark-state')};
    await fs.writeFile(path.join(out,'execution-failure.json'),JSON.stringify(diagnostics,null,2));throw error;
  }
  await until(()=>api('b','fixture').then(rows=>rows[0]?.count>=1),'second account also performs actions');const s=await api('a','state');assert.equal(first,second);assert.equal(s.tabs.length,1);
  mark('remote window quota preserves the running window and two isolated users execute independently');
  await until(async()=>{
    const response=await manager.request.get(base+'/api/admin/state');
    const user=(await response.json()).users.find(u=>u.username==='fixed-user');
    return user.windows.remote.online===1 && user.windows.remote.running===1;
  },'remote script status reaches admin');
  await until(()=>manager.locator('#users tr').filter({hasText:'fixed-user'}).locator('[data-platform="remote"]').textContent().then(text=>text.includes('在线 1')&&text.includes('运行 1')),'admin auto-refresh displays remote running count');
  await manager.locator('#users').scrollIntoViewIfNeeded();
  await manager.screenshot({path:path.join(out,'admin-window-status.png')});
  // Focus the real remote page, then type through the invisible native IME surface.
  const mainCanvas=a.locator('#screen canvas'),canvasBounds=await mainCanvas.boundingBox();
  await a.mouse.click(canvasBounds.x+50/420*canvasBounds.width,canvasBounds.y+110/820*canvasBounds.height);
  await until(()=>a.locator('.ime').count().then(n=>n>=2),'remote page text input surface');
  const input=a.locator('.ime').nth(1);
  const imeTrace=[];
  const traceIme=async response=>{
    if(['/api/focus','/api/text'].includes(new URL(response.url()).pathname))
      imeTrace.push({route:new URL(response.url()).pathname,status:response.status(),result:await response.json()});
  };
  a.on('response',traceIme);
  const selected=a.waitForResponse(r=>new URL(r.url()).pathname==='/api/focus');
  await input.click();const focusResponse=await selected;
  assert.ok(focusResponse.ok(),'remote focus rejected: '+await focusResponse.text());
  assert.equal(await api('a','fixture-focus-button'),'tick');
  await input.fill('原界面中文输入');
  try{await until(()=>api('a','fixture').then(rows=>rows.some(r=>r.value==='原界面中文输入')),'Unicode input reaches original app page');}
  catch(error){
    const meta=await a.evaluate(()=>fetch('/api/meta').then(r=>r.json()));
    await fs.writeFile(path.join(out,'ime-failure.json'),JSON.stringify({imeTrace,meta,fields:await api('a','fixture')},null,2));
    throw error;
  }finally{a.off('response',traceIme);}
  mark('Chinese input reaches the real application without a separate input toolbar');
  // Confirm pixels arrive in the actual RFB canvas, rather than only inspecting remote DOM state.
  async function viewerColor(color,channel){await api('a','fixture-color',{color});await until(()=>a.evaluate(({x,y,channel})=>{const canvas=document.querySelector('#screen canvas'),pixel=canvas.getContext('2d').getImageData(x,y,1,1).data;return pixel[channel]>220&&pixel[1]<40;},{x:50,y:600,channel}),'live '+color+' VNC frame');}
  await viewerColor('red',0);await viewerColor('blue',2);mark('live webpage pixel changes are pushed through the VNC canvas in real time');
  const hiddenBefore=(await api('a','fixture')).map(r=>r.count);
  await a.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await until(async()=>(await api('a','resources')).vnc===false,'hidden client releases the display transport',10000);assert.ok((await api('a','fixture')).every((r,i)=>r.count>hiddenBefore[i]));
  await until(()=>api('a','ui-motion').then(states=>states.flat().length>0&&states.flat().every(s=>s==='paused')),'only application UI animations pause offscreen');
  await a.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
  await until(async()=>await a.locator('#status').isHidden()&&await a.locator('#screen canvas').count()===1,'visibility resume reconnect');
  await until(()=>api('a','resources').then(r=>r.vnc&&r.viewers===1),'visible viewer restores display lease');
  await until(()=>api('a','ui-motion').then(states=>states.flat().some(s=>s==='running')),'visible application UI animations resume');
  mark('hiding the client releases display transport, scripts continue, and visibility restores the same app');
  await manager.locator('#refresh').click();await manager.getByRole('cell',{name:'fixed-user',exact:true}).first().waitFor();
  assert.equal((await api('a','state')).tabs.length,1);mark('registered and activated accounts keep a single fixed container window');
  const before=(await api('a','fixture')).map(r=>r.count);await contextA.close();await wait(3800);const after=(await api('a','fixture')).map(r=>r.count);assert.ok(after.every((n,i)=>n>before[i]));assert.equal((await api('a','resources')).vnc,false);
  mark('display transport stops without a viewer while every native script continues running');
  mark('closing the browser viewer leaves all native app scripts running');
  const restoredContext=await browser.newContext({viewport:{width:1200,height:1000}}),restoredPage=await restoredContext.newPage();activePage=restoredPage;
  await restoredPage.goto(base);await restoredPage.locator('input[name=username]').fill('fixed-user');await restoredPage.locator('input[name=password]').fill('correct horse battery staple 猫');await restoredPage.locator('#auth-submit').click();await until(()=>restoredPage.locator('#status').isHidden(),'new device login to same original app');
  assert.equal((await api('a','state')).tabs.length,1);await canvasClick(restoredPage,'a','[data-testid="toolbar-windows"]');
  await until(()=>api('a','markup').then(m=>m.html.includes('data-testid="windows-page"')),'original multiwindow list');
  await wait(350);await restoredPage.screenshot({path:path.join(out,'original-windows.png')});
  mark('logging in on a clean browser returns to the fixed app and original multiwindow list');
  compose('stop','portal');await wait(4500);compose('start','portal');await until(()=>fetch(base+'/healthz').then(r=>r.ok),'portal restarted');await until(async()=>await restoredPage.locator('#status').isHidden()&&await restoredPage.locator('#auth').isHidden(),'persistent session reconnect');
  const persisted=await restoredPage.evaluate(()=>fetch('/api/auth/me').then(r=>r.json()));assert.equal(persisted.identity.username,'fixed-user');assert.equal(persisted.identity.ready,true);mark('account login and fixed container binding survive portal restart');
  const signedCookie=(await restoredContext.cookies()).find(c=>c.name==='pipimao_desktop');
  assert.equal((await fetch(base+'/api/auth/logout',{method:'POST',headers:{Cookie:'pipimao_desktop='+signedCookie.value,'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await fetch(base+'/api/auth/logout',{method:'POST',headers:{Origin:'https://wrong.example',Cookie:'pipimao_desktop='+signedCookie.value,'Content-Type':'application/json'},body:'{}'})).status,403);
  await restoredPage.locator('#account').click();
  const retainedSocket=new WebSocket(base.replace('http:','ws:')+'/rfb',{headers:{Origin:base,Cookie:'pipimao_desktop='+signedCookie.value}});let socketClosed=false;retainedSocket.on('close',()=>{socketClosed=true;});retainedSocket.on('error',()=>{});await new Promise((r,j)=>{retainedSocket.once('open',r);retainedSocket.once('error',j);});
  await restoredPage.locator('#logout').click();await until(()=>restoredPage.locator('#guest').isVisible(),'logged out entry');await until(()=>socketClosed,'server terminates retained authenticated stream');
  assert.equal((await fetch(base+'/api/meta',{headers:{Cookie:'pipimao_desktop='+signedCookie.value}})).status,401);
  mark('logout invalidates access and cross-origin or missing-origin mutations are rejected');
  const fullContext=await browser.newContext(),full=await fullContext.newPage();await register(full,'waiting-user',codes[2]);await until(()=>full.locator('#auth-error').textContent().then(v=>v.includes('已满')),'capacity handling');
  assert.equal(await full.locator('#screen canvas').count(),0);await fullContext.close();mark('full container pool never gives a visitor another user environment');
  await resetB();await api('b','navigate',{url:'http://demo.pipimao.test/capacity?id=graphics-b&kind=webgl'});
  const graphics=await until(()=>api('b','benchmark-state').then(s=>s.pages.find(p=>p.identity==='graphics-b'&&p.graphics?.available&&p.frames>=30&&p.errors===0)),'sandboxed WebGL animation and pixel readback');
  mark('WebGL2 animation and pixel readback work in the original remote browser');
  await api('b','start',{config:config(1000)});await b.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await wait(3600);
  const offlineGraphics=(await api('b','benchmark-state')).pages.find(p=>p.identity==='graphics-b');assert.ok(offlineGraphics.frames>graphics.frames+10&&offlineGraphics.count>0&&offlineGraphics.errors===0);assert.equal((await api('b','resources')).vnc,false);
  await until(()=>api('b','ui-motion').then(states=>states.flat().length>0&&states.flat().every(s=>s==='paused')),'UI motion paused without freezing WebGL');
  await b.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await until(()=>api('b','ui-motion').then(states=>states.flat().some(s=>s==='running')),'UI motion restored');
  mark('offline UI animations pause while target WebGL frames and native scripts keep advancing');
  await b.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await until(()=>api('b','resources').then(v=>!v.viewers && !v.vnc),'no viewer for text workload');
  await resetB();
  const textId=(await api('b','state')).activeId,entry='http://demo.pipimao.test/static-capacity/u1-w1/';
  const textScript=config(100);textScript.global.cycles=1;textScript.steps[0].text='继续 u1-w1';textScript.steps[0].repeat=3;
  textScript.steps.unshift({id:'entry',type:'navigate-url',enabled:true,url:entry+'0'});
  textScript.steps.splice(1,0,
    {id:'wait-text',type:'wait-text',enabled:true,timeoutMs:3000,params:{text:'已执行'}},
    {id:'read-count',type:'capture-text',enabled:true,params:{variable:'count',after:'已执行',before:'次'}},
    {id:'check-count',type:'if-variable',enabled:true,params:{variable:'count',operator:'eq',expected:'0'}});
  await api('b','start',{config:textScript});
  await until(()=>api('b','state').then(s=>s.script.run?.status==='completed' && s.url===entry+'3'),'Chromium reached final page');
  const inspect=()=>api('b','benchmark-static-state',{from:1,to:Date.now()});
  const hidden=(await inspect()).runs.find(r=>r.id===textId);
  assert.equal(hidden.engine,'browser');
  assert.ok(hidden.run.logs.some(l=>l.message.endsWith('条件成立')),'remote browser page text reaches the variable branch');
  assert.ok((await api('b','benchmark-state')).pages.some(p=>p.url.startsWith(entry)));
  await b.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
  await until(()=>api('b','benchmark-state').then(s=>s.pages.some(p=>p.url===entry+'3')),'reconnected client shows the current browser page');
  const revealed=await inspect();
  assert.equal(revealed.runs.find(r=>r.id===textId).engine,'browser');
  assert.equal(revealed.pages.find(p=>p.identity==='u1-w1').count,3);
  assert.equal(revealed.pages.find(p=>p.identity==='u1-w1').errors,0);
  mark('disconnected Chromium navigated static pages and reconnect did not repeat an action');
  await resetB();
  const testVision=config(0);testVision.global.cycles=1;testVision.global.timeoutMs=15000;
  const editor={...testVision,steps:[{id:'picker',enabled:true,type:'if-visual',params:{source:'template'}}]};
  await api('b','test-vision-editor',{config:editor});
  const png=await b.evaluate(()=>{
    const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.fillStyle='#236ab1';ctx.fillRect(0,0,1,1);return c.toDataURL('image/png').split(',')[1];
  });
  await b.getByLabel('导入 PNG 模板').setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await until(()=>api('b','markup').then(m=>m.html.includes('模板已导入')),'remote PNG reaches original editor');
  await api('b','test-save-vision-editor');
  assert.equal((await api('b','state')).script.config.steps[0].params.template,'1x1:I2qx/w==');
  testVision.steps=visionSteps('http://demo.pipimao.test');
  await b.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  await until(()=>api('b','resources').then(v=>!v.viewers&&!v.vnc),'disconnect for visual workload');
  const visual=await api('b','start',{config:testVision});
  const result=await until(()=>api('b','state').then(s=>s.script.run?.id===visual.id&&['completed','failed'].includes(s.script.run.status)?s.script.run:null),'remote visual steps',60000);
  assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(result.logs.filter(l=>l.message.endsWith('条件成立')).length,3);
  assert.equal((await api('b','benchmark-state')).pages.find(p=>p.identity==='vision')?.count,1);
  mark('remote PNG upload and disconnected visual script passed including OCR and exactly one click');
  // Portal restart invalidates the independent admin session.
  await manager.reload();await manager.locator('#sign-in input').fill(privateEnv.PIPIMAO_ACTIVATION_ADMIN);
  await manager.locator('#sign-in button').click();
  const signedAgain=await browser.newPage();
  await signedAgain.goto(base);await signedAgain.locator('[name=username]').fill('fixed-user');
  await signedAgain.locator('[name=password]').fill('correct horse battery staple 猫');await signedAgain.locator('#auth-submit').click();
  await signedAgain.locator('#status').waitFor({state:'hidden'});
  await manager.locator('#dashboard').waitFor();await manager.screenshot({path:path.join(out,'activation-admin.png')});
  const seatButton=manager.locator('#users tr').filter({hasText:'fixed-user'}).getByRole('button',{name:'配置窗口'});
  await seatButton.click();
  await manager.locator('#seat-form [name=count]').fill('2');
  await manager.locator('#seat-form button[type=submit]').click();
  await manager.locator('#seat-editor').waitFor({state:'hidden'});
  await api('a','navigate',{url:'http://demo.pipimao.test/?id=retained'});
  await api('a','start',{config:config(200)});
  const parent=(await api('a','state')).activeId;
  await api('a','new-tab');assert.equal((await api('a','state')).tabs.length,2);
  await api('a','navigate',{url:'http://demo.pipimao.test/?id=expires'});
  await api('a','start',{config:config(200)});
  await seatButton.click();
  await manager.locator('#seat-dates input').nth(1).fill('2020-01-01T00:00:00');
  await manager.screenshot({path:path.join(out,'account-window-quotas.png')});
  await manager.locator('#seat-form button[type=submit]').click();
  await until(()=>api('a','state').then(s=>s.script.run?.status!=='running' && s.error?.includes('名额')),'individual remote seat expiry');
  const other=(await api('a','benchmark-state')).runs.find(r=>r.id===parent);
  assert.equal(other?.run?.status,'running');
  await seatButton.click();
  await manager.locator('#seat-dates input').nth(1).fill('');
  await manager.locator('#seat-form button[type=submit]').click();
  await manager.locator('#seat-editor').waitFor({state:'hidden'});
  assert.notEqual((await api('a','state')).script.run?.status,'running');
  await api('a','close-tab');
  mark('admin window editor increased remote quota, expired only seat 2, and renewal left its script stopped');
  const userCode=manager.locator('#codes tr').filter({hasText:'fixed-user'});
  await userCode.getByRole('button',{name:'停用'}).click();
  await until(()=>api('a','state').then(s=>s.script.run?.status!=='running'),'suspension stopped the background script');
  await userCode.getByRole('button',{name:'恢复'}).waitFor();
  await until(()=>api('a','resources').then(r=>r.viewers===0),'suspended viewer lost the stream');
  assert.equal(await signedAgain.evaluate(()=>fetch('/api/meta').then(r=>r.status)),403);
  assert.equal(await manager.evaluate(()=>fetch('/api/admin/state').then(r=>r.json()).then(s=>s.active)),1);
  await userCode.getByRole('button',{name:'恢复'}).click();await userCode.getByRole('button',{name:'停用'}).waitFor();
  await signedAgain.close();
  mark('administration issues single-use codes, enforces total seats and stops tasks on suspension');

  const sandbox=await api('a','sandbox');
  const sandboxB=await api('b','sandbox');assert.equal(sandboxB.noSandbox,false);sandbox.renderers.push(...sandboxB.renderers);
  assert.equal(sandbox.noSandbox,false);assert.ok(sandbox.renderers.length>0);
  assert.ok(sandbox.renderers.every(r=>r.levels>=2&&r.filters>=2));
  mark('actual Electron renderers keep namespace/seccomp sandbox without no-sandbox launch flags');
  assert.deepEqual(errors,[]);
  await browser.close();browser=null;
  const publicOrigin='https://browser.example.invalid',proxyKey=randomBytes(32).toString('hex');
  publicConfig=path.join(out,'public.compose.json');await fs.writeFile(publicConfig,JSON.stringify({services:{portal:{environment:{PIPIMAO_ORIGIN:publicOrigin,PIPIMAO_PROXY_KEY:proxyKey}}}}),{mode:0o600});
  compose('up','-d','--no-deps','--force-recreate','portal');await until(()=>fetch(base+'/healthz').then(r=>r.ok),'public ingress mode ready');
  const proxyHeaders={Host:'browser.example.invalid',Origin:publicOrigin,'X-Pipimao-Proxy':proxyKey,'X-Forwarded-For':'198.51.100.8'};
  const publicRequest=(route,options={})=>new Promise((resolve,reject)=>{const req=http.request(base+route,options,res=>{let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=chunk;});res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));});req.on('error',reject);req.setTimeout(10000,()=>req.destroy(Error('Public ingress timed out')));req.end(options.body);});
  assert.equal((await publicRequest('/',{headers:{Host:'browser.example.invalid'}})).status,403);
  const publicPage=await publicRequest('/',{headers:proxyHeaders});assert.equal(publicPage.status,200);assert.ok(publicPage.headers['content-security-policy'].includes('wss://browser.example.invalid'));
  const signed=await publicRequest('/api/auth/login',{method:'POST',headers:{...proxyHeaders,'Content-Type':'application/json'},body:JSON.stringify({username:'fixed-user',password:'correct horse battery staple 猫'})});
  assert.equal(signed.status,200);const secureCookie=signed.headers['set-cookie'][0];assert.match(secureCookie,/; Secure/);assert.match(secureCookie,/; HttpOnly/);assert.equal(JSON.parse(signed.body).identity.ready,true);
  mark('public HTTPS origin requires the trusted proxy and sets Secure HttpOnly login cookies');
  const publicSocket=new WebSocket(base.replace('http:','ws:')+'/rfb',{headers:{...proxyHeaders,Cookie:secureCookie.split(';')[0]}});publicSocket.on('error',()=>{});await new Promise((resolve,reject)=>{publicSocket.once('open',resolve);publicSocket.once('error',reject);});publicSocket.close();
  mark('trusted HTTPS gateway headers preserve authenticated WebSocket access to the fixed container');
  const rendererFiles=['src/renderer/App.tsx','src/renderer/styles.css','src/renderer/browser.css','src/renderer/scripts.css','src/renderer/components/ScriptDrawer.tsx'];
  const hashes={};for(const f of rendererFiles)hashes[f]=createHash('sha256').update(await fs.readFile(path.join(root,f))).digest('hex');
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,checks,sandbox,graphics,rendererSourceHashes:hashes,limitations:['Mobile Chromium emulation; real iOS Safari pending','Two-container local demonstration; public hosting and dynamic provisioning not enabled']},null,2));
  console.log('Results: '+out);
}catch(error){if(activePage&&!activePage.isClosed())await activePage.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:false,checks,error:error.stack},null,2));try{await fs.writeFile(path.join(out,'container.log'),compose('logs','--tail','30'));}catch{}throw error;}
finally{
  await browser?.close();
  // Only this fresh test project owns these disposable volumes. The local user project is untouched.
  if(/^pipimao-desktop-test-\d+$/.test(project))compose('down','-v');
}
