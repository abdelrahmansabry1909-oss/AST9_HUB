import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../js/formCheckEngine.js', import.meta.url), 'utf8');
const FC = readFileSync(new URL('../../js/formCheck.js', import.meta.url), 'utf8');
const sandbox = {};
vm.runInNewContext(src, sandbox);
const E = sandbox.FormCheckEngine;
const plain = (x) => JSON.parse(JSON.stringify(x));   // the engine runs in a vm: its arrays are not this realm's

// One limb: proximal point above the vertex, distal point `interior` degrees round from it (180 = straight down).
function limb(measure, interior, { side = 0, vis = 0.9 } = {}) {
  const m = E.LIMIT_MEASURES[measure];
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const V = { x: 0.5, y: 0.5 }, a = (interior * Math.PI) / 180;
  const at = (p) => ({ x: p.x, y: p.y, visibility: vis });
  if (measure === 'ankle_dorsiflexion') {   // shin up from the ankle; the heel sits below and behind it, the toe along the heel-to-toe line
    const heel = { x: V.x - 0.03, y: V.y + 0.08 };
    lm[E.LM.knee[side]] = at({ x: V.x, y: V.y - 0.2 });
    lm[E.LM.ankle[side]] = at(V);
    lm[E.LM.heel[side]] = at(heel);
    lm[E.LM.foot[side]] = at({ x: heel.x + 0.15 * Math.sin(a), y: heel.y - 0.15 * Math.cos(a) });
    return lm;
  }
  lm[E.LM[m.pts[0]][side]] = at({ x: V.x, y: V.y - 0.2 });
  lm[E.LM[m.pts[1]][side]] = at(V);
  lm[E.LM[m.pts[2]][side]] = at({ x: V.x + 0.2 * Math.sin(a), y: V.y - 0.2 * Math.cos(a) });
  return lm;
}
const row = (o) => Object.assign({ region: 'knee', measure: 'knee_flexion', side: 'both', action: 'set', max_angle_deg: 90, min_angle_deg: null, margin_deg: 10, set_at: '2026-12-01T10:00:00Z', exercise_key: null }, o);
const lim = (o) => Object.assign({ region: 'knee', measure: 'knee_flexion', side: 'both', maxAngle: 90, minAngle: null, margin: 10 }, o);
const run = (limit, frames) => {   // frames: [measure interior angle, opts]
  const m = E.createLimitMonitor([limit]);
  let r, t = 0;
  frames.forEach(([deg, o]) => { r = m.push(limb(limit.measure, deg, o), 1, t); t += 33; });
  return { r, m };
};

test('exerciseKey: spellings of one exercise give one key, nothing else survives', () => {
  assert.equal(E.exerciseKey('Hip Thrust (BB)'), 'hip thrust bb');
  assert.equal(E.exerciseKey("  Farmer's   Carry "), 'farmer s carry');
  assert.equal(E.exerciseKey('Curl & Press'), 'curl and press');
  assert.equal(E.exerciseKey('   '), null);
  assert.equal(E.exerciseKey(null), null);
  assert.ok(E.exerciseKey('x'.repeat(200)).length <= 80);
});

test('currentLimits: a row for this exercise beats an all-exercises row; other exercises are ignored', () => {
  const rows = [row({ max_angle_deg: 120 }), row({ exercise_key: 'squat', max_angle_deg: 80, set_at: '2026-11-01T10:00:00Z' }), row({ exercise_key: 'lunge', max_angle_deg: 60 })];
  assert.equal(E.currentLimits(rows, 'Squat')[0].maxAngle, 80);        // older, but made for this exercise
  assert.equal(E.currentLimits(rows, 'Lunge')[0].maxAngle, 60);
  assert.equal(E.currentLimits(rows, 'Row')[0].maxAngle, 120);         // falls back to all exercises
  assert.equal(E.currentLimits(rows)[0].maxAngle, 120);               // no exercise given: only all-exercises rows
});

test('currentLimits: a lift on one exercise means no limit there, even when an all-exercises limit exists', () => {
  const rows = [row({ max_angle_deg: 120 }), row({ exercise_key: 'squat', action: 'lifted', max_angle_deg: null, set_at: '2026-12-05T10:00:00Z' })];
  assert.deepEqual(plain(E.currentLimits(rows, 'Squat')), []);
  assert.equal(E.currentLimits(rows, 'Lunge').length, 1);
  const later = rows.concat(row({ exercise_key: 'squat', max_angle_deg: 70, set_at: '2026-12-09T10:00:00Z' }));
  assert.equal(E.currentLimits(later, 'Squat')[0].maxAngle, 70);       // a new row after the lift sets it again
});

test('currentLimits: a min-only row is a limit, a set row with neither end is not, one both-sides row is one pair limit', () => {
  const minOnly = E.currentLimits([row({ max_angle_deg: null, min_angle_deg: 10 })]);
  assert.equal(minOnly.length, 1);
  assert.equal(minOnly[0].minAngle, 10);
  assert.equal(minOnly[0].maxAngle, null);
  assert.deepEqual(plain(E.currentLimits([row({ max_angle_deg: null, min_angle_deg: null })])), []);
  assert.deepEqual(plain(E.currentLimits([row()]).map((l) => l.side)), ['both']);
  assert.deepEqual(plain(E.currentLimits([row({ side: 'left' })]).map((l) => l.side)), ['left']);
  assert.deepEqual(plain(E.currentLimits([row({ measure: 'shoulder_elevation', region: 'shoulder' })]).map((l) => l.side)), ['left', 'right']);   // the shoulder keeps one limit per arm
});

