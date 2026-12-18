// src/neucore/panels/AssessmentPanel.js
// New client input mode — shows pain slider + ROM inputs for each joint
import { PopPanel } from './PopPanel.js';
import { bus } from '../core/JointBus.js';
import { JOINT_LABELS, JOINT_NORMATIVE } from '../core/JointRegistry.js';
import { JOINT_ASSESSMENT_MAP } from '../skeleton/BoneDefinitions.js';
import { painToColor } from '../core/MaterialFactory.js';

// Field keys are stored as snake_case ("sl_rdl_score"); show them as a coach would say them.
const FIELD_WORDS = { sl: 'single-leg', rdl: 'RDL', ir: 'IR', er: 'ER', rom: 'ROM', df: 'DF', pf: 'PF', ap: 'AP' };
export const fieldLabel = (field) => {
  const text = field.split('_').map((w) => FIELD_WORDS[w] ?? w).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// Words for the 0-10 scale (the common numeric rating bands), so the score never depends on colour alone.
export const painWord = (v) => (v <= 0 ? 'No pain' : v <= 3 ? 'Mild' : v <= 6 ? 'Moderate' : 'Severe');

export class AssessmentPanel extends PopPanel {
  constructor(containerEl, skeletonBuilder, assessmentStore, mountEl) {
    super(containerEl, mountEl);
    this.skeleton = skeletonBuilder;
    this.store    = assessmentStore ?? {};  // { jointKey: { pain_scale, fields } }
  }

  _buildContent(jointKey) {
    const label    = JOINT_LABELS[jointKey] ?? jointKey;
    const normative = JOINT_NORMATIVE[jointKey] ?? {};
    const fields    = JOINT_ASSESSMENT_MAP[jointKey] ?? [];
    const existing  = this.store[jointKey] ?? {};
    const pain      = existing.pain_scale ?? 0;

    const bright = document.body.matches('.nc-bright:not(.nc-client)');   // same lane as the CSS
    const saveCls = bright ? 'btn btn-primary ap-save' : 'nc-toolbar-btn ap-save';
    const safe = (v) => String(v).replace(/[^a-z0-9_-]/gi, '');
    return `
      <div class="ap-head">
        <h3 class="ap-title" tabindex="-1" data-pop-focus>${label}</h3>
        <button type="button" class="pop-panel__close ap-close" aria-label="Close ${label} assessment">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      <div class="ap-section">
        <div class="ap-row">
          <label class="ap-label" for="ap-pain-${safe(jointKey)}">Pain score</label>
          <div class="ap-read"><span class="ap-dot" aria-hidden="true" ${pain > 0 ? '' : 'hidden'}></span><output class="pain-value" for="ap-pain-${safe(jointKey)}">${pain}</output><span class="ap-of">/ 10</span><span class="ap-sev">${painWord(pain)}</span></div>
        </div>
        <input type="range" class="pain-slider" id="ap-pain-${safe(jointKey)}" min="0" max="10" step="0.5"
               value="${pain}" data-joint="${jointKey}" aria-valuetext="${pain} out of 10, ${painWord(pain).toLowerCase()}" />
        <div class="ap-scale" aria-hidden="true"><span>No pain</span><span>Worst possible</span></div>
      </div>
      ${fields.length ? `
        <div class="ap-section">
          <div class="ap-label" id="ap-rom-${safe(jointKey)}">Range of motion, degrees</div>
          ${fields.map(field => {
            const normKey  = field.split('_').slice(0, -1).join('_');
            const norm     = normative[field] ?? normative[normKey] ?? '—';
            const saved    = existing[field] ?? '';
            const id       = `ap-${safe(jointKey)}-${safe(field)}`;
            return `
              <div class="ap-row ap-rom">
                <label class="ap-rom-label" for="${id}">${fieldLabel(field)}${norm === '—' ? '' : `<span class="ap-norm">Normal ${norm}°</span>`}</label>
                <input type="number" inputmode="decimal" class="rom-input ap-input" id="${id}" data-field="${field}"
                       value="${saved}" min="0" max="360" />
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
      <div class="ap-section">
        <div class="ap-label" id="ap-loc-${safe(jointKey)}">Location</div>
        <div class="ap-pills" role="group" aria-labelledby="ap-loc-${safe(jointKey)}">
          ${['Anterior','Posterior','Medial','Lateral','Superior','Inferior'].map(loc => {
            const on = (existing.location ?? []).includes(loc);
            return `<button type="button" class="nc-pill ${on ? 'active' : ''}" data-loc="${loc}" aria-pressed="${on}">${loc}</button>`;
          }).join('')}
        </div>
      </div>
      <button type="button" class="${saveCls}" data-save="${jointKey}">Save assessment</button>
    `;
  }

  _bindPanelEvents(el, jointKey) {
    if (!this.store[jointKey]) this.store[jointKey] = {};
    const data = this.store[jointKey];

    // Pain slider
    const slider  = el.querySelector('.pain-slider');
    const painVal = el.querySelector('.pain-value');
    const dot     = el.querySelector('.ap-dot');
    const sev     = el.querySelector('.ap-sev');
    // The dot repeats the marker colour on the body map, so panel and map always agree.
    const paintDot = (v) => { if (!dot) return; dot.hidden = v <= 0; dot.style.background = v > 0 ? `#${painToColor(v).getHexString()}` : 'transparent'; };
    paintDot(parseFloat(slider?.value) || 0);
    slider?.addEventListener('input', () => {
      const v = parseFloat(slider.value);
      data.pain_scale = v;
      painVal.textContent = v;
      slider.setAttribute('aria-valuetext', `${v} out of 10, ${painWord(v).toLowerCase()}`);
      if (sev) sev.textContent = painWord(v);
      const color = painToColor(v);
      paintDot(v);
      this.skeleton?.setJointPain(jointKey, v, color);
      bus.emit('assess:painChange', { jointKey, value: v, color });
    });

    // ROM inputs
    el.querySelectorAll('.rom-input').forEach(input => {
      input.addEventListener('change', () => {
        data[input.dataset.field] = parseFloat(input.value);
        bus.emit('assess:romChange', { jointKey, field: input.dataset.field, value: data[input.dataset.field] });
      });
    });

    // Location pills
    el.querySelectorAll('.nc-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        pill.classList.toggle('active');
        pill.setAttribute('aria-pressed', pill.classList.contains('active'));
        data.location = [...el.querySelectorAll('.nc-pill.active')].map(p => p.dataset.loc);
      });
    });

    // Save button
    el.querySelector(`[data-save="${jointKey}"]`)?.addEventListener('click', () => {
      bus.emit('assess:save', { jointKey, data: { ...data } });
      bus.emit('joint:deselect', { jointKey });
    });
  }
}
