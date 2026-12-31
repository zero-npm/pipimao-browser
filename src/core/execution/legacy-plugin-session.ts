import {convertLegacyText} from '../../shared/legacy-import.ts';
import type {ScriptConfig} from '../../shared/scripts.ts';
import type {LegacyDocument} from '../browser/legacy-document.ts';
import type {LegacyPluginState,LegacyWindow} from './legacy-plugin-runtime.ts';
export interface LegacyPluginPort {
  snapshot():Promise<LegacyDocument>;
  applyDocument(value:unknown):Promise<unknown>;
  metadata():{current:string;showing:string;windows:LegacyWindow[]};
  run(config:ScriptConfig,files:Record<string,ScriptConfig>):Promise<void>;
  request(input:import('./plugin-network.ts').PluginRequest):Promise<{status:number;text:string;base64:string}>;
  window(input:any):Promise<void>;
  status(value:string):void;
}
export class LegacyPluginSession {
  mutated=false;
  fatal:string|undefined;
  private attempts=0;
  private port:LegacyPluginPort;private temporary:Map<string,string>;private options:{network:boolean;windows:boolean};
  constructor(port:LegacyPluginPort,temporary:Map<string,string>,options:{network:boolean;windows:boolean}){this.port=port;this.temporary=temporary;this.options=options;}
  async state():Promise<LegacyPluginState>{const meta=this.port.metadata();return {document:await this.port.snapshot(),...meta,windows:this.options.windows?meta.windows:meta.windows.filter(w=>w.id===meta.current),temporary:Object.fromEntries(this.temporary),permissions:this.options};}
  async call(input:any){
    if(this.fatal)throw Error(this.fatal);
    if(!input||typeof input!=='object'||JSON.stringify(input).length>1024*1024)throw Error('兼容插件请求过大或无效');
    if(input.op==='flush')return {result:'成功'};
    let result:unknown='成功';
    if(input.op==='snapshot'){}
    else if(input.op==='document'){this.mutated=true;this.attempts++;result=await this.port.applyDocument({op:'apply',token:input.token,changes:input.changes});}
    else if(input.op==='temporary'){
      if(typeof input.key!=='string'||typeof input.scope!=='string'||input.key.length>100||input.scope.length>100||input.value!==null&&(typeof input.value!=='string'||input.value.length>5000))throw Error('临时变量无效');
      const key=JSON.stringify([input.scope,input.key]);if(input.value===null)this.temporary.delete(key);else{if(!this.temporary.has(key)&&this.temporary.size>=200)throw Error('每个窗口最多200个临时变量');this.temporary.set(key,input.value);}
    }else if(input.op==='status'){if(typeof input.value!=='string'||input.value.length>1000)throw Error('插件状态文字无效');this.port.status(input.value);}
    else if(input.op==='script'){
      const converted=convertLegacyText(typeof input.script==='string'?input.script:JSON.stringify(input.script));if(!converted.config)throw Error(converted.issues.map(i=>i.path+'：'+i.message).join('\n'));
      if(converted.issues.some(i=>i.level!=='info'))throw Error('插件动态脚本需要明确处理转换差异：'+converted.issues.map(i=>i.message).join('；'));
      this.mutated=true;this.attempts++;await this.port.run(converted.config,converted.files);
    }else if(input.op==='request'){
      if(!this.options.network)throw Error('该插件未获准发送网络请求，请在执行插件配置中明确开启');
      const o=input.options;if(!o||typeof o.url!=='string'||o.url.length>4096)throw Error('插件请求网址无效');
      for(const key of Object.keys(o))if(!['url','method','type','data','body','headers','response','contentType','dataType','timeout'].includes(key))throw Error('插件请求选项尚不支持：'+key);
      const url=new URL(o.url,(await this.port.snapshot()).url);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('插件请求只接受不带用户密码的HTTP(S)网址');
      if(o.dataType!==undefined&&o.dataType!=='json')throw Error('参考reqApi接口固定解析JSON，dataType只能为json');
      if(o.timeout!==undefined&&(!Number.isInteger(o.timeout)||o.timeout<1||o.timeout>60000))throw Error('请求超时须为1–60000毫秒');
      const method=String(o.method||o.type||(o.data!==undefined||o.body!==undefined?'POST':'GET')).toUpperCase();if(!['GET','POST','PUT','PATCH','DELETE','HEAD'].includes(method))throw Error('插件请求方法无效');
      const headers:Record<string,string>={};if(o.headers){if(typeof o.headers!=='object'||Array.isArray(o.headers)||Object.keys(o.headers).length>32||JSON.stringify(o.headers).length>32768)throw Error('插件请求头无效');for(const [key,value] of Object.entries(o.headers)){if(typeof value!=='string'||/[\r\n]/.test(key+value)||/^(?:host|cookie|content-length|connection|proxy-authorization)$/i.test(key))throw Error('插件请求头不受支持');const k=key.toLowerCase();if(k in headers&&headers[k]!==value)throw Error('请求头名称重复');headers[k]=value;}}
      if(o.contentType!==undefined){if(typeof o.contentType!=='string'||o.contentType.length>200||/[\r\n]/.test(o.contentType))throw Error('contentType无效');if(headers['content-type']&&headers['content-type']!==o.contentType)throw Error('contentType与请求头不一致');headers['content-type']=o.contentType;}
      const meta=this.port.metadata();headers['user-agent']||=meta.windows.find(w=>w.id===meta.current)?.ua||'PipimaoBrowser';
      let body:string|undefined;if(o.body!==undefined){if(typeof o.body!=='string')throw Error('body须为文字');body=o.body;}else if(o.data!==undefined){if(typeof o.data==='string')body=o.data;else if(o.data&&typeof o.data==='object'&&!Array.isArray(o.data)){if(/^application\/json(?:\s*;|$)/i.test(headers['content-type']||''))body=JSON.stringify(o.data);else{if(Object.values(o.data).some(v=>v!==null&&typeof v==='object'))throw Error('嵌套data对象请指定application/json');body=new URLSearchParams(Object.entries(o.data).map(([k,v])=>[k,v==null?'':String(v)])).toString();headers['content-type']||='application/x-www-form-urlencoded; charset=utf-8';}}else throw Error('data须为文字或普通对象');}
      if(body&&new TextEncoder().encode(body).length>256*1024)throw Error('请求内容超过256 KiB');if(['GET','HEAD'].includes(method)&&body){url.search+=(url.search?'&':'?')+body;body=undefined;}
      this.mutated=true;let response;try{response=await this.port.request({url:url.href,method,headers,...(body!==undefined?{body}:{}),...(o.timeout!==undefined?{timeoutMs:o.timeout}:{})});}catch(error){this.fatal='插件网络结果不确定：'+(error as Error).message;throw error;}
      if(response.status<200||response.status>=300)throw Error('插件请求返回HTTP '+response.status);
      if(o.response==='base64')result=response.base64;else if(o.response==='json'){result=JSON.parse(response.text);if((result as any)?.error)throw Error(String((result as any).error));}else result=response.text;
    }else if(input.op==='window'){
      if(!this.options.windows)throw Error('该插件未获准管理窗口，请在执行插件配置中明确开启');
      if(typeof input.id!=='string'||!this.port.metadata().windows.some(w=>w.id===input.id)||!['name','ua','proxy','close'].includes(input.action))throw Error('插件窗口请求无效');
      if(input.action==='proxy'){const v=input.value;if(!v||typeof v.host!=='string'||!/^[-.A-Za-z0-9]+$/.test(v.host)||!Number.isInteger(v.port)||v.port<1||v.port>65535||typeof v.user!=='string'||v.user.length>256||typeof v.password!=='string'||v.password.length>1000||/[\r\n]/.test(v.user+v.password))throw Error('插件代理配置无效');}
      this.mutated=true;this.attempts++;await this.port.window(input);
    }else throw Error('不支持的兼容接口：'+input.op);
    return {result,state:await this.state()};
  }
  async reply(input:any){
    const attempts=this.attempts;
    try{return await this.call(input);}catch(error){
      if(this.attempts!==attempts)this.fatal||='兼容插件操作未确认：'+(error as Error).message;
      return {error:String((error as Error).message).slice(0,2000),fatal:this.fatal};
    }
  }
}
