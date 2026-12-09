'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = (path) => fs.readFileSync(new URL(path, `file://${__filename}`), 'utf8');
const meter = require('../tapo-reference.js');
const csv = source('./tapo.synthetic.csv');
const base = Date.parse('2026-11-24T00:00:00Z');
const row = (offset) => ({ t: base + offset * 1000 });
const stamp = (offset) => new Date(row(offset).t).toISOString();

test('reference CSV: UTC offsets, zero, explicit gaps, reject kWh', () => {
  const { samples, invalid } = meter.loadCsv(csv);
  assert.deepEqual(samples.map((x) => x.w), [0, null, 67.25, 72, null]);
  assert.equal(invalid, 2);
  assert.equal(samples[2].t, row(42).t);
  assert.equal(meter.loadCsv('created_at,entry_id,field1\n2026-11-24 00:00:00 UTC,1,0').samples[0].w, 0);
  assert.throws(() => meter.loadCsv('time_iso,kwh\n2026-11-24T00:00:00Z,2'));
  assert.throws(() => meter.loadCsv('time_iso,watts\n2026-11-24T00:00:00,10'));
  assert.throws(() => meter.loadFeeds({ channel:{ field1: 'kWh' }, feeds:[{created_at:stamp(0),field1:0}] }));
});

test('reference alignment does not reuse or extrapolate; distant points do not connect', () => {
  const { samples } = meter.loadCsv(csv);
  const rows = [row(0), row(20), row(40), row(60), row(120)];
  const aligned = meter.align(rows, samples);
  assert.deepEqual(aligned.map((x) => x?.w ?? null), [0, null, 67.25, null, 72]);
  assert.equal(meter.canConnect({ ...rows[2], tapo: aligned[2] }, { ...rows[4], tapo: aligned[4] }), false);
  const tie = meter.align([row(0), row(20)], [{ ...row(10), w:0 }]);
  assert.equal(tie.filter(Boolean).length, 1);
  assert.deepEqual(meter.align([row(0)], [{ ...row(11), w:1 }]), [null]);
});

function setup() {
  const elements = new Map();
  const charts = new Map();
  const requests = [];
  const downloads = [];
  let deferred = null;
  const make = () => ({ dataset:{}, style:{}, events:{}, children:[],
    addEventListener(n, f) { this.events[n] = f; },
    append(...args) { this.children.push(...args); },
    appendChild(arg) { this.children.push(arg); },
    replaceChildren(...args) { this.children = args; },
    setAttribute() {}, removeAttribute() {}, click() {}, remove() {}, classList:{toggle(){}} });
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, Object.assign(make(), { id }));
    return elements.get(id);
  };
  class BrowserURL extends URL {
    static createObjectURL(blob) { downloads.push(blob); return 'blob:test'; }
    static revokeObjectURL() {}
  }
  class Chart {
    static defaults = { font:{} };
    constructor(canvas, config) { Object.assign(this, config); charts.set(canvas.id, this); }
    update() {}
  }
  const document = { getElementById: el, querySelectorAll: () => [], createElement:make,
    createDocumentFragment:make, documentElement: make(), body: make() };
  const run = vm.createContext({
    document, window: { Chart }, Chart, URL: BrowserURL, URLSearchParams, AbortController, Blob,
    location: { search: '' }, localStorage: { getItem: () => '{"channelId":"101","mode":"live"}' },
    setInterval: () => 0, clearInterval() {}, setTimeout: (task) => task(),
    fetch: async (url, options) => {
      requests.push({ url:new URL(url), options });
      if (deferred && requests.at(-1).url.pathname.includes('/303/')) return deferred;
      const payload = requests.at(-1).url.pathname.includes('/101/') ? {
        feeds: [0,20,40,60,120,140].map((t,i) => ({ created_at:stamp(t), entry_id:i+1, field1:'22',field2:'900',field3:'50',field4:['0','','70','','80','0'][i] })),
      } : { channel:{field1:'power_w'}, feeds:[{created_at:stamp(140),field1:'0'}] };
      return { ok:true, json:async () => payload };
    },
  });
  for (const path of ['../tapo-reference.js','../cost-summary.js','../app.js']) vm.runInContext(source(path), run);
  return {el, charts, requests, downloads, defer(promise) { deferred = promise; }};
}

const drain = () => new Promise((resolve) => setImmediate(resolve));
test('dashboard events: measured zero, offline overlay, sample export and read-only dedicated load', async () => {
  const {el,charts,requests,downloads,defer} = setup();
  await drain();
  const power = charts.get('chartPower').data.datasets;
  assert.deepEqual(Array.from(power[0].data), [0,null,70,null,80,0]);
  assert.deepEqual(Array.from(power[1].data), [null,65,null,65,null,null]);
  assert.equal(el('powerTag').hidden, true);
  assert.equal(el('powerValue').textContent, '0 W');

  function importCsv() {
    el('tapoFile').files = [{ size:csv.length, text: async () => csv }];
    el('tapoFile').events.change({ target:el('tapoFile') });
  }
  importCsv();
  await drain();
  assert.equal(requests.length, 1);
  assert.deepEqual(Array.from(power[2].data), [0,null,67.25,null,72,null]);
  assert.equal(el('tapoLatest').hidden, true);
  assert.match(el('tapoStatus').children.at(-1).textContent,/CSV · 3 valid · 3 matched/);
  assert.equal(power[2].segment.borderColor({p0DataIndex:2,p1DataIndex:4}), 'transparent');
  el('exportCsv').events.click();
  const samples = await downloads[1].text();
  assert.match(samples, /field4_watts,estimated_watts,tapo_watts,tapo_time_iso,tapo_source,field4_minus_tapo_watts/);
  assert.match(samples, /,0,field4,0,,0,2026-11-24T00:00:01.000Z,csv,0/);

  function loadChannel(id) {
    el('tapoChannel').value = id;
    el('tapoReadKey').value = 'synthetic-read-key';
    el('tapoChannelForm').events.submit({ preventDefault() {} });
  }
  loadChannel('00101');
  assert.equal(requests.length, 1);
  loadChannel('202');
  await drain();
  assert.equal(requests[1].options.method,'GET');
  assert.equal(requests[1].url.pathname,'/channels/202/feeds.json');
  assert.equal(requests[1].url.searchParams.get('api_key'),'synthetic-read-key');
  assert.equal(el('tapoReadKey').value,'');
  assert.deepEqual(Array.from(power[2].data), [null,null,null,null,null,0]);
  assert.equal(el('tapoLatest').hidden, false);
  assert.match(el('tapoLatest').children.at(-1).textContent,/0 W/);

  let finish;
  defer(new Promise((resolve) => { finish = resolve; }));
  loadChannel('303');
  importCsv();
  await drain();
  assert.equal(requests.at(-1).options.signal.aborted,true);
  finish({ ok:true, json: async () => ({ channel:{field1:'W'}, feeds:[{ created_at:stamp(140),field1:200 }] }) });
  await drain();
  assert.deepEqual(Array.from(power[2].data), [0,null,67.25,null,72,null]);
  el('clearTapo').events.click();
  assert.ok(power[2].data.every((x) => x === null));
});
