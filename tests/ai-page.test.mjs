import test from 'node:test';
import assert from 'node:assert/strict';
import {runAiPageOperation,parseAiPageAction} from '../src/core/execution/ai-page-operation.ts';
import {createAdvancedStep} from '../src/shared/advanced-scripts.ts';
const snapshot={token:'snap',url:'https://example.test',title:'',text:'ready',signature:'fixed',width:300,height:500,scrollX:0,scrollY:0,targets:[{id:'e0',tag:'button',type:'button',label:'领取'}],note:''};
function scenario(decide){
 let hits=0;
 return {get hits(){return hits;},port:{available:()=>true,decide,capture:async()=>'',tap:async()=>{hits++;},
   evaluate:async code=>{if(code.includes('"op":"snapshot"'))return snapshot;hits++;return true;}}};
}
function step(){const s=createAdvancedStep('ai-page-operation','ai');Object.assign(s.params,{goal:'领取',maxActions:3,settleMs:1});return s;}
test('AI page schema rejects code, unknown controls and unapproved coordinates',()=>{
 for(const value of [{action:'javascript',code:'alert(1)'},{action:'click',target:'unknown'},{action:'click-point',x:50,y:50}])
  assert.throws(()=>parseAiPageAction(JSON.stringify(value),snapshot,false));
 assert.equal(parseAiPageAction('{"action":"click","target":"e0"}',snapshot,false).target,'e0');
});
test('AI page operation never repeats the same action against an unchanged page',async()=>{
 const s=scenario(async()=>JSON.stringify({action:'click',target:'e0'}));
 await assert.rejects(runAiPageOperation(s.port,step(),1000,new AbortController().signal),/重复派发/);
 assert.equal(s.hits,1);
});
test('stopping while the model is deciding prevents a late reply from clicking',async()=>{
 let release;
 const s=scenario(()=>new Promise(r=>{release=r;})),controller=new AbortController();
 const work=runAiPageOperation(s.port,step(),1000,controller.signal);
 await new Promise(r=>setTimeout(r,5));controller.abort();
 release('{"action":"click","target":"e0"}');
 await assert.rejects(work,/停止/);assert.equal(s.hits,0);
});
test('AI done does not bypass explicit completion text and a declared failure stops',async()=>{
 const s=scenario(async()=>'{"action":"done","reason":"已完成"}'),config=step();config.params.successText='奖励到账';
 await assert.rejects(runAiPageOperation(s.port,config,1000,new AbortController().signal),/未出现指定完成文字/);
 assert.equal(s.hits,0);
 const failed=scenario(async()=>'{"action":"fail","reason":"目标未找到"}');
 await assert.rejects(runAiPageOperation(failed.port,step(),1000,new AbortController().signal),/目标未找到/);
});