test('zoneForRange: red outside both ends, amber inside each margin, green between', () => {
  const l = { minAngle: 10, maxAngle: 90, margin: 10 };
  const z = (a, prev, pb) => E.zoneForRange(a, l, prev, undefined, pb);
  assert.equal(z(50), 'green');
  assert.equal(z(85), 'amber');
  assert.equal(z(91), 'red');
  assert.equal(z(15), 'amber');
  assert.equal(z(9), 'red');
  assert.equal(z(null), 'unknown');
  assert.equal(z(11, 'red', 'min'), 'red');      // hysteresis at the low end
  assert.equal(z(14, 'red', 'min'), 'amber');
  assert.equal(z(89, 'red', 'max'), 'red');
  assert.equal(E.zoneForRange(5, { minAngle: 10, margin: 10 }, 'green'), 'red');                 // min only
  assert.equal(E.zoneForRange(500, { minAngle: 10, margin: 10 }, 'green'), 'green');
});

test('bandsForRange: red, amber, green, amber, red across the measure range; a missing end drops its bands', () => {
  const b = (l) => plain(E.bandsForRange(l, [0, 160]).map((x) => [x.zone, x.from, x.to]));
  assert.deepEqual(b({ minAngle: 10, maxAngle: 90, margin: 10 }), [['red', 0, 10], ['amber', 10, 20], ['green', 20, 80], ['amber', 80, 90], ['red', 90, 160]]);
  assert.deepEqual(b({ maxAngle: 90, margin: 10 }), [['green', 0, 80], ['amber', 80, 90], ['red', 90, 160]]);
  assert.deepEqual(b({ minAngle: 10, margin: 10 }), [['red', 0, 10], ['amber', 10, 20], ['green', 20, 160]]);
});

test('every joint reads 0 at neutral and grows with the movement (coach convention, not the raw interior angle)', () => {
  const read = (measure, interior) => run(lim({ measure, region: E.LIMIT_MEASURES[measure].region, maxAngle: 170 }), Array(6).fill([interior])).r.arms[0].angle;
  assert.equal(read('knee_flexion', 180), 0);
  assert.ok(Math.abs(read('knee_flexion', 90) - 90) < 0.2);
  assert.equal(read('elbow_flexion', 180), 0);
  assert.ok(Math.abs(read('elbow_flexion', 45) - 135) < 0.2);
  assert.equal(read('hip_flexion', 180), 0);
  assert.ok(Math.abs(read('hip_flexion', 100) - 80) < 0.2);
  assert.ok(Math.abs(read('ankle_dorsiflexion', 90)) < 0.2);          // standing neutral
  assert.ok(Math.abs(read('ankle_dorsiflexion', 70) - 20) < 0.2);     // shin tipped forward
  assert.equal(read('shoulder_elevation', 0), 0);
  assert.ok(Math.abs(read('shoulder_elevation', 135) - 135) < 0.2);
});

test('ankle: the foot direction is heel to toe, so an ankle above the toe still reads neutral', () => {
  const lm = limb('ankle_dorsiflexion', 90);
  assert.ok(lm[E.LM.foot[0]].y > lm[E.LM.ankle[0]].y);   // the toe is lower than the ankle point, as on a real foot
  const m = E.createLimitMonitor([lim({ measure: 'ankle_dorsiflexion', region: 'ankle', maxAngle: 10 })]);
  let r; for (let i = 0; i < 6; i += 1) r = m.push(lm, 1, i * 33);
  assert.ok(Math.abs(r.arms[0].angle) < 0.5);
  assert.equal(r.arms[0].zone, 'green');
  assert.deepEqual(plain(m.push(limb('ankle_dorsiflexion', 90, { vis: 0 }), 1, 300).events.map((e) => e.missing)), [['knee', 'ankle', 'heel', 'foot']]);
});

test('trunk lean: 0 upright, grows as the trunk tips, read from both hips and both shoulders', () => {
  const body = (lean) => {
    const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0.9 }));
    const a = (lean * Math.PI) / 180;
    [0, 1].forEach((s) => {
      lm[E.LM.hip[s]] = { x: 0.45 + 0.1 * s, y: 0.7, visibility: 0.9 };
      lm[E.LM.shoulder[s]] = { x: 0.45 + 0.1 * s + 0.3 * Math.sin(a), y: 0.7 - 0.3 * Math.cos(a), visibility: 0.9 };
    });
    return lm;
  };
  const m = E.createLimitMonitor([lim({ region: 'lumbar', measure: 'trunk_lean', side: 'both', maxAngle: 30 })]);
  let r; for (let i = 0; i < 6; i += 1) r = m.push(body(0), 1, i * 33);
  assert.equal(r.arms.length, 1);
  assert.ok(r.arms[0].angle < 1);
  assert.equal(r.arms[0].zone, 'green');
  for (let i = 6; i < 40; i += 1) r = m.push(body(50), 1, i * 33);
  assert.ok(Math.abs(r.arms[0].angle - 50) < 1);
  assert.equal(r.arms[0].zone, 'red');
  assert.equal(r.arms[0].points.length, 4);
});

