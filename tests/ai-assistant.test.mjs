import test from 'node:test';
import assert from 'node:assert/strict';
import {AiAssistant,aiEndpoint,aiContext} from '../src/core/ai-assistant.ts';
import {createDefaultScriptConfig,createSubmitFormStep} from '../src/shared/scripts.ts';

function harness(send){
  let saved={endpoint:'https://ai.test/v1/chat/completions',model:'fixture',hasKey:true};
  const packets=[];
  const ai=new AiAssistant({load:async()=>saved,save:async value=>{saved={...value,hasKey:!!value.apiKey};},
    send:async(...args)=>{packets.push(args);return send(...args);}});
  return {ai,packets};
}
const input=()=>({id:crypto.randomUUID(),prompt:'帮我配置表单',config:createDefaultScriptConfig(),logs:[]});
test('AI base endpoints, plaintext suggestions, invalid configs and HTTP errors',async()=>{
  assert.equal(aiEndpoint('https://ai.test/v1/'),'https://ai.test/v1/chat/completions');
  assert.equal(aiEndpoint('http://127.0.0.1:8080/v1/chat/completions'),'http://127.0.0.1:8080/v1/chat/completions');
  assert.throws(()=>aiEndpoint('https://key@ai.test/v1'));
  const {ai}=harness(async()=>({status:200,text:JSON.stringify({choices:[{message:{content:JSON.stringify({analysis:'检查文字',config:{bad:true}})}}]})}));
  const result=await ai.analyze(input());assert.equal(result.config,null);assert.match(result.warning,/校验失败/);
  const plain=harness(async()=>({status:200,text:JSON.stringify({choices:[{message:{content:'先停止脚本再检查'}}]})}));
  assert.equal((await plain.ai.analyze(input())).config,null);
  const denied=harness(async()=>({status:401,text:'secret API key'}));
  await assert.rejects(denied.ai.analyze(input()),/鉴权失败/);
});
test('AI redacts form values and private URLs, restores them only on the local candidate',async()=>{
  const request=input(),step=createSubmitFormStep('login');
  step.inputs=[{index:1,value:'private-password',secret:true,range:step.range}];step.text='登录';
  request.config.steps=[step];
  const {ai,packets}=harness(async(_url,body)=>{
    assert.ok(!body.includes('private-password'));
    const context=JSON.parse(JSON.parse(body).messages[1].content);
    return {status:200,text:JSON.stringify({choices:[{message:{content:JSON.stringify({analysis:'已分析',config:context.config})}}]})};
  });
  const result=await ai.analyze(request);assert.equal(result.config.steps[0].inputs[0].value,'private-password');
  assert.equal(packets.length,1);
  assert.equal(JSON.stringify(aiContext(request)).includes('private-password'),false);
});
test('AI cancellation aborts the transport and releases its running request',async()=>{
  const {ai}=harness(async(_url,_body,signal)=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true})));
  const request=input(),work=ai.analyze(request);
  await new Promise(resolve=>setTimeout(resolve,5));
  await assert.rejects(ai.analyze(input()),/正在分析/);
  ai.cancel(request.id);await assert.rejects(work,/取消或超时/);
});
