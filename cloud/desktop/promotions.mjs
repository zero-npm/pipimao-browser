import {randomUUID} from 'node:crypto';
import {IdentityError} from './identity.mjs';
import {maxPromotions,promotionFields,promotionColumns,promotionRowColumns} from '../../src/shared/promotions.mjs';

export function promotionSettings(state) {
  const feed=state.promotions ?? {revision:0,items:[]};
  return {...feed, columns:promotionColumns(feed.columns),rowColumns:promotionRowColumns(feed.rowColumns)};
}

export function publicPromotions(state) {
  const {revision,columns,rowColumns,items}=promotionSettings(state);
  return {revision,columns,rowColumns,items:items.filter(row=>row.enabled).map(({id,title,url})=>({id,title,url}))};
}

export function savePromotions(store,input) {
  if (!input || !Number.isSafeInteger(input.revision) || !Array.isArray(input.items) || input.items.length > maxPromotions)
    throw new IdentityError(400,'首页最多可配置 24 条广告');
  return store.transaction(state=>{
    const previous=promotionSettings(state);
    if (previous.revision!==input.revision) throw new IdentityError(409,'广告已在其他管理页面修改，请刷新后重试');
    const known=new Set(previous.items.map(row=>row.id)), seen=new Set();
    const items=input.items.map(row=>{
      if (!row || typeof row.enabled!=='boolean' || (row.id!==null && (!known.has(row.id) || seen.has(row.id))))
        throw new IdentityError(400,'广告记录无效，请刷新后重试');
      const id=row.id ?? randomUUID();
      seen.add(id);
      try{return {id,...promotionFields(row),enabled:row.enabled};}
      catch(error){throw new IdentityError(400,error.message);}
    });
    let columns=previous.columns;
    try { if(input.columns!==undefined)columns=promotionColumns(input.columns); }
    catch(error){throw new IdentityError(400,error.message);}
    let rowColumns;
    try { rowColumns=promotionRowColumns(input.rowColumns===undefined?previous.rowColumns:input.rowColumns); }
    catch(error){throw new IdentityError(400,error.message);}
    state.promotions={revision:previous.revision+1,columns,rowColumns,items};
    return state.promotions;
  });
}
