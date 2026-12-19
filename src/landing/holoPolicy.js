// src/landing/holoPolicy.js
// Pure rules for the landing page's 3D skeleton hologram. No DOM, no three.js,
// so they can be unit-tested and so the heavy modules are only imported once
// these rules say yes.

// The four regions the Movement Intelligence section reports, in landing
// vocabulary, mapped to the real skeleton's hotspot keys and clinical state.
// Left/right follow the telemetry cards: "L Shoulder", "L Hip", "R Knee".
export const LANDING_JOINTS = Object.freeze({
  cervical: { skeletonKey: 'CervicalSpine', state: 'normal' },
  shoulder: { skeletonKey: 'LeftShoulder', state: 'attention' },
  hip:      { skeletonKey: 'LeftHip',      state: 'flagged' },
  knee:     { skeletonKey: 'RightKnee',    state: 'normal' },
});

// painScale is the shader's 0-10 intensity: how bright the hotspot reads.
export const STATE_PAIN = Object.freeze({ normal: 4, attention: 6, flagged: 9 });

const SLOW_LINKS = new Set(['slow-2g', '2g', '3g']);

// The model is ~3.3 MB plus the 3D library, so it is skipped on data-saver
// and slow links. The flat figure stays as the fallback.
export function shouldLoadHologram({ saveData = false, effectiveType = '', webgl2 = true, narrow = true } = {}) {
  if (!narrow) return false;          // above 960px the page shows the composed photo
  if (!webgl2) return false;
  if (saveData) return false;
  if (SLOW_LINKS.has(effectiveType)) return false;
  return true;
}

export function skeletonKeyFor(landingJoint) {
  return LANDING_JOINTS[landingJoint] ? LANDING_JOINTS[landingJoint].skeletonKey : null;
}

export function landingJointFor(skeletonKey) {
  const hit = Object.keys(LANDING_JOINTS).find((k) => LANDING_JOINTS[k].skeletonKey === skeletonKey);
  return hit || null;
}
