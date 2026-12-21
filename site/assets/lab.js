/* 量化 0→1 · 研究实验室（.lb- 前缀）
   每站 stages.json 里的 lab 字段描述一个用真实数据跑的小研究：参数、可修改的 Python 代码、数据集。
   点“运行”时才在后台线程加载 Pyodide（浏览器版 Python + pandas），结果用站点自己的样式画图。
   跑完可以把结果和自己的判断写成研究笔记：存进“我的笔记”，可下载 Markdown，也能经导出篮发到 Notion。
   对外：window.KBLab = { html(stage), mount(root, stage) → { destroy } } */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '#';
const PYODIDE = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
const CKEY = 'kb.lab.code.v1', NKEY = 'kb.lab.draft.v1';
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 存储已满或被禁用 */ } };
const toast = m => { if (window.KB && KB.toast) KB.toast(m); };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/* ── 数字格式 ── */
const F = {
  ic: v => v == null ? '—' : (v >= 0 ? '' : '−') + Math.abs(v).toFixed(3),
  r2: v => v == null ? '—' : (v >= 0 ? '' : '−') + Math.abs(v).toFixed(2),
  pct: v => v == null ? '—' : (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1) + '%',
  pctu: v => v == null ? '—' : Math.abs(v * 100).toFixed(0) + '%'
};
/* 结果卡片：值、标签、怎么看 */
const METRICS = [
  ['ic_mean', 'Rank IC 均值', F.ic, v => Math.abs(v) >= .03 ? '绝对值超过 0.03，算有信号' : Math.abs(v) >= .015 ? '有一点信号，但偏弱' : '接近 0，基本没有预测力'],
  ['icir', 'ICIR', F.r2, v => Math.abs(v) >= .5 ? '大于 0.5，信号比较稳定' : Math.abs(v) >= .2 ? '信号时有时无' : '波动远大于均值，很不稳定'],
  ['ic_pos', 'IC 为正的比例', F.pctu, v => v >= .6 ? '多数时候方向是对的' : v <= .4 ? '多数时候方向是反的' : '和抛硬币差不多'],
  ['ann', '多空年化收益', F.pct, () => '已扣交易成本'],
  ['sharpe', '夏普比率', F.r2, v => v >= 1 ? '大于 1，风险调整后不错' : v > 0 ? '赚的钱配不上承担的波动' : '扣完成本是亏的'],
  ['mdd', '最大回撤', F.pct, v => v <= -.3 ? '回撤很深，实盘很难拿住' : '离高点最多跌了这么多'],
  ['turnover', '平均换手', F.pctu, () => '每次调仓换掉的持仓比例']
];

/* ── 后台 Python 线程 ── */
let worker = null, seq = 0;
const waiting = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker('assets/lab-worker.js');
  worker.onmessage = e => { const m = e.data || {}, w = waiting.get(m.id); if (!w) return; if (m.type === 'stage') w.stage(m.stage); else { waiting.delete(m.id); m.type === 'done' ? w.ok(m) : w.fail(new Error(m.message)); } };
  worker.onerror = e => { const err = new Error(e.message || 'Python 线程出错'); waiting.forEach(w => w.fail(err)); waiting.clear(); worker = null; };
  return worker;
}
function killWorker() { if (worker) { worker.terminate(); worker = null; } waiting.forEach(w => w.fail(new Error('已停止'))); waiting.clear(); }
function runPy(code, params, data, onStage) {
  const id = ++seq, cfg = window.KB_CONFIG || {};
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail, stage: onStage });
    getWorker().postMessage({ type: 'run', id, code, params, data, indexURL: cfg.pyodide || PYODIDE });
  });
}

