import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {IdentityStore} from '../cloud/desktop/identity.mjs';
import {editSeats,exchangeSeats,seatPlan} from '../cloud/desktop/window-seats.mjs';
import {WindowSeats} from '../src/core/account/window-seats.ts';

test('account platform seats survive restart, serialize races and enforce per-seat deadlines',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'window-seat-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 let now=Date.now(),store=await new IdentityStore(dir,['a'],{now:()=>now}).open();
 const token=await store.register(null,'seats-test','long fixture password','device'),id=store.lookup(token,store.state,'device').id;
 const login=()=>store.login(null,'seats-test','long fixture password','device');
 const second=await login(),mobile=await login();
 const update=(platform,deadlines,revision)=>editSeats(store,{id,platform,deadlines,revision});
 let sequence=0;
 const claim=async(token,platform,instance,items,append=false,order=++sequence)=>{
   const auth=s=>store.lookup(token,s,'device');
   return exchangeSeats(store,s=>auth(s)?.id,{platform,instance,sequence:order,items,append},false,s=>auth(s)?.sessionKey);
 };
 const plan=p=>seatPlan(store.state.accounts[id],p,now);
 assert.deepEqual(['remote','windows','android'].map(p=>plan(p).deadlines.length),[1,10,10]);
 await update('windows',[null,now+5000],0);
 await assert.rejects(update('windows',[],0),e=>e.status===409);
 const [a,b]=await Promise.all([claim(token,'windows','first',[{id:'one',status:'running'}]),claim(second,'windows','second',[{id:'two',status:'paused'},{id:'three',status:'running'}])]);
 assert.deepEqual(a.granted.map(x=>x.seat),[1]);assert.deepEqual(b.granted.map(x=>[x.seat,x.validForMs]),[[2,5000]]);
 assert.deepEqual([plan('windows').online,plan('windows').running,plan('windows').paused],[2,1,1]);
 await assert.rejects(claim(token,'windows','first',[{id:'one',status:'invalid'}]),e=>e.status===400);
 assert.equal((await claim(mobile,'android','phone',[{id:'one'}])).granted.length,1);
 assert.equal(plan('android').unreported,1);
 await assert.rejects(claim(token,'android','first',[]),e=>e.status===403);
 await assert.rejects(claim(token,'remote','first',[]),e=>e.status===403);
 store=await new IdentityStore(dir,['a'],{now:()=>now}).open();
 assert.deepEqual(plan('windows').occupied,[true,true]);
 now+=5001;assert.deepEqual((await claim(second,'windows','second',[{id:'two',seat:2}])).granted,[]);
 assert.equal((await claim(token,'windows','first',[{id:'one',seat:1}])).granted.length,1);
 await update('windows',[],1);
 assert.equal((await claim(token,'windows','first',[{id:'one'}])).granted.length,0);
 await update('windows',null,2);
 assert.equal(plan('windows').deadlines.length,10);
 assert.equal((await claim(second,'windows','second',[{id:'other',seat:1}])).granted.length,0);
 await claim(token,'windows','first',[]);
 assert.equal((await claim(second,'windows','second',[{id:'other',seat:1}])).granted.length,1);
 await claim(second,'windows','second',[{id:'popup'}],true);
 await assert.rejects(claim(second,'windows','second',[],false,1),e=>e.status===409);
 assert.equal(plan('windows').occupied.filter(Boolean).length,2);
 now+=45001;assert.equal(plan('windows').occupied.filter(Boolean).length,0);
 assert.deepEqual([plan('windows').online,plan('windows').running,plan('windows').paused],[0,0,0]);
});
test('starting refreshes a still-valid lease and rejects a server-side reduction or outage',async()=>{
 let count=1,offline=false,reported;
 const client=new WindowSeats('android',10,{owner:()=>'account',ids:()=>['tab'],status:()=>'running',stop:()=>{},
   request:async body=>{reported=body;if(offline)throw Error('offline');return {count,granted:count?[{id:'tab',seat:1,validForMs:45000}]:[]};}});
 await client.refresh();
 assert.equal(reported.items[0].status,'running');
 assert.equal(client.allowed('tab'),true);
 offline=true;await assert.rejects(client.requireStart('tab'),/offline/);
 offline=false;count=0;await assert.rejects(client.requireStart('tab'));
 assert.equal(client.allowed('tab'),false);
 await client.beforeLogout();
});
test('missed renewals stop only expired windows and restored numbered seats stay pinned',async()=>{
 let clock=0,offline=false;const ids=['left','right'],stopped=[],saved=new Map();
 const client=new WindowSeats('windows',10,{owner:()=>'owner',ids:()=>ids,clock:()=>clock,
  binding:id=>saved.get(id),bind:(id,v)=>saved.set(id,v),stop:id=>stopped.push(id),
  request:async body=>{if(offline)throw Error('offline');
    return {count:2,granted:body.items.map((item,i)=>({id:item.id,seat:item.seat??i+1,validForMs:i===0?3000:45000}))};
  }});
 await client.refresh();clock=3100;offline=true;await assert.rejects(client.refresh(),/offline/);
 assert.deepEqual(stopped,['left']);assert.equal(client.allowed('left'),false);assert.equal(client.allowed('right'),true);
 clock=46000;await assert.rejects(client.refresh(),/offline/);
 assert.deepEqual(stopped,['left','right']);assert.equal(saved.get('right').seat,2);
});
import {DeviceWindows} from '../src/core/account/window-seats.ts';
test('device windows need no account or slot even beyond the remote maximum',async()=>{
  const ids=new Set(),windows=new DeviceWindows(id=>ids.has(id));
  for(let i=0;i<125;i++){const id=String(i);await windows.open(id,()=>ids.add(id));await windows.requireStart(id);}
  assert.equal(ids.size,125);
  ids.delete('124');
  await assert.rejects(windows.require('124'),/关闭/);
});
