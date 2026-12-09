'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const cs = require('../cost-summary.js');

// Local-time stamps so class-hour logic matches the browser (which uses local time).
const p2 = (n) => String(n).padStart(2, '0');
const at = (h, m, s = 0) => Date.parse(`2026-11-24T${p2(h)}:${p2(m)}:${p2(s)}+09:00`); // explicit KST
const opts = { classStart: '09:00', classEnd: '18:00', offBelow: 2000, estWatts: 65, rate: 110.8, label: 'PC1' };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

test('2000 rule: 54 OFF, 493 OFF (conflict case), 2500 ON; null is OFF', () => {
  assert.equal(cs.isOnByFloor(54, 2000), false);
  assert.equal(cs.isOnByFloor(493, 2000), false);
  assert.equal(cs.isOnByFloor(2500, 2000), true);
  assert.equal(cs.isOnByFloor(2000, 2000), true);
  assert.equal(cs.isOnByFloor(null, 2000), false);
});

test('two after-class ON samples 20 s apart, measured 62.4 W, 110.8 KRW/kWh', () => {
  const r = cs.summarizeAfterClass([
    { t: at(19, 0, 0), ldr: 2500, watts: 62.4 },
    { t: at(19, 0, 20), ldr: 2500, watts: 62.4 },
  ], opts);
  const h = 20 / 3600;
  near(r.onHours, h);
  near(r.kwh, (h * 62.4) / 1000);
  near(r.krw, (h * 62.4 / 1000) * 110.8);
  assert.equal(r.wattsSource, 'measured');
});

test('same samples during class hours cost nothing', () => {
  const r = cs.summarizeAfterClass([
    { t: at(13, 0, 0), ldr: 2500, watts: 62.4 },
    { t: at(13, 0, 20), ldr: 2500, watts: 62.4 },
  ], opts);
  assert.equal(r.onHours, 0);
  assert.equal(r.kwh, 0);
  assert.equal(r.krw, 0);
});

test('missing field4 after class uses estWatts and is labeled estimate', () => {
  const r = cs.summarizeAfterClass([
    { t: at(19, 0, 0), ldr: 3000, watts: null },
    { t: at(19, 0, 20), ldr: 3000, watts: null },
  ], opts);
  near(r.kwh, ((20 / 3600) * 65) / 1000);
  assert.equal(r.wattsSource, 'estimate');
});

test('measured 0 W is measured and not replaced by the estimate', () => {
  const r = cs.summarizeAfterClass([
    { t: at(19, 0, 0), ldr: 3000, watts: 0 },
    { t: at(19, 0, 20), ldr: 3000, watts: 0 },
  ], opts);
  assert.equal(r.kwh, 0);
  assert.equal(r.wattsSource, 'measured');
  assert.ok(r.onHours > 0);
});

test('gap longer than the cap is skipped, not billed as a huge block', () => {
  const r = cs.summarizeAfterClass([
    { t: at(19, 0, 0), ldr: 3000, watts: 62.4 },
    { t: at(23, 0, 0), ldr: 3000, watts: 62.4 },
    { t: at(23, 0, 20), ldr: 3000, watts: 62.4 },
  ], opts);
  near(r.onHours, 20 / 3600);
  assert.equal(r.skippedGaps, 1);
});

test('mixed source, totals, and empty input shows zeros', () => {
  const s = cs.summarize([{ label: 'PC1', samples: [
    { t: at(19, 0, 0), ldr: 3000, watts: 60 },
    { t: at(19, 0, 20), ldr: 3000, watts: 60 },
    { t: at(19, 0, 40), ldr: 3000, watts: null },
  ] }], opts);
  assert.equal(s.rows[0].wattsSource, 'mixed');
  near(s.totals.kwh, s.rows[0].kwh);
  const z = cs.summarize([{ label: 'PC1', samples: [] }], opts);
  assert.equal(z.totals.krw, 0);
  assert.equal(z.totals.onHours, 0);
});

test('wrap-around class window matches app.js rule', () => {
  const k = (hm) => new Date(`2026-11-24T${hm}:00+09:00`);
  assert.equal(cs.isClassTime(k('23:30'), '22:00', '06:00'), true);
  assert.equal(cs.isClassTime(k('12:00'), '22:00', '06:00'), false);
  assert.equal(cs.isClassTime(k('18:00'), '09:00', '18:00'), false);
});

test('class window uses KST, not host local time', () => {
  // 00:30 UTC = 09:30 KST (inside), 12:30 UTC = 21:30 KST (outside); a UTC host would say the opposite.
  assert.equal(cs.isClassTime(new Date('2026-11-24T00:30:00Z'), '09:00', '18:00'), true);
  assert.equal(cs.isClassTime(new Date('2026-11-24T12:30:00Z'), '09:00', '18:00'), false);
});
