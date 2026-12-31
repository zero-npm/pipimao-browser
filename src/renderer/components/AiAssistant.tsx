import {useEffect,useRef,useState} from 'react';
import type {BrowserState} from '../../shared/types.ts';
import type {ScriptConfig} from '../../shared/scripts.ts';
import {aiContext} from '../../core/ai-assistant.ts';
import type {AiAnalysisResult} from '../../core/ai-assistant.ts';

export function AiAssistant({state,getConfig,apply,locked}:{state:BrowserState;getConfig:()=>ScriptConfig;apply:(config:ScriptConfig)=>Promise<void>;locked:boolean}){
  const [open,setOpen]=useState(false),[prompt,setPrompt]=useState(''),[logs,setLogs]=useState(true);
  const [busy,setBusy]=useState(false),[result,setResult]=useState<AiAnalysisResult|null>(null),[message,setMessage]=useState(''),[confirm,setConfirm]=useState(false);
  const job=useRef(''),basis=useRef(''),latest=useRef({state,getConfig,apply,locked});
  latest.current={state,getConfig,apply,locked};
  useEffect(()=>()=>{if(job.current){void window.pipimao.aiCancel(job.current);job.current='';}},[]);
  function input(){return {id:crypto.randomUUID(),prompt,config:getConfig(),logs:logs?(state.script.run?.logs||[]).slice(-20).map(l=>l.level+' '+l.message):[]};}
  let preview='';
  try{preview=JSON.stringify(aiContext(input()),null,2);}catch(e){preview=(e as Error).message;}
  async function analyze(){
    setBusy(true);setResult(null);setMessage('');setConfirm(false);
    let id='';
    try{
      const request=input();id=request.id;job.current=id;basis.current=JSON.stringify(request.config);
      const response=await window.pipimao.aiAnalyze(request);
      if(job.current===id)setResult(response);
    }catch(e){if(job.current===id)setMessage((e as Error).message);}
    finally{if(job.current===id){job.current='';setBusy(false);}}
  }
  function cancel(){const id=job.current;job.current='';setBusy(false);setMessage('已取消');if(id)void window.pipimao.aiCancel(id);}
  async function accept(){
    if(!result?.config)return;
    try{
      const current=latest.current;
      if(current.locked)throw Error('请先停止脚本或结束录制');
      if(JSON.stringify(current.getConfig())!==basis.current)throw Error('当前脚本已修改，请重新分析后应用');
      await window.pipimao.aiApply({tabId:current.state.activeId,base:current.getConfig(),config:result.config});await current.apply(result.config);setMessage('建议已写入当前脚本，可检查后手动运行');setConfirm(false);setResult(null);
    }catch(e){setMessage((e as Error).message);}
  }
  return <section className="ai-assistant">
    <button className="ai-toggle icon-button" aria-label="AI 配置与调试" title="AI 配置与调试" aria-expanded={open} onClick={()=>setOpen(!open)}>AI</button>
    {open&&<div className="ai-body"><div className="ai-panel-heading"><strong>AI 配置与调试</strong><button onClick={()=>setOpen(false)}>关闭</button></div>
      <label>描述操作流程或遇到的问题<textarea aria-label="AI 需求或问题" maxLength={6000} rows={3} value={prompt} placeholder="例如：点击历练，等待金币出现后领取奖励。可粘贴相关网页文字。" onChange={e=>setPrompt(e.target.value)}/></label>
      <label className="ai-check"><input type="checkbox" checked={logs} onChange={e=>setLogs(e.target.checked)}/>附带最近20条运行日志</label>
      <p>点击分析会向已配置的 AI 服务发送需求、当前脚本和所选日志。</p>
      <details><summary>查看将发送的内容</summary><pre>{preview}</pre></details>
      <div className="ai-actions"><button disabled={busy||!prompt.trim()} onClick={()=>void analyze()}>分析并给出建议</button>{busy&&<button onClick={cancel}>取消分析</button>}</div>
      {busy&&<p role="status">正在分析…</p>}
      {result&&<><div className="ai-result">{result.analysis}</div>{result.warning&&<p role="alert">{result.warning}</p>}
      {result.config&&<><details><summary>查看建议脚本，共{result.config.steps.length}项</summary><pre>{JSON.stringify(aiContext({id:'preview',prompt:'',config:result.config,logs:[]}).config,null,2)}</pre></details>
      <button disabled={locked} onClick={()=>confirm?void accept():setConfirm(true)}>{confirm?'确认替换当前脚本':'应用建议到当前脚本'}</button>{confirm&&<button onClick={()=>setConfirm(false)}>保留当前脚本</button>}</>}</>}
      {message&&<p role="status">{message}</p>}
    </div>}
  </section>;
}
