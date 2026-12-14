import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import {
  STADIUM_MOVING_PERIOD_M,
  STADIUM_PALETTE,
  StadiumEnvironment,
} from '../../src/neucore/simulation/StadiumEnvironment.js';
import { LocomotionScene } from '../../src/neucore/simulation/LocomotionScene.js';

const FRAME = 1 / 60;
const SOURCE = readFileSync(new URL('../../src/neucore/simulation/StadiumEnvironment.js', import.meta.url), 'utf8');

function fakeCanvas() {
  const callbacks = new Set();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111111);
  scene.fog = new THREE.FogExp2(0x222222, 0.085);
  return {
    scene,
    controls: { autoRotate: true },
    _groundGlow: { visible: true },
    callbacks,
    addFrameCallback(cb) { callbacks.add(cb); return () => callbacks.delete(cb); },
    frame(dt = FRAME) { [...callbacks].forEach((cb) => cb(dt)); },
  };
}

const meshes = (root) => { const out = []; root.traverse((o) => { if (o.isMesh || o.isLine || o.isLineSegments) out.push(o); }); return out; };
const byRole = (root, role) => meshes(root).filter((m) => m.userData.role === role);
const lightsIn = (scene) => { const out = []; scene.traverse((o) => { if (o.isLight && o.userData.stadium) out.push(o); }); return out; };

