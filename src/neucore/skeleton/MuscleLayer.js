// src/neucore/skeleton/MuscleLayer.js
// Whole-body muscles and fascia sheets (ecorché muscle build, stages 1-6) shown with the skeleton.
// public/models/body_muscles.glb holds the static muscle/fascia meshes (SM_<NAME>_L / _R) sharing one fibre-grain
// material, plus a copy of the bones, which are dropped here because GLBSkeleton owns the bones.
// The muscle file was exported in the same world frame as ecorche_humanoid.glb, so applying the skeleton model's
// own scale/position/rotation lines the muscles up with the bones.
// Illustrative geometry (see docs/STAGE1_REPORT.md in the ecorché platform): shapes and sizes are conventions.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const MUSCLE_URL = `${import.meta.env?.BASE_URL ?? '/'}models/body_muscles.glb`;
const RIM_COLOR  = 0x67E8F9;   // same cyan fresnel rim as GLBSkeleton's body-surface material

export const isMuscleMesh = (name) => /^SM_/.test(name || '');

export class MuscleLayer {
  // parent: the group GLBSkeleton adds its model to; skeletonModel: that model (its transform is copied).
  constructor(parent, skeletonModel) {
    this._parent = parent;
    this._skeletonModel = skeletonModel;
    this._group = null;
    this.visible = true;
  }

  load() {
    return new Promise((resolve, reject) => {
      new GLTFLoader().load(MUSCLE_URL, (gltf) => resolve(this.adopt(gltf)), undefined, reject);
    });
  }

  // Keep only the muscle meshes, give them the skeleton's transform and add them under the parent.
  adopt(gltf) {
    const group = new THREE.Group();
    group.name = 'MuscleLayer';
    group.position.copy(this._skeletonModel.position);
    group.quaternion.copy(this._skeletonModel.quaternion);
    group.scale.copy(this._skeletonModel.scale);
    const keep = [];
    gltf.scene.traverse((o) => { if (o.isMesh && isMuscleMesh(o.name)) keep.push(o); });
    gltf.scene.updateMatrixWorld(true);
    keep.forEach((m) => {
      m.matrix.copy(m.matrixWorld).decompose(m.position, m.quaternion, m.scale);   // bake the file's node transforms in, then re-parent flat
      m.removeFromParent();
      m.raycast = () => {};            // muscles must not steal the skeleton's hover/click picking
      m.castShadow = m.receiveShadow = false;
      m.renderOrder = 2;
      group.add(m);
    });
    // one styled material per kind in the file (muscle fibre, fascia, tissue) - each is shared by all its meshes
    this._materials = new Map();
    keep.forEach((m) => {
      if (!this._materials.has(m.material)) this._materials.set(m.material, this._styleMaterial(m.material));
      m.material = this._materials.get(m.material);
    });
    this._group = group;
    group.visible = this.visible;
    this._parent.add(group);
    return this;
  }

  // Keeps the file's textures and adds the skeleton's cyan fresnel rim.
  _styleMaterial(mat) {
    if (!mat.map) return mat;   // tissue and fascia stay flat: no rim glow, so they never read as outlined bone
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uRimColor = { value: new THREE.Color(RIM_COLOR) };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;')
        .replace('#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\n' +
          '{\n' +
          '  float _rim = pow(1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0), 2.8);\n' +
          '  totalEmissiveRadiance += uRimColor * _rim * 0.45;\n' +
          '}');
    };
    return mat;
  }

  setVisible(on) {
    this.visible = !!on;
    if (this._group) this._group.visible = this.visible;
  }

  dispose() {
    if (!this._group) return;
    this._group.traverse((o) => { if (o.isMesh) o.geometry?.dispose(); });
    this._materials.forEach((mat) => { mat.map?.dispose(); mat.normalMap?.dispose(); mat.dispose(); });
    this._group.removeFromParent();
    this._group = null;
  }
}
