import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {iconPixels} from './capacity-icon.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const args=Object.fromEntries(process.argv.slice(2).map(s=>{const i=s.indexOf('=');return i<0?[s.replace(/^--/,''),true]:[s.slice(2,i),s.slice(i+1)];}));
const users=String(args.users||'1,2,4,6,8,10,12,16').split(',').map(Number),tabs=String(args.tabs||'1').split(',').map(Number);
const seconds=Number(args.seconds||60),warmup=Number(args.warmup||15),port=Number(args.port||18280),optimized=args.mode!=='baseline';
if(users.some(n=>!Number.isInteger(n)||n<1||n>64)||tabs.some(n=>!Number.isInteger(n)||n<1||n>20)||seconds<10||seconds>7200||warmup<0||!['dom','canvas','webgl','static','color','template','mixed'].includes(String(args.kind||'dom'))||(args.cpu&&(!Number.isFinite(Number(args.cpu))||Number(args.cpu)<=0||Number(args.cpu)>8))||(args.rasterThreads&&!/^[1-9]\d?$/.test(String(args.rasterThreads))))throw Error('Invalid capacity parameters');
const baselineSeconds=Number(args.baselineSeconds??seconds);
if(!Number.isFinite(baselineSeconds)||baselineSeconds<10||baselineSeconds>7200)throw Error('Invalid baseline measurement duration');
if(args.slots !== undefined && !['0','1','2'].includes(String(args.slots)))throw Error('Invalid vision capture slots');
const kind=String(args.kind||'dom'),base=`http://127.0.0.1:${port}`,image=String(args.image||(optimized?'pipimao-desktop:0.1.0':'pipimao-desktop:before-resource-optimization'));
const viewerSetting=args.viewers==='all'?'all':Number(args.viewers||0);
if(viewerSetting!=='all'&&(!Number.isInteger(viewerSetting)||viewerSetting<0||viewerSetting>64))throw Error('Invalid viewer count');
if(args.memoryMiB&&(!Number.isInteger(Number(args.memoryMiB))||Number(args.memoryMiB)<256||Number(args.memoryMiB)>8192))throw Error('Invalid memory limit');
const batch=new Date().toISOString().replace(/[:.]/g,'-'),out=path.resolve(args.output||path.join(root,'test-results/cloud-capacity-linux',batch));await fs.mkdir(out,{recursive:true});
const baseline={},stages=[],project=`pipimao-capacity-${process.pid}`,admin=randomBytes(32).toString('hex');let poolFile,workerIds=[],viewerProcess,aborted=false;
function docker(...command){const r=spawnSync('docker',command,{encoding:'utf8',timeout:180000,maxBuffer:8*1024*1024});if(r.status!==0)throw Error(r.stderr||r.error||'Docker failed');return r.stdout;}
function compose(...command){return docker('compose','-p',project,'-f',poolFile,...command);}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=180000){const end=Date.now()+timeout;let last;while(Date.now()<end){try{const value=await fn();if(value)return value;}catch(e){last=e;}await sleep(250);}throw Error(label+': '+(last?.message||'timeout'));}
async function api(slot,action,data={}){const r=await fetch(`${base}/__test/${slot}`,{method:'POST',headers:{Authorization:'Bearer '+admin,'Content-Type':'application/json'},body:JSON.stringify({action,...data}),signal:AbortSignal.timeout(30000)});const v=await r.json();if(!r.ok)throw Error(v.error||'Worker failed');return v;}
async function makePool(n,count){
  const envFile=path.join(root,'.tools/pipimao-cloud.env');
  const template=JSON.parse(docker('compose','--env-file',envFile,'-f',path.join(root,'cloud/desktop/compose.yaml'),'config','--format','json'));
  const c={services:{},networks:{ingress:{ipam:{config:[{subnet:'10.207.250.0/24'}]}}},volumes:{portal:{}}},workers={};workerIds=Array.from({length:n},(_,i)=>'u'+(i+1));
  for(const [index,id] of workerIds.entries()){
    const desktop=structuredClone(template.services['desktop-a']),edge=structuredClone(template.services['edge-a']),token=randomBytes(32).toString('hex');
    if(args.memoryMiB)desktop.mem_limit=desktop.memswap_limit=Number(args.memoryMiB)*1048576;
    desktop.security_opt=desktop.security_opt.map(value=>value.startsWith('seccomp')?'seccomp:'+path.join(root,'cloud/deploy/seccomp_profile.json'):value);
    delete desktop.build;desktop.image=image;if(args.cpu)desktop.cpus=Number(args.cpu);desktop.environment={...desktop.environment,PIPIMAO_TOKEN:token,PIPIMAO_TEST_MODE:'1',PIPIMAO_VISION_CAPTURE_SLOTS:String(args.slots??1),PIPIMAO_RESOURCE_OPTIMIZE:optimized?'1':'0',PIPIMAO_CLOUD_PROXY:`http://edge-${id}:3128`,...(args.glBackend?{PIPIMAO_GL_BACKEND:String(args.glBackend)}:{}),...(args.gpuDebug?{DEBUG:'pw:browser',ELECTRON_ENABLE_LOGGING:'1'}:{}),...(args.rasterThreads?{LP_NUM_THREADS:String(args.rasterThreads)}:{})};
    desktop.volumes=[{type:'volume',source:'data-'+id,target:'/home/pwuser/data'},...['worker.mjs','viewer-resources.mjs','capacity-fixture.html'].map(file=>({type:'bind',source:path.join(root,'cloud/desktop',file),target:'/app/cloud/desktop/'+file,read_only:true}))];desktop.networks={[`tenant-${id}`]:null};
    edge.image=image;edge.environment={...edge.environment,PIPIMAO_TEST_MODE:'1'};edge.networks={[`tenant-${id}`]:null,[`outside-${id}`]:null};edge.volumes=[{type:'bind',source:path.join(root,'cloud/egress/proxy.mjs'),target:'/app/cloud/egress/proxy.mjs',read_only:true},{type:'bind',source:path.join(root,'cloud/desktop/capacity-fixture.html'),target:'/app/cloud/desktop/capacity-fixture.html',read_only:true}];
    c.services['desktop-'+id]=desktop;c.services['edge-'+id]=edge;c.networks['tenant-'+id]={internal:true,ipam:{config:[{subnet:`10.207.${index*2}.0/24`}]}};c.networks['outside-'+id]={ipam:{config:[{subnet:`10.207.${index*2+1}.0/24`}]}};c.volumes['data-'+id]={};workers[id]={host:'desktop-'+id,token};
  }
  const portal=structuredClone(template.services.portal);portal.image=optimized?image:'pipimao-desktop:0.1.0';
  portal.environment={...portal.environment,PIPIMAO_ORIGIN:base,PIPIMAO_ADMIN:admin,PIPIMAO_TEST_MODE:'1',PIPIMAO_WORKER_POOL:JSON.stringify(workers)};
  portal.ports=[{target:3000,published:String(port),host_ip:'127.0.0.1',protocol:'tcp'}];portal.volumes=[{type:'volume',source:'portal',target:'/home/pwuser/data'},{type:'bind',source:path.join(root,'cloud/desktop/portal.mjs'),target:'/app/cloud/desktop/portal.mjs',read_only:true},{type:'bind',source:path.join(root,'cloud/desktop/ingress.mjs'),target:'/app/cloud/desktop/ingress.mjs',read_only:true}];portal.networks={ingress:null,...Object.fromEntries(workerIds.map(id=>['tenant-'+id,null]))};c.services.portal=portal;
  poolFile=path.join(out,'compose-'+n+'.json');await fs.writeFile(poolFile,JSON.stringify(c),{mode:0o600});
  for(const id of workerIds){await availableGuard();compose('up','-d','--pull','never','--no-deps','edge-'+id,'desktop-'+id);}
  // Seed the disposable portal volume before the portal writer starts.
  const tokens=JSON.parse(compose('run','--rm','-T','--no-deps','--entrypoint','node','portal','cloud/desktop/capacity-identities.mjs',String(count)));
  compose('up','-d','--pull','never','--no-deps','portal');
  await until(()=>fetch(base+'/healthz',{signal:AbortSignal.timeout(8000)}).then(r=>r.ok),'app containers ready');
  if(args['external-viewers'] && viewerSetting!==0){
    const {generation}=await fetch(base+'/healthz').then(r=>r.json());
    const file=path.join(out,'viewer-sessions-'+project+'.json');
    await fs.writeFile(file+'.next',JSON.stringify({generation,tokens}),{mode:0o600});await fs.rename(file+'.next',file);
    console.log('Private viewer session file '+file);
  }
  if(!args['external-viewers'] && viewerSetting!==0){
    const amount=viewerSetting==='all'?n:Math.min(n,viewerSetting);
    viewerProcess=spawn('docker',['run','--rm','-i','--name',project+'-viewer','--network','host',
      '--security-opt','no-new-privileges','--security-opt','seccomp='+path.join(root,'cloud/deploy/seccomp_profile.json'),
      '--cap-drop','ALL','--shm-size','256m','-e','PIPIMAO_TEST_MODE=1','--init','--entrypoint','node',image,
      'cloud/desktop/capacity-display.mjs'],
      {stdio:['pipe','ignore','ignore']});
    viewerProcess.stdin.on('error',()=>{});
    viewerProcess.stdin.end(JSON.stringify({base,tokens:tokens.slice(0,amount)}));
  }
}
async function cgPaths(){
  const ids=compose('ps','-q').trim().split(/\s+/),info=JSON.parse(docker('inspect',...ids));
  return Promise.all(info.map(async c=>{const group=(await fs.readFile(`/proc/${c.State.Pid}/cgroup`,'utf8')).trim().split('\n').find(l=>l.startsWith('0::'))?.slice(3);if(!group)throw Error('cgroup v2 required');return{name:c.Name.slice(1),dir:'/sys/fs/cgroup'+group};}));
}
function keyed(s){return Object.fromEntries(s.trim().split('\n').map(l=>l.trim().split(/\s+/)).map(([k,v])=>[k,Number(v)]));}
async function sample(paths){
  const [proc,mem,...containers]=await Promise.all([fs.readFile('/proc/stat','utf8'),fs.readFile('/proc/meminfo','utf8'),...paths.map(async c=>{const[current,stat,cpu,events,pids]=await Promise.all(['memory.current','memory.stat','cpu.stat','memory.events','pids.current'].map(f=>fs.readFile(path.join(c.dir,f),'utf8')));const m=keyed(stat);return{name:c.name,current:Number(current),workingSet:Math.max(0,Number(current)-(m.inactive_file||0)),cpu:keyed(cpu),events:keyed(events),pids:Number(pids)};})]);
  const cpu=proc.split('\n')[0].trim().split(/\s+/).slice(1,9).map(Number);return{at:Date.now(),host:{total:cpu.reduce((a,b)=>a+b,0),idle:cpu[3]+cpu[4],steal:cpu[7],available:Number(/MemAvailable:\s*(\d+)/.exec(mem)[1])*1024},containers};
}
function difference(now,prev){const time=(now.at-prev.at)/1000,total=now.host.total-prev.host.total;return{at:now.at,hostBusy:100*(1-(now.host.idle-prev.host.idle)/total),hostSteal:100*(now.host.steal-prev.host.steal)/total,availableMiB:now.host.available/1048576,workingSetMiB:now.containers.reduce((n,c)=>n+c.workingSet,0)/1048576,currentMiB:now.containers.reduce((n,c)=>n+c.current,0)/1048576,cpuCores:now.containers.reduce((n,c)=>n+(c.cpu.usage_usec-(prev.containers.find(p=>p.name===c.name)?.cpu.usage_usec||c.cpu.usage_usec))/1e6/time,0),throttledSeconds:now.containers.reduce((n,c)=>n+c.cpu.throttled_usec/1e6,0)};}
const mean=a=>a.reduce((n,v)=>n+v,0)/Math.max(1,a.length);
function quantile(hist,q){const total=hist.reduce((a,b)=>a+b,0);if(!total)return null;let seen=0;for(let i=0;i<hist.length;i++){seen+=hist[i];if(seen>=total*q)return(i+1)*50;}return null;}
function config(){return{version:1,global:{cycles:1000,intervalMs:1000,timeoutMs:5000,onError:'stop'},steps:[{id:'load',type:'click-text',repeat:100,enabled:true,text:'执行测试',match:'exact',caseSensitive:false,index:1,appearText:'',range:{mode:'page',after:'',before:''}}]};}
function browserConfig(){
  const script=config();
  if(['color','template','mixed'].includes(kind)){
    script.global.cycles=50;
    script.steps=[{type:'click-visual',id:'vision',enabled:true,repeat:100,params:{
      source:kind==='template'?'template':'color',region:'0,0,100,35',color:'#236AB1',
      template:'12x12:'+Buffer.from(iconPixels()).toString('base64'),index:0,tolerance:0,
    }}];
  }
  return script;
}
async function measurement(id,from,to){
  if(kind==='static')return api(id,'benchmark-static-state',{from,to});
  const browser=await api(id,'benchmark-state');
  if(kind!=='mixed')return browser;
  const http=await api(id,'benchmark-static-state',{from,to});
  return {pages:[...browser.pages.filter(p=>p.identity),...http.pages],runs:http.runs.map(r=>({...r,vision:browser.runs.find(b=>b.id===r.id)?.vision}))};
}
async function initialize(count){
  const prepared=[];
  async function initializeUser(id){for(let i=0;i<count;i++){
    await availableGuard();
    if(i)await api(id,'new-tab');
    if(kind==='static'||(kind==='mixed' && i>0)){
      const identity=id+'-w'+(i+1), script=config();
      script.global.cycles=20;script.global.timeoutMs=10000;script.steps[0].text='继续 '+identity;script.steps[0].repeat=1000;
      script.steps.unshift({type:'navigate-url',id:'entry',enabled:true,limit:1,url:'http://demo.pipimao.test/static-capacity/'+identity+'/0'});
      await api(id,'start',{config:script});
      const ready=await until(async()=>{
        const state=await api(id,'state'),run=state.script.run;
        return run && (run.status!=='running' || (state.url?.includes('/'+identity+'/') && Number(state.url.split('/').pop())>=1)) ? state : null;
      },'first browser navigation for '+identity,30000);
      if(ready.script.run.status!=='running')throw Error(identity+' startup: '+ready.script.run.message);
      continue;
    }
    const url = new URL('http://demo.pipimao.test/capacity');
    url.searchParams.set('id', id+'-w'+(i+1));
    url.searchParams.set('kind', kind);
    if(args['tap-probe'])url.searchParams.set('probe','1');
    await api(id,'navigate',{url:url.href});
    const state=await until(()=>api(id,'state').then(s=>s.mode==='web'&&!s.loading&&!s.error?s:false),'fixture navigation',60000);prepared.push({slot:id,id:state.activeId});
  }}
  // Keep each user's window operations ordered. Allow two isolated users to
  // finish setup concurrently; measurement still starts after all are ready.
  const width=kind==='static'?2:1;
  for(let i=0;i<workerIds.length;i+=width){
    const group=await Promise.allSettled(workerIds.slice(i,i+width).map(initializeUser));
    const failed=group.find(result=>result.status==='rejected');
    if(failed)throw failed.reason;
  }
  // Finish page creation before measuring steady execution; startup is recorded separately.
  await sleep(2000);
  for(const tab of prepared){await api(tab.slot,'activate',{id:tab.id});await api(tab.slot,'start',{config:browserConfig()});}
}
async function availableGuard(){const mem=await fs.readFile('/proc/meminfo','utf8');if(Number(/MemAvailable:\s*(\d+)/.exec(mem)[1])*1024<2*1024**3){aborted=true;throw Error('Resource guard: less than 2GiB host memory available');}}
const initialFrontend={};for(const file of ['src/renderer/App.tsx','src/renderer/styles.css','src/renderer/scripts.css','cloud/desktop/viewer.html','cloud/desktop/viewer.css'])initialFrontend[file]=createHash('sha256').update(await fs.readFile(path.join(root,file))).digest('hex');
const runtimeHashes={};for(const file of ['src/main/main.ts','src/main/script-toggle.ts','src/main/script-runner.ts','src/shared/scripts.ts','cloud/desktop/capacity.mjs',...(kind==='static'?['cloud/desktop/static-capacity-fixture.mjs']:[]),'cloud/desktop/worker.mjs','cloud/desktop/viewer-resources.mjs','cloud/desktop/portal.mjs','cloud/desktop/capacity-fixture.html','cloud/egress/proxy.mjs'])runtimeHashes[file]=createHash('sha256').update(await fs.readFile(path.join(root,file))).digest('hex');
const machine={hostname:os.hostname(),platform:os.platform(),release:os.release(),cpus:os.cpus().length,model:os.cpus()[0]?.model,memoryBytes:os.totalmem(),at:Date.now(),image,imageId:docker('image','inspect',image,'--format','{{.Id}}').trim(),optimized,kind,visionCaptureSlots:Number(args.slots??1),...(kind==='static'?{timeoutMs:10000,intervalMs:1000}:{}),seconds,baselineSeconds,warmup,activatedAccounts:true,viewerClient:viewerSetting===0?'disconnected':args['external-viewers']?'external':'isolated browser on host',glBackend:args.glBackend||'compose default',desktopMemoryMiB:args.memoryMiB?Number(args.memoryMiB):'compose default',desktopCpuLimit:args.cpu?Number(args.cpu):'compose default',rasterThreads:args.rasterThreads?Number(args.rasterThreads):'compose default',frontendHashes:initialFrontend,runtimeHashes};
await fs.writeFile(path.join(out,'machine.json'),JSON.stringify(machine,null,2));
if(os.platform()!=='linux')throw Error('Capacity measurement must run on the Linux execution host');
console.log('CAPACITY '+JSON.stringify({hostname:machine.hostname,users,tabs,seconds,mode:optimized?'optimized':'baseline',out}));
try{
  for(const count of tabs){
    if(aborted){
      await sleep(5000);const before=await sample([]);await sleep(2000);const headroom=difference(await sample([]),before);
      if(headroom.availableMiB<2048||headroom.hostBusy>70){console.log('STOP: host did not recover after isolated pool cleanup');break;}
      aborted=false;
    }
    for(const n of [...new Set([1,...users])].sort((a,b)=>a-b)){
    if(aborted)break;console.log(`START users=${n} windows=${count}`);const stage={users:n,windows:count,passed:false,samples:[],started:Date.now()};
    try{
      await makePool(n,count);await initialize(count);stage.diagnostics=await api(workerIds[0],'diagnostics');
      if(args.profile && n===1 && count===tabs[0]){
        try{stage.mainProfile=await api(workerIds[0],'benchmark-main-profile');}
        catch(error){stage.profileError=error.message;}
      }
      const viewerCount=viewerSetting==='all'?n:Math.min(n,viewerSetting);
      if(viewerCount){console.log('WAIT_VIEWERS '+viewerCount);await until(async()=>{const states=await Promise.all(workerIds.map(id=>api(id,'resources')));return states.filter(s=>s.viewers>=1).length>=viewerCount;},'remote viewers connected',120000);}
      await sleep(warmup*1000);if(kind!=='static')await Promise.all(workerIds.map(id=>api(id,'benchmark-reset')));
      const transportStart=await Promise.all(workerIds.map(id=>api(id,'resources')));
      const paths=await cgPaths(),initial=await sample(paths);let previous=initial,highCpuSince=0;
      const end=Date.now()+(n===1?baselineSeconds:seconds)*1000;
      while(Date.now()<end){await sleep(Math.min(2000,Math.max(1,end-Date.now())));const now=await sample(paths),s=difference(now,previous);stage.samples.push(s);previous=now;
        if(s.availableMiB<2048){stage.guard='host available memory below 2GiB';aborted=true;break;}
        if(s.hostBusy>85){highCpuSince||=now.at;if(now.at-highCpuSince>=10000){stage.guard='host CPU above 85% for 10s';aborted=true;break;}}else highCpuSince=0;
      }
      const measured=(previous.at-initial.at)/1000,states=await Promise.all(workerIds.map(id=>measurement(id,initial.at,previous.at))),pages=states.flatMap(s=>s.pages);
      if(kind==='static'){
        const expected=workerIds.flatMap(id=>Array.from({length:count},(_,i)=>id+'-w'+(i+1)));
        const expectedRoute=r=>r.engine==='browser';
        stage.textRouteVerified=expected.length===pages.length && expected.every(id=>pages.some(p=>p.identity===id)) &&
          states.every(s=>s.runs.length===count && s.runs.every(expectedRoute));
      }
      if(kind==='mixed')stage.textRouteVerified=states.every(s=>s.runs.length===count && s.runs.every(r=>r.engine==='browser'));
      stage.vision=states.flatMap(s=>s.runs||[]).filter(r=>r.vision).map(r=>{
        const metric=hist=>{
          const bins=Array.from(hist,n=>n||0),samples=bins.reduce((a,b)=>a+b,0);
          let sum=0;
          return {samples,p95ms:samples?(bins.findIndex(n=>(sum+=n)>=samples*.95)+1)*5:null};
        };
        const frames=metric(r.vision.frame);
        return {window:r.id,frames,framesPerSecond:frames.samples/measured,match:metric(r.vision.match),queue:metric(r.vision.queue||[]),capture:metric(r.vision.capture||[]),convert:metric(r.vision.convert||[])};
      });
      stage.measuredProcesses=(await api(workerIds[0],'diagnostics')).processes;
      stage.viewers=viewerCount;stage.transport=await Promise.all(workerIds.map(id=>api(id,'resources')));
      stage.viewerDisconnects=stage.transport.reduce((sum,v,i)=>sum+v.viewerDisconnects-transportStart[i].viewerDisconnects,0);stage.viewerTraffic=stage.transport.map((v,i)=>({user:workerIds[i],bytes:v.viewerBytesSent-transportStart[i].viewerBytesSent,seconds:(v.measuredAt-transportStart[i].measuredAt)/1000,payloadMbps:(v.viewerBytesSent-transportStart[i].viewerBytesSent)*8/(v.measuredAt-transportStart[i].measuredAt)/1000}));
      stage.measuredSeconds=measured;stage.pages=pages.map(p=>({identity:p.identity,count:p.count,errors:p.errors,p95ms:quantile(p.hist||[],.95),maxGap:p.maxGap,...(kind==='static'?{}:{frames:p.frames,framesPerSecond:p.frames*1000/(p.measuredAt-p.started),graphics:p.graphics}),measuredSeconds:(p.measuredAt-p.started)/1000,actionsPerMinute:p.count*60000/(p.measuredAt-p.started),actionMs:p.actionMs,diagnostic:p.diagnostic}));stage.runs=states.flatMap(s=>s.runs||[]).map(r=>({id:r.id,profile:r.profile,engine:r.engine,status:r.run?.status,failures:r.run?.failures,message:r.run?.message,logs:r.run?.logs?.slice(-3)}));
      stage.meanCpuCores=mean(stage.samples.map(s=>s.cpuCores));stage.meanWorkingSetMiB=mean(stage.samples.map(s=>s.workingSetMiB));stage.peakWorkingSetMiB=Math.max(...stage.samples.map(s=>s.workingSetMiB));stage.minimumAvailableMiB=Math.min(...stage.samples.map(s=>s.availableMiB));stage.meanHostBusy=mean(stage.samples.map(s=>s.hostBusy));stage.meanHostSteal=mean(stage.samples.map(s=>s.hostSteal));
      const speed=Math.min(...stage.pages.map(p=>p.actionsPerMinute)),p95=Math.max(...stage.pages.map(p=>p.p95ms||0));
      if(n===1)baseline[count]={speed,p95,...(kind==='static'?{}:{fps:Math.min(...stage.pages.map(p=>p.framesPerSecond))})};stage.baseline=baseline[count];
      stage.passed=stage.textRouteVerified!==false&&!stage.guard&&stage.viewerDisconnects===0&&stage.transport.filter(v=>v.viewers>=1).length===viewerCount&&pages.length===n*count&&stage.pages.every(p=>p.count>=2&&p.errors===0&&(!['canvas','webgl'].includes(kind)||(p.frames>2&&p.framesPerSecond>=baseline[count].fps*.9))&&p.actionsPerMinute>=baseline[count].speed*.9&&(p.p95ms||Infinity)<=Math.max(2000,baseline[count].p95*2)&&p.maxGap<=Math.max(5000,baseline[count].p95*3))&&stage.runs.length===n*count&&stage.runs.every(r=>r.status==='running'&&r.failures===0)&&previous.containers.every(c=>(c.events.oom_kill||0)===0)&&stage.samples.length>=3;
      console.log(JSON.stringify({users:n,windows:count,passed:stage.passed,cpuCores:stage.meanCpuCores,memoryMiB:stage.meanWorkingSetMiB,slowestActionsPerMinute:speed,p95ms:p95,guard:stage.guard||null}));
    }catch(error){stage.error=error.stack;console.log('STAGE ERROR '+error.message);}
    finally{if(args['external-viewers'])await fs.rm(path.join(out,'viewer-sessions-'+project+'.json'),{force:true});if(viewerProcess){spawnSync('docker',['stop','-t','2',project+'-viewer'],{stdio:'ignore'});viewerProcess=undefined;}stage.finished=Date.now();stages.push(stage);await fs.writeFile(path.join(out,`users-${n}-windows-${count}.json`),JSON.stringify(stage,null,2));if(poolFile){try{await fs.writeFile(path.join(out,`logs-${n}-${count}.txt`),compose('logs','--tail','200'));}catch{}if(/^pipimao-capacity-\d+$/.test(project))compose('down','-v');poolFile=null;}await fs.writeFile(path.join(out,'summary.json'),JSON.stringify({machine,stages,notice:'Synthetic workload; measured maximum among completed tiers, not a guarantee for real games or 24-hour stability'},null,2));}
    const throughputOnly=args['scan-throughput'] && !stage.guard && !stage.error && stage.textRouteVerified &&
      stage.runs.every(r=>r.status==='running' && !r.failures) &&
      stage.pages.every(p=>!p.errors && p.count>0);
    if(!stage.passed && !throughputOnly)break;
  }}
}finally{if(poolFile&&/^pipimao-capacity-\d+$/.test(project))compose('down','-v');}
console.log('RESULTS '+out);
