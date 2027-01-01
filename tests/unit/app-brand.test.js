import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

// Step 5 of the NeuCore brand rollout: the signed-in app and its sign-in / gate screens use the new logo.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const HTML = read('app.html');
const STYLES = read('css/styles.css');
const PREMIUM = read('css/neucore-premium.css');
const exists = (p) => existsSync(new URL(`../../public/${p}`, import.meta.url));

test('the retired marks are gone from the app markup', () => {
  assert.ok(!/ncRoyal/.test(HTML), 'the royal navy/gold inline SVG tiles must be gone');
  assert.ok(!/linear-gradient\(135deg, #F6E27A, #D4AF37\)/.test(HTML), 'the gold gradient mark must be gone');
  assert.ok(!/NEU<span|>NEUCORE<\/div>|<span>NEUCORE<\/span>/.test(HTML), 'tracked-capital wordmarks must be gone');
  assert.ok(!/class="nc-loader-mark"[^>]*>N<\/span>/.test(HTML), 'the loader N tile must be gone');
});

test('the favicon links point at real brand files', () => {
  assert.ok(!/<link rel="icon" href="data:/.test(HTML));
  const hrefs = [...HTML.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="(brand\/[^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(hrefs, ['brand/apple-touch-icon.png', 'brand/favicon-16.png', 'brand/favicon-32.png', 'brand/favicon.svg']);
  for (const h of hrefs) assert.ok(exists(h), h);
});

test('every logo image in the app points at an existing brand file', () => {
  const srcs = [...HTML.matchAll(/<img[^>]+src="(brand\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(srcs.length >= 11, `expected the loader, login, 3 gates, sidebar x2, top bar x2 and phone header x2 (got ${srcs.length})`);
  for (const s of new Set(srcs)) assert.ok(exists(s), `${s} is missing from public/`);
});

test('dark screens use the full-colour mark; the light sign-in card uses the on-light mark', () => {
  assert.match(HTML, /<img class="nc-loader-mark" src="brand\/neucore-mark-full\.svg"/);
  assert.match(HTML, /<span class="nc-login-mark" aria-hidden="true"><img src="brand\/neucore-mark-on-light\.svg"/);
  assert.equal((HTML.match(/<span class="nc-login-mark" aria-hidden="true"><img src="brand\/neucore-mark-full\.svg"/g) || []).length, 3, 'inactive, legal and verify screens');
});

test('the sidebar and client top bar carry both marks, and the theme picks one', () => {
  assert.equal((HTML.match(/<img class="nc-mark-on-dark" src="brand\/neucore-mark-flat\.svg"/g) || []).length, 3, 'sidebar, client top bar, phone header');
  assert.equal((HTML.match(/<img class="nc-mark-on-light" src="brand\/neucore-mark-flat-light\.svg"/g) || []).length, 3);
  assert.match(PREMIUM, /\.nc-mark-on-light \{ display: none; \}/);
  assert.match(PREMIUM, /body\.nc-bright:is\(:not\(\.nc-client\), \.nc-client-light\) \.nc-mark-on-dark \{ display: none; \}/);
  assert.match(PREMIUM, /body\.nc-bright:is\(:not\(\.nc-client\), \.nc-client-light\) \.nc-mark-on-light \{ display: block; \}/);
});

test('every wordmark is live text: Neu plus a teal Core, in Sora', () => {
  assert.equal((HTML.match(/Neu<span class="nc-wordmark-core">Core<\/span>/g) || []).length, 7, 'login, 3 gates, sidebar, top bar, phone header');
  assert.match(HTML, /<div class="nc-loader-word">Neu<span class="nc-loader-word-accent">Core<\/span><\/div>/);
  assert.match(HTML, /family=Sora:wght@700/);
  assert.match(STYLES, /--brand-core:\s+#14B8A6;/);
  assert.match(STYLES, /--brand-core-on-light:\s+#0F9488;/);
  assert.match(STYLES, /\.nc-wordmark-core \{ color: var\(--brand-core\); \}/);
  assert.match(STYLES, /\.nc-loader-word \{\s*font-family: 'Sora'/);
  assert.match(PREMIUM, /#screen-login \.nc-wordmark-core,\s*body\.nc-bright:is\(:not\(\.nc-client\), \.nc-client-light\) \.nc-wordmark-core \{ color: var\(--brand-core-on-light\); \}/);
});

test('the glow is the logo green, never the old gold, and the light sign-in card has none', () => {
  assert.match(PREMIUM, /\.nc-brandmark-glow \{ filter: drop-shadow\(0 4px 14px rgba\(67, 211, 155, 0\.30\)\); \}/);
  assert.ok(!/rgba\(212,175,55,0\.30\)\); \}\n#screen-login/.test(PREMIUM));
  assert.match(PREMIUM, /#screen-login \.nc-brandmark-glow \{ filter: none; \}/);
});

test('sign-in safety: only brand markup changed, not a form, field or handler (pinned counts for app.html)', () => {
  assert.equal((HTML.match(/<form/g) || []).length, 2);
  assert.equal((HTML.match(/<input/g) || []).length, 148);
  assert.equal((HTML.match(/<button/g) || []).length, 164);   // +1 the labelled Sign out row in the phone drawer; +2 client Daily Routine (More sheet, desktop top nav)
  assert.equal((HTML.match(/<script/g) || []).length, 69);   // +1: js/transfers.js; before: js/movementLimits.js (coach Form Check limits); before: js/trainingProgress.js (the Your training card)
  assert.equal((HTML.match(/onclick=/g) || []).length, 168);   // +2 client Daily Routine (sidebar item, desktop top nav)
});

test('the mark switch cannot be defeated by an image display rule, and the light sidebar wordmark uses Sora', () => {
  assert.ok(!/\.nc-sidebar-mark img[^{]*\{[^}]*display:/.test(PREMIUM), 'a display on the sidebar img would outrank .nc-mark-on-light { display: none }');
  assert.ok(!/\.mobile-logo img \{[^}]*display:/.test(STYLES), 'same for the phone header');
  assert.match(PREMIUM, /\.nc-mark-on-dark \{ display: block; \}/);
  assert.match(PREMIUM, /\.sidebar \.nc-sidebar-wordmark \{[^}]*font-family: 'Sora', 'Hanken Grotesk', sans-serif !important;/);
});

// ── the coach sidebar rail ──────────────────────────────────────────────────
const DASH = read('js/dashboard.js');
test('rail: no unconditional expanded padding on nav items, so the rail keeps its centred icons', () => {
  assert.ok(!/\.sidebar \.nav-item \{\s*padding: 10px 16px !important;/.test(PREMIUM), 'an unconditional 10px 16px defeats the rail padding: 0');
  assert.match(PREMIUM, /\.sidebar:hover \.nav-item,\s*body\.nc-bright:is\(:not\(\.nc-client\), \.nc-client-light\) \.sidebar:focus-within \.nav-item \{[^}]*padding: 10px 16px !important;/);
});
test('rail: the logo mark fits the 56px rail (34px mark, 10px header padding)', () => {
  assert.match(PREMIUM, /\.sidebar \.sidebar-header \{\s*padding: 0 10px !important;/);
  assert.match(PREMIUM, /\.nc-sidebar-mark \{ width: 34px; height: auto; \}/);
  assert.match(STYLES, /\.sidebar-wordmark\.nc-sidebar-wordmark \.nc-sidebar-mark \{\s*width: 34px;/);
});
test('rail: a pointer click releases focus so the rail collapses, and keyboard activation is exempt', () => {
  assert.match(DASH, /railEl\.dataset\.railBlur = '1';/);
  assert.match(DASH, /if \(e\.detail === 0\) return;\s*const item = e\.target\.closest\('\.nav-item, \.nc-service-btn'\);\s*if \(item\) item\.blur\(\);/);
  assert.ok(read('app.html').includes('js/dashboard.js?v=20261229a'));
});

// ── the Dashboard's private colour set now follows the Porcelain tokens ──────
test('dashboard: no own panel colour, and its border and shadow are the theme tokens', () => {
  const block = PREMIUM.slice(PREMIUM.indexOf('#section-dashboard {\n  --dash-bg'), PREMIUM.indexOf('#section-dashboard {\n  --dash-bg') + 1400);
  assert.match(block, /--dash-bg: transparent;/, 'the Dashboard must not paint a lavender panel over the page ground');
  assert.match(block, /--dash-border: var\(--nc-border\);/);
  assert.match(block, /--dash-shadow: var\(--nc-shadow-card\);/);
  assert.ok(!/--dash-(bg|border|shadow):\s*(#|rgba\()/.test(block), 'no literal colour for these three');
});
