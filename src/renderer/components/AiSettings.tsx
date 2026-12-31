import {useEffect,useState} from 'react';
import {createDefaultScriptConfig} from '../../shared/scripts.ts';
export function AiSettings(){
  const [endpoint,setEndpoint]=useState(''),[model,setModel]=useState(''),[key,setKey]=useState('');
  const [ready,setReady]=useState(false);
  const [hasKey,setHasKey]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  useEffect(()=>{let active=true;window.pipimao.aiConfiguration().then(v=>{if(active){setEndpoint(v.endpoint);setModel(v.model);setHasKey(v.hasKey);setReady(true);}}).catch(e=>{if(active){setMessage(e.message);setReady(true);}});return()=>{active=false;};},[]);
  async function save(clear=false){
    setBusy(true);setMessage('');
    try{const v=await window.pipimao.aiConfigure({endpoint,model,...(clear?{apiKey:''}:key?{apiKey:key}:{})});setEndpoint(v.endpoint);setModel(v.model);setHasKey(v.hasKey);setKey('');setMessage(clear?'API Key 已删除':'AI 配置已保存');}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  async function test(){
    setBusy(true);setMessage('');
    try{
      await window.pipimao.aiAnalyze({id:crypto.randomUUID(),prompt:'测试接口连接，仅返回 JSON 对象，analysis 为连接成功，config 为 null。',config:createDefaultScriptConfig(),logs:[]});
      setMessage('连接成功，模型已返回文本');
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  return <section className="ai-settings">
    <h3>AI 脚本助手</h3>
    <p>使用你配置的 OpenAI 兼容接口分析脚本。保存后可在脚本抽屉打开 AI 助手。</p>
    <label className="setting-row"><span>API 地址</span><input aria-label="AI API 地址" disabled={!ready||busy} value={endpoint} placeholder="https://服务地址/v1" onChange={e=>setEndpoint(e.target.value)}/></label>
    <label className="setting-row"><span>API Key</span><input aria-label="AI API Key" disabled={!ready||busy} type="password" autoComplete="new-password" value={key} placeholder={hasKey?'已保存，留空保留':'填写 API Key'} onChange={e=>setKey(e.target.value)}/></label>
    <label className="setting-row"><span>模型名称</span><input aria-label="AI 模型名称" disabled={!ready||busy} value={model} placeholder="填写服务支持的模型名称" onChange={e=>setModel(e.target.value)}/></label>
    {endpoint.trim().startsWith('http:')&&<p>当前地址使用 HTTP，API Key 和请求内容会以明文传输。</p>}
    <div className="ai-actions"><button disabled={!ready||busy} onClick={()=>void save()}>保存 AI 配置</button><button disabled={!ready||busy||!hasKey} onClick={()=>void test()}>测试已保存的连接</button><button disabled={!ready||busy||!hasKey} onClick={()=>void save(true)}>删除 API Key</button></div>
    <p role="status">{busy?'正在处理…':message}</p>
  </section>;
}
