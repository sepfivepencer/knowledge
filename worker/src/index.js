/**
 * 量化交易从零到一 · Notion 连接与网页搜索 Worker
 *
 * 路由（详见 README.md）：
 *   GET  /health
 *   GET  /auth/login?return=<站点网址>        → 302 到 Notion 授权页
 *   GET  /auth/callback?code&state           → 302 回站点 #notion_session=<sid> 或 #notion_error=<code>
 *   GET  /api/me | /api/pages | /api/pages/<id>   （需要 Authorization: Bearer <sid>）
 *   POST /api/export | /api/logout              （需要 Authorization: Bearer <sid>）
 *   GET  /api/search?q=&n=&lang=               （不需要会话）
 */

import {
  NOTION_VERSION,
  NotionError,
  DEFAULT_EXPORT_TITLE,
  LIMITS,
  createNotionContext,
  exchangeCode,
  refreshAccessToken,
  revokeToken,
  sessionFromToken,
  searchPages,
  fetchPage,
  getSelf,
  normalizeId,
  countBlocks,
  buildExportPlan,
  countPlanCalls,
  executeExportPlan
} from './notion.js';
import { runSearch, providerFromEnv, SearchError } from './search.js';

export const SESSION_TTL = 30 * 24 * 3600; // 30 天
export const STATE_TTL = 600; // 10 分钟
export const MAX_BODY = 1024 * 1024; // 1 MB
export const RATE_LIMIT = 30; // 每个 IP 每 10 分钟最多 30 次（未命中缓存的）搜索
export const RATE_WINDOW = 600;
export const SEARCH_CACHE_TTL = 3600;
const STATE_COOKIE = 'kb_oauth_state';
const SID_RE = /^[A-Za-z0-9_-]{43}$/;

export class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra || null;
  }
}

/* ------------------------------------------------------------------ */
/* 通用工具                                                            */
/* ------------------------------------------------------------------ */

export function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomId(byteCount = 32) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

export function allowedOrigins(env) {
  const set = new Set();
  for (const raw of String((env && env.ALLOWED_ORIGINS) || '').split(',')) {
    const s = raw.trim();
    if (!s) continue;
    try {
      const u = new URL(s);
      if (u.protocol === 'https:' || u.protocol === 'http:') set.add(u.origin);
    } catch {
      /* 忽略写错的条目 */
    }
  }
  return set;
}

export function isAllowedOrigin(origin, env) {
  if (!origin || origin === 'null') return false;
  try {
    const u = new URL(origin.trim());
    return u.origin === origin.trim().toLowerCase().replace(/\/+$/, '') && allowedOrigins(env).has(u.origin);
  } catch {
    return false;
  }
}

/** 只对 ALLOWED_ORIGINS 回显 Access-Control-Allow-Origin；总是带 Vary: Origin。 */
export function corsHeaders(request, env) {
  const h = { Vary: 'Origin' };
  const origin = request.headers.get('Origin');
  if (origin && isAllowedOrigin(origin, env)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Expose-Headers'] = 'Retry-After';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

/**
 * 校验登录后要跳回的网址：必须是 http(s)，来源在 ALLOWED_ORIGINS 里，不能带用户名密码；
 * 去掉 # 片段。合法时返回规范化后的网址，否则返回 null。
 */
export function validateReturnUrl(raw, allowed) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || s.length > 2048) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password) return null;
  if (!allowed || !allowed.has(u.origin)) return null;
  u.hash = '';
  return u.toString();
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

