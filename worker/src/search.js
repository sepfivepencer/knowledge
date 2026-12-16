/**
 * 网页搜索：Tavily 与 Brave Search 适配器，统一成站点使用的结果格式：
 *   { title, url, snippet, source, published: null | 'YYYY-MM-DD' }
 *
 * 参考文档（2026-12）：
 *   Tavily  https://docs.tavily.com/documentation/api-reference/endpoint/search
 *   Brave   https://api-dashboard.search.brave.com/api-reference/web/search/post
 *           https://api-dashboard.search.brave.com/app/documentation/web-search
 */

export const PROVIDERS = ['tavily', 'brave'];
export const SNIPPET_MAX = 240;
export const TITLE_MAX = 200;

export class SearchError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message);
    this.name = 'SearchError';
    this.status = status;
    this.code = code;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

export function providerFromEnv(env) {
  const p = String((env && env.SEARCH_PROVIDER) || 'tavily').trim().toLowerCase();
  return PROVIDERS.includes(p) ? p : null;
}

/* ------------------------------------------------------------------ */
/* 文本清洗                                                            */
/* ------------------------------------------------------------------ */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', middot: '·', bull: '•',
  copy: '©', reg: '®', trade: '™', times: '×', divide: '÷', yen: '¥', euro: '€', pound: '£', deg: '°'
};

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return ' ';
      return String.fromCodePoint(code);
    }
    const v = NAMED_ENTITIES[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

/** 去掉 HTML 标签、解码实体、压缩空白。 */
export function stripHtml(s) {
  if (s === null || s === undefined) return '';
  let t = String(s)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, '');
  t = decodeEntities(t);
  return t.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}

/** Tavily 的 content 常带 Markdown 残留（标题井号、链接、表格线），顺手清掉。 */
export function cleanSnippet(s) {
  let t = stripHtml(s);
  t = t
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\((?:https?:)?[^)]*\)/g, '$1')
    .replace(/(^|\s)#{1,6}\s+/g, '$1')
    .replace(/\|?\s*:?-{3,}:?\s*\|/g, ' ')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/(\s*·\s*){2,}/g, ' · ')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/(\s·)+\s*$/g, '')
    .replace(/^\s*·\s*/g, '');
  return t.replace(/\s+/g, ' ').trim();
}

/** 按字符（码点）截断，超出时以省略号结尾，总长不超过 max。 */
export function capText(s, max) {
  const chars = Array.from(String(s || ''));
  if (chars.length <= max) return chars.join('');
  return chars.slice(0, max - 1).join('').trimEnd() + '…';
}

