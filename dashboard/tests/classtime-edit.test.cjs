'use strict';
// Class hours editor on the main screen: placement, input/change/blur saving, mid-edit guard.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');
const drain = () => new Promise((r) => setImmediate(r));

function client({ kstTime = '12:00:00' } = {}) {
  const elements = new Map();
  const intervals = [];
  const store = { v: '{"channelId":"101","mode":"live"}' };
  const state = { now: Date.parse(`2026-11-24T${kstTime}+09:00`), active: null };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(state.now); }
    static now() { return state.now; }
  }
  const make = () => ({ dataset: {}, style: {}, events: {}, children: [], attrs: {},
    addEventListener(n, f) { this.events[n] = f; }, append() {}, appendChild() {},
    replaceChildren(...a) { this.children = a; },
    setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    click() {}, remove() {}, focus() {}, classList: { toggle() {} } });
  const el = (id) => { if (!elements.has(id)) elements.set(id, Object.assign(make(), { id })); return elements.get(id); };
  class Chart { static defaults = { font: {} }; constructor(c, cfg) { Object.assign(this, cfg); } update() {} }
  const document = { get activeElement() { return state.active; }, getElementById: el, querySelectorAll: () => [],
    createElement: make, createDocumentFragment: make, documentElement: make(), body: make() };
  const ctx = vm.createContext({
    document, window: { Chart }, Chart, URL, URLSearchParams, AbortController, Blob, Date: FakeDate,
    location: { search: '' }, localStorage: { getItem: () => store.v, setItem: (k, v) => { store.v = v; } },
    setInterval: (f) => { intervals.push(f); return 0; }, clearInterval() {}, setTimeout: (t) => t(),
    fetch: async (url) => {
      if (String(url) === '/api/telegram-status') return { ok: true, status: 200, json: async () => ({ ok: true, configured: false }) };
      if (String(url) === '/api/telegram-alert') return { ok: true, status: 200, json: async () => ({ ok: true }) };
      return { ok: true, json: async () => ({ feeds: [-40, -20, 0].map((off, i) => ({
        created_at: new Date(state.now + off * 1000).toISOString(), entry_id: i + 1, field2: '900' })) }) };
    },
  });
  for (const p of ['../tapo-reference.js', '../cost-summary.js', '../app.js']) vm.runInContext(source(p), ctx);
  return { el, store, state, intervals, focus: (id) => { state.active = id ? el(id) : null; }, saved: () => JSON.parse(store.v) };
}
const text = (c, id) => c.el(id).children.map((x) => x.textContent ?? x).join('');
const fire = (c, id, type, value) => { const e = c.el(id); if (value !== undefined) e.value = value; e.events[type]({ type, target: e }); };

test('class-time inputs live in .statusline (not .judgment), are type=time; siteMeta is not the only display', () => {
  const html = source('../index.html');
  const status = /<div class="statusline"[^>]*>([\s\S]*?)\n    <section class="tempwarn"/.exec(html)[1];
  const judgment = /<div class="judgment"[\s\S]*?<div class="tl"/.exec(html)[0];
  for (const id of ['classTime', 'mStart', 'mEnd', 'mStartErr', 'mEndErr']) {
    assert.match(status, new RegExp(`id="${id}"`));
    assert.doesNotMatch(judgment, new RegExp(`id="${id}"`));
  }
  assert.match(status, /<input id="mStart"[^>]*type="time"/);
  assert.match(status, /<input id="mEnd"[^>]*type="time"/);
  assert.match(status, /for="mStart"/);
  assert.match(status, /KST/);
  assert.match(judgment, /id="siteMeta"/);
});

test('input event with a valid value saves, updates siteMeta, judgment and banner', async () => {
  const c = client({ kstTime: '12:00:00' });
  await drain();
  c.focus('mEnd');
  fire(c, 'mEnd', 'input', '11:30');
  assert.equal(c.saved().classEnd, '11:30');
  assert.match(text(c, 'siteMeta'), /09:00.11:30/);
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.equal(c.el('judgment').dataset.tone, 'bad');
  assert.equal(c.el('sEnd').value, '11:30');
  assert.equal(c.el('mEnd').value, '11:30');
});

