import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sandbox = {};
vm.runInNewContext(readFileSync(new URL('../../js/formCheckEngine.js', import.meta.url), 'utf8'), sandbox);
const E = sandbox.FormCheckEngine;

// Left arm: hip below shoulder on the trunk; the elbow is `deg` away from the arm hanging at the side
// (0 = at the side, 90 = out level, 180 = overhead). `rot` turns the whole body, as when lying down.
function pose(deg, { rot = 0, vis = 0.9, side = 0, hips = true } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  const sh = { x: 0.5, y: 0.5 };
  const turn = (p) => {
    const r = (rot * Math.PI) / 180, dx = p.x - sh.x, dy = p.y - sh.y;
    return { x: sh.x + dx * Math.cos(r) - dy * Math.sin(r), y: sh.y + dx * Math.sin(r) + dy * Math.cos(r), visibility: vis };
  };
  const a = (deg * Math.PI) / 180;
  lm[E.LM.shoulder[side]] = turn(sh);
  lm[E.LM.elbow[side]] = turn({ x: sh.x + 0.2 * Math.sin(a), y: sh.y + 0.2 * Math.cos(a) });
  lm[E.LM.wrist[side]] = turn({ x: sh.x + 0.4 * Math.sin(a), y: sh.y + 0.4 * Math.cos(a) });
  if (hips) lm[E.LM.hip[side]] = turn({ x: sh.x, y: sh.y + 0.3 });
  return lm;
}

const plain = (x) => JSON.parse(JSON.stringify(x));   // the engine runs in a vm: its arrays are not this realm's
const row = (o) => Object.assign({ region: 'shoulder', measure: 'shoulder_elevation', side: 'both', action: 'set', max_angle_deg: 140, margin_deg: 10, set_at: '2026-12-01T10:00:00Z' }, o);

test('zoneFor: green below the amber band, amber within the margin, red past the limit', () => {
  assert.equal(E.zoneFor(125, 140, 10), 'green');
  assert.equal(E.zoneFor(135, 140, 10), 'amber');
  assert.equal(E.zoneFor(140, 140, 10), 'amber');
  assert.equal(E.zoneFor(145, 140, 10), 'red');
  assert.equal(E.zoneFor(130, 140, 10), 'amber');
  assert.equal(E.zoneFor(129, 140, 10), 'green');
});

test('zoneFor: a custom margin moves the amber band', () => {
  assert.equal(E.zoneFor(125, 140, 20), 'amber');
  assert.equal(E.zoneFor(115, 140, 20), 'green');
});

test('zoneFor: hysteresis keeps red and amber from flickering on a boundary', () => {
  assert.equal(E.zoneFor(139, 140, 10, 'red'), 'red');
  assert.equal(E.zoneFor(137, 140, 10, 'red'), 'red');
  assert.equal(E.zoneFor(136, 140, 10, 'red'), 'amber');
  assert.equal(E.zoneFor(139, 140, 10, 'green'), 'amber');
  assert.equal(E.zoneFor(128, 140, 10, 'amber'), 'amber');
  assert.equal(E.zoneFor(126, 140, 10, 'amber'), 'green');
  assert.equal(E.zoneFor(128, 140, 10, 'green'), 'green');
});

test('zoneFor: no angle is unknown, never green', () => {
  assert.equal(E.zoneFor(null, 140, 10), 'unknown');
  assert.equal(E.zoneFor(NaN, 140, 10), 'unknown');
});

test('bandsFor covers 0 to 180 with the limit as the red edge', () => {
  assert.deepEqual(plain(E.bandsFor(140, 10)), [
    { zone: 'green', from: 0, to: 130 }, { zone: 'amber', from: 130, to: 140 }, { zone: 'red', from: 140, to: 180 }]);
});

test('currentLimits: the newest row wins, a lifted row removes the limit', () => {
  const rows = [row({ max_angle_deg: 120, set_at: '2026-12-01T10:00:00Z' }), row({ max_angle_deg: 150, set_at: '2026-12-05T10:00:00Z' })];
  assert.deepEqual(plain(E.currentLimits(rows).map((l) => [l.side, l.maxAngle])), [['left', 150], ['right', 150]]);
  const lifted = rows.concat(row({ action: 'lifted', max_angle_deg: null, set_at: '2026-12-09T10:00:00Z' }));
  assert.deepEqual(plain(E.currentLimits(lifted)), []);
});

test('currentLimits: raising the limit moves the red zone up', () => {
  const low = E.currentLimits([row({ max_angle_deg: 140 })])[0];
  const high = E.currentLimits([row({ max_angle_deg: 140 }), row({ max_angle_deg: 160, set_at: '2026-12-02T10:00:00Z' })])[0];
  assert.equal(E.zoneFor(150, low.maxAngle, low.margin), 'red');
  assert.equal(E.zoneFor(150, high.maxAngle, high.margin), 'amber');
});

