import { randomBytes } from "node:crypto";
import { body, equal, json } from "./http-utils.mjs";
import { IdentityError } from "./identity.mjs";

export function adminRoutes({
  admin,
  origin,
  ingress,
  limiter,
  secret,
  changed,
}) {
  const sessions = new Map();
  const ttl = 30 * 60_000;
  const cookie = (res, value, age) =>
    res.setHeader(
      "Set-Cookie",
      `pipimao_admin=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${age}${origin.protocol === "https:" ? "; Secure" : ""}`,
    );
  return async (req, res) => {
    if (!req.url.startsWith("/api/admin/")) return false;
    const session = /(?:^|;\s*)pipimao_admin=([a-f0-9]{64})(?:;|$)/.exec(
      req.headers.cookie || "",
    )?.[1];
    const now = Date.now();
    for (const [key, end] of sessions) if (end <= now) sessions.delete(key);
    if (req.url === "/api/admin/login" && req.method === "POST") {
      limiter.take("admin:" + ingress.clientIp(req), 10);
      const input = await body(req, 2048);
      if (!secret || secret.length < 32)
        throw new IdentityError(503, "请先在门户配置管理密钥");
      if (!equal(input?.password, secret))
        throw new IdentityError(401, "管理密钥错误");
      sessions.delete(session);
      if (sessions.size >= 128) sessions.delete(sessions.keys().next().value);
      const key = randomBytes(32).toString("hex");
      sessions.set(key, now + ttl);
      cookie(res, key, ttl / 1000);
      json(res, 200, { ok: true });
      return true;
    }
    if (!sessions.has(session)) throw new IdentityError(401, "请登录管理后台");
    if (req.method === "GET" && req.url === "/api/admin/state") {
      json(res, 200, admin.summary());
      return true;
    }
    if (req.method !== "POST") throw new IdentityError(405, "请求方式无效");
    const input = await body(req, req.url === "/api/admin/promotions" ? 256*1024 : 4096);
    if (req.url === "/api/admin/logout") {
      sessions.delete(session);
      cookie(res, "", 0);
    } else if (req.url === "/api/admin/promotions") {
      json(res,200,await admin.promotions(input));return true;
    } else if (req.url === "/api/admin/windows") await admin.windows(input);
    else if (req.url === "/api/admin/limit") await admin.limit(input.limit);
    else if (req.url === "/api/admin/issue") {
      json(res, 200, { codes: await admin.issue(input.count, input.username,input.scope) });
      return true;
    } else if (req.url === "/api/admin/status") {
      await admin.setDisabled(input.id, input.disabled);
      await changed();
    } else throw new IdentityError(404, "管理操作不存在");
    json(res, 200, { ok: true });
    return true;
  };
}