test('trunk lean is only a limit for a named exercise (lying flat reads 90), and its side never hides it', () => {
  const t = (o) => row(Object.assign({ region: 'lumbar', measure: 'trunk_lean', max_angle_deg: 30 }, o));
  assert.deepEqual(plain(E.currentLimits([t({})], 'Plank')), []);                                   // all-exercises trunk row is ignored
  assert.equal(E.currentLimits([t({ exercise_key: 'plank' })], 'Plank').length, 1);
  assert.equal(E.currentLimits([t({ exercise_key: 'plank', side: 'left' })], 'Plank').length, 1);  // a side on a one-per-body measure does not drop it
});

test('a minimum only counts once the joint has been inside the range: walking into position is not red', () => {
  const l = lim({ maxAngle: null, minAngle: 20 });
  const m = E.createLimitMonitor([l]);
  let t = 0, events = [], r;
  const go = (deg, n) => { for (let i = 0; i < n; i += 1) { r = m.push(limb('knee_flexion', deg), 1, t); t += 33; events.push(...r.events.map((e) => e.type)); } };
  go(175, 8);                                    // standing straight: 5 degrees of bend, below the minimum
  assert.notEqual(r.arms[0].zone, 'red');
  assert.ok(!events.includes('enter_red'));
  go(140, 12);                                   // bends to 40 degrees: inside the range, now armed
  assert.equal(r.arms[0].zone, 'green');
  go(178, 12);                                   // straightens again: now red, below the minimum
  assert.equal(r.arms[0].zone, 'red');
  assert.equal(r.arms[0].bound, 'min');
  assert.equal(events.filter((e) => e === 'enter_red').length, 1);
});

test('crossing the maximum is red with bound max, and leaving it sends exit_red', () => {
  const l = lim({ maxAngle: 90, minAngle: 10 });
  const { r, m } = run(l, [[180], [180], [180], [180], [180], [30], [30], [30], [30], [30], [30], [30]]);
  assert.equal(r.arms[0].zone, 'red');
  assert.equal(r.arms[0].bound, 'max');
  const out = []; for (let i = 0; i < 14; i += 1) out.push(...m.push(limb('knee_flexion', 130), 1, 1000 + i * 33).events.map((e) => e.type));
  assert.equal(out.filter((t) => t === 'exit_red').length, 1);
  assert.equal(m.summary()[0].crossings, 1);
  assert.ok(m.summary()[0].maxSeen > 90 && m.summary()[0].minSeen < 90);
});

test('a both-sides limit on a side-on joint: the limb the camera sees decides, the hidden one is not "not in view"', () => {
  const l = lim({ side: 'both', maxAngle: 100 });
  const m = E.createLimitMonitor([l]);
  let r; for (let i = 0; i < 6; i += 1) r = m.push(limb('knee_flexion', 175, { side: 0 }), 1, i * 33);   // only the left leg is in view
  assert.equal(r.arms.length, 1);
  assert.equal(r.arms[0].zone, 'green');
  assert.equal(r.worst, 'green');
  const m2 = E.createLimitMonitor([l]);
  assert.equal(m2.push(limb('knee_flexion', 175, { vis: 0 }), 1, 0).arms[0].zone, 'unknown');
  const both = E.createLimitMonitor([l]);
  const lm = limb('knee_flexion', 175, { side: 0 }); const right = limb('knee_flexion', 40, { side: 1 });
  [24, 26, 28].forEach((i) => { lm[i] = right[i]; });   // right leg is the one that is bent too far
  for (let i = 0; i < 20; i += 1) r = both.push(lm, 1, i * 33);
  assert.equal(r.arms[0].zone, 'red');                   // the worse limb is shown
});

test('limitArc: the arc for a flexion joint starts along the straight line and sweeps toward the bent side', () => {
  const prox = { x: 100, y: 50 }, vertex = { x: 100, y: 100 }, distal = { x: 150, y: 100 };   // bent: the lower leg points to the right
  const flex = { off: 180, sgn: -1 };
  const [a0, a1, ccw] = E.limitArc(prox, vertex, distal, { from: 0, to: 90 }, flex);
  const pt = (rad) => [Math.round(Math.cos(rad)) + 0, Math.round(Math.sin(rad)) + 0].map((v) => (Object.is(v, -0) ? 0 : v));
  const ends = [pt(a0), pt(a1)].map(String).sort();   // the arc spans the straight-down line (0 degrees of bend) and the pointing-right line (90)
  assert.deepEqual(ends, ['0,1', '1,0']);
  assert.equal(ccw, false);
  assert.equal(typeof ccw, 'boolean');
  const v1 = E.limitArc({ x: 100, y: 150 }, { x: 100, y: 100 }, { x: 150, y: 100 }, { from: 0, to: 90 });   // shoulder, no conv: v1 call shape
  assert.deepEqual(pt(v1[0]), [0, 1]);
});

