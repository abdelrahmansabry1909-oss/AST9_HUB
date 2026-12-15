import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLBSkeleton } from '../../src/neucore/skeleton/GLBSkeleton.js';
import { MuscleLayer, isMuscleMesh } from '../../src/neucore/skeleton/MuscleLayer.js';

// Node cannot decode the embedded PNG textures, and these tests only check geometry, so drop the texture
// references from the GLB's JSON chunk before parsing.
function withoutTextures(bytes) {
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8'));
  delete json.textures; delete json.images; delete json.samplers;
  (json.materials || []).forEach((m) => {
    delete m.normalTexture;
    if (m.pbrMetallicRoughness) delete m.pbrMetallicRoughness.baseColorTexture;
  });
  let text = JSON.stringify(json);
  while (Buffer.byteLength(text) % 4) text += ' ';
  const jsonBytes = Buffer.from(text, 'utf8');
  const rest = bytes.subarray(20 + jsonLength);
  const head = Buffer.alloc(20);
  bytes.copy(head, 0, 0, 20);
  head.writeUInt32LE(jsonBytes.length, 12);
  const out = Buffer.concat([head, jsonBytes, rest]);
  out.writeUInt32LE(out.length, 8);
  return out;
}

async function parse(file) {
  const raw = await readFile(new URL(`../../public/models/${file}`, import.meta.url));
  const bytes = file.startsWith('body_') ? withoutTextures(raw) : raw;
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Promise((resolve, reject) => new GLTFLoader().parse(buf, '', resolve, reject));
}

test('only SM_ meshes count as muscles', () => {
  assert.equal(isMuscleMesh('SM_SARTORIUS_L'), true);
  assert.equal(isMuscleMesh('GEO-skeletion.leg_femur.L'), false);
  assert.equal(isMuscleMesh(undefined), false);
});

test('muscle layer keeps only muscles and fascia, shares few materials, and lines up with the posed skeleton', async () => {
  const skeleton = new GLBSkeleton(new THREE.Scene());
  skeleton._onLoaded(await parse('ecorche_humanoid.glb'));
  const layer = new MuscleLayer(skeleton._root, skeleton._gltfRoot);
  layer.adopt(await parse('body_muscles.glb'));
  const meshes = [];
  layer._group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  assert.ok(meshes.length >= 200, 'both sides of the whole-body set');
  assert.ok(meshes.every((m) => isMuscleMesh(m.name)));
  assert.ok(new Set(meshes.map((m) => m.material)).size <= 3, 'a handful of shared materials (muscle, fascia, tissue), not one per mesh');
  skeleton._root.updateMatrixWorld(true);
  const box = (re) => {
    const b = new THREE.Box3();
    [...skeleton.boneMeshes.values()].filter((x) => re.test(x.name)).forEach((x) => {
      x.geometry.computeBoundingBox();
      b.union(x.geometry.boundingBox.clone().applyMatrix4(x.matrixWorld));
    });
    return b;
  };
  const muscleBox = (name) => new THREE.Box3().setFromObject(meshes.find((m) => m.name === name));
  // legs
  const femur = box(/leg_femurL$/);
  assert.ok(Math.abs(muscleBox('SM_VASTUS_LATERALIS_L').getCenter(new THREE.Vector3()).y - femur.getCenter(new THREE.Vector3()).y) < 0.15, 'thigh muscle sits on the femur');
  // arms: the app swings the humerus down (_relaxArmsDown), so the arm muscles must sit on the posed humerus
  const humerus = box(/arm_humerusL$/);
  const brachialis = muscleBox('SM_BRACHIALIS_L');
  const hc = humerus.getCenter(new THREE.Vector3()), bc = brachialis.getCenter(new THREE.Vector3());
  assert.ok(hc.distanceTo(bc) < 0.12, 'upper-arm muscle sits on the posed humerus, not where the arm was before it was relaxed');
  assert.ok(brachialis.min.y > humerus.min.y - 0.05 && brachialis.max.y < humerus.max.y + 0.05, 'upper-arm muscle spans the humerus length');
  layer.setVisible(false);
  assert.equal(layer._group.visible, false);
});

test('bare bones are hidden while the layer covers them and return when a simulator takes over', async () => {
  const skeleton = new GLBSkeleton(new THREE.Scene());
  skeleton._onLoaded(await parse('ecorche_humanoid.glb'));
  const layer = new MuscleLayer(skeleton._root, skeleton._gltfRoot);
  layer.adopt(await parse('body_muscles.glb'));
  skeleton._muscles = layer;
  const bonesShown = () => [...skeleton.boneMeshes.values()].filter((b) => b.visible).length;
  skeleton.update(0);
  assert.equal(bonesShown(), 0, 'layer on: every bone mesh hidden');
  skeleton._idleFloat = false;   // gait / sprint simulators clear this while they move the bones
  skeleton.update(0);
  assert.equal(bonesShown(), skeleton.boneMeshes.size, 'simulator driving: bones shown again');
  skeleton._idleFloat = true;
  skeleton.setMusclesVisible(false);
  skeleton.update(0);
  assert.equal(bonesShown(), skeleton.boneMeshes.size, 'layer switched off: bones shown');
});
