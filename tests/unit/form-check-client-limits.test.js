import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const plain = (x) => JSON.parse(JSON.stringify(x));

// Engine and data layer run in one sandbox that stands in for the browser window.
function load(sb, user) {
  const w = { console: { warn() {} }, setTimeout, clearTimeout, Promise, Auth: { getUser: () => user }, sb };
  w.window = w;
  vm.runInNewContext(read('js/formCheckEngine.js'), w);
  vm.runInNewContext(read('js/movementLimits.js'), w);
  return w;
}
const E = load(null, null).FormCheckEngine;

const row = (o) => Object.assign({ region: 'shoulder', measure: 'shoulder_elevation', side: 'both', action: 'set', max_angle_deg: 140, margin_deg: 10, note: null, set_at: '2026-12-01T10:00:00Z' }, o);

function fakeSb(result, calls) {
  const q = {
    select(c) { calls.push(['select', c]); return q; },
    eq(k, v) { calls.push(['eq', k, v]); return q; },
    is(k, v) { calls.push(['is', k, v]); return q; },
    or(f) { calls.push(['or', f]); return q; },
    in(k, v) { calls.push(['in', k, plain(v)]); return q; },
    order(k, o) { calls.push(['order', k, o]); return q; },
    limit(n) { calls.push(['limit', n]); return result(); },
  };
  return { from(t) { calls.push(['from', t]); return q; } };
}

test('limitAlertInput: red wins, in view and not red is false, nothing in view is null', () => {
  const arm = (zone) => ({ zone });
  assert.equal(E.limitAlertInput({ arms: [arm('green'), arm('red')] }), true);
  assert.equal(E.limitAlertInput({ arms: [arm('red'), arm('unknown')] }), true);
  assert.equal(E.limitAlertInput({ arms: [arm('green'), arm('unknown')] }), false);
  assert.equal(E.limitAlertInput({ arms: [arm('amber')] }), false);
  assert.equal(E.limitAlertInput({ arms: [arm('unknown')] }), null);
  assert.equal(E.limitAlertInput({ arms: [] }), null);
  assert.equal(E.limitAlertInput(null), null);
});

test('repMaySpeak: a rep stays quiet until the limit alert window has passed', () => {
  assert.equal(E.repMaySpeak(1000, 0), true);
  assert.equal(E.repMaySpeak(1000, 1001), false);
  assert.equal(E.repMaySpeak(1000, 1000), true);
});

test('limitChip: none hides it, error says unavailable and never shows a limit, tone follows the worst zone', () => {
  assert.equal(E.limitChip({ status: 'none', limits: [] }, null), null);
  const err = plain(E.limitChip({ status: 'error', limits: [] }, null));
  assert.equal(err.text, 'Limits unavailable');
  assert.ok(!/Limit \d/.test(err.text));
  const ls = E.currentLimits([row()]);
  assert.deepEqual(plain(E.limitChip({ status: 'ready', limits: ls }, { worst: 'green' })), { text: 'Limit 140°', tone: 'ok' });
  assert.equal(E.limitChip({ status: 'ready', limits: ls }, { worst: 'red' }).tone, 'red');
  assert.equal(E.limitChip({ status: 'ready', limits: ls }, { worst: 'amber' }).tone, 'wait');
  assert.match(E.limitChip({ status: 'ready', limits: ls }, { worst: 'unknown' }).text, /not in view/);
  const split = E.currentLimits([row({ side: 'left', max_angle_deg: 120 }), row({ side: 'right', max_angle_deg: 150 })]);
  assert.equal(E.limitChip({ status: 'ready', limits: split }, { worst: 'green' }).text, 'Limit L 120° · R 150°');
});

test('limitArc: zero is along the trunk and the sweep goes toward the side the arm is on', () => {
  const sh = { x: 100, y: 100 }, hip = { x: 100, y: 200 };
  const right = plain(E.limitArc(hip, sh, { x: 140, y: 140 }, { from: 0, to: 90 }));   // arm to screen-right
  const left = plain(E.limitArc(hip, sh, { x: 60, y: 140 }, { from: 0, to: 90 }));
  assert.ok(Math.abs(right[0] - Math.PI / 2) < 1e-9);          // trunk points straight down in canvas
  assert.ok(Math.abs(right[1] - 0) < 1e-9);                     // 90 degrees from the trunk, toward +x
  assert.equal(right[2], true);
  assert.ok(Math.abs(left[1] - Math.PI) < 1e-9);                // toward -x
  assert.equal(left[2], false);
});