/* ── 图表（SVG） ── */
const sc = (d0, d1, r0, r1) => v => r0 + (v - d0) / ((d1 - d0) || 1) * (r1 - r0);
function ticks(lo, hi, k) { const raw = (hi - lo) / k || 1, mg = Math.pow(10, Math.floor(Math.log10(raw))), e = raw / mg, st = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mg, v = []; for (let x = Math.ceil(lo / st) * st; x <= hi + 1e-12; x += st) v.push(+x.toFixed(10)); return v; }
const fmtT = (v, kind) => kind === 'pct' ? Math.round(v * 100) + '%' : kind === 'nav' ? v.toFixed(2) : v.toFixed(2);
function yearMarks(xs) { const out = []; let last = ''; xs.forEach((d, i) => { const y = String(d).slice(0, 4); if (y !== last) { out.push([i, y]); last = y; } }); return out; }
function frame(W, H, pad, lo, hi, kind, xs) {
  const Y = sc(lo, hi, H - pad.b, pad.t), X = sc(0, Math.max(1, xs.length - 1), pad.l, W - pad.r);
  let g = '';
  ticks(lo, hi, 4).forEach(v => { g += `<line class="vz-gl" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="vz-ax" x="${pad.l - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${fmtT(v, kind)}</text>`; });
  const ym = yearMarks(xs);
  ym.forEach(([i, y], k) => { if (k === 0 && ym[1] && X(ym[1][0]) - X(i) < 46) return; g += `<text class="vz-ax" x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : 'middle'}">${y}</text>`; });
  return { X, Y, g };
}
const pathOf = (xs, ys, X, Y) => ys.map((v, i) => v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean).map((p, i) => (i ? 'L' : 'M') + p).join('');
function rolling(ys, n) { const out = []; for (let i = 0; i < ys.length; i++) { if (i < n - 1) { out.push(null); continue; } let s = 0, c = 0; for (let j = i - n + 1; j <= i; j++) if (ys[j] != null) { s += ys[j]; c++; } out.push(c ? s / c : null); } return out; }

