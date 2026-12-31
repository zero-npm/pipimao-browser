import test from 'node:test';
import assert from 'node:assert/strict';
import {startWithStorageRecovery,publicStorageUnavailable} from '../src/core/downloads/storage-recovery.ts';
import {sanitizeData} from '../src/shared/persistence.ts';
const input={action:'retry',destination:'',directory:'/storage/emulated/0/Download/皮皮猫'};
test('public destination failure offers local storage once, before a second start and only with explicit consent',async()=>{
  const calls=[];
  await startWithStorageRecovery(input,{start:async local=>{calls.push(local?'local':'public');if(!local)throw Error(publicStorageUnavailable+'database failure');},confirmLocal:async()=>{calls.push('confirm');return true;},cancel:async()=>calls.push('cancel')});
  assert.deepEqual(calls,['public','confirm','local']);
});
test('declining storage recovery cancels without sending a replacement download',async()=>{
  const calls=[];
  await startWithStorageRecovery(input,{start:async()=>{calls.push('public');throw Error(publicStorageUnavailable);},confirmLocal:async()=>false,cancel:async()=>calls.push('cancel')});
  assert.deepEqual(calls,['public','cancel']);
});
test('network ambiguity, resume, explicit file and SAF directory errors never change destination or retry',async()=>{
  for(const [patch,message] of [[{},'network timeout'],[{action:'resume'},publicStorageUnavailable],[{destination:'content://chosen/file'},publicStorageUnavailable],[{directory:'content://chosen/tree'},publicStorageUnavailable]]){
    let starts=0;
    await assert.rejects(startWithStorageRecovery({...input,...patch},{start:async()=>{starts++;throw Error(message);},confirmLocal:async()=>{throw Error('unexpected consent');},cancel:async()=>{throw Error('unexpected cancel');}}),e=>e.message===message);
    assert.equal(starts,1);
  }
});
test('storage notice survives local restore and is bounded without being added to old records',()=>{
  const record={id:'download-test',url:'http://example.test/file',path:'content://cn.woodhxxy.pipimao.downloads/local-downloads/a.bin',name:'file',status:'completed',time:1,received:4,total:4};
  const restore=rows=>sanitizeData({downloads:rows},'/tmp',s=>s.startsWith('/')||s.startsWith('content://')).downloads;
  assert.equal(restore([{...record,storageNotice:'应用本地；卸载删除'}])[0].storageNotice,'应用本地；卸载删除');
  assert.equal(restore([{...record,storageNotice:'x'.repeat(900)}])[0].storageNotice.length,600);
  assert.equal(restore([record])[0].storageNotice,undefined);
});
