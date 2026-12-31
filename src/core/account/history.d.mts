import type {PageRecord} from '../../shared/types.ts';
export type HistoryChange={add:PageRecord[];update:PageRecord[];remove:string[]};
export function portableHistory(row:unknown):boolean;
export type PendingHistory=HistoryChange & {sequence:number};
export type HistorySync={base:PageRecord[];revision:number;client:string;sequence:number;pending?:PendingHistory};
export function applyHistory(rows:PageRecord[],change:HistoryChange):PageRecord[];
export function historyChanges(before:PageRecord[],after:PageRecord[]):HistoryChange;
export interface HistoryVisitContext {historyOwner?:object;historyVisitId?:string}
export function beginHistoryVisit(context:HistoryVisitContext,shelf:{history:PageRecord[]}):void;
export function finishHistoryVisit(context:HistoryVisitContext,shelf:{history:PageRecord[]},page:{url:string;title:string;private:boolean},visit:boolean,newId:()=>string):boolean;
export function recordVisit(shelf:{history:PageRecord[]},page:{url:string;title:string;private:boolean},visit:boolean,newId:()=>string,now?:number):boolean;
