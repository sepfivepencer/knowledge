// 测试辅助：内存 KV、模拟 Notion API（会检查官方文档里的请求限制）。

export function memoryKV() {
  const store = new Map();
  return {
    store,
    async get(key) {
      const e = store.get(key);
      if (!e) return null;
      if (e.exp && e.exp < Date.now()) {
        store.delete(key);
        return null;
      }
      return e.value;
    },
    async put(key, value, opts = {}) {
      if (opts.expirationTtl !== undefined && opts.expirationTtl < 60) throw new Error('expirationTtl must be >= 60');
      store.set(key, { value: String(value), ttl: opts.expirationTtl, exp: opts.expirationTtl ? Date.now() + opts.expirationTtl * 1000 : 0 });
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

export function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

let seq = 0;
export function fakeId() {
  seq += 1;
  const hex = seq.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 检查一个请求里的块：每个数组 ≤100、只允许一层嵌套、富文本每段 ≤2000、块总数 ≤1000。 */
export function assertNotionPayload(children, { maxNested = 1 } = {}) {
  let elements = 0;
  const walk = (list, level) => {
    if (!Array.isArray(list)) throw new Error('children must be an array');
    if (list.length > 100) throw new Error(`children array too long: ${list.length}`);
    for (const b of list) {
      elements += 1;
      const body = b[b.type];
      if (!body) throw new Error(`block without body: ${b.type}`);
      for (const key of ['rich_text', 'caption']) {
        if (body[key]) {
          if (body[key].length > 100) throw new Error(`${key} array too long`);
          for (const r of body[key]) if (r.text && r.text.content.length > 2000) throw new Error('rich text content > 2000');
        }
      }
      if (b.type === 'table_row') {
        if (body.cells.length > 100) throw new Error('too many cells');
        for (const cell of body.cells) for (const r of cell) if (r.text.content.length > 2000) throw new Error('cell text > 2000');
      }
      if (body.children) {
        if (level >= maxNested) throw new Error(`nesting too deep (level ${level + 1}) in ${b.type}`);
        walk(body.children, level + 1);
      }
    }
  };
  walk(children, 0);
  if (elements > 1000) throw new Error('more than 1000 block elements');
  return elements;
}

/**
 * 极简的 Notion 模拟：页面、块树、搜索。
 * fake.fetch 可以直接作为 fetchImpl 或全局 fetch。
 */
export function fakeNotion({ pages = {}, tokens = { valid: true } } = {}) {
  const blocks = new Map(); // id -> { block, children: [ids] }
  const calls = [];
  const state = { pages, tokens };

  const store = (b, parentId) => {
    const id = fakeId();
    const body = b[b.type] || {};
    const kids = body.children || [];
    const copy = JSON.parse(JSON.stringify(b));
    delete copy[b.type].children;
    copy.id = id;
    copy.has_children = kids.length > 0;
    blocks.set(id, { block: copy, children: [], parent: parentId });
    for (const k of kids) blocks.get(id).children.push(store(k, id));
    return id;
  };

  const tree = (id) => {
    const e = blocks.get(id);
    return e.children.map((cid) => {
      const c = blocks.get(cid);
      return { ...c.block, children: tree(cid) };
    });
  };

  async function fetch(input, init = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, headers: init.headers || {} });
    const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || '';
    if (!auth.startsWith('Bearer ') || !state.tokens.valid) {
      return jsonResponse({ object: 'error', status: 401, code: 'unauthorized', message: 'API token is invalid.' }, 401);
    }
    const p = url.pathname;
    let m;
    if (method === 'POST' && p === '/v1/pages') {
      assertNotionPayload(body.children || []);
      const id = fakeId();
      blocks.set(id, { block: { id, type: 'page', title: body.properties.title.title }, children: [] });
      for (const b of body.children || []) blocks.get(id).children.push(store(b, id));
      return jsonResponse({ object: 'page', id, url: `https://www.notion.so/${id.replace(/-/g, '')}` });
    }
    if (method === 'PATCH' && (m = /^\/v1\/blocks\/([^/]+)\/children$/.exec(p))) {
      const parent = blocks.get(m[1]);
      if (!parent) return jsonResponse({ object: 'error', status: 404, code: 'object_not_found', message: 'nope' }, 404);
      assertNotionPayload(body.children);
      const results = body.children.map((b) => {
        const id = store(b, m[1]);
        parent.children.push(id);
        return { object: 'block', id, type: b.type };
      });
      if (parent.block) parent.block.has_children = true;
      return jsonResponse({ object: 'list', results, next_cursor: null, has_more: false });
    }
    if (method === 'GET' && (m = /^\/v1\/blocks\/([^/]+)\/children$/.exec(p))) {
      const parent = blocks.get(m[1]);
      if (!parent) return jsonResponse({ object: 'error', status: 404, code: 'object_not_found', message: 'nope' }, 404);
      const size = Math.min(100, Number(url.searchParams.get('page_size') || 100));
      const start = Number(url.searchParams.get('start_cursor') || 0);
      const slice = parent.children.slice(start, start + size).map((cid) => {
        const c = blocks.get(cid);
        return { object: 'block', ...c.block, has_children: c.children.length > 0 };
      });
      const more = start + size < parent.children.length;
      return jsonResponse({ object: 'list', results: slice, has_more: more, next_cursor: more ? String(start + size) : null });
    }
    if (method === 'GET' && (m = /^\/v1\/pages\/([^/]+)$/.exec(p))) {
      const page = state.pages[m[1]];
      if (!page) return jsonResponse({ object: 'error', status: 404, code: 'object_not_found', message: 'nope' }, 404);
      return jsonResponse(page.meta);
    }
    if (method === 'GET' && p === '/v1/users/me') {
      return jsonResponse({ object: 'user', id: 'bot-1', type: 'bot', bot: {} });
    }
    return jsonResponse({ object: 'error', status: 400, code: 'invalid_request_url', message: 'unknown ' + method + ' ' + p }, 400);
  }

  /** 预置一个可读取的页面：blocksTree = [{ type, ..., children: [...] }] */
  function seedPage(id, meta, blocksTree) {
    blocks.set(id, { block: { id, type: 'page' }, children: [] });
    const add = (parentId, list) => {
      for (const b of list) {
        const bid = b.id || fakeId();
        const { children, ...rest } = b;
        blocks.set(bid, { block: { object: 'block', ...rest, id: bid }, children: [] });
        blocks.get(parentId).children.push(bid);
        if (children) add(bid, children);
      }
    };
    add(id, blocksTree);
    state.pages[id] = { meta: { object: 'page', id, ...meta } };
  }

  return { fetch, calls, blocks, tree, seedPage, state };
}

/** 生成一段 Notion 富文本。 */
export function nrt(text, annotations = {}, href = null) {
  return {
    type: 'text',
    text: { content: text, link: href ? { url: href } : null },
    annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default', ...annotations },
    plain_text: text,
    href
  };
}
