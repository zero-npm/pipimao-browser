import {IdentityError} from './identity.mjs';
import {applyHistory,portableHistory} from '../../src/core/account/history.mjs';
import {createCollectionExchange} from './account-collection.mjs';

const validId=id=>typeof id==='string' && /^[a-zA-Z0-9-]{1,80}$/.test(id);
function validateChange(change){
  if(!change || Object.keys(change).length!==4 || !Number.isSafeInteger(change.sequence) || change.sequence<1 ||
      ![change.add,change.update,change.remove].every(list=>Array.isArray(list) && list.length<=10000) ||
      !change.remove.every(validId))throw new IdentityError(400,'历史变更无效');
  const rows=[...change.add,...change.update], ids=[...change.remove,...rows.map(row=>row?.id)];
  if(!rows.every(row=>portableHistory(row) && Object.keys(row).length===4) || new Set(ids).size!==ids.length)
    throw new IdentityError(400,'历史记录无效');
}
export function createHistoryExchange(store){
  return createCollectionExchange(store,'history',validateChange,(current,change,last)=>{
    if(change.sequence!==last+1)throw new IdentityError(409,'历史批次不连续，请检查本机同步数据');
    const rows=applyHistory(current,change);
    let size=0,end=0;
    for(const row of rows){
      size+=Buffer.byteLength(JSON.stringify(row))+1;
      if(size>5*1024*1024-1024)break;
      end++;
    }
    return {rows:rows.slice(0,end),applied:end===rows.length};
  });
}