function chartIC(W, ic) {
  const H = 210, pad = { t: 14, r: 12, b: 26, l: 48 }, xs = ic.x, ys = ic.y.map(v => v == null ? 0 : v);
  const m = Math.max(.1, ...ys.map(Math.abs)) * 1.1, { X, Y, g } = frame(W, H, pad, -m, m, 'ic', xs);
  const bw = Math.max(1.2, (W - pad.l - pad.r) / xs.length * .72), n = Math.min(12, Math.max(3, Math.round(xs.length / 5)));
  const bars = ys.map((v, i) => `<rect class="lb-bar ${v >= 0 ? 'up' : 'dn'}" x="${(X(i) - bw / 2).toFixed(1)}" y="${Math.min(Y(v), Y(0)).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(.5, Math.abs(Y(v) - Y(0))).toFixed(1)}"><title>${esc(xs[i])}：IC ${F.ic(v)}</title></rect>`).join('');
  return { svg: `<svg class="vz-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="每次调仓的 Rank IC 柱状图">${g}${bars}<line class="vz-hl" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0)}" y2="${Y(0)}"/><path class="vz-l sup" d="${pathOf(xs, rolling(ys, n), X, Y)}"/></svg>`, n };
}
function chartGroups(W, gr) {
  const H = 220, pad = { t: 26, r: 12, b: 30, l: 48 }, names = gr.x, ys = gr.y.map(v => v || 0);
  const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), sp = (hi - lo) || .1, L = lo - sp * .08, U = hi + sp * .15;
  const Y = sc(L, U, H - pad.b, pad.t), bwid = (W - pad.l - pad.r) / names.length;
  let g = ''; ticks(L, U, 4).forEach(v => { g += `<line class="vz-gl" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="vz-ax" x="${pad.l - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${fmtT(v, 'pct')}</text>`; });
  const mx = Math.max(...ys), mn = Math.min(...ys);
  const bars = ys.map((v, i) => { const x = pad.l + bwid * i + bwid * .18, w = bwid * .64, t = names.length > 1 ? i / (names.length - 1) : 1; return `<rect class="lb-gbar" style="--t:${t.toFixed(2)}" x="${x.toFixed(1)}" y="${Math.min(Y(v), Y(0)).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(.5, Math.abs(Y(v) - Y(0))).toFixed(1)}" rx="4"/><text class="vz-lab${v === mx ? ' lb-hi' : v === mn ? ' lb-lo' : ''}" x="${(x + w / 2).toFixed(1)}" y="${(Math.min(Y(v), Y(0)) - 7).toFixed(1)}" text-anchor="middle">${F.pct(v)}</text><text class="vz-ax" x="${(x + w / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(names[i])}</text>`; }).join('');
  return `<svg class="vz-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="各组年化平均收益柱状图">${g}<line class="vz-hl" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(0)}" y2="${Y(0)}"/>${bars}</svg>`;
}
function chartNav(W, nav, dd) {
  const H1 = 200, H2 = 110, pad = { t: 14, r: 12, b: 26, l: 48 }, xs = nav.x;
  const ys = nav.y.map(v => v == null ? null : v), vals = ys.filter(v => v != null);
  const lo = Math.min(1, ...vals), hi = Math.max(1, ...vals), sp = hi - lo || .1;
  const a = frame(W, H1, pad, lo - sp * .08, hi + sp * .08, 'nav', xs);
  const d = dd.y.map(v => v || 0), dm = Math.min(-.05, ...d) * 1.1, b = frame(W, H2, pad, dm, 0, 'pct', xs);
  const area = `M${b.X(0).toFixed(1)},${b.Y(0).toFixed(1)}` + d.map((v, i) => `L${b.X(i).toFixed(1)},${b.Y(v).toFixed(1)}`).join('') + `L${b.X(d.length - 1).toFixed(1)},${b.Y(0).toFixed(1)}Z`;
  const k = d.indexOf(Math.min(...d));
  return `<svg class="vz-svg" viewBox="0 0 ${W} ${H1}" role="img" aria-label="多空组合净值曲线">${a.g}<line class="vz-hl" x1="${pad.l}" x2="${W - pad.r}" y1="${a.Y(1).toFixed(1)}" y2="${a.Y(1).toFixed(1)}"/><path class="vz-l accg" d="${pathOf(xs, ys, a.X, a.Y)}"/><path class="vz-l acc" d="${pathOf(xs, ys, a.X, a.Y)}"/></svg>
<svg class="vz-svg" viewBox="0 0 ${W} ${H2}" role="img" aria-label="回撤曲线">${b.g}<path class="lb-dd" d="${area}"/>${k > 0 ? `<circle class="vz-dot dn" cx="${b.X(k).toFixed(1)}" cy="${b.Y(d[k]).toFixed(1)}" r="4"/><text class="vz-evt lb-ddt" x="${(b.X(k) + (k > d.length * .6 ? -10 : 10)).toFixed(1)}" y="${(b.Y(d[k]) + 4).toFixed(1)}" text-anchor="${k > d.length * .6 ? 'end' : 'start'}">最深 ${F.pct(d[k])} · ${esc(xs[k])}</text>` : ''}</svg>`;
}

