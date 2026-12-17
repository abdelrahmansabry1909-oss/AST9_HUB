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
  const GRAPH_SECONDS = 10, GRAPH_HEIGHT = 72;
  const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]];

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
    return {
      accent: tok('--nc-teal', tok('--primary', 'currentColor')),
      ink: tok('--text-primary', 'currentColor'),
      paper: tok('--bg-surface', 'currentColor'),
      guide: tok('--border-strong', 'currentColor'),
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

  function _build(exerciseName, profile) {
    const manual = profile.kind === 'manual';
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = 'modal-form-check';
    modal.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="fc-title" style="max-width:480px">
        <div class="modal-header">
          <div style="min-width:0">
            <h3 id="fc-title" data-fc="name" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></h3>
            <p style="margin:2px 0 0;font-size:12px;color:var(--text-secondary)">Form check</p>
          </div>
          <button class="btn-icon" data-fc="close" aria-label="Close">✕</button>
        </div>
        <div class="modal-body">
          <div data-fc="intro">
            <p style="margin:0 0 10px;font-size:14px;line-height:1.5">${profile.setup}</p>
            ${manual ? '' : `<ol style="margin:0 0 12px;padding-left:20px;font-size:14px;line-height:1.6;color:var(--text-secondary)">
              <li>Hold your starting position still for a second.</li>
              <li>Do your reps at your own pace. Stop if anything hurts.</li>
            </ol>`}
          </div>
          <p data-fc="privacy" class="${manual ? 'hidden' : ''}" style="margin:0;font-size:12px;line-height:1.5;color:var(--text-secondary)">
            The camera is read on this phone only. Nothing is recorded, uploaded or saved. This is a guide, not a medical measurement.
          </p>
          <div data-fc="stage" class="hidden" style="position:relative;border-radius:12px;overflow:hidden;aspect-ratio:4/3;margin:0 auto">
            <video data-fc="video" aria-label="Live camera preview" playsinline muted style="width:100%;height:100%;object-fit:cover;display:block;transform:scaleX(-1)"></video>
            <canvas data-fc="canvas" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;transform:scaleX(-1)"></canvas>
          </div>
          <div data-fc="stats" class="hidden" style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-top:12px">
            <div style="display:flex;align-items:baseline;gap:8px">
              <span data-fc="reps" style="font-size:56px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums;display:inline-block">0</span>
              <span style="font-size:14px;color:var(--text-secondary)">reps</span>
            </div>
            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">
              <span data-fc="badge" class="badge badge-dot badge-pending">Get in position</span>
              <span data-fc="angle" style="font-size:13px;font-variant-numeric:tabular-nums;color:var(--text-secondary)"></span>
            </div>
          </div>
          <div data-fc="graphwrap" class="hidden" style="margin-top:12px;border:1px solid var(--border-default);border-radius:12px;background:var(--bg-sunken);overflow:hidden">
            <div style="display:flex;justify-content:space-between;gap:8px;padding:8px 12px 0;font-size:12px;color:var(--text-secondary)">
              <span data-fc="graphlabel">Movement, last ${GRAPH_SECONDS} seconds</span>
              <span style="display:inline-flex;align-items:center;gap:6px"><span aria-hidden="true" style="width:10px;height:10px;border-radius:3px;background:var(--nc-teal);opacity:.3"></span>start position</span>
            </div>
            <canvas data-fc="graph" aria-hidden="true" style="display:block;width:100%;height:${GRAPH_HEIGHT}px"></canvas>
          </div>
          <p data-fc="status" role="status" aria-live="polite" style="margin:12px 0 0;font-size:15px;line-height:1.45;min-height:2.9em"></p>
        </div>
        <div class="modal-footer">
          <button class="btn btn-ghost" data-fc="close" data-dismiss>${manual ? 'Close' : 'Cancel'}</button>
          ${manual ? '' : `<button class="btn btn-primary" data-fc="start">Start camera</button>
          <button class="btn btn-primary hidden" data-fc="stop">Stop</button>
          <button class="btn btn-primary hidden" data-fc="use">Use reps</button>`}
        </div>
      </div>`;
    modal.querySelector('[data-fc="name"]').textContent = exerciseName || 'Exercise';
    return modal;
  }

  function _resultMessage(s) {
    const byHand = 'Enter your reps by hand if you did them.';
    if (!s.started) return `I never saw you hold a starting position, so nothing was counted. ${byHand}`;
    if (s.reps === 0) {
      if (s.shallow > 0) return `No rep reached the full range, so none were counted. ${byHand}`;
      return s.joint === null ? `I did not see enough movement to count. ${byHand}` : `No reps counted. ${byHand}`;
    }
    let detail = '';
    if (s.highestAngle != null) detail = `, ${String(s.label || 'joint').toLowerCase()} moving between about ${s.deepestAngle}${s.unit} and ${s.highestAngle}${s.unit}`;
    else if (s.deepestAngle != null) detail = `, deepest knee angle about ${s.deepestAngle}°`;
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
    const video = q('video'), canvas = q('canvas'), graph = q('graph'), graphWrap = q('graphwrap');
    const dismiss = modal.querySelector('[data-dismiss]');
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const setStatus = (text) => { const el = q('status'); if (el.textContent !== text) el.textContent = text; };   // skip identical writes so the live region only speaks on a change
    let stream = null, closed = false, raf = 0, running = false, counter = null, aspect = 1, lastTs = -1;
    let colors = null, cueFilter = null, history = [], marks = [], lastReps = 0, wasReady = false, readyUntil = 0, lastDrawn = null, lastSeen = 0;

    const stopCamera = () => {
      running = false;
      cancelAnimationFrame(raf);
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
      video.srcObject = null;
    };
    const close = () => {
      closed = true;
      stopCamera();
      document.removeEventListener('visibilitychange', onHide);
      modal.remove();
      if (opener && document.contains(opener)) opener.focus();   // hand focus back to the button that opened the dialog
    };
    // Never leave the camera on when the page is not in front.
    const onHide = () => { if (document.hidden && running) finishRun(); };
    document.addEventListener('visibilitychange', onHide);

    // Soft bones for the whole body, with the joint being counted lit in the accent colour.
    function drawBody(lm, points) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!lm) return;
      const u = canvas.width / 320;
      const px = (p) => [p.x * canvas.width, p.y * canvas.height];
      const seen = (i) => lm[i] && (lm[i].visibility || 0) >= 0.5;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      const path = (idx) => { ctx.beginPath(); idx.forEach((i, n) => { const [x, y] = px(lm[i]); if (n) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke(); };
      ctx.shadowColor = colors.ink; ctx.shadowBlur = 6 * u;                 // a soft shadow keeps the bones readable on any background
      ctx.strokeStyle = colors.paper; ctx.lineWidth = 3 * u; ctx.globalAlpha = 0.9;
      BONES.forEach((b) => { if (seen(b[0]) && seen(b[1])) path(b); });
      ctx.fillStyle = colors.paper;
      [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach((i) => { if (seen(i)) { const [x, y] = px(lm[i]); ctx.beginPath(); ctx.arc(x, y, 3.2 * u, 0, Math.PI * 2); ctx.fill(); } });
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      if (!points || !points.every(seen)) return;
      ctx.shadowColor = colors.accent; ctx.shadowBlur = 14 * u;             // the counted joint glows
      ctx.strokeStyle = colors.accent; ctx.lineWidth = 5.5 * u; path(points);
      ctx.fillStyle = colors.paper;
      points.forEach((i) => { const [x, y] = px(lm[i]); ctx.beginPath(); ctx.arc(x, y, 6 * u, 0, Math.PI * 2); ctx.fill(); ctx.lineWidth = 2.5 * u; ctx.strokeStyle = colors.accent; ctx.stroke(); });
      ctx.shadowBlur = 0;
    }

    // The counted angle over the last few seconds: a smooth line over a shaded "starting zone", a ring for every rep.
    function drawGraph(now, guides) {
      const ctx = graph.getContext('2d');
      const w = graph.width, h = graph.height, dpr = h / GRAPH_HEIGHT;
      ctx.clearRect(0, 0, w, h);
      if (history.length < 2) return;
      const values = history.map((p) => p.v).concat(guides || []);
      let lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
      const pad = (hi - lo) * 0.15 || 5; lo -= pad; hi += pad;
      const X = (t) => w - ((now - t) / (GRAPH_SECONDS * 1000)) * w;
      const Y = (v) => h - 8 * dpr - ((v - lo) / (hi - lo)) * (h - 16 * dpr);
      if (guides && guides.length === 3) {                                  // the band around the starting position; leaving it and coming back is a rep
        ctx.globalAlpha = 0.1; ctx.fillStyle = colors.accent;
        ctx.fillRect(0, Y(guides[2]), w, Y(guides[0]) - Y(guides[2]));
        ctx.globalAlpha = 1;
      } else (guides || []).forEach((g) => { ctx.globalAlpha = 0.5; ctx.strokeStyle = colors.guide; ctx.lineWidth = dpr; ctx.beginPath(); ctx.moveTo(0, Y(g)); ctx.lineTo(w, Y(g)); ctx.stroke(); ctx.globalAlpha = 1; });
      const pts = history.map((p) => [X(p.t), Y(p.v)]);
      const curve = () => {
        ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
        for (let n = 1; n < pts.length - 1; n += 1) ctx.quadraticCurveTo(pts[n][0], pts[n][1], (pts[n][0] + pts[n + 1][0]) / 2, (pts[n][1] + pts[n + 1][1]) / 2);
        ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
      };
      curve(); ctx.lineTo(pts[pts.length - 1][0], h); ctx.lineTo(pts[0][0], h); ctx.closePath();
      ctx.globalAlpha = 0.14; ctx.fillStyle = colors.accent; ctx.fill(); ctx.globalAlpha = 1;
      curve(); ctx.strokeStyle = colors.accent; ctx.lineWidth = 2.5 * dpr; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
      ctx.fillStyle = colors.paper; ctx.lineWidth = 2 * dpr;
      marks.forEach((m) => { ctx.beginPath(); ctx.arc(X(m.t), Y(m.v), 4.5 * dpr, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
      const last = pts[pts.length - 1];
      ctx.fillStyle = colors.accent; ctx.beginPath(); ctx.arc(last[0] - 3 * dpr, last[1], 3.5 * dpr, 0, Math.PI * 2); ctx.fill();
    }

    // The count nudges up when it changes; skipped for people who prefer reduced motion.
    function showReps(n) {
      const el = q('reps');
      if (el.textContent === String(n)) return;
      el.textContent = String(n);
      if (n > 0 && !reduceMotion && el.animate) el.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }], { duration: 240, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
    }

    function showBadge(st) {
      const lost = st.cue === 'step_back' || st.cue === 'no_body';
      const [text, tone] = lost ? ['Cannot see you', 'badge-pending'] : (st.ready ? ['Counting', 'badge-active'] : ['Get in position', 'badge-pending']);
      const el = q('badge');
      if (el.textContent !== text) { el.textContent = text; el.className = `badge badge-dot ${tone}`; }
    }

    function track(st, now) {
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
        const st = counter.push(lm, aspect);
        if (typeof window.FormCheckTrace === 'function') window.FormCheckTrace(st);   // numbers only; the local test page uses it
        showReps(st.reps);
        showBadge(st);
        q('angle').textContent = st.angle == null || !st.label ? '' : `${st.label} ${Math.round(st.angle)}${st.unit}`;
        if (st.label) q('graphlabel').textContent = `${st.label}, last ${GRAPH_SECONDS} seconds`;
        if (st.ready && !wasReady) readyUntil = now + 2500;
        wasReady = st.ready;
        const cue = cueFilter(st.cue, now);
        setStatus(cue ? CUES[cue] : (now < readyUntil ? 'Ready. Start your first rep.' : ''));
        track(st, now);
        if (lm) { lastDrawn = { lm, points: st.angle == null ? null : st.points }; lastSeen = now; }
        else if (now - lastSeen > 300) lastDrawn = null;   // keep the last pose for a moment so the overlay does not blink
        drawBody(lastDrawn && lastDrawn.lm, lastDrawn && lastDrawn.points);
        drawGraph(now, st.guides);
      }
      raf = requestAnimationFrame(() => tick(landmarker));
    }

    function finishRun() {
      stopCamera();
      drawBody(null);
      q('stage').classList.add('hidden');   // the preview is blank once the camera stops; give the result the room
      graphWrap.classList.add('hidden'); dismiss.classList.remove('hidden'); dismiss.textContent = 'Close';
      const s = counter.summary();
      q('stop').classList.add('hidden');
      q('start').classList.remove('hidden');
      q('start').textContent = 'Try again';
      setStatus(_resultMessage(s));
      if (s.reps > 0) { q('use').classList.remove('hidden'); q('use').textContent = `Use ${s.reps} reps`; q('use').dataset.reps = String(s.reps); }
      else q('use').classList.add('hidden');
    }

    async function start() {
      q('use').classList.add('hidden');
      q('start').disabled = true;
      setStatus('Starting the camera…');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
        if (closed) { stopCamera(); return; }   // dialog was closed while the permission prompt was open
        video.srcObject = stream;
        await video.play();
        const landmarker = await loadLandmarker();
        if (closed) { stopCamera(); return; }   // closed while the pose model was downloading
        const vw = video.videoWidth || 640, vh = video.videoHeight || 480;
        aspect = vw / vh;
        canvas.width = vw; canvas.height = vh;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        q('intro').classList.add('hidden'); q('privacy').classList.add('hidden'); dismiss.classList.add('hidden');
        const stage = q('stage');
        stage.style.aspectRatio = `${vw} / ${vh}`;                       // match the real camera so the overlay lines up
        stage.style.width = `min(100%, ${Math.round(30 * aspect)}vh)`;   // never taller than about 30% of the screen, so the count, cues and graph stay in view
        stage.classList.remove('hidden'); q('stats').classList.remove('hidden'); graphWrap.classList.remove('hidden');
        graph.width = Math.max(1, Math.round(graph.clientWidth * dpr)); graph.height = GRAPH_HEIGHT * dpr;
        colors = readColors(); cueFilter = createCueFilter();
        history = []; marks = []; lastReps = 0; wasReady = false; readyUntil = 0; lastDrawn = null; lastSeen = 0;
        counter = FormCheckEngine.createCounter(exerciseName);
        q('reps').textContent = '0'; q('angle').textContent = '';
        q('badge').textContent = 'Get in position'; q('badge').className = 'badge badge-dot badge-pending';
        setStatus(CUES.get_ready);
        q('start').classList.add('hidden'); q('stop').classList.remove('hidden');
        running = true; lastTs = -1;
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
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Tab') return;
      const items = Array.from(modal.querySelectorAll('button')).filter((b) => !b.disabled && b.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    modal.querySelectorAll('[data-fc="close"]').forEach((b) => b.addEventListener('click', close));
    if (profile.kind === 'manual') { dismiss.focus(); return; }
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
