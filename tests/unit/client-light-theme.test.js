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
