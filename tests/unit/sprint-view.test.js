import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deriveSprintSegments } from '../../src/neucore/simulation/SprintMetrics.js';
import {
  latestSprintResults, sprintSegmentOptions, sprintTableRows,
  sprintPlaybackLabels, sprintRejectionText,
  SPRINT_LEG_KEYFRAMES, SPRINT_ARM_KEYS, SPRINT_TRUNK_KEYS, SPRINT_AXIAL_KEYS, sprintLegCycle, sprintStartText,
  trunkTurnFor,
} from '../../src/neucore/simulation/sprintViewHelpers.js';

const table = JSON.parse(
  readFileSync(new URL('../../docs/data/sprint_kinematics.json', import.meta.url), 'utf8')
);
const entry = (id) => table.entries.find((candidate) => candidate.id === id);
const value = (id) => entry(id).value;
const cycle = sprintLegCycle(table);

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

test('playback always identifies illustrated movement and display text contains no grading', () => {
  const { segments } = deriveSprintSegments([row('sprint_20m', 3.2), row('split_0_10m', 2)]);
  for (const [state, button] of [['playing', 'Stop'], ['stopped', 'Play']]) {
    const labels = sprintPlaybackLabels(state);
    assert.match(labels.illustration, /^Reference cycle: group average of 79 sprinters at 9\.9 m\/s/);
    assert.match(labels.illustration, /Miyashiro 2019/);
    assert.match(labels.illustration, /not this client, not Bolt\./);
    for (const gap of ['Support phase from data', 'swing timing', 'are assumed', 'swing ankle is interpolated',
      'Arm swing is assumed, not measured', 'opposite thigh', 'Trunk', 'Pelvis and chest', 'read off a figure', 'Nagahara', 'late acceleration, not top speed',
      'pelvic forward tilt is not shown', 'head keeps facing', 'forward as the chest turns (assumed)', 'Flight height', 'step 1-4 angles are not shown', 'feet may slide',
      'bend after touchdown by the measured amounts', 'when they bottom out is assumed', 'smooth curves (assumed shape)']) {
      assert.ok(labels.illustration.includes(gap), `label must name: ${gap}`);
    }
    // Bolt is named only to say this is not him.
    assert.doesNotMatch(labels.illustration.replace('not Bolt.', ''), /\bbolt\b/i);
    assert.equal(labels.button, button);
    const text = JSON.stringify([labels, sprintTableRows(segments), sprintSegmentOptions(segments)]);
    assert.doesNotMatch(text, /\b(grade|score|norm|normative|percentile|risk|good|bad|population)\b/i);
  }
});

test('every drawn angle and swing time is a drawable table entry', () => {
  const allowed = new Set(['measured', 'derived', 'assumed']);
  for (const keys of Object.values(SPRINT_LEG_KEYFRAMES)) {
    for (const { at, angle } of keys) {
      for (const id of [angle, at].filter((id) => !['foot_strike', 'toe_off'].includes(id))) {
        assert.ok(allowed.has(entry(id)?.provenance), `${id} must be a sourced or assumed entry`);
        assert.notEqual(entry(id).drawable, false, `${id} is marked not drawable`);
      }
      if (!['foot_strike', 'toe_off'].includes(at)) assert.equal(entry(at).provenance, 'assumed');
    }
  }
  assert.deepEqual(Object.keys(cycle.legAt(0.3)).sort(), ['ankle', 'knee', 'shank', 'thigh']);
  const withoutEntry = { ...table, entries: table.entries.filter((e) => e.id !== 'top.swing.knee_minimum') };
  assert.throws(() => sprintLegCycle(withoutEntry), /top.swing.knee_minimum/);
  const gapAsAngle = { ...table, entries: table.entries.map((e) => (
    e.id === 'top.toe_off.ankle' ? { ...e, value: null, provenance: 'unsourced' } : e)) };
  assert.throws(() => sprintLegCycle(gapAsAngle), /top.toe_off.ankle/);
});

