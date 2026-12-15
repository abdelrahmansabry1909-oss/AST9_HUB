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

function findingItems(findings) {
  const recorded = Array.isArray(findings) ? findings : [];
  return links.findings.flatMap((link) => recorded
    .filter((finding) => finding?.id === link.id)
    .map((finding) => ({
      id: link.id, label: link.label, side: finding.side ?? null, phases: link.phases, source: link.source,
    })));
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

function hopItem(results) {
  const rows = (Array.isArray(results) ? results : []).filter((row) => row?.test_key === links.hop.test_key);
  const side = (name) => {
    const matching = rows.filter((row) => row.side === name);
    return matching.length === 1 ? measured(matching[0].raw_value) : null;
  };
  const left = side('left');
  const right = side('right');
  if (left === null && right === null) return null;
  return { label: links.hop.label, unit: links.hop.unit, left, right, difference: sideDifference(left, right) };
}

function highlightsFor(ranges, findings) {
  const fromRanges = ranges.map((item) => ({ joint: item.id, side: 'both', phases: item.phases }));
  const fromFindings = findings.map((item) => ({ joint: item.id, side: item.side ?? 'both', phases: item.phases }));
  return [...fromRanges, ...fromFindings];
}

// rehab, rehabPrevious: the rehab form's values (hip_ext_l, hip_flex_r, ankle_df_l, ...).
// findings: recorded findings [{ id, side }]. athletic, athleticPrevious: athlete_test_results rows.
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
