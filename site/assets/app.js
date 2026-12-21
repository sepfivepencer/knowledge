/* 量化 0→1 · 主体前端
   路由：#/ 首页 · #/route 路线 · #/stage/<id>[/<节号|lab|quiz|terms>] · #/notes · #/export · #/search[/<关键词>]
   首页：行情山脉首屏、八站路线（点亮进度）、双均线实验、概念卡、Notion、联网搜索、资源精选
   站点页：完整讲解、公式与算例、交互实验、术语悬停卡、常见误区、代码、测验、点亮本站
   对外：window.KB = { stages, go, toast, burst, burstAt, markDone, isDone, progress, copyText, esc } */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const FINE = matchMedia('(pointer: fine)').matches;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad2 = n => String(n).padStart(2, '0');
const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '#';
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const rng = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
const app = $('#app');
const SITE = '量化交易从 0 到 1';
let STAGES = [], BY = {}, cur = { page: '' }, disposers = [], busy = 0;
const onDispose = f => { disposers.push(f); };

/* ── 学习进度（浏览器本地） ── */
const PKEY = 'kb.progress.v1';
function loadP() {
  try {
    const v = JSON.parse(localStorage.getItem(PKEY) || 'null');
    if (v && typeof v === 'object') return { done: v.done && typeof v.done === 'object' ? v.done : {}, quiz: v.quiz && typeof v.quiz === 'object' ? v.quiz : {} };
  } catch (e) { /* 忽略损坏的数据 */ }
  return { done: {}, quiz: {} };
}
let P = loadP();
const saveP = () => { try { localStorage.setItem(PKEY, JSON.stringify(P)); } catch (e) { /* 隐私模式等 */ } };
const isDone = id => !!P.done[id];
const doneCount = () => STAGES.filter(s => isDone(s.id)).length;
const firstUndone = () => { const i = STAGES.findIndex(s => !isDone(s.id)); return i < 0 ? STAGES.length - 1 : i; };
const listeners = new Set();
addEventListener('storage', e => { if (e.key === PKEY) { P = loadP(); updProg(); listeners.forEach(f => f()); } });

const CIRC = 119.4;
function updProg(pop) {
  const a = $('.prog'); if (!a) return;
  const n = doneCount(), T = STAGES.length || 8;
  $('.r1', a).setAttribute('stroke-dasharray', `${(n / T * CIRC).toFixed(1)} ${CIRC}`);
  $('b', a).textContent = `${n}/${T}`;
  a.classList.toggle('full', n === T && T > 0);
  a.setAttribute('aria-label', `学习进度：已点亮 ${n} 站，共 ${T} 站`);
  if (pop && !RM) { a.classList.remove('pop'); void a.offsetWidth; a.classList.add('pop'); }
}
function markDone(id, on = true, origin) {
  const s = BY[id]; if (!s) return;
  if (!!on === isDone(id)) return;
  if (on) P.done[id] = Date.now(); else delete P.done[id];
  saveP(); updProg(!!on);
  if (on) {
    const n = doneCount(), T = STAGES.length;
    if (origin) burstAt(origin);
    toast(n === T ? '八站全部点亮！你已经从 0 走到了 1' : `第 ${s.n} 站「${s.title}」已点亮 · 进度 ${n}/${T}`);
    if (n === T) setTimeout(() => burst(innerWidth / 2, innerHeight * .4), 450);
  } else toast(`已取消第 ${s.n} 站的点亮`);
  listeners.forEach(f => { try { f(id, on); } catch (e) { console.error(e); } });
}

/* ── 提示、庆祝、复制 ── */
let toastT = 0;
function toast(msg, ms = 2800) {
  const t = $('#toast'); if (!t) return;
  t.textContent = msg; t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
}
function burst(x, y) {
  if (RM) return;
  const b = document.createElement('div'), cols = ['#c9552a', '#8a5a9e', '#3a2d4f', '#a66d14', '#c9552a', '#367c45'];
  b.className = 'burst'; b.style.left = x + 'px'; b.style.top = y + 'px';
  let h = '';
  for (let i = 0; i < 28; i++) {
    const a = Math.random() * Math.PI * 2, d = 60 + Math.random() * 120;
    h += `<i style="--x:${(Math.cos(a) * d).toFixed(0)}px;--y:${(Math.sin(a) * d - 46).toFixed(0)}px;--r:${(Math.random() * 760 - 380).toFixed(0)}deg;--c0:${cols[i % cols.length]};--dl:${(Math.random() * .12).toFixed(2)}s"></i>`;
  }
  b.innerHTML = h; document.body.appendChild(b); setTimeout(() => b.remove(), 1700);
}
const burstAt = el => { const r = el.getBoundingClientRect(); burst(r.left + r.width / 2, r.top + Math.min(r.height / 2, 60)); };
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {
    const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { ok = false; } ta.remove(); return ok;
  }
}

/* ── 页面切换：红色脉冲线横扫 ── */
function sweep() {
  if (RM) return;
  const sw = $('#sweep'), svg = sw && $('svg', sw); if (!svg || !sw.animate) return;
  const w = innerWidth, x = Math.round(w * .42), d = `M0 80H${x}L${x + 18} 80L${x + 34} 22L${x + 58} 140L${x + 78} 56L${x + 92} 80H${w}`;
  svg.setAttribute('viewBox', `0 0 ${w} 160`);
  $$('path', svg).forEach(p => { p.setAttribute('d', d); p.setAttribute('stroke-dasharray', '.34 1.4'); p.animate([{ strokeDashoffset: '.34' }, { strokeDashoffset: '-1.02' }], { duration: 820, easing: 'cubic-bezier(.55,0,.25,1)' }); });
  sw.animate([{ opacity: 0 }, { opacity: 1, offset: .12 }, { opacity: 1, offset: .75 }, { opacity: 0 }], { duration: 820 });
}
function jump(y) {
  const h = document.documentElement, top = Math.max(0, y);
  h.style.scrollBehavior = 'auto';
  try { scrollTo({ top, left: 0, behavior: 'instant' }); } catch (e) { scrollTo(0, top); }
  h.style.scrollBehavior = '';
}
function scrollToEl(el, smooth = true) {
  if (!el) return;
  const y = el.getBoundingClientRect().top + scrollY - 84;
  if (smooth && !RM) scrollTo({ top: Math.max(0, y), behavior: 'smooth' }); else jump(y);
}

