import {activationStatus,validateAccess} from './activation.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,randomUUID,createHash,scrypt as derive,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
const scrypt=promisify(derive),day=86400000;
const digest=token=>createHash('sha256').update(token).digest('hex');
const validToken=token=>typeof token==='string'&&/^[a-f0-9]{64}$/.test(token);
export class IdentityError extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(status,message)=>{throw new IdentityError(status,message);};
function username(value){
  if(typeof value!=='string')fail(400,'请输入用户名');
  const name=value.normalize('NFKC').trim();
  if(!/^[\p{L}\p{N}_.-]{3,32}$/u.test(name))fail(400,'用户名需为 3–32 位文字、数字、点、下划线或短横线');
  return{name,key:name.toLowerCase()};
}
function password(value){if(typeof value!=='string'||[...value].length<15||value.length>128||Buffer.byteLength(value)>512)fail(400,'密码需为 15–128 位，可使用中文或空格');return value;}
async function passwordHash(value,salt){return(await scrypt(value,Buffer.from(salt,'hex'),64,{N:32768,r:8,p:3,maxmem:64*1024*1024})).toString('hex');}
export class IdentityStore{
  constructor(directory,slots,{now=()=>Date.now()}={}){this.file=path.join(directory,'identities.json');this.directory=directory;this.slots=slots;this.now=now;this.queue=Promise.resolve();this.hashing=0;}
  async open(){
    await fs.mkdir(this.directory,{recursive:true});
    try{this.state=JSON.parse(await fs.readFile(this.file,'utf8'));}
    catch(error){if(error.code!=='ENOENT')throw error;this.state={version:1,accounts:{},guests:{},sessions:{},access:{limit:this.slots.length,codes:{},legacyStops:[]}};
      const legacy=path.join(this.directory,'desktop-sessions.json');
      try{const map=JSON.parse(await fs.readFile(legacy,'utf8'));for(const[token,slot]of Object.entries(map)){
        if(!validToken(token)||!this.slots.includes(slot))throw Error('Invalid legacy identity binding');
        const id=randomUUID();this.state.guests[id]={slot};this.state.sessions[digest(token)]={kind:'guest',id,expires:this.now()+30*day};
      }}catch(e){if(e.code!=='ENOENT')throw e;}
      this.state.access.legacyStops=Object.values(this.state.guests).map(g=>g.slot);
      this.validate(this.state);await this.write(this.state);await fs.unlink(legacy).catch(e=>{if(e.code!=='ENOENT')throw e;});
    }
    if(!Object.hasOwn(this.state,'access')){
      this.state.access={limit:this.slots.length,codes:{},legacyStops:[...Object.values(this.state.accounts),...Object.values(this.state.guests)].map(a=>a.slot).filter(Boolean)};
      this.validate(this.state);await this.write(this.state);
    }
    this.validate(this.state);return this;
  }
  validate(s){
    if(s.version!==1||!s.accounts||!s.guests||!s.sessions)throw Error('Invalid identity database');
    validateAccess(s);
    const owners=new Set(),names=new Set();
    for(const account of Object.values(s.accounts)){
      if(username(account.username).key!==account.key||names.has(account.key)||!/^[a-f0-9]{32}$/.test(account.salt)||!/^[a-f0-9]{128}$/.test(account.hash))throw Error('Invalid account');names.add(account.key);
    }
    for(const owner of [...Object.values(s.accounts),...Object.values(s.guests)])if(owner.slot!==null){if(!this.slots.includes(owner.slot)||owners.has(owner.slot))throw Error('Conflicting container ownership');owners.add(owner.slot);}
    for(const[key,session]of Object.entries(s.sessions))if(!/^[a-f0-9]{64}$/.test(key)||!Number.isFinite(session.expires)||!(session.kind==='user'?s.accounts[session.id]:session.kind==='guest'?s.guests[session.id]:null))throw Error('Invalid identity session');
  }
  async write(state){
    const next=this.file+'.next',handle=await fs.open(next,'w',0o600);
    try{await handle.writeFile(JSON.stringify(state));await handle.sync();}finally{await handle.close();}
    await fs.rename(next,this.file);
  }
  transaction(fn){
    const result=this.queue.then(async()=>{const draft=structuredClone(this.state);for(const[key,s]of Object.entries(draft.sessions))if(s.expires<=this.now())delete draft.sessions[key];const value=fn(draft);this.validate(draft);await this.write(draft);this.state=draft;return value;});
    this.queue=result.catch(()=>{});return result;
  }
  lookup(token,state=this.state,purpose='desktop'){
    if(!validToken(token))return null;const session=state.sessions[digest(token)];if(!session||session.expires<=this.now()||(session.purpose||'desktop')!==purpose)return null;
    const owner=session.kind==='user'?state.accounts[session.id]:state.guests[session.id];return owner?{...session,...owner,sessionKey:digest(token)}:null;
  }
  remoteSlot(token){const owner=this.lookup(token);return owner && activationStatus(this.state,owner)==='active'?owner.slot:null;}
  view(token){const owner=this.lookup(token);return owner?{activation:activationStatus(this.state,owner),authenticated:owner.kind==='user',kind:owner.kind,username:owner.username||null,ready:!!this.remoteSlot(token)}:null;}
  free(state){const taken=new Set([...Object.values(state.accounts),...Object.values(state.guests)].map(x=>x.slot));return this.slots.find(slot=>!taken.has(slot))||null;}
  issue(state,kind,id,purpose='desktop'){const token=randomBytes(32).toString('hex');state.sessions[digest(token)]={kind,id,purpose,expires:this.now()+(kind==='user'?7:30)*day};return token;}
  revoke(state,token){if(validToken(token))delete state.sessions[digest(token)];}
  async hash(value,salt){if(this.hashing>=2)fail(429,'登录请求较多，请稍后重试');this.hashing++;try{return await passwordHash(value,salt);}finally{this.hashing--;}}
  async guest(token){return this.transaction(s=>{const old=this.lookup(token,s);if(old)return token;const valid=new Set(Object.values(s.sessions).filter(row=>row.kind==='guest').map(row=>row.id));
    for(const [id,g] of Object.entries(s.guests))if(!g.slot && !valid.has(id))delete s.guests[id];
    if(Object.keys(s.guests).length>=10000)fail(429,'游客入口繁忙，请登录账号');
    const id=randomUUID();s.guests[id]={slot:null};return this.issue(s,'guest',id);});}
  async register(token,rawName,rawPassword,purpose='desktop'){
    const name=username(rawName),salt=randomBytes(16).toString('hex'),hash=await this.hash(password(rawPassword),salt);
    return this.transaction(s=>{
      if(this.lookup(token,s)?.kind==='user')fail(409,'请先退出当前账号');
      if(Object.values(s.accounts).some(a=>a.key===name.key))fail(409,'此用户名已被使用');
      if(Object.keys(s.accounts).length>=10000)fail(503,'注册暂时不可用');
      const guest=this.lookup(token,s),slot=purpose==='device'?null:guest?.slot||null,id=randomUUID();
      if(guest){for(const[key,session]of Object.entries(s.sessions))if(session.kind==='guest'&&session.id===guest.id)delete s.sessions[key];delete s.guests[guest.id];}
      s.accounts[id]={username:name.name,key:name.key,salt,hash,slot,created:this.now()};this.revoke(s,token);return this.issue(s,'user',id,purpose);
    });
  }
  async login(token,rawName,rawPassword,purpose='desktop'){
    const name=username(rawName);if(typeof rawPassword!=='string'||rawPassword.length>128)fail(401,'用户名或密码错误');
    const account=Object.entries(this.state.accounts).find(([,a])=>a.key===name.key);
    const computed=await this.hash(rawPassword,account?.[1].salt||'00'.repeat(16));
    if(!account||!timingSafeEqual(Buffer.from(computed,'hex'),Buffer.from(account[1].hash,'hex')))fail(401,'用户名或密码错误');
    return this.transaction(s=>{this.revoke(s,token);return this.issue(s,'user',account[0],purpose);});
  }
  async ensure(token){return this.transaction(s=>{const owner=this.lookup(token,s);if(!owner)fail(401,'请选择游客模式或登录');if(activationStatus(s,owner)!=='active')fail(403,'请先使用已登录账号激活远程服务');return token;});}
  async logout(token){return this.transaction(s=>this.revoke(s,token));}
}
// No forwarded address is trusted: the portal is currently bound to loopback only.
export class AttemptLimiter{
  constructor(now=()=>Date.now()){this.now=now;this.entries=new Map();}
  take(key,max=12,window=15*60*1000){const now=this.now();for(const[k,e]of this.entries)if(e.until<=now)this.entries.delete(k);let e=this.entries.get(key);if(!e){if(this.entries.size>=10000)fail(429,'请求较多，请稍后重试');e={count:0,until:now+window};this.entries.set(key,e);}if(++e.count>max)fail(429,'尝试次数过多，请稍后再试');}
}
