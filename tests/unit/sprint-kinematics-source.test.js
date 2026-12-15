import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const table = JSON.parse(
  readFileSync(new URL('../../docs/data/sprint_kinematics.json', import.meta.url), 'utf8')
);
const study = readFileSync(new URL(`../../${table.study}`, import.meta.url), 'utf8');
const byId = new Map(table.entries.map((entry) => [entry.id, entry]));
const value = (id) => byId.get(id).value;

const PROVENANCE = new Set(Object.keys(table.provenance_values));

// Split the study at its "## <n>." headings so a number is only accepted from the
// section its entry cites, not from anywhere in the file.
function studySections(text) {
  const sections = new Map();
  const headings = [...text.matchAll(/^## (\w+)\./gm)];
  headings.forEach((heading, index) => {
    const end = index + 1 < headings.length ? headings[index + 1].index : text.length;
    sections.set(heading[1], text.slice(heading.index, end));
  });
  return sections;
}
const sections = studySections(study);

function appearsIn(sectionText, number) {
  const candidates = new Set();
  for (let decimals = 0; decimals <= 4; decimals += 1) {
    const text = number.toFixed(decimals);
    if (Number(text) === number) {
      candidates.add(text);
      if (number > 0) candidates.add(`+${text}`);
    }
  }
  return [...candidates].some((text) => {
    const escaped = text.replace(/[.+]/g, '\\$&');
    return new RegExp(`(?<![\\d.])${escaped}(?![\\d])`).test(sectionText);
  });
}

const FORMULAS = {
  midpoint: ([a, b]) => (a + b) / 2,
  reciprocal: ([a]) => 1 / a,
  ratio: ([a, b]) => a / b,
  sum: ([a, b]) => a + b,
  difference: ([a, b]) => a - b,
  step_over_stride: ([stepHz, cycleHz]) => 1 / (stepHz / cycleHz),
  trunk_from_hip_and_thigh: ([hip, thigh]) => 180 - hip - thigh,
};

const close = (actual, expected, tolerance) =>
  Math.abs(actual - expected) <= tolerance;

test('every entry has a unique id, a known provenance and a study section', () => {
  assert.equal(byId.size, table.entries.length, 'entry ids must be unique');
  for (const entry of table.entries) {
    assert.ok(PROVENANCE.has(entry.provenance), `${entry.id}: unknown provenance`);
    assert.ok(sections.has(entry.section), `${entry.id}: section ${entry.section} is not in the study`);
  }
});

test('measured values name a known source and appear in the study section they cite', () => {
  for (const entry of table.entries.filter((e) => e.provenance === 'measured')) {
    assert.ok(table.sources[entry.source], `${entry.id}: unknown source ${entry.source}`);
    assert.equal(typeof entry.value, 'number', `${entry.id}: measured value must be a number`);
    assert.ok(
      appearsIn(sections.get(entry.section), entry.value),
      `${entry.id}: ${entry.value} does not appear in study section ${entry.section}`
    );
  }
});

test('derived values recompute from their inputs with the stated formula', () => {
  for (const entry of table.entries.filter((e) => e.provenance === 'derived')) {
    const formula = FORMULAS[entry.formula];
    assert.ok(formula, `${entry.id}: unknown formula ${entry.formula}`);
    for (const input of entry.from) assert.ok(byId.has(input), `${entry.id}: missing input ${input}`);
    const recomputed = formula(entry.from.map(value));
    const tolerance = Math.max(0.0006, Math.abs(entry.value) * 0.005);
    assert.ok(
      close(recomputed, entry.value, tolerance),
      `${entry.id}: stored ${entry.value}, recomputes to ${recomputed}`
    );
  }
});

test('unsourced entries carry no number, so nothing can draw them as fact', () => {
  const gaps = table.entries.filter((e) => e.provenance === 'unsourced');
  assert.ok(gaps.length > 0);
  for (const entry of gaps) assert.equal(entry.value, null, `${entry.id}: unsourced must be null`);
});

test('assumed placeholders are numbers with a reason and never pose as study values', () => {
  const assumed = table.entries.filter((e) => e.provenance === 'assumed');
  assert.ok(assumed.length > 0);
  for (const entry of assumed) {
    assert.equal(typeof entry.value, 'number', `${entry.id}: assumed value must be a number`);
    assert.ok(entry.id.startsWith('assumed.'), `${entry.id}: assumed ids must say so`);
    assert.ok(entry.note?.length > 20, `${entry.id}: assumed values need a written reason`);
    assert.equal(entry.source, undefined, `${entry.id}: an assumption cannot cite a source`);
  }
});

test('figure readings name their source, their figure and their reading error', () => {
  const read = table.entries.filter((e) => e.provenance === 'figure_read');
  assert.equal(read.length, 8);
  for (const entry of read) {
    assert.ok(entry.id.startsWith('figure.'), `${entry.id}: figure readings must say so`);
    assert.ok(table.sources[entry.source], `${entry.id}: unknown source ${entry.source}`);
    assert.match(entry.figure, /^Figure \d+[a-z]?$/, `${entry.id}: name the figure panel`);
    assert.equal(typeof entry.value, 'number');
    assert.ok(entry.read_error_deg > 0, `${entry.id}: state the reading error`);
    assert.ok(Math.abs(entry.value) <= 25, `${entry.id}: outside the figure's axis`);
  }
  assert.match(table.sources.nagahara_isbs, /late acceleration, not top speed/);
});

test('the gaps named in the study stay listed as gaps', () => {
  for (const id of [
    'gap.top_speed.trunk_lean', 'gap.arm_swing', 'gap.pelvis_tilt_and_rotation',
    'gap.thorax_counter_rotation', 'gap.swing_event_timing', 'gap.flight_height',
    'gap.acceleration.absolute_joint_angles', 'gap.bolt_joint_angles',
  ]) {
    assert.equal(byId.get(id)?.provenance, 'unsourced', `${id} must remain an unsourced gap`);
  }
});

test('implied trunk lean is derived and names the paper\'s trunk line', () => {
  for (const entry of table.entries.filter((e) => /trunk/.test(e.id) && e.id.startsWith('top.'))) {
    assert.equal(entry.provenance, 'derived');
  }
  assert.match(byId.get('top.trunk_lean_implied_foot_strike').note, /greater trochanter to suprasternal/);
});

// Internal consistency: these hold only if the numbers were copied correctly and the
// angle convention is read correctly. A flipped sign or a wrong value breaks them.
test('knee angle equals 180 minus thigh-minus-shank at both top-speed events', () => {
  for (const event of ['foot_strike', 'toe_off']) {
    const knee = 180 - (value(`top.${event}.thigh_segment`) - value(`top.${event}.shank_segment`));
    assert.ok(close(knee, value(`top.${event}.knee`), 0.05), `${event}: ${knee} vs knee`);
  }
});

test('top-speed step length times step rate reproduces the reported speed', () => {
  const speed = value('top.step_length_m') * value('top.step_frequency_hz');
  assert.ok(close(speed, value('top.speed_ms'), value('top.speed_ms') * 0.01), `${speed} m/s`);
});

test('one stride holds two steps of support plus flight', () => {
  const twoSteps = 2 * (value('top.timing.support_s') + value('top.timing.flight_s'));
  assert.ok(close(twoSteps, value('top.timing.stride_s'), 0.005), `${twoSteps} s`);
});

test('start block phases add up to the reported time in the blocks', () => {
  const total = value('start.timing.reaction_s')
    + value('start.timing.double_leg_push_s') + value('start.timing.single_leg_push_s');
  assert.ok(close(total, value('start.timing.in_blocks_s'), 0.0015), `${total} s`);
});

test("Bolt's Berlin counts are single steps, not two-step cycles", () => {
  const distance = value('bolt.berlin2009.count') * value('bolt.berlin2009.mean_length_m');
  assert.ok(close(distance, 100, 2), `${distance} m must cover one 100 m race`);
  const speed = value('bolt.berlin2009.mean_frequency_hz') * value('bolt.berlin2009.mean_length_m');
  assert.ok(close(speed, value('bolt.berlin2009.mean_speed_ms'), 0.1), `${speed} m/s`);
  assert.equal(byId.get('bolt.berlin2009.count').unit, 'steps');
});
