import * as THREE from 'three';

export const STADIUM_PALETTE = Object.freeze({
  sky: 0xB9DDF2,
  haze: 0xD4E5EC,
  grassLight: 0x75A84A,
  grassDark: 0x568735,
  line: 0xFFFFFF,
  standLow: 0x7C8993,
  standHigh: 0xACB7BF,
  tower: 0x677780,
  towerLight: 0xFFF4D6,
  sun: 0xFFF1DA,
});

export const STADIUM_MOVING_PERIOD_M = 10;
export const STADIUM_STRIPE_M = 5;

// Coverage includes the camera's far plane, its orbit and a full moving period.
const GROUND_HALF_LENGTH_M = 80;
const GROUND_WIDTH_M = 160;

function surfaceMaterial(color) {
  return new THREE.MeshLambertMaterial({ color: new THREE.Color(color) });
}

function addGrass(moving) {
  const geometry = new THREE.PlaneGeometry(GROUND_WIDTH_M, STADIUM_STRIPE_M);
  const count = GROUND_HALF_LENGTH_M * 2 / STADIUM_MOVING_PERIOD_M;
  const matrix = new THREE.Matrix4();
  [STADIUM_PALETTE.grassLight, STADIUM_PALETTE.grassDark].forEach((color, tone) => {
    const grass = new THREE.InstancedMesh(geometry, surfaceMaterial(color), count);
    grass.userData.role = 'grass';
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.02;
    for (let index = 0; index < count; index += 1) {
      const z = -GROUND_HALF_LENGTH_M + index * STADIUM_MOVING_PERIOD_M
        + (tone + 0.5) * STADIUM_STRIPE_M;
      // The plane's local negative Y becomes world positive Z.
      grass.setMatrixAt(index, matrix.makeTranslation(0, -z, 0));
    }
    grass.instanceMatrix.needsUpdate = true;
    moving.add(grass);
  });
}

function addLines(moving, stationary) {
  const material = surfaceMaterial(STADIUM_PALETTE.line);
  const count = GROUND_HALF_LENGTH_M * 2 / STADIUM_MOVING_PERIOD_M + 1;
  const transverse = new THREE.InstancedMesh(new THREE.PlaneGeometry(3, 0.08), material, count);
  transverse.rotation.x = -Math.PI / 2;
  transverse.position.y = -0.01;
  const matrix = new THREE.Matrix4();
  for (let index = 0; index < count; index += 1) {
    const z = -GROUND_HALF_LENGTH_M + index * STADIUM_MOVING_PERIOD_M;
    transverse.setMatrixAt(index, matrix.makeTranslation(0, -z, 0));
  }
  transverse.instanceMatrix.needsUpdate = true;
  moving.add(transverse);

  const geometry = new THREE.PlaneGeometry(0.08, GROUND_HALF_LENGTH_M * 2);
  for (const x of [-1.5, 1.5]) {
    const lane = new THREE.Mesh(geometry, material);
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(x, -0.009, 0);
    stationary.add(lane);
  }
}

function addStructures(stationary, lowPower) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const materials = [STADIUM_PALETTE.standLow, STADIUM_PALETTE.standHigh].map(surfaceMaterial);
  const addBox = (material, role, x, y, z, width, height, depth) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.role = role;
    mesh.position.set(x, y, z);
    mesh.scale.set(width, height, depth);
    stationary.add(mesh);
  };

  const tiers = lowPower ? 2 : 3;
  for (let tier = 0; tier < tiers; tier += 1) {
    const height = (tier + 1) * 1.2;
    const material = materials[tier % materials.length];
    for (const side of [-1, 1]) {
      addBox(material, 'stand', side * (18 + tier * 2), height / 2, 0, 2, height, 60);
      // Two adjoining halves form each tier across the far end.
      addBox(material, 'stand', side * 12, height / 2, 32 + tier * 2, 24, height, 2);
    }
  }

  if (lowPower) return;
  const mastMaterial = surfaceMaterial(STADIUM_PALETTE.tower);
  const headMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(STADIUM_PALETTE.towerLight) });
  for (const x of [-25, 25]) {
    for (const z of [-26, 26]) {
      addBox(mastMaterial, 'tower', x, 7, z, 0.35, 14, 0.35);
      addBox(headMaterial, 'tower-light', x, 14, z, 2.4, 1.2, 0.5);
    }
  }
}

export class StadiumEnvironment {
  constructor(bodyCanvas, { lowPower = false } = {}) {
    this._scene = bodyCanvas.scene;
    this._background = this._scene.background;
    this._fog = this._scene.fog;
    this._groundGlow = bodyCanvas._groundGlow;
    this._groundGlowVisible = this._groundGlow?.visible;
    this._disposed = false;

    this.group = new THREE.Group();
    this.group.name = 'stadium-environment';
    this.moving = new THREE.Group();
    this.moving.name = 'stadium-moving';
    const stationary = new THREE.Group();
    stationary.name = 'stadium-static';
    this.group.add(this.moving, stationary);
    addGrass(this.moving);
    addLines(this.moving, stationary);
    addStructures(stationary, lowPower);
    this._scene.add(this.group);

    const sun = new THREE.DirectionalLight(new THREE.Color(STADIUM_PALETTE.sun), 2);
    sun.position.set(-15, 25, 10);
    const hemisphere = new THREE.HemisphereLight(
      new THREE.Color(STADIUM_PALETTE.sky), new THREE.Color(STADIUM_PALETTE.grassDark), 1.5,
    );
    this._lights = [sun, hemisphere];
    for (const light of this._lights) {
      light.userData.stadium = true;
      light.castShadow = false;
      this._scene.add(light);
    }
    this._scene.background = new THREE.Color(STADIUM_PALETTE.sky);
    this._scene.fog = new THREE.FogExp2(new THREE.Color(STADIUM_PALETTE.haze), 0.012);
    if (this._groundGlow) this._groundGlow.visible = false;
  }

  setDistance(distance_m) {
    if (typeof distance_m !== 'number' || !Number.isFinite(distance_m)) return;
    const period = STADIUM_MOVING_PERIOD_M;
    this.moving.position.z = -(((distance_m % period) + period) % period);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._scene.remove(this.group, ...this._lights);
    this._scene.background = this._background;
    this._scene.fog = this._fog;
    if (this._groundGlow) this._groundGlow.visible = this._groundGlowVisible;

    const resources = new Set();
    this.group.traverse((object) => {
      if (object.isInstancedMesh) resources.add(object);
      if (object.geometry) resources.add(object.geometry);
      for (const material of [].concat(object.material ?? [])) {
        resources.add(material);
        for (const value of Object.values(material)) {
          if (value?.isTexture) resources.add(value);
        }
      }
    });
    resources.forEach((resource) => resource.dispose());
  }
}
