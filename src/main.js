// src/main.js
// NeuCore ES module entry point.
// Takes over #bodymap-dashboard-container with the full holographic skeleton,
// wires assessment form inputs to joint colors, and powers the Generate flow.

import * as THREE from 'three';
import { cleanJointData } from './neucore/core/jointData.js';
import { JointPicker } from './neucore/panels/JointPicker.js';
import { nameObjectiveControls } from './neucore/core/controlNames.js';
import { BodyCanvas }       from './neucore/core/BodyCanvas.js';
import { GLBSkeleton }      from './neucore/skeleton/GLBSkeleton.js';
import { ObjectiveSync }    from './neucore/core/ObjectiveSync.js';
import { FXLayer }          from './neucore/core/FXLayer.js';
import { AssessmentPanel }  from './neucore/panels/AssessmentPanel.js';
import { GaitAnalysisPage } from './neucore/gait/GaitAnalysisPage.js';
import { ShoulderActivationChart } from './neucore/simulation/ShoulderActivationChart.js';
import { bus }              from './neucore/core/JointBus.js';
import { JOINT_LABELS }     from './neucore/core/JointRegistry.js';
import { painToColor }      from './neucore/core/MaterialFactory.js';
import { LoadVisualizer }   from './neucore/client/LoadVisualizer.js';
import { ZoneDirector }     from './neucore/story/ZoneDirector.js';
import { ZoneStage }        from './neucore/story/ZoneStage.js';
import { ZONES }            from './neucore/story/zones.js';
import { deriveLoadProfile } from './neucore/client/loadMetrics.js';
import * as ClientCharts    from './neucore/client/clientCharts.js';

// Expose THREE globally so legacy IIFE scripts share one instance
window.THREE = THREE;

// Cache fetched assets (notably the 3.3 MB skeleton GLB). The dashboard
// skeleton loads it once on boot; with the cache on, the Generate-page gait
// simulation reuses that already-downloaded model instead of re-fetching it.
// A re-fetch over a flaky connection is what surfaces as the gait page's
// "3D anatomy failed to load" error.
THREE.Cache.enabled = true;

// ADR-002 bridge — expose the Client Dashboard's NeuCore deps to the
// legacy IIFE layer (js/clientDashboard.js consumes these via window).
window.LoadVisualizer    = LoadVisualizer;
window.deriveLoadProfile = deriveLoadProfile;
window.ClientCharts      = ClientCharts;
window.NC_ZONES          = ZONES;
// The save in js/dashboard.js reads the body-map panel's answers through this (a tidied copy; the live store is never exposed).
window.NeuCoreJointData  = () => cleanJointData(assessStore);
// Clears the pain and location set on the map, in place (the panels hold this same object). Used when the coach switches client.
window.NeuCoreResetJoints = () => {
  const keys = Object.keys(assessStore);
  keys.forEach((k) => { delete assessStore[k]; });
  const skeleton = _liveSkeleton;
  keys.forEach((k) => { try { skeleton?.setJointPain(k, 0, null); } catch { /* marker not built yet */ } });
};   // E5 — client body-story replay (clientProgress.js)

// ── State ────────────────────────────────────────────────────────
let mainCanvas    = null;
let mainSkeleton  = null;
let mainFX        = null;
let assessPanel   = null;
let _liveSkeleton  = null;  // the Objective map's skeleton, for window.NeuCoreResetJoints
let assessStore   = {};   // jointKey → { pain_scale, rom fields, location[] }
let gaitPage      = null;
let shoulderChart = null;
let objectiveSync = null; // two-way bind: Objective form ↔ 3D body map
let zoneStage     = null; // E3 glass restage of the Objective form

// ── Boot ─────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  objectiveSync = new ObjectiveSync(assessStore);
  // E3 — restage the Objective wall into guided zone stages. Pure DOM moves
  // (after ObjectiveSync bound its per-element listeners); independent of the
  // 3D layer so the fields stay usable even if WebGL/the glb never loads.
  const assessGrid = document.querySelector('#tab-objective .assess-grid');
  // Accessible names first: they read the cards where they sit in the markup, before the stage restaging moves them.
  nameObjectiveControls(document);
  if (assessGrid) zoneStage = new ZoneStage({ grid: assessGrid });
  _initMainSkeleton();
  _initObjectiveSidebar();
  _initGenerateButton();
  _wireJointInfoBar();
});

