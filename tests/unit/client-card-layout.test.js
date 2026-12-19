import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The client card ("needs attention") and the Clients table were unreadable on a phone:
// the action buttons kept their full 448px, which left the text column about 60px wide (one word per line),
// and the 958px table was clipped. These tests pin the structure that fixes both.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const JS = read('js/clients.js');
const CSS = read('css/styles.css');
const HTML = read('app.html');

function rule(selector) {
  const i = CSS.indexOf(`${selector} {`);
  assert.ok(i > -1, `${selector} rule not found in styles.css`);
  return CSS.slice(i, CSS.indexOf('}', i));
}

test('the attention row is built from classes, not one fixed inline flex row', () => {
  const start = JS.indexOf('function _attnRow(');
  const body = JS.slice(start, JS.indexOf('function _attnPriority', start));
  for (const cls of ['nc-attn-row', 'nc-attn-main', 'nc-attn-actions']) assert.ok(body.includes(cls), `${cls} missing`);
  assert.ok(!/flex:0 0 auto/.test(body), 'the action group must not keep a fixed width again');
});

test('the row wraps, the text keeps room, and the buttons can drop to their own line', () => {
  assert.match(rule('.nc-attn-row'), /flex-wrap:\s*wrap/);
  assert.match(rule('.nc-attn-main'), /flex:\s*1 1 200px/);
  assert.match(rule('.nc-attn-main'), /min-width:\s*0/);
  assert.match(rule('.nc-attn-actions'), /flex-wrap:\s*wrap/);
  assert.match(CSS, /@media \(max-width: 640px\) \{\s*\.nc-attn-actions \{ flex: 1 1 100%/);
});

test('touch screens get 44px action buttons on this row', () => {
  assert.match(CSS, /@media \(pointer: coarse\) \{ \.nc-attn-actions \.btn-xs \{ min-height: 44px/);
});

test('the triage chips and the row no longer use tokens that are defined nowhere', () => {
  const start = JS.indexOf('function _attnRow(');
  const region = JS.slice(start, JS.indexOf('function _attnEmpty', start));
  assert.ok(!/var\(--border,/.test(region), 'var(--border, …) is not a defined token');
  assert.ok(!/var\(--surface-2/.test(region), 'var(--surface-2, …) is not a defined token');
});

test('the Clients table becomes labelled cards on a phone', () => {
  assert.ok(/<table class="nc-stack-table">/.test(HTML), 'the clients table must use the stack class');
  for (const label of ['Email', 'Phase', 'Subscription', 'Coach']) {
    assert.ok(JS.includes(`data-label="${label}"`), `data-label="${label}" missing in the client row`);
  }
  assert.match(CSS, /\.nc-stack-table td::before \{ content: attr\(data-label\)/);
});
