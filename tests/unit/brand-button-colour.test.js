import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../css/neucore-premium.css', import.meta.url), 'utf8');

test('bright-theme primary button uses the DESIGN.md emerald token, not the old #396752', () => {
  assert.doesNotMatch(css, /#396752/i);
  const rule = css.match(/\.nc-btn--primary\s*\{[^}]*\}/);
  assert.ok(rule, 'primary button rule exists');
  assert.match(rule[0], /background:\s*var\(--emerald-700\)\s*!important/);
});

test('--emerald-700 stays the DESIGN.md primary #047857', () => {
  assert.match(css, /--emerald-700:\s*#047857/i);
});

test('the client primary button has no lime hover, and hover only applies where a mouse exists', () => {
  const base = readFileSync(new URL('../../css/styles.css', import.meta.url), 'utf8');
  const ds = readFileSync(new URL('../../css/neucore-design-system.css', import.meta.url), 'utf8');
  assert.doesNotMatch(base, /#d4f55a/i, 'the lime hover is gone');
  assert.match(base, /@media \(hover: hover\)\s*\{[^}]*\.btn-primary:hover/);
  assert.match(ds, /@media \(hover: hover\)\s*\{\s*\.btn-primary:hover:not\(\[disabled\]\)/);
  assert.match(ds, /\.btn-primary:active:not\(\[disabled\]\)/);
});
