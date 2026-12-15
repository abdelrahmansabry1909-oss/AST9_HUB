import * as THREE from 'three';
import { BodyCanvas } from '../core/BodyCanvas.js';
import { GLBSkeleton } from '../skeleton/GLBSkeleton.js';
import { LocomotionScene } from './LocomotionScene.js';
import { StadiumEnvironment } from './StadiumEnvironment.js';
import { deriveSprintSegments } from './SprintMetrics.js';
import {
  SPRINT_TEST_KEYS, latestSprintResults, sprintLegCycle, sprintStartText,
  sprintSegmentOptions, sprintTableRows, sprintPlaybackLabels, sprintRejectionText, trunkTurnFor,
} from './sprintViewHelpers.js';
import sprintKinematics from '../../../docs/data/sprint_kinematics.json' with { type: 'json' };

const DEG = Math.PI / 180;

function element(tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function segmentTable(segments) {
  const wrap = element('div', 'table-wrap');
  const table = element('table', '');
  const heading = table.createTHead().insertRow();
  ['Segment', 'Distance (m)', 'Time (s)', 'Speed (m/s)', ''].forEach((label) => {
    const cell = element('th', '', label);
    cell.scope = 'col';
    heading.append(cell);
  });
  const body = table.createTBody();
  sprintTableRows(segments).forEach((row) => {
    const tr = body.insertRow();
    Object.values(row).forEach((text) => { tr.insertCell().textContent = text; });
  });
  wrap.append(table);
  return wrap;
}

function playbackControls(segments) {
  const controls = element('div', 'form-group');
  const label = element('label', 'form-label', 'Segment');
  const select = element('select', 'form-input');
  sprintSegmentOptions(segments).forEach(({ value, label: text }) => {
    const option = element('option', '', text);
    option.value = value;
    select.append(option);
  });
  label.append(select);
  const labels = sprintPlaybackLabels('stopped');
  const play = element('button', 'btn btn-primary', labels.button);
  play.type = 'button';
  play.disabled = true;
  const notice = element('p', '', labels.illustration);
  controls.append(label, play, notice, element('p', '', sprintStartText(sprintKinematics)));
  return { controls, select, play, notice };
}

function createSourcedLegPose(skeleton) {
  const cycle = sprintLegCycle(sprintKinematics);
  const { L, R } = skeleton.getGaitBones();
  const bind = new Map();
  for (const side of [L, R]) {
    Object.values(side).forEach((bone) => {
      if (bone) bind.set(bone, bone.quaternion.clone());
    });
  }
  const rotation = new THREE.Quaternion();
  const axis = new THREE.Vector3(1, 0, 0);
  const floorBox = new THREE.Box3();
  const flex = (bone, angle) => {
    if (bone) bone.quaternion.copy(bind.get(bone)).multiply(rotation.setFromAxisAngle(axis, angle));
  };
  const arms = [L, R].map((side) => bindArm(skeleton, side));
  const trunk = bindTrunk(skeleton);
  const axial = trunk && bindAxial(skeleton);
  return (elapsed) => {
    const phase = elapsed * cycle.cycleHz;
    const trunkTurn = trunk ? trunkTurnFor(cycle.trunkAt(phase), trunk.sideView) : 0;
    trunk?.turn(trunkTurn);
    axial?.rest();
    [L, R].forEach((side, index) => {
      poseLeg(side, cycle.legAt(phase + index * cycle.oppositeLegOffset), cycle.rest, flex);
      arms[index]?.(cycle.armAt(phase + index * cycle.oppositeLegOffset), trunkTurn);
    });
    if (axial) {
      const angles = cycle.axialAt(phase);
      axial.turn(angles, () => trunk.turn(trunkTurn, axial.chestTurn(angles)));
    }
    // Clamp the whole posed foot geometry above the stadium plane, including toes.
    skeleton._root.position.y = 0;
    skeleton._root.updateMatrixWorld(true);
    floorBox.makeEmpty();
    for (const side of [L, R]) if (side.foot) floorBox.expandByObject(side.foot);
    skeleton._root.position.y = Math.max(0, 0.01 - floorBox.min.y);
  };
}

// The body's side-view frame at rest: lateral is the hip axis, forward points from the foot to
// its contact point.
function bodyFrame(skeleton) {
  skeleton._root.updateMatrixWorld(true);
  const { L, R } = skeleton.getGaitBones();
  const at = (object) => object.getWorldPosition(new THREE.Vector3());
  const lateral = at(R.thigh).sub(at(L.thigh)).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const forward = new THREE.Vector3().crossVectors(lateral, up).normalize();
  if (at(L.contact).sub(at(L.foot)).dot(forward) < 0) forward.negate();
  return { at, lateral, up, forward, hip: at(L.thigh).add(at(R.thigh)).multiplyScalar(0.5) };
}

// The study's trunk runs from the hip to the suprasternal notch: the top front of the rib cage
// on the midline. The rib cage and the lumbar spine (and their mirrored halves) turn as one
// piece about the lumbosacral joint, so the spine does not part from the sacrum; the pelvis and
// legs stay put, so the leg angles are unchanged.
function bindTrunk(skeleton) {
  const find = (name) => skeleton._gltfRoot.getObjectByName(name);
  const ribs = find('GEO-skeletionripcage');
  const lumbar = find('GEO-skeletionspine_lumbar_l5');
  if (!ribs?.geometry || !lumbar) return null;
  const { at, lateral, up, forward, hip } = bodyFrame(skeleton);
  const midline = at(ribs);
  const points = [];
  const position = ribs.geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const p = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(ribs.matrixWorld);
    if (Math.abs(p.clone().sub(midline).dot(lateral)) < 0.012) points.push(p);
  }
  const front = Math.max(...points.map((p) => p.dot(forward)));
  const notch = points.filter((p) => p.dot(forward) > front - 0.03)
    .reduce((top, p) => (p.dot(up) > top.dot(up) ? p : top));
  const pivot = at(lumbar);
  const sideView = (p) => [p.dot(forward), p.dot(up)];
  const tip = notch.clone().sub(pivot).applyAxisAngle(lateral, 0.1);
  const leanSign = Math.sign(tip.dot(forward) - notch.clone().sub(pivot).dot(forward));
  const pieces = [ribs, lumbar].flatMap((o) => [o, find(`${o.name}_mirror`)]).filter(Boolean).map((object) => {
    object.updateMatrix();
    const toParent = object.parent.matrixWorld.clone().invert();
    return {
      object,
      rest: object.matrix.clone(),
      pivot: pivot.clone().applyMatrix4(toParent),
      axis: lateral.clone().transformDirection(toParent),
      toParent: new THREE.Matrix4().extractRotation(toParent),
      sense: Math.sign(object.parent.matrixWorld.determinant()),
    };
  });
  const turnMatrix = new THREE.Matrix4();
  const shift = new THREE.Matrix4();
  const chestLocal = new THREE.Matrix4();
  return {
    sideView: { pivot: sideView(pivot), hip: sideView(hip), notch: sideView(notch) },
    // chest: an extra turn in the rest pose's world axes (see bindAxial), on top of the lean.
    turn(degrees, chest = null) {
      for (const { object, rest, pivot: p, axis, toParent, sense } of pieces) {
        turnMatrix.makeRotationAxis(axis, sense * leanSign * degrees * DEG);
        if (chest) {
          chestLocal.copy(toParent).multiply(chest).multiply(toParent.clone().invert());
          turnMatrix.premultiply(chestLocal);
        }
        shift.makeTranslation(p.x, p.y, p.z).multiply(turnMatrix)
          .multiply(new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)).multiply(rest);
        shift.decompose(object.position, object.quaternion, object.scale);
      }
    },
  };
}

