import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Runs the real "unsaved Objective entries" block from js/dashboard.js against a small fake form.
const src = readFileSync(new URL('../../js/dashboard.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const start = src.indexOf('  const _NS_AUTOFILLED');
const end = src.indexOf("  window.addEventListener('beforeunload'");
assert.ok(start > 0 && end > start, 'guard block not found');
const block = src.slice(start, end);

function field(id, { tag = 'INPUT', type = 'text', value = '', checked = false, options = null } = {}) {
  return {
    id, tagName: tag, type, value, defaultValue: value, checked, defaultChecked: checked, options: options || [],
    querySelector(sel) { return sel === 'option[selected]' ? (this.options.find(o => o.selected) || null) : null; },
    dispatched: 0, dispatchEvent() { this.dispatched += 1; },
  };
}
function makeForm() {
  const fields = [
    field('ns-client-select', { tag: 'SELECT', options: [{ value: '' }] }),
    field('ns-name', { value: 'Someone' }),
    field('ns-lumb-flex'),
    field('ns-hip-ir-l', { value: '' }),
    field('ns-oh-squat', { tag: 'SELECT', value: '0', options: [{ value: '0', selected: true }, { value: '3' }] }),
    field('ns-pain-flag', { type: 'checkbox', checked: false }),
  ];
  const calls = { joints: 0 };
  const ctx = {
    document: { querySelectorAll: () => fields },
    window: { NeuCoreResetJoints: () => { calls.joints += 1; } },
    Event: class { constructor(t) { this.type = t; } },
  };
  vm.createContext(ctx);
  vm.runInContext(`${block}\nthis.api = { _nsIsDirty, _nsMarkSaved, _nsClear };`, ctx);
  return { api: ctx.api, fields, calls, get: (id) => fields.find(f => f.id === id) };
}

test('an untouched form is not dirty, and the auto-filled name, phase and client are ignored', () => {
  const { api, get } = makeForm();
  assert.equal(api._nsIsDirty(), false);
  get('ns-name').value = 'Another client';
  get('ns-client-select').value = 'abc';
  assert.equal(api._nsIsDirty(), false);
});

test('typing a measurement, changing a select or ticking a flag makes it dirty', () => {
  for (const [id, set] of [['ns-lumb-flex', f => { f.value = '45'; }], ['ns-oh-squat', f => { f.value = '3'; }], ['ns-pain-flag', f => { f.checked = true; }]]) {
    const { api, get } = makeForm();
    set(get(id));
    assert.equal(api._nsIsDirty(), true, `${id} should make the form dirty`);
  }
});

test('after a successful save the form is clean until it changes again', () => {
  const { api, get } = makeForm();
  get('ns-hip-ir-l').value = '30';
  assert.equal(api._nsIsDirty(), true);
  api._nsMarkSaved();
  assert.equal(api._nsIsDirty(), false);
  get('ns-hip-ir-l').value = '35';
  assert.equal(api._nsIsDirty(), true);
});

test('clearing restores every measurement to its default, resets the map, and notifies listeners', () => {
  const { api, get, calls } = makeForm();
  get('ns-lumb-flex').value = '45'; get('ns-oh-squat').value = '3'; get('ns-pain-flag').checked = true;
  api._nsMarkSaved();
  api._nsClear();
  assert.equal(get('ns-lumb-flex').value, '');
  assert.equal(get('ns-oh-squat').value, '0');
  assert.equal(get('ns-pain-flag').checked, false);
  assert.equal(get('ns-name').value, 'Someone', 'auto-filled identity fields are left alone');
  assert.equal(calls.joints, 1, 'the map markers are reset');
  assert.ok(get('ns-lumb-flex').dispatched >= 2, 'input and change events are dispatched');
  assert.equal(api._nsIsDirty(), false);
});

test('switching client asks first when dirty, and Stay puts the previous client back', () => {
  const dash = src;
  assert.match(dash, /if \(next !== _nsActiveClient\) \{\s*if \(_nsIsDirty\(\)\) \{\s*const ok = await askConfirm\(/);
  assert.match(dash, /if \(!ok\) \{ sel\.value = _nsActiveClient; return; \}\s*\}\s*_nsClear\(\);\s*_nsActiveClient = next;/);
  assert.match(dash, /if \(saved\?\.ok\) _nsMarkSaved\(\);/);
  assert.match(readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8'), /window\.NeuCoreResetJoints = \(\) =>/);
});
