import {unzipSync} from 'fflate';
import {legacyPath} from './legacy-bundle.ts';
import type {LegacySourceFile} from './legacy-bundle.ts';
export function decodeLegacyUpload(name:string,bytes:Uint8Array):LegacySourceFile[]{
  if(bytes.length>4*1024*1024)throw Error('上传文件不能超过4 MiB');
  const decode=(data:Uint8Array)=>new TextDecoder('utf-8',{fatal:true}).decode(data).replace(/^\uFEFF/,'');
  if(/\.zip$/i.test(name)){
    // Reject encryption flags; this importer only handles ordinary ZIP compression.
    for(let i=0;i+10<bytes.length;i++)if(bytes[i]===0x50&&bytes[i+1]===0x4b&&bytes[i+2]===1&&bytes[i+3]===2){if((bytes[i+8]&1)!==0)throw Error('不能读取加密ZIP，请提供未加密的明文导出');}
    let total=0,count=0;
    const entries=unzipSync(bytes,{filter:entry=>{
      const path=legacyPath(entry.name);if(entry.name.endsWith('/'))return false;
      if(/\.zdp$/i.test(path))throw Error('ZIP中含受保护插件包，需要作者提供明文.zdjs');
      if(!/\.(?:zds|json|txt|js|zdjs)$/i.test(path))return false;
      if(++count>32||entry.originalSize>(/\.(?:js|zdjs)$/i.test(path)?256*1024:1024*1024)||(total+=entry.originalSize)>4*1024*1024)throw Error('ZIP展开超过32文件/4 MiB限制');return true;
    }});
    return Object.entries(entries).map(([path,data])=>({name:legacyPath(path),text:decode(data)}));
  }
  if(!/\.(?:zds|json|txt|js|zdjs)$/i.test(name))throw Error('请选择明文 .zds/.json/.txt/.zdjs/.js 或未加密ZIP；不解密受保护文件包');
  return [{name:legacyPath(name),text:decode(bytes)}];
}
