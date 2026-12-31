import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import * as asar from '@electron/asar';
import {flipFuses,getCurrentFuseWire,FuseVersion,FuseV1Options,FuseState} from '@electron/fuses';
import {NtExecutable,NtExecutableResource,Resource,Data} from 'resedit';
import {auditZip,checkFile} from './audit-release.mjs';
import {createInstaller,publishInstallers} from './native-installers.mjs';

const sign=process.argv[2]==='--sign';
if(!sign && process.argv[2]!=='--candidate')throw Error('请选择 --candidate 或 --sign');
const fingerprint=process.env.PIPIMAO_WINDOWS_CERT_SHA1;
if(sign && !/^[0-9a-f]{40}$/i.test(fingerprint||''))throw Error('请配置 Windows 发布证书指纹 PIPIMAO_WINDOWS_CERT_SHA1');
const pkg=JSON.parse(await fs.readFile('package.json','utf8'));
const parent=path.resolve(sign?'release':'test-results/hardened-windows');
await fs.mkdir(parent,{recursive:true});
const staging=await fs.mkdtemp(path.join(parent,'.build-'));
const app=path.join(staging,'sources'), output=path.join(staging,'皮皮猫浏览器');
const exe=path.join(output,'皮皮猫浏览器.exe'),archive=path.join(output,'resources','app.asar');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function run(program,args,env=process.env) {
  const p=spawnSync(program,args,{stdio:'inherit',env});
  if(p.error || p.status!==0)throw p.error||Error(program+' 执行失败');
}
try{
  await fs.mkdir(app);
  for(const dir of ['dist-electron','dist-renderer'])await fs.cp(dir,path.join(app,dir),{recursive:true});
  await fs.writeFile(path.join(app,'package.json'),JSON.stringify({name:pkg.name,productName:pkg.productName,version:pkg.version,main:pkg.main}));
  const runtime=await fs.realpath('node_modules/electron/dist');
  await fs.cp(runtime,output,{recursive:true,dereference:true,filter:src=>!['electron.exe',path.join('resources','default_app.asar')].includes(path.relative(runtime,src))});
  if(await fs.realpath(output)!==output)throw Error('打包暂存目录必须独立于运行时');
  await asar.createPackage(app,archive);
  for(const entry of asar.listPackage(archive,{})){
    const name=entry.replace(/^[\\/]+/,'');
    if(!asar.statFile(archive,name).files)checkFile(name,asar.extractFile(archive,name));
  }
  // Electron's Windows loader expects this exact PE resource and header digest.
  const integrity=JSON.stringify([{file:'resources\\app.asar',alg:'sha256',value:digest(asar.getRawHeader(archive).headerString)}]);
  const pe=NtExecutable.from(await fs.readFile(path.join(runtime,'electron.exe')),{ignoreCert:true});
  const resources=NtExecutableResource.from(pe);
  const icons=Data.IconFile.from(await fs.readFile('scripts/pipimao.ico')).icons.map(item=>item.data);
  for(const group of Resource.IconGroupEntry.fromEntries(resources.entries))
    Resource.IconGroupEntry.replaceIconsForResource(resources.entries,group.id,group.lang,icons);
  resources.replaceResourceEntry({type:'INTEGRITY',id:'ELECTRONASAR',lang:1033,codepage:0,bin:new TextEncoder().encode(integrity).buffer});
  resources.outputResource(pe);
  const prepared=path.join(staging,'runtime.bin');
  await fs.writeFile(prepared,Buffer.from(pe.generate()));
  const required=[FuseV1Options.OnlyLoadAppFromAsar,FuseV1Options.EnableEmbeddedAsarIntegrityValidation];
  await flipFuses(prepared,{version:FuseVersion.V1,[required[0]]:true,[required[1]]:true,[FuseV1Options.RunAsNode]:false});
  await fs.rename(prepared,exe);
  const wire=await getCurrentFuseWire(exe);
  if(required.some(key=>wire[key]!==FuseState.ENABLE))throw Error('ASAR 完整性开关未启用');
  function signFile(file){
    const tool=process.env.PIPIMAO_SIGNTOOL||'signtool.exe';
    run(tool,['sign','/sha1',fingerprint,'/fd','SHA256','/tr','http://timestamp.digicert.com','/td','SHA256',file]);
    run(tool,['verify','/pa','/all',file]);
  }
  if(sign)signFile(exe);
  const zip=path.join(staging,'皮皮猫浏览器.zip');
  run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($env:PIPIMAO_ZIP_SOURCE,$env:PIPIMAO_ZIP_TARGET,[IO.Compression.CompressionLevel]::Optimal,$true,[Text.Encoding]::UTF8)"],
    {...process.env,PIPIMAO_ZIP_SOURCE:output,PIPIMAO_ZIP_TARGET:zip});
  const binaries=auditZip(zip,name=>name.endsWith('/app.asar') || name.endsWith('/皮皮猫浏览器.exe'));
  for(const [relative,file] of [['resources/app.asar',archive],['皮皮猫浏览器.exe',exe]]){
    const bytes=binaries[path.basename(output)+'/'+relative];
    if(!bytes || digest(bytes)!==digest(await fs.readFile(file)))throw Error('ZIP 内的程序与已检查文件不符：'+relative);
  }
  await fs.rm(app,{recursive:true});
  const installer=createInstaller(output,staging,pkg.version);
  if(sign)signFile(installer);
  const destination=path.join(parent,'windows-'+pkg.version+'-'+path.basename(staging).slice(7));
  await fs.rename(staging,destination);
  publishInstallers(path.join(destination,path.basename(installer)),pkg.version,sign);
  console.log((sign?'已签名正式包：':'未签名加固候选包：')+path.join(destination,path.basename(zip)));
} finally {
  if(path.dirname(staging)===parent && path.basename(staging).startsWith('.build-'))
    await fs.rm(staging,{recursive:true,force:true});
}
