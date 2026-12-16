import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { validateReturnUrl, allowedOrigins, corsHeaders, isAllowedOrigin, ipBucket, checkRateLimit, RATE_LIMIT } from '../src/index.js';
import { memoryKV, jsonResponse, fakeNotion, nrt } from './helpers.mjs';

const SITE = 'https://sepfivepencer.github.io';
const BASE = 'https://quant-kb-notion.example.workers.dev';

function makeEnv(overrides = {}) {
  return {
    ALLOWED_ORIGINS: 'https://sepfivepencer.github.io,http://localhost:8000',
    SEARCH_PROVIDER: 'tavily',
    DEFAULT_RETURN_URL: 'https://sepfivepencer.github.io/knowledge/',
    NOTION_CALL_BUDGET: '40',
    NOTION_CLIENT_ID: 'client-123',
    NOTION_CLIENT_SECRET: 'secret-456',
    SEARCH_API_KEY: 'tvly-test',
    SESSIONS: memoryKV(),
    ...overrides
  };
}

function makeCtx() {
  const pending = [];
  return { pending, waitUntil: (p) => pending.push(p), flush: () => Promise.all(pending) };
}

function req(path, { method = 'GET', origin, headers = {}, body } = {}) {
  const h = new Headers(headers);
  if (origin) h.set('Origin', origin);
  return new Request(BASE + path, { method, headers: h, body });
}

/** 替换全局 fetch，按 URL 路由到不同的假服务。 */
function withFetch(handler, fn) {
  return async () => {
    const orig = globalThis.fetch;
    globalThis.fetch = handler;
    try {
      await fn();
    } finally {
      globalThis.fetch = orig;
    }
  };
}

async function body(res) {
  return JSON.parse(await res.text());
}

const SID = 'A'.repeat(43);
async function seedSession(env, data = {}) {
  await env.SESSIONS.put(
    `sess:${SID}`,
    JSON.stringify({ access_token: 'secret-token', workspace_id: 'ws-1', workspace_name: '我的空间', workspace_icon: '🚀', bot_id: 'bot-1', created: Date.now(), ...data }),
    { expirationTtl: 2592000 }
  );
}

/* ------------------------------ CORS ------------------------------ */

test('CORS：只回显允许的来源，总是 Vary: Origin，OPTIONS 返回 204', async () => {
  const env = makeEnv();
  let res = await worker.fetch(req('/health', { origin: SITE }), env, makeCtx());
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
  assert.equal(res.headers.get('Vary'), 'Origin');
  assert.match(res.headers.get('Access-Control-Allow-Headers'), /Authorization/);
  assert.match(res.headers.get('Access-Control-Allow-Headers'), /Content-Type/);
  assert.match(res.headers.get('Access-Control-Allow-Methods'), /GET, POST, OPTIONS/);

  res = await worker.fetch(req('/api/pages', { method: 'OPTIONS', origin: 'http://localhost:8000' }), env, makeCtx());
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'http://localhost:8000');

  res = await worker.fetch(req('/api/pages', { method: 'OPTIONS', origin: 'https://evil.example' }), env, makeCtx());
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(res.headers.get('Vary'), 'Origin');

  res = await worker.fetch(req('/health', { origin: 'https://evil.example' }), env, makeCtx());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);

  res = await worker.fetch(req('/api/search?q=x', { origin: 'https://evil.example' }), env, makeCtx());
  assert.equal(res.status, 403);
  assert.equal((await body(res)).error, 'forbidden_origin');

  assert.equal(isAllowedOrigin('https://sepfivepencer.github.io.evil.example', env), false);
  assert.equal(isAllowedOrigin('http://sepfivepencer.github.io', env), false);
  assert.equal(isAllowedOrigin('null', env), false);
  assert.equal(isAllowedOrigin('https://sepfivepencer.github.io/knowledge', env), false);
  assert.deepEqual(corsHeaders(new Request(BASE, { headers: {} }), env), { Vary: 'Origin' });
});

/* ------------------------------ 返回地址 ------------------------------ */

