import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Browser script (package is ESM): load it the way the app does.
const sandbox = {};
vm.runInNewContext(readFileSync(new URL('../../js/trainingProgress.js', import.meta.url), 'utf8'), sandbox);
const TP = sandbox.TrainingProgress;

const DAY = 864e5;
const NOW = new Date(2026, 11, 17, 12).getTime();            // Thursday 17 Dec 2026, local noon
const ago = (days) => new Date(NOW - days * DAY).toISOString();
let n = 0;
const session = (days, status = 'completed') => ({ id: `s${++n}`, started_at: ago(days), status });
const log = (s, name, sets, id = null) => ({ session_id: s.id, exercise_id: id, exercise_name: name, sets });

test('a set counts when ticked; legacy rows count when they hold reps or weight', () => {
  const c = TP.countedSets([
    { n: 1, reps: 8, weight: 20, done: true },     // ticked
    { n: 2, reps: null, weight: null, done: true }, // ticked, no reps: still a set
    { n: 3, reps: 8, weight: 20, done: false },     // typed but not ticked: not counted
    { n: 4, reps: 10 },                             // legacy, has reps
    { n: 5 },                                       // legacy, empty
    null,
  ]);
  assert.equal(c.length, 3);
  assert.equal(c.map((s) => s.reps).join(','), '8,0,10');
});

test('bad shapes never throw', () => {
  assert.equal(TP.countedSets(null).length, 0);
  assert.equal(TP.countedSets('x').length, 0);
  assert.equal(TP.compute(null, null, { now: NOW }).empty, true);
  assert.equal(TP.compute([], [], { now: NOW }).empty, true);
  assert.doesNotThrow(() => TP.compute([{ id: 'a', started_at: 'nope', status: 'completed' }], [{ session_id: 'a', sets: [{ reps: 'x' }] }], { now: NOW }));
});

test('workouts are completed sessions only; sets still count from an abandoned one', () => {
  const a = session(2), b = session(3, 'abandoned'), c = session(4, 'active');
  const m = TP.compute([a, b, c], [log(a, 'Squat', [{ reps: 5, done: true }]), log(b, 'Squat', [{ reps: 5, done: true }, { reps: 5, done: true }])], { now: NOW, periodDays: 30 });
  assert.equal(m.totals.workouts, 1);
  assert.equal(m.totals.sets, 3);
  assert.equal(m.totals.reps, 15);
});

test('most clients log no weight: weight views are off and the screen still has data', () => {
  const a = session(1);
  const m = TP.compute([a], [log(a, 'Hip circles', [{ reps: 10, done: true }, { reps: 10, done: true }])], { now: NOW });
  assert.equal(m.hasWeight, false);
  assert.equal(m.exercises.length, 0);
  assert.equal(m.totals.sets, 2);
  assert.match(m.headline, /finished 1 workout/);
});

test('volume is reps times kg and uses plain numbers', () => {
  const a = session(1);
  const m = TP.compute([a], [log(a, 'Squat', [{ reps: 8, weight: 20, done: true }, { reps: 8, weight: 22.5, done: true }])], { now: NOW });
  assert.equal(m.hasWeight, true);
  assert.equal(m.totals.volume, 8 * 20 + 8 * 22.5);
});

test('personal best: heaviest wins, more reps on a tie, keyed by exercise id before name', () => {
  const a = session(20), b = session(10), c = session(3);
  const logs = [
    log(a, 'Goblet Squat', [{ reps: 8, weight: 16, done: true }], 'ex1'),
    log(b, 'goblet  squat', [{ reps: 8, weight: 20, done: true }], 'ex1'),   // renamed, same id
    log(c, 'Goblet Squat', [{ reps: 10, weight: 20, done: true }], 'ex1'),   // tie on weight, more reps
  ];
  const m = TP.compute([a, b, c], logs, { now: NOW });
  assert.equal(m.bests.length, 1);
  assert.equal(m.bests[0].weight, 20);
  assert.equal(m.bests[0].reps, 10);
  assert.equal(m.bests[0].isNew, true);                    // reached 3 days ago, had earlier sets
});

test('a first-ever set is not "New", and an old best is not "New"', () => {
  const a = session(2);
  assert.equal(TP.compute([a], [log(a, 'Row', [{ reps: 8, weight: 30, done: true }])], { now: NOW }).bests[0].isNew, false);
  const b = session(40), c = session(20);
  const m = TP.compute([b, c], [log(b, 'Row', [{ reps: 8, weight: 20, done: true }]), log(c, 'Row', [{ reps: 8, weight: 30, done: true }])], { now: NOW });
  assert.equal(m.bests[0].isNew, false);
});

test('bodyweight exercises get a best by most reps in one set', () => {
  const a = session(9), b = session(2);
  const m = TP.compute([a, b], [log(a, 'Push-up', [{ reps: 8, done: true }]), log(b, 'Push-up', [{ reps: 12, done: true }, { reps: 9, done: true }])], { now: NOW });
  assert.equal(m.bests[0].weight, 0);
  assert.equal(m.bests[0].reps, 12);
});

test('weeks in a row: an empty current week does not break the run', () => {
  // NOW is Thursday. Workouts last week, 2 weeks ago, 3 weeks ago; none yet this week.
  const ss = [session(7), session(14), session(21)];
  assert.equal(TP.compute(ss, [], { now: NOW }).streakWeeks, 3);
  // a gap two weeks back ends the run
  assert.equal(TP.compute([session(7), session(21)], [], { now: NOW }).streakWeeks, 1);
  // this week counts too
  assert.equal(TP.compute([session(1), session(7)], [], { now: NOW }).streakWeeks, 2);
});

