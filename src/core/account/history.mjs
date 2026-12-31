import {portableBookmark} from './bookmark-format.mjs';

export function portableHistory(row){
  if(!portableBookmark(row) || row.private===true)return false;
  // Some sites use their previous login link as the document title.
  const links=row.title.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
  return links.every(url=>portableBookmark({...row,url}));
}
// A visit has an immutable ID. Revisiting a URL creates a new ID so that
// deleting an older visit on another device cannot erase the newer one.
export function applyHistory(rows, change) {
  const byId=new Map(rows.map(row=>[row.id,row]));
  for(const id of change.remove)byId.delete(id);
  for(const row of change.update)if(byId.has(row.id))byId.set(row.id,row);
  for(const row of change.add)byId.set(row.id,row);
  const sorted=[...byId.values()].sort((a,b)=>b.time-a.time || (a.id<b.id?-1:a.id>b.id?1:0));
  const urls=new Set();
  return sorted.filter(row=>{
    if(urls.has(row.url))return false;
    urls.add(row.url);
    return true;
  }).slice(0,10000);
}
export function historyChanges(before,after){
  const old=new Map(before.map(row=>[row.id,row])),live=new Set();
  const add=[],update=[];
  for(const row of after){
    live.add(row.id);
    const prior=old.get(row.id);
    if(!prior)add.push({...row});
    else if(prior.time!==row.time || prior.title!==row.title || prior.url!==row.url)update.push({...row});
  }
  return {add,update,remove:before.filter(row=>!live.has(row.id)).map(row=>row.id)};
}
export function beginHistoryVisit(tab,shelf){
  tab.historyOwner=shelf;
  tab.historyVisitId=undefined;
}
export function finishHistoryVisit(tab,shelf,page,visit,newId){
  if(tab.historyOwner!==shelf)return false;
  if(!visit && (!tab.historyVisitId || !shelf.history.some(row=>row.id===tab.historyVisitId && row.url===page.url)))return false;
  if(!recordVisit(shelf,page,visit,newId))return false;
  if(visit)tab.historyVisitId=shelf.history[0].id;
  return true;
}
export function recordVisit(shelf,page,visit,newId,now=Date.now()){
  if(page.private)return false;
  let url;
  try{url=new URL(page.url);}catch{return false;}
  if(!['http:','https:'].includes(url.protocol) || url.username || url.password)return false;
  const title=(page.title || url.hostname).slice(0,2048);
  if(!visit){
    const row=shelf.history.find(item=>item.url===page.url);
    if(!row || row.title===title)return false;
    row.title=title;
  }else{
    const row={id:newId(),url:page.url,time:now,title};
    const next=[row,...shelf.history.filter(item=>item.url!==row.url)];
    if(next.length>10000 && shelf.historySync){
      const evicted=new Set(next.slice(10000).map(item=>item.id));
      shelf.historySync.base=shelf.historySync.base.filter(item=>!evicted.has(item.id));
    }
    shelf.history=next.slice(0,10000);
  }
  return true;
}
