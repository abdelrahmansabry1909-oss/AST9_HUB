import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSprintAssessmentReport } from '../../src/neucore/simulation/sprintAssessmentReport.js';
import { evaluateGaitRules } from '../../src/neucore/gait/GaitRules.js';

const links = JSON.parse(readFileSync(new URL('../../docs/data/sprint_assessment_links.json', import.meta.url), 'utf8'));
const sourceSheet = readFileSync(new URL('../../docs/SPRINT_JUMP_SOURCE_SHEET.md', import.meta.url), 'utf8');
const row = (test_key, raw_value, side = 'na', unit = 's') => ({ test_key, raw_value, unit, side });
const GRADING = /\b(grade|score|norm|normative|percentile|risk|good|bad|poor|population|deficit|abnormal|elite|novice)\b/i;

test('every link cites an owner-approved NSCA line that is on the source sheet', () => {
  const cited = [...links.ranges, ...links.findings, ...links.sprint_segments].map((link) => link.source).filter(Boolean);
  assert.ok(cited.length > 0);
  for (const id of [...new Set(cited), ...Object.keys(links.lines)]) {
    assert.ok(links.lines[id], `${id} has no line text`);
    assert.match(sourceSheet, new RegExp(`\\| ${id} \\|[^\\n]*owner, 2026-12-15`), `${id} is not approved on the source sheet`);
  }
  assert.match(links.book, /NSCA.*4th ed/);
});

test('ranges: own values, left/right difference and change since the previous assessment', () => {
  const report = buildSprintAssessmentReport({
    rehab: { hip_extension_left: 8, hip_extension_right: '12', ankle_dorsiflexion_left_cm: 9.5, ankle_dorsiflexion_right_cm: null },
    rehabPrevious: { hip_extension_left: 5, hip_extension_right: 12, ankle_dorsiflexion_left_cm: 11 },
  });
  const hip = report.ranges.find((item) => item.id === 'hip_extension');
  assert.deepEqual([hip.left, hip.right], [8, 12]);
  assert.deepEqual(hip.difference, { amount: 4, larger: 'right' });
  assert.deepEqual(hip.change, { left: 3, right: 0 });
  assert.deepEqual(hip.phases, ['late_flight', 'early_support', 'late_support']);
  const flexion = buildSprintAssessmentReport({ rehab: { hip_flexion_right: 120 } }).ranges[0];
  assert.deepEqual(flexion.phases, ['mid_flight'], 'only the phase the book names for driving the thigh forward');
  const ankle = report.ranges.find((item) => item.id === 'ankle_dorsiflexion');
  assert.equal(ankle.unit, 'cm', 'knee-to-wall stays in cm, never an angle');
  assert.equal(ankle.difference, null, 'one side missing: no difference, not a zero');
  assert.deepEqual(ankle.change, { left: -1.5, right: null });
  assert.equal(report.ranges.some((item) => item.id === 'hip_flexion'), false, 'unmeasured joint is left out');
});

test('a range with no previous assessment has no change, and blank or junk values are not zeros', () => {
  const report = buildSprintAssessmentReport({ rehab: { hip_flexion_left: '', hip_flexion_right: 'abc', hip_extension_left: 0 } });
  assert.equal(report.ranges.some((item) => item.id === 'hip_flexion'), false);
  const hip = report.ranges.find((item) => item.id === 'hip_extension');
  assert.equal(hip.left, 0, 'a recorded zero is a measurement');
  assert.equal(hip.right, null);
  assert.equal(hip.change, null);
});

test('findings come from evaluateGaitRules, carry no side, and highlight their joint once', () => {
  const findings = evaluateGaitRules({ ankle_dorsiflexion_left_cm: 4, ankle_dorsiflexion_right_cm: 12 });
  assert.ok(findings.some((finding) => finding.id === 'limited_df'), 'fixture must trip the real rule');
  const report = buildSprintAssessmentReport({ findings: [...findings, { id: 'trendelenburg' }] });
  assert.deepEqual(report.findings.map((item) => [item.id, item.joint, item.phases]), [['limited_df', 'ankle_dorsiflexion', ['early_support']]]);
  assert.equal('side' in report.findings[0], false);
  assert.deepEqual(report.highlight, [{ joint: 'ankle_dorsiflexion', sides: [], phases: ['early_support'] }]);
  const withRange = buildSprintAssessmentReport({ rehab: { ankle_dorsiflexion_left_cm: 4 }, findings });
  assert.deepEqual(withRange.highlight, [{ joint: 'ankle_dorsiflexion', sides: ['left'], phases: ['early_support'] }]);
});

