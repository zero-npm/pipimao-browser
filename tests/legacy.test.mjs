import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {zipSync,strToU8} from 'fflate';
import {convertLegacyText} from '../src/shared/legacy-import.ts';
import {prepareLegacyBundle,rebaseLegacyConfig,legacyPath} from '../src/shared/legacy-bundle.ts';
import {decodeLegacyUpload} from '../src/shared/legacy-upload.ts';
import {installLegacyFiles} from '../src/main/legacy-files.ts';
import {createDefaultScriptConfig,createClickTextStep} from '../src/shared/scripts.ts';
import {createAdvancedStep} from '../src/shared/advanced-scripts.ts';
import {PortableScriptRunner,scriptDelay} from '../src/core/execution/script-runner.ts';
import {preparePortableScript} from '../src/core/execution/script-planner.ts';
import {LegacyPluginSession} from '../src/core/execution/legacy-plugin-session.ts';
import {legacyPluginCode} from '../src/core/execution/legacy-plugin-runtime.ts';
import {pluginRequest} from '../src/core/execution/plugin-network.ts';
const fixture=await fs.readFile(new URL('./fixtures/legacy/export.zds',import.meta.url),'utf8');
const plugin=await fs.readFile(new URL('./fixtures/legacy/compat-plugin.zdjs',import.meta.url),'utf8');
const line=value=>JSON.stringify(value),click={脚本类型:'点击文字',点击文字:'测试'};
test('genuine ordinary ZDS export converts click, plugin and original version metadata without execution',()=>{
 const result=prepareLegacyBundle({entry:'export.zds',files:[{name:'export.zds',text:fixture},{name:'compat-plugin.zdjs',text:plugin}]});
 assert.ok(result.config,JSON.stringify(result.issues));assert.equal(result.config.steps.length,2);
 assert.equal(result.config.global.intervalMs,1500);assert.equal(result.config.steps[1].params.compatibility,'zd');assert.equal(result.config.steps[1].params.argument,'[]');assert.equal(result.config.steps[1].params.allowNetwork,false);assert.equal(result.config.steps[1].params.allowWindows,false);
 assert.equal(result.files.length,2);assert.ok(result.issues.some(i=>i.level==='info'));
});
test('unknown fields and protected formats block the entire import; infinite loops require an explicit bounded conversion',()=>{
 assert.equal(convertLegacyText(line({...click,未知选项:'不能丢失'})).config,null);
 assert.throws(()=>convertLegacyText('not plaintext'),/明文/);
 assert.equal(convertLegacyText(line({脚本类型:'加密脚本',加密内容:'opaque'})).config,null);
 const source=line({脚本类型:'全局变量',循环次数:0})+'\n'+line(click);
 assert.equal(convertLegacyText(source).config,null);assert.equal(convertLegacyText(source,{capInfinite:true}).config.global.cycles,999999);
 assert.throws(()=>convertLegacyText(line({format:'pipimao-script-set',version:99,config:createDefaultScriptConfig()})),/格式或版本/);
});
test('nested branches and relative dependencies are materialized, rebased and saved in a new owned directory',async()=>{
 const source=line({脚本类型:'逻辑脚本-出现文字',出现文字:'yes','出现文字,则执行':[click],'未出现文字,则执行':'child.zds'});
 const bundle=prepareLegacyBundle({entry:'folder/root.zds',files:[{name:'folder/root.zds',text:source},{name:'folder/child.zds',text:line(click)}]});
 assert.ok(bundle.config,JSON.stringify(bundle.issues));assert.equal(bundle.files.length,3);
 const parent=await fs.mkdtemp(path.join(os.tmpdir(),'ppm-convert-'));try{
  await fs.writeFile(path.join(parent,'original.zds'),source);const installed=await installLegacyFiles(parent,bundle);
  assert.ok(installed.config.steps[0].params.thenFile.startsWith(installed.root));assert.equal(await fs.readFile(path.join(parent,'original.zds'),'utf8'),source);
  await installed.cleanup();assert.equal(await fs.readFile(path.join(parent,'original.zds'),'utf8'),source);
 }finally{await fs.rm(parent,{recursive:true,force:true});}
});
test('file aliases require unique mapping; cycles, traversal, reserved names and unselected dependencies fail',()=>{
 for(const name of ['../evil','C:/evil','/evil','con.json','x/../nul','trailing.'])assert.throws(()=>legacyPath(name));
 const local=target=>line({脚本类型:'执行本地脚本集',本地脚本:target});
 const files=[{name:'root.zds',text:local('/old/device/child.zds')},{name:'child.zds',text:line(click)}];
 const mapped=prepareLegacyBundle({entry:'root.zds',files});assert.ok(mapped.config);assert.match(mapped.issues[0].message,/明确映射/);
 assert.equal(prepareLegacyBundle({entry:'root.zds',files:[files[0]]}).config,null);
 assert.equal(prepareLegacyBundle({entry:'root.zds',files:[files[0],{name:'child.zds',text:local('root.zds')}]}).config,null);
 assert.throws(()=>rebaseLegacyConfig({...createDefaultScriptConfig(),steps:[{...createAdvancedStep('run-plugin','p'),params:{filePath:'/outside'}}]},'/owned'),/未授权/);
});
test('ordinary ZIP supports plaintext only and enforces expansion and UTF8 limits before conversion',()=>{
 const zip=zipSync({'root.zds':strToU8(line(click)),'plugin.zdjs':strToU8(plugin)});
 assert.equal(decodeLegacyUpload('scripts.zip',zip).length,2);
 assert.throws(()=>decodeLegacyUpload('scripts.zdp',new Uint8Array()),/不解密/);
 assert.throws(()=>decodeLegacyUpload('bad.zds',new Uint8Array([255])),/encoded|encoding|decode/i);
 assert.throws(()=>decodeLegacyUpload('large.zip',zipSync({'huge.zds':new Uint8Array(1024*1024+1)})),/展开/);
 const encrypted=zip.slice();for(let i=0;i<encrypted.length-10;i++)if(encrypted[i]===80&&encrypted[i+1]===75&&encrypted[i+2]===1&&encrypted[i+3]===2){encrypted[i+8]|=1;break;}
 assert.throws(()=>decodeLegacyUpload('encrypted.zip',encrypted),/加密/);
});
const snapshot={token:'t',html:'<html><body></body></html>',url:'https://fixture.test',title:'fixture',text:'',controls:[]};
function session(options={network:false,windows:false}){
 const calls=[],temporary=new Map();const port={snapshot:async()=>snapshot,applyDocument:async v=>{calls.push(v);},metadata:()=>({current:'a',showing:'b',windows:[{id:'a',name:'a',index:0,ua:''},{id:'b',name:'b',index:1,ua:''}]}),run:async c=>calls.push(c),request:async c=>{calls.push(c);return {status:200,text:'{"ok":true}',base64:'b2s='};},window:async c=>calls.push(c),status:v=>calls.push(v)};
 return {value:new LegacyPluginSession(port,temporary,options),calls,temporary};
}
test('legacy API exposes only selected windows, validates temporary storage and denies unapproved requests',async()=>{
 const {value,calls,temporary}=session();assert.equal((await value.state()).windows.length,1);
 await assert.rejects(value.call({op:'request',options:{url:'https://fixture.test'}}),/未获准/);
 await assert.rejects(value.call({op:'window',id:'b',action:'close'}),/未获准/);assert.equal(calls.length,0);
 await value.call({op:'temporary',key:'k',scope:'',value:'v'});assert.equal(temporary.get('["","k"]'),'v');await value.call({op:'temporary',key:'k',scope:'',value:null});assert.equal(temporary.size,0);
 await assert.rejects(value.call({op:'script',script:{...click,unknown:true}}),/未识别/);assert.equal(calls.length,0);
});
test('allowed legacy requests validate protocols, headers, body encoding and JSON response',async()=>{
 const {value,calls}=session({network:true,windows:true});
 await assert.rejects(value.call({op:'request',options:{url:'file:///private'}}),/HTTP/);
 await assert.rejects(value.call({op:'request',options:{url:'https://fixture.test',headers:{Host:'evil'}}}),/请求头/);
 assert.deepEqual((await value.call({op:'request',options:{url:'https://fixture.test',data:{a:'中文'},response:'json'}})).result,{ok:true});assert.equal(calls[0].method,'POST');assert.match(calls[0].body,/a=%/);
 await assert.rejects(value.call({op:'window',id:'not-owned',action:'close'}),/无效/);
 assert.throws(()=>legacyPluginCode('function main(){}','{}',{}),/JSON数组/);
});
test('plugin redirects strip cross-origin authorization, update POST semantics and enforce response budget',async()=>{
 const calls=[],signal=new AbortController().signal;
 const result=await pluginRequest({url:'https://one.test/start',method:'POST',headers:{Authorization:'fixture',Cookie:'a=1','Content-Type':'text/plain'},body:'x'},async r=>{calls.push(structuredClone(r));return calls.length===1?{status:302,headers:{location:['https://two.test/done']},body:new Uint8Array()}:{status:200,headers:{},body:strToU8('done')};},b=>new TextDecoder().decode(b),signal);
 assert.equal(result.text,'done');assert.equal(calls[1].method,'GET');assert.deepEqual(calls[1].headers,{});assert.equal(calls[1].body,undefined);
 await assert.rejects(pluginRequest({url:'https://one.test',method:'GET',headers:{}},async()=>({status:200,headers:{},body:new Uint8Array(1024*1024+1)}),()=>'',signal),/1 MiB/);
});
test('dynamic plugin scripts share parent cancellation and cannot read unselected files',async()=>{
 const config=createDefaultScriptConfig();config.global.intervalMs=0;config.global.onError='continue';config.steps=[createAdvancedStep('run-plugin','p'),{...createClickTextStep('next'),text:'next'}];config.steps[0].params.filePath='fixture.zdjs';
 const files={load:async()=>{throw Error('unselected');},plugin:async()=>({code:'',filePath:'fixture.zdjs'})};
 const calls=[],runner=new PortableScriptRunner(()=>{},(c,id,s)=>preparePortableScript(c,id,s,files),()=>crypto.randomUUID());
 const controller=new AbortController();
 runner.start(config,{id:'test',available:()=>true,clickText:async s=>{calls.push(s.text);await scriptDelay(100,controller.signal);return 'ok';},advanced:async(_s,_t,_signal,ctx)=>{const child=createDefaultScriptConfig();child.global.intervalMs=0;child.steps=[{...createClickTextStep('child'),text:'child'}];setTimeout(()=>controller.abort(),10);await ctx.run(child,{},controller.signal);return 'done';}});
 for(let i=0;i<100&&['running','paused'].includes(runner.get('test')?.status||'');i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(runner.get('test').status,'stopped');assert.deepEqual(calls,['child']);
});
test('real exported numbered fields, repeat counts and compare-click text convert directly',async()=>{
 const source=await fs.readFile(new URL('./fixtures/legacy/export-limits.zds',import.meta.url),'utf8');const result=convertLegacyText(source);
 assert.ok(result.config,JSON.stringify(result.issues));assert.equal(result.config.steps[0].inputs[0].value,'test_value');assert.equal(result.config.steps[0].repeat,3);assert.equal(result.config.steps[0].keepEmpty,false);
 assert.equal(result.config.steps[2].params.trueText,'compat_hit');assert.equal(result.config.steps[2].params.value,42);assert.equal(result.config.steps[2].params.operator,'lt');
});
test('legacy text selection, bounded random form input and explicit bulk plugin grants retain semantics',()=>{
 const c=convertLegacyText(line({...click,点击文字:'领取;继续',多个筛选:-1})).config.steps[0];assert.equal(c.alternatives,true);assert.equal(c.index,-1);
 assert.equal(convertLegacyText(line({...click,点击文字:''})).config.steps[0].linksOnly,true);
 const result=convertLegacyText(line({脚本类型:'输入框提交',输入框1:'ab[a-zA-Z]{2}[0-9]{3}',输入为正则:true}));assert.ok(result.config,JSON.stringify(result.issues));assert.equal(result.config.steps[0].inputs[0].mode,'random');
 assert.equal(convertLegacyText(line({脚本类型:'输入框提交',输入框1:'.*',输入为正则:true})).config,null);
 const plugin=convertLegacyText(line({脚本类型:'执行插件',执行插件:'p.zdjs'}),{allowPluginNetwork:true,allowPluginWindows:true}).config.steps[0];assert.equal(plugin.params.allowNetwork,true);assert.equal(plugin.params.allowWindows,true);
});
test('relative JSON API requests, bounded timeouts and recoverable response errors',async()=>{
 const {value,calls}=session({network:true,windows:false});
 const result=await value.reply({op:'request',options:{url:'/relative',method:'POST',contentType:'application/json',dataType:'json',data:{nested:{a:1}},timeout:400}});
 assert.equal(result.error,undefined);assert.equal(calls[0].url,'https://fixture.test/relative');assert.equal(calls[0].body,'{"nested":{"a":1}}');assert.equal(calls[0].timeoutMs,400);
 const denied=await value.reply({op:'request',options:{url:'/relative',timeout:0}});assert.match(denied.error,/超时/);assert.equal(value.fatal,undefined);assert.equal((await value.reply({op:'status',value:'caught'})).error,undefined);
 const controller=new AbortController();let requests=0;
 await assert.rejects(pluginRequest({url:'https://fixture.test',method:'GET',headers:{},timeoutMs:10},(_r,s)=>new Promise((_resolve,reject)=>{requests++;s.addEventListener('abort',()=>reject(s.reason),{once:true});}),()=>'',controller.signal),/超时/);assert.equal(requests,1);
});
