import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import {
  LOCOMOTION_MAX_FRAME_SECONDS,
  LOCOMOTION_MARKER_SPACING_M,
  LocomotionScene,
  advanceLocomotion,
  markerOffset,
} from '../../src/neucore/simulation/LocomotionScene.js';
import { deriveSprintSegments } from '../../src/neucore/simulation/SprintMetrics.js';

const FRAME = 1 / 60;

function fakeCanvas() {
  const callbacks = new Set();
  return {
    scene: new THREE.Scene(),
    controls: { autoRotate: true },
    callbacks,
    addFrameCallback(cb) {
      callbacks.add(cb);
      return () => callbacks.delete(cb);
    },
    frame(dt = FRAME) { [...callbacks].forEach((cb) => cb(dt)); },
  };
}

function run(canvas, seconds, dt = FRAME) {
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i += 1) canvas.frame(dt);
}

const groundOf = (canvas) => canvas.scene.getObjectByName('locomotion-ground');

test('advanceLocomotion integrates speed over time and ignores invalid speed', () => {
  const s0 = { distance_m: 0, elapsed_s: 0, done: false };
  const s1 = advanceLocomotion(s0, 0.1, 6);
  assert.ok(Math.abs(s1.distance_m - 0.6) < 1e-12);
  assert.equal(s1.elapsed_s, 0.1);
  for (const bad of [0, -1, NaN, Infinity, null, undefined, '6']) {
    assert.deepEqual(advanceLocomotion(s0, 0.1, bad), s0, `speed ${String(bad)}`);
  }
  for (const bad of [NaN, -1, undefined, null]) {
    assert.deepEqual(advanceLocomotion(s0, bad, 6), s0, `dt ${String(bad)}`);
  }
});

test('one long frame cannot teleport the figure: dt is clamped', () => {
  const s = advanceLocomotion({ distance_m: 0, elapsed_s: 0, done: false }, 5, 10);
  assert.equal(s.elapsed_s, LOCOMOTION_MAX_FRAME_SECONDS);
  assert.equal(s.distance_m, 10 * LOCOMOTION_MAX_FRAME_SECONDS);
});

test('a target distance is never overshot and elapsed time stops at the time needed', () => {
  const state = { distance_m: 9.9, elapsed_s: 1.98, done: false };
  const s = advanceLocomotion(state, 0.05, 5, 10);
  assert.equal(s.distance_m, 10);
  assert.equal(s.done, true);
  assert.ok(Math.abs(s.elapsed_s - (1.98 + 0.1 / 5)) < 1e-12);
  assert.deepEqual(advanceLocomotion(s, 0.05, 5, 10), s, 'finished state does not move');
});

test('markerOffset wraps inside one spacing, also for negative distance', () => {
  assert.equal(LOCOMOTION_MARKER_SPACING_M, 1);
  assert.equal(markerOffset(0, 1), 0);
  assert.ok(Math.abs(markerOffset(3.25, 1) - 0.25) < 1e-12);
  assert.ok(Math.abs(markerOffset(-0.25, 1) - 0.75) < 1e-12);
  for (const d of [0, 0.4, 7.99, 123.456, -9.1]) {
    const o = markerOffset(d, 1);
    assert.ok(o >= 0 && o < 1, `offset ${o}`);
  }
});

test('invalid play requests start nothing and leave the camera untouched', () => {
  const canvas = fakeCanvas();
  const scene = new LocomotionScene(canvas);
  for (const speed_ms of [0, -3, NaN, null, undefined, Infinity]) {
    assert.equal(scene.play({ distance_m: 20, speed_ms }), false);
  }
  assert.equal(canvas.callbacks.size, 0);
  assert.equal(canvas.controls.autoRotate, true);
  assert.equal(scene.isPlaying, false);
  assert.equal(scene.distance_m, 0);
});

test('play registers one frame callback, stops auto-rotate, and restores it on completion', () => {
  const canvas = fakeCanvas();
  const scene = new LocomotionScene(canvas);
  let completed = 0;
  assert.equal(scene.play({ distance_m: 10, speed_ms: 5, onComplete: () => { completed += 1; } }), true);
  assert.equal(canvas.callbacks.size, 1);
  assert.equal(canvas.controls.autoRotate, false);
  run(canvas, 3);
  assert.equal(scene.distance_m, 10);
  assert.ok(Math.abs(scene.elapsed_s - 2) < FRAME);
  assert.equal(completed, 1);
  assert.equal(scene.isPlaying, false);
  assert.equal(canvas.callbacks.size, 0);
  assert.equal(canvas.controls.autoRotate, true);
});

