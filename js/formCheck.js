/* ═════════════════════════════════════════════════
   NeuCore — Form Check (client, during a workout)

   Public surface (window.FormCheck):
     supports()                              → true when this device has a camera to use
     open({ exerciseName, onUse(reps) })     → opens the camera dialog

   The phone camera is read in the browser with MediaPipe Pose Landmarker; the
   maths lives in FormCheckEngine. Nothing is recorded, uploaded or stored: the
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
  };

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

  function _build(exerciseName) {
    const modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = 'modal-form-check';
    modal.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="fc-title" style="max-width:480px">
        <div class="modal-header">
          <h3 id="fc-title">Form check</h3>
          <button class="btn-icon" data-fc="close" aria-label="Close">✕</button>
        </div>
        <div class="modal-body">
          <p data-fc="name" style="margin:0 0 8px;font-weight:600"></p>
          <p data-fc="intro" style="margin:0 0 10px;font-size:13px;color:var(--text-secondary)">
            ${FormCheckEngine.isSquat(exerciseName) ? 'Prop your phone about 2 metres away and stand side-on, so your hips, knees and feet are in view.' : 'Prop your phone about 2 metres away so your whole body is in view, side-on if you can.'}
            Stop if anything hurts.
          </p>
          <p data-fc="privacy" style="margin:0 0 10px;font-size:12px;color:var(--text-secondary)">
            The camera is read on this phone only. Nothing is recorded, uploaded or saved.
            This counts your reps and shows a joint angle as a guide. It is not a medical measurement.
          </p>
          <div data-fc="stage" class="hidden" style="position:relative;border-radius:8px;overflow:hidden;aspect-ratio:4/3">
            <video data-fc="video" aria-label="Live camera preview" playsinline muted style="width:100%;height:100%;object-fit:cover;display:block;transform:scaleX(-1)"></video>
            <canvas data-fc="canvas" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;transform:scaleX(-1);color:var(--nc-teal,currentColor)"></canvas>
          </div>
          <div data-fc="stats" class="hidden" style="display:flex;gap:14px;margin-top:10px;align-items:baseline">
            <span style="font-size:56px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums" data-fc="reps">0</span><span style="font-size:14px">reps</span>
            <span style="font-size:13px;margin-left:auto" data-fc="angle"></span>
          </div>
          <p data-fc="status" role="status" aria-live="polite" style="margin:10px 0 0;font-size:15px;line-height:1.4;min-height:2.8em"></p>
        </div>
        <div class="modal-footer">
          <button class="btn btn-ghost" data-fc="close">Cancel</button>
          <button class="btn btn-primary" data-fc="start">Start camera</button>
          <button class="btn btn-primary hidden" data-fc="stop">Stop</button>
          <button class="btn btn-primary hidden" data-fc="use">Use reps</button>
        </div>
      </div>`;
    modal.querySelector('[data-fc="name"]').textContent = exerciseName || 'Squat';
    return modal;
  }

  const _jointLabel = (joint) => { const j = joint || 'knee'; return j.charAt(0).toUpperCase() + j.slice(1); };

  function _resultMessage(s) {
    if (s.reps === 0) {
      if (s.shallow > 0) return 'No reps reached the depth target, so none were counted. Enter your reps by hand if you did them.';
      return s.joint === null
        ? 'I did not see enough movement to count. Enter your reps by hand if you did them.'
        : 'No reps counted. Enter your reps by hand if you did them.';
    }
    const detail = s.highestAngle != null
      ? `, ${(s.joint || 'joint')} moving between about ${s.deepestAngle}° and ${s.highestAngle}°`
      : (s.deepestAngle != null ? `, deepest knee angle about ${s.deepestAngle}°` : '');
    return s.reliable
      ? `${s.reps} reps counted${detail}.`
      : `${s.reps} reps counted${detail}. I lost sight of you for part of the set, so check the count before using it.`;
  }

  function open({ exerciseName, onUse } = {}) {
    if (!supports()) return;
    const modal = _build(exerciseName);
    const opener = document.activeElement;
    document.body.appendChild(modal);
    const q = (k) => modal.querySelector(`[data-fc="${k}"]`);
    const video = q('video'), canvas = q('canvas');
    const setStatus = (text) => { const el = q('status'); if (el.textContent !== text) el.textContent = text; };   // skip identical writes so the live region only speaks on a change
    let stream = null, closed = false, raf = 0, running = false, counter = null, aspect = 1, lastTs = -1;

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

    function draw(lm, points) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!lm || !points) return;
      const pts = points.map((i) => lm[i]);
      ctx.strokeStyle = 'currentColor'; ctx.fillStyle = 'currentColor'; ctx.lineWidth = 4;
      ctx.beginPath();
      pts.forEach((p, i) => { const x = p.x * canvas.width, y = p.y * canvas.height; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.stroke();
      pts.forEach((p) => { ctx.beginPath(); ctx.arc(p.x * canvas.width, p.y * canvas.height, 6, 0, Math.PI * 2); ctx.fill(); });
    }

    function tick(landmarker) {
      if (!running) return;
      if (video.readyState >= 2 && video.currentTime !== lastTs) {
        lastTs = video.currentTime;
        const res = landmarker.detectForVideo(video, performance.now());
        const lm = res && res.landmarks && res.landmarks[0];
        const st = counter.push(lm, aspect);
        q('reps').textContent = String(st.reps);
        q('angle').textContent = st.angle == null ? '' : `${_jointLabel(st.joint)} ${Math.round(st.angle)}°`;
        setStatus(st.cue ? CUES[st.cue] : '');
        draw(lm, st.angle == null ? null : st.points);
      }
      raf = requestAnimationFrame(() => tick(landmarker));
    }

    function finishRun() {
      stopCamera();
      draw(null, 0);
      q('stage').classList.add('hidden');   // the preview is blank once the camera stops; give the result the room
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
        aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 1;
        canvas.width = video.videoWidth || 640; canvas.height = video.videoHeight || 480;
        q('intro').classList.add('hidden'); q('privacy').classList.add('hidden');
        q('stage').classList.remove('hidden'); q('stats').classList.remove('hidden');
        counter = FormCheckEngine.createCounter(exerciseName);
        q('reps').textContent = '0'; q('angle').textContent = '';
        setStatus(FormCheckEngine.isSquat(exerciseName) ? 'Squat when you are ready.' : 'Start your first rep when you are ready.');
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