/* ── 路由 ── */
function parse() {
  const raw = location.hash.replace(/^#\/?/, ''), parts = raw.split('/'), a = parts[0] || '';
  if (!a) return { page: 'home' };
  if (a === 'route') return { page: 'home', anchor: 'route' };
  if (a === 'stage') return { page: 'stage', id: parts[1] || '', sec: parts[2] || '' };
  if (a === 'notes' || a === 'export') return { page: a };
  if (a === 'search') { const r = parts.slice(1).join('/'); let q = r; try { q = decodeURIComponent(r); } catch (e) { q = r; } return { page: 'search', q }; }
  return { page: '404' };
}
function go(h) { if (location.hash === h) route(); else location.hash = h; }
async function route() {
  const h = location.hash;
  if (/^#notion_(session|error)=/.test(h) && window.KBConnect && KBConnect.boot) { KBConnect.boot(); if (location.hash !== h) return route(); }
  if (h && h !== '#' && !h.startsWith('#/')) {
    if (cur.page) { scrollToEl(document.getElementById(h.slice(1))); return; }
  }
  const r = h.startsWith('#/') || !h || h === '#' ? parse() : { page: 'home' };
  if (cur.page === 'home' && r.page === 'home') { setNav(r); scrollHome(r.anchor, false); return; }
  if (cur.page === 'stage' && r.page === 'stage' && cur.id === r.id) { cur.sec = r.sec; scrollSec(r.sec, false); return; }
  const my = ++busy, first = !cur.page;
  if (!first && !RM) { sweep(); app.classList.remove('enter'); app.classList.add('leave'); await wait(280); if (my !== busy) return; }
  closeTip();
  disposers.forEach(f => { try { f(); } catch (e) { console.error(e); } }); disposers = [];
  if (io) io.disconnect(); if (ioRun) ioRun.disconnect();
  document.body.classList.remove('reading');
  cur = r;
  try { render(r); } catch (e) { console.error(e); render404(); }
  setNav(r);
  app.classList.remove('leave');
  if (!first && !RM) { void app.offsetWidth; app.classList.add('enter'); }
  jump(0);
  observe();
  if (r.page === 'home' && r.anchor) requestAnimationFrame(() => scrollHome(r.anchor, true));
  else if (r.page === 'stage' && r.sec) requestAnimationFrame(() => scrollSec(r.sec, true));
  if (!first) app.focus({ preventScroll: true });
}
function scrollHome(anchor, instant) {
  if (!anchor) { if (instant) jump(0); else scrollTo({ top: 0, behavior: RM ? 'auto' : 'smooth' }); return; }
  scrollToEl(document.getElementById(anchor), !instant);
}
function scrollSec(sec, instant) {
  if (!sec) { if (instant) jump(0); else scrollTo({ top: 0, behavior: RM ? 'auto' : 'smooth' }); return; }
  const el = document.getElementById(/^\d+$/.test(sec) ? 'sec-' + sec : sec);
  if (!el) return;
  scrollToEl(el, !instant);
  el.classList.add('in');
}
function setNav(r) {
  const key = r.page === 'stage' || (r.page === 'home' && r.anchor === 'route') ? 'route' : r.page;
  $$('.nav [data-nav]').forEach(a => { if (a.dataset.nav === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
}
function render(r) {
  if (r.page === 'home') { document.title = `${SITE} · 可视化知识库`; app.innerHTML = homeHTML(); mountHome(app); return; }
  if (r.page === 'stage') {
    const s = BY[r.id]; if (!s) return render404();
    document.title = `第 ${s.n} 站 · ${s.title} · ${SITE}`;
    document.body.classList.add('reading');
    app.innerHTML = stageHTML(s); mountStage(app, s); return;
  }
  if (r.page === 'notes' || r.page === 'export' || r.page === 'search') return renderTool(r);
  render404();
}

/* ── 滚动显现、只在可见时运行的循环动画 ── */
let io = null, ioRun = null;
function observe() {
  if (!io) io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px', threshold: 0 });
  if (!ioRun) ioRun = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('run', e.isIntersecting)));
  $$('.rv:not(.in)').forEach(el => { if (RM) el.classList.add('in'); else io.observe(el); });
  $$('[data-run]').forEach(el => ioRun.observe(el));
}

/* ── 小工具 ── */
const chars = (t, start = 0) => Array.from(String(t)).map((c, i) => c === ' ' ? ' ' : `<span class="ch" style="--i:${i + start}">${esc(c)}</span>`).join('');
const short = h => String(h).split(/[：:]/)[0];
const bh = (id, title, exp) => `<div class="bh"><h2 id="${id}-h">${title}</h2>${exp ? `<div class="exb" data-exp="${exp}"></div>` : ''}</div>`;
const blk = (id, label, sub, inner, num) => `<section class="blk rv" id="${id}" aria-labelledby="${id}-h"><div class="rail" aria-hidden="true"><b${num ? '' : ' class="w"'}>${label}</b><span>${sub}</span></div><div class="bc">${inner}</div></section>`;
function nice(lo, hi, k) { const raw = (hi - lo) / k, mg = Math.pow(10, Math.floor(Math.log10(raw))), e = raw / mg, st = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mg, v = []; for (let x = Math.ceil(lo / st) * st; x <= hi; x += st) v.push(x); return { v, dp: st < 1 ? 1 : 0 }; }
function spread(ls, min, max) { ls.sort((a, b) => a.y - b.y); for (let i = 1; i < ls.length; i++) if (ls[i].y < ls[i - 1].y + 17) ls[i].y = ls[i - 1].y + 17; for (let i = ls.length - 1; i >= 0; i--) { if (ls[i].y > max) ls[i].y = max; if (i < ls.length - 1 && ls[i].y > ls[i + 1].y - 17) ls[i].y = ls[i + 1].y - 17; } for (const l of ls) if (l.y < min) l.y = min; return ls; }
const pct = (x, d = 1) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(d) + '%';
function fmtFormula(f) {
  return String(f).split('；').map(line => {
    const m = line.match(/^(.*?)\s*(=|≈)\s*(.*)$/);
    return m ? `<span class="fx-l">${esc(m[1])}</span><span class="fx-eq">${m[2]}</span>${esc(m[3])}` : esc(line);
  }).join('<br>');
}
function fmtNums(t) {
  const re = /\d+(?:[.,]\d+)*(?:\s?(?:%|‰|万元|亿元|元\/吨|元|万|手|吨|股|倍|个交易日|交易日|天|bp|笔|次|秒|分钟|点))?/g;
  let out = '', p = 0, m;
  while ((m = re.exec(t))) { out += esc(t.slice(p, m.index)) + '<b>' + esc(m[0]) + '</b>'; p = re.lastIndex; }
  return out + esc(t.slice(p));
}
function linkTerms(text, terms, used) {
  const t = String(text), marks = [];
  for (const x of terms) {
    if (used.has(x.i) || !x.term) continue;
    let from = 0;
    for (;;) {
      const k = t.indexOf(x.term, from); if (k < 0) break;
      const e = k + x.term.length;
      if (marks.some(m => k < m.e && e > m.s)) { from = k + 1; continue; }
      marks.push({ s: k, e, i: x.i }); used.add(x.i); break;
    }
  }
  marks.sort((a, b) => a.s - b.s);
  let out = '', p = 0;
  for (const m of marks) { out += esc(t.slice(p, m.s)) + `<button class="term" type="button" data-t="${m.i}" aria-expanded="false">${esc(t.slice(m.s, m.e))}</button>`; p = m.e; }
  return out + esc(t.slice(p));
}
const PYKW = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
function hl(src) {
  const re = /("""[\s\S]*?"""|'''[\s\S]*?'''|[rbfRBF]?"(?:\\.|[^"\\\n])*"|[rbfRBF]?'(?:\\.|[^'\\\n])*')|(#[^\n]*)|(\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)/g;
  let out = '', p = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(p, m.index));
    if (m[1]) out += `<span class="tk-s">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="tk-c">${esc(m[2])}</span>`;
    else if (m[3]) out += `<span class="tk-n">${m[3]}</span>`;
    else if (PYKW.has(m[4])) out += `<span class="tk-k">${m[4]}</span>`;
    else if (src[re.lastIndex] === '(') out += `<span class="tk-f">${m[4]}</span>`;
    else out += m[4];
    p = re.lastIndex;
  }
  return out + esc(src.slice(p));
}
function allResources() {
  const seen = new Map();
  STAGES.forEach(s => (s.resources || []).forEach(r => {
    if (!r || !r.url) return;
    const k = r.url.replace(/\/+$/, '').toLowerCase();
    if (!seen.has(k)) seen.set(k, Object.assign({}, r, { stages: [s] }));
    else if (!seen.get(k).stages.includes(s)) seen.get(k).stages.push(s);
  }));
  return Array.from(seen.values());
}
const resLi = (r, anim, i, withStage) => `<li${anim ? ` class="pop" style="--dl:${(Math.min(i, 14) * .035).toFixed(3)}s"` : ''}><a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer"><span class="rn">${esc(r.name)}</span><span class="rd">${esc(r.note || '')}<small>${esc([r.lang, r.free ? '免费' : '含付费内容', withStage && r.stages ? '第 ' + r.stages.map(s => s.n).join('、') + ' 站' : host(r.url)].filter(Boolean).join(' · '))}</small></span><span class="rt">${esc(r.type || '资源')}</span><span class="ra" aria-hidden="true">↗</span></a></li>`;

