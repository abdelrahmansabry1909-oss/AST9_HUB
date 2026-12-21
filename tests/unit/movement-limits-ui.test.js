import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const JS = readFileSync(new URL('../../js/movementLimits.js', import.meta.url), 'utf8');
const CLIENTS = readFileSync(new URL('../../js/clients.js', import.meta.url), 'utf8');

test('limits are written with a plain insert: the table is append-only and set_by/set_at are server-set', () => {
  assert.match(JS, /\.insert\(row\)/);
  assert.ok(!/\.upsert\(|\.update\(|\.delete\(/.test(JS));
  assert.ok(!/set_by\s*:|set_at\s*:/.test(JS.slice(JS.indexOf('const row ='), JS.indexOf('const row =') + 400)));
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
