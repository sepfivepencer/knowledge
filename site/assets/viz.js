/* 八站交互小实验：KBViz.<站点id>(容器) → { destroy }；KBViz.info[站点id] = { t: 标题, d: 说明 }
   market 订单簿撮合 · python 滚动窗口 · data 复权 · strategy 三种策略 · backtest 回测陷阱 · risk 凯利 · live 订单状态机 · ml 复杂度与滚动训练 */
(() => {
'use strict';
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const rng = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
const $ = (s, r) => r.querySelector(s);
const $$ = (s, r) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pct = (x, d = 1) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(d) + '%';
const sgn = (x, d = 2) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(d);
const updn = x => x >= 0 ? 'up' : 'dn';
let UID = 0;

/* ── 画图小工具 ── */
function nice(lo, hi, k) { const raw = (hi - lo) / k || 1, mg = Math.pow(10, Math.floor(Math.log10(raw))), e = raw / mg, st = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mg, v = []; for (let x = Math.ceil(lo / st) * st; x <= hi + st * 1e-9; x += st) v.push(Math.abs(x) < st * 1e-9 ? 0 : x); return { v, dp: st < .01 ? 3 : st < .1 ? 2 : st < 1 ? 1 : 0 }; }
const sc = (d0, d1, r0, r1) => { const k = (r1 - r0) / ((d1 - d0) || 1); return v => r0 + (v - d0) * k; };
function pth(arr, X, Y) { let d = '', on = false; for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v == null || !isFinite(v)) { on = false; continue; } d += (on ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); on = true; } return d; }
function ext(arrs, m = .06) { let lo = Infinity, hi = -Infinity; for (const a of arrs) for (const v of a) if (v != null && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } if (!isFinite(lo)) { lo = 0; hi = 1; } const p = (hi - lo) * m || Math.abs(hi) * .05 || 1; return [lo - p, hi + p]; }
function gridY(Y, lo, hi, x0, x1, k, fmt) { const t = nice(lo, hi, k); return t.v.map(v => `<line class="vz-gl" x1="${x0}" x2="${x1}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="vz-ax" x="${x0 - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${fmt ? fmt(v) : v.toFixed(t.dp)}</text>`).join(''); }
function sized(svg, w, h) { svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('height', h); }
const mark = (x, y, buy) => buy ? `<path class="vz-mb" d="M${x.toFixed(1)} ${(y + 6).toFixed(1)}l5 9h-10z"/>` : `<path class="vz-ms" d="M${x.toFixed(1)} ${(y - 6).toFixed(1)}l5 -9h-10z"/>`;
function sma(a, k) { const n = a.length, o = Array(n).fill(null); let t = 0; for (let i = 0; i < n; i++) { t += a[i]; if (i >= k) t -= a[i - k]; if (i >= k - 1) o[i] = t / k; } return o; }
function rstd(a, k) { const n = a.length, o = Array(n).fill(null); for (let i = k - 1; i < n; i++) { let m = 0; for (let j = i - k + 1; j <= i; j++) m += a[j]; m /= k; let s = 0; for (let j = i - k + 1; j <= i; j++) s += (a[j] - m) ** 2; o[i] = Math.sqrt(s / Math.max(1, k - 1)); } return o; }
function regimeWalk(seed, n, p0 = 20, vol = .016) { const r = rng(seed), o = [p0]; let dr = 0, left = 0; for (let i = 1; i < n; i++) { if (left-- <= 0) { left = 50 + Math.floor(r() * 110); const u = r(); dr = u < .42 ? .0016 : u < .78 ? -.0012 : .0002; } o.push(o[i - 1] * Math.exp(dr + vol * gauss(r))); } return o; }
/* 按持仓序列回测：pos[t] 是第 t 天持有的仓位（必须只用 t-1 及以前的信息决定） */
function runPos(p, pos, cost = .001, from = 1, to = p.length) {
  const eq = [1], bh = [1], rt = [], trades = []; let pk = 1, dd = 0, ent = -1;
  for (let t = 1; t < p.length; t++) {
    const r = p[t] / p[t - 1] - 1, pv = pos[t - 1] || 0, ch = Math.abs((pos[t] || 0) - pv), x = (pos[t] || 0) * r - ch * cost;
    rt.push(x); eq.push(eq[t - 1] * (1 + x)); bh.push(p[t] / p[0]);
    if ((pos[t] || 0) > pv) ent = t - 1;
    if ((pos[t] || 0) < pv && ent >= 0) { trades.push(eq[t] / eq[ent] - 1); ent = -1; }
    pk = Math.max(pk, eq[t]); dd = Math.max(dd, 1 - eq[t] / pk);
  }
  if (ent >= 0) trades.push(eq[p.length - 1] / eq[ent] - 1);
  const seg = rt.slice(from - 1, to - 1), m = seg.reduce((u, v) => u + v, 0) / (seg.length || 1), sd = Math.sqrt(seg.reduce((u, v) => u + (v - m) ** 2, 0) / (seg.length || 1));
  return { eq, bh, rt, dd, trades, n: trades.length, win: trades.length ? trades.filter(x => x > 0).length / trades.length : 0, ret: eq[eq.length - 1] - 1, bret: bh[bh.length - 1] - 1, sh: sd ? m / sd * Math.sqrt(252) : 0 };
}
function sharpe(rt) { const m = rt.reduce((u, v) => u + v, 0) / (rt.length || 1), sd = Math.sqrt(rt.reduce((u, v) => u + (v - m) ** 2, 0) / (rt.length || 1)); return sd ? m / sd * Math.sqrt(252) : 0; }

/* ── 控件小工具 ── */
function shell(el, html) { el.innerHTML = `<div class="vz">${html}</div>`; return el.firstElementChild; }
const slider = (id, label, min, max, step, val, unit = '') => `<label class="sl vz-sl"><span>${label} <output data-o="${id}">${val}</output>${unit ? ' ' + unit : ''}</span><input type="range" data-s="${id}" min="${min}" max="${max}" step="${step}" value="${val}"></label>`;
const tabs = (label, g, items, on) => `<div class="chips vz-tabs" role="group" aria-label="${label}">${items.map(([v, t]) => `<button class="chip" type="button" data-g="${g}" data-v="${v}" aria-pressed="${v === on}">${t}</button>`).join('')}</div>`;
const stats = list => list.map(([k, v, c]) => `<div class="stat"><b class="${c || ''}">${v}</b><span>${k}</span></div>`).join('');
const leg = items => `<ul class="vz-leg" aria-hidden="true">${items.map(([c, t]) => `<li><i class="${c}"></i>${t}</li>`).join('')}</ul>`;
const setP = inp => inp.style.setProperty('--p', ((inp.value - inp.min) / (inp.max - inp.min) * 100).toFixed(1) + '%');
const num = (root, id) => +$(`[data-s="${id}"]`, root).value;
const setOut = (root, id, t) => { const o = $(`[data-o="${id}"]`, root); if (o) o.textContent = t; };
function wire(root, fn) { $$('input[type=range]', root).forEach(inp => { setP(inp); if (inp.dataset.w) return; inp.dataset.w = '1'; inp.addEventListener('input', () => { setP(inp); fn(inp.dataset.s); }); }); }
function onTabs(root, fn) { root.addEventListener('click', e => { const b = e.target.closest('[data-g]'); if (!b || !root.contains(b)) return; $$(`[data-g="${b.dataset.g}"]`, root).forEach(x => x.setAttribute('aria-pressed', String(x === b))); fn(b.dataset.g, b.dataset.v); }); }
function watch(els, fn) { const w0 = new Map(); const ro = new ResizeObserver(es => { let ch = false; es.forEach(e => { const w = Math.round(e.contentRect.width); if (w && w0.get(e.target) !== w) { w0.set(e.target, w); ch = true; } }); if (ch) fn(); }); els.forEach(e => ro.observe(e)); return ro; }

const info = {
  market: { t: '订单簿撮合：一笔大单会吃掉几档？', d: '拖动委托数量，看看买单（或卖单）怎样沿着盘口逐档成交，成交均价比中间价差多少。数量越大，滑点越大。' },
  python: { t: '滚动窗口：均线和布林带是怎么算出来的', d: '调整窗口长度和带宽，图、pandas 代码和 DataFrame 会一起变化。留意开头那几行为什么是 NaN。' },
  data: { t: '复权：同一只股票的三种价格', d: '这只示例股票第 60 天实施 10 送 10，第 90 天每股派 0.3 元。切换不复权、前复权、后复权，看看那次“暴跌”是怎么出现又消失的。' },
  strategy: { t: '三种策略思想，放在一起比一比', d: '分别试试趋势突破、均值回归和动量轮动，拖动参数观察买卖点与收益怎样变化。三段行情都是随机生成的，各自带着适合对应策略的“性格”。' },
  backtest: { t: '回测陷阱：未来函数、交易成本与过拟合', d: '先打开“偷看未来”开关、拖动成本滑块，看收益曲线怎样被美化或吃掉；再做一次参数搜索，比较训练段和测试段的夏普。' },
  risk: { t: '凯利公式：每次下注多少才合适', d: '设定胜率、赔率和每次下注的资金比例，模拟 200 个人各下注 100 次。下注比例超过凯利值越多，长期结果越糟。' },
  live: { t: '一张订单的一生：状态机与风控', d: '设置方向、数量和限价，发送订单，看它怎样经过风控检查、报单、成交或撤单。试试超量下单、偏离过大的价格，或者连发 20 笔触发流控。' },
  ml: { t: '模型复杂度与滚动训练', d: '拖动多项式阶数，看训练误差一路下降、测试误差却先降后升；再看滚动训练怎样只用过去的数据去检验未来。' }
};

