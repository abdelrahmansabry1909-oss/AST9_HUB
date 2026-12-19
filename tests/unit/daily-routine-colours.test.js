import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// dailyRoutine.js painted a fixed white card with its own grey and green palette: light grey text (2.5:1 on white), a
// pale-green "done" label (1.6:1), and a card that stayed white on the dark theme. It now follows the theme tokens.
const src = readFileSync(new URL('../../js/dailyRoutine.js', import.meta.url), 'utf8');

test('no literal hex colours are left in the daily routine view', () => {
  assert.deepEqual(src.match(/#[0-9a-fA-F]{3,6}\b/g) || [], []);
});

test('the card, text and states come from theme variables', () => {
  assert.match(src, /\.dr-wrap,\.dr-coach\{\s*--dr-surface:var\(--bg-surface\)/);
  assert.match(src, /--dr-ink-3:var\(--text-tertiary\)/);
  assert.match(src, /\.dr-card\{width:100%;max-width:440px;background:var\(--dr-surface\)/);
  assert.match(src, /\.dr-item\.done \.dr-label\{color:var\(--dr-ink-2\);text-decoration:line-through/);
  assert.match(src, /arcColor = \(p\) => \(p === 100 \? 'var\(--dr-good\)'/);
  assert.match(src, /stroke="var\(--dr-surface\)"/);
});

test('every state still differs by more than colour', () => {
  assert.match(src, /text-decoration:line-through/);   // done
  assert.match(src, /\$\{percent\}%/);                  // the percentage is printed beside the ring
});