test('the voice names the joint and the end that was crossed, and never talks about injury', () => {
  const M = E.LIMIT_MEASURES;
  assert.equal(E.LIMIT_LINES.red(M.shoulder_elevation), "That is past your coach's limit. Lower your arm.");   // v1 wording unchanged
  assert.equal(E.LIMIT_LINES.red(M.knee_flexion, 'max'), "That is past your coach's knee limit. Bend less.");
  assert.equal(E.LIMIT_LINES.red(M.knee_flexion, 'min'), "That is past your coach's knee limit. Do not straighten fully.");
  Object.keys(M).forEach((k) => ['max', 'min'].forEach((b) => assert.ok(!/pain|hurt|injur|damage|danger|risk/i.test(E.LIMIT_LINES.red(M[k], b) + M[k].tip))));
});

test('limitChip: one limit shows its range, several show a count and the joint that matters, v1 text is unchanged', () => {
  const state = (limits) => ({ status: 'ready', limits });
  const L = (o) => lim(o);
  assert.equal(E.limitChip(state([L({ maxAngle: 90 })]), { worst: 'green' }).text, 'Knee ≤ 90°');
  assert.equal(E.limitChip(state([L({ maxAngle: 90, minAngle: 10 })]), { worst: 'green' }).text, 'Knee 10–90°');
  assert.equal(E.limitChip(state([L({ minAngle: 10, maxAngle: null })]), { worst: 'green' }).text, 'Knee ≥ 10°');
  const two = state([L({ maxAngle: 90 }), L({ measure: 'elbow_flexion', region: 'elbow', maxAngle: 120 })]);
  const view = { worst: 'red', arms: [{ measure: 'knee_flexion', angle: 95, zone: 'red' }, { measure: 'elbow_flexion', angle: 40, zone: 'green' }] };
  assert.equal(E.limitChip(two, view).text, '2 limits · Knee 95°');
  assert.equal(E.limitChip(two, view).tone, 'red');
  assert.equal(E.limitChip(two, { worst: 'unknown', arms: [] }).text, '2 limits · not in view');
  assert.equal(E.limitChip(state([L({ measure: 'shoulder_elevation', region: 'shoulder', side: 'left', maxAngle: 140 })]), { worst: 'green' }).text, 'Limit 140°');
});

test('limitWorstArm: the arm furthest past its end, or null when none is red', () => {
  const a = (angle, zone, bound, l) => ({ angle, zone, bound, limit: l });
  const view = { arms: [a(95, 'red', 'max', { maxAngle: 90 }), a(5, 'red', 'min', { minAngle: 30 }), a(40, 'green', null, { maxAngle: 90 })] };
  assert.equal(E.limitWorstArm(view).angle, 5);
  assert.equal(E.limitWorstArm({ arms: [a(40, 'green', null, {})] }), null);
});

// ── counting must adapt to a limit, never break ──
function squatKnee(interior) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0.9 }));
  const a = (interior * Math.PI) / 180;
  lm[E.LM.hip[0]] = { x: 0.5, y: 0.3, visibility: 0.9 };
  lm[E.LM.knee[0]] = { x: 0.5, y: 0.5, visibility: 0.9 };
  lm[E.LM.ankle[0]] = { x: 0.5 + 0.2 * Math.sin(a), y: 0.5 - 0.2 * Math.cos(a), visibility: 0.9 };
  return lm;
}
function squats(opts, depthInterior) {
  const c = E.createCounter('Squat', opts);
  let t = 0;
  const go = (from, to, n) => { for (let i = 1; i <= n; i += 1) { c.push(squatKnee(from + ((to - from) * i) / n), 1, t); t += 33; } };
  go(170, 170, 10); go(170, depthInterior, 15); go(depthInterior, depthInterior, 6); go(depthInterior, 170, 15); go(170, 170, 6);
  return c.summary();
}

test('counterOptions: a knee-bend cap on a squat sets flexCap; a limit on another joint changes nothing', () => {
  assert.equal(E.counterOptions([lim({ maxAngle: 60 })], 'Back squat').flexCap, 60);
  assert.equal(E.counterOptions([lim({ maxAngle: 60 })], 'Back squat').respectLimit, true);
  assert.equal(E.counterOptions([lim({ maxAngle: 60 })], 'Lateral raise').respectLimit, false);
  assert.equal(E.counterOptions([lim({ maxAngle: 60 })], 'Lateral raise').flexCap, null);
  assert.equal(E.counterOptions([lim({ measure: 'shoulder_elevation', region: 'shoulder', maxAngle: 140 })], 'Lateral raise').respectLimit, true);
  assert.equal(E.counterOptions([], 'Back squat').respectLimit, false);
});

test('squat with a knee cap: the depth target moves inside the cap, so the allowed rep still counts', () => {
  const plainSquat = squats(undefined, 122);                  // 58 degrees of bend: just inside the cap, shallower than the usual target
  assert.equal(plainSquat.reps, 0);
  assert.equal(plainSquat.shallow, 1);
  const capped = squats(E.counterOptions([lim({ maxAngle: 60 })], 'Back squat'), 122);
  assert.equal(capped.reps, 1);
  assert.equal(capped.shallow, 0);
});

