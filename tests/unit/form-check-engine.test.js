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

// ── movement counter (every exercise except squats) ─────────────────────────
// A front-facing standing figure, all landmarks seen. Tests move one landmark at a time.
function body(over = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
  const set = (i, x, y) => { lm[i] = { x, y, visibility: 0.9 }; };
  set(11, 0.4, 0.3); set(12, 0.6, 0.3); set(13, 0.4, 0.45); set(14, 0.6, 0.45); set(15, 0.4, 0.58); set(16, 0.6, 0.58);
  set(23, 0.45, 0.55); set(24, 0.55, 0.55); set(25, 0.45, 0.75); set(26, 0.55, 0.75); set(27, 0.45, 0.92); set(28, 0.55, 0.92);
  set(31, 0.5, 0.96); set(32, 0.6, 0.96);
  Object.entries(over).forEach(([i, [x, y]]) => set(Number(i), x, y));
  return lm;
}
const rad = (deg) => (deg * Math.PI) / 180;
// Both arms swung `deg` away from hanging straight down (0 = at the side, 90 = level with the shoulder).
const armLift = (deg) => body({
  13: [0.4 - 0.15 * Math.sin(rad(deg)), 0.3 + 0.15 * Math.cos(rad(deg))],
  14: [0.6 + 0.15 * Math.sin(rad(deg)), 0.3 + 0.15 * Math.cos(rad(deg))],
});
// Left elbow bent to `deg` (180 = straight arm), the upper arm hanging still.
const elbowBend = (deg) => body({ 15: [0.4 + 0.13 * Math.sin(rad(deg)), 0.45 - 0.13 * Math.cos(rad(deg))] });
// Left knee bent to `deg` with the rest of the body still.
const kneeBend = (deg) => body({ 27: [0.45 + 0.2 * Math.sin(rad(180 - deg)) * -1, 0.75 + 0.2 * Math.cos(rad(180 - deg)) * -1] });

const hold = (frame, n) => Array.from({ length: n }, () => frame);
const cycle = (build, from, to, steps = 12) => [...ramp(from, to, steps), ...ramp(to, from, steps)].map(build);
const feed = (counter, frames) => { let last; frames.forEach((f) => { last = counter.push(f, 1); }); return last; };

test('counts side raises from the shoulder after a still start', () => {
  const c = E.createCounter('Lateral raise');
  feed(c, [...hold(armLift(10), 30), ...cycle(armLift, 10, 90), ...cycle(armLift, 10, 90), ...cycle(armLift, 10, 90)]);
  const s = c.summary();
  assert.equal(s.joint, 'shoulder');
  assert.equal(s.reps, 3);
  assert.ok(s.highestAngle >= 70, `top ${s.highestAngle}`);
});

test('walking back from the phone is never counted, only the reps after holding still', () => {
  const c = E.createCounter('Lateral raise');
  const walk = [...cycle(armLift, 10, 90, 6), ...cycle(armLift, 10, 90, 6), ...cycle(armLift, 10, 90, 6)];   // restless setup, never still
  const afterWalk = feed(c, walk);
  assert.equal(afterWalk.reps, 0);
  assert.equal(afterWalk.ready, false);
  assert.equal(afterWalk.cue, 'get_ready');
  feed(c, [...hold(armLift(10), 30), ...cycle(armLift, 10, 90), ...cycle(armLift, 10, 90)]);
  assert.equal(c.summary().reps, 2);
});

test('counting waits for a still start and then says it is ready', () => {
  const c = E.createCounter('Lateral raise');
  assert.equal(feed(c, hold(armLift(10), 10)).ready, false);
  assert.equal(feed(c, hold(armLift(10), 30)).ready, true);
});

test('a lift that stays small is not counted and raises the small-rep cue', () => {
  const c = E.createCounter('Lateral raise');
  feed(c, hold(armLift(10), 30));
  const cues = [];
  [...ramp(10, 40, 10), ...ramp(40, 10, 10)].forEach((d) => cues.push(c.push(armLift(d), 1).cue));
  assert.equal(c.summary().reps, 0);
  assert.equal(c.summary().shallow, 1);
  assert.ok(cues.includes('small_rep'));
});

test('counts curls and presses from the elbow, starting extended or at the bottom', () => {
  const curl = E.createCounter('Dumbbell biceps curl');
  feed(curl, [...hold(elbowBend(165), 30), ...cycle(elbowBend, 165, 50), ...cycle(elbowBend, 165, 50), ...cycle(elbowBend, 165, 50)]);
  assert.equal(curl.summary().joint, 'elbow');
  assert.equal(curl.summary().reps, 3);
  const press = E.createCounter('Seated Shoulder Press');
  feed(press, [...hold(elbowBend(70), 30), ...cycle(elbowBend, 70, 165), ...cycle(elbowBend, 70, 165)]);
  assert.equal(press.summary().reps, 2);
});

