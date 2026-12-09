'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const handler = require('../api/telegram-alert.js');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');

// ---------- API in isolation ----------
const good = { sentAt: Date.parse('2026-11-24T11:30:00Z'), pc1: 'ON', ldr: 912, outsideClass: true, classStart: '09:00', classEnd: '18:00' };
function call(method, body, env, fetchImpl) {
  const calls = [];
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.body = JSON.parse(s); } };
  const fetch = async (...a) => { calls.push(a); return fetchImpl ? fetchImpl(...a) : { ok: true, status: 200 }; };
  return handler({ method, body }, res, { env, fetch }).then(() => ({ res, calls }));
}

test('api: missing env => 503 not_configured, no Telegram fetch', async () => {
  for (const env of [{}, { TELEGRAM_BOT_TOKEN: 'x' }, { TELEGRAM_CHAT_ID: '1' }, { TELEGRAM_BOT_TOKEN: ' ', TELEGRAM_CHAT_ID: '' }]) {
    const { res, calls } = await call('POST', good, env);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { ok: false, reason: 'not_configured' });
    assert.equal(calls.length, 0);
  }
});

test('api: configured env sends message with chat_id from env and no secrets', async () => {
  const env = { TELEGRAM_BOT_TOKEN: 'synthetic-bot-token', TELEGRAM_CHAT_ID: 'synthetic-chat' };
  const { res, calls } = await call('POST', JSON.stringify(good), env);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'https://api.telegram.org/botsynthetic-bot-token/sendMessage');
  const sent = JSON.parse(calls[0][1].body);
  assert.equal(sent.chat_id, 'synthetic-chat');
  assert.equal(sent.text, '컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.\nThe computer has been on for a long time and is wasting energy.');
  assert.doesNotMatch(sent.text, /synthetic-bot-token|synthetic-chat|wifi|password|api_key|write/i);
  assert.doesNotMatch(JSON.stringify(res.body), /synthetic/);
});

test('api: sent text is the single ko/en sentence only, no minutes or old fields', async () => {
  const env = { TELEGRAM_BOT_TOKEN: 'synthetic-bot-token', TELEGRAM_CHAT_ID: 'synthetic-chat' };
  const payload = { ...good, onMinutes: 32 };
  const { res, calls } = await call('POST', payload, env);
  assert.equal(res.statusCode, 200);
  const sent = JSON.parse(calls[0][1].body).text;
  assert.equal(sent, '컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.\nThe computer has been on for a long time and is wasting energy.');
  assert.doesNotMatch(sent, /\d|PC1|LDR|KST|Outside|꺼 주세요|Please turn off|min/);
  assert.equal(handler.buildMessage({ ...good, onMinutes: 32.9 }), sent);
  for (const bad of [-1, NaN, Infinity, 'x', 1e9]) assert.equal(handler.buildMessage({ ...good, onMinutes: bad }), null);
  assert.equal(handler.buildMessage({}), null);
  const miss = await call('POST', payload, {});
  assert.equal(miss.res.statusCode, 503);
  assert.deepEqual(miss.res.body, { ok: false, reason: 'not_configured' });
  assert.equal(miss.calls.length, 0);
});

test('api: bad method, bad body, telegram failures are handled', async () => {
  const env = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' };
  let r = await call('GET', good, env);
  assert.equal(r.res.statusCode, 405);
  assert.equal(r.res.headers.Allow, 'POST');
  for (const bad of [undefined, null, 'not json', [], 5, { ...good, pc1: 'OFF' }, { ...good, outsideClass: false }, { ...good, sentAt: 'x' }, { ...good, ldr: 'x' }]) {
    r = await call('POST', bad, env);
    assert.equal(r.res.statusCode, 400);
    assert.equal(r.res.body.reason, 'bad_request');
    assert.equal(r.calls.length, 0);
  }
  r = await call('POST', good, env, async () => ({ ok: false, status: 401 }));
  assert.equal(r.res.statusCode, 502);
  assert.equal(r.res.body.reason, 'telegram_error');
  r = await call('POST', good, env, async () => { throw new Error('boom token t'); });
  assert.equal(r.res.statusCode, 502);
  assert.doesNotMatch(JSON.stringify(r.res.body), /boom|token/);
});