test('a measured 20 m sprint at its own measured speed takes the recorded time', () => {
  const out = deriveSprintSegments([{ test_key: 'sprint_20m', raw_value: 3.2, unit: 's' }]);
  const seg = out.segments.find((s) => s.id === '0_20');
  const canvas = fakeCanvas();
  const scene = new LocomotionScene(canvas);
  scene.play({ distance_m: seg.distance_m, speed_ms: seg.speed_ms });
  run(canvas, 4);
  assert.equal(scene.distance_m, 20);
  assert.ok(Math.abs(scene.elapsed_s - 3.2) < FRAME, `elapsed ${scene.elapsed_s}`);
});

test('the output reads the input: a faster speed covers more distance in the same time', () => {
  const dist = (speed_ms) => {
    const canvas = fakeCanvas();
    const scene = new LocomotionScene(canvas);
    scene.play({ distance_m: 1000, speed_ms });
    run(canvas, 1);
    return scene.distance_m;
  };
  assert.ok(dist(8) > dist(6));
});

test('the ground group moves with distance but its markers stay within one spacing', () => {
  const canvas = fakeCanvas();
  const scene = new LocomotionScene(canvas);
  const ground = groundOf(canvas);
  assert.ok(ground, 'ground group exists in the scene');
  assert.ok(ground.children.length > 0, 'ground has markers');
  scene.play({ distance_m: 100, speed_ms: 7 });
  const seen = new Set();
  for (let i = 0; i < 60; i += 1) {
    canvas.frame();
    const z = ground.position.z;
    assert.ok(Math.abs(z) < LOCOMOTION_MARKER_SPACING_M + 1e-9, `ground offset ${z}`);
    seen.add(z.toFixed(4));
  }
  assert.ok(seen.size > 10, 'ground actually moves');
});

test('stop keeps the distance, reset returns to zero, both restore auto-rotate', () => {
  const canvas = fakeCanvas();
  const scene = new LocomotionScene(canvas);
  scene.play({ distance_m: 100, speed_ms: 6 });
  run(canvas, 0.5);
  scene.stop();
  assert.ok(scene.distance_m > 2.9 && scene.distance_m < 3.1);
  assert.equal(canvas.callbacks.size, 0);
  assert.equal(canvas.controls.autoRotate, true);
  scene.reset();
  assert.equal(scene.distance_m, 0);
  assert.equal(scene.elapsed_s, 0);
});

test('a second play replaces the first instead of stacking callbacks', () => {
  const canvas = fakeCanvas();
  const scene = new LocomotionScene(canvas);
  scene.play({ distance_m: 50, speed_ms: 5 });
  scene.play({ distance_m: 50, speed_ms: 6 });
  assert.equal(canvas.callbacks.size, 1);
  assert.equal(canvas.controls.autoRotate, false);
  scene.stop();
  assert.equal(canvas.controls.autoRotate, true, 'auto-rotate is restored to the ORIGINAL value, not false');
});

test('dispose removes the ground, the callback and every geometry and material', () => {
  const canvas = fakeCanvas();
  const scene = new LocomotionScene(canvas);
  const ground = groundOf(canvas);
  let disposed = 0;
  ground.traverse((o) => {
    o.geometry?.addEventListener('dispose', () => { disposed += 1; });
    o.material?.addEventListener('dispose', () => { disposed += 1; });
  });
  const expected = [];
  ground.traverse((o) => { if (o.geometry) expected.push(o.geometry); if (o.material) expected.push(o.material); });
  scene.play({ distance_m: 50, speed_ms: 5 });
  scene.dispose();
  assert.equal(groundOf(canvas), undefined);
  assert.equal(canvas.callbacks.size, 0);
  assert.equal(canvas.controls.autoRotate, true);
  assert.ok(expected.length > 0);
  assert.equal(disposed, new Set(expected).size);
  scene.dispose();
});

test('the walking simulator is untouched: no import in either direction', () => {
  const loco = readFileSync(new URL('../../src/neucore/simulation/LocomotionScene.js', import.meta.url), 'utf8');
  const sim = readFileSync(new URL('../../src/neucore/simulation/MovementSimulator.js', import.meta.url), 'utf8');
  assert.doesNotMatch(loco, /MovementSimulator|GaitTiming|GaitEngine/);
  assert.doesNotMatch(sim, /LocomotionScene/);
});

test('identity lock: no literal colours, no !important, no DOM or network in the module', () => {
  const src = readFileSync(new URL('../../src/neucore/simulation/LocomotionScene.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b|0x[0-9a-fA-F]{6}\b|!important/);
  assert.doesNotMatch(src, /\b(document|window|fetch|localStorage|sessionStorage)\b|supabase/);
});

test('no grading wording and no stride, cadence or contact claims in the module', () => {
  const src = readFileSync(new URL('../../src/neucore/simulation/LocomotionScene.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(good|poor|elite|novice|grade|score|percentile|risk)\b/i);
  assert.doesNotMatch(src, /stride|cadence|contact time/i);
});
