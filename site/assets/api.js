/* 与 Cloudflare Worker 后端通信：window.KBApi
   后端地址来自 config.js 的 window.KB_CONFIG.api；为空时 configured=false，前端显示设置提示。
   会话 ID 存在 localStorage（kb.notion.session），请求时放在 Authorization: Bearer 头里。 */
(() => {
'use strict';
const cfg = window.KB_CONFIG || {};
const base = String(cfg.api || '').trim().replace(/\/+$/, '');
const SKEY = 'kb.notion.session';
class ApiError extends Error {
  constructor(status, code, message, extra) { super(message || code); this.name = 'ApiError'; this.status = status; this.code = code; this.extra = extra || {}; }
}
const getSid = () => { try { return localStorage.getItem(SKEY) || ''; } catch (e) { return ''; } };
const setSid = s => { try { if (s) localStorage.setItem(SKEY, s); else localStorage.removeItem(SKEY); } catch (e) { /* 隐私模式 */ } };
async function call(path, { method = 'GET', body, auth = false, query, timeout = 25000 } = {}) {
  if (!base) throw new ApiError(0, 'not_configured', '站点还没有配置后端地址');
  const u = new URL(base + path);
  if (query) Object.keys(query).forEach(k => { const v = query[k]; if (v != null && v !== '') u.searchParams.set(k, String(v)); });
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth) { const s = getSid(); if (!s) throw new ApiError(401, 'unauthorized', '请先连接 Notion'); headers.Authorization = 'Bearer ' + s; }
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
  let res;
  try { res = await fetch(u.toString(), { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ac.signal, credentials: 'omit', cache: 'no-store' }); }
  catch (e) { throw new ApiError(0, e && e.name === 'AbortError' ? 'timeout' : 'network', e && e.name === 'AbortError' ? '请求超时，请稍后再试' : '连不上后端服务，请检查网络后再试'); }
  finally { clearTimeout(t); }
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    if (res.status === 401 && auth) setSid('');
    throw new ApiError(res.status, (data && data.error) || 'http_' + res.status, (data && data.message) || `请求失败（HTTP ${res.status}）`, data || {});
  }
  return data;
}
let healthP = null;
window.KBApi = {
  base, configured: !!base, ApiError,
  session: getSid, setSession: setSid,
  health: () => (healthP = healthP || call('/health', { timeout: 8000 }).catch(e => { healthP = null; throw e; })),
  loginUrl: ret => base + '/auth/login?return=' + encodeURIComponent(ret),
  me: () => call('/api/me', { auth: true }),
  pages: (query, cursor) => call('/api/pages', { auth: true, query: { query, cursor } }),
  page: id => call('/api/pages/' + encodeURIComponent(id), { auth: true, timeout: 60000 }),
  exportBlocks: (parentId, title, blocks) => call('/api/export', { method: 'POST', auth: true, body: { parent_page_id: parentId, title, blocks }, timeout: 90000 }),
  logout: async () => { try { await call('/api/logout', { method: 'POST', auth: true }); } catch (e) { /* 本地照样退出 */ } finally { setSid(''); } },
  search: (q, n = 8, lang = 'zh') => call('/api/search', { query: { q, n, lang }, timeout: 20000 })
};
})();