test('the cycle hits the measured events at foot strike and toe-off and closes on itself', () => {
  for (const [phase, event] of [[0, 'foot_strike'], [value('top.support_fraction'), 'toe_off'], [1, 'foot_strike']]) {
    const leg = cycle.legAt(phase);
    for (const channel of ['thigh', 'shank']) {
      assert.ok(Math.abs(leg[channel] - value(`top.${event}.${channel}_segment`)) < 0.05, `${event} ${channel}`);
    }
    for (const joint of ['knee', 'ankle']) {
      assert.ok(Math.abs(leg[joint] - value(`top.${event}.${joint}`)) < 1e-9, `${event} ${joint}`);
    }
  }
  assert.equal(cycle.cycleHz, value('top.cycle_hz'));
  assert.equal(cycle.oppositeLegOffset, value('top.opposite_leg_phase_offset'));
});

test('in support the knee and ankle bend to their derived minima at the assumed time and no further', () => {
  const support = value('top.support_fraction');
  const at = value('assumed.support.minimum_at') * support;
  assert.equal(entry('assumed.support.minimum_at').provenance, 'assumed');
  for (const joint of ['knee', 'ankle']) {
    const minimum = value(`top.support.${joint}_minimum`);
    assert.equal(entry(`top.support.${joint}_minimum`).provenance, 'derived');
    assert.ok(Math.abs(cycle.legAt(at)[joint] - minimum) < 1e-9, `${joint} at its minimum`);
    const inSupport = Array.from({ length: 2001 }, (_, i) => cycle.legAt((i / 2000) * support)[joint]);
    assert.ok(Math.min(...inSupport) >= minimum - 1e-9, `${joint} passes its minimum`);
  }
  // The bend is measured from the foot-strike angle, and the push from the minimum reaches toe-off.
  assert.ok(Math.abs(value('top.foot_strike.knee') - value('top.support.knee_minimum') - value('top.support.knee_flexion_after_touchdown')) < 1e-9);
  assert.ok(Math.abs(value('top.support.ankle_minimum') + value('top.support.ankle_plantarflexion') - value('top.toe_off.ankle')) < 0.05);
});

test('swing reaches the measured knee minimum and thigh lift and never goes past them', () => {
  const support = value('top.support_fraction');
  const swingPhase = (id) => support + value(id) * (1 - support);
  const kneeMin = value('top.swing.knee_minimum');
  const thighMax = value('top.swing.thigh_lift_maximum');
  assert.ok(Math.abs(cycle.legAt(swingPhase('assumed.swing.knee_minimum_at')).knee - kneeMin) < 1e-9);
  assert.ok(Math.abs(cycle.legAt(swingPhase('assumed.swing.thigh_lift_maximum_at')).thigh - thighMax) < 1e-9);
  const samples = Array.from({ length: 4001 }, (_, i) => cycle.legAt(i / 4000));
  assert.ok(Math.min(...samples.map((leg) => leg.knee)) >= kneeMin - 1e-9);
  assert.ok(Math.max(...samples.map((leg) => leg.thigh)) <= thighMax + 1e-9);
});

test('trunk lean gives back the study\'s hip angle at both events of both legs', () => {
  const support = value('top.support_fraction');
  // The right leg's events come half a cycle after the left's; one trunk serves both.
  for (const [event, at] of [['foot_strike', 0], ['toe_off', support]]) {
    for (const shift of [0, cycle.oppositeLegOffset]) {
      const hip = 180 - cycle.legAt(at).thigh - cycle.trunkAt(at + shift);
      assert.ok(Math.abs(hip - value(`top.${event}.hip`)) < 0.15, `${event} +${shift}: hip ${hip}`);
    }
  }
  for (const id of Object.values(SPRINT_TRUNK_KEYS)) assert.equal(entry(id).provenance, 'derived');
});

test('trunk lean repeats every step and stays between its two derived values', () => {
  const [strike, toeOff] = Object.values(SPRINT_TRUNK_KEYS).map(value);
  for (let i = 0; i <= 400; i += 1) {
    const lean = cycle.trunkAt(i / 400);
    assert.ok(Math.abs(lean - cycle.trunkAt(i / 400 + cycle.oppositeLegOffset)) < 1e-9);
    assert.ok(lean >= Math.min(strike, toeOff) - 1e-9 && lean <= Math.max(strike, toeOff) + 1e-9);
  }
  const noTrunk = { ...table, entries: table.entries.filter((e) => e.id !== SPRINT_TRUNK_KEYS.toeOff) };
  assert.throws(() => sprintLegCycle(noTrunk), /no drawable value/);
});

