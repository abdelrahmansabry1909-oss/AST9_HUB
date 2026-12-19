import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Runs the real wizard script against a fake database and fake timers. No browser, no network.
const SRC = readFileSync(new URL('../../js/rpm/subjective.js', import.meta.url), 'utf8');

function makeSb(log, opts = {}) {
  let n = 0;
  return {
    from(table) {
      const b = {
        _op: 'select', _v: null,
        select() { return b; }, eq() { return b; }, order() { return b; }, limit() { return b; }, single() { return b; },
        insert(v) { b._op = 'insert'; b._v = v; return b; },
        update(v) { b._op = 'update'; b._v = v; return b; },
        then(res) {
          log.push({ table, op: b._op, v: b._v });
          if (b._op === 'insert') res({ data: { id: `row${++n}`, mode: 'osullivan', wizard_step: 1, status: 'draft', ...b._v }, error: null });
          else if (b._op === 'update') res({ error: opts.failUpdate ? { message: 'offline' } : null });
          else res({ data: [], error: null });
        },
      };
      return b;
    },
  };
}

function load(opts = {}) {
  const log = [];
  const timers = [];
  const sandbox = {
    console: { error() {}, log() {}, warn() {} },
    document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], hidden: false },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
    Auth: { getUser: () => ({ id: 'coach-1' }) },
    matchMedia: () => ({ matches: false }),
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = () => {};
  sandbox.sb = makeSb(log, opts);
  vm.runInNewContext(SRC, sandbox);
  return { api: sandbox.RPMSubjective, log, timers, sandbox };
}
const updates = (log) => log.filter((e) => e.op === 'update');
const plain = (v) => JSON.parse(JSON.stringify(v));

test('Apply all keeps what the coach already typed: text is appended, not replaced', () => {
  const { api } = load();
  assert.equal(api._mergeValue('My own note', 'Suggested note'), 'My own note\n\nSuggested note');
  assert.equal(api._mergeValue('', 'Suggested'), 'Suggested');
  assert.equal(api._mergeValue('Already has the suggested text here', 'suggested text'), 'Already has the suggested text here');
});

test('Apply all adds chips and rows without duplicates, and keeps a value the coach already set', () => {
  const { api } = load();
  assert.deepEqual(plain(api._mergeValue(['sitting', 'stairs'], ['Stairs', 'running'])), ['sitting', 'stairs', 'running']);
  const row = { year: '2020', event: 'move' };
  assert.deepEqual(plain(api._mergeValue([row], [{ ...row }, { year: '2021', event: 'job' }])).length, 2);
  assert.equal(api._mergeValue(7, 3), 7);
  assert.equal(api._mergeValue(null, 3), 3);
  assert.equal(api._mergeValue('keep', null), 'keep');
});

test('finalizing keeps the assessment complete: a later save no longer sends status draft', async () => {
  const { api, log } = load();
  await api.init('client-A');
  await api.finalize();
  api.savePartial('life_impact', 'edited after finalizing');
  // The debounced save is queued on a fake timer; a step change flushes it directly instead.
  await api.finalize();                       // finalize flushes a pending save first
  const sent = updates(log).filter((e) => e.v && 'life_impact' in e.v);
  assert.ok(sent.length >= 1, 'the edit was saved');
  assert.ok(sent.every((e) => e.v.status !== 'draft'), 'no save sent status draft after finalizing');
});

test('a failed save says it is retrying only while a retry is scheduled', async () => {
  const { api, timers } = load({ failUpdate: true });
  await api.init('client-A');
  api.savePartial('life_impact', 'x');
  timers.shift().fn();                         // the debounced save runs and fails
  await Promise.resolve(); await Promise.resolve();
  assert.equal(api._state().saveStatus, 'error');
  assert.equal(api._state().retryCount, 1);
  assert.ok(timers.some((t) => t.ms === 5000), 'a retry is scheduled');
});

test('switching client first saves what was pending for the previous client', async () => {
  const { api, log } = load();
  await api.init('client-A');
  api.savePartial('life_impact', 'typed for A');   // queued, not yet sent
  await api.init('client-B');
  const first = updates(log)[0];
  assert.ok(first, 'a save was sent before the switch finished');
  assert.equal(first.v.life_impact, 'typed for A');
  assert.equal(api._state().clientId, 'client-B');
});

test('the slider answer is not saved until it is moved', async () => {
  const { api, log } = load();
  await api.init('client-A');
  assert.equal(api._state().record.confidence_score, undefined);
  assert.equal(updates(log).length, 0);
});