test('currentLimits: a side row and a both row compete by time, per arm', () => {
  const rows = [row({ max_angle_deg: 140, set_at: '2026-12-01T10:00:00Z' }), row({ side: 'left', max_angle_deg: 120, set_at: '2026-12-03T10:00:00Z' })];
  assert.deepEqual(plain(E.currentLimits(rows).map((l) => [l.side, l.maxAngle])), [['left', 120], ['right', 140]]);
  const later = rows.concat(row({ max_angle_deg: 150, set_at: '2026-12-04T10:00:00Z' }));
  assert.deepEqual(plain(E.currentLimits(later).map((l) => [l.side, l.maxAngle])), [['left', 150], ['right', 150]]);
});

test('currentLimits: a one-sided limit leaves the other arm unmonitored', () => {
  assert.deepEqual(plain(E.currentLimits([row({ side: 'right' })]).map((l) => l.side)), ['right']);
});

test('currentLimits ignores rows for a measure the engine does not know', () => {
  assert.deepEqual(plain(E.currentLimits([row({ measure: 'trunk_flexion', region: 'lumbar' })])), []);
  assert.deepEqual(plain(E.currentLimits(null)), []);
});

test('shoulder elevation reads 0 at the side, 90 out level and 180 overhead, and ignores body rotation', () => {
  const read = (deg, o) => {
    const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
    return m.push(pose(deg, o), 1, 0).arms[0].angle;
  };
  assert.ok(Math.abs(read(0) - 0) < 0.6);
  assert.ok(Math.abs(read(90) - 90) < 0.6);
  assert.ok(Math.abs(read(180) - 180) < 0.6);
  assert.ok(Math.abs(read(90, { rot: 90 }) - 90) < 0.6);   // lying down, arm straight up: 90 from the trunk, not overhead
  assert.ok(Math.abs(read(90, { rot: -90 }) - 90) < 0.6);
});

test('a lying press does not turn red; the same arm overhead standing does', () => {
  const limits = E.currentLimits([row({ side: 'left' })]);
  const lying = E.createLimitMonitor(limits);
  let r;
  for (let i = 0; i < 10; i += 1) r = lying.push(pose(90, { rot: 90 }), 1, i * 33);
  assert.equal(r.arms[0].zone, 'green');
  const up = E.createLimitMonitor(limits);
  for (let i = 0; i < 10; i += 1) r = up.push(pose(170), 1, i * 33);
  assert.equal(r.arms[0].zone, 'red');
});

test('red needs three frames over the limit, and reports one enter_red event', () => {
  const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  m.push(pose(100), 1, 0);
  const zones = [], events = [];
  for (let i = 1; i <= 6; i += 1) { const r = m.push(pose(175), 1, i * 33); zones.push(r.arms[0].zone); events.push(...r.events.map((e) => e.type)); }
  // the smoothed angle passes the limit on frame 2; red still waits for three frames over it
  assert.ok(zones[1] !== 'red' && zones[2] !== 'red');
  assert.equal(zones[3], 'red');
  assert.equal(zones.at(-1), 'red');
  assert.equal(events.filter((e) => e === 'enter_red').length, 1);
});

test('coming back down gives one exit_red and the summary counts the crossing', () => {
  const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  const events = [];
  let t = 0;
  [100, 175, 175, 175, 175, 175, 60, 60, 60, 60, 60, 60, 60, 60].forEach((d) => { events.push(...m.push(pose(d), 1, t).events.map((e) => e.type)); t += 100; });
  assert.equal(events.filter((e) => e === 'exit_red').length, 1);
  const s = m.summary()[0];
  assert.equal(s.crossings, 1);
  assert.ok(s.maxSeen > 140 && s.redSeconds > 0);
});

test('no hip in view gives unknown and one not_seen event naming the hip, never green', () => {
  const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  m.push(pose(100), 1, 0);
  const r = m.push(pose(100, { hips: false }), 1, 33);
  assert.equal(r.arms[0].zone, 'unknown');
  assert.equal(r.arms[0].angle, null);
  assert.deepEqual(plain(r.events.map((e) => e.type)), ['not_seen']);
  assert.equal(r.worst, 'unknown');
  assert.deepEqual(plain(r.events[0].missing), ['hip']);
  assert.deepEqual(plain(m.push(pose(100, { hips: false }), 1, 66).events), []);   // not repeated every frame
});

test('a left-only limit watches the left arm only', () => {
  const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  const r = m.push(pose(175, { side: 1 }), 1, 0);
  assert.equal(r.arms.length, 1);
  assert.equal(r.arms[0].zone, 'unknown');
});

test('an empty limit list builds a monitor with nothing to watch', () => {
  const m = E.createLimitMonitor([]);
  const r = m.push(pose(175), 1, 0);
  assert.deepEqual(plain(r.arms), []);
  assert.equal(r.worst, 'unknown');
});