/* ════════ 第 1 站：订单簿撮合 ════════ */
function market(el) {
  const root = shell(el, `<div class="vz-ctl">${tabs('交易方向', 'side', [['buy', '买入'], ['sell', '卖出']], 'buy')}${slider('q', '委托数量', 1, 120, 1, 30, '手')}<button class="btn vz-btn" type="button" data-act="re">换一个盘口</button></div>
<div class="vz-ob"></div><p class="vz-fills" aria-live="polite"></p><div class="stats vz-stats"></div>
<p class="vz-note">1 手 = 100 股。买单先吃价格最低的卖一，再吃卖二、卖三……（价格优先、时间优先）。这里假设超出五档的部分无法成交。盘口为随机生成；真实市场里，大单还会吓跑对手盘，冲击往往更大。</p>`);
  const ob = $('.vz-ob', root), fills = $('.vz-fills', root), st = $('.vz-stats', root);
  let seed = 5, side = 'buy', book = null;
  function gen() {
    const r = rng(seed * 7919 + 1), b1 = 9.8 + Math.floor(r() * 40) / 100, asks = [], bids = [];
    let pa = b1 + .01, pb = b1;
    for (let i = 0; i < 5; i++) { asks.push({ p: pa, v: 6 + Math.floor(r() * r() * 150) }); pa += r() < .25 ? .02 : .01; }
    for (let i = 0; i < 5; i++) { bids.push({ p: pb, v: 6 + Math.floor(r() * r() * 150) }); pb -= r() < .25 ? .02 : .01; }
    book = { asks, bids, mx: Math.max(...asks.map(l => l.v), ...bids.map(l => l.v)) };
    const row = (l, i, k) => `<div class="vz-row ${k}" data-k="${k}" data-i="${i}"><span class="vz-lv">${k === 'a' ? '卖' : '买'}${'一二三四五'[i]}</span><span class="vz-px">${l.p.toFixed(2)}</span><span class="vz-bar"><i style="width:${(l.v / book.mx * 100).toFixed(1)}%"></i><em></em></span><span class="vz-q"></span></div>`;
    ob.innerHTML = asks.map((l, i) => row(l, i, 'a')).reverse().join('') + `<div class="vz-mid"><span>中间价 <b>${((asks[0].p + bids[0].p) / 2).toFixed(3)}</b></span><span>买卖价差 <b>${(asks[0].p - bids[0].p).toFixed(2)}</b> 元</span></div>` + bids.map((l, i) => row(l, i, 'b')).join('');
  }
  function upd() {
    const q = num(root, 'q'), k = side === 'buy' ? 'a' : 'b', lv = side === 'buy' ? book.asks : book.bids;
    setOut(root, 'q', q);
    let rem = q, cost = 0, got = 0;
    const used = lv.map(l => { const t = Math.min(rem, l.v); rem -= t; cost += t * l.p; got += t; return t; });
    $$('.vz-row', ob).forEach(rw => {
      const i = +rw.dataset.i, u = rw.dataset.k === k ? used[i] : 0, l = (rw.dataset.k === 'a' ? book.asks : book.bids)[i];
      rw.classList.toggle('hit', u > 0);
      $('em', rw).style.width = (u / book.mx * 100).toFixed(1) + '%';
      $('.vz-q', rw).innerHTML = u ? `<b>${u}</b> / ${l.v} 手` : `${l.v} 手`;
    });
    const mid = (book.asks[0].p + book.bids[0].p) / 2, avg = got ? cost / got : 0, slip = got ? (side === 'buy' ? avg - mid : mid - avg) : 0;
    fills.innerHTML = `成交明细：${used.map((u, i) => u ? `${lv[i].p.toFixed(2)} 元 × ${u} 手` : '').filter(Boolean).join('，')}${rem ? `；还有 <b>${rem} 手</b>超出五档挂单，无法成交` : ''}`;
    st.innerHTML = stats([['成交数量', `${got} 手`], ['成交均价', avg.toFixed(3)], ['每股滑点（对中间价）', slip.toFixed(3) + ' 元'], ['滑点成本合计', Math.round(slip * got * 100).toLocaleString('zh-CN') + ' 元'], ['吃掉的档位', `${used.filter(x => x > 0).length} 档`]]);
  }
  wire(root, upd);
  onTabs(root, (g, v) => { if (g === 'side') { side = v; upd(); } });
  root.addEventListener('click', e => { if (e.target.closest('[data-act="re"]')) { seed++; gen(); upd(); } });
  gen(); upd();
  return { destroy() {} };
}

/* ════════ 第 2 站：滚动窗口 ════════ */
function python(el) {
  const root = shell(el, `<div class="vz-ctl">${slider('w', '窗口', 5, 60, 1, 20, '日')}${slider('k', '带宽', 1, 3, .1, 2, '倍标准差')}<button class="btn vz-btn" type="button" data-act="re">换一段数据</button></div>
${leg([['ink', '收盘价 close'], ['sup', '滚动均值 ma'], ['band', '上下轨 ma ± k × std'], ['up', '突破上轨'], ['dn', '跌破下轨']])}
<svg class="vz-svg" role="img" aria-label="收盘价、滚动均值与上下轨"></svg>
<div class="vz-split"><pre class="vz-code" aria-label="对应的 pandas 代码"></pre><div class="vz-tblw"><table class="vz-tbl"><caption></caption><thead><tr><th>行号</th><th>close</th><th>ma</th><th>std</th><th>z</th></tr></thead><tbody></tbody></table></div></div>
<div class="stats vz-stats"></div>
<p class="vz-note">rolling(N) 要攒够 N 个数据才能算出第一个值，所以前 N−1 行是 NaN（缺失值）。pandas 的 std() 默认是样本标准差（除以 N−1）。如果数据近似正态，±2 倍标准差大约覆盖 95%；真实行情常有“肥尾”，突破会更频繁。示例数据随机生成。</p>`);
  const svg = $('svg', root), code = $('.vz-code', root), tb = $('tbody', root), cap = $('caption', root), st = $('.vz-stats', root), N = 160;
  let seed = 2, p = [];
  const gen = () => { const r = rng(seed * 104729 + 3); p = [20]; for (let i = 1; i < N; i++) p.push(p[i - 1] * Math.exp(.0004 + .018 * gauss(r))); };
  function draw() {
    const w = svg.clientWidth, win = num(root, 'w'), k = num(root, 'k');
    setOut(root, 'w', win); setOut(root, 'k', k.toFixed(1));
    const ma = sma(p, win), sd = rstd(p, win), up = ma.map((m, i) => m == null ? null : m + k * sd[i]), lo = ma.map((m, i) => m == null ? null : m - k * sd[i]);
    let nu = 0, nd = 0, inn = 0, vv = 0, dots = '';
    if (w) {
      const sm = w < 560, H = sm ? 230 : 300, pl = sm ? 40 : 50, pr = 12, pt = 10, pb = 26, [y0, y1] = ext([p, up, lo]), X = sc(0, N - 1, pl, w - pr), Y = sc(y0, y1, H - pb, pt);
      const idx = []; for (let i = 0; i < N; i++) if (up[i] != null) idx.push(i);
      const band = idx.length ? 'M' + idx.map(i => X(i).toFixed(1) + ' ' + Y(up[i]).toFixed(1)).join('L') + 'L' + idx.slice().reverse().map(i => X(i).toFixed(1) + ' ' + Y(lo[i]).toFixed(1)).join('L') + 'Z' : '';
      for (let i = 0; i < N; i++) { if (up[i] == null) continue; if (p[i] > up[i]) dots += `<circle class="vz-dot up" cx="${X(i).toFixed(1)}" cy="${Y(p[i]).toFixed(1)}" r="3.5"/>`; else if (p[i] < lo[i]) dots += `<circle class="vz-dot dn" cx="${X(i).toFixed(1)}" cy="${Y(p[i]).toFixed(1)}" r="3.5"/>`; }
      let o = gridY(Y, y0, y1, pl, w - pr, 4) + `<rect class="vz-nan" x="${X(0).toFixed(1)}" y="${pt}" width="${Math.max(0, X(win - 1) - X(0)).toFixed(1)}" height="${H - pb - pt}"/><text class="vz-cap" x="${(X(0) + 6).toFixed(1)}" y="${pt + 16}">前 ${win - 1} 行为 NaN</text>`;
      o += `<path class="vz-band" d="${band}"/><path class="vz-l faint" d="${pth(up, X, Y)}"/><path class="vz-l faint" d="${pth(lo, X, Y)}"/><path class="vz-l sup" d="${pth(ma, X, Y)}"/><path class="vz-l ink" d="${pth(p, X, Y)}"/>${dots}`;
      o += [0, 40, 80, 120, 159].map(i => `<text class="vz-ax" x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${i}</text>`).join('');
      sized(svg, w, H); svg.innerHTML = o;
    }
    for (let i = 0; i < N; i++) { if (up[i] == null) continue; vv++; if (p[i] > up[i]) nu++; else if (p[i] < lo[i]) nd++; else inn++; }
    const nn = v => `<span class="tk-n vz-hot">${v}</span>`, s = v => `<span class="tk-s">"${v}"</span>`, f = v => `<span class="tk-f">${v}</span>`;
    code.innerHTML = [
      `df[${s('ma')}]    = df[${s('close')}].${f('rolling')}(${nn(win)}).${f('mean')}()`,
      `df[${s('std')}]   = df[${s('close')}].${f('rolling')}(${nn(win)}).${f('std')}()`,
      `df[${s('upper')}] = df[${s('ma')}] + ${nn(k.toFixed(1))} * df[${s('std')}]`,
      `df[${s('lower')}] = df[${s('ma')}] - ${nn(k.toFixed(1))} * df[${s('std')}]`,
      `df[${s('z')}]     = (df[${s('close')}] - df[${s('ma')}]) / df[${s('std')}]`].join('\n');
    if (!RM) $$('.vz-hot', code).forEach(x => x.animate([{ background: 'rgba(255,184,107,.35)' }, { background: 'transparent' }], { duration: 700 }));
    const a = Math.max(0, win - 3), na = '<span class="vz-na">NaN</span>', f2 = v => v == null ? na : v.toFixed(2);
    cap.textContent = `df.iloc[${a}:${a + 5}]：第 ${win - 1} 行起才有值`;
    tb.innerHTML = [0, 1, 2, 3, 4].map(j => a + j).map(i => `<tr${i === win - 1 ? ' class="vz-first"' : ''}><td>${i}</td><td>${p[i].toFixed(2)}</td><td>${f2(ma[i])}</td><td>${f2(sd[i])}</td><td>${sd[i] ? ((p[i] - ma[i]) / sd[i]).toFixed(2) : na}</td></tr>`).join('');
    const z = (p[N - 1] - ma[N - 1]) / sd[N - 1];
    st.innerHTML = stats([['落在带内', (inn / vv * 100).toFixed(1) + '%'], ['突破上轨', nu + ' 次'], ['跌破下轨', nd + ' 次'], ['最新一行的 z 值', z.toFixed(2)]]);
  }
  wire(root, draw);
  root.addEventListener('click', e => { if (e.target.closest('[data-act="re"]')) { seed++; gen(); draw(); } });
  gen(); draw();
  const ro = watch([svg], draw);
  return { destroy() { ro.disconnect(); } };
}

