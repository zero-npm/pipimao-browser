import fs from 'node:fs/promises';
import {build,transform} from 'esbuild';
import {createHash} from 'node:crypto';
import path from 'node:path';
const root='android/app/build/generated/pipimao-assets';
const iconDir='android/app/build/generated/pipimao-res/drawable-nodpi';
await fs.mkdir(iconDir,{recursive:true});
await fs.copyFile('src/renderer/public/pipimao.png',iconDir+'/pipimao.png');
const profileRoot='android/app/build/generated/profile-java/cn/woodhxxy/pipimao';
await fs.mkdir(profileRoot,{recursive:true});
let services='';
for(let index=0;index<100;index++){
  await fs.writeFile(`${profileRoot}/Profile${index}.java`,`package cn.woodhxxy.pipimao; public final class Profile${index} extends ExecutionService { @Override protected boolean profileMode(){return true;} }`);
  await fs.writeFile(`${profileRoot}/ProfilePrintActivity${index}.java`,`package cn.woodhxxy.pipimao; public final class ProfilePrintActivity${index} extends PagePrintActivity {}`);
  services+=`<service android:name=".Profile${index}" android:exported="false" android:process=":account${index}" />\n`;
  services+=`<activity android:name=".ProfilePrintActivity${index}" android:exported="false" android:process=":account${index}" android:theme="@android:style/Theme.Translucent.NoTitleBar" android:excludeFromRecents="true" android:configChanges="orientation|screenSize|keyboardHidden" />\n`;
}
const manifest=await fs.readFile('android/app/src/main/AndroidManifest.xml','utf8');
await fs.writeFile('android/app/build/generated/profile-AndroidManifest.xml',manifest.replace('</application>',services+'</application>'));
await fs.mkdir(root,{recursive:true});
if(await fs.realpath(root)!==path.resolve(root))throw Error('Unexpected Android build output path');
// Stale indexed assets from an older build must not be included in the APK.
for(const dir of ['runtime','ui'])await fs.rm(path.join(root,dir),{recursive:true,force:true});
await fs.mkdir(root+'/runtime',{recursive:true});
await build({entryPoints:['src/platforms/android/recorder-entry.ts'],outfile:root+'/runtime/recorder.js',bundle:true,minify:true,platform:'browser',format:'iife',target:'chrome83'});
await build({entryPoints:['src/platforms/android/legacy-page.ts'],outfile:root+'/runtime/legacy-page.js',bundle:true,minify:true,platform:'browser',format:'iife',target:'chrome83'});
await fs.cp('dist-renderer',root+'/ui',{recursive:true});
// Same renderer source and styles; only JavaScript syntax is lowered for old WebView.
for(const name of await fs.readdir('dist-renderer/assets'))if(name.endsWith('.js')){
  const result=await transform(await fs.readFile('dist-renderer/assets/'+name,'utf8'),{target:'chrome83',format:'esm',minify:true});
  await fs.writeFile(root+'/ui/assets/'+name,result.code);
}
await fs.copyFile('src/platforms/android/compat.js',root+'/ui/compat.js');
await build({entryPoints:['src/platforms/android/ui-bridge.ts'],outfile:root+'/ui/android-bridge.js',bundle:true,minify:true,platform:'browser',format:'iife',target:'chrome83'});
const index=await fs.readFile('dist-renderer/index.html','utf8');
await fs.writeFile(root+'/ui/index.html',index.replace('<head>','<head><script src="./compat.js"></script><script src="./android-bridge.js"></script>'));
await build({entryPoints:['src/platforms/android/runtime.ts'],outfile:root+'/runtime/runtime.js',bundle:true,minify:true,platform:'browser',format:'iife',target:'chrome83',
  inject:['src/platforms/android/buffer.ts'],alias:{buffer:'buffer/',stream:'./src/platforms/android/no-stream.ts'},metafile:true}).then(result=>fs.writeFile('android/app/build/runtime-meta.json',JSON.stringify(result.metafile,null,2)));
await build({entryPoints:['src/platforms/android/window-navigation.ts'],outfile:root+'/runtime/window-navigation.js',bundle:true,minify:true,format:'iife',target:'chrome83'});
await fs.copyFile('src/platforms/android/bootstrap.js',root+'/runtime/bootstrap.js');
await fs.copyFile('src/platforms/android/compat.js',root+'/runtime/compat.js');
await fs.writeFile(root+'/runtime/index.html','<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; img-src data:"><script src="compat.js"></script><script src="bootstrap.js"></script><script src="runtime.js"></script></head><body></body></html>');
const files=(await fs.readdir('dist-renderer/assets')).sort(),hashes={},packaged={};
for(const name of files){hashes[name]=createHash('sha256').update(await fs.readFile('dist-renderer/assets/'+name)).digest('hex');packaged[name]=createHash('sha256').update(await fs.readFile(root+'/ui/assets/'+name)).digest('hex');}
await fs.writeFile(root+'/ui-source.json',JSON.stringify({uiEntry:'src/renderer/main.tsx',sourceAssets:hashes,packagedAssets:packaged,syntaxTarget:'chrome83'},null,2));
console.log('Android assets built from the original UI and shared local execution core; functional verification is separate.');