/* ════════ 首页 ════════ */
function homeHTML() {
  const n = doneCount(), T = STAGES.length, nx = STAGES.find(s => !isDone(s.id));
  const cta = n === 0 ? { h: `#/stage/${STAGES[0].id}`, t: '从第一站出发' } : nx ? { h: `#/stage/${nx.id}`, t: `继续第 ${nx.n} 站：${nx.title}` } : { h: '#/route', t: '八站全部点亮，回顾路线' };
  const sum = k => STAGES.reduce((a, s) => a + (s[k] || []).length, 0);
  const R = allResources(), types = {};
  R.forEach(r => { types[r.type || '资源'] = (types[r.type || '资源'] || 0) + 1; });
  const tlist = Object.keys(types).sort((a, b) => types[b] - types[a]);
  const sugg = ['夏普比率怎么算', '均值回归策略', '程序化交易 新规', 'Qlib 入门', 'vn.py 实盘'];
  return `
<header class="hero">
 <canvas class="hcv" aria-hidden="true"></canvas>
 <div class="hin">
  <p class="tag">可视化知识库 · 简体中文</p>
  <h1 aria-label="量化交易，从 0 到 1"><span class="ln" aria-hidden="true">${chars('量化交易')}</span><span class="ln l2" aria-hidden="true"><span class="ch">从 <b>0</b> 到 <b class="one">1</b></span></span></h1>
  <p class="lede">八站路线，从认识市场一路走到第一个实盘策略。每一站都有完整讲解、公式算例和能亲手拖动的实验，答对小测验就能在路线上点亮这一站。</p>
  <div class="hcta"><a class="cta" href="${cta.h}" data-mag>${esc(cta.t)} <span class="ar" aria-hidden="true">→</span></a><a class="lnk" href="#/route">先看看八站路线</a></div>
 </div>
 <p class="cap">每一条起伏的线，都是一段随机生成的行情</p>
 <div class="cue" aria-hidden="true" data-run><i></i>向下探索</div>
</header>

<section class="band" id="route" aria-labelledby="route-h">
 <div class="rhead">
  <div class="sh rv"><p class="tag">学习路线</p><h2 id="route-h">八站路线，从 0 走到 1</h2><p>点选任意一站，看看这一站讲什么。读完讲解、答对测验，这一站就会在路线上亮起来。也可以用方向键逐站前进。</p></div>
  <div class="kpis rv" style="--dl:.1s">
   <div class="kpi"><b>${n}<span>/${T}</span></b><span>站已点亮</span></div>
   <div class="kpi"><b>${sum('sections')}</b><span>节讲解</span></div>
   <div class="kpi"><b>${sum('quiz')}</b><span>道测验</span></div>
   <div class="kpi"><b>${sum('terms')}</b><span>个术语</span></div>
  </div>
 </div>
 <div class="rwrap" data-run><svg id="rsvg" role="group" aria-label="八站学习路线"></svg></div>
 <div class="panel" id="panel" aria-live="polite"></div>
</section>

<section class="band" id="lab" aria-labelledby="lt">
 <div class="sh rv"><p class="tag">动手实验 · 双均线策略</p><h2 id="lt">双均线实验</h2><p>短均线上穿长均线就买入，下穿就卖出。拖动参数或换一段行情，看看同一个策略的结果能差多少，这就是回测里最大的陷阱：过拟合。</p></div>
 <div class="ctl">
  <label class="sl"><span>短均线 <output id="fo">10</output> 日</span><input type="range" id="fast" min="3" max="40" value="10"></label>
  <label class="sl"><span>长均线 <output id="so">60</output> 日</span><input type="range" id="slow" min="20" max="160" value="60"></label>
  <button class="btn" id="reseed" type="button">换一段行情</button>
 </div>
 <div class="stats" id="stats"></div>
 <svg id="ch" role="img" aria-label="价格、均线、买卖点与资金曲线"></svg>
 <p class="note">示例数据：随机生成的 500 个交易日行情，信号在下一根 K 线执行，每次买卖计 0.1% 成本。红涨绿跌，红色三角为买入，绿色三角为卖出，浅红色区域为持仓期。仅作演示，不构成投资建议。</p>
</section>

<section class="band" id="concepts" aria-labelledby="cc-h">
 <div class="sh rv"><p class="tag">两个关键数字</p><h2 id="cc-h">两个数字，决定一个策略值不值得跑</h2></div>
 <div class="cards">
  <article class="card rv">
   <h3>夏普比率</h3>
   <p class="f">（年化收益 − 无风险利率）÷ 年化波动率</p>
   <p>每承担一份波动，能换回多少收益。下面两条曲线一年都赚了 20%，一条走得稳，一条上蹿下跳：</p>
   <svg id="shv" class="mini" role="img" aria-label="两条收益相同、波动不同的资金曲线"></svg>
   <p class="cur">实验里当前策略的夏普<b id="k1">0.00</b></p>
  </article>
  <article class="card rv" style="--dl:.1s">
   <h3>最大回撤</h3>
   <p class="f">从最高点到其后最低点的最大跌幅</p>
   <p>它告诉你最难熬的时候会亏多少。亏得越深，回本越难：</p>
   <div class="dd rv">
    <div class="dr"><span>亏 10%</span><div class="tr"><i style="--w:4.8%"></i></div><b>涨 11.1%</b></div>
    <div class="dr"><span>亏 20%</span><div class="tr"><i style="--w:10.7%"></i></div><b>涨 25%</b></div>
    <div class="dr"><span>亏 30%</span><div class="tr"><i style="--w:18.4%"></i></div><b>涨 42.9%</b></div>
    <div class="dr"><span>亏 50%</span><div class="tr"><i style="--w:42.9%"></i></div><b>涨 100%</b></div>
    <div class="dr"><span>亏 70%</span><div class="tr"><i style="--w:100%"></i></div><b>涨 233%</b></div>
   </div>
   <p class="cur">实验里当前策略的最大回撤<b id="k2">0%</b></p>
  </article>
 </div>
</section>

<section class="band" id="notion" aria-labelledby="cn-h">
 <div class="cn">
  <div class="sh rv"><p class="tag">连接 Notion</p><h2 id="cn-h">你的笔记和这里的知识，双向流动</h2><p>用 Notion 账号授权后，可以把自己工作区里的学习笔记导入进来，和讲义放在一起看；也可以把任意一站、任意一节放进导出篮，一键写回你的 Notion。</p>
   <div class="pn"><a class="btn pri" href="#/notes" data-mag>导入我的 Notion <span class="ar" aria-hidden="true">→</span></a><a class="btn" href="#/export">挑选内容导出</a></div></div>
  <div class="cn-v rv" data-run style="--dl:.12s">
   <svg viewBox="0 0 520 400" role="img" aria-label="示意图：Notion 笔记导入知识库，知识库内容导出到 Notion">
    <path class="cn-p a" d="M95 150C140 40 380 40 425 150"/><path class="cn-ah a" d="M414.2 141.1 425 150 426.4 136.1"/>
    <path class="cn-p b" d="M425 250C380 360 140 360 95 250"/><path class="cn-ah b" d="M105.8 259 95 250 93.6 263.9"/>
    <text class="cn-l" x="260" y="58" text-anchor="middle">导入：把 Notion 笔记带进来</text>
    <text class="cn-l" x="260" y="356" text-anchor="middle">导出：把讲义写回 Notion</text>
    <g class="cn-n"><rect x="20" y="150" width="150" height="100" rx="18"/><text class="cn-t" x="95" y="203" text-anchor="middle">Notion</text><text class="cn-s" x="95" y="228" text-anchor="middle">你的工作区</text></g>
    <g class="cn-n r"><rect x="350" y="150" width="150" height="100" rx="18"/><text class="cn-t d" x="425" y="206" text-anchor="middle">0→1</text><text class="cn-s" x="425" y="230" text-anchor="middle">知识库</text></g>
    <g>
     <g class="cn-c"><rect x="196" y="84" width="128" height="34" rx="9"/><text x="260" y="106" text-anchor="middle">我的复盘笔记</text></g>
     <g class="cn-c"><rect x="214" y="180" width="92" height="34" rx="9"/><text x="260" y="202" text-anchor="middle">夏普比率</text></g>
     <g class="cn-c"><rect x="186" y="280" width="148" height="34" rx="9"/><text x="260" y="302" text-anchor="middle">第 5 站 · 回测验证</text></g>
    </g>
   </svg>
  </div>
 </div>
</section>

<section class="band" id="find" aria-labelledby="sf-h">
 <div class="sh rv"><p class="tag">联网搜索</p><h2 id="sf-h">讲义没讲到的，直接上网搜</h2><p>输入关键词，结果来自公开网页，按相关度排成卡片。不做 AI 总结，每一条都能点开看原文。</p></div>
 <form class="sform rv" role="search" data-sform><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/></svg><label class="sr" for="hq">搜索关键词</label><input id="hq" type="search" name="q" placeholder="比如：夏普比率怎么算" autocomplete="off" enterkeyhint="search" maxlength="120"><button class="btn pri" type="submit">搜索</button></form>
 <div class="sugg rv"><span>试试：</span>${sugg.map(q => `<a class="chip" href="#/search/${encodeURIComponent(q)}">${esc(q)}</a>`).join('')}</div>
</section>

<section class="band" id="res" aria-labelledby="res-h">
 <div class="sh rv"><p class="tag">网上资源精选</p><h2 id="res-h">${R.length} 个公开资源，按类型挑</h2><p>八站讲义里推荐的文档、工具、数据和课程都汇总在这里，可以直接打开使用。</p></div>
 <div class="flt" role="group" aria-label="按类型筛选"><button class="chip" type="button" data-f="" aria-pressed="true">全部 <small>${R.length}</small></button>${tlist.map(t => `<button class="chip" type="button" data-f="${esc(t)}" aria-pressed="false">${esc(t)} <small>${types[t]}</small></button>`).join('')}</div>
 <ul class="rlist" id="rlist"></ul>
 <p class="rcount" id="rcount" aria-live="polite"></p>
 <div class="pn rmore" hidden><button class="btn" type="button" data-more></button></div>
</section>`;
}
function mountHome(root) {
  if (window.KBHero) { const h = KBHero.mount($('.hcv', root)); if (h) onDispose(() => h.destroy()); }
  mountRoute(root); mountLab(root); mountSharpe(root); mountRes(root);
  const f = $('[data-sform]', root);
  f.addEventListener('submit', e => {
    e.preventDefault();
    const q = f.q.value.trim();
    if (!q) { f.classList.remove('nope'); void f.offsetWidth; f.classList.add('nope'); f.q.focus(); return; }
    go('#/search/' + encodeURIComponent(q));
  });
}

