/**
 * Notion API 辅助函数、块格式转换、富文本拆分与导出分块。
 *
 * 站点使用的块格式（Block）：
 *   { type, rich, checked, language, icon, url, caption, expression, rows, children }
 * RichText：{ text, href?, bold?, italic?, strikethrough?, underline?, code? }
 *
 * 参考文档（2026-12）：
 *   https://developers.notion.com/reference/versioning
 *   https://developers.notion.com/reference/request-limits
 *   https://developers.notion.com/reference/post-search
 *   https://developers.notion.com/reference/post-page
 *   https://developers.notion.com/reference/patch-block-children
 *   https://developers.notion.com/reference/block
 */

export const NOTION_API = 'https://api.notion.com/v1';
/** 当前最新的 Notion-Version（2026-11-30 发布）。可用环境变量 NOTION_VERSION 覆盖。 */
export const NOTION_VERSION = '2026-12-01';

export const LIMITS = {
  text: 2000, // 每段富文本 text.content 的上限
  url: 2000, // 任何 URL 的上限
  equation: 1000, // 公式表达式上限
  array: 100, // 任何数组（子块、富文本段）的上限
  elements: 900, // 单个请求的块数（Notion 上限 1000，留余量）
  bytes: 450000, // 单个请求体字节数（Notion 上限 500KB，留余量）
  tableWidth: 100,
  importDepth: 3,
  importBlocks: 800,
  exportBlocks: 1000,
  maxDepth: 12 // 站点块的最大嵌套深度，超出部分忽略
};

export const DEFAULT_EXPORT_TITLE = '量化交易从零到一 · 我的笔记';

/* ------------------------------------------------------------------ */
/* 请求                                                                */
/* ------------------------------------------------------------------ */

export class NotionError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message || code || `Notion HTTP ${status}`);
    this.name = 'NotionError';
    this.status = status;
    this.code = code || '';
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }
}

export function parseRetryAfter(value) {
  if (value === null || value === undefined || value === '') return undefined;
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(1, Math.ceil(n));
  const t = Date.parse(String(value));
  if (!Number.isNaN(t)) return Math.max(1, Math.ceil((t - Date.now()) / 1000));
  return undefined;
}

const defaultFetch = (...args) => fetch(...args);

async function safeJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * ctx：{ token, version, budget: { left }, fetch, onUnauthorized }
 * onUnauthorized 返回新的 access token（刷新成功）或 null。
 */
export function createNotionContext({ token, version = NOTION_VERSION, budget, fetchImpl } = {}) {
  return {
    token,
    version: version || NOTION_VERSION,
    budget: budget || { left: Infinity },
    fetch: fetchImpl || defaultFetch,
    onUnauthorized: null
  };
}

function buildUrl(path, query) {
  let url = NOTION_API + path;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const s = qs.toString();
    if (s) url += '?' + s;
  }
  return url;
}

export async function notionRequest(ctx, method, path, { body, query } = {}) {
  let retried = false;
  for (;;) {
    if (ctx.budget && ctx.budget.left <= 0) {
      throw new NotionError(503, 'budget_exhausted', 'Notion call budget exhausted');
    }
    if (ctx.budget) ctx.budget.left -= 1;
    const headers = {
      Authorization: `Bearer ${ctx.token}`,
      'Notion-Version': ctx.version || NOTION_VERSION,
      Accept: 'application/json'
    };
    const init = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await ctx.fetch(buildUrl(path, query), init);
    const data = await safeJson(res);
    if (res.ok) return data || {};
    if (res.status === 401 && !retried && typeof ctx.onUnauthorized === 'function') {
      retried = true;
      const fresh = await ctx.onUnauthorized();
      if (fresh) {
        ctx.token = fresh;
        continue;
      }
    }
    const retryAfter =
      parseRetryAfter(res.headers && res.headers.get('Retry-After')) ??
      parseRetryAfter(data && data.additional_data && data.additional_data.retry_after);
    throw new NotionError(res.status, data && data.code, data && data.message, retryAfter);
  }
}

/* ------------------------------------------------------------------ */
/* OAuth                                                               */
/* ------------------------------------------------------------------ */

export function basicAuth(clientId, clientSecret) {
  return 'Basic ' + btoa(`${clientId}:${clientSecret}`);
}

