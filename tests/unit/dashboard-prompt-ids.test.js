import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The Generate prompt used to read ten ids that are not in app.html, so Spine, Toe touch, Ankle, Pronation and Load
// Tolerance were sent as a dash. Every id the prompt reads must exist.
const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('every element id the Generate prompt reads exists in app.html', () => {
  const js = read('js/dashboard.js');
  const html = read('app.html');
  const ids = [...new Set([...js.matchAll(/_gv\('([\w-]+)'\)/g)].map((m) => m[1]))];
  const have = new Set([...html.matchAll(/id="([\w-]+)"/g)].map((m) => m[1]));
  assert.deepEqual(ids.filter((id) => !have.has(id)), [], 'ids read by _gv() but absent from app.html');
});

test('the prompt now carries the spine, toe touch, ankle, pronation and load fields', () => {
  const js = read('js/dashboard.js');
  for (const id of ['ns-lumb-flex', 'ns-thor-rot-l', 'ns-toetouch-score', 'ns-ankle-df-l', 'ns-supination-r', 'ns-sl-squat-l', 'ns-oh-squat']) {
    assert.ok(js.includes(`_gv('${id}')`), `${id} missing from the prompt`);
  }
});

test('+ Session picks the client in the dropdown, and rebuilding the lists keeps the current pick', () => {
  const dash = read('js/dashboard.js');
  assert.match(dash, /async function startSessionFor\(clientId, name, phase\)/);
  assert.match(dash, /sel\.value = clientId;\s*fillClientFromSelect\(\);/);
  assert.match(dash, /fillClientFromSelect, startSessionFor,/);
  assert.match(dash, /const keep = el\.value;/);
  assert.match(dash, /if \(keep && \[\.\.\.el\.options\]\.some\(o => o\.value === keep\)\) el\.value = keep;/);
  const clients = read('js/clients.js');
  assert.match(clients, /Dashboard\.startSessionFor\('\$\{c\.id\}'/);
  assert.ok(!/setTimeout\(\(\)=>\{document\.getElementById\('ns-name'\)/.test(clients), 'the old name/phase-only handler must be gone');
});

test('the Reactive Graph shares one in-flight start, says what it is built from, and the Sprint tab refreshes on goTab', () => {
  const g = read('js/rpm/graph-builder.js');
  assert.match(g, /let _initInFlight = null;\s*function init\(\) \{\s*if \(_initInFlight\) return _initInFlight;/);
  assert.match(g, /_initInFlight = _initOnce\(\)\.finally\(\(\) => \{ _initInFlight = null; \}\)/);
  assert.match(g, /id="rpm-ladder-basis"[^>]*>Built from the last <b>saved<\/b>/);
  const app = read('app.html');
  assert.match(app, /panelId === 'tab-sprint' && typeof Dashboard !== 'undefined'\) \{\s*Dashboard\.refreshSprintView\(\);/);
});

test('the Exercise Library paints a page at a time and offers Show more', () => {
  const c = read('js/clients.js');
  assert.match(c, /const EX_PAGE = 24;/);
  assert.match(c, /const shown = rows\.slice\(0, _exLimit\);/);
  assert.match(c, /if \(sig !== _exLastSig\) \{ _exLastSig = sig; _exLimit = EX_PAGE; \}/);
  assert.match(c, /Clients\.exShowMore\(\)/);
  assert.match(c, /loadExercises, exShowMore, submitAddExercise/);
});

test('wizard labels are tied to their controls, and a typed chip is committed before the mode switches', () => {
  const s = read('js/rpm/subjective.js');
  assert.match(s, /<label class="nc-w-label" for="nc-w-f-\$\{f\.col\}">[^<]*<\/label>\s*<textarea class="nc-w-textarea" id="nc-w-f-\$\{f\.col\}"/);
  assert.match(s, /<input class="nc-w-chip-input" id="nc-w-f-\$\{f\.col\}"/);
  assert.match(s, /<input class="nc-w-slider" id="nc-w-f-\$\{f\.col\}"/);
  assert.match(s, /role="group" aria-labelledby="nc-w-l-\$\{f\.col\}"/);
  assert.match(s, /_commitPendingChips\(\);\s*if \(state\.saveTimer\) \{ clearTimeout\(state\.saveTimer\); await _flushSave\(\); \}/);
});
