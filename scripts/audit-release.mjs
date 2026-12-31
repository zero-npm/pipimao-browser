import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'fflate';

const isMap = name => /\.map$/i.test(name);
const isText = name => /\.(?:[cm]?js|css|html?|json)$/i.test(name);

export function checkFile(name, bytes) {
  if(isMap(name)) throw Error('发布包含源码映射文件：'+name);
  if(isText(name) && /(?:\/\/|\/\*)\s*[#@]\s*sourceMappingURL\s*=\s*data:/i.test(Buffer.from(bytes).toString('utf8')))
    throw Error('发布包含内联源码映射：'+name);
}

export function auditZip(file, include = () => false) {
  const contents=unzipSync(fs.readFileSync(file),{filter:entry=>{
    if(isMap(entry.name))throw Error('发布包含源码映射文件：'+entry.name);
    return isText(entry.name) || include(entry.name.replaceAll('\\','/'));
  }});
  for(const [name,bytes] of Object.entries(contents))checkFile(name,bytes);
  return Object.fromEntries(Object.entries(contents).map(([name,bytes])=>[name.replaceAll('\\','/'),bytes]));
}

if(process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const target=path.resolve(process.argv[2]);
  const files=fs.statSync(target).isDirectory()
    ? fs.readdirSync(target).filter(n=>n.endsWith('.apk')).map(n=>path.join(target,n)) : [target];
  if(!files.length)throw Error('没有找到待检查的 APK');
  for(const file of files){auditZip(file);console.log('已检查最终归档中的源码映射：'+file);}
}
