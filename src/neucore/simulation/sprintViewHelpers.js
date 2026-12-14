const SEGMENT_LABELS = Object.freeze({
  '0_10': '0-10 m', '0_20': '0-20 m', '10_20': '10-20 m', 'fly_10': 'Fly 10 m',
});

export const SPRINT_TEST_KEYS = Object.freeze(['sprint_20m', 'split_0_10m', 'fly_30_40m']);

const SPRINT_ILLUSTRATION_TEXT = 'Illustration of top-speed leg angles: group means of 79 sprinters '
  + '(Miyashiro 2019) at foot strike and toe-off, joined by straight lines. Not this client and not '
  + 'any named athlete. Swing timing is assumed and the swing ankle is interpolated. Trunk, arms and pelvis are held still and flight '
  + 'height is not drawn, because the source has no data for them; the knee and ankle give during '
  + 'ground contact is also left out. Body speed follows the selected segment, so the feet may slide.';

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
  return {
    cycleHz: value('top.cycle_hz'),
    oppositeLegOffset: value('top.opposite_leg_phase_offset'),
    rest: {
      thigh: value('assumed.rig_rest.thigh_segment'),
      knee: value('assumed.rig_rest.knee'),
      ankle: value('assumed.rig_rest.ankle'),
    },
    legAt(phase) {
      const p = ((phase % 1) + 1) % 1;
      const [thigh, knee, ankle] = ['thigh', 'knee', 'ankle'].map((name) => interpolateLoop(channels[name], p));
      return { thigh, shank: thigh - (180 - knee), knee, ankle };
    },
  };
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
