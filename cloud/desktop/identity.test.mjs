import {activationAdmin} from './activation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {IdentityStore,AttemptLimiter} from './identity.mjs';
const pass='correct horse battery staple 猫';
async function fixture(t,slots=['a','b'],options){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipimao-identity-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return{dir,store:await new IdentityStore(dir,slots,options).open()};}
test('guests and signed-in users reserve no slot until an account redeems its code',async t=>{
  const {dir,store}=await fixture(t), access=activationAdmin(store);
  const guest=await store.guest(), [code]=await access.issue(1);
  assert.equal(store.lookup(guest).slot,null);
  await assert.rejects(access.redeem(guest,code.value),e=>e.status===401);
  const user=await store.register(guest,'测试猫',pass);
  assert.equal(store.lookup(guest),null);assert.equal(store.lookup(user).slot,null);
  await assert.rejects(store.ensure(user),e=>e.status===403);
  await access.redeem(user,code.value);
  await access.redeem(user,code.value);
  const restored=await new IdentityStore(dir,['a','b']).open();
  const other=await restored.login(null,'测试猫',pass);
  assert.equal(restored.remoteSlot(other),'a');
  const raw=await fs.readFile(path.join(dir,'identities.json'),'utf8');
  for(const secret of [pass,user,other,code.value])assert.ok(!raw.includes(secret));
  await restored.logout(other);assert.equal(restored.lookup(other),null);assert.equal(restored.remoteSlot(user),'a');
});
test('codes bind once, targeted codes reject other accounts, quota is atomic and failure preserves an unused code',async t=>{
  const {store}=await fixture(t), access=activationAdmin(store);
  const a=await store.register(null,'alpha',pass), b=await store.register(null,'bravo',pass);
  const [named]=await access.issue(1,'alpha'),[general]=await access.issue(1);
  await assert.rejects(access.redeem(b,named.value),e=>e.status===403);
  await access.limit(1);
  const attempts=await Promise.allSettled([access.redeem(a,named.value),access.redeem(b,general.value)]);
  assert.deepEqual(attempts.map(r=>r.status),['fulfilled','rejected']);
  assert.equal(access.summary().active,1);assert.equal(store.lookup(b).slot,null);
  await assert.rejects(access.limit(0));
  await access.limit(2);await access.redeem(b,general.value);
  assert.notEqual(store.remoteSlot(a),store.remoteSlot(b));
  await access.setDisabled(named.id,true);assert.equal(store.remoteSlot(a),null);assert.equal(store.lookup(a).slot,'a');
  await assert.rejects(access.setDisabled(named.id,false),/停止任务/);
  await assert.rejects(access.redeem(b,named.value));
  assert.equal(store.remoteSlot(b),'b');
});
test('racing a single code across two accounts cannot grant a second container',async t=>{
  const {store}=await fixture(t), access=activationAdmin(store), [code]=await access.issue(1);
  const a=await store.register(null,'alpha',pass),b=await store.register(null,'bravo',pass);
  const results=await Promise.allSettled([access.redeem(a,code.value),access.redeem(b,code.value)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(access.summary().reserved,1);
});
test('duplicate normalized accounts are serialized; invalid credentials cannot claim containers',async t=>{
  const{store}=await fixture(t);const results=await Promise.allSettled([store.register(null,'TestCat',pass),store.register(null,'testcat',pass)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  await assert.rejects(store.login(null,'TESTCAT','wrong'),e=>e.status===401);await assert.rejects(store.login(null,'missing','wrong'),e=>e.status===401);
  await assert.rejects(store.register(null,'newcat','short'),e=>e.status===400);
});
test('login rotates session, invalidates only this device and never merges another account guest data',async t=>{
  const{store}=await fixture(t),a=await store.register(null,'account',pass),guest=await store.guest();const access=activationAdmin(store);await access.redeem(a,(await access.issue(1))[0].value);const aSlot=store.lookup(a).slot,bSlot=store.lookup(guest).slot;
  const signed=await store.login(guest,'account',pass);assert.equal(store.lookup(guest),null);assert.equal(store.lookup(signed).slot,aSlot);assert.notEqual(aSlot,bSlot);
  const other=await store.login(a,'account',pass);assert.equal(store.lookup(a),null);assert.equal(store.lookup(signed).slot,store.lookup(other).slot);
});
test('expired sessions lose access while account container ownership is retained',async t=>{
  let now=1000;const{store}=await fixture(t,['a'],{now:()=>now});const token=await store.register(null,'account',pass);const access=activationAdmin(store);await access.redeem(token,(await access.issue(1))[0].value);now+=8*86400000;
  assert.equal(store.lookup(token),null);assert.equal(store.lookup(await store.guest()).slot,null);assert.equal(store.lookup(await store.login(null,'account',pass)).slot,'a');
});
test('legacy browser bindings migrate without losing data or persisting plaintext session tokens',async t=>{
  const{dir}=await fixture(t);await fs.unlink(path.join(dir,'identities.json'));const token='a'.repeat(64);await fs.writeFile(path.join(dir,'desktop-sessions.json'),JSON.stringify({[token]:'b'}));
  const store=await new IdentityStore(dir,['a','b']).open();assert.equal(store.lookup(token).slot,'b');assert.equal(store.view(token).kind,'guest');assert.equal(store.remoteSlot(token),null);
  assert.ok(!(await fs.readFile(path.join(dir,'identities.json'),'utf8')).includes(token));await assert.rejects(fs.stat(path.join(dir,'desktop-sessions.json')));
});
test('failed persistence cannot expose uncommitted identity or ownership changes',async t=>{
  const{store}=await fixture(t);store.write=async()=>{throw Error('disk full');};await assert.rejects(store.guest(),/disk full/);assert.equal(Object.keys(store.state.guests).length,0);
});
test('attempt limits expire without trusting forwarded headers',()=>{let now=1;const limiter=new AttemptLimiter(()=>now);limiter.take('ip',1,100);assert.throws(()=>limiter.take('ip',1,100),e=>e.status===429);now=101;assert.doesNotThrow(()=>limiter.take('ip',1,100));});
test('previously bound accounts keep their private slot and require activation after migration',async t=>{
  const {dir,store}=await fixture(t,['a']);
  const user=await store.register(null,'old-account',pass);
  const legacy=structuredClone(store.state);
  delete legacy.access;
  legacy.accounts[store.lookup(user).id].slot='a';
  await fs.writeFile(path.join(dir,'identities.json'),JSON.stringify(legacy));
  const upgraded=await new IdentityStore(dir,['a']).open(), access=activationAdmin(upgraded);
  assert.equal(upgraded.view(user).ready,false);assert.equal(upgraded.lookup(user).slot,'a');
  const [code]=await access.issue(1,'old-account');
  await assert.rejects(access.redeem(user,code.value),e=>e.status===503);
  await upgraded.transaction(s=>{s.access.legacyStops=[];});
  await access.redeem(user,code.value);assert.equal(upgraded.remoteSlot(user),'a');
  const before=access.summary();await access.setDisabled(code.id,true);
  await upgraded.transaction(s=>{s.access.codes[code.id].stopPending=false;});
  await access.setDisabled(code.id,false);
  assert.equal(upgraded.remoteSlot(user),'a');assert.equal(access.summary().reserved,before.reserved);
});
