import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const calloutFile = 'src/neucore/gait/PhaseAnalysisOverlay.js';
const calloutReason = 'Three.js skeleton callout labels are a separate follow-up.';
const ALLOWLIST = [
  { file: calloutFile, snippet: 'font-size:9px;text-transform:uppercase;letter-spacing:.12em;color:rgba(0,212,255,0.5);margin-bottom:3px', reason: calloutReason },
  { file: calloutFile, snippet: 'color:#FF2D78;font-size:9px', reason: calloutReason },
  { file: calloutFile, snippet: 'color:#FACC15;font-size:9px', reason: calloutReason },
  { file: calloutFile, snippet: 'font-size:10px;color:rgba(120,180,210,0.5);margin-top:2px', reason: calloutReason },
  { file: calloutFile, snippet: 'font-size:9px;text-transform:uppercase;letter-spacing:.07em;color:rgba(0,212,255,0.4)', reason: calloutReason },
  { file: calloutFile, snippet: 'font-size:9px;text-transform:uppercase;letter-spacing:.08em;color:rgba(0,212,255,0.4);margin-bottom:6px', reason: calloutReason },
  { file: calloutFile, snippet: 'font-size:9px;text-transform:uppercase;letter-spacing:.08em;color:rgba(255,140,0,0.55);margin-bottom:4px', reason: calloutReason },
  { file: calloutFile, snippet: 'font-size:10px;color:rgba(255,200,100,0.72);padding:1px 0;line-height:1.4', reason: calloutReason },
  { file: calloutFile, snippet: 'font-size:9px;text-transform:uppercase;letter-spacing:.08em;color:rgba(255,45,120,0.5);margin-bottom:4px', reason: calloutReason },
  { file: calloutFile, snippet: 'font-size:10px;color:rgba(255,110,110,0.68);padding:1px 0;line-height:1.4', reason: calloutReason },
];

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