function redirect(location, headers = {}) {
  return new Response(null, {
    status: 302,
    headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers }
  });
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function stateCookie(value, maxAge, url) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${STATE_COOKIE}=${value}; Max-Age=${maxAge}; Path=/auth; HttpOnly; SameSite=Lax${secure}`;
}

export function notionConfigured(env) {
  return !!(env && env.NOTION_CLIENT_ID && env.NOTION_CLIENT_SECRET && env.SESSIONS);
}

export function searchConfigured(env) {
  return !!(env && env.SEARCH_API_KEY && providerFromEnv(env));
}

function notionVersion(env) {
  return (env && env.NOTION_VERSION) || NOTION_VERSION;
}

function callBudget(env) {
  const n = parseInt(env && env.NOTION_CALL_BUDGET, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 5000) : 40;
}

function redirectUri(env, url) {
  return (env && env.REDIRECT_URI) || `${url.origin}/auth/callback`;
}

function unauthorized(message) {
  return new HttpError(401, 'unauthorized', message || '请先连接 Notion');
}

async function readJson(request) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) throw new HttpError(413, 'payload_too_large', '请求内容太大（上限 1 MB）');
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY) throw new HttpError(413, 'payload_too_large', '请求内容太大（上限 1 MB）');
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    throw new HttpError(400, 'invalid_json', '请求内容不是有效的 JSON');
  }
}

function waitUntil(ctx, promise) {
  const p = Promise.resolve(promise).catch(() => {});
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(p);
  return p;
}

/** IPv6 按 /64 归并，避免换地址绕过限流。 */
export function ipBucket(ip) {
  if (!ip) return 'unknown';
  const s = String(ip).trim().toLowerCase();
  if (!s.includes(':')) return s;
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  let groups = h;
  if (tail !== undefined) {
    const t = tail ? tail.split(':') : [];
    groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  }
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '') || '0').join(':') + '::/64';
}

/* ------------------------------------------------------------------ */
/* 错误响应                                                            */
/* ------------------------------------------------------------------ */

function notionErrorBody(err) {
  const s = err.status;
  if (err.code === 'budget_exhausted') {
    return [503, { error: 'too_complex', message: '这个请求需要调用 Notion 的次数太多，请稍后再试或拆分内容' }];
  }
  if (s === 429) {
    return [429, { error: 'rate_limited', message: 'Notion 请求太频繁，请稍后再试', retry_after: err.retryAfter || 30 }];
  }
  if (s === 404) {
    return [404, { error: 'not_found', message: '找不到这个页面：它可能已被删除，或者连接 Notion 时没有授权它' }];
  }
  if (s === 403) {
    return [403, { error: 'forbidden', message: '没有权限访问这个页面，请在 Notion 里检查连接的权限' }];
  }
  if (s === 400 || s === 409) {
    return [400, { error: 'notion_rejected', message: 'Notion 拒绝了这次请求', detail: String(err.message || '').slice(0, 300) }];
  }
  if (s === 504) {
    return [502, { error: 'notion_timeout', message: '写入 Notion 超时，内容可能已部分写入，请先到 Notion 检查' }];
  }
  return [502, { error: 'notion_unavailable', message: 'Notion 暂时无法响应，请稍后再试' }];
}

export function errorResponse(err, cors = {}) {
  if (err instanceof HttpError) {
    const headers = { ...cors };
    if (err.status === 429 && err.extra && err.extra.retry_after) headers['Retry-After'] = String(err.extra.retry_after);
    return json({ error: err.code, message: err.message, ...(err.extra || {}) }, err.status, headers);
  }
  if (err instanceof NotionError) {
    const [status, body] = notionErrorBody(err);
    if (err.partial) {
      body.error = 'export_partial';
      body.message = '页面已经在 Notion 里创建，但有部分内容没有写入成功，请打开页面检查';
      body.id = err.partial.id;
      body.url = err.partial.url;
    }
    const headers = { ...cors };
    if (status === 429) headers['Retry-After'] = String(body.retry_after);
    return json(body, status, headers);
  }
  if (err instanceof SearchError) {
    const body = { error: err.code, message: err.message };
    const headers = { ...cors };
    if (err.status === 429) {
      body.retry_after = err.retryAfter || 30;
      headers['Retry-After'] = String(body.retry_after);
    }
    return json(body, err.status, headers);
  }
  console.error('Unhandled error', err && err.stack ? err.stack : err);
  return json({ error: 'server_error', message: '服务器出了点问题，请稍后再试' }, 500, cors);
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

export default {
  async fetch(request, env, ctx) {
    let cors = { Vary: 'Origin' };
    try {
      cors = corsHeaders(request, env);
      return await route(request, env || {}, ctx, cors);
    } catch (err) {
      return errorResponse(err, cors);
    }
  }
};

function allow(method, ...methods) {
  if (!methods.includes(method)) throw new HttpError(405, 'method_not_allowed', '不支持这个请求方法');
}

async function route(request, env, ctx, cors) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) throw new HttpError(413, 'payload_too_large', '请求内容太大（上限 1 MB）');

  if (path === '/health') {
    allow(method, 'GET', 'HEAD');
    return json({ ok: true, notion: notionConfigured(env), search: searchConfigured(env) }, 200, cors);
  }
  if (path === '/auth/login') {
    allow(method, 'GET');
    return handleLogin(env, url);
  }
  if (path === '/auth/callback') {
    allow(method, 'GET');
    return handleCallback(request, env, ctx, url);
  }
  if (path.startsWith('/api/')) {
    const origin = request.headers.get('Origin');
    if (origin && !isAllowedOrigin(origin, env)) {
      throw new HttpError(403, 'forbidden_origin', '这个网站无权调用本服务');
    }
    if (path === '/api/search') {
      allow(method, 'GET');
      return handleSearch(request, env, ctx, url, cors);
    }
    if (path === '/api/me') {
      allow(method, 'GET');
      return withNotion(request, env, async (nctx, session) => {
        await getSelf(nctx);
        const s = session.data;
        return json(
          { workspace: { id: s.workspace_id || null, name: s.workspace_name || null, icon: s.workspace_icon || null }, bot_id: s.bot_id || null },
          200,
          cors
        );
      });
    }
    if (path === '/api/pages') {
      allow(method, 'GET');
      const query = (url.searchParams.get('query') || '').trim().slice(0, 100);
      const cursor = (url.searchParams.get('cursor') || '').trim();
      if (cursor && !/^[A-Za-z0-9_-]{1,100}$/.test(cursor)) throw new HttpError(400, 'invalid_cursor', '分页参数无效');
      return withNotion(request, env, async (nctx) => json(await searchPages(nctx, { query, cursor: cursor || undefined, pageSize: 20 }), 200, cors));
    }
    const m = /^\/api\/pages\/([^/]+)$/.exec(path);
    if (m) {
      allow(method, 'GET');
      let raw = m[1];
      try {
        raw = decodeURIComponent(raw);
      } catch {
        /* 保持原样 */
      }
      const id = normalizeId(raw);
      if (!id) throw new HttpError(400, 'invalid_id', '页面 ID 无效');
      return withNotion(request, env, async (nctx) =>
        json(await fetchPage(nctx, id, { maxDepth: LIMITS.importDepth, maxBlocks: LIMITS.importBlocks }), 200, cors)
      );
    }
    if (path === '/api/export') {
      allow(method, 'POST');
      return handleExport(request, env, cors);
    }
    if (path === '/api/logout') {
      allow(method, 'POST');
      return handleLogout(request, env, ctx, cors);
    }
    throw new HttpError(404, 'not_found', '没有这个接口');
  }
  if (path === '/') {
    allow(method, 'GET', 'HEAD');
    return json({ name: 'quant-kb-notion', ok: true }, 200, cors);
  }
  throw new HttpError(404, 'not_found', '没有这个接口');
}

/* ------------------------------------------------------------------ */
/* OAuth                                                               */
/* ------------------------------------------------------------------ */

async function handleLogin(env, url) {
  if (!notionConfigured(env)) throw new HttpError(503, 'notion_not_configured', '站点还没有配置 Notion 连接');
  const ret = validateReturnUrl(url.searchParams.get('return'), allowedOrigins(env));
  if (!ret) throw new HttpError(400, 'invalid_return', '返回地址无效，或者不在允许的网站列表里');
  const state = randomId(24);
  await env.SESSIONS.put(`state:${state}`, JSON.stringify({ return: ret, created: Date.now() }), { expirationTtl: STATE_TTL });
  const auth = new URL('https://api.notion.com/v1/oauth/authorize');
  auth.searchParams.set('client_id', env.NOTION_CLIENT_ID);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('owner', 'user');
  auth.searchParams.set('redirect_uri', redirectUri(env, url));
  auth.searchParams.set('state', state);
  return redirect(auth.toString(), { 'Set-Cookie': stateCookie(state, STATE_TTL, url) });
}

async function handleCallback(request, env, ctx, url) {
  const sp = url.searchParams;
  const clear = { 'Set-Cookie': stateCookie('', 0, url) };
  const allowed = allowedOrigins(env);
  const state = sp.get('state') || '';

  let stored = null;
  if (env.SESSIONS && /^[A-Za-z0-9_-]{16,64}$/.test(state)) {
    try {
      const raw = await env.SESSIONS.get(`state:${state}`);
      stored = raw ? JSON.parse(raw) : null;
    } catch {
      stored = null;
    }
  }
  const ret = stored && validateReturnUrl(stored.return, allowed);
  if (!ret) {
    const fallback = validateReturnUrl(env.DEFAULT_RETURN_URL, allowed);
    if (fallback) return redirect(`${fallback}#notion_error=invalid_state`, clear);
    return json({ error: 'invalid_state', message: '登录链接已失效，请回到网站重新连接 Notion' }, 400, clear);
  }
  waitUntil(ctx, env.SESSIONS.delete(`state:${state}`)); // state 只能用一次

  const fail = (code) => redirect(`${ret}#notion_error=${code}`, clear);
  try {
    if (readCookie(request, STATE_COOKIE) !== state) return fail('invalid_state');
    const error = sp.get('error');
    if (error) return fail(error === 'access_denied' ? 'access_denied' : 'server_error');
    const code = sp.get('code');
    if (!code || !notionConfigured(env)) return fail(code ? 'server_error' : 'token_exchange_failed');

    let tok;
    try {
      tok = await exchangeCode({
        clientId: env.NOTION_CLIENT_ID,
        clientSecret: env.NOTION_CLIENT_SECRET,
        code,
        redirectUri: redirectUri(env, url),
        version: notionVersion(env)
      });
    } catch (err) {
      console.warn('Notion token exchange failed', err && err.status, err && err.code);
      return fail('token_exchange_failed');
    }

    const sid = randomId(32);
    await env.SESSIONS.put(`sess:${sid}`, JSON.stringify(sessionFromToken(tok)), { expirationTtl: SESSION_TTL });
    return redirect(`${ret}#notion_session=${sid}`, clear);
  } catch (err) {
    console.error('OAuth callback error', err && err.stack ? err.stack : err);
    return fail('server_error');
  }
}

