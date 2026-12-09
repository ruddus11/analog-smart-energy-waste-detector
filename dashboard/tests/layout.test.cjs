'use strict';
// Layout, palette, hero timeline, alert list and screenshot-hook tests (vm harness, synthetic data, fake clock).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');

function client({ search = '', mode = 'live', rows = [], hour = 20, apiReply } = {}) {
  const elements = new Map();
  const requests = [];
  const intervals = [];
  const state = { rows, now: Date.parse(`2026-11-24T${String(hour).padStart(2, '0')}:00:00+09:00`) };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(state.now); }
    static now() { return state.now; }
  }
  const make = () => ({ dataset: {}, style: {}, events: {}, children: [], attrs: {},
    addEventListener(n, f) { this.events[n] = f; }, append() {}, appendChild() {},
    replaceChildren(...a) { this.children = a; }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; },
    click() {}, remove() {}, focus() {}, classList: { toggle() {} } });
  const el = (id) => { if (!elements.has(id)) elements.set(id, Object.assign(make(), { id })); return elements.get(id); };
  const filterBtns = ['active', 'all'].map((v) => Object.assign(make(), { dataset: { alertFilter: v } }));
  class Chart { static defaults = { font: {} }; constructor(c, cfg) { Object.assign(this, cfg); } update() {} }
  const document = { getElementById: el, querySelectorAll: (sel) => (sel === '[data-alert-filter]' ? filterBtns : []),
    createElement: make, createDocumentFragment: make, documentElement: make(), body: make() };
  const settings = mode === 'demo' ? '{}' : `{"channelId":"101","mode":"${mode}"}`;
  const win = { Chart };
  const ctx = vm.createContext({
    document, window: win, Chart, URL, URLSearchParams, AbortController, Blob, Date: FakeDate,
    location: { search }, localStorage: { getItem: () => settings, setItem() {} },
    setInterval: (f) => { intervals.push(f); return 0; }, clearInterval() {}, setTimeout: (t) => t(),
    fetch: async (url, options = {}) => {
      requests.push({ url: String(url), options });
      if (String(url) === '/api/telegram-alert') {
        const r = apiReply || { status: 200, body: { ok: true } };
        return { ok: r.status < 300, status: r.status, json: async () => r.body };
      }
      return { ok: true, json: async () => ({ feeds: state.rows.map(([off, ldr, temp], i) => ({
        created_at: new Date(state.now + off * 1000).toISOString(), entry_id: i + 1, field2: String(ldr), field1: temp })) }) };
    },
  });
  for (const p of ['../tapo-reference.js', '../cost-summary.js', '../app.js']) vm.runInContext(source(p), ctx);
  const poll = async () => { for (const f of intervals) f(); await drain(); };
  const fire = (id, type, value) => { const e = el(id); if (value !== undefined) e.value = value; e.events[type]({ type, target: e }); };
  return { el, requests, state, poll, fire, view: win.TeamAnalogView, filterBtns };
}
const drain = () => new Promise((r) => setImmediate(r));
const posts = (c) => c.requests.filter((r) => r.url === '/api/telegram-alert');
const text = (c, id) => c.el(id).children.map((x) => x.textContent ?? x).join('');
const items = (c) => c.el('alertsList').children.map((li) => ({ kind: li.dataset.kind, state: li.dataset.state, tg: li.dataset.tg }));
const fresh = (ldr, temp) => [[-40, ldr, temp], [-20, ldr, temp], [0, ldr, temp]];