// ── Loading overlay for the async glTF skeleton ──────────────────
function _skeletonLoader(text) {
  const el = document.createElement('div');
  el.className = 'nc-skeleton-loader';
  el.style.cssText = `
    position:absolute;inset:0;display:flex;align-items:center;justify-content:center;
    flex-direction:column;gap:14px;z-index:40;pointer-events:none;
    color:#67E8F9;font-size:12px;letter-spacing:.14em;text-transform:uppercase;
    font-family:'Hanken Grotesk',system-ui,sans-serif;`;
  el.innerHTML = `
    <div style="width:34px;height:34px;border:2px solid rgba(103,232,249,.18);
      border-top-color:#67E8F9;border-radius:50%;animation:nc-spin 0.9s linear infinite;"></div>
    <div>${text || 'Loading anatomy'}</div>`;
  if (!document.getElementById('nc-spin-kf')) {
    const kf = document.createElement('style');
    kf.id = 'nc-spin-kf';
    kf.textContent = '@keyframes nc-spin{to{transform:rotate(360deg)}}';
    document.head.appendChild(kf);
  }
  return el;
}

// ── 1. Main 3D skeleton in the dashboard ─────────────────────────
function _initMainSkeleton() {
  const wrap = document.getElementById('bodymap-dashboard-container');
  if (!wrap) return;

  // Clear the old "Click to load" placeholder and remove old onclick
  wrap.innerHTML = '';
  wrap.onclick   = null;
  wrap.removeAttribute('onclick');
  wrap.style.background = '#050D1A';
  wrap.style.cursor = 'default';
  wrap.style.position = 'relative';

  if (!BodyCanvas.isSupported()) {
    wrap.innerHTML = `<div style="font-size:12px;">3D view isn't available on this device</div>`;
    return;
  }
  mainCanvas = new BodyCanvas(wrap);

  // Sync joint:select → update right-side info bar (skeleton-independent)
  bus.on('joint:select', ({ jointKey }) => _updateInfoBar(jointKey));
  bus.on('joint:deselect', () => _clearInfoBar());
  bus.on('joint:hover',    ({ jointKey }) => _showHoverLabel(jointKey));
  bus.on('joint:hoverout', () => _clearHoverLabel());

  // Load the real anatomical skeleton (glTF) asynchronously.
  const loader = _skeletonLoader('Loading anatomy');
  wrap.appendChild(loader);

  mainSkeleton = new GLBSkeleton(mainCanvas.scene);
  mainSkeleton.build()
    .then(() => {
      loader.remove();
      mainFX = new FXLayer(mainCanvas, mainSkeleton);
      mainCanvas._skeleton = mainSkeleton;
      mainCanvas._fxLayer  = mainFX;
      // Assessment pop-out panels live inside the 3D container
      assessPanel = new AssessmentPanel(wrap, mainSkeleton, assessStore, wrap?.parentNode || wrap);
    })
    .catch((err) => {
      console.error('[NeuCore] skeleton load failed:', err);
      loader.innerHTML = '<div style="color:#FF6B6B;font-size:12px;">3D anatomy failed to load</div>';
    });

  // Global hooks for toolbar buttons
  window._ncReset = () => {
    mainSkeleton?.resetAllOpacity();
    Object.keys(assessStore).forEach(k => {
      mainSkeleton?.setJointPain(k, 0, null);
    });
    assessStore = {};
    mainCanvas?.controls && (mainCanvas.controls.autoRotate = true);
    _clearInfoBar();
  };

  let _gaitSim = null;
  window._ncToggleGait = async (btn) => {
    if (_gaitSim?.isPlaying) {
      _gaitSim.stop();
      btn.textContent = '▶ Simulate';
    } else {
      const { MovementSimulator } = await import('./neucore/simulation/MovementSimulator.js');
      _gaitSim = new MovementSimulator(mainSkeleton, [], mainCanvas);
      _gaitSim.start(1.0);
      btn.textContent = '■ Stop';
    }
  };
}

