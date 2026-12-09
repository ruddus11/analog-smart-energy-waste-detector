const test = require('node:test');
const assert = require('node:assert/strict');
const {parse} = require('../replay-data');
const power = require('../tapo-reference');
const prefix = 'created_at,entry_id,field1,field2,field3,field4\n';
test('sensor replay preserves zero and blanks, excludes long gaps, and groups by KST date', () => {
  const data = parse(prefix + [
    '2026-11-22T14:59:00Z,1,21,0,4095,220',
    '2026-11-22T14:59:20Z,2,,19,4000,221',
    '2026-11-22T14:59:20Z,3,19,21,4095,221',
    '2026-11-22T15:01:00Z,4,22,9,4000,221',
    '2026-11-22T15:05:00Z,5,23,1,111,220'
  ].join('\n'));
  assert.equal(data.rows.length,4);
  assert.equal(data.skipped,1);
  assert.equal(data.rows[0].light,0);
  assert.equal(data.rows[1].temp,null);
  assert.deepEqual([...data.days.keys()],['2026-11-22','2026-11-23']);
  assert.equal(data.observedMs,20_000);
  assert.equal(data.mean,22);
  assert.equal(data.rows[0].raw4,220);
  assert.equal(data.rows[0].watts,undefined);
});
test('whole-channel CSV is never accepted by the Tapo power importer', () => {
  assert.throws(() => power.loadCsv(prefix + '2026-11-22T14:59:00Z,1,21,0,4095,220'), /format/);
  assert.equal(power.loadCsv('created_at,field1\n2026-11-22T14:59:00Z,0').samples[0].w,0);
});
test('rejects unzoned values and non-sensor export schema', () => {
  assert.throws(()=>parse(prefix+'2026-11-22T14:59:00,1,21,0,4095,220'),/empty/);
  assert.throws(()=>parse('time_iso,watts\n2026-11-22T14:59:00Z,10'),/format/);
});
