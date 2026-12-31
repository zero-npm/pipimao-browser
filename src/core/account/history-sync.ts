import {applyHistory,historyChanges,portableHistory} from './history.mjs';
import type {HistoryChange,HistorySync} from './history.mjs';
import {copyBookmarks} from './bookmarks.ts';
import type {BookmarkLibrary} from './bookmarks.ts';
import type {PageRecord} from '../../shared/types.ts';

const changed=(delta:HistoryChange)=>delta.add.length+delta.update.length+delta.remove.length>0;
const sharedHistory=(rows:PageRecord[])=>copyBookmarks(rows.filter(portableHistory));
function batch(delta:HistoryChange){
  const result:HistoryChange={add:[],update:[],remove:[]};
  const encoder=new TextEncoder();
  let size=0;
  for(const key of ['remove','update','add'] as const){
    for(const item of delta[key]){
      size+=encoder.encode(JSON.stringify(item)).length+1;
      if(size>1024*1024)return result;
      if(typeof item==='string')result.remove.push(item);
      else if(key==='update')result.update.push(item);
      else result.add.push(item);
    }
  }
  return result;
}
type Reply={id:string; revision:number; applied?:boolean;history?:PageRecord[]};
export async function syncHistory(shelf:BookmarkLibrary,owner:string,send:(input:unknown)=>Promise<Reply|null>,save:()=>Promise<void>){
  let sync:HistorySync=shelf.historySync ?? {base:[],revision:0,client:crypto.randomUUID(),sequence:0};
  // Large imports can span batches. Yield to other account actions if visits
  // keep arriving while the device is catching up.
  for(let round=0;round<12;round++){
    const local=sharedHistory(shelf.history);
    const delta=historyChanges(sync.base,local);
    const pending=sync.pending ?? (changed(delta)?{...batch(delta),sequence:sync.sequence+1}:undefined);
    if(pending){
      sync={...sync,pending};
      shelf.historySync=sync;
      await save();
    }
    const reply=await send({owner,client:sync.client,revision:sync.revision,...(pending?{change:pending}:{})});
    if(!reply)return false;
    if(reply.id!==owner)throw Error('历史账号已变化，请重新同步');
    if(!pending && reply.revision===sync.revision){
      if(changed(historyChanges(sync.base,sharedHistory(shelf.history))))continue;
      return true;
    }
    const expected=pending?applyHistory(sync.base,pending):sync.base;
    const remote=reply.applied?expected:reply.history ?? sync.base;
    const current=sharedHistory(shelf.history);
    const remaining=historyChanges(expected,current);
    const merged=applyHistory(remote,remaining);
    const deviceOnly=shelf.history.filter(row=>!portableHistory(row));
    const previous=shelf.history;
    shelf.history=applyHistory([...deviceOnly,...copyBookmarks(merged)],{add:[],update:[],remove:[]});
    const installed=copyBookmarks(shelf.history);
    // Local-only entries also occupy list space. Eviction from that list
    // must not be uploaded as a user-initiated deletion on another device.
    const visible=new Set(shelf.history.map(row=>row.id));
    const excluded=new Set(merged.filter(row=>!visible.has(row.id)).map(row=>row.id));
    const committed={base:copyBookmarks(remote.filter(row=>!excluded.has(row.id))),revision:reply.revision,client:sync.client,sequence:pending?.sequence ?? sync.sequence};
    shelf.historySync=committed;
    try{await save();}catch(error){
      shelf.history=applyHistory(previous,historyChanges(installed,shelf.history));
      shelf.historySync=sync;
      throw error;
    }
    sync=committed;
    if(!changed(historyChanges(sync.base,sharedHistory(shelf.history))))return true;
  }
  return false;
}
