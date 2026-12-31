import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';

function nsisCompiler() {
  if (process.env.PIPIMAO_MAKENSIS) return process.env.PIPIMAO_MAKENSIS;
  const paths = [
    path.join(process.env['ProgramFiles(x86)'] || '', 'NSIS', 'makensis.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'electron-builder/Cache/nsis/nsis-3.0.4.1/makensis.exe'),
  ];
  return paths.find(file => fs.existsSync(file)) || 'makensis.exe';
}

export function createInstaller(payload, staging, version) {
  const cleanup = path.join(staging, 'cleanup.nsh');
  const instructions = ['!macro RemovePayload directory'];
  function visit(directory) {
    for (const item of fs.readdirSync(directory, {withFileTypes:true})) {
      const file = path.join(directory, item.name);
      if (item.isDirectory()) visit(file);
      const relative = path.relative(payload, file).replaceAll('$', () => '$$');
      const command = item.isDirectory() ? 'RMDir' : 'Delete';
      instructions.push('  ' + command + ' "${directory}\\' + relative + '"');
    }
  }
  visit(payload);
  instructions.push('  Delete "${directory}\\卸载.exe"', '  RMDir "${directory}"', '!macroend');
  fs.writeFileSync(cleanup, '\uFEFF' + instructions.join('\r\n'));
  const installer = path.join(staging, `皮皮猫浏览器_${version}.exe`);
  execFileSync(nsisCompiler(), ['/V2', '/INPUTCHARSET', 'UTF8', '/DVERSION=' + version,
    '/DPAYLOAD=' + payload, '/DCLEANUP=' + cleanup, '/DTARGET=' + installer,
    path.resolve('scripts/windows-installer.nsi')], {stdio:'inherit'});
  return installer;
}

export function publishInstallers(installer, version, formal) {
  const variant = formal ? 'release' : 'candidate';
  const apkDir = path.resolve('android/app/build/outputs/apk', variant);
  const metadata = JSON.parse(fs.readFileSync(path.join(apkDir, 'output-metadata.json'), 'utf8'));
  const [apk] = metadata.elements;
  if (metadata.elements.length !== 1 || apk.versionName !== version ||
      metadata.applicationId !== 'cn.woodhxxy.pipimao' || metadata.variantName !== variant ||
      apk.outputFile !== `app-${variant}.apk`) throw Error('APK 版本、签名构建变体或应用标识不匹配');
  const dest = path.resolve('release', formal ? '正式安装包' : '候选安装包');
  fs.mkdirSync(dest, {recursive:true});
  const stage = fs.mkdtempSync(path.join(dest, '.publish-'));
  const lock = path.join(dest, '.publishing');
  const saved = [], published = [];
  const pair = [[installer, '.exe'], [path.join(apkDir, apk.outputFile), '.apk']];
  const names = pair.map(([,ext]) => `皮皮猫浏览器_${version}${ext}`);
  try {
    for (const [index, [source]] of pair.entries()) fs.copyFileSync(source, path.join(stage, names[index]));
    fs.mkdirSync(lock);
    try {
      for (const name of names) {
        const target = path.join(dest, name);
        if (fs.existsSync(target)) {
          fs.renameSync(target, path.join(stage, name + '.previous'));
          saved.push(name);
        }
        fs.renameSync(path.join(stage, name), target);
        published.push(target);
      }
    } catch (error) {
      for (const file of published) fs.unlinkSync(file);
      for (const name of saved) fs.renameSync(path.join(stage, name + '.previous'), path.join(dest, name));
      throw error;
    } finally { fs.rmdirSync(lock); }
  } finally {
    if (!saved.some(name => fs.existsSync(path.join(stage, name + '.previous'))) || published.length === 2)
      fs.rmSync(stage, {recursive:true, force:true});
  }
  console.log('安装包已生成\n' + published.join('\n'));
}

