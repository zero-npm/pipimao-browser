import {activationAdmin} from '../cloud/desktop/activation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {PreferenceAccount, portablePreferences} from '../src/core/account/preferences.ts';
import {importBookmarks} from '../src/core/account/bookmarks.ts';
import {beginHistoryVisit,finishHistoryVisit,portableHistory,recordVisit} from '../src/core/account/history.mjs';
import {createHistoryExchange} from '../cloud/desktop/account-history.mjs';
import {captureWindow,checkScriptVersion} from '../src/core/account/script-library.ts';
import {createSubmitFormStep} from '../src/shared/scripts.ts';
import {sanitizeData} from '../src/shared/persistence.ts';
import {accountRoutes} from '../cloud/desktop/account-sync.mjs';
import {IdentityStore, AttemptLimiter} from '../cloud/desktop/identity.mjs';
import {IngressPolicy} from '../cloud/desktop/ingress.mjs';
import {json} from '../cloud/desktop/http-utils.mjs';

const initial = {search:'baidu',restoreTabs:true,askDownload:true,ocrEnabled:false};
const credentials = {username:'sync-fixture',password:'fixture account password'};
async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'pipimao-account-'));
  const store = await new IdentityStore(dir,['a']).open();
  let route;
  const server = http.createServer((request,response) => route(request,response)
    .catch(error=>json(response,error.status ?? 500,{error:error.message})));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(dir,{recursive:true,force:true});
  });
  const origin = 'http://127.0.0.1:'+server.address().port;
  route = accountRoutes({store,workers:{a:{token:'worker-fixture'}},ingress:new IngressPolicy(new URL(origin)),limiter:new AttemptLimiter()});
  async function request(action,input,token) {
    const response=await fetch(origin+'/api/device/'+action,{method:'POST',
      headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(input)});
    return {status:response.status,value:await response.json()};
  }
  function device() {
    let cache=null;
    const state={...initial,downloadPath:'local path',aiApiKey:'local key'};
    const data={bookmarks:[],bookmarkAccounts:{},history:[]};
    const port={managed:false,request,load:async()=>structuredClone(cache),save:async value=>{cache=structuredClone(value);},
      books:{data:()=>data,changed:async()=>{}},
      current:()=>portablePreferences(state),apply:async value=>{Object.assign(state,value);}};
    return {state,port,data,account:new PreferenceAccount(port)};
  }
  return {store,request,device};
}

test('device registration, slot binding, credential scoping and atomic writes',async t=>{
  const {store,request}=await setup(t);
  const {token,id}= (await request('register',credentials)).value;
  assert.equal(store.state.accounts[id].slot,null);
  assert.equal(store.lookup(token),null);
  const desktop=await store.login(null,credentials.username,credentials.password);
  assert.equal(store.lookup(desktop).slot,null);
  const access=activationAdmin(store);await access.redeem(desktop,(await access.issue(1,credentials.username))[0].value);
  assert.equal(store.remoteSlot(desktop),'a');
  assert.equal((await request('preferences',{},desktop)).status,401);
  const other=(await request('register',{...credentials,username:'another-account'})).value.token;
  const input={preferences:initial,revision:0};
  const writes=await Promise.all([request('preferences',input,token),request('preferences',input,token)]);
  assert.deepEqual(writes.map(w=>w.status).sort(),[200,409]);
  assert.equal((await request('preferences',{},other)).value.preferences,null);
  assert.equal((await request('preferences',{...input,revision:1,preferences:{...initial,aiApiKey:'private'}},token)).status,400);
  await request('logout',{},token);
  assert.equal((await request('preferences',{},token)).status,401);
  assert.ok(store.lookup(desktop));
});

