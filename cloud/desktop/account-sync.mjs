import {IdentityError} from './identity.mjs';
import {publicPromotions} from './promotions.mjs';
import {exchangeSeats} from './window-seats.mjs';
import {body, equal, json} from './http-utils.mjs';
import {portableBookmark} from '../../src/core/account/bookmark-format.mjs';
import {createHistoryExchange} from './account-history.mjs';
import {createScriptExchange} from './account-scripts.mjs';

export async function exchangeBookmarks(store,identify,input){
  const read=state=>{
    const id=identify(state), account=state.accounts[id];
    if(!id || !account)throw new IdentityError(401,'请先登录皮皮猫账号');
    if(input.owner!==id)throw new IdentityError(409,'书签账号已变化，请重新同步');
    return {id,account,revision:account.bookmarkRevision ?? 0};
  };
  if(!input || !Number.isSafeInteger(input.revision) || input.revision<0)
    throw new IdentityError(400,'书签版本无效');
  const {id,account,revision}=read(store.state);
  if(Object.keys(input).length===2)
    return {id,revision,...(input.revision===revision?{}:{bookmarks:account.bookmarks ?? []})};
  const rows=input.bookmarks;
  if(Object.keys(input).length!==3 || !Array.isArray(rows) || rows.length>10000 ||
      !rows.every(row=>portableBookmark(row) && Object.keys(row).length===4) ||
      new Set(rows.map(row=>row.id)).size!==rows.length)throw new IdentityError(400,'书签数据无效或超出容量');
  return store.transaction(state=>{
    const current=read(state);
    if(current.revision!==input.revision)throw new IdentityError(409,'书签已在其他设备更新，请重新同步');
    current.account.bookmarks=rows;
    current.account.bookmarkRevision=current.revision+1;
    return {id:current.id,revision:current.account.bookmarkRevision};
  });
}

function preferences(value) {
  const flags = ['restoreTabs', 'askDownload', 'ocrEnabled'];
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4 ||
      !['baidu', 'bing', 'google'].includes(value.search) ||
      !flags.every(key => typeof value[key] === 'boolean')) {
    throw new IdentityError(400, '浏览偏好格式无效');
  }
  return {search:value.search, restoreTabs:value.restoreTabs, askDownload:value.askDownload, ocrEnabled:value.ocrEnabled};
}

function view(id, account) {
  return {id, username:account.username, revision:account.preferencesRevision ?? 0, preferences:account.preferences ?? null};
}

// Resolve ownership again inside the write transaction. The client supplies no account ID.
async function exchange(store, identify, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new IdentityError(400, '请求格式无效');
  const read = state => {
    const id = identify(state);
    if (!id || !Object.hasOwn(state.accounts, id)) throw new IdentityError(401, '请先登录皮皮猫账号');
    return [id, state.accounts[id]];
  };
  if (!Object.keys(input).length) return view(...read(store.state));
  if (!Number.isSafeInteger(input.revision) || input.revision < 0 || Object.keys(input).length !== 2)
    throw new IdentityError(400, '同步版本无效');
  const next = preferences(input.preferences);
  return store.transaction(state => {
    const [id, account] = read(state);
    if ((account.preferencesRevision ?? 0) !== input.revision) throw new IdentityError(409, '其他设备已修改偏好，请重新同步');
    account.preferences = next;
    account.preferencesRevision = input.revision + 1;
    return view(id, account);
  });
}

export function accountCollections(store){
  return {historyExchange:createHistoryExchange(store),scriptExchange:createScriptExchange(store)};
}
export function accountRoutes({store, workers, ingress, limiter,collections=accountCollections(store)}) {
  const {historyExchange,scriptExchange}=collections;
  return async (request, response) => {
    const internal = ['/internal/account/preferences','/internal/account/bookmarks','/internal/account/history','/internal/account/scripts','/internal/account/windows','/internal/account/promotions'].includes(request.url);
    const promotions=request.url==='/internal/account/promotions'||request.url==='/api/device/promotions';
    const windows = request.url === '/internal/account/windows' || request.url === '/api/device/windows';
    if (!internal && !request.url.startsWith('/api/device/')) return false;
    if (request.method !== 'POST' || request.headers.origin || request.headers.cookie ||
        !/^application\/json(?:;|$)/i.test(request.headers['content-type'] || ''))
      throw new IdentityError(403, '仅支持应用账号请求');
    const bearer = /^Bearer ([^\s]+)$/.exec(request.headers.authorization || '')?.[1];
    const books=request.url==='/internal/account/bookmarks'||request.url==='/api/device/bookmarks';
    const history=request.url==='/internal/account/history'||request.url==='/api/device/history';
    const scripts=request.url==='/internal/account/scripts'||request.url==='/api/device/scripts';
    const sync=(identify,input)=>promotions?publicPromotions(store.state):scripts?scriptExchange(identify,input):history?historyExchange(identify,input):(books?exchangeBookmarks:exchange)(store,identify,input);
    const limit=books||history||scripts?5*1024*1024:windows?16384:4096;
    if (internal) {
      const slot = Object.keys(workers).find(key => equal(bearer, workers[key].token));
      if (!slot || request.headers.host !== 'portal:3000') throw new IdentityError(403, '容器身份无效');
      const identify = state => Object.keys(state.accounts).find(id => state.accounts[id].slot === slot && state.accounts[id].activationId && !state.access.codes[state.accounts[id].activationId].disabled);
      const input = await body(request, limit);
      json(response, 200, windows ? await exchangeSeats(store,identify,input,true) : await sync(identify,input));
      return true;
    }
    if (!ingress.allowed(request)) throw new IdentityError(403, '服务来源无效');
    const action = request.url.slice('/api/device/'.length);
    if((windows||books||history||scripts) && !store.lookup(bearer,store.state,'device'))throw new IdentityError(401,'请先登录皮皮猫账号');
    const input = await body(request, limit);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new IdentityError(400, '请求格式无效');
    if (action === 'login' || action === 'register') {
      const ip = ingress.clientIp(request);
      limiter.take(action + ':' + ip, action === 'login' ? 30 : 8, action === 'login' ? 900000 : 3600000);
      if (action === 'login') limiter.take('account:' + String(input.username).normalize('NFKC').trim().toLowerCase(), 12);
      const token = await store[action](null, input.username, input.password, 'device');
      const owner = store.lookup(token, store.state, 'device');
      json(response, 200, {token, id:owner.id, username:owner.username});
    } else if (windows) {
      const owner = state => store.lookup(bearer,state,'device');
      json(response,200,await exchangeSeats(store,state=>owner(state)?.id,input,false,state=>owner(state)?.sessionKey));
    } else if (action === 'preferences'||books||history||scripts||promotions) {
      json(response, 200, await sync(state => store.lookup(bearer, state, 'device')?.id, input));
    } else if (action === 'logout') {
      if (store.lookup(bearer, store.state, 'device')) await store.logout(bearer);
      json(response, 200, {});
    } else throw new IdentityError(404, '账号操作不存在');
    return true;
  };
}
