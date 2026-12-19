import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(p, 'utf8');

test('Today has a Daily Routine card that opens the Daily Routine section', () => {
  const src = read('js/clientDashboard.js');
  assert.match(src, /id="cd-routine"/);
  assert.match(src, /Dashboard\.showSection\('daily-routine'\)/);
  assert.ok(src.indexOf('id="cd-routine"') < src.indexOf('id="cd-pulse"'), 'the card sits under the main action, before the pulse');
});

test('rest over: a banner that stays until tapped, a Web Audio beep started inside the tap, and the vibration', () => {
  const src = read('js/restTimer.js');
  assert.match(src, /id = 'nc-rest-over'/);
  assert.match(src, /data-rt="gotit"/);
  assert.match(src, /new AC\(\)/);                       // Web Audio context created in unlock(), which start() calls inside the tap
  assert.match(src, /createOscillator/);
  assert.match(src, /navigator\.vibrate\(\[300, 150, 300, 150, 600\]\)/);
  assert.match(src, /if \(s\.running\) \{ hideOver\(\);/);   // a new rest clears the old banner
});

test('the Workout page has its own Form check entry, shown only where the camera is supported', () => {
  const src = read('js/clientTrain.js');
  assert.match(src, /id="ct-formcheck"/);
  assert.match(src, /FormCheck\.supports\(\)/);
  assert.match(src, /FormCheck\.open\(/);
});

test('Body load map: a still figure with result boxes, real numbers only, theme tokens only', () => {
  const src = read('js/clientProgress.js');
  assert.match(src, /static: true/);
  for (const region of ['Cervical', 'Right Hip', 'Right Knee', 'Lower Back', 'Left Hip', 'Left Knee']) assert.ok(src.includes(`'${region}'`), region);
  assert.match(src, /Not measured yet/);
  const block = src.slice(src.indexOf('Body load map: result boxes'), src.indexOf('Fullscreen hologram overlay'));
  assert.ok(block.length > 500);
  const literals = block.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) || [];
  // The only literals allowed are the Dark fallbacks inside var(--token, ...) that the rest of the client screens already use.
  const bare = block.split('\n').filter((l) => /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(l.replace(/var\(--[a-z0-9-]+,(?:[^()]|\([^()]*\))*\)/g, '')));
  assert.deepEqual(bare, [], `bare colour literal(s): ${literals.join(' ')}`);
});

test('the load visualizer can be frozen to a front view with no input', () => {
  const src = read('src/neucore/client/LoadVisualizer.js');
  assert.match(src, /opts\.static/);
  assert.match(src, /controls\.enabled = false/);
  assert.match(src, /controls\.autoRotate = false/);
  assert.match(read('js/assessmentSnapshot.js'), /static: !!opts\.static/);
});

test('the still map recolours only the joints, never the whole skeleton', () => {
  assert.match(read('src/neucore/client/LoadVisualizer.js'), /if \(!this\.static && mat && mat\.uniforms\)/);
});

test('the load map is one screen: no Current / Target toggle, the boxes show now and goal together', () => {
  const src = read('js/clientProgress.js');
  assert.ok(!src.includes('data-st='), 'the toggle is gone');
  assert.match(src, /load now/);
  assert.match(src, /Goal <b/);
});
