import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {scriptCases} from './script-cases.mjs';
import {checkMatrixSchema,checkMatrixRejectedStart,checkMatrixRuntime} from './matrix-assertions.mjs';
import {checkMatrixEditor} from './matrix-editor.mjs';
import {chromium} from 'playwright';
import {runFormControlCase} from './form-controls-ui.mjs';
import {runRandomInputCase} from './random-input-ui.mjs';

export async function checkAndroidFormControls({port,go,read,url,delay,out}){
  const browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
  const results=[];
  try{
    const page=browser.contexts()[0].pages().find(p=>p.url().endsWith('/ui/index.html'));
    assert.ok(page);
    page.setDefaultTimeout(5000);
    const state=()=>page.evaluate(()=>window.pipimao.getState());
    async function poll(fn,expected=true){
      const end=Date.now()+15000;
      do {const value=await fn();if(typeof expected==='function'?expected(value):value===expected)return value;await delay(40);}while(Date.now()<end);
      throw Error('form scenario timed out');
    }
    const runners={'form-controls':runFormControlCase,'random-input':runRandomInputCase};
    const filter=process.env.PIPIMAO_MATRIX_FILTER ? new RegExp(process.env.PIPIMAO_MATRIX_FILTER) : null;
    const cases=scriptCases.filter(c=>Object.hasOwn(runners,c.phase) && (!filter || filter.test(c.id)));
    assert.ok(cases.length,'no matching form cases');
    for(const c of cases){
      try {
        await runners[c.phase]({page,state,poll,read,go,url,delay,out,archive:out},c);
        results.push({id:c.id,phase:c.phase,passed:true});
      } catch(error) {
        const run=(await state()).script.run;
        results.push({id:c.id,phase:c.phase,passed:false,error:error.message,message:run?.message});
      }
      if(results.length%10===0){
        console.log('Android form controls',results.length,'failed',results.filter(r=>!r.passed).length);
        await fs.writeFile(path.join(out,'form-controls.json'),JSON.stringify(results,null,2));
      }
    }
  }finally{
    await fs.writeFile(path.join(out,'form-controls.json'),JSON.stringify(results,null,2));
    await browser.close();
  }
  const failures=results.filter(r=>!r.passed);
  assert.equal(failures.length,0,JSON.stringify(failures.slice(0,2)));
  return results.length;
}

export async function checkAndroidEditors(port,out){
  const browser=await chromium.connectOverCDP('http://127.0.0.1:'+port);
  const results=[];
  try {
    const page=browser.contexts()[0].pages().find(page=>page.url().endsWith('/ui/index.html'));
    assert.ok(page,'expected original app UI');
    page.setDefaultTimeout(5000);
    const state=()=>page.evaluate(()=>window.pipimao.getState());
    const original=(await state()).script.config;
    const closeDrawer=async()=>{
      if(await page.getByTestId('script-editor').count())await page.getByRole('button',{name:'取消',exact:true}).click();
      if(await page.getByTestId('script-panel').count())await page.getByTestId('script-toggle').click();
    };
    try {
      const filter=process.env.PIPIMAO_MATRIX_FILTER ? new RegExp(process.env.PIPIMAO_MATRIX_FILTER) : null;
      const cases=scriptCases.filter(c=>c.phase==='ui' && (!filter || filter.test(c.id)));
      assert.ok(cases.length,'no matching editor cases');
      for(const c of cases){
        try{
          await closeDrawer();
          await checkMatrixEditor({page,c,state,closeDrawer});
          results.push({id:c.id,passed:true});
        }catch(error){
          results.push({id:c.id,passed:false,error:error.message});
        }
        if(results.length%20===0){
          console.log('Android editor',results.length,'failed',results.filter(r=>!r.passed).length);
          await fs.writeFile(path.join(out,'editors.json'),JSON.stringify(results,null,2));
        }
      }
    } finally {
      await fs.writeFile(path.join(out,'editors.json'),JSON.stringify(results,null,2));
      await closeDrawer();
      await page.evaluate(cfg=>window.pipimao.saveScript(cfg),original);
    }
    const failures=results.filter(r=>!r.passed);
    assert.equal(failures.length,0,JSON.stringify(failures.slice(0,2)));
    return results.length;
  } finally {
    await browser.close();
  }
}

// Use the same case definitions and result assertions as the Windows runner.
export async function checkAndroidMatrix({ui, site, isolated, tab, out, delay}) {
  const checks={schema:checkMatrixSchema,'reject-start':checkMatrixRejectedStart,runtime:checkMatrixRuntime};
  const filter=process.env.PIPIMAO_MATRIX_FILTER ? new RegExp(process.env.PIPIMAO_MATRIX_FILTER) : null;
  const phase=process.env.PIPIMAO_MATRIX_PHASE;
  const cases=scriptCases.filter(c=>Object.hasOwn(checks,c.phase) && (!phase || c.phase===phase) && (!filter || filter.test(c.id)));
  assert.ok(cases.length,'no matching Android matrix cases');
  const results=[];
  const state=()=>ui('window.pipimao.getState()');
  const page={evaluate:(fn,arg)=>ui(`(${fn.toString()})(${JSON.stringify(arg)})`)};
  const snapshot=()=>site('window.matrixSnapshot()');
  const original=(await state()).script.config;
  const filename=path.join(out,'matrix.json');
  async function poll(fn,expected=true){
    const deadline=Date.now()+12000;
    do{if(await fn()===expected)return;await delay(35);}while(Date.now()<deadline);
    throw Error('Android matrix state timed out');
  }
  try {
    for(const c of cases){
      try{
        if(c.phase!=='schema')await site(`window.resetMatrix(${JSON.stringify(c.setup||{})});true`);
        if(c.randomValue!==undefined)await isolated(`globalThis.__matrixRandom=Math.random;Math.random=()=>${Number(c.randomValue)};true`);
        await checks[c.phase]({c,page,state,poll,snapshot,delay});
        results.push({id:c.id,phase:c.phase,passed:true});
      } catch(error){
        const lastRun=(await state()).script.run;
        results.push({id:c.id,phase:c.phase,passed:false,error:error.message,message:lastRun?.message});
        await ui(`window.pipimao.stopScript(${JSON.stringify(tab)})`);
      } finally {
        if(c.randomValue!==undefined)await isolated('Math.random=globalThis.__matrixRandom;delete globalThis.__matrixRandom;true');
      }
      if(results.length%50===0){
        console.log('Android matrix',results.length,'/',cases.length,'failed',results.filter(r=>!r.passed).length);
        await fs.writeFile(filename,JSON.stringify(results,null,2));
      }
    }
  } finally {
    await fs.writeFile(filename,JSON.stringify(results,null,2));
    await page.evaluate(cfg=>window.pipimao.saveScript(cfg),original);
  }
  const failures=results.filter(r=>!r.passed);
  assert.equal(failures.length,0,JSON.stringify(failures.slice(0,4)));
  return Object.fromEntries(Object.keys(checks).map(phase=>[phase,results.filter(r=>r.phase===phase).length]));
}
