import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import http from 'node:http';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),envFile=path.join(root,'.tools/pipimao-cloud.env');
const command=process.argv[2]||'up';
fs.mkdirSync(path.dirname(envFile),{recursive:true});
let text=fs.existsSync(envFile)?fs.readFileSync(envFile,'utf8'):'';
for(const name of['PIPIMAO_TOKEN_A','PIPIMAO_TOKEN_B','PIPIMAO_DESKTOP_ADMIN','PIPIMAO_ACTIVATION_ADMIN','PIPIMAO_PROXY_KEY'])if(!new RegExp('^'+name+'=','m').test(text))text+='\n'+name+'='+randomBytes(32).toString('hex')+'\n';
fs.writeFileSync(envFile,text.trim()+'\n',{mode:0o600});
const composeArgs=['compose','--project-name','pipimao-desktop-local','--env-file',envFile,'-f','cloud/desktop/compose.yaml'];
const run=(args,options={})=>{const r=spawnSync('docker',args,{cwd:root,stdio:'inherit',...options});if(r.error)throw r.error;if(r.status!==0)throw Error('Docker operation failed');};
const healthy=()=>new Promise(resolve=>{const request=http.get('http://127.0.0.1:18080/healthz',{agent:false},response=>{response.resume();response.once('end',()=>resolve(response.statusCode===200));response.once('error',()=>resolve(false));});request.setTimeout(3000,()=>request.destroy());request.once('error',()=>resolve(false));});
if(command==='setup'){console.log('Private local configuration ready');process.exit(0);}
if(command==='test'){
  const r=spawnSync(process.execPath,['cloud/desktop/test.mjs'],{cwd:root,stdio:'inherit'});process.exit(r.status||0);
}
if(command==='up'||command==='build'){
  const staging=fs.mkdtempSync(path.join(os.tmpdir(),'pipimao-desktop-build-'));
  try{
    for(const relative of['src','package.json','cloud/desktop','cloud/egress/proxy.mjs']){
      const target=path.join(staging,relative);fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.cpSync(path.join(root,relative),target,{recursive:true,filter:source=>!['node_modules','runtime','test.mjs'].includes(path.basename(source)) && source!==path.join(root,'cloud/desktop/public')});
    }
    const cache=path.join(staging,'cloud','desktop','electron-cache');fs.mkdirSync(cache,{recursive:true});
    const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).devDependencies.electron;
    const archive=`electron-v${version}-linux-x64.zip`,local=path.join(root,'.tools','electron-build-cache',archive);
    if(fs.existsSync(local)){
      const checksums=JSON.parse(fs.readFileSync(path.join(root,'node_modules/electron/checksums.json'),'utf8'));
      if(createHash('sha256').update(fs.readFileSync(local)).digest('hex')!==checksums[archive])throw Error('Electron 本机缓存摘要不匹配，请移除不完整下载后重试');
      const url=new URL(`https://github.com/electron/electron/releases/download/v${version}/${archive}`);url.pathname=path.posix.dirname(url.pathname);
      const directory=path.join(cache,createHash('sha256').update(url.toString()).digest('hex'));fs.mkdirSync(directory,{recursive:true});fs.copyFileSync(local,path.join(directory,archive));
      console.log('Using checksum-verified official Electron download cache; installer verification remains enabled');
    }
    run(['build','--provenance=false','-t','pipimao-desktop:build','-f','cloud/desktop/Dockerfile','.'],{cwd:staging});
    run(['build','--provenance=false','-t','pipimao-desktop:0.1.0','-f','cloud/desktop/Dockerfile.runtime','.'],{cwd:staging});
    run(['run','--rm','--network','none','--read-only','--entrypoint','node','pipimao-desktop:0.1.0','-e','if(process.getuid()!==1001||process.getgid()!==1001)process.exit(1)']);
  }finally{
    const target=fs.realpathSync(staging),parent=fs.realpathSync(os.tmpdir());
    if(path.dirname(target)===parent&&path.basename(target).startsWith('pipimao-desktop-build-'))fs.rmSync(target,{recursive:true,force:true});
  }
  if(command==='build')process.exit(0);
  run([...composeArgs,'up','-d','--pull','never']);
  const deadline=Date.now()+180000;let ready=false;
  while(Date.now()<deadline){if(await healthy()){ready=true;break;}await new Promise(r=>setTimeout(r,1000));}
  if(!ready)throw Error('Application did not become ready; run npm run cloud:logs');
  console.log('Open http://127.0.0.1:18080 — guest/register/login, then the original application');
}else if(command==='down')run([...composeArgs,'down']);
else if(command==='status')run([...composeArgs,'ps']);
else if(command==='logs')run([...composeArgs,'logs','--tail','50']);
else throw Error('Use up, build, down, status, logs or test');
