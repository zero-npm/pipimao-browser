import {readPromotionFeed} from '../../shared/promotions.mjs';
import type {Settings} from '../../shared/types.ts';
import {copyBookmarks,mergeBookmarks,sameBookmarks,sharedBookmarks} from './bookmarks.ts';
import type {BookmarkConflict,BookmarkData} from './bookmarks.ts';
import {portableBookmark} from './bookmark-format.mjs';
import {syncHistory} from './history-sync.ts';
import {applyScriptChange,checkLibrarySize,checkScriptVersion,checkDeviceScriptVersion,visibleScripts} from './script-library.ts';
import type {ScriptCommand,ScriptLibrary,ScriptVersion,ScriptChange,WindowTemplate} from './script-library.ts';
import type {ScriptConfig} from '../../shared/scripts.ts';

export type Preferences = Pick<Settings,'search'|'restoreTabs'|'askDownload'> & {ocrEnabled:boolean};
const keys = ['search','restoreTabs','askDownload','ocrEnabled'] as const;
export function portablePreferences(settings: Settings): Preferences {
  return {search:settings.search, restoreTabs:settings.restoreTabs, askDownload:settings.askDownload, ocrEnabled:settings.ocrEnabled === true};
}
type State = {id:string; username:string; revision:number; preferences:Preferences|null};
type Cache = {id:string; username:string; token?:string; base:Preferences|null; seeding?:boolean};
export type AccountAction = 'status'|'login'|'register'|'sync'|'logout'|'local'|'cloud';
type PreferenceKey = keyof Preferences;
export interface AccountStatus {
  deviceOnly?:boolean;
  username:string|null;
  managed:boolean;
  message:string;
  conflicts:PreferenceKey[];
  differences:{key:PreferenceKey;local:string|boolean;cloud:string|boolean}[];
  bookmarkConflicts:BookmarkConflict[];
  scriptOwner:string|null;
  scripts:{id:string;name:string;time:number;steps:number;hasWindow:boolean}[];
  scriptsPending:boolean;
}
export interface AccountPort {
  deviceOnly?:boolean;
  managed:boolean;
  request(action:string, body:unknown, token?:string):Promise<{status:number; value:any}>;
  windowIdentityChanged?():void;
  beforeWindowLogout?():Promise<void>;
  afterWindowLogout?():void;
  synchronousWindows?(payload:unknown,token?:string):any;
  load():Promise<Cache|null>;
  save(cache:Cache|null):Promise<void>;
  current():Preferences;
  apply(value:Preferences):Promise<void>;
  books?:{data():BookmarkData;changed():Promise<void>};
}
const same = (a:Preferences, b:Preferences) => keys.every(k => a[k] === b[k]);
function copyKey<K extends keyof Preferences>(target:Preferences, source:Preferences, key:K) {target[key]=source[key];}