test('two devices merge offline changes after restart and resolve competing edits',async t=>{
  const {device}=await setup(t);
  const a=device(),b=device();
  a.state.search='bing';
  await a.account.run('register',credentials);
  await b.account.run('login',credentials);
  assert.equal(b.state.search,'bing');
  a.state.ocrEnabled=true;
  b.state.restoreTabs=false;
  const send=b.port.request;
  b.port.request=async()=>{throw Error('offline');};
  await assert.rejects(b.account.run('sync'),/offline/);
  b.port.request=send;
  b.account=new PreferenceAccount(b.port);
  await a.account.run('sync');
  await b.account.run('sync');
  await a.account.run('sync');
  assert.equal(a.state.restoreTabs,false);
  assert.equal(b.state.ocrEnabled,true);
  a.state.search='google';
  b.state.search='baidu';
  await a.account.run('sync');
  assert.deepEqual((await b.account.run('sync')).conflicts,['search']);
  assert.equal(b.state.search,'baidu');
  await b.account.run('local');
  await a.account.run('sync');
  assert.equal(a.state.search,'baidu');
  a.state.search='bing';
  b.state.search='google';
  await a.account.run('sync');
  assert.deepEqual((await b.account.run('sync')).conflicts,['search']);
  await b.account.run('cloud');
  assert.equal(b.state.search,'bing');
  assert.equal(b.state.downloadPath,'local path');
  assert.equal(b.state.aiApiKey,'local key');
  assert.equal((await b.account.run('logout')).username,null);
});

test('simultaneous first uploads preserve competing values across restart',async t=>{
  const {device,request}=await setup(t);
  const a=device(),b=device();
  a.state.search='bing';
  b.state.search='google';
  let bothReady;
  const barrier=new Promise(resolve=>{bothReady=resolve;});
  let count=0;
  for(const client of [a,b]){
    client.port.request=async(action,input,token)=>{
      if(action==='preferences' && input.revision===0){
        if(++count===2)bothReady();
        await barrier;
      }
      return request(action,input,token);
    };
  }
  await request('register',credentials);
  const results=await Promise.allSettled([a.account.run('login',credentials),b.account.run('login',credentials)]);
  assert.deepEqual(results.map(r=>r.status).sort(),['fulfilled','rejected']);
  const loser=results[0].status==='rejected'?a:b;
  loser.account=new PreferenceAccount(loser.port);
  assert.deepEqual((await loser.account.run('sync')).conflicts,['search']);
  assert.equal((await loser.account.run('local')).conflicts.length,0);
  await a.account.run('sync');
  await b.account.run('sync');
  assert.equal(a.state.search,b.state.search);
});

test('bookmarks merge across devices, retain local-only URLs, and isolate guest and account libraries',async t=>{
  const {device,store,request}=await setup(t);
  const a=device(),b=device(),library=c=>c.account.library(c.data);
  const row=(id,suffix)=>({id,title:id,url:'https://example.test/'+suffix,time:10});
  const guest=row('guide','guide?page=2'),secret=row('game','areas.do;jsessionid=fixture?key=fixture');
  a.data.bookmarks.push(guest,secret);
  b.data.bookmarks.push(row('other-guest','local'));
  await a.account.run('register',credentials);
  await b.account.run('login',credentials);
  assert.deepEqual(library(b).bookmarks,[guest]);
  assert.equal(library(a).bookmarks.length,2);
  const accountId=Object.keys(store.state.accounts)[0];
  assert.deepEqual(store.state.accounts[accountId].bookmarks,[guest]);
  const token=(await request('login',credentials)).value.token;
  assert.equal((await request('bookmarks',{owner:accountId,revision:1,bookmarks:[secret]},token)).status,400);
  assert.equal((await request('bookmarks',{owner:'different-account',revision:1,bookmarks:[]},token)).status,409);
  library(a).bookmarks.push(row('first','one'));
  library(b).bookmarks.push(row('second','two'));
  await a.account.run('sync');
  await b.account.run('sync');
  await a.account.run('sync');
  assert.deepEqual(library(b).bookmarks.map(r=>r.id).sort(),['first','guide','second']);
  library(a).bookmarks=library(a).bookmarks.filter(r=>r.id!=='guide');
  library(b).bookmarks.find(r=>r.id==='guide').title='离线改名';
  await a.account.run('sync');
  b.account=new PreferenceAccount(b.port);
  const conflict=(await b.account.run('sync')).bookmarkConflicts;
  assert.equal(conflict[0].local.title,'离线改名');
  assert.equal(conflict[0].cloud,null);
  await b.account.run('local');
  await a.account.run('sync');
  assert.equal(library(a).bookmarks.find(r=>r.id==='guide').title,'离线改名');
  library(a).bookmarks.find(r=>r.id==='first').title='云端标题';
  library(b).bookmarks=library(b).bookmarks.filter(r=>r.id!=='first');
  await a.account.run('sync');
  assert.equal((await b.account.run('sync')).bookmarkConflicts.length,1);
  await b.account.run('cloud');
  assert.equal(library(b).bookmarks.find(r=>r.id==='first').title,'云端标题');
  await b.account.run('logout');
  assert.deepEqual(library(b).bookmarks.map(r=>r.id),['other-guest']);
  await b.account.run('register',{...credentials,username:'second-user'});
  assert.deepEqual(library(b).bookmarks.map(r=>r.id),['other-guest']);
});