// Pelvis and chest turn and side tilt, read off Nagahara's Figure 2 (late acceleration, about
// +/-2 deg). The pelvis (the model's root bone and its mirrored half) turns about the midpoint
// of the hip joints. The chest rides on the pelvis, so it adds only the thorax-minus-pelvis turn
// at the trunk pivot. The thighs and upper arms then get back their world orientation, so the
// sourced leg angles and the assumed arm angles are drawn unchanged. The head does the same
// (assumed, not measured): it keeps facing down the track and still pitches with the lean.
// Signs are found on the
// model: rotation positive moves the left hip forward, obliquity positive raises it.
function bindAxial(skeleton) {
  const { pelvis: hip, L, R } = skeleton.getGaitBones();
  if (!hip?.parent) return null;
  const { at, up, forward } = bodyFrame(skeleton);
  const centre = at(L.thigh).add(at(R.thigh)).multiplyScalar(0.5);
  const left = at(L.thigh).sub(centre);
  const sign = (axis, probe) => Math.sign(left.clone().applyAxisAngle(axis, 0.1).dot(probe) - left.dot(probe));
  const [rotationSign, obliquitySign] = [sign(up, forward), sign(forward, up)];
  const worldTurn = (rotation, obliquity) => new THREE.Matrix4()
    .makeRotationAxis(up, rotationSign * rotation * DEG)
    .multiply(new THREE.Matrix4().makeRotationAxis(forward, obliquitySign * obliquity * DEG));
  const toParent = hip.parent.matrixWorld.clone().invert();
  const parentRotation = new THREE.Matrix4().extractRotation(toParent);
  const centreLocal = centre.clone().applyMatrix4(toParent);
  const pelvisPieces = [hip, hip.parent.getObjectByName(`${hip.name}_mirror`)].filter(Boolean)
    .map((object) => ({ object, position: object.position.clone(), quaternion: object.quaternion.clone() }));
  const head = skeleton._gltfRoot.getObjectByName('GEO-skeletionskull');
  const kept = [L.thigh, R.thigh, L.arm, R.arm, head].filter(Boolean);
  const keptRest = kept.map((bone) => bone.quaternion.clone());
  const turnLocal = new THREE.Quaternion();
  const parentBefore = new Map();
  const parentChange = new THREE.Matrix4();
  const undo = new THREE.Quaternion();
  return {
    rest() {
      for (const { object, position, quaternion } of pelvisPieces) {
        object.position.copy(position);
        object.quaternion.copy(quaternion);
      }
      // turn() keeps the orientation these bones have when it starts; start them from rest, or
      // the head (which nothing else poses) would carry the last frame's turn on.
      kept.forEach((bone, i) => bone.quaternion.copy(keptRest[i]));
    },
    chestTurn(angles) {
      return worldTurn(angles.thorax_rotation - angles.pelvis_rotation, angles.thorax_obliquity - angles.pelvis_obliquity);
    },
    // Called with the pelvis at rest and the limbs posed; turnChest re-turns the trunk pieces.
    turn(angles, turnChest) {
      skeleton._root.updateMatrixWorld(true);
      for (const bone of kept) parentBefore.set(bone, bone.parent.matrixWorld.clone());
      const pelvis = worldTurn(angles.pelvis_rotation, angles.pelvis_obliquity);
      turnLocal.setFromRotationMatrix(parentRotation.clone().multiply(pelvis).multiply(parentRotation.clone().invert()));
      for (const { object, position, quaternion } of pelvisPieces) {
        object.quaternion.copy(quaternion).premultiply(turnLocal);
        object.position.copy(position).sub(centreLocal).applyQuaternion(turnLocal).add(centreLocal);
      }
      turnChest();
      skeleton._root.updateMatrixWorld(true);
      // Undo the parent's turn on the bone's own rotation. The change is a pure rotation even
      // under a mirrored parent (the right side), so no matrix is decomposed and the bone's
      // position, which rides with the parent, is left alone.
      for (const bone of kept) {
        parentChange.copy(bone.parent.matrixWorld).invert().multiply(parentBefore.get(bone));
        bone.quaternion.premultiply(undo.setFromRotationMatrix(parentChange.extractRotation(parentChange)));
      }
    },
  };
}

