import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTavily,
  normalizeBrave,
  runSearch,
  stripHtml,
  cleanSnippet,
  capText,
  toIsoDate,
  hostnameOf,
  tavilyRequest,
  braveUrl,
  providerFromEnv,
  SearchError
} from '../src/search.js';
import { jsonResponse } from './helpers.mjs';

const LONG = '夏普比率（Sharpe Ratio）衡量的是每承担一单位总风险所获得的超额回报。'.repeat(12);

// 形状参照 Tavily 文档里 POST /search 的示例响应
const TAVILY_FIXTURE = {
  query: '夏普比率',
  follow_up_questions: null,
  answer: null,
  images: [],
  results: [
    {
      title: '夏普比率 - 维基百科，自由的百科全书',
      url: 'https://zh.wikipedia.org/wiki/%E5%A4%8F%E6%99%AE%E6%AF%94%E7%8E%87',
      content: '## 定义\n夏普比率 <b>Sharpe ratio</b> 是 [威廉·夏普](https://zh.wikipedia.org/wiki/William) 提出的 &amp; 用来衡量风险调整后收益的指标。',
      score: 0.91,
      raw_content: null,
      published_date: 'Mon, 03 Mar 2025 08:00:00 GMT',
      favicon: 'https://zh.wikipedia.org/static/favicon/wikipedia.ico'
    },
    {
      title: '<em>夏普比率</em>怎么算？',
      url: 'https://www.example.com/sharpe?x=1',
      content: LONG,
      score: 0.8,
      raw_content: null,
      published_date: '2024-11-05'
    },
    { title: '重复', url: 'https://www.example.com/sharpe?x=1', content: '重复的结果', score: 0.5 },
    { title: '坏链接', url: 'javascript:alert(1)', content: 'x', score: 0.4 },
    { title: '', url: 'https://quant.example.org/a', content: '| 指标 | 数值 |\n|---|---|\n| 夏普 | 1.2 |', score: 0.3, published_date: null }
  ],
  response_time: 1.12,
  usage: { credits: 1 },
  request_id: '123e4567-e89b-12d3-a456-426614174111'
};

// 形状参照 Brave Web Search API 的响应（web.results[]）
const BRAVE_FIXTURE = {
  type: 'search',
  query: { original: '夏普比率', more_results_available: true },
  web: {
    type: 'search',
    family_friendly: true,
    results: [
      {
        type: 'search_result',
        subtype: 'generic',
        title: '<strong>夏普比率</strong>详解 &amp; 实例',
        url: 'https://www.zhihu.com/question/123',
        description: '用 <strong>Python</strong> 计算&#24180;化&quot;夏普比率&quot;&nbsp;的方法。',
        age: 'March 15, 2024',
        page_age: '2024-03-15T08:00:00',
        language: 'zh',
        family_friendly: true,
        profile: { name: '知乎', url: 'https://www.zhihu.com', long_name: 'zhihu.com', img: 'https://imgs.search.brave.com/x' },
        meta_url: { scheme: 'https', netloc: 'www.zhihu.com', hostname: 'www.zhihu.com', favicon: 'https://imgs.search.brave.com/y', path: '› question › 123' }
      },
      {
        title: 'Sharpe ratio',
        url: 'https://en.wikipedia.org/wiki/Sharpe_ratio',
        description: null,
        extra_snippets: ['The Sharpe ratio measures the performance of an investment.'],
        age: '2 days ago',
        meta_url: { hostname: 'en.wikipedia.org' }
      },
      { title: 'no date', url: 'http://blog.example.cn/post', description: 'plain', age: 'yesterday' }
    ]
  }
};

test('Tavily 结果归一化：去 HTML/Markdown、截断 240 字、来源去掉 www、日期 YYYY-MM-DD、去重', () => {
  const out = normalizeTavily(TAVILY_FIXTURE, 8);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], {
    title: '夏普比率 - 维基百科，自由的百科全书',
    url: 'https://zh.wikipedia.org/wiki/%E5%A4%8F%E6%99%AE%E6%AF%94%E7%8E%87',
    snippet: '定义 夏普比率 Sharpe ratio 是 威廉·夏普 提出的 & 用来衡量风险调整后收益的指标。',
    source: 'zh.wikipedia.org',
    published: '2025-03-03'
  });
  assert.equal(out[1].title, '夏普比率怎么算？');
  assert.equal(out[1].source, 'example.com');
  assert.equal(out[1].published, '2024-11-05');
  assert.equal(Array.from(out[1].snippet).length, 240);
  assert.ok(out[1].snippet.endsWith('…'));
  assert.equal(out[2].title, 'quant.example.org', '没有标题时用来源域名');
  assert.equal(out[2].published, null);
  assert.doesNotMatch(out[2].snippet, /---|\|/);
  for (const r of out) assert.deepEqual(Object.keys(r).sort(), ['published', 'snippet', 'source', 'title', 'url']);
  assert.equal(normalizeTavily(TAVILY_FIXTURE, 1).length, 1);
  assert.deepEqual(normalizeTavily({}, 8), []);
});

