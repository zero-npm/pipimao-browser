import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),manifest=JSON.parse(await fs.readFile('platforms.json','utf8')),pkg=JSON.parse(await fs.readFile('package.json','utf8'));
const files=[];
async function collect(input){
  let entry;try{entry=await fs.stat(input);}catch(error){if(error.code==='ENOENT')return;throw error;}
  if(entry.isDirectory())for(const item of await fs.readdir(input)){if(!['node_modules','runtime','public','build','dist','.gradle','.git'].includes(item))await collect(path.join(input,item));}
  else if(!/\.(?:test|spec)\.|\.md$/.test(input)&&!['test.mjs','capacity.mjs','capacity-viewers.mjs','capacity-fixture.html','fixture.html','local.properties'].includes(path.basename(input)))files.push(input);
}
for(const input of manifest.sourceRoots)await collect(input);
const fingerprint=createHash('sha256').update(JSON.stringify(manifest));for(const name of files.sort()){fingerprint.update(name.replaceAll('\\','/'));fingerprint.update(await fs.readFile(name));}
const sharedSource=fingerprint.digest('hex'),results=[];
for(const app of manifest.applications){
  const failures=[];try{await fs.stat(app.host);}catch{failures.push('平台宿主尚未实现');}
  let receipt;try{receipt=JSON.parse(await fs.readFile(app.receipt,'utf8'));}catch{failures.push('缺少本轮构建与功能验收凭据');}
  if(receipt){
    if(receipt.application!==app.id||receipt.version!==pkg.version||receipt.uiEntry!==manifest.uiEntry||receipt.sharedSource!==sharedSource)failures.push('版本、同源 UI 或共享合同不一致');
    if(receipt.functionalParity!==true||receipt.verified!==true)failures.push('功能一致性尚未验证');
    if(!receipt.artifact||!receipt.artifactSha256)failures.push('缺少可复核构建产物');
    else try{const bytes=await fs.readFile(path.resolve(root,receipt.artifact));if(createHash('sha256').update(bytes).digest('hex')!==receipt.artifactSha256)failures.push('产物摘要不匹配');}catch{failures.push('构建产物不存在');}
  }
  results.push({application:app.id,name:app.name,passed:failures.length===0,failures});
}
await fs.mkdir('test-results/platform-consistency',{recursive:true});await fs.writeFile('test-results/platform-consistency/latest.json',JSON.stringify({version:pkg.version,uiEntry:manifest.uiEntry,sharedSource,sync:manifest.sync,deviceLocal:manifest.deviceLocal,passed:results.every(r=>r.passed),results},null,2));
for(const r of results)console.log(`${r.passed?'PASS':'BLOCKED'} ${r.name}: ${r.failures.join('；')||'同源与功能凭据一致'}`);
if(results.some(r=>!r.passed))process.exitCode=1;
