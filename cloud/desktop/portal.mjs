import {activationAdmin} from './activation.mjs';
import {adminRoutes} from './admin-routes.mjs';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {WebSocketServer,WebSocket} from 'ws';
import {body,json,equal} from './http-utils.mjs';
import {IdentityStore,IdentityError,AttemptLimiter} from './identity.mjs';
import {IngressPolicy} from './ingress.mjs';
import {accountRoutes,accountCollections} from './account-sync.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),origin=new URL(process.env.PIPIMAO_ORIGIN||'http://127.0.0.1:18080');
const workers=process.env.PIPIMAO_WORKER_POOL?JSON.parse(process.env.PIPIMAO_WORKER_POOL):{a:{host:'desktop-a',token:process.env.PIPIMAO_TOKEN_A},b:{host:'desktop-b',token:process.env.PIPIMAO_TOKEN_B}};
if(!Object.keys(workers).length||Object.keys(workers).length>128||Object.entries(workers).some(([id,w])=>!/^[a-z][a-z0-9-]{0,31}$/.test(id)||!/^desktop-[a-z0-9-]+$/.test(w.host)))throw Error('Invalid private worker pool');
if(Object.values(workers).some(w=>!w.token||w.token.length<32))throw Error('Missing private worker credentials');
const ingress=new IngressPolicy(origin,process.env.PIPIMAO_PROXY_KEY);
const socketOrigin=(origin.protocol==='https:'?'wss:':'ws:')+'//'+origin.host;
const testInfo=process.env.PIPIMAO_TEST_MODE==='1'?{generation:randomUUID(),poolSize:Object.keys(workers).length}:{};
const identities=await new IdentityStore('/home/pwuser/data',Object.keys(workers)).open(),limiter=new AttemptLimiter();
const collections=accountCollections(identities);
const handleAccount=accountRoutes({store:identities,workers,ingress,limiter,collections});
const token=request=>/(?:^|;\s*)pipimao_desktop=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie||'')?.[1];
const session=request=>identities.remoteSlot(token(request));
const admin=activationAdmin(identities);
const stops=new Map();
async function suspendRevoked(){
  closeRevoked();
  const jobs=[];
  for(const [id,code] of Object.entries(identities.state.access.codes)){
    if(!code.stopPending)continue;
    if(!stops.has(id)){
      const slot=identities.state.accounts[code.owner].slot;
      const job=call(slot,'/internal/stop-scripts',{}).then(async result=>{
        if(result.ok)await identities.transaction(s=>{s.access.codes[id].stopPending=false;});
      }).catch(()=>{}).finally(()=>stops.delete(id));
      stops.set(id,job);
    }
    jobs.push(stops.get(id));
  }
  for(const slot of identities.state.access.legacyStops||[]){
    const key='legacy:'+slot;
    if(!stops.has(key))stops.set(key,call(slot,'/internal/stop-scripts',{}).then(async r=>{
      if(r.ok)await identities.transaction(s=>{s.access.legacyStops=s.access.legacyStops.filter(id=>id!==slot);});
    }).catch(()=>{}).finally(()=>stops.delete(key)));
    jobs.push(stops.get(key));
  }
  await Promise.all(jobs);
}
const handleAdmin=adminRoutes({admin,origin,ingress,limiter,secret:process.env.PIPIMAO_ACTIVATION_ADMIN,changed:suspendRevoked});
function cookie(response,value,age=7*86400){response.setHeader('Set-Cookie',`pipimao_desktop=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${origin.protocol==='https:'?'; Secure':''}`);}
function closeRevoked(){for(const ws of wss.clients)if(!identities.remoteSlot(ws.identityToken)){ws.terminate();}}
const allowed=request=>ingress.allowed(request);
async function call(slot,route,data){const worker=workers[slot];return fetch(`http://${worker.host}:3000${route}`,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+worker.token,...(data?{'Content-Type':'application/json'}:{})},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(15000)});}
const server=http.createServer((request,response)=>{void handle(request,response).catch(error=>json(response,error instanceof IdentityError?error.status:error instanceof SyntaxError?400:502,{error:error instanceof IdentityError?error.message:'请求未完成，请稍后重试'}));});
server.requestTimeout=30000;server.headersTimeout=10000;
async function handle(request,response){
  response.setHeader('Cache-Control','no-store');response.setHeader('X-Content-Type-Options','nosniff');response.setHeader('Referrer-Policy','no-referrer');
  response.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' ${socketOrigin}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`);
  if(request.url==='/healthz'){
    const healthy=await Promise.all(Object.keys(workers).map(async slot=>{try{return(await call(slot,'/healthz')).ok;}catch{return false;}}));json(response,healthy.every(Boolean)?200:503,{ready:healthy.every(Boolean),...testInfo});return;
  }
  if(await handleAccount(request,response))return;
  if(!allowed(request)){json(response,403,{error:'来源不匹配'});return;}
  if(request.method==='POST'&&!request.url.startsWith('/__test/')&&(request.headers.origin!==origin.origin||!/^application\/json(?:;|$)/i.test(request.headers['content-type']||''))){json(response,403,{error:'请从应用页面发起操作'});return;}
  if(await handleAdmin(request,response))return;
  if(request.method==='GET' && ['/favicon.ico','/pipimao.png'].includes(request.url)){
    response.setHeader('Content-Type','image/png');
    response.end(await fs.readFile(path.join(here,'../../src/renderer/public/pipimao.png')));return;
  }
  if(request.method==='GET' && request.url==='/promotion-layout.mjs'){
    response.setHeader('Content-Type','text/javascript; charset=utf-8');
    response.end(await fs.readFile(path.join(here,'../../src/shared/promotions.mjs')));return;
  }
  if(request.method==='GET' && ['/admin','/admin/','/admin.js','/admin.css'].includes(request.url)){
    const file=request.url==='/admin'||request.url==='/admin/'?'admin.html':request.url.slice(1);
    response.setHeader('Content-Type',file.endsWith('html')?'text/html; charset=utf-8':file.endsWith('css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');
    response.end(await fs.readFile(path.join(here,file)));return;
  }
  if(request.method==='GET'&&['/','/viewer.js','/viewer.css'].includes(request.url)){
    const name=request.url==='/'?'index.html':request.url.slice(1);response.setHeader('Content-Type',name.endsWith('html')?'text/html; charset=utf-8':name.endsWith('css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8');
    response.end(await fs.readFile(path.join(here,'public',name)));return;
  }
  if(request.method==='GET'&&request.url==='/api/auth/me'){json(response,200,{identity:identities.view(token(request))});return;}
  if(request.method==='POST'&&['/api/auth/guest','/api/auth/register','/api/auth/login','/api/auth/logout','/api/auth/activate','/api/session'].includes(request.url)){
    const old=token(request),input=await body(request,4096),ip=ingress.clientIp(request);
    if(request.url==='/api/auth/logout'){await identities.logout(old);cookie(response,'',0);closeRevoked();json(response,200,{identity:null});return;}
    let next=old;
    if(request.url==='/api/auth/guest'){limiter.take('guest:'+ip,20);next=await identities.guest(old);}
    else if(request.url==='/api/auth/register'){limiter.take('register:'+ip,8,3600000);next=await identities.register(old,input.username,input.password);}
    else if(request.url==='/api/auth/login'){
      limiter.take('login:'+ip,30);limiter.take('account:'+String(input.username).normalize('NFKC').trim().toLowerCase(),12);
      next=await identities.login(old,input.username,input.password);
    }else if(request.url==='/api/auth/activate'){
      limiter.take('activate:'+ip,30);await admin.redeem(old,input.code);
    }else next=await identities.ensure(old);
    if(next!==old)cookie(response,next,identities.lookup(next).kind==='guest'?30*86400:7*86400);
    closeRevoked();json(response,200,{identity:identities.view(next)});return;
  }
  if(process.env.PIPIMAO_TEST_MODE==='1'&&request.method==='POST'&&/^\/__test\/[a-z][a-z0-9-]{0,31}$/.test(request.url)&&process.env.PIPIMAO_ADMIN?.length>=32&&equal(request.headers.authorization,'Bearer '+process.env.PIPIMAO_ADMIN)){
    const id=request.url.slice('/__test/'.length);if(!workers[id]){json(response,404,{error:'Unknown test worker'});return;}
    const result=await call(id,'/internal/test',await body(request));json(response,result.status,await result.json());return;
  }
  if(!request.url.startsWith('/api/')){json(response,404,{error:'Not found'});return;}
  const slot=session(request);
  if(!slot){json(response,identities.lookup(token(request))?403:401,{error:identities.lookup(token(request))?'远程服务尚未激活或已停用':'请选择游客模式或登录'});return;}
  if(request.method==='GET'&&request.url==='/api/meta'){const result=await call(slot,'/internal/meta');json(response,result.status,await result.json());return;}
  if(request.method==='POST'&&request.url==='/api/scripts'){
    const result=await call(slot,'/internal/scripts',await body(request,6*1024*1024));json(response,result.status,await result.json());return;
  }
  if(request.method==='POST' && request.url==='/api/template'){
    const result=await call(slot,'/internal/template',await body(request,710000));json(response,result.status,await result.json());return;
  }
  if(request.method==='POST'&&['/api/text','/api/focus'].includes(request.url)){
    const result=await call(slot,'/internal/'+request.url.slice(5),await body(request,24000));json(response,result.status,await result.json());return;
  }
  json(response,404,{error:'Not found'});
}
const wss=new WebSocketServer({noServer:true,maxPayload:1024*1024,perMessageDeflate:false});
server.on('upgrade',(request,socket,head)=>{
  const slot=session(request);
  if(request.url!=='/rfb'||!allowed(request)||request.headers.origin!==origin.origin||!slot){socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return;}
  wss.handleUpgrade(request,socket,head,ws=>{
    ws.identityToken=token(request);
    const worker=workers[slot],upstream=new WebSocket(`ws://${worker.host}:3000/rfb`,{headers:{Authorization:'Bearer '+worker.token},perMessageDeflate:false});
    const pending=[];let bytes=0;
    ws.on('message',(chunk,binary)=>{
      if(!identities.remoteSlot(ws.identityToken)){ws.terminate();return;}
      if(!binary){ws.close(1003);return;}
      if(upstream.readyState===WebSocket.CONNECTING){bytes+=chunk.length;if(bytes>1024*1024){ws.close(1013);return;}pending.push(chunk);}
      else if(upstream.readyState===WebSocket.OPEN){if(upstream.bufferedAmount>1024*1024){ws.close(1013);return;}upstream.send(chunk,{binary:true});}
    });
    upstream.on('open',()=>{for(const chunk of pending)upstream.send(chunk,{binary:true});pending.length=0;});
    upstream.on('message',(chunk,binary)=>{if(ws.readyState!==WebSocket.OPEN)return;if(ws.bufferedAmount>2*1024*1024){ws.close(1013);return;}ws.send(chunk,{binary});});
    ws.on('close',()=>upstream.close());upstream.on('close',(code)=>ws.close([1000,4001].includes(code)?code:1011));
    ws.on('error',()=>upstream.close());upstream.on('error',()=>ws.close(1011));
  });
});
const expirationTimer=setInterval(()=>void suspendRevoked(),30000);expirationTimer.unref();
server.listen(3000,'0.0.0.0',()=>{console.log('One-URL application viewer ready');void suspendRevoked();});
process.on('SIGTERM',()=>{wss.close();server.close();process.exit(0);});