test('validateReturnUrl：只接受允许来源的 http(s) 地址，并去掉 # 片段', () => {
  const allowed = allowedOrigins(makeEnv());
  assert.deepEqual([...allowed], ['https://sepfivepencer.github.io', 'http://localhost:8000']);
  assert.equal(validateReturnUrl('https://sepfivepencer.github.io/knowledge/', allowed), 'https://sepfivepencer.github.io/knowledge/');
  assert.equal(validateReturnUrl('https://sepfivepencer.github.io/knowledge/#/notes', allowed), 'https://sepfivepencer.github.io/knowledge/');
  assert.equal(validateReturnUrl('http://localhost:8000/index.html?x=1', allowed), 'http://localhost:8000/index.html?x=1');
  assert.equal(validateReturnUrl('https://evil.example/knowledge/', allowed), null);
  assert.equal(validateReturnUrl('https://sepfivepencer.github.io.evil.example/', allowed), null);
  assert.equal(validateReturnUrl('https://evil.example@sepfivepencer.github.io/', allowed), null);
  assert.equal(validateReturnUrl('http://sepfivepencer.github.io/', allowed), null);
  assert.equal(validateReturnUrl('javascript:alert(1)//sepfivepencer.github.io', allowed), null);
  assert.equal(validateReturnUrl('//sepfivepencer.github.io/knowledge/', allowed), null);
  assert.equal(validateReturnUrl('http://localhost:8001/', allowed), null);
  assert.equal(validateReturnUrl('https://sepfivepencer.github.io/' + 'a'.repeat(3000), allowed), null);
  assert.equal(validateReturnUrl(undefined, allowed), null);
});

/* ------------------------------ /health ------------------------------ */

test('/health 根据机密是否存在返回 notion / search', async () => {
  let res = await worker.fetch(req('/health'), makeEnv(), makeCtx());
  assert.deepEqual(await body(res), { ok: true, notion: true, search: true });
  res = await worker.fetch(req('/health'), makeEnv({ NOTION_CLIENT_SECRET: '', SEARCH_API_KEY: undefined }), makeCtx());
  assert.deepEqual(await body(res), { ok: true, notion: false, search: false });
  res = await worker.fetch(req('/health'), makeEnv({ SESSIONS: undefined, SEARCH_PROVIDER: 'bing' }), makeCtx());
  assert.deepEqual(await body(res), { ok: true, notion: false, search: false });
});

/* ------------------------------ OAuth ------------------------------ */

test('/auth/login：校验返回地址，保存 state（TTL 600），302 到 Notion 授权页', async () => {
  const env = makeEnv();
  const ret = encodeURIComponent('https://sepfivepencer.github.io/knowledge/');
  const res = await worker.fetch(req(`/auth/login?return=${ret}`), env, makeCtx());
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('Location'));
  assert.equal(loc.origin + loc.pathname, 'https://api.notion.com/v1/oauth/authorize');
  assert.equal(loc.searchParams.get('client_id'), 'client-123');
  assert.equal(loc.searchParams.get('response_type'), 'code');
  assert.equal(loc.searchParams.get('owner'), 'user');
  assert.equal(loc.searchParams.get('redirect_uri'), `${BASE}/auth/callback`);
  const state = loc.searchParams.get('state');
  assert.match(state, /^[A-Za-z0-9_-]{32}$/);
  const saved = env.SESSIONS.store.get(`state:${state}`);
  assert.equal(saved.ttl, 600);
  assert.equal(JSON.parse(saved.value).return, 'https://sepfivepencer.github.io/knowledge/');
  assert.match(res.headers.get('Set-Cookie'), new RegExp(`kb_oauth_state=${state};.*HttpOnly.*SameSite=Lax.*Secure`));

  const bad = await worker.fetch(req(`/auth/login?return=${encodeURIComponent('https://evil.example/')}`), env, makeCtx());
  assert.equal(bad.status, 400);
  assert.equal((await body(bad)).error, 'invalid_return');
  assert.match(bad.headers.get('Content-Type'), /application\/json/);

  const unconfigured = await worker.fetch(req(`/auth/login?return=${ret}`), makeEnv({ NOTION_CLIENT_ID: '' }), makeCtx());
  assert.equal(unconfigured.status, 503);
});

