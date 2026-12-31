import {_electron as electron} from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {exerciseLegacy,handleLegacyFixture} from './legacy-ui.mjs';
const profile=await fs.mkdtemp(path.join(os.tmpdir(),'ppm-legacy-'));
const out='test-results/legacy-windows';await fs.mkdir(out,{recursive:true});
const server=http.createServer((req,res)=>{if(!handleLegacyFixture(req,res)){res.writeHead(404);res.end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port,env={...process.env,PIPIMAO_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.PIPIMAO_CLOUD_DESKTOP;
const app=await electron.launch({executablePath:path.resolve(process.env.PIPIMAO_TEST_WINDOWS_EXE||'node_modules/electron/dist/electron.exe'),args:process.env.PIPIMAO_TEST_WINDOWS_EXE?[]:[process.cwd()],env});let page;
try{
 for(let i=0;i<150;i++){page=app.windows().find(p=>/\/dist-renderer\/index\.html(?:$|[?#])/.test(p.url()));if(page)break;await new Promise(r=>setTimeout(r,100));}assert.ok(page);await page.waitForFunction(()=>window.pipimao);
 await page.getByTestId('script-toggle').click();await page.getByTestId('script-import-legacy').click();
 await page.getByTestId('legacy-file-input').setInputFiles([{name:'plain.zds',mimeType:'text/plain',buffer:Buffer.from('{"脚本类型":"点击文字","点击文字":"compat_ready"}')}]);
 await page.getByText('转换预览：1项，1个结果文件。保存后替换当前窗口脚本。',{exact:true}).waitFor();
 await page.getByRole('button',{name:'保存',exact:true}).last().click();
 await page.getByTestId('script-editor').waitFor({state:'hidden'});
 assert.equal((await page.evaluate(()=>window.pipimao.getState())).script.config.steps[0].text,'compat_ready');
 const result=await exerciseLegacy((fn,arg)=>page.evaluate(fn,arg),origin,code=>app.evaluate(({webContents},{code,origin})=>webContents.getAllWebContents().find(c=>c.getURL().startsWith(origin+'/legacy-page')).executeJavaScript(code),{code,origin}));
 await page.screenshot({path:out+'/shared-ui.png'});await fs.writeFile(out+'/result.json',JSON.stringify(result,null,2));console.log('PASS Windows legacy import and plugin:',result.checks.length,'groups');
}catch(error){if(page)await page.screenshot({path:out+'/failure.png'}).catch(()=>{});throw error;}
finally{await app.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(profile,{recursive:true,force:true});}
