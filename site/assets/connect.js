/* 连接功能：Notion 导入（我的笔记）、导出篮（写入 Notion 或复制 Markdown）、联网搜索卡片、划词摘录
   window.KBConnect = { boot, init, renderNotes, renderExport, renderSearch, renderStageNotes, exportButton, blocks, basket, notes, toMarkdown }
   块格式与 Worker 一致：{ type, rich:[{ text, href?, bold?, italic?, strikethrough?, underline?, code? }], checked, language, icon, url, caption, expression, rows, children } */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const API = () => window.KBApi || { configured: false, session: () => '' };
const BKEY = 'kb.basket.v1', NKEY = 'kb.notes.v1', AFTER = 'kb.after';
let STAGES = [], BY = {}, go = h => { location.hash = h; }, toast = m => { if (window.console) console.log(m); }, pending = null;
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('浏览器存储空间不足，没能保存'); return false; } };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const hash = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const siteUrl = h => location.origin + location.pathname + (h || '');
const p2 = n => String(n).padStart(2, '0');
const fmtDate = t => { const d = new Date(t); return isNaN(d) ? '' : `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const short = h => String(h || '').split(/[：:]/)[0];
const clip = (s, n) => { const a = Array.from(String(s || '')); return a.length > n ? a.slice(0, n).join('') + '…' : a.join(''); };
const ERR = { access_denied: '你取消了 Notion 授权', invalid_state: '登录链接已过期，请重新连接 Notion', token_exchange_failed: 'Notion 授权没有完成，请重新连接', server_error: 'Notion 连接出错了，请稍后再试' };
const KIND = { section: '讲解', terms: '术语表', pitfalls: '常见误区', code: '代码', quiz: '小测验', resources: '资源', quote: '摘录', note: '笔记', link: '网页' };
const PULSE = '<svg class="pls" viewBox="0 0 160 40" aria-hidden="true"><path d="M0 20h56l8-14 10 28 8-14h78"/></svg>';

/* ── 启动：处理 Notion 授权回跳 ── */
function boot() {
  const m = /^#notion_(session|error)=([^&]*)/.exec(location.hash);
  if (!m) return;
  let after = '#/notes';
  try { after = sessionStorage.getItem(AFTER) || after; sessionStorage.removeItem(AFTER); } catch (e) { /* 忽略 */ }
  if (!/^#\/[\w\-/%.~]*$/.test(after)) after = '#/notes';
  if (m[1] === 'session') {
    if (/^[A-Za-z0-9_-]{43}$/.test(m[2]) && window.KBApi) { KBApi.setSession(m[2]); pending = '已连接 Notion，可以导入笔记或导出内容了'; }
    else pending = 'Notion 登录信息无效，请重新连接';
  } else pending = ERR[decodeURIComponent(m[2])] || 'Notion 连接失败，请稍后再试';
  history.replaceState(null, '', location.pathname + location.search + after);
  if (inited && pending) { const p = pending; pending = null; setTimeout(() => toast(p, 4200), 300); }
}
let inited = false;
function init(o) {
  STAGES = (o && o.stages) || []; BY = {}; STAGES.forEach(s => { BY[s.id] = s; });
  if (o && o.go) go = o.go;
  if (o && o.toast) toast = o.toast;
  paintCount(false); initPill(); inited = true;
  if (pending) { const p = pending; pending = null; setTimeout(() => toast(p, 4200), 700); }
}
function connectNotion() {
  if (!API().configured) { toast('这个网站还没有开通 Notion 连接'); return; }
  try { sessionStorage.setItem(AFTER, location.hash || '#/notes'); } catch (e) { /* 忽略 */ }
  location.href = KBApi.loginUrl(siteUrl(''));
}

/* ── 导出篮 ── */
const bl = new Set();
function cleanItem(it) {
  const o = {}; ['key', 'stage', 'kind', 'ref', 'title', 'href', 'text', 'url', 'snippet', 'where', 'note'].forEach(k => { if (it[k] != null) o[k] = it[k]; });
  if (o.text) o.text = String(o.text).slice(0, 4000);
  if (o.snippet) o.snippet = String(o.snippet).slice(0, 1200);
  return o;
}
const basket = {
  list: () => { const v = load(BKEY, []); return Array.isArray(v) ? v.filter(x => x && x.key) : []; },
  has: k => basket.list().some(x => x.key === k),
  add(it, quiet) { const L = basket.list(); if (L.some(x => x.key === it.key)) return false; L.push(Object.assign(cleanItem(it), { added: Date.now() })); if (store(BKEY, L)) changed(!quiet); return true; },
  remove(k) { store(BKEY, basket.list().filter(x => x.key !== k)); changed(false); },
  clear() { store(BKEY, []); changed(false); },
  move(k, d) { const L = basket.list(), i = L.findIndex(x => x.key === k), j = i + d; if (i < 0 || j < 0 || j >= L.length) return; [L[i], L[j]] = [L[j], L[i]]; store(BKEY, L); changed(false); },
  onChange(fn) { bl.add(fn); return () => bl.delete(fn); }
};
function changed(bump) { paintCount(bump); $$('.kb-exb').forEach(paintBtn); bl.forEach(f => { try { f(); } catch (e) { console.error(e); } }); }
addEventListener('storage', e => { if (e.key === BKEY) changed(false); if (e.key === NKEY) nl.forEach(f => f()); });
function paintCount(bump) {
  const c = $('#kb-basket-count'); if (!c) return;
  const n = basket.list().length, a = c.closest('.bk');
  c.textContent = n;
  if (!a) return;
  a.classList.toggle('has', n > 0); a.setAttribute('aria-label', `导出篮：${n} 项`);
  if (bump && !RM) { a.classList.remove('bump'); void a.offsetWidth; a.classList.add('bump'); }
}
const IC_ADD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>', IC_OK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
function paintBtn(b) { const on = basket.has(b.dataset.kbkey); b.setAttribute('aria-pressed', String(on)); b.innerHTML = (on ? IC_OK : IC_ADD) + `<span>${on ? '已在导出篮' : '加入导出篮'}</span>`; }
function exportButton(item) {
  if (!item || !item.key) return null;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'chip kb-exb'; b.dataset.kbkey = item.key; b.setAttribute('aria-label', `加入导出篮：${item.title || ''}`);
  paintBtn(b);
  b.addEventListener('click', () => {
    if (basket.has(item.key)) { basket.remove(item.key); toast('已从导出篮移除'); }
    else { basket.add(item); toast(`已加入导出篮：${clip(item.title, 28)}`); }
  });
  return b;
}
function stageItems(s) {
  const it = [];
  s.sections.forEach((x, k) => it.push({ key: `${s.id}/sec-${k + 1}`, stage: s.id, kind: 'section', ref: k, title: `${s.title} · ${short(x.heading)}`, href: `#/stage/${s.id}/${k + 1}` }));
  [['terms', '术语表', 'terms'], s.practice ? ['practice', '实战经验', 'practice'] : ['pitfalls', '常见误区', 'pits'], ['code', '代码示例', 'code'], ['quiz', '小测验', 'quiz'], ['resources', '延伸资源', 'res']].forEach(([k, t, a]) => {
    if ((k === 'code' && !s.code) || (k === 'practice' && !s.practice) || (Array.isArray(s[k]) && !s[k].length)) return;
    it.push({ key: `${s.id}/${k}`, stage: s.id, kind: k, title: `${s.title} · ${t}`, href: `#/stage/${s.id}/${a}` });
  });
  return it;
}

