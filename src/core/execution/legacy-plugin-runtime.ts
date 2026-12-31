import type {LegacyDocument} from '../browser/legacy-document.ts';
export interface LegacyWindow {id:string;name:string;ua:string;index:number}
export interface LegacyPluginState {document:LegacyDocument;current:string;showing:string;windows:LegacyWindow[];temporary:Record<string,string>;permissions:{network:boolean;windows:boolean}}
/** Self-contained code inserted into the existing isolated plugin sandbox. */
export function createZdRuntime(api:any,initial:LegacyPluginState){
  let state=initial;
  const temporaryWrites=new Map<string,{sequence:number;value:string|null}>();let temporarySequence=0;
  const failures:string[]=[];
  const pending=new Set<{promise:Promise<any>;failed:boolean;error?:unknown}>();
  const tracked=(promise:Promise<any>):any=>{
    const record={promise,failed:false,error:undefined as unknown};pending.add(record);
    // Only unsettled operations and unobserved rejections stay retained. Completed
    // response bodies are released unless the plugin itself keeps their promise.
    promise.then(()=>pending.delete(record),error=>{record.failed=true;record.error=error;});
    const child=(next:Promise<any>)=>{pending.delete(record);return tracked(next);};
    return {then:(yes:any,no:any)=>child(promise.then(yes,no)),catch:(no:any)=>child(promise.catch(no)),finally:(done:any)=>child(promise.finally(done)),[Symbol.toStringTag]:'Promise'};
  };
  const unhandled=(event:any)=>{failures.push(String(event.reason?.message||event.reason));event.preventDefault();};
  globalThis.addEventListener('unhandledrejection',unhandled);
  const docs=new WeakMap<any,{snapshot:LegacyDocument;html:string}>();
  const formShape=(doc:HTMLElement)=>{
    const clone=doc.cloneNode(true) as HTMLElement;
    for(const el of Array.from(clone.querySelectorAll('input,textarea,option,[data-pipimao-legacy-editable]'))){
      if(el.tagName==='INPUT'){el.removeAttribute('value');el.removeAttribute('checked');}
      if(el.tagName==='OPTION')el.removeAttribute('selected');
      if(el.tagName==='TEXTAREA'||el.hasAttribute('data-pipimao-legacy-editable'))el.textContent='';
    }
    return clone.outerHTML;
  };
  const call=(op:string,data:any={})=>tracked((async()=>{const response=await api.legacy({op,...data});if(response.error)throw Error(response.error);if(response.state){state=response.state;for(const [key,write] of temporaryWrites){if(write.value===null)delete state.temporary[key];else state.temporary[key]=write.value;}}return response.result;})());
  const makeDoc=(snapshot:LegacyDocument,thenable=true)=>{
    const doc=document.createElement('html');doc.innerHTML=snapshot.html.replace(/^<html\b[^>]*>/i,'').replace(/<\/html>\s*$/i,'');
    for(const field of snapshot.controls){
      const el=doc.querySelector('[data-pipimao-legacy-id="'+field.id+'"]') as any;if(!el)continue;
      if(field.type==='contenteditable')el.textContent=field.value;
      else if(field.tag==='TEXTAREA'){el.textContent=field.value;el.value=field.value;}
      else if(field.tag==='SELECT'){for(const o of Array.from(el.options) as any[]){o.toggleAttribute('selected',field.selected.includes(o.value));o.selected=field.selected.includes(o.value);}}
      else{el.setAttribute('value',field.value);el.value=field.value;}
      if(['radio','checkbox'].includes(field.type)){el.toggleAttribute('checked',field.checked);el.checked=field.checked;}
      Object.defineProperty(el,'offsetParent',{configurable:true,get:()=>field.visible?doc:null});el.getClientRects=()=>field.visible?[{x:0,y:0,width:1,height:1}]:[];
    }
    Object.defineProperty(doc,'innerText',{configurable:true,get:()=>snapshot.text});
    docs.set(doc,{snapshot,html:formShape(doc)});
    if(thenable)Object.defineProperty(doc,'then',{configurable:true,value:(resolve:any,reject:any)=>{delete (doc as any).then;return call('snapshot').then(()=>resolve(makeDoc(state.document,false)),reject);}});
    return doc;
  };
  const tmpKey=(key:any,scope:any)=>JSON.stringify([String(scope||''),String(key)]);
  const writeTmp=(key:any,value:string|null,scope:any)=>{
    const k=tmpKey(key,scope),sequence=++temporarySequence;
    if(String(key).length>100||String(scope||'').length>100||value!==null&&value.length>5000)throw Error('临时变量超出大小限制');
    temporaryWrites.set(k,{sequence,value});if(value===null)delete state.temporary[k];else state.temporary[k]=value;
    return call('temporary',{key:String(key),scope:String(scope||''),value}).finally(()=>{if(temporaryWrites.get(k)?.sequence===sequence)temporaryWrites.delete(k);});
  };
  const windowHandler=(value:LegacyWindow)=>({index:value.index,
    getName:()=>state.windows.find(w=>w.id===value.id)?.name||'',getUA:()=>state.windows.find(w=>w.id===value.id)?.ua||'',
    setName:(name:any)=>{const w=state.windows.find(w=>w.id===value.id);if(w)w.name=String(name);return call('window',{id:value.id,action:'name',value:String(name)});},
    setUA:(ua:any)=>{const w=state.windows.find(w=>w.id===value.id);if(w)w.ua=String(ua);return call('window',{id:value.id,action:'ua',value:String(ua)});},
    setProxy:(host:any,port:any,user:any,password:any)=>call('window',{id:value.id,action:'proxy',value:{host:String(host),port:Number(port),user:String(user||''),password:String(password||'')}}),
    close:()=>call('window',{id:value.id,action:'close'})
  });
  const findWindow=(id:string)=>{const value=state.windows.find(w=>w.id===id);if(!value)throw Error('窗口已关闭');return windowHandler(value);};
  const zd=Object.freeze({
    getDoc:()=>makeDoc(state.document),
    setDoc:(doc:any)=>{
      const original=docs.get(doc);if(!original)throw Error('setDoc只能接收本次getDoc返回的文档');
      if(formShape(doc)!==original.html)throw Error('兼容setDoc只支持表单值、勾选和下拉选项，不支持整页HTML替换');
      const changes=original.snapshot.controls.flatMap(field=>{
        const el=doc.querySelector('[data-pipimao-legacy-id="'+field.id+'"]') as any;if(!el)throw Error('表单结构发生改变');
        if(field.type==='contenteditable'&&el.children.length)throw Error('仅支持纯文字contenteditable，不支持插入HTML结构');
        let value=String(field.type==='contenteditable'?el.textContent:el.value),checked=!!el.checked,selected:string[]=[];
        if(value===field.value){
          if(field.tag==='INPUT'&&(el.getAttribute('value')??'')!==field.value)value=el.getAttribute('value')??'';
          if(field.tag==='TEXTAREA'&&el.textContent!==field.value)value=el.textContent;
        }
        if(['radio','checkbox'].includes(field.type)&&checked===field.checked&&el.hasAttribute('checked')!==field.checked)checked=el.hasAttribute('checked');
        if(field.tag==='SELECT'){
          const options=Array.from(el.options) as any[];selected=options.filter(o=>o.selected!==field.selected.includes(o.value)?o.selected:o.hasAttribute('selected')).map(o=>String(o.value));
          value=selected[0]||'';
        }
        return value!==field.value||checked!==field.checked||JSON.stringify(selected)!==JSON.stringify(field.selected)?[{id:field.id,value,checked,selected}]:[];
      });
      return call('document',{token:original.snapshot.token,changes});
    },
    getUrl:()=>state.document.url,getTitle:()=>state.document.title,getWindowName:()=>state.windows.find(w=>w.id===state.current)?.name||'',
    getTmpValue:(key:any,scope:any)=>state.temporary[tmpKey(key,scope)]??null,
    setTmpValue:(key:any,value:any,scope:any)=>writeTmp(key,String(value),scope),
    removeTmpValue:(key:any,scope:any)=>writeTmp(key,null,scope),
    setPlugState:(value:any)=>call('status',{value:String(value)}),
    goto:(url:any)=>call('script',{script:{脚本类型:'进入网址',进入网址:String(url||'')}}),
    clickText:(text:any)=>call('script',{script:{脚本类型:'点击文字',点击文字:String(text||'')}}),
    runScript:(script:any)=>call('script',{script}),
    reqGet:(url:any)=>call('request',{options:{url:String(url),response:'text'}}),
    reqBase64:(url:any)=>call('request',{options:{url:String(url),response:'base64'}}),
    reqApi:(options:any)=>call('request',{options:{...options,response:'json'}}),
    getCurrentWindow:()=>findWindow(state.current),getShowingWindow:()=>{if(!state.permissions.windows&&state.showing!==state.current)throw Error('未获准读取其他窗口');return findWindow(state.showing);},getWindows:()=>{if(!state.permissions.windows)throw Error('未获准读取其他窗口');return state.windows.map(windowHandler);},
    exitApp:()=>{throw Error('不兼容退出整个应用；可停止脚本或关闭授权窗口');}
  });
  return {zd,close:()=>globalThis.removeEventListener('unhandledrejection',unhandled),finish:async()=>{
    for(let pass=0;pass<1001;pass++){
      const reply=await api.legacy({op:'flush'});if(reply.error)throw Error(reply.error);
      const active=[...pending],failure=active.find(r=>r.failed);if(failure)throw Error('插件存在未处理的接口错误：'+String((failure.error as any)?.message||failure.error));
      if(!active.length)break;await Promise.allSettled(active.map(r=>r.promise));
      if(pass===1000)throw Error('插件异步调用超出预算');
    }
    await new Promise(resolve=>setTimeout(resolve,0));if(failures.length)throw Error('插件存在未处理的异步错误：'+failures[0]);
  }};
}
export function legacyPluginCode(code:string,argument:string,state:LegacyPluginState){
  let args:unknown;try{args=JSON.parse(argument||'[]');}catch{throw Error('兼容插件参数请填写JSON数组，例如 ["开始","结束","提交"]');}
  if(!Array.isArray(args)||args.length>100)throw Error('兼容插件参数须为最多100项的JSON数组');
  // The reference evaluates ordinary scripts without forcing strict mode. A new
  // Function stays inside the same sandbox and preserves an explicit use-strict
  // directive while avoiding the host wrapper's strict mode leaking into plugins.
  const invoke=code+'\nif(typeof main!=="function")throw Error("旧版明文插件缺少main函数");return main.apply(this,__args);';
  return 'const __ppmLegacy=('+createZdRuntime.toString()+')(api,'+JSON.stringify(state)+');const zd=__ppmLegacy.zd;Object.defineProperty(globalThis,"zd",{value:zd,configurable:true});try{const result=await (new Function("zd","api","argument","__args",'+JSON.stringify(invoke)+')).call(globalThis,zd,api,argument,'+JSON.stringify(args)+');await __ppmLegacy.finish();return result;}finally{__ppmLegacy.close();}';
}