// Light "clinical studio" look for the Objective body map: warm bone on the
// porcelain backdrop (the dark void is for the original dark theme only).
const STUDIO_BONE = { base: 0xC4B89C, deep: 0x5F6560 };
function _applyStudioLook(skeleton, canvas) {
  const u = skeleton?._boneMat?.uniforms;
  if (!u) return;
  // The edge tint and the joint rings come from the theme, so they follow the product colour.
  const cs = getComputedStyle(document.body);
  const accent = (cs.getPropertyValue('--nc-indigo') || '#10B981').trim();   // soft edge light
  const ink    = (cs.getPropertyValue('--nc-teal') || '#043927').trim();     // joint rings: deep green reads crisply on pale bone
  // Preferred: physical bone lit by a soft room. If that can't be set up, the shader look still works.
  let physical = false;
  try { physical = canvas.applyStudioPhysicalLook(skeleton, STUDIO_BONE.base, STUDIO_BONE.deep); }
  catch (err) { console.warn('[NeuCore] physical bone look unavailable, using shader look:', err); }
  if (!physical) {
    u.studio.value = 1;
    u.baseColor.value.set(STUDIO_BONE.base);
    u.deepColor.value.set(STUDIO_BONE.deep);
    u.rimColor.value.set(accent);
  }
  skeleton.jointMeshes.forEach((mesh) => {
    mesh.material.uniforms.studio.value = 1;
    mesh.material.uniforms.calm.value = canvas._reduceMotion ? 1 : 0;
    mesh.material.uniforms.hotspotColor.value.set(ink);
  });
  skeleton._studioRest = new THREE.Color(ink);
  skeleton._noFloat = canvas._reduceMotion;   // reduced motion: no idle float
  skeleton._studioHotspots = true;   // BodyCanvas keeps the markers a steady on-screen size
}

// Stop rendering while the canvas can't be seen (another tab, another section,
// scrolled away, hidden browser tab). The scene is bloom-free but still ~100k
// triangles, and it used to redraw at 60 fps even with display:none.
function _renderOnlyWhenVisible(canvas, el) {
  let onScreen = true;
  const sync = () => (onScreen && !document.hidden ? canvas.resume() : canvas.pause());
  const observer = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    sync();
  });
  observer.observe(el);
  document.addEventListener('visibilitychange', sync);
  // Returns a function that stops watching, for when the canvas is thrown away (a failed load).
  return () => { observer.disconnect(); document.removeEventListener('visibilitychange', sync); };
}