/* ── 站点内容 → 块 ── */
const R = (text, o) => Object.assign({ text: String(text == null ? '' : text) }, o || {});
const P = t => ({ type: 'paragraph', rich: [R(t)] });
const H = (l, t) => ({ type: 'heading_' + l, rich: [R(t)] });
const LI = (rich, num) => ({ type: num ? 'numbered_list_item' : 'bulleted_list_item', rich: Array.isArray(rich) ? rich : [R(rich)] });
const blocks = {
  fromText(text) { return String(text || '').split(/\n{2,}/).map(t => t.trim()).filter(Boolean).map(t => P(t)); },
  fromSection(s, k) {
    const x = s.sections[k]; if (!x) return [];
    const out = [H(2, x.heading)];
    (x.body || []).forEach(t => out.push(P(t)));
    (x.bullets || []).forEach(t => out.push(LI(t)));
    if (x.formula) out.push({ type: 'callout', icon: '🧮', rich: [R('公式：', { bold: true }), R(x.formula)] });
    if (x.example) out.push({ type: 'callout', icon: '✏️', rich: [R('算一算：', { bold: true }), R(x.example)] });
    return out;
  },
  fromTerms(s) { return [H(2, '术语表')].concat((s.terms || []).map(t => LI([R(t.term, { bold: true }), R('：' + t.def)]))); },
  fromList(title, items, num) { return [H(2, title)].concat((items || []).map(t => LI(t, num))); },
  fromPractice(s) {
    const p = s.practice; if (!p) return [];
    const cite = ix => { const L = (ix || []).map(i => p.sources[i]).filter(Boolean).map(x => R(x.name.split('. ')[0], { href: safeUrl(x.url) || undefined, italic: true })); return L.length ? [{ type: 'paragraph', rich: [R('出处：', { italic: true })].concat(L.flatMap((r, i) => i ? [R('；'), r] : [r])) }] : []; };
    const out = [H(2, '实战经验')];
    if (p.pitfalls && p.pitfalls.length) { out.push(H(3, '常见坑')); p.pitfalls.forEach(x => out.push({ type: 'toggle', rich: [R(x.title, { bold: true })], children: [P('现象：' + x.symptom), P('为什么：' + x.why), P('怎么自查：' + x.check)].concat(cite(x.src)) })); }
    if (p.failures && p.failures.length) { out.push(H(3, '实盘为何失效')); p.failures.forEach(x => out.push({ type: 'toggle', rich: [R(x.title, { bold: true })], children: [P(x.body)].concat(cite(x.src)) })); }
    if (p.interview && p.interview.length) { out.push(H(3, '面试怎么问')); p.interview.forEach((x, i) => out.push({ type: 'toggle', rich: [R(`Q${i + 1}. ${x.q}`)], children: x.points.map(t => LI(t)).concat(x.followup ? [{ type: 'callout', icon: '💬', rich: [R(x.followup)] }] : []).concat(cite(x.src)) })); }
    return out;
  },
  fromCode(s) { return s.code ? [H(2, s.code.title), { type: 'code', language: s.code.lang || 'python', rich: [R(s.code.src)], caption: [R('示例数据与费率均为假设值')] }] : []; },
  fromQuiz(s) { return [H(2, '小测验')].concat((s.quiz || []).map((q, i) => ({ type: 'toggle', rich: [R(`Q${i + 1}. ${q.q}`)], children: q.options.map((o, j) => LI(`${'ABCD'[j]}. ${o}`)).concat([{ type: 'paragraph', rich: [R(`答案：${'ABCD'[q.answer]}。`, { bold: true }), R(q.explain)] }]) }))); },
  fromResources(s) { return [H(2, '延伸资源')].concat((s.resources || []).map(r => LI([R(r.name, { bold: true, href: safeUrl(r.url) || undefined }), R(`（${[r.type, r.lang, r.free ? '免费' : ''].filter(Boolean).join(' · ')}）${r.note ? '：' + r.note : ''}`)]))); }
};
function itemBlocks(it) {
  const s = BY[it.stage];
  switch (it.kind) {
    case 'section': return s ? blocks.fromSection(s, +it.ref) : [];
    case 'terms': return s ? blocks.fromTerms(s) : [];
    case 'pitfalls': return s ? blocks.fromList('新手常踩的坑', s.pitfalls, true) : [];
    case 'practice': return s ? blocks.fromPractice(s) : [];
    case 'code': return s ? blocks.fromCode(s) : [];
    case 'quiz': return s ? blocks.fromQuiz(s) : [];
    case 'resources': return s ? blocks.fromResources(s) : [];
    case 'quote': return [{ type: 'quote', rich: [R(it.text || '')] }, { type: 'paragraph', rich: [R('摘自：'), R(it.where || it.title || '知识库', { href: siteUrl(it.href || '#/') })] }];
    case 'link': { const u = safeUrl(it.url); return u ? [H(3, it.title || host(u)), { type: 'bookmark', url: u, caption: [R(host(u))] }].concat(it.snippet ? [P(it.snippet)] : []) : []; }
    case 'note': { const n = notes.get(it.note); if (!n) return [P('（这条笔记已经被删除）')]; return [H(2, n.title || '无标题笔记')].concat(n.blocks && n.blocks.length ? n.blocks : blocks.fromText(n.text)); }
    default: return [];
  }
}
function buildExport(items) {
  const out = [{ type: 'callout', icon: '📈', rich: [R(`导出自「量化交易从 0 到 1」可视化知识库 · ${fmtDate(Date.now())} · `), R('打开网站', { href: siteUrl('#/') })] }];
  let last = null;
  items.forEach(it => {
    const s = BY[it.stage], g = s ? s.id : it.kind === 'link' ? 'link' : 'note';
    if (g !== last) { out.push(H(1, s ? `第 ${s.n} 站 · ${s.title}` : g === 'link' ? '网上资料' : '我的笔记')); last = g; }
    out.push(...itemBlocks(it));
  });
  return out;
}
const countBlocks = bs => (bs || []).reduce((a, b) => a + 1 + (b.rows ? b.rows.length : 0) + countBlocks(b.children), 0);

