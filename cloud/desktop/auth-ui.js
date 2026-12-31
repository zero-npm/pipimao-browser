export function setupAuth({enter,leave}){
  const overlay=document.querySelector('#auth'),form=document.querySelector('#auth-form'),error=document.querySelector('#auth-error'),account=document.querySelector('#account'),name=form.elements.username,pass=form.elements.password;
  let current=null,mode='login',busy=false,revision=0;
  async function api(action,data){const r=await fetch('/api/auth/'+action,{method:data?'POST':'GET',headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});const result=await r.json();if(!r.ok)throw Error(result.error||'操作未完成');return result.identity;}
  function setMode(next){mode=next;error.textContent='';form.hidden=next==='account';document.querySelector('#auth-actions').hidden=next!=='account';document.querySelector('#auth-tabs').hidden=next==='account';document.querySelector('#guest').hidden=!!current;document.querySelector('#auth-cancel').hidden=!current?.ready;document.querySelector('#auth-title').textContent=next==='account'?current.username:'欢迎来到皮皮猫';document.querySelector('#auth-description').textContent=next==='account'?(current.ready?'你的账号已绑定独立环境，换设备登录也会回到这里。':current.activation==='suspended'?'远程授权已停用，请联系管理员。':'输入激活码后为当前账号分配独立窗口。'):current?.kind==='guest'?'注册或登录后，即可使用激活码开通远程窗口。':'登录后回到自己的环境，也可以先以游客身份体验。';document.querySelector('#activation').hidden=next!=='account'||current?.activation!=='required';
    document.querySelector('#auth-retry').hidden=!current?.ready;
    document.querySelector('#auth-submit').textContent=next==='register'?'注册并进入':'登录';pass.autocomplete=next==='register'?'new-password':'current-password';pass.minLength=next==='register'?15:1;document.querySelector('#password-hint').hidden=next!=='register';for(const tab of document.querySelectorAll('[data-auth-mode]')){tab.classList.toggle('selected',tab.dataset.authMode===next);tab.setAttribute('aria-selected',String(tab.dataset.authMode===next));}}
  function show(next){revision++;leave();overlay.hidden=false;setMode(next||'login');}
  function render(identity){current=identity;account.hidden=!identity;account.textContent=identity?.kind==='guest'?'游客 · 登录':identity?.username||'';document.querySelector('.guest-note').hidden=identity?.kind==='user';if(identity?.ready){overlay.hidden=true;enter();}else{show(identity?.kind==='user'?'account':identity?.kind==='guest'?'register':'login');}}
  function broadcast(){localStorage.setItem('pipimao-identity-change',Date.now()+':'+Math.random());}
  async function action(kind,data={}){if(busy)return;revision++;busy=true;for(const button of overlay.querySelectorAll('button'))button.disabled=true;error.textContent='';try{const identity=await api(kind,data);pass.value='';broadcast();render(identity);}catch(e){error.textContent=e.message;}finally{busy=false;for(const button of overlay.querySelectorAll('button'))button.disabled=false;}}
  async function refresh({reconnect=false}={}){const before=revision;if(reconnect&&!overlay.hidden)return;try{const identity=await api('me');if(before===revision)render(identity);}catch(e){if(before!==revision)return;if(reconnect&&current?.ready&&overlay.hidden)throw e;show('login');error.textContent=e.message;}}
  for(const tab of document.querySelectorAll('[data-auth-mode]'))tab.addEventListener('click',()=>setMode(tab.dataset.authMode));
  form.addEventListener('submit',e=>{e.preventDefault();void action(mode,{username:name.value,password:pass.value});});
  document.querySelector('#activation').addEventListener('submit',e=>{
    e.preventDefault();const field=e.currentTarget.elements.code;const code=field.value;field.value='';
    void action('activate',{code});
  });
  document.querySelector('#guest').addEventListener('click',()=>void action('guest'));
  document.querySelector('#logout').addEventListener('click',()=>void action('logout'));
  document.querySelector('#auth-retry').addEventListener('click',async()=>{try{const r=await fetch('/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const value=await r.json();if(!r.ok)throw Error(value.error);render(value.identity);}catch(e){error.textContent=e.message;}});
  document.querySelector('#auth-cancel').addEventListener('click',()=>render(current));
  account.addEventListener('click',()=>show(current?.kind==='user'?'account':'register'));
  window.addEventListener('storage',e=>{if(e.key==='pipimao-identity-change')void refresh();});
  return{refresh};
}