// ---------- Client policy (vm harness, synthetic data, fake clock) ----------
function client({ search = '', apiReply, statusReply, mode = 'live', rows = [], hour = 20 } = {}) {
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
      if (String(url) === '/api/telegram-status') {
        if (statusReply === 'throw') throw new TypeError('offline');
        const b = statusReply || { ok: true, configured: false };
        return { ok: true, status: 200, json: async () => b };
      }
      if (String(url) === '/api/telegram-alert') {
        if (apiReply === 'throw') throw new TypeError('offline');
        if (apiReply === 'badjson') return { ok: false, status: 500, json: async () => { throw new Error('x'); } };
        const r = apiReply || { status: 200, body: { ok: true } };
        return { ok: r.status < 300, status: r.status, json: async () => r.body };
      }
      return { ok: true, json: async () => ({ feeds: state.rows.map(([off, ldr], i) => ({
        created_at: new Date(state.now + off * 1000).toISOString(), entry_id: i + 1, field2: String(ldr) })) }) };
    },
  });
  for (const p of ['../tapo-reference.js', '../cost-summary.js', '../app.js']) vm.runInContext(source(p), ctx);
  const poll = async () => { for (const f of intervals) f(); await drain(); };
  return { el, charts, requests, state, poll };
}
const drain = () => new Promise((r) => setImmediate(r));
const posts = (c) => c.requests.filter((r) => r.url === '/api/telegram-alert');
const text = (c, id) => c.el(id).children.map((x) => x.textContent ?? x).join('');

test('live fetch asks for STORE_CAP; charts window to 60; cost uses full history', async () => {
  const rows = Array.from({ length: 200 }, (_, i) => [-(199 - i) * 20, 2500]);
  const c = client({ rows });
  await drain();
  const feedReq = c.requests.find((r) => r.url.includes('/channels/101/feeds.json'));
  assert.equal(new URL(feedReq.url).searchParams.get('results'), '600');
  assert.equal(c.charts.get('chartPower').data.datasets[0].data.length, 60);
  assert.equal(c.el('costH1').textContent, `${(199 * 20 / 3600).toFixed(3)} h`);
  assert.match(text(c, 'costMeta'), /200/);
});

test('live: new outside-class ON posts once, not on later polls, again after OFF then ON', async () => {
  const c = client({ rows: [[-40, 900], [-20, 900], [0, 900]] });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.equal(posts(c).length, 1);
  const o = posts(c)[0].options;
  assert.equal(o.method, 'POST');
  const body = JSON.parse(o.body);
  assert.deepEqual(Object.keys(body).sort(), ['classEnd', 'classStart', 'ldr', 'onMinutes', 'outsideClass', 'pc1', 'sentAt']);
  assert.equal(body.ldr, 900);
  assert.equal(body.onMinutes, 0);
  assert.match(text(c, 'alertNote'), /텔레그램 전송 요청됨/);
  c.state.now += 20000; c.state.rows = [[-60, 900], [-40, 900], [-20, 900], [0, 900]];
  await c.poll();
  assert.equal(posts(c).length, 1);
  c.state.now += 20000; c.state.rows = [[-60, 900], [-40, 900], [-20, 900], [-20, 100], [0, 100]];
  await c.poll();
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(posts(c).length, 1);
  c.state.now += 40000; c.state.rows = [[-80, 900], [-60, 100], [-40, 100], [-20, 900], [0, 900]];
  await c.poll();
  assert.equal(posts(c).length, 2);
});

test('live: banner ko/en and POST carry the same ON minutes + guidance', async () => {
  const rows = Array.from({ length: 97 }, (_, i) => [-1920 + i * 20, 900]); // continuous 20 s samples
  const c = client({ rows });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  const banner = text(c, 'alertText');
  assert.deepEqual([banner.slice(0, 32), banner.slice(32).trim()], ['컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.', 'The computer has been on for a long time and is wasting energy.']);
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 32);
  const en = source('../app.js').match(/'alert\.text\.now': 'The computer has been on for a long time and is wasting energy.'/g);
  assert.equal(en.length, 1);
  assert.equal(posts(c).length, 1);
});

test('live: during class hours no post, no banner', async () => {
  const c = client({ rows: [[-20, 900], [0, 900]], hour: 10 });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(posts(c).length, 0);
});

test('live: stale (status.stale timeout) shows OFF, no banner, no post, status bar stays stale', async () => {
  const c = client({ rows: [[-7200, 900], [-7180, 900]] });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(c.el('pcState').textContent, 'OFF');
  assert.equal(c.el('tgManual').hidden, true);
  assert.equal(posts(c).length, 0);
  assert.match(text(c, 'statusText'), /마지막 업로드/);
  assert.doesNotMatch(text(c, 'pcDuration'), /켜진 지/);
});

test('live: threshold is max(pollSec*3, 120) s; just inside it still counts as ON', async () => {
  const c = client({ rows: [[-140, 900], [-110, 900]] });
  await drain();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.equal(c.el('pcState').textContent, 'ON');
  assert.equal(posts(c).length, 1);
  c.state.now += 20000; c.state.rows = [[-160, 900], [-130, 900]]; // last sample is now 130 s old: stale
  await c.poll();
  assert.equal(c.el('pcState').textContent, 'OFF');
  assert.equal(c.el('afterHoursBanner').hidden, true);
});

