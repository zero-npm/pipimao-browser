import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {unzipSync} from 'fflate';
import * as asar from '@electron/asar';

// Records completed checks, never substitutes a receipt for running them.
const root=process.cwd(),input=JSON.parse(await fs.readFile(process.argv[2],'utf8'));
const pkg=JSON.parse(await fs.readFile('package.json','utf8'));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const evidence=[];
async function bytes(file){const value=await fs.readFile(file);evidence.push({file,sha256:digest(value)});return value;}
async function json(file){return JSON.parse(await bytes(file));}
const check=(value,label)=>assert.equal(value,true,label);
const matrix=await json(input.windows.matrix);
check(matrix.passed,'Windows script matrix');assert.equal(matrix.version,pkg.version);assert.equal(matrix.failedCount,0);assert.equal(matrix.passedCount,matrix.total);assert.equal(matrix.scope,'full');
assert.match((await bytes(input.windows.uiLog)).toString(),/Browser integration passed: 48 groups/);
const win=await json(input.windows.ai);check(win.passed,'packaged Windows AI');check(win.operations?.passed,'Windows page actions');check(win.itemHooks?.passed,'Windows hooks');check(win.keyEncrypted,'Windows key encryption');
assert.match((await bytes(input.windows.packagedLog)).toString(),/PASS Windows AI UI/);
const apk=await json(input.android.full);check(apk.passed,'APK full regression');check(apk.browserTypesVerified,'APK script coverage');check(apk.download?.resumed,'APK resume');check(apk.download?.cancelledPartialRemoved,'APK partial deletion');
const build=await json(input.android.build);assert.equal(build.apkSha256,digest(await bytes(input.android.regressionArtifact)));
const focused=await json(input.android.storage);check(focused.passed,'APK storage recovery');check(focused.explicitConsent,'storage consent');check(focused.declinedWithoutRequest,'declined storage does not repeat network');assert.equal(focused.download.received,4194304);assert.equal(focused.download.status,'completed');assert.match(focused.download.storageNotice,/应用本地/);
const install=await json(input.android.install);assert.equal(install.version,pkg.version);check(install.installed,'candidate installed');check(install.coldStarted,'candidate cold start');check(install.publicDownloadVerified,'normal public downloads');assert.equal(install.candidateApkSha256,digest(await bytes(input.android.artifact)));
const remote=await json(input.remote.full);check(remote.passed,'remote full regression');assert.ok(remote.checks.length>=20);
const remoteAi=await json(input.remote.ai);check(remoteAi.passed,'remote AI');check(remoteAi.operations?.passed,'remote page actions');check(remoteAi.itemHooks?.passed,'remote hooks');
if(input.legacy){
  const windows=await json(input.legacy.windows);check(windows.passed,'Windows legacy conversion and plugin');assert.ok(windows.checks.length>=8);
  check(apk.legacy?.passed,'Android legacy conversion and plugin');assert.ok(apk.legacy.checks.length>=8);
  check(remoteAi.remoteUpload,'remote authenticated file picker');assert.ok(remoteAi.checks.length>=8);
  assert.match((await bytes(input.legacy.packagedLog)).toString(),/PASS Windows legacy import and plugin/);
}
if(input.heading){
  const heading=await json(input.heading);assert.ok(heading.length>=6);
  const centers=heading.map(item=>item.center);assert.ok(Math.max(...centers)-Math.min(...centers)<1,'packaged heading alignment');
  check(remoteAi.headerAligned,'remote heading alignment');
}
const live=await json(input.remote.production);assert.equal(live.version,pkg.version);assert.equal(live.runtimeVersion,pkg.version);assert.equal(live.testMode,'0');assert.match(live.imageId,/^sha256:[a-f0-9]{64}$/);
const smoke=await json(input.remote.smoke);check(smoke.passed,'production smoke');check(smoke.testEndpointDisabled,'production test route disabled');check(smoke.adminRequiresAuthentication,'production admin authentication');
for(const [name,hash] of Object.entries(live.sourceHashes)){
  assert.equal(hash,digest(await bytes(name)),'deployed UI source '+name);
  assert.equal(remote.rendererSourceHashes[name],hash,'tested remote UI source '+name);
}
// Android lowers JavaScript syntax but must carry the same original renderer.
const zipped=unzipSync(await bytes(input.android.artifact)),ui=JSON.parse(new TextDecoder().decode(zipped['assets/ui-source.json']));
const archive=path.join(input.windows.packagedDirectory,'resources/app.asar');
assert.equal(JSON.parse(asar.extractFile(archive,'package.json')).version,pkg.version);
for(const [name,hash] of Object.entries(ui.sourceAssets)){
  assert.equal(digest(asar.extractFile(archive,path.join('dist-renderer','assets',name))),hash,'Windows/Android shared renderer '+name);
  assert.equal(digest(zipped['assets/ui/assets/'+name]),ui.packagedAssets[name],'APK renderer asset '+name);
}
await bytes(archive);
const probe=spawnSync(process.execPath,['scripts/check-platforms.mjs'],{cwd:root,encoding:'utf8'});
if(probe.error)throw probe.error;
const current=JSON.parse(await fs.readFile('test-results/platform-consistency/latest.json','utf8'));
assert.equal(current.version,pkg.version);
await fs.mkdir('release/platform-receipts',{recursive:true});
for(const application of ['windows','android','remote']){
  const artifact=input[application].artifact,content=await fs.readFile(artifact);
  const receipt={application,version:pkg.version,uiEntry:current.uiEntry,sharedSource:current.sharedSource,
    functionalParity:matrix.passed&&apk.passed&&remote.passed,verified:smoke.passed&&install.coldStarted,
    artifact,artifactSha256:digest(content),recordedAt:new Date().toISOString(),
    scope:'Automated candidate regression and production remote deployment; physical Android/iOS devices not verified',
    remoteImage:live.imageId,evidence};
  await fs.writeFile('release/platform-receipts/'+application+'.json',JSON.stringify(receipt,null,2));
}
console.log('Recorded verified build, shared UI and regression evidence for '+pkg.version);