/* 八站路线：一条脉搏线串起八站，已点亮的站会发光，红线画到走得最远的一站 */
function mountRoute(root) {
  const rs = $('#rsvg', root), pan = $('#panel', root), wrap = $('.rwrap', root), S = STAGES;
  let sel = firstUndone(), pts = [], SI = [], trav = 0, rr = 0, first = true, seen = false;
  const lin = (o, x, y) => { const [x0, y0] = o[o.length - 1], k = Math.max(1, Math.round(Math.hypot(x - x0, y - y0) / 4)); for (let j = 1; j <= k; j++) o.push([x0 + (x - x0) * j / k, y0 + (y - y0) * j / k]); };
  const cosTo = (o, x, y) => { const [x0, y0] = o[o.length - 1], k = Math.max(2, Math.round(Math.hypot(x - x0, y - y0) / 4)); for (let j = 1; j <= k; j++) { const q = j / k; o.push([x0 + (x - x0) * q, y0 + (y - y0) * (1 - Math.cos(Math.PI * q)) / 2]); } };
  const P2 = a => 'M' + a.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L');
  function build() {
    const w = rs.clientWidth; if (!w) return false;
    const v = w < 720, o = []; SI = []; let H2, lab;
    if (!v) {
      const mid = 172, A = 74, pd = w >= 1000 ? 130 : 100; H2 = 336;
      const px = S.map((_, i) => pd + i * (w - 2 * pd) / (S.length - 1)), py = S.map((_, i) => mid + (i % 2 ? A : -A)), b = pd * .5, e = w - pd * .5;
      o.push([0, mid]); lin(o, b - 24, mid); lin(o, b - 12, mid - 38); lin(o, b - 2, mid + 26); lin(o, b + 8, mid);
      S.forEach((_, i) => { cosTo(o, px[i], py[i]); SI.push(o.length - 1); });
      cosTo(o, e - 22, mid); lin(o, e - 10, mid - 38); lin(o, e, mid + 26); lin(o, e + 10, mid); lin(o, w, mid);
      lab = `<text class="bigt" x="0" y="${mid + 70}">0</text><text class="capt" x="0" y="${mid + 94}">零基础出发</text><text class="capt" x="${w}" y="${mid - 82}" text-anchor="end">第一个实盘策略</text><text class="bigt one" x="${w}" y="${mid - 36}" text-anchor="end">1</text>`;
    } else {
      const X = 26, y0 = 100, gp = 86; H2 = y0 + (S.length - 1) * gp + 120; const ye = y0 + (S.length - 1) * gp;
      o.push([X, 0]); lin(o, X, 30); lin(o, X + 16, 40); lin(o, X - 12, 50); lin(o, X, 60);
      S.forEach((_, i) => { lin(o, X, y0 + i * gp); SI.push(o.length - 1); });
      lin(o, X, ye + 34); lin(o, X + 16, ye + 44); lin(o, X - 12, ye + 54); lin(o, X, ye + 64); lin(o, X, H2);
      lab = `<text class="bigt" x="${X + 30}" y="58">0</text><text class="capt" x="${X + 68}" y="54">零基础出发</text><text class="bigt one" x="${X + 30}" y="${H2 - 14}">1</text><text class="capt" x="${X + 68}" y="${H2 - 18}">第一个实盘策略</text>`;
    }
    let md = -1; S.forEach((s, i) => { if (isDone(s.id)) md = i; });
    const prog = md >= 0 ? P2(o.slice(0, SI[md] + 1)) : '';
    const sts = S.map((s, i) => {
      const [x, y] = o[SI[i]], up = !v && i % 2 === 0, lx = v ? x + 30 : x, an = v ? 'start' : 'middle', ny = v ? y + 6 : up ? y - 44 : y + 42, ky = v ? y + 28 : up ? y - 22 : y + 64, dn = isDone(s.id);
      const hit = v ? `<rect class="hit" x="0" y="${y - 32}" width="${w}" height="64"/>` : `<circle class="hit" cx="${x}" cy="${y}" r="28"/>`;
      return `<g class="st${dn ? ' done' : ''}" data-i="${i}" tabindex="0" role="button" aria-label="第 ${s.n} 站：${esc(s.title)}${dn ? '（已点亮）' : ''}">${hit}<circle class="halo" cx="${x}" cy="${y}" r="16"/><circle class="fr" cx="${x}" cy="${y}" r="19"/><circle class="dot" cx="${x}" cy="${y}" r="7"/><text class="nm" x="${lx}" y="${ny}" text-anchor="${an}">${esc(s.title)}</text><text class="kw" x="${lx}" y="${ky}" text-anchor="${an}">${esc(s.keywords.join(' · '))}</text></g>`;
    }).join('');
    pts = o;
    rs.setAttribute('viewBox', `0 0 ${w} ${H2}`); rs.setAttribute('height', H2);
    rs.classList.toggle('all', S.length > 0 && S.every(x => isDone(x.id)));
    rs.innerHTML = `<path class="rl0" d="${P2(o)}"/><path class="rlt"/>${prog ? `<path class="rlg" pathLength="1" d="${prog}"/><path class="rlp" pathLength="1" d="${prog}"/>` : ''}${lab}${sts}<g class="tv"><circle class="tvh" r="11"/><circle class="tvc" r="5"/></g>`;
    return true;
  }
  function place() {
    const n = pts.length; if (!n) return;
    const i = Math.max(0, Math.min(n - 1, trav)), k = Math.floor(i), f = i - k, a = pts[k], b = pts[Math.min(n - 1, k + 1)], x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f;
    $('.rlt', rs).setAttribute('d', P2(pts.slice(0, k + 1)) + 'L' + x.toFixed(1) + ' ' + y.toFixed(1));
    $('.tv', rs).setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  }
  function travel() {
    const to = SI[sel]; cancelAnimationFrame(rr);
    if (RM) { trav = to; place(); return; }
    const step = () => { const df = to - trav; if (Math.abs(df) < 1) { trav = to; place(); return; } trav += df * .08 + Math.sign(df) * .6; place(); rr = requestAnimationFrame(step); };
    rr = requestAnimationFrame(step);
  }
  function mark() { $$('.st', rs).forEach(nd => { const i = +nd.dataset.i; nd.classList.toggle('on', i === sel); nd.setAttribute('aria-pressed', String(i === sel)); $('.dot', nd).setAttribute('r', i === sel ? 10 : 7); }); }
  function panel() {
    const s = S[sel], dn = isDone(s.id);
    pan.innerHTML = `<div class="pin"><div class="pl"><p class="pk">第 ${s.n} 站，共 ${S.length} 站${dn ? '<span class="badge">已点亮</span>' : ''}</p><div class="pg"><i style="width:${(s.n / S.length * 100).toFixed(1)}%"></i></div><h3>${esc(s.title)}</h3><p class="pd">${esc(s.summary)}</p><p class="ph">这一站要掌握</p><ul class="pts">${s.goals.slice(0, 4).map(g => `<li>${esc(g)}</li>`).join('')}</ul></div><div class="pr"><p class="ph">本站讲解 · ${s.sections.length} 节</p><ul class="rl">${s.sections.map((x, i) => `<li><a href="#/stage/${s.id}/${i + 1}"><span>${esc(short(x.heading))}<small>第 ${i + 1} 节</small></span><i aria-hidden="true">→</i></a></li>`).join('')}</ul><div class="pn"><a class="btn pri" href="#/stage/${s.id}" data-mag>进入这一站 <span class="ar" aria-hidden="true">→</span></a><button class="btn" type="button" data-pv${sel === 0 ? ' disabled' : ''}>← 上一站</button><button class="btn" type="button" data-nx${sel === S.length - 1 ? ' disabled' : ''}>下一站 →</button></div></div></div>`;
    pan.classList.remove('in'); void pan.offsetWidth; pan.classList.add('in');
  }
  function pick(i, foc) {
    if (i < 0 || i >= S.length) return;
    sel = i; mark(); travel(); panel();
    if (foc) { const nd = $(`.st[data-i="${i}"]`, rs); if (nd) nd.focus(); }
  }
  rs.addEventListener('click', e => { const nd = e.target.closest('.st'); if (nd) pick(+nd.dataset.i); });
  rs.addEventListener('dblclick', e => { const nd = e.target.closest('.st'); if (nd) go(`#/stage/${S[+nd.dataset.i].id}`); });
  rs.addEventListener('keydown', e => {
    const nd = e.target.closest('.st'); if (!nd) return;
    const i = +nd.dataset.i;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(i); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); pick(Math.min(S.length - 1, i + 1), true); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); pick(Math.max(0, i - 1), true); }
  });
  pan.addEventListener('click', e => { if (e.target.closest('[data-pv]')) pick(sel - 1); else if (e.target.closest('[data-nx]')) pick(sel + 1); });
  const ro = new ResizeObserver(() => {
    if (!build()) return;
    mark();
    if (first) { first = false; trav = 0; place(); if (seen) travel(); } else { trav = SI[sel]; place(); }
  });
  ro.observe(rs);
  const ioR = new IntersectionObserver(es => {
    if (!es.some(e => e.isIntersecting)) return;
    ioR.disconnect(); seen = true; wrap.classList.add('drawn'); if (!first) travel();
  }, { threshold: .2 });
  ioR.observe(wrap);
  panel();
  onDispose(() => { ro.disconnect(); ioR.disconnect(); cancelAnimationFrame(rr); });
}

