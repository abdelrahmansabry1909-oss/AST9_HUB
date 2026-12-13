import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  SPRINT_SEGMENTS,
  SPRINT_ILLUSTRATION,
  readSprintSeconds,
  deriveSprintSegments,
} from '../../src/neucore/simulation/SprintMetrics.js';

const row = (test_key, raw_value, unit = 's', extra = {}) => ({ test_key, raw_value, unit, ...extra });
const rawRow = (test_key, raw_value, unit) => ({ test_key, raw_value, unit });
const byId = (out, id) => out.segments.find((s) => s.id === id);

test('segment distances are fixed by the test key, not guessed', () => {
  assert.deepEqual(
    SPRINT_SEGMENTS.map((s) => [s.id, s.distance_m]),
    [['0_10', 10], ['0_20', 20], ['10_20', 10], ['fly_10', 10]],
  );
});

test('speed is distance divided by the recorded time', () => {
  const out = deriveSprintSegments([row('split_0_10m', 2.0), row('sprint_20m', 3.2), row('fly_30_40m', 0.98)]);
  assert.equal(byId(out, '0_10').speed_ms, 5);
  assert.equal(byId(out, '0_20').speed_ms, 6.25);
  assert.ok(Math.abs(byId(out, 'fly_10').speed_ms - 10 / 0.98) < 1e-12);
});

test('the 10-20 m split is derived only from the 20 m time minus the 0-10 m split', () => {
  const out = deriveSprintSegments([row('split_0_10m', 2.0), row('sprint_20m', 3.2)]);
  const seg = byId(out, '10_20');
  assert.ok(Math.abs(seg.time_s - 1.2) < 1e-12);
  assert.ok(Math.abs(seg.speed_ms - 10 / 1.2) < 1e-12);
  assert.equal(seg.derived, true);
  assert.equal(byId(out, '0_10').derived, false);
});

test('10-20 m is not derived when the 20 m time is not longer than the 0-10 m split', () => {
  for (const t20 of [2.0, 1.9]) {
    const out = deriveSprintSegments([row('split_0_10m', 2.0), row('sprint_20m', t20)]);
    assert.equal(byId(out, '10_20'), undefined);
  }
});

test('missing results give no segment and are listed as missing, never a default', () => {
  const out = deriveSprintSegments([]);
  assert.deepEqual(out.segments, []);
  assert.deepEqual(out.missing.sort(), ['fly_30_40m', 'split_0_10m', 'sprint_20m']);
  const partial = deriveSprintSegments([row('sprint_20m', 3.2)]);
  assert.deepEqual(partial.segments.map((s) => s.id), ['0_20']);
  assert.deepEqual(partial.missing.sort(), ['fly_30_40m', 'split_0_10m']);
});

test('null, undefined and non-array input is "no data", not an error', () => {
  for (const input of [null, undefined, {}, 'x', 5]) {
    const out = deriveSprintSegments(input);
    assert.deepEqual(out.segments, []);
  }
});

test('unit must be seconds: production defaults unit to cm, so cm and unknown units are rejected', () => {
  for (const unit of ['cm', 'm', 'ms', '', null, undefined, 'kg']) {
    assert.equal(readSprintSeconds(rawRow('sprint_20m', 3.2, unit)), null, `unit ${String(unit)}`);
    const out = deriveSprintSegments([rawRow('sprint_20m', 3.2, unit)]);
    assert.deepEqual(out.segments, []);
    assert.deepEqual(out.rejected, [{ test_key: 'sprint_20m', reason: 'unit_not_seconds' }]);
  }
  for (const unit of ['s', 'S', ' sec ', 'secs', 'Second', 'seconds']) {
    assert.equal(readSprintSeconds(row('sprint_20m', 3.2, unit)), 3.2, `unit ${unit}`);
  }
});

test('non-positive or non-numeric times are rejected', () => {
  for (const v of [0, -1, NaN, Infinity, null, undefined, 'abc', '']) {
    assert.equal(readSprintSeconds(row('sprint_20m', v)), null, `value ${String(v)}`);
  }
  assert.equal(readSprintSeconds(row('sprint_20m', '3.2')), 3.2);
  const out = deriveSprintSegments([row('sprint_20m', -1)]);
  assert.deepEqual(out.rejected, [{ test_key: 'sprint_20m', reason: 'not_positive_number' }]);
});