test('a bookmark edited during upload remains pending; importing keeps existing records and IDs',async t=>{
  const {device,store}=await setup(t),client=device();
  await client.account.run('register',credentials);
  const shelf=client.account.library(client.data);
  const first={id:'existing',url:'https://example.test/one',title:'初稿',time:10};
  const incoming={...first,url:'https://example.test/two'};
  shelf.bookmarks=importBookmarks([first],[first,incoming,incoming],()=> 'added');
  assert.deepEqual(shelf.bookmarks.map(row=>row.id),['existing','added']);
  const send=client.port.request;
  client.port.request=async(action,input,token)=>{
    if(action==='bookmarks' && input.bookmarks)first.title='上传期间修改';
    return send(action,input,token);
  };
  assert.match((await client.account.run('sync')).message,/待同步/);
  assert.equal(shelf.bookmarks.find(row=>row.id==='existing').title,'上传期间修改');
  await client.account.run('sync');
  const saved=Object.values(store.state.accounts)[0];
  assert.equal(saved.bookmarks.find(row=>row.id==='existing').title,'上传期间修改');
});

test('history merges offline visits, isolates guests and excludes private or session-bearing URLs',async t=>{
  const {device,store}=await setup(t);
  const a=device(),b=device(),shelf=c=>c.account.library(c.data);
  const visit=(c,id,url,time,hidden=false)=>recordVisit(shelf(c),{url:'https://history.test/'+url,title:id,private:hidden},true,()=>id,time);
  visit(a,'guest','guest',1);
  await a.account.run('register',credentials);
  await b.account.run('login',credentials);
  assert.deepEqual(shelf(a).history,[]);
  visit(a,'old','same',2);
  visit(a,'private','incognito',3,true);
  visit(a,'local','game?session=fixture',4);
  await a.account.run('sync');
  await b.account.run('sync');
  assert.deepEqual(shelf(b).history.map(row=>row.id),['old']);
  visit(b,'fresh','same',6);
  visit(b,'offline','second?page=1',7);
  shelf(a).history=[];
  await b.account.run('sync');
  await a.account.run('sync');
  assert.deepEqual(shelf(a).history.map(row=>row.id),['offline','fresh']);
  const owner=Object.keys(store.state.accounts)[0];
  const saved=await createHistoryExchange(store)(()=>owner,{owner,revision:0,client:shelf(a).historySync.client});
  assert.deepEqual(saved.history.map(row=>row.id),['offline','fresh']);
  assert.ok(!(await fs.readFile(store.file,'utf8')).includes('history.test'));
  shelf(a).history=[];
  await a.account.run('sync');
  await b.account.run('sync');
  assert.deepEqual(shelf(b).history,[]);
  await a.account.run('logout');
  assert.deepEqual(shelf(a).history.map(row=>row.id),['guest']);
});

test('history retries a lost acknowledgement after restart without resurrecting a deleted visit',async t=>{
  const {device,store}=await setup(t);
  const a=device(),b=device();
  await a.account.run('register',credentials);
  await b.account.run('login',credentials);
  const shelf=()=>a.account.library(a.data);
  recordVisit(shelf(),{url:'https://history.test/lost',title:'first',private:false},true,()=>'one',1);
  const send=a.port.request;
  a.port.request=async(action,input,token)=>{
    const reply=await send(action,input,token);
    if(action==='history' && input.change)throw Error('connection lost after commit');
    return reply;
  };
  await assert.rejects(a.account.run('sync'),/connection lost/);
  await b.account.run('sync');
  b.account.library(b.data).history=[];
  await b.account.run('sync');
  Object.assign(a.data,sanitizeData(JSON.parse(JSON.stringify(a.data)),'',()=>false));
  a.port.request=send;
  a.account=new PreferenceAccount(a.port);
  await a.account.run('sync');
  assert.deepEqual(shelf().history,[]);
  assert.equal(shelf().historySync.revision,2);
});

