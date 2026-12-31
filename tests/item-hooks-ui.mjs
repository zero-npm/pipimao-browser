import assert from 'node:assert/strict';
import {createDefaultScriptConfig} from '../src/shared/scripts.ts';
import {createAdvancedStep} from '../src/shared/advanced-scripts.ts';
import {serializeScriptFile} from '../src/shared/script-files.ts';
export async function exerciseItemHooks(evaluate,writeFile){
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const mark=(id,text,enabled=true)=>{const s=createAdvancedStep('script-info',id);s.params.text=text;s.enabled=enabled;return s;};
  const config=createDefaultScriptConfig();config.global.intervalMs=0;config.global.onError='stop';
  config.steps=[mark('hook-pre','HOOK_PRE',false),mark('hook-post','HOOK_POST',false),{...mark('hook-body','HOOK_BODY'),repeat:2},mark('hook-last','HOOK_LAST')];
  await evaluate(c=>window.pipimao.saveScript(c),config);
  async function wait(fn,label,attempts=120){for(let i=0;i<attempts;i++){const result=await evaluate(fn);if(result)return result;await delay(50);}throw Error('Hook UI timeout '+label);}
  // Native save is an external test action; reopen the editor to load that
  // snapshot rather than editing the drawer's earlier in-progress draft.
  if(await evaluate(()=>!!document.querySelector('[aria-label="编辑全局配置"]'))){await evaluate(()=>document.querySelector('[data-testid=script-toggle]').click());await wait(()=>!document.querySelector('[aria-label="编辑全局配置"]'),'close stale drawer');}
  await evaluate(()=>document.querySelector('[data-testid=script-toggle]').click());
  await wait(()=>!!document.querySelector('[aria-label="编辑全局配置"]'),'drawer');
  await evaluate(()=>document.querySelector('[aria-label="编辑全局配置"]').click());
  await wait(()=>!!document.querySelector('[data-testid=script-beforeEach-kind]'),'global editor');
  async function select(id,value){await evaluate(({id,value})=>{const el=document.querySelector('[data-testid="'+id+'"]');el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));},{id,value});await delay(40);}
  for(const [key,id] of [['beforeEach','hook-pre'],['afterEach','hook-post']]){await select('script-'+key+'-kind','step');await select('script-'+key+'-step',id);}
  await evaluate(()=>document.querySelector('[data-testid=script-editor-save]').click());
  await wait(()=>!document.querySelector('[data-testid=script-editor]'),'save');
  const saved=(await evaluate(()=>window.pipimao.getState())).script.config;
  assert.deepEqual(saved.global.beforeEach,{kind:'step',stepId:'hook-pre'});assert.deepEqual(saved.global.afterEach,{kind:'step',stepId:'hook-post'});
  const messages=run=>run.logs.filter(l=>l.level==='success'&&l.message.includes('脚本说明：HOOK_')).map(l=>l.message.split('脚本说明：')[1]);
  async function run(c,id){await evaluate(c=>window.pipimao.saveScript(c),c);await evaluate(({c,id})=>window.pipimao.startScript(c,id),{c,id});const result=await wait(async()=>{const s=(await window.pipimao.getState()).script.run;return s&&!['running','paused'].includes(s.status)?s:false;},'execution',1400);assert.equal(result.status,'completed',JSON.stringify(result));return result;}
  assert.deepEqual(messages(await run(saved)),['HOOK_PRE','HOOK_BODY','HOOK_POST','HOOK_PRE','HOOK_BODY','HOOK_POST','HOOK_PRE','HOOK_LAST','HOOK_POST']);
  let file=false;
  if(writeFile){
    const nested=createDefaultScriptConfig();nested.global.intervalMs=0;nested.steps=[mark('file-pre','HOOK_FILE')];
    const filePath=await writeFile(serializeScriptFile(nested,'前置测试'));
    const c={...saved,global:{...saved.global,beforeEach:{kind:'file',filePath}}};
    assert.deepEqual(messages(await run(c,'hook-body')),['HOOK_FILE','HOOK_BODY','HOOK_POST','HOOK_FILE','HOOK_BODY','HOOK_POST']);file=true;
  }
  await evaluate(()=>document.querySelector('[data-testid=script-toggle]').click());
  await wait(()=>!document.querySelector('[aria-label="编辑全局配置"]'),'close after external save');
  await evaluate(()=>document.querySelector('[data-testid=script-toggle]').click());
  await wait(()=>!!document.querySelector('[aria-label="编辑全局配置"]'),'reload drawer');
  await evaluate(()=>document.querySelector('[aria-label="编辑全局配置"]').click());
  await wait(()=>!!document.querySelector('[data-testid=script-beforeEach-kind]'),'clear editor');
  await select('script-beforeEach-kind','');await select('script-afterEach-kind','');
  await evaluate(()=>document.querySelector('[data-testid=script-editor-save]').click());
  await wait(()=>!document.querySelector('[data-testid=script-editor]'),'clear save');
  const cleared=(await evaluate(()=>window.pipimao.getState())).script.config;
  assert.equal(cleared.global.beforeEach,undefined);assert.equal(cleared.global.afterEach,undefined);
  assert.deepEqual(messages(await run(cleared,'hook-body')),['HOOK_BODY','HOOK_BODY']);
  return {passed:true,sharedGlobalEditor:true,perRepetitionOrder:true,disabledReferenceCallable:true,file,cleared:true};
}
