/* 研究实验室 · Pyodide 工作线程
   在后台线程里加载浏览器版 Python（Pyodide + pandas），运行实验代码，把结果整理成 JSON 发回页面。
   消息：{ type:'run', id, code, params, data:[{url, path}], indexURL } → { type:'stage'|'done'|'error', id, ... } */
'use strict';
let py = null, booting = null;
const loaded = new Set();

const HARNESS = `
import json, math, sys, io
import numpy as np
import pandas as pd

def _kb_clean(v):
    if isinstance(v, (pd.Series,)):
        idx = [i.strftime('%Y-%m-%d') if hasattr(i, 'strftime') else str(i) for i in v.index]
        return {'x': idx, 'y': [_kb_clean(x) for x in v.tolist()]}
    if isinstance(v, pd.DataFrame):
        return {c: _kb_clean(v[c]) for c in v.columns}
    if isinstance(v, dict):
        return {str(k): _kb_clean(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_kb_clean(x) for x in v]
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (float, np.floating)):
        f = float(v)
        return None if math.isnan(f) or math.isinf(f) else f
    if isinstance(v, (int, str, bool)) or v is None:
        return v
    return str(v)

def _kb_run(code, params_json):
    out = io.StringIO()
    old = sys.stdout
    sys.stdout = out
    g = {'P': json.loads(params_json), 'pd': pd, 'np': np}
    g.update(_kb_frames)
    try:
        exec(compile(code, '实验代码', 'exec'), g)
    finally:
        sys.stdout = old
    return json.dumps({'result': _kb_clean(g.get('result', {})), 'stdout': out.getvalue()[-4000:]}, ensure_ascii=False)

_kb_frames = {}
def _kb_load(name, path):
    _kb_frames[name] = pd.read_csv(path, index_col=0, parse_dates=True)
`;

const post = (m) => self.postMessage(m);

async function boot(indexURL, id) {
  if (py) return py;
  if (!booting) {
    booting = (async () => {
      post({ type: 'stage', id, stage: 'engine' });
      importScripts(indexURL + 'pyodide.js');
      const p = await self.loadPyodide({ indexURL });
      post({ type: 'stage', id, stage: 'packages' });
      await p.loadPackage(['numpy', 'pandas']);
      await p.runPythonAsync(HARNESS);
      py = p;
      return p;
    })();
    booting.catch(() => { booting = null; });
  }
  return booting;
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type !== 'run') return;
  const id = m.id;
  try {
    const p = await boot(m.indexURL, id);
    for (const d of m.data || []) {
      if (loaded.has(d.path)) continue;
      post({ type: 'stage', id, stage: 'data' });
      const r = await fetch(d.url);
      if (!r.ok) throw new Error(`数据文件下载失败（HTTP ${r.status}）`);
      const text = await r.text();
      try { p.FS.mkdir('/data'); } catch (err) { /* 已存在 */ }
      p.FS.writeFile(d.path, text);
      const ld = p.globals.get('_kb_load'); ld(d.name, d.path); ld.destroy();
      loaded.add(d.path);
    }
    post({ type: 'stage', id, stage: 'run' });
    const t0 = performance.now();
    const fn = p.globals.get('_kb_run');
    const json = fn(String(m.code || ''), JSON.stringify(m.params || {}));
    fn.destroy();
    const out = JSON.parse(json);
    post({ type: 'done', id, ms: Math.round(performance.now() - t0), result: out.result, stdout: out.stdout });
  } catch (err) {
    post({ type: 'error', id, message: String((err && err.message) || err) });
  }
};