test('counts lunges from the knee', () => {
  const c = E.createCounter('Walking lunge');
  feed(c, [...hold(kneeBend(170), 30), ...cycle(kneeBend, 170, 90), ...cycle(kneeBend, 170, 90)]);
  assert.equal(c.summary().joint, 'knee');
  assert.equal(c.summary().reps, 2);
});

test('an unknown exercise follows the joint that moves and ignores the one that stays still', () => {
  const c = E.createCounter('Mystery move');
  const mixed = (deg) => { const e = elbowBend(deg); const k = kneeBend(170); return e.map((p, i) => (i === 27 ? k[i] : p)); };
  feed(c, [...hold(mixed(165), 30), ...cycle(mixed, 165, 60), ...cycle(mixed, 165, 60)]);
  assert.equal(c.summary().joint, 'elbow');
  assert.equal(c.summary().reps, 2);
});

test('a still hold and small tremor count nothing', () => {
  const c = E.createCounter('Lateral raise');
  feed(c, Array.from({ length: 80 }, (_, i) => armLift(10 + (i % 2) * 6)));
  assert.equal(c.summary().reps, 0);
});

test('jitter on a real movement does not add reps', () => {
  const c = E.createCounter('Lateral raise');
  const noisy = [...ramp(10, 90, 14), ...ramp(90, 10, 14), ...ramp(10, 90, 14), ...ramp(90, 10, 14)].map((d, i) => d + (i % 2 ? 4 : -4));
  feed(c, [...hold(armLift(10), 30), ...noisy.map(armLift)]);
  assert.equal(c.summary().reps, 2);
});

test('losing the body gives cues and an unreliable summary', () => {
  const c = E.createCounter('Lateral raise');
  feed(c, hold(armLift(10), 30));
  const unseen = armLift(10).map((p) => ({ ...p, visibility: 0.1 }));
  assert.equal(feed(c, hold(unseen, 20)).cue, 'step_back');
  assert.equal(c.push(null, 1).cue, 'no_body');
  assert.equal(c.summary().reliable, false);
});

test('the squat keeps its depth rule and exposes the same fields the dialog draws', () => {
  const c = E.createCounter('Back Squat');
  const st = c.push(pose(170), 1);
  assert.equal(st.joint, 'knee');
  assert.equal(st.guides.join(), '160,110');
  assert.equal(st.progress, 0);                                  // standing tall: nothing to fill yet
  const deep = run(c, Array(8).fill(105));
  assert.ok(deep.progress > 0.9, `progress ${deep.progress}`);   // bending to depth fills the ring
  assert.equal(E.createCounter('Opening the Airway'), null);
});

// ── which movement rule each exercise gets ──────────────────────────────────
const LIBRARY_SQL = readFileSync(new URL('../../supabase/migrations/20260619000000_system_exercise_library.sql', import.meta.url), 'utf8');
const LIBRARY_NAMES = [...LIBRARY_SQL.matchAll(/^\s*\('((?:[^']|'')+)'\s*,/gm)].map((m) => m[1].replace(/''/g, "'"));

test('the matcher reads all 152 library exercises without failing', () => {
  assert.equal(LIBRARY_NAMES.length, 152);
  LIBRARY_NAMES.forEach((name) => assert.ok(['squat', 'movement', 'hold', 'auto', 'manual'].includes(E.profileFor(name).kind), name));
});