async function startLogin(env, returnUrl = 'https://sepfivepencer.github.io/knowledge/') {
  const res = await worker.fetch(req(`/auth/login?return=${encodeURIComponent(returnUrl)}`), env, makeCtx());
  return new URL(res.headers.get('Location')).searchParams.get('state');
}

test(
  '/auth/callback：换取 token、创建会话（TTL 30 天），302 回站点 #notion_session=<sid>，token 不出现在地址里',
  withFetch(
    async (url, init) => {
      assert.equal(url, 'https://api.notion.com/v1/oauth/token');
      assert.equal(init.headers.Authorization, 'Basic ' + btoa('client-123:secret-456'));
      const b = JSON.parse(init.body);
      assert.deepEqual(b, { grant_type: 'authorization_code', code: 'the-code', redirect_uri: `${BASE}/auth/callback` });
      return jsonResponse({
        access_token: 'ntn_access',
        token_type: 'bearer',
        refresh_token: 'nrt_refresh',
        bot_id: 'bot-9',
        workspace_id: 'ws-9',
        workspace_name: '量化小组',
        workspace_icon: '📈',
        owner: { type: 'user', user: { object: 'user', id: 'u1' } },
        duplicated_template_id: null,
        request_id: 'r1'
      });
    },
    async () => {
      const env = makeEnv();
      const state = await startLogin(env);
      const ctx = makeCtx();
      const res = await worker.fetch(
        req(`/auth/callback?code=the-code&state=${state}`, { headers: { Cookie: `kb_oauth_state=${state}` } }),
        env,
        ctx
      );
      await ctx.flush();
      assert.equal(res.status, 302);
      const loc = res.headers.get('Location');
      const m = /^https:\/\/sepfivepencer\.github\.io\/knowledge\/#notion_session=([A-Za-z0-9_-]{43})$/.exec(loc);
      assert.ok(m, loc);
      assert.doesNotMatch(loc, /ntn_access|nrt_refresh/);
      const sess = env.SESSIONS.store.get(`sess:${m[1]}`);
      assert.equal(sess.ttl, 30 * 24 * 3600);
      const data = JSON.parse(sess.value);
      assert.equal(data.access_token, 'ntn_access');
      assert.equal(data.refresh_token, 'nrt_refresh');
      assert.equal(data.workspace_name, '量化小组');
      assert.equal(data.bot_id, 'bot-9');
      assert.equal(typeof data.created, 'number');
      assert.equal(env.SESSIONS.store.has(`state:${state}`), false, 'state 只能用一次');
    }
  )
);

test('/auth/callback：拒绝授权、state 无效、cookie 不匹配、换 token 失败', async () => {
  const env = makeEnv();
  let state = await startLogin(env);
  let res = await worker.fetch(req(`/auth/callback?error=access_denied&state=${state}`, { headers: { Cookie: `kb_oauth_state=${state}` } }), env, makeCtx());
  assert.equal(res.headers.get('Location'), 'https://sepfivepencer.github.io/knowledge/#notion_error=access_denied');

  res = await worker.fetch(req('/auth/callback?code=x&state=unknownstateunknownstate'), env, makeCtx());
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('Location'), 'https://sepfivepencer.github.io/knowledge/#notion_error=invalid_state');

  res = await worker.fetch(req('/auth/callback?code=x&state=unknownstateunknownstate'), makeEnv({ DEFAULT_RETURN_URL: '' }), makeCtx());
  assert.equal(res.status, 400);
  assert.equal((await body(res)).error, 'invalid_state');

  state = await startLogin(env, 'http://localhost:8000/');
  res = await worker.fetch(req(`/auth/callback?code=x&state=${state}`, { headers: { Cookie: 'kb_oauth_state=other' } }), env, makeCtx());
  assert.equal(res.headers.get('Location'), 'http://localhost:8000/#notion_error=invalid_state');

  state = await startLogin(env);
  const orig = globalThis.fetch;
  globalThis.fetch = async () => jsonResponse({ error: 'invalid_grant', error_description: 'bad code' }, 400);
  try {
    res = await worker.fetch(req(`/auth/callback?code=bad&state=${state}`, { headers: { Cookie: `kb_oauth_state=${state}` } }), env, makeCtx());
  } finally {
    globalThis.fetch = orig;
  }
  assert.equal(res.headers.get('Location'), 'https://sepfivepencer.github.io/knowledge/#notion_error=token_exchange_failed');
  assert.equal([...env.SESSIONS.store.keys()].some((k) => k.startsWith('sess:')), false);
});

