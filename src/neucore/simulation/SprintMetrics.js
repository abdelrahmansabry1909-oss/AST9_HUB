export const SPRINT_SEGMENTS = Object.freeze([
  Object.freeze({ id: '0_10', distance_m: 10 }),
  Object.freeze({ id: '0_20', distance_m: 20 }),
  Object.freeze({ id: '10_20', distance_m: 10 }),
  Object.freeze({ id: 'fly_10', distance_m: 10 }),
]);

const ILLUSTRATION_SOURCE = 'NSCA Essentials of Strength Training and Conditioning, 4th ed., p.530';

export const SPRINT_ILLUSTRATION = Object.freeze({
  label: 'Illustration - not measured',
  values: Object.freeze([
    Object.freeze({
      id: 'N1', value: 90, unit: 'deg', measured: false,
      description: 'Front lower-leg angle in the sprint start set position',
      source: ILLUSTRATION_SOURCE,
    }),
    Object.freeze({
      id: 'N2', value: 133, unit: 'deg', measured: false,
      description: 'Rear lower-leg angle in the set position',
      source: ILLUSTRATION_SOURCE,
    }),
    Object.freeze({
      id: 'N3', value: 160, unit: 'deg', measured: false,
      description: 'Front-leg knee angle leaving the blocks',
      source: ILLUSTRATION_SOURCE,
    }),
    Object.freeze({
      id: 'N4', range: Object.freeze([100, 120]), unit: 'deg', measured: false,
      description: 'Rear-arm elbow angle in the start setup',
      source: ILLUSTRATION_SOURCE,
    }),
  ]),
});

const TEST_SEGMENTS = [
  ['sprint_20m', '0_20'],
  ['split_0_10m', '0_10'],
  ['fly_30_40m', 'fly_10'],
];

function isSecondsUnit(unit) {
  return typeof unit === 'string'
    && ['s', 'sec', 'secs', 'second', 'seconds'].includes(unit.trim().toLowerCase());
}

export function readSprintSeconds(row) {
  if (!isSecondsUnit(row?.unit)) return null;
  const rawTime = row?.raw_value;
  if (typeof rawTime !== 'number' && typeof rawTime !== 'string') return null;
  const seconds = Number(rawTime);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

function rejectionReason(rows) {
  if (rows.length > 1) return 'multiple_results';
  if (!isSecondsUnit(rows[0].unit)) return 'unit_not_seconds';
  if (readSprintSeconds(rows[0]) === null) return 'not_positive_number';
  return null;
}

function segmentsFromTimes(times) {
  const firstTime = times.get('0_10');
  const totalTime = times.get('0_20');
  const secondTime = firstTime !== undefined && totalTime > firstTime
    ? totalTime - firstTime : undefined;
  return SPRINT_SEGMENTS.flatMap(({ id, distance_m }) => {
    const time_s = id === '10_20' ? secondTime : times.get(id);
    return time_s === undefined ? [] : [{
      id, distance_m, time_s,
      speed_ms: distance_m / time_s,
      derived: id === '10_20',
    }];
  });
}

export function deriveSprintSegments(results) {
  const rows = Array.isArray(results) ? results : [];
  const times = new Map();
  const missing = [];
  const rejected = [];
  for (const [test_key, id] of TEST_SEGMENTS) {
    const matchingRows = rows.filter((row) => row?.test_key === test_key);
    if (matchingRows.length === 0) {
      missing.push(test_key);
      continue;
    }
    const reason = rejectionReason(matchingRows);
    if (reason) rejected.push({ test_key, reason });
    else times.set(id, readSprintSeconds(matchingRows[0]));
  }
  return { segments: segmentsFromTimes(times), missing, rejected };
}
