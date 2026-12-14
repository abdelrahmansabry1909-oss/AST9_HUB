import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const APP_CSS = [
  'css/styles.css',
  'css/neucore-premium.css',
  'css/neucore-design-system.css',
  'css/mobile-shell.css',
];
const ALLOWLIST = [
  '.sidebar-overlay', // Mobile navigation scrim, not sidebar chrome.
  '.pop-panel', // Joint-selection popover with a dismiss button (PopPanel.js).
  '.assessment-pop-panel', // Assessment variant of the same popover.
];
const STRIPE_SELECTORS = [
  'body.nc-bright:not(.nc-client) .nav-item.active',
  'body.nc-bright:not(.nc-client) .sidebar .nav-item.active',
  '.nc-wizard-quote',
  '.nc-app-note',
];

function declarationViolations(selector, property, cssValue) {
  const violations = [];
  if (/^(?:-webkit-)?backdrop-filter$/.test(property) && cssValue !== 'none') {
    // Require literal pixel radii so a later token override cannot bypass the cap.
    if (/var\s*\(/i.test(cssValue) || [...cssValue.matchAll(/blur\s*\(([^)]*)\)/gi)].some(([, radius]) =>
      !/^\s*(?:0|(?:\d*\.)?\d+px)\s*$/i.test(radius) || parseFloat(radius) > 8
    )) violations.push('backdrop blur must be explicit and at most 8px');
    if (/card|panel|stat|tile|topbar|sidebar|header/i.test(selector) && !ALLOWLIST.includes(selector)) {
      violations.push('backdrop filter on a static surface');
    }
  }
  if (STRIPE_SELECTORS.includes(selector) && /^border-(?:left|right)(?:-width)?$/.test(property)
      && [...cssValue.matchAll(/((?:\d*\.)?\d+)px\b/gi)].some(([, width]) => Number(width) >= 3)) {
    violations.push('thick side border');
  }
  if (/\.nc-loader-word-accent\b/.test(selector) && /^(?:-webkit-)?background-clip$/.test(property)
      && /\btext\b/i.test(cssValue)) violations.push('gradient-clipped loader text');
  return violations;
}

function glassEffectsViolations(source, file) {
  const violations = [];
  const css = source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = rule[1].trim().split(',').map((selector) => selector.trim().replace(/\s+/g, ' '));
    for (const declaration of rule[2].matchAll(/(?:^|;)\s*([\w-]+)\s*:\s*([^;]+)/g)) {
      const property = declaration[1].toLowerCase();
      const cssValue = declaration[2].replace(/\s*!important\s*$/i, '').trim().toLowerCase();
      for (const selector of selectors) {
        const line = css.slice(0, rule.index + rule[1].length + 1 + declaration.index).split('\n').length;
        violations.push(...declarationViolations(selector, property, cssValue)
          .map((reason) => `${file}:${line}: ${selector}: ${reason} (${property}: ${cssValue})`));
      }
    }
  }
  return violations;
}

test('app surfaces avoid glass, overlays cap blur, accents avoid stripes and loader text is solid', () => {
  const violations = APP_CSS.flatMap((file) => glassEffectsViolations(readFileSync(new URL(file, root), 'utf8'), file));
  assert.deepEqual(violations, [], violations.join('\n'));
});

test('glass guard catches reintroduced effects, prefixes, nested rules and exact boundaries', () => {
  // Boundaries: blur 8 / just over 8; stripe just below 3 / 3; each prefix independently.
  const cases = [
    ['.modal { backdrop-filter: blur(8px) saturate(1.2) }', 0],
    ['.modal { backdrop-filter: blur(8.001px) }', 1],
    ['@media (min-width: 1px) { .modal { -webkit-backdrop-filter: BLUR(12px) !important; } }', 1],
    [':root { --blur: 20px } .modal { backdrop-filter: blur(var(--blur)) }', 1],
    ['.modal { backdrop-filter: blur(1rem) }', 1],
    ['.card { backdrop-filter: none !important }', 0],
    ['.sidebar-overlay { backdrop-filter: blur(4px) }', 0],
    ['.pop-panel, .assessment-pop-panel { backdrop-filter: blur(8px) }', 0],
    ['.pop-panel { backdrop-filter: blur(9px) }', 1],
    ['.pop-panel, .card { backdrop-filter: blur(4px) }', 1],
    ['.card /* no glass */ { -webkit-backdrop-filter: blur(0px) }', 1],
    ['.nc-wizard-quote { border-left: 2.999px solid var(--nc-teal) }', 0],
    ['.nc-app-note { border-right-width: 3px }', 1],
    ['.nc-loader-word-accent { background-clip: border-box; color: var(--nc-gold) }', 0],
    ['.nc-gold-text { background-clip: text }', 0],
    ['/* .card { backdrop-filter: blur(20px) } */', 0],
  ];
  for (const selector of ['.card', '.panel', '.stat', '.tile', '.topbar', '.sidebar', '.header']) {
    for (const prefix of ['', '-webkit-']) cases.push([`${selector} { ${prefix}backdrop-filter: blur(2px) }`, 1]);
  }
  for (const selector of STRIPE_SELECTORS) {
    for (const side of ['left', 'right']) cases.push([`${selector} { border-${side}: 3px solid var(--nc-teal) !important }`, 1]);
  }
  for (const prefix of ['', '-webkit-']) cases.push([`.nc-loader-word-accent { ${prefix}background-clip: text !important }`, 1]);
  for (const [source, expected] of cases) assert.equal(glassEffectsViolations(source, 'fixture.css').length, expected, source);
});
