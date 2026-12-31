import assert from 'node:assert/strict';
import {createAdvancedStep} from '../src/shared/advanced-scripts.ts';
import {createDefaultScriptConfig,createNavigateUrlStep} from '../src/shared/scripts.ts';
export const aiFixtureStats={clicks:0};
export function handleAiFixture(req,res){
  if(req.url==='/ai-page-hit'&&req.method==='POST'){aiFixtureStats.clicks++;res.writeHead(204);res.end();return true;}
  if(req.url==='/ai-page'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    res.end("<!doctype html><meta name=\"viewport\" content=\"width=device-width\"><style>#claim{position:absolute;left:calc(50% - 60px);top:calc(50% - 20px);width:120px;height:40px}</style><select aria-label=地区><option value=a>甲</option><option value=b>乙</option></select><label>测试文本<input id=\"entry\"></label><button id=\"claim\" onclick=\"window.aiHits=(window.aiHits||0)+1;fetch('/ai-page-hit',{method:'POST'});document.getElementById('result').textContent='AI操作完成';this.textContent='已领取'\">领取奖励</button><output id=\"result\"></output><canvas width=\"120\" height=\"80\"></canvas><script>document.querySelector('canvas').getContext('2d').fillRect(0,0,120,80);</script>");return true;
  }
  if(req.url!=='/v1/chat/completions')return false;
  let body='';req.on('data',chunk=>{body+=chunk;});req.on('end',()=>{
    try{
      const data=JSON.parse(body);
      if(req.headers.authorization!=='Bearer ai-fixture-key'){res.writeHead(401);res.end('{}');return;}
      const content=data.messages[1].content;
      const context=JSON.parse(Array.isArray(content)?content[0].text:content);
      if(context.mode==='page-action'){
        const page=context.page;
        let answer;
        if(context.goal.includes('fixture-unsafe'))answer={action:'javascript',code:'window.aiHits=99'};
        else if(context.goal.includes('fixture-repeat'))answer={action:'click',target:page.targets.find(t=>t.id==='e0')?.id};
        else if(page.text.includes('AI操作完成'))answer={action:'done',reason:'页面出现AI操作完成'};
        else if(context.goal.includes('fixture-point'))answer={action:'click-point',x:50,y:50};
        else if(!context.history.some(h=>h.action==='fill'))answer={action:'fill',target:page.targets.find(t=>t.tag==='input').id,value:'AI测试'};
        else if(!context.history.some(h=>h.action==='select'))answer={action:'select',target:page.targets.find(t=>t.tag==='select').id,value:'b'};
        else answer={action:'click',target:page.targets.find(t=>t.tag==='button').id};
        const respond=()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}]}));};
        if(context.goal.includes('fixture-slow'))setTimeout(respond,2000);else respond();
        return;
      }
      const invalid=context.request.includes('fixture-invalid');
      const config=createDefaultScriptConfig();config.steps=[{...createNavigateUrlStep('ai-navigation'),url:'https://example.test/ai-target'}];
      const respond=()=>{res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({analysis:'AI 模拟分析完成',config:invalid?{version:99}:config})}}]}));};
      if(context.request.includes('fixture-cancel'))setTimeout(respond,2000);else respond();
    }catch{res.writeHead(400);res.end('{}');}
  });return true;
}
export async function exerciseAiUi(evaluate,origin){
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(fn,label){for(let i=0;i<100;i++){if(await evaluate(fn))return;await pause(70);}throw Error('AI UI timed out: '+label+' '+await evaluate(()=>document.querySelector('.ai-settings [role=status]')?.textContent));}
  const click=async text=>{const done=await evaluate(text=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent===text);if(!b)return false;b.click();return true;},text);assert.equal(done,true,'button '+text);await pause(50);};
  const fill=async(label,value)=>{await evaluate(({label,value})=>{const el=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));},{label,value});await pause(30);};
  console.log('AI UI open settings');
  await evaluate(()=>document.querySelector('[data-testid=toolbar-menu]').click());
  await wait(()=>!!document.querySelector('.menu-grid'),'menu');await click('设置');
  await wait(()=>document.querySelector('[aria-label="AI API 地址"]')?.disabled===false,'settings');
  await fill('AI API 地址',origin+'/v1');await fill('AI 模型名称','fixture-model');await fill('AI API Key','ai-fixture-key');
  console.log('AI UI save settings');
  await click('保存 AI 配置');
  await wait(()=>document.querySelector('.ai-settings [role=status]')?.textContent==='AI 配置已保存','saved settings');
  const conf=await evaluate(()=>window.pipimao.aiConfiguration());assert.equal(conf.hasKey,true);assert.equal(conf.model,'fixture-model');assert.ok(!JSON.stringify(conf).includes('ai-fixture-key'));
  console.log('AI UI test provider');
  await click('测试已保存的连接');
  await wait(()=>document.querySelector('.ai-settings [role=status]')?.textContent.includes('连接成功'),'connection');
  await evaluate(()=>document.querySelector('[data-testid=toolbar-back]').click());
  if(!await evaluate(()=>!!document.querySelector('.ai-toggle')))await evaluate(()=>document.querySelector('[data-testid=script-toggle]').click());
  await wait(()=>!!document.querySelector('.ai-toggle'),'drawer');
  await click('AI');
  const initialState=await evaluate(()=>window.pipimao.getState());
  const initial=JSON.stringify(initialState.script.config);
  await fill('AI 需求或问题','fixture-invalid');await click('分析并给出建议');
  await wait(()=>document.querySelector('.ai-body [role=alert]')?.textContent.includes('校验失败'),'invalid proposal');
  assert.equal(await evaluate(()=>document.querySelector('.ai-body')?.textContent.includes('应用建议到当前脚本')),false);
  assert.equal(await evaluate(async()=>JSON.stringify((await window.pipimao.getState()).script.config)),initial);
  await fill('AI 需求或问题','生成一个进入网址步骤');await click('分析并给出建议');
  await wait(()=>document.querySelector('.ai-result')?.textContent==='AI 模拟分析完成','analysis');
  await click('应用建议到当前脚本');
  assert.equal(await evaluate(async()=>JSON.stringify((await window.pipimao.getState()).script.config)),initial);
  await click('确认替换当前脚本');
  await wait(async()=>(await window.pipimao.getState()).script.config.steps[0]?.id==='ai-navigation','applied');
  const state=await evaluate(()=>window.pipimao.getState());
  assert.equal(state.script.run?.id,initialState.script.run?.id,'applying an AI proposal must not start a new run');
  assert.equal(state.script.run?.status,initialState.script.run?.status);
  // A stale base cannot overwrite subsequent edits through the host API.
  await assert.rejects(evaluate(async()=>{const s=await window.pipimao.getState();await window.pipimao.aiApply({tabId:s.activeId,base:{...s.script.config,steps:[]},config:s.script.config});}),/变化/);
  await fill('AI 需求或问题','fixture-cancel');await click('分析并给出建议');
  await wait(()=>document.querySelector('.ai-body')?.textContent.includes('取消分析'),'cancel button');
  await click('取消分析');
  assert.ok(await evaluate(()=>document.querySelector('.ai-body')?.textContent.includes('已取消')));
  await click("关闭");
  return {passed:true,settings:true,connection:true,invalidProposalRejected:true,confirmationRequired:true,staleApplyRejected:true,neverStarted:true,cancelled:true};
}


