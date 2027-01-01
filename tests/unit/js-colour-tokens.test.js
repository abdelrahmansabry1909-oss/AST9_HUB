import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// The coach-lane pills and error text used literal pale colours (1.6-2.5:1 on the light theme). They now use shared
// tone classes and theme tokens. These tests keep the literals from coming back in the places that were cleaned.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const CSS = read('css/styles.css');

test('shared tone classes exist and use theme tokens only', () => {
  const block = CSS.slice(CSS.indexOf('STATUS TONES'));
  for (const t of ['teal', 'amber', 'rose', 'gray']) assert.ok(block.includes(`.nc-tone--${t}`), `.nc-tone--${t} missing`);
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(block), 'the tone block must not contain literal hex colours');
});

test('the status pills use the shared classes instead of their own colour strings', () => {
  assert.match(read('js/dashboard.js'), /toneClass = \{ teal: 'nc-tone--teal'/);
  assert.match(read('js/appointments.js'), /scheduled: 'nc-tone--teal', completed: 'nc-tone--gray', cancelled: 'nc-tone--rose'/);
  assert.match(read('js/exerciseInstructions.js'), /tones = \{ teal: 'nc-tone--teal', gray: 'nc-tone--gray' \}/);
});

test('cleaned files no longer contain the pale literals', () => {
  const pale = /#(f59e0b|94a3b8|f43f5e|f87171|FCA5A5|FB7185|FBBF24)\b/i;
  for (const f of ['js/dashboard.js', 'js/appointments.js', 'js/exerciseInstructions.js', 'js/communityUI.js',
    'js/rpm/approval.js', 'js/rpm/graph-viewer.js', 'js/rpm/graph-builder.js', 'js/workoutSession.js']) {
    const lines = read(f).split('\n').filter((l) => pale.test(l) && !/var\(--[a-z-]+,\s*#/.test(l));
    assert.deepEqual(lines.map((l) => l.trim().slice(0, 80)), [], `${f} still has a pale literal`);
  }
});

test('every changed script has a fresh cache-busting version in app.html', () => {
  const app = read('app.html');
  for (const [f, v] of [['js/dashboard.js', '20261229a'], ['js/clients.js', '20270101a'], ['js/exerciseUI.js', '20261224g'], ['js/appointments.js', '20261218a'],
    ['js/exerciseInstructions.js', '20261218a'], ['js/workoutSession.js', '20270101a'], ['js/communityUI.js', '20261229a'],
    ['js/rpm/graph-builder.js', '20261229a'], ['js/rpm/graph-viewer.js', '20261224c'], ['js/formCheckEngine.js', '20261228a'], ['js/movementLimits.js', '20261226e'], ['js/formCheck.js', '20270101a'], ['js/rpm/approval.js', '20261222a'], ['js/subscriptions.js', '20261222a']]) {
    assert.ok(app.includes(`${f}?v=${v}`), `${f}?v=${v} missing`);
  }
});

test('athletic lane: pale rose/teal text and white-alpha surfaces now use theme tokens', () => {
  const js = read('js/athleticService.js');
  assert.ok(!/#(F5426C|FB7185|2DD4BF|210D11)\b/i.test(js.replace(/linear-gradient\([^)]*\)/g, '')), 'no pale literals outside the data-bar gradients');
  assert.ok(!/rgba\(255,\s?255,\s?255,\s?0\.0[1235]\)/.test(js), 'no white-alpha surfaces (invisible on the light theme)');
  assert.ok(read('app.html').includes('js/athleticService.js?v=20261218a'));
});

test('gait cards: no emoji headings, and no label smaller than 11px or fainter than 0.8 alpha', () => {
  const g = read('src/neucore/gait/PhaseAnalysisOverlay.js');
  const body = g.slice(g.indexOf('export function findWorstPhase'));
  for (const e of ['⚠', '⚡', '💥']) assert.ok(!body.includes(e), `${e} must be an SVG icon`);
  assert.match(g, /const _ico = \(body\) =>/);
  assert.ok(!/font-size:(9|10)px/.test(g), 'labels must be at least 11px');
  assert.ok(!/color:rgba\([0-9, ]+,0\.[0-7]\d?\)/.test(body.replace(/\$\{barColor\}/g, '')), 'label text must be at least 0.8 alpha');
});

test('client lane: status pills, momentum chip and the exclusions note use the shared tone classes and tokens', () => {
  const dash = read('js/clientDashboard.js'), prog = read('js/clientProgram.js'), progress = read('js/clientProgress.js');
  assert.match(dash, /PILL_TONE = \{ teal: 'nc-tone--teal'/);
  assert.match(dash, /up:\s+\{ t: '↑ trending up', cls: 'nc-tone--teal' \}/);
  assert.match(prog, /completed:\s+\{ label: 'Completed',\s+cls: 'nc-tone--teal'/);
  assert.match(prog, /today:\s+\{ label: 'Today', fg: 'var\(--nc-on-accent,#052e2b\)'/, 'the solid "today" brand chip keeps its Dark ink as the fallback');
  for (const [name, src] of [['clientDashboard', dash], ['clientProgram', prog], ['clientProgress', progress]]) {
    assert.ok(!/color:#(F5426C|2DD4BF)\b/i.test(src), `${name} still has a pale text literal`);
  }
  const app = read('app.html');
  assert.ok(app.includes('js/clientProgram.js?v=20261229a'), 'clientProgram not bumped');
  assert.ok(app.includes('js/clientDashboard.js?v=20270101a'), 'clientDashboard not bumped');
  assert.ok(app.includes('js/clientProgress.js?v=20261221b'), 'clientProgress not bumped');
});

// Ratchet: a feature must look like the rest of the app (cards, .btn-* buttons, .badge pills), not paint its own.
// Existing offenders are listed with their current counts and may only go down; new files start at zero.
//  ink as a background: panels that flip the theme (the Form Check dialog did this).  inline colour/radius on a .btn.
const INK_BG = /background:\s*(var\(--text-primary\)|color-mix\(in srgb,\s*var\(--text-primary\)\s*(?:[4-9]\d|100)%)/g;
const BTN_INLINE = /class="btn[^"]*"[^>]*style="[^"]*(?:background|color|border-radius)\s*:/g;
const ALLOWED = {
  'altExerciseRequest.js': [0, 1], 'appointments.js': [0, 1], 'clientProgram.js': [0, 4], 'dashboard.js': [0, 1],
  'exerciseUI.js': [0, 1], 'paymentUI.js': [0, 2], 'programPublish.js': [0, 2]
};

test('feature scripts do not add their own panel colours or inline-styled buttons (counts only go down)', () => {
  const over = [];
  for (const f of readdirSync(new URL('../../js/', import.meta.url)).filter((x) => x.endsWith('.js'))) {
    const t = read(`js/${f}`);
    const [okInk, okBtn] = ALLOWED[f] || [0, 0];
    const ink = (t.match(INK_BG) || []).length, btn = (t.match(BTN_INLINE) || []).length;
    if (ink > okInk || btn > okBtn) over.push(`${f}: ink-background ${ink}/${okInk}, inline-styled button ${btn}/${okBtn}`);
  }
  assert.deepEqual(over, [], 'use .card for panels and .btn-* with no inline colour or radius');
});

test('the Form Check dialog uses the project card, buttons and pills', () => {
  const fc = read('js/formCheck.js');
  assert.ok(!/GLASS/.test(fc) && !/backdrop-filter:blur/.test(fc), 'no frosted-glass panel');
  assert.match(fc, /data-fc="panel" class="card fc-panel"/);
  assert.match(fc, /BADGE_OK = 'badge badge-dot nc-tone nc-tone--teal'/);
  assert.ok(!/color:var\(--bg-surface\)/.test(fc), 'text is the theme ink, never the surface colour');
});

test('the rest timer uses the project card, buttons and pill', () => {
  const rt = read('js/restTimer.js');
  assert.match(rt, /pill\.className = 'card hidden'/);
  assert.match(rt, /over\.className = 'card hidden'/);
  assert.match(rt, /data-rt="skip" class="btn btn-primary"/);
  assert.match(rt, /data-rt="gotit" class="btn btn-primary"/);
  assert.match(rt, /data-rt="add" class="btn btn-ghost"/);
  assert.match(rt, /class="badge nc-tone nc-tone--teal">Rest</);
  assert.ok(!/color:var\(--bg-surface\)/.test(rt) && !/background:var\(--text-primary\)/.test(rt), 'no flipped theme colours');
  assert.match(rt, /data-rt="bar" aria-hidden="true"/);
  assert.match(rt, /box-shadow:var\(--shadow-xl\) !important/);
  assert.match(rt, /prefers-reduced-motion:reduce/);
  assert.match(rt, /translate:0 8px/);   // the property, not transform: transform would undo the centring
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(rt.slice(rt.indexOf('nc-rest-style'), rt.indexOf('document.head.appendChild'))), 'no hex in the style');
  assert.match(read('app.html'), /js\/restTimer\.js\?v=20261229b/);
});

test('Phase Approvals follows the theme: no dark panels, all five filters on a phone', () => {
  const css = readFileSync(new URL('../../css/styles.css', import.meta.url), 'utf8');
  const part = css.slice(css.indexOf('PHASE 4 — APPROVAL'), css.indexOf('ML FEEDBACK MODAL'));
  assert.ok(part.length > 500);
  assert.ok(!/14,\s*26,\s*36|--nc-cyan|#04141A|#FCA5A5/.test(part));
  assert.match(part, /\.nc-app-filters \{ display: grid; grid-template-columns: repeat\(5, 1fr\)/);
});

test('Subscriptions rows are labelled cards on a phone', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  for (const label of ['Plan', 'Start', 'End', 'Status', 'Progress']) assert.ok(read('js/subscriptions.js').includes(`data-label="${label}"`), label);
  assert.match(read('css/neucore-premium.css'), / \.table-wrap \{[^}]*overflow-x: auto; overflow-y: hidden;/);
  assert.match(read('app.html'), /id="section-subscriptions"[\s\S]*?<table class="nc-stack-table">/);
});

test('Coaches rows are labelled, escaped cards on a phone', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  const js = read('js/clients.js');
  const coaches = js.slice(js.indexOf('async function loadCoaches'), js.indexOf('async function submitAddCoach'));
  for (const label of ['Email', 'Clients', 'Added']) assert.ok(coaches.includes(`data-label="${label}"`), label);
  assert.ok(!/\$\{\(?c\.(full_name|email)\b/.test(coaches), 'coach name and email must go through _esc');
  assert.match(read('app.html'), /<table class="nc-stack-table">\s*<thead>.*<\/thead>\s*<tbody id="coaches-tbody">/);
  assert.match(read('css/neucore-premium.css'), /:is\(#section-subscriptions, #section-coaches\) \.nc-stack-table td\[colspan\]/);
});

test('recovery pop-up switch and the client workout card subtitle use readable theme tokens', () => {
  const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
  const css = read('css/neucore-premium.css');
  assert.match(css, /#modal-client-recovery \.cd-toggle-btn\.active \{ background: var\(--nc-accent-fill\); color: var\(--nc-on-accent\)/);
  assert.match(css, /#modal-client-recovery \.cd-assessment-label \{ color: var\(--nc-text-muted\)/);
  assert.ok(!read('js/clientDashboard.js').includes('rgba(5,46,43'), 'the subtitle must not be a faded literal');
});

test('no page title changes colour in the middle of a word', () => {
  assert.doesNotMatch(read('app.html'), /class="page-title"[^>]*>[^<]*[A-Za-z]<span class="accent"/);
});
