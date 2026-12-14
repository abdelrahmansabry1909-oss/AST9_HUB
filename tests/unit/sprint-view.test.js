import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveSprintSegments } from '../../src/neucore/simulation/SprintMetrics.js';
import {
  latestSprintResults, sprintSegmentOptions, sprintTableRows,
  sprintPlaybackLabels, sprintRejectionText,
} from '../../src/neucore/simulation/sprintViewHelpers.js';

const row = (test_key, raw_value, extra = {}) => ({ test_key, raw_value, unit: 's', ...extra });

test('segment options offer only available measured or derivable segments', () => {
  for (const [results, expected] of [
    [[], []],
    [[row('sprint_20m', 3.2)], [{ value: '0_20', label: '0-20 m' }]],
    [[row('fly_30_40m', 1)], [{ value: 'fly_10', label: 'Fly 10 m' }]],
    [[row('split_0_10m', 2), row('sprint_20m', 3.2)], [
      { value: '0_10', label: '0-10 m' }, { value: '0_20', label: '0-20 m' },
      { value: '10_20', label: '10-20 m' },
    ]],
    [[row('split_0_10m', 2), row('sprint_20m', 2)], [
      { value: '0_10', label: '0-10 m' }, { value: '0_20', label: '0-20 m' },
    ]],
  ]) {
    assert.deepEqual(sprintSegmentOptions(deriveSprintSegments(results).segments), expected);
  }
});

test('table preserves times, rounds speed to one decimal and tags only the derived split', () => {
  const { segments } = deriveSprintSegments([
    row('split_0_10m', 2), row('sprint_20m', 3.2), row('fly_30_40m', 0.9876),
  ]);
  assert.deepEqual(sprintTableRows(segments), [
    { label: '0-10 m', distance: '10', time: '2', speed: '5.0', tag: '' },
    { label: '0-20 m', distance: '20', time: '3.2', speed: '6.3', tag: '' },
    { label: '10-20 m', distance: '10', time: '1.2', speed: '8.3', tag: 'derived' },
    { label: 'Fly 10 m', distance: '10', time: '0.9876', speed: '10.1', tag: '' },
  ]);
  assert.deepEqual(sprintTableRows([]), []);
});

test('latest assessment wins independently per key without replacing an invalid latest time', () => {
  const results = [
    row('sprint_20m', 3.2, { assessed_at: '2026-12-01T12:00:00Z' }),
    row('sprint_20m', -1, { assessed_at: '2026-12-02T12:00:00Z' }),
    row('split_0_10m', 2, { assessed_at: '2026-11-01T12:00:00Z' }),
    row('fly_30_40m', 1, { assessed_at: null }),
  ];
  const latest = latestSprintResults(results);
  assert.deepEqual(latest, [results[1], results[2], results[3]]);
  const metrics = deriveSprintSegments(latest);
  assert.deepEqual(metrics.segments.map((segment) => segment.id), ['0_10', 'fly_10']);
  assert.deepEqual(metrics.rejected, [{ test_key: 'sprint_20m', reason: 'not_positive_number' }]);
  assert.deepEqual(latestSprintResults([]), []);
});

test('tied latest or undated results remain ambiguous while other segments are available', () => {
  for (const assessed_at of ['2026-12-02T12:00:00Z', null]) {
    const metrics = deriveSprintSegments(latestSprintResults([
      row('sprint_20m', 3, { assessed_at }), row('sprint_20m', 3.2, { assessed_at }),
      row('fly_30_40m', 1),
    ]));
    assert.deepEqual(metrics.segments.map((segment) => segment.id), ['fly_10']);
    assert.equal(sprintRejectionText(metrics.rejected[0]),
      '0-20 m: Multiple results share the latest assessment time.');
  }
});

test('all rejection reasons are plain words and valid segments remain selectable', () => {
  for (const [invalid, expected] of [
    [row('sprint_20m', 3, { unit: 'cm' }), '0-20 m: The recorded unit is not seconds.'],
    [row('sprint_20m', 0), '0-20 m: The recorded time must be a number greater than zero.'],
  ]) {
    const metrics = deriveSprintSegments([invalid, row('fly_30_40m', 1)]);
    assert.equal(sprintRejectionText(metrics.rejected[0]), expected);
    assert.deepEqual(sprintSegmentOptions(metrics.segments), [{ value: 'fly_10', label: 'Fly 10 m' }]);
  }
});

test('playback states that the figure is held still and display text contains no grading', () => {
  const { segments } = deriveSprintSegments([row('sprint_20m', 3.2), row('split_0_10m', 2)]);
  for (const [state, button] of [['playing', 'Stop'], ['stopped', 'Play']]) {
    const labels = sprintPlaybackLabels(state);
    assert.equal(labels.note, 'Figure is held still. Ground speed is the recorded time. Limb movement is not shown.');
    assert.equal(labels.button, button);
    const text = JSON.stringify([labels, sprintTableRows(segments), sprintSegmentOptions(segments)]);
    assert.doesNotMatch(text, /\b(grade|score|norm|normative|percentile|risk|good|bad|population)\b/i);
  }
});

test('the sprint view source poses no limbs: the figure is held still', () => {
  const view = readFileSync(new URL('../../src/neucore/simulation/SprintView.js', import.meta.url), 'utf8');
  const helpers = readFileSync(new URL('../../src/neucore/simulation/sprintViewHelpers.js', import.meta.url), 'utf8');
  assert.doesNotMatch(view + helpers, /poseLimb|createIllustration|ILLUSTRATION_CYCLE|getGaitBones|quaternion/);
});