test('sprint splits: acceleration and maximum-speed labels from N15, speed by arithmetic, own change', () => {
  const report = buildSprintAssessmentReport({
    athletic: [row('split_0_10m', 2), row('sprint_20m', 3.2), row('fly_30_40m', 1.1)],
    athleticPrevious: [row('split_0_10m', 2.1)],
  });
  const bySegment = Object.fromEntries(report.sprint.items.map((item) => [item.segment, item]));
  assert.equal(bySegment['0_10'].phase, 'acceleration');
  assert.equal(bySegment['0_10'].source, 'N15');
  assert.equal(bySegment.fly_10.phase, 'maximum speed');
  assert.equal(bySegment['0_20'].phase, null, '20 m gets no phase label');
  assert.ok(Math.abs(bySegment['0_10'].speed_ms - 5) < 1e-12);
  assert.ok(Math.abs(bySegment['0_10'].change_s - -0.1) < 1e-12);
  assert.equal(bySegment.fly_10.change_s, null);
  assert.ok(Math.abs(bySegment['10_20'].time_s - 1.2) < 1e-12);
});

test('hop: every trial is listed in its own unit; a difference needs one value per side', () => {
  const report = buildSprintAssessmentReport({ athletic: [row('sl_hop_dist', 150, 'left', 'cm'), row('sl_hop_dist', 140, 'right', 'cm')] });
  assert.deepEqual([report.hop.left, report.hop.right, report.hop.unit], [[150], [140], 'cm']);
  assert.deepEqual(report.hop.difference, { amount: 10, larger: 'left' });
  const trials = buildSprintAssessmentReport({ athletic: [row('sl_hop_dist', 150, 'left', 'cm'), row('sl_hop_dist', 155, 'left', 'cm'), row('sl_hop_dist', 140, 'right', 'cm')] });
  assert.deepEqual(trials.hop.left, [150, 155]);
  assert.equal(trials.hop.difference, null);
  assert.equal(trials.hop.differenceWithheld, 'needs_one_value_per_side');
  const mixed = buildSprintAssessmentReport({ athletic: [row('sl_hop_dist', 150, 'left', 'cm'), row('sl_hop_dist', 1.4, 'right', 'm')] });
  assert.equal(mixed.hop.rejected, 'mixed_units');
});

test('no data gives an empty report, never a made-up one', () => {
  const report = buildSprintAssessmentReport();
  assert.deepEqual([report.ranges, report.findings, report.sprint.items, report.highlight], [[], [], [], []]);
  assert.equal(report.hop, null);
  assert.deepEqual(report.sprint.missing, ['sprint_20m', 'split_0_10m', 'fly_30_40m']);
});

test('D8: no grading words, no comparison with the reference runner, and the movement never changes', () => {
  const report = buildSprintAssessmentReport({
    rehab: { hip_extension_left: 2, hip_extension_right: 30, hip_flexion_left: 90, hip_flexion_right: 130, ankle_dorsiflexion_left_cm: 1, ankle_dorsiflexion_right_cm: 15 },
    findings: [{ id: 'limited_hip_extension' }],
    athletic: [row('split_0_10m', 2.5), row('sl_hop_dist', 80, 'left', 'cm'), row('sl_hop_dist', 160, 'right', 'cm')],
  });
  const text = JSON.stringify(report);
  assert.doesNotMatch(text, GRADING);
  assert.doesNotMatch(JSON.stringify(links), GRADING);
  assert.doesNotMatch(text, /reference (cycle|runner)|Miyashiro|sprint_kinematics/i);
  assert.equal(report.movementChanged, false);
  const module = readFileSync(new URL('../../src/neucore/simulation/sprintAssessmentReport.js', import.meta.url), 'utf8');
  assert.doesNotMatch(module, /sprint_kinematics|sprintLegCycle|SprintView/, 'the report must not reach into the runner');
});

test('the not-linked list names what the book does not tie to sprinting', () => {
  const report = buildSprintAssessmentReport();
  for (const name of ['Trendelenburg', 'single-leg balance', 'shoulder']) {
    assert.ok(report.notLinked.some((item) => item.includes(name)), name);
  }
});
