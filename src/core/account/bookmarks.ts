import type {PageRecord} from '../../shared/types.ts';
import {portableBookmark} from './bookmark-format.mjs';
import type {HistorySync} from './history.mjs';

export interface BookmarkLibrary {
  deviceScripts?:import('./script-library.ts').ScriptVersion[];
  scripts?:import('./script-library.ts').ScriptLibrary;
  history:PageRecord[];
  historySync?:HistorySync;
  bookmarks:PageRecord[];
  base:PageRecord[];
  revision:number;
}
export interface BookmarkData {
  history:PageRecord[];
  bookmarks:PageRecord[];
  bookmarkAccounts:Record<string,BookmarkLibrary>;
}
export type BookmarkConflict={id:string;local:PageRecord|null;cloud:PageRecord|null};
const equal=(a?:PageRecord,b?:PageRecord)=>a===b || (!!a && !!b && a.id===b.id && a.title===b.title && a.url===b.url && a.time===b.time);
export const copyBookmarks=(rows:PageRecord[])=>rows.map(({id,title,url,time})=>({id,title,url,time}));
export const sharedBookmarks=(rows:PageRecord[])=>copyBookmarks(rows.filter(portableBookmark));
export function importBookmarks(current:PageRecord[],incoming:PageRecord[],newId:()=>string){
  const urls=new Set(current.map(row=>row.url)),result=[...current];
  for(const row of incoming){
    if(urls.has(row.url))continue;
    if(result.length>=10000)throw Error('导入后超过一万条书签，请减少导入数量');
    result.push({...row,id:newId()});
    urls.add(row.url);
  }
  return result;
}
export function sameBookmarks(a:PageRecord[],b:PageRecord[]){
  const index=new Map(b.map(row=>[row.id,row]));
  return a.length===b.length && a.every(row=>equal(row,index.get(row.id)));
}
export function mergeBookmarks(base:PageRecord[],local:PageRecord[],cloud:PageRecord[],choices:BookmarkConflict[]=[],choice?:'local'|'cloud'){
  const byId=(rows:PageRecord[])=>new Map(rows.map(row=>[row.id,row]));
  const before=byId(base),mine=byId(local),theirs=byId(cloud);
  const seen=new Map(choices.map(c=>[c.id,c]));
  const records:PageRecord[]=[], conflicts:BookmarkConflict[]=[];
  for(const id of new Set([...before.keys(),...mine.keys(),...theirs.keys()])){
    const old=before.get(id),left=mine.get(id),right=theirs.get(id);
    let result=right;
    if(!equal(old,left) && !equal(left,right)){
      if(equal(old,right))result=left;
      else{
        const previous=seen.get(id);
        if(choice && previous && equal(previous.local ?? undefined,left) && equal(previous.cloud ?? undefined,right))
          result=choice==='local'?left:right;
        else conflicts.push({id,local:left??null,cloud:right??null});
      }
    }
    if(result)records.push(result);
  }
  return {records:records.sort((a,b)=>b.time-a.time || a.id.localeCompare(b.id)),conflicts};
}