export class PreferenceAccount {
  private cache:Cache|null=null;
  private message='游客模式';
  private conflict?:{revision:number; local:Preferences; cloud:Preferences; keys:PreferenceKey[]};
  private bookmarkConflicts:BookmarkConflict[]=[];
  private loaded=false;
  private queue:Promise<unknown>=Promise.resolve();
  private background=false;
  private port:AccountPort;
  constructor(port:AccountPort) {this.port=port;}
  async promotions(){
    const response=await this.port.request('promotions',{});
    if(response.status!==200)throw Error('暂时无法获取首页广告');
    return readPromotionFeed(response.value);
  }
  windowOwner(){ return this.port.managed ? 'managed' : this.loaded ? this.cache ? (this.cache.token ? this.cache.id : 'expired-'+this.cache.id) : null : 'initializing'; }
  popupWindows(payload:unknown){if(this.port.deviceOnly)throw Error('本机窗口无需联网授权');return this.port.synchronousWindows!(payload,this.cache?.token);}
  async requestWindows(payload:unknown){
    if(this.port.deviceOnly)throw Error('本机窗口无需联网授权');
    const response=await this.port.request('windows',payload,this.cache?.token);
    if(response.status!==200)throw Error(response.value?.error || '窗口配额服务无法访问');
    return response.value;
  }
  private scriptOwner(){
    return ((this.port.managed || this.cache?.token)?this.cache?.id:null) ?? (this.port.deviceOnly?'00000000-0000-0000-0000-000000000000':null);
  }
  private status():AccountStatus {
    const conflict=this.conflict;
    const owner=this.scriptOwner();
    const shelf=owner?this.port.books?.data().bookmarkAccounts[owner]:undefined;
    const scripts=(this.port.deviceOnly?shelf?.deviceScripts:undefined) ?? visibleScripts(shelf?.scripts);
    return {deviceOnly:!!this.port.deviceOnly,username:(this.port.managed || this.cache?.token)?this.cache?.username ?? null:null, managed:this.port.managed, message:this.message, conflicts:conflict?.keys ?? [],
      scriptOwner:owner ?? null,scripts:scripts.map(({id,name,time,config,window})=>({id,name,time,steps:config.steps.length,hasWindow:!!window})),scriptsPending:!this.port.deviceOnly && !!shelf?.scripts?.outbox.length,
      differences:conflict?conflict.keys.map(key=>({key,local:conflict.local[key],cloud:conflict.cloud[key]})):[],bookmarkConflicts:this.bookmarkConflicts};
  }
  library(data:BookmarkData){
    const id=this.cache && (this.port.managed || this.cache.token)?this.cache.id:null;
    return (id && data.bookmarkAccounts[id]) || data;
  }
  private async call(action:string, body:unknown, token?:string) {
    const {status,value}=await this.port.request(action,body,token);
    if(status===401 && ['preferences','bookmarks','history','scripts'].includes(action)){
      const hadAccount=!!this.cache && (this.port.managed || !!this.cache.token);
      this.message=this.port.managed?'游客模式':'登录已过期，请重新登录';
      this.conflict=undefined;
      this.bookmarkConflicts=[];
      if(this.port.managed && this.cache){this.cache=null;await this.port.save(null);}
      else if(this.cache){delete this.cache.token;await this.port.save(this.cache);}
      if(hadAccount)this.port.windowIdentityChanged?.();
      if(hadAccount)await this.port.books?.changed();
      return null;
    }
    if(status!==200)throw Error(value?.error || '账号服务暂时无法访问');
    return value;
  }
  run(action:AccountAction,input?:{username:string;password:string}):Promise<AccountStatus> {
    if(action==='status' && this.loaded)return Promise.resolve(this.status());
    const work=this.queue.then(async()=>{
      if(!this.loaded){this.cache=await this.port.load();this.loaded=true;if(this.port.deviceOnly)this.message='数据保存在本机';else if(this.cache)this.message='等待同步';}
      if(action==='status')return this.status();
      if(action==='login'||action==='register'){
        if(this.port.managed || !input)throw Error('请使用远程入口登录');
        if(this.cache?.token)throw Error('请先退出当前账号');
        const result=await this.call(action,{username:input.username,password:input.password});
        const previous=this.cache?.id===result.id?this.cache:null;
        const cache={id:result.id, username:result.username, token:result.token, base:previous?.base ?? null, seeding:previous?.seeding};
        await this.port.save(cache);
        this.cache=cache;this.port.windowIdentityChanged?.();
        this.conflict=undefined;
        this.bookmarkConflicts=[];
        if(!await this.ensureLibrary(action==='register'))await this.port.books?.changed();
      }else if(action==='logout'){
        if(this.port.managed)throw Error('请使用远程入口退出账号');
        if(this.cache?.token){
          await this.port.beforeWindowLogout?.();
          try{await this.call('logout',{},this.cache.token);}
          catch(error){this.port.afterWindowLogout?.();throw error;}
        }
        await this.port.save(null);this.cache=null;this.port.windowIdentityChanged?.();this.conflict=undefined;this.bookmarkConflicts=[];this.message='游客模式';
        await this.port.books?.changed();
        return this.status();
      }else if(!['sync','cloud','local'].includes(action))throw Error('账号操作无效');
      if(this.port.deviceOnly){this.message='数据保存在本机';return this.status();}
      if(!this.port.managed && !this.cache?.token)return this.status();
      await this.exchange(action);
      if(this.cache && (this.port.managed || this.cache.token))await this.exchangeBooks(action);
      const cache=this.cache, port=this.port.books;
      if(port && cache && (this.port.managed || cache.token)){
        const shelf=port.data().bookmarkAccounts[cache.id];
        const finished=await syncHistory(shelf,cache.id,input=>this.call('history',input,cache.token),()=>port.changed());
        if(this.message==='浏览偏好和书签已同步')this.message=finished?'浏览偏好、书签和历史已同步':'本机有待同步的历史';
        if(this.cache && (this.port.managed || this.cache.token))await this.exchangeScripts(cache,shelf);
      }
      return this.status();
    });
    this.queue=work.catch(error=>{this.message=(error as Error).message;});
    return work;
  }
  script(command:ScriptCommand,config?:ScriptConfig,load?:(value:ScriptConfig,window?:WindowTemplate)=>Promise<void>,window?:WindowTemplate){
    const work=this.queue.then(async()=>{
      const port=this.port.books,owner=this.scriptOwner();
      if(!owner || owner!==command.owner || !port)throw Error('账号已变化，请重新打开账号脚本库');
      const shelves=port.data().bookmarkAccounts;
      if(this.port.deviceOnly && !shelves[owner])shelves[owner]={bookmarks:[],base:[],revision:0,history:[]};
      const shelf=shelves[owner];
      if(!shelf)throw Error('账号脚本库正在准备');
      const lib=shelf.scripts ?? this.emptyScripts();
      const checkVersion=this.port.deviceOnly?checkDeviceScriptVersion:checkScriptVersion;
      const rows=(this.port.deviceOnly?shelf.deviceScripts:undefined) ?? visibleScripts(lib);
      let outbox=[...lib.outbox];
      const sequence=lib.sequence+outbox.length+1;
      if(command.action==='save' || command.action==='save-window'){
        if(command.action==='save-window' && !window)throw Error('缺少窗口模板');
        if(!config)throw Error('没有可保存的窗口配置');
        const save=checkVersion({id:crypto.randomUUID(),name:command.name,time:Date.now(),config,...(command.action==='save-window'?{window}:{})});
        checkLibrarySize([save,...rows]);
        outbox.push({save,sequence});
      }else{
        const version=rows.find(row=>'id' in command && row.id===command.id);
        if(!version)throw Error('这个脚本版本已删除，请刷新');
        if((command.action==='load'||command.action==='open-window') && load){
          const checked=checkVersion(version);
          if(command.action==='open-window' && !checked.window)throw Error('该版本只保存了脚本');
          await load(checked.config,command.action==='open-window'?checked.window:undefined);
          return this.status();
        }
        if(command.action!=='remove')throw Error('未知脚本库操作');
        // If an unacknowledged creation was deleted offline, keep its
        // sequence but discard the payload. Either replay order is harmless.
        outbox=outbox.map(op=>'save' in op && op.save.id===version.id?{sequence:op.sequence,remove:version.id}:op);
        outbox.push({sequence,remove:version.id});
      }
      if(this.port.deviceOnly){
        const previous=shelf.deviceScripts;
        shelf.deviceScripts=applyScriptChange(rows,outbox[outbox.length-1]);
        try{await port.changed();}catch(error){shelf.deviceScripts=previous;throw error;}
        return this.status();
      }
      const previous=shelf.scripts;
      shelf.scripts={...lib,outbox};
      try{await port.changed();}catch(error){shelf.scripts=previous;throw error;}
      return this.status();
    });
    this.queue=work.catch(()=>{});
    if(command.action!=='load' && command.action!=='open-window')void work.then(()=>this.tick(),()=>{});
    return work;
  }
  private emptyScripts():ScriptLibrary{
    return {client:crypto.randomUUID(),sequence:0,revision:0,base:[],outbox:[]};
  }
  private async exchangeScripts(cache:Cache,shelf:import('./bookmarks.ts').BookmarkLibrary){
    const port=this.port.books!;
    let lib=shelf.scripts ?? this.emptyScripts();
    const request=(change?:{sequence:number;ops:ScriptChange[]})=>this.call('scripts',{
      owner:cache.id,client:lib.client,revision:lib.revision,...(change?{change}:{})
    },cache.token);
    const install=async(reply:{id:string;revision:number;scripts?:ScriptVersion[]},count:number)=>{
      if(reply.id!==cache.id)throw Error('脚本库账号已变化');
      if(!count && reply.revision===lib.revision)return;
      if(reply.revision!==lib.revision && !Array.isArray(reply.scripts))throw Error('脚本库数据不完整');
      const next={...lib,revision:reply.revision,base:reply.scripts?.map(row=>checkScriptVersion(row)) ?? lib.base,
        sequence:lib.sequence+count,outbox:lib.outbox.slice(count)};
      const previous=shelf.scripts;shelf.scripts=next;
      try{await port.changed();}catch(error){shelf.scripts=previous;throw error;}
      lib=next;
    };
    const latest=await request();
    if(!latest)return;
    await install(latest,0);
    while(lib.outbox.length){
      const ops=lib.outbox.slice(0,500);
      const reply=await request({sequence:ops[ops.length-1].sequence,ops});
      if(!reply)return;
      await install(reply,ops.length);
    }
    if(this.message==='浏览偏好、书签和历史已同步')this.message='账号数据已同步';
  }
  tick() {
    if(this.port.deviceOnly || this.background || (this.loaded && !this.cache?.token && !this.port.managed))return;
    this.background=true;
    void this.run('sync').catch(()=>{}).finally(()=>{this.background=false;});
  }
  private async ensureLibrary(seed:boolean){
    const port=this.port.books,cache=this.cache;
    if(!port || !cache)return;
    const data=port.data();
    if(!data.bookmarkAccounts[cache.id]){
      data.bookmarkAccounts[cache.id]={bookmarks:seed?copyBookmarks(data.bookmarks):[],base:[],revision:0,history:[]};
      await port.changed();
      return true;
    }
  }
  private async exchangeBooks(action:AccountAction){
    const port=this.port.books,cache=this.cache;
    if(!port || !cache)return;
    await this.ensureLibrary(this.port.managed);
    const shelf=port.data().bookmarkAccounts[cache.id];
    const snapshot=sharedBookmarks(shelf.bookmarks);
    const reply=await this.call('bookmarks',{owner:cache.id,revision:shelf.revision},cache.token);
    if(!reply)return;
    if(reply.id!==cache.id)throw Error('书签账号已变化，请重新同步');
    const remote=reply.bookmarks ?? shelf.base;
    const choice=action==='cloud'||action==='local'?action:undefined;
    const {records,conflicts}=mergeBookmarks(shelf.base,snapshot,remote,this.bookmarkConflicts,choice);
    this.bookmarkConflicts=conflicts;
    if(conflicts.length){this.message='书签存在冲突，请选择保留的版本';return;}
    let revision=reply.revision;
    if(!sameBookmarks(records,remote)){
      const payload={owner:cache.id,revision,bookmarks:records};
      if(new TextEncoder().encode(JSON.stringify(payload)).length>5*1024*1024)throw Error('书签超过 5 MB，修改仍保存在本机');
      const saved=await this.call('bookmarks',payload,cache.token);
      if(!saved)return;
      if(saved.id!==cache.id)throw Error('书签账号已变化，请重新同步');
      revision=saved.revision;
    }
    if(revision!==shelf.revision || !sameBookmarks(records,shelf.base)){
      // Changes made while awaiting the server stay pending for the next round.
      const live=sharedBookmarks(shelf.bookmarks);
      const pending=mergeBookmarks(snapshot,live,records);
      const rows=pending.conflicts.length?mergeBookmarks(snapshot,live,records,pending.conflicts,'local').records:pending.records;
      const ids=new Set(rows.map(row=>row.id));
      const privateRows=shelf.bookmarks.filter(row=>!portableBookmark(row)).map(row=>ids.has(row.id)?{...row,id:crypto.randomUUID()}:row);
      if(rows.length+privateRows.length>10000)throw Error('书签数量超过本机容量，修改仍保存在本机');
      shelf.bookmarks=[...privateRows,...copyBookmarks(rows)].sort((a,b)=>b.time-a.time);
      const previousBase=shelf.base, previousRevision=shelf.revision;
      shelf.base=copyBookmarks(records);
      shelf.revision=revision;
      try{await port.changed();}catch(error){
        shelf.base=previousBase;shelf.revision=previousRevision;
        throw error;
      }
    }
    if(!this.conflict && this.message==='浏览偏好已同步')
      this.message=sameBookmarks(sharedBookmarks(shelf.bookmarks),records)?'浏览偏好和书签已同步':'本机有待同步的书签';
  }
  private async exchange(action:AccountAction) {
    const local=this.port.current();
    const cloud:State|null=await this.call('preferences',{},this.cache?.token);
    if(!cloud)return;
    if(this.cache?.id!==cloud.id){
      if(!this.port.managed)throw Error('账号已变化，请重新登录');
      this.cache={id:cloud.id,username:cloud.username,base:null};this.conflict=undefined;
      this.bookmarkConflicts=[];
    }
    const cache=this.cache!, base=cache.base;
    const next={...(cloud.preferences || local)}, conflicts:PreferenceKey[]=[];
    // A new installation adopts existing account preferences. Offline edits
    // are compared with the last successful snapshot for this account.
    if((base || cache.seeding) && cloud.preferences){
      const resolving=this.conflict?.revision===cloud.revision && same(this.conflict.local,local);
      for(const key of keys){
        if((base && local[key]===base[key]) || local[key]===next[key])continue;
        if(!base || next[key]!==base[key]){
          if(!resolving || !['local','cloud'].includes(action)){conflicts.push(key);continue;}
          if(action==='cloud')continue;
        }
        copyKey(next,local,key);
      }
    }
    if(conflicts.length){
      this.conflict={revision:cloud.revision,local,cloud:cloud.preferences!,keys:conflicts};this.message='不同设备修改了同一项偏好，请选择保留的值';
      return;
    }
    if(!cloud.preferences || !same(next,cloud.preferences)){
      if(!base && !cloud.preferences && !cache.seeding){
        await this.port.save({...cache,seeding:true});
        cache.seeding=true;
      }
      const saved=await this.call('preferences',{revision:cloud.revision,preferences:next},cache.token);
      if(!saved)return;
    }
    // Preserve edits made while the request was in flight for the next sync.
    const current=this.port.current(), merged={...current};
    for(const key of keys)if(current[key]===local[key])copyKey(merged,next,key);
    if(!same(merged,current))await this.port.apply(merged);
    if(!base || !same(base,next))await this.port.save({...cache,base:next,seeding:false});
    cache.base=next;cache.seeding=false;this.conflict=undefined;this.message=same(merged,next)?'浏览偏好已同步':'本机有待同步的修改';
  }
}
