import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// The app loads this as a plain browser script (the package is ESM), so run it the same way.
const sandbox = {};
vm.runInNewContext(readFileSync(new URL('../../js/restTimer.js', import.meta.url), 'utf8'), sandbox);
const { create } = sandbox.RestTimer;

// A fake phone: a clock we move by hand, and a log of what the timer asked it to do.
function fakeEnv() {
  const env = { t: 1_000_000, store: {}, log: [], intervals: new Map(), next: 1 };
  env.now = () => env.t;
  env.setInterval = (fn) => { env.intervals.set(env.next, fn); return env.next++; };
  env.clearInterval = (id) => env.intervals.delete(id);
  env.storage = { get: (k) => env.store[k] ?? null, set: (k, v) => { env.store[k] = v; }, remove: (k) => { delete env.store[k]; } };
  env.unlock = () => env.log.push('unlock');
  env.alarm = () => env.log.push('alarm');
  env.lockScreen = { start: () => env.log.push('ls-start'), update: () => {}, stop: () => env.log.push('ls-stop') };
  env.tick = () => env.intervals.forEach((fn) => fn());
  return env;
}

test('time left comes from the end time, so a sleeping phone still reads right', () => {
  const env = fakeEnv(); const r = create(env);
  r.start(60, { label: 'Squat' });
  assert.equal(r.snapshot().remaining, 60);
  env.t += 45_000;                       // the screen was off: no ticks ran at all
  assert.equal(r.snapshot().remaining, 15);
  assert.equal(r.snapshot().label, 'Squat');
});

test('it rings once when the time is up, even if the first tick comes late', () => {
  const env = fakeEnv(); const r = create(env);
  r.start(30);
  env.t += 31_500; env.tick();
  assert.equal(env.log.filter((x) => x === 'alarm').length, 1);
  assert.equal(r.snapshot().running, false);
  env.tick(); env.tick();
  assert.equal(env.log.filter((x) => x === 'alarm').length, 1);   // never twice
  assert.equal(env.store.nc_rest_end, undefined);                  // nothing left to resume
});

test('skip ends the rest quietly', () => {
  const env = fakeEnv(); const r = create(env);
  r.start(30); r.skip();
  assert.equal(env.log.includes('alarm'), false);
  assert.equal(r.snapshot().running, false);
});

test('adding time pushes the end out', () => {
  const env = fakeEnv(); const r = create(env);
  r.start(30); r.add(15);
  assert.equal(r.snapshot().remaining, 45);
  assert.equal(r.snapshot().total, 45);
});

test('a rest started before a reload is picked up and still rings', () => {
  const env = fakeEnv(); const first = create(env);
  first.start(60);
  const second = create(env);            // the page reloaded: a new timer reads the saved end time
  second.resume();
  assert.equal(second.snapshot().running, true);
  assert.equal(second.snapshot().remaining, 60);
  env.t += 61_000; env.tick();
  assert.ok(env.log.includes('alarm'));
});

test('a rest that ended long ago does not ring when the client comes back', () => {
  const env = fakeEnv(); const first = create(env);
  first.start(30);
  env.t += 20 * 60_000;                  // twenty minutes later
  const second = create(env); second.resume();
  assert.equal(env.log.includes('alarm'), false);
  assert.equal(second.snapshot().running, false);
});

test('a rest that just ended while the client was away rings on return', () => {
  const env = fakeEnv(); const first = create(env);
  first.start(30);
  env.t += 60_000;                       // away for a minute: the end was 30 s ago
  const second = create(env); second.resume();
  assert.ok(env.log.includes('alarm'));
});

test('listeners get the state now and on every change, and can unsubscribe', () => {
  const env = fakeEnv(); const r = create(env);
  const seen = [];
  const off = r.subscribe((s) => seen.push(s.running));
  assert.deepEqual(seen, [false]);
  r.start(10); assert.equal(seen.at(-1), true);
  off(); r.skip();
  assert.equal(seen.at(-1), true);       // no longer told
});

test('bad input starts nothing', () => {
  const env = fakeEnv(); const r = create(env);
  r.start(0); r.start(-5); r.start('abc');
  assert.equal(r.snapshot().running, false);
  assert.equal(env.log.length, 0);
});
