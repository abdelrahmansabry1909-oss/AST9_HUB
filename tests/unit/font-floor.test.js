import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
// The gait card labels were the last exceptions; they are now 11px, so nothing is exempt.
const ALLOWLIST = [];

function jsFiles(directory) {
  return readdirSync(new URL(directory, root), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}${entry.name}`;
    if (entry.isDirectory()) return jsFiles(`${path}/`);
    return entry.isFile() && entry.name.endsWith('.js') ? [path] : [];
  });
}

function belowFloor(source) {
  const declarations = /(?<![\w-])font-size\s*:\s*([+-]?(?:\d*\.)?\d+)(px|rem|em)\b/gi;
  return [...source.matchAll(declarations)].filter((match) =>
    Number(match[1]) * (match[2].toLowerCase() === 'px' ? 1 : 16) < 11
  );
}

test('frontend font-size declarations meet the 11px floor except explicit 3D callouts', () => {
  const cssFiles = readdirSync(new URL('css/', root), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.css'))
    .map((entry) => `css/${entry.name}`);
  const files = ['app.html', ...cssFiles, ...jsFiles('js/'), ...jsFiles('src/')].sort();
  const offenders = [];
  const usedExceptions = new Set();
  for (const file of files) {
    const source = readFileSync(new URL(file, root), 'utf8');
    for (const match of belowFloor(source)) {
      const exception = ALLOWLIST.find((entry) => {
        if (entry.file !== file || usedExceptions.has(entry)) return false;
        const start = source.indexOf(entry.snippet);
        return start >= 0 && match.index >= start && match.index + match[0].length <= start + entry.snippet.length;
      });
      if (exception) usedExceptions.add(exception);
      else offenders.push(`${file}:${source.slice(0, match.index).split('\n').length}: ${match[0]}`);
    }
  }
  assert.deepEqual(offenders, [], `Text below 11px:\n${offenders.join('\n')}`);
  assert.equal(usedExceptions.size, ALLOWLIST.length, 'Remove stale font-floor exceptions');
});

test('font-floor scanner catches regressions and preserves the exact boundary', () => {
  for (const [declaration, expected] of [
    ['font-size:10px', 1],
    ['font-size:10.5px !important', 1],
    ['FONT-SIZE : .6874REM', 1],
    ['font-size: 0.6874em', 1],
    ['font-size:11px', 0],
    ['font-size:11.5px', 0],
    ['font-size:0.6875rem', 0],
    ['font-size:.6875em', 0],
    ['font-size:12px', 0],
    ['ctx.font = "10px Inter"; font-size="9"; font: { size: 10 }', 0],
  ]) {
    assert.equal(belowFloor(declaration).length, expected, declaration);
  }
});