/* 双均线实验（首页） */
function genPrices(sd) { const r = rng(sd), o = []; let p = 20, dr = 0, left = 0; for (let i = 0; i < 500; i++) { if (left-- <= 0) { left = 50 + Math.floor(r() * 110); const u = r(); dr = u < .42 ? .0016 : u < .78 ? -.0012 : .0002; } p *= Math.exp(dr + .016 * gauss(r)); o.push(p); } return o; }
function maCross(p, f, s) {
  const n = p.length, ma = k => { const o = Array(n).fill(null); let t = 0; for (let i = 0; i < n; i++) { t += p[i]; if (i >= k) t -= p[i - k]; if (i >= k - 1) o[i] = t / k; } return o; };
  const a = ma(f), b = ma(s), pos = Array(n).fill(0), eq = [1], bhs = [1], rt = [], tr = []; let pk = 1, dd = 0;
  for (let t = 1; t < n; t++) {
    pos[t] = a[t - 1] !== null && b[t - 1] !== null && a[t - 1] > b[t - 1] ? 1 : 0;
    const r = p[t] / p[t - 1] - 1, x = pos[t] * r - Math.abs(pos[t] - pos[t - 1]) * .001;
    rt.push(x); eq.push(eq[t - 1] * (1 + x)); bhs.push(p[t] / p[0]);
    if (pos[t] !== pos[t - 1]) tr.push([t - 1, pos[t]]);
    pk = Math.max(pk, eq[t]); dd = Math.max(dd, 1 - eq[t] / pk);
  }
  const m = rt.reduce((u, v) => u + v, 0) / rt.length, sd = Math.sqrt(rt.reduce((u, v) => u + (v - m) ** 2, 0) / rt.length);
  return { a, b, pos, eq, bh: bhs, tr, dd, sh: sd ? m / sd * Math.sqrt(252) : 0, ret: eq[n - 1] - 1, bret: bhs[n - 1] - 1, nb: tr.filter(x => x[1] === 1).length };
}
function mountLab(root) {
  const fi = $('#fast', root), si = $('#slow', root), ch = $('#ch', root);
  let seed = 11, PR = genPrices(seed), res = null;
  function draw() {
    const w = ch.clientWidth; if (!w || !res) return;
    const f = +fi.value, s = +si.value, sm = w < 560, H1 = sm ? 220 : 320, H3 = sm ? 110 : 150, gp = 48, pt = 12, pl = sm ? 40 : 54, pr = sm ? 84 : 120, Ht = pt + H1 + gp + H3 + 34, n = PR.length, X = i => pl + i * (w - pl - pr) / (n - 1);
    let lo = Math.min(...PR), hi = Math.max(...PR); const m1 = (hi - lo) * .06; lo -= m1; hi += m1; const Y = v => pt + (1 - (v - lo) / (hi - lo)) * H1;
    const e0 = pt + H1 + gp, EQ = res.eq.concat(res.bh, [1]); let el = Math.min(...EQ), eh = Math.max(...EQ); const m2 = (eh - el) * .08; el -= m2; eh += m2; const E = v => e0 + (1 - (v - el) / (eh - el)) * H3;
    const ln = (arr, fn) => { let d = '', on = false; arr.forEach((v, i) => { if (v === null) { on = false; return; } d += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + fn(v).toFixed(1); on = true; }); return d; };
    let o = '', st = -1;
    for (let t = 1; t <= n; t++) { const on = t < n && res.pos[t] === 1; if (on && st < 0) st = t; if (!on && st >= 0) { o += `<rect class="hold" x="${X(st - 1).toFixed(1)}" y="${pt}" width="${(X(t - 1) - X(st - 1)).toFixed(1)}" height="${H1}"/>`; st = -1; } }
    const tk = nice(lo, hi, sm ? 3 : 4);
    o += tk.v.map(v => `<line class="gl" x1="${pl}" x2="${w - pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="axt" x="${pl - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${v.toFixed(tk.dp)}</text>`).join('');
    o += [100, 200, 300, 400].map(i => `<line class="gl v" x1="${X(i).toFixed(1)}" x2="${X(i).toFixed(1)}" y1="${pt}" y2="${e0 + H3}"/><text class="axt" x="${X(i).toFixed(1)}" y="${Ht - 8}" text-anchor="middle">${sm ? i : '第 ' + i + ' 天'}</text>`).join('');
    o += `<path class="pp" d="${ln(PR, Y)}"/><path class="pf" d="${ln(res.a, Y)}"/><path class="ps" d="${ln(res.b, Y)}"/>`;
    o += res.tr.map(([i, k]) => { const x = X(i).toFixed(1), y = Y(PR[i]); return k ? `<path class="mb" d="M${x} ${(y + 7).toFixed(1)}l6 10h-12z"/>` : `<path class="ms" d="M${x} ${(y - 7).toFixed(1)}l6 -10h-12z"/>`; }).join('');
    o += spread([{ y: Y(PR[n - 1]), t: '价格', c: 'lp' }, { y: Y(res.a[n - 1]), t: 'MA' + f, c: 'lf' }, { y: Y(res.b[n - 1]), t: 'MA' + s, c: 'ls' }], pt + 10, pt + H1).map(l => `<text class="lab ${l.c}" x="${w - pr + 10}" y="${(l.y + 5).toFixed(1)}">${l.t}</text>`).join('');
    o += `<text class="axt" x="${pl}" y="${e0 - 16}">资金曲线（起始为 1）</text><line class="base" x1="${pl}" x2="${w - pr}" y1="${E(1).toFixed(1)}" y2="${E(1).toFixed(1)}"/><path class="pb" d="${ln(res.bh, E)}"/><path class="peg" d="${ln(res.eq, E)}"/><path class="pe" d="${ln(res.eq, E)}"/>`;
    o += spread([{ y: E(res.eq[n - 1]), t: '策略 ' + pct(res.ret, sm ? 0 : 1), c: 'le' }, { y: E(res.bh[n - 1]), t: (sm ? '持有 ' : '买入持有 ') + pct(res.bret, sm ? 0 : 1), c: 'lb' }], e0 + 10, e0 + H3).map(l => `<text class="lab ${l.c}" x="${w - pr + 10}" y="${(l.y + 5).toFixed(1)}">${l.t}</text>`).join('');
    ch.setAttribute('viewBox', `0 0 ${w} ${Ht}`); ch.setAttribute('height', Ht); ch.innerHTML = o;
  }
  const setPv = el => el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100).toFixed(1) + '%');
  function upd(src) {
    let f = +fi.value, s = +si.value;
    if (f >= s) { if (src === si) { f = Math.max(3, s - 5); fi.value = f; } else { s = Math.min(160, f + 5); si.value = s; } }
    $('#fo', root).textContent = f; $('#so', root).textContent = s; setPv(fi); setPv(si);
    res = maCross(PR, f, s); draw();
    const c = x => x >= 0 ? 'up' : 'dn', dd = '−' + (res.dd * 100).toFixed(1) + '%';
    $('#stats', root).innerHTML = [['策略收益', pct(res.ret), c(res.ret)], ['买入持有', pct(res.bret), c(res.bret)], ['最大回撤', dd, ''], ['夏普比率', res.sh.toFixed(2), ''], ['买入次数', res.nb + ' 次', '']].map(x => `<div class="stat"><b class="${x[2]}">${x[1]}</b><span>${x[0]}</span></div>`).join('');
    $('#lt', root).textContent = `MA${f} / MA${s}：策略 ${pct(res.ret)}，买入持有 ${pct(res.bret)}`;
    const k1 = $('#k1', root), k2 = $('#k2', root); if (k1) k1.textContent = res.sh.toFixed(2); if (k2) k2.textContent = dd;
  }
  fi.addEventListener('input', () => upd(fi)); si.addEventListener('input', () => upd(si));
  $('#reseed', root).addEventListener('click', () => { seed = (seed * 31 + 17) % 100003; PR = genPrices(seed); upd(); });
  const ro = new ResizeObserver(() => draw()); ro.observe(ch); onDispose(() => ro.disconnect());
  upd();
}
function mountSharpe(root) {
  const sv = $('#shv', root); if (!sv) return;
  const mk = (vol, sd) => { const r = rng(sd), n = 250, l = [0]; for (let i = 1; i < n; i++) l.push(l[i - 1] + gauss(r) * vol); const k = Math.log(1.2) - l[n - 1]; return l.map((v, i) => v + k * i / (n - 1)); };
  const SA = mk(.006, 3), SB = mk(.025, 8);
  const shr = a => { const d = a.slice(1).map((v, i) => v - a[i]), m = d.reduce((u, v) => u + v, 0) / d.length, s = Math.sqrt(d.reduce((u, v) => u + (v - m) ** 2, 0) / d.length); return m / s * Math.sqrt(252); };
  function draw() {
    const w = sv.clientWidth; if (!w) return;
    const H4 = 130, pr = w < 420 ? 100 : 124, all = SA.concat(SB), lo = Math.min(...all), hi = Math.max(...all), X = i => i * (w - pr) / (SA.length - 1), Y = v => 8 + (1 - (v - lo) / (hi - lo)) * (H4 - 16), p = a => 'M' + a.map((v, i) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('L');
    const ls = spread([{ y: Y(SA[SA.length - 1]) - 10, t: '平稳 · 夏普 ' + shr(SA).toFixed(1), c: 'ss' }, { y: Y(SB[SB.length - 1]) + 10, t: '颠簸 · 夏普 ' + shr(SB).toFixed(1), c: 'sj' }], 12, H4 - 4);
    sv.setAttribute('viewBox', `0 0 ${w} ${H4}`); sv.setAttribute('height', H4);
    sv.innerHTML = `<path class="sjl" d="${p(SB)}"/><path class="ssl" d="${p(SA)}"/>` + ls.map(l => `<text class="lab ${l.c}" x="${w - pr + 8}" y="${(l.y + 5).toFixed(1)}">${l.t}</text>`).join('');
  }
  const ro = new ResizeObserver(draw); ro.observe(sv); onDispose(() => ro.disconnect());
}
function mountRes(root) {
  const R = allResources(), list = $('#rlist', root), cnt = $('#rcount', root), flt = $('.flt', root), more = $('.rmore', root), LIM = 10;
  let f = '', all = false;
  function paint(anim) {
    const items = f ? R.filter(r => (r.type || '资源') === f) : R, show = f || all ? items : items.slice(0, LIM);
    list.innerHTML = show.map((r, i) => resLi(r, anim, i, true)).join('');
    cnt.textContent = `${f || '全部'}：显示 ${show.length} 个，共 ${items.length} 个资源`;
    more.hidden = show.length >= items.length;
    $('[data-more]', more).textContent = `展开全部 ${items.length} 个资源`;
  }
  flt.addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; f = b.dataset.f; $$('.chip', flt).forEach(c => c.setAttribute('aria-pressed', String(c === b))); paint(true); });
  more.addEventListener('click', () => { all = true; paint(true); });
  paint(false);
}