export async function exerciseAiPage(evaluate,origin,readPage){
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(fn,label){for(let i=0;i<180;i++){const v=await evaluate(fn);if(v)return v;await delay(60);}throw Error('AI page test timed out: '+label);}
  await evaluate(url=>window.pipimao.navigate(url),origin+'/ai-page');
  await wait(async()=>{const s=await window.pipimao.getState();return !s.loading&&s.mode==='web';},'fixture');
  // Verify the script is available through the shared editor.
  if(!await evaluate(()=>!!document.querySelector('[data-testid=script-add-type]')))await evaluate(()=>document.querySelector('[data-testid=script-toggle]').click());
  assert.ok(await evaluate(()=>Array.from(document.querySelector('[data-testid=script-add-type]').options).some(o=>o.value==='ai-page-operation')));
  function config(goal,screenshot=false){
    const config=createDefaultScriptConfig(),step=createAdvancedStep('ai-page-operation','ai-page-test');
    Object.assign(step.params,{goal,successText:'AI操作完成',maxActions:4,settleMs:150,screenshot});
    config.steps=[step];return config;
  }
  const start=async value=>{await evaluate(value=>window.pipimao.saveScript(value),value);return evaluate(value=>window.pipimao.startScript(value),value);};
  const done=async()=>wait(async()=>{const r=(await window.pipimao.getState()).script.run;if(r&&['completed','failed','stopped'].includes(r.status))return r;return false;},'completion');
  await start(config('fixture-dom 填写测试文本并领取奖励'));
  const dom=await done();assert.equal(dom.status,'completed',JSON.stringify(dom));
  assert.ok(dom.logs.some(l=>l.message.includes('完成文字验证通过')));
  if(readPage){assert.equal(await readPage('window.aiHits||0'),1);assert.equal(await readPage("document.getElementById('entry').value"),'AI测试');}

  await evaluate(url=>window.pipimao.navigate(url),origin+'/ai-page');
  await wait(async()=>!(await window.pipimao.getState()).loading,'reload');
  await start(config('fixture-slow 填写文本后领取奖励'));
  await delay(250);
  await evaluate(async()=>window.pipimao.stopScript((await window.pipimao.getState()).activeId));
  await delay(2300);
  assert.equal((await evaluate(()=>window.pipimao.getState())).script.run.status,'stopped');
  if(readPage){assert.equal(await readPage('window.aiHits||0'),0);assert.equal(await readPage("document.getElementById('entry').value"),'');}

  await start(config('fixture-unsafe'));
  assert.equal((await done()).status,'failed');
  await evaluate(url=>window.pipimao.navigate(url),origin+'/ai-page');
  await wait(async()=>!(await window.pipimao.getState()).loading,'vision fixture');
  await start(config('fixture-dom 截图填写并领取奖励',true));
  const vision=await done();assert.equal(vision.status,'completed',JSON.stringify(vision));
  await evaluate(url=>window.pipimao.navigate(url),origin+'/ai-page');
  await wait(async()=>!(await window.pipimao.getState()).loading,'coordinate fixture');
  await start(config('fixture-point 点击奖励按钮',true));
  const point=await done();assert.equal(point.status,'completed',JSON.stringify(point));
  if(readPage)assert.equal(await readPage('window.aiHits||0'),1);

  return {passed:true,domFillAndClick:true,successTextVerified:true,cancelled:true,untrustedCodeRejected:true,screenshotModelInput:true,coordinateClick:true};
}