/* ------------------------------------------------------------------ */
/* 会话                                                                */
/* ------------------------------------------------------------------ */

function bearerSid(request) {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get('Authorization') || '');
  return m && SID_RE.test(m[1]) ? m[1] : null;
}

async function requireSession(request, env) {
  if (!notionConfigured(env)) throw new HttpError(503, 'notion_not_configured', '站点还没有配置 Notion 连接');
  const sid = bearerSid(request);
  if (!sid) throw unauthorized('请先连接 Notion');
  const raw = await env.SESSIONS.get(`sess:${sid}`);
  if (!raw) throw unauthorized('Notion 连接已失效，请重新连接');
  try {
    return { sid, data: JSON.parse(raw) };
  } catch {
    throw unauthorized('Notion 连接已失效，请重新连接');
  }
}

async function saveSession(env, session) {
  const created = Number(session.data.created) || Date.now();
  const ttl = Math.max(60, Math.floor(SESSION_TTL - (Date.now() - created) / 1000));
  await env.SESSIONS.put(`sess:${session.sid}`, JSON.stringify(session.data), { expirationTtl: ttl });
}

function notionFor(env, session) {
  const nctx = createNotionContext({
    token: session.data.access_token,
    version: notionVersion(env),
    budget: { left: callBudget(env) }
  });
  // 公共连接会拿到 refresh token：遇到 401 或 token 即将过期时刷新一次
  nctx.onUnauthorized = async () => {
    const rt = session.data.refresh_token;
    if (!rt || session.refreshed) return null;
    session.refreshed = true;
    try {
      const tok = await refreshAccessToken({
        clientId: env.NOTION_CLIENT_ID,
        clientSecret: env.NOTION_CLIENT_SECRET,
        refreshToken: rt,
        version: notionVersion(env)
      });
      const next = { ...session.data, access_token: tok.access_token, refresh_token: tok.refresh_token || rt };
      const exp = Number(tok.expires_in);
      if (Number.isFinite(exp) && exp > 0) next.expires_at = Date.now() + exp * 1000;
      else delete next.expires_at;
      session.data = next;
      await saveSession(env, session);
      return tok.access_token;
    } catch (err) {
      console.warn('Notion token refresh failed', err && err.status);
      return null;
    }
  };
  return nctx;
}

