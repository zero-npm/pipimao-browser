import {Buffer} from 'buffer';
export interface PluginRequest {url:string;method:string;headers:Record<string,string>;body?:string;timeoutMs?:number}
export interface PluginResponse {status:number;headers:Record<string,string[]>;body:Uint8Array}
/** One-hop transports must retain the requesting window's proxy and Cookie jar. */
export async function pluginRequest(input:PluginRequest,send:(input:PluginRequest,signal:AbortSignal)=>Promise<PluginResponse>,decode:(bytes:Uint8Array,type:string)=>string,parentSignal:AbortSignal){
  const controller=new AbortController(),abort=()=>controller.abort(parentSignal.reason),signal=controller.signal;
  parentSignal.addEventListener('abort',abort,{once:true});if(parentSignal.aborted)abort();
  const timer=input.timeoutMs?setTimeout(()=>controller.abort(Error('插件HTTP请求超时')),input.timeoutMs):undefined;
  try{
  let request={...input,headers:{...input.headers}};
  for(let hop=0;hop<6;hop++){
    signal.throwIfAborted();const response=await send(request,signal);signal.throwIfAborted();
    if(response.body.length>1024*1024)throw Error('插件响应超过1 MiB');
    const location=response.headers.location?.[0];
    if([301,302,303,307,308].includes(response.status)&&location){
      if(hop===5)throw Error('插件请求重定向超过5次');
      const next=new URL(location,request.url);if(!['http:','https:'].includes(next.protocol)||next.username||next.password)throw Error('插件重定向网址不受支持');
      if(next.origin!==new URL(request.url).origin)for(const key of Object.keys(request.headers))if(/^(authorization|cookie)$/i.test(key))delete request.headers[key];
      if(response.status===303&&request.method!=='HEAD'||[301,302].includes(response.status)&&request.method==='POST'){
        request.method='GET';delete request.body;for(const key of Object.keys(request.headers))if(/^content-type$/i.test(key))delete request.headers[key];
      }
      request.url=next.href;continue;
    }
    return {status:response.status,text:decode(response.body,response.headers['content-type']?.[0]||''),base64:Buffer.from(response.body).toString('base64')};
  }
  throw Error('插件请求失败');
  }finally{if(timer!==undefined)clearTimeout(timer);parentSignal.removeEventListener('abort',abort);}
}