async function oauthCall(path, { clientId, clientSecret, body, version = NOTION_VERSION, fetchImpl }) {
  const f = fetchImpl || defaultFetch;
  const res = await f(NOTION_API + path, {
    method: 'POST',
    headers: {
      Authorization: basicAuth(clientId, clientSecret),
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Notion-Version': version || NOTION_VERSION
    },
    body: JSON.stringify(body)
  });
  const data = await safeJson(res);
  if (!res.ok) {
    const code = (data && (data.error || data.code)) || 'oauth_error';
    const message = data && (data.error_description || data.message);
    throw new NotionError(res.status, code, message);
  }
  return data || {};
}

/** POST /v1/oauth/token，grant_type=authorization_code。 */
export async function exchangeCode({ clientId, clientSecret, code, redirectUri, version, fetchImpl }) {
  const body = { grant_type: 'authorization_code', code };
  if (redirectUri) body.redirect_uri = redirectUri;
  const data = await oauthCall('/oauth/token', { clientId, clientSecret, body, version, fetchImpl });
  if (!data.access_token) throw new NotionError(502, 'invalid_token_response', 'No access_token');
  return data;
}

/** POST /v1/oauth/token，grant_type=refresh_token。每次都会返回新的 access token 和 refresh token。 */
export async function refreshAccessToken({ clientId, clientSecret, refreshToken, version, fetchImpl }) {
  const body = { grant_type: 'refresh_token', refresh_token: refreshToken };
  const data = await oauthCall('/oauth/token', { clientId, clientSecret, body, version, fetchImpl });
  if (!data.access_token) throw new NotionError(502, 'invalid_token_response', 'No access_token');
  return data;
}

/** POST /v1/oauth/revoke（断开连接时尽力撤销 token）。 */
export async function revokeToken({ clientId, clientSecret, token, version, fetchImpl }) {
  return oauthCall('/oauth/revoke', { clientId, clientSecret, body: { token }, version, fetchImpl });
}

/** 由 token 响应生成会话数据（只存在 KV 里，永远不发给浏览器）。 */
export function sessionFromToken(tok, now = Date.now()) {
  const s = {
    access_token: tok.access_token,
    workspace_id: tok.workspace_id || null,
    workspace_name: tok.workspace_name || null,
    workspace_icon: tok.workspace_icon || null,
    bot_id: tok.bot_id || null,
    created: now
  };
  if (tok.refresh_token) s.refresh_token = tok.refresh_token;
  const exp = Number(tok.expires_in);
  if (Number.isFinite(exp) && exp > 0) s.expires_at = now + exp * 1000;
  return s;
}

/* ------------------------------------------------------------------ */
/* 小工具                                                              */
/* ------------------------------------------------------------------ */

export function safeHttpUrl(value, max = LIMITS.url) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || s.length > max) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : null;
  } catch {
    return null;
  }
}

export function normalizeHref(value, max = LIMITS.url) {
  if (typeof value !== 'string' || !value) return null;
  let s = value.trim();
  if (s.startsWith('/') && !s.startsWith('//')) s = 'https://www.notion.so' + s;
  return safeHttpUrl(s, max);
}