// ── 2. Objective-tab sidebar skeleton ────────────────────────────
function _initObjectiveSidebar() {
  const objBtn = document.querySelector('[data-tab="tab-objective"]');
  const objTab = document.getElementById('tab-objective');
  const sideWrap = document.getElementById('neucore-body-canvas');
  if (!objBtn || !objTab || !sideWrap) return;

  let sideCanvas = null;
  let sizeWatch = null;
  let painBound = false;

  const initSide = () => {
    // Zero width = the tab or section is still hidden. Never give up here:
    // the size watcher below calls us again the moment the box gets a size.
    if (sideCanvas || sideWrap.clientWidth === 0) return;
    sizeWatch?.disconnect();
    sideWrap.style.position = 'relative';
    if (!BodyCanvas.isSupported()) {
      sideWrap.innerHTML = `<div style="font-size:12px;">3D view isn't available on this device</div>`;
      return;
    }
    const studio = document.body.matches('.nc-bright:not(.nc-client)');   // same lane as the CSS
    if (studio) sideWrap.classList.add('nc-studio');
    const canvas = sideCanvas = new BodyCanvas(sideWrap, studio ? { environment: 'studio' } : {});
    const stopWatching = _renderOnlyWhenVisible(canvas, sideWrap);

    const loader = _skeletonLoader('Loading anatomy');
    sideWrap.appendChild(loader);

    const sideSkel = new GLBSkeleton(sideCanvas.scene);
    // Two outcomes, handled apart: the model failing to BUILD offers a retry; a failure while WIRING the
    // finished map (panel, form sync, zones) is logged and the map stays, because a retry would add a second
    // panel and zone director with duplicate listeners.
    const onBuilt = () => {
      loader.remove();
      try {
        if (studio) _applyStudioLook(sideSkel, canvas);
        const sideFX = new FXLayer(sideCanvas, sideSkel);
        sideCanvas._skeleton = sideSkel;
        _liveSkeleton = sideSkel;
        sideCanvas._fxLayer  = sideFX;
        new AssessmentPanel(sideWrap, sideSkel, assessStore, sideWrap.parentNode);
        // Keyboard and screen-reader route to the same panel the canvas click opens.
        new JointPicker({ after: sideWrap, canvas: sideCanvas, skeleton: sideSkel });
        // Two-way bind the Objective form to this body map.
        if (objectiveSync) objectiveSync.setSkeleton(sideSkel);
        // E2 — anatomy-zone navigation. Self-guards: no rail root in the
        // markup (or a failed skeleton load, which never reaches here) means
        // the Objective tab behaves exactly as before.
        const zoneRail = document.getElementById('zone-rail');
        // window handle = debug/console access, same convention as _ncReset.
        if (zoneRail) {
          window._zoneDirector = new ZoneDirector({ canvas: sideCanvas, skeleton: sideSkel, rail: zoneRail });
          // E3 — one state machine: stage ↔ rail ↔ camera.
          if (zoneStage) zoneStage.connect(window._zoneDirector);
        }
      } catch (err) {
        console.error('[NeuCore] objective map loaded but its wiring failed:', err);
      }
    };
    const onBuildFailed = (err) => {
        console.error('[NeuCore] objective skeleton load failed:', err);
        // Free the half-built scene and let the coach retry in place.
        stopWatching();
        try { sideSkel.destroy?.(); } catch { /* half-built */ }
        canvas.destroy();
        sideCanvas = null;
        sideWrap.classList.remove('nc-studio');
        if (!loader.isConnected) sideWrap.appendChild(loader);
        loader.innerHTML = `
          <div style="font-size:12px;">3D anatomy didn't load</div>
          <button type="button" class="btn btn-secondary" style="pointer-events:auto;min-height:44px">Try again</button>`;
        loader.querySelector('button').addEventListener('click', () => { loader.remove(); initSide(); });
    };
    sideSkel.build().then(onBuilt, onBuildFailed);

    // Keep the main dashboard skeleton in sync with assessment changes
    if (!painBound) {
      painBound = true;
      bus.on('assess:painChange', ({ jointKey, value, color }) => {
        mainSkeleton?.setJointPain(jointKey, value, color);
      });
    }
  };

  // Start as soon as the box has a real size, however the coach got here
  // (tab click, section switch, restored session). A single click + one frame
  // guess used to miss, leaving the map blank until the tab was clicked again.
  sizeWatch = new ResizeObserver(initSide);
  sizeWatch.observe(sideWrap);
  objBtn.addEventListener('click', () => requestAnimationFrame(initSide));
  initSide();
}

// Helper to get active client
function _getActiveClient() {
  const sel  = document.getElementById('ns-client-select');
  const id   = sel?.value || null;
  const name = (sel && sel.selectedIndex > 0) ? sel.options[sel.selectedIndex].textContent.trim() : '';
  return { id, name };
}

// Generate assessment signature to detect client/form value changes
function _getAssessmentSignature() {
  const client = _getActiveClient();
  const legacyAssessment = typeof ScoringEngine !== 'undefined' ? ScoringEngine.readForm() : {};
  const neucoreAssessment = _collectAssessment();
  return `${client.id}:${JSON.stringify(legacyAssessment)}:${JSON.stringify(neucoreAssessment)}`;
}

