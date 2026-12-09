/* After-class energy and cost summary. Pure functions, no DOM, no requests.
   Rule used ONLY here: LDR raw below offBelow (default 2000) = OFF, otherwise ON, no hysteresis.
   The live PC state, KPIs, charts and event log keep the firmware rule (300 +/- 50 hysteresis). */
((root) => {
  'use strict';

  const DEFAULT_OFF_BELOW = 2000;
  // Longest gap between two samples that is still billed. Samples arrive every 20 s,
  // so anything over 5 minutes means data is missing. Such an interval is skipped (not
  // capped), so a missing overnight stretch is never billed as if the PC stayed on.
  const MAX_GAP_MS = 5 * 60 * 1000;

  function isOnByFloor(ldr, offBelow = DEFAULT_OFF_BELOW) {
    return ldr != null && Number.isFinite(Number(ldr)) && Number(ldr) >= offBelow;
  }

  function minutesOf(hhmm) { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; }

  // Class window is judged on the Asia/Seoul clock, same as the dashboard display.
  const kstClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function kstMinutes(d) {
    const p = {};
    kstClock.formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    return Number(p.hour) * 60 + Number(p.minute);
  }

  // Same rule as app.js: wrap-around windows (start > end) cover midnight.
  function isClassTime(date, classStart, classEnd) {
    const d = date instanceof Date ? date : new Date(date);
    const s = minutesOf(classStart);
    const e = minutesOf(classEnd);
    const m = kstMinutes(d);
    return s <= e ? m >= s && m < e : m >= s || m < e;
  }

  const isMeasured = (w) => w != null && w !== '' && Number.isFinite(Number(w)) && Number(w) >= 0;

  function summarizeAfterClass(samples, opts = {}) {
    const o = {
      classStart: '09:00', classEnd: '18:00', offBelow: DEFAULT_OFF_BELOW,
      estWatts: 65, rate: 110.8, label: 'PC1', maxGapMs: MAX_GAP_MS, ...opts,
    };
    const list = (samples || []).filter((s) => s && Number.isFinite(s.t)).sort((a, b) => a.t - b.t);
    let onHours = 0, kwh = 0, measuredN = 0, estimateN = 0, skippedGaps = 0;
    for (let i = 1; i < list.length; i++) {
      const cur = list[i];
      const dtMs = cur.t - list[i - 1].t;
      if (!(dtMs > 0)) continue;
      if (dtMs > o.maxGapMs) { skippedGaps++; continue; }
      if (!isOnByFloor(cur.ldr, o.offBelow)) continue;
      if (isClassTime(new Date(cur.t), o.classStart, o.classEnd)) continue;
      const measured = isMeasured(cur.watts);
      const w = measured ? Number(cur.watts) : o.estWatts;
      const h = dtMs / 3600000;
      onHours += h;
      kwh += (h * w) / 1000;
      if (measured) measuredN++; else estimateN++;
    }
    const krw = kwh * o.rate;
    const wattsSource = !measuredN && !estimateN ? 'estimate'
      : measuredN && estimateN ? 'mixed' : measuredN ? 'measured' : 'estimate';
    return {
      label: o.label, onHours, kwh, krw, wattsSource,
      intervals: measuredN + estimateN, skippedGaps,
      settings: { classStart: o.classStart, classEnd: o.classEnd, offBelow: o.offBelow, estWatts: o.estWatts, rate: o.rate },
    };
  }

  function summarize(seriesList, opts = {}) {
    const rows = seriesList.map(({ label, samples }) => summarizeAfterClass(samples, { ...opts, label }));
    const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    const kinds = new Set(rows.filter((r) => r.intervals).map((r) => r.wattsSource));
    const wattsSource = kinds.size > 1 ? 'mixed' : kinds.size === 1 ? [...kinds][0] : 'estimate';
    return {
      rows,
      totals: { onHours: sum('onHours'), kwh: sum('kwh'), krw: sum('krw'), wattsSource, intervals: sum('intervals'), skippedGaps: sum('skippedGaps') },
    };
  }

  const api = { DEFAULT_OFF_BELOW, MAX_GAP_MS, isOnByFloor, isClassTime, summarizeAfterClass, summarize };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CostSummary = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
