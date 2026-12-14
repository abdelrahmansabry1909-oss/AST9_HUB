const SEGMENT_LABELS = Object.freeze({
  '0_10': '0-10 m', '0_20': '0-20 m', '10_20': '10-20 m', 'fly_10': 'Fly 10 m',
});

export const SPRINT_TEST_KEYS = Object.freeze(['sprint_20m', 'split_0_10m', 'fly_30_40m']);

const SPRINT_ILLUSTRATION_TEXT = 'Reference cycle: group average of 79 sprinters at 9.9 m/s '
  + '(Miyashiro 2019) - not this client, not Bolt. Support phase from data; swing timing, path and '
  + 'the timing of the swing knee and thigh extremes are assumed, and the swing ankle is interpolated. '
  + 'Arm swing is assumed, not measured: each upper arm copies the opposite thigh (arms counter the '
  + 'legs, Hinrichs 1987) and the elbow bends from 125 to 110 deg as the arm comes forward. Trunk lean '
  + 'comes from the study\'s hip and thigh angles (15.1 deg forward at foot strike, 12.3 at toe-off, '
  + 'a straight line between is assumed); the pelvis is held still; flight height, the knee and ankle give during ground '
  + 'contact and step 1-4 angles are not shown. Ground speed is the client\'s recorded time, so the '
  + 'feet may slide.';

// Each leg channel is a closed loop of keyframes joined by straight lines. Every angle and
// every swing time is a table id, so nothing drawn can lack an entry in sprint_kinematics.json.
// Straight lines, not easing: easing would push swing knee flexion past its 1185 deg/s peak.
export const SPRINT_LEG_KEYFRAMES = Object.freeze({
  thigh: [
    { at: 'foot_strike', angle: 'top.foot_strike.thigh_segment' },
    { at: 'toe_off', angle: 'top.toe_off.thigh_segment' },
    { at: 'assumed.swing.thigh_lift_maximum_at', angle: 'top.swing.thigh_lift_maximum' },
  ],
  knee: [
    { at: 'foot_strike', angle: 'top.foot_strike.knee' },
    { at: 'toe_off', angle: 'top.toe_off.knee' },
    { at: 'assumed.swing.knee_minimum_at', angle: 'top.swing.knee_minimum' },
  ],
  ankle: [
    { at: 'foot_strike', angle: 'top.foot_strike.ankle' },
    { at: 'toe_off', angle: 'top.toe_off.ankle' },
  ],
});

// Trunk lean, hip (greater trochanter) to suprasternal notch, derived from the study's hip and
// thigh angles at foot strike and toe-off.
export const SPRINT_TRUNK_KEYS = Object.freeze({
  footStrike: 'top.trunk_lean_implied_foot_strike',
  toeOff: 'top.trunk_lean_implied_toe_off',
});

// Arm swing has no measured angles (gap.arm_swing); these assumed entries stand in for it.
export const SPRINT_ARM_KEYS = Object.freeze({
  perThigh: 'assumed.arm.shoulder_per_opposite_thigh',
  elbowBack: 'assumed.arm.elbow_with_arm_back',
  elbowForward: 'assumed.arm.elbow_with_arm_forward',
});

function drawableValue(table, id) {
  const entry = table.entries.find((candidate) => candidate.id === id);
  if (typeof entry?.value !== 'number' || entry.drawable === false) {
    throw new Error(`sprint table has no drawable value for ${id}`);
  }
  return entry.value;
}

function keyframePhase(at, value) {
  const support = value('top.support_fraction');
  if (at === 'foot_strike') return 0;
  if (at === 'toe_off') return support;
  return support + value(at) * (1 - support);
}

// p is already in [0, 1); the loop closes on the foot-strike keyframe at p = 1.
function interpolateLoop(points, p) {
  const closed = [...points, { phase: 1, angle: points[0].angle }];
  const next = closed.findIndex((point) => point.phase > p);
  const from = closed[next - 1];
  const to = closed[next];
  return from.angle + ((to.angle - from.angle) * (p - from.phase)) / (to.phase - from.phase);
}