/* ------------------------------ 会话接口 ------------------------------ */

test('需要会话的接口：缺少或未知会话返回 401', async () => {
  const env = makeEnv();
  for (const [path, method] of [['/api/me', 'GET'], ['/api/pages', 'GET'], ['/api/pages/1429989fe8ac4effbc8f57f56486db54', 'GET'], ['/api/export', 'POST'], ['/api/logout', 'POST']]) {
    let res = await worker.fetch(req(path, { method, origin: SITE }), env, makeCtx());
    assert.equal(res.status, 401, path);
    const b = await body(res);
    assert.equal(b.error, 'unauthorized');
    assert.equal(typeof b.message, 'string');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
    res = await worker.fetch(req(path, { method, headers: { Authorization: 'Bearer ' + 'B'.repeat(43) } }), env, makeCtx());
    assert.equal(res.status, 401, path);
  }
});

test(
  '/api/me 返回工作区信息，不泄露 token',
  withFetch(
    async (url, init) => {
      assert.equal(url, 'https://api.notion.com/v1/users/me');
      assert.equal(init.headers.Authorization, 'Bearer secret-token');
      assert.equal(init.headers['Notion-Version'], '2026-12-01');
      return jsonResponse({ object: 'user', id: 'bot-1', type: 'bot' });
    },
    async () => {
      const env = makeEnv();
      await seedSession(env);
      const res = await worker.fetch(req('/api/me', { headers: { Authorization: `Bearer ${SID}` } }), env, makeCtx());
      const text = await res.text();
      assert.equal(res.status, 200);
      assert.deepEqual(JSON.parse(text), { workspace: { id: 'ws-1', name: '我的空间', icon: '🚀' }, bot_id: 'bot-1' });
      assert.doesNotMatch(text, /secret-token/);
    }
  )
);

test(
  'Notion 返回 401 且没有 refresh token：删除会话并返回 401',
  withFetch(
    async () => jsonResponse({ object: 'error', code: 'unauthorized', message: 'API token is invalid.' }, 401),
    async () => {
      const env = makeEnv();
      await seedSession(env);
      const res = await worker.fetch(req('/api/me', { headers: { Authorization: `Bearer ${SID}` } }), env, makeCtx());
      assert.equal(res.status, 401);
      assert.equal((await body(res)).error, 'unauthorized');
      assert.equal(env.SESSIONS.store.has(`sess:${SID}`), false);
    }
  )
);

test('Notion 返回 401 时用 refresh token 刷新一次并重试，保存新的 token 对', async () => {
  const env = makeEnv();
  await seedSession(env, { refresh_token: 'old-refresh' });
  const seen = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push(url);
    if (url.endsWith('/oauth/token')) {
      assert.deepEqual(JSON.parse(init.body), { grant_type: 'refresh_token', refresh_token: 'old-refresh' });
      assert.equal(init.headers.Authorization, 'Basic ' + btoa('client-123:secret-456'));
      return jsonResponse({ access_token: 'new-access', refresh_token: 'new-refresh', token_type: 'bearer', bot_id: 'bot-1', workspace_id: 'ws-1' });
    }
    return init.headers.Authorization === 'Bearer new-access'
      ? jsonResponse({ object: 'user', id: 'bot-1' })
      : jsonResponse({ object: 'error', code: 'unauthorized', message: 'expired' }, 401);
  };
  try {
    const res = await worker.fetch(req('/api/me', { headers: { Authorization: `Bearer ${SID}` } }), env, makeCtx());
    assert.equal(res.status, 200);
  } finally {
    globalThis.fetch = orig;
  }
  assert.deepEqual(seen, ['https://api.notion.com/v1/users/me', 'https://api.notion.com/v1/oauth/token', 'https://api.notion.com/v1/users/me']);
  const data = JSON.parse(env.SESSIONS.store.get(`sess:${SID}`).value);
  assert.equal(data.access_token, 'new-access');
  assert.equal(data.refresh_token, 'new-refresh');
});