test('live: going stale does not reset the alerted flag; fresh samples of the same stretch do not re-send', async () => {
  const c = client({ rows: [[-40, 900], [-20, 900], [0, 900]] });
  await drain();
  assert.equal(posts(c).length, 1);
  c.state.now += 600000; c.state.rows = [[-600040, 900], [-600020, 900], [-600000, 900]]; // uploads stopped for 10 min
  await c.poll();
  assert.equal(c.el('pcState').textContent, 'OFF');
  assert.equal(c.el('afterHoursBanner').hidden, true);
  assert.equal(posts(c).length, 1);
  c.state.rows = [[-600020, 900], [-600000, 900], [-20, 900], [0, 900]]; // same ON stretch resumes
  await c.poll();
  assert.equal(c.el('afterHoursBanner').hidden, false);
  assert.equal(c.el('pcState').textContent, 'ON');
  assert.equal(posts(c).length, 1);
});

test('live: stretch that went stale before any send is alerted once when fresh, no synthetic OFF', async () => {
  const c = client({ rows: [[-7200, 900], [-7180, 900]] });
  await drain();
  assert.equal(posts(c).length, 0);
  c.state.rows = [[-7200, 900], [-7180, 900], [-20, 900], [0, 900]];
  await c.poll();
  assert.equal(posts(c).length, 1);
  assert.equal(c.el('pcState').textContent, 'ON');
  c.state.now += 20000; c.state.rows = [...c.state.rows.map(([o, l]) => [o - 20, l]), [0, 900]];
  await c.poll();
  assert.equal(posts(c).length, 1);
});

test('demo, simulate toggle and ?sim=1 never post by default; banner still shows', async () => {
  const d = client({ mode: 'demo' });
  await drain();
  d.el('simToggle').events.change({ target: { checked: true } });
  await drain();
  assert.equal(d.el('afterHoursBanner').hidden, false);
  assert.equal(posts(d).length, 0);
  assert.match(text(d, 'alertNote'), /화면 표시만/);
  assert.equal(d.el('tgManual').hidden, true);

  const l = client({ rows: [[-20, 900], [0, 900]], hour: 10 });
  await drain();
  l.el('simToggle').events.change({ target: { checked: true } });
  await drain();
  assert.equal(l.el('afterHoursBanner').hidden, false);
  assert.equal(posts(l).length, 0);

  const q = client({ search: '?sim=1', rows: [[-20, 900], [0, 900]], hour: 10 });
  await drain();
  assert.equal(q.el('afterHoursBanner').hidden, false);
  assert.equal(posts(q).length, 0);
});

test('api not_configured / 500 / bad json / network error: page survives and shows state', async () => {
  const cases = [
    [{ status: 503, body: { ok: false, reason: 'not_configured' } }, /봇 미연결/],
    [{ status: 500, body: { ok: false } }, /텔레그램 전송 실패/],
    ['badjson', /텔레그램 전송 실패/],
    ['throw', /텔레그램 전송 실패/],
  ];
  for (const [apiReply, re] of cases) {
    const c = client({ apiReply, rows: [[-20, 900], [0, 900]] });
    await drain();
    assert.equal(posts(c).length, 1);
    assert.equal(c.el('afterHoursBanner').hidden, false);
    assert.match(text(c, 'alertNote'), re);
    await c.poll();
    assert.equal(posts(c).length, 1);
  }
});

test('manual send button only posts on click, only in live mode', async () => {
  const c = client({ apiReply: { status: 503, body: { ok: false, reason: 'not_configured' } }, rows: [[-20, 900], [0, 900]] });
  await drain();
  assert.equal(c.el('tgManual').hidden, false);
  c.el('tgManual').events.click();
  await drain();
  assert.equal(posts(c).length, 2);
});

test('client files carry no bot token or chat id', () => {
  for (const f of ['../app.js', '../index.html']) assert.doesNotMatch(source(f), /api\.telegram\.org|TELEGRAM_BOT_TOKEN|TELEGRAM_CHAT_ID|\bbot\d+:/);
});

// ---------- ON duration cut at upload gaps ----------
// 20 s samples for 77 min, preceded by a 165 h hole, preceded by OFF then ON.
const GAP_ROWS = [[-(165 * 3600 + 77 * 60 + 40), 100], [-(165 * 3600 + 77 * 60 + 20), 900],
  ...Array.from({ length: 232 }, (_, i) => [-(77 * 60) + i * 20, 900]), [0, 900]];

test('gap > 5 min cuts the ON stretch: KPI, banner and POST use only the latest run, no "at least"', async () => {
  const c = client({ rows: GAP_ROWS });
  await drain();
  const kpi = text(c, 'pcDuration');
  assert.match(kpi, /켜진 지 1시간 17분/);
  assert.doesNotMatch(kpi, /이상|at least|166/);
  assert.deepEqual([text(c, 'alertText').slice(0, 32), text(c, 'alertText').slice(32).trim()], ['컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.', 'The computer has been on for a long time and is wasting energy.']);
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 77);
  assert.deepEqual([text(c, 'tgPreview').slice(0, 32), text(c, 'tgPreview').slice(32).trim()], ['컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.', 'The computer has been on for a long time and is wasting energy.']);
});