test('without a limit nothing about counting changes: same reps with and without options', () => {
  assert.equal(squats(undefined, 90).reps, 1);
  assert.equal(squats({ flexCap: null, respectLimit: false }, 90).reps, 1);
  assert.equal(squats(E.counterOptions([lim({ maxAngle: 120 })], 'Back squat'), 90).reps, 1);   // a loose cap leaves the usual depth
});

test('limits take priority over coaching: the "reach further" lines are replaced and the live cue is dropped', () => {
  assert.match(src, /Reach a little further\|small reps\? \(was\|were\) not counted/);
  assert.match(src, /st\.cue === 'small_rep' \|\| st\.cue === 'go_deeper'\)\) st\.cue = null/);
  const c = E.createCounter('Lateral raise', { respectLimit: true });
  assert.equal(typeof c.push, 'function');
  assert.equal(c.summary().coaching, null);
});

test('counterOptions: a range too small for one rep is not countable, and the cap margin sets how far inside the cap the target sits', () => {
  const o = (l, name) => E.counterOptions(l, name);
  assert.equal(o([lim({ maxAngle: 30 })], 'Back squat').countable, false);                      // a squat needs about 40 degrees of bend
  assert.equal(o([lim({ maxAngle: null, minAngle: 30 })], 'Back squat').countable, false);      // a minimum that standing straight breaks
  assert.equal(o([lim({ measure: 'shoulder_elevation', region: 'shoulder', maxAngle: 40 })], 'Lateral raise').countable, false);
  assert.equal(o([lim({ maxAngle: 60 })], 'Back squat').countable, true);
  assert.equal(o([], 'Back squat').countable, true);
  assert.equal(o([lim({ maxAngle: 90 }), lim({ maxAngle: 60 })], 'Back squat').flexCap, 60);    // the tighter cap wins, in either order
  assert.equal(o([lim({ maxAngle: 60 }), lim({ maxAngle: 90 })], 'Back squat').flexCap, 60);
  assert.equal(o([lim({ maxAngle: 60, margin: 10 })], 'Back squat').flexMargin, 10);
  assert.equal(o([lim({ measure: 'hip_flexion', region: 'hip', maxAngle: 60 })], 'Leg raise').respectLimit, true);   // a hip cap also covers leg raises
});

test('squat cap: the target sits a full margin inside the cap, so a counted rep is not in the amber band', () => {
  const margin10 = E.counterOptions([lim({ maxAngle: 60, margin: 10 })], 'Back squat');
  assert.equal(squats(margin10, 128).reps, 1);                                              // 52 degrees of bend: 8 inside the cap
  assert.equal(squats({ flexCap: 60, flexMargin: 5, respectLimit: true }, 128).reps, 0);    // a 5 degree margin would ask for 55
});

test('limit priority: with a limit on the counted joint a small rep gives no cue, without one it does', () => {
  const arms = (d) => {
    const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0.9 })), a = (d * Math.PI) / 180;
    [0, 1].forEach((s) => {
      const sx = 0.4 + 0.2 * s, dir = s ? 1 : -1;
      lm[E.LM.shoulder[s]] = { x: sx, y: 0.5, visibility: 0.9 };
      lm[E.LM.elbow[s]] = { x: sx + dir * 0.2 * Math.sin(a), y: 0.5 + 0.2 * Math.cos(a), visibility: 0.9 };
      lm[E.LM.wrist[s]] = { x: sx + dir * 0.4 * Math.sin(a), y: 0.5 + 0.4 * Math.cos(a), visibility: 0.9 };
      lm[E.LM.hip[s]] = { x: sx, y: 0.8, visibility: 0.9 };
    });
    return lm;
  };
  const cuesFor = (opts) => {
    const c = E.createCounter('Lateral raise', opts), cues = new Set();
    let t = 0;
    [[5, 35], [30, 20], [5, 25]].forEach(([d, n]) => { for (let i = 0; i < n; i += 1) { const st = c.push(arms(d), 1, t); t += 33; if (st.cue) cues.add(st.cue); } });
    return cues;
  };
  assert.ok(cuesFor(undefined).has('small_rep'));
  assert.ok(!cuesFor({ respectLimit: true }).has('small_rep'));
});

test('limitChip: the joint shown for several limits is the red one even when a green arm comes first', () => {
  const state = { status: 'ready', limits: [lim({ maxAngle: 90 }), lim({ measure: 'elbow_flexion', region: 'elbow', maxAngle: 120 })] };
  const view = { worst: 'red', arms: [{ measure: 'elbow_flexion', angle: 40, zone: 'green' }, { measure: 'knee_flexion', angle: 95, zone: 'red' }] };
  assert.equal(E.limitChip(state, view).text, '2 limits · Knee 95°');
});

test('bandsForRange never draws outside the measure range', () => {
  const b = E.bandsForRange({ maxAngle: 175, margin: 10 }, [0, 160]);
  assert.ok(b.every((x) => x.from >= 0 && x.to <= 160));
});

test('a range too small for a rep counts nothing: reps stay 0 even when the client crosses the cap', () => {
  const opts = E.counterOptions([lim({ maxAngle: 30 })], 'Back squat');
  assert.equal(opts.countable, false);
  assert.equal(squats(opts, 90).reps, 0);
  assert.equal(squats(opts, 90).coaching, null);
});

