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
