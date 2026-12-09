'use strict';
// ON time restarts after an upload hole the UI treated as stale (staleMs = 120 s at the default poll).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');
const drain = () => new Promise((r) => setImmediate(r));

function client({ rows = [], hour = 20, settings = '{"channelId":"101","mode":"live"}' } = {}) {
  const elements = new Map();
  const requests = [];
  const intervals = [];
  const state = { rows, now: Date.parse(`2026-11-24T${String(hour).padStart(2, '0')}:00:00+09:00`) };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(state.now); }
    static now() { return state.now; }
  }
  const make = () => ({ dataset: {}, style: {}, events: {}, children: [],
    addEventListener(n, f) { this.events[n] = f; }, append() {}, appendChild() {},
    replaceChildren(...a) { this.children = a; }, setAttribute() {}, removeAttribute() {}, click() {}, remove() {}, classList: { toggle() {} } });
  const el = (id) => { if (!elements.has(id)) elements.set(id, Object.assign(make(), { id })); return elements.get(id); };
  class Chart { static defaults = { font: {} }; constructor(c, cfg) { Object.assign(this, cfg); } update() {} }
  const document = { getElementById: el, querySelectorAll: () => [], createElement: make, createDocumentFragment: make, documentElement: make(), body: make() };
  const ctx = vm.createContext({
    document, window: { Chart }, Chart, URL, URLSearchParams, AbortController, Blob, Date: FakeDate,
    location: { search: '' }, localStorage: { getItem: () => settings },
    setInterval: (f) => { intervals.push(f); return 0; }, clearInterval() {}, setTimeout: (t) => t(),
    fetch: async (url, options = {}) => {
      requests.push({ url: String(url), options });
      if (String(url) === '/api/telegram-status') return { ok: true, status: 200, json: async () => ({ ok: true, configured: false }) };
      if (String(url) === '/api/telegram-alert') return { ok: true, status: 200, json: async () => ({ ok: true }) };
      return { ok: true, json: async () => ({ feeds: state.rows.map(([off, ldr], i) => ({
        created_at: new Date(state.now + off * 1000).toISOString(), entry_id: i + 1, field2: String(ldr) })) }) };
    },
  });
  for (const p of ['../tapo-reference.js', '../cost-summary.js', '../app.js']) vm.runInContext(source(p), ctx);
  const poll = async () => { for (const f of intervals) f(); await drain(); };
  return { el, requests, state, poll };
}
const posts = (c) => c.requests.filter((r) => r.url === '/api/telegram-alert');
const text = (c, id) => c.el(id).children.map((x) => x.textContent ?? x).join('');

// Rows are [offsetSeconds, ldr] relative to "now". Start: ON for 10 min, last sample 10 s ago.
const BASE = Array.from({ length: 31 }, (_, i) => [-600 + i * 20 - 20, 900]); // -620 .. -20

test('(a) 3 min hole while ON: KPI shows OFF during it; resumed ON counts from the new sample; one telegram', async () => {
  const c = client({ rows: BASE });
  await drain();
  assert.equal(posts(c).length, 1);
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 10);

  c.state.now += 200000; // 200 s with no upload (> 120 s stale, < 5 min)
  c.state.rows = BASE.map(([o, l]) => [o - 200, l]);
  await c.poll();
  assert.equal(c.el('pcState').textContent, 'OFF');
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(posts(c).length, 1);

  // uploads resume, still ON: new sample 200 s after the previous one
  c.state.rows = [...BASE.map(([o, l]) => [o - 200, l]), [0, 900]];
  await c.poll();
  assert.equal(c.el('pcState').textContent, 'ON');
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.match(text(c, 'pcDuration'), /1분 미만|under 1 min/);
  assert.doesNotMatch(text(c, 'pcDuration'), /10분|11분|13분/);
  assert.equal(posts(c).length, 1, 'no second telegram');

  // a few polls later the clock counts from the new sample
  c.state.now += 180000;
  c.state.rows = [...c.state.rows.map(([o, l]) => [o - 180, l]), [-120, 900], [-60, 900], [0, 900]];
  await c.poll();
  assert.equal(posts(c).length, 1);
  assert.match(text(c, 'pcDuration'), /3분|3 min/);
});

test('(b) 90 s gap (under staleMs) keeps the stretch from the old start', async () => {
  const rows = [[-600, 900], [-580, 900], [-560, 900], [-470, 900], [-450, 900], [0, 900]];
  const c = client({ rows: [...rows.slice(0, 3), [-470, 900], [-380, 900], [-290, 900], [-200, 900], [-110, 900], [-20, 900]] });
  await drain();
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 10);
  assert.doesNotMatch(text(c, 'pcDuration'), /^켜진 지 0분/);
});

test('(b2) gap of exactly staleMs does not cut; one second more does', async () => {
  let c = client({ rows: [[-600, 900], [-480, 900], [-360, 900], [-240, 900], [-120, 900], [0, 900]] });
  await drain();
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 10);
  c = client({ rows: [[-605, 900], [-484, 900], [-363, 900], [-242, 900], [-121, 900], [0, 900]] }); // 121 s steps
  await drain();
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 0);
});

test('(b3) a 5 min cut still applies when the poll interval makes staleMs larger', async () => {
  const c = client({ settings: '{"channelId":"101","mode":"live","pollSec":120}', // staleMs = 360 s
    rows: [[-1200, 900], [-1180, 900], [-1160, 900], [-1140, 900], [0, 900]] }); // 19 min hole
  await drain();
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 0);
});

test('(c) real LDR OFF (<=250) then ON starts a new stretch; telegram once per stretch', async () => {
  const c = client({ rows: [[-300, 900], [-280, 900], [-260, 900], [-240, 200], ...Array.from({ length: 12 }, (_, i) => [-220 + i * 20, 900])] });
  await drain();
  assert.equal(posts(c).length, 1);
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 3); // counts from the first ON sample after the OFF (-220 s)
  await c.poll();
  assert.equal(posts(c).length, 1);
  // real OFF clears the flag, next ON stretch alerts again
  c.state.now += 20000;
  c.state.rows = [...c.state.rows.map(([o, l]) => [o - 20, l]), [0, 100]];
  await c.poll();
  c.state.now += 20000;
  c.state.rows = [...c.state.rows.map(([o, l]) => [o - 20, l]), [0, 900]];
  await c.poll();
  assert.equal(posts(c).length, 2);
});