export function safeUrl(u) {
  if (typeof u !== 'string' || !u || u.length > 4096) return null;
  try {
    const url = new URL(u.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function hostnameOf(u) {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** 把各种日期写法转成 YYYY-MM-DD；无法识别时返回 null。 */
export function toIsoDate(v, now = new Date()) {
  if (v === null || v === undefined || v === '') return null;
  let d = null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    d = new Date(v > 1e12 ? v : v * 1000);
  } else if (typeof v === 'string') {
    const s = v.trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(s);
    if (m) {
      const y = +m[1];
      const mo = +m[2];
      const da = +m[3];
      if (mo < 1 || mo > 12 || da < 1 || da > 31) return null;
      if (y < 1990 || y > now.getUTCFullYear() + 1) return null;
      return `${m[1]}-${m[2]}-${m[3]}`;
    }
    const t = Date.parse(s);
    if (Number.isNaN(t)) return null;
    d = new Date(t);
  } else {
    return null;
  }
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  if (y < 1990 || y > now.getUTCFullYear() + 1) return null;
  return d.toISOString().slice(0, 10);
}

function finalize(items, n) {
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const url = safeUrl(it.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const source = hostnameOf(url);
    const title = capText(stripHtml(it.title), TITLE_MAX) || source;
    out.push({
      title,
      url,
      snippet: capText(it.clean ? cleanSnippet(it.snippet) : stripHtml(it.snippet), SNIPPET_MAX),
      source,
      published: toIsoDate(it.published)
    });
    if (out.length >= n) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 结果归一化                                                          */
/* ------------------------------------------------------------------ */

export function normalizeTavily(data, n = 8) {
  const list = data && Array.isArray(data.results) ? data.results : [];
  return finalize(
    list.map((r) => ({ title: r && r.title, url: r && r.url, snippet: r && r.content, published: r && r.published_date, clean: true })),
    n
  );
}

export function normalizeBrave(data, n = 8) {
  const list = data && data.web && Array.isArray(data.web.results) ? data.web.results : [];
  return finalize(
    list.map((r) => ({
      title: r && r.title,
      url: r && r.url,
      snippet: (r && r.description) || (r && Array.isArray(r.extra_snippets) ? r.extra_snippets[0] : ''),
      published: (r && (r.page_age || r.age)) || null
    })),
    n
  );
}

/* ------------------------------------------------------------------ */
/* 请求                                                                */
/* ------------------------------------------------------------------ */

export function tavilyRequest(q, n, lang) {
  const body = {
    query: q,
    max_results: n,
    search_depth: 'basic', // 每次 1 个 credit
    topic: 'general',
    include_answer: false,
    include_raw_content: false,
    include_images: false,
    include_published_date: true
  };
  if (lang === 'zh' || lang === 'en') body.language = lang;
  return body;
}

export function braveUrl(q, n, lang) {
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', q);
  url.searchParams.set('count', String(n));
  if (lang === 'zh') url.searchParams.set('search_lang', 'zh-hans');
  else if (lang === 'en') url.searchParams.set('search_lang', 'en');
  url.searchParams.set('safesearch', 'moderate');
  url.searchParams.set('text_decorations', 'false');
  return url.toString();
}

function retryAfterOf(res, fallback) {
  const v = res.headers && res.headers.get('Retry-After');
  const n = Number(v);
  if (v && Number.isFinite(n) && n > 0) return Math.ceil(n);
  return fallback;
}

function providerError(res) {
  const s = res.status;
  if (s === 429) return new SearchError(429, 'rate_limited', '搜索服务繁忙，请稍后再试', retryAfterOf(res, 30));
  if (s === 401 || s === 403) return new SearchError(502, 'search_auth_failed', '搜索服务的 API Key 无效或已过期，请联系站点主人');
  if (s === 402 || s === 432 || s === 433) return new SearchError(503, 'search_quota_exceeded', '搜索服务的额度已经用完，请稍后再试');
  if (s === 400 || s === 422) return new SearchError(502, 'search_bad_request', '搜索服务拒绝了这次请求，请换个关键词试试');
  return new SearchError(502, 'search_failed', '搜索服务暂时不可用，请稍后再试');
}

function timeoutSignal(ms) {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined;
}

export async function runSearch({ provider, key, q, n = 8, lang = 'zh', fetchImpl, timeoutMs = 10000 }) {
  const f = fetchImpl || ((...a) => fetch(...a));
  let res;
  try {
    if (provider === 'tavily') {
      res = await f('https://api.tavily.com/search', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(tavilyRequest(q, n, lang)),
        signal: timeoutSignal(timeoutMs)
      });
    } else if (provider === 'brave') {
      res = await f(braveUrl(q, n, lang), {
        method: 'GET',
        headers: { Accept: 'application/json', 'X-Subscription-Token': key },
        signal: timeoutSignal(timeoutMs)
      });
    } else {
      throw new SearchError(503, 'search_not_configured', '站点还没有配置搜索服务');
    }
  } catch (err) {
    if (err instanceof SearchError) throw err;
    throw new SearchError(504, 'search_timeout', '搜索服务没有响应，请重试');
  }
  if (!res.ok) throw providerError(res);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new SearchError(502, 'search_failed', '搜索服务返回了无法识别的结果');
  }
  const results = provider === 'tavily' ? normalizeTavily(data, n) : normalizeBrave(data, n);
  return { provider, query: q, results };
}
