const SEGMENT_LABELS = Object.freeze({
  '0_10': '0-10 m', '0_20': '0-20 m', '10_20': '10-20 m', 'fly_10': 'Fly 10 m',
});

export const SPRINT_TEST_KEYS = Object.freeze(['sprint_20m', 'split_0_10m', 'fly_30_40m']);
export const SPRINT_ILLUSTRATION_CYCLE_HZ = 1.5;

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
    illustration: 'Illustration - movement is not measured',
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
