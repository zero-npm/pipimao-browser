import {IdentityError} from './identity.mjs';
import {createHash} from 'node:crypto';
import {createCollectionExchange} from './account-collection.mjs';
import {applyScriptChange,checkLibrarySize,checkScriptVersion,isVersionId} from '../../src/core/account/script-library.ts';

const digest=template=>createHash('sha256').update(template).digest('hex');
// Store references and their pixels in the same atomic per-account file. Dropping the
// last referencing script removes its template on the next successful write.
function mapTemplates(rows,map){
  return rows.map(row=>({...row,config:{...row.config,steps:row.config.steps.map((step,i)=>{
    if(!step.params?.template)return step;
    return {...step,params:{...step.params,template:map(step.params.template,row.name,i+1)}};
  })}}));
}
export const accountTemplates={
  encode(data){
    const templates=Object.create(null);
    const scripts=mapTemplates(data.scripts,value=>{
      const id=digest(value);templates[id]=value;return id;
    });
    return {...data,scripts,templates};
  },
  decode(data){
    if(!Object.hasOwn(data,'templates'))return data;
    const {templates,...base}=data;
    const checked=new Set();
    base.scripts=mapTemplates(base.scripts,(id,name,index)=>{
      if(!checked.has(id)){
        if(!/^[a-f0-9]{64}$/.test(id)||!Object.hasOwn(templates,id)||digest(templates[id])!==id)throw Error(name+' 第 '+index+' 项图像模板缺失或损坏');
        checked.add(id);
      }
      return templates[id];
    });
    return base;
  }
};

export function createScriptExchange(store){
  return createCollectionExchange(store,'scripts',change=>{
    if(!change || Object.keys(change).length!==2 || !Array.isArray(change.ops) || !change.ops.length ||
       change.ops.length>500 || !Number.isSafeInteger(change.sequence) || change.sequence<change.ops.length)
      throw new IdentityError(400,'脚本同步批次无效');
    change.ops=change.ops.map((op,index)=>{
      const sequence=change.sequence-change.ops.length+index+1;
      if(op?.sequence!==sequence || Object.keys(op).length!==2)throw new IdentityError(400,'脚本版本操作无效');
      if(isVersionId(op.remove))return {remove:op.remove,sequence};
      try{return {save:checkScriptVersion(op.save),sequence};}
      catch(error){throw new IdentityError(400,error.message);}
    });
  },(base,change,last)=>{
    if(change.ops[0].sequence>last+1)throw new IdentityError(409,'脚本批次不连续，请重新同步');
    try{
      const rows=change.ops.filter(op=>op.sequence>last).reduce(applyScriptChange,base);
      checkLibrarySize(rows);
      return {rows,applied:false};
    }catch(error){throw new IdentityError(409,error.message);}
  },accountTemplates);
}