// ---------- palette and caption ----------
test('no cream or beige colors and no mock caption in styles.css, index.html, app.js', () => {
  const forbidden = ['#fffefb', '#f4f3ee', '#eceae4', '#ecebe5', '#e9e7df', '#dcd9cf', '#fdf3e3', '#f7f6f1', '#b9b6ad', '#7a7465', '#fffbeb',
    '#fffaf0', '#faf7f0', '#f5f5dc', '#fffafc', '#fff7f6', 'ivory', 'beige', 'linen', 'oldlace', 'cream'];
  for (const f of ['../styles.css', '../index.html', '../app.js']) {
    const s = source(f).toLowerCase();
    for (const bad of forbidden) assert.equal(s.includes(bad), false, `${f} contains ${bad}`);
    assert.equal(s.includes('시안'), false, `${f} has the 시안 caption`);
    assert.equal(/mock/.test(s), false, `${f} has a mock caption`);
  }
  assert.match(source('../styles.css'), /--bg:\s*#f2f4f6/);
});

// ---------- structure ----------
test('structure: clock in top bar, class time in .statusline, hero with alerts list, timeline, KPI order', () => {
  const html = source('../index.html');
  const top = /<header class="topbar">([\s\S]*?)<\/header>/.exec(html)[1];
  assert.match(top, /id="kstClock"/);
  assert.match(top, /class="plate"/);
  assert.match(top, /우송대학교 304호 실습실/);
  assert.match(top, /Woosong University Lab Room 304/);
  assert.match(top, /id="simToggle"/);
  assert.match(top, /href="replay.html"/);
  const status = /<div class="statusline"[^>]*>([\s\S]*?)\n    <section class="tempwarn"/.exec(html)[1];
  for (const id of ['mStart', 'mEnd', 'mStartErr', 'mEndErr', 'classTime', 'updatedAt']) assert.match(status, new RegExp(`id="${id}"`));
  const hero = /<section class="hero"[\s\S]*?<\/section>/.exec(html)[0];
  assert.match(hero, /지금 304호는/);
  assert.match(hero, /Room 304 right now/);
  assert.match(hero, /id="alertsList"/);
  assert.match(hero, /id="timeline"/);
  assert.match(hero, /id="tlTrack"/);
  assert.match(hero, /id="siteMeta"/);
  const order = ['kpiPc', 'kpiPower', 'kpiTemp', 'kpiSound', 'kpiTg'].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(order.every((n) => n > 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  // banners come before the hero so they show without scrolling
  assert.ok(html.indexOf('id="afterHoursBanner"') < html.indexOf('class="hero"'));
  assert.ok(html.indexOf('id="tempWarnBanner"') < html.indexOf('class="hero"'));
  assert.ok(html.indexOf('id="statusline"') < html.indexOf('id="tempWarnBanner"'));
});

test('no hard-coded channel id or key in defaults, mock numbers not shipped', () => {
  const app = source('../app.js');
  assert.match(app, /channelId: '',/);
  assert.equal(app.includes('3563581'), false);
  assert.equal(source('../index.html').includes('3563581'), false);
});

test('KST clock ticks from the real clock', async () => {
  const c = client({ mode: 'demo', hour: 10 });
  await drain();
  assert.equal(c.el('kstClock').textContent, '10:00:00 KST');
  c.state.now += 5000;
  await c.poll();
  assert.equal(c.el('kstClock').textContent, '10:00:05 KST');
});

// ---------- timeline helper ----------
const DAY0 = Date.parse('2026-11-24T00:00:00+09:00');
const at = (h, m = 0, s = 0) => DAY0 + ((h * 60 + m) * 60 + s) * 1000;

test('timeline: class window and 교시 count follow classStart/classEnd', () => {
  const c = client({ mode: 'demo' });
  const { buildTimeline } = c.view;
  const base = { rows: [], nowMs: at(10, 42), dayStartMs: DAY0 };
  const a = buildTimeline({ ...base, classStart: '09:00', classEnd: '18:00' });
  assert.equal(a.windows.length, 1);
  assert.equal(a.windows[0].from, 540);
  assert.equal(a.windows[0].to, 1080);
  assert.equal(a.windows[0].left, 12.5);
  assert.equal(a.windows[0].width, 56.25);
  assert.equal(a.periods.length, 9);
  assert.deepEqual(Array.from(a.periods, (p) => p.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(a.periods[0].left, 12.5);
  assert.equal(a.classLabel, '09:00–18:00');
  const b = buildTimeline({ ...base, classStart: '10:00', classEnd: '13:30' });
  assert.equal(b.periods.length, 3);
  assert.equal(b.windows[0].from, 600);
  assert.equal(b.windows[0].to, 810);
  assert.equal(buildTimeline({ ...base, classStart: '09:00', classEnd: '09:45' }).periods.length, 0);
  assert.equal(buildTimeline({ ...base, classStart: '08:00', classEnd: '23:00' }).periods.length, 9); // max 9
  assert.deepEqual(Array.from(a.ticks, (t) => t.label), ['07', '09', '11', '13', '15', '17', '19', '21', '23']);
  assert.equal(a.ticks[0].pct, 0);
  assert.equal(a.ticks[8].pct, 100);
});

test('timeline: PC ON segments from today rows, gaps split, now marker is KST HH:MM', () => {
  const c = client({ mode: 'demo' });
  const { buildTimeline } = c.view;
  const rows = [];
  for (let s = 0; s <= 600; s += 20) rows.push({ t: at(10, 0, s), on: true });          // 10:00-10:10 ON
  for (let s = 0; s <= 120; s += 20) rows.push({ t: at(11, 0, s), on: true });          // hole, then 11:00-11:02
  rows.push({ t: at(11, 3), on: false });
  rows.push({ t: DAY0 - 3600 * 1000, on: true });                                        // yesterday: ignored
  rows.sort((x, y) => x.t - y.t);
  const t = buildTimeline({ classStart: '09:00', classEnd: '18:00', rows, nowMs: at(11, 3), dayStartMs: DAY0, gapMs: 120000 });
  assert.equal(t.segments.length, 2);
  assert.equal(t.segments[0].from, 600);
  assert.ok(t.segments[0].to >= 610 && t.segments[0].to < 611);
  assert.equal(t.segments[1].from, 660);
  assert.equal(t.now.label, '11:03');
  assert.ok(Math.abs(t.now.pct - ((663 - 420) / 960) * 100) < 1e-9);
  // newest sample ON and fresh: segment runs to "now"; stale (older than gapMs): it does not
  const on = [{ t: at(12, 0), on: true }];
  assert.equal(buildTimeline({ classStart: '09:00', classEnd: '18:00', rows: on, nowMs: at(12, 1), dayStartMs: DAY0, gapMs: 120000 }).segments[0].to, 721);
  const stale = buildTimeline({ classStart: '09:00', classEnd: '18:00', rows: on, nowMs: at(12, 30), dayStartMs: DAY0, gapMs: 120000 }).segments[0];
  assert.ok(stale.to < 720.5);
  // outside the 07-23 axis: no marker
  assert.equal(buildTimeline({ classStart: '09:00', classEnd: '18:00', rows: [], nowMs: at(3, 0), dayStartMs: DAY0 }).now, null);
});

test('timeline DOM updates live when the header class-time fields are edited', async () => {
  const c = client({ rows: fresh(100, '22'), hour: 12 });
  await drain();
  const track = c.el('tlTrack');
  assert.equal(track.dataset.window, '09:00–18:00');
  assert.equal(track.dataset.periods, '9');
  assert.equal(track.dataset.now, '12:00');
  assert.equal(track.dataset.segments, '0');
  c.fire('mEnd', 'input', '12:00');
  assert.equal(track.dataset.window, '09:00–12:00');
  assert.equal(track.dataset.periods, '3');
  c.fire('mStart', 'input', '10:00');
  assert.equal(track.dataset.window, '10:00–12:00');
  assert.equal(track.dataset.periods, '2');
  assert.match(text(c, 'tlCap'), /10:00–12:00/);
});

test('timeline shows PC ON rows of the current KST day from the live store', async () => {
  const c = client({ rows: [[-300, 900, '22'], [-280, 900, '22'], [-260, 900, '22'], [0, 900, '22']], hour: 12 });
  await drain();
  assert.ok(Number(c.el('tlTrack').dataset.segments) >= 1);
});

// ---------- alerts list ----------
test('alerts: after-hours waste ACTIVE while the banner shows, telegram flag when sent, 해제 afterwards', async () => {
  const c = client({ rows: fresh(900, '22'), hour: 20 });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['waste', 'active']]);
  assert.equal(items(c)[0].tg, 'yes');
  assert.equal(c.el('alertsEmpty').hidden, true);
  assert.equal(c.el('alertsPanel').dataset.active, '1');
  assert.equal(posts(c).length, 1);
  // class hours start: banner clears, entry is kept as resolved
  c.state.now = Date.parse('2026-11-24T12:00:00+09:00');
  c.state.rows = fresh(900, '22');
  await c.poll();
  c.filterBtns[1].events.click();
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['waste', 'resolved']]);
  assert.equal(c.el('alertsEmpty').hidden, false);
  assert.equal(c.el('alertsPanel').dataset.active, '0');
});

test('alerts: filter active/all, cleared rows only in 전체', async () => {
  const c = client({ rows: fresh(900, '22'), hour: 20 });
  await drain();
  c.state.now = Date.parse('2026-11-24T12:00:00+09:00');
  await c.poll();
  assert.equal(items(c).length, 0);                      // 진행 중 filter: nothing active
  c.filterBtns[1].events.click();
  assert.deepEqual(items(c).map((i) => i.state), ['resolved']);
  c.filterBtns[0].events.click();
  assert.equal(items(c).length, 0);
});

test('alerts: temperature ACTIVE at 24 and above, resolved below, no telegram', async () => {
  const c = client({ rows: fresh(100, '25.1'), hour: 12 });
  await drain();
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['temp', 'active']]);
  assert.equal(c.el('tempWarnBanner').hidden, false);
  assert.equal(c.el('kpiTemp').dataset.tone, 'hot');
  c.state.now += 20000; c.state.rows = [[-20, 100, '25.1'], [0, 100, '23.5']];
  await c.poll();
  c.filterBtns[1].events.click();
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['temp', 'resolved']]);
  assert.equal(c.el('tempWarnBanner').hidden, true);
  assert.equal(posts(c).length, 0);
});

