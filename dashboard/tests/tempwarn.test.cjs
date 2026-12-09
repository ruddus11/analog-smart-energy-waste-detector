'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');

// ---------- Client policy (vm harness, synthetic data, fake clock) ----------
function client({ search = '', apiReply, mode = 'live', rows = [], hour = 20 } = {}) {
  const elements = new Map();
  const charts = new Map();
  const requests = [];
  const intervals = [];
  const state = { rows, now: Date.parse(`2026-11-24T${String(hour).padStart(2, '0')}:00:00+09:00`) }; // KST clock
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(state.now); }
    static now() { return state.now; }
  }
  const make = () => ({ dataset: {}, style: {}, events: {}, children: [],
    addEventListener(n, f) { this.events[n] = f; }, append() {}, appendChild() {},
    replaceChildren(...a) { this.children = a; }, setAttribute() {}, removeAttribute() {}, click() {}, remove() {}, classList: { toggle() {} } });
  const el = (id) => { if (!elements.has(id)) elements.set(id, Object.assign(make(), { id })); return elements.get(id); };
  class Chart { static defaults = { font: {} }; constructor(c, cfg) { Object.assign(this, cfg); charts.set(c.id, this); } update() {} }
  const document = { getElementById: el, querySelectorAll: () => [], createElement: make, createDocumentFragment: make, documentElement: make(), body: make() };
  const settings = mode === 'demo' ? '{}' : `{"channelId":"101","mode":"${mode}"}`;
  const ctx = vm.createContext({
    document, window: { Chart }, Chart, URL, URLSearchParams, AbortController, Blob, Date: FakeDate,
    location: { search }, localStorage: { getItem: () => settings },
    setInterval: (f) => { intervals.push(f); return 0; }, clearInterval() {}, setTimeout: (t) => t(),
    fetch: async (url, options = {}) => {
      requests.push({ url: String(url), options });
      if (String(url) === '/api/telegram-alert') {
        if (apiReply === 'throw') throw new TypeError('offline');
        if (apiReply === 'badjson') return { ok: false, status: 500, json: async () => { throw new Error('x'); } };
        const r = apiReply || { status: 200, body: { ok: true } };
        return { ok: r.status < 300, status: r.status, json: async () => r.body };
      }
      return { ok: true, json: async () => ({ feeds: state.rows.map(([off, ldr, temp], i) => ({
        created_at: new Date(state.now + off * 1000).toISOString(), entry_id: i + 1, field2: String(ldr), field1: temp })) }) };
    },
  });
  for (const p of ['../tapo-reference.js', '../cost-summary.js', '../app.js']) vm.runInContext(source(p), ctx);
  const poll = async () => { for (const f of intervals) f(); await drain(); };
  return { el, charts, requests, state, poll };
}
const drain = () => new Promise((r) => setImmediate(r));
const posts = (c) => c.requests.filter((r) => r.url === '/api/telegram-alert');
const text = (c, id) => c.el(id).children.map((x) => x.textContent ?? x).join('');
const rowsT = (t) => [[-40, 100, t], [-20, 100, t], [0, 100, t]];

test('temp >= 24 shows pink banner with the value', async () => {
  const c = client({ rows: rowsT('24.3'), hour: 12 });
  await drain();
  assert.equal(c.el('tempWarnBanner').hidden, false);
  assert.match(c.el('tempWarnValue').textContent, /24\.3/);
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(posts(c).length, 0);
});

test('exactly 24 shows; 23.9 hides', async () => {
  let c = client({ rows: rowsT('24'), hour: 12 });
  await drain();
  assert.equal(c.el('tempWarnBanner').hidden, false);
  c = client({ rows: rowsT('23.9'), hour: 12 });
  await drain();
  assert.equal(c.el('tempWarnBanner').hidden, true);
});

test('missing, empty or non-numeric temp hides the banner', async () => {
  for (const t of ['', undefined, null, 'abc']) {
    const c = client({ rows: rowsT(t), hour: 12 });
    await drain();
    assert.equal(c.el('tempWarnBanner').hidden, true, String(t));
  }
});

test('crossing: >= 24 shows, then < 24 clears', async () => {
  const c = client({ rows: rowsT('25.1'), hour: 12 });
  await drain();
  assert.equal(c.el('tempWarnBanner').hidden, false);
  c.state.now += 20000; c.state.rows = [[-20, 100, '25.1'], [0, 100, '23.5']];
  await c.poll();
  assert.equal(c.el('tempWarnBanner').hidden, true);
  c.state.now += 20000; c.state.rows = [[-20, 100, '23.5'], [0, 100, '24.8']];
  await c.poll();
  assert.equal(c.el('tempWarnBanner').hidden, false);
  assert.match(c.el('tempWarnValue').textContent, /24\.8/);
});

test('temperature warning never POSTs to telegram (live, demo, sim, after-hours)', async () => {
  const cases = [
    client({ rows: rowsT('30'), hour: 12 }),
    client({ rows: rowsT('30'), hour: 12, search: '?sim=1' }),
    client({ rows: rowsT('30'), hour: 12, search: '?simulate=after-hours' }),
    client({ mode: 'demo', hour: 12 }),
    client({ mode: 'demo', hour: 12, search: '?sim=1' }),
  ];
  for (const c of cases) { await drain(); assert.equal(posts(c).length, 0); }
});

test('after-hours ON with hot temp: both banners, one Telegram post (existing policy)', async () => {
  const c = client({ rows: [[-40, 900, '25'], [-20, 900, '25'], [0, 900, '25']] });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.equal(c.el('tempWarnBanner').hidden, false);
  assert.equal(posts(c).length, 1);
});

test('static: pink banner exists in html, app has no temp-specific telegram call', () => {
  assert.match(source('../index.html'), /id="tempWarnBanner"[^>]*\bhidden\b/);
  const app = source('../app.js');
  const fn = app.slice(app.indexOf('function renderTempWarn'), app.indexOf('function renderBanner'));
  assert.doesNotMatch(fn, /telegram|postTelegram|fetch/i);
});