test('exercises map to the joint that does the work', () => {
  const cases = {
    'Back Squat': 'squat', 'Lateral raise': 'shoulder', 'Front raise': 'shoulder', 'Incline Frontal Raise': 'shoulder', 'Arm Swings': 'shoulder',
    'Dumbbell biceps curl': 'elbow', 'Wall Push Up': 'elbow', 'Seated Shoulder Press': 'elbow', 'Single Arm Row': 'elbow', 'Rockback Tricep Extn Bent Arm': 'elbow',
    'Seated Alternating Pull down': 'elbow', 'Bench press': 'elbow', 'Bicep Curl w Neck Turn': 'elbow',
    'Reverse Lunge Into Cross Connect': 'knee', 'Split Squat w/ Goblet AFIR': 'knee', 'Leg press': 'knee', 'Leg extension': 'knee',
    'High Glute Bridge w/ Reaches': 'hip', 'Hamstring Bridge': 'hip', 'Romanian deadlift': 'hip', 'McGill Curl up': 'hip',
    'Side lying ABduction Lift-off': 'thigh', 'Wall Deadbug March (Beginner)': 'thigh', 'Side Plank w/ Hip Abduction (Straight Leg)': 'thigh', 'Hip abduction': 'thigh',
    '3D Calf Raise': 'ankle', 'Single Leg Stand w/ Calf Raise': 'ankle',
    'Double Arm Tea Cup': 'forearm', 'Screwdriver': 'forearm', 'Chest fly': 'spread',
    'Low Crab Hold': 'hold', 'Plank': 'hold', 'Breathing - Learning to Exhale and Closing Front Ribs': 'manual', 'Standing Med Ball Slam': 'shoulder', 'Seated Neck Rotation': 'neckturn',
    'T-Spine Rotation': 'trunkrot', 'Standing Side Bend': 'trunk', 'Neck side bend': 'necktilt', 'Wrist curl': 'wrist', 'Wall Sit': 'hold', 'Lat Hang': 'hold', 'Tall Kneeling Around the World Slam': 'manual', 'Opening the Airway': 'manual', 'Long Lever Plank w/ March': 'thigh',
    'Mystery move': 'auto',
  };
  Object.entries(cases).forEach(([name, id]) => assert.equal(E.profileFor(name).id, id, name));
});

// ── report card: per-rep score, timing and one coaching sentence ─────────────
const timedRun = (counter, degrees) => { let t = 0; degrees.forEach((d) => { t += 33; counter.push(pose(d), 1, t); }); return counter.summary(); };
const squatSet = (downFrames, upFrames, reps) => Array.from({ length: reps }).flatMap(() => [...ramp(175, 90, downFrames), ...ramp(90, 175, upFrames), 175, 175]);

test('a fast drop back up is scored lower and coached to slow down', () => {
  const s = timedRun(E.createSquatCounter(), squatSet(40, 10, 3));
  assert.equal(s.reps, 3);
  assert.equal(s.repDetails.length, 3);
  assert.ok(s.repDetails[0].back < 1, `back ${s.repDetails[0].back}`);
  assert.match(s.coaching, /^Lower slower/);
});

test('a controlled return scores higher and gets a positive line', () => {
  const fast = timedRun(E.createSquatCounter(), squatSet(40, 10, 3));
  const slow = timedRun(E.createSquatCounter(), squatSet(40, 60, 3));
  assert.ok(slow.score > fast.score, `${slow.score} vs ${fast.score}`);
  assert.ok(slow.repDetails.every((r) => r.score >= 0 && r.score <= 100));
  assert.equal(slow.coaching, 'Smooth, even reps. Keep it up.');
});

test('scoreReps rewards range and punishes an uneven rep', () => {
  const even = E.scoreReps([{ out: 1.5, back: 2, peak: 1.5, range: 50 }, { out: 1.5, back: 2, peak: 1.5, range: 50 }]);
  assert.equal(even[1].scoreSteady, 100);
  assert.equal(even[0].scoreRange, 100);
  const uneven = E.scoreReps([{ out: 1.5, back: 2, peak: 1.5, range: 50 }, { out: 0.4, back: 0.4, peak: 1.0, range: 36 }]);
  assert.ok(uneven[1].scoreSteady < 50 && uneven[1].score < even[1].score);
  assert.equal(E.coach([], 0), null);
});

test('state reports the last rep score while counting', () => {
  const c = E.createSquatCounter();
  assert.equal(c.push(pose(175), 1, 1).lastScore, null);
  let last; let t = 0;
  squatSet(40, 60, 1).forEach((d) => { t += 33; last = c.push(pose(d), 1, t); });
  assert.ok(last.lastScore > 0);
});

// ── more joint movements: trunk, neck, wrist ─────────────────────────────────
function upright(over = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
  const set = (i, x, y) => { lm[i] = { x, y, visibility: 0.9 }; };
  set(0, 0.5, 0.18); set(7, 0.46, 0.19); set(8, 0.54, 0.19);
  set(11, 0.4, 0.3); set(12, 0.6, 0.3); set(23, 0.43, 0.6); set(24, 0.57, 0.6);
  set(25, 0.43, 0.8); set(26, 0.57, 0.8); set(27, 0.43, 0.95); set(28, 0.57, 0.95);
  set(13, 0.38, 0.45); set(14, 0.62, 0.45); set(15, 0.37, 0.58); set(16, 0.63, 0.58);
  Object.entries(over).forEach(([i, [x, y]]) => set(Number(i), x, y));
  return lm;
}
const still = (n, f) => Array.from({ length: n }, f);