test('/api/pages 与 /api/pages/<id> 通过 Worker 返回约定的格式', async () => {
  const env = makeEnv();
  await seedSession(env);
  const fake = fakeNotion();
  const pageId = '1429989f-e8ac-4eff-bc8f-57f56486db54';
  fake.seedPage(
    pageId,
    { url: 'https://www.notion.so/p', last_edited_time: '2026-12-01T00:00:00.000Z', icon: null, properties: { title: { type: 'title', title: [nrt('笔记')] } } },
    [{ type: 'heading_2', heading_2: { rich_text: [nrt('小节')] } }, { type: 'to_do', to_do: { rich_text: [nrt('做完')], checked: false } }]
  );
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/v1/search')) {
      return jsonResponse({ object: 'list', results: [{ object: 'page', id: pageId, url: 'https://www.notion.so/p', last_edited_time: 'x', properties: { t: { type: 'title', title: [nrt('笔记')] } } }], has_more: false, next_cursor: null });
    }
    return fake.fetch(url, init);
  };
  try {
    let res = await worker.fetch(req('/api/pages?query=%E7%AC%94', { headers: { Authorization: `Bearer ${SID}` } }), env, makeCtx());
    assert.deepEqual(await body(res), { results: [{ id: pageId, title: '笔记', icon: null, url: 'https://www.notion.so/p', last_edited_time: 'x' }], next_cursor: null });
    res = await worker.fetch(req('/api/pages/1429989fe8ac4effbc8f57f56486db54', { headers: { Authorization: `Bearer ${SID}` } }), env, makeCtx());
    assert.deepEqual(await body(res), {
      id: pageId,
      title: '笔记',
      icon: null,
      url: 'https://www.notion.so/p',
      last_edited_time: '2026-12-01T00:00:00.000Z',
      blocks: [
        { type: 'heading_2', rich: [{ text: '小节' }] },
        { type: 'to_do', rich: [{ text: '做完' }], checked: false }
      ],
      truncated: false
    });
    res = await worker.fetch(req('/api/pages/not-an-id', { headers: { Authorization: `Bearer ${SID}` } }), env, makeCtx());
    assert.equal(res.status, 400);
    res = await worker.fetch(req('/api/pages/00000000000000000000000000000000', { headers: { Authorization: `Bearer ${SID}` } }), env, makeCtx());
    assert.equal(res.status, 404);
    assert.equal((await body(res)).error, 'not_found');
  } finally {
    globalThis.fetch = orig;
  }
});

/* ------------------------------ 导出 ------------------------------ */

