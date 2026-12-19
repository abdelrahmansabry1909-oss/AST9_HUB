import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Chats and the client mobile shell. These pin the fixes found in the step 4 audit.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const STYLES = read('css/styles.css');
const PREMIUM = read('css/neucore-premium.css');
const SHELL = read('css/mobile-shell.css');

test('Messages on a phone: short list, taller thread, one-line composer at 16px', () => {
  assert.match(STYLES, /\.comm-conv-list \{ max-height: min\(272px, 42vh\); overflow-y: auto; overscroll-behavior: contain; \}/);
  assert.match(STYLES, /\.comm-thread-panel \{ height: 380px; \}/);
  assert.match(STYLES, /\.thread-input \{ height: 44px;[^}]*font-size: 16px;/);
});

test('both chats wrap long words and keep their scroll to themselves', () => {
  assert.match(STYLES, /\.msg-bubble, \.nc-chat-bubble \{ overflow-wrap: anywhere; \}/);
  assert.match(STYLES, /\.nc-chat-thread \{ overscroll-behavior: contain; \}/);
});

test('the notes chat Send and toggle use light-theme tokens, with no literal colours', () => {
  const block = PREMIUM.slice(PREMIUM.indexOf('.nc-chat-send {'), PREMIUM.indexOf('/* Joint picker'));
  assert.match(block, /var\(--emerald-700\)/);
  assert.match(block, /nc-chat-toggle \{ color: var\(--nc-indigo-ink\)/);
  assert.ok(!/#[0-9a-fA-F]{3,6}\b/.test(block), 'no literal hex colours in the new chat rules');
});

test('client lane: one bottom bar, safe-area padding, modals above the tab bar, scoped to clients', () => {
  assert.match(SHELL, /body\.nc-client \.mobile-bottom-nav \{ display: none !important; \}/);
  assert.match(SHELL, /body\.nc-client \.main-content \{ padding-bottom: calc\(84px \+ env\(safe-area-inset-bottom\)\) !important; \}/);
  assert.match(SHELL, /body\.nc-client \.modal-overlay \{ z-index: 1100; \}/);
  // the legacy bar is not toggled by script, so an !important hide cannot strand it visible
  const app = read('app.html');
  assert.ok(!/mobile-bottom-nav/.test(read('js/dashboard.js')), 'dashboard.js must not toggle the legacy bar');
  assert.ok(app.includes('id="mobile-bottom-nav"'));
});

test('the open conversation can be collapsed and expanded, with state exposed to assistive tech', () => {
  const js = read('js/communityUI.js');
  assert.match(js, /id="thread-collapse" aria-expanded="true"/);
  assert.match(js, /function toggleThread\(\)/);
  assert.match(js, /classList\.toggle\('is-collapsed'\)/);
  assert.match(js, /setAttribute\('aria-expanded', collapsed \? 'false' : 'true'\)/);
  assert.match(js, /sendThreadMsg, toggleThread,/);
  assert.match(STYLES, /\.comm-thread-panel\.is-collapsed \.thread-messages,\s*\.comm-thread-panel\.is-collapsed \.thread-input-row \{ display: none; \}/);
  assert.match(STYLES, /\.thread-collapse \{[^}]*width: 44px; height: 44px;/);
});

test('step 5: rows wrap, settings keep their label, dvh pairs, no page scroll behind a modal', () => {
  const tail = STYLES.slice(STYLES.indexOf('PHONE POLISH (step 5)'));
  for (const rule of [
    '.page-header { flex-wrap: wrap; }', '.page-header-left { flex: 1 1 auto; min-width: 0; }', '.page-actions { flex-wrap: wrap; max-width: 100%; }',
    '.modal-footer { flex-wrap: wrap; }', '.page-header-right { min-width: 0; max-width: 100%; }', '.setting-label { flex: 1 1 220px; min-width: 0; }',
    '.modal { max-height: 90dvh;', 'body:has(.modal-overlay:not(.hidden)) { overflow: hidden; }',
    '.page-title, .card-title, .comm-section-title, .empty-title { text-wrap: balance; }',
  ]) assert.ok(tail.includes(rule), `missing: ${rule}`);
  assert.ok(!/display:[^;]*!important/.test(tail), 'no forced display in the step 5 block');
});

test('the bottom bar uses outline SVG icons, not text glyphs, and marks the current tab', () => {
  const app = read('app.html');
  const nav = app.slice(app.indexOf('<nav class="mobile-bottom-nav"'), app.indexOf('</nav>', app.indexOf('<nav class="mobile-bottom-nav"')));
  assert.equal((nav.match(/class="mob-nav-icon" aria-hidden="true"><svg/g) || []).length, 5, 'five SVG icons');
  for (const glyph of ['⬡', '✦', '◈', '◌', '◔']) assert.ok(!nav.includes(glyph), `glyph ${glyph} must be gone`);
  assert.match(app, /btn\.setAttribute\('aria-current', 'page'\)/);
  assert.match(STYLES, /\.mob-nav-icon svg \{ width: 22px; height: 22px;/);
  assert.match(STYLES, /\.mob-nav-btn \{ min-height: 48px; \}/);
});
