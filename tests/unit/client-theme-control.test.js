import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// js/clientShell.js: the Dark/Light control. Dark is the default; the choice is one word on this device.
const src = readFileSync(new URL('../../js/clientShell.js', import.meta.url), 'utf8');

function makeShell({ role = 'client', stored = null, storageThrows = false } = {}) {
  const classes = new Set();
  const store = new Map(stored ? [['nc-client-theme', stored]] : []);
  const shown = [];
  const events = [];
  const body = {
    style: {},
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c), toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); return on; },
    },
  };
  const buttons = [];
  const document = {
    body,
    querySelector: (sel) => (sel === '.section.active' ? { id: 'section-client-progress' } : sel === '.nc-theme-switch' ? (buttons.length ? {} : null) : null),
    querySelectorAll: (sel) => (sel.includes('data-theme') ? buttons : []),
    getElementById: () => null,
    addEventListener() {},
  };
  const ctx = {
    document, window: {}, console,
    Auth: { getRole: () => role },
    Dashboard: { showSection: (id) => shown.push(id) },
    ClientUtil: { trapTab() {} },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    localStorage: storageThrows
      ? { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } }
      : { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, v); } },
  };
  ctx.window.dispatchEvent = (e) => events.push(e);
  ctx.window.ClientShell = null;
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return { shell: ctx.window.ClientShell, classes, store, shown, events };
}

test('a client with no saved choice gets Dark: the shipped view', () => {
  const { shell, classes } = makeShell();
  shell.init();
  assert.equal(shell.getTheme(), 'dark');
  assert.equal(classes.has('nc-client'), true);
  assert.equal(classes.has('nc-client-light'), false);
});

test('a saved Light choice is applied when the client app starts', () => {
  const { shell, classes } = makeShell({ stored: 'light' });
  shell.init();
  assert.equal(classes.has('nc-client-light'), true);
});

test('anything other than the word light means Dark, so a bad stored value cannot strand a client in Light', () => {
  for (const stored of ['', 'LIGHT', 'true', '1', 'dark', '<script>']) {
    const { shell } = makeShell({ stored });
    assert.equal(shell.getTheme(), 'dark', `stored ${JSON.stringify(stored)}`);
  }
});

test('choosing Light switches the class, remembers it on this device, and rebuilds the current screen', () => {
  const { shell, classes, store, shown, events } = makeShell();
  shell.init();
  shell.setTheme('light');
  assert.equal(classes.has('nc-client-light'), true);
  assert.equal(store.get('nc-client-theme'), 'light');
  assert.deepEqual(shown, ['client-progress']);
  assert.equal(events[0].type, 'nc-theme-change');
  assert.equal(events[0].detail.theme, 'light');
  shell.setTheme('dark');
  assert.equal(classes.has('nc-client-light'), false);
  assert.equal(store.get('nc-client-theme'), 'dark');
});

test('choosing the theme that is already on does nothing visible (no rebuild)', () => {
  const { shell, shown } = makeShell();
  shell.init();
  shell.setTheme('dark');
  assert.deepEqual(shown, []);
});

test('blocked storage still works for the session and never throws', () => {
  const { shell, classes } = makeShell({ storageThrows: true });
  assert.doesNotThrow(() => shell.init());
  assert.doesNotThrow(() => shell.setTheme('light'));
  assert.equal(classes.has('nc-client-light'), true);
  assert.equal(shell.getTheme(), 'dark', 'nothing could be stored, so a new start is Dark again');
});

test('a coach or admin never gets the client classes, even after a client used the device', () => {
  const { shell, classes } = makeShell({ role: 'coach', stored: 'light' });
  classes.add('nc-client'); classes.add('nc-client-light');
  shell.init();
  assert.equal(classes.has('nc-client'), false);
  assert.equal(classes.has('nc-client-light'), false);
});
