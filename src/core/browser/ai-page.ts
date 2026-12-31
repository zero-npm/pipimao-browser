export interface AiPageSnapshot {
  token:string;url:string;title:string;text:string;signature:string;
  width:number;height:number;scrollX:number;scrollY:number;
  targets:{id:string;tag:string;type:string;label:string;options?:{value:string;text:string}[]}[];
  note:string;
}
export type AiPageAction=
  {action:'done'|'fail';reason:string}|{action:'wait';milliseconds:number}|
  {action:'scroll';direction:'up'|'down'}|
  {action:'click';target:string}|{action:'fill'|'select';target:string;value:string}|
  {action:'click-point';x:number;y:number};
export function aiPage(args:any):any {
  const root=globalThis as any;
  const norm=(value:any)=>String(value||'').replace(/\s+/g,' ').trim();
  const visible=(el:Element)=>{
    const r=el.getBoundingClientRect(),s=getComputedStyle(el);
    return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&s.visibility!=='hidden'&&s.display!=='none';
  };
  const describe=(el:any)=>norm(el.getAttribute('aria-label')||el.innerText||(['button','submit'].includes(el.type)?el.value:'')||el.getAttribute('placeholder')||el.labels?.[0]?.innerText||el.name||el.tagName).slice(0,200);
  const fingerprint=(el:any)=>JSON.stringify([el.tagName,el.type||'',describe(el),el.getAttribute('href')||'',el.disabled===true]);
  if(args.op==='snapshot'){
    const nodes=new Map<string,any>(),targets:any[]=[];
    for(const el of Array.from(document.querySelectorAll('a,button,input,textarea,select,[role=button],[contenteditable=true]')) as any[]){
      if(targets.length>=200)break;
      if(!visible(el)||el.disabled||['password','hidden','file'].includes(el.type)||el.getAttribute('autocomplete')?.includes('cc-'))continue;
      const id='e'+targets.length,r=el.getBoundingClientRect();
      nodes.set(id,{el,fingerprint:fingerprint(el),x:r.x,y:r.y,w:r.width,h:r.height});
      targets.push({id,tag:el.tagName.toLowerCase(),type:el.type||'',label:describe(el),
        ...(el.tagName==='SELECT'?{options:Array.from(el.options).slice(0,80).map((o:any)=>({value:o.value,text:norm(o.text)}))}:{})});
    }
    const token=String(Date.now())+'-'+Math.random().toString(36).slice(2),url=location.href,text=norm(document.body?.innerText).slice(0,14000);
    root.__pipimaoAiPage={token,url,nodes,scrollX,scrollY,width:innerWidth,height:innerHeight,used:false};
    let displayUrl=url;try{const safe=new URL(url);safe.username='';safe.password='';safe.search='';safe.hash='';safe.pathname=safe.pathname.split(';')[0];displayUrl=safe.href;}catch{}
    return {token,url:displayUrl,title:document.title,text,signature:JSON.stringify([displayUrl,text,targets]),targets,
      width:innerWidth,height:innerHeight,scrollX,scrollY,note:document.querySelector('iframe')?'页面含框架，仅列出主页面可见控件':''};
  }
  const state=root.__pipimaoAiPage;
  if(Date.now()>args.expires||!state||state.token!==args.token||state.url!==location.href||state.used||state.scrollX!==scrollX||state.scrollY!==scrollY||state.width!==innerWidth||state.height!==innerHeight)throw Error('页面已变化，请重新分析；未派发操作');
  const action=args.action;
  if(action.action==='click-point'){state.used=true;return {x:innerWidth*action.x/100,y:innerHeight*action.y/100};}
  if(action.action==='scroll'){state.used=true;scrollBy(0,(action.direction==='down'?1:-1)*innerHeight*.7);return true;}
  const found=state.nodes.get(action.target),el=found?.el;
  if(!el||!el.isConnected||!visible(el)||fingerprint(el)!==found.fingerprint)throw Error('AI 目标已变化，未派发操作');
  const rect=el.getBoundingClientRect();
  if(Math.abs(rect.x-found.x)>2||Math.abs(rect.y-found.y)>2||el.disabled)throw Error('AI 目标位置已变化，未派发操作');
  state.used=true;
  if(action.action==='click'){
    if(el.tagName==='A'&&el.getAttribute('href')){
      const url=new URL(el.getAttribute('href'),location.href);
      if(!['http:','https:','javascript:'].includes(url.protocol))throw Error('该链接不属于网页操作');
    }
    el.click();return true;
  }
  if(action.action==='select'){
    if(el.tagName!=='SELECT'||!Array.from(el.options).some((o:any)=>o.value===action.value&&!o.disabled))throw Error('下拉选项不可用');
    el.value=action.value;
  }else if(action.action==='fill'){
    if(!['INPUT','TEXTAREA'].includes(el.tagName)||['password','hidden','file','submit','button','checkbox','radio'].includes(el.type))throw Error('目标不是普通可填写输入框');
    const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto,'value')!.set!.call(el,action.value);
  }else throw Error('AI 页面操作无效');
  el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
  if(el.value!==action.value)throw Error('网页没有保留填写内容，请核对结果');
  return true;
}