test('several rows for one key are ambiguous and are not silently picked', () => {
  const out = deriveSprintSegments([row('sprint_20m', 3.2), row('sprint_20m', 3.1)]);
  assert.deepEqual(out.segments, []);
  assert.deepEqual(out.rejected, [{ test_key: 'sprint_20m', reason: 'multiple_results' }]);
});

test('other tests in the same assessment are ignored', () => {
  const out = deriveSprintSegments([row('cmj_height', 38, 'cm'), row('sprint_20m', 3.2)]);
  assert.deepEqual(out.segments.map((s) => s.id), ['0_20']);
  assert.deepEqual(out.rejected, []);
});

test('output reads the input: changing a time changes the speed', () => {
  const a = byId(deriveSprintSegments([row('sprint_20m', 3.2)]), '0_20').speed_ms;
  const b = byId(deriveSprintSegments([row('sprint_20m', 3.0)]), '0_20').speed_ms;
  assert.ok(b > a);
});

test('no model is fitted: only the recorded segments are returned, with no curve or per-metre series', () => {
  const out = deriveSprintSegments([row('split_0_10m', 2.0), row('sprint_20m', 3.2), row('fly_30_40m', 0.98)]);
  assert.deepEqual(Object.keys(out).sort(), ['missing', 'rejected', 'segments']);
  for (const s of out.segments) {
    assert.deepEqual(Object.keys(s).sort(), ['derived', 'distance_m', 'id', 'speed_ms', 'time_s']);
  }
});

test('no stride, cadence or contact time is produced: times alone cannot give them', () => {
  const text = JSON.stringify(deriveSprintSegments([row('split_0_10m', 2.0), row('sprint_20m', 3.2)]));
  assert.doesNotMatch(text, /stride|cadence|contact|step/i);
});

test('D8: no grade, norm, percentile, score or risk wording is produced', () => {
  const out = deriveSprintSegments([row('split_0_10m', 2.0), row('sprint_20m', 3.2), row('fly_30_40m', 0.98), row('x', 1, 'cm')]);
  const text = JSON.stringify({ out, SPRINT_ILLUSTRATION });
  assert.doesNotMatch(text, /good|poor|elite|novice|grade|score|percentile|risk|norm|average for|compared/i);
});

test('illustration constants are exactly the approved NSCA values and are labelled not measured', () => {
  const byKey = Object.fromEntries(SPRINT_ILLUSTRATION.values.map((v) => [v.id, v]));
  assert.deepEqual(Object.keys(byKey).sort(), ['N1', 'N2', 'N3', 'N4']);
  assert.equal(byKey.N1.value, 90);
  assert.equal(byKey.N2.value, 133);
  assert.equal(byKey.N3.value, 160);
  assert.deepEqual(byKey.N4.range, [100, 120]);
  for (const v of SPRINT_ILLUSTRATION.values) {
    assert.equal(v.measured, false);
    assert.match(v.source, /NSCA.*4th/i);
  }
  assert.match(SPRINT_ILLUSTRATION.label, /illustration/i);
  assert.match(SPRINT_ILLUSTRATION.label, /not measured/i);
  assert.ok(Object.isFrozen(SPRINT_ILLUSTRATION));
});

test('source copies no NSCA population table (elite vs novice values stay out)', () => {
  const src = readFileSync(new URL('../../src/neucore/simulation/SprintMetrics.js', import.meta.url), 'utf8');
  for (const n of ['12.55', '11.25', '4.63', '4.43', '2.70', '2.56', '0.087', '0.101', '5.26', '3.45']) {
    assert.ok(!src.includes(n), `population value ${n} must not appear`);
  }
});

test('source is a pure module: no DOM, network, storage or Three.js', () => {
  const src = readFileSync(new URL('../../src/neucore/simulation/SprintMetrics.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(document|window|fetch|localStorage|sessionStorage|XMLHttpRequest)\b|from ['"]three['"]|supabase/);
});