test('alerts: upload stale ACTIVE, KPI PC OFF, status bar amber, resolved when data returns, no telegram', async () => {
  const c = client({ rows: [[-1000, 900, '22'], [-980, 900, '22']], hour: 20 });
  await drain();
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['stale', 'active']]);
  assert.equal(c.el('pcState').textContent, 'OFF');
  assert.equal(c.el('statusbar').dataset.tone, 'warn');
  assert.equal(c.el('statusline').dataset.alert, 'stale');
  assert.match(text(c, 'statusText'), /마지막 업로드 .* 전 · ESP32를 확인하세요/);
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(posts(c).length, 0);
  c.state.now += 20000; c.state.rows = [[-20, 900, '22'], [0, 900, '22']];
  await c.poll();
  c.filterBtns[1].events.click();
  const kinds = items(c).map((i) => `${i.kind}:${i.state}`);
  assert.ok(kinds.includes('stale:resolved'));
});

test('alerts: waste row on the status line is red, and several kinds can be active together', async () => {
  const c = client({ rows: fresh(900, '26'), hour: 20 });
  await drain();
  assert.equal(c.el('statusline').dataset.alert, 'waste');
  const active = items(c).filter((i) => i.state === 'active').map((i) => i.kind).sort();
  assert.deepEqual(active, ['temp', 'waste']);
  assert.equal(c.el('alertsPanel').dataset.active, '2');
});