test('Brave 结果归一化：解码实体、去 strong 标签、page_age 优先、extra_snippets 兜底', () => {
  const out = normalizeBrave(BRAVE_FIXTURE, 8);
  assert.deepEqual(out[0], {
    title: '夏普比率详解 & 实例',
    url: 'https://www.zhihu.com/question/123',
    snippet: '用 Python 计算年化"夏普比率" 的方法。',
    source: 'zhihu.com',
    published: '2024-03-15'
  });
  assert.equal(out[1].snippet, 'The Sharpe ratio measures the performance of an investment.');
  assert.equal(out[1].published, null, '"2 days ago" 无法识别为日期');
  assert.equal(out[2].source, 'blog.example.cn');
  assert.deepEqual(normalizeBrave({ web: null }, 8), []);
});

test('文本与日期工具', () => {
  assert.equal(stripHtml('<p>a<br/>b</p><script>evil()</script> &lt;tag&gt; &#x4E2D;&#25991;'), 'ab <tag> 中文');
  assert.equal(cleanSnippet('### 标题\n![img](https://x/y.png) [链接](https://x)'), '标题 链接');
  assert.equal(capText('一二三四五', 5), '一二三四五');
  assert.equal(capText('一二三四五六', 5), '一二三四…');
  assert.equal(toIsoDate('2024-02-29T10:00:00Z'), '2024-02-29');
  assert.equal(toIsoDate('2024-13-01'), null);
  assert.equal(toIsoDate('1800-01-01'), null);
  assert.equal(toIsoDate('Tue, 10 Dec 2024 12:00:00 GMT'), '2024-12-10');
  assert.equal(toIsoDate('2 hours ago'), null);
  assert.equal(toIsoDate(1733832000), '2024-12-10');
  assert.equal(hostnameOf('https://WWW.Example.com/x'), 'example.com');
  assert.equal(providerFromEnv({ SEARCH_PROVIDER: 'Brave' }), 'brave');
  assert.equal(providerFromEnv({}), 'tavily');
  assert.equal(providerFromEnv({ SEARCH_PROVIDER: 'bing' }), null);
});

test('Tavily 请求：POST + Bearer，basic 深度，不要答案和原文', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return jsonResponse(TAVILY_FIXTURE);
  };
  const res = await runSearch({ provider: 'tavily', key: 'tvly-KEY', q: '夏普比率', n: 5, lang: 'zh', fetchImpl });
  assert.equal(seen.url, 'https://api.tavily.com/search');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers.Authorization, 'Bearer tvly-KEY');
  assert.deepEqual(seen.body, tavilyRequest('夏普比率', 5, 'zh'));
  assert.equal(seen.body.search_depth, 'basic');
  assert.equal(seen.body.max_results, 5);
  assert.equal(seen.body.include_answer, false);
  assert.equal(seen.body.language, 'zh');
  assert.equal(res.provider, 'tavily');
  assert.equal(res.query, '夏普比率');
  assert.equal(res.results.length, 3);
});

test('Brave 请求：GET + X-Subscription-Token，简体中文、关闭高亮标记', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url: new URL(url), init };
    return jsonResponse(BRAVE_FIXTURE);
  };
  const res = await runSearch({ provider: 'brave', key: 'BSA-KEY', q: '夏普 比率', n: 8, lang: 'zh', fetchImpl });
  assert.equal(seen.url.origin + seen.url.pathname, 'https://api.search.brave.com/res/v1/web/search');
  assert.equal(seen.url.searchParams.get('q'), '夏普 比率');
  assert.equal(seen.url.searchParams.get('count'), '8');
  assert.equal(seen.url.searchParams.get('search_lang'), 'zh-hans');
  assert.equal(seen.url.searchParams.get('text_decorations'), 'false');
  assert.equal(seen.init.headers['X-Subscription-Token'], 'BSA-KEY');
  assert.equal(seen.init.method, 'GET');
  assert.equal(res.provider, 'brave');
  assert.equal(res.results.length, 3);
  assert.equal(new URL(braveUrl('x', 3, '')).searchParams.get('search_lang'), null);
});

test('服务商错误映射：429 / 401 / 432 / 网络错误', async () => {
  const run = (status, headers = {}) =>
    runSearch({ provider: 'tavily', key: 'k', q: 'x', fetchImpl: async () => jsonResponse({ detail: { error: 'x' } }, status, headers) });
  await assert.rejects(run(429, { 'Retry-After': '12' }), (e) => e instanceof SearchError && e.status === 429 && e.retryAfter === 12);
  await assert.rejects(run(401), (e) => e.status === 502 && e.code === 'search_auth_failed');
  await assert.rejects(run(432), (e) => e.status === 503 && e.code === 'search_quota_exceeded');
  await assert.rejects(run(500), (e) => e.status === 502 && e.code === 'search_failed');
  await assert.rejects(
    runSearch({ provider: 'brave', key: 'k', q: 'x', fetchImpl: async () => { throw new TypeError('network'); } }),
    (e) => e.status === 504 && e.code === 'search_timeout'
  );
});
