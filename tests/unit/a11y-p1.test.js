import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const html = read('app.html');
const premium = read('css/neucore-premium.css');
const brightTokens = 'body.nc-bright:not(.nc-client)';                       // the token blocks keep their own two-selector form
const bright = 'body.nc-bright:is(:not(.nc-client), .nc-client-light)';      // every component rule (same specificity, now also Light clients)

function rules(css) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((match) => ({ selector: match[1].trim(), declarations: match[2] }));
}

// Splits a selector list on top-level commas only, so :is(:not(.nc-client), .nc-client-light) stays in one piece.
const splitTop = (sel) => { const parts = []; let depth = 0, cur = ''; for (const ch of sel) { if (ch === '(') depth += 1; if (ch === ')') depth -= 1; if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch; } parts.push(cur); return parts; };
function luminance(hex) {
  const channels = hex.replace('#', '').match(/../g).map((channel) => {
    const srgb = parseInt(channel, 16) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

for (const [file, count] of [['neucore-premium.css', 2], ['neucore-design-system.css', 1]]) {
  test(`${file}: every light muted token meets AA on all three light surfaces`, () => {
    const muted = rules(read(`css/${file}`))
      // The token blocks now also serve a client who chose the Light view (docs/CLIENT_LIGHT_THEME_PLAN.md).
      .filter((rule) => rule.selector === brightTokens || rule.selector.replace(/\r\n/g, '\n') === `${brightTokens},\nbody.nc-bright.nc-client.nc-client-light`)
      .flatMap((rule) => [...rule.declarations.matchAll(/--(?:nc-text-muted|text-tertiary)\s*:\s*(#[\da-f]{6})\s*;/gi)]);
    assert.equal(muted.length, count * 2, 'must inspect every light token and legacy alias');
    for (const [, color] of muted) {
      for (const background of ['#f9f9fc', '#F2F4F7', '#FFFFFF']) {
        const contrast = (luminance(background) + 0.05) / (luminance(color) + 0.05);
        assert.ok(contrast >= 4.5, `${color} on ${background}: ${contrast.toFixed(2)}:1`);
      }
    }
  });
}

test('light text never uses the bright indigo fill token', () => {
  const unsafeColor = /(?:^|;)\s*color\s*:\s*var\(\s*--nc-indigo\s*[,)]/i;
  const inlineStyles = [...html.matchAll(/\bstyle\s*=\s*(["'])([\s\S]*?)\1/gi)];
  assert.ok(inlineStyles.length > 0);
  for (const [, , style] of inlineStyles) assert.doesNotMatch(style, unsafeColor);
  const cssFiles = readdirSync(new URL('../../css/', import.meta.url)).filter((file) => file.endsWith('.css'));
  for (const file of cssFiles) {
    for (const rule of rules(read(`css/${file}`)).filter((rule) => rule.selector.includes('body.nc-bright'))) {
      assert.doesNotMatch(rule.declarations, unsafeColor, `${file}: ${rule.selector}`);
      assert.doesNotMatch(rule.declarations, /(?:^|;)\s*color\s*:\s*#79747e\b/i, `${file}: ${rule.selector}`);
    }
  }
});

test('shared accent text has a bright-only ink override', () => {
  for (const selector of [
    '.nc-topbar-user .topbar-avatar', '.nc-quickstart-steps .step-item:hover',
    '.nc-quickstart-steps .step-badge', '.nc-schedule-item .time', '.badge-info',
    '.sidebar .user-card #notif-bell.logout-icon'
  ]) {
    const override = rules(premium).find((rule) => splitTop(rule.selector)
      .some((part) => part.trim() === `${bright} ${selector}`));
    assert.ok(override, selector);
    assert.match(override.declarations, /(?:^|;)\s*color:\s*var\(--nc-indigo-ink\)/);
  }
});

test('legacy clickables load the classic keyboard bridge immediately after dashboard', () => {
  const script = read('js/a11yClickables.js');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)];
  const dashboardIndex = scripts.findIndex((match) => /^js\/dashboard\.js\?v=/.test(match[1]));
  assert.ok(dashboardIndex >= 0);
  const bridge = scripts[dashboardIndex + 1];
  assert.match(bridge[1], /^js\/a11yClickables\.js\?v=20261214a$/);
  assert.doesNotMatch(bridge[0], /\btype=["']module["']/);
  assert.ok(script.trim().split('\n').length < 70);
  for (const selector of ['div[onclick]', 'span[onclick]', 'li[onclick]']) assert.ok(script.includes(selector));
  for (const [attribute, value] of [['role', 'button'], ['tabindex', '0']]) {
    assert.match(script, new RegExp(`hasAttribute\\(['"]${attribute}['"]\\)`));
    assert.match(script, new RegExp(`setAttribute\\(['"]${attribute}['"],\\s*['"]${value}['"]\\)`));
  }
  assert.match(script, /document\.addEventListener\(['"]keydown['"]/);
  assert.match(script, /event\.target/);
  assert.match(script, /event\.key\s*!==\s*'Enter'/);
  assert.match(script, /event\.key\s*===\s*' '\)\s*event\.preventDefault\(\)/);
  assert.match(script, /target\.click\(\)/);
  assert.match(script, /DOMContentLoaded/);
  assert.match(script, /new MutationObserver/);
  assert.match(script, /childList:\s*true/);
  assert.match(script, /subtree:\s*true/);
  assert.match(script, /attributeFilter:\s*\['onclick'\]/);
});

test('the first body element is a skip link to the existing main landmark', () => {
  assert.match(html, /<body\b[^>]*>\s*<a class="skip-link" href="#main-content">Skip to main content<\/a>/);
  assert.match(html, /<main\b[^>]*\bid="main-content"/);
  assert.equal([...html.matchAll(/\bid="main-content"/g)].length, 1);
});

test('every important bright outline reset has a later equally specific keyboard ring', () => {
  const parsed = rules(premium);
  const resets = parsed.filter((rule) => /outline:\s*(?:none|0)\s*!important/.test(rule.declarations));
  assert.ok(resets.length > 0);
  for (const reset of resets) {
    for (const selector of splitTop(reset.selector).map((part) => part.trim())) {
      const focused = selector.replace(/:focus(?:-visible)?/g, '') + ':focus-visible';
      const ring = parsed.findLast((rule) => splitTop(rule.selector).some((part) => part.trim() === focused));
      assert.ok(ring, focused);
      assert.ok(parsed.indexOf(ring) > parsed.indexOf(reset), focused);
      assert.match(ring.declarations, /outline:\s*2px solid var\(--nc-indigo-ink\)\s*!important/);
      assert.match(ring.declarations, /outline-offset:\s*2px/);
    }
  }
});
