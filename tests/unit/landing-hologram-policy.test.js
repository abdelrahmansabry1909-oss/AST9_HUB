import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { shouldLoadHologram, skeletonKeyFor, landingJointFor, LANDING_JOINTS, STATE_PAIN } from '../../src/landing/holoPolicy.js';

test('loads on a capable phone-width layout', () => {
  assert.equal(shouldLoadHologram({ narrow: true, webgl2: true, saveData: false, effectiveType: '4g' }), true);
  assert.equal(shouldLoadHologram({ narrow: true, webgl2: true }), true);
});

test('never loads above 960px, where the page shows the composed photo', () => {
  assert.equal(shouldLoadHologram({ narrow: false, webgl2: true }), false);
});

test('falls back to the flat figure without WebGL2, on data saver, or on slow links', () => {
  assert.equal(shouldLoadHologram({ narrow: true, webgl2: false }), false);
  assert.equal(shouldLoadHologram({ narrow: true, webgl2: true, saveData: true }), false);
  for (const t of ['slow-2g', '2g', '3g']) assert.equal(shouldLoadHologram({ narrow: true, webgl2: true, effectiveType: t }), false, t);
});

test('the four landing regions map to distinct skeleton hotspots and back', () => {
  assert.deepEqual(Object.keys(LANDING_JOINTS).sort(), ['cervical', 'hip', 'knee', 'shoulder']);
  const keys = Object.keys(LANDING_JOINTS).map(skeletonKeyFor);
  assert.equal(new Set(keys).size, 4);
  keys.forEach((k, i) => assert.equal(landingJointFor(k), Object.keys(LANDING_JOINTS)[i]));
  assert.equal(skeletonKeyFor('elbow'), null);
  assert.equal(landingJointFor('LeftElbow'), null);
});

test('clinical states read brighter as they get more serious', () => {
  assert.ok(STATE_PAIN.normal < STATE_PAIN.attention && STATE_PAIN.attention < STATE_PAIN.flagged);
  assert.ok(Object.values(LANDING_JOINTS).every((j) => j.state in STATE_PAIN));
});

test('below 960px the figure is a crop of the composed photo, the flat drawing and 3D skeleton are not shown or downloaded', () => {
  const css = fs.readFileSync('css/landing-v2.css', 'utf8');
  assert.match(css, /@media \(max-width: 960px\) \{\s*\.holo-stage \{ position: relative; \}[\s\S]*?\.holo-stage svg, \.holo-stage \.holo-3d \{ display: none; \}/);
  assert.match(css, /\.holo-stage::before \{[^}]*url\('\.\.\/assets\/landing\/movement-intelligence\.jpg'\) 48\.1% 74\.3% \/ 360% auto no-repeat/);
  assert.ok(fs.existsSync('assets/landing/movement-intelligence.jpg'));
  assert.match(fs.readFileSync('src/landing-hologram.js', 'utf8'), /narrow: false,/);
});

test('below 960px the four joint cards are clipped away (kept for screen readers), not shown', () => {
  const css = fs.readFileSync('css/landing-v2.css', 'utf8');
  assert.match(css, /@media \(max-width: 960px\) \{[\s\S]*?\.joint-list \{\s*position: absolute; width: 1px; height: 1px;[^}]*clip-path: inset\(50%\)/);
});
