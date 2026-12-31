import {promotionRows} from '/promotion-layout.mjs';
const el = (id) => document.getElementById(id);
let state = null;
async function api(route, data) {
  const response = await fetch(
    "/api/admin/" + route,
    data === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        },
  );
  const value = await response.json();
  if (!response.ok) {
    if (response.status === 401) show(false);
    throw Error(value.error || "管理请求失败");
  }
  return value;
}
function show(signed) {
  el("login").hidden = signed;
  el("dashboard").hidden = !signed;
  el("signout").hidden = !signed;
  if (!signed) {
    state = null;
    el("issued").value = "";
    el("new-codes").hidden = true;
    el("codes").replaceChildren();
    el("users").replaceChildren();
    el("ad-rows").replaceChildren();
    if(el("ad-editor").open)el("ad-editor").close();
  }
}
function tr(parent, values) {
  const row = parent.insertRow();
  for (const value of values) row.insertCell().textContent = value;
  return row;
}
function windowTotals(plan){
  return '在线 '+plan.online+' / 配额 '+plan.deadlines.length+'，运行 '+plan.running+'，暂停 '+plan.paused+
    (plan.unreported?'，状态未上报 '+plan.unreported:'');
}
function render() {
  if (!state) return;
  renderAds();
  el("active").textContent = state.active + " / " + state.limit;
  el("available").textContent = Math.max(
    0,
    Math.min(
      state.limit - state.active - state.stopping,
      state.slots - state.reserved,
    ),
  );
  el("reserved").textContent = state.reserved + " / " + state.slots;
  const limit = el("quota").elements.limit;
  limit.max = state.slots;
  limit.value = state.limit;
  const q = el("search").value.trim().toLowerCase();
  el("codes").replaceChildren();
  for (const code of state.codes.filter((c) =>
    [c.hint, c.owner, c.designated].some((v) => v?.toLowerCase().includes(q)),
  )) {
    const status = code.stopPending
      ? "正在停止脚本"
      : code.disabled
        ? "已停用"
        : code.owner
          ? "已绑定"
          : "可使用";
    const row = tr(el("codes"), [
      code.hint,
      status,
      code.owner || code.designated || "—",
      code.boundAt ? new Date(code.boundAt).toLocaleString() : "—",
    ]);
    const button = document.createElement("button");
    button.textContent = code.disabled ? "恢复" : "停用";
    button.disabled = code.stopPending;
    button.onclick = () =>
      run(button, async () => {
        await api("status", { id: code.id, disabled: !code.disabled });
        await load();
      });
    row.insertCell().append(button);
  }
  if (!el("codes").rows.length) tr(el("codes"), ["暂无匹配激活码"]);
  el("users").replaceChildren();
  for (const user of state.users.filter((u) =>
    u.username.toLowerCase().includes(q),
  ))
    {
      const row = tr(el("users"), [user.username, user.activation, user.slot || "—"]);
      for(const platform of ['windows','android','remote']){
        const plan=user.windows[platform],cell=row.insertCell();
        cell.dataset.platform=platform;
        cell.textContent=windowTotals(plan);
      }
      const button=document.createElement('button');button.textContent='配置窗口';
      button.onclick=()=>editUser(state.users.find(current=>current.id===user.id)||user);row.insertCell().append(button);
    }
  if (!el("users").rows.length) tr(el("users"), ["暂无匹配账号"]);
}
const adForm=el('ad-form');
let draftAd;
let draftColumns=[];
async function publishAds(revision,items,rowColumns){
  const feed=await api('promotions',{revision,items,rowColumns});
  state.promotions=feed;
  renderAds();
  el('notice').textContent='首页广告已保存';
}
function editAd(index){
  const feed=state.promotions, ad=feed.items[index];
  draftAd={index,revision:feed.revision,items:[...feed.items]};
  el('ad-caption').textContent=ad?'编辑广告':'新增广告';
  adForm.elements.title.value=ad?.title||'';
  adForm.elements.url.value=ad?.url||'';
  adForm.elements.enabled.checked=ad?.enabled??true;
  el('ad-error').textContent='';
  el('ad-editor').showModal();
}
function renderAds(){
  const {revision,items}=state.promotions,table=el('ad-rows');
  draftColumns=[...(state.promotions.rowColumns||[])];
  previewAds();
  table.replaceChildren();el('ad-add').disabled=items.length>=24;
  items.forEach((ad,index)=>{
    const row=tr(table,[ad.title,ad.enabled?'已启用':'已停用']);
    const url=document.createElement('small');url.textContent=ad.url;row.cells[0].append(url);
    const actions=row.insertCell();actions.className='ad-actions';
    function button(label,work,disabled=false){
      const b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=disabled;
      b.onclick=()=>run(b,work);actions.append(b);
    }
    const save=rows=>publishAds(revision,rows);
    const reorder=offset=>{const next=[...items];[next[index],next[index+offset]]=[next[index+offset],next[index]];return save(next);};
    button('编辑',()=>editAd(index));
    button(ad.enabled?'停用':'启用',()=>save(items.map((row,i)=>i===index?{...row,enabled:!row.enabled}:row)));
    button('上移',()=>reorder(-1),index===0);
    button('下移',()=>reorder(1),index===items.length-1);
    button('删除',()=>{if(confirm('删除“'+ad.title+'”的首页广告？'))return save(items.filter((_,i)=>i!==index));});
  });
  if(!items.length)tr(table,['暂无广告']);
}
function previewAds(){
  const preview=el('ad-preview');
  const {items,columns}=state.promotions;
  const rows=promotionRows(items.filter(ad=>ad.enabled),columns,draftColumns);
  const rowCount=Math.max(1,rows.length,draftColumns.length);
  el('ad-row-add').disabled=rowCount>=24;
  el('ad-row-add').onclick=()=>{
    while(draftColumns.length<=rowCount)draftColumns.push(columns);
    previewAds();
    el('ad-row-settings').querySelectorAll('select')[rowCount]?.focus();
  };
  el('ad-row-settings').replaceChildren(...Array.from({length:rowCount},(_,i)=>{
    const label=document.createElement('label'),select=document.createElement('select');
    label.append('第 '+(i+1)+' 行',select);
    select.setAttribute('aria-label','第 '+(i+1)+' 行列数');
    for(let n=1;n<=6;n++)select.add(new Option(n+' 列',String(n)));
    select.value=String(draftColumns[i]??columns);
    select.onchange=()=>{
      while(draftColumns.length<=i)draftColumns.push(columns);
      draftColumns[i]=Number(select.value);previewAds();
      el('ad-row-settings').querySelectorAll('select')[i]?.focus();
    };
    if(i===rowCount-1 && i>=rows.length && i>0){
      const remove=document.createElement('button');remove.type='button';remove.textContent='移除末行';
      remove.onclick=()=>{draftColumns.pop();previewAds();};
      const group=document.createElement('div');group.append(label,remove);return group;
    }
    return label;
  }));
  preview.replaceChildren(...rows.map(row=>{
    const group=document.createElement('div');group.className='promotion-row';group.style.setProperty('--columns',row.columns);
    for(const ad of row.items){const cell=document.createElement('span');cell.textContent=ad.title;cell.title=ad.title;group.append(cell);}
    return group;
  }));
}
submit('ad-layout',()=>publishAds(state.promotions.revision,state.promotions.items,draftColumns));
el('ad-add').onclick=()=>editAd(-1);
el('ad-cancel').onclick=()=>el('ad-editor').close();
adForm.onsubmit=async event=>{
  event.preventDefault();
  const button=event.submitter||adForm.querySelector('button[type=submit]');
  if(button.disabled)return;button.disabled=true;
  const {index,revision,items}=draftAd,fields=adForm.elements;
  const ad={id:items[index]?.id??null,title:fields.title.value.trim(),
    url:fields.url.value.trim(),enabled:fields.enabled.checked};
  const next=[...items];if(index<0)next.push(ad);else next[index]=ad;
  try{await publishAds(revision,next);el('ad-editor').close();}
  catch(error){el('ad-error').textContent=error.message;}
  finally{button.disabled=false;}
};
let editing;
const form=el('seat-form'), fields=form.elements;
function drawDates() {
  const list=el('seat-dates'), plan=editing.windows[fields.platform.value];
  const count=Math.min(100,Math.max(0,Number(fields.count.value)||0));
  while(list.children.length>count)list.lastChild.remove();
  while(list.children.length<count){
    const i=list.children.length,label=document.createElement('label'),input=document.createElement('input');
    label.textContent='窗口 '+(i+1)+(plan.occupied[i]?' · 使用中':'');
    input.type='datetime-local';input.step='1';const end=plan.deadlines[i];
    if(end){const date=new Date(end); input.value=new Date(end-date.getTimezoneOffset()*60000).toISOString().slice(0,19);}
    input.dataset.original=input.value;
    label.append(input);list.append(label);
  }
}
function drawPlan(){el('seat-dates').replaceChildren();fields.count.value=editing.windows[fields.platform.value].deadlines.length;drawDates();}
function editUser(user){editing=user;el('seat-title').textContent=user.username+' 的窗口配额';el('seat-error').textContent='';drawPlan();el('seat-editor').showModal();}
fields.platform.onchange=drawPlan;fields.count.oninput=drawDates;
el('seat-close').onclick=()=>el('seat-editor').close();
async function savePlan(reset){
 const platform=fields.platform.value,revision=editing.windows[platform].revision;
 const deadlines=reset?null:Array.from(el('seat-dates').querySelectorAll('input'),(input,i)=>
   input.value===input.dataset.original ? editing.windows[platform].deadlines[i] ?? null : input.value?new Date(input.value).getTime():null);
 try {await api('windows',{id:editing.id,platform,revision,deadlines});await load();el('seat-editor').close();el('notice').textContent='窗口配额已保存';}
 catch(error){el('seat-error').textContent=error.message;}
}
form.onsubmit=event=>{event.preventDefault();void savePlan(false);};el('seat-default').onclick=()=>savePlan(true);
async function load() {
  state = await api("state");
  show(true);
  render();
}
async function run(button, work) {
  button.disabled = true;
  el("notice").textContent = "";
  try {
    await work();
  } catch (e) {
    el("notice").textContent = e.message;
  } finally {
    button.disabled = false;
  }
}
function submit(id, work) {
  el(id).onsubmit = (e) => {
    e.preventDefault();
    run(e.submitter || el(id).querySelector("button"), () =>
      work(el(id).elements),
    );
  };
}
submit("sign-in", async (fields) => {
  const password = fields.password.value;
  fields.password.value = "";
  await api("login", { password });
  await load();
});
submit("quota", async (fields) => {
  await api("limit", { limit: Number(fields.limit.value) });
  await load();
  el("notice").textContent = "人数上限已保存";
});
submit("issue", async (fields) => {
  const result = await api("issue", {
    count: Number(fields.count.value),
    username: fields.username.value.trim(),
  });
  el("issued").value = result.codes.map((c) => c.value).join("\n");
  el("new-codes").hidden = false;
  await load();
});
el("copy").onclick = (e) =>
  run(e.currentTarget, async () => {
    await navigator.clipboard.writeText(el("issued").value);
    el("notice").textContent = "已复制";
  });
el("signout").onclick = (e) =>
  run(e.currentTarget, async () => {
    await api("logout", {});
    show(false);
  });
el("refresh").onclick = (e) => run(e.currentTarget, load);
el("search").oninput = render;
load().catch((e) => {
  if (!el("login").hidden && e.message !== "请登录管理后台")
    el("notice").textContent = e.message;
});
let refreshing=false;
setInterval(async()=>{
  if(document.hidden || !state || refreshing)return;
  refreshing=true;
  try{
    const latest=await api('state');
    state.users=latest.users;
    const q=el('search').value.trim().toLowerCase();
    for(const user of state.users.filter(u=>u.username.toLowerCase().includes(q))){
      const row=Array.from(el('users').rows).find(row=>row.cells[0]?.textContent===user.username);
      if(!row)continue;
      row.cells[1].textContent=user.activation;
      row.cells[2].textContent=user.slot||'—';
      for(const platform of ['windows','android','remote']){
        const cell=row.querySelector('[data-platform="'+platform+'"]'),plan=user.windows[platform];
        if(cell)cell.textContent=windowTotals(plan);
      }
    }
  }catch(error){el('notice').textContent=error.message;}
  finally{refreshing=false;}
},5000);
