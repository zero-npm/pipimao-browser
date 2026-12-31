import { createHash, randomBytes, randomUUID } from "node:crypto";
import { IdentityError } from "./identity.mjs";
import {promotionSettings,savePromotions} from './promotions.mjs';
import {seatPlan,editSeats} from './window-seats.mjs';

const reject = (status, message) => {
  throw new IdentityError(status, message);
};
const digest = (value) => createHash("sha256").update(value).digest("hex");
const activeCount = (state) =>
  Object.values(state.access.codes).filter(
    (code) => code.scope!=='text' && code.owner && !code.disabled,
  ).length;

const stoppingCount = (state) =>
  Object.values(state.access.codes).filter((code) => code.stopPending).length;

export function codeFor(state, owner) {
  return owner?.kind === "user" && owner.activationId
    ? state.access.codes[owner.activationId]
    : undefined;
}
export function activationStatus(state, owner) {
  const code = codeFor(state, owner);
  return code?.owner === owner?.id && code
    ? code.disabled
      ? "suspended"
      : "active"
    : "required";
}
export function validateAccess(state) {
  const access = state.access;
  if (
    !access ||
    !Number.isInteger(access.limit) ||
    access.limit < 0 ||
    access.limit > 128 ||
    !access.codes ||
    typeof access.codes !== "object" ||
    Array.isArray(access.codes)
  )
    throw Error("Invalid activation settings");
  const seen = new Set();
  for (const [id, code] of Object.entries(access.codes)) {
    if (
      !/^[a-f0-9-]{36}$/.test(id) ||
      !/^[a-f0-9]{64}$/.test(code.hash) ||
      seen.has(code.hash) ||
      typeof code.disabled !== "boolean" ||
      (code.designated && !state.accounts[code.designated]) ||
      (code.owner &&
        ((code.scope==='text' ? state.accounts[code.owner]?.textActivationId!==id : !state.accounts[code.owner]?.slot || state.accounts[code.owner].activationId!==id) ||
          (code.designated && code.designated !== code.owner))) ||
      (code.stopPending && (!code.disabled || !code.owner))
    )
      throw Error("Invalid activation record");
    seen.add(code.hash);
  }
  for (const [id, a] of Object.entries(state.accounts))
    if (a.activationId && access.codes[a.activationId]?.owner !== id)
      throw Error("Invalid activation owner");
  if (activeCount(state) > access.limit)
    throw Error("Remote user limit exceeded");
}