test('pelvis and chest hit the figure readings at each foot\'s contact, mirrored for the right foot', () => {
  const support = value('top.support_fraction');
  const half = cycle.oppositeLegOffset;
  for (const [name, ids] of Object.entries(SPRINT_AXIAL_KEYS)) {
    const [strike, toeOff] = [value(ids.footStrike), value(ids.toeOff)];
    const at = (p) => cycle.axialAt(p)[name];
    assert.ok(Math.abs(at(0) - strike) < 1e-9, `${name} at left foot strike`);
    assert.ok(Math.abs(at(support) - toeOff) < 1e-9, `${name} at left toe-off`);
    assert.ok(Math.abs(at(half) + strike) < 1e-9, `${name} at right foot strike`);
    assert.ok(Math.abs(at(half + support) + toeOff) < 1e-9, `${name} at right toe-off`);
    const limit = Math.max(Math.abs(strike), Math.abs(toeOff));
    for (let i = 0; i <= 400; i += 1) {
      const p = i / 400;
      assert.ok(Math.abs(at(p) + at(p + half)) < 1e-9, `${name}: the right step mirrors the left`);
      assert.ok(Math.abs(at(p)) <= limit + 1e-9, `${name} passes the figure's values at ${p}`);
    }
  }
});

test('pelvis and chest move smoothly, and only from figure_read entries naming their figure', () => {
  const h = 1e-6;
  for (const [name, ids] of Object.entries(SPRINT_AXIAL_KEYS)) {
    for (const id of Object.values(ids)) {
      assert.equal(entry(id).provenance, 'figure_read');
      assert.equal(entry(id).source, 'nagahara_isbs');
    }
    for (let i = 0; i < 200; i += 1) {
      const p = i / 200;
      const fn = (q) => cycle.axialAt(q)[name];
      const [before, after] = [(fn(p) - fn(p - h)) / h, (fn(p + h) - fn(p)) / h];
      assert.ok(Math.abs(after - before) < 1 + 1e-3 * Math.abs(before), `${name} kinks at ${p}`);
    }
  }
  const view = readFileSync(new URL('../../src/neucore/simulation/SprintView.js', import.meta.url), 'utf8');
  assert.match(view, /cycle\.axialAt\(phase\)/);
  // The thighs and upper arms keep their world orientation, so the pelvis cannot change a leg angle.
  // Thighs, upper arms and the head keep their world orientation as the pelvis and chest turn.
  assert.match(view, /\[L\.thigh, R\.thigh, L\.arm, R\.arm, head\]/);
  assert.match(view, /getObjectByName\('GEO-skeletionskull'\)/);
  // The kept bones start each frame from rest; without this the head, which nothing else poses,
  // carried each frame's correction into the next and spun (DECISION_JOURNAL C10).
  assert.match(view, /kept\.forEach\(\(bone, i\) => bone\.quaternion\.copy\(keptRest\[i\]\)\)/);
});

test('the trunk turn puts the hip-to-notch line at the asked lean', () => {
  // Side-view landmarks of the 3D model at rest, metres: lumbosacral joint, hip joints, notch.
  const sideView = { pivot: [-0.023, 1.062], hip: [-0.020, 0.944], notch: [0.064, 1.394] };
  for (const lean of [12.3, 15.1, 10]) {
    const turn = trunkTurnFor(lean, sideView);
    const [f, u] = [sideView.notch[0] - sideView.pivot[0], sideView.notch[1] - sideView.pivot[1]];
    const [c, s] = [Math.cos(turn * Math.PI / 180), Math.sin(turn * Math.PI / 180)];
    const notch = [sideView.pivot[0] + f * c + u * s, sideView.pivot[1] - f * s + u * c];
    const got = Math.atan2(notch[0] - sideView.hip[0], notch[1] - sideView.hip[1]) * 180 / Math.PI;
    assert.ok(Math.abs(got - lean) < 1e-6, `${lean}: ${got}`);
  }
  assert.ok(trunkTurnFor(15.1, sideView) > trunkTurnFor(12.3, sideView), 'more lean needs more turn');
});

