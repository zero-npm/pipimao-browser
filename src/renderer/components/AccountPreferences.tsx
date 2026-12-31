import {useEffect,useState} from 'react';
import {AccountScripts} from './AccountScripts.tsx';
import type {AccountAction,AccountStatus} from '../../core/account/preferences.ts';

const labels={search:'默认搜索引擎',restoreTabs:'启动时恢复标签',askDownload:'下载确认',ocrEnabled:'OCR 识别'};
function display(value:string|boolean){
  if(typeof value==='boolean')return value?'开':'关';
  return ({baidu:'百度',bing:'必应',google:'Google'} as Record<string,string>)[value] ?? value;
}

export function AccountPreferences(){
  const [state,setState]=useState<AccountStatus|null>(null);
  const [username,setUsername]=useState(''),[password,setPassword]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    const refresh=()=>window.pipimao.account('status').then(s=>{if(active)setState(s);}).catch(()=>{});
    void refresh();
    const timer=setInterval(refresh,5000);
    return ()=>{active=false;clearInterval(timer);};
  },[]);
  async function act(action:AccountAction){
    setBusy(true);setError('');
    try{
      const credentials=action==='login'||action==='register'?{username,password}:undefined;
      const result=await window.pipimao.account(action,credentials);
      setPassword('');setState(result);
    }catch(e){setError((e as Error).message);await window.pipimao.account('status').then(setState).catch(()=>{});}
    finally{setBusy(false);}
  }
  return <section className="settings-section" aria-label={state?.deviceOnly?'账号与本地数据':'账号与同步'}>
    <h2>{state?.deviceOnly?'账号与本地数据':'账号与同步'}</h2>
    <div className="setting-row"><span>{state?.username ?? '游客模式'}<small>{state?.deviceOnly?'脚本、设置、书签、历史和窗口配置保存在此设备。':!state?'':'同步历史、书签和四项浏览偏好。账号脚本库可保存脚本和窗口模板。链接支持分页和语言参数，含其他查询参数、片段或会话参数的记录仅在本机保存。'}</small></span></div>
    {state && !state.managed && !state.username && <>
      <label className="setting-row"><span>用户名</span><input autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)}/></label>
      <label className="setting-row"><span>账号密码</span><input type="password" autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)}/></label>
      <div className="setting-row"><button type="button" disabled={busy||!username||!password} onClick={()=>void act('login')}>登录账号</button>
        <button type="button" disabled={busy||!username||!password} onClick={()=>void act('register')}>注册账号</button></div>
    </>}
    {state && (state.username||state.managed) && <div className="setting-row">
      {!state.deviceOnly && <button type="button" disabled={busy} onClick={()=>void act('sync')}>立即同步</button>}
      {!state.managed && <button type="button" disabled={busy} onClick={()=>void act('logout')}>退出账号</button>}
    </div>}
    {state?.differences.map(({key,local,cloud})=><div key={key} className="setting-row"><span>{labels[key]}<small>本机 {display(local)}　云端 {display(cloud)}</small></span></div>)}
    {state?.bookmarkConflicts.map(({id,local,cloud})=><div key={id} className="setting-row"><span>书签冲突<small>本机 {local?`${local.title} · ${local.url}`:'已删除'}</small><small>云端 {cloud?`${cloud.title} · ${cloud.url}`:'已删除'}</small></span></div>)}
    {state && (state.conflicts.length>0 || state.bookmarkConflicts.length>0) ? <div className="setting-row">
      <button disabled={busy} onClick={()=>void act('local')}>冲突项保留本机值</button>
      <button disabled={busy} onClick={()=>void act('cloud')}>冲突项使用云端值</button>
    </div>:null}
    {state?.scriptOwner && <AccountScripts key={state.scriptOwner} account={state} onChange={setState}/>}
    <small role="status">{error || (state?.managed && !state.username?'请使用远程入口登录后同步':state?.message)}</small>
  </section>;
}
