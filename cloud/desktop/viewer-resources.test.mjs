import test from 'node:test';
import assert from 'node:assert/strict';
import {ViewerResources} from './viewer-resources.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('concurrent viewers share transport; disconnect stops transport while leaving execution untouched',async()=>{
  let started=0,stopped=0;const observed=[];
  const resources=new ViewerResources({start:async()=>{started++;await sleep(10);return{};},stop:async()=>{stopped++;},observe:async v=>observed.push(v),graceMs:15});
  const[a,b]=await Promise.all([resources.acquire(),resources.acquire()]);assert.equal(started,1);a();a();assert.equal(resources.count,1);b();await sleep(40);assert.equal(stopped,1);assert.equal(observed.at(-1),false);
  const c=await resources.acquire();assert.equal(started,2);c();await resources.close();assert.equal(stopped,2);
});
test('reconnect during grace preserves the service; reconnect during stop waits for it',async()=>{
  let id=0,stops=0;const resources=new ViewerResources({start:async()=>({id:++id}),stop:async()=>{stops++;await sleep(25);},observe:async()=>{},graceMs:10});
  const a=await resources.acquire();a();const b=await resources.acquire();assert.equal(id,1);b();await sleep(15);const c=await resources.acquire();assert.equal(stops,1);assert.equal(id,2);c();await resources.close();
});
test('failed start releases the lease and allows a later successful connection',async()=>{
  let attempt=0;const resources=new ViewerResources({start:async()=>{if(++attempt===1)throw Error('failed');return{};},stop:async()=>{},observe:async()=>{},graceMs:10});
  await assert.rejects(resources.acquire(),/failed/);assert.equal(resources.count,0);const release=await resources.acquire();assert.equal(resources.count,1);release();await resources.close();
});
