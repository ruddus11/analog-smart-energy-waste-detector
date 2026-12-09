((root) => {
  'use strict';
  const gapMs = 60_000;
  const zone = 9 * 3600_000;
  const kst = (t) => new Date(t + zone).toISOString();
  const numeric = (s) => /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(s) && Number.isFinite(Number(s)) ? Number(s) : null;
  const adc = (s) => { const n = numeric(s); return Number.isInteger(n) && n >= 0 && n <= 4095 ? n : null; };

  function columns(line) {
    const out = [];
    let value = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"' && quoted && line[i + 1] === '"') { value += c; i++; }
      else if (c === '"') quoted = !quoted;
      else if (c === ',' && !quoted) { out.push(value.trim()); value = ''; }
      else value += c;
    }
    if (quoted) throw new Error('format');
    out.push(value.trim());
    return out;
  }

  function parse(csv) {
    const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((s) => s.trim());
    const header = columns(lines.shift() || '').map((s) => s.toLowerCase());
    const needed = ['created_at', 'entry_id', 'field1', 'field2', 'field3', 'field4'];
    const indices = needed.map((k) => header.indexOf(k));
    if (indices.includes(-1) || new Set(header).size !== header.length) throw new Error('format');
    const seen = new Set();
    const rows = [];
    let skipped = 0;
    for (const line of lines) {
      const c = columns(line);
      const [time, id, temp, light, sound, raw4] = indices.map((i) => c[i] ?? '');
      const t = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(time) ? Date.parse(time) : NaN;
      if (c.length !== header.length || !Number.isFinite(t) || !id || seen.has(t)) { skipped++; continue; }
      seen.add(t);
      rows.push({t,temp:numeric(temp), light:adc(light), sound:adc(sound), raw4:numeric(raw4)});
    }
    rows.sort((a,b) => a.t-b.t);
    if (!rows.length) throw new Error('empty');
    const days = new Map();
    for (const row of rows) {
      const date = kst(row.t).slice(0,10);
      if (!days.has(date)) days.set(date, []);
      days.get(date).push(row);
    }
    const valid = rows.map(r=>r.temp).filter(x=>x!==null);
    const observedMs = [...days.values()].reduce((sum,day) => sum + day.reduce((s,r,i) => {
      const gap = i ? r.t-day[i-1].t : 0;
      return s + (gap <= gapMs ? gap : 0);
    }, 0),0);
    return { rows, days, skipped, mean: valid.length ? valid.reduce((a,b)=>a+b,0)/valid.length : null, observedMs };
  }

  const api = {parse,kst,gapMs};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ReplayData = api;
})(globalThis);
