// src/neucore/core/jointData.js
// What the body-map panel collected per joint, tidied for saving with the assessment.
//
// The panel keeps its answers in memory: { LeftKnee: { pain_scale: 6, location: ['Medial'], knee_flexion_left: 120 }, ... }.
// Opening a panel creates an empty entry, a cleared box leaves NaN, and an untouched pain slider is 0, so the raw
// store is full of nothing. Only real answers are worth saving, and `JSON` would turn NaN into null.
// The shape is the one the readers already expect (loadMetrics.js, assessmentSnapshot.js):
// { pain_scale (0-10), location[], <range-of-motion fields> } keyed by joint name.

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);

export function cleanJointData(store) {
  const out = {};
  if (!store || typeof store !== 'object') return out;
  Object.keys(store).forEach((joint) => {
    const entry = store[joint];
    if (!entry || typeof entry !== 'object') return;
    const kept = {};
    Object.keys(entry).forEach((field) => {
      const v = entry[field];
      if (field === 'pain_scale') {
        if (isNumber(v) && v > 0) kept.pain_scale = Math.min(10, v);        // 0 is the slider's resting place, not an answer
      } else if (Array.isArray(v)) {
        const items = v.filter((x) => typeof x === 'string' && x.trim() !== '');
        if (items.length) kept[field] = items;
      } else if (isNumber(v)) {
        kept[field] = v;                                                      // a measured angle, 0 included
      }
    });
    if (Object.keys(kept).length) out[joint] = kept;
  });
  return out;
}