/** 接受带或不带连字符的 32 位十六进制 ID，或末尾带 ID 的 Notion 网址；返回带连字符的 UUID。 */
export function normalizeId(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || s.length > 300) return null;
  let hex = null;
  if (/^[0-9a-f]{32}$/i.test(s)) hex = s;
  else if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) hex = s.replace(/-/g, '');
  else {
    const m = /([0-9a-f]{32})(?:[?#].*)?$/i.exec(s);
    if (m && /^https:\/\/([a-z0-9-]+\.)*notion\.(so|site|com)\//i.test(s)) hex = m[1];
  }
  if (!hex) return null;
  hex = hex.toLowerCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function plainText(rich) {
  if (!Array.isArray(rich)) return '';
  return rich
    .map((r) => {
      if (!r) return '';
      if (typeof r === 'string') return r;
      if (typeof r.plain_text === 'string') return r.plain_text;
      if (r.text && typeof r.text.content === 'string') return r.text.content;
      if (typeof r.text === 'string') return r.text;
      return '';
    })
    .join('');
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const encoder = new TextEncoder();
function byteLength(obj) {
  return encoder.encode(JSON.stringify(obj)).length;
}

/* ------------------------------------------------------------------ */
/* 代码语言                                                            */
/* ------------------------------------------------------------------ */

export const CODE_LANGUAGES = new Set([
  'abap', 'arduino', 'bash', 'basic', 'c', 'clojure', 'coffeescript', 'c++', 'c#', 'css', 'dart', 'diff',
  'docker', 'elixir', 'elm', 'erlang', 'flow', 'fortran', 'f#', 'gherkin', 'glsl', 'go', 'graphql', 'groovy',
  'haskell', 'html', 'java', 'javascript', 'json', 'julia', 'kotlin', 'latex', 'less', 'lisp', 'livescript',
  'lua', 'makefile', 'markdown', 'markup', 'matlab', 'mermaid', 'nix', 'objective-c', 'ocaml', 'pascal',
  'perl', 'php', 'plain text', 'powershell', 'prolog', 'protobuf', 'python', 'r', 'reason', 'ruby', 'rust',
  'sass', 'scala', 'scheme', 'scss', 'shell', 'sql', 'swift', 'typescript', 'vb.net', 'verilog', 'vhdl',
  'visual basic', 'webassembly', 'xml', 'yaml', 'java/c/c++/c#'
]);

const LANGUAGE_ALIASES = {
  py: 'python', python3: 'python', py3: 'python', ipython: 'python', jupyter: 'python',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', node: 'javascript',
  ts: 'typescript', tsx: 'typescript',
  sh: 'shell', zsh: 'shell', console: 'shell', terminal: 'shell', shellscript: 'shell', cmd: 'shell', bat: 'shell',
  cpp: 'c++', cxx: 'c++', cc: 'c++', h: 'c', cs: 'c#', csharp: 'c#', fsharp: 'f#',
  golang: 'go', rs: 'rust', rb: 'ruby', kt: 'kotlin', kts: 'kotlin',
  yml: 'yaml', md: 'markdown', tex: 'latex', katex: 'latex',
  text: 'plain text', txt: 'plain text', plaintext: 'plain text', plain: 'plain text', none: 'plain text', '': 'plain text',
  dockerfile: 'docker', objc: 'objective-c', 'objective c': 'objective-c',
  ps1: 'powershell', pwsh: 'powershell', vb: 'visual basic', vbnet: 'vb.net', wasm: 'webassembly',
  htm: 'html', xhtml: 'html', svg: 'xml', proto: 'protobuf', make: 'makefile', mk: 'makefile',
  mysql: 'sql', postgresql: 'sql', postgres: 'sql', psql: 'sql', sqlite: 'sql', tsql: 'sql', plsql: 'sql',
  jsonc: 'json', json5: 'json', ml: 'ocaml', clj: 'clojure', ex: 'elixir', exs: 'elixir', erl: 'erlang',
  hs: 'haskell', jl: 'julia', pl: 'perl', mmd: 'mermaid', gql: 'graphql', coffee: 'coffeescript',
  m: 'matlab', octave: 'matlab', ino: 'arduino'
};

export function normalizeLanguage(lang) {
  if (typeof lang !== 'string') return 'plain text';
  const k = lang.trim().toLowerCase();
  if (CODE_LANGUAGES.has(k)) return k;
  if (Object.prototype.hasOwnProperty.call(LANGUAGE_ALIASES, k)) return LANGUAGE_ALIASES[k];
  return 'plain text';
}

/* ------------------------------------------------------------------ */
/* 富文本：Notion → 站点                                               */
/* ------------------------------------------------------------------ */

const MARKS = ['bold', 'italic', 'strikethrough', 'underline', 'code'];

function sameMarks(a, b) {
  return (a.href || '') === (b.href || '') && MARKS.every((k) => !!a[k] === !!b[k]);
}

export function richFromNotion(arr) {
  const out = [];
  if (!Array.isArray(arr)) return out;
  for (const r of arr) {
    if (!r || typeof r !== 'object') continue;
    const text =
      typeof r.plain_text === 'string'
        ? r.plain_text
        : r.text && typeof r.text.content === 'string'
          ? r.text.content
          : '';
    if (!text) continue;
    const item = { text };
    const href = normalizeHref(r.href || (r.text && r.text.link && r.text.link.url) || '', 8192);
    if (href) item.href = href;
    const a = r.annotations || {};
    for (const k of MARKS) if (a[k]) item[k] = true;
    const prev = out[out.length - 1];
    if (prev && sameMarks(prev, item)) prev.text += text;
    else out.push(item);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 富文本：站点 → Notion（超过 2000 字自动拆段）                         */
/* ------------------------------------------------------------------ */

/** 按 UTF-16 长度切分，不会把代理对（emoji 等）切成两半。 */
export function splitText(s, max = LIMITS.text) {
  const str = String(s);
  if (str.length <= max) return [str];
  const out = [];
  let i = 0;
  while (i < str.length) {
    let end = Math.min(i + max, str.length);
    if (end < str.length) {
      const c = str.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end -= 1;
    }
    out.push(str.slice(i, end));
    i = end;
  }
  return out;
}

function toRichList(rich) {
  if (typeof rich === 'string') return [{ text: rich }];
  return Array.isArray(rich) ? rich : [];
}

export function richToNotion(rich, { color } = {}) {
  const out = [];
  for (const r of toRichList(rich)) {
    if (r === null || r === undefined) continue;
    const text = typeof r === 'string' ? r : typeof r.text === 'string' ? r.text : r.text == null ? '' : String(r.text);
    if (!text) continue;
    const href = typeof r === 'object' && r.href ? safeHttpUrl(String(r.href)) : null;
    const annotations = {};
    if (typeof r === 'object') for (const k of MARKS) if (r[k]) annotations[k] = true;
    if (color && color !== 'default') annotations.color = color;
    for (const piece of splitText(text)) {
      const item = { type: 'text', text: href ? { content: piece, link: { url: href } } : { content: piece } };
      if (Object.keys(annotations).length) item.annotations = { ...annotations };
      out.push(item);
    }
  }
  return out;
}

function plainFromRich(rich) {
  return toRichList(rich)
    .map((r) => (typeof r === 'string' ? r : r && r.text != null ? String(r.text) : ''))
    .join('');
}

/* ------------------------------------------------------------------ */
/* 块：Notion → 站点（导入）                                            */
/* ------------------------------------------------------------------ */

/** 透明容器：分栏、同步块、标签页。导入时把它们的子块直接展开到当前层级。 */
export const CONTAINER_TYPES = new Set(['column_list', 'column', 'synced_block', 'tab']);

const MEDIA_LABEL = { video: '视频', audio: '音频', pdf: 'PDF', file: '文件' };

function fileUrl(v, max) {
  if (!v || typeof v !== 'object') return null;
  if (v.type === 'external') return safeHttpUrl(v.external && v.external.url, max);
  if (v.type === 'file') return safeHttpUrl(v.file && v.file.url, max);
  return safeHttpUrl((v.external && v.external.url) || (v.file && v.file.url), max);
}

function unsupportedBlock(text) {
  return { type: 'unsupported', rich: [{ text: String(text || '未知内容') }] };
}

export function blocksFromNotion(nodes) {
  const out = [];
  for (const node of nodes || []) {
    const r = blockFromNotion(node);
    if (Array.isArray(r)) out.push(...r);
    else if (r) out.push(r);
  }
  return out;
}

/** node = { raw: Notion 块对象, children: node[] }（也接受直接传 Notion 块对象）。 */
export function blockFromNotion(node) {
  if (!node) return null;
  const b = node.raw || node;
  const t = b.type;
  const v = (t && b[t]) || {};
  const childNodes = node.raw ? node.children || [] : [];
  const kids = () => blocksFromNotion(childNodes);
  const withKids = (o) => {
    const k = kids();
    if (k.length) o.children = k;
    return o;
  };
  const withCaption = (o) => {
    const cap = richFromNotion(v.caption);
    if (cap.length) o.caption = cap;
    return o;
  };
  switch (t) {
    case 'paragraph':
    case 'heading_1':
    case 'heading_2':
    case 'heading_3':
    case 'bulleted_list_item':
    case 'numbered_list_item':
    case 'toggle':
    case 'quote':
      return withKids({ type: t, rich: richFromNotion(v.rich_text) });
    case 'heading_4':
      return withKids({ type: 'heading_3', rich: richFromNotion(v.rich_text) });
    case 'to_do':
      return withKids({ type: 'to_do', rich: richFromNotion(v.rich_text), checked: !!v.checked });
    case 'callout':
      return withKids({
        type: 'callout',
        rich: richFromNotion(v.rich_text),
        icon: v.icon && v.icon.type === 'emoji' && v.icon.emoji ? v.icon.emoji : null
      });
    case 'code':
      return withCaption({ type: 'code', rich: richFromNotion(v.rich_text), language: normalizeLanguage(v.language) });
    case 'equation':
      return { type: 'equation', expression: String(v.expression || '') };
    case 'divider':
      return { type: 'divider' };
    case 'bookmark':
    case 'embed':
    case 'link_preview': {
      const url = safeHttpUrl(v.url, 8192);
      if (!url) return null;
      return withCaption({ type: 'bookmark', url });
    }
    case 'image': {
      const url = fileUrl(v, 8192);
      if (!url) return unsupportedBlock('图片');
      return withCaption({ type: 'image', url });
    }
    case 'video':
    case 'audio':
    case 'pdf':
    case 'file': {
      const ext = v.type === 'external' ? safeHttpUrl(v.external && v.external.url, 8192) : null;
      if (ext) return withCaption({ type: 'bookmark', url: ext });
      const name = v.name || plainText(v.caption) || '';
      return unsupportedBlock(`${MEDIA_LABEL[t]}${name ? '：' + name : ''}`);
    }
    case 'table': {
      const rows = childNodes
        .map((c) => c.raw || c)
        .filter((r) => r && r.type === 'table_row')
        .map((r) => ((r.table_row && r.table_row.cells) || []).map((cell) => richFromNotion(cell)));
      return { type: 'table', rows };
    }
    case 'table_row':
      return null;
    case 'column_list':
    case 'column':
    case 'synced_block':
    case 'tab':
      return kids();
    case 'child_page':
      return unsupportedBlock('子页面：' + (v.title || '无标题'));
    case 'child_database':
      return unsupportedBlock('子数据库：' + (v.title || '无标题'));
    default: {
      const text = plainText(v.rich_text).trim();
      return withKids(unsupportedBlock(text || t || 'unknown'));
    }
  }
}

/* ------------------------------------------------------------------ */
/* 页面读取（导入）                                                     */
/* ------------------------------------------------------------------ */

export function pageTitle(page) {
  const props = page && page.properties;
  if (props && typeof props === 'object') {
    for (const key of Object.keys(props)) {
      const p = props[key];
      if (p && p.type === 'title') return plainText(p.title).trim();
    }
  }
  if (page && page.child_page && page.child_page.title) return String(page.child_page.title);
  return '';
}

export function iconValue(icon) {
  if (!icon || typeof icon !== 'object') return null;
  switch (icon.type) {
    case 'emoji':
      return icon.emoji || null;
    case 'external':
      return safeHttpUrl(icon.external && icon.external.url, 8192);
    case 'file':
      return safeHttpUrl(icon.file && icon.file.url, 8192);
    case 'custom_emoji':
      return safeHttpUrl(icon.custom_emoji && icon.custom_emoji.url, 8192);
    default:
      return null;
  }
}

export function pageSummary(page) {
  return {
    id: page.id,
    title: pageTitle(page) || '无标题',
    icon: iconValue(page.icon),
    url: safeHttpUrl(page.url, 8192),
    last_edited_time: page.last_edited_time || null
  };
}

/** POST /v1/search，只要页面，最多 20 条。 */
export async function searchPages(ctx, { query = '', cursor, pageSize = 20 } = {}) {
  const body = { filter: { property: 'object', value: 'page' }, page_size: Math.max(1, Math.min(20, pageSize)) };
  if (query) body.query = query;
  else body.sort = { timestamp: 'last_edited_time', direction: 'descending' };
  if (cursor) body.start_cursor = cursor;
  const data = await notionRequest(ctx, 'POST', '/search', { body });
  const results = (data.results || [])
    .filter((r) => r && r.object === 'page' && !r.in_trash && !r.archived)
    .map(pageSummary);
  return { results, next_cursor: data.has_more && data.next_cursor ? data.next_cursor : null };
}

/** 广度优先读取块树：最多 maxDepth 层、maxBlocks 个块；表格行总是读取。 */
export async function fetchBlockTree(ctx, rootId, { maxDepth = LIMITS.importDepth, maxBlocks = LIMITS.importBlocks } = {}) {
  const root = [];
  const queue = [{ id: rootId, depth: 1, target: root, nested: false }];
  let count = 0;
  let truncated = false;
  while (queue.length) {
    const job = queue.shift();
    let cursor;
    do {
      if (count >= maxBlocks || (ctx.budget && ctx.budget.left <= 0)) {
        truncated = true;
        queue.length = 0;
        break;
      }
      let data;
      try {
        data = await notionRequest(ctx, 'GET', `/blocks/${job.id}/children`, {
          query: { page_size: 100, start_cursor: cursor }
        });
      } catch (err) {
        // 嵌套块读不到（例如同步块的原块没有授权）时跳过，不影响整页
        if (job.nested && err instanceof NotionError && [400, 403, 404].includes(err.status)) {
          truncated = true;
          break;
        }
        throw err;
      }
      for (const b of data.results || []) {
        if (!b || !b.type) continue;
        if (count >= maxBlocks) {
          truncated = true;
          break;
        }
        count += 1;
        const node = { raw: b, children: [] };
        job.target.push(node);
        if (b.has_children) {
          const childDepth = CONTAINER_TYPES.has(b.type) ? job.depth : job.depth + 1;
          if (b.type === 'table' || childDepth <= maxDepth) {
            queue.push({ id: b.id, depth: childDepth, target: node.children, nested: true });
          } else {
            truncated = true;
          }
        }
      }
      cursor = data.has_more && data.next_cursor ? data.next_cursor : null;
    } while (cursor);
  }
  return { nodes: root, truncated, count };
}

export async function fetchPage(ctx, pageId, opts = {}) {
  const page = await notionRequest(ctx, 'GET', `/pages/${pageId}`);
  const tree = await fetchBlockTree(ctx, page.id || pageId, opts);
  return { ...pageSummary(page), blocks: blocksFromNotion(tree.nodes), truncated: tree.truncated };
}

/** GET /v1/users/me：验证 token 仍然有效。 */
export async function getSelf(ctx) {
  return notionRequest(ctx, 'GET', '/users/me');
}

/* ------------------------------------------------------------------ */
/* 块：站点 → Notion（导出）                                            */
/* ------------------------------------------------------------------ */

const TEXT_TYPES = new Set([
  'paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item',
  'to_do', 'toggle', 'quote', 'callout'
]);

const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u;

export function safeEmoji(icon, fallback = '💡') {
  if (typeof icon !== 'string') return fallback;
  const s = icon.trim();
  if (!s || s.length > 16 || !EMOJI_RE.test(s)) return fallback;
  return s;
}

/** Notion 托管文件的临时签名链接（约 1 小时后失效），导出时不当作外链图片。 */
export function isExpiringNotionFileUrl(url) {
  try {
    const u = new URL(url);
    if (/(^|\.)amazonaws\.com$/i.test(u.hostname) && /X-Amz-(Signature|Expires|Credential)/i.test(u.search)) return true;
    if (/^(file|img)\.notion\.so$/i.test(u.hostname) || /notion-static\.com$/i.test(u.hostname)) return /expir|signature|X-Amz/i.test(u.search);
    return false;
  } catch {
    return false;
  }
}

function textBlock(type, rich_text, src) {
  const body = { rich_text };
  if (type === 'to_do') body.checked = !!(src && src.checked);
  if (type === 'callout') body.icon = { type: 'emoji', emoji: safeEmoji(src && src.icon) };
  return { object: 'block', type, [type]: body };
}

function grayParagraphs(text) {
  return chunkArray(richToNotion([{ text }], { color: 'gray' }), LIMITS.array).map((g) => ({
    block: textBlock('paragraph', g),
    kids: []
  }));
}

/**
 * 把站点块转成"写入节点"：{ block: Notion 块（不含 children）, kids: 写入节点[], fixed? }
 * fixed 表示块本身已经内嵌了必需的子块（表格行），不能再被内嵌到别的块里。
 */
export function toNotionNodes(blocks, depth = 0) {
  const out = [];
  if (!Array.isArray(blocks) || depth > LIMITS.maxDepth) return out;
  for (const b of blocks) out.push(...blockToNotionNodes(b, depth));
  return out;
}

function blockToNotionNodes(b, depth) {
  if (!b || typeof b !== 'object') return [];
  let type = typeof b.type === 'string' ? b.type : 'unsupported';
  if (type === 'heading_4') type = 'heading_3';
  const kids = toNotionNodes(b.children, depth + 1);
  const hoist = (nodes) => nodes.concat(kids); // 不能带子块的类型：子块提升为后续兄弟块

  if (TEXT_TYPES.has(type)) {
    const groups = chunkArray(richToNotion(b.rich), LIMITS.array);
    if (!groups.length) groups.push([]);
    const nodes = groups.map((g) => ({ block: textBlock(type, g, b), kids: [] }));
    if (kids.length) {
      const last = nodes[nodes.length - 1];
      last.kids = kids;
      if (type.startsWith('heading_')) last.block[type].is_toggleable = true;
    }
    return nodes;
  }

  switch (type) {
    case 'code': {
      const language = normalizeLanguage(b.language);
      const pieces = splitText(plainFromRich(b.rich)).filter((p, i, a) => p || a.length === 1);
      const caption = richToNotion(b.caption).slice(0, LIMITS.array);
      const nodes = chunkArray(pieces, LIMITS.array).map((g, i, all) => {
        const body = { rich_text: g.filter(Boolean).map((p) => ({ type: 'text', text: { content: p } })), language };
        if (caption.length && i === all.length - 1) body.caption = caption;
        return { block: { object: 'block', type: 'code', code: body }, kids: [] };
      });
      return hoist(nodes);
    }
    case 'equation': {
      const expression = String(b.expression || '').trim();
      if (!expression) return kids;
      if (expression.length > LIMITS.equation) {
        return hoist([
          {
            block: {
              object: 'block',
              type: 'code',
              code: { rich_text: splitText(expression).slice(0, LIMITS.array).map((p) => ({ type: 'text', text: { content: p } })), language: 'latex' }
            },
            kids: []
          }
        ]);
      }
      return hoist([{ block: { object: 'block', type: 'equation', equation: { expression } }, kids: [] }]);
    }
    case 'divider':
      return hoist([{ block: { object: 'block', type: 'divider', divider: {} }, kids: [] }]);
    case 'bookmark': {
      const url = safeHttpUrl(b.url);
      const caption = richToNotion(b.caption).slice(0, LIMITS.array);
      if (!url) {
        const text = plainFromRich(b.caption) || (typeof b.url === 'string' ? b.url : '');
        if (!text) return kids;
        return hoist(chunkArray(richToNotion([{ text }]), LIMITS.array).map((g) => ({ block: textBlock('paragraph', g), kids: [] })));
      }
      const body = { url };
      if (caption.length) body.caption = caption;
      return hoist([{ block: { object: 'block', type: 'bookmark', bookmark: body }, kids: [] }]);
    }
    case 'image': {
      const url = safeHttpUrl(b.url);
      if (!url) return kids; // 非 http(s) 图片跳过
      const caption = richToNotion(b.caption).slice(0, LIMITS.array);
      if (isExpiringNotionFileUrl(url)) {
        const cap = plainFromRich(b.caption);
        return hoist(grayParagraphs(`［图片未导出：Notion 托管图片的临时链接会过期${cap ? '。说明：' + cap : ''}］`));
      }
      const body = { type: 'external', external: { url } };
      if (caption.length) body.caption = caption;
      return hoist([{ block: { object: 'block', type: 'image', image: body }, kids: [] }]);
    }
    case 'table': {
      const rows = Array.isArray(b.rows) ? b.rows.filter(Array.isArray) : [];
      if (!rows.length) return kids;
      const width = Math.max(1, Math.min(LIMITS.tableWidth, Math.max(...rows.map((r) => r.length))));
      const rowBlocks = rows.map((r) => ({
        object: 'block',
        type: 'table_row',
        table_row: {
          cells: Array.from({ length: width }, (_, i) => richToNotion(r[i]).slice(0, LIMITS.array))
        }
      }));
      const inline = rowBlocks.slice(0, LIMITS.array);
      const block = {
        object: 'block',
        type: 'table',
        table: { table_width: width, has_column_header: true, has_row_header: false, children: inline }
      };
      return hoist([
        { block, kids: rowBlocks.slice(LIMITS.array).map((rb) => ({ block: rb, kids: [] })), fixed: true, inlineCount: inline.length }
      ]);
    }
    default: {
      // unsupported 及未知类型 → 灰色段落
      let rich = richToNotion(b.rich, { color: 'gray' });
      if (!rich.length) rich = richToNotion([{ text: '（不支持的内容）' }], { color: 'gray' });
      const nodes = chunkArray(rich, LIMITS.array).map((g) => ({ block: textBlock('paragraph', g), kids: [] }));
      nodes[nodes.length - 1].kids = kids;
      return nodes;
    }
  }
}

/** 统计块数（含嵌套子块和表格行），用于导出前校验。 */
export function countBlocks(blocks, depth = 0) {
  if (!Array.isArray(blocks) || depth > LIMITS.maxDepth) return 0;
  let n = 0;
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    n += 1;
    if (b.type === 'table' && Array.isArray(b.rows)) n += b.rows.length;
    n += countBlocks(b.children, depth + 1);
  }
  return n;
}

/* ------------------------------------------------------------------ */
/* 导出计划：每个请求 ≤100 个顶层块、只内嵌一层子块，更深的层级之后再追加   */
/* ------------------------------------------------------------------ */

function canInline(n) {
  if (!n.kids.length || n.kids.length > LIMITS.array) return false;
  if (!n.kids.every((k) => !k.fixed && k.kids.length === 0)) return false;
  return byteLength(n.kids.map((k) => k.block)) < LIMITS.bytes / 3;
}

function prepareNode(n) {
  if (n.fixed) {
    return { node: n, payload: n.block, follow: n.kids, elements: 1 + (n.inlineCount || 0), bytes: byteLength(n.block) };
  }
  if (canInline(n)) {
    const type = n.block.type;
    const payload = { ...n.block, [type]: { ...n.block[type], children: n.kids.map((k) => k.block) } };
    return { node: n, payload, follow: [], elements: 1 + n.kids.length, bytes: byteLength(payload) };
  }
  return { node: n, payload: n.block, follow: n.kids, elements: 1, bytes: byteLength(n.block) };
}

function chunkPrepared(list) {
  const chunks = [];
  let cur = [];
  let el = 0;
  let by = 0;
  for (const p of list) {
    if (cur.length && (cur.length >= LIMITS.array || el + p.elements > LIMITS.elements || by + p.bytes > LIMITS.bytes)) {
      chunks.push(cur);
      cur = [];
      el = 0;
      by = 0;
    }
    cur.push(p);
    el += p.elements;
    by += p.bytes;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

/**
 * 生成导出计划。units[i] = { parent: null(新页面) | 写入节点, nodes, payloads, create }
 * 第一个单元就是"创建页面"请求（带最多 100 个顶层块）。
 */
export function buildExportPlan(blocks) {
  const nodes = toNotionNodes(blocks);
  const units = [];
  const parents = new Set();
  const queue = [{ parent: null, nodes }];
  while (queue.length) {
    const job = queue.shift();
    const prepared = job.nodes.map(prepareNode);
    for (const chunk of chunkPrepared(prepared)) {
      units.push({
        parent: job.parent,
        nodes: chunk.map((p) => p.node),
        payloads: chunk.map((p) => p.payload),
        create: units.length === 0 && job.parent === null
      });
      for (const p of chunk) {
        if (p.follow.length) {
          parents.add(p.node);
          queue.push({ parent: p.node, nodes: p.follow });
        }
      }
    }
  }
  if (!units.length) units.push({ parent: null, nodes: [], payloads: [], create: true });
  return { units, parents };
}

/** 计划需要的 Notion 请求次数（创建 + 追加 + 必要时列出新页面的子块拿 ID）。 */
export function countPlanCalls(plan) {
  const first = plan.units[0];
  const needList = first && first.create && first.nodes.some((n) => plan.parents.has(n));
  return plan.units.length + (needList ? 1 : 0);
}

export async function executeExportPlan(ctx, { parentId, title, plan, icon = '📈' }) {
  const ids = new Map();
  let page = null;
  for (const u of plan.units) {
    if (u.create) {
      const body = {
        parent: { page_id: parentId },
        icon: { type: 'emoji', emoji: icon },
        properties: { title: { title: richToNotion([{ text: title }]) } }
      };
      if (u.payloads.length) body.children = u.payloads;
      page = await notionRequest(ctx, 'POST', '/pages', { body });
      if (u.nodes.some((n) => plan.parents.has(n))) {
        try {
          const listed = await notionRequest(ctx, 'GET', `/blocks/${page.id}/children`, { query: { page_size: 100 } });
          (listed.results || []).forEach((b, i) => {
            if (u.nodes[i]) ids.set(u.nodes[i], b.id);
          });
        } catch (err) {
          throw partialError(err, page);
        }
      }
      continue;
    }
    const parentBlockId = u.parent === null ? page.id : ids.get(u.parent);
    if (!parentBlockId) throw partialError(new NotionError(500, 'missing_parent', 'Missing parent block id'), page);
    try {
      const res = await notionRequest(ctx, 'PATCH', `/blocks/${parentBlockId}/children`, { body: { children: u.payloads } });
      (res.results || []).forEach((b, i) => {
        if (u.nodes[i]) ids.set(u.nodes[i], b.id);
      });
    } catch (err) {
      throw partialError(err, page);
    }
  }
  return { id: page.id, url: page.url };
}

/** 页面已经建好但后续追加失败时，附上页面地址，方便用户去 Notion 检查。 */
function partialError(err, page) {
  if (err instanceof NotionError && err.status === 401) return err;
  const e = err instanceof NotionError ? err : new NotionError(500, 'append_failed', String((err && err.message) || err));
  e.partial = page ? { id: page.id, url: page.url } : null;
  return e;
}
