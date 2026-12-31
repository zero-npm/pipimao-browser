import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createDefaultScriptConfig,createClickTextStep,createRunLocalScriptStep,parseScriptConfig} from '../src/shared/scripts.ts';
import {createAdvancedStep} from '../src/shared/advanced-scripts.ts';
import {ScriptRunner,ScriptHaltError} from '../src/main/script-runner.ts';
import {prepareScript,serializeScriptFile,readEditableScriptFile,firstPreparedStep,materializedConfig} from '../src/main/local-scripts.ts';
import {checkDeviceScriptVersion,checkScriptVersion} from '../src/core/account/script-library.ts';
const click=(id,patch={})=>({...createClickTextStep(id),text:id,...patch});
const config=(steps,global={})=>({...createDefaultScriptConfig(),steps,global:{intervalMs:0,timeoutMs:1000,cycles:1,onError:'stop',...global}});
const hook=stepId=>({kind:'step',stepId});
async function finish(runner,id='hooks'){
  for(let i=0;i<500;i++){const value=runner.get(id);if(value&&!['running','paused'].includes(value.status))return value;await new Promise(r=>setTimeout(r,2));}
  throw Error('Hook run did not settle');
}
function target(calls,override={}){return {id:'hooks',available:()=>true,clickText:async s=>{calls.push(s.id);return 'ok';},...override};}
test('item hooks wrap each eligible repetition, skip disabled/exhausted items and do not recursively trigger themselves',async()=>{
  const calls=[],runner=new ScriptRunner(()=>{}),c=config([click('pre',{enabled:false}),click('post',{enabled:false}),click('main',{repeat:2,limit:2}),click('off',{enabled:false})],{cycles:2,beforeEach:hook('pre'),afterEach:hook('post')});
  runner.start(c,target(calls));const state=await finish(runner);
  assert.equal(state.status,'completed',state.message);assert.equal(state.completedSteps,2);
  assert.deepEqual(calls,['pre','main','post','pre','main','post']);
});
test('an inline hook may refer to the item itself without recursion; testing one item keeps hooks',async()=>{
  const calls=[],runner=new ScriptRunner(()=>{}),c=config([click('main'),click('other')],{cycles:5,beforeEach:hook('main')});
  runner.start(c,target(calls),'main');assert.equal((await finish(runner)).status,'completed');assert.deepEqual(calls,['main','main']);
});
test('recoverable body errors still run after hook before applying the ordinary error policy',async()=>{
  const calls=[],runner=new ScriptRunner(()=>{}),c=config([click('post',{enabled:false}),click('bad'),click('next')],{onError:'continue',afterEach:hook('post')});
  runner.start(c,target(calls,{clickText:async s=>{calls.push(s.id);if(s.id==='bad')throw Error('body failed');return 'ok';}}));
  assert.equal((await finish(runner)).status,'failed');assert.deepEqual(calls,['bad','post','next','post']);
});
test('a failed before hook stops even with continue policy, without running the body or after hook',async()=>{
  const calls=[],runner=new ScriptRunner(()=>{}),c=config([click('pre',{enabled:false}),click('post',{enabled:false}),click('main')],{onError:'continue',beforeEach:hook('pre'),afterEach:hook('post')});
  runner.start(c,target(calls,{clickText:async s=>{calls.push(s.id);throw Error('pre failed');}}));
  const state=await finish(runner);assert.equal(state.status,'failed');assert.match(state.message,/前置脚本失败/);assert.deepEqual(calls,['pre']);
});
test('uncertain dispatch and manual stop never run after hooks',async()=>{
  for(const stop of [false,true]){
    const calls=[],runner=new ScriptRunner(()=>{}),c=config([click('post',{enabled:false}),click('main')],{afterEach:hook('post')});
    runner.start(c,target(calls,{clickText:async s=>{calls.push(s.id);if(stop){runner.stop('hooks');return 'stopped';}throw new ScriptHaltError('结果不确定');}}));
    assert.equal((await finish(runner)).status,stop?'stopped':'failed');assert.deepEqual(calls,['main']);
  }
});
test('file hooks resolve relative paths and keep a validated snapshot; hooks inside a hook file are suppressed',async()=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'pipimao-item-hooks-'));
  try{
    fs.writeFileSync(path.join(folder,'leaf.json'),serializeScriptFile(config([click('leaf')]),'leaf'));
    const nested={...createRunLocalScriptStep('nested'),filePath:'./leaf.json'};
    fs.writeFileSync(path.join(folder,'before.json'),serializeScriptFile(config([nested],{beforeEach:{kind:'file',filePath:'missing-must-not-load.json'}}),'before'));
    const source=config([click('main')],{beforeEach:{kind:'file',filePath:'./before.json'}});
    const root=path.join(folder,'root.json');fs.writeFileSync(root,serializeScriptFile(source,'root'));
    const loaded=await readEditableScriptFile(root);
    assert.equal(loaded.config.global.beforeEach.filePath,path.join(folder,'before.json'));
    const plan=await prepareScript(loaded.config,undefined,new AbortController().signal);
    assert.equal(firstPreparedStep(plan).id,'leaf');assert.equal(materializedConfig(plan).global.beforeEach.filePath,path.join(folder,'before.json'));
    fs.writeFileSync(path.join(folder,'leaf.json'),'broken after preflight');
    const calls=[],runner=new ScriptRunner(()=>{});runner.start(loaded.config,target(calls),undefined,plan);
    assert.equal((await finish(runner)).status,'completed');assert.deepEqual(calls,['leaf','main']);
  }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
test('invalid hook references fail preflight and browser actions can be prepared as hooks',async()=>{
  const missing=config([click('main')],{beforeEach:hook('deleted')});
  await assert.rejects(prepareScript(missing,undefined,new AbortController().signal),/已删除/);
  const ai=createAdvancedStep('ai-page-operation','ai');ai.params.goal='点击目标';ai.enabled=false;
  const c=config([ai,click('main')],{beforeEach:hook('ai')});
  const plan=await prepareScript(c,undefined,new AbortController().signal);
  for(const h of [{kind:'file',filePath:''},{kind:'file',filePath:'bad\0path'},{kind:'step',stepId:''},{kind:'code',code:'alert(1)'}])
    assert.throws(()=>parseScriptConfig({...c,global:{...c.global,beforeEach:h}}));
});
test('device libraries preserve hook files locally while portable account libraries reject local paths',()=>{
  const version={id:randomUUID(),name:'hook files',time:Date.now(),config:config([click('main')],{beforeEach:{kind:'file',filePath:'C:/private/hook.json'}})};
  assert.equal(checkDeviceScriptVersion(version).config.global.beforeEach.filePath,'C:/private/hook.json');
  assert.throws(()=>checkScriptVersion(version),/本机文件/);
});
