import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../css/neucore-premium.css', import.meta.url), 'utf8');

const iconOf = (id) => {
  const item = html.match(new RegExp(`<div class="nav-item[^"]*" id="${id}"[^>]*>\\s*(<svg class="nav-item-icon"[\\s\\S]*?</svg>)`));
  assert.ok(item, `${id} has an icon`);
  return item[1].replace(/\s+/g, ' ');
};

test('sidebar items that sit next to each other in the rail have distinct icons', () => {
  const pairs = [
    ['nav-programs', 'nav-nutrition-plan'],
    ['nav-clients', 'nav-coach-profile'],
    ['nav-subscriptions', 'nav-billing'],
  ];
  for (const [a, b] of pairs) assert.notEqual(iconOf(a), iconOf(b), `${a} and ${b} must not share an icon`);
});

test('user card keeps the bell and sign-out together in a labelled actions row', () => {
  const card = html.match(/<div class="user-card">[\s\S]*?<\/aside>/)[0];
  const actions = card.match(/<div class="user-card-actions">([\s\S]*?)<\/button>/);
  assert.ok(actions, 'actions wrapper exists');
  assert.match(actions[1], /id="notif-bell"[^>]*aria-label="Notifications"/);
  assert.match(actions[0], /<button type="button" class="logout-icon" aria-label="Sign out"/);
});

test('css gives the name its own row and turns hidden section titles into dividers', () => {
  assert.match(css, /\.user-card \.user-card-actions \{[^}]*flex: 1 0 100% !important/);
  assert.match(css, /\.user-card \.user-details \{[^}]*min-width: 0 !important/);
  assert.match(css, /:not\(:hover\):not\(:focus-within\) \.sidebar-nav \.nav-section \{[^}]*height: 1px !important/);
  assert.match(css, /\.sidebar-nav \{[^}]*mask-image: linear-gradient/);
});
