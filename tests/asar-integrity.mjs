import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createPackage} from '@electron/asar';

const exe=path.resolve(process.argv[2]);
const source=path.dirname(exe),temp=await fs.mkdtemp(path.join(os.tmpdir(),'pipimao-integrity-'));
try {
  const copy=path.join(temp,'desktop');
  await fs.cp(source,copy,{recursive:true,filter:p=>path.relative(source,p)!==path.join('resources','app.asar')});
  const fixture=path.join(temp,'fixture');
  await fs.mkdir(fixture);
  await fs.writeFile(path.join(fixture,'package.json'),JSON.stringify({name:'integrity-fixture',main:'main.cjs'}));
  await fs.writeFile(path.join(fixture,'main.cjs'),"process.stderr.write('FIXTURE_EXECUTED');require('electron').app.exit(42)");
  await createPackage(fixture,path.join(copy,'resources','app.asar'));
  const env={...process.env};
  delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_NO_ASAR;
  const proc=spawn(path.join(copy,path.basename(exe)),['--noerrdialogs','--enable-logging=stderr','--user-data-dir='+path.join(temp,'profile')],{env,windowsHide:true});
  let output='';
  proc.stderr.on('data',data=>output+=data);proc.stdout.resume();
  const timer=setTimeout(()=>proc.kill(),20000);
  let code;
  try {code=await new Promise((resolve,reject)=>{proc.on('error',reject);proc.on('exit',resolve);});}
  finally {clearTimeout(timer);}
  assert.ok(code!==null && code!==0 && code!==42,'unexpected exit '+code);
  assert.doesNotMatch(output,/FIXTURE_EXECUTED/);
  assert.match(output,/integrity|asar.{1,40}hash/i,'expected Electron integrity diagnostic: '+output.slice(-500));
  console.log('PASS Electron rejected a different valid ASAR before running its entry point');
} finally {
  if(path.dirname(temp)===os.tmpdir() && path.basename(temp).startsWith('pipimao-integrity-'))
    await fs.rm(temp,{force:true,recursive:true,maxRetries:4,retryDelay:250});
}
