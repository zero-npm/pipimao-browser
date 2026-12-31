import {_electron as electron} from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
const out=path.resolve('test-results/script-overlay',new Date().toISOString().replace(/[:.]/g,'-'));await fs.mkdir(out,{recursive:true});
const server=http.createServer((req,res)=>res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;background:linear-gradient(90deg,#d4e8d2,#b7d5eb);font:18px sans-serif}h1{white-space:nowrap}button{margin:20px;padding:12px}</style><h1>网页保持全宽，抽屉覆盖右侧</h1><button onclick="this.textContent=\'点击成功\'">测试交互</button>'));
await new Promise(r=>server.listen(0,'127.0.0.1',r));let app;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
try{
  const env={...process.env,PIPIMAO_USER_DATA:path.join(out,'profile')};delete env.ELECTRON_RUN_AS_NODE;delete env.PIPIMAO_CLOUD_DESKTOP;delete env.PIPIMAO_DEV_SERVER_URL;
  app=await electron.launch({executablePath:path.resolve('node_modules/electron/dist/electron.exe'),args:[process.cwd()],env,chromiumSandbox:true});
  await app.firstWindow();let page;
  for(let i=0;i<200&&!page;i++){page=app.windows().find(w=>w.url().startsWith('file:')&&w.url().includes('index.html'));if(!page)await wait(100);}
  assert.ok(page,'original application renderer was created');await page.waitForFunction(()=>!!window.pipimao);
  await page.evaluate(url=>window.pipimao.navigate(url),'http://127.0.0.1:'+server.address().port);await page.waitForFunction(async()=>!(await window.pipimao.getState()).loading);
  const measure=()=>app.evaluate(async({BrowserWindow})=>{const win=BrowserWindow.getAllWindows()[0],clip=win.contentView.children.find(v=>v.getVisible()&&v.children.length),view=clip.children[0];return{size:win.getContentSize(),bounds:view.getBounds(),clip:clip.getBounds(),viewport:await view.webContents.executeJavaScript('({width:innerWidth,height:innerHeight,x:scrollX,y:scrollY})')};});
  await wait(300);const before=await measure();
  await page.getByTestId('script-toggle').click();await page.getByTestId('script-panel').waitFor();await wait(300);
  const opened=await measure();assert.deepEqual(opened.size,before.size);assert.deepEqual(opened.viewport,before.viewport);assert.deepEqual(opened.bounds,before.bounds);assert.ok(opened.clip.width<before.clip.width);
  const stage=await page.getByTestId('browser-stage').boundingBox(),panel=await page.getByTestId('script-panel').boundingBox();assert.ok(panel.x<stage.x+stage.width);assert.equal(Math.round(stage.width),before.viewport.width);
  const shot=await app.evaluate(async({BrowserWindow,desktopCapturer})=>{const win=BrowserWindow.getAllWindows()[0],sources=await desktopCapturer.getSources({types:['window'],thumbnailSize:{width:900,height:1800}}),source=sources.find(s=>s.id===win.getMediaSourceId());if(!source)throw Error('Test window capture unavailable');return source.thumbnail.toPNG().toString('base64');});await fs.writeFile(path.join(out,'windows-overlay.png'),Buffer.from(shot,'base64'));
  await page.getByRole('separator',{name:'调整脚本侧栏宽度'}).press('ArrowLeft');await wait(200);const resized=await measure();assert.deepEqual(resized.viewport,before.viewport);assert.deepEqual(resized.size,before.size);assert.ok(resized.clip.width<opened.clip.width);
  await page.getByTestId('toolbar-back').click();await wait(200);assert.deepEqual(await measure(),before);
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,before,opened,resized},null,2));console.log('PASS Windows original app: drawer overlays page, resize keeps viewport, closing restores visible region');console.log(out);
}finally{await app?.close();await new Promise(r=>server.close(r));}