async function withNotion(request, env, fn) {
  const session = await requireSession(request, env);
  return withNotionSession(env, session, fn);
}

/** 带刷新与 401 清理的 Notion 调用：Notion 返回 401 且刷新失败时删除会话并返回 401。 */
async function withNotionSession(env, session, fn) {
  const nctx = notionFor(env, session);
  if (session.data.expires_at && Number(session.data.expires_at) < Date.now() + 60000) {
    const fresh = await nctx.onUnauthorized();
    if (fresh) nctx.token = fresh;
  }
  try {
    return await fn(nctx, session);
  } catch (err) {
    if (err instanceof NotionError && err.status === 401) {
      await env.SESSIONS.delete(`sess:${session.sid}`).catch(() => {});
      throw unauthorized('Notion 授权已失效，请重新连接');
    }
    throw err;
  }
}

async function handleLogout(request, env, ctx, cors) {
  const session = await requireSession(request, env);
  await env.SESSIONS.delete(`sess:${session.sid}`);
  if (session.data.access_token) {
    waitUntil(
      ctx,
      revokeToken({
        clientId: env.NOTION_CLIENT_ID,
        clientSecret: env.NOTION_CLIENT_SECRET,
        token: session.data.access_token,
        version: notionVersion(env)
      })
    );
  }
  return json({ ok: true }, 200, cors);
}