// The arm bones' local axes are not the legs', so each arm is turned about the body's
// side-to-side axis (the hip axis) in world space. Turning about that axis changes the
// side-view angle by exactly the turn, whatever the arm's sideways tilt. Rest angles are read
// from the loaded model, because GLBSkeleton lowers the arms after load.
function bindArm(skeleton, side) {
  const hand = side.forearm && skeleton._gltfRoot.getObjectByName(side.forearm.name.replace('arm_radius', 'hand_center'));
  if (!side.arm || !side.forearm || !hand) return null;
  const { at, lateral, up, forward } = bodyFrame(skeleton);
  // Side-view angle from straight down, positive when the far end is forward.
  const sideAngle = (from, to) => {
    const v = at(to).sub(at(from));
    return Math.atan2(v.dot(forward), -v.dot(up)) / DEG;
  };
  const forwardSign = Math.sign(up.clone().negate().applyAxisAngle(lateral, 0.1).dot(forward));
  const restUpper = sideAngle(side.arm, side.forearm);
  const restForearm = sideAngle(side.forearm, hand);
  // A turn multiplied onto bone.quaternion acts in the frame parent.matrixWorld x rotation.
  // The right scapula is mirrored (scale -1), so take the axis through that full matrix and
  // reverse the turn wherever the frame is mirrored.
  const bones = [side.arm, side.forearm, side.ulna].filter(Boolean).map((bone) => {
    const frame = new THREE.Matrix4().makeRotationFromQuaternion(bone.quaternion).premultiply(bone.parent.matrixWorld);
    return {
      bone,
      bind: bone.quaternion.clone(),
      axis: lateral.clone().transformDirection(frame.clone().invert()),
      sense: Math.sign(frame.determinant()),
    };
  });
  const turn = new THREE.Quaternion();
  const set = ({ bone, bind, axis, sense }, degrees) => {
    bone.quaternion.copy(bind).multiply(turn.setFromAxisAngle(axis, sense * forwardSign * degrees * DEG));
  };
  // The arms ride on the rib cage: tipping the trunk forward by trunkTurn swings them back by
  // the same amount, so it is added back to keep the arm angles as drawn.
  return ({ upper, forearm }, trunkTurn) => {
    const shoulder = upper - restUpper + trunkTurn;
    const [humerus, ...lower] = bones;
    set(humerus, shoulder);
    lower.forEach((entry) => set(entry, (forearm - restForearm + trunkTurn) - shoulder));
  };
}