test('limitArc: near a straight limb the side of the previous frame is kept; a clearly bent limb ignores it', () => {
  const prox = { x: 100, y: 50 }, vertex = { x: 100, y: 100 };
  const nearlyStraight = { x: 100.5, y: 150 };   // about 0.6 degrees off the line
  assert.equal(E.limitArc(prox, vertex, nearlyStraight, { from: 0, to: 30 }, undefined, 1)[3], 1);
  assert.equal(E.limitArc(prox, vertex, nearlyStraight, { from: 0, to: 30 }, undefined, -1)[3], -1);
  const bent = { x: 150, y: 150 };
  assert.equal(E.limitArc(prox, vertex, bent, { from: 0, to: 30 }, undefined, -1)[3], E.limitArc(prox, vertex, bent, { from: 0, to: 30 })[3]);
});

test('the foot is knee, ankle, heel, toe in every layer; dots only on real joints; shared joints dedupe', () => {
  assert.deepEqual(Array.from(E.LIMIT_MEASURES.ankle_dorsiflexion.draw), ['knee', 'ankle', 'heel', 'foot']);
  assert.deepEqual(Array.from(E.LIMIT_MEASURES.ankle_dorsiflexion.drawIdx(0)), [25, 27, 29, 31]);
  assert.match(FC, /Darc \? \[P4\[0\], V\] : \[P4\[0\], V, D\]/);   // no dot on the heel or the toe
  assert.match(FC, /if \(seen\.has\(d\.key\)\) return;/);
  // the skeleton draws the foot as ankle-heel and heel-toe, never ankle-toe (data inside an IIFE, so a source check is all there is)
  assert.match(FC, /\[27, 29, 0\.6\], \[29, 31, 0\.65\]/);
  assert.ok(!/\[27, 31, /.test(FC));
});

test('every landmark a limit draws is one the camera smooths into skin.pts (the ankle needs the heel)', () => {
  const tracked = FC.match(/const TRACKED = \[([^\]]+)\]/)[1].split(',').map((x) => Number(x.trim()));
  Object.keys(E.LIMIT_MEASURES).forEach((k) => {
    [0, 1].forEach((s) => E.LIMIT_MEASURES[k].drawIdx(s).forEach((i) => assert.ok(tracked.includes(i), `${k} side ${s} landmark ${i}`)));
  });
});

test('limitArc: a limb about 10 degrees off straight uses its own side, not the previous one', () => {
  const prox = { x: 100, y: 50 }, vertex = { x: 100, y: 100 }, tenOff = { x: 100 + 50 * Math.sin(10 * Math.PI / 180), y: 100 + 50 * Math.cos(10 * Math.PI / 180) };
  assert.equal(E.limitArc(prox, vertex, tenOff, { from: 0, to: 30 }, undefined, -1)[3], E.limitArc(prox, vertex, tenOff, { from: 0, to: 30 })[3]);
});