/* ------------------------------------------------------------------ */
/* 导出                                                                */
/* ------------------------------------------------------------------ */

async function handleExport(request, env, cors) {
  const session = await requireSession(request, env);
  const body = await readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'invalid_body', '请求内容格式不对');
  const parentId = normalizeId(typeof body.parent_page_id === 'string' ? body.parent_page_id : '');
  if (!parentId) throw new HttpError(400, 'invalid_parent', '请先选择要导出到哪个 Notion 页面');
  const title = (typeof body.title === 'string' ? body.title.trim() : '') || DEFAULT_EXPORT_TITLE;
  if (Array.from(title).length > 200) throw new HttpError(400, 'title_too_long', '标题不能超过 200 个字');
  if (!Array.isArray(body.blocks) || !body.blocks.length) throw new HttpError(400, 'empty_export', '导出篮是空的');
  const total = countBlocks(body.blocks);
  if (total > LIMITS.exportBlocks) {
    throw new HttpError(400, 'too_many_blocks', `一次最多导出 ${LIMITS.exportBlocks} 个块（当前 ${total} 个），请分批导出`);
  }
  const plan = buildExportPlan(body.blocks);
  const calls = countPlanCalls(plan);
  const budget = callBudget(env) - 1;
  if (calls > budget) {
    throw new HttpError(400, 'too_complex', `内容的嵌套层级太多，需要 ${calls} 次 Notion 请求，超过了单次导出的上限 ${budget} 次。请减少嵌套或分批导出`);
  }
  return withNotionSession(env, session, async (nctx) => {
    const res = await executeExportPlan(nctx, { parentId, title, plan });
    return json({ id: res.id, url: res.url }, 200, cors);
  });
}