// Reusable function to run movement analysis
function runMovementAnalysis() {
  const client = _getActiveClient();
  if (!client.id) {
    if (typeof Dashboard !== 'undefined' && Dashboard.toast) {
      Dashboard.toast('Please start a client session first.', 'error');
    } else {
      alert('Please start a client session first.');
    }
    return false;
  }

  const legacyAssessment = typeof ScoringEngine !== 'undefined' ? ScoringEngine.readForm() : {};
  const neucoreAssessment = _collectAssessment();

  // Run local engines (calculate & render)
  if (typeof ScoringEngine !== 'undefined' && typeof GaitEngine !== 'undefined') {
    const scores = ScoringEngine.calculate(legacyAssessment);
    const gait   = GaitEngine.analyze(legacyAssessment);

    ScoringEngine.renderScores(scores);
    GaitEngine.renderGaitAnalysis(gait);

    // Unhide panels
    document.getElementById('score-panel')?.classList.remove('hidden');
    document.getElementById('gait-panel')?.classList.remove('hidden');
    document.getElementById('gait-phase-strip')?.classList.remove('hidden');

    // Cross-region compensation. Reads the same form the other two engines
    // read, but reports how one region's restriction is paid for elsewhere
    // rather than scoring regions in isolation.
    if (typeof IntegrationEngine !== 'undefined') {
      IntegrationEngine.renderIntegration(IntegrationEngine.analyze(legacyAssessment));
      document.getElementById('integration-panel')?.classList.remove('hidden');
    }

    // Scapular upward-rotator demand against the arc of elevation. The gait
    // activation chart is keyed to gait phases and has nothing to say about a
    // shoulder; this is the upper-body axis.
    const shoulderWrap = document.getElementById('shoulder-activation-panel');
    if (shoulderWrap) {
      shoulderChart?.destroy();
      shoulderChart = new ShoulderActivationChart(shoulderWrap, legacyAssessment);
      shoulderWrap.classList.remove('hidden');
    }

    // Fold them shut. Both renderers rewrite innerHTML on every run, so this
    // has to follow the render rather than being set up once at boot.
    _foldCard('score-panel');
    _foldCard('integration-panel');
    _foldCard('shoulder-activation-panel');
    _foldCard('gait-panel');
  }

  // Load 3D skeleton simulation
  const gaitWrap = document.getElementById('neucore-gait-container');
  if (gaitWrap) {
    gaitWrap.classList.remove('hidden');
    setTimeout(() => gaitWrap.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);

    gaitPage?.destroy();
    gaitPage = new GaitAnalysisPage(gaitWrap, neucoreAssessment);

    // The chevron goes on .gait-header-flex (the flex row) while the collapsed
    // class goes on .gait-page (the grid) — see js/panelFold.js on why this one
    // cannot use a body wrapper.
    window.PanelFold?.attach(gaitWrap, {
      headerSelector: '.gait-header-flex',
      regionSelector: '.gait-page',
      bodyMode: 'css',
    });
  }

  window._lastMovementAnalysisSignature = _getAssessmentSignature();
  return true;
}

// Both legacy panels wrap their content in a `.card` whose `.card-header` is
// already the box's title bar, so the fold hangs off that.
function _foldCard(panelId) {
  window.PanelFold?.attach(document.getElementById(panelId), {
    headerSelector: '.card-header',
    bodyMode: 'wrap',
  });
}

// Expose globally for other scripts
window.runMovementAnalysis = runMovementAnalysis;

// ── 3. Generate button → GaitAnalysisPage ────────────────────────
function _initGenerateButton() {
  const btn = document.getElementById('generate-btn');
  const buildBtn = document.getElementById('build-manual-btn');
  const analysisBtn = document.getElementById('movement-analysis-btn');

  // 1. Hook up the dedicated movement analysis button
  if (analysisBtn) {
    analysisBtn.addEventListener('click', () => {
      runMovementAnalysis();
    });
  }

  // 2. Intercept generate-btn click to run/refresh analysis if needed
  if (btn) {
    btn.addEventListener('click', (e) => {
      const client = _getActiveClient();
      if (!client.id) {
        return; // Let Dashboard.generateProgram() handle the warning/block
      }
      const currentSig = _getAssessmentSignature();
      if (window._lastMovementAnalysisSignature !== currentSig) {
        const success = runMovementAnalysis();
        if (!success) {
          e.stopPropagation();
          e.preventDefault();
        }
      }
    }, { capture: true });
  }

  // 3. Intercept build-manual-btn click to run/refresh analysis if needed
  if (buildBtn) {
    buildBtn.addEventListener('click', (e) => {
      const client = _getActiveClient();
      if (!client.id) {
        return; // Let Dashboard.buildManualProgram() handle the warning/block
      }
      const currentSig = _getAssessmentSignature();
      if (window._lastMovementAnalysisSignature !== currentSig) {
        const success = runMovementAnalysis();
        if (!success) {
          e.stopPropagation();
          e.preventDefault();
        }
      }
    }, { capture: true });
  }
}

