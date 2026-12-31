import {useState} from 'react';
import type {AccountStatus} from '../../core/account/preferences.ts';
import type {ScriptCommand} from '../../core/account/script-library.ts';

export function AccountScripts({account,onChange}:{account:AccountStatus;onChange:(status:AccountStatus)=>void}){
  const [name,setName]=useState(''),[selection,select]=useState('');
  const [busy,setBusy]=useState(false),[message,setMessage]=useState(''),[deleting,setDeleting]=useState(false);
  const current=account.scripts.find(item=>item.id===selection);
  async function act(action:ScriptCommand['action']){
    const saving=action==='save'||action==='save-window';
    if(!account.scriptOwner || (!saving && !current))return;
    const owner=account.scriptOwner;
    setBusy(true);setMessage('');
    try{
      const status=await window.pipimao.accountScript(saving?{owner,action,name:name.trim()}:{owner,action,id:current!.id});
      onChange(status);
      if(saving){setName('');select(status.scripts[0]?.id ?? '');setMessage(action==='save-window'?'窗口模板已保存':'版本已保存');}
      else if(action==='open-window')setMessage('已添加独立窗口，可在标签页中打开');
      else if(action==='load')setMessage('已载入当前窗口，可在脚本抽屉查看');
      else{select('');setMessage('版本已移除');}
    }catch(error){setMessage((error as Error).message);}
    finally{setBusy(false);setDeleting(false);}
  }
  return <details className="account-scripts">
    <summary>{account.deviceOnly?'本机脚本库':'账号脚本库'}（{account.scripts.length}）</summary>
    <label className="setting-row"><span>版本名称</span><input maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
    <div className="setting-row"><button disabled={busy||!name.trim()} onClick={()=>void act('save')}>保存当前窗口为新版本</button>
      <button disabled={busy||!name.trim()} onClick={()=>void act('save-window')}>保存为窗口模板</button></div>
    {account.scripts.length>0 && <>
      <label className="setting-row"><span>已保存版本</span><select value={current?.id ?? ''} onChange={e=>{select(e.target.value);setDeleting(false);setMessage('');}}>
        <option value="">选择版本</option>
        {account.scripts.map(item=><option key={item.id} value={item.id}>{item.name}{item.hasWindow?'（窗口模板）':''} · {item.steps} 项 · {new Date(item.time).toLocaleString()}</option>)}
      </select></label>
      {current?.hasWindow && <div className="setting-row"><button disabled={busy} onClick={()=>void act('open-window')}>从模板添加独立窗口</button></div>}
      <div className="setting-row">
        <button disabled={busy||!current} onClick={()=>void act('load')}>替换当前窗口配置</button>
        <button disabled={busy||!current} onClick={()=>deleting?void act('remove'):setDeleting(true)}>{deleting?'确认删除版本':'删除版本'}</button>
        {deleting && <button onClick={()=>setDeleting(false)}>取消</button>}
      </div>
    </>}
    <small role="status">{[message,account.scriptsPending?'有版本操作等待同步':''].filter(Boolean).join(' · ')}</small>
  </details>;
}
