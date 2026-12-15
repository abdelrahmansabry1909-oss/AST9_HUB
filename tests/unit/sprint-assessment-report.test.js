import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSprintAssessmentReport } from '../../src/neucore/simulation/sprintAssessmentReport.js';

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
    rehab: { hip_ext_l: 8, hip_ext_r: '12', ankle_df_l: 9.5, ankle_df_r: null },
    rehabPrevious: { hip_ext_l: 5, hip_ext_r: 12, ankle_df_l: 11 },
  });
  const hip = report.ranges.find((item) => item.id === 'hip_extension');
  assert.deepEqual([hip.left, hip.right], [8, 12]);
  assert.deepEqual(hip.difference, { amount: 4, larger: 'right' });
  assert.deepEqual(hip.change, { left: 3, right: 0 });
  assert.deepEqual(hip.phases, ['late_flight', 'early_support', 'late_support']);
  const ankle = report.ranges.find((item) => item.id === 'ankle_dorsiflexion');
  assert.equal(ankle.unit, 'cm', 'knee-to-wall stays in cm, never an angle');
  assert.equal(ankle.difference, null, 'one side missing: no difference, not a zero');
  assert.deepEqual(ankle.change, { left: -1.5, right: null });
  assert.equal(report.ranges.some((item) => item.id === 'hip_flexion'), false, 'unmeasured joint is left out');
});

test('a range with no previous assessment has no change, and blank or junk values are not zeros', () => {
  const report = buildSprintAssessmentReport({ rehab: { hip_flex_l: '', hip_flex_r: 'abc', hip_ext_l: 0 } });
  assert.equal(report.ranges.some((item) => item.id === 'hip_flexion'), false);
  const hip = report.ranges.find((item) => item.id === 'hip_extension');
  assert.equal(hip.left, 0, 'a recorded zero is a measurement');
  assert.equal(hip.right, null);
  assert.equal(hip.change, null);
});

test('recorded findings keep their side and get the phases of their joint', () => {
  const report = buildSprintAssessmentReport({ findings: [{ id: 'limited_df', side: 'left' }, { id: 'trendelenburg', side: 'right' }] });
  assert.deepEqual(report.findings.map((item) => [item.id, item.side, item.phases]), [['limited_df', 'left', ['early_support']]]);
  assert.deepEqual(report.highlight, [{ joint: 'limited_df', side: 'left', phases: ['early_support'] }]);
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

test('hop: one row per side gives values and a difference; repeated rows on a side are not guessed', () => {
  const report = buildSprintAssessmentReport({ athletic: [row('sl_hop_dist', 150, 'left', 'cm'), row('sl_hop_dist', 140, 'right', 'cm')] });
  assert.deepEqual([report.hop.left, report.hop.right], [150, 140]);
  assert.deepEqual(report.hop.difference, { amount: 10, larger: 'left' });
  const twice = buildSprintAssessmentReport({ athletic: [row('sl_hop_dist', 150, 'left', 'cm'), row('sl_hop_dist', 155, 'left', 'cm')] });
  assert.equal(twice.hop, null);
});

test('no data gives an empty report, never a made-up one', () => {
  const report = buildSprintAssessmentReport();
  assert.deepEqual([report.ranges, report.findings, report.sprint.items, report.highlight], [[], [], [], []]);
  assert.equal(report.hop, null);
  assert.deepEqual(report.sprint.missing, ['sprint_20m', 'split_0_10m', 'fly_30_40m']);
});

test('D8: no grading words, no comparison with the reference runner, and the movement never changes', () => {
  const report = buildSprintAssessmentReport({
    rehab: { hip_ext_l: 2, hip_ext_r: 30, hip_flex_l: 90, hip_flex_r: 130, ankle_df_l: 1, ankle_df_r: 15 },
    findings: [{ id: 'limited_hip_extension', side: 'left' }],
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
