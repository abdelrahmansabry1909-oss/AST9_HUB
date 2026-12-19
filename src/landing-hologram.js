// src/landing-hologram.js
// Progressive enhancement for the landing page's Movement Intelligence section.
// Below 961px the page shows a flat SVG figure; this swaps in the real 3D
// skeleton hologram (the same GLBSkeleton the app uses) once it is close to the
// viewport. The SVG stays in the page as the fallback and for landing.js, which
// still owns selection through the telemetry cards.
//
// Nothing heavy is imported up front: three.js and the 3.3 MB model load only
// when the figure is near the screen, on a capable and unmetered connection.
import { shouldLoadHologram, LANDING_JOINTS, STATE_PAIN, landingJointFor, skeletonKeyFor } from './landing/holoPolicy.js';

const stage = document.getElementById('holo-stage');
const narrow = window.matchMedia('(max-width: 960px)');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let started = false;
let hologram = null;      // { canvas } once ready
let visible = false;

function supportsWebgl2() {
  const probe = document.createElement('canvas');
  try {
    const gl = probe.getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

function eligible() {
  const link = navigator.connection || {};
  return shouldLoadHologram({
    saveData: !!link.saveData,
    effectiveType: link.effectiveType || '',
    webgl2: supportsWebgl2(),
    narrow: false,   // the figure below 960px is now the composed photo (css/landing-v2.css), so the 3D skeleton is not downloaded
  });
}

// The scene background has to match the page it sits on, or the canvas shows
// as a box. Walk up to the first opaque ancestor.
function pageBackground(el) {
  for (let node = el; node; node = node.parentElement) {
    const bg = getComputedStyle(node).backgroundColor;
    const alpha = bg.startsWith('rgba') ? parseFloat(bg.split(',')[3]) : 1;
    if (bg && bg !== 'transparent' && alpha > 0.9) return bg;
  }
  return '#040A14';
}

function stateColors(THREE) {
  const css = getComputedStyle(document.documentElement);
  const pick = (name, fallback) => new THREE.Color(css.getPropertyValue(name).trim() || fallback);
  return { normal: pick('--green', '#43D39B'), attention: pick('--amber', '#F5B944'), flagged: pick('--red', '#F2555A') };
}

// The app's bone shader is blue-grey. On the landing page the figure should read
// as the emerald hologram in the photo above 960px, so tint it from the page's own
// green token rather than introducing a colour.
function tintBones(skeleton, green, THREE) {
  const u = skeleton._boneMat && skeleton._boneMat.uniforms;
  if (!u) return;
  u.baseColor.value.copy(green).multiplyScalar(0.55);
  u.deepColor.value.copy(green).multiplyScalar(0.1);
  u.rimColor.value.copy(green).lerp(new THREE.Color(0xffffff), 0.6);
}

// A camera-facing marker only glows at its edge, so at rest it reads dark. Hold a
// base glow on all four; the BodyCanvas hover value (0.6) matches, so hovering
// does not change it.
const MARKER_GLOW = 0.6;
function lightMarkers(skeleton) {
  Object.values(LANDING_JOINTS).forEach(({ skeletonKey }) => skeleton.highlightJoint(skeletonKey, MARKER_GLOW));
}

async function start() {
  if (started) return;
  started = true;

  const host = document.createElement('div');
  host.className = 'holo-3d';
  host.setAttribute('role', 'img');
  host.setAttribute('aria-label', 'Interactive 3D skeleton showing four measured regions: cervical spine, left shoulder, left hip and right knee. The cards beside it hold the same readings.');
  stage.appendChild(host);

  try {
    const [THREE, { BodyCanvas }, { GLBSkeleton }, { bus }] = await Promise.all([
      import('three'),
      import('./neucore/core/BodyCanvas.js'),
      import('./neucore/skeleton/GLBSkeleton.js'),
      import('./neucore/core/JointBus.js'),
    ]);

    const canvas = new BodyCanvas(host);
    const bg = pageBackground(stage);
    canvas.scene.background = new THREE.Color(bg);
    canvas.scene.fog.color.set(bg);

    // A marketing page: no wheel zoom (it would hijack scrolling), no camera
    // dive on click, and a vertical swipe on the canvas must still scroll.
    canvas.controls.enableZoom = false;
    canvas._zoomToJoint = () => {};
    canvas.renderer.domElement.style.touchAction = 'pan-y';
    if (reduceMotion.matches) { canvas.holdAutoRotate = true; canvas.controls.autoRotate = false; }

    // The app frames a wide viewport; this stage is a portrait column. Move in so
    // the figure fills it, and shrink the floor glow to a halo around the feet.
    canvas.camera.position.set(0.35, 0.95, 2.8);
    canvas.controls.target.set(0, 0.82, 0);
    canvas.controls.update();
    canvas._groundGlow.scale.setScalar(0.45);

    const skeleton = new GLBSkeleton(canvas.scene);
    await skeleton.build();
    canvas._skeleton = skeleton;

    // Only the four regions this section reports get a hotspot.
    const keep = new Set(Object.values(LANDING_JOINTS).map((j) => j.skeletonKey));
    [...skeleton.jointMeshes.keys()].forEach((key) => {
      if (keep.has(key)) return;
      skeleton.jointMeshes.get(key).removeFromParent();
      skeleton.jointMeshes.delete(key);
    });
    const colors = stateColors(THREE);
    Object.values(LANDING_JOINTS).forEach(({ skeletonKey, state }) => {
      skeleton.setJointPain(skeletonKey, STATE_PAIN[state], colors[state]);
      skeleton.jointMeshes.get(skeletonKey).scale.setScalar(1.5);   // a tappable size on a phone
    });
    tintBones(skeleton, colors.normal, THREE);
    lightMarkers(skeleton);

    wireSelection({ canvas, skeleton, bus });
    hologram = { canvas };
    if (!visible || !narrow.matches) canvas.pause();

    host.classList.add('is-ready');
    window.setTimeout(() => stage.classList.add('holo--3d'), reduceMotion.matches ? 0 : 450);
  } catch (err) {
    console.warn('3D hologram unavailable, keeping the flat figure:', err && err.message);
    host.remove();
  }
}

// landing.js owns selection through the telemetry cards. A click on a 3D hotspot
// clicks the matching card; selecting a card dims the skeleton to that joint.
function wireSelection({ canvas, skeleton, bus }) {
  const card = (landingJoint) => document.querySelector(`#joint-list [data-joint="${landingJoint}"]`);
  let selected = null;

  bus.on('joint:select', ({ jointKey }) => {
    const joint = landingJointFor(jointKey);
    if (joint) card(joint)?.click();
  });
  bus.on('joint:deselect', ({ jointKey }) => {
    const joint = landingJointFor(jointKey);
    if (joint) card(joint)?.click();
  });

  const sync = (joint, on) => {
    const key = skeletonKeyFor(joint);
    if (on) {
      selected = joint;
      canvas._activeKey = key;
      skeleton.dimAllExcept(key);
      canvas.controls.autoRotate = false;
    } else if (selected === joint) {
      selected = null;
      canvas._activeKey = null;
      skeleton.resetAllOpacity();
      lightMarkers(skeleton);
      if (!canvas.holdAutoRotate) canvas.controls.autoRotate = true;
    }
  };

  Object.keys(LANDING_JOINTS).forEach((joint) => {
    const el = card(joint);
    if (!el) return;
    new MutationObserver(() => sync(joint, el.classList.contains('is-selected')))
      .observe(el, { attributes: true, attributeFilter: ['class'] });
  });
}

function onVisibility(entries) {
  visible = entries.some((e) => e.isIntersecting);
  if (visible && !started && eligible()) { start(); return; }
  if (!hologram) return;
  if (visible && narrow.matches) hologram.canvas.resume(); else hologram.canvas.pause();
}

if (stage && 'IntersectionObserver' in window) {
  new IntersectionObserver(onVisibility, { rootMargin: '300px 0px' }).observe(stage);
  narrow.addEventListener('change', () => onVisibility([{ isIntersecting: visible }]));
}
