export interface HomePromotion {id:string;title:string;url:string}
export interface PromotionFeed {revision:number;columns:number;rowColumns:number[];items:HomePromotion[]}
export function promotionRows<T>(items:T[],columns:number,rowColumns?:number[]):{columns:number;items:T[]}[];
export const defaultPromotionColumns:3;
export function promotionColumns(value?:unknown):number;
export const maxPromotions:24;
export function promotionFields(value:unknown):Omit<HomePromotion,'id'>;
export function readPromotionFeed(value:unknown):PromotionFeed;
