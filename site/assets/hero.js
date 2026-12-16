/* 首屏：由一条条随机行情曲线堆成、随指针转动的山脉。KBHero.mount(canvas) 返回 { destroy } */
(() => {
  'use strict';
  const rng = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const gauss = r => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const RW = 34, NP = 140, LW = 2048;
  let walks = null;
  function makeWalks() {
    const r = rng(7), out = [];
    for (let k = 0; k < RW; k++) {
      const a = new Float32Array(LW); let v = 0, m = 0;
      for (let i = 0; i < LW; i++) { v = v * .97 + gauss(r) * .35; m = m * .85 + v * .15; a[i] = m; }
      const d = a[LW - 1] - a[0]; let lo = 1e9, hi = -1e9;
      for (let i = 0; i < LW; i++) { a[i] -= d * i / (LW - 1); lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); }
      for (let i = 0; i < LW; i++) a[i] = (a[i] - lo) / (hi - lo || 1);
      out.push(a);
    }
    return out;
  }
  function mount(cv) {
    if (!cv || !cv.getContext) return null;
    const g = cv.getContext('2d'), RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
    walks = walks || makeWalks();
    const xs = new Float32Array(NP), ys = new Float32Array(NP);
    let W = 0, H = 0, mx = 0, my = 0, tx = 0, ty = 0, raf = 0, alive = true;
    function frame(t) {
      tx += (mx - tx) * .04; ty += (my - ty) * .04;
      g.fillStyle = '#0a0a0f'; g.fillRect(0, 0, W, H);
      const PR = RW - 8, cm = W > 900 ? .6 : .5;
      for (let r = 0; r < RW; r++) {
        const z = r / (RW - 1), s = .28 + .72 * z * z, base = H * (.42 + .6 * z) - ty * 22 * (1 - z), rw = W * (.55 + .8 * z),
          c0 = W * cm + tx * 70 * (1 - z) - rw / 2, amp = H * .24 * s, off = t * .006 * (.4 + z) + r * 97, a = walks[r];
        for (let i = 0; i < NP; i++) {
          const u = i / (NP - 1), p = off + i * 1.5, j = Math.floor(p), f = p - j, v = a[j % LW] * (1 - f) + a[(j + 1) % LW] * f, q = (u - .5) / .27, e = Math.exp(-(q * q));
          xs[i] = c0 + u * rw; ys[i] = base - amp * (.1 + e * (.2 + .8 * v));
        }
        g.beginPath(); g.moveTo(xs[0], ys[0]); for (let i = 1; i < NP; i++) g.lineTo(xs[i], ys[i]);
        g.lineTo(xs[NP - 1], base + 2); g.lineTo(xs[0], base + 2); g.closePath(); g.fillStyle = '#0a0a0f'; g.fill();
        g.beginPath(); g.moveTo(xs[0], ys[0]); for (let i = 1; i < NP; i++) g.lineTo(xs[i], ys[i]);
        if (r === PR) {
          g.lineWidth = 10; g.strokeStyle = 'rgba(255,51,85,.16)'; g.stroke(); g.lineWidth = 2.2; g.strokeStyle = '#ff3355'; g.stroke();
          const k = Math.min(NP - 1, Math.floor(((t / 9000) % 1) * (NP - 1)));
          g.fillStyle = 'rgba(255,51,85,.25)'; g.beginPath(); g.arc(xs[k], ys[k], 14, 0, 7); g.fill();
          g.fillStyle = '#fff'; g.beginPath(); g.arc(xs[k], ys[k], 4, 0, 7); g.fill();
        } else {
          const al = .08 + .72 * z; g.lineWidth = .8 + .9 * z;
          g.strokeStyle = z < .55 ? `rgba(122,224,255,${al.toFixed(3)})` : `rgba(244,241,234,${al.toFixed(3)})`; g.stroke();
        }
      }
    }
    const loop = t => { frame(t); raf = requestAnimationFrame(loop); };
    function size() {
      const d = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth; H = cv.clientHeight;
      if (!W || !H) return;
      cv.width = Math.round(W * d); cv.height = Math.round(H * d); g.setTransform(d, 0, 0, d, 0, 0);
      if (RM || !raf) frame(performance.now());
    }
    const move = e => { mx = e.clientX / innerWidth * 2 - 1; my = e.clientY / innerHeight * 2 - 1; };
    const roHero = new ResizeObserver(size); roHero.observe(cv);
    const ioHero = new IntersectionObserver(es => {
      if (RM || !alive) return;
      const v = es[0].isIntersecting;
      if (v && !raf) raf = requestAnimationFrame(loop);
      if (!v && raf) { cancelAnimationFrame(raf); raf = 0; }
    });
    ioHero.observe(cv);
    addEventListener('pointermove', move, { passive: true });
    return {
      destroy() { alive = false; cancelAnimationFrame(raf); raf = 0; roHero.disconnect(); ioHero.disconnect(); removeEventListener('pointermove', move); }
    };
  }
  window.KBHero = { mount };
})();
