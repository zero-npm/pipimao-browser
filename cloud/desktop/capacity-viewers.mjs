import fs from 'node:fs/promises';
import {chromium} from 'playwright-core';
const setting=process.argv[2]||'all',seconds=Number(process.argv[3]||900),base=process.argv[4]||'http://127.0.0.1:18280';
if(setting!=='all'&&(!Number.isInteger(Number(setting))||Number(setting)<1||Number(setting)>64))throw Error('Invalid viewer count');
const file=process.argv[5];if(!file)throw Error('Provide the private session file for this isolated benchmark');
let stopping=false,generation,contexts=[];const deadline=Date.now()+seconds*1000;
process.on('SIGINT',()=>{stopping=true;});process.on('SIGTERM',()=>{stopping=true;});
const browser=await chromium.launch({channel:'chrome',headless:true,handleSIGINT:false,handleSIGTERM:false});
try{
  while(!stopping&&Date.now()<deadline){
    let health;
    try{const r=await fetch(base+'/healthz',{signal:AbortSignal.timeout(3000)});if(r.ok)health=await r.json();}catch{}
    if(health?.generation&&health.generation!==generation){
      const auth=await fs.readFile(file,'utf8').then(JSON.parse).catch(()=>null);
      if(!auth || auth.generation!==health.generation){await new Promise(r=>setTimeout(r,500));continue;}
      for(const context of contexts)await context.close();contexts=[];
      generation=health.generation;const count=setting==='all'?health.poolSize:Math.min(Number(setting),health.poolSize);
      console.log('POOL '+generation+' VIEWERS '+count);
      for(let i=0;i<count&&!stopping;i++){
        const context=await browser.newContext({viewport:{width:420,height:820}});contexts.push(context);
        await context.addCookies([{url:base,name:'pipimao_desktop',value:auth.tokens[i],httpOnly:true,sameSite:'Strict'}]);
        const page=await context.newPage();await page.goto(base);await page.locator('#screen canvas').waitFor();await page.locator('#status').waitFor({state:'hidden',timeout:60000});console.log('VIEWER '+(i+1)+' connected');
      }
    }
    await new Promise(r=>setTimeout(r,500));
  }
}finally{await browser.close();}