test('a side bend is counted from how far the trunk leans', () => {
  const c = E.createCounter('Standing Side Bend');
  const rad = (d) => d * Math.PI / 180;
  const lean = (d) => upright({ 11: [0.4 + 0.3 * Math.sin(rad(d)), 0.6 - 0.3 * Math.cos(rad(d))], 12: [0.6 + 0.3 * Math.sin(rad(d)), 0.6 - 0.3 * Math.cos(rad(d))] });
  const frames = [...still(30, () => lean(0)), ...ramp(0, 40, 12), ...ramp(40, 0, 12), ...still(6, () => lean(0))];
  let last; frames.forEach((d, i) => { last = c.push(typeof d === 'number' ? lean(d) : d, 1); });
  assert.equal(last.reps, 1);
  assert.equal(last.joint, 'trunk');
});

test('a neck turn is counted when the nose slides off centre and back', () => {
  const c = E.createCounter('Seated Neck Rotation');
  const turn = (dx) => upright({ 0: [0.5 + dx, 0.18] });
  const frames = [...still(30, () => turn(0)), ...ramp(0, 0.1, 10), ...ramp(0.1, 0, 10), ...ramp(0, -0.1, 10), ...ramp(-0.1, 0, 10), ...still(6, () => turn(0))];
  let last; frames.forEach((d) => { last = c.push(typeof d === 'number' ? turn(d) : d, 1); });
  assert.ok(last.reps >= 1, `reps ${last.reps}`);
  assert.equal(last.joint, 'neckturn');
});

test('a trunk rotation is counted when the shoulders narrow and widen', () => {
  const c = E.createCounter('T-Spine Rotation');
  const rot = (k) => upright({ 11: [0.5 - 0.1 * k, 0.3], 12: [0.5 + 0.1 * k, 0.3] });
  const frames = [...still(30, () => 1), ...ramp(1, 0.2, 12), ...ramp(0.2, 1, 12), ...still(6, () => 1)];
  let last; frames.forEach((k) => { last = c.push(rot(k), 1); });
  assert.equal(last.reps, 1);
});

// ── timed holds ──────────────────────────────────────────────────────────────
test('a plank is timed while you stay steady and the timer pauses when you move', () => {
  const c = E.createCounter('Plank');
  assert.equal(c.summary().started, false);
  let t = 0, last;
  for (let i = 0; i < 20; i += 1) { t += 33; last = c.push(upright(), 1, t); }                       // getting still
  assert.equal(last.ready, true);
  for (let i = 0; i < 90; i += 1) { t += 33; last = c.push(upright(), 1, t); }                       // about 3 s steady
  assert.ok(last.holdSeconds > 2.5 && last.holdSeconds < 3.5, `held ${last.holdSeconds}`);
  assert.equal(last.steady, true);
  for (let i = 0; i < 20; i += 1) { t += 33; last = c.push(upright({ 15: [0.37 + (i % 2) * 0.1, 0.58], 16: [0.63 - (i % 2) * 0.1, 0.58], 27: [0.43 + (i % 2) * 0.1, 0.95] }), 1, t); }   // shaking about
  assert.equal(last.steady, false);
  const held = last.holdSeconds;
  for (let i = 0; i < 20; i += 1) { t += 33; last = c.push(upright({ 15: [0.37 + (i % 2) * 0.1, 0.58], 16: [0.63 - (i % 2) * 0.1, 0.58], 27: [0.43 + (i % 2) * 0.1, 0.95] }), 1, t); }
  assert.ok(last.holdSeconds - held < 0.2, 'timer paused');
  const s = c.summary();
  assert.equal(s.hold, true);
  assert.ok(s.holdSeconds >= 3);
});

test('a hold reports when the body is out of view', () => {
  const c = E.createCounter('Lat Hang');
  assert.equal(c.push(null, 1, 1).cue, 'no_body');
  assert.equal(c.summary().holdSeconds, 0);
});

test('one frame with NaN coordinates does not poison the rest of the set', () => {
  const c = E.createSquatCounter();
  const bad = pose(120); bad[23].x = NaN; bad[25].y = NaN;
  run(c, [175, 175]);
  c.push(bad, 1);                                   // a glitch frame with good visibility but broken coordinates
  run(c, fullRep());
  assert.equal(c.summary().reps, 1);
});
