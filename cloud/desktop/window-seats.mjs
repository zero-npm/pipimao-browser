import {IdentityError} from './identity.mjs';
import {windowDefaults, maximumSeats} from '../../src/shared/window-defaults.mjs';

const ttl = 45000;
const statuses=new Set(['idle','running','paused','completed','failed','stopped']);
const invalid = message => { throw new IdentityError(400, message); };
function checkPlatform(platform) {
  if (typeof platform !== 'string' || !Object.hasOwn(windowDefaults, platform)) invalid('无效的应用平台');
}
export function seatPlan(account, platform, now) {
  checkPlatform(platform);
  const plan = account.windowPolicies?.[platform];
  const deadlines = plan?.deadlines ?? Array(windowDefaults[platform]).fill(null);
  const leases = account.windowLeases?.[platform] ?? {};
  const occupied=deadlines.map((end,i)=>(end===null||end>now)&&leases[i+1]?.until>now);
  return {deadlines, revision: plan?.revision ?? 0, defaultCount:windowDefaults[platform],occupied,
    online:occupied.filter(Boolean).length,
    running:occupied.filter((active,i)=>active && leases[i+1].status==='running').length,
    unreported:occupied.filter((active,i)=>active && !leases[i+1].status).length,
    paused:occupied.filter((active,i)=>active && leases[i+1].status==='paused').length};
}
export function editSeats(store, {id, platform, deadlines, revision}) {
  checkPlatform(platform);
  if (deadlines !== null && (!Array.isArray(deadlines) || deadlines.length > maximumSeats ||
    deadlines.some(end => end !== null && (!Number.isSafeInteger(end) || end <= 0 || end > 253402300799999))))
    invalid('窗口数量或到期时间无效');
  return store.transaction(state => {
    if (!Object.hasOwn(state.accounts, id)) throw new IdentityError(404, '账号不存在');
    const account = state.accounts[id], old = seatPlan(account, platform, store.now());
    if (old.revision !== revision) throw new IdentityError(409, '配置已被修改，请刷新后重试');
    account.windowPolicies ??= {};
    account.windowPolicies[platform] = {deadlines, revision: revision + 1};
  });
}
export function exchangeSeats(store, identify, {platform, instance, sequence, items, append = false}, internal, deviceSession) {
  checkPlatform(platform);
  if ((platform === 'remote') !== internal) throw new IdentityError(403, '平台与登录入口不符');
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
  if (!Number.isSafeInteger(sequence) || sequence<1 || typeof append !== 'boolean' || (append && items?.length !== 1) || !validId(instance) || !Array.isArray(items) || items.length > maximumSeats ||
    items.some(item => !item || !validId(item.id) || (item.status!==undefined && !statuses.has(item.status)) || (item.seat !== undefined &&
      (!Number.isInteger(item.seat) || item.seat < 1 || item.seat > maximumSeats))) ||
    new Set(items.map(i => i.id)).size !== items.length) invalid('窗口请求无效');
  return store.transaction(state => {
    const id = identify(state);
    if (!id || !Object.hasOwn(state.accounts, id)) throw new IdentityError(401, '请先登录已授权账号');
    const account = state.accounts[id], now = store.now(), {deadlines} = seatPlan(account, platform, now);
    const session = internal ? 'worker' : deviceSession(state);
    if (!internal) {
      const row = state.sessions[session];
      if (!row || (row.platform && row.platform !== platform)) throw new IdentityError(403, '设备平台不符');
      row.platform = platform;
    }
    const expires = internal ? now + ttl : Math.min(now + ttl, state.sessions[session].expires);
    account.windowLeases ??= {};
    const leases = account.windowLeases[platform] ??= {}, wanted = new Set(items.map(item => item.id));
    const mine = lease => lease.instance === instance && lease.session === session;
    // A delayed snapshot must not release a newer grant still held by this process.
    if (Object.values(leases).some(lease=>mine(lease) && lease.until>now && lease.sequence>=sequence))
      throw new IdentityError(409,'已有更新的窗口请求，请重试');
    for (const [seat, lease] of Object.entries(leases))
      if (lease.until <= now || (!append && mine(lease) && !wanted.has(lease.id))) delete leases[seat];
    const granted = [];
    const usable = n => n > 0 && n <= deadlines.length && (deadlines[n-1] === null || deadlines[n-1] > now);
    for (const item of [...items].sort((a,b)=>Number(b.seat!==undefined)-Number(a.seat!==undefined))) {
      const existing = Object.keys(leases).find(n => mine(leases[n]) && leases[n].id === item.id);
      const seat = existing ? Number(existing) : item.seat ?? deadlines.findIndex((_, i) => usable(i+1) && !leases[i+1]) + 1;
      if (!usable(seat) || (!existing && leases[seat])) continue;
      const until = Math.min(expires, deadlines[seat-1] ?? Infinity);
      leases[seat] = {instance, session, sequence, id:item.id, until,status:item.status};
      granted.push({id:item.id, seat, validForMs:until-now});
    }
    return {count:deadlines.length, granted};
  });
}
