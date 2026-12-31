export interface LegacyDocument {token:string;html:string;url:string;title:string;text:string;controls:{id:string;value:string;checked:boolean;visible:boolean;editable:boolean;tag:string;type:string;selected:string[]}[]}
/** Runs in the target's isolated world. Plugin code itself never enters this world. */
export function legacyDocument(input:any):any{
  const root=globalThis as any,key='__pipimaoLegacyDocument';
  if(input.op==='snapshot'){
    const original=Array.from(document.documentElement.querySelectorAll('*')) as HTMLElement[];
    if(original.length>6000)throw Error('网页超过兼容DOM快照的6000节点限制');
    const clone=document.documentElement.cloneNode(true) as HTMLElement,copy=Array.from(clone.querySelectorAll('*')) as HTMLElement[];
    const controls:any[]=[],nodes=new Map();
    for(let i=0;i<original.length;i++){
      const el=original[i] as any,other=copy[i] as any,id='f'+i;
      for(const attr of Array.from(other.attributes) as Attr[])if(/^on/i.test(attr.name))other.removeAttribute(attr.name);
      const plainEditable=el.isContentEditable&&el.children.length===0&&!el.parentElement?.isContentEditable;
      if(['INPUT','TEXTAREA','SELECT'].includes(el.tagName)||plainEditable){
        const rect=el.getBoundingClientRect(),style=getComputedStyle(el),secret=el.type==='password'||String(el.autocomplete).startsWith('cc-');
        const selected=el.tagName==='SELECT'?Array.from(el.selectedOptions).map((o:any)=>String(o.value)):[];
        const value=String(plainEditable?el.textContent:el.value),type=plainEditable?'contenteditable':el.type;
        const state={el,selected,value,checked:!!el.checked,tag:el.tagName,type,editable:!el.disabled&&!el.readOnly&&!['hidden','file','submit','button'].includes(el.type)};
        nodes.set(id,state);other.setAttribute('data-pipimao-legacy-id',id);other.removeAttribute('value');
        if(plainEditable)other.setAttribute('data-pipimao-legacy-editable','true');
        if(secret){other.value='';if(el.tagName==='TEXTAREA')other.textContent='';}
        controls.push({id,selected,value:secret?'':value,checked:!!el.checked,visible:rect.width>0&&rect.height>0&&style.display!=='none'&&style.visibility!=='hidden',editable:state.editable,tag:el.tagName,type});
      }
    }
    for(const el of Array.from(clone.querySelectorAll('script,iframe,object,embed')))el.remove();
    const html=clone.outerHTML;if(new TextEncoder().encode(html).length>1024*1024)throw Error('网页DOM快照超过1 MiB');
    const token=String(Date.now())+'-'+Math.random();const snapshots:Map<string,any>=root[key]??=new Map();snapshots.set(token,{token,url:location.href,nodes,used:false});while(snapshots.size>16)snapshots.delete(snapshots.keys().next().value!);
    return {token,html,url:location.href,title:document.title,text:document.body?.innerText||'',controls};
  }
  const state=root[key]?.get(input.token);if(!state||state.used||state.token!==input.token||state.url!==location.href)throw Error('网页快照已过期，未写入表单');
  if(!Array.isArray(input.changes)||input.changes.length>1000)throw Error('表单修改无效');
  const changes:any[]=[],seen=new Set<string>();
  for(const patch of input.changes){
    if(seen.has(patch.id))throw Error('表单修改包含重复目标');seen.add(patch.id);
    const found=state.nodes.get(patch.id),el=found?.el;
    const editable=found?.type==='contenteditable';
    if(!el?.isConnected||!found.editable||el.disabled||el.readOnly||el.tagName!==found.tag||(editable?(!el.isContentEditable||el.children.length>0):el.type!==found.type)||String(editable?el.textContent:el.value)!==found.value||!!el.checked!==found.checked)throw Error('表单目标已变化，未写入');
    if(typeof patch.value!=='string'||patch.value.length>5000||typeof patch.checked!=='boolean')throw Error('表单值无效');
    if(el.tagName==='SELECT'){
      if(JSON.stringify(Array.from(el.selectedOptions).map((o:any)=>String(o.value)))!==JSON.stringify(found.selected))throw Error('下拉选择已变化');
      if(!Array.isArray(patch.selected)||patch.selected.some((v:any)=>typeof v!=='string'||!Array.from(el.options).some((o:any)=>o.value===v&&!o.disabled))||(!el.multiple&&patch.selected.length>1))throw Error('下拉选项不存在或已禁用');
    }
    changes.push({el,editable,value:patch.value,checked:patch.checked,selected:patch.selected});
  }
  state.used=true;
  for(const patch of changes){
    const {el,value,checked,selected,editable}=patch;
    if(editable)el.textContent=value;
    else if(el.tagName==='SELECT'){for(const o of Array.from(el.options) as any[])o.selected=selected.includes(o.value);}
    else Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value')!.set!.call(el,value);
    if(['radio','checkbox'].includes(el.type))el.checked=checked;
    el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
    if((editable?el.textContent:el.value)!==value||(el.tagName==='SELECT'&&JSON.stringify(Array.from(el.selectedOptions).map((o:any)=>String(o.value)))!==JSON.stringify(selected))||(['radio','checkbox'].includes(el.type)&&el.checked!==checked))throw Error('网页未保留插件填写结果，请核对；不会重试');
  }
  return '表单修改成功';
}