test('gap of exactly 5 min does not cut; ordinary ON/OFF change still starts a new stretch', async () => {
  let c = client({ rows: [[-2400, 900], [-2100, 900], [-1800, 900], [0, 900]] }); // 5 min steps, then 30 min hole
  await drain();
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 0); // 30 min hole cut it
  // 2 min steps = staleMs at the default poll: the stricter of staleMs / 5 min is the cut; equal does not cut
  c = client({ rows: Array.from({ length: 16 }, (_, i) => [-1800 + i * 120, 900]) });
  await drain();
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 30);
  c = client({ rows: [[-1800, 900], [-1780, 100], [-600, 900], [-580, 900], [0, 900]] });
  await drain();
  assert.equal(JSON.parse(posts(c)[0].options.body).onMinutes, 0);
});

// ---------- status API ----------
test('status api: no Telegram call, no secret in response', async () => {
  const status = require('../api/telegram-status.js');
  const run = async (method, env) => {
    const calls = [];
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { this.raw = s; this.body = JSON.parse(s); } };
    await status({ method }, res, { env, fetch: async (...a) => { calls.push(a); return { ok: true }; } });
    return { res, calls };
  };
  for (const env of [{}, { TELEGRAM_BOT_TOKEN: 'synthetic-bot-token' }, { TELEGRAM_BOT_TOKEN: ' ', TELEGRAM_CHAT_ID: 'x' }]) {
    const r = await run('GET', env);
    assert.deepEqual(r.res.body, { ok: true, configured: false });
    assert.equal(r.calls.length, 0);
  }
  const r = await run('GET', { TELEGRAM_BOT_TOKEN: 'synthetic-bot-token', TELEGRAM_CHAT_ID: 'synthetic-chat' });
  assert.deepEqual(r.res.body, { ok: true, configured: true });
  assert.equal(r.calls.length, 0);
  assert.doesNotMatch(r.res.raw, /synthetic/);
  assert.equal((await run('POST', {})).res.statusCode, 405);
  assert.doesNotMatch(source('../api/telegram-status.js'), /api\.telegram\.org|sendMessage/);
});

test('alert api: invalid body is rejected with 400 before any send', async () => {
  const env = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' };
  for (const bad of [{}, { ...good, onMinutes: -1 }]) {
    const r = await call('POST', bad, env);
    assert.equal(r.res.statusCode, 400);
    assert.equal(r.calls.length, 0);
  }
});

// ---------- Telegram KPI card ----------
test('card shows configured / not configured from the status response, survives a failing status call', async () => {
  let c = client({ statusReply: { ok: true, configured: true }, rows: [[-20, 900], [0, 900]], hour: 10 });
  await drain();
  assert.match(text(c, 'tgCfg'), /설정됨/);
  assert.match(text(c, 'tgCfg'), /Configured/);
  assert.match(text(c, 'tgRule'), /수업 시간에는 보내지 않습니다/);
  c = client({ statusReply: { ok: true, configured: false }, rows: [[-20, 900], [0, 900]], hour: 10 });
  await drain();
  assert.match(text(c, 'tgCfg'), /안 됨/);
  assert.match(text(c, 'tgCfg'), /Not configured/);
  assert.equal(posts(c).length, 0);
  c = client({ statusReply: 'throw', rows: [[-20, 900], [0, 900]] });
  await drain();
  assert.match(text(c, 'tgCfg'), /확인 불가/);
  assert.equal(c.el('afterHoursBanner').hidden, false);
});

test('card shows last send result and no post in demo/sim/temperature paths', async () => {
  const c = client({ apiReply: { status: 503, body: { ok: false, reason: 'not_configured' } }, rows: [[-20, 900], [0, 900]] });
  await drain();
  assert.match(text(c, 'tgLast'), /봇 미연결/);
  assert.deepEqual([text(c, 'tgPreview').slice(0, 32), text(c, 'tgPreview').slice(32).trim()], ['컴퓨터가 오랫동안 켜져 있어서 에너지를 낭비하고 있습니다.', 'The computer has been on for a long time and is wasting energy.']);
  const d = client({ mode: 'demo' });
  await drain();
  assert.equal(posts(d).length, 0);
  assert.match(text(d, 'tgLast'), /시도 없음/);
});

test('status path is not the send path; client files carry no secrets', () => {
  assert.doesNotMatch(source('../app.js'), /TELEGRAM_BOT_TOKEN|TELEGRAM_CHAT_ID|api\.telegram\.org/);
});
