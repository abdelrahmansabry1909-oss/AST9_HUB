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
  const granted = ['client_id', 'region', 'measure', 'side', 'action', 'max_angle_deg', 'margin_deg', 'note', 'source'];
  const line = JS.match(/const row = \{([^}]*)\}/)[1];
  const sent = line.split(',').map((p) => p.trim().split(':')[0].trim());
  assert.deepEqual(sent.sort(), granted.slice().sort());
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
const { validate, planSave } = win.MovementLimits._internal;

test('validate mirrors the table CHECKs: 30..180, margin 3..30, at least 10 degrees of green', () => {
  assert.equal(validate(140, 10), '');
  assert.equal(validate(30, 3), '');
  assert.equal(validate(180, 30), '');
  assert.notEqual(validate(29, 10), '');
  assert.notEqual(validate(181, 10), '');
  assert.notEqual(validate(140, 2), '');
  assert.notEqual(validate(140, 31), '');
  assert.notEqual(validate(35, 30), '');     // 35 - 30 = 5 < 10
  assert.equal(validate(40, 30), '');        // exactly 10 of green
  assert.notEqual(validate(140.5, 10), '');
  assert.notEqual(validate(NaN, 10), '');
});

test('planSave: first limit saves directly, changing or lifting an existing one confirms, lifting nothing is refused', () => {
  const L = (side) => ({ side, maxAngle: 140, margin: 10 });
  assert.equal(planSave([], 'both', 'set'), 'direct');
  assert.equal(planSave([L('left')], 'right', 'set'), 'direct');
  assert.equal(planSave([L('left')], 'left', 'set'), 'confirm');
  assert.equal(planSave([L('left')], 'both', 'set'), 'confirm');
  assert.equal(planSave([L('left')], 'both', 'lifted'), 'confirm');
  assert.equal(planSave([], 'both', 'lifted'), 'none');
  assert.equal(planSave([L('left')], 'right', 'lifted'), 'none');
});

test('async results are tied to the dialog that asked for them, and the form resets per client', () => {
  assert.match(JS, /if \(st !== s\) return;/);
  assert.match(JS, /draft = \{ side: 'both', limit: '', margin: String\(PRESET\.margin\), note: '' \};/);
  assert.match(JS, /st\.loadFailed/);
});
