/* Optional read-only reference meter: no requests or persistence. */
((root) => {
  'use strict';

  function loadCsv(contents) {
    const lines = contents.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
    const cells = (line) => line.split(',').map((v) => v.trim().replace(/^"([^"]*)"$/, '$1'));
    const header = cells(lines.shift() || '').map((v) => v.toLowerCase());
    // Prevent the team sensor export from being mistaken for a watt meter.
    if (header.some((key) => /^field[2-8]$/.test(key)) && !header.includes('watts')) throw new Error('format');
    // A dedicated channel's field1 must be configured as instantaneous watts.
    const aliases = header.includes('watts') ? ['time_iso', 'watts'] : ['created_at', 'field1'];
    const [time, power] = aliases.map((key) => header.indexOf(key));
    if (time < 0 || power < 0) throw new Error('format');
    return normalize(lines.map((line) => {
      const values = cells(line);
      return [values[time] ?? '', values[power] ?? ''];
    }));
  }

  function loadFeeds(json) {
    const unitLabel = String(json?.channel?.field1 ?? '').trim().toLowerCase();
    if (!['power_w', 'watts', 'w'].includes(unitLabel) || !Array.isArray(json?.feeds)) throw new Error('format');
    return normalize(json.feeds.map((f) => [f?.created_at ?? '', f?.field1 ?? '']));
  }

  function normalize(rows) {
    const points = new Map();
    let invalid = 0;
    for (const [timestamp, value] of rows) {
      const ts = String(timestamp).trim().replace(/ UTC$/i, 'Z');
      const reading = String(value).trim();
      // A timezone is mandatory so the laptop's local timezone cannot shift traces.
      const t = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/i.test(ts) ? Date.parse(ts) : NaN;
      const w = /^\+?(?:\d+\.?\d*|\.\d+)$/.test(reading) ? Number(reading) : NaN;
      if (!Number.isFinite(t)) { invalid++; continue; }
      if (!Number.isFinite(w)) invalid++;
      points.set(t, { t, w: Number.isFinite(w) ? w : null });
    }
    const samples = [...points.values()].sort((a, b) => a.t - b.t);
    if (!samples.some((s) => s.w !== null)) throw new Error('format');
    return { samples, invalid };
  }

  // Each reference sample belongs at most to one dashboard sample, and each
  // dashboard sample gets the closest candidate (including a missing reading).
  function align(rows, samples, tolerance = 10000) {
    const result = Array(rows.length).fill(null);
    if (!rows.length) return result;
    let index = 0;
    for (const sample of samples) {
      while (index + 1 < rows.length && Math.abs(rows[index + 1].t - sample.t) < Math.abs(rows[index].t - sample.t)) index++;
      const distance = Math.abs(rows[index].t - sample.t);
      const previous = result[index];
      if (distance <= tolerance && (!previous || distance < Math.abs(rows[index].t - previous.t))) result[index] = sample;
    }
    return result;
  }

  function canConnect(a, b, maxGap = 30000) {
    return a?.tapo?.w != null && b?.tapo?.w != null
      && b.t - a.t <= maxGap && b.tapo.t - a.tapo.t <= maxGap;
  }

  const api = { loadCsv, loadFeeds, align, canConnect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TapoReference = api;
})(globalThis);