test('7 days uses daily buckets, longer periods use weeks, totals match the chart', () => {
  const ss = [session(0), session(2), session(20)];
  const wk = TP.compute(ss, [], { now: NOW, periodDays: 7 });
  assert.equal(wk.buckets.length, 7);
  assert.equal(wk.totals.workouts, 2);                       // the 20-day-old one is outside
  const mo = TP.compute(ss, [], { now: NOW, periodDays: 30 });
  assert.equal(mo.buckets.length, 5);
  assert.equal(mo.series.workouts.reduce((x, y) => x + y, 0), mo.totals.workouts);
  const all = TP.compute(ss, [], { now: NOW, periodDays: 0 });
  assert.equal(all.totals.workouts, 3);
});

test('strength trend follows the chosen exercise and reports started-with to now', () => {
  const a = session(30), b = session(16), c = session(2);
  const logs = [
    log(a, 'Goblet Squat', [{ reps: 8, weight: 12, done: true }]),
    log(b, 'Goblet Squat', [{ reps: 8, weight: 16, done: true }]),
    log(c, 'Goblet Squat', [{ reps: 8, weight: 20, done: true }]),
    log(c, 'Row', [{ reps: 8, weight: 30, done: true }]),
  ];
  const m = TP.compute([a, b, c], logs, { now: NOW, periodDays: 90 });
  assert.equal(m.exercises[0].name, 'Goblet Squat');         // most logged first
  assert.equal(`${m.startedNow.from}-${m.startedNow.to}`, '12-20');
  assert.match(m.headline, /12 kg to 20 kg/);
  const row = TP.compute([a, b, c], logs, { now: NOW, periodDays: 90, exerciseKey: 'row' });
  assert.equal(row.exerciseKey, 'row');
  assert.equal(row.startedNow, null);                        // one week only
  assert.equal(TP.compute([a, b, c], logs, { now: NOW, exerciseKey: 'nope' }).exerciseKey, 'goblet squat');
});

test('a quiet period says so gently and mentions the last workout', () => {
  const m = TP.compute([session(40)], [], { now: NOW, periodDays: 7 });
  assert.match(m.headline, /Nothing logged in the last 7 days\. Your last workout was 40 days ago\./);
});

test('a workout today reads "today"', () => {
  assert.match(TP.compute([session(0)], [], { now: NOW, periodDays: 30 }).headline, /finished 1 workout in the last 30 days/);
});

test('insight: plain sentence, nothing for sparse data, no padded trend', () => {
  const b = (l) => ({ label: l, start: 0 });
  const kg = (v) => `${v} kg`;
  assert.equal(TP.insight('strength', [null, 12, null, 16], [b('a'), b('b'), b('c'), b('d')], 30, kg).startsWith('Up 4 kg since b'), true);
  assert.equal(TP.insight('strength', [12, 12], [b('a'), b('b')], 30, kg).startsWith('Holding steady'), true);
  assert.match(TP.insight('strength', [20, 16], [b('a'), b('b')], 30, kg), /little under your best of 20 kg/);
  assert.equal(TP.insight('strength', [null, 12], [b('a'), b('b')], 30, kg), null);
  assert.equal(TP.insight('workouts', [1, 2], [b('a'), b('b')], 30, String), null);
  assert.equal(TP.insight('workouts', [0, 0, 0], [b('a'), b('b'), b('c')], 30, String), null);
});

test('strengthPR marks only weeks that beat every earlier week', () => {
  const a = session(30), b = session(23), c = session(16), d = session(2);
  const L = (s, w) => log(s, 'Squat', [{ reps: 5, weight: w, done: true }]);
  const m = TP.compute([a, b, c, d], [L(a, 10), L(b, 14), L(c, 12), L(d, 16)], { now: NOW, periodDays: 90 });
  const prs = Array.from(m.series.strengthPR);
  assert.equal(prs.filter(Boolean).length, 2);           // 14 and 16; the first week and the dip are not PRs
});

test('previous period lines up by position and drives the trend', () => {
  // this week-block: 2 workouts; the block before: 1 workout
  const ss = [session(1), session(3), session(40)];
  const m = TP.compute(ss, [], { now: NOW, periodDays: 30 });
  assert.equal(m.prev.series.workouts.length, m.buckets.length);
  assert.equal(m.totals.workouts, 2);
  assert.equal(m.prev.totals.workouts, 1);
  const tr = TP.trendOf(m.series.workouts, m.prev.series.workouts);
  assert.equal(tr.pct, 100);
  assert.equal(TP.trendOf([1, 2], [0, 0]), null);            // no earlier data: no fake percentage
  assert.equal(TP.compute(ss, [], { now: NOW, periodDays: 0 }).prev, undefined);   // All has no earlier period
});

test('previous strength uses the same exercise even if it has fewer sets then', () => {
  const a = session(50), b = session(2);
  const logs = [log(a, 'Squat', [{ reps: 5, weight: 10, done: true }]), log(a, 'Row', [{ reps: 5, weight: 40, done: true }, { reps: 5, weight: 40, done: true }]),
    log(b, 'Squat', [{ reps: 5, weight: 20, done: true }])];
  const m = TP.compute([a, b], logs, { now: NOW, periodDays: 30 });
  assert.equal(m.exerciseKey, 'squat');
  assert.equal(Math.max.apply(null, m.prev.series.strength.filter((v) => v != null)), 10);   // Squat, not Row
});
