import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const ALLOWLIST = [];

function jsFiles(directory) {
  return readdirSync(new URL(directory, root), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}${entry.name}`;
    if (entry.isDirectory()) return jsFiles(`${path}/`);
    return entry.isFile() && entry.name.endsWith('.js') ? [path] : [];
  });
}

function motionFontViolations(source, file) {
  const curves = [...source.matchAll(/cubic-bezier\s*\(([^)]*)\)/gi)].filter((match) => {
    const coordinates = match[1].split(',').map(Number);
    return coordinates.length === 4 && (coordinates[1] > 1 || coordinates[3] > 1);
  });
  const fonts = [...source.matchAll(/Space(?:\s+|\+|%20)Grotesk/gi)];
  return [...curves, ...fonts].sort((a, b) => a.index - b.index).map((match) =>
    `${file}:${source.slice(0, match.index).split('\n').length}: ${match[0]}`
  );
}

test('frontend motion never overshoots and fonts never use Space Grotesk', () => {
  const cssFiles = readdirSync(new URL('css/', root), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.css'))
    .map((entry) => `css/${entry.name}`);
  const files = ['app.html', ...cssFiles, ...jsFiles('js/'), ...jsFiles('src/')].sort();
  const violations = files.flatMap((file) =>
    motionFontViolations(readFileSync(new URL(file, root), 'utf8'), file)
  );
  const offenders = violations.filter((violation) => !ALLOWLIST.includes(violation));
  assert.deepEqual(offenders, [], `Motion/font regressions:\n${offenders.join('\n')}`);
  assert.deepEqual(ALLOWLIST.filter((exception) => !violations.includes(exception)), [],
    'Remove stale motion/font exceptions');
});

test('motion/font scanner catches either overshooting y coordinate and font contexts', () => {
  for (const [source, expected] of [
    ['cubic-bezier(.34,1.56,.64,1)', ['fixture.js:1: cubic-bezier(.34,1.56,.64,1)']],
    ['\nCUBIC-BEZIER(0, 1, 1, 1.0001)', ['fixture.js:2: CUBIC-BEZIER(0, 1, 1, 1.0001)']],
    ['cubic-bezier(0, 1.0001, 1, 1)', ['fixture.js:1: cubic-bezier(0, 1.0001, 1, 1)']],
    ['cubic-bezier(0, 1, 1, 1)', []],
    ['cubic-bezier(0.25, 1, 0.5, 1)', []],
    ['cubic-bezier(0, .99, 1, .99)', []],
    ['cubic-bezier(2, 1, 2, 1)', []],
    ["font-family: 'Space Grotesk', sans-serif", ['fixture.js:1: Space Grotesk']],
    ['\nctx.font = "12px Space Grotesk"', ['fixture.js:2: Space Grotesk']],
    ['family=Space+Grotesk', ['fixture.js:1: Space+Grotesk']],
    ['family=Space%20Grotesk', ['fixture.js:1: Space%20Grotesk']],
    ["font-family: 'Hanken Grotesk', 'Inter', sans-serif", []],
  ]) {
    assert.deepEqual(motionFontViolations(source, 'fixture.js'), expected, source);
  }
});
