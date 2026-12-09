'use strict';
// "Still on/off" heartbeat entries in the event log, observed through the CSV export.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');
const drain = () => new Promise((r) => setImmediate(r));
const at = (hms) => Date.parse(`2026-11-24T${hms}+09:00`);

// rows are [epochMs, ldr, temp?]; "now" is independent of the data timestamps.
async function events({ rows, now = at('12:00:00'), lang = 'both' }) {
  const elements = new Map();
  const blobs = [];
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  class FakeBlob { constructor(parts) { blobs.push(parts.join('')); } }
  class FakeURL extends URL {}
  FakeURL.createObjectURL = () => 'blob:test';
  FakeURL.revokeObjectURL = () => {};
  const make = () => ({ dataset: {}, style: {}, events: {}, children: [],
    addEventListener(n, f) { this.events[n] = f; }, append() {}, appendChild() {},
    replaceChildren(...a) { this.children = a; }, setAttribute() {}, removeAttribute() {}, click() {}, remove() {}, classList: { toggle() {} } });
  const el = (id) => { if (!elements.has(id)) elements.set(id, Object.assign(make(), { id })); return elements.get(id); };
  class Chart { static defaults = { font: {} }; constructor(c, cfg) { Object.assign(this, cfg); } update() {} }
  const document = { getElementById: el, querySelectorAll: () => [], createElement: make, createDocumentFragment: make, documentElement: make(), body: make() };
  const settings = JSON.stringify({ channelId: '101', mode: 'live', count: 600, lang });
  const ctx = vm.createContext({
    document, window: { Chart }, Chart, URL: FakeURL, URLSearchParams, AbortController, Blob: FakeBlob, Date: FakeDate,
    location: { search: '' }, localStorage: { getItem: () => settings, setItem() {} },
    setInterval() { return 0; }, clearInterval() {}, setTimeout: (f) => f(),
    fetch: async (url) => {
      if (String(url).startsWith('/api/')) return { ok: true, status: 200, json: async () => ({ ok: true, configured: false }) };
      return { ok: true, json: async () => ({ feeds: rows.map(([t, ldr, temp = '22'], i) => ({
        created_at: new Date(t).toISOString(), entry_id: i + 1, field1: temp, field2: String(ldr) })) }) };
    },
  });
  for (const p of ['../tapo-reference.js', '../cost-summary.js', '../app.js']) vm.runInContext(source(p), ctx);
  await drain();
  el('exportCsv').events.click();
  const csv = blobs[0].split('\r\n');
  const head = csv.findIndex((l) => l.includes('time_kst,time_iso'));
  const header = csv[head].split(',');
  const body = csv.slice(head + 1);
  // Cells containing commas are quoted by csvCell.
  const cells = (l) => l.match(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, ''));
  return body.filter(Boolean).map((l) => {
    const c = cells(l);
    return Object.fromEntries(header.map((h, i) => [h, c[i]]));
  }).reverse(); // oldest first
}
// n samples every 20 s from start
const run = (start, n, ldr) => Array.from({ length: n }, (_, i) => [at(start) + i * 20000, ldr]);
const beats = (list) => list.filter((e) => e.event.startsWith('pc_still_'));
const times = (list) => list.map((e) => e.time_kst.slice(11, 19));

test('30 min of ON data at 20 s gives one heartbeat per aligned 5 min bucket', async () => {
  const list = await events({ rows: run('10:00:00', 91, 900) }); // 10:00:00 .. 10:30:00
  assert.deepEqual(times(beats(list)), ['10:05:00', '10:10:00', '10:15:00', '10:20:00', '10:25:00', '10:30:00']);
  assert.ok(beats(list).every((e) => e.event === 'pc_still_on'));
});

test('buckets follow data timestamps, not the wall clock', async () => {
  const rows = run('10:02:10', 30, 900); // 10:02:10 .. 10:11:50
  const a = beats(await events({ rows, now: at('10:12:00') }));
  const b = beats(await events({ rows, now: at('17:33:33') }));
  assert.deepEqual(times(a), ['10:05:10', '10:10:10']);
  assert.deepEqual(times(b), times(a));
});

test('OFF stretch gives stillOff, with Korean and English text', async () => {
  const [off] = beats(await events({ rows: run('10:04:40', 3, 100) }));
  assert.equal(off.event, 'pc_still_off');
  assert.equal(off.type_ko, 'PC 꺼짐');
  assert.equal(off.type_en, 'PC OFF');
  assert.equal(off.detail_ko, 'PC OFF 유지 · LDR 100 · entry #2');
  assert.equal(off.detail_en, 'PC OFF (still off) · LDR 100 · entry #2');
});

test('ON heartbeat text in both languages and in single-language exports', async () => {
  const rows = run('10:04:40', 3, 1234);
  const [on] = beats(await events({ rows }));
  assert.equal(on.event, 'pc_still_on');
  assert.equal(on.type_ko, 'PC 켜짐');
  assert.equal(on.type_en, 'PC ON');
  assert.equal(on.detail_ko, 'PC ON 유지 · LDR 1,234 · entry #2');
  assert.equal(on.detail_en, 'PC ON (still on) · LDR 1,234 · entry #2');
  const [en] = beats(await events({ rows, lang: 'en' }));
  assert.equal(en.detail_en, on.detail_en);
  assert.equal(en.detail_ko, undefined);
});

test('a state change on a bucket boundary emits only the change event', async () => {
  const rows = [...run('10:04:00', 3, 100), ...run('10:05:00', 3, 900), ...run('10:10:00', 2, 100)];
  const list = await events({ rows });
  assert.deepEqual(list.map((e) => e.event), ['pc_on', 'pc_off']);
});

test('a data gap yields a single heartbeat, no backfill', async () => {
  const rows = [...run('10:00:00', 3, 900), ...run('10:47:00', 3, 900)];
  assert.deepEqual(times(beats(await events({ rows }))), ['10:47:00']);
});

test('existing on/off/missing/alert events keep their codes and text', async () => {
  const rows = [[at('20:04:20'), 100], [at('20:04:40'), 900, ''], [at('20:05:00'), 900], [at('20:05:20'), 100]];
  const list = await events({ rows, now: at('20:05:30') });
  assert.deepEqual(list.map((e) => e.event), ['pc_on', 'missing_temperature', 'after_hours_alert', 'pc_still_on', 'pc_off']);
  assert.equal(list[0].detail_en, 'LDR 900 reached 350+ · entry #2');
  assert.equal(list[0].detail_ko, 'LDR 900, 350 이상으로 올라감 · entry #2');
  assert.equal(list[1].detail_en, 'field1 empty, DS18B20 not found · entry #2');
  assert.equal(list[4].detail_en, 'LDR 100 fell to 250 or below · entry #4');
});
