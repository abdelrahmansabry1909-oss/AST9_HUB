/* ═════════════════════════════════════════════════
   NeuCore — Form Check engine (pure maths, no camera, no DOM)

   Turns MediaPipe pose landmarks into a knee angle and a squat rep count.
   Public surface (window.FormCheckEngine):

     isSquat(name)              → true when an exercise name is a squat
     jointAngle(a, b, c, aspect)→ degrees at point b (2-D, x scaled by the
                                  video aspect so the angle is not stretched)
     createSquatCounter()       → { push(landmarks, aspect), summary() }

   A single phone camera gives APPROXIMATE angles and rep counts. This is a
   form guide for the client, never a clinical measurement, and the numbers
   are not stored: only the rep count may fill the set the client is logging.
══════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  // MediaPipe pose landmark indices (left, right).
  const LM = { shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16], hip: [23, 24], knee: [25, 26], ankle: [27, 28] };

  // The joint angles the general counter can follow: the angle at the middle landmark of each triple.
  const JOINTS = {
    knee:     ['hip', 'knee', 'ankle'],
    hip:      ['shoulder', 'hip', 'knee'],
    elbow:    ['shoulder', 'elbow', 'wrist'],
    shoulder: ['hip', 'shoulder', 'elbow'],
  };
  const LOCK_RANGE = 40;       // degrees of movement a joint needs before it is chosen as the one to count
  const HIGH_FRAC  = 0.7;      // upper turn-around point as a share of the joint's range
  const LOW_FRAC   = 0.3;      // lower turn-around point

  const VISIBLE_MIN   = 0.5;   // a landmark below this is treated as not seen
  const STAND_ANGLE   = 160;   // knee angle at or above this = standing
  const START_ANGLE   = 140;   // below this the rep has started
  const DEPTH_ANGLE   = 110;   // at or below this the squat reached usable depth
  const SMOOTH        = 0.4;   // EMA weight for the newest angle
  const MIN_TRACKED   = 0.8;   // below this share of frames the result is flagged unreliable

  const SQUAT_RE = /\bsquats?\b/i;
  // "split squat" and "bulgarian split squat" put one leg behind: the side-camera knee rule does not fit them.
  const NOT_SQUAT_RE = /\b(split|lunge|pistol|single[- ]?leg|one[- ]?leg)\b/i;

  function isSquat(name) {
    const n = String(name == null ? '' : name);
    return SQUAT_RE.test(n) && !NOT_SQUAT_RE.test(n);
  }

  function jointAngle(a, b, c, aspect) {
    const k = aspect > 0 ? aspect : 1;
    const v1x = (a.x - b.x) * k, v1y = a.y - b.y;
    const v2x = (c.x - b.x) * k, v2y = c.y - b.y;
    const n1 = Math.hypot(v1x, v1y), n2 = Math.hypot(v2x, v2y);
    if (n1 === 0 || n2 === 0) return null;
    const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (n1 * n2)));
    return Math.acos(cos) * 180 / Math.PI;
  }

  function _vis(p) { return p && typeof p.visibility === 'number' ? p.visibility : 0; }

  // Pick the leg (0 left / 1 right) whose hip, knee and ankle are seen best.
  function _bestSide(lm) {
    const score = (s) => Math.min(_vis(lm[LM.hip[s]]), _vis(lm[LM.knee[s]]), _vis(lm[LM.ankle[s]]));
    const l = score(0), r = score(1);
    return { side: l >= r ? 0 : 1, vis: Math.max(l, r) };
  }

  function createSquatCounter() {
    let smoothed = null;
    let phase = 'up';          // up | down (inside a rep)
    let reachedDepth = false;
    let minAngle = null;
    let frames = 0, tracked = 0;
    const reps = [];           // minimum knee angle of each counted rep
    let shallow = 0;
    let cue = null;

    function push(lm, aspect) {
      frames += 1;
      if (!lm || lm.length < 29) { cue = 'no_body'; return _state(null); }
      const { side, vis } = _bestSide(lm);
      if (vis < VISIBLE_MIN) { cue = 'step_back'; return _state(null); }
      points = [LM.hip[side], LM.knee[side], LM.ankle[side]];
      const raw = jointAngle(lm[LM.hip[side]], lm[LM.knee[side]], lm[LM.ankle[side]], aspect);
      if (raw == null) { cue = 'step_back'; return _state(null); }
      tracked += 1;
      smoothed = smoothed == null ? raw : smoothed + SMOOTH * (raw - smoothed);
      cue = null;

      if (phase === 'up' && smoothed < START_ANGLE) {
        phase = 'down'; reachedDepth = false; minAngle = smoothed;
      }
      if (phase === 'down') {
        if (smoothed < minAngle) minAngle = smoothed;
        if (smoothed <= DEPTH_ANGLE) reachedDepth = true;
        if (smoothed >= STAND_ANGLE) {
          if (reachedDepth) reps.push(minAngle);
          else { shallow += 1; cue = 'go_deeper'; }
          phase = 'up';
        }
      }
      return _state(smoothed);
    }

    let points = null;
    function _state(angle) {
      return { angle, phase, reps: reps.length, shallow, cue, points };
    }

    function summary() {
      const trackedShare = frames ? tracked / frames : 0;
      const mins = reps.slice();
      return {
        reps: mins.length,
        shallow,
        deepestAngle: mins.length ? Math.round(Math.min.apply(null, mins)) : null,
        averageDepthAngle: mins.length ? Math.round(mins.reduce((s, v) => s + v, 0) / mins.length) : null,
        trackedShare: Math.round(trackedShare * 100) / 100,
        reliable: frames > 0 && trackedShare >= MIN_TRACKED,
      };
    }

    return { push, summary };
  }

  // General counter for any exercise: follows whichever of the four joints moves the most and counts one rep each time it
  // completes a full cycle back to where it started. It cannot judge depth or form, only repetition.
  function createGenericCounter() {
    const names = Object.keys(JOINTS);
    const smoothed = {}, first = {}, lo = {}, hi = {};
    let driver = null, phase = null, startPhase = null, reps = 0;
    let frames = 0, tracked = 0, cue = null, points = null;

    function _side(lm, name) {
      const parts = JOINTS[name];
      const score = (s) => Math.min.apply(null, parts.map((p) => _vis(lm[LM[p][s]])));
      const l = score(0), r = score(1);
      return { side: l >= r ? 0 : 1, vis: Math.max(l, r) };
    }

    function _observe(lm, aspect) {
      const seen = {};
      names.forEach((name) => {
        const { side, vis } = _side(lm, name);
        if (vis < VISIBLE_MIN) return;
        const idx = JOINTS[name].map((p) => LM[p][side]);
        const raw = jointAngle(lm[idx[0]], lm[idx[1]], lm[idx[2]], aspect);
        if (raw == null) return;
        smoothed[name] = smoothed[name] == null ? raw : smoothed[name] + SMOOTH * (raw - smoothed[name]);
        if (first[name] == null) { first[name] = smoothed[name]; lo[name] = hi[name] = smoothed[name]; }
        lo[name] = Math.min(lo[name], smoothed[name]);
        hi[name] = Math.max(hi[name], smoothed[name]);
        seen[name] = idx;
      });
      return seen;
    }

    function _lockDriver(seen) {
      let best = null, bestRange = LOCK_RANGE;
      Object.keys(seen).forEach((name) => {
        const range = hi[name] - lo[name];
        if (range >= bestRange) { best = name; bestRange = range; }
      });
      if (!best) return;
      driver = best;
      const mid = (lo[best] + hi[best]) / 2;
      phase = smoothed[best] > mid ? 'high' : 'low';
      startPhase = first[best] > mid ? 'high' : 'low';
    }

    function _advance(angle) {
      const range = hi[driver] - lo[driver];
      const upper = lo[driver] + HIGH_FRAC * range, lower = lo[driver] + LOW_FRAC * range;
      if (phase === 'high' && angle < lower) { phase = 'low'; if (startPhase === 'low') reps += 1; }
      else if (phase === 'low' && angle > upper) { phase = 'high'; if (startPhase === 'high') reps += 1; }
    }

    function push(lm, aspect) {
      frames += 1;
      if (!lm || lm.length < 29) { cue = 'no_body'; return _state(null); }
      const seen = _observe(lm, aspect);
      if (!Object.keys(seen).length) { cue = 'step_back'; return _state(null); }
      tracked += 1; cue = null;
      if (!driver) {
        _lockDriver(seen);
        if (driver) points = seen[driver];
        return _state(driver ? smoothed[driver] : null);
      }
      if (!seen[driver]) return _state(null);
      points = seen[driver];
      _advance(smoothed[driver]);
      return _state(smoothed[driver]);
    }

    function _state(angle) {
      return { angle, phase, reps, shallow: 0, cue, points: driver ? points : null, joint: driver };
    }

    function summary() {
      const share = frames ? tracked / frames : 0;
      return {
        reps, shallow: 0, joint: driver,
        deepestAngle: driver ? Math.round(lo[driver]) : null,
        highestAngle: driver ? Math.round(hi[driver]) : null,
        averageDepthAngle: null,
        trackedShare: Math.round(share * 100) / 100,
        reliable: frames > 0 && share >= MIN_TRACKED,
      };
    }

    return { push, summary };
  }

  // Squats get the strict depth rule; every other exercise gets the general repetition counter.
  function createCounter(exerciseName) {
    return isSquat(exerciseName) ? createSquatCounter() : createGenericCounter();
  }

  const api = { LM, isSquat, jointAngle, createSquatCounter, createGenericCounter, createCounter };
  root.FormCheckEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
