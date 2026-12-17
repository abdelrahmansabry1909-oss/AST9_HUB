/* ═════════════════════════════════════════════════
   NeuCore — Form Check engine (pure maths, no camera, no DOM)

   Turns MediaPipe pose landmarks into joint angles and rep counts.
   Public surface (window.FormCheckEngine):

     isSquat(name)                → true when an exercise name is a squat
     profileFor(name)             → which movement rule an exercise gets
                                    { id, kind: squat|movement|auto|manual, measures, label, setup }
     jointAngle(a, b, c, aspect)  → degrees at point b (2-D, x scaled by the video aspect)
     createCounter(name)          → { push(landmarks, aspect), summary() } for that exercise,
                                    or null when the exercise has no reps to count (kind manual)

   Squats keep a strict depth rule. Every other exercise is matched to the joint that
   does its work (shoulder lift, elbow bend, knee, hip, thigh, ankle, shoulder rotation,
   arm spread). Counting only starts after the client holds their starting position
   still for a moment, so walking back from the phone is never counted. A rep is one
   full move away from that starting position and back.

   A single phone camera gives APPROXIMATE angles. This is a form guide, never a
   clinical measurement, and the numbers are not stored: only the rep count may fill
   the set the client is logging.
══════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  // MediaPipe pose landmark indices (left, right).
  const LM = { shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16], hip: [23, 24], knee: [25, 26], ankle: [27, 28], foot: [31, 32] };

  // kind 'angle': the angle at the middle landmark. kind 'tilt': how far the segment p→q leans from straight down.
  // kind 'spread': wrist-to-wrist distance as a percentage of shoulder width. delta = smallest move (in the unit) that is a rep.
  const MEASURES = {
    knee:     { kind: 'angle',  pts: ['hip', 'knee', 'ankle'],      delta: 40, unit: '°', label: 'Knee' },
    hip:      { kind: 'angle',  pts: ['shoulder', 'hip', 'knee'],   delta: 30, unit: '°', label: 'Hip' },
    elbow:    { kind: 'angle',  pts: ['shoulder', 'elbow', 'wrist'], delta: 45, unit: '°', label: 'Elbow' },
    ankle:    { kind: 'angle',  pts: ['knee', 'ankle', 'foot'],     delta: 15, unit: '°', label: 'Ankle' },
    shoulder: { kind: 'tilt',   pts: ['shoulder', 'elbow'],         delta: 45, unit: '°', label: 'Shoulder' },
    thigh:    { kind: 'tilt',   pts: ['hip', 'knee'],               delta: 30, unit: '°', label: 'Thigh' },
    forearm:  { kind: 'tilt',   pts: ['elbow', 'wrist'],            delta: 30, unit: '°', label: 'Shoulder rotation' },
    spread:   { kind: 'spread', pts: ['wrist', 'wrist'],            delta: 60, unit: '%', label: 'Arm spread' },
  };

  const SETUP = {
    squat:    'Prop your phone about 2 metres away and stand side-on, so your hips, knees and feet are in view.',
    shoulder: 'Face the camera for side raises, or turn side-on for front raises. Keep both arms and shoulders in view.',
    elbow:    'Put the camera where your whole arm is in view. Side-on works best for curls, presses and push-ups.',
    knee:     'Turn side-on so your hip, knee and foot are in view.',
    hip:      'Turn side-on so your shoulder, hip and knee are in view.',
    thigh:    'Put the camera where your moving leg is in clear view, side-on if you can.',
    ankle:    'Turn side-on so your knee, ankle and foot are in view.',
    forearm:  'Face the camera with your elbows by your sides and your forearms in view.',
    spread:   'Face the camera with both arms in view.',
    auto:     'I do not have a specific rule for this exercise yet, so I will follow whichever joint moves most. Keep your whole body in view.',
    manual:   'This is a hold, breathing or mobility exercise with no reps to count, so enter it by hand.',
  };

  // First match wins, so the specific lower-body and rotation rules come before the broad press/row/curl rule.
  const PROFILE_RULES = [
    ['ankle',   /calf raise|heel raise|toe raise|ankle/],
    ['thigh',   /\bmarch\b|abduction|lift[- ]?off|scissor|knee to knee|leg to leg|leg raise|knee raise|hydrant|clamshell|\bkick|adduct/],
    ['hip',     /bridge|thrust|deadlift|good morning|hinge|back extension|crunch|sit[- ]?up|curl[- ]?up|\brdl\b/],
    ['knee',    /lunge|split squat|\bsquats?\b|step[- ]?up|leg press|leg extension|leg curl|hamstring curl|wall sit|sit[- ]to[- ]stand/],
    ['forearm', /tea cup|screw ?driver|shoulder (external|internal) rot/],
    ['spread',  /\bfly\b|\bflye\b|pec deck|jumping jack/],
    ['shoulder', /(lateral|side|front|frontal)\s*raise|shoulder\s*(raise|flexion|abduction|elevation|extension)|arm swings?|scaption|\by[- ]?raise/],
    ['elbow',   /\bpress(es)?\b|push[- ]?ups?|\bdips?\b|tricep|bicep|curl|\brow\b|pull[- ]?down|pull[- ]?ups?|chin[- ]?ups?|pushdown|skull|elbow/],
  ];
  // Holds, breathing, mobility and trunk rotation: no single joint cycle a phone camera can count honestly.
  const MANUAL_RE = /\bhold\b|breath|airway|fogging|relax|stretch|\bplank|stand\b|pelvic tilt|cat cow|crawl|clock|halo|throw|slam|\bpass\b|reach|rotation|spiral|rock|\broll|oscillation|circle|\bhang\b|pogo|stride|\btaps?\b|\bcog\b|superman|dead ?bug|\bshift|transitions|\babs\b|\blifts?\b|down dog|arm bar|\bribs\b|scap|neck|t-spine|crab|bear|copenhagen|nordic|pressures|hip lock|upper body roll/;

  const SQUAT_RE = /\bsquats?\b/i;
  // "split squat" and "bulgarian split squat" put one leg behind: the side-camera knee rule does not fit them.
  const NOT_SQUAT_RE = /\b(split|lunge|pistol|single[- ]?leg|one[- ]?leg)\b/i;

  const VISIBLE_MIN  = 0.5;   // a landmark below this is treated as not seen
  const STAND_ANGLE  = 160;   // squat: knee angle at or above this = standing
  const START_ANGLE  = 140;   // squat: below this the rep has started
  const DEPTH_ANGLE  = 110;   // squat: at or below this the squat reached usable depth
  const SMOOTH       = 0.4;   // EMA weight for the newest value
  const MIN_TRACKED  = 0.8;   // below this share of frames the result is flagged unreliable
  const READY_FRAMES = 20;    // frames the starting position must be held (about 0.7 s)
  const STILL_BAND   = 0.2;   // the starting position is "still" when it moves less than this share of the rep size
  const RETURN_FRAC  = 0.4;   // a rep ends when the joint is back within this share of the rep size
  const NEAR_FRAC    = 0.25;  // "back at the start" for judging a rep that was too small
  const SMALL_FRAC   = 0.5;   // a move this share of the rep size, then back, is reported as too small

  function isSquat(name) {
    const n = String(name == null ? '' : name);
    return SQUAT_RE.test(n) && !NOT_SQUAT_RE.test(n);
  }

  function profileFor(name) {
    const n = String(name == null ? '' : name).toLowerCase();
    if (isSquat(n)) return { id: 'squat', kind: 'squat', measures: ['knee'], label: MEASURES.knee.label, setup: SETUP.squat };
    const rule = PROFILE_RULES.find(([, re]) => re.test(n));
    if (rule) return { id: rule[0], kind: 'movement', measures: [rule[0]], label: MEASURES[rule[0]].label, setup: SETUP[rule[0]] };
    if (MANUAL_RE.test(n)) return { id: 'manual', kind: 'manual', measures: [], label: '', setup: SETUP.manual };
    return { id: 'auto', kind: 'auto', measures: ['knee', 'hip', 'elbow', 'shoulder'], label: '', setup: SETUP.auto };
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

  // Angle between the segment p→q and straight down: 0 hanging down, 90 horizontal, 180 straight up.
  function tiltAngle(p, q, aspect) {
    const k = aspect > 0 ? aspect : 1;
    const vx = (q.x - p.x) * k, vy = q.y - p.y;
    const n = Math.hypot(vx, vy);
    if (n === 0) return null;
    return Math.acos(Math.max(-1, Math.min(1, vy / n))) * 180 / Math.PI;
  }

  function _vis(p) { return p && typeof p.visibility === 'number' ? p.visibility : 0; }
  const _round = (v) => Math.round(v * 10) / 10;
  const _clamp01 = (v) => Math.max(0, Math.min(1, v));
  const FRAME_MS = 33;   // time per frame when the caller gives no clock (tests)

  // ── the report card: score each rep, then say what to work on ───────────────
  // raw rep: { out, back (seconds), peak (how far it went, 1 = the target), range (degrees or % moved) }
  function _median(a) { const b = a.slice().sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
  function scoreReps(raw) {
    const out = [];
    raw.forEach((r, i) => {
      const range = Math.round(60 + 40 * _clamp01((r.peak - 1) / 0.5));                    // counted reps start at 60; going further earns up to 100
      const slowReturn = _clamp01((r.back - 0.3) / 1.2);                                     // 0.3 s back is a drop, 1.5 s or more is controlled
      const goTime = r.out < 0.3 ? 0.6 : (r.out > 4 ? 0.7 : 1);
      const tempo = Math.round(100 * (0.35 + 0.65 * slowReturn) * goTime);
      let steady = 100;
      if (i > 0) {
        const mp = _median(out.map((o) => o.peak)), md = _median(out.map((o) => o.out + o.back));
        const dev = Math.max(Math.abs(r.peak - mp) / mp, Math.abs(r.out + r.back - md) / md);
        steady = Math.round(100 * (1 - _clamp01(dev)));
      }
      out.push({ rep: i + 1, out: _round(r.out), back: _round(r.back), peak: r.peak, range: r.range, scoreRange: range, scoreTempo: tempo, scoreSteady: steady, score: Math.round(0.4 * range + 0.4 * tempo + 0.2 * steady) });
    });
    return out;
  }

  // One plain sentence about the set. Order matters: the most useful thing to fix comes first.
  function coach(scored, shallow) {
    if (!scored.length) return null;
    const avg = (k) => scored.reduce((t, r) => t + r[k], 0) / scored.length;
    if (avg('back') < 1) return `Lower slower: about ${avg('back').toFixed(1)} s on the way back. Aim for 1.5 to 2 s.`;
    if (shallow > 0) return `${shallow} small ${shallow === 1 ? 'rep was' : 'reps were'} not counted. Move a little further each time.`;
    if (avg('peak') < 1.12) return 'Reach a little further on each rep.';
    if (scored.length > 1 && avg('scoreSteady') < 70) return 'Keep every rep at the same speed and height.';
    return 'Smooth, even reps. Keep it up.';
  }

  function _report(raw, shallow) {
    const repDetails = scoreReps(raw);
    return { repDetails, score: repDetails.length ? Math.round(repDetails.reduce((t, r) => t + r.score, 0) / repDetails.length) : null, coaching: coach(repDetails, shallow) };
  }

  // ── squat: strict depth rule ───────────────────────────────────────────────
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
    const repLog = [];         // timing of each counted rep
    let scored = [], restT = null, peakX = 0, peakT = null, curT = 0;
    let shallow = 0;
    let cue = null;
    let points = null;

    function _state(angle) {
      return { angle, phase, reps: reps.length, shallow, cue, points, progress: angle == null ? 0 : _clamp01((STAND_ANGLE - angle) / (STAND_ANGLE - DEPTH_ANGLE)), lastScore: scored.length ? scored[scored.length - 1].score : null, ready: true, joint: 'knee', label: 'Knee', unit: '°', guides: [STAND_ANGLE, DEPTH_ANGLE], profile: 'squat', channels: {} };
    }

    function push(lm, aspect, t) {
      frames += 1;
      curT = t != null ? t : frames * FRAME_MS;
      if (!lm || lm.length < 29) { cue = 'no_body'; return _state(null); }
      const { side, vis } = _bestSide(lm);
      if (vis < VISIBLE_MIN) { cue = 'step_back'; return _state(null); }
      points = [LM.hip[side], LM.knee[side], LM.ankle[side]];
      const raw = jointAngle(lm[LM.hip[side]], lm[LM.knee[side]], lm[LM.ankle[side]], aspect);
      if (raw == null) { cue = 'step_back'; return _state(null); }
      tracked += 1;
      smoothed = smoothed == null ? raw : smoothed + SMOOTH * (raw - smoothed);
      cue = null;

      const x = (STAND_ANGLE - smoothed) / (STAND_ANGLE - DEPTH_ANGLE);   // 1 = at the depth rule
      if (phase === 'up') { restT = curT; peakX = 0; peakT = curT; }
      if (phase === 'up' && smoothed < START_ANGLE) {
        phase = 'down'; reachedDepth = false; minAngle = smoothed;
      }
      if (phase === 'down') {
        if (x > peakX) { peakX = x; peakT = curT; }
        if (smoothed < minAngle) minAngle = smoothed;
        if (smoothed <= DEPTH_ANGLE) reachedDepth = true;
        if (smoothed >= STAND_ANGLE) {
          if (reachedDepth) {
            reps.push(minAngle);
            repLog.push({ out: (peakT - restT) / 1000, back: (curT - peakT) / 1000, peak: peakX, range: Math.round(STAND_ANGLE - minAngle) });
            scored = scoreReps(repLog);
          }
          else { shallow += 1; cue = 'go_deeper'; }
          phase = 'up';
        }
      }
      return _state(smoothed);
    }

    function summary() {
      const trackedShare = frames ? tracked / frames : 0;
      const mins = reps.slice();
      return {
        reps: mins.length,
        shallow,
        joint: 'knee', label: 'Knee', unit: '°',
        deepestAngle: mins.length ? Math.round(Math.min.apply(null, mins)) : null,
        averageDepthAngle: mins.length ? Math.round(mins.reduce((s, v) => s + v, 0) / mins.length) : null,
        trackedShare: Math.round(trackedShare * 100) / 100,
        reliable: frames > 0 && trackedShare >= MIN_TRACKED,
        started: true,
        ..._report(repLog, shallow),
      };
    }

    return { push, summary };
  }

  // ── every other exercise: one move away from the starting position and back ──
  function _channels(measureNames) {
    const out = [];
    measureNames.forEach((name) => {
      const m = MEASURES[name];
      if (m.kind === 'spread') {
        out.push({ key: name, measure: name, kind: m.kind, delta: m.delta, idx: [LM.wrist[0], LM.wrist[1]], need: [LM.wrist[0], LM.wrist[1], LM.shoulder[0], LM.shoulder[1]] });
        return;
      }
      [0, 1].forEach((side) => {
        const idx = m.pts.map((p) => LM[p][side]);
        out.push({ key: `${name}${side ? 'R' : 'L'}`, measure: name, kind: m.kind, delta: m.delta, idx, need: idx });
      });
    });
    return out;
  }

  function _value(ch, lm, aspect) {
    const p = ch.idx.map((i) => lm[i]);
    if (ch.kind === 'angle') return jointAngle(p[0], p[1], p[2], aspect);
    if (ch.kind === 'tilt') return tiltAngle(p[0], p[1], aspect);
    const k = aspect > 0 ? aspect : 1;
    const width = Math.hypot((lm[LM.shoulder[0]].x - lm[LM.shoulder[1]].x) * k, lm[LM.shoulder[0]].y - lm[LM.shoulder[1]].y);
    if (width === 0) return null;
    return 100 * Math.hypot((p[0].x - p[1].x) * k, p[0].y - p[1].y) / width;
  }

  function createMovementCounter(profile) {
    const chans = _channels(profile.measures).map((ch) => Object.assign(ch, { smoothed: null, history: [], baseline: null, away: false, excursion: 0, restT: null, peak: 0, peakT: null, peakDev: 0 }));
    let driver = null;
    let reps = 0, shallow = 0, frames = 0, tracked = 0, cue = 'get_ready', ready = false;
    let lo = null, hi = null;
    const repLog = [];
    let scored = [], curT = 0;
    let tick = 0, lastSmall = -99;   // both sides of a two-sided exercise report the same small rep: count it once

    function _updateStart(ch) {
      ch.history.push(ch.smoothed);
      if (ch.history.length > READY_FRAMES) ch.history.shift();
      if (ch.history.length < READY_FRAMES) return;
      if (Math.max.apply(null, ch.history) - Math.min.apply(null, ch.history) > STILL_BAND * ch.delta) return;
      ch.baseline = ch.smoothed; ch.history.length = 0; ready = true;
    }

    function _count(ch) {
      if (driver && driver !== ch) return;
      const dev = Math.abs(ch.smoothed - ch.baseline);
      if (ch.away) {
        if (dev / ch.delta > ch.peak) { ch.peak = dev / ch.delta; ch.peakT = curT; ch.peakDev = dev; }
      } else if (dev <= ch.delta * NEAR_FRAC) { ch.restT = curT; }
      if (!ch.away) {
        ch.excursion = Math.max(ch.excursion, dev);
        if (dev >= ch.delta) { ch.away = true; driver = ch; return; }
        if (dev <= ch.delta * NEAR_FRAC) {
          if (ch.excursion >= ch.delta * SMALL_FRAC && tick - lastSmall > READY_FRAMES / 2) { shallow += 1; cue = 'small_rep'; lastSmall = tick; }
          ch.excursion = 0;
        }
        return;
      }
      if (dev <= ch.delta * RETURN_FRAC) {
        reps += 1; ch.away = false; ch.excursion = 0;
        const start = ch.restT == null ? ch.peakT : ch.restT;
        repLog.push({ out: (ch.peakT - start) / 1000, back: (curT - ch.peakT) / 1000, peak: ch.peak, range: Math.round(ch.peakDev) });
        scored = scoreReps(repLog); ch.peak = 0; ch.peakDev = 0; ch.restT = curT;
        ch.baseline += 0.3 * (ch.smoothed - ch.baseline);   // follow slow drift in the starting position
      }
    }

    function _observe(lm, aspect) {
      const channels = {};
      let seen = false;
      chans.forEach((ch) => {
        if (Math.min.apply(null, ch.need.map((i) => _vis(lm[i]))) < VISIBLE_MIN) { ch.smoothed = null; ch.history.length = 0; return; }
        const raw = _value(ch, lm, aspect);
        if (raw == null) return;
        seen = true;
        ch.smoothed = ch.smoothed == null ? raw : ch.smoothed + SMOOTH * (raw - ch.smoothed);
        channels[ch.key] = _round(ch.smoothed);
        if (ch.baseline == null) _updateStart(ch); else _count(ch);
      });
      return { seen, channels };
    }

    function _shown() {
      return driver || chans.find((ch) => ch.baseline != null && ch.smoothed != null) || chans.find((ch) => ch.smoothed != null) || null;
    }

    function _state(angle, channels) {
      const ch = _shown();
      const m = ch ? MEASURES[ch.measure] : null;
      const live = ch && ch.baseline != null;
      return {
        angle, phase: ch && ch.away ? 'away' : 'rest', reps, shallow, cue,
        points: ch ? ch.idx : null, ready, joint: ch ? ch.measure : null,
        label: m ? m.label : '', unit: m ? m.unit : '°',
        guides: live ? [ch.baseline - ch.delta, ch.baseline, ch.baseline + ch.delta] : [],
        progress: live && angle != null ? _clamp01(Math.abs(angle - ch.baseline) / ch.delta) : 0,
        lastScore: scored.length ? scored[scored.length - 1].score : null,
        profile: profile.id, channels: channels || {},
      };
    }

    function push(lm, aspect, t) {
      tick += 1;
      curT = t != null ? t : tick * FRAME_MS;
      frames += ready ? 1 : 0;
      if (!lm || lm.length < 33) { cue = 'no_body'; return _state(null); }
      cue = ready ? null : 'get_ready';
      const { seen, channels } = _observe(lm, aspect);
      if (!seen) { cue = 'step_back'; return _state(null, channels); }
      if (ready) {
        tracked += 1;
        const ch = _shown();
        if (driver && ch === driver) { lo = lo == null ? ch.smoothed : Math.min(lo, ch.smoothed); hi = hi == null ? ch.smoothed : Math.max(hi, ch.smoothed); }
      }
      const ch = _shown();
      return _state(ch && ch.smoothed != null ? ch.smoothed : null, channels);
    }

    function summary() {
      const share = frames ? tracked / frames : 0;
      const m = driver ? MEASURES[driver.measure] : (profile.measures.length === 1 ? MEASURES[profile.measures[0]] : null);
      return {
        reps, shallow,
        joint: driver ? driver.measure : (profile.measures.length === 1 ? profile.measures[0] : null),
        label: m ? m.label : '', unit: m ? m.unit : '°',
        deepestAngle: lo == null ? null : Math.round(lo),
        highestAngle: hi == null ? null : Math.round(hi),
        averageDepthAngle: null,
        trackedShare: Math.round(share * 100) / 100,
        reliable: frames > 0 && share >= MIN_TRACKED,
        started: ready,
        ..._report(repLog, shallow),
      };
    }

    return { push, summary };
  }

  function createCounter(exerciseName) {
    const profile = profileFor(exerciseName);
    if (profile.kind === 'squat') return createSquatCounter();
    if (profile.kind === 'manual') return null;
    return createMovementCounter(profile);
  }

  const api = { scoreReps, coach, LM, isSquat, profileFor, jointAngle, tiltAngle, createSquatCounter, createMovementCounter, createCounter };
  root.FormCheckEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