/* ── 研究笔记 ── */
const R = (text, o) => Object.assign({ text: String(text == null ? '' : text) }, o || {});
const Hd = (l, t) => ({ type: 'heading_' + l, rich: [R(t)] });
const Pg = t => ({ type: 'paragraph', rich: [R(t)] });
const Li = t => ({ type: 'bulleted_list_item', rich: Array.isArray(t) ? t : [R(t)] });
const Tb = rows => ({ type: 'table', rows: rows.map(r => r.map(c => [R(c)])) });
const paraOrEmpty = t => String(t || '').split(/\n{2,}|\n/).map(x => x.trim()).filter(Boolean).map(Pg);
function icByYear(ic) {
  const by = {}; ic.x.forEach((d, i) => { const y = String(d).slice(0, 4), v = ic.y[i]; if (v == null) return; (by[y] = by[y] || []).push(v); });
  return Object.keys(by).sort().map(y => { const a = by[y], m = a.reduce((s, v) => s + v, 0) / a.length; return [y, F.ic(m), F.pctu(a.filter(v => v > 0).length / a.length), String(a.length)]; });
}
function noteBlocks(s, lab, run, form) {
  const r = run.result, out = [];
  out.push({ type: 'callout', icon: '🔬', rich: [R(`研究笔记 · ${today()} · 第 ${s.n} 站「${s.title}」研究实验室`)] });
  out.push(Hd(2, '研究问题'), ...paraOrEmpty(form.question || lab.question));
  out.push(Hd(2, '我的假设'), ...(paraOrEmpty(form.hypo).length ? paraOrEmpty(form.hypo) : [Pg('（未填写）')]));
  out.push(Hd(2, '实验设置'));
  out.push(Tb([['参数', '取值']].concat(lab.params.map(p => [p.label, `${run.params[p.id]}${p.unit ? ' ' + p.unit : ''}`]))));
  out.push(Li([R('数据：', { bold: true }), R(lab.dataset.name)]));
  if (run.edited) out.push(Li([R('代码：', { bold: true }), R('在默认代码基础上做了修改，完整代码附在文末')]));
  out.push(Hd(2, '结果'));
  out.push(Tb([['指标', '数值', '怎么看']].concat(METRICS.filter(m => r[m[0]] != null).map(m => [m[1], m[2](r[m[0]]), m[3](r[m[0]])]))));
  if (r.groups && r.groups.x) out.push(Pg('各组年化平均收益（第 1 组因子值最低）：'), Tb([r.groups.x, r.groups.y.map(F.pct)]));
  if (r.ic && r.ic.x) out.push(Pg('分年度的 IC：'), Tb([['年份', 'IC 均值', 'IC 为正的比例', '调仓次数']].concat(icByYear(r.ic))));
  out.push(Hd(2, '我观察到'), ...(paraOrEmpty(form.obs).length ? paraOrEmpty(form.obs) : [Pg('（未填写）')]));
  out.push(Hd(2, '结论与下一步'), ...(paraOrEmpty(form.concl).length ? paraOrEmpty(form.concl) : [Pg('（未填写）')]));
  if (lab.caveats && lab.caveats.length) out.push(Hd(3, '这份数据的局限'), ...lab.caveats.map(Li));
  if (run.edited) out.push(Hd(3, '本次运行的代码'), { type: 'code', language: 'python', rich: [R(run.code)] });
  out.push({ type: 'paragraph', rich: [R('数据来源：'), R(lab.dataset.source.name, { href: safeUrl(lab.dataset.source.url) })] });
  return out;
}
const blocksText = bs => bs.map(b => (b.rich || []).map(x => x.text).join('') || (b.rows || []).map(r => r.map(c => c.map(x => x.text).join('')).join(' | ')).join('\n')).filter(Boolean).join('\n');

