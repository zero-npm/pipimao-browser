import {IdentityError} from './identity.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';

// The portal holds the exclusive volume lease. Keep per-account write queues
// and small revision hints; idle polls need neither a file read nor a write.
export function createCollectionExchange(store,section,validateChange,apply,storage){
  const directory=path.join(store.directory,section);
  const queues=new Map(), revisions=new Map();
  return async function exchange(identify,input,makeServerChange){
    if(!input || !Number.isSafeInteger(input.revision) || input.revision<0 ||
        typeof input.client!=='string' || !/^[a-f0-9-]{36}$/i.test(input.client) ||
        Object.keys(input).some(key=>!['client','owner','revision','change'].includes(key)))
      throw new IdentityError(400,'同步版本无效');
    const authorize=()=>{
      const id=identify(store.state);
      if(!id || !/^[a-f0-9-]{36}$/i.test(id) || !Object.hasOwn(store.state.accounts,id))throw new IdentityError(401,'请先登录皮皮猫账号');
      if(id!==input.owner)throw new IdentityError(409,'账号已变化，请重新同步');
      return id;
    };
    const id=authorize();let change=input.change;
    if(Object.hasOwn(input,'change'))validateChange(change);
    const file=path.join(directory,id+'.json');
    const work=(queues.get(id) ?? Promise.resolve()).catch(()=>{}).then(async()=>{
      authorize();
      if(!change && !makeServerChange && revisions.get(id)===input.revision)return {id,revision:input.revision};
      let data;
      try{data=JSON.parse(await fs.readFile(file,'utf8'));if(storage)data=storage.decode(data);}
      catch(error){if(error.code!=='ENOENT')throw error;data={revision:0,[section]:[],clients:{}};}
      authorize();
      revisions.set(id,data.revision);
      const view=()=>({id,revision:data.revision,...(input.revision===data.revision?{}:{[section]:data[section]})});
      const last=data.clients[input.client] ?? 0;
      if(makeServerChange){change=makeServerChange(last+1);validateChange(change);}
      if(!change)return view();
      if(change.sequence<=last)return view();
      const result=apply(data[section],change,last);
      data[section]=result.rows;
      data.revision++;
      data.clients[input.client]=change.sequence;
      await fs.mkdir(directory,{recursive:true,mode:0o700});
      const temp=file+'.next',handle=await fs.open(temp,'w',0o600);
      try{await handle.writeFile(JSON.stringify(storage?storage.encode(data):data));await handle.sync();}finally{await handle.close();}
      authorize();
      await fs.rename(temp,file);
      revisions.set(id,data.revision);
      if(input.revision===data.revision-1 && result.applied)return {id,revision:data.revision,applied:true};
      return view();
    });
    queues.set(id,work);
    try{return await work;}finally{if(queues.get(id)===work)queues.delete(id);}
  };
}