test('change and blur also save; blur normalizes the displayed value', async () => {
  const c = client();
  await drain();
  c.focus('mStart');
  fire(c, 'mStart', 'change', '08:00');
  assert.equal(c.saved().classStart, '08:00');
  c.focus('mEnd');
  c.el('mEnd').value = '17:10:00';
  c.focus(null);
  fire(c, 'mEnd', 'blur');
  assert.equal(c.saved().classEnd, '17:10');
  assert.equal(c.el('mEnd').value, '17:10');
  assert.equal(c.el('mStart').value, '08:00');
  assert.match(text(c, 'siteMeta'), /08:00.17:10/);
});

test('Safari HH:MM:SS on input saves as HH:MM', async () => {
  const c = client();
  await drain();
  fire(c, 'mStart', 'input', '10:15:00');
  assert.equal(c.saved().classStart, '10:15');
});

test('invalid value flags only that field on change/blur, is not saved or reverted; input skips quietly', async () => {
  const c = client();
  await drain();
  const before = c.store.v;
  c.focus('mEnd');
  fire(c, 'mEnd', 'input', '');
  assert.equal(c.el('mEnd').attrs['aria-invalid'], undefined);
  fire(c, 'mEnd', 'change', '');
  c.focus(null);
  fire(c, 'mEnd', 'blur');
  assert.equal(c.store.v, before);
  assert.equal(c.el('mEnd').attrs['aria-invalid'], 'true');
  assert.equal(c.el('mEndErr').hidden, false);
  assert.equal(c.el('mStart').attrs['aria-invalid'], undefined);
  assert.equal(c.el('mEnd').value, '');
});

test('mid-edit fields survive render, poll and the 5 s interval; flag stays', async () => {
  const c = client();
  await drain();
  c.focus('mStart');
  c.el('mStart').value = '1'; // focused, partial
  c.el('mEnd').value = '';
  fire(c, 'mEnd', 'change', ''); // unfocused, invalid, flagged
  c.state.now += 25000;
  for (const f of c.intervals) f(); // pollLive and the 5 s refresh
  await drain();
  c.el('simToggle').events.change({ target: { checked: false } }); // full render()
  await drain();
  assert.equal(c.el('mStart').value, '1');
  assert.equal(c.el('mEnd').value, '');
  assert.equal(c.el('mEnd').attrs['aria-invalid'], 'true');
  assert.equal(c.el('mEndErr').hidden, false);
  // committing valid values releases both fields
  c.focus(null);
  fire(c, 'mStart', 'blur', '09:30');
  fire(c, 'mEnd', 'change', '18:00');
  assert.equal(c.el('mStart').value, '09:30');
  assert.equal(c.el('mEnd').attrs['aria-invalid'], undefined);
});

test('an unfocused field that equals the saved value is synced by render (guard is not a freeze)', async () => {
  const c = client();
  await drain();
  c.el('mStart').value = '09:00';
  c.el('simToggle').events.change({ target: { checked: false } });
  assert.equal(c.el('mStart').value, '09:00');
});

test('explicit dialog Save syncs main fields even when one was mid-edit', async () => {
  const c = client();
  await drain();
  c.el('mStart').value = '1';
  c.el('settingsDialog').close = () => {};
  Object.entries({ sChannel: '101', sKey: '', sPoll: '20', sThreshold: '300', sHyst: '50', sWatts: '65', sRate: '110.8', sCostOff: '2000', sStart: '10:00', sEnd: '17:00' })
    .forEach(([id, v]) => { c.el(id).value = v; });
  c.el('settingsForm').events.submit({ preventDefault() {} });
  assert.equal(c.el('mStart').value, '10:00');
  assert.equal(c.el('mEnd').value, '17:00');
});