/* ── HTML ── */
function html(s) {
  const lab = s.lab; if (!lab) return '';
  const code = load(CKEY, {})[lab.id] || lab.code;
  return `<div class="vz lb" data-lab="${esc(lab.id)}">
<div class="lb-top"><p class="lb-q">${esc(lab.question)}</p><p class="lb-ds"><span class="badge">真实数据</span><span>${esc(lab.dataset.name)}</span><a class="lnk" href="${esc(safeUrl(lab.dataset.source.url))}" target="_blank" rel="noopener noreferrer">来源与授权 ↗</a></p></div>
${lab.steps && lab.steps.length ? `<details class="lb-steps" open><summary>研究任务 · 按顺序做一遍</summary><ol>${lab.steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol></details>` : ''}
<div class="vz-ctl lb-ctl">${lab.params.map(p => `<label class="sl vz-sl"><span>${esc(p.label)} <output data-o="${esc(p.id)}">${p.value}</output>${p.unit ? ' ' + esc(p.unit) : ''}</span><input type="range" data-s="${esc(p.id)}" min="${p.min}" max="${p.max}" step="${p.step || 1}" value="${p.value}" aria-describedby="lb-h-${esc(p.id)}"></label>`).join('')}</div>
<p class="lb-hints">${lab.params.filter(p => p.hint).map(p => `<span id="lb-h-${esc(p.id)}"><b>${esc(p.label)}</b>：${esc(p.hint)}</span>`).join('')}</p>
<div class="lb-run"><button class="btn pri" type="button" data-run>运行实验 <span class="ar" aria-hidden="true">→</span></button><button class="lnk" type="button" data-stop hidden>停止</button><p class="lb-st" role="status" aria-live="polite">第一次运行会在浏览器里加载 Python 和 pandas（约 10–15 MB），之后就快了。</p></div>
<details class="lb-code"><summary>查看和修改 Python 代码</summary><p class="lb-fine">代码里可以直接用 <code>prices</code>（周收盘价表）和 <code>P</code>（上面滑块的参数）。把结果放进 <code>result</code> 字典，下面的图表会自动更新。改动只保存在你的浏览器里。</p><textarea class="lb-ed" spellcheck="false" autocapitalize="off" autocomplete="off" rows="18" aria-label="实验代码">${esc(code)}</textarea><div class="lb-cact"><button class="chip" type="button" data-reset>恢复默认代码</button></div></details>
<div class="lb-out" data-out hidden></div>
</div>`;
}

/* ── 挂载 ── */
function mount(root, s) {
  const lab = s.lab, el = root && $('.lb', root); if (!lab || !el) return { destroy() {} };
  const ed = $('.lb-ed', el), out = $('[data-out]', el), st = $('.lb-st', el), runB = $('[data-run]', el), stopB = $('[data-stop]', el);
  let last = null, busy = false, ro = null, alive = true;
  const params = () => Object.fromEntries(lab.params.map(p => [p.id, +$(`[data-s="${p.id}"]`, el).value]));
  const setP = inp => inp.style.setProperty('--p', ((inp.value - inp.min) / (inp.max - inp.min) * 100).toFixed(1) + '%');
  $$('input[type=range]', el).forEach(inp => { setP(inp); inp.addEventListener('input', () => { setP(inp); $(`[data-o="${inp.dataset.s}"]`, el).textContent = inp.value; if (last) st.textContent = '参数改了，点“运行实验”看新结果。'; }); });
  let saveT = 0;
  ed.addEventListener('input', () => { clearTimeout(saveT); saveT = setTimeout(() => { const all = load(CKEY, {}); if (ed.value.trim() === lab.code.trim()) delete all[lab.id]; else all[lab.id] = ed.value; store(CKEY, all); }, 400); });
  ed.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); const a = ed.selectionStart, b = ed.selectionEnd; ed.setRangeText('    ', a, b, 'end'); ed.dispatchEvent(new Event('input')); }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
  });
  $('[data-reset]', el).addEventListener('click', () => { ed.value = lab.code; ed.dispatchEvent(new Event('input')); toast('已恢复默认代码'); });
  const STAGE = { engine: '正在载入 Python 引擎…', packages: '正在载入 pandas 和 numpy…', data: '正在读取真实行情数据…', run: '正在计算…' };
  async function run() {
    if (busy) return;
    busy = true; runB.setAttribute('aria-disabled', 'true'); stopB.hidden = false; el.classList.add('busy');
    const p = params(), code = ed.value, t0 = performance.now();
    st.textContent = STAGE.engine;
    try {
      const res = await runPy(code, p, [{ name: lab.dataset.var || 'prices', url: new URL(lab.dataset.url, location.href).href, path: '/data/' + lab.dataset.url.split('/').pop() }], k => { if (alive) st.textContent = STAGE[k] || '正在运行…'; });
      if (!alive) return;
      last = { params: p, code, edited: code.trim() !== lab.code.trim(), result: res.result || {}, stdout: res.stdout || '' };
      st.textContent = `完成：计算用了 ${(res.ms / 1000).toFixed(1)} 秒${performance.now() - t0 > 4000 ? '（第一次含加载时间，之后会快很多）' : ''}。`;
      paint();
    } catch (err) {
      if (!alive) return;
      const msg = String(err.message || err), tail = msg.split('\n').filter(l => l.trim() && !/File "<exec>"/.test(l)).slice(-6).join('\n');
      st.textContent = /已停止/.test(msg) ? '已停止。再点一次“运行实验”会重新加载 Python。' : /pyodide\.js|NetworkError|Failed to fetch|importScripts/i.test(msg) ? 'Python 引擎下载失败，请检查网络后再试。' : '代码运行出错，错误信息在下面。';
      if (!/已停止/.test(msg)) { out.hidden = false; out.innerHTML = `<pre class="lb-err" tabindex="0">${esc(tail)}</pre>`; }
    } finally {
      busy = false; runB.removeAttribute('aria-disabled'); stopB.hidden = true; el.classList.remove('busy');
    }
  }
  runB.addEventListener('click', run);
  stopB.addEventListener('click', () => killWorker());

  function charts() {
    const r = last.result, W = Math.max(300, Math.round($('.lb-charts', out).clientWidth || 640));
    let h = '';
    if (r.ic && r.ic.x) { const c = chartIC(W, r.ic); h += `<figure class="lb-fig"><figcaption><b>每次调仓的 Rank IC</b><span>柱子是当期因子排名和下一期收益排名的相关系数，紫线是最近 ${c.n} 期的平均。</span></figcaption><ul class="vz-leg" aria-hidden="true"><li><i class="acc"></i>IC 为正</li><li><i class="lb-lg-dn"></i>IC 为负</li><li><i class="sup"></i>滚动平均</li></ul>${c.svg}</figure>`; }
    if (r.groups && r.groups.x) h += `<figure class="lb-fig"><figcaption><b>按因子分组的年化平均收益</b><span>从左到右因子值越来越高。理想的因子应该像台阶一样单调。</span></figcaption>${chartGroups(W, r.groups)}</figure>`;
    if (r.nav && r.nav.x) h += `<figure class="lb-fig"><figcaption><b>多空组合净值与回撤</b><span>买入因子最高组、卖空最低组，按调仓间隔再平衡并扣除成本。</span></figcaption>${chartNav(W, r.nav, r.dd || { x: r.nav.x, y: r.nav.y.map(() => 0) })}</figure>`;
    $('.lb-charts', out).innerHTML = h || '<p class="lb-fine">result 里没有 ic、groups、nav 这几项，所以没有图可画。</p>';
  }
  function paint() {
    const r = last.result, ms = METRICS.filter(m => r[m[0]] != null);
    const draft = load(NKEY, {})[lab.id] || {};
    out.hidden = false;
    out.innerHTML = `${ms.length ? `<div class="stats vz-stats lb-stats">${ms.map(m => `<div class="stat"><b class="${typeof r[m[0]] === 'number' && m[0] !== 'turnover' && m[0] !== 'ic_pos' ? (r[m[0]] >= 0 ? 'up' : 'dn') : ''}">${m[2](r[m[0]])}</b><span>${m[1]}</span><small>${esc(m[3](r[m[0]]))}</small></div>`).join('')}</div>` : ''}
<div class="lb-charts"></div>
${last.stdout ? `<details class="lb-con"><summary>Python 输出</summary><pre tabindex="0">${esc(last.stdout)}</pre></details>` : ''}
<form class="lb-note" novalidate><h3>把这次实验写成研究笔记</h3><p class="lb-fine">参数、结果表和分年度 IC 会自动填进去。你只需要写下自己的判断，这才是笔记里最值钱的部分。</p>
<label><span>研究问题</span><input class="kb-input" name="question" maxlength="300" value="${esc(draft.question || lab.question)}"></label>
<label><span>我的假设：跑之前你预期会看到什么，为什么</span><textarea class="kb-input" name="hypo" rows="3" maxlength="4000" placeholder="${esc(lab.note.hypo)}">${esc(draft.hypo || '')}</textarea></label>
<label><span>我观察到：数字和图表告诉了你什么</span><textarea class="kb-input" name="obs" rows="3" maxlength="4000" placeholder="${esc(lab.note.obs)}">${esc(draft.obs || '')}</textarea></label>
<label><span>结论与下一步：能不能用，还要验证什么</span><textarea class="kb-input" name="concl" rows="3" maxlength="4000" placeholder="${esc(lab.note.concl)}">${esc(draft.concl || '')}</textarea></label>
<div class="lb-nact"><button class="btn pri" type="submit" data-save>保存到我的笔记</button><button class="btn" type="button" data-basket>保存并加入导出篮</button><button class="lnk" type="button" data-md>下载 Markdown</button><a class="lnk" href="#/notes">查看我的笔记 →</a></div></form>`;
    charts();
    if (ro) ro.disconnect();
    let w0 = 0; ro = new ResizeObserver(es => { const w = Math.round(es[0].contentRect.width); if (w && Math.abs(w - w0) > 8) { w0 = w; charts(); } });
    ro.observe($('.lb-charts', out));
    const form = $('form', out), val = () => Object.fromEntries(['question', 'hypo', 'obs', 'concl'].map(k => [k, form.elements[k].value.trim()]));
    form.addEventListener('input', () => { const all = load(NKEY, {}); all[lab.id] = val(); store(NKEY, all); });
    const make = () => { const bs = noteBlocks(s, lab, last, val()), p = last.params; return { bs, title: `研究笔记 · ${lab.short || lab.title} · ${lab.params.map(x => `${x.label}${p[x.id]}`).slice(0, 3).join(' ')}` }; };
    const save = () => {
      const K = window.KBConnect; if (!K || !K.notes) { toast('笔记功能暂时不可用，可以先下载 Markdown'); return null; }
      const { bs, title } = make(), id = 'lab-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const ok = K.notes.add({ id, title, text: blocksText(bs), blocks: bs, stage: s.id, source: 'local', kind: 'research', icon: '🔬', created: Date.now(), updated: Date.now() });
      if (!ok) { toast('浏览器存储空间不够，笔记没有保存成功'); return null; }
      const all = load(NKEY, {}); delete all[lab.id]; store(NKEY, all);
      return { id, title };
    };
    form.addEventListener('submit', e => { e.preventDefault(); if (save()) toast('研究笔记已保存到“我的笔记”'); });
    $('[data-basket]', form).addEventListener('click', () => { const n = save(); if (!n) return; window.KBConnect.basket.add({ key: 'note/' + n.id, kind: 'note', note: n.id, title: `笔记 · ${n.title}`, href: '#/notes' }); toast('已保存，并加入导出篮，可以从导出篮发到 Notion'); });
    $('[data-md]', form).addEventListener('click', () => {
      const K = window.KBConnect; if (!K || !K.toMarkdown) return;
      const { bs, title } = make(), md = `# ${title}\n\n` + K.toMarkdown(bs), a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' })); a.download = `${title.replace(/[\\/:*?"<>|\s·]+/g, '-').replace(/-+/g, '-')}.md`;
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    });
  }
  return { destroy() { alive = false; clearTimeout(saveT); if (ro) ro.disconnect(); } };
}

window.KBLab = { html, mount };
})();
