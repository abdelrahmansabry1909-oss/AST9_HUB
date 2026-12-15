import links from '../../../docs/data/sprint_assessment_links.json' with { type: 'json' };
import { deriveSprintSegments } from './SprintMetrics.js';

// The sprint report built from a client's assessment results. Every link from a result to a
// sprint phase comes from an owner-approved NSCA line (docs/data/sprint_assessment_links.json).
// D8: only the client's own values, their left/right difference and their change since the
// previous assessment. Nothing is compared with the reference runner or any population, and
// nothing is graded. The book gives no amounts, so nothing here changes the runner's movement:
// `highlight` only names the joint, side and phases to mark.

const SIDES = ['left', 'right'];

function measured(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function sideDifference(left, right) {
  if (left === null || right === null) return null;
  const larger = left === right ? 'equal' : left > right ? 'left' : 'right';
  return { amount: Math.abs(left - right), larger };
}

function change(now, before) {
  return now === null || before === null ? null : now - before;
}

function rangeItem(link, rehab, previous) {
  const now = Object.fromEntries(SIDES.map((side) => [side, measured(rehab?.[link[side]])]));
  if (now.left === null && now.right === null) return null;
  const before = Object.fromEntries(SIDES.map((side) => [side, measured(previous?.[link[side]])]));
  return {
    id: link.id, label: link.label, unit: link.unit,
    left: now.left, right: now.right,
    difference: sideDifference(now.left, now.right),
    change: previous ? Object.fromEntries(SIDES.map((side) => [side, change(now[side], before[side])])) : null,
    phases: link.phases, role: link.role, source: link.source,
  };
}

// findings: evaluateGaitRules output. A rule carries no side, so neither does the item.
function findingItems(findings) {
  const recordedIds = new Set((Array.isArray(findings) ? findings : []).map((finding) => finding?.id));
  return links.findings
    .filter((link) => recordedIds.has(link.id))
    .map((link) => ({ id: link.id, joint: link.joint, label: link.label, phases: link.phases, source: link.source }));
}

function sprintItems(results, previousResults) {
  const now = deriveSprintSegments(results);
  const before = previousResults ? deriveSprintSegments(previousResults).segments : [];
  const items = links.sprint_segments.flatMap((link) => {
    const segment = now.segments.find((candidate) => candidate.id === link.segment);
    if (!segment) return [];
    const earlier = before.find((candidate) => candidate.id === link.segment);
    return [{
      segment: link.segment, label: link.label, time_s: segment.time_s, speed_ms: segment.speed_ms,
      derived: segment.derived, phase: link.phase, source: link.source,
      change_s: earlier ? segment.time_s - earlier.time_s : null,
    }];
  });
  return { items, missing: now.missing, rejected: now.rejected };
}

// Several trials per side are normal (unique on assessment, test, side, trial), so every
// trial is listed; a left/right difference needs exactly one value per side.
function hopItem(results) {
  const rows = (Array.isArray(results) ? results : []).filter((row) => row?.test_key === links.hop.test_key);
  if (rows.length === 0) return null;
  const units = new Set(rows.map((row) => row.unit));
  if (units.size > 1) return { label: links.hop.label, rejected: 'mixed_units' };
  const trials = (side) => rows.filter((row) => row.side === side).map((row) => measured(row.raw_value)).filter((value) => value !== null);
  const left = trials('left');
  const right = trials('right');
  const single = left.length === 1 && right.length === 1;
  return {
    label: links.hop.label, unit: rows[0].unit ?? null, left, right,
    difference: single ? sideDifference(left[0], right[0]) : null,
    differenceWithheld: single ? null : 'needs_one_value_per_side',
  };
}

// One entry per joint: the sides with a value (a finding alone gives no side) and its phases.
function highlightsFor(ranges, findings) {
  const sidesMeasured = (item) => SIDES.filter((side) => item[side] !== null);
  const fromRanges = ranges.map((item) => ({ joint: item.id, sides: sidesMeasured(item), phases: item.phases }));
  const fromFindings = findings
    .filter((finding) => !fromRanges.some((entry) => entry.joint === finding.joint))
    .map((finding) => ({ joint: finding.joint, sides: [], phases: finding.phases }));
  return [...fromRanges, ...fromFindings];
}

// rehab, rehabPrevious: NeuCore assessment objects (hip_extension_left, ankle_dorsiflexion_left_cm, ...).
// findings: evaluateGaitRules(assessment) output. athletic, athleticPrevious: athlete_test_results rows.
export function buildSprintAssessmentReport({
  rehab = null, rehabPrevious = null, findings = [], athletic = [], athleticPrevious = null,
} = {}) {
  const ranges = links.ranges.map((link) => rangeItem(link, rehab, rehabPrevious)).filter(Boolean);
  const findingList = findingItems(findings);
  return {
    book: links.book,
    caveat: links.lines.N19,
    speedNote: links.lines.N16,
    phaseNames: links.phases,
    lines: links.lines,
    ranges,
    findings: findingList,
    sprint: sprintItems(athletic, athleticPrevious),
    hop: hopItem(athletic),
    notLinked: links.not_linked,
    highlight: highlightsFor(ranges, findingList),
    movementChanged: false,
  };
}