test('updateAlertLog: caps at 20, drops the oldest resolved, never drops an active entry', () => {
  const { updateAlertLog, ALERT_CAP } = client({ mode: 'demo' }).view;
  assert.equal(ALERT_CAP, 20);
  let log = [];
  let t = 1000;
  for (let i = 0; i < 30; i++) {
    log = updateAlertLog(log, [{ kind: 'temp' }], t += 1000);
    log = updateAlertLog(log, [], t += 1000);
  }
  assert.equal(log.length, 20);
  assert.ok(log.every((e) => e.state === 'resolved'));
  log = updateAlertLog(log, [{ kind: 'waste' }, { kind: 'stale' }], t += 1000);
  assert.equal(log.length, 20);
  assert.equal(log.filter((e) => e.state === 'active').length, 2);
  // one entry per active kind, telegram flag latches and survives resolution
  log = updateAlertLog(log, [{ kind: 'waste', tg: true }, { kind: 'stale' }], t += 1000);
  assert.equal(log.filter((e) => e.state === 'active').length, 2);
  log = updateAlertLog(log, [], t += 1000);
  assert.equal(log.find((e) => e.kind === 'waste').tg, true);
  assert.equal(log.find((e) => e.kind === 'waste').state, 'resolved');
});

// ---------- screenshot hooks ----------
test('?demoTemp=26 in demo mode shows the temperature banner, never posts to telegram', async () => {
  const c = client({ mode: 'demo', hour: 12, search: '?demoTemp=26' });
  await drain();
  assert.equal(c.el('tempWarnBanner').hidden, false);
  assert.match(c.el('tempWarnValue').textContent, /26\.0/);
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['temp', 'active']]);
  assert.equal(posts(c).length, 0);
  c.state.now += 20000;
  await c.poll();
  assert.equal(c.el('tempWarnBanner').hidden, false);
  assert.equal(posts(c).length, 0);
});

