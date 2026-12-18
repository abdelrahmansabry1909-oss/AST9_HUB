// src/neucore/panels/JointPicker.js
// A keyboard and screen-reader path to a joint's pain and location panel.
// Until now the only way in was clicking a joint on the 3D canvas, which is not reachable without a mouse.
// This adds one native <select> under the body map. Choosing a joint does exactly what a click does
// (BodyCanvas.selectJoint → the same panel opens, focus moves into it), and the select follows clicks on the canvas.
import { bus } from '../core/JointBus.js';
import { JOINT_LABELS } from '../core/JointRegistry.js';

// Pure: the options for the joints that exist on this skeleton, in the registry's order, with readable labels.
export function jointOptions(availableKeys, labels = JOINT_LABELS) {
  const have = new Set(availableKeys);
  const ordered = Object.keys(labels).filter((k) => have.has(k));
  const extra = Array.from(have).filter((k) => !(k in labels)).sort();   // a joint missing from the registry still appears
  return ordered.concat(extra).map((key) => ({ key, label: labels[key] ?? key }));
}

export class JointPicker {
  // after: the element the picker is inserted after (the body-map box). canvas: BodyCanvas. skeleton: GLBSkeleton.
  constructor({ after, canvas, skeleton, doc = document }) {
    this.canvas = canvas;
    const options = jointOptions(skeleton.jointMeshes.keys());
    const wrap = doc.createElement('div');
    wrap.className = 'nc-joint-pick';
    wrap.innerHTML = `
      <label class="nc-joint-pick__label" for="nc-joint-pick-select">Record pain or location for a joint</label>
      <select id="nc-joint-pick-select" class="form-input nc-joint-pick__select">
        <option value="">Choose a joint</option>
        ${options.map((o) => `<option value="${o.key}">${o.label}</option>`).join('')}
      </select>`;
    after.insertAdjacentElement('afterend', wrap);
    this.wrap = wrap;
    this.select = wrap.querySelector('select');
    this.select.addEventListener('change', () => {
      if (this.select.value) this.canvas.selectJoint(this.select.value);
    });
    // Keep the select in step when a joint is chosen on the canvas, or the panel is closed.
    bus.on('joint:select', ({ jointKey }) => { this.select.value = jointKey; });
    bus.on('joint:deselect', () => { this.select.value = ''; });
  }
}