// ── 4. Right-side joint info bar in dashboard ─────────────────────
function _wireJointInfoBar() {
  // The existing #bodymap-joint-name-dashboard and controls still exist in HTML.
  // We update them from bus events so the right side stays useful.
  const painSlider = document.getElementById('joint-pain-slider-dashboard');
  const painValEl  = document.getElementById('joint-pain-val-dashboard');

  if (painSlider) {
    painSlider.addEventListener('input', () => {
      if (!mainSkeleton || !mainCanvas?._activeKey) return;
      const v     = parseFloat(painSlider.value);
      const color = painToColor(v);
      mainSkeleton.setJointPain(mainCanvas._activeKey, v, color);
      _setPainDisplay(painValEl, v, color);
      if (!assessStore[mainCanvas._activeKey]) assessStore[mainCanvas._activeKey] = {};
      assessStore[mainCanvas._activeKey].pain_scale = v;
    });
  }
}

function _setPainDisplay(el, value, color) {
  if (!el) return;
  el.textContent = value;
  el.style.color = color ?? '#00D4FF';
  el.style.textShadow = color ? `0 0 8px ${color}88` : '';
}

function _updateInfoBar(jointKey) {
  const nameEl     = document.getElementById('bodymap-joint-name-dashboard');
  const controlsEl = document.getElementById('bodymap-joint-controls-dashboard');
  const painSlider = document.getElementById('joint-pain-slider-dashboard');
  const painValEl  = document.getElementById('joint-pain-val-dashboard');

  if (nameEl) {
    nameEl.textContent = JOINT_LABELS[jointKey] ?? jointKey;
    nameEl.style.color = '#00D4FF';
  }
  if (controlsEl) controlsEl.classList.remove('hidden');

  const existing = assessStore[jointKey]?.pain_scale ?? 0;
  const color    = painToColor(existing);
  if (painSlider) painSlider.value = existing;
  _setPainDisplay(painValEl, existing, existing > 0 ? color : null);
}

function _clearInfoBar() {
  const nameEl     = document.getElementById('bodymap-joint-name-dashboard');
  const controlsEl = document.getElementById('bodymap-joint-controls-dashboard');
  if (nameEl) nameEl.textContent = 'Click a joint';
  if (controlsEl) controlsEl.classList.add('hidden');
}

let _hoverLabelEl = null;
function _showHoverLabel(jointKey) {
  if (!_hoverLabelEl) {
    _hoverLabelEl = document.createElement('div');
    _hoverLabelEl.style.cssText = `
      position:absolute;bottom:12px;left:50%;transform:translateX(-50%);
      background:rgba(0,212,255,0.12);border:0.5px solid rgba(0,212,255,0.35);
      color:#00D4FF;font-size:11px;font-weight:500;letter-spacing:.06em;
      padding:5px 14px;border-radius:99px;pointer-events:none;z-index:50;
      backdrop-filter:blur(8px);white-space:nowrap;
    `;
    document.getElementById('bodymap-dashboard-container')?.appendChild(_hoverLabelEl);
  }
  _hoverLabelEl.textContent = JOINT_LABELS[jointKey] ?? jointKey;
  _hoverLabelEl.style.opacity = '1';
}

function _clearHoverLabel() {
  if (_hoverLabelEl) _hoverLabelEl.style.opacity = '0';
}

// ── 6. Collect full assessment from form ─────────────────────────
// The foot selects are categorical, but GaitRules thresholds them numerically
// at >10. A chosen positive finding maps to 15 and a chosen negative to 5;
// an untouched select stays undefined, because a blank field is not evidence
// of a normal foot — it used to return 5, which read as "assessed, normal".
function _footFinding(selected, positiveOption) {
  if (selected == null || selected === '') return undefined;
  return selected === positiveOption ? 15 : 5;
}

