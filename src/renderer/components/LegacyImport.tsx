import {useEffect,useMemo,useRef,useState} from 'react';
import type {ScriptConfig} from '../../shared/scripts';
import {prepareLegacyBundle} from '../../shared/legacy-bundle';
import type {LegacySourceFile} from '../../shared/legacy-bundle';
import {decodeLegacyUpload} from '../../shared/legacy-upload';
import {ScriptEditor} from './ScriptEditor';
export function LegacyImport({tabId,base,onClose,onApplied}:{tabId:string;base:ScriptConfig;onClose:()=>void;onApplied:(config:ScriptConfig,name:string)=>void}){
  const [files,setFiles]=useState<LegacySourceFile[]>([]),[entry,setEntry]=useState(''),[capInfinite,setCapInfinite]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[reading,setReading]=useState(false);
  const [allowPluginNetwork,setAllowPluginNetwork]=useState(false),[allowPluginWindows,setAllowPluginWindows]=useState(false);
  const [picker]=useState(()=>crypto.randomUUID()),version=useRef(0),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;version.current++;};},[]);
  const converted=useMemo(()=>{try{return files.length?prepareLegacyBundle({files,entry,options:{capInfinite,allowPluginNetwork,allowPluginWindows}}):null;}catch(e){return {config:null,files:[],entry:'',issues:[{path:'文件',message:(e as Error).message,level:'error' as const}]};}},[files,entry,capInfinite,allowPluginNetwork,allowPluginWindows]);
  return <ScriptEditor title="导入参考脚本并转换" returnFocus={null} busy={busy||reading} error={error} onCancel={onClose} onSave={async()=>{
    if(reading||!converted?.config){setError('请先选择可转换的主脚本并处理错误');return;}
    setBusy(true);setError('');
    try{const result=await window.pipimao.importLegacy({tabId,base,entry,files,options:{capInfinite,allowPluginNetwork,allowPluginWindows}});if(alive.current){onApplied(result.config,result.name);onClose();}}
    catch(e){if(alive.current)setError((e as Error).message);}finally{if(alive.current)setBusy(false);}
  }}>
    <fieldset disabled={busy||reading} className="automation-step-fields">
      <label>选择主脚本及依赖文件<input type="file" multiple accept=".zds,.json,.txt,.zdjs,.js,.zip" data-script-picker={picker} data-testid="legacy-file-input" onChange={async e=>{
        const selected=Array.from(e.currentTarget.files||[]),own=++version.current;e.currentTarget.value='';setError('');setReading(true);
        try{if(selected.length>32||selected.reduce((n,f)=>n+f.size,0)>4*1024*1024)throw Error('一次最多32个文件，合计4 MiB');const loaded:LegacySourceFile[]=[];let expanded=0;for(const f of selected){for(const item of decodeLegacyUpload((f as File&{webkitRelativePath?:string}).webkitRelativePath||f.name,new Uint8Array(await f.arrayBuffer()))){expanded+=new TextEncoder().encode(item.text).length;if(loaded.length>=32||expanded>4*1024*1024)throw Error('展开文件合计不能超过32个/4 MiB');loaded.push(item);}}if(!alive.current||version.current!==own)return;setFiles(loaded);setEntry(loaded.find(f=>/\.(?:zds|json|txt)$/i.test(f.name))?.name||'');}
        catch(err){if(alive.current&&version.current===own){setFiles([]);setEntry('');setError((err as Error).message);}}finally{if(alive.current&&version.current===own)setReading(false);}
      }}/></label>
      <span className="automation-field-hint">普通ZDS逐行JSON、JSON脚本和未加密ZIP可转换。可多选依赖脚本与明文插件；原文件不改动，导入不会自动运行。加密或授权限制的包需原作者提供明文。</span>
      {!!files.length&&<label>主脚本<select data-testid="legacy-entry" value={entry} onChange={e=>setEntry(e.target.value)}>{files.filter(f=>/\.(?:zds|json|txt)$/i.test(f.name)).map(f=><option key={f.name} value={f.name}>{f.name}</option>)}</select></label>}
      <label><input type="checkbox" checked={capInfinite} onChange={e=>setCapInfinite(e.target.checked)}/>明确将旧版无限循环0改为999999轮（有限轮数）</label>
      <label><input type="checkbox" checked={allowPluginNetwork} onChange={e=>setAllowPluginNetwork(e.target.checked)}/>授权本次导入的兼容插件使用当前窗口的HTTP会话</label>
      <label><input type="checkbox" checked={allowPluginWindows} onChange={e=>setAllowPluginWindows(e.target.checked)}/>授权本次导入的兼容插件管理本应用窗口</label>
      {converted&&<><p>转换预览：{converted.config?.steps.length||0}项，{converted.files.length}个结果文件。保存后替换当前窗口脚本。</p>
        {converted.issues.map((item,i)=><p key={i} className={item.level==='error'?'automation-error':'automation-field-hint'} role={item.level==='error'?'alert':undefined}>{item.path}：{item.message}</p>)}
        {converted.config&&<details><summary>查看转换后的配置</summary><textarea readOnly aria-label="转换后的脚本" value={JSON.stringify(converted.config,null,2)}/></details>}</>}
    </fieldset>
  </ScriptEditor>;
}
