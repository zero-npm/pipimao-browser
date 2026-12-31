import {convertLegacyText} from './legacy-import.ts';
import type {LegacyIssue,LegacyOptions} from './legacy-import.ts';
import {mapScriptReferences,serializeScriptFile} from './script-files.ts';
import type {ScriptConfig} from './scripts.ts';
export interface LegacySourceFile {name:string;text:string}
export interface LegacyImportInput {tabId:string;base:ScriptConfig;entry:string;files:LegacySourceFile[];options?:LegacyOptions}
export interface LegacyBundle {entry:string;config:ScriptConfig|null;files:LegacySourceFile[];issues:LegacyIssue[]}
export const legacyFilePrefix='pipimao-import://';
export function legacyPath(value:string):string {
  if(typeof value!=='string'||value.length>1024||/[\u0000-\u001f\u007f]/.test(value)||/^(?:[A-Za-z]:|\/)/.test(value))throw Error('文件名必须为安全的相对路径');
  const segments=value.replaceAll('\\','/').split('/'),out:string[]=[];
  for(const part of segments){if(!part||part==='.')continue;if(part==='..'){if(!out.length)throw Error('文件路径越过所选目录');out.pop();}else if(!/[<>:"|?*]/.test(part)&&!/[. ]$/.test(part)&&!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))out.push(part);else throw Error('文件名含跨端不支持的字符');}
  if(!out.length)throw Error('文件名为空');return out.join('/');
}
export function prepareLegacyBundle(input:Pick<LegacyImportInput,'entry'|'files'|'options'>):LegacyBundle {
  if(!Array.isArray(input.files)||input.files.length<1||input.files.length>32)throw Error('一次请选择1–32个脚本/插件文件');
  const sources=new Map<string,LegacySourceFile>();let size=0;
  for(const file of input.files){const name=legacyPath(file.name),key=name.toLowerCase();if(sources.has(key))throw Error('文件名重复：'+name);if(typeof file.text!=='string')throw Error('文件须为明文');const n=new TextEncoder().encode(file.text).length;size+=n;if(n>(/\.(?:js|zdjs)$/i.test(name)?256*1024:1024*1024)||size>4*1024*1024)throw Error('文件或合计大小超过导入限制');sources.set(key,{name,text:file.text});}
  const entry=legacyPath(input.entry),issues:LegacyIssue[]=[],output=new Map<string,LegacySourceFile>(),finished=new Map<string,string>(),visiting=new Set<string>();let convertedCount=0;
  const add=(name:string,text:string)=>{if(output.has(name.toLowerCase()))throw Error('转换文件名冲突');output.set(name.toLowerCase(),{name,text});if(output.size>32)throw Error('转换后文件数超过32个');};
  function resolve(from:string,value:string):LegacySourceFile {
    const normalized=value.replaceAll('\\','/');let candidate='';
    try{candidate=legacyPath(from.slice(0,from.lastIndexOf('/')+1)+normalized);}catch{}
    const exact=sources.get(candidate.toLowerCase());if(exact)return exact;
    const base=normalized.split('/').pop()?.toLowerCase(),matches=[...sources.values()].filter(f=>f.name.split('/').pop()?.toLowerCase()===base);
    if(matches.length!==1)throw Error('找不到唯一依赖文件：'+value+'；请将依赖文件一并选择，或使用保留目录结构的ZIP');
    issues.push({path:from,message:'旧设备路径 '+value+' 已明确映射到所选文件 '+matches[0].name,level:'warning'});return matches[0];
  }
  function visit(source:LegacySourceFile):string {
    const key=source.name.toLowerCase();if(finished.has(key))return finished.get(key)!;
    if(visiting.has(key))throw Error('脚本存在循环文件引用：'+source.name);
    if(/\.zdp$/i.test(source.name))throw Error('受保护插件包不能转换，需要明文.zdjs');
    if(/\.(js|zdjs)$/i.test(source.name)){add(source.name,source.text);finished.set(key,source.name);return source.name;}
    visiting.add(key);
    const converted=convertLegacyText(source.text,input.options);issues.push(...converted.issues.map(i=>({...i,path:source.name+':'+i.path})));
    if(!converted.config){visiting.delete(key);return '';}
    const outName=source.name+'.ppm.json',virtualNames=new Map(Object.keys(converted.files).map(n=>[n,source.name+'.parts/'+n.replace('__converted__/','')]));
    const translate=(config:ScriptConfig)=>mapScriptReferences(config,value=>{
      if(!value)return value;
      const local=virtualNames.get(value);if(local)return legacyFilePrefix+local;
      const linked=resolve(source.name,value);return legacyFilePrefix+visit(linked);
    });
    for(const [name,config] of Object.entries(converted.files))add(virtualNames.get(name)!,serializeScriptFile(translate(config),name));
    add(outName,serializeScriptFile(translate(converted.config),source.name));convertedCount++;
    visiting.delete(key);finished.set(key,outName);return outName;
  }
  let outEntry='',config:ScriptConfig|null=null;
  try{
    const source=sources.get(entry.toLowerCase());if(!source)throw Error('请选择主脚本文件');if(/\.(?:js|zdjs)$/i.test(source.name))throw Error('插件文件请在“执行插件”项中选择，不能作为脚本集导入');
    outEntry=visit(source);if(outEntry)config=JSON.parse(output.get(outEntry.toLowerCase())!.text).config;
    if(convertedCount>32)throw Error('依赖脚本过多');
    const total=[...output.values()].reduce((n,f)=>n+new TextEncoder().encode(f.text).length,0);if(total>4*1024*1024)throw Error('转换结果超过4 MiB');
  }catch(error){issues.push({path:entry,message:(error as Error).message,level:'error'});}
  if(issues.some(i=>i.level==='error'))config=null;
  return {entry:outEntry,config,files:[...output.values()],issues};
}
export function rebaseLegacyConfig(config:ScriptConfig,root:string):ScriptConfig {
  return mapScriptReferences(config,value=>{if(!value)return value;if(!value.startsWith(legacyFilePrefix))throw Error('转换结果包含未授权的文件引用');return root.replace(/[\\/]$/,'')+'/'+legacyPath(value.slice(legacyFilePrefix.length));});
}