test('?demoStale=1 in demo mode shows stale bar, PC OFF and a stale alert, never posts', async () => {
  const c = client({ mode: 'demo', hour: 20, search: '?demoStale=1' });
  await drain();
  assert.equal(c.el('statusbar').dataset.tone, 'warn');
  assert.equal(c.el('statusline').dataset.alert, 'stale');
  assert.equal(c.el('pcState').textContent, 'OFF');
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['stale', 'active']]);
  assert.match(text(c, 'statusText'), /마지막 업로드 .* 전 · ESP32를 확인하세요/);
  assert.equal(posts(c).length, 0);
  c.state.now += 60000;
  await c.poll(); // demo tick must not add a fresh sample
  assert.deepEqual(items(c).map((i) => [i.kind, i.state]), [['stale', 'active']]);
  assert.equal(posts(c).length, 0);
});

test('?sim=1 with demo hooks: after-hours alert shows, still no telegram post', async () => {
  const c = client({ mode: 'demo', hour: 12, search: '?sim=1&demoTemp=26&demoStale=1' });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.equal(c.el('tempWarnBanner').hidden, false);
  assert.equal(posts(c).length, 0);
});

test('demoTemp and demoStale do nothing in live mode', async () => {
  const c = client({ mode: 'live', rows: fresh(100, '22'), hour: 12, search: '?demoTemp=30&demoStale=1' });
  await drain();
  assert.equal(c.el('tempWarnBanner').hidden, true);
  assert.equal(c.el('statusline').dataset.alert, '');
  assert.equal(c.el('pcState').textContent, 'OFF'); // LDR 100 is OFF, not stale
  assert.equal(items(c).length, 0);
  assert.match(text(c, 'statusText'), /실시간/);
  assert.equal(posts(c).length, 0);
  // live after-hours still posts exactly once, as before
  const l = client({ mode: 'live', rows: fresh(900, '22'), hour: 20, search: '?demoTemp=30&demoStale=1' });
  await drain();
  assert.equal(l.el('tempWarnBanner').hidden, true);
  assert.equal(posts(l).length, 1);
});

test('hooks are documented in app.js', () => {
  const app = source('../app.js');
  for (const k of ['?demoTemp=', '?demoStale=1', '?sim=1', '?settings=1']) assert.ok(app.includes(k), k);
});

// ---------- copy ----------
test('one-sentence alert copy and stale status copy are unchanged', async () => {
  const app = source('../app.js');
  const ko = '컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.';
  const en = 'The computer has been on for a long time and is wasting energy.';
  for (const key of ['alert.text.now', 'alert.text.sim', 'tgc.preview']) {
    assert.ok(app.includes(`'${key}': '${ko}'`), `ko ${key}`);
    assert.ok(app.includes(`'${key}': '${en}'`), `en ${key}`);
  }
  assert.ok(app.includes('`실시간 · 채널 ${ch} · 마지막 업로드 ${d} 전 · ESP32를 확인하세요`'));
  const c = client({ rows: fresh(900, '22'), hour: 20 });
  await drain();
  assert.equal(text(c, 'alertText'), `${ko} ${en}`);
  assert.equal(text(c, 'tgPreview'), `${ko} ${en}`);
});

// ---------- screenshot QA fixes ----------
test('hero: in-class with PC ON is green 정상 OK, no amber/alarm tone', async () => {
  const c = client({ rows: fresh(900, '22'), hour: 12 });
  await drain();
  assert.equal(c.el('judgment').dataset.tone, 'ok');
  assert.match(text(c, 'judgmentKicker'), /정상/);
  assert.match(text(c, 'judgmentKicker'), /OK/);
  assert.match(text(c, 'judgmentText'), /수업 중이라 PC가 켜져 있는 것은 정상입니다/);
});

test('hero: upload stale shows amber 업로드 끊김, PC-OFF-by-stale verdict, never "All clear"', async () => {
  const c = client({ rows: [[-1000, 900, '22'], [-980, 900, '22']], hour: 20 });
  await drain();
  assert.equal(c.el('judgment').dataset.tone, 'watch');
  assert.match(text(c, 'judgmentKicker'), /업로드 끊김/);
  assert.match(text(c, 'judgmentKicker'), /Uploads stopped/);
  assert.match(text(c, 'judgmentText'), /데이터가 끊겨 PC를 OFF로 표시합니다/);
  assert.match(text(c, 'judgmentText'), /Uploads stopped, so the PC is shown as OFF/);
  assert.doesNotMatch(text(c, 'judgmentText'), /낭비되는 전력이 없습니다/);
  assert.doesNotMatch(text(c, 'judgmentKicker'), /이상 없음|All clear/);
  assert.equal(c.el('pcState').textContent, 'OFF');
  assert.equal(c.el('factPc').textContent, 'OFF');
  assert.match(text(c, 'factPcDur'), /\(업로드 끊김\)/);
  assert.equal(c.el('factPcDur').dataset.stale, 'yes');
});

