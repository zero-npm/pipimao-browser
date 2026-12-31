import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),envFile=path.join(root,'.tools/pipimao-cloud.env');
const command=process.argv[2]||'setup',args=Object.fromEntries(process.argv.slice(3).map(v=>{const i=v.indexOf('=');return[v.slice(2,i),v.slice(i+1)];}));
const host=String(args.hostname||''),ip=String(args.ip||'');
if(!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)||!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)||ip.split('.').some(n=>Number(n)>255))throw Error('Supply a valid hostname and server IPv4 address');
function run(executable,args){const r=spawnSync(executable,args,{cwd:root,stdio:'inherit'});if(r.status!==0)throw Error('Deployment command failed');}
run(process.execPath,['cloud/scripts/desktop.mjs','setup']);
let content=fs.readFileSync(envFile,'utf8');
process.env.PIPIMAO_TEST_MODE='0';
for(const[name,value]of Object.entries({PIPIMAO_PUBLIC_ORIGIN:'https://'+host,PIPIMAO_PUBLIC_HOST:host,PIPIMAO_SERVER_IP:ip,PIPIMAO_TEST_MODE:'0'})){
  const pattern=new RegExp('^'+name+'=.*$','m');content=pattern.test(content)?content.replace(pattern,name+'='+value):content.trim()+'\n'+name+'='+value+'\n';
}
fs.writeFileSync(envFile,content.trim()+'\n',{mode:0o600});
const compose=['compose','--project-name','pipimao-desktop-local','--env-file',envFile,'-f','cloud/desktop/compose.yaml','-f','cloud/desktop/compose.public.yaml'];
run('docker',[...compose,'config','--quiet']);
if(command==='up')run('docker',[...compose,'up','-d','--pull','never']);
else if(command==='status')run('docker',[...compose,'ps']);
else if(command!=='setup')throw Error('Use setup, up or status');
console.log('HTTPS configuration prepared for https://'+host+'; gateway waits for its A record before requesting a certificate.');
