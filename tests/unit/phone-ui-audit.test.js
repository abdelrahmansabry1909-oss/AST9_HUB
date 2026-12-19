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
