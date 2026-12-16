import test from 'node:test';
import assert from 'node:assert/strict';
import {
  richFromNotion,
  richToNotion,
  splitText,
  blocksFromNotion,
  toNotionNodes,
  buildExportPlan,
  countPlanCalls,
  executeExportPlan,
  createNotionContext,
  fetchPage,
  searchPages,
  notionRequest,
  NotionError,
  normalizeId,
  normalizeLanguage,
  countBlocks,
  pageTitle,
  iconValue,
  safeEmoji,
  isExpiringNotionFileUrl
} from '../src/notion.js';
import { fakeNotion, nrt, jsonResponse, assertNotionPayload } from './helpers.mjs';

const para = (text, extra = {}) => ({ type: 'paragraph', rich: [{ text }], ...extra });

/* ------------------------------ 富文本 ------------------------------ */

test('richFromNotion 保留格式、规范链接并合并相同格式的相邻片段', () => {
  const out = richFromNotion([
    nrt('夏普'),
    nrt('比率', {}),
    nrt('加粗', { bold: true, italic: true }),
    nrt('链接', {}, 'https://example.com/a'),
    { type: 'mention', plain_text: '某页面', href: '/abc123', annotations: { code: true } },
    nrt('坏链接', {}, 'javascript:alert(1)'),
    nrt('')
  ]);
  assert.deepEqual(out, [
    { text: '夏普比率' },
    { text: '加粗', bold: true, italic: true },
    { text: '链接', href: 'https://example.com/a' },
    { text: '某页面', href: 'https://www.notion.so/abc123', code: true },
    { text: '坏链接' }
  ]);
});

test('richToNotion 把超过 2000 字的文本拆成多段并保留格式与链接', () => {
  const long = '量'.repeat(4500);
  const out = richToNotion([{ text: long, bold: true, href: 'https://example.com' }, { text: '尾巴' }]);
  assert.equal(out.length, 4);
  assert.deepEqual(out.map((r) => r.text.content.length), [2000, 2000, 500, 2]);
  for (const r of out.slice(0, 3)) {
    assert.equal(r.type, 'text');
    assert.deepEqual(r.annotations, { bold: true });
    assert.deepEqual(r.text.link, { url: 'https://example.com' });
  }
  assert.equal(out[3].annotations, undefined);
  assert.equal(out[3].text.link, undefined);
  assert.equal(out.map((r) => r.text.content).join(''), long + '尾巴');
});

test('richToNotion 丢弃非 http(s) 链接，并支持灰色', () => {
  const out = richToNotion([{ text: 'x', href: 'javascript:alert(1)' }], { color: 'gray' });
  assert.deepEqual(out, [{ type: 'text', text: { content: 'x' }, annotations: { color: 'gray' } }]);
});

test('splitText 不会把 emoji 的代理对切开', () => {
  const s = 'a'.repeat(1999) + '😀' + 'b';
  const parts = splitText(s, 2000);
  assert.deepEqual(parts.map((p) => p.length), [1999, 3]);
  assert.equal(parts.join(''), s);
  assert.deepEqual(splitText('短', 2000), ['短']);
});

/* ------------------------------ 导入转换 ------------------------------ */

const node = (raw, children = []) => ({ raw: { object: 'block', id: raw.id || Math.random().toString(16).slice(2), has_children: children.length > 0, ...raw }, children });

