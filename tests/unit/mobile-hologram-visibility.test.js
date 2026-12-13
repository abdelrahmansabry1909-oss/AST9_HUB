// Static regression contracts for the hologram hidden on phones and unguarded WebGL startup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const STYLES = read('../../css/styles.css');
const BODY_CANVAS = read('../../src/neucore/core/BodyCanvas.js');
const MAIN = read('../../src/main.js');

// Track nesting so nested media/supports blocks cannot hide a regression.
// Ignore comments and quoted braces, which are not CSS block boundaries.
function narrowScreenRules(css) {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const stack = [], rules = [];
  let boundary = 0;
  for (const token of stripped.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|([{}])/g)) {
    if (!token[1]) continue;
    if (token[1] === '{') {
      stack.push({ header: stripped.slice(boundary, token.index).trim(), start: token.index + 1 });
    } else {
      const block = stack.pop();
      if (!block.header.startsWith('@') && stack.some(({ header }) => /^@media\b[\s\S]*\bmax-width\b/i.test(header))) {
        rules.push({ selector: block.header, declarations: stripped.slice(block.start, token.index) });
      }
    }
    boundary = token.index + 1;
  }
  return rules;
}

test('narrow-screen media rules never hide or collapse the hologram hosts', () => {
  const rules = narrowScreenRules(STYLES).filter(({ selector }) =>
    /#(?:neucore-body-canvas|bodymap-dashboard-container)\b/.test(selector));
  assert.ok(rules.length, 'expected mobile hologram layout rules');
  for (const { selector, declarations } of rules) {
    assert.doesNotMatch(declarations,
      /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden|height\s*:\s*(?:0+(?:\.0+)?|\.0+)(?:[a-z%]+)?)\s*(?:!\s*important\s*)?(?:;|$)/i,
      `${selector} must retain a visible layout box on phones`);
  }
});

test('BodyCanvas probes support, handles context loss, and selects the phone profile', () => {
  assert.match(BODY_CANVAS, /static\s+isSupported\s*\(/);
  assert.match(BODY_CANVAS, /addEventListener\(\s*['"]webglcontextlost['"]/);
  assert.match(BODY_CANVAS, /addEventListener\(\s*['"]webglcontextrestored['"]/);
  assert.match(BODY_CANVAS, /window\.matchMedia\(\s*['"]\(max-width: 900px\), \(pointer: coarse\)['"]\s*\)\.matches/);
});

const callers = [
  ['dashboard', MAIN, 'function _initMainSkeleton()', 'function _initObjectiveSidebar()'],
  ['Objective sidebar', MAIN, 'const initSide = () =>', "objBtn.addEventListener('click'"],
  ['client view', read('../../src/neucore/client/LoadVisualizer.js'), 'async _build()', '_applyColors() {'],
  ['gait view', read('../../src/neucore/gait/GaitAnalysisPage.js'), 'async _initSimulation()', '_initChart() {'],
];

for (const [name, source, start, end] of callers) {
  test(`${name} returns on unsupported WebGL before constructing BodyCanvas`, () => {
    const startIndex = source.indexOf(start);
    const endIndex = source.indexOf(end, startIndex);
    assert.ok(startIndex >= 0 && endIndex > startIndex, `missing ${name} initialization scope`);
    const caller = source.slice(startIndex, endIndex);
    const construction = caller.search(/new\s+BodyCanvas\s*\(/);
    assert.ok(construction >= 0, `missing ${name} construction`);
    assert.match(caller.slice(0, construction),
      /if\s*\(\s*!BodyCanvas\.isSupported\(\)\s*\)\s*\{[^{}]*return\s*;\s*\}/,
      `${name} must guard its own construction, not rely on another caller`);
  });
}

test('Objective initialization defers while its host has no layout box', () => {
  const sidebar = MAIN.slice(MAIN.indexOf('const initSide = () =>'), MAIN.indexOf('sideCanvas = new BodyCanvas'));
  assert.match(sidebar, /sideWrap\.clientWidth\s*===\s*0\)\s*return/);
  assert.match(MAIN, /objBtn\.addEventListener\('click',\s*\(\)\s*=>\s*requestAnimationFrame\(initSide\)\)/);
});
