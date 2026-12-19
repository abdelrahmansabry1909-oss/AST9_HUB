import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLBSkeleton } from '../../src/neucore/skeleton/GLBSkeleton.js';
import { bus } from '../../src/neucore/core/JointBus.js';

// setJointPain only touches the mesh map, so a bare object stands in for the loaded model.
const skeletonWith = (studio) => {
  const sk = Object.create(GLBSkeleton.prototype);
  const mesh = { material: { uniforms: { hotspotColor: { value: new THREE.Color(0x00aaff) }, painScale: { value: 0 } } } };
  sk.jointMeshes = new Map([['LeftKnee', mesh]]);
  if (studio) { sk._studioHotspots = true; sk._studioRest = new THREE.Color(0x043927); }
  return { sk, u: mesh.material.uniforms };
};

test('studio: an unscored joint returns to the rest colour, not the pain-zero blue', () => {
  const { sk, u } = skeletonWith(true);
  sk.setJointPain('LeftKnee', 0, new THREE.Color(0x00aaff));
  assert.equal(u.hotspotColor.value.getHex(), 0x043927);
  assert.equal(u.painScale.value, 0);
});

test('studio: a scored joint takes the pain colour it is given', () => {
  const { sk, u } = skeletonWith(true);
  sk.setJointPain('LeftKnee', 7, new THREE.Color(0xff5056));
  assert.equal(u.hotspotColor.value.getHex(), 0xff5056);
  assert.equal(u.painScale.value, 7);
});

test("the caller's Color object is never kept or changed", () => {
  const { sk, u } = skeletonWith(true);
  const given = new THREE.Color(0xff5056);
  sk.setJointPain('LeftKnee', 7, given);
  sk.setJointPain('LeftKnee', 0, given);          // rest copy must not write into `given`
  assert.equal(given.getHex(), 0xff5056);
  assert.notEqual(u.hotspotColor.value, given);
});

test('dark scene (not studio): the colour passed in is used as before, even at zero', () => {
  const { sk, u } = skeletonWith(false);
  sk.setJointPain('LeftKnee', 0, new THREE.Color(0x00aaff));
  assert.equal(u.hotspotColor.value.getHex(), 0x00aaff);
});

test('an unknown joint is ignored', () => {
  const { sk } = skeletonWith(true);
  assert.doesNotThrow(() => sk.setJointPain('Nope', 5, new THREE.Color(0xffffff)));
});

test('the bus lets a listener be added and removed with the same function (BodyCanvas relies on it)', () => {
  let n = 0;
  const h = () => { n += 1; };
  bus.addEventListener('joint:deselect', h);
  bus.emit('joint:deselect', { jointKey: 'LeftKnee' });
  bus.removeEventListener('joint:deselect', h);
  bus.emit('joint:deselect', { jointKey: 'LeftKnee' });
  assert.equal(n, 1);
});
