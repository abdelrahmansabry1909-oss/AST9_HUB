import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// docs/CLIENT_LIGHT_THEME_PLAN.md. Dark is the default client view and must not change; Light is opt-in by class.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const PREMIUM = read('css/neucore-premium.css');
const SYSTEM = read('css/neucore-design-system.css');
const STYLES = read('css/styles.css');
const LIGHT_SEL = 'body.nc-bright:not(.nc-client),\nbody.nc-bright.nc-client.nc-client-light {';

test('step 1: the three Porcelain token blocks also apply to a client who chose Light', () => {
  assert.equal(PREMIUM.split(LIGHT_SEL).length - 1, 2, 'two token blocks in neucore-premium.css');
  assert.equal(SYSTEM.split(LIGHT_SEL).length - 1, 1, 'one token block in neucore-design-system.css');
});

test('step 1: Light is opt-in, so no token block turns on for a client without the class', () => {
  for (const css of [PREMIUM, SYSTEM]) {
    assert.ok(!/body\.nc-bright\.nc-client \{/.test(css), 'a bare nc-client selector would switch every client to Light');
  }
});

test('step 1: the accent tokens keep today\'s Dark values and Light gets readable ones', () => {
  assert.match(STYLES, /--nc-accent-fill:\s+var\(--nc-teal\);/);
  assert.match(STYLES, /--nc-on-accent:\s+#052e2b;/);
  assert.match(PREMIUM, /--nc-accent-fill:\s+var\(--emerald-700\);/);
  assert.match(PREMIUM, /--nc-on-accent:\s+#FFFFFF;/);
});

test('step 2: every coach rule also serves a Light client, with the same specificity', () => {
  const IS = ':is(:not(.nc-client), .nc-client-light)';
  assert.equal((PREMIUM.match(/:not\(\.nc-client\)/g) || []).length - (PREMIUM.match(/:is\(:not\(\.nc-client\), \.nc-client-light\)/g) || []).length,
    // the two token blocks and one explanatory comment keep the plain form
    PREMIUM.split(LIGHT_SEL).length - 1 + 1, 'every plain :not(.nc-client) is wrapped, except the token blocks and one comment');
  assert.ok(PREMIUM.includes(`body.nc-bright${IS} .sidebar`), 'the sidebar rules cover Light clients');
});

test('step 2: no selector both excludes and requires .nc-client any more', () => {
  for (const css of [PREMIUM, SYSTEM]) assert.ok(!css.includes('not(.nc-client).nc-client'));
});

test('step 2: the Light tab bar rule is phone-only and nothing forces it on for Dark clients', () => {
  const m = PREMIUM.match(/@media \(max-width: 768px\) \{\s*body\.nc-bright\.nc-client\.nc-client-light \.nc-tabbar \{[^}]*display: flex !important;/);
  assert.ok(m, 'the forced display sits inside a phone-width media query');
  const outside = PREMIUM.replace(/@media \(max-width: 768px\) \{\s*body\.nc-bright\.nc-client\.nc-client-light \.nc-tabbar \{[^}]*\}\s*\}/, '');
  assert.ok(!/nc-client-light \.nc-tabbar \{[^}]*display: flex/.test(outside), 'no other forced display on the tab bar');
  assert.ok(!/body\.nc-bright\.nc-client \.nc-tabbar/.test(PREMIUM), 'nothing targets all clients: Dark clients are untouched');
});

// ── step 3: the client files ────────────────────────────────────────────────
const CLIENT_FILES = ['clientCoach', 'clientDashboard', 'clientProgram', 'clientProgress', 'clientTrain', 'clientUtil'];
const clientSrc = (f) => read(`js/${f}.js`);

test('step 3: ink on an accent fill comes from the token, with today\'s literal as the Dark fallback', () => {
  for (const f of CLIENT_FILES) {
    const src = clientSrc(f);
    const bare = (src.match(/#052e2b/g) || []).length - (src.match(/var\(--nc-on-accent,#052e2b\)/g) || []).length;
    assert.equal(bare, 0, `${f}: every #052e2b must sit inside var(--nc-on-accent,...)`);
    assert.ok(!/color:#052e2b|'#052e2b'/.test(src), `${f} still paints accent ink with a bare literal`);
  }
});

test('step 3: accent fills and the monogram gradient use light-only tokens whose fallback is the shipped Dark colour', () => {
  assert.ok(!/background:var\(--nc-teal,#14B8A6\)/.test(clientSrc('clientProgram')));
  assert.match(clientSrc('clientProgram'), /background:var\(--nc-accent-fill,#14B8A6\)/);
  assert.match(clientSrc('clientCoach'), /var\(--nc-accent-gradient,linear-gradient\(135deg,var\(--nc-teal,#14B8A6\),var\(--nc-cyan,#67E8F9\)\)\)/);
  assert.match(clientSrc('clientProgram'), /bg: 'var\(--nc-today-fill,#14B8A6\)'/);
});

test('step 3: score and status hues are tokens with the old literal as fallback (Dark unchanged)', () => {
  const util = clientSrc('clientUtil');
  for (const [tok, lit] of [['teal', '#14B8A6'], ['lime', '#84CC16'], ['amber', '#F59E0B'], ['orange', '#F97316'], ['cyan', '#67E8F9'], ['blue', '#5A9BD4']]) {
    assert.ok(util.includes(`var(--nc-band-${tok},${lit})`), `--nc-band-${tok}`);
  }
  assert.ok(!/color: '#(14B8A6|84CC16|F59E0B|F97316|67E8F9|5A9BD4)'/.test(util));
});

test('step 3: the Light-only tokens are defined in Light and never in Dark', () => {
  for (const tok of ['nc-today-fill', 'nc-accent-gradient', 'nc-band-teal', 'nc-band-lime', 'nc-band-amber', 'nc-band-orange', 'nc-band-cyan', 'nc-band-blue']) {
    assert.ok(PREMIUM.includes(`--${tok}:`), `--${tok} defined for Light`);
    assert.ok(!STYLES.includes(`--${tok}:`), `--${tok} must not exist in the Dark defaults`);
  }
});

test('step 3: the dial glow no longer appends an alpha byte to a colour that may be a var()', () => {
  const dash = clientSrc('clientDashboard');
  assert.ok(!/\$\{color\}66/.test(dash));
  assert.match(dash, /drop-shadow\(0 0 10px color-mix\(in srgb,\$\{color\} 40%,transparent\)\)/);
});

test('step 3: every changed client script has a fresh version in app.html', () => {
  const app = read('app.html');
  for (const f of CLIENT_FILES) assert.ok(app.includes(`js/${f}.js?v=20270101a`) || app.includes(`js/${f}.js?v=20261219a`) || app.includes(`js/${f}.js?v=20261221a`) || app.includes(`js/${f}.js?v=20261221b`) || app.includes(`js/${f}.js?v=20261222a`) || app.includes(`js/${f}.js?v=20261229a`), `${f} not bumped`);
});

// ── step 4: charts and the tab bar / More sheet ─────────────────────────────
test('step 4: the Dark chart palette is exactly what shipped', () => {
  const charts = read('src/neucore/client/clientCharts.js');
  const dark = charts.slice(charts.indexOf('const DARK = {'), charts.indexOf('const LIGHT = {'));
  for (const literal of ["'#3DF5C1'", "'#67E8F9'", "'#FACC15'", "'#FF8800'", "'#FF2D78'", "'rgba(0,212,255,0.45)'", "'rgba(0,212,255,0.06)'",
    "'rgba(200,240,255,0.7)'", "'rgba(5,13,26,0.95)'", "'rgba(0,212,255,0.25)'", "'rgba(200,240,255,0.9)'", "'rgba(0,212,255,0.55)'",
    "'rgba(103,232,249,0.12)'", "'rgba(61,245,193,0.12)'", "'rgba(255,45,120,0.18)'"]) {
    assert.ok(dark.includes(literal), `Dark palette lost ${literal}`);
  }
});

test('step 4: charts pick the palette from the theme class when they are built, and nothing is hard-wired', () => {
  const charts = read('src/neucore/client/clientCharts.js');
  assert.match(charts, /const pal = \(\) => \(document\.body\.classList\.contains\('nc-client-light'\) \? LIGHT : DARK\);/);
  const afterPalette = charts.slice(charts.indexOf('const GAIT_LABELS'));
  assert.ok(!/\b(TEAL|CYAN|AMBER|ORANGE|MAGENTA|MUTED)\b(?!:)/.test(afterPalette.replace(/pal\(\)\.(TEAL|CYAN|AMBER|ORANGE|MAGENTA|MUTED|GRID)/g, '')), 'a chart still uses a module-level colour');
  assert.ok(!/rgba\(0,212,255/.test(afterPalette), 'no cyan literal outside the palette');
});

test('step 4: the Light palette is readable on white', () => {
  const charts = read('src/neucore/client/clientCharts.js');
  const light = charts.slice(charts.indexOf('const LIGHT = {'), charts.indexOf('const pal'));
  const lum = (hex) => { const c = hex.replace('#', '').match(/../g).map((h) => { const v = parseInt(h, 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  for (const key of ['TEAL', 'CYAN', 'AMBER', 'ORANGE', 'MAGENTA', 'legend', 'tipTitle', 'tipBody', 'tick']) {
    const hex = light.match(new RegExp(`${key}: '(#[0-9A-Fa-f]{6})'`))?.[1];
    assert.ok(hex, `${key} must be a solid colour`);
    const ratio = 1.05 / (lum(hex) + 0.05);
    assert.ok(ratio >= 4.5, `${key} ${hex} is ${ratio.toFixed(2)}:1 on white`);
  }
});

test('step 4: the Light More sheet has a visible pressed state, scoped to Light clients', () => {
  assert.match(PREMIUM, /body\.nc-bright\.nc-client\.nc-client-light \.nc-sheet-link:active \{ background: var\(--bg-hover\); \}/);
});

// ── step 5: the control ─────────────────────────────────────────────────────
test('step 5: the Appearance control is styled for touch and keyboard, with Dark pressed by default markup', () => {
  const shell = read('css/mobile-shell.css');
  assert.match(shell, /\.nc-theme-switch button \{[^}]*min-height: 44px;/);
  assert.match(shell, /\.nc-theme-switch button\[aria-pressed="true"\] \{ background: var\(--nc-accent-fill, #10B981\); color: var\(--nc-on-accent, #052e2b\); \}/);
  assert.match(shell, /\.nc-theme-switch button:focus-visible \{ outline: 2px solid/);
  const js = read('js/clientShell.js');
  assert.match(js, /<button type="button" data-theme="dark" aria-pressed="true">Dark<\/button>/);
  assert.match(js, /<button type="button" data-theme="light" aria-pressed="false">Light<\/button>/);
  assert.match(js, /role="group" aria-label="Appearance"/);
  assert.ok(read('app.html').includes('js/clientShell.js?v=20261219a'));
});

test('step 5: the control is injected for clients only, so coach and admin DOM is untouched', () => {
  const js = read('js/clientShell.js');
  const init = js.slice(js.indexOf('function init()'), js.indexOf('function _wireOnce'));
  assert.ok(init.indexOf("if (!isClient)") < init.indexOf('_mountThemeSwitch()'), 'the switch is mounted only after the client check');
  assert.ok(!read('app.html').includes('nc-theme-switch'), 'no static markup in app.html');
});

test('step 7: the docs say what ships (Dark default, Light opt-in) and point at the plan', () => {
  assert.match(read('DESIGN.md'), /Correction, 2026-12-19[\s\S]*Dark is the[\s>]+default; Light \(Porcelain\) is opt-in/);
  assert.match(read('docs/DECISIONS.md'), /Amendment, 2026-12-19 \(owner decision\)[\s\S]*Dark as the default client view/);
});
