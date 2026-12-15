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
  + 'the path between is assumed). The knee and ankle bend after touchdown by the measured amounts; when '
  + 'they bottom out is assumed. Angles are joined by smooth curves (assumed shape). Pelvis and chest '
  + 'turn and side tilt are read off a figure in another study (Nagahara, 12 sprinters, late '
  + 'acceleration, not top speed; about +/-2 deg); pelvic forward tilt is not shown. The head keeps facing '
  + 'forward as the chest turns (assumed). Flight height and '
  + 'step 1-4 angles are not shown. Ground speed is the client\'s recorded time, so the '
  + 'feet may slide.';

// Each leg channel is a closed loop of keyframes joined by a smooth monotone curve. Every angle
// and every key time is a table id, so nothing drawn can lack an entry in sprint_kinematics.json.
// The assumed key times are chosen so the curves stay under the measured peak velocities.
export const SPRINT_LEG_KEYFRAMES = Object.freeze({
  thigh: [
    { at: 'foot_strike', angle: 'top.foot_strike.thigh_segment' },
    { at: 'toe_off', angle: 'top.toe_off.thigh_segment' },
    { at: 'assumed.swing.thigh_lift_maximum_at', angle: 'top.swing.thigh_lift_maximum' },
  ],
  knee: [
    { at: 'foot_strike', angle: 'top.foot_strike.knee' },
    { at: 'assumed.support.minimum_at', angle: 'top.support.knee_minimum' },
    { at: 'toe_off', angle: 'top.toe_off.knee' },
    { at: 'assumed.swing.knee_minimum_at', angle: 'top.swing.knee_minimum' },
  ],
  ankle: [
    { at: 'foot_strike', angle: 'top.foot_strike.ankle' },
    { at: 'assumed.support.minimum_at', angle: 'top.support.ankle_minimum' },
    { at: 'toe_off', angle: 'top.toe_off.ankle' },
  ],
});

// Channels that keep their in-contact rate through foot strike and toe-off. The ankle is left
// out: its toe-off angle is its measured peak plantarflexion, and carrying its 850 deg/s push
// past toe-off pointed the foot 31 deg beyond it. Mirrors CARRY_THROUGH_EVENTS in build_stadium.py.
export const SPRINT_CARRY_THROUGH_EVENTS = Object.freeze(['thigh', 'knee']);

// Trunk lean, hip (greater trochanter) to suprasternal notch, derived from the study's hip and
// thigh angles at foot strike and toe-off.
export const SPRINT_TRUNK_KEYS = Object.freeze({
  footStrike: 'top.trunk_lean_implied_foot_strike',
  toeOff: 'top.trunk_lean_implied_toe_off',
});

// Pelvis and thorax rotation (transverse) and obliquity (coronal), read off Nagahara's Figure 2
// (late acceleration, about +/-2 deg). Values are for the stance side: positive is stance side
// forward (rotation) or stance side up (obliquity).
export const SPRINT_AXIAL_KEYS = Object.freeze(Object.fromEntries(['pelvis', 'thorax'].flatMap((segment) => (
  ['rotation', 'obliquity'].map((plane) => [`${segment}_${plane}`, Object.freeze({
    footStrike: `figure.${segment}.${plane}.foot_strike`,
    toeOff: `figure.${segment}.${plane}.toe_off`,
  })])
))));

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
  if (at.startsWith('assumed.support.')) return value(at) * support;
  return support + value(at) * (1 - support);
}

// Slopes at each key of a closed loop. With `support` given (the legs), foot strike (phase 0)
// and toe-off (phase = support) carry the joint's average rate inside contact, so the body keeps
// moving through both events: the table gives angles at the events, not turning points, and a
// stop there stalled the planted body at toe-off. Every other key gets a monotone
// (Fritsch-Carlson) slope: zero at a peak or trough, so the curve never passes a measured extreme.
function loopSlopes(points, period, support) {
  const n = points.length;
  const gaps = points.map((point, i) => ((points[(i + 1) % n].phase - point.phase) % period + period) % period || period);
  const rises = points.map((point, i) => (points[(i + 1) % n].angle - point.angle) / gaps[i]);
  const slopes = points.map((_, i) => {
    const [before, after] = [rises[(i + n - 1) % n], rises[i]];
    if (support !== undefined && points[i].phase === 0) return after;
    if (support !== undefined && points[i].phase === support) return before;
    if (before * after <= 0) return 0;
    const [w1, w2] = [2 * gaps[i] + gaps[(i + n - 1) % n], gaps[i] + 2 * gaps[(i + n - 1) % n]];
    return (w1 + w2) / (w1 / before + w2 / after);
  });
  return { gaps, slopes };
}

// Smooth closed curve through keys sorted by phase, the first at 0, repeating every `period`.
// Cubic Hermite: every key is hit exactly. Mirrors interpolate_loop in build_stadium.py.
function interpolateLoop(points, phase, period = 1, support = undefined) {
  const { gaps, slopes } = loopSlopes(points, period, support);
  const p = ((phase % period) + period) % period;
  const i = points.reduce((last, point, k) => (point.phase <= p ? k : last), 0);
  const j = (i + 1) % points.length;
  const s = (p - points[i].phase) / gaps[i];
  return (2 * s ** 3 - 3 * s ** 2 + 1) * points[i].angle + (s ** 3 - 2 * s ** 2 + s) * gaps[i] * slopes[i]
    + (3 * s ** 2 - 2 * s ** 3) * points[j].angle + (s ** 3 - s ** 2) * gaps[i] * slopes[j];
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
  // Left-side terms over the left leg's cycle: the left foot's contact uses the stance-side
  // values as read; the right foot's contact, half a cycle later, mirrors them.
  const axial = Object.fromEntries(Object.entries(SPRINT_AXIAL_KEYS).map(([name, ids]) => {
    const [strike, toeOff] = [value(ids.footStrike), value(ids.toeOff)];
    return [name, [
      { phase: 0, angle: strike }, { phase: support, angle: toeOff },
      { phase: offset, angle: -strike }, { phase: offset + support, angle: -toeOff },
    ]];
  }));
  const thighAngles = channels.thigh.map((point) => point.angle);
  const [thighBack, thighForward] = [Math.min(...thighAngles), Math.max(...thighAngles)];
  const legAt = (phase) => {
    const [thigh, knee, ankle] = ['thigh', 'knee', 'ankle'].map((name) => interpolateLoop(channels[name], phase, 1, SPRINT_CARRY_THROUGH_EVENTS.includes(name) ? support : undefined));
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
      const forwardness = Math.min(1, Math.max(0, (thigh - thighBack) / (thighForward - thighBack)));
      const elbow = arm.elbowBack + (arm.elbowForward - arm.elbowBack) * forwardness;
      const upper = arm.perThigh * thigh;
      return { upper, elbow, forearm: upper + (180 - elbow) };
    },
    // Pelvis and thorax at the left leg's `phase`, in the left side's terms: rotation positive
    // when the left side is forward, obliquity positive when it is up. Smooth between the
    // figure's foot-strike and toe-off readings; the path between is assumed.
    axialAt(phase) {
      return Object.fromEntries(Object.entries(axial).map(([name, keys]) => [name, interpolateLoop(keys, phase)]));
    },
    // One trunk serves both legs, so it repeats every step (half a cycle): foot strike to
    // toe-off from the table, then back to the next foot strike; the path between is assumed.
    trunkAt(phase) {
      const keys = [{ phase: 0, angle: trunk.footStrike }, { phase: support, angle: trunk.toeOff }];
      return interpolateLoop(keys, phase, offset);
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
