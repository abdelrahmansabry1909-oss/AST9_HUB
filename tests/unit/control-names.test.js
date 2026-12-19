import test from 'node:test';
import assert from 'node:assert/strict';
import { sectionName, columnName, controlName, nameGridControls, linkLabels } from '../../src/neucore/core/controlNames.js';

// A cell stand-in with just what the naming code uses.
const cell = (tagName, text = '', id = '') => {
  const attrs = {};
  return { tagName, textContent: text, id, setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: (k) => attrs[k] ?? null, attrs };
};

test('section headings lose the emoji, the units and the instructions', () => {
  assert.equal(sectionName('🏋️ Hip — Enter degrees. Type -1 for pain.'), 'Hip');
  assert.equal(sectionName('💪 Shoulder (degrees)'), 'Shoulder');
  assert.equal(sectionName('⚖️ Load Tolerance Tests — 0 Pain · 3 Clean'), 'Load Tolerance Tests');
});

test('column headers keep only the side', () => {
  assert.equal(columnName('Left (°)'), 'Left');
  assert.equal(columnName('Right (0–3)'), 'Right');
  assert.equal(columnName('Notes'), 'Notes');
  assert.equal(columnName(''), '');
});

test('a control name joins the words a sighted user reads and skips empty parts', () => {
  assert.equal(controlName({ section: 'Hip', row: 'IR', column: 'Left' }), 'Hip IR Left');
  assert.equal(controlName({ section: 'Elbow', row: '', column: 'Right' }), 'Elbow Right');
});

test('a 3-column grid names every input from its row label and column header', () => {
  const grid = { children: [
    cell('DIV'), cell('DIV', 'Left'), cell('DIV', 'Right'),
    cell('DIV', 'Flex'), cell('INPUT', '', 'ns-elbow-flex-l'), cell('INPUT', '', 'ns-elbow-flex-r'),
    cell('DIV', 'Ext'), cell('INPUT', '', 'ns-elbow-ext-l'), cell('INPUT', '', 'ns-elbow-ext-r'),
  ] };
  assert.equal(nameGridControls(grid, 'Elbow'), 4);
  const names = grid.children.filter((c) => c.tagName === 'INPUT').map((c) => c.attrs['aria-label']);
  assert.deepEqual(names, ['Elbow Flex Left', 'Elbow Flex Right', 'Elbow Ext Left', 'Elbow Ext Right']);
});

test('a 4-column test table names selects, and its notes column says notes', () => {
  const grid = { children: [
    cell('DIV', 'Test'), cell('DIV', 'Left (0–3)'), cell('DIV', 'Right (0–3)'), cell('DIV', 'Notes'),
    cell('DIV', 'SL Squat'), cell('SELECT', '', 'ns-sl-squat-l'), cell('SELECT', '', 'ns-sl-squat-r'), cell('INPUT', '', 'ns-sl-squat-notes'),
  ] };
  assert.equal(nameGridControls(grid, 'Load Tolerance Tests'), 3);
  const [, , l, r, n] = [0, 1, ...grid.children.slice(5).map((c) => c.attrs['aria-label'])];
  assert.equal(l, 'Load Tolerance Tests SL Squat Left');
  assert.equal(r, 'Load Tolerance Tests SL Squat Right');
  assert.equal(n, 'Load Tolerance Tests SL Squat notes');
});

test('a one-answer control for both sides has no Left or Right in its name', () => {
  const oh = cell('SELECT', '', 'ns-oh-squat');
  oh.className = 'form-input ns-both';
  const grid = { children: [
    cell('DIV', 'Test'), cell('DIV', 'Left'), cell('DIV', 'Right'), cell('DIV', 'Notes'),
    cell('DIV', 'OH Squat'), oh, cell('DIV'), cell('INPUT', '', 'ns-oh-squat-notes'),
  ] };
  nameGridControls(grid, 'Load Tolerance Tests');
  assert.equal(oh.attrs['aria-label'], 'Load Tolerance Tests OH Squat');
});

test('a control that already has a name keeps it', () => {
  const pre = cell('INPUT', '', 'ns-x');
  pre.setAttribute('aria-label', 'Custom name');
  const grid = { children: [cell('DIV'), cell('DIV', 'Left'), cell('DIV', 'Right'), cell('DIV', 'Flex'), pre, cell('INPUT', '', 'ns-y')] };
  nameGridControls(grid, 'Wrist');
  assert.equal(pre.attrs['aria-label'], 'Custom name');
});

test('a grid with no controls, or no header, is left alone', () => {
  assert.equal(nameGridControls({ children: [cell('DIV', 'Left')] }, 'X'), 0);
  assert.equal(nameGridControls({ children: [cell('INPUT', '', 'a'), cell('INPUT', '', 'b')] }, 'X'), 0);
});

test('visible labels get linked to their control with `for`', () => {
  const label = cell('LABEL'); const input = cell('INPUT', '', 'ns-cerv-rot-l');
  const group = { querySelector: (sel) => (sel.startsWith('label') ? label : input) };
  const root = { querySelectorAll: () => [group] };
  assert.equal(linkLabels(root), 1);
  assert.equal(label.attrs.for, 'ns-cerv-rot-l');
});
