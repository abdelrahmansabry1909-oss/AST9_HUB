import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The app loads this as a plain browser script (the package is ESM), so run it the same way.
const sandbox = {};
vm.runInNewContext(readFileSync(new URL('../../js/formCheckEngine.js', import.meta.url), 'utf8'), sandbox);
const E = sandbox.FormCheckEngine;

// Build a 33-landmark array with one leg: hip above knee above ankle, knee bent to `deg`.
// Hip and ankle are 1 unit from the knee; the angle at the knee is `deg`.
function pose(deg, vis = 0.9) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const rad = (deg * Math.PI) / 180;
  const knee = { x: 0.5, y: 0.6, visibility: vis };
  const ankle = { x: 0.5, y: 0.6 + 0.2, visibility: vis };               // straight down
  // knee→ankle points straight down; rotate it by `deg` to get knee→hip
  const hip = { x: 0.5 + 0.2 * Math.sin(rad), y: 0.6 + 0.2 * Math.cos(rad), visibility: vis };
  lm[23] = hip; lm[25] = knee; lm[27] = ankle;
  return lm;
}

function run(counter, degrees) {
  let last;
  degrees.forEach((d) => { last = counter.push(pose(d), 1); });
  return last;
}

const ramp = (from, to, steps) => Array.from({ length: steps }, (_, i) => from + ((to - from) * (i + 1)) / steps);
const fullRep = () => [...ramp(175, 90, 12), ...ramp(90, 175, 12)];
const shallowRep = () => [...ramp(175, 130, 8), ...ramp(130, 175, 8)];

test('jointAngle reads a right angle and a straight leg', () => {
  assert.ok(Math.abs(E.jointAngle({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }, 1) - 90) < 1e-6);
  assert.ok(Math.abs(E.jointAngle({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 0, y: -1 }, 1) - 180) < 1e-6);
  assert.equal(E.jointAngle({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }, 1), null);
});

test('isSquat matches squats and rejects single-leg and split variants', () => {
  assert.equal(E.isSquat('Back Squat'), true);
  assert.equal(E.isSquat('Goblet squats'), true);
  assert.equal(E.isSquat('Bulgarian Split Squat'), false);
  assert.equal(E.isSquat('Single-leg squat'), false);
  assert.equal(E.isSquat('Walking lunge'), false);
  assert.equal(E.isSquat('Bench press'), false);
  assert.equal(E.isSquat(null), false);
});

test('counts three full squats', () => {
  const c = E.createSquatCounter();
  run(c, [175, 175, ...fullRep(), ...fullRep(), ...fullRep()]);
  const s = c.summary();
  assert.equal(s.reps, 3);
  assert.equal(s.shallow, 0);
  assert.ok(s.deepestAngle <= 110, `deepest ${s.deepestAngle}`);
  assert.equal(s.reliable, true);
});

test('a shallow squat is not counted and raises the go-deeper cue', () => {
  const c = E.createSquatCounter();
  const frames = [175, 175, ...shallowRep()];
  const cues = frames.map((d) => c.push(pose(d), 1).cue);
  const s = c.summary();
  assert.equal(s.reps, 0);
  assert.equal(s.shallow, 1);
  assert.ok(cues.includes('go_deeper'));
});

test('standing still counts nothing', () => {
  const c = E.createSquatCounter();
  run(c, Array(40).fill(172));
  assert.equal(c.summary().reps, 0);
});

test('a half-finished rep (never stands back up) is not counted', () => {
  const c = E.createSquatCounter();
  run(c, [175, ...ramp(175, 90, 12), ...Array(10).fill(90)]);
  assert.equal(c.summary().reps, 0);
});

test('low visibility gives a step-back cue and an unreliable summary', () => {
  const c = E.createSquatCounter();
  let last;
  for (let i = 0; i < 20; i += 1) last = c.push(pose(120, 0.2), 1);
  assert.equal(last.cue, 'step_back');
  assert.equal(last.angle, null);
  const s = c.summary();
  assert.equal(s.reliable, false);
  assert.equal(s.trackedShare, 0);
});

test('missing landmarks are handled without throwing', () => {
  const c = E.createSquatCounter();
  assert.equal(c.push(null, 1).cue, 'no_body');
  assert.equal(c.push([], 1).cue, 'no_body');
});

test('jitter around the standing threshold does not invent reps', () => {
  const c = E.createSquatCounter();
  run(c, Array.from({ length: 60 }, (_, i) => 158 + (i % 2) * 6));
  assert.equal(c.summary().reps, 0);
});