test('limit dots carry no number: the name and angle is a pill beside the joint', () => {
  assert.ok(!/numberedPoint|numFont/.test(FC));
  assert.match(FC, /joints\.forEach\(\(d\) => plainPoint\(/);
});

// ── one number per joint, and where the pills sit ────────────────────────────
const ankleView = (angle) => ({ arms: [{ measure: 'ankle_dorsiflexion', zone: angle == null ? 'unknown' : 'green', angle, points: [25, 27, 29, 31] }] });
const kneeView = (angle) => ({ arms: [{ measure: 'knee_flexion', zone: angle == null ? 'unknown' : 'green', angle, points: [23, 25, 27] }] });

test('shownAngle: flexion joints are shown in the coach convention, everything else unchanged', () => {
  assert.equal(E.shownAngle('knee', 170), 10);
  assert.equal(E.shownAngle('elbow', 30), 150);
  assert.equal(E.shownAngle('ankle', 90), 0);
  assert.equal(E.shownAngle('shoulder', 80), 80);
  assert.equal(E.shownAngle('spread', 120), 120);
  assert.equal(E.shownAngle('knee', null), null);
});

test('calf raise: the counter and the ankle limit read the same number from the same frames', () => {
  const counter = E.createCounter('Calf Raise'), mon = E.createLimitMonitor([{ measure: 'ankle_dorsiflexion', side: 'both', minAngle: null, maxAngle: 40 }], null);
  let st, view;
  for (let i = 0; i < 40; i += 1) { const lm = limb('ankle_dorsiflexion', 12); st = counter.push(lm, 1, i * 33); view = mon.push(lm, 1, i * 33); }
  const arm = view.arms.find((a) => a.angle != null);
  assert.ok(arm && st.angle != null);
  assert.equal(Math.round(E.shownAngle('ankle', st.angle)), Math.round(arm.angle));
});

test('jointReadings: one reading per joint, the limit owns a joint the counter counts', () => {
  const calf = { joint: 'ankle', label: 'Ankle', angle: 80, unit: '°', points: [25, 27, 29, 31] };
  const r = E.jointReadings(calf, ankleView(20));
  assert.equal(r.length, 1);
  assert.equal(r[0].key, 27);
  assert.equal(r[0].text, 'Ankle 20°');
  const squat = { joint: 'knee', label: 'Knee', angle: 95, unit: '°', points: [23, 25, 27] };
  assert.deepEqual(plain(E.jointReadings(squat, kneeView(85))).map((x) => x.text), ['Knee 85°']);
  assert.deepEqual(plain(E.jointReadings(squat, { arms: [] })).map((x) => x.text), ['Knee 85°']);   // no limit: the counter's number, in the same convention
  const shoulder = { joint: 'shoulder', label: 'Shoulder', angle: 60, unit: '°', points: [11, 13] };
  const sv = { arms: [{ measure: 'shoulder_elevation', zone: 'green', angle: 75, points: [23, 11, 13, 15] }] };
  assert.deepEqual(plain(E.jointReadings(shoulder, sv)).map((x) => x.text), ['Shoulder 75°']);
  const two = E.jointReadings(squat, { arms: [{ measure: 'elbow_flexion', zone: 'green', angle: 40, points: [11, 13, 15] }] });
  assert.equal(new Set(two.map((x) => x.key)).size, 2);
});

test('jointReadings: an owned joint whose limit is out of view shows no number, never the other convention', () => {
  const calf = { joint: 'ankle', label: 'Ankle', angle: 80, unit: '°', points: [25, 27, 29, 31] };
  assert.equal(E.jointReadings(calf, ankleView(null)).length, 0);
  assert.equal(E.panelReading(calf, ankleView(null)), 'Ankle');
  assert.equal(E.panelReading(calf, ankleView(20)), 'Ankle 20°');
  assert.equal(E.panelReading({ joint: 'knee', label: 'Knee', angle: 170, unit: '°' }, { arms: [] }), 'Knee 10°');
  assert.equal(E.panelReading({ joint: 'knee', label: 'Knee', angle: null, unit: '°' }, { arms: [] }), '');
});

test('jointReadings and panelReading never throw on a missing view, a missing state or a missing point list', () => {
  [[null, null], [{}, {}], [{ joint: 'knee', label: 'Knee', angle: 90 }, undefined], [undefined, { arms: [{ measure: 'nope' }] }]].forEach(([st, v]) => {
    assert.doesNotThrow(() => { E.jointReadings(st, v); E.panelReading(st, v); E.ownsJoint(v, st && st.joint); });
  });
});

test('placeLabels: nothing overlaps, everything stays in the box, the same input gives the same answer', () => {
  const box = { w: 360, bottom: 420 };
  const items = [{ key: 25, x: 180, y: 200, out: { x: 1, y: 0 }, w: 80, h: 24 }, { key: 27, x: 184, y: 210, out: { x: 1, y: 0 }, w: 80, h: 24 }, { key: 23, x: 178, y: 190, out: { x: 1, y: 0 }, w: 80, h: 24 }];
  const a = E.placeLabels(items, box, {});
  const rects = Object.keys(a).map((k) => ({ x: a[k].x, y: a[k].y, w: 80, h: 24 }));
  assert.equal(rects.length, 3);
  rects.forEach((r, i) => {
    assert.ok(r.x - 40 >= 0 && r.x + 40 <= box.w && r.y - 12 >= 0 && r.y + 12 <= box.bottom);
    rects.slice(i + 1).forEach((q) => assert.ok(Math.abs(r.x - q.x) >= 80 || Math.abs(r.y - q.y) >= 24));
  });
  const modes = {}; Object.keys(a).forEach((k) => { modes[k] = a[k].mode; });
  assert.deepEqual(plain(E.placeLabels(items, box, modes)), plain(a));
  assert.deepEqual(plain(E.placeLabels(items.slice().reverse(), box, {})), plain(a));
});

// Real-ish proportions, body height H = 700 px: nose 60 from the top, shoulders 130, hips 370.
const H = 700, neckLen = (g) => Math.hypot(g.end[0] - g.mid[0], g.end[1] - g.mid[1]);
test('neckGeometry: seen from the front it is exactly the old ring and neck (straight down, ring radius from the ears)', () => {
  const g = E.neckGeometry([400, 60], [310, 130], [490, 130], [358, 62], [442, 62], [400, 370]);   // ears 84 px apart, like a real head at this size
  assert.ok(Math.abs(g.R - 84 * 0.75) < 0.5);
  assert.ok(Math.abs(g.end[1] - (60 + g.R)) < 0.5 && Math.abs(g.end[0] - 400) < 0.5);
});

test('neckGeometry: seen from the side the neck is no longer about twice a real neck, and the ring does not collapse', () => {
  const g = E.neckGeometry([425, 62], [392, 130], [408, 130], [418, 64], [421, 64], [400, 370]);
  assert.ok(neckLen(g) <= 0.07 * H, `neck ${neckLen(g)}`);
  assert.ok(g.R >= 0.05 * H, `ring ${g.R}`);
  assert.ok(Math.abs(Math.hypot(g.end[0] - 425, g.end[1] - 62) - g.R) < 0.5);   // the neck ends on the ring edge
});

test('neckGeometry: a nose inside the ring or on the shoulder midpoint draws no neck and no NaN', () => {
  const g = E.neckGeometry([400, 120], [310, 130], [490, 130], null, null, [400, 370]);
  assert.deepEqual(plain(g.end), plain(g.mid));
  const z = E.neckGeometry([400, 130], [310, 130], [490, 130], null, null, null);
  assert.ok(z.end.every(Number.isFinite));
});

test('neckGeometry: no ears and no hips falls back to the shoulder width and never throws', () => {
  const g = E.neckGeometry([400, 60], [310, 130], [490, 130], null, null, null);
  assert.ok(Math.abs(g.R - 54) < 0.5);
  assert.doesNotThrow(() => E.neckGeometry([400, 130], [310, 130], [490, 130], null, null, null));
});

test('stageFit: keepHeight fits the picture by height (feet never cropped); without it, the old cover maths', () => {
  [[640, 480], [480, 640]].forEach(([vw, vh]) => {
    const f = E.stageFit(vw, vh, 390, 449, true);
    if (vw / vh < 390 / 449) { assert.equal(Math.round(f.dh), 449); assert.equal(f.objectFit, 'contain'); assert.ok(f.ox > 0); }
  });
  const wide = E.stageFit(1280, 720, 390, 449, true);   // a frame wider than the stage: still covers, cropping the sides
  assert.equal(wide.objectFit, 'cover');
  assert.ok(wide.ox < 0 && Math.round(wide.dh) === 449);
  const old = (vw, vh, w, h) => { const s = Math.max(w / vw, h / vh); return [vw * s, vh * s]; };
  [[900, 700], [1440, 900], [390, 780]].forEach(([w, h]) => {
    const f = E.stageFit(640, 480, w, h, false);
    assert.deepEqual([f.dw, f.dh], old(640, 480, w, h));
    assert.equal(f.objectFit, 'cover');
  });
});

test('stageReserve: nothing in landscape, the panel height in portrait, and it never shrinks', () => {
  assert.equal(E.stageReserve(740, 360, 200, 0), 0);
  assert.equal(E.stageReserve(390, 780, 550, 0), 238);
  assert.equal(E.stageReserve(390, 780, 600, 238), 238);
  assert.equal(E.stageReserve(390, 780, 500, 238), 288);
  assert.equal(E.stageReserve(390, 780, NaN, 50), 0);
});

test('the phone layout is wired: the picture maps through stageFit and the compact panel is only for a running portrait camera', () => {
  assert.match(FC, /FormCheckEngine\.stageFit\(video\.videoWidth \|\| 640, video\.videoHeight \|\| 480, w, h, reserve > 0\)/);
  assert.match(FC, /const portrait = running && box\.height > box\.width/);
  assert.match(FC, /fc-compact/);
  assert.match(FC, /video\.style\.objectFit !== f\.objectFit/);   // the CSS fit follows the same maths as the skeleton mapping
});

test('placeLabels: last frame\'s mode is kept while it is still free, even when it is not the first choice', () => {
  const it = [{ key: 7, x: 180, y: 200, out: { x: 1, y: 0 }, w: 80, h: 24 }];
  assert.equal(E.placeLabels(it, { w: 360, bottom: 420 }, {})[7].mode, 'out');
  assert.equal(E.placeLabels(it, { w: 360, bottom: 420 }, { 7: 'above' })[7].mode, 'above');
});

test('a limit owns only the leg or arm it measures: the counted left knee keeps its own number when only the right knee has a limit', () => {
  const squat = { joint: 'knee', label: 'Knee', angle: 95, unit: '°', points: [23, 25, 27] };
  const rightOnly = { arms: [{ measure: 'knee_flexion', zone: 'unknown', angle: null, points: [24, 26, 28] }] };
  assert.equal(E.ownsJoint(rightOnly, squat), false);
  assert.equal(E.panelReading(squat, rightOnly), 'Knee 85°');
  assert.equal(E.ownsJoint(kneeView(85), squat), true);
  const rightElbowWorst = { arms: [{ measure: 'elbow_flexion', zone: 'amber', angle: 110, points: [12, 14, 16] }] };
  const leftElbow = { joint: 'elbow', label: 'Elbow', angle: 60, unit: '°', points: [11, 13, 15] };
  assert.deepEqual(plain(E.jointReadings(leftElbow, rightElbowWorst)).map((x) => `${x.key}:${x.text}`).sort(), ['13:Elbow 120°', '14:Elbow 110°']);
});

test('the end-of-set message uses the same convention as the live number', () => {
  assert.match(FC, /FormCheckEngine\.shownAngle\(s\.joint, v\)/);
  assert.match(FC, /Math\.min\(a, b\)/);
});

test('placeLabels: a joint at the edge keeps its pill inside, and a joint that cannot fit its pill nearby drops it', () => {
  const edge = E.placeLabels([{ key: 1, x: 355, y: 100, out: { x: -1, y: 0 }, w: 80, h: 24 }], { w: 360, bottom: 420 }, {});
  assert.ok(edge[1] && edge[1].x + 40 <= 360 && edge[1].x - 40 >= 0);
  const none = E.placeLabels([{ key: 1, x: 10, y: 600, out: { x: 1, y: 0 }, w: 80, h: 24 }], { w: 360, bottom: 420 }, {});
  assert.equal(none[1], undefined);
});