// Finite differences on a dense grid, wrap included. Each cap applies only in its phase:
// the paper reports 443 deg/s knee extension for support, nothing for swing extension.
test('angular velocities stay under the measured peaks in the phase each was measured', () => {
  const steps = 20000;
  const dt = 1 / (steps * cycle.cycleHz);
  const support = value('top.support_fraction');
  const peak = { thighSupport: 0, kneeExtSupport: 0, ankleSupport: 0, kneeFlexSwing: 0, thighLiftSwing: 0 };
  for (let i = 0; i < steps; i += 1) {
    const a = cycle.legAt(i / steps);
    const b = cycle.legAt((i + 1) / steps);
    const rate = (channel) => (b[channel] - a[channel]) / dt;
    if ((i + 0.5) / steps < support) {
      // Hip = 180 - thigh - trunk lean, so hip extension adds the trunk's own rate.
      const trunkRate = (cycle.trunkAt((i + 1) / steps) - cycle.trunkAt(i / steps)) / dt;
      peak.thighSupport = Math.max(peak.thighSupport, -rate('thigh') - trunkRate);
      peak.kneeExtSupport = Math.max(peak.kneeExtSupport, rate('knee'));
      peak.ankleSupport = Math.max(peak.ankleSupport, rate('ankle'));
    } else {
      peak.kneeFlexSwing = Math.max(peak.kneeFlexSwing, -rate('knee'));
      peak.thighLiftSwing = Math.max(peak.thighLiftSwing, rate('thigh'));
    }
  }
  assert.ok(peak.thighSupport < value('top.peak_velocity.hip_extension_support'), `${peak.thighSupport}`);
  assert.ok(peak.kneeExtSupport < value('top.peak_velocity.knee_extension_support'), `${peak.kneeExtSupport}`);
  assert.ok(peak.ankleSupport < value('top.peak_velocity.ankle_plantarflexion'), `${peak.ankleSupport}`);
  assert.ok(peak.kneeFlexSwing < -value('top.peak_velocity.knee_flexion_swing'), `${peak.kneeFlexSwing}`);
  assert.ok(peak.thighLiftSwing < value('top.peak_velocity.thigh_lift'), `${peak.thighLiftSwing}`);
});

// Straight lines between keys turned a corner at every key (a jump in angular velocity), which
// read as robotic. Each joint's velocity must now carry through every key and the trunk's too.
test('joint and trunk velocities carry smoothly through every key', () => {
  const h = 1e-6;
  const rateAt = (fn, p, side) => (side > 0 ? fn(p + h) - fn(p) : fn(p) - fn(p - h)) / h;
  const support = value('top.support_fraction');
  const keyPhases = Object.values(SPRINT_LEG_KEYFRAMES).flat().map(({ at }) => {
    if (at === 'foot_strike') return 0;
    if (at === 'toe_off') return support;
    if (at.startsWith('assumed.support.')) return value(at) * support;
    return support + value(at) * (1 - support);
  });
  for (const p of keyPhases) {
    for (const channel of ['thigh', 'knee', 'ankle']) {
      const fn = (q) => cycle.legAt(q)[channel];
      const [before, after] = [rateAt(fn, p, -1), rateAt(fn, p, 1)];
      assert.ok(Math.abs(after - before) < 1 + 1e-3 * Math.abs(before), `${channel} at ${p}: ${before} vs ${after}`);
    }
    const [before, after] = [rateAt(cycle.trunkAt, p, -1), rateAt(cycle.trunkAt, p, 1)];
    assert.ok(Math.abs(after - before) < 1 + 1e-3 * Math.abs(before), `trunk at ${p}`);
  }
});

test('start text quotes only the set pose and block timings and says the start is not drawn', () => {
  const text = sprintStartText(table);
  for (const id of ['start.set.front_knee', 'start.set.rear_knee', 'start.timing.reaction_s',
    'start.timing.double_leg_push_s', 'start.timing.single_leg_push_s']) {
    assert.ok(text.includes(`${value(id)} `), `${id} missing from start text`);
  }
  assert.match(text, /not drawn/);
  assert.doesNotMatch(text, /\b(grade|score|norm|normative|percentile|risk|good|bad|population)\b/i);
});