/* ------------------------------------------------------------------ */
/* 搜索                                                                */
/* ------------------------------------------------------------------ */

async function cacheMatch(key) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return null;
    return (await caches.default.match(key)) || null;
  } catch {
    return null;
  }
}

async function cachePut(key, response) {
  try {
    if (typeof caches === 'undefined' || !caches.default) return;
    await caches.default.put(key, response);
  } catch {
    /* 缓存失败不影响结果 */
  }
}

/** 固定窗口限流：KV 键 rl:<ip>:<窗口序号>，TTL 比窗口略长。 */
export async function checkRateLimit(kv, ip, now = Date.now()) {
  const win = Math.floor(now / (RATE_WINDOW * 1000));
  const key = `rl:${ip}:${win}`;
  const retryAfter = Math.max(1, Math.ceil(((win + 1) * RATE_WINDOW * 1000 - now) / 1000));
  let count = 0;
  try {
    count = parseInt((await kv.get(key)) || '0', 10) || 0;
  } catch {
    count = 0;
  }
  if (count >= RATE_LIMIT) return { ok: false, retryAfter };
  return { ok: true, key, next: count + 1, retryAfter };
}

async function handleSearch(request, env, ctx, url, cors) {
  if (!searchConfigured(env)) throw new HttpError(503, 'search_not_configured', '站点还没有配置搜索服务');
  const provider = providerFromEnv(env);
  const q = (url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim();
  const qLen = Array.from(q).length;
  if (qLen < 1 || qLen > 120) throw new HttpError(400, 'invalid_query', '请输入 1 到 120 个字的关键词');
  let n = parseInt(url.searchParams.get('n') || '8', 10);
  if (!Number.isFinite(n)) n = 8;
  n = Math.max(1, Math.min(10, n));
  const langParam = (url.searchParams.get('lang') || '').toLowerCase();
  const lang = langParam === 'zh' || langParam === 'en' ? langParam : '';

  const keyUrl = new URL('/__search-cache', url.origin);
  keyUrl.searchParams.set('p', provider);
  keyUrl.searchParams.set('n', String(n));
  keyUrl.searchParams.set('lang', lang);
  keyUrl.searchParams.set('q', q.toLowerCase());
  const cacheKey = new Request(keyUrl.toString(), { method: 'GET' });

  const hit = await cacheMatch(cacheKey);
  if (hit) {
    const text = await hit.text();
    return new Response(text, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Cache': 'HIT', ...cors }
    });
  }

  if (env.SESSIONS) {
    const ip = ipBucket(request.headers.get('CF-Connecting-IP'));
    const rl = await checkRateLimit(env.SESSIONS, ip);
    if (!rl.ok) {
      throw new HttpError(429, 'rate_limited', `搜索太频繁，请 ${rl.retryAfter} 秒后再试`, { retry_after: rl.retryAfter });
    }
    waitUntil(ctx, env.SESSIONS.put(rl.key, String(rl.next), { expirationTtl: RATE_WINDOW + 60 }));
  }

  const data = await runSearch({ provider, key: env.SEARCH_API_KEY, q, n, lang });
  const text = JSON.stringify(data);
  waitUntil(
    ctx,
    cachePut(
      cacheKey,
      new Response(text, {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${SEARCH_CACHE_TTL}` }
      })
    )
  );
  return new Response(text, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Cache': 'MISS', ...cors }
  });
}