test('hero: PC off outside class with fresh data is still the green 이상 없음 verdict', async () => {
  const c = client({ rows: fresh(100, '22'), hour: 20 });
  await drain();
  assert.equal(c.el('judgment').dataset.tone, 'ok');
  assert.match(text(c, 'judgmentKicker'), /이상 없음/);
});

test('hero summary: PC ON is one compact item with the duration, not a second line', async () => {
  const c = client({ rows: fresh(900, '22'), hour: 12 });
  await drain();
  assert.equal(c.el('factPc').textContent, 'ON');
  const sub = text(c, 'factPcDur');
  assert.match(sub, /켜진 지/);
  assert.match(sub, /on for/);
  assert.doesNotMatch(sub, /PC/);
  assert.equal(c.el('factPcDur').dataset.stale, 'no');
  assert.match(source('../styles.css'), /\.fact__sub:not\(:empty\)::before\s*\{\s*content:\s*"·"/);
});

test('alerts panel accent: neutral with nothing active, then waste red > temp pink > stale amber', async () => {
  let c = client({ rows: fresh(100, '22'), hour: 12 });
  await drain();
  assert.equal(c.el('alertsPanel').dataset.sev, 'none');
  c = client({ rows: fresh(100, '25.1'), hour: 12 });
  await drain();
  assert.equal(c.el('alertsPanel').dataset.sev, 'temp');
  c = client({ rows: [[-1000, 900, '22'], [-980, 900, '22']], hour: 20 });
  await drain();
  assert.equal(c.el('alertsPanel').dataset.sev, 'stale');
  c = client({ rows: fresh(900, '26'), hour: 20 });
  await drain();
  assert.equal(c.el('alertsPanel').dataset.sev, 'waste');
  const css = source('../styles.css');
  assert.doesNotMatch(css, /\.alerts:not\(\[data-active="0"\]\)/);
  assert.match(css, /\.alerts\[data-sev="waste"\][^}]*--bad-line/);
  assert.match(css, /\.alerts\[data-sev="temp"\][^}]*--pink/);
  assert.match(css, /\.alerts\[data-sev="stale"\][^}]*--warn-strong/);
});

test('settings is a right-side drawer: ids kept, class-hours note, full width on mobile', () => {
  const html = source('../index.html');
  const css = source('../styles.css');
  assert.match(html, /<dialog class="dialog" id="settingsDialog"/);
  for (const id of ['settingsForm', 'closeSettings', 'cancelSettings', 'saveSettings', 'resetSettings', 'sStart', 'sEnd', 'classTimeNote']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /요금과 수업 시간/);
  assert.match(html, /id="classTimeNote"[\s\S]*?메인 화면의 수업 시간 칸과 같은 값/);
  const rule = /\n\.dialog \{[^}]*\}/.exec(css)[0];
  assert.match(rule, /position:\s*fixed/);
  assert.match(rule, /inset:\s*0 0 0 auto/);
  assert.match(rule, /height:\s*100vh/);
  assert.match(rule, /width:\s*min\(\d+px,\s*100vw\)/);
  assert.match(rule, /border-radius:\s*0/);
  assert.match(css, /@keyframes drawer-in[^}]*translateX/);
  const app = source('../app.js');
  assert.match(app, /dialog\.addEventListener\('cancel'/);
  assert.match(app, /e\.target === dialog\) closeSettings\(\)/);
});

test('header time inputs are wide enough for "09:00 AM" and "오전 09:00", tabular numbers', () => {
  const css = source('../styles.css');
  const rule = /\.classtime__input \{[^}]*\}/.exec(css)[0];
  assert.ok(Number(/width:\s*(\d+)px/.exec(rule)[1]) >= 128);
  assert.match(rule, /font-variant-numeric:\s*tabular-nums/);
});