test('the voice lines talk about the coach limit only, never about injury or pain', () => {
  const m = E.LIMIT_MEASURES.shoulder_elevation;
  const lines = [E.LIMIT_LINES.red(m), E.LIMIT_LINES.back, m.tip, m.lower].join(' ');
  assert.ok(!/injur|pain|damage|hurt|harm|danger/i.test(lines));
  assert.match(E.LIMIT_LINES.red(m), /coach's limit/);
});

test('loadMine reads only this client, only the needed columns, newest first', async () => {
  const calls = [];
  const w = load(fakeSb(() => Promise.resolve({ data: [row()], error: null }), calls), { id: 'me' });
  const r = await w.MovementLimits.loadMine('Back squat');
  assert.equal(r.status, 'ready');
  assert.equal(r.limits.length, 2);
  const sel = calls.find((c) => c[0] === 'select')[1];
  assert.ok(!/set_by|source/.test(sel));
  assert.deepEqual(plain(calls.find((c) => c[0] === 'eq')), ['eq', 'client_id', 'me']);
  assert.deepEqual(plain(calls.filter((c) => c[0] === 'in')), [['in', 'region', ['shoulder', 'elbow', 'knee', 'hip', 'ankle', 'lumbar']], ['in', 'measure', ['shoulder_elevation', 'elbow_flexion', 'knee_flexion', 'hip_flexion', 'ankle_dorsiflexion', 'trunk_lean']]]);
  assert.ok(/exercise_key, min_angle_deg|min_angle_deg/.test(sel) && /exercise_key/.test(sel));
  assert.deepEqual(plain(calls.find((c) => c[0] === 'or')), ['or', 'exercise_key.is.null,exercise_key.eq."back squat"']);   // this exercise plus all-exercises rows
  assert.ok(!calls.some((c) => c[0] === 'is'));
  assert.deepEqual(plain(calls.find((c) => c[0] === 'order')), ['order', 'set_at', { ascending: false }]);
});

test('loadMine: no rows or only lifted rows is none; a read error, a throw, a hang or no user is error, never none', async () => {
  const run = (result, user) => load(fakeSb(result, []), user).MovementLimits.loadMine();
  assert.equal((await run(() => Promise.resolve({ data: [], error: null }), { id: 'me' })).status, 'none');
  assert.equal((await run(() => Promise.resolve({ data: [row({ action: 'lifted', max_angle_deg: null })], error: null }), { id: 'me' })).status, 'none');
  assert.equal((await run(() => Promise.resolve({ data: null, error: { message: 'x' } }), { id: 'me' })).status, 'error');
  assert.equal((await run(() => { throw new Error('boom'); }, { id: 'me' })).status, 'error');
  assert.equal((await run(() => Promise.resolve({ data: [], error: null }), null)).status, 'error');
});

test('loadMine gives up after 4 seconds instead of blocking the camera', async () => {
  const w = load(fakeSb(() => new Promise(() => {}), []), { id: 'me' });
  const real = w.setTimeout;
  w.setTimeout = (fn) => real(fn, 5);   // speed the 4 s timer up for the test
  const r = await w.MovementLimits.loadMine();
  assert.equal(r.status, 'error');
});

const FC = read('js/formCheck.js');
const body = (name) => { const i = FC.indexOf(`function ${name}(`); return FC.slice(i, i + 1800); };

test('formCheck.js: the limit monitor is built once per start, never inside the frame loop', () => {
  assert.equal((FC.match(/createLimitMonitor\(/g) || []).length, 1);
  assert.ok(!body('tick').includes('createLimitMonitor('));
  assert.ok(body('setupLimits').includes('createLimitMonitor('));
});

test('formCheck.js: limits are fetched once, at the start of start()', () => {
  assert.equal((FC.match(/MovementLimits\.loadMine\(/g) || []).length, 1);
  const start = FC.slice(FC.indexOf('async function start('));
  assert.ok(start.indexOf('MovementLimits.loadMine') > -1 && start.indexOf('MovementLimits.loadMine') < start.indexOf('getUserMedia'));
});

test('formCheck.js: a rep number never cancels or talks over a limit alert', () => {
  assert.match(FC, /repMaySpeak\(now, alertUntil\)\) speak\(String\(n\)/);
});

test('formCheck.js: the red pulse respects reduced motion, and no literal colours are used', () => {
  assert.match(FC, /const pulse = reduceMotion \? 0 : Math\.sin\(now \/ 140\)/);
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(FC));
});

test('formCheck.js: a failed limits read says so and is not drawn as "no limit"', () => {
  assert.match(FC, /could not be loaded, so they are not being checked/);
  assert.match(FC, /if \(limitState\.status === 'none'\) \{ row\.classList\.add\('hidden'\)/);
});

test('formCheck.js: limitArc gets {x, y} points (the overlay holds [x, y] pairs), and speech cannot stop the frame loop', () => {
  assert.match(FC, /limitArc\(prox, xy\(V\), xy\(Darc \|\| D\), b, m\.conv, skin\.arcDir\[ai\]\)/);
  assert.match(FC, /try \{   \/\/ a speech failure must never stop the camera loop/);
});

test('formCheck.js: alert voice respects mute, colours are read before the limits are set up, and a close during the read stops the start', () => {
  assert.match(FC, /if \(say && voiceOn && hasVoice\)/);
  const start = FC.slice(FC.indexOf('async function start('));
  assert.ok(start.indexOf('readColors()') < start.indexOf('setupLimits()'));
  assert.match(start, /limitState = await limitsP;\s*if \(closed\)/);
});

test('formCheck.js: red is also written in words, limit work cannot freeze the loop, the voice button is reset on every start', () => {
  assert.match(FC, /lv && lv\.worst === 'red' \? redLine\(lv\)/);
  assert.match(FC, /try \{ lv = handleLimits\(lm, now\); \} catch/);
  assert.match(FC, /try \{ drawLimits\(ctx, lv, now, fade\); \} catch/);
  assert.match(FC, /show\('voice', hasVoice && \(!isHold \|\| limitState\.status === 'ready'\)\)/);
  assert.match(FC, /-webkit-line-clamp:3/);
});

test('loadMine: no exercise name reads only all-exercises rows', async () => {
  const calls = [];
  await load(fakeSb(() => Promise.resolve({ data: [], error: null }), calls), { id: 'me' }).MovementLimits.loadMine();
  assert.deepEqual(plain(calls.find((c) => c[0] === 'is')), ['is', 'exercise_key', null]);
  assert.ok(!calls.some((c) => c[0] === 'or'));
});

test('loadMine: the per-exercise row beats the all-exercises row it was read with', async () => {
  const rows = [row({ measure: 'knee_flexion', region: 'knee', side: 'both', max_angle_deg: 120, exercise_key: null }), row({ measure: 'knee_flexion', region: 'knee', side: 'both', max_angle_deg: 70, exercise_key: 'back squat' })];
  const r = await load(fakeSb(() => Promise.resolve({ data: rows, error: null }), []), { id: 'me' }).MovementLimits.loadMine('Back squat');
  assert.equal(r.limits.length, 1);
  assert.equal(r.limits[0].maxAngle, 70);
});

test('formCheck.js: every limit joint is drawn from the registry, the counter gets the limits, the load gets the exercise', () => {
  assert.match(FC, /bandsForRange\(a\.limit, m\.range\)/);
  assert.match(FC, /createCounter\(exerciseName, FormCheckEngine\.counterOptions\(limitState\.limits, exerciseName\)\)/);
  assert.match(FC, /MovementLimits\.loadMine\(exerciseName\)/);
  assert.match(FC, /limitWorstArm\(view\)/);
  assert.ok(!/Shoulder \$\{/.test(FC), 'no hard-coded Shoulder pill');
});

test('formCheck.js: Form Check is locked, and open() returns before it touches anything', () => {
  assert.match(FC, /const LOCKED = true;/);
  assert.match(FC, /function open\([^)]*\) \{\s*if \(LOCKED \|\| !supports\(\)\) return;/);
  assert.match(FC, /locked: LOCKED/);
});