/* ── 块 → Markdown / HTML ── */
const plain = rich => (rich || []).map(r => r.text || '').join('');
function richMd(rich) {
  return (rich || []).map(r => {
    let t = String(r.text || ''); if (!t) return '';
    if (r.code) t = '`' + t + '`'; if (r.bold) t = `**${t}**`; if (r.italic) t = `*${t}*`; if (r.strikethrough) t = `~~${t}~~`;
    const u = safeUrl(r.href); return u ? `[${t}](${u})` : t;
  }).join('');
}
function toMarkdown(bs, depth = 0) {
  const ind = '  '.repeat(depth), out = [];
  (bs || []).forEach(b => {
    const t = richMd(b.rich), kids = b.children && b.children.length ? toMarkdown(b.children, depth + 1) : '';
    switch (b.type) {
      case 'heading_1': out.push(`# ${t}`); break;
      case 'heading_2': out.push(`## ${t}`); break;
      case 'heading_3': out.push(`### ${t}`); break;
      case 'bulleted_list_item': case 'toggle': out.push(`${ind}- ${t}`); break;
      case 'numbered_list_item': out.push(`${ind}1. ${t}`); break;
      case 'to_do': out.push(`${ind}- [${b.checked ? 'x' : ' '}] ${t}`); break;
      case 'quote': out.push(`> ${t}`); break;
      case 'callout': out.push(`> ${b.icon || '💡'} ${t}`); break;
      case 'code': out.push('```' + (b.language || '') + '\n' + plain(b.rich) + '\n```'); break;
      case 'equation': out.push(`$$\n${b.expression || ''}\n$$`); break;
      case 'divider': out.push('---'); break;
      case 'bookmark': { const u = safeUrl(b.url); if (u) out.push(`[${richMd(b.caption) || u}](${u})`); break; }
      case 'image': { const u = safeUrl(b.url); if (u) out.push(`![${plain(b.caption)}](${u})`); break; }
      case 'table': { const rows = (b.rows || []).map(r => '| ' + r.map(c => richMd(c).replace(/\|/g, '\\|')).join(' | ') + ' |'); if (rows.length) { rows.splice(1, 0, '| ' + (b.rows[0] || []).map(() => '---').join(' | ') + ' |'); out.push(rows.join('\n')); } break; }
      default: if (t) out.push(ind + t);
    }
    if (kids) out.push(kids);
  });
  return out.join(depth ? '\n' : '\n\n');
}
const expiring = u => /X-Amz-|prod-files-secure|secure\.notion-static\.com/i.test(u);
function richHtml(rich) {
  return (rich || []).map(r => {
    let t = esc(r.text || ''); if (!t) return '';
    t = t.replace(/\n/g, '<br>');
    if (r.code) t = `<code>${t}</code>`; if (r.bold) t = `<b>${t}</b>`; if (r.italic) t = `<i>${t}</i>`; if (r.strikethrough) t = `<s>${t}</s>`; if (r.underline) t = `<u>${t}</u>`;
    const u = safeUrl(r.href); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>` : t;
  }).join('');
}
function toHtml(bs) {
  let h = '', list = null;
  const close = () => { if (list) { h += `</${list}>`; list = null; } };
  (bs || []).forEach(b => {
    const t = richHtml(b.rich), kids = b.children && b.children.length ? toHtml(b.children) : '';
    const lt = b.type === 'numbered_list_item' ? 'ol' : (b.type === 'bulleted_list_item' || b.type === 'to_do') ? 'ul' : null;
    if (lt !== list) { close(); if (lt) { h += `<${lt}>`; list = lt; } }
    switch (b.type) {
      case 'paragraph': h += (t ? `<p>${t}</p>` : '') + kids; break;
      case 'heading_1': h += `<h3>${t}</h3>${kids}`; break;
      case 'heading_2': h += `<h4>${t}</h4>${kids}`; break;
      case 'heading_3': h += `<h5>${t}</h5>${kids}`; break;
      case 'bulleted_list_item': case 'numbered_list_item': h += `<li>${t}${kids}</li>`; break;
      case 'to_do': h += `<li class="kb-td${b.checked ? ' on' : ''}">${t}${kids}</li>`; break;
      case 'toggle': h += `<details><summary>${t || '（折叠内容）'}</summary>${kids}</details>`; break;
      case 'quote': h += `<blockquote>${t}${kids}</blockquote>`; break;
      case 'callout': h += `<div class="kb-callout"><span aria-hidden="true">${esc(b.icon || '💡')}</span><div>${t}${kids}</div></div>`; break;
      case 'code': h += `<pre><code>${esc(plain(b.rich))}</code></pre>`; break;
      case 'equation': h += `<p class="kb-eq"><code>${esc(b.expression || '')}</code></p>`; break;
      case 'divider': h += '<hr>'; break;
      case 'bookmark': { const u = safeUrl(b.url); if (u) h += `<p><a class="kb-bm" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${richHtml(b.caption) || esc(u)} ↗</a></p>`; break; }
      case 'image': { const u = safeUrl(b.url); h += u && !expiring(u) ? `<figure><img src="${esc(u)}" alt="${esc(plain(b.caption))}" loading="lazy" referrerpolicy="no-referrer">${b.caption && b.caption.length ? `<figcaption>${richHtml(b.caption)}</figcaption>` : ''}</figure>` : '<p class="kb-mute">［图片：Notion 托管图片的链接会过期，这里没有保存］</p>'; break; }
      case 'table': h += `<div class="kb-tblw"><table>${(b.rows || []).map((r, i) => `<tr>${r.map(c => i ? `<td>${richHtml(c)}</td>` : `<th>${richHtml(c)}</th>`).join('')}</tr>`).join('')}</table></div>`; break;
      default: h += (t ? `<p class="kb-mute">${t}</p>` : '') + kids;
    }
  });
  close();
  return h;
}

/* ── 笔记 ── */
const nl = new Set();
const notes = {
  list: () => { const v = load(NKEY, []); return Array.isArray(v) ? v.filter(x => x && x.id) : []; },
  get: id => notes.list().find(x => x.id === id) || null,
  put(L) { const ok = store(NKEY, L); nl.forEach(f => { try { f(); } catch (e) { console.error(e); } }); return ok; },
  add(n) { const L = notes.list(); L.unshift(n); return notes.put(L); },
  update(id, patch) { const L = notes.list(), i = L.findIndex(x => x.id === id); if (i < 0) return false; L[i] = Object.assign({}, L[i], patch, { updated: Date.now() }); return notes.put(L); },
  remove(id) { notes.put(notes.list().filter(x => x.id !== id)); if (basket.has('note/' + id)) basket.remove('note/' + id); },
  onChange(fn) { nl.add(fn); return () => nl.delete(fn); }
};
const srcBadge = n => n.source === 'notion' ? '<span class="badge">Notion</span>' : n.kind === 'research' ? '<span class="badge kb-rb">研究笔记</span>' : '<span class="badge mute">本地</span>';
const noteItem = n => ({ key: 'note/' + n.id, kind: 'note', note: n.id, title: `笔记 · ${n.title || '无标题'}`, href: '#/notes' });
const stageOpts = sel => `<option value="">不关联站点</option>${STAGES.map(s => `<option value="${s.id}"${s.id === sel ? ' selected' : ''}>第 ${s.n} 站 · ${esc(s.title)}</option>`).join('')}`;

/* ── Notion 连接状态 ── */
async function notionState() {
  const A = API();
  if (!A.configured) return { st: 'off' };
  let h = null;
  try { h = await A.health(); } catch (e) { return { st: 'down', msg: e.message }; }
  if (!h || !h.notion) return { st: 'nonotion' };
  if (!A.session()) return { st: 'out' };
  try { const me = await A.me(); return { st: 'in', ws: (me && me.workspace && me.workspace.name) || '你的工作区', icon: me && me.workspace && me.workspace.icon }; }
  catch (e) { if (e.status === 401) return { st: 'out', msg: '登录已过期，请重新连接' }; return { st: 'err', msg: e.message }; }
}
const OFF_TXT = {
  off: '这个网站的 Notion 连接还没有开通：站长部署好后端（Cloudflare Worker），并在 config.js 里填好地址后就能使用。现在你仍然可以写本地笔记，或者把导出篮复制成 Markdown 粘贴进 Notion。',
  nonotion: '后端已经上线，但还没有配置 Notion 的 client ID 和 secret。配置好之后，这里就能连接 Notion。',
  down: '暂时连不上后端服务，请稍后刷新再试。'
};
function statusHtml(s) {
  if (s.st === 'in') return `<span class="kb-status on"><i></i>已连接：${esc(s.ws)}</span>`;
  if (s.st === 'out') return '<span class="kb-status"><i></i>未连接</span>';
  if (s.st === 'load') return '<span class="kb-status"><i></i>检查中…</span>';
  return '<span class="kb-status off"><i></i>暂不可用</span>';
}
/* 页面选择/搜索列表：mode = 'import' | 'pick' */
function pagePicker(el, mode, onAct) {
  el.innerHTML = `<form class="kb-psearch" role="search"><label class="sr" for="kb-pq-${mode}">搜索 Notion 页面</label><input id="kb-pq-${mode}" class="kb-input" type="search" placeholder="搜索你授权给本站的 Notion 页面（留空显示最近编辑的）" maxlength="100" autocomplete="off"><button class="btn" type="submit">搜索</button></form><ul class="kb-pages" role="${mode === 'pick' ? 'radiogroup' : 'list'}" aria-label="Notion 页面"></ul><div class="kb-more" hidden><button class="lnk" type="button">加载更多</button></div>`;
  const ul = $('.kb-pages', el), more = $('.kb-more', el), f = $('form', el);
  let q = '', cursor = null, seq = 0;
  async function run(append) {
    const my = ++seq;
    if (!append) { ul.innerHTML = `<li class="kb-load">${PULSE}<span>正在读取你的 Notion 页面…</span></li>`; cursor = null; }
    try {
      const r = await KBApi.pages(q, append ? cursor : undefined); if (my !== seq) return;
      if (!append) ul.innerHTML = '';
      const imported = new Set(notes.list().map(n => n.notionId).filter(Boolean));
      const rows = (r.results || []).map(p => {
        const ic = p.icon && /^https?:/.test(p.icon) ? `<img src="${esc(p.icon)}" alt="" referrerpolicy="no-referrer">` : esc(p.icon || '📄');
        const meta = p.last_edited_time ? `最后编辑 ${fmtDate(p.last_edited_time)}` : '';
        return mode === 'pick'
          ? `<li><label class="kb-pg"><input type="radio" name="kb-parent" value="${esc(p.id)}" data-title="${esc(p.title)}"><span class="kb-pi">${ic}</span><span class="kb-pt"><b>${esc(p.title)}</b><small>${meta}</small></span></label></li>`
          : `<li class="kb-pg"><span class="kb-pi">${ic}</span><span class="kb-pt"><b>${esc(p.title)}</b><small>${meta}</small></span><button class="btn kb-sbtn" type="button" data-imp="${esc(p.id)}">${imported.has(p.id) ? '重新导入' : '导入'}</button></li>`;
      }).join('');
      ul.insertAdjacentHTML('beforeend', rows || (append ? '' : '<li class="kb-empty">没有找到页面。请确认授权时勾选了要分享给本站的页面，或者换个关键词。</li>'));
      cursor = r.next_cursor || null; more.hidden = !cursor;
    } catch (e) {
      if (my !== seq) return;
      ul.innerHTML = `<li class="kb-empty">${esc(e.message || '读取失败')}</li>`; more.hidden = true;
      if (e.status === 401 && onAct) onAct('expired');
    }
  }
  f.addEventListener('submit', e => { e.preventDefault(); q = $('input', f).value.trim(); run(false); });
  $('button', more).addEventListener('click', () => run(true));
  ul.addEventListener('click', e => { const b = e.target.closest('[data-imp]'); if (b && onAct) onAct('import', b.dataset.imp, b); });
  ul.addEventListener('change', e => { const r = e.target.closest('input[type=radio]'); if (r && onAct) onAct('pick', r.value, r.dataset.title); });
  run(false);
}
/* 渲染 Notion 连接面板（导入页和导出页共用） */
function connPanel(el, mode, onPick) {
  const head = $('[data-status]', el.closest('.kb-panel') || el);
  const paint = async () => {
    if (head) head.innerHTML = statusHtml({ st: 'load' });
    el.innerHTML = `<div class="kb-load">${PULSE}<span>正在检查 Notion 连接…</span></div>`;
    const s = await notionState();
    if (head) head.innerHTML = statusHtml(s);
    if (s.st === 'off' || s.st === 'nonotion' || s.st === 'down' || s.st === 'err') { el.innerHTML = `<p class="kb-p">${esc(OFF_TXT[s.st] || s.msg || '暂时无法使用')}</p>`; return; }
    if (s.st === 'out') {
      el.innerHTML = `<p class="kb-p">${s.msg ? esc(s.msg) + '。' : ''}${mode === 'pick' ? '连接 Notion 后，可以把导出篮直接写成你工作区里的一个新页面。' : '用你的 Notion 账号授权后，可以搜索你分享给本站的页面，把它们导入成笔记。授权时记得勾选要分享的页面。'}</p><div class="kb-actions"><button class="btn pri" type="button" data-conn data-mag>连接 Notion <span class="ar" aria-hidden="true">→</span></button></div><p class="kb-fine">本站只能读写你在授权时勾选的页面；登录信息保存在你的浏览器里，可以随时断开。</p>`;
      $('[data-conn]', el).addEventListener('click', connectNotion);
      return;
    }
    el.innerHTML = `<div class="kb-actions kb-ws"><span>已连接到「${esc(s.ws)}」</span><button class="lnk" type="button" data-out>断开连接</button></div><div data-picker></div>`;
    $('[data-out]', el).addEventListener('click', async () => { await KBApi.logout(); toast('已断开 Notion 连接'); paint(); });
    pagePicker($('[data-picker]', el), mode, (act, id, extra) => {
      if (act === 'expired') { paint(); return; }
      if (onPick) onPick(act, id, extra);
    });
  };
  paint();
  return paint;
}

/* ════════ 我的笔记页 ════════ */
function renderNotes(el) {
  el.innerHTML = `<div class="kb-wrap">
<section class="kb-panel rv"><div class="kb-ph"><h2>从 Notion 导入</h2><span data-status></span></div><div data-conn></div></section>
<section class="kb-panel rv"><div class="kb-ph"><h2>写一条笔记</h2></div>
<form class="kb-form" data-new><label class="kb-field"><span>标题</span><input class="kb-input" name="title" maxlength="80" placeholder="比如：为什么回测一定要用复权价"></label><label class="kb-field"><span>关联站点</span><select class="kb-input" name="stage">${stageOpts('')}</select></label><label class="kb-field kb-wide"><span>内容</span><textarea class="kb-input" name="text" rows="5" maxlength="20000" placeholder="空一行分段。笔记只保存在你的浏览器里，可以加入导出篮写进 Notion。"></textarea></label><div class="kb-actions"><button class="btn pri" type="submit">保存笔记</button></div></form></section>
<section class="kb-sec"><div class="kb-ph"><h2>全部笔记 <small data-count></small></h2><div class="chips" role="group" aria-label="筛选笔记" data-flt><button class="chip" type="button" data-f="" aria-pressed="true">全部</button><button class="chip" type="button" data-f="notion" aria-pressed="false">来自 Notion</button><button class="chip" type="button" data-f="local" aria-pressed="false">本地笔记</button></div></div><div class="kb-notes" data-list></div></section></div>`;
  let flt = '';
  const list = $('[data-list]', el);
  connPanel($('[data-conn]', el), 'import', async (act, id, btn) => {
    if (act !== 'import') return;
    btn.disabled = true; const old = btn.textContent; btn.textContent = '导入中…';
    try {
      const pg = await KBApi.page(id), ex = notes.list().find(n => n.notionId === pg.id);
      const data = { title: pg.title || '无标题', blocks: pg.blocks || [], source: 'notion', notionId: pg.id, url: safeUrl(pg.url), icon: pg.icon && !/^https?:/.test(pg.icon) ? pg.icon : '', truncated: !!pg.truncated };
      if (ex) notes.update(ex.id, data); else notes.add(Object.assign({ id: uid(), stage: '', created: Date.now(), updated: Date.now() }, data));
      btn.textContent = '已导入'; toast(`已导入「${clip(data.title, 20)}」${pg.truncated ? '（页面太长，只导入了前面的部分）' : ''}`);
    } catch (e) { btn.disabled = false; btn.textContent = old; toast(e.message || '导入失败'); }
  });
  $('[data-new]', el).addEventListener('submit', e => {
    e.preventDefault();
    const f = e.target, text = f.text.value.trim(), title = f.title.value.trim();
    if (!text && !title) { f.text.focus(); toast('先写点内容吧'); return; }
    notes.add({ id: uid(), title: title || clip(text.split('\n')[0], 24), text, stage: f.stage.value, source: 'local', created: Date.now(), updated: Date.now() });
    f.reset(); toast('笔记已保存');
  });
  $('[data-flt]', el).addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (!b) return; flt = b.dataset.f; $$('[data-f]', el).forEach(x => x.setAttribute('aria-pressed', String(x === b))); paint(); });
  function card(n) {
    const s = BY[n.stage], body = n.blocks && n.blocks.length ? toHtml(n.blocks) : toHtml(blocks.fromText(n.text));
    return `<article class="kb-note" data-id="${esc(n.id)}"><header>${srcBadge(n)}<h3>${n.icon ? `<span aria-hidden="true">${esc(n.icon)}</span> ` : ''}${esc(n.title || '无标题')}</h3></header>
<p class="kb-meta"><label><span class="sr">关联站点</span><select class="kb-input kb-mini" data-stage>${stageOpts(n.stage)}</select></label><span>${fmtDate(n.updated || n.created)}${n.truncated ? ' · 只导入了前面部分' : ''}</span></p>
<div class="kb-doc kb-clip">${body || '<p class="kb-mute">（空白笔记）</p>'}</div>
<div class="kb-acts"><button class="lnk" type="button" data-more aria-expanded="false">展开全文</button><span data-exp></span>${s ? `<a class="lnk" href="#/stage/${s.id}">去第 ${s.n} 站</a>` : ''}${n.url ? `<a class="lnk" href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">在 Notion 打开 ↗</a>` : ''}<button class="lnk kb-del" type="button" data-del>删除</button></div></article>`;
  }
  function paint() {
    const all = notes.list(), L = flt ? all.filter(n => (n.source || 'local') === flt) : all;
    $('[data-count]', el).textContent = `${all.length} 条`;
    list.innerHTML = L.length ? L.map(card).join('') : `<div class="soon sm"><b>${all.length ? '这个分类下还没有笔记' : '还没有笔记'}</b><p>从上面导入 Notion 页面、写一条本地笔记，或者在任意一站选中一段文字，点“记到笔记”。</p></div>`;
    $$('.kb-note', list).forEach(c => {
      const n = notes.get(c.dataset.id), slot = $('[data-exp]', c), b = n && exportButton(noteItem(n)); if (b) slot.replaceWith(b); else slot.remove();
      const d = $('.kb-doc', c), m = $('[data-more]', c);
      requestAnimationFrame(() => { if (d.scrollHeight <= d.clientHeight + 4) { m.hidden = true; d.classList.remove('kb-clip'); } });
    });
  }
  list.addEventListener('click', e => {
    const c = e.target.closest('.kb-note'); if (!c) return;
    const m = e.target.closest('[data-more]');
    if (m) { const d = $('.kb-doc', c), open = d.classList.toggle('kb-clip'); m.textContent = open ? '展开全文' : '收起'; m.setAttribute('aria-expanded', String(!open)); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      if (del.dataset.armed) { notes.remove(c.dataset.id); toast('笔记已删除'); return; }
      del.dataset.armed = '1'; del.textContent = '再点一次确认删除'; setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = '删除'; } }, 3200);
    }
  });
  list.addEventListener('change', e => { const s = e.target.closest('[data-stage]'); if (s) { notes.update(s.closest('.kb-note').dataset.id, { stage: s.value }); toast('已更新关联站点'); } });
  const off = notes.onChange(paint);
  paint();
  return { destroy() { off(); } };
}

/* ════════ 站点页里的小笔记区 ════════ */
function renderStageNotes(el, stageId) {
  const s = BY[stageId];
  el.innerHTML = `<div class="kb-snotes"><div data-list></div><form class="kb-quick"><label class="sr" for="kb-qn-${esc(stageId)}">记一条笔记</label><textarea class="kb-input" id="kb-qn-${esc(stageId)}" rows="3" maxlength="20000" placeholder="读到这里有什么想法？记下来，只保存在你的浏览器里。也可以选中正文里的一段话，点“记到笔记”。"></textarea><div class="kb-actions"><button class="btn" type="submit">保存到我的笔记</button><a class="lnk" href="#/notes">从 Notion 导入，或管理全部笔记 →</a></div></form></div>`;
  const box = $('[data-list]', el);
  const paint = () => {
    const L = notes.list().filter(n => n.stage === stageId);
    box.innerHTML = L.length ? `<ul class="kb-snl">${L.slice(0, 6).map(n => `<li>${srcBadge(n)}<b>${esc(n.title || '无标题')}</b><span>${esc(clip(n.text || plain((n.blocks || []).flatMap(b => b.rich || [])), 80))}</span></li>`).join('')}</ul>${L.length > 6 ? `<p class="kb-fine">还有 ${L.length - 6} 条，去“我的笔记”查看。</p>` : ''}` : '<p class="kb-fine">这一站还没有你的笔记。</p>';
  };
  $('form', el).addEventListener('submit', e => {
    e.preventDefault();
    const ta = $('textarea', el), text = ta.value.trim(); if (!text) { ta.focus(); return; }
    notes.add({ id: uid(), title: `第 ${s ? s.n : ''} 站随手记 · ${clip(text.split('\n')[0], 16)}`, text, stage: stageId, source: 'local', created: Date.now(), updated: Date.now() });
    ta.value = ''; toast('已保存到我的笔记');
  });
  const off = notes.onChange(paint);
  paint();
  return { destroy() { off(); } };
}

/* ════════ 导出篮页 ════════ */
function renderExport(el) {
  el.innerHTML = `<div class="kb-wrap">
<section class="kb-sec"><div class="kb-ph"><h2>导出篮 <small data-count></small></h2><button class="lnk" type="button" data-clear>清空导出篮</button></div><ol class="kb-basket" data-list></ol>
<div class="kb-quickadd"><p class="ph">整站加入：</p><div class="chips">${STAGES.map(s => `<button class="chip" type="button" data-all="${s.id}">第 ${s.n} 站 · ${esc(s.title)}</button>`).join('')}</div></div></section>
<section class="kb-panel rv"><div class="kb-ph"><h2>写入 Notion</h2><span data-status></span></div>
<label class="kb-field kb-wide"><span>新页面标题</span><input class="kb-input" data-title maxlength="200" value="量化交易从零到一 · 我的笔记 ${fmtDate(Date.now())}"></label>
<p class="kb-p kb-pick">选择一个页面，导出的内容会作为它的子页面：<b data-parent>还没有选择</b></p><div data-conn></div>
<div class="kb-actions"><button class="btn pri big" type="button" data-go disabled>导出到 Notion <span class="ar" aria-hidden="true">→</span></button><span class="kb-fine" data-size></span></div><div class="kb-result" aria-live="polite"></div></section>
<section class="kb-panel rv"><div class="kb-ph"><h2>不用 Notion 也能带走</h2></div><p class="kb-p">复制成 Markdown，可以直接粘贴进 Notion、Obsidian、语雀或任何笔记软件。</p><div class="kb-actions"><button class="btn" type="button" data-md>复制 Markdown</button><button class="btn" type="button" data-dl>下载 .md 文件</button></div></section></div>`;
  const list = $('[data-list]', el), goBtn = $('[data-go]', el), res = $('.kb-result', el);
  let parent = null, busy = false;
  const items = () => basket.list();
  function paint() {
    const L = items(), bs = buildExport(L), n = countBlocks(bs);
    $('[data-count]', el).textContent = `${L.length} 项`;
    $('[data-clear]', el).hidden = !L.length;
    list.innerHTML = L.length ? L.map((it, i) => { const s = BY[it.stage]; return `<li class="kb-bi" data-key="${esc(it.key)}"><span class="kb-bn">${p2(i + 1)}</span><span class="kb-bt"><b>${esc(it.title || '未命名')}</b><small>${esc(KIND[it.kind] || '内容')}${s ? ` · 第 ${s.n} 站` : it.url ? ' · ' + esc(host(it.url)) : ''}</small></span><span class="kb-bc"><button class="kb-ib" type="button" data-mv="-1" aria-label="上移"${i ? '' : ' disabled'}>↑</button><button class="kb-ib" type="button" data-mv="1" aria-label="下移"${i < L.length - 1 ? '' : ' disabled'}>↓</button><button class="kb-ib" type="button" data-rm aria-label="移出导出篮">✕</button></span></li>`; }).join('')
      : '<li class="soon sm"><b>导出篮还是空的</b><p>在各站的标题旁点“加入导出篮”，或者选中正文里的一段文字加入摘录；也可以用下面的“整站加入”。</p><a class="btn" href="#/route">去路线图挑内容</a></li>';
    $('[data-size]', el).textContent = L.length ? `约 ${n} 个 Notion 块${n > 1000 ? '，超过单次 1000 块的上限，请分批导出' : ''}` : '';
    goBtn.disabled = busy || !L.length || !parent || n > 1000;
    $$('[data-all]', el).forEach(b => { const s = BY[b.dataset.all], all = stageItems(s).every(x => basket.has(x.key)); b.setAttribute('aria-pressed', String(all)); });
  }
  list.addEventListener('click', e => {
    const li = e.target.closest('.kb-bi'); if (!li) return;
    const mv = e.target.closest('[data-mv]'); if (mv) { basket.move(li.dataset.key, +mv.dataset.mv); return; }
    if (e.target.closest('[data-rm]')) basket.remove(li.dataset.key);
  });
  $('[data-clear]', el).addEventListener('click', e => {
    const b = e.currentTarget;
    if (b.dataset.armed) { basket.clear(); toast('导出篮已清空'); delete b.dataset.armed; b.textContent = '清空导出篮'; return; }
    b.dataset.armed = '1'; b.textContent = '再点一次确认清空'; setTimeout(() => { if (b.isConnected) { delete b.dataset.armed; b.textContent = '清空导出篮'; } }, 3200);
  });
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-all]'); if (!b) return;
    const s = BY[b.dataset.all], its = stageItems(s), all = its.every(x => basket.has(x.key));
    if (all) { its.forEach(x => basket.remove(x.key)); toast(`已移出第 ${s.n} 站的全部内容`); }
    else { its.forEach(x => basket.add(x, true)); paintCount(true); toast(`已加入第 ${s.n} 站的全部 ${its.length} 项内容`); }
  });
  connPanel($('[data-conn]', el), 'pick', (act, id, title) => { if (act === 'pick') { parent = { id, title }; $('[data-parent]', el).textContent = title || '已选择'; paint(); } });
  goBtn.addEventListener('click', async () => {
    if (busy || !parent) return;
    const L = items(), bs = buildExport(L), title = $('[data-title]', el).value.trim() || '量化交易从零到一 · 我的笔记';
    busy = true; paint();
    res.innerHTML = `<div class="kb-load">${PULSE}<span>正在写入 Notion，内容多时需要十几秒…</span></div>`;
    try {
      const r = await KBApi.exportBlocks(parent.id, title, bs);
      const u = safeUrl(r && r.url);
      res.innerHTML = `<div class="kb-ok"><b>导出完成！</b><span>「${esc(clip(title, 40))}」已经写进你的 Notion。</span>${u ? `<a class="btn pri" href="${esc(u)}" target="_blank" rel="noopener noreferrer">在 Notion 中打开 ↗</a>` : ''}</div>`;
      if (window.KB && KB.burstAt) KB.burstAt(res);
      toast('已导出到 Notion');
    } catch (e) {
      res.innerHTML = `<div class="kb-err"><b>导出没有完成</b><span>${esc(e.message || '请稍后再试')}</span></div>`;
      if (e.status === 401) connPanel($('[data-conn]', el), 'pick', () => {});
    } finally { busy = false; paint(); }
  });
  $('[data-md]', el).addEventListener('click', async () => {
    const L = items(); if (!L.length) { toast('导出篮是空的'); return; }
    const md = `# ${$('[data-title]', el).value.trim() || '量化交易从零到一 · 我的笔记'}\n\n` + toMarkdown(buildExport(L));
    const ok = window.KB && KB.copyText ? await KB.copyText(md) : false;
    toast(ok ? '已复制 Markdown，可以粘贴到 Notion 了' : '复制失败，请改用“下载 .md 文件”');
  });
  $('[data-dl]', el).addEventListener('click', () => {
    const L = items(); if (!L.length) { toast('导出篮是空的'); return; }
    const t = $('[data-title]', el).value.trim() || '量化交易从零到一 · 我的笔记', md = `# ${t}\n\n` + toMarkdown(buildExport(L));
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    a.href = url; a.download = t.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80) + '.md'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  });
  const off1 = basket.onChange(paint), off2 = notes.onChange(paint);
  paint();
  return { destroy() { off1(); off2(); } };
}