test('late navigation and title callbacks stay with their originating account and visit',()=>{
  const a={history:[]},b={history:[]},window={},other={};
  const page={url:'https://history.test/read',title:'page',private:false};
  beginHistoryVisit(window,a);
  assert.equal(finishHistoryVisit(window,b,page,true,()=>'wrong-account'),false);
  assert.equal(b.history.length,0);
  assert.ok(finishHistoryVisit(window,a,page,true,()=>'older'));
  beginHistoryVisit(other,a);
  assert.ok(finishHistoryVisit(other,a,page,true,()=>'newer'));
  assert.equal(finishHistoryVisit(window,a,{...page,title:'old-title'},false,()=>'unused'),false);
  assert.ok(finishHistoryVisit(other,a,{...page,title:'latest-title'},false,()=>'unused'));
  assert.equal(a.history[0].title,'latest-title');
  assert.equal(portableHistory({...a.history[0],title:'https://history.test/?session=fixture'}),false);
});

test('parallel history writers retain both visits and reject foreign accounts and private payloads',async t=>{
  const {request}=await setup(t);
  const {id,token}=(await request('register',credentials)).value;
  const second=(await request('register',{...credentials,username:'history-other'})).value;
  const clients=['12345678-1234-4123-a123-000000000001','12345678-1234-4123-a123-000000000002'];
  const packets=clients.map((client,i)=>({owner:id,revision:0,client,change:{sequence:1,remove:[],update:[],
    add:[{id:'visit-'+i,title:'page',time:i+1,url:'https://history.test/'+i}]}}));
  const results=await Promise.all(packets.map(packet=>request('history',packet,token)));
  assert.deepEqual(results.map(r=>r.status),[200,200]);
  const read={owner:id,client:clients[0],revision:0};
  assert.deepEqual((await request('history',read,token)).value.history.map(row=>row.id),['visit-1','visit-0']);
  assert.equal((await request('history',{...read,revision:2},token)).value.history,undefined);
  assert.equal((await request('history',read,second.token)).status,409);
  assert.equal((await request('history',read)).status,401);
  packets[0].change.sequence=2;
  packets[0].change.add[0].url+='?session=fixture';
  assert.equal((await request('history',packets[0],token)).status,400);
  assert.equal((await request('history',read,token)).value.revision,2);
});

const scriptConfig={version:1,global:{intervalMs:500,timeoutMs:5000,cycles:1,onError:'stop'},
  steps:[{type:'reload-page',id:'refresh',enabled:true,delayMs:45}]};

test('account script versions survive offline restart, retain concurrent saves and only load on request',async t=>{
  const {device}=await setup(t),a=device(),b=device();
  const {scriptOwner:owner}=await a.account.run('register',credentials);
  await b.account.run('login',credentials);
  const online=a.port.request;
  a.port.request=async()=>{throw Error('offline');};
  const saved=await a.account.script({action:'save',owner,name:'同名'},scriptConfig);
  assert.ok(saved.scriptsPending);
  await assert.rejects(a.account.run('sync'),/offline/);
  Object.assign(a.data,sanitizeData(JSON.parse(JSON.stringify(a.data)),'',()=>false));
  a.port.request=online;
  a.account=new PreferenceAccount(a.port);
  await b.account.script({action:'save',owner,name:'同名'},{...scriptConfig,steps:[]});
  await Promise.all([a.account.run('sync'),b.account.run('sync')]);
  const synchronized=await b.account.run('sync');
  assert.equal(synchronized.scripts.length,2);
  assert.deepEqual(synchronized.scripts.map(row=>row.steps).sort(),[0,1]);
  const id=saved.scripts[0].id;
  let loaded;
  await b.account.script({action:'load',owner,id},undefined,async cfg=>{loaded=cfg;});
  assert.deepEqual(loaded,scriptConfig);
  loaded.steps.length=0;
  await b.account.script({action:'load',owner,id},undefined,async cfg=>assert.equal(cfg.steps.length,1));
  await b.account.script({action:'remove',owner,id});
  await b.account.run('sync');
  assert.ok(!(await a.account.run('sync')).scripts.some(row=>row.id===id));
  assert.deepEqual((await a.account.run('logout')).scripts,[]);
  await assert.rejects(a.account.script({action:'load',owner,id},undefined,async()=>{}),/账号已变化/);
});