test('alert gate: speaks once on entering red, repeats only after the cooldown', () => {
  const g = E.createAlertGate();
  assert.equal(g.step(true, 0), 'red');
  assert.equal(g.step(true, 1000), null);
  assert.equal(g.step(true, 4900), null);
  assert.equal(g.step(true, 5000), 'red');
});

test('alert gate: back-in-range only after a real red spell, and not repeated', () => {
  const g = E.createAlertGate();
  assert.equal(g.step(true, 0), 'red');
  assert.equal(g.step(false, 700), 'back');
  assert.equal(g.step(false, 800), null);
  const quick = E.createAlertGate();
  assert.equal(quick.step(true, 0), 'red');
  assert.equal(quick.step(false, 200), null);   // under 0.5 s of red: no back-in-range line
});

test('alert gate: back-in-range has its own cooldown', () => {
  const g = E.createAlertGate({ cooldownMs: 100 });
  assert.equal(g.step(true, 0), 'red');
  assert.equal(g.step(false, 600), 'back');
  assert.equal(g.step(true, 700), 'red');
  assert.equal(g.step(false, 1300), null);   // 700 ms since the last back line, under 3 s
});

test('an arm out of view from the very first frame still reports not_seen once', () => {
  const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  assert.deepEqual(plain(m.push(pose(100, { hips: false }), 1, 0).events.map((e) => e.type)), ['not_seen']);
  assert.deepEqual(plain(m.push(pose(100, { hips: false }), 1, 33).events), []);
});

test('red then out of view is not exit_red, and the arm is not "back in range"', () => {
  const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  const types = [];
  let t = 0;
  for (let i = 0; i < 8; i += 1) { m.push(pose(175), 1, t); t += 33; }
  types.push(...m.push(pose(175, { hips: false }), 1, t).events.map((e) => e.type));
  assert.ok(!types.includes('exit_red'));
});

test('worst: an unseen limited arm outranks a green one; amber and red outrank both', () => {
  const m = E.createLimitMonitor(E.currentLimits([row()]));
  const lm = pose(60, { side: 0 });                       // left arm green, right arm not in the picture
  let r;
  for (let i = 0; i < 5; i += 1) r = m.push(lm, 1, i * 33);
  assert.deepEqual(plain(r.arms.map((a) => a.zone)), ['green', 'unknown']);
  assert.equal(r.worst, 'unknown');
  const both = pose(60, { side: 0 }); const right = pose(175, { side: 1 });
  right.forEach((p, i) => { if (p.visibility) both[i] = p; });
  const m2 = E.createLimitMonitor(E.currentLimits([row()]));
  for (let i = 0; i < 8; i += 1) r = m2.push(both, 1, i * 33);
  assert.equal(r.worst, 'red');
});

test('a stall while red does not count as red time; no clock falls back to frame time', () => {
  const m = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  for (let i = 0; i < 5; i += 1) m.push(pose(175), 1, i * 33);
  m.push(pose(175), 1, 60000);
  assert.ok(m.summary()[0].redSeconds < 1);
  const n = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })]));
  for (let i = 0; i < 40; i += 1) n.push(pose(175), 1);
  assert.ok(n.summary()[0].redSeconds > 0.5);
});

test('equal set_at: the side-specific row wins whatever the input order', () => {
  const both = row({ max_angle_deg: 150 }), left = row({ side: 'left', max_angle_deg: 120 });
  assert.equal(E.currentLimits([both, left]).find((l) => l.side === 'left').maxAngle, 120);
  assert.equal(E.currentLimits([left, both]).find((l) => l.side === 'left').maxAngle, 120);
});

test('currentLimits: region must match the measure; a missing margin defaults to 10', () => {
  assert.deepEqual(plain(E.currentLimits([row({ region: 'knee' })])), []);
  assert.equal(E.currentLimits([row({ margin_deg: null })])[0].margin, 10);
});

test('zoneFor: non-finite angles are unknown; aspect is applied to the angle', () => {
  assert.equal(E.zoneFor(Infinity, 140, 10), 'unknown');
  assert.equal(E.zoneFor(undefined, 140, 10), 'unknown');
  const lm = pose(45);
  const a = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })])).push(lm, 1, 0).arms[0].angle;
  const b = E.createLimitMonitor(E.currentLimits([row({ side: 'left' })])).push(lm, 16 / 9, 0).arms[0].angle;
  assert.ok(Math.abs(a - 45) < 0.6 && b > a + 10);
});

test('alert gate: unknown (null) holds state; a red spell that was never spoken gets no back line', () => {
  const g = E.createAlertGate();
  assert.equal(g.step(true, 0), 'red');
  assert.equal(g.step(null, 700), null);
  assert.equal(g.step(false, 800), 'back');
  const h = E.createAlertGate();
  assert.equal(h.step(true, 0), 'red');
  assert.equal(h.step(false, 700), 'back');
  assert.equal(h.step(true, 2000), null);    // inside the cooldown: not spoken
  assert.equal(h.step(false, 4000), null);   // so no "back in range" either
});