// One leg's cycle from the sourced table. Phase p = 0 is foot strike; angles are degrees in
// the study's convention (segments from vertical, joints as included angles).
export function sprintLegCycle(table) {
  const value = (id) => drawableValue(table, id);
  const channels = Object.fromEntries(Object.entries(SPRINT_LEG_KEYFRAMES).map(([name, keys]) => [
    name,
    keys.map(({ at, angle }) => ({ phase: keyframePhase(at, value), angle: value(angle) }))
      .sort((a, b) => a.phase - b.phase),
  ]));
  const offset = value('top.opposite_leg_phase_offset');
  const arm = Object.fromEntries(Object.entries(SPRINT_ARM_KEYS).map(([name, id]) => [name, value(id)]));
  const trunk = Object.fromEntries(Object.entries(SPRINT_TRUNK_KEYS).map(([name, id]) => [name, value(id)]));
  const support = value('top.support_fraction');
  const thighAngles = channels.thigh.map((point) => point.angle);
  const [thighBack, thighForward] = [Math.min(...thighAngles), Math.max(...thighAngles)];
  const legAt = (phase) => {
    const p = ((phase % 1) + 1) % 1;
    const [thigh, knee, ankle] = ['thigh', 'knee', 'ankle'].map((name) => interpolateLoop(channels[name], p));
    return { thigh, shank: thigh - (180 - knee), knee, ankle };
  };
  return {
    cycleHz: value('top.cycle_hz'),
    oppositeLegOffset: offset,
    rest: {
      thigh: value('assumed.rig_rest.thigh_segment'),
      knee: value('assumed.rig_rest.knee'),
      ankle: value('assumed.rig_rest.ankle'),
    },
    legAt,
    // The arm on the side whose leg is at `phase`: it follows the other leg's thigh. The elbow
    // flexes forward, so the forearm sits ahead of the upper arm (the shank sits behind).
    armAt(phase) {
      const thigh = legAt(phase + offset).thigh;
      const forwardness = (thigh - thighBack) / (thighForward - thighBack);
      const elbow = arm.elbowBack + (arm.elbowForward - arm.elbowBack) * forwardness;
      const upper = arm.perThigh * thigh;
      return { upper, elbow, forearm: upper + (180 - elbow) };
    },
    // One trunk serves both legs, so it repeats every step (half a cycle): foot strike to
    // toe-off from the table, then a straight line back to the next foot strike (assumed path).
    trunkAt(phase) {
      const q = ((phase % offset) + offset) % offset;
      if (q <= support) return trunk.footStrike + ((trunk.toeOff - trunk.footStrike) * q) / support;
      return trunk.toeOff + ((trunk.footStrike - trunk.toeOff) * (q - support)) / (offset - support);
    },
  };
}

// The trunk is tipped as one rigid piece about the lumbosacral joint (pivot), so the spine does
// not part from the sacrum. Returns the forward turn, in degrees, that puts the line from the hip
// joint to the suprasternal notch `lean` degrees forward of vertical. Points are side-view
// [forward, up] pairs. The lean rises steadily with the turn, so bisection finds it.
export function trunkTurnFor(lean, { pivot, hip, notch }) {
  const [f, u] = [notch[0] - pivot[0], notch[1] - pivot[1]];
  const leanAfter = (turn) => {
    const [c, s] = [Math.cos(turn * Math.PI / 180), Math.sin(turn * Math.PI / 180)];
    return Math.atan2(pivot[0] + f * c + u * s - hip[0], pivot[1] - f * s + u * c - hip[1]) * 180 / Math.PI;
  };
  let [low, high] = [-60, 60];
  for (let i = 0; i < 40; i += 1) {
    const mid = (low + high) / 2;
    if (leanAfter(mid) < lean) low = mid; else high = mid;
  }
  return (low + high) / 2;
}

export function sprintStartText(table) {
  const value = (id) => drawableValue(table, id);
  return `Start (Bezodis 2019, eight 60 m finalists), not animated: set-position knee `
    + `${value('start.set.front_knee')} deg front and ${value('start.set.rear_knee')} deg rear; `
    + `reaction ${value('start.timing.reaction_s')} s, two-leg push ${value('start.timing.double_leg_push_s')} s, `
    + `one-leg push ${value('start.timing.single_leg_push_s')} s. Joint angles for steps 1-4 are not `
    + 'in the source, so the start is not drawn.';
}

// Empty / one / older / tied latest: ties stay ambiguous for SprintMetrics.
export function latestSprintResults(rows) {
  return SPRINT_TEST_KEYS.flatMap((key) => {
    const matching = rows.filter((row) => row.test_key === key);
    const timestamp = (row) => Date.parse(row.assessed_at) || 0;
    const latest = Math.max(...matching.map(timestamp));
    return matching.filter((row) => timestamp(row) === latest);
  });
}

export function sprintSegmentOptions(segments) {
  return segments.map(({ id }) => ({ value: id, label: SEGMENT_LABELS[id] }));
}

export function sprintTableRows(segments) {
  return segments.map((segment) => ({
    label: SEGMENT_LABELS[segment.id],
    distance: String(segment.distance_m),
    time: String(Number(segment.time_s.toPrecision(12))),
    speed: segment.speed_ms.toFixed(1),
    tag: segment.derived ? 'derived' : '',
  }));
}

export function sprintPlaybackLabels(playbackState) {
  return {
    button: playbackState === 'playing' ? 'Stop' : 'Play',
    illustration: SPRINT_ILLUSTRATION_TEXT,
  };
}

export function sprintRejectionText({ test_key, reason }) {
  const labels = { sprint_20m: '0-20 m', split_0_10m: '0-10 m', fly_30_40m: 'Fly 10 m' };
  const reasons = {
    multiple_results: 'Multiple results share the latest assessment time.',
    unit_not_seconds: 'The recorded unit is not seconds.',
    not_positive_number: 'The recorded time must be a number greater than zero.',
  };
  return `${labels[test_key]}: ${reasons[reason]}`;
}
