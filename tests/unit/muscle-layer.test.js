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
  const bytes = file.startsWith('stage1') ? withoutTextures(raw) : raw;
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return new Promise((resolve, reject) => new GLTFLoader().parse(buf, '', resolve, reject));
}

test('only SM_ meshes count as muscles', () => {
  assert.equal(isMuscleMesh('SM_SARTORIUS_L'), true);
  assert.equal(isMuscleMesh('GEO-skeletion.leg_femur.L'), false);
  assert.equal(isMuscleMesh(undefined), false);
});

test('muscle layer keeps the 50 muscles, drops the bone copies and lines up with the skeleton', async () => {
  const skeleton = new GLBSkeleton(new THREE.Scene());
  skeleton._onLoaded(await parse('ecorche_humanoid.glb'));
  const layer = new MuscleLayer(skeleton._root, skeleton._gltfRoot);
  const meshes = [];
  layer.adopt(await parse('stage1_muscles.glb'));
  layer._group.traverse((o) => { if (o.isMesh) meshes.push(o); });
  assert.equal(meshes.length, 50);
  assert.ok(meshes.every((m) => isMuscleMesh(m.name)));
  assert.equal(new Set(meshes.map((m) => m.material)).size, 1, 'one shared material');
  skeleton._root.updateMatrixWorld(true);
  const muscleBox = new THREE.Box3().setFromObject(layer._group);
  const bone = (re) => {
    const box = new THREE.Box3();
    [...skeleton.boneMeshes.values()].filter((b) => re.test(b.name)).forEach((b) => {
      b.geometry.computeBoundingBox();
      box.union(b.geometry.boundingBox.clone().applyMatrix4(b.matrixWorld));
    });
    return box;
  };
  const femurBox = bone(/leg_femur/);
  // thigh muscles run from the pelvis (a little above the femur head) to just below the knee, and are as wide as the two femurs
  assert.ok(muscleBox.max.y > femurBox.max.y && muscleBox.max.y < femurBox.max.y + 0.15, 'muscle top sits at the pelvis');
  assert.ok(muscleBox.min.y < femurBox.min.y && muscleBox.min.y > femurBox.min.y - 0.1, 'muscle bottom sits at the knee');
  assert.ok(Math.abs(muscleBox.max.x - femurBox.max.x) < 0.04 && Math.abs(muscleBox.min.x - femurBox.min.x) < 0.04, 'left/right extents match the femurs');
  layer.setVisible(false);
  assert.equal(layer._group.visible, false);
});
