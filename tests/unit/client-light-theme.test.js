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
  for (const f of CLIENT_FILES) assert.ok(app.includes(`js/${f}.js?v=20261219a`), `${f} not bumped`);
});
