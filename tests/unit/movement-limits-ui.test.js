import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const JS = readFileSync(new URL('../../js/movementLimits.js', import.meta.url), 'utf8');
const CLIENTS = readFileSync(new URL('../../js/clients.js', import.meta.url), 'utf8');

test('limits are written with a plain insert: the table is append-only and set_by/set_at are server-set', () => {
  assert.match(JS, /\.insert\(row\)/);
  assert.ok(!/\.upsert\(|\.update\(|\.delete\(/.test(JS));
});

test('the insert only sends columns the table grants to authenticated', () => {
  const granted = ['client_id', 'region', 'measure', 'side', 'action', 'max_angle_deg', 'min_angle_deg', 'margin_deg', 'note', 'source', 'exercise_key', 'exercise_name'];
  const block = JS.match(/row: \{([\s\S]*?)\} \};/)[1];
  const sent = Array.from(block.matchAll(/(\w+):/g)).map((m) => m[1]);
  assert.deepEqual(Array.from(new Set(sent)).sort(), granted.slice().sort());
});

test('history reads newest first, and the coach row button is wired in clients.js', () => {
  assert.match(JS, /order\('set_at', \{ ascending: false \}\)/);
  assert.match(CLIENTS, /MovementLimits\.openCoach\(/);
});

test('the dialog says the camera is approximate and that the client sees the note', () => {
  assert.match(JS, /not a clinical measurement/);
  assert.match(JS, /shown to the client/);
});

const win = {};
win.window = win;
vm.runInNewContext(JS, win);
const { validate, planSave, buildRow, effective, sideOptions, scopes, PRESETS, PRESET, rangeBar } = win.MovementLimits._internal;
const E = (() => { const w = {}; vm.runInNewContext(readFileSync(new URL('../../js/formCheckEngine.js', import.meta.url), 'utf8'), w); return w.FormCheckEngine; })();
const M = E.LIMIT_MEASURES;
win.FormCheckEngine = E;
const plain = (x) => JSON.parse(JSON.stringify(x));
const form = (o) => Object.assign({ exercise: '', custom: '', measure: 'knee_flexion', side: 'both', max: '90', min: '', margin: '10', note: '', action: 'set' }, o);

test('validate mirrors the table CHECKs and the per-joint range', () => {
  const k = M.knee_flexion;
  assert.equal(validate(k, 90, null, 10), '');
  assert.equal(validate(k, null, 10, 10), '');
  assert.equal(validate(k, 90, 10, 10), '');
  assert.notEqual(validate(k, null, null, 10), '');              // a set needs at least one end
  assert.notEqual(validate(k, 170, null, 10), '');               // past the knee's 0..160
  assert.notEqual(validate(k, 90.5, null, 10), '');
  assert.notEqual(validate(k, 90, null, 2), '');
  assert.notEqual(validate(k, 90, null, 31), '');
  assert.notEqual(validate(k, 50, 30, 10), '');                  // 50 - 30 = 20, not more than twice the margin
  assert.equal(validate(k, 51, 30, 10), '');
  assert.notEqual(validate(k, 15, null, 10), '');                // less than 10 degrees of green
  assert.notEqual(validate(k, null, 150, 10), '');
  assert.equal(validate(M.ankle_dorsiflexion, 10, -10, 5), '');  // the ankle range is -40..40
  assert.equal(validate(M.shoulder_elevation, 140, null, 10), '');
  assert.notEqual(validate(M.trunk_lean, 100, null, 10), '');    // trunk is 0..90
});

test('planSave: a first limit saves directly, changing or lifting one in force confirms, lifting nothing is refused', () => {
  const L = { maxAngle: 90 };
  assert.equal(planSave([], 'set'), 'direct');
  assert.equal(planSave([L], 'set'), 'confirm');
  assert.equal(planSave([L], 'lifted'), 'confirm');
  assert.equal(planSave([], 'lifted'), 'none');
});

test('buildRow: all-exercises row has no key; a named exercise gets the same key the camera computes', () => {
  const all = buildRow('c1', form({}), M.knee_flexion, E);
  assert.equal(all.row.exercise_key, null);
  assert.equal(all.row.exercise_name, null);
  assert.equal(all.row.region, 'knee');
  assert.equal(all.row.max_angle_deg, 90);
  assert.equal(all.row.min_angle_deg, null);
  const one = buildRow('c1', form({ exercise: 'Back Squat (BB)' }), M.knee_flexion, E);
  assert.equal(one.row.exercise_key, E.exerciseKey('Back Squat (BB)'));
  assert.equal(one.row.exercise_name, 'Back Squat (BB)');
  const typed = buildRow('c1', form({ exercise: '__custom', custom: '  Lunge ' }), M.knee_flexion, E);
  assert.equal(typed.row.exercise_key, 'lunge');
  assert.equal(typed.row.exercise_name, 'Lunge');
});

test('buildRow refuses a name with no usable key (null would mean every exercise), and a trunk limit with no exercise', () => {
  assert.match(buildRow('c1', form({ exercise: '__custom', custom: 'سكوات' }), M.knee_flexion, E).error, /Latin/);
  assert.match(buildRow('c1', form({ exercise: '__custom', custom: '   ' }), M.knee_flexion, E).error, /Type the exercise name/);   // a blank name must not become an all-exercises row
  assert.match(buildRow('c1', form({ measure: 'trunk_lean', max: '30' }), M.trunk_lean, E).error, /named exercise/);
  assert.equal(buildRow('c1', form({ measure: 'trunk_lean', max: '30', exercise: 'Plank' }), M.trunk_lean, E).row.side, 'both');
});

test('buildRow: a lift sends no angles, a set with bad angles is refused, a one-per-body joint always writes side both', () => {
  const lift = buildRow('c1', form({ action: 'lifted', max: '' }), M.knee_flexion, E);
  assert.equal(lift.row.action, 'lifted');
  assert.equal(lift.row.max_angle_deg, null);
  assert.equal(lift.row.min_angle_deg, null);
  assert.ok(buildRow('c1', form({ max: '' }), M.knee_flexion, E).error);
  assert.equal(buildRow('c1', form({ measure: 'trunk_lean', exercise: 'Plank', side: 'left', max: '30' }), M.trunk_lean, E).row.side, 'both');
  assert.equal(buildRow('c1', form({ note: '  keep it low ' }), M.knee_flexion, E).row.note, 'keep it low');
});

test('effective: the limits in force for an exercise, joint and side, all-exercises rows included, a lift removes it', () => {
  const r = (o) => Object.assign({ region: 'knee', measure: 'knee_flexion', side: 'both', action: 'set', max_angle_deg: 120, min_angle_deg: null, margin_deg: 10, set_at: '2026-12-01T10:00:00Z', exercise_key: null }, o);
  const rows = [r({}), r({ exercise_key: 'squat', max_angle_deg: 80 })];
  assert.equal(effective(rows, 'Squat', 'knee_flexion', 'both')[0].maxAngle, 80);
  assert.equal(effective(rows, 'Lunge', 'knee_flexion', 'both')[0].maxAngle, 120);
  assert.deepEqual(plain(effective(rows, 'Lunge', 'elbow_flexion', 'both')), []);
  const lifted = rows.concat(r({ exercise_key: 'squat', action: 'lifted', max_angle_deg: null, set_at: '2026-12-05T10:00:00Z' }));
  assert.deepEqual(plain(effective(lifted, 'Squat', 'knee_flexion', 'both')), []);
});

test('sideOptions: the shoulder is per arm, other joints per side, the trunk has no side', () => {
  assert.deepEqual(plain(sideOptions(M.shoulder_elevation).map((o) => o[1])), ['Both arms', 'Left arm', 'Right arm']);
  assert.deepEqual(plain(sideOptions(M.knee_flexion).map((o) => o[1])), ['Both sides', 'Left side', 'Right side']);
  assert.equal(sideOptions(M.trunk_lean).length, 1);
});

test('exercise names are escaped wherever they are drawn, and the coach load reads every limit joint', () => {
  assert.match(JS, /esc\(s\.title\)/);
  assert.match(JS, /esc\(r\.exercise_name \|\| 'All exercises'\)/);
  assert.match(JS, /\.in\('measure', Object\.keys\(measures\(\)\)\)/);
  assert.ok(!/is\('exercise_key', null\)/.test(JS.slice(0, JS.indexOf('async function loadMine'))), 'the coach sees per-exercise rows too');
});

test('async results are tied to the dialog that asked for them, and the form resets per client', () => {
  assert.match(JS, /if \(st !== s\) return;/);
  assert.match(JS, /draft = freshDraft\(\);/);
  assert.match(JS, /st\.loadFailed/);
});

test('scopes: a both-arms shoulder row is one entry, a differing left and right stay two, one exercise lists only its own limits', () => {
  const r = (o) => Object.assign({ region: 'shoulder', measure: 'shoulder_elevation', side: 'both', action: 'set', max_angle_deg: 140, min_angle_deg: null, margin_deg: 10, set_at: '2026-12-01T10:00:00Z', exercise_key: null, exercise_name: null }, o);
  const both = plain(scopes([r({})]));
  assert.equal(both.length, 1);
  assert.equal(both[0].list.length, 1);
  assert.equal(both[0].list[0].side, 'both');
  const split = plain(scopes([r({ side: 'left' }), r({ side: 'right', max_angle_deg: 120, set_at: '2026-12-02T10:00:00Z' })]));
  assert.equal(split[0].list.length, 2);
  const per = plain(scopes([r({}), r({ exercise_key: 'lateral raise', exercise_name: 'Lateral raise', max_angle_deg: 100 })]));
  assert.deepEqual(per.map((x) => x.title), ['All exercises', 'Lateral raise']);
  assert.equal(per[1].list.length, 1);
  assert.equal(per[1].list[0].maxAngle, 100);
});

test('buildRow: a lift row carries the default margin, a min-only row has no max, an emoji name is cut by character', () => {
  assert.equal(buildRow('c1', form({ action: 'lifted', max: '' }), M.knee_flexion, E).row.margin_deg, 10);
  const minOnly = buildRow('c1', form({ max: '', min: '20' }), M.knee_flexion, E).row;
  assert.equal(minOnly.max_angle_deg, null);
  assert.equal(minOnly.min_angle_deg, 20);
  const long = 'squat' + '😀'.repeat(130);
  const name = buildRow('c1', form({ exercise: '__custom', custom: long }), M.knee_flexion, E);
  assert.ok(!name.error);
  assert.ok(Array.from(name.row.exercise_name).length <= 120);
  assert.ok(!/[\ud800-\udbff]$/.test(name.row.exercise_name));
});

test('an open confirm is cancelled when any field but the note is edited, so the saved row matches the screen', () => {
  assert.match(JS, /f !== 'note'\) \{ readForm\(\); st\.pending = null; render\(\); \}/);
  assert.match(JS, /st\.pending = null; if \(f === 'measure'\) fitSide\(\)/);
});

test('every preset builds a valid row on its joint (trunk needs a named exercise), with the default margin', () => {
  assert.equal(PRESETS.length, 4);
  PRESETS.forEach((p) => {
    const m = M[p.measure];
    assert.ok(m, p.measure);
    const f = form({ measure: p.measure, max: p.max != null ? String(p.max) : '', min: p.min != null ? String(p.min) : '', margin: String(PRESET.margin), exercise: m.perExerciseOnly ? '__custom' : '', custom: m.perExerciseOnly ? 'Plank' : '' });
    const b = buildRow('c1', f, m, E);
    assert.ok(!b.error, p.label + ': ' + b.error);
    assert.equal(b.row.measure, p.measure);
  });
});

test('the range bar uses theme tokens only and is drawn from the engine bands; presets are applied by index', () => {
  assert.match(JS, /E\.bandsForRange\(lim, m\.range\)/);
  assert.match(JS, /ZONE_VAR = \{ green: 'var\(--teal\)', amber: 'var\(--amber\)', red: 'var\(--rose\)' \}/);
  assert.match(JS, /applyPreset\(Number\(act\.getAttribute\('data-i'\)\)\)/);
  assert.ok(!/#[0-9a-fA-F]{3,6}\b|rgba?\(|hsla?\(/.test(JS.slice(JS.indexOf('const ZONE_VAR'), JS.indexOf('function updateBar'))));
});

test('rangeBar: elbow min 10 draws red/amber/green; a range that cannot be saved draws nothing; radius token exists in styles.css', () => {
  const html = rangeBar(M.elbow_flexion, { max: '', min: '10', margin: '10' });
  assert.deepEqual([...html.matchAll(/flex:([0-9.]+)/g)].map((x) => x[1]), ['0.0625', '0.0625', '0.8750']);
  assert.match(html, /aria-label="Preview of the colours the client sees: at least 10°/);
  assert.equal(rangeBar(M.elbow_flexion, { max: '60', min: '50', margin: '10' }), '');
  assert.equal(rangeBar(M.elbow_flexion, { max: '100', min: '', margin: '' }), '');
  const tok = JS.match(/border-radius:var\((--[a-z-]+)\)/)[1];
  assert.match(readFileSync(new URL('../../css/styles.css', import.meta.url), 'utf8'), new RegExp(tok + ':'));
});
