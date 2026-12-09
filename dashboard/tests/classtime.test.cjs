const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');
const drain = () => new Promise((r) => setImmediate(r));

// vm harness with a KST fake clock and a recording localStorage. Live mode, synthetic rows, no network.
function client({ kstTime = '12:00:00', stored, ldr = 900 } = {}) {
  const elements = new Map();
  const requests = [];
  const store = { v: stored ?? '{"channelId":"101","mode":"live"}' };
  const state = { now: Date.parse(`2026-11-24T${kstTime}+09:00`) };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(state.now); }
    static now() { return state.now; }
  }
  const make = () => ({ dataset: {}, style: {}, events: {}, children: [], attrs: {},
    addEventListener(n, f) { this.events[n] = f; }, append() {}, appendChild() {},
    replaceChildren(...a) { this.children = a; },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    click() {}, remove() {}, focus() { this.focused = true; }, classList: { toggle() {} } });
  const el = (id) => { if (!elements.has(id)) elements.set(id, Object.assign(make(), { id })); return elements.get(id); };
  class Chart { static defaults = { font: {} }; constructor(c, cfg) { Object.assign(this, cfg); } update() {} }
  const document = { getElementById: el, querySelectorAll: () => [], createElement: make, createDocumentFragment: make, documentElement: make(), body: make() };
  const ctx = vm.createContext({
    document, window: { Chart }, Chart, URL, URLSearchParams, AbortController, Blob, Date: FakeDate,
    location: { search: '' }, localStorage: { getItem: () => store.v, setItem: (k, v) => { store.v = v; } },
    setInterval() { return 0; }, clearInterval() {}, setTimeout: (t) => t(),
    fetch: async (url) => {
      requests.push(String(url));
      if (String(url) === '/api/telegram-status') return { ok: true, status: 200, json: async () => ({ ok: true, configured: false }) };
      if (String(url) === '/api/telegram-alert') return { ok: true, status: 200, json: async () => ({ ok: true }) };
      return { ok: true, json: async () => ({ feeds: [-40, -20, 0].map((off, i) => ({
        created_at: new Date(state.now + off * 1000).toISOString(), entry_id: i + 1, field2: String(ldr) })) }) };
    },
  });
  for (const p of ['../tapo-reference.js', '../cost-summary.js', '../app.js']) vm.runInContext(source(p), ctx);
  return { el, store, requests, state, saved: () => JSON.parse(store.v) };
}
const text = (c, id) => c.el(id).children.map((x) => x.textContent ?? x).join('');
const change = (c, id, value) => { const e = c.el(id); e.value = value; e.events.change({ target: e }); };

test('stored HH:MM:SS is normalized to HH:MM on load; unreadable values fall back', async () => {
  let c = client({ stored: '{"channelId":"101","mode":"live","classStart":"08:30:00","classEnd":"17:45:00"}' });
  await drain();
  assert.equal(c.el('mStart').value, '08:30');
  assert.equal(c.el('mEnd').value, '17:45');
  assert.match(text(c, 'siteMeta'), /08:30.17:45/);
  c = client({ stored: '{"classStart":"banana","classEnd":"25:99"}' });
  assert.equal(c.el('mStart').value, '09:00');
  assert.equal(c.el('mEnd').value, '18:00');
});

test('main screen: Safari 09:00:00 style value saves as HH:MM and syncs the dialog fields', async () => {
  const c = client();
  await drain();
  change(c, 'mStart', '10:15:00');
  assert.equal(c.saved().classStart, '10:15');
  assert.equal(c.saved().classEnd, '18:00');
  assert.equal(c.el('sStart').value, '10:15');
  assert.equal(c.el('mStart').value, '10:15');
  assert.match(text(c, 'siteMeta'), /10:15.18:00/);
});

test('main screen: changing the window updates siteMeta and the after-hours judgment immediately', async () => {
  const c = client({ kstTime: '12:00:00' }); // inside 09:00-18:00
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, true);
  change(c, 'mEnd', '11:30'); // 12:00 is now outside class
  assert.equal(c.saved().classEnd, '11:30');
  assert.match(text(c, 'siteMeta'), /09:00.11:30/);
  assert.equal(c.el('afterHoursBanner').hidden, false);
  change(c, 'mEnd', '12:30:00'); // inside again
  assert.equal(c.saved().classEnd, '12:30');
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(c.requests.filter((u) => u === '/api/telegram-alert').length, 1, 'only the real outside-class stretch posted');
});

test('main screen: invalid value is flagged on that field only and is not saved', async () => {
  const c = client();
  await drain();
  const before = c.store.v;
  change(c, 'mEnd', '');
  assert.equal(c.store.v, before);
  assert.equal(c.el('mEnd').attrs['aria-invalid'], 'true');
  assert.equal(c.el('mEndErr').hidden, false);
  assert.equal(c.el('mStart').attrs['aria-invalid'], undefined);
  assert.equal(c.el('mStartErr').hidden, true);
  change(c, 'mEnd', '17:00');
  assert.equal(c.el('mEnd').attrs['aria-invalid'], undefined);
  assert.equal(c.el('mEndErr').hidden, true);
});

test('settings dialog: HH:MM:SS saves normalized, invalid time blocks save without reverting', async () => {
  const c = client();
  await drain();
  const form = c.el('settingsForm');
  const submit = () => { let prevented = false; form.events.submit({ preventDefault() { prevented = true; } }); return prevented; };
  let closed = 0;
  c.el('settingsDialog').close = () => { closed++; };
  const base = { sChannel: '101', sKey: '', sPoll: '20', sThreshold: '300', sHyst: '50', sWatts: '65', sRate: '110.8', sCostOff: '2000' };
  Object.entries(base).forEach(([id, v]) => { c.el(id).value = v; });
  c.el('sStart').value = '09:00:00'; c.el('sEnd').value = '17:30:00';
  submit();
  assert.equal(closed, 1);
  assert.equal(c.saved().classStart, '09:00');
  assert.equal(c.saved().classEnd, '17:30');
  assert.equal(c.el('mEnd').value, '17:30');
  const before = c.store.v;
  c.el('sStart').value = '9am'; c.el('sEnd').value = '17:30';
  submit();
  assert.equal(closed, 1, 'dialog stays open');
  assert.equal(c.store.v, before, 'nothing saved');
  assert.equal(c.el('sStart').attrs['aria-invalid'], 'true');
  assert.equal(c.el('sStartErr').hidden, false);
  assert.equal(c.el('sEnd').attrs['aria-invalid'], undefined);
  assert.equal(c.el('sStart').value, '9am', 'user input is not replaced with the default');
});

test('class-time judgment follows KST, not host time (fixed UTC instants)', async () => {
  // 01:00 UTC = 10:00 KST inside class; 11:00 UTC = 20:00 KST outside. A UTC host would get both wrong.
  let c = client({ kstTime: '10:00:00' });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, true);
  c = client({ kstTime: '20:00:00' });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.equal(new Date('2026-11-24T01:00:00Z').getTime(), Date.parse('2026-11-24T10:00:00+09:00'));
});

test('main-screen control and settings share one storage key (no new storage)', () => {
  const src = source('../app.js');
  assert.equal((src.match(/localStorage\.setItem/g) || []).length, 1);
});