test('an acknowledged script save cannot reappear after another device deletes it, even if the original response was lost',async t=>{
  const {device}=await setup(t),a=device(),b=device();
  const {scriptOwner:owner}=await a.account.run('register',credentials);
  await b.account.run('login',credentials);
  const send=a.port.request;
  a.port.request=async(action,body,token)=>{
    const response=await send(action,body,token);
    if(action==='scripts' && body.change)throw Error('lost receipt');
    return response;
  };
  const saved=await a.account.script({action:'save',owner,name:'一次'},scriptConfig);
  await assert.rejects(a.account.run('sync'),/lost receipt/);
  const {scripts}=await b.account.run('sync');
  assert.equal(scripts[0].id,saved.scripts[0].id);
  await b.account.script({action:'remove',owner,id:scripts[0].id});
  await b.account.run('sync');
  a.port.request=send;
  assert.deepEqual((await a.account.run('sync')).scripts,[]);
});

test('device and server enforce script portability, authenticated ownership and canonical configuration',async t=>{
  const {device,request}=await setup(t),a=device();
  const {scriptOwner:owner}=await a.account.run('register',credentials);
  const {value:{token}}=await request('login',credentials);
  const {value:{token:other}}=await request('register',{...credentials,username:'library-other'});
  const version={id:crypto.randomUUID(),name:'测试版本',time:1,config:scriptConfig};
  const form=createSubmitFormStep('form');
  form.inputs[0].secret=true;form.inputs[0].value='test private value';
  const payload={owner,revision:0,client:crypto.randomUUID()};
  for(const step of [form,{...scriptConfig.steps[0],type:'run-local-script',filePath:'C:/device/test.json'},
    {...scriptConfig.steps[0],type:'navigate-url',url:'https://game.test/start?session=fixture'}]){
    const unsafe={...version,config:{...scriptConfig,steps:[step]}};
    assert.throws(()=>checkScriptVersion(unsafe));
    await assert.rejects(a.account.script({owner,action:'save',name:'local'},unsafe.config));
    assert.equal((await request('scripts',{...payload,change:{sequence:1,ops:[{sequence:1,save:unsafe}]}},token)).status,400);
  }
  assert.equal((await request('scripts',payload)).status,401);
  assert.equal((await request('scripts',payload,other)).status,409);
  assert.equal((await request('scripts',payload,token)).value.revision,0);
});

test('window templates share only the portable definition, independently of each destination',async t=>{
  const {device,request}=await setup(t),source=device(),destination=device();
  const {scriptOwner:owner}=await source.account.run('register',credentials);
  await destination.account.run('login',credentials);
  const state={id:'local',profile:'device-profile',name:'练级窗口',url:'https://game.test/zone?page=2',
    title:'玩家资料',mode:'web',mobile:false,zoom:1.2,userAgent:'Example/1',private:false};
  const window=captureWindow(state);
  assert.deepEqual(Object.keys(window).sort(),['mobile','name','url','userAgent','zoom']);
  assert.throws(()=>captureWindow({...state,private:true}),/隐私/);
  assert.throws(()=>captureWindow({...state,url:state.url+'&session=fixture'}),/会话/);
  assert.equal(captureWindow({...state,url:'https://game.test/?secret=x',mode:'home'}).url,'');
  const saved=await source.account.script({action:'save-window',owner,name:'游戏'},scriptConfig,undefined,window);
  const id=saved.scripts[0].id;
  await source.account.run('sync');
  const synced=await destination.account.run('sync');
  assert.ok(synced.scripts.find(row=>row.id===id)?.hasWindow);
  for(let i=0;i<2;i++){
    await destination.account.script({action:'open-window',owner,id},undefined,async (config,copy)=>{
      assert.deepEqual(copy,window);assert.deepEqual(config,scriptConfig);copy.name='本地副本';
    });
  }
  const {value:{token}}=await request('login',credentials);
  for(const invalid of [{...window,profile:'secret'},{...window,url:'https://game.test/?key=secret'},
    {...window,zoom:0},{...window,userAgent:'a\nb'}]){
    const save={id:crypto.randomUUID(),name:'invalid',time:1,config:scriptConfig,window:invalid};
    const packet={owner,client:crypto.randomUUID(),revision:0,change:{sequence:1,ops:[{sequence:1,save}]}};
    assert.equal((await request('scripts',packet,token)).status,400);
  }
});