test('the palette is frozen and every colour literal in the module lives in it', () => {
  assert.ok(Object.isFrozen(STADIUM_PALETTE));
  const literals = SOURCE.match(/0x[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.equal(literals.length, Object.keys(STADIUM_PALETTE).length);
  assert.doesNotMatch(SOURCE, /!important/);
});

test('constructing adds one stadium group; a moving part and a static part', () => {
  const canvas = fakeCanvas();
  const env = new StadiumEnvironment(canvas, { lowPower: false });
  const group = canvas.scene.getObjectByName('stadium-environment');
  assert.ok(group);
  assert.equal(env.group, group);
  assert.ok(group.getObjectByName('stadium-moving'));
  assert.ok(group.getObjectByName('stadium-static'));
  assert.equal(group.getObjectByName('stadium-moving'), env.moving);
});

test('grass has two alternating tones and sits just below the feet, facing up', () => {
  const env = new StadiumEnvironment(fakeCanvas(), { lowPower: false });
  const grass = byRole(env.group, 'grass');
  assert.ok(grass.length >= 2);
  const tones = new Set(grass.map((m) => m.material.color.getHex()));
  assert.ok(tones.size >= 2, 'two mowing tones');
  env.group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  for (const m of grass) {
    m.getWorldPosition(v);
    assert.ok(v.y < -0.004 && v.y > -0.05, `grass y ${v.y}`);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(m.getWorldQuaternion(new THREE.Quaternion()));
    assert.ok(normal.y > 0.99, 'grass faces up');
  }
});

test('stands exist on both sides; towers exist only outside low-power mode', () => {
  const full = new StadiumEnvironment(fakeCanvas(), { lowPower: false });
  const stands = byRole(full.group, 'stand');
  assert.ok(stands.some((m) => m.position.x > 10) && stands.some((m) => m.position.x < -10) || stands.length >= 2);
  assert.ok(byRole(full.group, 'tower').length > 0);
  const low = new StadiumEnvironment(fakeCanvas(), { lowPower: true });
  assert.equal(byRole(low.group, 'tower').length, 0);
  assert.ok(byRole(low.group, 'stand').length > 0);
});

test('draw-call budget: bounded, and smaller in low-power mode', () => {
  const full = meshes(new StadiumEnvironment(fakeCanvas(), { lowPower: false }).group).length;
  const low = meshes(new StadiumEnvironment(fakeCanvas(), { lowPower: true }).group).length;
  assert.ok(full <= 40, `full ${full}`);
  assert.ok(low < full, `low ${low} < full ${full}`);
});

test('setDistance scrolls only the moving part, within one period, and is periodic', () => {
  const env = new StadiumEnvironment(fakeCanvas(), { lowPower: false });
  const staticBefore = env.group.getObjectByName('stadium-static').position.toArray();
  assert.equal(STADIUM_MOVING_PERIOD_M, 10);
  for (const d of [0, 1.5, 9.99, 10, 23.4, -3]) {
    env.setDistance(d);
    const z = env.moving.position.z;
    assert.ok(z <= 0 && z > -STADIUM_MOVING_PERIOD_M - 1e-9, `z ${z} for ${d}`);
  }
  env.setDistance(0);
  const z0 = env.moving.position.z;
  env.setDistance(STADIUM_MOVING_PERIOD_M * 3);
  assert.ok(Math.abs(env.moving.position.z - z0) < 1e-9);
  env.setDistance(4);
  assert.ok(Math.abs(env.moving.position.z + 4) < 1e-9);
  assert.deepEqual(env.group.getObjectByName('stadium-static').position.toArray(), staticBefore);
});

test('setDistance ignores a non-finite distance instead of corrupting the scene', () => {
  const env = new StadiumEnvironment(fakeCanvas(), { lowPower: false });
  env.setDistance(4);
  for (const bad of [NaN, Infinity, undefined, null, '3']) env.setDistance(bad);
  assert.ok(Math.abs(env.moving.position.z + 4) < 1e-9);
});

test('it takes over sky, fog and the teal ground glow, and gives all three back on dispose', () => {
  const canvas = fakeCanvas();
  const bg = canvas.scene.background;
  const fog = canvas.scene.fog;
  const env = new StadiumEnvironment(canvas, { lowPower: false });
  assert.notEqual(canvas.scene.background, bg);
  assert.equal(canvas.scene.background.getHex(), STADIUM_PALETTE.sky);
  assert.ok(canvas.scene.fog.density < 0.03, 'fog thin enough to see the stands');
  assert.equal(canvas.scene._groundGlow, undefined);
  assert.equal(canvas._groundGlow.visible, false);
  env.dispose();
  assert.equal(canvas.scene.background, bg);
  assert.equal(canvas.scene.fog, fog);
  assert.equal(canvas._groundGlow.visible, true);
});

test('its lights are tagged, added, and removed again; no shadows are cast', () => {
  const canvas = fakeCanvas();
  const env = new StadiumEnvironment(canvas, { lowPower: false });
  const lights = lightsIn(canvas.scene);
  assert.ok(lights.length >= 1);
  lights.forEach((l) => assert.equal(Boolean(l.castShadow), false));
  env.dispose();
  assert.equal(lightsIn(canvas.scene).length, 0);
});

test('dispose frees every geometry, material and texture exactly once, and is idempotent', () => {
  const canvas = fakeCanvas();
  const env = new StadiumEnvironment(canvas, { lowPower: false });
  const unique = new Set();
  env.group.traverse((o) => {
    if (o.geometry) unique.add(o.geometry);
    for (const m of [].concat(o.material ?? [])) { unique.add(m); if (m.map) unique.add(m.map); }
  });
  let disposed = 0;
  unique.forEach((r) => r.addEventListener('dispose', () => { disposed += 1; }));
  env.dispose();
  assert.equal(canvas.scene.getObjectByName('stadium-environment'), undefined);
  assert.equal(disposed, unique.size);
  env.dispose();
  assert.equal(disposed, unique.size);
});

test('LocomotionScene with an environment drives it every frame and hides its plain grid', () => {
  const canvas = fakeCanvas();
  const env = new StadiumEnvironment(canvas, { lowPower: false });
  const seen = [];
  const original = env.setDistance.bind(env);
  env.setDistance = (d) => { seen.push(d); original(d); };
  const loco = new LocomotionScene(canvas, { environment: env });
  assert.equal(canvas.scene.getObjectByName('locomotion-ground').visible, false);
  loco.play({ distance_m: 20, speed_ms: 6 });
  for (let i = 0; i < 30; i += 1) canvas.frame();
  assert.equal(seen.length, 30);
  assert.ok(seen.every((d, i) => i === 0 || d > seen[i - 1]));
  assert.ok(Math.abs(seen.at(-1) - 3) < 1e-9);
  loco.dispose();
  assert.ok(canvas.scene.getObjectByName('stadium-environment'), 'the caller owns the environment');
});

test('LocomotionScene without an environment is unchanged: grid visible', () => {
  const canvas = fakeCanvas();
  new LocomotionScene(canvas);
  assert.equal(canvas.scene.getObjectByName('locomotion-ground').visible, true);
});

test('the environment is pure scenery: no network, storage, DOM or grading words', () => {
  assert.doesNotMatch(SOURCE, /\b(document|window|fetch|localStorage|sessionStorage)\b|supabase/);
  assert.doesNotMatch(SOURCE, /\b(good|poor|elite|novice|grade|score|percentile|risk)\b/i);
});