export function activationAdmin(store) {
  const enabled = (s, n) => {
    if (n + stoppingCount(s) > s.access.limit) reject(409, "远程用户名额已满");
  };
  return {
    promotions: input => savePromotions(store,input),
    windows: input => editSeats(store,input),
    summary() {
      const s = store.state,
        codes = Object.entries(s.access.codes).filter(([,code])=>code.scope!=='text')
          .map(([id, c]) => ({
            id,
            hint: c.hint, scope:c.scope||'remote',
            created: c.created,
            boundAt: c.boundAt,
            disabled: c.disabled,
            stopPending: !!c.stopPending,
            owner: s.accounts[c.owner]?.username || null,
            designated: s.accounts[c.designated]?.username || null,
          }))
          .reverse();
      const users = Object.entries(s.accounts).map(([id,a]) => ({
        id, windows:Object.fromEntries(['remote','windows','android'].map(p=>[p,seatPlan(a,p,store.now())])),
        username: a.username,
        slot: a.slot,
        activation: a.activationId
          ? s.access.codes[a.activationId].disabled
            ? "已停用"
            : "已激活"
          : "待激活",
      }));
      const reserved = [
        ...Object.values(s.accounts),
        ...Object.values(s.guests),
      ].filter((a) => a.slot).length;
      return {
        limit: s.access.limit,
        active: activeCount(s),
        stopping: stoppingCount(s),
        slots: store.slots.length,
        reserved,
        codes,
        users,
        promotions:promotionSettings(s),
      };
    },
    limit(value) {
      return store.transaction((s) => {
        if (!Number.isInteger(value) || value < 0 || value > store.slots.length)
          reject(400, "名额必须是 0 到已配置容器数之间的整数");
        if (activeCount(s) + stoppingCount(s) > value)
          reject(409, "请先停用部分激活授权，再调低名额");
        s.access.limit = value;
      });
    },
    issue(count, name, scope='remote') {
      if(scope!=='remote')reject(400,'激活码仅适用于远程桌面');
      return store.transaction((s) => {
        if (
          !Number.isInteger(count) ||
          count < 1 ||
          count > 100 ||
          Object.keys(s.access.codes).length + count > 10000
        )
          reject(400, "每批可生成 1–100 个激活码，最多保存一万条记录");
        let designated = null;
        if (name) {
          if (typeof name !== "string" || count !== 1)
            reject(400, "定向发码每次只能生成一个");
          const key = name.normalize("NFKC").trim().toLowerCase();
          designated = Object.entries(s.accounts).find(
            ([, a]) => a.key === key,
          )?.[0];
          if (!designated) reject(404, "指定账号尚未注册");
          if (s.accounts[designated].activationId)
            reject(409, "该账号已有绑定授权");
        }
        return Array.from({ length: count }, () => {
          const value = randomBytes(16)
              .toString("hex")
              .toUpperCase()
              .match(/.{4}/g)
              .join("-"),
            id = randomUUID();
          s.access.codes[id] = {
            scope,hash: digest(value),
            hint: value.slice(-4),
            created: store.now(),
            disabled: false,
            designated,
            owner: null,
          };
          return { id, value };
        });
      });
    },
    redeem(token, input) {
      return store.transaction((s) => {
        const owner = store.lookup(token, s);
        if (owner?.kind !== "user") reject(401, "请先注册或登录，再绑定激活码");
        const value =
          typeof input === "string" ? input.trim().toUpperCase() : "";
        if (!/^(?:[A-F0-9]{4}-){7}[A-F0-9]{4}$/.test(value))
          reject(400, "激活码无效或不可用于此账号");
        const hash = digest(value),
          entry = Object.entries(s.access.codes).find(
            ([, c]) => c.hash === hash,
          );
        if (!entry) reject(400, "激活码无效或不可用于此账号");
        const [id, c] = entry;
        if (
          (c.scope||'remote')!=='remote' || c.disabled ||
          (c.designated && c.designated !== owner.id) ||
          (c.owner && c.owner !== owner.id)
        )
          reject(403, "激活码无效或不可用于此账号");
        if (owner.activationId === id) return;
        if (owner.activationId)
          reject(409, "此账号已绑定激活码，请联系管理员管理原授权");
        enabled(s, activeCount(s) + 1);
        if (owner.slot && s.access.legacyStops?.includes(owner.slot))
          reject(503, "原容器正在停止旧任务，请稍后再绑定");
        const slot = owner.slot || store.free(s);
        if (!slot) reject(503, "独立容器已满，激活码尚未使用");
        Object.assign(s.accounts[owner.id], { slot, activationId: id });
        Object.assign(c, { owner: owner.id, boundAt: store.now() });
      });
    },
    setDisabled(id, disabled) {
      return store.transaction((s) => {
        const c = Object.hasOwn(s.access.codes, id) ? s.access.codes[id] : null;
        if (!c || typeof disabled !== "boolean") reject(400, "无效的授权操作");
        if (c.disabled === disabled) return;
        if (!disabled && c.stopPending)
          reject(409, "容器正在停止任务，请稍后恢复授权");
        if(c.scope==='text')reject(404,'激活码不存在');
        if (!disabled && c.owner) enabled(s, activeCount(s) + 1);
        c.disabled = disabled;
        if (disabled && c.owner) c.stopPending = true;
      });
    },
  };
}
