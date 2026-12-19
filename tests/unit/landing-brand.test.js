import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

// Step 4 of the NeuCore brand rollout: the marketing site uses the new logo files in public/brand/.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const HTML = read('index.html');
const CSS = read('css/landing-v2.css');
const SITE = 'https://abdelrahmansabry1909-oss.github.io/AST9_HUB/';

test('the favicon links point at real files in public/brand and the old inline icon is gone', () => {
  assert.ok(!/<link rel="icon" href="data:/.test(HTML), 'inline data: favicon must be removed');
  const hrefs = [...HTML.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="(brand\/[^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs.sort(), ['brand/apple-touch-icon.png', 'brand/favicon-16.png', 'brand/favicon-32.png', 'brand/favicon.svg']);
  for (const h of hrefs) assert.ok(existsSync(new URL(`../../public/${h}`, import.meta.url)), `${h} does not exist`);
});

test('link-preview tags use an absolute image URL that matches a real file', () => {
  const og = HTML.match(/property="og:image" content="([^"]+)"/)?.[1];
  const tw = HTML.match(/name="twitter:image" content="([^"]+)"/)?.[1];
  assert.equal(og, `${SITE}brand/og-image.png`);
  assert.equal(tw, og);
  assert.ok(existsSync(new URL('../../public/brand/og-image.png', import.meta.url)));
  assert.match(HTML, /property="og:image:width" content="1200"/);
  assert.match(HTML, /property="og:image:height" content="630"/);
  assert.match(HTML, /name="twitter:card" content="summary_large_image"/);
  assert.match(HTML, /property="og:title" content="NeuCore/);
});

test('nav and footer show the ribbon mark and a live-text NeuCore wordmark', () => {
  const brands = [...HTML.matchAll(/<a href="#top" class="brand">([\s\S]*?)<\/a>/g)].map((m) => m[1]);
  assert.equal(brands.length, 2, 'one in the nav, one in the footer');
  for (const b of brands) {
    assert.match(b, /<img class="brand-mark" src="brand\/neucore-mark-flat\.svg" alt="" width="38" height="22"/);
    assert.match(b, /<span class="brand-word">Neu<span class="brand-core">Core<\/span><\/span>/);
    assert.ok(!/>N<\/span>|NEUCORE/.test(b), 'the old N tile and tracked capitals are gone');
  }
  assert.ok(existsSync(new URL('../../public/brand/neucore-mark-flat.svg', import.meta.url)));
});

test('the wordmark face (Sora) is requested and the CSS styles the new brand block', () => {
  assert.match(HTML, /family=Sora:wght@700/);
  assert.match(CSS, /\.brand \{[^}]*font-family: 'Sora'/);
  assert.match(CSS, /\.brand-mark \{ display: block; width: 38px; height: auto; aspect-ratio: 420 \/ 245; flex: none; \}/);
  assert.match(CSS, /--brand-core:\s+#14B8A6;/);
  assert.match(CSS, /\.brand-core \{ color: var\(--brand-core\); \}/);
  assert.ok(!/\.brand-mark \{[^}]*background: var\(--green\)/.test(CSS), 'the green N tile style must be gone');
});

test('below the desktop width the nav keeps the page padding, so the logo and menu button are off the screen edge', () => {
  assert.match(CSS, /@media \(max-width: 1194px\) \{\s*\/\*[^*]*\*\/\s*\.nav-shell \{ padding-left: var\(--pad\); padding-right: var\(--pad\); \}/);
});

test('Sign In never wraps or shrinks on a phone, and the logo steps down on the smallest screens', () => {
  assert.match(CSS, /\.nav-signin \{[^}]*white-space: nowrap; flex: none;/);
  assert.match(CSS, /@media \(max-width: 380px\) \{[^}]*\.brand \{ font-size: 17px; gap: 8px; \}\s*\.brand-mark \{ width: 34px; \}/);
});
