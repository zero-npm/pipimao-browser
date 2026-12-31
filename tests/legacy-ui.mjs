import assert from 'node:assert/strict';
export function handleLegacyFixture(req,res){
 if(req.url==='/legacy-large.css'){res.writeHead(200,{'Content-Type':'text/css'});res.end('/*'+'x'.repeat(24*1024)+'*/');return true;}
 if(req.url==='/legacy-large'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html><link rel="stylesheet" href="/legacy-large.css"><!--'+'x'.repeat(2*1024*1024)+'--><a href="/legacy-last">乙</a>');return true;}
 if(req.url==='/legacy-error'){res.writeHead(503,{'Content-Type':'application/json'});res.end('{"error":"fixture unavailable"}');return true;}
 if(req.url==='/legacy-json'){let text='';req.on('data',b=>text+=b);req.on('end',()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({body:JSON.parse(text),contentType:req.headers['content-type']}));});return true;}
 if(req.url==='/legacy-form'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<form action="/legacy-submitted"><input name="a"><input name="b"><button>提交表单</button></form><a href="/legacy-first">甲</a><a href="/legacy-last">乙</a>');return true;}
 if(req.url==='/legacy-links-browser'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<script>window.legacyBrowser=true</script><button>不能误点此按钮</button><a href="/legacy-first">甲</a><a href="/legacy-last">乙</a>');return true;}
 if(req.url==='/legacy-api'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,cookie:req.headers.cookie||'',method:req.method}));return true;}
 if(req.url?.startsWith('/legacy-')){
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Set-Cookie':'legacy_fixture=owned; Path=/; SameSite=Lax'});
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>兼容插件测试</title><p>开始 42 结束</p><input id="answer"><input id="check" type="checkbox"><textarea id="memo"></textarea><div id="plain" contenteditable="true">原值</div><select id="multi" multiple><option value="a">A</option><option value="b">B</option></select><button id="submit" onclick="this.dataset.hit=String(Number(this.dataset.hit||0)+1);document.querySelector('output').textContent='结果:'+document.querySelector('#answer').value">提交</button><output></output>`);return true;
 }
 return false;
}
const source=code=>[{name:'main.zds',text:JSON.stringify({脚本类型:'全局变量',执行延迟:0,时间单位:'毫秒',循环次数:1})+'\n'+JSON.stringify({脚本类型:'执行插件',执行插件:'plugin.zdjs',插件参数:['开始','结束','提交']})},{name:'plugin.zdjs',text:code}];
/** The same exercise runs through the real bridge on all three platforms. */
export async function exerciseLegacy(evaluate,origin,inspect){
 const logs=[];const mark=value=>{logs.push(value);console.log('LEGACY PASS '+value);};
 const nav=()=>evaluate(async url=>{await window.pipimao.navigate(url);},origin+'/legacy-page');
 const imported=async(code,patch={})=>evaluate(async({files,patch})=>{
  const state=await window.pipimao.getState();const result=await window.pipimao.importLegacy({tabId:state.activeId,base:state.script.config,entry:'main.zds',files,options:{allowPluginNetwork:patch.allowNetwork===true,allowPluginWindows:patch.allowWindows===true}});
  Object.assign(result.config.steps[0].params,patch);result.config.global.timeoutMs=15000;result.config.global.onError='stop';await window.pipimao.saveScript(result.config);return result;
 },{files:source(code),patch});
 const finish=async config=>{
  const started=await evaluate(c=>window.pipimao.startScript(c),config);const end=Date.now()+20000;
  while(Date.now()<end){const state=await evaluate(()=>window.pipimao.getState());if(state.script.run?.id===started.id&&!['running','paused'].includes(state.script.run.status))return state.script.run;await new Promise(r=>setTimeout(r,50));}throw Error('Legacy plugin did not settle');
 };
 await nav();
 const code=`async function main(start,end,button){
   if(start!=='开始'||end!=='结束')throw Error('参数数组未传入');
   const doc=zd.getDoc();if(!doc.innerText.includes('42'))throw Error('缺少同步页面文字');
   doc.querySelector('#answer').value='42';doc.querySelector('#check').checked=true;for(const option of doc.querySelector('#multi').options)option.selected=true;
   zd.setDoc(doc);zd.setPlugState('兼容测试填写');await zd.clickText(button);
   const fresh=await zd.getDoc();if(!fresh.textContent.includes('结果:42'))throw Error('没有读取到最新页面');
   await zd.setTmpValue('count',String(Number(zd.getTmpValue('count')||0)+1));
   if(!zd.getUrl().includes('/legacy-page')||!zd.getTitle().includes('兼容插件'))throw Error('页面元数据错误');
 }`;
 let result=await imported(code),run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));
 if(inspect)assert.deepEqual(await inspect(`({answer:document.querySelector('#answer').value,checked:document.querySelector('#check').checked,selected:Array.from(document.querySelector('#multi').selectedOptions).map(o=>o.value),hits:document.querySelector('#submit').dataset.hit})`),{answer:'42',checked:true,selected:['a','b'],hits:'1'});
 mark('main参数、同步与异步DOM、非等待表单回写、复选和多选、点击只执行一次');
 result=await imported(`async function main(){if(zd.getTmpValue('count')!=='1')throw Error('临时变量未保留');await zd.runScript({脚本类型:'逻辑脚本-出现文字',出现文字:'42','出现文字,则执行':[{脚本类型:'脚本说明',脚本说明:'inline branch'}]});await zd.goto(${JSON.stringify(origin+'/legacy-finish')});if(!zd.getUrl().includes('/legacy-finish'))throw Error('导航后快照未更新');}`);
 run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));mark('窗口临时变量、嵌套脚本及导航后快照');
 await nav();
 result=await imported(`async function main(){const r=await zd.reqApi({url:${JSON.stringify(origin+'/legacy-api')},method:'GET'});if(!r.ok||!r.cookie.includes('legacy_fixture=owned'))throw Error('请求没有使用本窗口Cookie');await zd.reqGet(${JSON.stringify(origin+'/legacy-api')});if(!await zd.reqBase64(${JSON.stringify(origin+'/legacy-api')}))throw Error('空响应');}`,{allowNetwork:true});
 run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));mark('显式授权网络及本窗口Cookie');
 result=await imported(`async function main(){await zd.reqGet(${JSON.stringify(origin+'/legacy-api')});}`);
 run=await finish(result.config);assert.equal(run.status,'failed',JSON.stringify(run));mark('网络默认拒绝');
 result=await imported(`function main(){return zd.getWindows();}`);run=await finish(result.config);assert.equal(run.status,'failed',JSON.stringify(run));
 result=await imported(`async function main(){const windows=zd.getWindows();if(!windows.length)throw Error('窗口为空');await zd.getCurrentWindow().setName('兼容窗口');}`,{allowWindows:true});run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));assert.equal((await evaluate(()=>window.pipimao.getState())).tabs.find(t=>t.id===run.tabId).name,'兼容窗口');mark('窗口管理默认拒绝、授权后可设置名称');
 result=await imported(`async function main(){const doc=zd.getDoc();doc.innerHTML='<p>replacement</p>';await zd.setDoc(doc);}`);run=await finish(result.config);assert.equal(run.status,'failed');mark('整页替换明确拒绝');
 result=await imported(`async function main(){await api.delay(2000);await zd.clickText('提交');}`);
 const started=await evaluate(c=>window.pipimao.startScript(c),result.config);await new Promise(r=>setTimeout(r,200));await evaluate(id=>window.pipimao.stopScript(id),started.tabId);await new Promise(r=>setTimeout(r,2200));assert.equal((await evaluate(()=>window.pipimao.getState())).script.run.status,'stopped');mark('手动停止后不继续点击');
 const state=await evaluate(()=>window.pipimao.getState());let rejected=false;
 try{await evaluate(async files=>{const s=await window.pipimao.getState();return window.pipimao.importLegacy({tabId:'stale-tab',base:s.script.config,entry:'main.zds',files});},source(code));}catch{rejected=true;}
 assert.ok(rejected);assert.deepEqual((await evaluate(()=>window.pipimao.getState())).script.config,state.script.config);mark('失效窗口不能覆盖配置');
 await evaluate(()=>window.pipimao.action('home'));
 result=await imported(`async function main(){await zd.goto(${JSON.stringify(origin+'/legacy-page')});}`);
 run=await finish(result.config);assert.equal(run.status,'failed',JSON.stringify(run));mark('兼容页面插件从首页启动时统一要求先打开网页');
 await nav();
 result=await imported(`async function main(){if(this!==globalThis||this.zd!==zd)throw Error('main全局上下文不兼容');const d=zd.getDoc();d.querySelector('#answer').setAttribute('value','84');d.querySelector('#check').setAttribute('checked','');d.querySelector('#memo').textContent='属性表单';d.querySelector('#plain').textContent='编辑文字';for(const o of d.querySelector('#multi').options)o.setAttribute('selected','');await zd.setDoc(d);const fresh=await zd.getDoc();if(fresh.querySelector('#answer').value!=='84'||!fresh.querySelector('#check').checked||fresh.querySelector('#memo').value!=='属性表单'||fresh.querySelector('#plain').textContent!=='编辑文字'||fresh.querySelector('#multi').selectedOptions.length!==2)throw Error('属性回写不兼容');}`);
 run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));mark('属性式表单、textarea默认内容、纯文字contenteditable及main全局上下文');
 result=await imported(`async function main(){let caught=false;try{await zd.reqGet('/legacy-error');}catch(e){caught=true;}if(!caught)throw Error('请求错误没有进入catch');const reply=await zd.reqApi({url:'/legacy-json',method:'POST',contentType:'application/json',dataType:'json',data:{value:42,nested:{ok:true}},timeout:2000});if(reply.body.value!==42||!reply.body.nested.ok)throw Error('JSON请求内容不兼容');await zd.setPlugState('catch后正常继续');}`,{allowNetwork:true});
 run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));mark('相对HTTP地址、JSON请求选项、catch后继续执行');
 result=await imported(`function main(){zd.reqGet('/legacy-error');}`,{allowNetwork:true});run=await finish(result.config);assert.equal(run.status,'failed',JSON.stringify(run));mark('未处理异步请求错误不会被吞掉');
 result=await imported(`async function main(){legacySloppyFixture='ok';if(globalThis.legacySloppyFixture!=='ok'||this.zd!==zd)throw Error('普通JS执行模式改变');const a=zd.setTmpValue('optimisticA','1');zd.setTmpValue('optimisticB','2');await a;if(zd.getTmpValue('optimisticB')!=='2')throw Error('旧应答覆盖了较新的临时变量');await zd.setPlugState('普通JS执行模式正常');}`);run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));mark('普通JS全局变量与不等待临时变量写入保持原有语义');
 const importRows=rows=>evaluate(async rows=>{const s=await window.pipimao.getState();return window.pipimao.importLegacy({tabId:s.activeId,base:s.script.config,entry:'main.zds',files:[{name:'main.zds',text:[{脚本类型:'全局变量',执行延迟:0,时间单位:'毫秒',循环次数:1},...rows].map(r=>JSON.stringify(r)).join('\n')}]});},rows);
 await evaluate(url=>window.pipimao.navigate(url),origin+'/legacy-form');
 result=await importRows([{脚本类型:'输入框提交',按钮文字:'提交表单',输入框1:'42',输入框2:'ab[0-9]{3}',输入为正则:true}]);run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));
 let url=new URL((await evaluate(()=>window.pipimao.getState())).url);assert.equal(url.pathname,'/legacy-submitted');assert.equal(url.searchParams.get('a'),'42');assert.match(url.searchParams.get('b'),/^ab\d{3}$/);mark('原格式输入框N与有界正则表单导入后直接提交');
 for(const path of ['/legacy-form','/legacy-links-browser','/legacy-large'])for(const text of ['甲;乙','']){
  await evaluate(url=>window.pipimao.navigate(url),origin+path);result=await importRows([{脚本类型:'点击文字',点击文字:text,多个筛选:-1}]);run=await finish(result.config);assert.equal(run.status,'completed',JSON.stringify(run));assert.equal(new URL((await evaluate(()=>window.pipimao.getState())).url).pathname,'/legacy-last');
 }mark('分号备选、空文字链接及倒数选择在静态页、动态页和超大正文及样式表上通过浏览器执行');
 return {passed:true,checks:logs};
}
