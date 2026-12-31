import {maximumSeats} from '../../shared/window-defaults.mjs';

type Grant = {id:string;seat:number;validForMs:number};
export type SeatReply = {count:number;granted:Grant[]};
export type SeatRequest = {instance:string;sequence:number;platform:string;items:{id:string;seat?:number;status?:string}[];append?:boolean};
type Port = {
  owner():string|null;
  request(payload:SeatRequest):Promise<SeatReply>;
  ids():string[];
  status?(id:string):string;
  stop(id:string,message:string):void;
  binding?(id:string):{owner:string;seat:number}|undefined;
  bind?(id:string,value:{owner:string;seat:number}):void;
  clock?():number;
};
const denied='此窗口的名额已到期或已被其他设备占用';
export class WindowSeats {
  private instance=crypto.randomUUID();
  private sequence=0;
  private epoch:string|null|undefined;
  private grants=new Map<string,{seat:number;end:number;wallEnd:number}>();
  private affinity=new Map<string,number>();
  private queue:Promise<unknown>=Promise.resolve();
  private pending=0;
  private leaving=false;
  private deadline?:ReturnType<typeof setTimeout>;
  private count:number;
  private reason='请联网领取窗口名额';
  private platform:string;
  private guestCount:number;
  private port:Port;
  private lastStatus='';
  private statusTimer?:ReturnType<typeof setTimeout>;
  constructor(platform:string,guestCount:number,port:Port){
    this.platform=platform;this.guestCount=guestCount;this.port=port;this.count=guestCount;
  }
  private now(){return this.port.clock?.() ?? performance.now();}
  private observe(){
    const owner=this.port.owner();
    if(this.epoch!==owner){
      if(this.epoch!==undefined)for(const id of this.port.ids())this.port.stop(id,'账号已切换，请重新运行脚本');
      this.leaving=false;this.epoch=owner;this.grants.clear();this.affinity.clear();this.instance=crypto.randomUUID();this.count=this.guestCount;
    }
    return owner;
  }
  get limit(){this.observe();return this.count;}
  allowed(id:string){
    if(this.observe()===null)return this.port.ids().indexOf(id)>=0 && this.port.ids().indexOf(id)<this.guestCount;
    if(this.leaving)return false;
    const grant=this.grants.get(id);
    return !!grant && grant.end>this.now() && grant.wallEnd>Date.now();
  }
  private sweep(){
    for(const id of this.grants.keys())if(!this.allowed(id)){this.grants.delete(id);this.port.stop(id,'窗口联网授权已到期，脚本已停止');}
    this.arm();
  }
  private arm(){
    clearTimeout(this.deadline);
    if(this.grants.size){
      const wait=Math.min(...Array.from(this.grants.values(),g=>Math.min(g.end-this.now(),g.wallEnd-Date.now())));
      this.deadline=setTimeout(()=>this.sweep(),Math.max(1,Math.ceil(wait)));
    }
  }
  private payload(ids:string[]):SeatRequest {
    return {instance:this.instance,sequence:++this.sequence,platform:this.platform,items:ids.map(id=>{
      const saved=this.port.binding?.(id);
      return {id,status:this.port.status?.(id)||'idle',seat:this.affinity.get(id) ?? (saved && saved.owner===this.epoch ? saved.seat : undefined)};
    })};
  }
  private install(reply:SeatReply,start:number,wall:number,append=false){
    if(!Number.isInteger(reply.count)||reply.count<0||reply.count>maximumSeats||!Array.isArray(reply.granted))throw Error('窗口授权响应无效');
    this.count=reply.count;
    const retained=new Set<string>();
    for(const g of reply.granted){
      if(!Number.isInteger(g.seat)||g.seat<1||g.seat>reply.count || !(g.validForMs>0 && g.validForMs<=45000))continue;
      this.affinity.set(g.id,g.seat);
      this.grants.set(g.id,{seat:g.seat,end:start+g.validForMs,wallEnd:wall+g.validForMs});retained.add(g.id);
    }
    if(!append)for(const id of this.grants.keys())if(!retained.has(id)){
      this.grants.delete(id);this.port.stop(id,denied);
    }
    for(const id of retained)this.recordBinding(id);
    this.reason=denied;
    this.sweep();
  }
  recordBinding(id:string){
    const seat=this.affinity.get(id),saved=this.port.binding?.(id);
    if(seat && this.epoch && (saved?.owner!==this.epoch || saved.seat!==seat))
      this.port.bind?.(id,{owner:this.epoch,seat});
  }
  private serialize<T>(action:()=>Promise<T>){
    this.pending++;
    const result=this.queue.then(action).finally(()=>{this.pending--;});
    this.queue=result.catch(()=>{});return result;
  }
  private async exchange(ids:string[]){
    const owner=this.observe();if(owner===null)return;
    if(this.leaving && ids.length)throw Error("正在退出账号");
    this.sweep();
    const instance=this.instance, start=this.now(),wall=Date.now();
    try{
      const reply=await this.port.request(this.payload(ids));
      if(this.observe()!==owner || this.instance!==instance)throw Error('窗口账号已变化');
      this.sweep();
      this.install(reply,start,wall);
    }catch(error){this.reason=(error as Error).message || '请联网领取窗口名额';this.sweep();throw error;}
  }
  refresh(){
    return this.serialize(async()=>{
      const ids=this.port.ids();for(const id of this.affinity.keys())if(!ids.includes(id))this.affinity.delete(id);
      await this.exchange(ids);
    });
  }
  async require(id:string){
    if(!this.port.ids().includes(id))throw Error('窗口已关闭');
    if(!this.allowed(id))await this.refresh();
    if(!this.allowed(id))throw Error(this.reason);
  }
  async requireStart(id:string){
    if(!this.port.ids().includes(id))throw Error('窗口已关闭');
    if(this.observe()!==null)await this.refresh();
    await this.require(id);
  }
  statusChanged(){
    const status=JSON.stringify(this.port.ids().map(id=>[id,this.port.status?.(id)||'idle']));
    if(status===this.lastStatus)return;
    this.lastStatus=status;
    if(this.statusTimer)return;
    this.statusTimer=setTimeout(()=>{this.statusTimer=undefined;this.heartbeat();},200);
  }
  open<T>(id:string,create:()=>T,replace?:string){
    return this.serialize(async()=>{
      const ids=this.port.ids().filter(v=>v!==replace);
      if(ids.length>=maximumSeats)throw Error('窗口数量已达上限');
      if(this.observe()!==null){
        await this.exchange([...ids,id]);
        if(!this.allowed(id))throw Error(ids.length>=this.count?'当前最多可同时打开 '+this.count+' 个窗口':this.reason);
      }else if(ids.length>=this.guestCount)throw Error('当前最多可同时打开 '+this.guestCount+' 个窗口');
      const result=create();this.recordBinding(id);return result;
    });
  }
  // Electron must return the new WebContents synchronously to retain opener and POST data.
  popup(id:string,request:(payload:SeatRequest)=>SeatReply){
    if(this.observe()===null)return;
    if(this.pending)throw Error('窗口配额正在更新，请重试');
    const start=this.now(),wall=Date.now();
    this.install(request({...this.payload([id]),append:true}),start,wall,true);
    if(!this.allowed(id))throw Error(this.reason);
  }
  async beforeLogout(){
    this.leaving=true;
    for(const id of this.grants.keys())this.port.stop(id,'正在退出账号，脚本已停止');
    this.grants.clear();this.arm();
    await this.serialize(()=>this.exchange([])).catch(()=>{});
  }
  afterLogout(){this.leaving=false;this.heartbeat();}
  heartbeat(){this.observe();this.sweep();if(!this.pending && this.epoch!==null)void this.refresh().catch(()=>{});}
}

/** Local windows only need to exist on this device. No transport or lease state. */
export class DeviceWindows {
  readonly limit=Infinity;
  private exists:(id:string)=>boolean;
  constructor(exists:(id:string)=>boolean){this.exists=exists;}
  allowed(id:string){return this.exists(id);}
  async require(id:string){if(!this.exists(id))throw Error('窗口已关闭');}
  requireStart(id:string){return this.require(id);}
  async open<T>(_id:string,create:()=>T,_replace?:string){return create();}
  async refresh(){}
  async beforeLogout(){}
  afterLogout(){}
  heartbeat(){}
  statusChanged(){}
}
