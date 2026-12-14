import * as THREE from 'three';
import { NEUCORE_PALETTE } from '../core/MaterialFactory.js';

export const LOCOMOTION_MARKER_SPACING_M = 1;
export const LOCOMOTION_MAX_FRAME_SECONDS = 0.1;

// Toes extend toward +Z in SkeletonBuilder; the walking root keeps zero Y rotation.
const FIGURE_FACING_Z = 1;

function isPositiveFinite(number) {
  return Number.isFinite(number) && number > 0;
}

export function advanceLocomotion(state, dtSeconds, speedMs, targetDistanceM) {
  if (state.done || !isPositiveFinite(speedMs)
    || !Number.isFinite(dtSeconds) || dtSeconds < 0) return state;

  const dt = Math.min(dtSeconds, LOCOMOTION_MAX_FRAME_SECONDS);
  const remaining = isPositiveFinite(targetDistanceM)
    ? Math.max(0, targetDistanceM - state.distance_m) : Infinity;
  const done = remaining / speedMs <= dt;
  const elapsed = done ? remaining / speedMs : dt;
  return {
    distance_m: done ? targetDistanceM : state.distance_m + speedMs * elapsed,
    elapsed_s: state.elapsed_s + elapsed,
    done,
  };
}

export function markerOffset(distance_m, spacing_m) {
  return ((distance_m % spacing_m) + spacing_m) % spacing_m;
}

function createGround() {
  const points = [];
  // Ends stay beyond the camera's 50 m far plane, including its 8 m orbit range.
  for (let index = -60; index <= 60; index += 1) {
    const z = index * LOCOMOTION_MARKER_SPACING_M;
    points.push(new THREE.Vector3(-1.5, 0, z), new THREE.Vector3(1.5, 0, z));
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color: NEUCORE_PALETTE.boneBase,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    fog: true,
  });
  const ground = new THREE.Group();
  ground.name = 'locomotion-ground';
  ground.add(new THREE.LineSegments(geometry, material));
  return ground;
}

export class LocomotionScene {
  constructor(bodyCanvas, options = {}) {
    this._bodyCanvas = bodyCanvas;
    this._environment = options.environment;
    this._ground = createGround();
    if (this._environment) this._ground.visible = false;
    this._removeFrameCallback = null;
    this._savedAutoRotate = undefined;
    this._disposed = false;
    this._resetProgress();
    bodyCanvas.scene.add(this._ground);
  }

  get distance_m() { return this._state.distance_m; }
  get elapsed_s() { return this._state.elapsed_s; }
  get isPlaying() { return this._removeFrameCallback !== null; }

  play({ distance_m, speed_ms, onComplete }) {
    if (this._disposed || !isPositiveFinite(speed_ms)
      || (distance_m !== undefined && !isPositiveFinite(distance_m))) return false;

    if (!this.isPlaying) this._savedAutoRotate = this._bodyCanvas.controls.autoRotate;
    this._removeFrameCallback?.();
    this._resetProgress();
    this._bodyCanvas.controls.autoRotate = false;
    this._removeFrameCallback = this._bodyCanvas.addFrameCallback((dt) => {
      this._advanceFrame(dt, speed_ms, distance_m, onComplete);
    });
    return true;
  }

  _advanceFrame(dt, speedMs, targetDistanceM, onComplete) {
    if (!this.isPlaying) return;
    this._state = advanceLocomotion(this._state, dt, speedMs, targetDistanceM);
    this._environment?.setDistance(this.distance_m);
    this._ground.position.z = -FIGURE_FACING_Z
      * markerOffset(this.distance_m, LOCOMOTION_MARKER_SPACING_M);
    if (this._state.done) {
      this.stop();
      if (typeof onComplete === 'function') onComplete();
    }
  }

  stop() {
    if (!this.isPlaying) return;
    this._removeFrameCallback();
    this._removeFrameCallback = null;
    this._bodyCanvas.controls.autoRotate = this._savedAutoRotate;
    this._savedAutoRotate = undefined;
  }

  _resetProgress() {
    this._state = { distance_m: 0, elapsed_s: 0, done: false };
    this._ground.position.z = 0;
  }

  reset() {
    this.stop();
    this._resetProgress();
  }

  dispose() {
    if (this._disposed) return;
    this.stop();
    this._disposed = true;
    this._bodyCanvas.scene.remove(this._ground);
    const resources = new Set();
    this._ground.traverse((object) => {
      if (object.geometry) resources.add(object.geometry);
      if (object.material) resources.add(object.material);
    });
    resources.forEach((resource) => resource.dispose());
  }
}