test('device-only accounts keep files and script versions on the device across restarts',async()=>{
  let cache=null;
  let data={bookmarks:[],history:[],bookmarkAccounts:{}};
  const requests=[];
  const port={managed:false,deviceOnly:true,load:async()=>cache,save:async value=>{cache=value;},
    books:{data:()=>data,changed:async()=>{}},request:async(action)=>{
      requests.push(action);
      if(action==='login')return {status:200,value:{id:'12345678-0000-4000-8000-000000000000',username:'local',token:'fixture'}};
      if(action==='logout')return {status:200,value:{}};
      throw Error('unexpected network access');
    }};
  const config={version:1,global:{cycles:1,intervalMs:0,timeoutMs:1000,onError:'stop'},steps:[{id:'file',type:'run-local-script',filePath:'C:/local/test.json',delayMs:null,enabled:true}]};
  const guest=new PreferenceAccount(port);
  const guestState=await guest.run('status');
  await guest.script({owner:guestState.scriptOwner,action:'save',name:'guest'},config);
  const signed=await guest.run('login',{username:'local',password:'fixture'});
  assert.deepEqual(signed.scripts,[]);
  const saved=await guest.script({owner:signed.scriptOwner,action:'save',name:'local'},config);
  assert.equal(saved.scriptsPending,false);
  data=sanitizeData(JSON.parse(JSON.stringify(data)),'',()=>false);
  const restarted=new PreferenceAccount(port);
  const restored=await restarted.run('status');
  let loaded;
  await restarted.script({owner:restored.scriptOwner,id:saved.scripts[0].id,action:'load'},undefined,async c=>{loaded=c;});
  assert.equal(loaded.steps[0].filePath,'C:/local/test.json');
  for(const action of ['sync','local','cloud'])await restarted.run(action);
  restarted.tick();
  assert.deepEqual(requests,['login']);
  assert.equal((await restarted.run('logout')).scripts[0].name,'guest');
  assert.deepEqual(requests,['login','logout']);
});

test('restores all 125 local window definitions and legacy script changes from disk',async()=>{
  const owner=crypto.randomUUID(),client=crypto.randomUUID();
  const version={id:crypto.randomUUID(),name:'legacy offline save',time:1,config:scriptConfig};
  const old={bookmarks:[],base:[],history:[],revision:0,scripts:{client,sequence:0,revision:1,base:[],outbox:[{sequence:1,save:version}]}};
  const tabs=Array.from({length:125},(_,i)=>({id:'tab-'+i,profile:'profile-'+i,mode:'home'}));
  const data=sanitizeData({bookmarkAccounts:{[owner]:old},tabs},'',()=>false);
  assert.equal(data.tabs.length,125);
  const account=new PreferenceAccount({managed:false,deviceOnly:true,load:async()=>({id:owner,username:'local',token:'fixture',base:null}),
    books:{data:()=>data,changed:async()=>{}},request:async()=>{throw Error('unexpected request');}});
  assert.equal((await account.run('status')).scripts[0].id,version.id);
  await account.script({action:'save',name:'new local version',owner},scriptConfig);
  const restored=sanitizeData(JSON.parse(JSON.stringify(data)),'',()=>false);
  assert.deepEqual(restored.bookmarkAccounts[owner].deviceScripts.map(row=>row.name),['new local version',version.name]);
});