test('/api/export：校验标题、块数、父页面，成功时返回 id 与 url', async () => {
  const env = makeEnv();
  await seedSession(env);
  const fake = fakeNotion();
  const orig = globalThis.fetch;
  globalThis.fetch = fake.fetch;
  const post = (payload) =>
    worker.fetch(
      req('/api/export', { method: 'POST', origin: SITE, headers: { Authorization: `Bearer ${SID}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }),
      env,
      makeCtx()
    );
  try {
    const parent = '1429989fe8ac4effbc8f57f56486db54';
    const blocks = [{ type: 'heading_2', rich: [{ text: '导出' }] }, { type: 'paragraph', rich: [{ text: '正文' }] }];
    let res = await post({ parent_page_id: parent, title: '标'.repeat(201), blocks });
    assert.equal(res.status, 400);
    assert.equal((await body(res)).error, 'title_too_long');
    res = await post({ parent_page_id: 'nope', title: 't', blocks });
    assert.equal((await body(res)).error, 'invalid_parent');
    res = await post({ parent_page_id: parent, title: 't', blocks: [] });
    assert.equal((await body(res)).error, 'empty_export');
    res = await post({ parent_page_id: parent, title: 't', blocks: Array.from({ length: 1001 }, () => ({ type: 'divider' })) });
    assert.equal((await body(res)).error, 'too_many_blocks');
    // 嵌套太深、需要的请求次数超过预算
    let deep = { type: 'paragraph', rich: [{ text: 'x' }] };
    const many = Array.from({ length: 60 }, (_, i) => ({ type: 'bulleted_list_item', rich: [{ text: String(i) }], children: [{ type: 'bulleted_list_item', rich: [{ text: 'a' }], children: [deep] }] }));
    res = await post({ parent_page_id: parent, title: 't', blocks: many });
    assert.equal((await body(res)).error, 'too_complex');

    res = await post({ parent_page_id: parent, title: '', blocks });
    assert.equal(res.status, 200);
    const out = await body(res);
    assert.ok(out.id && out.url);
    assert.deepEqual(Object.keys(out).sort(), ['id', 'url']);
    const create = fake.calls.find((c) => c.method === 'POST' && c.path === '/v1/pages');
    assert.deepEqual(create.body.parent, { page_id: '1429989f-e8ac-4eff-bc8f-57f56486db54' });
    assert.equal(create.body.properties.title.title[0].text.content, '量化交易从零到一 · 我的笔记');
    assert.deepEqual(create.body.children.map((b) => b.type), ['heading_2', 'paragraph']);
  } finally {
    globalThis.fetch = orig;
  }
});

test('请求体超过 1 MB 返回 413', async () => {
  const env = makeEnv();
  await seedSession(env);
  const big = JSON.stringify({ parent_page_id: '1429989fe8ac4effbc8f57f56486db54', title: 't', blocks: [{ type: 'paragraph', rich: [{ text: 'x'.repeat(1024 * 1024) }] }] });
  const res = await worker.fetch(
    req('/api/export', { method: 'POST', headers: { Authorization: `Bearer ${SID}`, 'Content-Type': 'application/json', 'Content-Length': String(big.length) }, body: big }),
    env,
    makeCtx()
  );
  assert.equal(res.status, 413);
  assert.equal((await body(res)).error, 'payload_too_large');
});

test('/api/logout 删除会话并尽力撤销 token', async () => {
  const env = makeEnv();
  await seedSession(env);
  const seen = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push([url, JSON.parse(init.body)]);
    return jsonResponse({ request_id: 'r' });
  };
  try {
    const ctx = makeCtx();
    const res = await worker.fetch(req('/api/logout', { method: 'POST', headers: { Authorization: `Bearer ${SID}` } }), env, ctx);
    await ctx.flush();
    assert.deepEqual(await body(res), { ok: true });
    assert.equal(env.SESSIONS.store.has(`sess:${SID}`), false);
    assert.deepEqual(seen, [['https://api.notion.com/v1/oauth/revoke', { token: 'secret-token' }]]);
  } finally {
    globalThis.fetch = orig;
  }
});

/* ------------------------------ 搜索 ------------------------------ */

const TAVILY_OK = {
  query: 'q',
  images: [],
  results: [{ title: '<b>回测</b>入门', url: 'https://www.backtrader.com/docu/', content: '回测框架 Backtrader 文档', score: 0.9, published_date: '2025-01-02' }],
  response_time: 0.5,
  request_id: 'x'
};

test('/api/search：未配置返回 503，关键词长度校验', async () => {
  let res = await worker.fetch(req('/api/search?q=x'), makeEnv({ SEARCH_API_KEY: '' }), makeCtx());
  assert.equal(res.status, 503);
  assert.equal((await body(res)).error, 'search_not_configured');
  res = await worker.fetch(req('/api/search?q=%20%20'), makeEnv(), makeCtx());
  assert.equal(res.status, 400);
  res = await worker.fetch(req('/api/search?q=' + encodeURIComponent('字'.repeat(121))), makeEnv(), makeCtx());
  assert.equal(res.status, 400);
  assert.equal((await body(res)).error, 'invalid_query');
});

test(
  '/api/search：返回约定格式，n 默认 8、最多 10',
  withFetch(
    async (url, init) => {
      const b = JSON.parse(init.body);
      assert.ok(b.max_results >= 1 && b.max_results <= 10);
      return jsonResponse(TAVILY_OK);
    },
    async () => {
      const env = makeEnv();
      const res = await worker.fetch(req('/api/search?q=%E5%9B%9E%E6%B5%8B&n=99&lang=zh', { origin: SITE }), env, makeCtx());
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), SITE);
      assert.deepEqual(await body(res), {
        provider: 'tavily',
        query: '回测',
        results: [{ title: '回测入门', url: 'https://www.backtrader.com/docu/', snippet: '回测框架 Backtrader 文档', source: 'backtrader.com', published: '2025-01-02' }]
      });
    }
  )
);

test(
  '/api/search：每个 IP 10 分钟最多 30 次，超出返回 429 和 retry_after',
  withFetch(
    async () => jsonResponse(TAVILY_OK),
    async () => {
      const env = makeEnv();
      for (let i = 0; i < RATE_LIMIT; i++) {
        const ctx = makeCtx();
        const res = await worker.fetch(req(`/api/search?q=q${i}`, { headers: { 'CF-Connecting-IP': '203.0.113.7' } }), env, ctx);
        await ctx.flush();
        assert.equal(res.status, 200, `request ${i}`);
      }
      const res = await worker.fetch(req('/api/search?q=more', { headers: { 'CF-Connecting-IP': '203.0.113.7' } }), env, makeCtx());
      assert.equal(res.status, 429);
      const b = await body(res);
      assert.equal(b.error, 'rate_limited');
      assert.ok(b.retry_after >= 1 && b.retry_after <= 600);
      assert.equal(res.headers.get('Retry-After'), String(b.retry_after));
      const other = await worker.fetch(req('/api/search?q=more', { headers: { 'CF-Connecting-IP': '198.51.100.1' } }), env, makeCtx());
      assert.equal(other.status, 200);
      const keys = [...env.SESSIONS.store.entries()].filter(([k]) => k.startsWith('rl:'));
      assert.ok(keys.every(([, v]) => v.ttl === 660));
    }
  )
);

test(
  '/api/search：Brave 服务商',
  withFetch(
    async (url, init) => {
      assert.match(String(url), /^https:\/\/api\.search\.brave\.com\/res\/v1\/web\/search\?/);
      assert.equal(init.headers['X-Subscription-Token'], 'BSA-test');
      return jsonResponse({ web: { results: [{ title: 'vn.py', url: 'https://www.vnpy.com/', description: '开源量化交易平台', page_age: '2025-06-01T00:00:00' }] } });
    },
    async () => {
      const res = await worker.fetch(req('/api/search?q=vn.py'), makeEnv({ SEARCH_PROVIDER: 'brave', SEARCH_API_KEY: 'BSA-test' }), makeCtx());
      assert.deepEqual(await body(res), {
        provider: 'brave',
        query: 'vn.py',
        results: [{ title: 'vn.py', url: 'https://www.vnpy.com/', snippet: '开源量化交易平台', source: 'vnpy.com', published: '2025-06-01' }]
      });
    }
  )
);

test('限流工具：窗口计算与 IPv6 /64 归并', async () => {
  const kv = memoryKV();
  const now = 600_000 * 5 + 1000;
  const first = await checkRateLimit(kv, '1.2.3.4', now);
  assert.equal(first.ok, true);
  assert.equal(first.key, 'rl:1.2.3.4:5');
  assert.equal(first.retryAfter, 599);
  await kv.put(first.key, String(RATE_LIMIT), { expirationTtl: 660 });
  assert.deepEqual(await checkRateLimit(kv, '1.2.3.4', now), { ok: false, retryAfter: 599 });
  assert.equal(ipBucket('2001:db8:abcd:12:1:2:3:4'), '2001:db8:abcd:12::/64');
  assert.equal(ipBucket('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipBucket(null), 'unknown');
});

test('未知路径 404，错误的方法 405', async () => {
  let res = await worker.fetch(req('/api/nope'), makeEnv(), makeCtx());
  assert.equal(res.status, 404);
  res = await worker.fetch(req('/api/export', { method: 'GET' }), makeEnv(), makeCtx());
  assert.equal(res.status, 405);
  res = await worker.fetch(req('/nothing'), makeEnv(), makeCtx());
  assert.equal((await body(res)).error, 'not_found');
});