// Replaces PR #266's "no limb posing" guard: the figure may move again, but only from the table.
test('the sprint view poses limbs only from the sourced table, never from invented waves', () => {
  const view = readFileSync(new URL('../../src/neucore/simulation/SprintView.js', import.meta.url), 'utf8');
  const helpers = readFileSync(new URL('../../src/neucore/simulation/sprintViewHelpers.js', import.meta.url), 'utf8');
  // Trig is allowed only inside trunkTurnFor, and there only on the trunk's turn angle (geometry,
  // not a wave): the function is cut out before the wave check and its trig is pinned here.
  const solver = helpers.match(/export function trunkTurnFor[\s\S]*?\n}\r?\n/)[0];
  assert.deepEqual(solver.match(/Math\.(sin|cos)\([^)]*\)/g), ['Math.cos(turn * Math.PI / 180)', 'Math.sin(turn * Math.PI / 180)']);
  assert.doesNotMatch(view + helpers.replace(solver, ''), /poseLimb|createIllustration|ILLUSTRATION_CYCLE|Math\.(sin|cos)\(/);
  assert.match(view, /sprintLegCycle\(sprintKinematics\)/);
  assert.match(view, /from '..\/..\/..\/docs\/data\/sprint_kinematics\.json'/);
  // Arms move only through the table-driven armAt; no arm angle is written in the view.
  assert.match(view, /cycle\.armAt\(/);
  assert.match(view, /trunkTurnFor\(cycle\.trunkAt\(phase\)/);
  assert.doesNotMatch(view, /side\.(arm|forearm|ulna)\b[^\n]*\d{2}/);
});

test('arm swing comes only from assumed table entries and gap.arm_swing stays a gap', () => {
  for (const id of Object.values(SPRINT_ARM_KEYS)) {
    assert.equal(entry(id)?.provenance, 'assumed', `${id} must be an assumed entry`);
    assert.match(entry(id).note, /gap\.arm_swing/);
  }
  assert.equal(entry('gap.arm_swing').value, null);
  const withoutElbow = { ...table, entries: table.entries.filter((e) => e.id !== SPRINT_ARM_KEYS.elbowForward) };
  assert.throws(() => sprintLegCycle(withoutElbow), /assumed\.arm\.elbow_with_arm_forward/);
});

test('each arm counters the opposite leg: upper arm = opposite thigh, elbow bends as it comes forward', () => {
  const back = value(SPRINT_ARM_KEYS.elbowBack);
  const forward = value(SPRINT_ARM_KEYS.elbowForward);
  for (let i = 0; i <= 400; i += 1) {
    const p = i / 400;
    const arm = cycle.armAt(p);
    const sameLeg = cycle.legAt(p);
    const otherLeg = cycle.legAt(p + cycle.oppositeLegOffset);
    assert.ok(Math.abs(arm.upper - otherLeg.thigh * value(SPRINT_ARM_KEYS.perThigh)) < 1e-9, `p=${p}`);
    assert.ok(arm.elbow <= back + 1e-9 && arm.elbow >= forward - 1e-9, `elbow ${arm.elbow} at p=${p}`);
    assert.ok(Math.abs(arm.forearm - (arm.upper + 180 - arm.elbow)) < 1e-9);
    // Contralateral: while this leg's thigh is behind the other's, this arm is ahead of the other arm.
    const otherArm = cycle.armAt(p + cycle.oppositeLegOffset);
    if (Math.abs(sameLeg.thigh - otherLeg.thigh) > 1) {
      assert.equal(Math.sign(arm.upper - otherArm.upper), Math.sign(otherLeg.thigh - sameLeg.thigh), `p=${p}`);
    }
  }
  const thighs = Array.from({ length: 401 }, (_, i) => cycle.legAt(i / 400).thigh);
  const armAtMax = cycle.armAt(thighs.indexOf(Math.max(...thighs)) / 400 - cycle.oppositeLegOffset);
  assert.ok(Math.abs(armAtMax.elbow - forward) < 0.5, 'elbow is most bent with the arm furthest forward');
});
