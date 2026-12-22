import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// docs: phone and client audit, 2026-12-20. One section per fix.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const DASH = read('js/dashboard.js');
const HTML = read('app.html');
const STYLES = read('css/styles.css');
const PREMIUM = read('css/neucore-premium.css');

// ── 1. phone menu and sign-out ──────────────────────────────────────────────
test('menu: the drawer functions the button and overlay call exist and are exported', () => {
  assert.match(DASH, /function toggleSidebar\(\)/);
  assert.match(DASH, /function closeSidebar\(\)/);
  assert.match(DASH, /fillClientFromSelect, startSessionFor, toggleSidebar, closeSidebar,/);
  for (const name of [...HTML.matchAll(/Dashboard\.(toggleSidebar|closeSidebar)\(\)/g)].map((m) => m[1])) {
    assert.ok(DASH.includes(`function ${name}(`), `${name} is called from app.html but not defined`);
  }
});
test('menu: choosing a destination or pressing Escape closes the drawer, and aria-expanded tracks it', () => {
  assert.match(DASH, /closest\('#sidebar \.nav-item, #sidebar \.nc-service-btn, #sidebar-signout'\)\) closeSidebar\(\)/);
  assert.match(DASH, /e\.key === 'Escape'\) closeSidebar\(\)/);
  assert.match(DASH, /btn\?\.setAttribute\('aria-expanded', String\(open\)\)/);
  assert.match(HTML, /id="hamburger-btn"[^>]*aria-expanded="false" aria-controls="sidebar"/);
});
test('menu: three bars are stacked with a 44px target, and the drawer has a labelled Sign out', () => {
  assert.match(STYLES, /\.mobile-topbar \.hamburger \{[^}]*flex-direction: column; gap: 4px;[^}]*width: 44px; height: 44px;/);
  assert.match(HTML, /<button type="button" class="nc-drawer-signout" id="sidebar-signout" onclick="UI\.handleLogout\(\)">[\s\S]*?<span>Sign out<\/span>/);
  assert.match(STYLES, /\.nc-drawer-signout \{ display: none; \}\s*@media \(max-width: 768px\) \{\s*\.nc-drawer-signout \{\s*display: flex;/);
});

// ── 2. toasts ───────────────────────────────────────────────────────────────
test('toasts: every type has an opaque background (a tint over the card colour), not a 4% see-through one', () => {
  for (const type of ['success', 'error', 'info', 'warning']) {
    const i = PREMIUM.indexOf(`.toast.${type} {`);
    const block = PREMIUM.slice(i, PREMIUM.indexOf('}', i));
    assert.match(block, /background: color-mix\(in srgb, var\(--nc-[a-z-]+\) 8%, var\(--nc-bg-elevated\)\) !important;/, type);
    assert.ok(!/0\.04\) !important/.test(block.split('background:')[1] || ''), `${type} must not keep the 4% tint`);
  }
});
test('toasts: full-width above the bottom bar on a phone, and at most two at a time', () => {
  assert.match(STYLES, /#toast-container \{ left: 12px; right: 12px; bottom: calc\(80px \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
  assert.match(STYLES, /#toast-container \.toast \{ max-width: none; width: 100%; \}/);
  assert.match(DASH, /while \(container\.children\.length >= 2\) container\.firstElementChild\.remove\(\);/);
});
test('generate: one message, and no internal secret name shown to a coach', () => {
  assert.ok(!/toast\([^)]*GEMINI_API_KEY/.test(DASH), 'the secret name must not appear in a toast');
  assert.ok(!/toast\('Program generated!', 'success'\);\s*if \(aiUnavailable\)/.test(DASH), 'success and warning must not both fire');
  assert.match(DASH, /toast\('Program generated\. The written analysis could not be produced just now, so a score summary is shown instead\.', 'warning', 6000\);/);
});

// ── 3. charts ───────────────────────────────────────────────────────────────
const CHARTS = read('js/charts.js');
const lum = (hex) => { const c = hex.replace('#', '').match(/../g).map((h) => { const v = parseInt(h, 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const onWhite = (hex) => 1.05 / (lum(hex) + 0.05);

test('charts: the dark palette is exactly what shipped (clients on Dark see no change)', () => {
  const dark = CHARTS.slice(CHARTS.indexOf('const DARK = {'), CHARTS.indexOf('const LIGHT = {'));
  for (const lit of ["'#c8f04a'", "'#3df5c1'", "'#f5c842'", "'#f5426c'", "'#4290f5'", "'rgba(255,255,255,0.04)'", "'rgba(255,255,255,0.3)'", "'#161b24'"]) assert.ok(dark.includes(lit), lit);
});
test('charts: every line colour in the light palette reads on white (3:1 for marks), and the tooltip is dark with white text', () => {
  const light = CHARTS.slice(CHARTS.indexOf('const LIGHT = {'), CHARTS.indexOf('const C = { ...DARK }'));
  for (const key of ['lime', 'teal', 'amber', 'rose', 'blue']) {
    const hex = light.match(new RegExp(`${key}: '(#[0-9A-Fa-f]{6})'`))?.[1];
    assert.ok(hex && onWhite(hex) >= 3, `${key} ${hex}`);
  }
  assert.ok(onWhite(light.match(/tick: '(#[0-9A-Fa-f]{6})'/)[1]) >= 4.5, 'axis labels');
});
test('charts: the palette is refreshed before every render, from the theme class', () => {
  assert.match(CHARTS, /function _baseDefaults\(\) \{\s*if \(typeof Chart === 'undefined'\) return;\s*_applyTheme\(\);/);
  assert.match(CHARTS, /cl\.contains\('nc-bright'\) && \(!cl\.contains\('nc-client'\) \|\| cl\.contains\('nc-client-light'\)\)/);
});
test('charts: every chart says why it is empty, the all-zero gait case is explained, and touch tooltips release', () => {
  assert.equal((CHARTS.match(/_markEmpty\(canvas,/g) || []).length, 5, 'the definition plus four uses: score, radar, gait none, gait all-zero');
  assert.match(CHARTS, /No gait deficits recorded in the last \$\{sessions\.length\} session/);
  assert.match(CHARTS, /Nothing to compare yet/);
  assert.equal((CHARTS.match(/_releaseTouchTooltip\(_instances\[canvasId\], canvas\);/g) || []).length, 2);
  assert.match(STYLES, /\.chart-container\.chart-empty \{ height: 120px !important; \}/);
  assert.match(STYLES, /content: var\(--empty-msg, 'No data yet/);
  assert.match(STYLES, /#section-progress \.page-actions select \{ flex: 1 1 200px; min-width: 0; max-width: 100%; \}/);
  assert.ok(HTML.includes('js/charts.js?v=20261220a'));
});

// ── 4. Reactive Graph ───────────────────────────────────────────────────────
test('graph: below 900px the timeline stacks (A, one row per phase, B) so the phase track can never get 0px', () => {
  const i = STYLES.indexOf('@media (max-width: 900px) {\n  /* The timeline is one row');
  assert.ok(i > 0, 'the stacking media query exists');
  const block = STYLES.slice(i, STYLES.indexOf('\n}\n', i + 1000) + 3);
  assert.match(block, /\.nc-dgraph-timeline-wrap \{ flex-direction: column;/);
  assert.match(block, /\.nc-dgraph-track \{ flex-direction: column;/);
  assert.match(block, /width: auto !important; min-width: 0 !important;/, 'overrides the desktop inline percentage width');
  assert.match(block, /\.nc-dgraph-rail-ticks \{ display: none; \}/);
  assert.match(block, /\.nc-dgraph-addphase \{ flex: 1 1 100%;/);
});
test('graph: no fixed card height, the Add phase button is in the flow, and text wraps instead of being cut', () => {
  assert.ok(!/height: clamp\(480px, 62vh, 760px\)/.test(STYLES));
  assert.match(STYLES, /\.nc-dgraph-addphase \{\s*position: static;/);
  assert.match(STYLES, /\.nc-dgraph-block-title \{[^}]*-webkit-line-clamp: 2;/);
  assert.ok(!/\.nc-dgraph-block-title \{[^}]*white-space: nowrap/.test(STYLES));
  assert.match(STYLES, /\.nc-dgraph-block-header \{[^}]*flex-wrap: wrap;/);
  const gb = read('js/rpm/graph-builder.js');
  assert.match(gb, /<span title="\$\{escHtml\(pa \|\| ''\)\}">/);
  assert.match(gb, /<span title="\$\{escHtml\(pb \|\| ''\)\}">/);
  assert.ok(HTML.includes('js/rpm/graph-builder.js?v=20261220a'));
});

// ── 5. Workout builder row ──────────────────────────────────────────────────
test('builder: each exercise row has four labelled number fields, one Notes & demo fold, and a second Add exercise at the bottom', () => {
  const pp = read('js/programPublish.js');
  for (const f of ['Sets', 'Reps', 'Tempo', 'Rest']) assert.ok(pp.includes(`field('${f.toLowerCase()}', '${f}'`), `${f} field is labelled`);
  assert.match(pp, /<details class="pp-ex-more" data-more="\$\{rk\}"/);
  assert.match(pp, /Notes &amp; demo/);
  assert.match(pp, /const _moreOpen = new Set\(\)/, 'open folds survive a redraw');
  assert.match(pp, /pp-add-bottom/);
  assert.match(pp, /querySelectorAll\(`\[data-add="\$\{wi\}:\$\{key\}"\]`\)/, 'both Add buttons are wired');
  // every data hook the wiring code reads is still emitted
  for (const hook of ['data-up', 'data-down', 'data-rm', 'data-pick', 'data-linkdemo', 'data-unlinkdemo', 'data-suggest', 'data-row']) {
    assert.ok(pp.includes(`${hook}="`), `${hook} still rendered`);
  }
  assert.ok(HTML.includes('js/programPublish.js?v=20261222a'));
});
test('builder: row CSS keeps the ▲▼✕ buttons small and beats the light-theme button padding', () => {
  assert.match(STYLES, /\.pp-ex \.pp-ex-actions \.btn \{[^}]*width: 36px/);
  const prem = read('css/neucore-premium.css');
  assert.match(prem, /\.pp-ex \.pp-ex-actions \.btn \{ padding: 0 !important; min-width: 0 !important; \}/);
});

// ── 4b. Reactive Graph is an ascending line ─────────────────────────────────
test('graph: desktop phases rise step by step with a line through them; phones get an indented staircase', () => {
  const gb = read('js/rpm/graph-builder.js');
  assert.match(gb, /n\.rise = N > 1 \? i \/ \(N - 1\) : 1/);
  assert.match(gb, /--rise:\$\{n\.rise\.toFixed\(3\)\}/);
  assert.match(gb, /<polyline points="\$\{linePts\}"/);
  assert.match(gb, /RISE_BASE = 150, RISE_STEP = 70, TRACK_H = 240/);
  assert.match(STYLES, /\.nc-dgraph-block \{[^}]*height: calc\(150px \+ var\(--rise, 1\) \* 70px\)/);
  assert.match(STYLES, /\.nc-dgraph-track \{[^}]*align-items: flex-end/);
  assert.match(STYLES, /margin-left: calc\(var\(--rise, 1\) \* 28px\)/);
  assert.match(STYLES, /\.nc-dgraph-line, \.nc-dgraph-block::after \{ display: none; \}/);
});

// ── 7-10. Client lane ───────────────────────────────────────────────────────
test('client: Advanced insights gauges are 2x2 on phones (not four across), via a class not an inline style', () => {
  const pe = read('js/progressionEngine.js');
  assert.match(pe, /<div class="nc-gauges-grid">/);
  assert.ok(!/grid-template-columns:repeat\(4,1fr\)/.test(pe));
  assert.match(STYLES, /@media \(max-width: 768px\) \{ \.nc-gauges-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \} \}/);
});
test('client: More-sheet icons are the outline family (no dollar sign for Nutrition, no play triangle for Services)', () => {
  assert.ok(!HTML.includes('M12 2v20M17 5H9.5'), 'dollar-sign path gone');
  assert.ok(!HTML.includes('points="5 3 19 12 5 21 5 3"'), 'play-triangle gone');
  const sheet = HTML.slice(HTML.indexOf('id="nc-more-sheet"'), HTML.indexOf('id="nc-more-sheet"') + 6000);
  for (const sec of ['nutrition-plan', 'services', 'my-graph', 'daily-routine']) assert.ok(sheet.includes(`data-section="${sec}"`), sec);
  assert.ok(sheet.includes('M11 20A7 7 0 0 1 9.8 6.1'), 'Nutrition is a leaf');
  assert.ok(sheet.includes('points="12 2 2 7 12 12 22 7 12 2"'), 'Services is layers');
});
test('client: "Train" is "Workout" in the tab bar, sidebar and top nav; Today CTAs say workout', () => {
  assert.match(HTML, /data-tab="train"[^>]*><svg[^>]*>[^]*?<\/svg>Workout<\/button>/);
  assert.match(HTML, /id="nav-client-train"[^>]*title="Workout"/);
  assert.match(HTML, /data-tab="client-train">Workout<\/button>/);
  const cd = read('js/clientDashboard.js');
  assert.ok(cd.includes('Start today’s workout') && cd.includes('Begin your workout'));
  assert.ok(!cd.includes('Start today’s session'));
});
test('client: Daily Routine is its own page; the Workout page starts the program, not the routine', () => {
  assert.match(HTML, /id="nav-client-routine"[^>]*showSection\('daily-routine'\)/);
  assert.match(HTML, /data-section="daily-routine"/);
  const dash = read('js/dashboard.js');
  assert.match(dash, /'daily-routine',\s+\/\/ clients keep their own check-in page/);   // in CLIENT_SAFE_SECTIONS, or clients are bounced to Today
  assert.match(dash, /isClient && id === 'daily-routine' \? 'nav-client-routine'/);
  assert.match(dash, /DailyRoutine\.mountTracker\(host, \{ clientId: Auth\.getUser\?\.\(\)\?\.id, readOnly: !canWrite \}\)/, 'lapsed subscription stays read-only');
  const ct = read('js/clientTrain.js');
  assert.ok(!ct.includes('mountTracker') && !ct.includes('ct-session'), 'routine no longer mounted on the Workout page');
  assert.match(ct, /Start workout/);
  assert.match(ct, /openPlan\(true\)/);
});

// ── 6. Movement Simulation on phones ────────────────────────────────────────
test('gait: on phones the worst-phase banner and the muscle cards go into the page flow, and are removed again on hide()', () => {
  const ov = read('src/neucore/gait/PhaseAnalysisOverlay.js');
  assert.match(ov, /matchMedia\?\.\('\(max-width: 640px\)'\)/);
  assert.match(ov, /insertAdjacentElement\('beforebegin', this\._flowTopEl\)/);
  assert.match(ov, /insertAdjacentElement\('afterend', this\._flowEl\)/);
  assert.match(ov, /\(this\._flowTopEl \|\| this\._overlayEl\)\.appendChild\(banner\)/);
  assert.match(ov, /this\._flowTopEl\?\.remove\(\)/);
  assert.match(ov, /this\._flowEl\?\.remove\(\)/);
  assert.match(ov, /banner\.className = 'gait-phase-banner'/);
});
test('gait: phone CSS - 2x2 toolbar of 44px buttons, 4-column gait cycle with whole labels, stacked full-width cards', () => {
  const prem = read('css/neucore-premium.css');
  const i = prem.indexOf('Movement Simulation on phones');
  assert.ok(i > 0);
  const b = prem.slice(i);
  assert.match(b, /\.gait-toolbar \{ display: grid !important; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(b, /\.gait-toolbar \.nc-toolbar-btn \{[^}]*height: 44px/);
  assert.match(b, /\.gait-phase-row \{ display: grid !important; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(b, /\.gait-phase-label \{ white-space: normal !important; overflow: visible !important/);
  assert.match(b, /\.gait-phase-flow \.nc-phase-card \{[^}]*position: static !important; width: 100% !important/);
  assert.match(b, /\.gait-phase-banner \{[^}]*position: static !important; transform: none !important/);
});

test('gait phone colours: the phone block uses theme tokens only (no hex, rgb or named colour) and every hook exists in the card markup', () => {
  const prem = read('css/neucore-premium.css');
  const i = prem.indexOf('Movement Simulation on phones: colours');
  assert.ok(i > 0);
  const block = prem.slice(i);
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(block), 'no hex colour');
  assert.ok(!/\brgba?\(/.test(block), 'no rgb()/rgba()');
  const used = new Set([...block.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), ['--amber-700', '--bg-surface', '--border-strong', '--nc-shadow-card', '--nc-teal', '--nc-track', '--rose', '--text-primary', '--text-secondary', '--text-tertiary']);
  const ov = read('src/neucore/gait/PhaseAnalysisOverlay.js');
  for (const c of ['gpb-label', 'gpb-title', 'gpb-focus', 'cc-title', 'cc-sub', 'cc-label', 'cc-muscle', 'cc-val', 'cc-track', 'cc-norm-fill', 'cc-fill', 'cc-norm', 'cc-tag', 'cc-head', 'cc-item', 'cc-section']) {
    assert.ok(ov.includes(`class="${c}"`), `${c} is in the markup`);
  }
  assert.match(ov, /data-tone="\$\{tone\}"/);
});

test('builder on a phone: full-screen modal, 2x2 fields, stacked buttons, no raw library ID', () => {
  const pp = read('js/programPublish.js'), prem = read('css/neucore-premium.css');
  assert.ok(!pp.includes('linked · $') && pp.includes('◈ From library'));
  assert.match(pp, /daysTxt !== String\(wk\.label \|\| ''\)\.trim\(\)/);
  for (const c of ['pp-day', 'pp-day-head', 'pp-actions']) assert.ok(pp.includes(`class="${c}"`), c);
  assert.match(prem, /#modal-program-edit > \.modal \{[^}]*height: 100% !important/);
  assert.match(prem, /\.pp-ex-fields \{ grid-column: 1 \/ -1; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(prem, /\.pp-ex \.form-input \{ padding: 0 10px !important; \}/);
  assert.ok(!/#modal-program-edit \{[^}]*display/.test(prem), 'an ID display rule could defeat .hidden');
});