/* ════════ 联网搜索页 ════════ */
function renderSearch(el, q0) {
  const sugg = ['夏普比率 计算', '均值回归 配对交易', '程序化交易 新规 2025', '前复权 后复权 区别', 'Qlib 教程', 'backtrader 入门'];
  el.innerHTML = `<div class="kb-search"><form class="sform" role="search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg><label class="sr" for="kb-sq">搜索关键词</label><input id="kb-sq" type="search" name="q" placeholder="输入关键词，比如：最大回撤" autocomplete="off" enterkeyhint="search" maxlength="120"><button class="btn pri" type="submit">搜索</button></form>
<div class="kb-sopts"><div class="chips" role="group" aria-label="结果语言" data-lang><button class="chip" type="button" data-l="zh" aria-pressed="true">中文优先</button><button class="chip" type="button" data-l="en" aria-pressed="false">英文</button><button class="chip" type="button" data-l="" aria-pressed="false">不限</button></div></div>
<div class="sugg"><span>试试：</span>${sugg.map(s => `<button class="chip" type="button" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div>
<p class="kb-sstat" aria-live="polite"></p><ol class="kb-sr" data-res></ol><div class="kb-fb" hidden></div></div>`;
  const f = $('form', el), inp = $('input', f), stat = $('.kb-sstat', el), out = $('[data-res]', el), fb = $('.kb-fb', el);
  let lang = 'zh', seq = 0;
  inp.value = q0 || '';
  const engines = q => [['必应', 'https://cn.bing.com/search?q='], ['百度', 'https://www.baidu.com/s?wd='], ['Google', 'https://www.google.com/search?q='], ['Google 学术', 'https://scholar.google.com/scholar?q=']].map(([n, u]) => `<a class="chip" href="${u}${encodeURIComponent(q)}" target="_blank" rel="noopener noreferrer">${n} ↗</a>`).join('');
  function fallback(q, msg) { fb.hidden = !q; fb.innerHTML = q ? `<p>${esc(msg || '也可以直接用搜索引擎查：')}</p><div class="chips">${engines(q)}</div>` : ''; }
  async function run(q) {
    const my = ++seq;
    q = q.replace(/\s+/g, ' ').trim();
    if (!q) { stat.textContent = ''; out.innerHTML = ''; fallback('', ''); return; }
    document.title = `搜索：${q} · 量化交易从 0 到 1`;
    const A = API();
    if (!A.configured) { out.innerHTML = ''; stat.textContent = '这个网站的联网搜索还没有开通（需要站长部署后端并配置搜索 API Key）。'; fallback(q, '先用搜索引擎查一下：'); return; }
    stat.innerHTML = `正在搜索“${esc(q)}”…`;
    out.innerHTML = Array.from({ length: 6 }, (_, i) => `<li class="kb-card kb-skel" style="--dl:${i * .06}s" aria-hidden="true"><span></span><span></span><span></span></li>`).join('');
    fallback('', '');
    try {
      const r = await A.search(q, 8, lang); if (my !== seq) return;
      const L = (r && r.results) || [];
      stat.innerHTML = L.length ? `“${esc(q)}”的搜索结果 · ${L.length} 条${r.provider ? ` · 来源：${esc(r.provider === 'brave' ? 'Brave Search' : 'Tavily')}` : ''} · 未经 AI 改写，请自行判断来源可靠性` : `没有找到“${esc(q)}”的结果，换个说法试试。`;
      out.innerHTML = L.map((x, i) => { const u = safeUrl(x.url); if (!u) return ''; const h = x.source || host(u); return `<li class="kb-card" style="--dl:${(i * .07).toFixed(2)}s"><a class="kb-ca" href="${esc(u)}" target="_blank" rel="noopener noreferrer"><span class="kb-src"><i aria-hidden="true">${esc((h[0] || '?').toUpperCase())}</i>${esc(h)}${x.published ? ` · ${esc(x.published)}` : ''}</span><h3>${esc(x.title || h)}</h3><p>${esc(x.snippet || '')}</p><span class="kb-go">打开原文 <span aria-hidden="true">↗</span></span></a><span data-exp="${i}"></span></li>`; }).join('');
      $$('[data-exp]', out).forEach(s => { const x = L[+s.dataset.exp], u = safeUrl(x.url), b = exportButton({ key: 'link/' + hash(u), kind: 'link', title: x.title || host(u), url: u, snippet: x.snippet || '' }); if (b) s.replaceWith(b); else s.remove(); });
      fallback(q, '想看更多，可以到搜索引擎继续查：');
    } catch (e) {
      if (my !== seq) return;
      out.innerHTML = '';
      stat.textContent = e.code === 'search_not_configured' ? '这个网站的联网搜索还没有配置搜索服务的 API Key。' : (e.message || '搜索失败，请稍后再试');
      fallback(q, '先用搜索引擎查一下：');
    }
  }
  const submit = q => {
    const h = '#/search/' + encodeURIComponent(q);
    if (location.hash !== h) history.pushState(null, '', h);
    run(q);
  };
  f.addEventListener('submit', e => { e.preventDefault(); const q = inp.value.trim(); if (!q) { f.classList.remove('nope'); void f.offsetWidth; f.classList.add('nope'); inp.focus(); return; } submit(q); });
  el.addEventListener('click', e => {
    const s = e.target.closest('[data-q]'); if (s) { inp.value = s.dataset.q; submit(s.dataset.q); return; }
    const l = e.target.closest('[data-l]'); if (l) { lang = l.dataset.l; $$('[data-l]', el).forEach(x => x.setAttribute('aria-pressed', String(x === l))); if (inp.value.trim()) run(inp.value.trim()); }
  });
  if (q0) run(q0); else setTimeout(() => inp.focus({ preventScroll: true }), 400);
  return { destroy() { seq++; } };
}

/* ════════ 划词：加入导出篮 / 记到笔记 ════════ */
let pillReady = false;
function initPill() {
  if (pillReady) return; pillReady = true;
  const pill = document.createElement('div');
  pill.className = 'kb-pill'; pill.hidden = true; pill.setAttribute('role', 'toolbar'); pill.setAttribute('aria-label', '处理选中的文字');
  pill.innerHTML = '<button type="button" data-p="basket">加入导出篮</button><button type="button" data-p="note">记到笔记</button>';
  document.body.appendChild(pill);
  let txt = '', ctx = null, t = 0;
  const hide = () => { pill.hidden = true; };
  function check() {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return hide();
    const r = sel.getRangeAt(0), node = r.commonAncestorContainer, elx = node.nodeType === 1 ? node : node.parentElement;
    if (!elx || !elx.closest('.sbody .bc') || elx.closest('.kb-snotes,.quiz,.vz,input,textarea,select')) return hide();
    txt = sel.toString().replace(/\s+/g, ' ').trim();
    if (Array.from(txt).length < 6) return hide();
    const sid = (location.hash.match(/^#\/stage\/([\w-]+)/) || [])[1];
    if (!sid || !BY[sid]) return hide();
    const blk = elx.closest('.blk'); ctx = { stage: sid, sec: blk ? blk.id : '' };
    const b = r.getBoundingClientRect(); if (!b.width && !b.height) return hide();
    pill.hidden = false;
    const w = pill.offsetWidth, h = pill.offsetHeight, x = Math.max(8, Math.min(innerWidth - w - 8, b.left + b.width / 2 - w / 2));
    let y = b.top - h - 12; if (y < 76) y = b.bottom + 12;
    pill.style.left = x.toFixed(0) + 'px'; pill.style.top = y.toFixed(0) + 'px';
  }
  document.addEventListener('selectionchange', () => { clearTimeout(t); t = setTimeout(check, 260); });
  addEventListener('scroll', hide, { passive: true });
  addEventListener('hashchange', hide);
  pill.addEventListener('mousedown', e => e.preventDefault());
  pill.addEventListener('click', e => {
    const b = e.target.closest('[data-p]'); if (!b || !txt || !ctx) return;
    const s = BY[ctx.stage], k = (ctx.sec.match(/^sec-(\d+)$/) || [])[1], where = k && s.sections[k - 1] ? `第 ${s.n} 站 · ${short(s.sections[k - 1].heading)}` : `第 ${s.n} 站 · ${s.title}`;
    if (b.dataset.p === 'basket') {
      const ok = basket.add({ key: 'quote/' + hash(txt), stage: s.id, kind: 'quote', title: `摘录：${clip(txt, 22)}`, href: `#/stage/${s.id}${k ? '/' + k : ''}`, text: txt, where });
      toast(ok ? '摘录已加入导出篮' : '这段摘录已经在导出篮里了');
    } else {
      notes.add({ id: uid(), title: `摘录 · ${where}`, text: txt, stage: s.id, source: 'local', created: Date.now(), updated: Date.now() });
      toast('已记到我的笔记');
    }
    const sel = getSelection(); if (sel) sel.removeAllRanges(); hide();
  });
}

window.KBConnect = { boot, init, renderNotes, renderExport, renderSearch, renderStageNotes, exportButton, blocks, basket, notes, toMarkdown, buildExport, stageItems };
})();
