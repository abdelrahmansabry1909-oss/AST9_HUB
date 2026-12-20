import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(f, 'utf8');

test('Client Feed has a title row; Messages list scrolls inside its own box', () => {
  const js = read('js/communityUI.js');
  assert.match(js, /<h2 class="comm-section-title">Client Feed<\/h2>/);
  assert.match(read('css/styles.css'), /\.comm-conv-list \{ max-height: min\(272px, 42vh\); overflow-y: auto;/);
});

test('dashboard workflow has step 4 Finish', () => {
  const html = read('app.html');
  assert.match(html, /<span class="step-badge">4<\/span> Finish/);
  assert.match(html, /class="card nc-stack-card"/);
});

test('region heads: the first unfinished region is marked', () => {
  assert.match(read('src/neucore/story/ZoneStage.js'), /_markNext\(\)/);
  assert.match(read('css/neucore-premium.css'), /\.zone-stage\.is-next \.zone-stage-label::after/);
});

test('phone round 3 CSS adds no hex or rgb colour', () => {
  const css = read('css/neucore-premium.css');
  const i = css.indexOf('Phone round 3');
  const j = css.indexOf('Movement Simulation on phones: colours');
  const block = css.slice(i, css.lastIndexOf('/*', j));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(block.replace(/^\s*\/\*[\s\S]*?\*\//gm, '')), 'no hex');
  assert.ok(!/\brgba?\(/.test(block), 'no rgb');
});

test('client Progress "See the numbers" uses the primary text colour; graph page has a title', () => {
  assert.match(read('js/trainingProgress.js'), /color:\$\{T\.primary\}">See the numbers/);
  const html = read('app.html');
  assert.match(html, /<h1[^>]*>Your Recovery Graph<\/h1>\s*<\/div>\s*<div id="my-graph-root">/);
});

test('client graph viewer draws the journey (progress summary and phase rail), not the removed node markup', () => {
  const js = read('js/rpm/graph-viewer.js');
  assert.ok(js.includes('nc-jr-rail') && js.includes('nc-jr-segs'));
  assert.ok(!js.includes('nc-dgraph-node') && !js.includes('_showNodePopup'));
  assert.match(read('css/neucore-premium.css'), /\.nc-jr-step\.active \.nc-jr-card/);
});