/* ════════ 第 3 站：复权 ════════ */
function data(el) {
  const root = shell(el, `<div class="vz-ctl">${tabs('价格口径', 'mode', [['raw', '不复权'], ['fwd', '前复权'], ['back', '后复权']], 'raw')}<button class="btn vz-btn" type="button" data-act="re">换一段行情</button></div>
${leg([['acc', '当前口径'], ['faint', '另外两种口径'], ['ev', '除权除息日']])}
<svg class="vz-svg" role="img" aria-label="三种复权口径下的价格曲线"></svg>
<p class="vz-say" aria-live="polite"></p><div class="stats vz-stats"></div>
<p class="vz-note">复权因子：10 送 10 后股数翻倍，因子 × 2；每股派息 D 元时，因子 × 前收盘价 ÷（前收盘价 − D）。后复权价 = 原始价 × 累计因子；前复权价 = 后复权价 ÷ 最新累计因子。示例数据随机生成。</p>`);
  const svg = $('svg', root), say = $('.vz-say', root), st = $('.vz-stats', root), N = 120, SP = 60, DV = 90, D = .3;
  const TXT = {
    raw: '不复权就是当时真实的报价。第 60 天的“腰斩”其实是 10 送 10：股数翻倍、股价减半，股东财富并没有变。直接拿它算收益或均线，会得出完全错误的结论。',
    fwd: '前复权以最新价为基准往回调整历史价格：最新价和行情软件一致，所以看盘常用；但每次新的分红送股都会改写全部历史价格。',
    back: '后复权以第一天为基准往后调整：历史价格固定不变，最适合计算长期收益；缺点是最新价和真实报价对不上。'
  };
  let seed = 4, S = null, mode = 'raw', shown = null, raf = 0;
  function gen() {
    const r = rng(seed * 7 + 11), raw = [14 + r() * 6];
    for (let t = 1; t < N; t++) { let b = raw[t - 1]; if (t === SP) b /= 2; if (t === DV) b -= D; raw.push(b * Math.exp(.0015 + .019 * gauss(r))); }
    const f = []; let F = 1;
    for (let t = 0; t < N; t++) { if (t === SP) F *= 2; if (t === DV) F *= raw[DV - 1] / (raw[DV - 1] - D); f.push(F); }
    S = { raw, back: raw.map((v, t) => v * f[t]), fwd: raw.map((v, t) => v * f[t] / f[N - 1]) };
    shown = S[mode].slice();
  }
  function draw() {
    const w = svg.clientWidth; if (!w || !S) return;
    const sm = w < 560, H = sm ? 240 : 300, pl = sm ? 40 : 50, pr = 14, pt = 34, pb = 26, [y0, y1] = ext([S.raw, S.back, S.fwd]), X = sc(0, N - 1, pl, w - pr), Y = sc(y0, y1, H - pb, pt);
    let o = gridY(Y, y0, y1, pl, w - pr, 4);
    o += [[SP, '10 送 10'], [DV, '派息 0.3 元']].map(([t, s]) => `<line class="vz-ev" x1="${X(t).toFixed(1)}" x2="${X(t).toFixed(1)}" y1="${pt - 6}" y2="${H - pb}"/><text class="vz-evt" x="${X(t).toFixed(1)}" y="${pt - 12}" text-anchor="middle">第 ${t} 天 · ${s}</text>`).join('');
    ['raw', 'fwd', 'back'].filter(m => m !== mode).forEach(m => { o += `<path class="vz-l faint" d="${pth(S[m], X, Y)}"/>`; });
    o += `<path class="vz-l accg" d="${pth(shown, X, Y)}"/><path class="vz-l acc" d="${pth(shown, X, Y)}"/>`;
    const r60 = shown[SP] / shown[SP - 1] - 1, x60 = X(SP), y60 = Y(shown[SP]);
    o += `<circle class="vz-dot ${r60 < -.2 ? 'dn' : 'up'}" cx="${x60.toFixed(1)}" cy="${y60.toFixed(1)}" r="5"/><text class="vz-lab" x="${(x60 + 10).toFixed(1)}" y="${(y60 + 18).toFixed(1)}">当日 ${pct(r60)}</text>`;
    o += [0, 30, 60, 90].map(i => `<text class="vz-ax" x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${sm ? i : '第 ' + i + ' 天'}</text>`).join('');
    sized(svg, w, H); svg.innerHTML = o;
  }
  function info2() {
    const a = S[mode];
    say.textContent = TXT[mode];
    st.innerHTML = stats([['第 60 天的日收益', pct(a[SP] / a[SP - 1] - 1), updn(a[SP] / a[SP - 1] - 1)], ['区间涨跌幅', pct(a[N - 1] / a[0] - 1), updn(a[N - 1] / a[0] - 1)], ['第 1 天价格', a[0].toFixed(2)], ['最新价格', a[N - 1].toFixed(2)]]);
  }
  function setMode(m) {
    const from = shown.slice(), to = S[m]; mode = m; info2(); cancelAnimationFrame(raf);
    if (RM) { shown = to.slice(); draw(); return; }
    const t0 = performance.now(), step = now => { const k = Math.min(1, (now - t0) / 520), e = 1 - Math.pow(1 - k, 3); shown = from.map((v, i) => v + (to[i] - v) * e); draw(); if (k < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  }
  onTabs(root, (g, v) => { if (g === 'mode') setMode(v); });
  root.addEventListener('click', e => { if (e.target.closest('[data-act="re"]')) { seed++; gen(); info2(); draw(); } });
  gen(); info2(); draw();
  const ro = watch([svg], draw);
  return { destroy() { ro.disconnect(); cancelAnimationFrame(raf); } };
}

/* ════════ 多面板折线图（策略、回测共用） ════════ */
function stack(svg, n, panels, xt) {
  const w = svg.clientWidth; if (!w) return;
  const sm = w < 560, pl = sm ? 44 : 54, pr = sm ? 10 : 16, gap = 22, X = sc(0, n - 1, pl, w - pr);
  let y = 8, o = '';
  panels.forEach(pn => {
    const h = sm ? (pn.hs || pn.h) : pn.h, [lo, hi] = pn.range || ext(pn.series.map(s => s.d).concat(pn.hl ? [pn.hl.map(l => l.v)] : []), .07), Y = sc(lo, hi, y + h, y);
    o += gridY(Y, lo, hi, pl, w - pr, pn.ticks || 3, pn.fmt);
    (pn.spans || []).forEach(sp => { o += `<rect class="vz-hold ${sp.c || ''}" x="${X(sp.s).toFixed(1)}" y="${y}" width="${Math.max(1, X(sp.e) - X(sp.s)).toFixed(1)}" height="${h}"/>`; });
    (pn.hl || []).forEach(l => { o += `<line class="vz-hl ${l.c || ''}" x1="${pl}" x2="${w - pr}" y1="${Y(l.v).toFixed(1)}" y2="${Y(l.v).toFixed(1)}"/>`; });
    pn.series.forEach(s => { o += `<path class="vz-l ${s.c}" d="${pth(s.d, X, Y)}"/>`; });
    (pn.marks || []).forEach(([i, b]) => { const v = pn.series[0].d[i]; if (v != null) o += mark(X(i), Y(v), b); });
    if (pn.cap) o += `<text class="vz-cap" x="${pl + 8}" y="${y + 15}">${pn.cap}</text>`;
    y += h + gap;
  });
  const yb = y - gap;
  const st = [10, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 1000].reduce((a, c) => Math.abs(c - (n - 1) / 4) < Math.abs(a - (n - 1) / 4) ? c : a);
  o += [0, 1, 2, 3, 4].map(k => k * st).filter(i => i <= n - 1).map(i => `<text class="vz-ax" x="${X(i).toFixed(1)}" y="${yb + 17}" text-anchor="middle">${xt ? xt(i, sm) : (sm ? i : '第 ' + i + ' 天')}</text>`).join('');
  sized(svg, w, yb + 24); svg.innerHTML = o;
}
const spansOf = pos => { const out = []; let s = -1; for (let t = 0; t <= pos.length; t++) { const on = t < pos.length && pos[t] > 0; if (on && s < 0) s = t; if (!on && s >= 0) { out.push({ s: Math.max(0, s - 1), e: t - 1 }); s = -1; } } return out; };

/* ════════ 第 4 站：三种策略 ════════ */
function strategy(el) {
  const root = shell(el, `<div class="vz-ctl">${tabs('选择策略', 'tab', [['trend', '趋势突破'], ['mr', '均值回归'], ['mom', '动量轮动']], 'trend')}</div>
<div class="vz-ctl vz-params"></div><div class="vz-legw"></div>
<svg class="vz-svg" role="img" aria-label="策略信号与资金曲线"></svg>
<p class="vz-say" aria-live="polite"></p><div class="stats vz-stats"></div>
<p class="vz-note">所有信号都在收盘后计算、下一交易日执行，每次买卖计 0.1% 成本。把同一个策略放到“性格”不合的行情里，它往往就会失效。示例数据随机生成，不构成投资建议。</p>`);
  const svg = $('svg', root), prm = $('.vz-params', root), lg = $('.vz-legw', root), say = $('.vz-say', root), st = $('.vz-stats', root), n = 500;
  const TR = regimeWalk(21, n, 20, .015);
  const MR = (() => { const r = rng(22), o = []; let x = 0; for (let i = 0; i < n; i++) { x = x * .94 + .022 * gauss(r); o.push(20 * Math.exp(x + .00008 * i)); } return o; })();
  const MO = [31, 32, 33, 34].map((s, k) => { const r = rng(s), o = [1]; let dr = 0, left = 0; for (let i = 1; i < n; i++) { if (left-- <= 0) { left = 60 + Math.floor(r() * 120); dr = (r() - .45) * .004; } o.push(o[i - 1] * Math.exp(dr + (.012 + k * .002) * gauss(r))); } return o; });
  const NAMES = ['资产 A', '资产 B', '资产 C', '资产 D'], CC = ['c0', 'c1', 'c2', 'c3'];
  let tab = 'trend';
  const P = {
    trend: slider('n', '突破周期', 10, 60, 1, 20, '日'),
    mr: slider('n', '均值周期', 10, 60, 1, 20, '日') + slider('k', '入场阈值', .5, 2.5, .1, 1.5, '倍标准差'),
    mom: slider('n', '回看周期', 5, 120, 5, 60, '日') + slider('r', '调仓间隔', 5, 60, 5, 20, '日')
  };
  function setTab(t) {
    tab = t; prm.innerHTML = P[t]; wire(prm, draw);
    lg.innerHTML = t === 'trend' ? leg([['ink', '价格'], ['sup', 'N 日最高价'], ['faint', 'N/2 日最低价'], ['hold', '持仓期'], ['acc', '策略净值'], ['mute', '买入持有']])
      : t === 'mr' ? leg([['ink', '价格'], ['sup', 'N 日均值'], ['hold', '持仓期'], ['org', 'z 分数'], ['acc', '策略净值'], ['mute', '买入持有']])
        : leg([['c0', NAMES[0]], ['c1', NAMES[1]], ['c2', NAMES[2]], ['c3', NAMES[3]], ['acc', '轮动策略'], ['mute', '四个资产等权持有']]);
    draw();
  }
  function draw() {
    let res, panels, txt, list;
    if (tab === 'trend') {
      const N = num(prm, 'n'), M = Math.max(5, Math.round(N / 2)), p = TR, hi = Array(n).fill(null), lo = Array(n).fill(null), sig = Array(n).fill(0), mk = [];
      setOut(prm, 'n', N);
      for (let t = N; t < n; t++) { let m = -Infinity; for (let j = t - N; j < t; j++) m = Math.max(m, p[j]); hi[t] = m; }
      for (let t = M; t < n; t++) { let m = Infinity; for (let j = t - M; j < t; j++) m = Math.min(m, p[j]); lo[t] = m; }
      let on = 0; for (let t = 0; t < n; t++) { if (!on && hi[t] != null && p[t] > hi[t]) { on = 1; mk.push([t, 1]); } else if (on && lo[t] != null && p[t] < lo[t]) { on = 0; mk.push([t, 0]); } sig[t] = on; }
      const pos = [0].concat(sig.slice(0, n - 1)); res = runPos(p, pos);
      panels = [{ h: 240, hs: 190, series: [{ d: p, c: 'ink' }, { d: hi, c: 'sup' }, { d: lo, c: 'faint' }], marks: mk, spans: spansOf(pos), cap: '价格与通道' }, { h: 120, hs: 100, series: [{ d: res.eq, c: 'acc' }, { d: res.bh, c: 'mute' }], hl: [{ v: 1 }], cap: '资金曲线' }];
      txt = `规则：收盘价突破过去 ${N} 日最高价就买入，跌破过去 ${M} 日最低价就卖出。趋势行情里它能吃到大段涨幅，震荡行情里会被反复“打脸”。`;
    } else if (tab === 'mr') {
      const N = num(prm, 'n'), k = num(prm, 'k'), p = MR, ma = sma(p, N), sd = rstd(p, N), z = p.map((v, i) => ma[i] == null || !sd[i] ? null : (v - ma[i]) / sd[i]), sig = Array(n).fill(0), mk = [];
      setOut(prm, 'n', N); setOut(prm, 'k', k.toFixed(1));
      let on = 0; for (let t = 0; t < n; t++) { if (!on && z[t] != null && z[t] < -k) { on = 1; mk.push([t, 1]); } else if (on && z[t] != null && z[t] >= 0) { on = 0; mk.push([t, 0]); } sig[t] = on; }
      const pos = [0].concat(sig.slice(0, n - 1)); res = runPos(p, pos);
      panels = [{ h: 200, hs: 170, series: [{ d: p, c: 'ink' }, { d: ma, c: 'sup' }], marks: mk, spans: spansOf(pos), cap: '价格与均值' }, { h: 90, hs: 80, series: [{ d: z, c: 'org' }], hl: [{ v: k, c: 'dash' }, { v: 0 }, { v: -k, c: 'dash' }], range: [-3.6, 3.6], cap: 'z 分数（虚线为 ±阈值）' }, { h: 110, hs: 90, series: [{ d: res.eq, c: 'acc' }, { d: res.bh, c: 'mute' }], hl: [{ v: 1 }], cap: '资金曲线' }];
      txt = `规则：价格低于 ${N} 日均值 ${k.toFixed(1)} 倍标准差（z < −${k.toFixed(1)}）时买入，回到均值（z ≥ 0）时卖出。阈值越低交易越频繁，成本也越高。`;
    } else {
      const N = num(prm, 'n'), R = num(prm, 'r'), held = Array(n).fill(-1);
      setOut(prm, 'n', N); setOut(prm, 'r', R);
      let h = -1, sw = 0;
      for (let t = 0; t < n; t++) { if (t >= N && (t - N) % R === 0) { let b = -1, bv = -Infinity; MO.forEach((a, i) => { const r = a[t] / a[t - N] - 1; if (r > bv) { bv = r; b = i; } }); if (b !== h) { sw++; h = b; } } held[t] = h; }
      const eq = [1], ew = [1]; let pk = 1, dd = 0;
      for (let t = 1; t < n; t++) { const a = held[t - 1], r = a >= 0 ? MO[a][t] / MO[a][t - 1] - 1 : 0, c = a !== (t > 1 ? held[t - 2] : -1) && a >= 0 ? .002 : 0; eq.push(eq[t - 1] * (1 + r - c)); ew.push(MO.reduce((u, x) => u + x[t], 0) / 4); pk = Math.max(pk, eq[t]); dd = Math.max(dd, 1 - eq[t] / pk); }
      const spans = []; let s0 = 0; for (let t = 1; t <= n; t++) { if (t === n || held[t] !== held[s0]) { if (held[s0] >= 0) spans.push({ s: s0, e: t - 1, c: CC[held[s0]] }); s0 = t; } }
      res = { eq, ret: eq[n - 1] - 1, bret: ew[n - 1] - 1, dd, sw };
      panels = [{ h: 220, hs: 180, series: MO.map((a, i) => ({ d: a, c: CC[i] })), spans, cap: '四个资产（色块为当时持有的资产）' }, { h: 120, hs: 100, series: [{ d: eq, c: 'acc' }, { d: ew, c: 'mute' }], hl: [{ v: 1 }], cap: '资金曲线' }];
      txt = `规则：每 ${R} 天比较一次四个资产过去 ${N} 日的涨幅，全仓换到涨得最多的那一个。回看太短容易追在高点，太长又反应迟钝。`;
    }
    say.textContent = txt;
    list = tab === 'mom'
      ? [['轮动收益', pct(res.ret), updn(res.ret)], ['等权持有', pct(res.bret), updn(res.bret)], ['换仓次数', res.sw + ' 次'], ['最大回撤', '−' + (res.dd * 100).toFixed(1) + '%']]
      : [['策略收益', pct(res.ret), updn(res.ret)], ['买入持有', pct(res.bret), updn(res.bret)], ['交易次数', res.n + ' 次'], ['胜率', res.n ? (res.win * 100).toFixed(0) + '%' : '—'], ['最大回撤', '−' + (res.dd * 100).toFixed(1) + '%']];
    st.innerHTML = stats(list);
    stack(svg, n, panels);
  }
  onTabs(root, (g, v) => { if (g === 'tab') setTab(v); });
  setTab('trend');
  const ro = watch([svg], draw);
  return { destroy() { ro.disconnect(); } };
}

/* ════════ 第 5 站：回测陷阱 ════════ */
function backtest(el) {
  const root = shell(el, `<section class="vz-sub"><h4>A · 未来函数与交易成本</h4>
<div class="vz-ctl"><button class="chip vz-tog" type="button" data-tog="peek" aria-pressed="false">偷看未来：用当天收盘信号、按当天收益成交</button>${slider('c', '单边成本', 0, .5, .05, .1, '%')}</div>
${leg([['acc', '当前设置的策略净值'], ['dash', '对照：另一种成交方式'], ['mute', '买入持有']])}
<svg class="vz-svg" data-c="a" role="img" aria-label="策略净值对比"></svg><div class="stats vz-stats" data-st="a"></div></section>
<section class="vz-sub"><h4>B · 参数搜索：训练段最优，到了测试段还灵吗？</h4>
<p class="vz-say">把行情切成两段：前 60% 用来挑参数（训练段），后 40% 假装是“未来”（测试段）。下面每一格是一组双均线参数在训练段的夏普。</p>
<div class="vz-ctl"><button class="btn pri vz-btn" type="button" data-act="search">在训练段搜索最优参数</button><button class="btn vz-btn" type="button" data-act="re">换一段行情</button></div>
<div class="vz-heatw"></div><div class="vz-bars" aria-live="polite"></div></section>
<p class="vz-note">A 部分的策略：收盘价站上 10 日均线就持有。正确做法是今天收盘算出信号、明天才成交；“偷看未来”等于用今天的收盘价决定今天的仓位。B 部分同样计入成本。示例数据随机生成。</p>`);
  const svgA = $('[data-c="a"]', root), stA = $('[data-st="a"]', root), heat = $('.vz-heatw', root), bars = $('.vz-bars', root), n = 600, T0 = 360;
  const FA = [3, 5, 8, 10, 15, 20], SL = [30, 40, 60, 80, 100, 120];
  let seed = 12, p = [], peek = false, grid = null, timers = [];
  const gen = () => { p = regimeWalk(seed * 31 + 5, n, 20, .017); grid = null; };
  function drawA() {
    const c = num(root, 'c') / 100; setOut(root, 'c', (c * 100).toFixed(2));
    const ma = sma(p, 10), sig = p.map((v, i) => ma[i] != null && v > ma[i] ? 1 : 0), honest = [0].concat(sig.slice(0, n - 1)), cheat = sig.slice();
    const R = runPos(p, peek ? cheat : honest, c), O = runPos(p, peek ? honest : cheat, c), gross = runPos(p, peek ? cheat : honest, 0);
    stack(svgA, n, [{ h: 230, hs: 180, series: [{ d: R.eq, c: 'acc' }, { d: O.eq, c: 'dash' }, { d: R.bh, c: 'mute' }], hl: [{ v: 1 }], cap: peek ? '偷看未来（错误示范）' : '次日成交（正确做法）', fmt: v => v.toFixed(v >= 10 ? 0 : 1) }]);
    stA.innerHTML = stats([['策略收益', pct(R.ret, 0), updn(R.ret)], ['年化夏普', R.sh.toFixed(2)], ['最大回撤', '−' + (R.dd * 100).toFixed(1) + '%'], ['交易次数', R.n + ' 次'], ['成本吃掉', pct(R.ret - gross.ret, 0), 'dn']]);
  }
  function compute() {
    const c = num(root, 'c') / 100;
    grid = FA.map(f => SL.map(s => {
      const a = sma(p, f), b = sma(p, s), sig = p.map((_, i) => a[i] != null && b[i] != null && a[i] > b[i] ? 1 : 0), pos = [0].concat(sig.slice(0, n - 1)), R = runPos(p, pos, c);
      return { f, s, tr: sharpe(R.rt.slice(s, T0 - 1)), te: sharpe(R.rt.slice(T0 - 1)) };
    }));
  }
  const col = v => { const a = clamp(Math.abs(v) / 1.6, .06, .9); return v >= 0 ? `rgba(255,51,85,${a.toFixed(2)})` : `rgba(61,220,151,${a.toFixed(2)})`; };
  function paintHeat(show) {
    if (!grid) compute();
    heat.innerHTML = `<div class="vz-heat" style="--cols:${SL.length}"><span class="vz-hc">快线 \\ 慢线</span>${SL.map(s => `<span class="vz-hc">MA${s}</span>`).join('')}${grid.map((row, i) => `<span class="vz-hc">MA${FA[i]}</span>` + row.map((g, j) => `<span class="vz-cell" data-i="${i}" data-j="${j}" style="--hb:${col(g.tr)}">${show ? g.tr.toFixed(1) : ''}</span>`).join('')).join('')}</div>`;
  }
  function search() {
    timers.forEach(clearTimeout); timers = [];
    paintHeat(false); bars.innerHTML = '';
    const flat = grid.flat(), best = flat.reduce((a, b) => b.tr > a.tr ? b : a), cells = $$('.vz-cell', heat);
    const finish = () => {
      cells.forEach((c, k) => { c.textContent = flat[k].tr.toFixed(1); c.classList.add('lit'); });
      const bi = FA.indexOf(best.f), bj = SL.indexOf(best.s), bc = $(`.vz-cell[data-i="${bi}"][data-j="${bj}"]`, heat); if (bc) bc.classList.add('best');
      const med = flat.map(g => g.te).sort((a, b) => a - b), md = (med[17] + med[18]) / 2, mx = Math.max(1, Math.abs(best.tr), Math.abs(best.te), Math.abs(md));
      const bar = (t, v) => `<div class="vz-brow"><span>${t}</span><span class="vz-btrack"><i class="${v >= 0 ? 'pos' : 'neg'}" style="--w:${(Math.abs(v) / mx * 100).toFixed(1)}%"></i></span><b class="${updn(v)}">${v.toFixed(2)}</b></div>`;
      const decay = best.tr > 0 ? 1 - best.te / best.tr : 0;
      bars.innerHTML = bar(`训练段最优：MA${best.f} / MA${best.s}`, best.tr) + bar('同一组参数，到了测试段', best.te) + bar('全部 36 组参数在测试段的中位数', md) + `<p class="vz-say">样本外衰减 = 1 − 测试段夏普 ÷ 训练段夏普 = <b>${(decay * 100).toFixed(0)}%</b>。${decay > .3 ? '训练段里“最好”的参数，很大一部分是在拟合噪声。' : '这一次衰减不大，但换几段行情试试，结论常常不同。'}</p>`;
      requestAnimationFrame(() => bars.classList.add('in'));
    };
    bars.classList.remove('in');
    if (RM) { finish(); return; }
    cells.forEach((c, k) => timers.push(setTimeout(() => { c.textContent = flat[k].tr.toFixed(1); c.classList.add('lit'); }, k * 28)));
    timers.push(setTimeout(finish, cells.length * 28 + 120));
  }
  wire(root, () => { drawA(); grid = null; paintHeat(false); bars.innerHTML = ''; });
  root.addEventListener('click', e => {
    const t = e.target.closest('[data-tog="peek"]');
    if (t) { peek = !peek; t.setAttribute('aria-pressed', String(peek)); drawA(); return; }
    if (e.target.closest('[data-act="search"]')) { search(); return; }
    if (e.target.closest('[data-act="re"]')) { timers.forEach(clearTimeout); seed++; gen(); drawA(); paintHeat(false); bars.innerHTML = ''; }
  });
  gen(); drawA(); paintHeat(false);
  const ro = watch([svgA], drawA);
  return { destroy() { ro.disconnect(); timers.forEach(clearTimeout); } };
}

/* ════════ 第 6 站：凯利公式 ════════ */
function risk(el) {
  const root = shell(el, `<div class="vz-ctl">${slider('p', '胜率', .4, .7, .01, .55)}${slider('b', '赔率', .5, 3, .1, 1, '倍')}${slider('f', '每次下注', 0, 100, 1, 10, '% 资金')}<button class="btn vz-btn" type="button" data-act="re">重新模拟</button></div>
${leg([['band', '5%–95% 的人'], ['band2', '25%–75% 的人'], ['acc', '中位数'], ['faint', '随机挑 12 个人']])}
<svg class="vz-svg" data-c="w" role="img" aria-label="200 个人资金变化的分位数带（对数坐标）"></svg>
<svg class="vz-svg" data-c="g" role="img" aria-label="长期增长率随下注比例的变化"></svg>
<div class="stats vz-stats"></div>
<p class="vz-note">凯利公式 f* = p − (1 − p) ÷ b：p 是胜率，b 是赔率（赢时赚的 ÷ 输时亏的）。下注 f 时，每次的长期增长率 g(f) = p·ln(1 + f·b) + (1 − p)·ln(1 − f)。实际交易里胜率和赔率都是估计值，所以人们常用“半凯利”甚至更低的仓位。</p>`);
  const sw = $('[data-c="w"]', root), sg = $('[data-c="g"]', root), st = $('.vz-stats', root), M = 200, T = 100;
  let seed = 1, U = null;
  const gen = () => { const r = rng(seed * 977 + 13); U = Array.from({ length: M }, () => Float64Array.from({ length: T }, () => r())); };
  const fmtX = v => { const x = Math.pow(10, v); return '×' + (x >= 100 ? x.toFixed(0) : x >= 1 ? +x.toPrecision(2) : +x.toPrecision(1)); };
  function draw() {
    const p = num(root, 'p'), b = num(root, 'b'), f = num(root, 'f') / 100;
    setOut(root, 'p', (p * 100).toFixed(0) + '%'); setOut(root, 'b', b.toFixed(1)); setOut(root, 'f', Math.round(f * 100));
    const ks = p - (1 - p) / b, L = Array.from({ length: M }, () => new Float64Array(T + 1)), FL = -4;
    for (let m = 0; m < M; m++) { let w = 1; for (let t = 0; t < T; t++) { w *= U[m][t] < p ? 1 + f * b : 1 - f; L[m][t + 1] = Math.max(FL, Math.log10(Math.max(w, 1e-12))); } }
    const q = (arr, x) => arr[Math.min(arr.length - 1, Math.floor(x * (arr.length - 1)))];
    const P5 = [], P25 = [], P50 = [], P75 = [], P95 = [];
    for (let t = 0; t <= T; t++) { const col = Array.from({ length: M }, (_, m) => L[m][t]).sort((a, c) => a - c); P5.push(q(col, .05)); P25.push(q(col, .25)); P50.push(q(col, .5)); P75.push(q(col, .75)); P95.push(q(col, .95)); }
    const fin = Array.from({ length: M }, (_, m) => Math.pow(10, L[m][T])).sort((a, c) => a - c), half = fin.filter(x => x < .5).length / M, med = fin[M / 2];
    const g = x => p * Math.log(1 + x * b) + (1 - p) * Math.log(Math.max(1e-9, 1 - x));
    const w = sw.clientWidth;
    if (w) {
      const sm = w < 560, H = sm ? 220 : 280, pl = sm ? 46 : 56, pr = 14, pt = 10, pb = 26, lo = Math.max(FL, Math.min(-.3, ...P5) - .1), hi = Math.max(.3, ...P95) + .1, X = sc(0, T, pl, w - pr), Y = sc(lo, hi, H - pb, pt);
      const area = (a, c) => 'M' + a.map((v, i) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('L') + 'L' + c.map((v, i) => [i, v]).reverse().map(([i, v]) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('L') + 'Z';
      const tks = []; const stp = hi - lo > 3 ? 1 : .5; for (let v = Math.ceil(lo / stp) * stp; v <= hi; v += stp) tks.push(+v.toFixed(2));
      let o = tks.map(v => `<line class="vz-gl" x1="${pl}" x2="${w - pr}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="vz-ax" x="${pl - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${fmtX(v)}</text>`).join('');
      o += `<path class="vz-band" d="${area(P5, P95)}"/><path class="vz-band2" d="${area(P25, P75)}"/><line class="vz-hl" x1="${pl}" x2="${w - pr}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}"/>`;
      for (let m = 0; m < 12; m++) o += `<path class="vz-l faint thin" d="${pth(Array.from(L[m * 16]), X, Y)}"/>`;
      o += `<path class="vz-l acc" d="${pth(P50, X, Y)}"/><text class="vz-cap" x="${pl + 8}" y="${pt + 14}">资金倍数（对数坐标）</text>`;
      o += [0, 25, 50, 75, 100].map(i => `<text class="vz-ax" x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${sm ? i : '第 ' + i + ' 次'}</text>`).join('');
      sized(sw, w, H); sw.innerHTML = o;
      // 增长率曲线
      const H2 = sm ? 150 : 170, fs = Array.from({ length: 100 }, (_, i) => i / 100), gs = fs.map(g), glo = Math.max(-.25, Math.min(...gs)), ghi = Math.max(.02, ...gs) * 1.15, X2 = sc(0, 1, pl, w - pr), Y2 = sc(glo, ghi, H2 - pb, pt + 6), gc = gs.map(v => Math.max(glo, v));
      let z0 = -1; for (let i = 1; i < 100; i++) if (gs[i - 1] >= 0 && gs[i] < 0 && fs[i] > ks) { z0 = fs[i]; break; }
      let o2 = gridY(Y2, glo, ghi, pl, w - pr, 3, v => (v * 100).toFixed(0) + '%');
      if (z0 > 0) o2 += `<rect class="vz-bad" x="${X2(z0).toFixed(1)}" y="${pt + 6}" width="${(X2(.99) - X2(z0)).toFixed(1)}" height="${H2 - pb - pt - 6}"/><text class="vz-cap" x="${(X2(z0) + 8).toFixed(1)}" y="${pt + 22}">长期必亏区</text>`;
      o2 += `<line class="vz-hl" x1="${pl}" x2="${w - pr}" y1="${Y2(0).toFixed(1)}" y2="${Y2(0).toFixed(1)}"/><path class="vz-l org" d="M${fs.map((x, i) => X2(x).toFixed(1) + ' ' + Y2(gc[i]).toFixed(1)).join('L')}"/>`;
      if (ks > 0) o2 += `<line class="vz-ev" x1="${X2(ks).toFixed(1)}" x2="${X2(ks).toFixed(1)}" y1="${pt + 6}" y2="${H2 - pb}"/><text class="vz-evt" x="${(X2(ks) + 6).toFixed(1)}" y="${H2 - pb - 8}">凯利 f* = ${(ks * 100).toFixed(0)}%</text>`;
      o2 += `<circle class="vz-dot up" cx="${X2(f).toFixed(1)}" cy="${Y2(Math.max(glo, g(Math.min(f, .99)))).toFixed(1)}" r="6"/><text class="vz-cap" x="${pl + 8}" y="${pt + 8}">每次下注的长期增长率 g(f)</text>`;
      o2 += [0, .25, .5, .75, 1].map(x => `<text class="vz-ax" x="${X2(x).toFixed(1)}" y="${H2 - 6}" text-anchor="middle">${(x * 100).toFixed(0)}%</text>`).join('');
      sized(sg, w, H2); sg.innerHTML = o2;
    }
    const gf = f >= 1 ? -Infinity : g(f);
    st.innerHTML = stats([['凯利比例 f*', ks > 0 ? (ks * 100).toFixed(1) + '%' : '不该下注', ks > 0 ? '' : 'dn'], ['100 次后的中位数', '×' + (med >= 100 ? med.toFixed(0) : med >= .01 ? med.toPrecision(2) : '≈0'), updn(med - 1)], ['资金不到一半的人', (half * 100).toFixed(0) + '%'], ['每次长期增长率', isFinite(gf) ? (gf * 100).toFixed(2) + '%' : '破产', isFinite(gf) ? updn(gf) : 'dn']]);
  }
  wire(root, draw);
  root.addEventListener('click', e => { if (e.target.closest('[data-act="re"]')) { seed++; gen(); draw(); } });
  gen(); draw();
  const ro = watch([sw], draw);
  return { destroy() { ro.disconnect(); } };
}

/* ════════ 第 7 站：订单状态机 ════════ */
function live(el) {
  const RULES = [['qty', '单笔不超过 100 手'], ['dev', '限价偏离不超过 2%'], ['rate', '每秒报单不超过 5 笔'], ['cash', '资金检查（可用 100 万元）']];
  const root = shell(el, `<div class="vz-ctl">${tabs('交易方向', 'side', [['buy', '买入'], ['sell', '卖出']], 'buy')}${slider('q', '数量', 1, 200, 1, 10, '手')}${slider('d', '限价', -3, 3, .1, .2, '')}</div>
<div class="chips vz-rules" role="group" aria-label="风控规则（点按开关）"><span class="vz-rl">风控规则：</span>${RULES.map(([k, t]) => `<button class="chip" type="button" data-rule="${k}" aria-pressed="true">${t}</button>`).join('')}</div>
<div class="vz-ctl"><button class="btn pri vz-btn" type="button" data-act="send">发送订单</button><button class="btn vz-btn" type="button" data-act="cancel" disabled>撤单</button><button class="btn vz-btn" type="button" data-act="burst">连发 20 笔</button></div>
<div class="vz-flow"><span class="vz-st" data-st="new">新建</span><i aria-hidden="true"></i><span class="vz-st" data-st="risk">风控检查</span><i aria-hidden="true"></i><span class="vz-st" data-st="sent">已报</span><i aria-hidden="true"></i><span class="vz-st" data-st="part">部分成交</span><i aria-hidden="true"></i><span class="vz-st" data-st="fill">全部成交</span></div>
<div class="vz-flow vz-flow2"><span class="vz-st bad" data-st="rej">拒单</span><span class="vz-st warn" data-st="cxl">已撤</span></div>
<p class="vz-say" aria-live="polite">盘口：买一 9.99 · 最新 10.00 · 卖一 10.01。限价买单不低于卖一价才会立刻成交，否则会挂在队列里等待。</p>
<div class="stats vz-stats"></div><ol class="vz-log" aria-label="订单日志"></ol>
<p class="vz-note">这是简化示意：真实链路还包括券商柜台、交易所回报、断线重连、对账等环节。按 2025 年起施行的程序化交易实施细则，单个账户每秒申报、撤单达到 300 笔以上，或单日达到 2 万笔以上，会被认定为高频交易，需要额外报告并接受更严格的监管。</p>`);
  const say = $('.vz-say', root), st = $('.vz-stats', root), log = $('.vz-log', root), bCancel = $('[data-act="cancel"]', root);
  const LAST = 10, BID = 9.99, ASK = 10.01, T0 = performance.now(), timers = new Set();
  const rule = { qty: true, dev: true, rate: true, cash: true }, cnt = { sent: 0, fill: 0, cxl: 0, rej: 0 };
  let side = 'buy', seq = 0, focus = null, recent = [], alive = true;
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (alive) fn(); }, ms); timers.add(id); };
  const clk = () => { const ms = 9.5 * 3600e3 + (performance.now() - T0), h = Math.floor(ms / 3600e3), m = Math.floor(ms / 60e3) % 60, s = Math.floor(ms / 1e3) % 60, x = Math.floor(ms % 1000); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(x).padStart(3, '0')}`; };
  const px = () => Math.round(LAST * (1 + num(root, 'd') / 100) * 100) / 100;
  function out() { const d = num(root, 'd'); setOut(root, 'q', num(root, 'q')); setOut(root, 'd', `${sgn(d, 1)}% → ${px().toFixed(2)} 元`); }
  function add(msg, cls = '') { log.insertAdjacentHTML('afterbegin', `<li class="${cls}"><time>${clk()}</time><span>${msg}</span></li>`); while (log.children.length > 40) log.lastElementChild.remove(); }
  function paint() {
    st.innerHTML = stats([['报单', cnt.sent + ' 笔'], ['全部成交', cnt.fill + ' 笔'], ['撤单', cnt.cxl + ' 笔'], ['拒单', cnt.rej + ' 笔', cnt.rej ? 'dn' : '']]);
    const o = focus;
    $$('.vz-st', root).forEach(s => { const k = s.dataset.st; s.classList.toggle('on', !!o && o.state === k); s.classList.toggle('past', !!o && o.trail.includes(k) && o.state !== k); });
    bCancel.disabled = !(o && (o.state === 'sent' || o.state === 'part'));
  }
  function setState(o, s) { o.state = s; o.trail.push(s); if (o === focus) paint(); }
  function send(opt = {}) {
    const o = { id: ++seq, side, qty: opt.qty || num(root, 'q'), px: opt.px || px(), filled: 0, state: 'new', trail: ['new'] }, tag = `#${o.id} ${o.side === 'buy' ? '买入' : '卖出'} ${o.qty} 手 @ ${o.px.toFixed(2)}`;
    focus = o;
    cnt.sent++; add(`新建订单 ${tag}`); paint();
    const now = performance.now(); recent = recent.filter(t => now - t < 1000); recent.push(now);
    const inSec = recent.length, fast = opt.quiet ? 0 : 1;
    later(() => {
      setState(o, 'risk');
      const dev = Math.abs(o.px / LAST - 1), why = rule.rate && inSec > 5 ? '流控：1 秒内报单超过 5 笔' : rule.qty && o.qty > 100 ? '单笔数量超过 100 手上限' : rule.dev && dev > .02 ? `限价偏离最新价 ${(dev * 100).toFixed(1)}%，超过 2%` : rule.cash && o.side === 'buy' && o.qty * 100 * o.px > 1e6 ? '可用资金不足' : '';
      later(() => {
        if (why) { setState(o, 'rej'); cnt.rej++; add(`拒单 ${tag}：${why}`, 'bad'); if (o === focus) say.textContent = `订单 #${o.id} 被风控拦下：${why}。`; paint(); return; }
        setState(o, 'sent'); add(`已报 ${tag}：交易所确认收到`);
        const mk = o.side === 'buy' ? o.px >= ASK : o.px <= BID;
        if (!mk) { if (o === focus) say.textContent = `订单 #${o.id} 的限价 ${o.px.toFixed(2)} 没有碰到对手价（${o.side === 'buy' ? '卖一 ' + ASK.toFixed(2) : '买一 ' + BID.toFixed(2)}），正在排队等待。可以点“撤单”。`; paint(); return; }
        const parts = o.qty > 5 && !opt.quiet ? 2 + (o.qty > 40 ? 1 : 0) : 1; let k = 0;
        const fillStep = () => {
          if (o.state === 'cxl') return;
          k++; const q = k === parts ? o.qty - o.filled : Math.max(1, Math.round(o.qty / parts * (0.6 + Math.random() * .5))), fp = o.side === 'buy' ? ASK + (k - 1) * .01 : BID - (k - 1) * .01;
          o.filled = Math.min(o.qty, o.filled + q);
          if (o.filled < o.qty) { setState(o, 'part'); add(`部分成交 #${o.id}：${q} 手 @ ${fp.toFixed(2)}（累计 ${o.filled}/${o.qty}）`, 'ok'); later(fillStep, 420 * fast + 40); }
          else { setState(o, 'fill'); cnt.fill++; add(`全部成交 #${o.id}：${q} 手 @ ${fp.toFixed(2)}`, 'ok'); if (o === focus) say.textContent = `订单 #${o.id} 已全部成交。`; paint(); }
        };
        later(fillStep, 380 * fast + 40);
      }, 330 * fast + 30);
    }, 260 * fast + 20);
  }
  function cancel() {
    const o = focus; if (!o || !(o.state === 'sent' || o.state === 'part')) return;
    setState(o, 'cxl'); cnt.cxl++; add(`已撤 #${o.id}：剩余 ${o.qty - o.filled} 手撤单成功`, 'warn'); say.textContent = `订单 #${o.id} 已撤单，已成交的 ${o.filled} 手不受影响。`; paint();
  }
  wire(root, out);
  onTabs(root, (g, v) => { if (g === 'side') side = v; });
  root.addEventListener('click', e => {
    const r = e.target.closest('[data-rule]');
    if (r) { const k = r.dataset.rule; rule[k] = !rule[k]; r.setAttribute('aria-pressed', String(rule[k])); add(`风控规则「${r.textContent}」已${rule[k] ? '开启' : '关闭'}`, 'warn'); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'send') { say.textContent = '订单处理中…'; send(); }
    else if (a.dataset.act === 'cancel') cancel();
    else if (a.dataset.act === 'burst') { say.textContent = '连发 20 笔 1 手的市价委托，看看流控规则会拦下多少。'; for (let i = 0; i < 20; i++) later(() => send({ qty: 1, px: side === 'buy' ? ASK : BID, quiet: true }), i * 45); }
  });
  out(); paint();
  return { destroy() { alive = false; timers.forEach(clearTimeout); timers.clear(); } };
}