/* ════════ 站点页 ════════ */
function finishHTML(s) {
  const i = STAGES.indexOf(s), next = STAGES[i + 1], dn = isDone(s.id);
  return `<div class="finish"><p>${dn ? '<b>本站已点亮。</b>可以继续下一站，或者回到路线图看看全程进度。' : '<b>读完了？</b>测验答对 3 道以上会自动点亮本站，也可以在这里手动标记。'}</p><div class="fbtns">${dn ? '<button class="btn ok" type="button" aria-disabled="true">✓ 本站已点亮</button><button class="lnk" type="button" data-undone>取消标记</button>' : '<button class="btn pri" type="button" data-done>标记本站已完成</button>'}${next ? `<a class="btn" href="#/stage/${next.id}">下一站：${esc(next.title)} <span class="ar" aria-hidden="true">→</span></a>` : '<a class="btn" href="#/route">回到路线图 <span class="ar" aria-hidden="true">→</span></a>'}</div></div>`;
}
function quizHTML(s) {
  const N = s.quiz.length, need = Math.ceil(N * .75), best = P.quiz[s.id];
  return `<div class="quiz" data-quiz><div class="qhead"><div><p class="ph">${N} 道题，答对 ${need} 道就能点亮本站</p><p class="qbest">${best != null ? `历史最好成绩：${best} / ${N}` : '还没有作答记录'}</p></div><p class="qs" aria-live="polite"><b>0</b> / ${N}</p></div><ol class="qlist">${s.quiz.map((q, k) => `<li class="q" data-q="${k}"><p class="qt" id="q-${k}"><i>Q${k + 1}</i><span>${esc(q.q)}</span></p><div class="qopts" role="group" aria-labelledby="q-${k}">${q.options.map((o, j) => `<button class="opt" type="button" data-o="${j}"><i aria-hidden="true">${'ABCD'[j]}</i><span>${esc(o)}</span></button>`).join('')}</div><div class="qfb" aria-live="polite"><div></div></div></li>`).join('')}</ol><div class="qres" aria-live="polite"></div></div>`;
}
function practiceHTML(s) {
  const p = s.practice, src = ix => (ix || []).map(i => p.sources[i]).filter(Boolean);
  const srcLine = ix => { const L = src(ix); return L.length ? `<p class="pr-src">出处：${L.map(x => `<a href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener noreferrer">${esc(x.name.split('. ')[0])}</a>`).join('；')}</p>` : ''; };
  const tabs = [['pits', '常见坑', p.pitfalls], ['fail', '实盘为何失效', p.failures], ['iv', '面试怎么问', p.interview]].filter(t => t[2] && t[2].length);
  let h = `<p class="bsub">${esc(p.intro || '')}</p><div class="chips pr-tabs" role="tablist" aria-label="实战经验分类">${tabs.map(([k, t, L], j) => `<button class="chip" type="button" role="tab" id="pr-t-${k}" aria-controls="pr-p-${k}" aria-selected="${j === 0}" aria-pressed="${j === 0}" tabindex="${j === 0 ? 0 : -1}" data-pr="${k}">${t} <small>${L.length}</small></button>`).join('')}</div>`;
  tabs.forEach(([k, , L], j) => {
    let inner = '';
    if (k === 'pits') inner = `<ol class="pr-list">${L.map(x => `<li class="pr-card"><h3>${esc(x.title)}</h3><dl><dt>现象</dt><dd>${esc(x.symptom)}</dd><dt>为什么</dt><dd>${esc(x.why)}</dd><dt>怎么自查</dt><dd>${esc(x.check)}</dd></dl>${srcLine(x.src)}</li>`).join('')}</ol>`;
    if (k === 'fail') inner = `<ol class="pr-list">${L.map(x => `<li class="pr-card"><h3>${esc(x.title)}</h3><p>${esc(x.body)}</p>${srcLine(x.src)}</li>`).join('')}</ol>`;
    if (k === 'iv') inner = `<p class="ph">先自己想一想怎么答，再点开看答题要点。</p>${L.map((x, i) => `<details class="pr-iv"><summary><i>Q${i + 1}</i><b>${x.level ? `<span class="pr-tag">${esc(x.level)}</span>` : ''}${esc(x.q)}</b><small>看要点</small></summary><div class="pr-body"><p>答题要点</p><ul>${x.points.map(t => `<li>${esc(t)}</li>`).join('')}</ul>${x.followup ? `<div class="pr-fu">${esc(x.followup)}</div>` : ''}${srcLine(x.src)}</div></details>`).join('')}`;
    h += `<div class="pr-pane" role="tabpanel" id="pr-p-${k}" aria-labelledby="pr-t-${k}"${j ? ' hidden' : ''}>${inner}</div>`;
  });
  return h + `<p class="pr-note">这些内容根据公开论文和资料用自己的话整理，不是某一家机构的内部经验；具体数字以原文为准。</p>`;
}
function stageHTML(s) {
  const i = STAGES.indexOf(s), prev = STAGES[i - 1], next = STAGES[i + 1], dn = isDone(s.id), T = STAGES.length;
  const terms = (s.terms || []).map((t, k) => ({ term: t.term, i: k })).sort((a, b) => b.term.length - a.term.length), used = new Set();
  const mid = Math.ceil(s.sections.length / 2);
  const info = (window.KBViz && KBViz.info && KBViz.info[s.id]) || { t: '动手实验', d: '拖动参数，看看结果怎么变。' };
  const words = s.sections.reduce((a, x) => a + (x.body || []).join('').length + (x.bullets || []).join('').length + (x.example || '').length, 0);
  const mins = Math.max(5, Math.round(words / 380));
  let h = `<header class="shead"><div class="shead-in">
<p class="tag kick"><a href="#/route">学习路线</a><span aria-hidden="true">/</span><span>第 ${s.n} 站，共 ${T} 站</span>${dn ? '<span class="badge">已点亮</span>' : ''}</p>
<h1 aria-label="${esc(s.title)}"><span class="ln" aria-hidden="true">${chars(s.title)}</span></h1>
<ul class="kws" aria-label="关键词">${s.keywords.map((k, j) => `<li style="--j:${j}">${esc(k)}</li>`).join('')}</ul>
<p class="smeta">${s.sections.length} 节讲解 · 1 个交互实验${s.lab ? ' · 1 个真实数据研究' : ''} · ${s.quiz.length} 道测验 · ${s.terms.length} 个术语 · 约 ${mins} 分钟读完</p>
<ol class="mr" data-run style="--p:${(i / Math.max(1, T - 1)).toFixed(3)}" aria-label="路线位置">${STAGES.map(x => `<li data-n="${x.n}" data-id="${x.id}" class="${isDone(x.id) ? 'done' : ''}${x.id === s.id ? ' cur' : ''}"><a href="#/stage/${x.id}" aria-label="第 ${x.n} 站：${esc(x.title)}${isDone(x.id) ? '（已点亮）' : ''}"${x.id === s.id ? ' aria-current="page"' : ''}></a></li>`).join('')}</ol>
</div><div class="bgn" aria-hidden="true">${pad2(s.n)}</div></header>
<div class="sbody">`;
  h += blk('intro', '导读', 'INTRO', `<h2 class="sr" id="intro-h">导读</h2><p class="lede2">${esc(s.summary)}</p><div class="goals"><p class="ph">读完这一站，你应该能够</p><ol>${s.goals.map((g, k) => `<li><i>${pad2(k + 1)}</i><span>${esc(g)}</span></li>`).join('')}</ol></div><nav class="toc" aria-label="本站目录"><p class="ph">本站目录</p><ol>${s.sections.map((x, k) => `<li><a href="#/stage/${s.id}/${k + 1}"><i>${pad2(k + 1)}</i>${esc(short(x.heading))}</a></li>`).join('')}<li><a href="#/stage/${s.id}/lab"><i>实验</i>${esc(info.t)}</a></li>${s.lab ? `<li><a href="#/stage/${s.id}/research"><i>研究</i>${esc(s.lab.title)} · 真实数据</a></li>` : ''}${s.practice ? `<li><a href="#/stage/${s.id}/practice"><i>实战</i>常见坑 · 实盘为何失效 · 面试</a></li>` : ''}<li><a href="#/stage/${s.id}/quiz"><i>测验</i>小测验</a></li></ol></nav>`);
  s.sections.forEach((x, k) => {
    let inner = bh(`sec-${k + 1}`, esc(x.heading), `sec:${k}`) + `<div class="prose">${(x.body || []).map(t => `<p>${linkTerms(t, terms, used)}</p>`).join('')}${x.bullets && x.bullets.length ? `<ul>${x.bullets.map(t => `<li>${linkTerms(t, terms, used)}</li>`).join('')}</ul>` : ''}</div>`;
    if (x.formula) inner += `<figure class="fx"><figcaption>公式</figcaption><p class="fx-b">${fmtFormula(x.formula)}</p></figure>`;
    if (x.example) inner += `<figure class="calc"><figcaption>算一算</figcaption><p>${fmtNums(x.example)}</p></figure>`;
    h += blk(`sec-${k + 1}`, pad2(k + 1), `第 ${k + 1} 节`, inner, true);
    if (k + 1 === mid) h += blk('lab', '实验', 'LAB', bh('lab', esc(info.t)) + `<p class="bsub">${esc(info.d)}</p><div class="vizw" data-viz="${s.id}"><div class="vwait"><b>实验正在准备…</b><span>滚动到这里时自动载入。</span></div></div>`);
  });
  if (s.lab && window.KBLab) h += blk('research', '研究', 'RESEARCH', bh('research', `研究实验室 · ${esc(s.lab.title)}`) + `<p class="bsub">用真实历史数据跑一个小研究：调参数、看 IC 和回撤，最后把你的判断写成一份研究笔记。代码可以直接修改。</p>` + KBLab.html(s));
  h += blk('terms', '术语', 'TERMS', bh('terms', `本站术语 · ${s.terms.length} 个`, 'terms') + `<p class="bsub">正文里带虚线的词都能悬停或点按查看解释。</p><div class="tgrid">${s.terms.map((t, k) => `<article class="tcard rv" id="term-${k}" tabindex="-1" style="--dl:${((k % 3) * .06).toFixed(2)}s"><h3>${esc(t.term)}</h3><p>${esc(t.def)}</p></article>`).join('')}</div>`);
  if (s.practice) h += blk('practice', '实战', 'PRACTICE', bh('practice', '实战经验', 'practice') + practiceHTML(s));
  else if (s.pitfalls && s.pitfalls.length) h += blk('pits', '误区', 'PITFALLS', bh('pits', '新手常踩的坑', 'pits') + `<ol class="pits">${s.pitfalls.map((t, k) => `<li><i>${pad2(k + 1)}</i><span>${esc(t)}</span></li>`).join('')}</ol>`);
  if (s.code && s.code.src) h += blk('code', '代码', 'CODE', bh('code', '动手写一写', 'code') + `<p class="bsub">可以直接复制到 Jupyter 或本地 Python 里运行；示例数据和费率都是假设值。</p><figure class="code" aria-label="${esc(s.code.title)}"><div class="code-h"><span class="dots" aria-hidden="true"><b></b><b></b><b></b></span><span class="code-t">${esc(s.code.title)}</span><span class="code-l">${esc(s.code.lang || 'python')}</span><button class="chip" type="button" data-copy>复制代码</button></div><pre tabindex="0"><code>${hl(s.code.src)}</code></pre></figure>`);
  if (s.resources && s.resources.length) h += blk('res', '资源', 'LINKS', bh('res', '延伸学习资源', 'res') + `<p class="bsub">想学得更深，可以从这些公开资源继续。</p><ul class="rlist sm">${s.resources.map(r => resLi(r, false, 0, false)).join('')}</ul>`);
  h += blk('mine', '笔记', 'NOTES', bh('mine', '我的笔记与延伸搜索') + `<div data-notes></div><div class="sugg"><span>联网搜一搜：</span>${s.keywords.map(k => `${k} 量化`).concat((s.terms || []).slice(0, 3).map(t => t.term)).map(q => `<a class="chip" href="#/search/${encodeURIComponent(q)}">${esc(q)}</a>`).join('')}</div>`);
  h += blk('quiz', '测验', 'QUIZ', bh('quiz', '小测验', 'quiz') + quizHTML(s));
  if (s.sources && s.sources.length) h += blk('srcs', '来源', 'SOURCES', bh('srcs', '参考来源') + `<p class="bsub">本站讲解参考了以下公开资料，文字均为重新组织撰写；规则类内容可能更新，请以官方最新发布为准。</p><ol class="srcs">${s.sources.map(x => `<li><span><a href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener noreferrer">${esc(x.name)}</a><small>${esc(host(x.url))}</small></span></li>`).join('')}</ol>`);
  h += `<section class="blk fin rv" id="fin" aria-label="完成本站"><div class="rail" aria-hidden="true"></div><div class="bc">${finishHTML(s)}</div></section>`;
  h += `<nav class="pn2" aria-label="上一站与下一站">${prev ? `<a class="pnc" href="#/stage/${prev.id}"><span class="pnk">← 上一站</span><b>${esc(prev.title)}</b><span class="pnn">第 ${prev.n} 站 · ${esc(prev.keywords.join(' · '))}</span></a>` : '<a class="pnc" href="#/route"><span class="pnk">← 起点</span><b>路线总览</b><span class="pnn">八站全程一览</span></a>'}${next ? `<a class="pnc next" href="#/stage/${next.id}"><span class="pnk">下一站 →</span><b>${esc(next.title)}</b><span class="pnn">第 ${next.n} 站 · ${esc(next.keywords.join(' · '))}</span></a>` : '<a class="pnc next" href="#/route"><span class="pnk">终点 →</span><b>回到路线图</b><span class="pnn">看看还有哪一站没点亮</span></a>'}</nav></div>`;
  return h;
}
function mountStage(root, s) {
  // 交互实验：滚动到附近时才载入
  const vz = $('[data-viz]', root), V = window.KBViz;
  if (vz) {
    if (!V || typeof V[s.id] !== 'function') vz.innerHTML = '<div class="vwait"><b>这一站的实验暂时无法加载</b><span>刷新页面再试一次。</span></div>';
    else {
      let inst = null;
      const iv = new IntersectionObserver(es => {
        if (!es.some(e => e.isIntersecting)) return;
        iv.disconnect();
        try { vz.innerHTML = ''; inst = V[s.id](vz); } catch (e) { console.error(e); vz.innerHTML = '<div class="vwait"><b>实验加载失败</b><span>刷新页面再试一次。</span></div>'; }
      }, { rootMargin: '480px 0px' });
      iv.observe(vz);
      onDispose(() => { iv.disconnect(); if (inst && inst.destroy) inst.destroy(); });
    }
  }
  // 导出篮按钮、笔记
  const K = window.KBConnect;
  $$('[data-exp]', root).forEach(el => {
    if (!K || typeof K.exportButton !== 'function') { el.remove(); return; }
    const kind = el.dataset.exp; let item = null;
    if (kind.startsWith('sec:')) { const k = +kind.slice(4), x = s.sections[k]; item = { key: `${s.id}/sec-${k + 1}`, stage: s.id, kind: 'section', ref: k, title: `${s.title} · ${short(x.heading)}`, href: `#/stage/${s.id}/${k + 1}` }; }
    else {
      const names = { terms: '术语表', pits: '常见误区', practice: '实战经验', code: '代码示例', res: '延伸资源', quiz: '小测验' }, kinds = { terms: 'terms', pits: 'pitfalls', practice: 'practice', code: 'code', res: 'resources', quiz: 'quiz' };
      if (kinds[kind]) item = { key: `${s.id}/${kinds[kind]}`, stage: s.id, kind: kinds[kind], title: `${s.title} · ${names[kind]}`, href: `#/stage/${s.id}/${kind}` };
    }
    let btn = null;
    try { btn = item && K.exportButton(item); } catch (e) { console.error(e); }
    if (btn) el.appendChild(btn); else el.remove();
  });
  // 研究实验室
  if (s.lab && window.KBLab) { try { const lb = KBLab.mount(root, s); onDispose(() => lb.destroy()); } catch (e) { console.error(e); } }
  // 实战经验：分类切换
  const pt = $('.pr-tabs', root);
  if (pt) {
    const pick = b => { $$('[data-pr]', pt).forEach(x => { const on = x === b; x.setAttribute('aria-selected', String(on)); x.setAttribute('aria-pressed', String(on)); x.tabIndex = on ? 0 : -1; $('#pr-p-' + x.dataset.pr, root).hidden = !on; }); };
    pt.addEventListener('click', e => { const b = e.target.closest('[data-pr]'); if (b) pick(b); });
    pt.addEventListener('keydown', e => { if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return; const L = $$('[data-pr]', pt), i = L.indexOf(document.activeElement); if (i < 0) return; e.preventDefault(); const b = L[(i + (e.key === 'ArrowRight' ? 1 : L.length - 1)) % L.length]; pick(b); b.focus(); });
  }
  const notes = $('[data-notes]', root);
  if (notes) {
    let d = null;
    if (K && typeof K.renderStageNotes === 'function') { try { d = K.renderStageNotes(notes, s.id); } catch (e) { console.error(e); } }
    else notes.innerHTML = '<div class="soon sm"><b>笔记功能暂时不可用</b><p>刷新页面再试一次。</p></div>';
    if (d && typeof d.destroy === 'function') onDispose(() => d.destroy());
  }
  // 测验
  const qz = $('[data-quiz]', root), N = s.quiz.length, need = Math.ceil(N * .75);
  let got = 0, ans = 0;
  qz.addEventListener('click', e => {
    if (e.target.closest('[data-retry]')) {
      got = 0; ans = 0;
      $$('.q', qz).forEach(li => { delete li.dataset.done; $$('.opt', li).forEach(b => { b.classList.remove('right', 'wrong', 'dim'); b.removeAttribute('aria-disabled'); const sr = $('.sr', b); if (sr) sr.remove(); }); $('.qfb', li).classList.remove('show'); });
      $('.qs b', qz).textContent = '0'; const rs = $('.qres', qz); rs.className = 'qres'; rs.innerHTML = '';
      e.target.closest('[data-retry]').remove(); scrollToEl(qz); const f = $('.opt', qz); if (f) f.focus({ preventScroll: true });
      return;
    }
    const o = e.target.closest('.opt'); if (!o) return;
    const li = o.closest('.q'); if (li.dataset.done) return;
    const k = +li.dataset.q, j = +o.dataset.o, q = s.quiz[k], ok = j === q.answer;
    li.dataset.done = '1'; ans++; if (ok) got++;
    $$('.opt', li).forEach((b, m) => {
      b.setAttribute('aria-disabled', 'true');
      if (m === q.answer) { b.classList.add('right'); b.insertAdjacentHTML('beforeend', '<span class="sr">（正确答案）</span>'); }
      else if (m === j) { b.classList.add('wrong'); b.insertAdjacentHTML('beforeend', '<span class="sr">（你的选择）</span>'); }
      else b.classList.add('dim');
    });
    const fb = $('.qfb', li);
    fb.firstElementChild.innerHTML = `<p class="qv${ok ? ' ok' : ''}">${ok ? '答对了' : `答错了，正确答案是 ${'ABCD'[q.answer]}`}</p><p>${esc(q.explain)}</p>`;
    fb.classList.add('show');
    const sb = $('.qs b', qz); sb.textContent = got;
    if (ok && !RM) sb.animate([{ transform: 'scale(1.3)' }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
    if (ans < N) return;
    const was = isDone(s.id), pass = got >= need;
    P.quiz[s.id] = Math.max(P.quiz[s.id] || 0, got); saveP();
    $('.qbest', qz).textContent = `历史最好成绩：${P.quiz[s.id]} / ${N}`;
    const rs = $('.qres', qz);
    rs.innerHTML = `<p class="qr-t">${got === N ? '满分！' : pass ? '通过！' : '差一点'}答对 ${got} / ${N}</p><p>${pass ? (was ? '这一站早就点亮了，复习一遍也很值。' : '这一站已经在路线上亮起来了，继续下一站吧。') : `答对 ${need} 道就能点亮本站。回看上面的讲解，再试一次吧。`}</p>`;
    rs.classList.add('show');
    qz.insertAdjacentHTML('beforeend', '<button class="btn" type="button" data-retry>重做测验</button>');
    if (pass && !was) markDone(s.id, true, rs);
    else if (got === N) burstAt(rs);
  });
  // 完成本站
  root.addEventListener('click', e => {
    const d = e.target.closest('[data-done]'); if (d) { markDone(s.id, true, d); return; }
    if (e.target.closest('[data-undone]')) markDone(s.id, false);
  });
  const repaint = () => {
    const dn = isDone(s.id), kick = $('.kick', root), b = $('.badge', kick);
    if (dn && !b) kick.insertAdjacentHTML('beforeend', '<span class="badge">已点亮</span>'); else if (!dn && b) b.remove();
    $$('.mr li', root).forEach(li => li.classList.toggle('done', isDone(li.dataset.id)));
    const f = $('.finish', root); if (f) f.outerHTML = finishHTML(s);
  };
  listeners.add(repaint); onDispose(() => listeners.delete(repaint));
}

/* ════════ 功能页：笔记、导出篮、联网搜索 ════════ */
function renderTool(r) {
  const M = {
    notes: { t: '我的笔记', tag: 'Notion 导入 · 本地笔记', h: '我的笔记', p: '把 Notion 里的学习笔记导入进来，和讲义放在一起看；也可以在这里随手记。笔记只保存在你自己的浏览器里。', fn: 'renderNotes' },
    export: { t: '导出篮', tag: '导出到 Notion', h: '导出篮', p: '在各站点击“加入导出篮”，把需要的讲解、术语、代码收集到这里，然后一键写入你的 Notion 页面，或者复制成 Markdown。', fn: 'renderExport' },
    search: { t: '联网搜索', tag: '联网搜索 · 无 AI 总结', h: '联网搜索', p: '输入关键词，结果来自公开网页搜索，按相关度排成卡片。每一条都附原始链接，请自行判断来源是否可靠。', fn: 'renderSearch' }
  }[r.page];
  document.title = `${M.t} · ${SITE}`;
  app.innerHTML = `<section class="band top"><div class="phd"><p class="tag">${M.tag}</p><h1>${chars(M.h)}</h1><p>${M.p}</p></div><div data-tool></div></section>`;
  const el = $('[data-tool]', app), K = window.KBConnect;
  if (K && typeof K[M.fn] === 'function') {
    let d = null;
    try { d = K[M.fn](el, r.q || ''); } catch (e) { console.error(e); el.innerHTML = '<div class="soon"><b>这个功能出了点问题</b><p>刷新页面再试一次。</p></div>'; }
    if (d && typeof d.destroy === 'function') onDispose(() => d.destroy());
  } else el.innerHTML = '<div class="soon"><b>这个功能暂时不可用</b><p>相关脚本没有载入成功，刷新页面再试一次。</p><a class="btn" href="#/">回到首页</a></div>';
}
function render404() {
  document.title = `找不到这一页 · ${SITE}`;
  app.innerHTML = `<section class="band top miss"><div class="phd"><p class="tag">404</p><h1>${chars('这一站不存在')}</h1><p>链接可能写错了，或者这一站已经改名。回到路线图重新出发吧。</p></div><div class="pn"><a class="btn pri" href="#/" data-mag>回到首页 <span class="ar" aria-hidden="true">→</span></a><a class="btn" href="#/route">看看路线图</a></div></section>`;
}

/* ════════ 术语悬停卡片 ════════ */
let tipEl = null, tipFor = null, tipT = 0, tipPin = false;
function openTip(btn, pin) {
  const s = BY[cur.id], t = s && s.terms[+btn.dataset.t]; if (!t) return;
  if (tipFor === btn) { tipPin = tipPin || !!pin; return; }
  closeTip();
  const el = document.createElement('div'), k = btn.dataset.t;
  el.className = 'tip' + (RM ? '' : ' anim'); el.id = 'kb-tip'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', `术语：${t.term}`);
  el.innerHTML = `<p class="tip-t">${esc(t.term)}</p><p class="tip-d">${esc(t.def)}</p><a class="tip-a" href="#term-${k}">在本站术语表中查看 ↓</a>`;
  document.body.appendChild(el);
  btn.setAttribute('aria-expanded', 'true'); btn.setAttribute('aria-controls', 'kb-tip');
  tipEl = el; tipFor = btn; tipPin = !!pin;
  placeTip();
}
function placeTip() {
  if (!tipEl || !tipFor) return;
  const r = tipFor.getClientRects()[0] || tipFor.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight, m = 12;
  if (r.bottom < 0 || r.top > innerHeight) { closeTip(); return; }
  const x = Math.max(m, Math.min(innerWidth - w - m, r.left + r.width / 2 - w / 2));
  let y = r.bottom + 10, side = 'b';
  if (y + h > innerHeight - m && r.top - 10 - h > m) { y = r.top - 10 - h; side = 't'; }
  tipEl.style.left = x.toFixed(1) + 'px'; tipEl.style.top = y.toFixed(1) + 'px';
  tipEl.dataset.side = side; tipEl.style.setProperty('--ax', (r.left + r.width / 2 - x).toFixed(1) + 'px');
}
function closeTip() {
  clearTimeout(tipT);
  if (!tipEl) return;
  tipEl.remove(); if (tipFor) tipFor.setAttribute('aria-expanded', 'false');
  tipEl = tipFor = null; tipPin = false;
}
function onOver(e) {
  if (e.pointerType !== 'mouse' || !e.target.closest) return;
  const t = e.target.closest('.term');
  if (t) { clearTimeout(tipT); if (tipFor !== t) tipT = setTimeout(() => openTip(t, false), 140); return; }
  if (e.target.closest('.tip')) clearTimeout(tipT);
}
function onOut(e) {
  if (e.pointerType !== 'mouse' || !e.target.closest || !e.target.closest('.term,.tip')) return;
  const to = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.term,.tip') : null;
  if (to && (to === tipEl || to === tipFor)) return;
  clearTimeout(tipT);
  if (!tipPin) tipT = setTimeout(closeTip, 260);
}

/* ════════ 全局交互 ════════ */
function initGlobal() {
  const nav = $('.nav'), rb = $('#readbar'); let tk = 0;
  const onScroll = () => {
    if (tk) return;
    tk = requestAnimationFrame(() => {
      tk = 0;
      nav.classList.toggle('solid', scrollY > 24);
      if (document.body.classList.contains('reading')) { const hh = document.documentElement.scrollHeight - innerHeight; rb.style.transform = `scaleX(${hh > 0 ? Math.min(1, scrollY / hh).toFixed(4) : 0})`; }
      if (tipEl) placeTip();
    });
  };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', () => { if (tipEl) placeTip(); onScroll(); });
  onScroll();
  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('.term');
    if (t) { e.preventDefault(); if (tipFor === t && tipPin) closeTip(); else openTip(t, true); return; }
    if (tipEl && !(e.target.closest && e.target.closest('.tip'))) closeTip();
    const cp = e.target.closest && e.target.closest('[data-copy]');
    if (cp) { const pre = cp.closest('.code') && $('pre', cp.closest('.code')); if (pre) copyText(pre.textContent).then(ok => toast(ok ? '代码已复制' : '复制失败，请手动选择代码')); return; }
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const href = a.getAttribute('href');
    if (href.startsWith('#/')) { if (href === location.hash) { e.preventDefault(); route(); } return; }
    e.preventDefault();
    if (a.classList.contains('tip-a')) closeTip();
    const el = document.getElementById(href.slice(1)); if (!el) return;
    scrollToEl(el);
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
    if (el.classList.contains('tcard') && !RM) { el.classList.add('in'); el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && tipEl) { const f = tipFor; closeTip(); if (f) f.focus(); } });
  document.addEventListener('pointerover', onOver);
  document.addEventListener('pointerout', onOut);
}
function initCursor() {
  if (!FINE || RM) return;
  document.body.classList.add('fine');
  const cu = $('#cur'); let qx = innerWidth / 2, qy = innerHeight / 2, px = qx, py = qy, raf = 0, mag = null;
  const tick = () => { qx += (px - qx) * .2; qy += (py - qy) * .2; cu.style.transform = `translate3d(${qx.toFixed(1)}px,${qy.toFixed(1)}px,0)`; raf = Math.abs(px - qx) + Math.abs(py - qy) > .2 ? requestAnimationFrame(tick) : 0; };
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    px = e.clientX; py = e.clientY; cu.classList.add('vis'); if (!raf) raf = requestAnimationFrame(tick);
    const m = e.target.closest && e.target.closest('[data-mag]');
    if (mag && mag !== m) { mag.style.transform = ''; mag = null; }
    if (m) { mag = m; const b = m.getBoundingClientRect(), tx = (e.clientX - b.left - b.width / 2) * .22, ty = (e.clientY - b.top - b.height / 2) * .32; m.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px)`; }
  }, { passive: true });
  document.addEventListener('mouseleave', () => cu.classList.remove('vis'));
  document.documentElement.addEventListener('mouseleave', () => cu.classList.remove('vis'));
  document.addEventListener('pointerover', e => { const t = e.target; cu.classList.toggle('big', !!(t && t.closest && t.closest('a,button,input,select,textarea,label,summary,.st,.term,[role=button]'))); });
}

/* ════════ 启动 ════════ */
async function boot() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  try { if (window.KBConnect && KBConnect.boot) KBConnect.boot(); } catch (e) { console.error(e); }
  initGlobal(); initCursor();
  let data = null;
  try {
    const res = await fetch('content/stages.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    data = await res.json();
  } catch (e) {
    console.error(e);
    app.innerHTML = '<section class="band top miss"><div class="phd"><p class="tag">载入失败</p><h1>知识库没能载入</h1><p>请检查网络后刷新页面。如果你是直接双击打开的本地文件，请改用本地服务器，例如在 site 目录运行 python3 -m http.server。</p></div><div class="pn"><button class="btn pri" type="button" data-reload>重新载入</button></div></section>';
    $('[data-reload]', app).addEventListener('click', () => location.reload());
    return;
  }
  STAGES = (data.stages || []).slice().sort((a, b) => a.n - b.n);
  STAGES.forEach(s => { BY[s.id] = s; });
  window.KB = { stages: STAGES, go, toast, burst, burstAt, markDone, isDone, progress: () => JSON.parse(JSON.stringify(P)), copyText, esc };
  try { if (window.KBConnect && KBConnect.init) KBConnect.init({ stages: STAGES, go, toast }); } catch (e) { console.error(e); }
  updProg();
  addEventListener('hashchange', route);
  route();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
