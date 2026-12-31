import {_electron as electron} from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {exerciseAiUi,exerciseAiPage,handleAiFixture} from './ai-ui.mjs';
import {exerciseItemHooks} from './item-hooks-ui.mjs';
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'pipimao-ai-'));
const out='test-results/ai-page-windows';await fs.mkdir(out,{recursive:true});
const server=http.createServer((req,res)=>{if(!handleAiFixture(req,res)){res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const env={...process.env,PIPIMAO_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.PIPIMAO_CLOUD_DESKTOP;
const packaged=process.env.PIPIMAO_TEST_WINDOWS_EXE;
const app=await electron.launch({executablePath:path.resolve(packaged||'node_modules/electron/dist/electron.exe'),args:packaged?[]:[process.cwd()],env});
let processLog='',mainPage;
app.process().stderr?.on('data',chunk=>{processLog=(processLog+String(chunk)).slice(-16000);});
try{
 await app.evaluate(({dialog})=>{dialog.showMessageBoxSync=()=>1;});
 for(let attempt=0;attempt<150;attempt++){mainPage=app.windows().find(p=>/\/dist-renderer\/index\.html(?:$|[?#])/.test(p.url()));if(mainPage)break;await new Promise(r=>setTimeout(r,100));}
 if(!mainPage)throw Error('Main renderer did not appear: '+app.windows().map(p=>p.url()).join(', '));
 const page=mainPage;await page.waitForFunction(()=>!!window.pipimao);
 console.log('AI configuration UI');
 const result=await exerciseAiUi((fn,arg)=>page.evaluate(fn,arg),'http://127.0.0.1:'+server.address().port);
 console.log('AI page execution');
 const operations=await exerciseAiPage((fn,arg)=>page.evaluate(fn,arg),'http://127.0.0.1:'+server.address().port,code=>app.evaluate(({webContents},code)=>webContents.getAllWebContents().find(c=>c.getURL().includes('/ai-page')).executeJavaScript(code),code));
 const itemHooks=await exerciseItemHooks((fn,arg)=>page.evaluate(fn,arg),async text=>{const file=path.join(profile,'hook-fixture.json');await fs.writeFile(file,text);return file;});
 await page.screenshot({path:out+'/assistant.png'});
 const saved=await fs.readFile(path.join(profile,'ai-settings-v1.json'),'utf8');
 if(saved.includes('ai-fixture-key'))throw Error('Windows credential was saved as plaintext');
 await fs.writeFile(out+'/result.json',JSON.stringify({...result,operations,itemHooks,keyEncrypted:true},null,2));
 console.log('PASS Windows AI UI, native transport, encrypted credential, checked application');
}catch(error){await fs.writeFile(out+'/process.log',processLog);console.error(error);const failedPage=mainPage||await app.firstWindow();await failedPage.evaluate(async()=>{const s=await window.pipimao.getState();await window.pipimao.stopScript(s.activeId);}).catch(()=>{});await failedPage.screenshot({path:out+'/failure.png',timeout:3000}).catch(()=>{});throw error;}
finally{await app.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(profile,{recursive:true,force:true});}