/* ════════ 第 8 站：复杂度与滚动训练 ════════ */
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++) {
    let pv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pv][c])) pv = r;
    [M[c], M[pv]] = [M[pv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c] / d; if (!f) continue; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}
const leg2 = (x, d) => { const o = [1, x]; for (let k = 1; k < d; k++) o.push(((2 * k + 1) * x * o[k] - k * o[k - 1]) / (k + 1)); return o.slice(0, d + 1); };
function ml(el) {
  const id = 'vzc' + (++UID);
  const root = shell(el, `<section class="vz-sub"><h4>A · 模型越复杂越好吗？</h4>
<div class="vz-ctl">${slider('d', '多项式阶数', 1, 15, 1, 3)}<button class="btn vz-btn" type="button" data-act="re">换一批数据</button></div>
${leg([['ink', '训练样本'], ['hollow', '测试样本'], ['dash', '真实规律'], ['acc', '模型拟合']])}
<svg class="vz-svg" data-c="fit" role="img" aria-label="多项式拟合"></svg>
<svg class="vz-svg" data-c="err" role="img" aria-label="训练误差与测试误差随复杂度的变化"></svg>
<div class="stats vz-stats"></div></section>
<section class="vz-sub"><h4>B · 滚动训练（walk-forward）</h4>
<div class="vz-ctl">${tabs('窗口方式', 'wf', [['roll', '滚动窗口'], ['exp', '扩展窗口']], 'roll')}${slider('k', '折数', 3, 8, 1, 5, '折')}<button class="chip vz-tog" type="button" data-tog="gap" aria-pressed="true">训练和测试之间留隔离期</button></div>
${leg([['sup', '训练'], ['gap', '隔离期'], ['acc', '测试']])}
<div class="vz-wf"></div><p class="vz-say" aria-live="polite"></p></section>
<p class="vz-note">金融数据信噪比很低：特征越多、模型越复杂，训练集上越好看，样本外越容易翻车。滚动训练让每一次检验都只用“当时已经知道”的数据；隔离期用来防止标签跨越训练和测试的边界（例如用未来 5 日收益做标签时）。</p>`);
  const sf = $('[data-c="fit"]', root), se = $('[data-c="err"]', root), st = $('.vz-stats', root), wf = $('.vz-wf', root), say = $('.vz-say', root);
  const truth = x => Math.sin(2.6 * x) + .3 * x;
  let seed = 3, tr = [], te = [], E = [], wmode = 'roll', gap = true;
  function gen() {
    const r = rng(seed * 53 + 7), mk = m => Array.from({ length: m }, () => { const x = r() * 2 - 1; return [x, truth(x) + .3 * gauss(r)]; });
    tr = mk(22); te = mk(40); E = [];
    for (let d = 1; d <= 15; d++) {
      const A = tr.map(([x]) => leg2(x, d)), At = A[0].map((_, j) => A.map(r2 => r2[j])), AtA = At.map(rw => At.map(cl => rw.reduce((u, v, k) => u + v * cl[k], 0)));
      AtA.forEach((rw, i) => { rw[i] += 1e-7; });
      const Aty = At.map(rw => rw.reduce((u, v, k) => u + v * tr[k][1], 0)), c = solve(AtA, Aty), fn = x => leg2(x, d).reduce((u, v, k) => u + v * c[k], 0);
      const mse = s => s.reduce((u, [x, y]) => u + (fn(x) - y) ** 2, 0) / s.length;
      E.push({ d, fn, tr: mse(tr), te: mse(te) });
    }
  }
  function draw() {
    const d = num(root, 'd'); setOut(root, 'd', d);
    const cur = E[d - 1], best = E.reduce((a, b) => b.te < a.te ? b : a), w = sf.clientWidth;
    if (w) {
      const sm = w < 560, H = sm ? 220 : 270, pl = sm ? 36 : 46, pr = 12, pt = 10, pb = 22, X = sc(-1, 1, pl, w - pr), Y = sc(-2.2, 2.2, H - pb, pt), xs = Array.from({ length: 161 }, (_, i) => -1 + i / 80);
      const curve = fn => 'M' + xs.map(x => X(x).toFixed(1) + ' ' + Y(clamp(fn(x), -9, 9)).toFixed(1)).join('L');
      let o = `<defs><clipPath id="${id}"><rect x="${pl}" y="${pt}" width="${w - pl - pr}" height="${H - pb - pt}"/></clipPath></defs>` + gridY(Y, -2.2, 2.2, pl, w - pr, 4);
      o += `<g clip-path="url(#${id})"><path class="vz-l dash" d="${curve(truth)}"/><path class="vz-l accg" d="${curve(cur.fn)}"/><path class="vz-l acc" d="${curve(cur.fn)}"/></g>`;
      o += te.map(([x, y]) => `<circle class="vz-pt te" cx="${X(x).toFixed(1)}" cy="${Y(y).toFixed(1)}" r="4"/>`).join('') + tr.map(([x, y]) => `<circle class="vz-pt tr" cx="${X(x).toFixed(1)}" cy="${Y(y).toFixed(1)}" r="4"/>`).join('');
      sized(sf, w, H); sf.innerHTML = o;
      const H2 = sm ? 150 : 170, lg = E.map(e => [Math.log10(e.tr), Math.log10(e.te)]), lo = Math.min(...lg.flat()) - .15, hi = Math.min(Math.max(...lg.flat()), lo + 3.2) + .15, X2 = sc(1, 15, pl, w - pr), Y2 = sc(lo, hi, H2 - pb, pt + 4), cl = v => clamp(v, lo, hi);
      let o2 = gridY(Y2, lo, hi, pl, w - pr, 3, v => { const x = Math.pow(10, v); return x >= 1 ? x.toFixed(1) : x.toPrecision(1); });
      o2 += `<line class="vz-ev" x1="${X2(d).toFixed(1)}" x2="${X2(d).toFixed(1)}" y1="${pt + 4}" y2="${H2 - pb}"/>`;
      o2 += `<path class="vz-l ink" d="M${lg.map((v, i) => X2(i + 1).toFixed(1) + ' ' + Y2(cl(v[0])).toFixed(1)).join('L')}"/><path class="vz-l acc" d="M${lg.map((v, i) => X2(i + 1).toFixed(1) + ' ' + Y2(cl(v[1])).toFixed(1)).join('L')}"/>`;
      o2 += lg.map((v, i) => `<circle class="vz-pt tr" cx="${X2(i + 1).toFixed(1)}" cy="${Y2(cl(v[0])).toFixed(1)}" r="2.5"/><circle class="vz-pt acc" cx="${X2(i + 1).toFixed(1)}" cy="${Y2(cl(v[1])).toFixed(1)}" r="${i + 1 === best.d ? 5 : 2.5}"/>`).join('');
      o2 += `<text class="vz-cap" x="${pl + 8}" y="${pt + 16}">误差（对数坐标）：白线训练，红线测试</text>` + [1, 5, 10, 15].map(i => `<text class="vz-ax" x="${X2(i).toFixed(1)}" y="${H2 - 5}" text-anchor="middle">${i} 阶</text>`).join('');
      sized(se, w, H2); se.innerHTML = o2;
    }
    st.innerHTML = stats([['训练误差', cur.tr.toFixed(3)], ['测试误差', cur.te > 99 ? '>99' : cur.te.toFixed(3), cur.te > best.te * 1.5 ? 'up' : ''], ['测试误差最低的阶数', best.d + ' 阶']]);
  }
  function drawWF() {
    const K = num(root, 'k'), Tn = 1000, init = 400, L = Math.floor((Tn - init) / K), G = gap ? 10 : 0;
    setOut(root, 'k', K);
    let h = '';
    for (let i = 0; i < K; i++) {
      const ts = init + i * L, te2 = ts + L, tre = ts - G, trs = wmode === 'exp' ? 0 : Math.max(0, tre - init);
      const P2 = v => (v / Tn * 100).toFixed(2) + '%';
      h += `<div class="vz-wfr" style="--dl:${(i * .06).toFixed(2)}s"><span class="vz-wfk">第 ${i + 1} 折</span><span class="vz-wft"><i class="tr" style="left:${P2(trs)};width:${P2(tre - trs)}"></i>${G ? `<i class="gap" style="left:${P2(tre)};width:${P2(G)}"></i>` : ''}<i class="te" style="left:${P2(ts)};width:${P2(L)}"></i></span></div>`;
    }
    wf.innerHTML = h + '<div class="vz-wfr vz-wfa"><span class="vz-wfk"></span><span class="vz-wft"><b>第 0 天</b><b>第 500 天</b><b>第 1000 天</b></span></div>';
    say.textContent = `${wmode === 'exp' ? '扩展窗口：训练集从第 0 天一直扩展到测试段之前' : '滚动窗口：训练集固定为最近 400 天，随时间向前滑动'}；每折测试 ${L} 天${G ? `，中间隔离 ${G} 天` : '，没有隔离期'}。把 ${K} 段测试结果拼起来，才是比较可信的样本外表现。`;
  }
  wire(root, k => { if (k === 'd') draw(); else drawWF(); });
  onTabs(root, (g, v) => { if (g === 'wf') { wmode = v; drawWF(); } });
  root.addEventListener('click', e => {
    const t = e.target.closest('[data-tog="gap"]'); if (t) { gap = !gap; t.setAttribute('aria-pressed', String(gap)); drawWF(); return; }
    if (e.target.closest('[data-act="re"]')) { seed++; gen(); draw(); }
  });
  gen(); draw(); drawWF();
  const ro = watch([sf], draw);
  return { destroy() { ro.disconnect(); } };
}

window.KBViz = { info, market, python, data, strategy, backtest, risk, live, ml };
})();