function _collectAssessment() {
  const g = id => {
    const el = document.getElementById(id);
    if (!el) return undefined;
    if (el.type === 'checkbox') return el.checked;
    const v = el.value;
    if (!v) return undefined;
    const n = parseFloat(v);
    return isNaN(n) ? v : n;
  };

  return {
    ankle_dorsiflexion_left_cm:  g('ns-ankle-df-l'),
    ankle_dorsiflexion_right_cm: g('ns-ankle-df-r'),
    // The supination select emits 'stuck_supinated'; this compared against
    // 'stuck', which no option produces, so the value was always 5 and
    // GaitRules' stuck_supination rule could never fire.
    ankle_pronation_left:        _footFinding(g('ns-pronation-l'), 'over'),
    ankle_pronation_right:       _footFinding(g('ns-pronation-r'), 'over'),
    ankle_supination_left:       _footFinding(g('ns-supination-l'), 'stuck_supinated'),
    ankle_supination_right:      _footFinding(g('ns-supination-r'), 'stuck_supinated'),
    hip_ir_left:       g('ns-hip-ir-l'),
    hip_ir_right:      g('ns-hip-ir-r'),
    hip_er_left:       g('ns-hip-er-l'),
    hip_er_right:      g('ns-hip-er-r'),
    hip_extension_left:  g('ns-hip-ext-l'),
    hip_extension_right: g('ns-hip-ext-r'),
    hip_flexion_left:  g('ns-hip-flex-l'),
    hip_flexion_right: g('ns-hip-flex-r'),
    sl_squat_l: g('ns-sl-squat-l') != null ? parseInt(g('ns-sl-squat-l')) : undefined,
    sl_squat_r: g('ns-sl-squat-r') != null ? parseInt(g('ns-sl-squat-r')) : undefined,
    bal_eo_l:   g('ns-bal-eo-l'),
    bal_eo_r:   g('ns-bal-eo-r'),
    bal_ec_l:   g('ns-bal-ec-l'),
    bal_ec_r:   g('ns-bal-ec-r'),
    oh_squat_forward_lean: (g('ns-oh-squat') != null ? parseInt(g('ns-oh-squat')) <= 1 : false),
    sh_ir_left:  g('ns-sh-ir-l'),
    sh_ir_right: g('ns-sh-ir-r'),

    // ── Fields the parity rules need ──────────────────────────────
    // GaitRules gained the five rules js/gaitEngine.js already had. Thoracic
    // rotation is the one that needed a new measurement; the rest were on the
    // form and simply never collected.
    thoracic_rotation_left:  g('ns-thor-rot-l'),
    thoracic_rotation_right: g('ns-thor-rot-r'),
    thoracic_extension:      g('ns-thor-ext'),

    // ── Fields ScoringEngine scores but nothing was supplying ──────────
    // ScoringEngine (src/neucore/scoring/ScoringEngine.js) reads the names
    // below. This function was returning `sh_ir_*` — a different measurement
    // under a different name — so shoulder never reached the engine at all,
    // and hip abduction, SL RDL and overhead squat reached nothing either.
    // Measured before the fix: a client with perfect legs and 60°/180°
    // shoulders scored a flawless 100 composite, and 10°/45° hip abduction
    // still scored Force 100. Seven of the engine's twenty inputs were
    // permanently undefined; nulls are filtered from the averages, so the
    // gaps raised every score instead of throwing.
    shoulder_flexion_left:  g('ns-sh-flex-l'),
    shoulder_flexion_right: g('ns-sh-flex-r'),
    hip_abduction_left:     g('ns-hip-abd-l'),
    hip_abduction_right:    g('ns-hip-abd-r'),
    sl_rdl_l: g('ns-sl-rdl-l') != null ? parseInt(g('ns-sl-rdl-l')) : undefined,
    sl_rdl_r: g('ns-sl-rdl-r') != null ? parseInt(g('ns-sl-rdl-r')) : undefined,
    oh_squat: g('ns-oh-squat') != null ? parseInt(g('ns-oh-squat')) : undefined,
    sp_flex_pain: !!(document.getElementById('ns-sp-flex-pain')?.checked),
    sp_ext_pain:  !!(document.getElementById('ns-sp-ext-pain')?.checked),
    sp_rotl_pain: !!(document.getElementById('ns-sp-rotl-pain')?.checked),
    sp_rotr_pain: !!(document.getElementById('ns-sp-rotr-pain')?.checked),
    joint_data: { ...assessStore },
  };
}
