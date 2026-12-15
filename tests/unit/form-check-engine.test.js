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

// ── general counter (any exercise) ──────────────────────────────────────────
const TRIPLES = { elbow: [11, 13, 15], knee: [23, 25, 27], hip: [11, 23, 25], shoulder: [23, 11, 13] };

// One joint bent to `deg`; every other landmark stays unseen (visibility 0), so only this joint can drive the count.
function jointPose(name, deg, vis = 0.9) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const [a, b, c] = TRIPLES[name];
  const rad = (deg * Math.PI) / 180;
  lm[b] = { x: 0.5, y: 0.5, visibility: vis };
  lm[c] = { x: 0.5, y: 0.7, visibility: vis };
  lm[a] = { x: 0.5 + 0.2 * Math.sin(rad), y: 0.5 + 0.2 * Math.cos(rad), visibility: vis };
  return lm;
}
const runJoint = (counter, name, degrees) => degrees.forEach((d) => counter.push(jointPose(name, d), 1));
const cycle = (hi, lo) => [...ramp(hi, lo, 10), ...ramp(lo, hi, 10)];

test('counts biceps curls from the elbow angle, starting extended', () => {
  const c = E.createGenericCounter();
  runJoint(c, 'elbow', [165, 165, ...cycle(165, 50), ...cycle(165, 50), ...cycle(165, 50)]);
  const s = c.summary();
  assert.equal(s.joint, 'elbow');
  assert.equal(s.reps, 3);
  assert.ok(s.deepestAngle <= 70, `low ${s.deepestAngle}`);   // smoothing lags the ramp, so it does not quite reach 50
});

test('counts reps for an exercise that starts at the bottom (cycle completes back at the start)', () => {
  const c = E.createGenericCounter();
  runJoint(c, 'elbow', [50, 50, ...cycle(50, 165), ...cycle(50, 165)]);
  assert.equal(c.summary().reps, 2);
});

test('picks the joint that moves, not the one that stays still', () => {
  const c = E.createGenericCounter();
  const lm = (deg) => {
    const a = jointPose('elbow', deg), b = jointPose('knee', 170);
    return a.map((p, i) => (b[i].visibility > 0 ? b[i] : p));   // elbow moves, knee holds still
  };
  [170, 170, ...cycle(170, 60), ...cycle(170, 60)].forEach((d) => c.push(lm(d), 1));
  const s = c.summary();
  assert.equal(s.joint, 'elbow');
  assert.equal(s.reps, 2);
});

test('works for other joints (lateral raise at the shoulder, hip hinge at the hip)', () => {
  const raise = E.createGenericCounter();
  runJoint(raise, 'shoulder', [15, 15, ...cycle(15, 90), ...cycle(15, 90)]);
  assert.equal(raise.summary().joint, 'shoulder');
  assert.equal(raise.summary().reps, 2);
  const hinge = E.createGenericCounter();
  runJoint(hinge, 'hip', [170, 170, ...cycle(170, 100), ...cycle(170, 100), ...cycle(170, 100)]);
  assert.equal(hinge.summary().joint, 'hip');
  assert.equal(hinge.summary().reps, 3);
});

test('a hold or tiny movement counts nothing and never picks a joint', () => {
  const c = E.createGenericCounter();
  runJoint(c, 'elbow', Array.from({ length: 60 }, (_, i) => 120 + (i % 2) * 8));
  const s = c.summary();
  assert.equal(s.reps, 0);
  assert.equal(s.joint, null);
});

test('jitter on a real movement does not add reps', () => {
  const c = E.createGenericCounter();
  const noisy = [...cycle(165, 50), ...cycle(165, 50)].map((d, i) => d + (i % 2 ? 4 : -4));
  runJoint(c, 'elbow', [165, 165, ...noisy]);
  assert.equal(c.summary().reps, 2);
});

test('general counter reports step-back and unreliable tracking like the squat one', () => {
  const c = E.createGenericCounter();
  let last;
  for (let i = 0; i < 20; i += 1) last = c.push(jointPose('elbow', 100, 0.2), 1);
  assert.equal(last.cue, 'step_back');
  assert.equal(c.summary().reliable, false);
  assert.equal(c.push(null, 1).cue, 'no_body');
});

test('createCounter gives squats the depth rule and everything else the general counter', () => {
  const squat = E.createCounter('Back Squat');
  const curl = E.createCounter('Dumbbell curl');
  squat.push(jointPose('knee', 170), 1);
  curl.push(jointPose('elbow', 170), 1);
  assert.equal(squat.summary().joint, undefined);   // squat summary has no joint field
  assert.equal(curl.summary().joint, null);          // general counter has not locked yet
});