test('blocksFromNotion 转换标题、嵌套列表、表格、待办、图片与不支持的块', () => {
  const tree = [
    node({ type: 'heading_1', heading_1: { rich_text: [nrt('第一章')] } }),
    node({ type: 'heading_4', heading_4: { rich_text: [nrt('小标题')] } }),
    node({ type: 'bulleted_list_item', bulleted_list_item: { rich_text: [nrt('一级')] } }, [
      node({ type: 'bulleted_list_item', bulleted_list_item: { rich_text: [nrt('二级')] } }, [
        node({ type: 'numbered_list_item', numbered_list_item: { rich_text: [nrt('三级')] } })
      ])
    ]),
    node({ type: 'to_do', to_do: { rich_text: [nrt('读完')], checked: true } }),
    node({ type: 'table', table: { table_width: 2, has_column_header: true } }, [
      node({ type: 'table_row', table_row: { cells: [[nrt('指标')], [nrt('数值')]] } }),
      node({ type: 'table_row', table_row: { cells: [[nrt('夏普')], [nrt('1.2', { bold: true })]] } })
    ]),
    node({ type: 'image', image: { type: 'file', file: { url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/a.png?X-Amz-Signature=x', expiry_time: '2026-12-16T10:00:00.000Z' }, caption: [nrt('图注')] } }),
    node({ type: 'image', image: { type: 'external', external: { url: 'https://example.com/b.png' }, caption: [] } }),
    node({ type: 'callout', callout: { rich_text: [nrt('注意')], icon: { type: 'emoji', emoji: '⚠️' } } }),
    node({ type: 'code', code: { rich_text: [nrt('print(1)')], language: 'python', caption: [] } }),
    node({ type: 'equation', equation: { expression: 'E=mc^2' } }),
    node({ type: 'divider', divider: {} }),
    node({ type: 'bookmark', bookmark: { url: 'https://akshare.akfamily.xyz/', caption: [nrt('AKShare')] } }),
    node({ type: 'child_page', child_page: { title: '回测笔记' } }),
    node({ type: 'child_database', child_database: { title: '因子库' } }),
    node({ type: 'breadcrumb', breadcrumb: {} }),
    node({ type: 'column_list', column_list: {} }, [
      node({ type: 'column', column: {} }, [node({ type: 'paragraph', paragraph: { rich_text: [nrt('左栏')] } })]),
      node({ type: 'column', column: {} }, [node({ type: 'quote', quote: { rich_text: [nrt('右栏')] } })])
    ]),
    node({ type: 'video', video: { type: 'external', external: { url: 'https://www.youtube.com/watch?v=x' } } }),
    node({ type: 'pdf', pdf: { type: 'file', file: { url: 'https://s3.example/x.pdf' }, name: '讲义.pdf' } })
  ];
  const blocks = blocksFromNotion(tree);
  assert.deepEqual(blocks, [
    { type: 'heading_1', rich: [{ text: '第一章' }] },
    { type: 'heading_3', rich: [{ text: '小标题' }] },
    {
      type: 'bulleted_list_item',
      rich: [{ text: '一级' }],
      children: [
        { type: 'bulleted_list_item', rich: [{ text: '二级' }], children: [{ type: 'numbered_list_item', rich: [{ text: '三级' }] }] }
      ]
    },
    { type: 'to_do', rich: [{ text: '读完' }], checked: true },
    {
      type: 'table',
      rows: [
        [[{ text: '指标' }], [{ text: '数值' }]],
        [[{ text: '夏普' }], [{ text: '1.2', bold: true }]]
      ]
    },
    { type: 'image', url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/a.png?X-Amz-Signature=x', caption: [{ text: '图注' }] },
    { type: 'image', url: 'https://example.com/b.png' },
    { type: 'callout', rich: [{ text: '注意' }], icon: '⚠️' },
    { type: 'code', rich: [{ text: 'print(1)' }], language: 'python' },
    { type: 'equation', expression: 'E=mc^2' },
    { type: 'divider' },
    { type: 'bookmark', url: 'https://akshare.akfamily.xyz/', caption: [{ text: 'AKShare' }] },
    { type: 'unsupported', rich: [{ text: '子页面：回测笔记' }] },
    { type: 'unsupported', rich: [{ text: '子数据库：因子库' }] },
    { type: 'unsupported', rich: [{ text: 'breadcrumb' }] },
    { type: 'paragraph', rich: [{ text: '左栏' }] },
    { type: 'quote', rich: [{ text: '右栏' }] },
    { type: 'bookmark', url: 'https://www.youtube.com/watch?v=x' },
    { type: 'unsupported', rich: [{ text: 'PDF：讲义.pdf' }] }
  ]);
});

test('pageTitle / iconValue 读取任意名字的标题属性和各种图标', () => {
  assert.equal(pageTitle({ properties: { Name: { type: 'title', title: [nrt('策略'), nrt('库')] } } }), '策略库');
  assert.equal(pageTitle({ properties: { title: { type: 'title', title: [] } } }), '');
  assert.equal(iconValue({ type: 'emoji', emoji: '📈' }), '📈');
  assert.equal(iconValue({ type: 'external', external: { url: 'https://x.com/i.png' } }), 'https://x.com/i.png');
  assert.equal(iconValue({ type: 'file', file: { url: 'https://s3/x.png', expiry_time: 'x' } }), 'https://s3/x.png');
  assert.equal(iconValue({ type: 'icon', icon: { name: 'chart', color: 'red' } }), null);
  assert.equal(iconValue(null), null);
});

/* ------------------------------ 导出转换 ------------------------------ */

test('toNotionNodes 把站点块转换成 Notion 块', () => {
  const nodes = toNotionNodes([
    { type: 'heading_2', rich: [{ text: '回测' }] },
    { type: 'to_do', rich: [{ text: '检查未来函数' }], checked: true },
    { type: 'callout', rich: [{ text: '提示' }], icon: '💰' },
    { type: 'callout', rich: [{ text: '坏图标' }], icon: 'abc' },
    { type: 'code', rich: [{ text: 'import pandas as pd' }], language: 'py' },
    { type: 'code', rich: [{ text: 'x' }], language: 'brainfuck' },
    { type: 'equation', expression: '\\frac{a}{b}' },
    { type: 'divider' },
    { type: 'bookmark', url: 'https://www.backtrader.com/', caption: [{ text: 'Backtrader' }] },
    { type: 'image', url: 'data:image/png;base64,xxx' },
    { type: 'image', url: 'https://example.com/a.png', caption: [{ text: '图' }] },
    { type: 'table', rows: [[[{ text: '甲' }], [{ text: '乙' }]], [[{ text: '1' }]]] },
    { type: 'unsupported', rich: [{ text: 'synced_block' }] },
    { type: 'toggle', rich: [{ text: '问题' }], children: [para('答案')] },
    { type: 'heading_3', rich: [{ text: '可折叠' }], children: [para('内容')] }
  ]);
  const blocks = nodes.map((n) => n.block);
  assert.deepEqual(blocks.map((b) => b.type), [
    'heading_2', 'to_do', 'callout', 'callout', 'code', 'code', 'equation', 'divider', 'bookmark', 'image', 'table', 'paragraph', 'toggle', 'heading_3'
  ]);
  assert.equal(blocks[1].to_do.checked, true);
  assert.deepEqual(blocks[2].callout.icon, { type: 'emoji', emoji: '💰' });
  assert.deepEqual(blocks[3].callout.icon, { type: 'emoji', emoji: '💡' });
  assert.equal(blocks[4].code.language, 'python');
  assert.equal(blocks[5].code.language, 'plain text');
  assert.equal(blocks[6].equation.expression, '\\frac{a}{b}');
  assert.deepEqual(blocks[8].bookmark, { url: 'https://www.backtrader.com/', caption: [{ type: 'text', text: { content: 'Backtrader' } }] });
  assert.deepEqual(blocks[9].image.external, { url: 'https://example.com/a.png' });
  // 表格：列宽取最长行，短行补空单元格，第一行为表头
  assert.equal(blocks[10].table.table_width, 2);
  assert.equal(blocks[10].table.has_column_header, true);
  assert.equal(blocks[10].table.children.length, 2);
  assert.deepEqual(blocks[10].table.children[1].table_row.cells, [[{ type: 'text', text: { content: '1' } }], []]);
  // 不支持的块 → 灰色段落
  assert.equal(blocks[11].paragraph.rich_text[0].annotations.color, 'gray');
  // 带子块的标题会变成可折叠标题
  assert.equal(nodes[13].kids.length, 1);
  assert.equal(blocks[13].heading_3.is_toggleable, true);
});

test('toNotionNodes：图片 Notion 临时链接改为灰色说明；不能带子块的类型把子块提升为兄弟块', () => {
  const nodes = toNotionNodes([
    { type: 'image', url: 'https://prod-files-secure.s3.us-west-2.amazonaws.com/x.png?X-Amz-Signature=abc&X-Amz-Expires=3600' },
    { type: 'code', rich: [{ text: 'a' }], language: 'js', children: [para('跟在代码后面')] }
  ]);
  assert.deepEqual(nodes.map((n) => n.block.type), ['paragraph', 'code', 'paragraph']);
  assert.match(nodes[0].block.paragraph.rich_text[0].text.content, /图片未导出/);
  assert.equal(nodes[1].kids.length, 0);
});

test('超过 100 段的富文本会拆成多个同类型块', () => {
  const rich = Array.from({ length: 150 }, (_, i) => ({ text: `段${i}`, bold: i % 2 === 0 }));
  const nodes = toNotionNodes([{ type: 'quote', rich, children: [para('子')] }]);
  assert.equal(nodes.length, 2);
  assert.equal(nodes[0].block.quote.rich_text.length, 100);
  assert.equal(nodes[1].block.quote.rich_text.length, 50);
  assert.equal(nodes[0].kids.length, 0);
  assert.equal(nodes[1].kids.length, 1);
});

test('safeEmoji / isExpiringNotionFileUrl / normalizeLanguage / normalizeId / countBlocks', () => {
  assert.equal(safeEmoji('📈'), '📈');
  assert.equal(safeEmoji('<b>'), '💡');
  assert.equal(isExpiringNotionFileUrl('https://example.com/a.png'), false);
  assert.equal(isExpiringNotionFileUrl('https://prod-files-secure.s3.us-west-2.amazonaws.com/a?X-Amz-Expires=3600'), true);
  assert.equal(normalizeLanguage('Python'), 'python');
  assert.equal(normalizeLanguage('ts'), 'typescript');
  assert.equal(normalizeLanguage('c++'), 'c++');
  assert.equal(normalizeLanguage('klingon'), 'plain text');
  assert.equal(normalizeLanguage(undefined), 'plain text');
  assert.equal(normalizeId('1429989fe8ac4effbc8f57f56486db54'), '1429989f-e8ac-4eff-bc8f-57f56486db54');
  assert.equal(normalizeId('1429989F-E8AC-4EFF-BC8F-57F56486DB54'), '1429989f-e8ac-4eff-bc8f-57f56486db54');
  assert.equal(normalizeId('https://www.notion.so/team/My-Page-1429989fe8ac4effbc8f57f56486db54?pvs=4'), '1429989f-e8ac-4eff-bc8f-57f56486db54');
  assert.equal(normalizeId('../../v1/users'), null);
  assert.equal(normalizeId('https://evil.com/1429989fe8ac4effbc8f57f56486db54'), null);
  assert.equal(
    countBlocks([para('a', { children: [para('b'), para('c', { children: [para('d')] })] }), { type: 'table', rows: [[], [], []] }]),
    8
  );
});

/* ------------------------------ 导出分块 ------------------------------ */

function maxDepth(blocks, d = 1) {
  let m = d;
  for (const b of blocks) {
    const kids = b[b.type] && b[b.type].children;
    if (kids && kids.length) m = Math.max(m, maxDepth(kids, d + 1));
  }
  return m;
}

test('导出计划：创建请求带前 100 个顶层块，其余每 100 个追加一次', () => {
  const blocks = Array.from({ length: 250 }, (_, i) => para(`第 ${i + 1} 段`));
  const plan = buildExportPlan(blocks);
  assert.deepEqual(plan.units.map((u) => [u.create, u.parent, u.payloads.length]), [
    [true, null, 100],
    [false, null, 100],
    [false, null, 50]
  ]);
  assert.equal(countPlanCalls(plan), 3);
  for (const u of plan.units) assert.equal(maxDepth(u.payloads), 1);
});

test('导出计划：只内嵌一层子块，更深的层级之后追加到新建块上；超过 100 行的表格分批追加', () => {
  const deep = {
    type: 'bulleted_list_item',
    rich: [{ text: 'L1' }],
    children: [
      {
        type: 'bulleted_list_item',
        rich: [{ text: 'L2' }],
        children: [{ type: 'bulleted_list_item', rich: [{ text: 'L3' }], children: [para('L4')] }]
      }
    ]
  };
  const shallow = { type: 'toggle', rich: [{ text: '问题' }], children: [para('答案'), para('解释')] };
  const bigTable = { type: 'table', rows: Array.from({ length: 130 }, (_, i) => [[{ text: `r${i}` }], [{ text: 'v' }]]) };
  const tableInList = { type: 'bulleted_list_item', rich: [{ text: '含表格' }], children: [{ type: 'table', rows: [[[{ text: 'a' }]]] }] };
  const plan = buildExportPlan([shallow, deep, bigTable, tableInList]);

  const first = plan.units[0];
  assert.equal(first.create, true);
  assert.equal(first.payloads.length, 4);
  // 只有一层子块的 toggle 直接内嵌
  assert.equal(first.payloads[0].toggle.children.length, 2);
  // 更深的列表不内嵌，后续单元追加
  assert.equal(first.payloads[1].bulleted_list_item.children, undefined);
  // 表格的前 100 行内嵌
  assert.equal(first.payloads[2].table.children.length, 100);
  // 含表格的列表项不能内嵌（否则表格行会变成第三层）
  assert.equal(first.payloads[3].bulleted_list_item.children, undefined);
  for (const u of plan.units) assert.ok(maxDepth(u.payloads) <= 2, 'at most one nested level per request');

  const rest = plan.units.slice(1);
  assert.equal(rest.every((u) => u.parent !== null && plan.parents.has(u.parent)), true);
  const types = rest.map((u) => u.payloads.map((p) => p.type).join(','));
  // L2 追加到 L1；30 行表格追加到大表格；列表里的表格追加到列表项；L3（内嵌 L4）追加到 L2
  assert.deepEqual(types, ['bulleted_list_item', 'table_row,'.repeat(30).slice(0, -1), 'table', 'bulleted_list_item']);
  assert.equal(rest[3].payloads[0].bulleted_list_item.rich_text[0].text.content, 'L3');
  assert.equal(rest[3].payloads[0].bulleted_list_item.children.length, 1);
  // 创建后需要列一次新页面子块拿 ID
  assert.equal(countPlanCalls(plan), plan.units.length + 1);
});

test('执行导出：模拟 Notion 校验每个请求的限制，最终结构与顺序正确', async () => {
  const fake = fakeNotion();
  const ctx = createNotionContext({ token: 'tok', fetchImpl: fake.fetch });
  const long = '长'.repeat(4500);
  const input = [
    { type: 'heading_2', rich: [{ text: '标题' }] },
    para(long),
    {
      type: 'numbered_list_item',
      rich: [{ text: '一' }],
      children: [
        { type: 'numbered_list_item', rich: [{ text: '二' }], children: [{ type: 'numbered_list_item', rich: [{ text: '三' }], children: [para('四')] }] }
      ]
    },
    ...Array.from({ length: 120 }, (_, i) => para(`p${i}`)),
    { type: 'toggle', rich: [{ text: '折叠' }], children: Array.from({ length: 130 }, (_, i) => para(`t${i}`)) },
    { type: 'table', rows: Array.from({ length: 105 }, (_, i) => [[{ text: `r${i}` }]]) },
    { type: 'image', url: 'ftp://example.com/x.png' },
    { type: 'unsupported', rich: [{ text: 'meeting_notes' }] }
  ];
  const plan = buildExportPlan(input);
  const expectedCalls = countPlanCalls(plan);
  const res = await executeExportPlan(ctx, { parentId: 'parent-page', title: '我的笔记', plan });
  assert.ok(res.id && res.url.startsWith('https://www.notion.so/'));
  assert.equal(fake.calls.length, expectedCalls);
  assert.equal(fake.calls[0].method, 'POST');
  assert.deepEqual(fake.calls[0].body.parent, { page_id: 'parent-page' });
  assert.equal(fake.calls[0].body.properties.title.title[0].text.content, '我的笔记');
  assert.equal(fake.calls[0].headers['Notion-Version'], '2026-12-01');

  const tree = fake.tree(res.id);
  const text = (b) => (b[b.type].rich_text || []).map((r) => r.text.content).join('');
  assert.equal(tree.length, 1 + 1 + 1 + 120 + 1 + 1 + 1);
  assert.equal(text(tree[0]), '标题');
  assert.equal(tree[1][tree[1].type].rich_text.length, 3);
  assert.equal(text(tree[1]), long);
  assert.equal(text(tree[2]), '一');
  assert.equal(text(tree[2].children[0]), '二');
  assert.equal(text(tree[2].children[0].children[0]), '三');
  assert.equal(text(tree[2].children[0].children[0].children[0]), '四');
  assert.deepEqual(tree.slice(3, 123).map(text), Array.from({ length: 120 }, (_, i) => `p${i}`));
  assert.deepEqual(tree[123].children.map(text), Array.from({ length: 130 }, (_, i) => `t${i}`));
  assert.equal(tree[124].type, 'table');
  assert.deepEqual(
    tree[124].children.map((r) => r.table_row.cells[0][0].text.content),
    Array.from({ length: 105 }, (_, i) => `r${i}`)
  );
  assert.equal(tree[125].type, 'paragraph');
  assert.equal(tree[125].paragraph.rich_text[0].annotations.color, 'gray');
});

test('assertNotionPayload 本身能发现过深嵌套', () => {
  assert.throws(
    () =>
      assertNotionPayload([
        { type: 'toggle', toggle: { rich_text: [], children: [{ type: 'toggle', toggle: { rich_text: [], children: [{ type: 'paragraph', paragraph: { rich_text: [] } }] } }] } }
      ]),
    /nesting too deep/
  );
});

/* ------------------------------ 读取页面 ------------------------------ */

const PAGE_ID = '11111111-2222-3333-4444-555555555555';

test('fetchPage：分页读取、最多递归 3 层、表格行总会读取', async () => {
  const fake = fakeNotion();
  const tops = Array.from({ length: 140 }, (_, i) => ({ type: 'paragraph', paragraph: { rich_text: [nrt(`段落${i}`)] } }));
  tops.splice(1, 0, {
    type: 'bulleted_list_item',
    bulleted_list_item: { rich_text: [nrt('L1')] },
    has_children: true,
    children: [
      {
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: [nrt('L2')] },
        has_children: true,
        children: [
          {
            type: 'toggle',
            toggle: { rich_text: [nrt('L3')] },
            has_children: true,
            children: [
              {
                type: 'table',
                table: { table_width: 1 },
                has_children: true,
                children: [{ type: 'table_row', table_row: { cells: [[nrt('不会读到')]] } }]
              }
            ]
          },
          {
            type: 'table',
            table: { table_width: 2, has_column_header: true },
            has_children: true,
            children: [
              { type: 'table_row', table_row: { cells: [[nrt('a')], [nrt('b')]] } },
              { type: 'table_row', table_row: { cells: [[nrt('1')], [nrt('2')]] } }
            ]
          }
        ]
      }
    ]
  });
  fake.seedPage(
    PAGE_ID,
    {
      url: 'https://www.notion.so/xxx',
      last_edited_time: '2026-12-01T00:00:00.000Z',
      icon: { type: 'emoji', emoji: '📈' },
      properties: { 名称: { type: 'title', title: [nrt('我的回测笔记')] } }
    },
    tops
  );
  const ctx = createNotionContext({ token: 'tok', fetchImpl: fake.fetch });
  const page = await fetchPage(ctx, PAGE_ID);
  assert.equal(page.title, '我的回测笔记');
  assert.equal(page.icon, '📈');
  assert.equal(page.url, 'https://www.notion.so/xxx');
  assert.equal(page.blocks.length, 141);
  const l1 = page.blocks[1];
  assert.equal(l1.children[0].rich[0].text, 'L2');
  const l3 = l1.children[0].children[0];
  assert.equal(l3.type, 'toggle');
  assert.equal(l3.children, undefined, '第 4 层不会读取');
  assert.equal(page.truncated, true);
  const table = l1.children[0].children[1];
  assert.deepEqual(table, { type: 'table', rows: [[[{ text: 'a' }], [{ text: 'b' }]], [[{ text: '1' }], [{ text: '2' }]]] });
  const pageCalls = fake.calls.filter((c) => c.path === `/v1/blocks/${PAGE_ID}/children`);
  assert.equal(pageCalls.length, 2, '顶层 141 个块需要两次分页');
  assert.equal(pageCalls[0].query.page_size, '100');
});

test('fetchPage：最多 800 个块，超出标记 truncated', async () => {
  const fake = fakeNotion();
  fake.seedPage(PAGE_ID, { properties: {} }, Array.from({ length: 900 }, (_, i) => ({ type: 'paragraph', paragraph: { rich_text: [nrt(String(i))] } })));
  const page = await fetchPage(createNotionContext({ token: 't', fetchImpl: fake.fetch }), PAGE_ID);
  assert.equal(page.blocks.length, 800);
  assert.equal(page.truncated, true);
  assert.equal(page.title, '无标题');
});

test('fetchPage：调用次数预算用完时停止并标记 truncated', async () => {
  const fake = fakeNotion();
  fake.seedPage(PAGE_ID, { properties: {} }, Array.from({ length: 500 }, (_, i) => ({ type: 'paragraph', paragraph: { rich_text: [nrt(String(i))] } })));
  const ctx = createNotionContext({ token: 't', fetchImpl: fake.fetch, budget: { left: 3 } });
  const page = await fetchPage(ctx, PAGE_ID);
  assert.equal(page.blocks.length, 200);
  assert.equal(page.truncated, true);
});

/* ------------------------------ 搜索页面 ------------------------------ */

test('searchPages 只搜页面、按编辑时间排序、映射标题与图标', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    return jsonResponse({
      object: 'list',
      type: 'page_or_data_source',
      results: [
        {
          object: 'page',
          id: 'p1',
          url: 'https://www.notion.so/p1',
          last_edited_time: '2026-12-10T00:00:00.000Z',
          icon: { type: 'external', external: { url: 'https://x.com/i.png' } },
          properties: { title: { type: 'title', title: [nrt('因子研究')] } }
        },
        { object: 'page', id: 'p2', in_trash: true, properties: {} },
        { object: 'page', id: 'p3', url: 'https://www.notion.so/p3', properties: { Name: { type: 'title', title: [] } }, icon: null }
      ],
      next_cursor: 'cursor-2',
      has_more: true
    });
  };
  const ctx = createNotionContext({ token: 'tok', fetchImpl });
  const r1 = await searchPages(ctx, {});
  assert.equal(calls[0].url, 'https://api.notion.com/v1/search');
  assert.deepEqual(calls[0].body, { filter: { property: 'object', value: 'page' }, page_size: 20, sort: { timestamp: 'last_edited_time', direction: 'descending' } });
  assert.equal(calls[0].headers.Authorization, 'Bearer tok');
  assert.deepEqual(r1, {
    results: [
      { id: 'p1', title: '因子研究', icon: 'https://x.com/i.png', url: 'https://www.notion.so/p1', last_edited_time: '2026-12-10T00:00:00.000Z' },
      { id: 'p3', title: '无标题', icon: null, url: 'https://www.notion.so/p3', last_edited_time: null }
    ],
    next_cursor: 'cursor-2'
  });
  await searchPages(ctx, { query: '因子', cursor: 'cursor-2' });
  assert.deepEqual(calls[1].body, { filter: { property: 'object', value: 'page' }, page_size: 20, query: '因子', start_cursor: 'cursor-2' });
});

/* ------------------------------ 请求层 ------------------------------ */

test('notionRequest：401 时调用刷新钩子换新 token 并重试一次', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(init.headers.Authorization);
    return init.headers.Authorization === 'Bearer new' ? jsonResponse({ ok: 1 }) : jsonResponse({ code: 'unauthorized', message: 'x' }, 401);
  };
  const ctx = createNotionContext({ token: 'old', fetchImpl });
  ctx.onUnauthorized = async () => 'new';
  assert.deepEqual(await notionRequest(ctx, 'GET', '/users/me'), { ok: 1 });
  assert.deepEqual(seen, ['Bearer old', 'Bearer new']);

  const ctx2 = createNotionContext({ token: 'old', fetchImpl });
  ctx2.onUnauthorized = async () => null;
  await assert.rejects(notionRequest(ctx2, 'GET', '/users/me'), (e) => e instanceof NotionError && e.status === 401);
});

test('notionRequest：429 带 Retry-After', async () => {
  const fetchImpl = async () => jsonResponse({ object: 'error', code: 'rate_limited', message: 'slow down' }, 429, { 'Retry-After': '7' });
  const ctx = createNotionContext({ token: 't', fetchImpl });
  await assert.rejects(notionRequest(ctx, 'GET', '/users/me'), (e) => e.status === 429 && e.retryAfter === 7 && e.code === 'rate_limited');
});
