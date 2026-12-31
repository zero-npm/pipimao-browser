import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {IdentityStore} from '../cloud/desktop/identity.mjs';
import {savePromotions, publicPromotions, promotionSettings} from '../cloud/desktop/promotions.mjs';
import {readPromotionFeed} from '../src/shared/promotions.mjs';

test('published homepage contains only enabled ads in admin order and survives restart',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipimao-ads-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=await new IdentityStore(dir,[]).open();
  const ad=title=>({id:null,title,description:'推广说明',url:'https://example.test/'+title,enabled:true});
  assert.deepEqual(publicPromotions(store.state),{revision:0,columns:3,rowColumns:[],items:[]});
  assert.equal(readPromotionFeed({revision:1,items:[]}).columns,3);
  const first=await savePromotions(store,{revision:0,items:[ad('first'),ad('second'),{...ad('draft'),enabled:false}]});
  const [a,b,draft]=first.items;
  assert.deepEqual(readPromotionFeed(publicPromotions(store.state)).items.map(r=>r.id),[a.id,b.id]);
  await assert.rejects(savePromotions(store,{revision:0,items:[]}),error=>error.status===409);
  for(const url of ['javascript:alert(1)','data:text/html,hello','https://user:pass@example.test','https://']){
    await assert.rejects(savePromotions(store,{revision:1,items:[{...a,url}]}),error=>error.status===400);
  }
  assert.equal(promotionSettings(store.state).revision,1);
  for(const columns of [0,7,2.5,'4',null]){
    await assert.rejects(savePromotions(store,{revision:1,items:[],columns}),error=>error.status===400);
  }
  await savePromotions(store,{revision:1,columns:4,items:[{...b,title:'新版'},draft,{...a,enabled:false}]});
  const reopened=await new IdentityStore(dir,[]).open();
  const feed=readPromotionFeed(publicPromotions(reopened.state));
  assert.equal(feed.columns,4);
  assert.deepEqual(feed.items.map(r=>r.title),['新版']);
  assert.equal(feed.items[0].id,b.id);assert.equal(feed.items[0].enabled,undefined);
  await savePromotions(reopened,{revision:2,items:[]});
  assert.deepEqual(publicPromotions(reopened.state),{revision:3,columns:4,rowColumns:[],items:[]});
});
