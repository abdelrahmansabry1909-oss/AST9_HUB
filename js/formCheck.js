/* ═════════════════════════════════════════════════
   NeuCore — Form Check (client, during a workout)

   Public surface (window.FormCheck):
     supports()                              → true when this device has a camera to use
     open({ exerciseName, onUse(reps) })     → opens the camera dialog

   The phone camera is read in the browser with MediaPipe Pose Landmarker; the
   maths (which joint each exercise follows, rep counting) lives in FormCheckEngine. Nothing is recorded, uploaded or stored: the
   video never leaves the phone and the dialog only hands a rep count back to
   the set the client is already logging (which saves through WorkoutSession and
   its subscription write-gate as before).

   It is a form guide using one camera, not a clinical measurement.
   The pose library loads only when the client taps Start, never at page load.
══════════════════════════════════════════════════ */
(() => {
  'use strict';

  // The pose library is pinned in formCheckVision.mjs; its model file is a third-party download fetched on demand.
  const VISION_SCRIPT = 'js/formCheckVision.mjs';
  const WASM_URL   = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
  const MODEL_URL  = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

  const CUES = {
    step_back: 'Step back so your whole body is in view.',
    no_body:   'Cannot see you yet. Stand where the whole of you is in view.',
    go_deeper: 'That one was above the depth target. Only go as deep as feels comfortable for you.',
    small_rep: 'That rep stayed small, so it was not counted. Move through your range, only as far as feels comfortable.',
    get_ready: 'Get into your starting position and hold still for a second.',
  };
  const TRANSIENT_CUES = new Set(['small_rep', 'go_deeper']);   // shown at once for a few seconds
  const CUE_APPEAR_FRAMES = 8, CUE_CLEAR_FRAMES = 12;           // the others must hold for a moment, so the text does not flicker
  const GRAPH_SECONDS = 10, GRAPH_HEIGHT = 64;
  // limb: [from, to, reveal delay]; the body draws itself in from the torso outwards when the client steps into view
  const LIMBS = [[11, 13, 0.2], [13, 15, 0.4], [12, 14, 0.2], [14, 16, 0.4], [23, 25, 0.3], [25, 27, 0.5], [24, 26, 0.3], [26, 28, 0.5], [27, 29, 0.6], [29, 31, 0.65], [28, 30, 0.6], [30, 32, 0.65]];   // the foot: ankle to heel, heel to toe
  const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
  const TRACKED = [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
  const TRAIL_FRAMES = 16;

  // One steady piece of text from a flickering per-frame cue.
  function createCueFilter() {
    let current = null, run = 0, shown = null, until = 0;
    return (cue, now) => {
      if (cue && TRANSIENT_CUES.has(cue)) { shown = cue; until = now + 3000; current = cue; run = 0; return shown; }
      if (now < until) return shown;
      if (cue === current) run += 1; else { current = cue; run = 1; }
      if (run >= (cue ? CUE_APPEAR_FRAMES : CUE_CLEAR_FRAMES)) shown = cue;
      return shown;
    };
  }

  // Colours come from the live theme tokens so the overlay matches the app on any theme.
  function readColors() {
    const css = getComputedStyle(document.body);
    const tok = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const paper = tok('--bg-surface', 'currentColor');
    return {
      accent: `color-mix(in srgb, ${tok('--teal', 'currentColor')} 48%, ${paper})`,   // the theme's green, lifted so it reads on the dark camera view
      green: `color-mix(in srgb, ${tok('--teal', 'currentColor')} 70%, ${paper})`,    // the three limit zones, from the theme
      amber: `color-mix(in srgb, ${tok('--amber', 'currentColor')} 70%, ${paper})`,
      red: `color-mix(in srgb, ${tok('--rose', 'currentColor')} 70%, ${paper})`,
      ink: tok('--text-primary', 'currentColor'),
      paper,
    };
  }

  // A module script is used instead of import() so the plain-script build and the dev server both load it unchanged.
  function loadVision() {
    if (window.FormCheckVision) return Promise.resolve(window.FormCheckVision);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.type = 'module';
      s.src = VISION_SCRIPT;
      window.addEventListener('formcheck-vision', () => resolve(window.FormCheckVision), { once: true });
      s.onerror = () => { s.remove(); reject(new Error('pose library failed to load')); };
      document.head.appendChild(s);
    });
  }

  let landmarkerPromise = null;
  function loadLandmarker() {
    if (!landmarkerPromise) {
      landmarkerPromise = loadVision().then(async (vision) => {
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM_URL);
        return vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL },
          runningMode: 'VIDEO',
          numPoses: 1,
        });
      }).catch((e) => { landmarkerPromise = null; throw e; });
    }
    return landmarkerPromise;
  }

  function supports() {
    return typeof FormCheckEngine !== 'undefined' && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  const GLASS = 'background:color-mix(in srgb, var(--text-primary) 62%, transparent);-webkit-backdrop-filter:blur(18px) saturate(1.2);backdrop-filter:blur(18px) saturate(1.2);border:1px solid color-mix(in srgb, var(--bg-surface) 18%, transparent)';
  const BADGE_OK = 'background:color-mix(in srgb, var(--teal) 30%, transparent);color:var(--bg-surface) !important;border:1px solid color-mix(in srgb, var(--teal) 55%, var(--bg-surface))';
  const BADGE_WAIT = 'background:color-mix(in srgb, var(--amber) 22%, transparent);color:var(--bg-surface) !important;border:1px solid color-mix(in srgb, var(--amber) 55%, transparent)';
  const BADGE_RED = 'background:color-mix(in srgb, var(--rose) 30%, transparent);color:var(--bg-surface) !important;border:1px solid color-mix(in srgb, var(--rose) 55%, transparent)';
  const SOFT = 'color:color-mix(in srgb, var(--bg-surface) 72%, transparent)';
  const trackLine = (profile) => (profile.kind === 'squat' ? 'Tracks your knee angle and the depth of each squat.'
    : profile.kind === 'movement' ? `Tracks your ${profile.label.toLowerCase()} movement.`
    : profile.kind === 'hold' ? 'Times how long you stay steady.'
    : profile.kind === 'auto' ? 'Follows whichever joint moves most.' : '');

  // A full-screen camera view: video edge to edge, a frosted HUD at the bottom, controls in the corners.
  function _build(exerciseName, profile) {
    const manual = profile.kind === 'manual';
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = 'modal-form-check';
    modal.style.cssText = 'padding:0;align-items:stretch;background:var(--text-primary);-webkit-backdrop-filter:none;backdrop-filter:none';
    modal.innerHTML = `
      <style>#modal-form-check button:focus-visible{outline:2px solid var(--bg-surface);outline-offset:2px}
      /* portrait phones, while the camera runs: a shorter panel so the legs stay above it */
      #modal-form-check .fc-compact .fc-ring{width:72px !important;height:72px !important}
      #modal-form-check .fc-compact:not([data-hold]) .fc-reps{font-size:34px !important}
      #modal-form-check .fc-compact [data-fc="graph"]{display:none !important}
      #modal-form-check .fc-compact [data-fc="limitnote"]{-webkit-line-clamp:2 !important}
      #modal-form-check .fc-compact .fc-status{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}</style>
      <div data-fc="dialog" role="dialog" aria-modal="true" aria-labelledby="fc-title" style="position:relative;width:100%;height:100vh;height:100dvh;overflow:hidden;color:var(--bg-surface)">
        <div data-fc="stage" style="position:absolute;inset:0;transform:scaleX(-1);opacity:0;transition:opacity .4s var(--ease-out)" data-motion>
          <video data-fc="video" aria-label="Live camera preview" playsinline muted style="width:100%;height:100%;object-fit:cover;display:block"></video>
          <canvas data-fc="canvas" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"></canvas>
        </div>
        <div aria-hidden="true" style="position:absolute;inset:0;pointer-events:none;background:linear-gradient(to bottom, color-mix(in srgb, var(--text-primary) 55%, transparent), transparent 28%, transparent 52%, color-mix(in srgb, var(--text-primary) 70%, transparent))"></div>

        <div style="position:absolute;top:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:calc(12px + env(safe-area-inset-top)) 12px 0">
          <div style="${GLASS};border-radius:999px;padding:8px 16px;min-width:0">
            <h2 id="fc-title" data-fc="name" style="margin:0;font-size:15px;line-height:1.2;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--bg-surface) !important"></h2>
            <p style="margin:0;font-size:12px;${SOFT}">Form check</p>
          </div>
          <div style="display:flex;gap:8px;flex:none">
            <button class="btn btn-ghost ${manual ? 'hidden' : ''}" data-fc="voice" aria-pressed="true" style="${GLASS};color:var(--bg-surface) !important;border-radius:999px;min-height:44px;padding:0 16px">Voice</button>
            <button class="btn btn-ghost" data-fc="close" aria-label="Close" style="${GLASS};color:var(--bg-surface) !important;border-radius:999px;min-height:44px;min-width:44px;padding:0">✕</button>
          </div>
        </div>

        <div data-fc="hero" style="position:absolute;left:0;right:0;top:22%;padding:0 28px;text-align:center">
          <p style="margin:0 0 10px;font-size:34px;line-height:1.1;font-weight:700;letter-spacing:-0.02em;text-wrap:balance">${manual ? 'Count this by hand' : 'Ready when you are'}</p>
          <p style="margin:0;font-size:15px;line-height:1.5;${SOFT};text-wrap:balance">${trackLine(profile)}</p>
        </div>

        <div data-fc="panel" style="position:absolute;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));max-height:calc(100vh - 88px - env(safe-area-inset-top));max-height:calc(100dvh - 88px - env(safe-area-inset-top));overflow-y:auto;overscroll-behavior:contain;max-width:520px;margin:0 auto;${GLASS};border-radius:28px;padding:16px;box-shadow:var(--shadow-xl)">
          <div data-fc="intro">
            <p style="margin:0 0 10px;font-size:15px;line-height:1.5">${profile.setup}</p>
            ${manual ? '' : `<ol style="margin:0 0 10px;padding-left:20px;font-size:14px;line-height:1.6;${SOFT}">
              <li>Hold your starting position still for a second.</li>
              <li>${profile.kind === 'hold' ? 'Stay as still as you can. The timer pauses when you move. Stop if anything hurts.' : 'Do your reps at your own pace. Stop if anything hurts.'}</li>
            </ol>
            <p style="margin:0 0 14px;font-size:12px;line-height:1.5;${SOFT}">The camera is read on this phone only. Nothing is recorded, uploaded or saved. This is a guide, not a medical measurement.</p>`}
          </div>
          <div data-fc="live" class="hidden" style="display:flex;align-items:center;gap:14px">
            <div class="fc-ring" style="position:relative;width:104px;height:104px;flex:none">
              <canvas data-fc="ring" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%"></canvas>
              <div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center">
                <span data-fc="reps" class="fc-reps" style="font-size:44px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums">0</span>
                <span data-fc="unit" style="font-size:12px;${SOFT}">reps</span>
              </div>
            </div>
            <div data-fc="meta" style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px">
                <span data-fc="badge" class="badge badge-dot" style="${BADGE_WAIT}">Get in position</span>
                <span data-fc="angle" style="font-size:13px;font-variant-numeric:tabular-nums;${SOFT}"></span>
              </div>
              <canvas data-fc="graph" aria-hidden="true" style="display:block;width:100%;height:${GRAPH_HEIGHT}px"></canvas>
              <div data-fc="limit" class="hidden" style="margin-top:8px">
                <span data-fc="limitchip" class="badge badge-dot" style="${BADGE_WAIT}"></span>
                <p data-fc="limitnote" style="margin:6px 0 0;font-size:12px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;${SOFT}"></p>
              </div>
            </div>
          </div>
          <div data-fc="report" class="hidden" style="flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;margin:0 -4px;padding:0 4px"></div>
          <p data-fc="status" class="fc-status" role="status" aria-live="polite" style="margin:10px 0 0;font-size:15px;line-height:1.45;min-height:1.45em"></p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px">
            ${manual ? '' : `<button class="btn btn-primary hidden" data-fc="use" style="flex:1 1 100%;min-height:48px;border-radius:999px">Use reps</button>`}
            <button class="btn btn-ghost" data-fc="close" data-dismiss style="flex:1 1 120px;min-height:48px;border-radius:999px;color:var(--bg-surface) !important;border:1px solid color-mix(in srgb, var(--bg-surface) 30%, transparent)">${manual ? 'Close' : 'Cancel'}</button>
            ${manual ? '' : `<button class="btn btn-primary" data-fc="start" style="flex:1 1 160px;min-height:48px;border-radius:999px">Start camera</button>
            <button class="btn btn-primary hidden" data-fc="stop" style="flex:1 1 160px;min-height:48px;border-radius:999px">Stop</button>`}
          </div>
        </div>
      </div>`;
    modal.querySelector('[data-fc="name"]').textContent = exerciseName || 'Exercise';
    return modal;
  }

  function _resultMessage(s) {
    const byHand = 'Enter your reps by hand if you did them.';
    if (s.hold) {
      if (!s.started) return 'I never saw you settle into your hold, so nothing was timed.';
      return s.holdSeconds ? `You held steady for ${s.holdSeconds} seconds.` : 'The hold was too short to time.';
    }
    if (!s.started) return `I never saw you hold a starting position, so nothing was counted. ${byHand}`;
    if (s.reps === 0) {
      if (s.shallow > 0) return `No rep reached the full range, so none were counted. ${byHand}`;
      return s.joint === null ? `I did not see enough movement to count. ${byHand}` : `No reps counted. ${byHand}`;
    }
    let detail = '';
    const shown = (v) => Math.round(FormCheckEngine.shownAngle(s.joint, v));   // the same convention as the live number
    if (s.highestAngle != null) { const a = shown(s.deepestAngle), b = shown(s.highestAngle); detail = `, ${String(s.label || 'joint').toLowerCase()} moving between about ${Math.min(a, b)}${s.unit} and ${Math.max(a, b)}${s.unit}`; }
    else if (s.deepestAngle != null) detail = `, deepest knee bend about ${shown(s.deepestAngle)}°`;
    return s.reliable
      ? `${s.reps} reps counted${detail}.`
      : `${s.reps} reps counted${detail}. I lost sight of you for part of the set, so check the count before using it.`;
  }

  function open({ exerciseName, onUse } = {}) {
    if (!supports()) return;
    const profile = FormCheckEngine.profileFor(exerciseName);
    const modal = _build(exerciseName, profile);
    const opener = document.activeElement;
    document.body.appendChild(modal);
    const q = (k) => modal.querySelector(`[data-fc="${k}"]`);
    const video = q('video'), canvas = q('canvas'), graph = q('graph'), ring = q('ring'), stage = q('stage');
    const dismiss = modal.querySelector('[data-dismiss]');
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const setStatus = (text) => { const el = q('status'); if (el.textContent !== text) el.textContent = text; };   // skip identical writes so the live region only speaks on a change
    let reserve = 0, stream = null, closed = false, raf = 0, running = false, counter = null, aspect = 1, lastTs = -1, voiceOn = true;
    let colors = null, cueFilter = null, series = [], setMarks = [], history = [], marks = [], lastReps = 0, wasReady = false, readyUntil = 0, lastDrawn = null, lastSeen = 0, shownProgress = 0, pulseUntil = 0;
    let limitState = { status: 'none', limits: [] }, monitor = null, gate = null, alertUntil = 0, pillFont = '';   // coach limits for this client
    if (reduceMotion) stage.style.transition = 'none';
    const show = (k, on) => q(k).classList.toggle('hidden', !on);
    const hasVoice = typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';
    if (window.innerHeight < 500) show('hero', false);   // landscape phones: the headline would sit behind the panel
    const isHold = profile.kind === 'hold';
    if (!hasVoice || isHold) q('voice').classList.add('hidden');
    if (isHold) { q('panel').dataset.hold = '1'; q('unit').textContent = 'seconds'; graph.classList.add('hidden'); }

    const stopCamera = () => {
      running = false;
      cancelAnimationFrame(raf);
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
      video.srcObject = null;
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };   // also when focus fell to the page behind
    const close = () => {
      closed = true;
      document.removeEventListener('keydown', onKey);
      stopCamera();
      if (hasVoice) window.speechSynthesis.cancel();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('resize', fitAll);
      window.removeEventListener('resize', onPanelSize);
      if (panelWatch) panelWatch.disconnect();
      modal.remove();
      if (opener && document.contains(opener)) opener.focus();   // hand focus back to the button that opened the dialog
    };
    document.addEventListener('keydown', onKey);
    // Never leave the camera on when the page is not in front.
    const onHide = () => { if (document.hidden && running) finishRun(); };
    document.addEventListener('visibilitychange', onHide);

    // Canvases draw in CSS pixels; this keeps them sharp on high-density screens.
    function prep(cv) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      return { ctx, w, h };
    }
    const fitAll = () => { [canvas, graph, ring].forEach((cv) => { if (cv.clientWidth) prep(cv); }); };
    window.addEventListener('resize', fitAll);
    window.addEventListener('resize', onPanelSize);

    // Landmarks are 0..1 over the whole camera frame; the video is cropped to fill the screen, so map them the same way.
    function frameToScreen(w, h) {
      const f = FormCheckEngine.stageFit(video.videoWidth || 640, video.videoHeight || 480, w, h, reserve > 0);
      if (video.style.objectFit !== f.objectFit) video.style.objectFit = f.objectFit;   // one source of truth: the picture is shown the way it is mapped
      return (p) => [f.ox + p.x * f.dw, f.oy + p.y * f.dh];
    }

    // Portrait phones: while the camera runs the panel is shorter and the picture ends where the panel starts, so the legs are never under it.
    function layoutStage() {
      const panel = q('panel'), box = q('dialog').getBoundingClientRect();
      const portrait = running && box.height > box.width;
      panel.classList.toggle('fc-compact', portrait);   // before measuring, so the reserve is for the compact panel
      const p = panel.getBoundingClientRect();
      const next = portrait ? FormCheckEngine.stageReserve(box.width, box.height, p.top - box.top, reserve) : 0;
      if (next !== reserve || stage.style.bottom === '') {
        reserve = next;
        stage.style.bottom = reserve + 'px';
        fitAll();
      }
    }
    function onPanelSize() { if (running) layoutStage(); }
    let panelWatch = null;

    // The client's own body, drawn on their joints: smoothed, faded where tracking is weak, drawn in from the torso when they step into view.
    const skin = { pts: {}, born: 0, trail: [], arcDir: {}, geo: {}, labelMode: {}, boxBottom: null, boxAt: 0 };   // geo: where each joint's reading sits (vertex and direction away from the bend)
    const clamp01 = (v) => Math.max(0, Math.min(1, v));
    function drawBody(lm, points, now, info, lv) {
      const { ctx, w, h } = prep(canvas);
      if (!lm) { skin.born = 0; skin.pts = {}; skin.trail = []; skin.arcDir = {}; skin.labelMode = {}; return; }
      skin.geo = {};
      if (!skin.born) skin.born = now;
      const map = frameToScreen(w, h);
      const present = (i) => lm[i] && (lm[i].visibility || 0);
      const alphaOf = (i) => clamp01((present(i) - 0.35) / 0.3);          // joints fade in and out with how well they are seen
      TRACKED.forEach((i) => {                                              // light smoothing keeps the overlay steady on a shaky phone
        if (!present(i)) return;
        const [x, y] = map(lm[i]), prev = skin.pts[i];
        skin.pts[i] = prev ? [prev[0] + (x - prev[0]) * 0.55, prev[1] + (y - prev[1]) * 0.55] : [x, y];
      });
      const P = (i) => skin.pts[i];
      const fade = clamp01(1 - (now - lastSeen) / 300);
      const reveal = reduceMotion ? 1 : 1 - Math.pow(1 - clamp01((now - skin.born) / 1000), 3);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';

      // torso: a soft translucent panel between shoulders and hips
      if ([11, 12, 23, 24].every((i) => alphaOf(i) > 0)) {
        const [a, b, c, d] = [11, 12, 24, 23].map(P);
        const g = ctx.createLinearGradient(0, Math.min(a[1], b[1]), 0, Math.max(c[1], d[1]));
        g.addColorStop(0, colors.accent); g.addColorStop(1, colors.paper);
        ctx.globalAlpha = 0.2 * reveal * fade; ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath(); ctx.fill();
        ctx.globalAlpha = 0.5 * reveal * fade; ctx.strokeStyle = colors.paper; ctx.lineWidth = 1.5; ctx.stroke();
      }
      // head ring and neck
      if (alphaOf(0) > 0 && alphaOf(11) > 0 && alphaOf(12) > 0) {
        const n = P(0), sl = P(11), sr = P(12);
        const seenNow = (i) => alphaOf(i) > 0 && P(i);   // an ear no longer seen must not keep sizing the head from its old position
        const { R, mid, end } = FormCheckEngine.neckGeometry(n, sl, sr, seenNow(7) && seenNow(8) ? P(7) : null, seenNow(7) && seenNow(8) ? P(8) : null, alphaOf(23) > 0 && alphaOf(24) > 0 ? [(P(23)[0] + P(24)[0]) / 2, (P(23)[1] + P(24)[1]) / 2] : alphaOf(23) > 0 ? P(23) : alphaOf(24) > 0 ? P(24) : null);   // side on, one hip is enough: the two nearly coincide
        ctx.strokeStyle = colors.paper; ctx.globalAlpha = 0.7 * reveal * fade; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(mid[0], mid[1]); ctx.lineTo(end[0], end[1]); ctx.stroke();
        ctx.strokeStyle = colors.accent; ctx.globalAlpha = 0.25 * reveal * fade; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.arc(n[0], n[1], R, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = colors.paper; ctx.globalAlpha = 0.85 * reveal * fade; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(n[0], n[1], R, 0, Math.PI * 2); ctx.stroke();
      }
      // limbs: a wide faint aura, a brighter glow and a crisp core, shading from white at the root to the accent at the tip
      LIMBS.forEach(([from, to, delay]) => {
        const al = Math.min(alphaOf(from), alphaOf(to)) * fade;
        const t = clamp01((reveal - delay) / 0.4);
        if (al <= 0 || t <= 0) return;
        const A = P(from), B = P(to), E = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
        const g = ctx.createLinearGradient(A[0], A[1], B[0], B[1]);
        g.addColorStop(0, colors.paper); g.addColorStop(1, colors.accent);
        ctx.strokeStyle = g;
        [[14, 0.1], [7, 0.3], [2.6, 0.95]].forEach(([width, a]) => { ctx.globalAlpha = al * a; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(E[0], E[1]); ctx.stroke(); });
      });
      // joints
      JOINTS.forEach((i, n) => {
        const al = alphaOf(i) * fade * clamp01(reveal * 1.4 - (n % 6) * 0.05);
        if (al <= 0) return;
        const [x, y] = P(i);
        ctx.globalAlpha = al * 0.35; ctx.fillStyle = colors.accent; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = al; ctx.fillStyle = colors.paper; ctx.beginPath(); ctx.arc(x, y, 3.6, 0, Math.PI * 2); ctx.fill();
      });
      ctx.globalAlpha = 1;
      const owned = FormCheckEngine.ownsJoint(lv, info);   // a coach limit on the counted joint gives that joint its number and its arc
      drawFocus(ctx, points, now, info, fade, owned);
      try { drawLimits(ctx, lv, now, fade); } catch (e) { monitor = null; limitState = { status: 'error', limits: [] }; showLimitChip(null); console.warn('[form-check] limit drawing off:', e && e.message); }   // a drawing bug must not freeze the camera
      try { drawLabels(ctx, info, lv, fade, w, now); } catch (e) { console.warn('[form-check] labels off:', e && e.message); }   // a label bug must not switch the coach's limits off
    }

    // The coach's limits, drawn on the joints they apply to: coloured zones around the joint (the two that matter most),
    // the limb in the zone it is in, numbered joints and a ring that pulses in red.
    function drawLimits(ctx, lv, now, fade) {
      if (!lv || !lv.arms.length) return;
      const rank = { red: 0, amber: 1, green: 2 };
      const full = lv.arms.filter((a) => a.zone !== 'unknown').sort((x, y) => rank[x.zone] - rank[y.zone]).slice(0, 2);   // with many limits only the two that matter get the full dial
      const dots = [];   // drawn after the lines, worst first, so two limits on one joint show one number in the worse colour
      lv.arms.forEach((a, ai) => {
        if (a.zone === 'unknown') return;   // out of view: do not draw it at its last position
        const m = FormCheckEngine.LIMIT_MEASURES[a.measure];
        const P4 = a.points.map((i) => skin.pts[i]);
        let prox, V, D, W = null, Darc = null;
        if (m.mid) {   // trunk: hip middle, shoulder middle, and a point straight above the hip to measure the lean from
          if (!P4.every(Boolean)) return;
          V = [(P4[0][0] + P4[1][0]) / 2, (P4[0][1] + P4[1][1]) / 2]; D = [(P4[2][0] + P4[3][0]) / 2, (P4[2][1] + P4[3][1]) / 2];
          prox = { x: V[0], y: V[1] - 100 };
        } else {
          if (!P4[0] || !P4[1] || !P4[2]) return;
          V = P4[1]; D = P4[2]; W = P4[3] || null; prox = { x: P4[0][0], y: P4[0][1] };
          if (a.measure === 'ankle_dorsiflexion') {   // points are knee, ankle, heel, toe: the angle is measured along heel to toe
            if (!W) return;
            Darc = [V[0] + W[0] - D[0], V[1] + W[1] - D[1]];
          }
        }
        const zone = colors[a.zone] || colors.paper;
        const xy = (p) => ({ x: p[0], y: p[1] });   // limitArc takes {x, y} points
        if (full.includes(a)) {
          ctx.lineCap = 'butt'; ctx.lineWidth = 5;
          FormCheckEngine.bandsForRange(a.limit, m.range).forEach((b) => {
            const [a0, a1, ccw, dir] = FormCheckEngine.limitArc(prox, xy(V), xy(Darc || D), b, m.conv, skin.arcDir[ai]);
            skin.arcDir[ai] = dir;
            ctx.globalAlpha = 0.55 * fade; ctx.strokeStyle = colors[b.zone];
            ctx.beginPath(); ctx.arc(V[0], V[1], 44, a0, a1, ccw); ctx.stroke();
          });
        }
        ctx.lineCap = 'round'; ctx.strokeStyle = zone; ctx.lineWidth = 4;
        ctx.globalAlpha = 0.9 * fade;
        ctx.beginPath(); ctx.moveTo(V[0], V[1]); ctx.lineTo(D[0], D[1]); if (W) ctx.lineTo(W[0], W[1]); ctx.stroke();
        if (a.zone === 'red') {
          const pulse = reduceMotion ? 0 : Math.sin(now / 140) * 3;
          ctx.lineWidth = 3; ctx.globalAlpha = fade; ctx.beginPath(); ctx.arc(V[0], V[1], 18 + pulse, 0, Math.PI * 2); ctx.stroke();
        }
        (m.mid ? [V, D] : Darc ? [P4[0], V] : [P4[0], V, D]).forEach((p, n) => {   // the ankle limit marks knee and ankle only: no joint on the foot
          if (p) dots.push({ p, n, key: m.mid ? 'mid' + n : a.points[n], zone, rank: rank[a.zone] });
        });
        skin.geo[m.mid ? 'mid' : a.points[1]] = { x: V[0], y: V[1], out: awayFromBend(prox, V, Darc || D) };
      });
      const seen = new Set(), joints = [];   // one dot per body joint, in the colour of the worst limit on it
      dots.sort((x, y) => x.rank - y.rank).forEach((d) => {
        if (seen.has(d.key)) return;
        seen.add(d.key); joints.push(d);
      });
      joints.forEach((d) => plainPoint(ctx, d.p[0], d.p[1], d.zone, fade));
      ctx.globalAlpha = 1;
    }

    // A joint of a limit: a plain dot in the zone colour. Its name and angle are the pill beside it (drawLabels).
    function plainPoint(ctx, x, y, fill, alpha) {
      ctx.globalAlpha = alpha; ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2); ctx.fill();
    }

    // The direction pointing away from the inside of the bend at a joint (a unit vector, canvas coordinates).
    function awayFromBend(prox, V, D) {
      const u = (px, py) => { const l = Math.hypot(px, py) || 1; return [px / l, py / l]; };
      const a = u(prox.x - V[0], prox.y - V[1]), b = u(D[0] - V[0], D[1] - V[1]);
      const sx = a[0] + b[0], sy = a[1] + b[1], l = Math.hypot(sx, sy);
      return l < 0.2 ? { x: -1, y: 0 } : { x: -sx / l, y: -sy / l };   // near straight: to the viewer's right (the stage is mirrored)
    }

    // One pill per joint, "Name angle", beside its joint, placed so none overlap. Drawn last, over every layer.
    function drawLabels(ctx, info, lv, fade, w, now) {
      const readings = FormCheckEngine.jointReadings(info, lv).filter((r) => skin.geo[r.key]);
      if (!readings.length) return;
      if (skin.boxBottom == null || now - skin.boxAt > 500) {   // the panel covers the lower part of the stage; keep pills above it
        const pr = q('panel').getBoundingClientRect(), cr = canvas.getBoundingClientRect();
        skin.boxBottom = pr.height ? Math.max(60, pr.top - cr.top - 8) : cr.height; skin.boxAt = now;
      }
      ctx.save(); ctx.font = pillFont || `600 13px ${getComputedStyle(canvas).fontFamily}`;
      const items = readings.map((r) => ({ key: r.key, text: r.text, x: skin.geo[r.key].x, y: skin.geo[r.key].y, out: skin.geo[r.key].out, w: ctx.measureText(r.text).width + 16, h: 24 }));
      ctx.restore();
      const spots = FormCheckEngine.placeLabels(items, { w, bottom: skin.boxBottom }, skin.labelMode);
      skin.labelMode = {};
      items.forEach((it) => { const s = spots[it.key]; if (s) { skin.labelMode[it.key] = s.mode; pill(ctx, s.x, s.y, it.text, fade); } });
    }

    // The joint being counted: a fading motion trail, a pulsing halo, and the live angle drawn as an arc with its number.
    function drawFocus(ctx, points, now, info, fade, owned) {
      if (!points || !points.every((i) => skin.pts[i])) { skin.trail = []; return; }
      const pts = points.map((i) => skin.pts[i]);
      const onBody = points.map((i) => ![29, 30, 31, 32].includes(i));   // no dot or halo on the heel or the toe
      let tipAt = pts.length - 1; while (tipAt > 0 && !onBody[tipAt]) tipAt -= 1;
      const tip = pts[tipAt];
      skin.trail.push([tip[0], tip[1]]);
      if (skin.trail.length > TRAIL_FRAMES) skin.trail.shift();
      for (let n = 1; n < skin.trail.length; n += 1) {
        ctx.globalAlpha = (n / skin.trail.length) * 0.6 * fade; ctx.strokeStyle = colors.accent; ctx.lineWidth = 2 + 6 * (n / skin.trail.length);
        ctx.beginPath(); ctx.moveTo(skin.trail[n - 1][0], skin.trail[n - 1][1]); ctx.lineTo(skin.trail[n][0], skin.trail[n][1]); ctx.stroke();
      }
      ctx.globalAlpha = fade; ctx.strokeStyle = colors.accent; ctx.lineWidth = 5; ctx.shadowColor = colors.accent; ctx.shadowBlur = 16;
      ctx.beginPath(); pts.forEach((p, n) => { if (n) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.stroke();
      ctx.shadowBlur = 0;
      const pulse = reduceMotion ? 0 : Math.sin(now / 180) * 3;
      ctx.globalAlpha = 0.35 * fade; ctx.fillStyle = colors.accent; ctx.beginPath(); ctx.arc(tip[0], tip[1], 13 + pulse, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = fade; ctx.fillStyle = colors.paper; ctx.strokeStyle = colors.accent; ctx.lineWidth = 3;
      pts.forEach((p, n) => { if (!onBody[n]) return; ctx.beginPath(); ctx.arc(p[0], p[1], 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
      if (info.angle == null || pts.length === 1) return;
      // angle arc at the first joint of a lean measure, or at the middle joint of a bend measure
      const bend = pts.length >= 3, ankle4 = pts.length === 4;   // four points: knee, ankle, heel, toe (the foot runs heel to toe)
      const vertex = bend ? pts[1] : pts[0];
      const arms = ankle4 ? [pts[0], [vertex[0] + pts[3][0] - pts[2][0], vertex[1] + pts[3][1] - pts[2][1]]] : bend ? [pts[0], pts[2]] : [[vertex[0], vertex[1] + 60], pts[1]];
      skin.geo[points[bend ? 1 : 0]] = { x: vertex[0], y: vertex[1], out: awayFromBend({ x: arms[0][0], y: arms[0][1] }, vertex, arms[1]) };
      if (owned) return;   // a coach limit on this joint draws its own dial and gives the joint its number
      const a1 = Math.atan2(arms[0][1] - vertex[1], arms[0][0] - vertex[0]), a2 = Math.atan2(arms[1][1] - vertex[1], arms[1][0] - vertex[0]);
      const diff = ((a2 - a1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      if (!bend) { ctx.globalAlpha = 0.5 * fade; ctx.setLineDash([4, 5]); ctx.strokeStyle = colors.paper; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(vertex[0], vertex[1]); ctx.lineTo(arms[0][0], arms[0][1]); ctx.stroke(); ctx.setLineDash([]); }
      ctx.globalAlpha = 0.28 * fade; ctx.fillStyle = colors.accent;
      ctx.beginPath(); ctx.moveTo(vertex[0], vertex[1]); ctx.arc(vertex[0], vertex[1], 30, a1, a1 + diff, diff < 0); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 0.9 * fade; ctx.strokeStyle = colors.paper; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(vertex[0], vertex[1], 30, a1, a1 + diff, diff < 0); ctx.stroke();
    }

    // Text is drawn flipped back, because the whole camera stage is mirrored like a selfie.
    function pill(ctx, x, y, text, alpha) {
      ctx.save(); ctx.translate(x, y); ctx.scale(-1, 1);
      ctx.font = pillFont || `600 13px ${getComputedStyle(canvas).fontFamily}`;
      const tw = ctx.measureText(text).width + 16, th = 24;
      ctx.globalAlpha = 0.72 * alpha; ctx.fillStyle = colors.ink; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-tw / 2, -th / 2, tw, th, 12); else ctx.rect(-tw / 2, -th / 2, tw, th);
      ctx.fill();
      ctx.globalAlpha = alpha; ctx.fillStyle = colors.paper; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 0, 1);
      ctx.restore();
    }

    // A ring around the rep count that fills as you move away from the start and empties as you return.
    function drawRing(now, progress) {
      const { ctx, w, h } = prep(ring);
      if (!w) return;
      const cx = w / 2, cy = h / 2, r = w / 2 - 7, start = -Math.PI / 2;
      ctx.lineCap = 'round'; ctx.lineWidth = 8;
      ctx.globalAlpha = now < pulseUntil ? 0.5 : 0.22; ctx.strokeStyle = now < pulseUntil ? colors.accent : colors.paper;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = 1;
      shownProgress += (progress - shownProgress) * (reduceMotion ? 1 : 0.3);
      if (shownProgress < 0.01) return;
      ctx.strokeStyle = colors.accent; ctx.shadowColor = colors.accent; ctx.shadowBlur = 10;
      ctx.beginPath(); ctx.arc(cx, cy, r, start, start + shownProgress * Math.PI * 2); ctx.stroke();
      ctx.shadowBlur = 0;
    }

    // The counted angle over the last few seconds: a smooth line over a shaded start zone, a ring for every rep.
    function drawGraph(now, guides) {
      const { ctx, w, h } = prep(graph);
      if (!w || history.length < 2) return;
      const values = history.map((p) => p.v).concat(guides || []);
      let lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
      const pad = (hi - lo) * 0.15 || 5; lo -= pad; hi += pad;
      const X = (t) => w - ((now - t) / (GRAPH_SECONDS * 1000)) * w;
      const Y = (v) => h - 6 - ((v - lo) / (hi - lo)) * (h - 12);
      if (guides && guides.length === 3) {                                  // the band around the starting position; leaving it and coming back is a rep
        ctx.globalAlpha = 0.18; ctx.fillStyle = colors.accent;
        ctx.fillRect(0, Y(guides[2]), w, Y(guides[0]) - Y(guides[2]));
        ctx.globalAlpha = 1;
      }
      const pts = history.map((p) => [X(p.t), Y(p.v)]);
      const curve = () => {
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        for (let n = 1; n < pts.length - 1; n += 1) ctx.quadraticCurveTo(pts[n][0], pts[n][1], (pts[n][0] + pts[n + 1][0]) / 2, (pts[n][1] + pts[n + 1][1]) / 2);
        ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
      };
      curve(); ctx.lineTo(pts[pts.length - 1][0], h); ctx.lineTo(pts[0][0], h); ctx.closePath();
      ctx.globalAlpha = 0.16; ctx.fillStyle = colors.accent; ctx.fill(); ctx.globalAlpha = 1;
      curve(); ctx.strokeStyle = colors.accent; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
      ctx.fillStyle = colors.paper; ctx.lineWidth = 2;
      marks.forEach((m) => { ctx.beginPath(); ctx.arc(X(m.t), Y(m.v), 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
    }

    // The count nudges up when it changes (skipped for reduced motion); a short buzz and a spoken number confirm each rep.
    function showReps(n, now, quiet) {
      const el = q('reps');
      if (el.textContent === String(n)) return;
      el.textContent = String(n);
      if (n <= 0) return;
      if (quiet) return;
      pulseUntil = now + 450;
      if (!reduceMotion && el.animate) el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
      if (navigator.vibrate) navigator.vibrate(30);
      if (voiceOn && hasVoice && FormCheckEngine.repMaySpeak(now, alertUntil)) speak(String(n), 1.1);   // never talks over a limit alert
    }

    function speak(text, rate) {
      try {   // a speech failure must never stop the camera loop
        window.speechSynthesis.cancel();
        const u = new window.SpeechSynthesisUtterance(text); u.rate = rate || 1; window.speechSynthesis.speak(u);
      } catch (e) { console.warn('[form-check] speech failed:', e && e.message); }
    }

    // The limit chip, the one-line note under it, the alert voice and the buzz. Runs on every frame, including frames with no body.
    function handleLimits(lm, now) {
      if (!monitor) return null;
      const lv = monitor.push(lm, aspect, now);
      if (lv.events.some((e) => e.type === 'enter_red') && navigator.vibrate) navigator.vibrate([80, 60, 80]);
      const say = gate.step(FormCheckEngine.limitAlertInput(lv), now);
      if (say && voiceOn && hasVoice) {
        speak(say === 'red' ? redLine(lv) : FormCheckEngine.LIMIT_LINES.back, 1);
        alertUntil = now + (say === 'red' ? 3500 : 1500);
      }
      showLimitChip(lv);
      return lv;
    }

    // The line for the arm furthest past its end, in the words of its own joint and end.
    function redLine(view) {
      const w = FormCheckEngine.limitWorstArm(view);
      return w ? FormCheckEngine.LIMIT_LINES.red(FormCheckEngine.LIMIT_MEASURES[w.measure], w.bound) : FormCheckEngine.LIMIT_LINES.red(FormCheckEngine.LIMIT_MEASURES.shoulder_elevation);
    }

    function showLimitChip(view) {
      const chip = FormCheckEngine.limitChip(limitState, view);
      if (!chip) return;
      const el = q('limitchip');
      if (el.textContent !== chip.text) el.textContent = chip.text;
      if (el.dataset.tone !== chip.tone) { el.dataset.tone = chip.tone; el.style.cssText = chip.tone === 'red' ? BADGE_RED : chip.tone === 'ok' ? BADGE_OK : BADGE_WAIT; }
    }

    function setupLimits() {
      skin.arcDir = {}; monitor = limitState.status === 'ready' ? FormCheckEngine.createLimitMonitor(limitState.limits) : null;
      gate = FormCheckEngine.createAlertGate(); alertUntil = 0;
      const fam = getComputedStyle(canvas).fontFamily;
      pillFont = `600 13px ${fam}`;   // read once per start, not per frame
      const row = q('limit');
      const countable = FormCheckEngine.counterOptions(limitState.limits, exerciseName).countable;
      show('voice', hasVoice && (!isHold || limitState.status === 'ready'));   // a hold has no rep voice, but a limit alert still needs the mute button
      if (limitState.status === 'none') { row.classList.add('hidden'); return; }
      const tips = Array.from(new Set(limitState.limits.map((l) => FormCheckEngine.LIMIT_MEASURES[l.measure].tip)));
      const notes = Array.from(new Set(limitState.limits.map((l) => l.note).filter(Boolean)));
      const note = limitState.status === 'error'
        ? "Your coach's limits could not be loaded, so they are not being checked. Form Check works as normal."
        : `A form guide, not a clinical measurement. ${countable ? '' : 'Reps cannot be counted with this limit, so count them by hand. '}${tips.join(' ')} ${notes.length ? 'Coach note: ' + notes.join(' / ') + '.' : ''}`.trim();
      q('limitnote').textContent = note; q('limitnote').title = note;   // clamped to three lines; the full text is in the tooltip
      showLimitChip(null);
      row.classList.remove('hidden');
    }

    function showBadge(st) {
      const lost = st.cue === 'step_back' || st.cue === 'no_body';
      const live = st.hold ? (st.steady ? 'Holding' : 'Paused') : 'Counting';
      const [text, tone] = lost ? ['Cannot see you', BADGE_WAIT] : (st.ready && (!st.hold || st.steady) ? [live, BADGE_OK] : [st.ready ? live : 'Get in position', BADGE_WAIT]);
      const el = q('badge');
      if (el.textContent !== text) { el.textContent = text; el.style.cssText = tone; }
    }

    function track(st, now) {
      if (st.angle != null && st.ready) { series.push({ t: now, v: st.angle }); if (series.length > 4000) series.shift(); }
      if (st.reps > lastReps && st.angle != null) setMarks.push({ t: now, v: st.angle });
      if (st.angle != null && st.ready) history.push({ t: now, v: st.angle });
      while (history.length && now - history[0].t > GRAPH_SECONDS * 1000) history.shift();
      while (marks.length && now - marks[0].t > GRAPH_SECONDS * 1000) marks.shift();
      if (st.reps > lastReps && st.angle != null) marks.push({ t: now, v: st.angle });
      lastReps = st.reps;
    }

    function tick(landmarker) {
      if (!running) return;
      if (video.readyState >= 2 && video.currentTime !== lastTs) {
        lastTs = video.currentTime;
        const now = performance.now();
        const res = landmarker.detectForVideo(video, now);
        const lm = res && res.landmarks && res.landmarks[0];
        const st = counter.push(lm, aspect, now);
        let lv = null;
        try { lv = handleLimits(lm, now); } catch (e) { monitor = null; console.warn('[form-check] limits off:', e && e.message); }
        if (typeof window.FormCheckTrace === 'function') window.FormCheckTrace(st);   // numbers only; the local test page uses it
        showReps(st.hold ? Math.floor(st.holdSeconds) : st.reps, now, st.hold);
        showBadge(st);
        const reading = FormCheckEngine.panelReading(st, lv);
        q('angle').textContent = reading ? `${reading}${st.lastScore == null ? '' : ` · last rep ${st.lastScore}`}` : '';
        if (st.ready && !wasReady) readyUntil = now + 2500;
        wasReady = st.ready;
        const cue = cueFilter(st.cue, now);
        // red is also said in words, so it does not rely on colour or sound alone
        setStatus(lv && lv.worst === 'red' ? redLine(lv) : (cue ? CUES[cue] : (now < readyUntil ? 'Ready. Start your first rep.' : '')));
        track(st, now);
        if (lm) { lastDrawn = { lm, points: st.angle == null ? null : st.points, lv }; lastSeen = now; }
        else if (now - lastSeen > 300) lastDrawn = null;   // keep the last pose for a moment so the overlay does not blink
        drawBody(lastDrawn && lastDrawn.lm, lastDrawn && lastDrawn.points, now, st, lastDrawn && lastDrawn.lv);
        drawRing(now, st.progress || 0);
        drawGraph(now, st.guides);
      }
      raf = requestAnimationFrame(() => tick(landmarker));
    }


    const scoreInk = (n) => (n >= 80 ? colors.accent : (n >= 50 ? 'var(--amber)' : 'var(--rose)'));
    const bar = (n) => `<span aria-hidden="true" style="display:block;height:6px;border-radius:3px;background:color-mix(in srgb, var(--bg-surface) 16%, transparent)"><span style="display:block;height:100%;width:${n}%;border-radius:3px;background:${scoreInk(n)}"></span></span>`;
    const avg = (rows, k) => Math.round(rows.reduce((t, r) => t + r[k], 0) / rows.length);

    // The whole set on one line: where every rep went, with a dot at the top of each.
    function drawSet() {
      const cv = q('set'); if (!cv || series.length < 2) return;
      const { ctx, w, h } = prep(cv);
      const t0 = series[0].t, span = series[series.length - 1].t - t0 || 1;
      const vs = series.map((p) => p.v); let lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
      const pad = (hi - lo) * 0.12 || 5; lo -= pad; hi += pad;
      const X = (t) => ((t - t0) / span) * w, Y = (v) => h - 6 - ((v - lo) / (hi - lo)) * (h - 12);
      ctx.beginPath(); series.forEach((p, n) => { if (n) ctx.lineTo(X(p.t), Y(p.v)); else ctx.moveTo(X(p.t), Y(p.v)); });
      ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.globalAlpha = 0.16; ctx.fillStyle = colors.accent; ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); series.forEach((p, n) => { if (n) ctx.lineTo(X(p.t), Y(p.v)); else ctx.moveTo(X(p.t), Y(p.v)); });
      ctx.strokeStyle = colors.accent; ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke();
      ctx.fillStyle = colors.paper; setMarks.forEach((m) => { ctx.beginPath(); ctx.arc(X(m.t), Y(m.v), 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
    }

    // The report card: one score for the set, three skills, a graph, one thing to work on, and every rep.
    function renderReport(s) {
      const rows = s.repDetails || [];
      const box = q('report');
      if (s.hold) {
        if (!s.holdSeconds) { show('report', false); return; }
        box.innerHTML = `
          <p style="margin:0;font-size:12px;${SOFT}">Held steady</p>
          <p style="margin:0 0 14px;font-size:56px;line-height:1;font-weight:700;letter-spacing:-0.02em;font-variant-numeric:tabular-nums">${s.holdSeconds}<span style="font-size:18px;${SOFT}"> seconds</span></p>
          <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:14px">
            <div style="border:1px solid color-mix(in srgb, var(--bg-surface) 18%, transparent);border-radius:16px;padding:10px 12px"><p style="margin:0 0 4px;font-size:12px;${SOFT}">Longest steady stretch</p><p style="margin:0;font-size:24px;font-weight:700;font-variant-numeric:tabular-nums">${s.longestSteady} s</p></div>
            <div style="border:1px solid color-mix(in srgb, var(--bg-surface) 18%, transparent);border-radius:16px;padding:10px 12px"><p style="margin:0 0 4px;font-size:12px;${SOFT}">Steady share</p><p style="margin:0 0 6px;font-size:24px;font-weight:700;font-variant-numeric:tabular-nums">${Math.round(s.steadyShare * 100)}%</p>${bar(Math.round(s.steadyShare * 100))}</div>
          </div>
          ${s.coaching ? `<p style="margin:0 0 14px;padding:12px 14px;border-radius:16px;font-size:15px;line-height:1.45;font-weight:600;background:color-mix(in srgb, var(--amber) 22%, transparent);border:1px solid color-mix(in srgb, var(--amber) 50%, transparent)">${s.coaching}</p>` : ''}
          <p style="margin:0;font-size:12px;line-height:1.5;${SOFT}">Enter the time by hand in your log if you need it. This is a guide, not a medical measurement.</p>`;
        show('report', true);
        return;
      }
      if (!rows.length) { show('report', false); return; }
      const tiles = [['Range', avg(rows, 'scoreRange')], ['Tempo', avg(rows, 'scoreTempo')], ['Steady', avg(rows, 'scoreSteady')]];
      box.innerHTML = `
        <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-bottom:14px">
          <div><p style="margin:0;font-size:12px;${SOFT}">Form score</p>
            <p style="margin:0;font-size:56px;line-height:1;font-weight:700;letter-spacing:-0.02em;font-variant-numeric:tabular-nums;color:${scoreInk(s.score)}">${s.score}<span style="font-size:18px;${SOFT}"> /100</span></p></div>
          <div style="text-align:right"><p style="margin:0;font-size:12px;${SOFT}">${rows.length === 1 ? '1 rep' : rows.length + ' reps'}</p>
            <p style="margin:0;font-size:18px;font-weight:600;font-variant-numeric:tabular-nums">${(rows.reduce((t, r) => t + r.back, 0) / rows.length).toFixed(1)} s return</p></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px">
          ${tiles.map(([name, n]) => `<div style="border:1px solid color-mix(in srgb, var(--bg-surface) 18%, transparent);border-radius:16px;padding:10px 12px"><p style="margin:0 0 4px;font-size:12px;${SOFT}">${name}</p><p style="margin:0 0 6px;font-size:24px;font-weight:700;font-variant-numeric:tabular-nums">${n}</p>${bar(n)}</div>`).join('')}
        </div>
        <p style="margin:0 0 6px;font-size:12px;${SOFT}">${s.label ? s.label + ' over the set' : 'Movement over the set'}</p>
        <canvas data-fc="set" aria-hidden="true" style="display:block;width:100%;height:96px;margin-bottom:14px"></canvas>
        ${s.coaching ? `<p style="margin:0 0 14px;padding:12px 14px;border-radius:16px;font-size:15px;line-height:1.45;font-weight:600;background:color-mix(in srgb, var(--amber) 22%, transparent);border:1px solid color-mix(in srgb, var(--amber) 50%, transparent)">${s.coaching}</p>` : ''}
        <ol style="list-style:none;margin:0;padding:0;display:grid;gap:8px" aria-label="Score for each rep">
          ${rows.map((r) => `<li style="display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px"><span style="font-size:13px;${SOFT}">Rep ${r.rep}</span><span style="min-width:0">${bar(r.score)}<span style="display:block;margin-top:3px;font-size:12px;${SOFT}">Out ${r.out.toFixed(1)} s · back ${r.back.toFixed(1)} s</span></span><span style="font-size:16px;font-weight:700;font-variant-numeric:tabular-nums;color:${scoreInk(r.score)}">${r.score}</span></li>`).join('')}
        </ol>
        <p style="margin:14px 0 0;font-size:12px;line-height:1.5;${SOFT}">A guide to your range and tempo. It is not a medical measurement.</p>`;
      show('report', true);
      drawSet();
    }

    function finishRun() {
      stopCamera();
      if (hasVoice) window.speechSynthesis.cancel();
      stage.style.opacity = '0';
      if (panelWatch) panelWatch.disconnect();
      running = false; layoutStage(); stage.style.bottom = '';   // the report panel is laid out as before
      drawBody(null, null, performance.now(), {});
      const s = counter.summary();
      show('stop', false); show('start', true); q('start').textContent = 'Try again'; q('start').style.flexBasis = '120px';
      dismiss.classList.remove('hidden'); dismiss.textContent = 'Close';
      show('live', false); show('hero', false);
      setStatus(_resultMessage(s) + (s.score == null ? '' : ` Form score ${s.score} out of 100.`));
      const use = q('use');
      show('use', s.reps > 0);
      if (s.reps > 0) { use.textContent = `Use ${s.reps} reps`; use.dataset.reps = String(s.reps); }
      const panel = q('panel');
      if (s.reps > 0) { panel.style.top = 'calc(72px + env(safe-area-inset-top))'; panel.style.display = 'flex'; panel.style.flexDirection = 'column'; }
      renderReport(s);
      if (s.reps > 0) q('use').focus(); else q('start').focus();
    }

    function resetPanel() {
      const panel = q('panel');
      panel.style.top = ''; panel.style.display = ''; panel.style.flexDirection = '';
      show('report', false); q('report').innerHTML = '';
    }

    async function start() {
      show('use', false);
      resetPanel();
      q('start').disabled = true;
      setStatus('Starting the camera. The first time can take a few seconds…');
      const limitsP = (window.MovementLimits && window.MovementLimits.loadMine) ? window.MovementLimits.loadMine(exerciseName) : Promise.resolve({ status: 'none', limits: [] });   // never rejects; read once per start so a raised limit is picked up
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
        if (closed) { stopCamera(); return; }   // dialog was closed while the permission prompt was open
        video.srcObject = stream;
        await video.play();
        const landmarker = await loadLandmarker();
        if (closed) { stopCamera(); return; }   // closed while the pose model was downloading
        aspect = (video.videoWidth || 640) / (video.videoHeight || 480);
        limitState = await limitsP;
        if (closed) { stopCamera(); return; }
        show('intro', false); show('hero', false); show('live', true); show('start', false); show('stop', true);
        dismiss.classList.add('hidden'); show('meta', true); q('live').style.justifyContent = '';
        stage.style.opacity = '1';
        q('live').style.display = 'flex';
        fitAll();
        reserve = 0; stage.style.bottom = '';
        colors = readColors(); cueFilter = createCueFilter();
        history = []; marks = []; series = []; setMarks = []; lastReps = 0; wasReady = false; readyUntil = 0; lastDrawn = null; lastSeen = 0; shownProgress = 0; pulseUntil = 0;
        counter = FormCheckEngine.createCounter(exerciseName, FormCheckEngine.counterOptions(limitState.limits, exerciseName));
        setupLimits();
        q('reps').textContent = '0'; q('angle').textContent = '';
        q('badge').textContent = 'Get in position'; q('badge').style.cssText = BADGE_WAIT;
        setStatus(CUES.get_ready);
        running = true; lastTs = -1;
        layoutStage();
        if (window.ResizeObserver) { panelWatch = new ResizeObserver(onPanelSize); panelWatch.observe(q('panel')); }
        tick(landmarker);
      } catch (e) {
        stopCamera();
        window.Monitoring && window.Monitoring.captureIssue('form_check', e && e.name === 'NotAllowedError' ? 'camera_denied' : 'start_failed');
        setStatus(e && e.name === 'NotAllowedError'
          ? 'Camera access is blocked. Allow the camera for this site, then try again.'
          : 'The form check cannot start on this device. You can still enter your reps by hand.');
      } finally { q('start').disabled = false; }
    }

    modal.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const items = Array.from(modal.querySelectorAll('button')).filter((b) => !b.disabled && b.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    modal.querySelectorAll('[data-fc="close"]').forEach((b) => b.addEventListener('click', close));
    if (profile.kind === 'manual') { dismiss.focus(); return; }
    q('voice').addEventListener('click', () => {
      voiceOn = !voiceOn;
      q('voice').setAttribute('aria-pressed', String(voiceOn));
      if (!voiceOn && hasVoice) window.speechSynthesis.cancel();
    });
    q('start').addEventListener('click', start);
    q('start').focus();
    q('stop').addEventListener('click', finishRun);
    q('use').addEventListener('click', () => {
      const reps = Number(q('use').dataset.reps || 0);
      close();
      if (reps > 0 && typeof onUse === 'function') onUse(reps);
    });
  }

  window.FormCheck = { supports, open };
})();