// Rotation signs match MovementSimulator's map for this model: thigh forward is a negative
// X rotation, knee flexion positive, ankle dorsiflexion negative.
function poseLeg(side, leg, rest, flex) {
  flex(side.thigh, -(leg.thigh - rest.thigh) * DEG);
  flex(side.shank, (rest.knee - leg.knee) * DEG);
  flex(side.foot, (leg.ankle - rest.ankle) * DEG);
}

async function readSprintResults(clientId) {
  // Read each key separately so a long history for one key cannot crowd out another.
  const reads = await Promise.all(SPRINT_TEST_KEYS.map((key) => window.sb
    .from('athlete_test_results').select('test_key, raw_value, unit, assessed_at')
    .eq('client_id', clientId).eq('test_key', key)
    .order('assessed_at', { ascending: false, nullsFirst: false }).limit(2)));
  const failed = reads.find((read) => read.error);
  if (failed) throw failed.error;
  return latestSprintResults(reads.flatMap((read) => read.data || []));
}

class SprintView {
  constructor(container) {
    this.container = container;
    this.revision = 0;
    this.disposed = false;
    this.stopOnHide = () => { if (document.hidden) this.stop(); };
    document.addEventListener('visibilitychange', this.stopOnHide);
    this.visibility = new MutationObserver(() => {
      if (!container.getClientRects().length) this.dispose();
    });
    for (let ancestor = container; ancestor; ancestor = ancestor.parentElement) {
      this.visibility.observe(ancestor, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    }
  }

  async setClient(clientId) {
    if (this.disposed) return;
    const revision = ++this.revision;
    this.releaseScene();
    this.container.replaceChildren();
    if (!window.Auth?.isAdminOrCoach()) return;
    if (!clientId) return this.showMessage('Select a client to view sprint times');
    this.showMessage('Loading sprint times...');
    try {
      const results = await readSprintResults(clientId);
      if (revision !== this.revision) return;
      this.renderMetrics(deriveSprintSegments(results), revision);
    } catch (error) {
      if (revision !== this.revision) return;
      console.error('[SprintView] sprint times unavailable:', error);
      this.container.replaceChildren();
      this.showMessage('Sprint times could not be loaded or access was denied.');
    }
  }

  showMessage(message) {
    this.container.append(element('p', 'empty-state', message));
  }

  renderMetrics({ segments, rejected }, revision) {
    this.container.replaceChildren();
    rejected.forEach((rejection) => this.container.append(element('p', '', sprintRejectionText(rejection))));
    if (!segments.length) return this.showMessage('No sprint times recorded for this client');
    const layout = element('div', 'grid-2');
    const metrics = element('div', 'card glass-card');
    this.ui = playbackControls(segments);
    metrics.append(segmentTable(segments), this.ui.controls);
    const sceneCard = element('div', 'card glass-card');
    const viewport = element('div', '');
    viewport.style.cssText = 'height:360px;position:relative;overflow:hidden';
    sceneCard.append(viewport);
    layout.append(metrics, sceneCard);
    this.container.append(layout);
    this.ui.play.onclick = () => this.play(segments.find((segment) => segment.id === this.ui.select.value));
    this.ui.select.onchange = () => this.stop();
    void this.loadScene(viewport, revision);
  }

  prepareScene(viewport) {
    const canvas = this.canvas = new BodyCanvas(viewport);
    canvas.holdAutoRotate = true;
    canvas.controls.autoRotate = false;
    this.environment = new StadiumEnvironment(canvas, { lowPower: canvas._lowPower });
    this.scene = new LocomotionScene(canvas, { environment: this.environment });
    const loading = element('p', 'nc-skeleton-loader', 'Loading anatomy...');
    loading.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;z-index:2;pointer-events:none';
    viewport.append(loading);
    return loading;
  }

  async loadScene(viewport, revision) {
    if (!BodyCanvas.isSupported()) {
      viewport.append(element('p', 'empty-state', "3D view isn't available on this device"));
      return;
    }
    let skeleton;
    try {
      const loading = this.prepareScene(viewport);
      skeleton = new GLBSkeleton(this.canvas.scene);
      skeleton._idleFloat = false;
      await skeleton.build();
      if (revision !== this.revision) { skeleton.destroy(); return; }
      loading.remove();
      this.skeleton = skeleton;
      skeleton.setSkinVisible(false);
      skeleton.setHotspotsVisible(false);
      this.pose = createSourcedLegPose(skeleton);
      this.pose(0);
      this.ui.play.disabled = false;
    } catch (error) {
      skeleton?.destroy();
      if (revision !== this.revision) return;
      console.error('[SprintView] anatomy unavailable:', error);
      this.releaseScene();
      viewport.replaceChildren(element('p', 'empty-state', '3D anatomy failed to load'));
    }
  }

  play(segment) {
    if (this.scene.isPlaying) { this.stop(); return; }
    this.ui.notice.textContent = sprintPlaybackLabels('playing').illustration;
    this.ui.play.textContent = sprintPlaybackLabels('playing').button;
    let elapsed = 0;
    this.removePoseFrame = this.canvas.addFrameCallback((dt) => {
      elapsed += dt;
      this.pose(elapsed);
    });
    this.scene.play({ ...segment, onComplete: () => this.stop() });
  }

  stop() {
    this.removePoseFrame?.();
    this.removePoseFrame = null;
    this.scene?.stop();
    if (this.ui) {
      this.ui.play.textContent = sprintPlaybackLabels('stopped').button;
    }
  }

  releaseScene() {
    this.stop();
    this.scene?.dispose();
    this.environment?.dispose();
    this.skeleton?.destroy();
    this.canvas?.destroy();
    this.scene = this.environment = this.skeleton = this.canvas = this.pose = null;
    this.ui = null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    ++this.revision;
    this.releaseScene();
    this.visibility.disconnect();
    document.removeEventListener('visibilitychange', this.stopOnHide);
    this.container.replaceChildren();
  }
}

export function mountSprintView(container, { clientId }) {
  const view = new SprintView(container);
  void view.setClient(clientId);
  return { setClient: (id) => view.setClient(id), dispose: () => view.dispose() };
}
