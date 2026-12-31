import assert from 'node:assert/strict';

export async function checkLocalWindowLimit(evaluate) {
  const result=await evaluate(async()=>{
    const bridge=window.pipimao,initial=await bridge.getState();
    const existing=new Set(initial.tabs.map(t=>t.id));
    try{
      for(let i=initial.tabs.length;i<12;i++)await bridge.action('new-tab');
      const open=await bridge.getState();
      await bridge.tab('duplicate',open.activeId);
      return {count:(await bridge.getState()).tabs.length, beforeDuplicate:open.tabs.length};
    }finally{
      for(const tab of (await bridge.getState()).tabs)if(!existing.has(tab.id))await bridge.tab('close',tab.id);
      await bridge.tab('activate',initial.activeId);
    }
  });
  assert.ok(result.beforeDuplicate>=12);
  assert.equal(result.count,result.beforeDuplicate+1);
  return result;
}
