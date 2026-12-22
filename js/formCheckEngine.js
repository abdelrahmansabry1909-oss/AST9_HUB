/* ═════════════════════════════════════════════════
   NeuCore — Form Check engine (pure maths, no camera, no DOM)

   Turns MediaPipe pose landmarks into joint angles and rep counts.
   Public surface (window.FormCheckEngine):

     isSquat(name)                → true when an exercise name is a squat
     profileFor(name)             → which movement rule an exercise gets
                                    { id, kind: squat|movement|hold|auto|manual, measures, label, setup }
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
  const LM = { shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16], hip: [23, 24], knee: [25, 26], ankle: [27, 28], foot: [31, 32], heel: [29, 30], index: [19, 20] };
  const NOSE = 0, EAR = [7, 8];

  // kind 'angle': the angle at the middle landmark. kind 'tilt': how far the segment p→q leans from straight down.
  // kind 'spread': wrist-to-wrist distance as a percentage of shoulder width. delta = smallest move (in the unit) that is a rep.
  const MEASURES = {
    knee:     { kind: 'angle',  pts: ['hip', 'knee', 'ankle'],      delta: 40, unit: '°', label: 'Knee', limit: 'knee_flexion' },
    hip:      { kind: 'angle',  pts: ['shoulder', 'hip', 'knee'],   delta: 30, unit: '°', label: 'Hip', limit: 'hip_flexion' },
    elbow:    { kind: 'angle',  pts: ['shoulder', 'elbow', 'wrist'], delta: 45, unit: '°', label: 'Elbow', limit: 'elbow_flexion' },
    ankle:    { kind: 'ankle',  pts: ['knee', 'ankle', 'heel', 'foot'], delta: 15, unit: '°', label: 'Ankle', limit: 'ankle_dorsiflexion' },   // the foot is the heel-to-toe line, so the ankle reads the same in the counter and in a limit
    shoulder: { kind: 'tilt',   pts: ['shoulder', 'elbow'],         delta: 45, unit: '°', label: 'Shoulder' },
    thigh:    { kind: 'tilt',   pts: ['hip', 'knee'],               delta: 30, unit: '°', label: 'Thigh' },
    forearm:  { kind: 'tilt',   pts: ['elbow', 'wrist'],            delta: 30, unit: '°', label: 'Shoulder rotation' },
    spread:   { kind: 'spread', pts: ['wrist', 'wrist'],            delta: 60, unit: '%', label: 'Arm spread' },
    wrist:    { kind: 'angle',  pts: ['elbow', 'wrist', 'index'],   delta: 25, unit: '°', label: 'Wrist' },
    // One-per-body measures (no left or right): the trunk, the neck.
    trunk:    { kind: 'trunk',     single: true, idx: [11, 23], need: [11, 12, 23, 24], delta: 30, unit: '°', label: 'Trunk lean' },
    trunkrot: { kind: 'trunkrot',  single: true, idx: [11, 12], need: [11, 12, 23, 24], delta: 30, unit: '%', label: 'Trunk rotation' },
    neckturn: { kind: 'neckturn',  single: true, idx: [0],      need: [0, 11, 12],      delta: 12, unit: '%', label: 'Neck turn' },
    necktilt: { kind: 'necktilt',  single: true, idx: [7, 8],   need: [7, 8],           delta: 12, unit: '°', label: 'Neck tilt' },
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
    wrist:    'Put the camera close enough that your forearm and hand are in clear view.',
    trunk:    'Face the camera for side bends, or turn side-on for forward bends. Keep your shoulders and hips in view.',
    trunkrot: 'Face the camera with your shoulders and hips in view. The turn is read from how narrow your shoulders look.',
    neckturn: 'Face the camera with your head and shoulders in view, then turn to each side.',
    necktilt: 'Face the camera with both ears and your shoulders in view, then tilt to each side.',
    hold:     'Get into your hold with your whole body in view, side-on if you can. The timer runs while you stay steady and pauses when you move.',
    spread:   'Face the camera with both arms in view.',
    auto:     'I do not have a specific rule for this exercise yet, so I will follow whichever joint moves most. Keep your whole body in view.',
    manual:   'This is a hold, breathing or mobility exercise with no reps to count, so enter it by hand.',
  };

  // Timed holds: nothing to count, so the tool times how long you stay steady. Moving variants stay manual.
  const HOLD_RE = /\bhold\b|plank|\bhang\b|wall sit|isometric|copenhagen|single leg stand$/;
  const HOLD_NOT_RE = /\btaps?\b|reach|connect|clock|dynamic|switch|rotation|spiral|\bpoint\b|\bknee &|march|abduction/;

  // First match wins, so the specific lower-body and rotation rules come before the broad press/row/curl rule.
  const PROFILE_RULES = [
    ['neckturn', /^(?!.*curl).*(neck (rotation|turn)|head turn)/],
    ['necktilt', /neck (side|bend|tilt|lateral)|ear to shoulder/],
    ['trunkrot', /t-spine rotation|side to side rotation|kneeling rotation|trunk rotation|torso rotation|russian twist|wood ?chop/],
    ['trunk',    /side[- ]?bend|windmill|trunk (flexion|extension|lean)|torso (flexion|lean)/],
    ['wrist',    /wrist (curl|flexion|extension|radial|ulnar|deviation)/],
    ['ankle',   /calf raise|heel raise|toe raise|ankle/],
    ['thigh',   /\bmarch\b|abduction|lift[- ]?off|scissor|knee to knee|leg to leg|leg raise|knee raise|hydrant|clamshell|\bkick|adduct/],
    ['hip',     /bridge|thrust|deadlift|good morning|hinge|back extension|crunch|sit[- ]?up|curl[- ]?up|\brdl\b/],
    ['knee',    /lunge|split squat|\bsquats?\b|step[- ]?up|leg press|leg extension|leg curl|hamstring curl|wall sit|sit[- ]to[- ]stand/],
    ['forearm', /tea cup|screw ?driver|shoulder (external|internal) rot/],
    ['spread',  /\bfly\b|\bflye\b|pec deck|jumping jack/],
    ['shoulder', /^(?!.*around the world).*\bslams?\b|(lateral|side|front|frontal)\s*raise|shoulder\s*(raise|flexion|abduction|elevation|extension)|arm swings?|scaption|\by[- ]?raise/],
    ['elbow',   /\bpress(es)?\b|push[- ]?ups?|\bdips?\b|tricep|bicep|curl|\brow\b|pull[- ]?down|pull[- ]?ups?|chin[- ]?ups?|pushdown|skull|elbow/],
  ];
  // Breathing, mobility, throws and circles: no single joint cycle a phone camera can count honestly.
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
    if (HOLD_RE.test(n) && !HOLD_NOT_RE.test(n)) return { id: 'hold', kind: 'hold', measures: [], label: 'Hold', setup: SETUP.hold };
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

  function createSquatCounter(opts) {
    // A coach's knee-bend cap can sit above the usual depth target: ask for a depth the client is allowed to reach.
    const cap = opts && typeof opts.flexCap === 'number' ? opts.flexCap : null;
    const depthAngle = cap == null ? DEPTH_ANGLE : Math.min(145, Math.max(DEPTH_ANGLE, 180 - cap + (opts && typeof opts.flexMargin === 'number' ? opts.flexMargin : 5)));   // inside the cap's amber band, so a counted rep is not amber
    const startAngle = Math.max(START_ANGLE, depthAngle + 8);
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
      return { angle, phase, reps: reps.length, shallow, cue, points, progress: angle == null ? 0 : _clamp01((STAND_ANGLE - angle) / (STAND_ANGLE - depthAngle)), lastScore: scored.length ? scored[scored.length - 1].score : null, ready: true, joint: 'knee', label: 'Knee', unit: '°', guides: [STAND_ANGLE, depthAngle], profile: 'squat', channels: {} };
    }

    function push(lm, aspect, t) {
      frames += 1;
      curT = t != null ? t : frames * FRAME_MS;
      if (!lm || lm.length < 29) { cue = 'no_body'; return _state(null); }
      const { side, vis } = _bestSide(lm);
      if (vis < VISIBLE_MIN) { cue = 'step_back'; return _state(null); }
      points = [LM.hip[side], LM.knee[side], LM.ankle[side]];
      const raw = jointAngle(lm[LM.hip[side]], lm[LM.knee[side]], lm[LM.ankle[side]], aspect);
      if (raw == null || !Number.isFinite(raw)) { cue = 'step_back'; return _state(null); }
      tracked += 1;
      smoothed = smoothed == null ? raw : smoothed + SMOOTH * (raw - smoothed);
      cue = null;

      const x = (STAND_ANGLE - smoothed) / (STAND_ANGLE - depthAngle);   // 1 = at the depth rule
      if (phase === 'up') { restT = curT; peakX = 0; peakT = curT; }
      if (phase === 'up' && smoothed < startAngle) {
        phase = 'down'; reachedDepth = false; minAngle = smoothed;
      }
      if (phase === 'down') {
        if (x > peakX) { peakX = x; peakT = curT; }
        if (smoothed < minAngle) minAngle = smoothed;
        if (smoothed <= depthAngle) reachedDepth = true;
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
      if (m.single) {
        out.push({ key: name, measure: name, kind: m.kind, delta: m.delta, idx: m.idx, need: m.need });
        return;
      }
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

  // Ankle angle at the ankle point between the shin and the foot, with the foot taken as the heel-to-toe direction
  // (the ankle landmark sits above the toe, so ankle-to-toe is not the foot).
  function _ankleInterior(kn, an, he, fo, aspect) {
    if (!kn || !an || !he || !fo) return null;
    return jointAngle(kn, an, { x: an.x + fo.x - he.x, y: an.y + fo.y - he.y }, aspect);
  }

  function _value(ch, lm, aspect) {
    const p = ch.idx.map((i) => lm[i]);
    if (ch.kind === 'ankle') return _ankleInterior(p[0], p[1], p[2], p[3], aspect);
    if (ch.kind === 'angle') return jointAngle(p[0], p[1], p[2], aspect);
    if (ch.kind === 'tilt') return tiltAngle(p[0], p[1], aspect);
    const k = aspect > 0 ? aspect : 1;
    if (ch.kind === 'necktilt') return Math.atan2(p[1].y - p[0].y, (p[1].x - p[0].x) * k) * 180 / Math.PI;
    if (ch.kind === 'trunk' || ch.kind === 'trunkrot' || ch.kind === 'neckturn') {
      const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      const sMid = mid(lm[LM.shoulder[0]], lm[LM.shoulder[1]]), hMid = mid(lm[LM.hip[0]], lm[LM.hip[1]]);
      const sWidth = Math.hypot((lm[LM.shoulder[0]].x - lm[LM.shoulder[1]].x) * k, lm[LM.shoulder[0]].y - lm[LM.shoulder[1]].y);
      const torso = Math.hypot((sMid.x - hMid.x) * k, sMid.y - hMid.y);
      if (ch.kind === 'trunk') { const t = tiltAngle(hMid, sMid, aspect); return t == null ? null : 180 - t; }   // 0 upright, grows as the trunk leans
      if (ch.kind === 'trunkrot') return torso === 0 ? null : 100 * sWidth / torso;                              // shoulders narrow as the trunk turns
      return sWidth === 0 ? null : 100 * ((lm[NOSE].x - sMid.x) * k) / sWidth;                                  // nose slides off centre as the head turns
    }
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
        if (raw == null || !Number.isFinite(raw)) return;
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

  // ── timed holds: how long you stay steady ──────────────────────────────────
  const HOLD_KEYS = [11, 12, 15, 16, 23, 24, 25, 26, 27, 28];
  const HOLD_MOVE = 0.012;       // average landmark travel per frame (0..1 of the picture) above which you are "moving"
  const HOLD_PAUSE_FRAMES = 8;   // moving this long pauses the timer
  function createHoldCounter() {
    let prev = null, jitter = 0, still = 0, moving = 0, ready = false, steady = false;
    let held = 0, streak = 0, longest = 0, pausedMs = 0, lastT = null, frames = 0, tracked = 0, cue = 'get_ready', tick = 0;

    function _state() {
      return { angle: null, phase: steady ? 'hold' : 'rest', reps: 0, hold: true, holdSeconds: held, steady, shallow: 0, cue, points: null, progress: _clamp01((held % 30) / 30), lastScore: null,
        ready, joint: 'hold', label: 'Hold', unit: 's', guides: [], profile: 'hold', channels: {} };
    }
    function push(lm, aspect, t) {
      tick += 1; frames += 1;
      const now = t != null ? t : tick * FRAME_MS;
      const dt = lastT == null ? 0 : Math.min(now - lastT, 200); lastT = now;
      if (!lm || lm.length < 29) { cue = 'no_body'; prev = null; return _state(); }
      const seen = HOLD_KEYS.filter((i) => _vis(lm[i]) >= VISIBLE_MIN);
      if (seen.length < 6) { cue = 'step_back'; prev = null; return _state(); }
      tracked += 1; cue = null;
      if (prev) {
        const moved = seen.filter((i) => prev[i]).reduce((sum, i) => sum + Math.hypot((lm[i].x - prev[i].x) * (aspect > 0 ? aspect : 1), lm[i].y - prev[i].y), 0) / seen.length;
        jitter = jitter + 0.35 * (moved - jitter);
      }
      prev = {}; seen.forEach((i) => { prev[i] = { x: lm[i].x, y: lm[i].y }; });
      const isStill = jitter <= HOLD_MOVE;
      if (!ready) { still = isStill ? still + 1 : 0; if (still >= READY_FRAMES) { ready = true; steady = true; } else cue = 'get_ready'; return _state(); }
      if (isStill) { moving = 0; steady = true; held += dt / 1000; streak += dt / 1000; longest = Math.max(longest, streak); }
      else { moving += 1; if (moving >= HOLD_PAUSE_FRAMES) { steady = false; streak = 0; } pausedMs += steady ? 0 : dt; }
      return _state();
    }
    function summary() {
      const share = frames ? tracked / frames : 0;
      const total = held * 1000 + pausedMs, steadyShare = total ? held * 1000 / total : 0;
      const holdSeconds = Math.round(held);
      return { reps: 0, hold: true, holdSeconds, longestSteady: Math.round(longest), steadyShare: Math.round(steadyShare * 100) / 100, shallow: 0, joint: 'hold', label: 'Hold', unit: 's',
        deepestAngle: null, highestAngle: null, averageDepthAngle: null, trackedShare: Math.round(share * 100) / 100, reliable: frames > 0 && share >= MIN_TRACKED, started: ready,
        repDetails: [], score: null,
        coaching: !holdSeconds ? null : (steadyShare < 0.8 ? 'The timer paused when you moved. Try to stay as still as you can.' : 'Steady hold. Well done.') };
    }
    return { push, summary };
  }

  // opts comes from counterOptions(): the coach's limits must not make the normal rep unreachable, and the
  // coaching must not ask for more range on a joint the coach has capped.
  function createCounter(exerciseName, opts) {
    const profile = profileFor(exerciseName);
    if (profile.kind === 'manual') return null;
    if (profile.kind === 'hold') return createHoldCounter();
    const counter = profile.kind === 'squat' ? createSquatCounter(opts) : createMovementCounter(profile);
    if (!opts || !(opts.respectLimit || opts.countable === false)) return counter;
    const none = opts.countable === false;   // the range is too small for a rep: nothing is counted, the camera only checks the limit
    const MORE_RANGE = /Reach a little further|small reps? (was|were) not counted/;
    return {
      push(lm, aspect, t) { const st = counter.push(lm, aspect, t); if (st && (st.cue === 'small_rep' || st.cue === 'go_deeper')) st.cue = null; if (st && none) { st.reps = 0; st.lastScore = null; } return st; },
      summary() { const s = counter.summary(); if (s && s.coaching && MORE_RANGE.test(s.coaching)) s.coaching = "Stay inside your coach's range. Smooth, even reps are the goal."; if (s && none) { s.reps = 0; s.shallow = 0; s.coaching = null; } return s; },
    };
  }

  // ── Coach movement limits ─────────────────────────────────────────────────
  // A limit is a safe range for one joint angle: red above `max`, red below `min`, amber for `margin` degrees
  // inside each set end. Either end may be missing. It is checked on every frame next to whatever counter is
  // running, because the exercise profile does not say which joint the coach cares about. Camera angles are
  // approximate: a form guide, never a clinical measurement.
  //
  // Every measure uses the goniometer convention (0 = neutral). The raw joint angle is interior (180 = straight),
  // so  coach = conv.off + conv.sgn * interior.  conv is also what limitArc needs to place the coloured arc.
  const _mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const _flex = { off: 180, sgn: -1 };
  function _interior(m) {
    return (lm, s, aspect) => {
      const p = m.pts.map((k) => lm[LM[k][s]]);
      const a = jointAngle(p[0], p[1], p[2], aspect);
      return a == null ? null : m.conv.off + m.conv.sgn * a;
    };
  }
  const _M = {
    shoulder_elevation: { region: 'shoulder', label: 'Shoulder elevation', short: 'Shoulder', noun: '', counts: 'shoulder', pair: false, conv: { off: 0, sgn: 1 }, range: [0, 180],
      pts: ['hip', 'shoulder', 'elbow'], draw: ['hip', 'shoulder', 'elbow', 'wrist'],
      tip: 'Turn side-on for forward raises, face the camera for side raises.', lowerMax: 'Lower your arm.', raiseMin: 'Raise your arm a little.' },
    elbow_flexion: { region: 'elbow', label: 'Elbow bend', short: 'Elbow', noun: 'elbow', counts: 'elbow', pair: true, conv: _flex, range: [0, 160],
      pts: ['shoulder', 'elbow', 'wrist'], draw: ['shoulder', 'elbow', 'wrist'],
      tip: 'Put the camera where your whole arm is in view. Side-on works best.', lowerMax: 'Bend less.', raiseMin: 'Do not straighten fully.' },
    knee_flexion: { region: 'knee', label: 'Knee bend', short: 'Knee', noun: 'knee', counts: 'knee', pair: true, conv: _flex, range: [0, 160],
      pts: ['hip', 'knee', 'ankle'], draw: ['hip', 'knee', 'ankle'],
      tip: 'Turn side-on so your hip, knee and foot are in view.', lowerMax: 'Bend less.', raiseMin: 'Do not straighten fully.' },
    hip_flexion: { region: 'hip', label: 'Hip bend', short: 'Hip', noun: 'hip', counts: ['hip', 'thigh'], pair: true, conv: _flex, range: [0, 140],
      pts: ['shoulder', 'hip', 'knee'], draw: ['shoulder', 'hip', 'knee'],
      tip: 'Turn side-on so your shoulder, hip and knee are in view. Hip extension shows as a small bend.', lowerMax: 'Fold less.', raiseMin: 'Do not straighten fully.' },
    ankle_dorsiflexion: { region: 'ankle', label: 'Ankle', short: 'Ankle', noun: 'ankle', counts: 'ankle', pair: true, conv: { off: 90, sgn: -1 }, range: [-40, 40], lowConfidence: true,
      pts: ['knee', 'ankle', 'foot'], draw: ['knee', 'ankle', 'heel', 'foot'], needNames: ['knee', 'ankle', 'heel', 'foot'],
      tip: 'Camera close and side-on, shoes off if you can. Ankle readings are the least exact.', lowerMax: 'Let your knee come back a little.', raiseMin: 'Point your toes less.' },
    trunk_lean: { region: 'lumbar', label: 'Trunk lean (approximate lower back)', short: 'Trunk', noun: 'trunk', counts: 'trunk', pair: false, single: true, mid: true, conv: { off: 0, sgn: 1 }, range: [0, 90], perExerciseOnly: true,   // measured against gravity: lying flat reads 90, so it only makes sense for one named exercise
      pts: ['hip', 'shoulder'], draw: ['hip', 'hip', 'shoulder', 'shoulder'],
      tip: 'Keep your shoulders and hips in view. This is the lean of your trunk, not a spine measurement.', lowerMax: 'Stand taller.', raiseMin: 'Lean a little more.' },
  };
  Object.keys(_M).forEach((k) => {
    const m = _M[k];
    if (m.single) {
      m.need = () => [LM.hip[0], LM.hip[1], LM.shoulder[0], LM.shoulder[1]];
      m.drawIdx = () => [LM.hip[0], LM.hip[1], LM.shoulder[0], LM.shoulder[1]];
      m.angle = (lm, s, aspect) => {
        const t = tiltAngle(_mid(lm[LM.hip[0]], lm[LM.hip[1]]), _mid(lm[LM.shoulder[0]], lm[LM.shoulder[1]]), aspect);
        return t == null ? null : 180 - t;   // 0 upright, grows as the trunk leans
      };
    } else if (k === 'ankle_dorsiflexion') {
      // The ankle point sits above the toe, so the foot's direction is heel -> toe, not ankle -> toe.
      m.need = (s) => m.needNames.map((p) => LM[p][s]);
      m.drawIdx = (s) => m.draw.map((p) => LM[p][s]);
      m.angle = (lm, s, aspect) => {
        const kn = lm[LM.knee[s]], an = lm[LM.ankle[s]], he = lm[LM.heel[s]], fo = lm[LM.foot[s]];
        const a = _ankleInterior(kn, an, he, fo, aspect);
        return a == null ? null : m.conv.off + m.conv.sgn * a;
      };
    } else {
      m.need = (s) => m.pts.map((p) => LM[p][s]);
      m.drawIdx = (s) => m.draw.map((p) => LM[p][s]);
      m.angle = _interior(m);
    }
    if (!m.needNames) m.needNames = m.single ? ['hip', 'hip', 'shoulder', 'shoulder'] : m.pts;
    m.lower = m.lowerMax;   // v1 name
  });
  const LIMIT_MEASURES = _M;
  const ZONE_HYST = 3;        // degrees the angle must step back inside a boundary before the zone steps down
  const RED_FRAMES = 3;       // consecutive frames outside the range before red starts (about 100 ms)
  const SIDES = ['left', 'right'];

  // The same exercise in two spellings must give one key: lower case, letters and digits only, single spaces.
  // The database stores this (client_movement_limits.exercise_key); NULL there means "every exercise".
  function exerciseKey(name) {
    const k = String(name == null ? '' : name).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80).trim();
    return k || null;
  }

  // Rows are client_movement_limits rows, any order. For one exercise: a row made for THAT exercise beats an
  // all-exercises row, even a 'lifted' one (a lift on this exercise means no limit here). Within a level the
  // newest row for (measure, side) wins; a side row and a 'both' row compete by time. A row needs a min or a max.
  function currentLimits(rows, exerciseName) {
    const key = exerciseName == null ? null : exerciseKey(exerciseName);
    const list = (rows || []).filter((r) => r && LIMIT_MEASURES[r.measure] && LIMIT_MEASURES[r.measure].region === r.region
      && (r.exercise_key == null ? !LIMIT_MEASURES[r.measure].perExerciseOnly : (key != null && r.exercise_key === key)));
    const newest = (a) => a.sort((x, y) => ((Date.parse(y.set_at) || 0) - (Date.parse(x.set_at) || 0)) || ((x.side === 'both') - (y.side === 'both')))[0];   // equal time: the side row wins
    const out = [];
    Object.keys(LIMIT_MEASURES).forEach((measure) => {
      const m = LIMIT_MEASURES[measure];
      const pick = (side) => {
        const mine = list.filter((r) => r.measure === measure && (m.single || r.side === side || r.side === 'both'));   // one-per-body measures ignore the side
        const forThis = mine.filter((r) => r.exercise_key != null);
        return newest(forThis.length ? forThis : mine.filter((r) => r.exercise_key == null));
      };
      const make = (hit, side) => {
        const hasMax = typeof hit.max_angle_deg === 'number', hasMin = typeof hit.min_angle_deg === 'number';
        if (hit.action !== 'set' || (!hasMax && !hasMin)) return;
        out.push({ region: hit.region, measure, side, maxAngle: hasMax ? hit.max_angle_deg : null, minAngle: hasMin ? hit.min_angle_deg : null,
          margin: typeof hit.margin_deg === 'number' ? hit.margin_deg : 10, note: hit.note || '', setAt: hit.set_at,
          exerciseKey: hit.exercise_key || null, exerciseName: hit.exercise_name || '' });
      };
      if (m.single) { const h = pick('both'); if (h) make(h, 'both'); return; }
      const hits = SIDES.map(pick);
      if (m.pair && hits[0] && hits[0] === hits[1] && hits[0].side === 'both') { make(hits[0], 'both'); return; }   // one limit, whichever limb the camera sees
      SIDES.forEach((side, i) => { if (hits[i]) make(hits[i], side); });
    });
    return out;
  }

  // Zone for one angle against {minAngle, maxAngle, margin}: red outside the range, amber within `margin` inside
  // an end that is set, green between. Stepping back needs ZONE_HYST degrees of clearance so a joint hovering on
  // a boundary does not flicker. bound says which end decided it ('max' | 'min').
  function _zoneBound(angle, lim, prev, prevBound, hyst) {
    if (angle == null || !isFinite(angle)) return { zone: 'unknown', bound: null };
    const h = hyst == null ? ZONE_HYST : hyst;
    const mx = typeof lim.maxAngle === 'number' ? lim.maxAngle : null, mn = typeof lim.minAngle === 'number' ? lim.minAngle : null;
    const mg = lim.margin == null ? 10 : lim.margin;
    if (mx != null && (angle > mx || (prev === 'red' && prevBound !== 'min' && angle >= mx - h))) return { zone: 'red', bound: 'max' };
    if (mn != null && (angle < mn || (prev === 'red' && prevBound !== 'max' && angle <= mn + h))) return { zone: 'red', bound: 'min' };
    const keep = prev === 'amber' || prev === 'red';
    if (mx != null && (angle >= mx - mg || (keep && prevBound !== 'min' && angle >= mx - mg - h))) return { zone: 'amber', bound: 'max' };
    if (mn != null && (angle <= mn + mg || (keep && prevBound !== 'max' && angle <= mn + mg + h))) return { zone: 'amber', bound: 'min' };
    return { zone: 'green', bound: null };
  }
  const zoneForRange = (angle, lim, prev, hyst, prevBound) => _zoneBound(angle, lim, prev, prevBound, hyst).zone;
  const zoneFor = (angle, maxAngle, margin, prev, hyst) => zoneForRange(angle, { maxAngle, margin }, prev, hyst);   // v1 shape

  // The coloured arc segments the overlay draws, in coach degrees from the arm hanging down (v1, max only).
  function bandsFor(maxAngle, margin) {
    const lo = Math.max(0, maxAngle - margin);
    return [{ zone: 'green', from: 0, to: lo }, { zone: 'amber', from: lo, to: maxAngle }, { zone: 'red', from: maxAngle, to: 180 }];
  }

  // The same for any limit: red / amber / green / amber / red across the measure's own range.
  function bandsForRange(lim, range) {
    const lo = range[0], hi = range[1], mg = lim.margin == null ? 10 : lim.margin;
    const mn = typeof lim.minAngle === 'number' ? lim.minAngle : null, mx = typeof lim.maxAngle === 'number' ? lim.maxAngle : null;
    const out = [];
    if (mn != null) { out.push({ zone: 'red', from: lo, to: mn }); out.push({ zone: 'amber', from: mn, to: mn + mg }); }
    out.push({ zone: 'green', from: mn != null ? mn + mg : lo, to: mx != null ? mx - mg : hi });
    if (mx != null) { out.push({ zone: 'amber', from: mx - mg, to: mx }); out.push({ zone: 'red', from: mx, to: hi }); }
    return out.map((b) => ({ zone: b.zone, from: Math.max(lo, b.from), to: Math.min(hi, b.to) })).filter((b) => b.to > b.from);
  }

  function createLimitMonitor(limits) {
    const arms = (limits || []).filter((l) => LIMIT_MEASURES[l.measure]).map((l) => {
      const m = LIMIT_MEASURES[l.measure];
      const sides = m.single ? [null] : (l.side === 'both' ? [0, 1] : [SIDES.indexOf(l.side)]);
      return { limit: l, m, lostSent: false, zone: 'unknown',
        subs: sides.map((s) => ({ s, smoothed: null, zone: 'unknown', bound: null, over: 0, armedMin: false, maxSeen: null, minSeen: null, crossings: 0, redMs: 0 })) };
    });
    let lastT = null, tick = 0;
    const order = { green: 0, unknown: 1, amber: 2, red: 3 };   // an arm out of view outranks green: it is not checked

    function push(lm, aspect, t) {
      tick += 1;
      const now = t != null ? t : tick * FRAME_MS;
      const dt = lastT == null ? 0 : Math.min(Math.max(0, now - lastT), 200);   // a stall must not count as red time
      lastT = now;
      const events = [];
      const view = arms.map((a) => {
        const { m, limit } = a;
        const mx = limit.maxAngle, mn = limit.minAngle;
        a.subs.forEach((b) => {
          const need = m.need(b.s);
          const seen = Math.min.apply(null, need.map((i) => _vis(lm && lm[i]))) >= VISIBLE_MIN;
          const raw = seen ? m.angle(lm, b.s, aspect) : null;
          const before = b.zone, beforeBound = b.bound;
          if (raw == null || !isFinite(raw)) { b.smoothed = null; b.over = 0; b.zone = 'unknown'; b.bound = null; return; }
          b.smoothed = b.smoothed == null ? raw : b.smoothed + SMOOTH * (raw - b.smoothed);
          const sm = b.smoothed;
          if (mn != null && sm >= mn) b.armedMin = true;   // a minimum only counts once the joint has first been inside the range
          b.over = ((mx != null && sm > mx) || (mn != null && sm < mn)) ? b.over + 1 : 0;
          let r = _zoneBound(sm, limit, before, beforeBound);
          if (r.zone === 'red' && r.bound === 'min' && !b.armedMin) r = { zone: 'amber', bound: 'min' };
          if (r.zone === 'red' && before !== 'red' && b.over < RED_FRAMES) r = { zone: 'amber', bound: r.bound };
          b.zone = r.zone; b.bound = r.bound;
          if (b.maxSeen == null || sm > b.maxSeen) b.maxSeen = sm;
          if (b.minSeen == null || sm < b.minSeen) b.minSeen = sm;
          const label = b.s == null ? limit.side : SIDES[b.s];
          if (r.zone === 'red' && before !== 'red') { b.crossings += 1; events.push({ type: 'enter_red', side: label, measure: limit.measure, bound: r.bound }); }
          if (r.zone === 'red') b.redMs += dt;
          if (before === 'red' && r.zone !== 'red') events.push({ type: 'exit_red', side: label, measure: limit.measure, bound: beforeBound });
        });
        const known = a.subs.filter((b) => b.zone !== 'unknown');
        if (!known.length) {
          a.zone = 'unknown';
          if (!a.lostSent) {   // once per spell out of view, including a spell that starts on the first frame
            a.lostSent = true;
            const b0 = a.subs[0], need = m.need(b0.s);
            events.push({ type: 'not_seen', side: limit.side, measure: limit.measure, missing: m.needNames.filter((k, i, all) => _vis(lm && lm[need[i]]) < VISIBLE_MIN && all.indexOf(k) === i) });
          }
          return { measure: limit.measure, side: limit.side, angle: null, zone: 'unknown', bound: null, limit, points: m.drawIdx(a.subs[0].s) };
        }
        a.lostSent = false;
        const shown = known.reduce((w, b) => (order[b.zone] > order[w.zone] ? b : w), known[0]);   // the limb that is limiting
        a.zone = shown.zone;
        return { measure: limit.measure, side: limit.side, angle: _round(shown.smoothed), zone: shown.zone, bound: shown.bound, limit, points: m.drawIdx(shown.s) };
      });
      const worst = view.length ? view.reduce((w, v) => (order[v.zone] > order[w] ? v.zone : w), 'green') : 'unknown';
      return { arms: view, worst, events };
    }

    function summary() {
      return arms.map((a) => {
        const mxs = a.subs.map((b) => b.maxSeen).filter((v) => v != null), mns = a.subs.map((b) => b.minSeen).filter((v) => v != null);
        return { measure: a.limit.measure, side: a.limit.side, maxAngle: a.limit.maxAngle, minAngle: a.limit.minAngle,
          maxSeen: mxs.length ? _round(Math.max.apply(null, mxs)) : null, minSeen: mns.length ? _round(Math.min.apply(null, mns)) : null,
          crossings: a.subs.reduce((n, b) => n + b.crossings, 0), redSeconds: _round(a.subs.reduce((n, b) => n + b.redMs, 0) / 1000) };
      });
    }
    return { push, summary };
  }

  // Decides when the voice speaks, so a hand hovering at the limit does not become a stream of speech.
  // step(isRed, nowMs) → 'red' (speak the limit alert), 'back' (speak the back-in-range line) or null.
  function createAlertGate(opts) {
    const o = Object.assign({ cooldownMs: 5000, backMinMs: 500, backCooldownMs: 3000 }, opts || {});
    let wasRed = false, redSince = 0, spoke = false, lastRed = -Infinity, lastBack = -Infinity;
    return {
      // isRed: true / false, or null when the arm is out of view (holds state: leaving the frame is not "back in range")
      step(isRed, now) {
        if (isRed == null) return null;
        if (isRed) {
          if (!wasRed) redSince = now;
          wasRed = true;
          if (now - lastRed >= o.cooldownMs) { lastRed = now; spoke = true; return 'red'; }
          return null;
        }
        const heardAlert = wasRed && spoke && now - redSince >= o.backMinMs;
        wasRed = false; spoke = false;
        if (heardAlert && now - lastBack >= o.backCooldownMs) { lastBack = now; return 'back'; }
        return null;
      },
    };
  }

  // ── What the client sees and hears ────────────────────────────────────────
  // Wording is about the coach's limit only. It never says anything about injury or pain.
  // m = a LIMIT_MEASURES entry; bound = which end was crossed.
  const LIMIT_LINES = {
    red: (m, bound) => `That is past your coach's ${m.noun ? m.noun + ' ' : ''}limit. ${bound === 'min' ? (m.raiseMin || '') : (m.lowerMax || m.lower || '')}`.trim(),
    back: 'Back in range.',
  };

  // Feeds createAlertGate: true = an arm is in red, false = in view and not red, null = nothing in view (hold state).
  function limitAlertInput(view) {
    const arms = view && view.arms ? view.arms : [];
    if (arms.some((a) => a.zone === 'red')) return true;
    return arms.some((a) => a.zone !== 'unknown') ? false : null;
  }

  // The arm the voice and the status line talk about: a red one first, the one furthest past its end.
  function limitWorstArm(view) {
    const reds = (view && view.arms ? view.arms : []).filter((a) => a.zone === 'red');
    if (!reds.length) return null;
    const past = (a) => (a.bound === 'min' ? a.limit.minAngle - a.angle : a.angle - a.limit.maxAngle);
    return reds.reduce((w, a) => (past(a) > past(w) ? a : w), reds[0]);
  }

  // A rep count must not cancel or talk over a limit alert that is still playing.
  const repMaySpeak = (now, alertUntil) => now >= (alertUntil || 0);

  const _rangeText = (l) => (l.minAngle != null && l.maxAngle != null ? `${l.minAngle}–${l.maxAngle}°` : l.maxAngle != null ? `≤ ${l.maxAngle}°` : `≥ ${l.minAngle}°`);

  // The status chip. state = { status: 'none'|'ready'|'error', limits }, view = the monitor's last push() result.
  function limitChip(state, view) {
    if (!state || state.status === 'none') return null;
    if (state.status === 'error') return { text: 'Limits unavailable', tone: 'wait' };
    const ls = state.limits || [];
    if (!ls.length) return null;
    const w = view ? view.worst : 'unknown';
    let text;
    if (ls.every((l) => l.measure === 'shoulder_elevation' && l.minAngle == null)) {   // v1 wording, unchanged
      const same = ls.every((l) => l.maxAngle === ls[0].maxAngle);
      text = same ? `Limit ${ls[0].maxAngle}°` : 'Limit ' + ls.map((l) => `${l.side === 'left' ? 'L' : 'R'} ${l.maxAngle}°`).join(' · ');
    } else if (ls.length === 1) {
      text = `${LIMIT_MEASURES[ls[0].measure].short} ${_rangeText(ls[0])}`;
    } else {
      const shown = (view && view.arms ? view.arms : []).filter((a) => a.angle != null)
        .sort((a, b) => ({ red: 0, amber: 1, green: 2 }[a.zone] - { red: 0, amber: 1, green: 2 }[b.zone]))[0];
      text = `${ls.length} limits` + (shown ? ` · ${LIMIT_MEASURES[shown.measure].short} ${Math.round(shown.angle)}°` : '');
    }
    if (w === 'unknown') text += ' · not in view';
    return { text, tone: w === 'red' ? 'red' : w === 'green' ? 'ok' : 'wait' };
  }

  // Arc for one coloured band around the joint, in canvas radians (pixel points {x, y}). prox is the point on the
  // proximal side (for the trunk, a point straight above the hip). The band edges are coach degrees; conv turns
  // them back into interior angles measured from the vertex→prox direction, sweeping toward the side the limb is on.
  // prevDir (+1 / -1, optional): the side used last frame. Near a straight limb the side is a coin toss, so it is kept.
  function limitArc(prox, vertex, distal, band, conv, prevDir) {
    const c = conv || { off: 0, sgn: 1 };
    const base = Math.atan2(prox.y - vertex.y, prox.x - vertex.x);
    const cross = (prox.x - vertex.x) * (distal.y - vertex.y) - (prox.y - vertex.y) * (distal.x - vertex.x);
    const lens = Math.hypot(prox.x - vertex.x, prox.y - vertex.y) * Math.hypot(distal.x - vertex.x, distal.y - vertex.y);
    const dir = prevDir && lens > 0 && Math.abs(cross) < 0.05 * lens ? prevDir : (cross >= 0 ? 1 : -1);   // under about 3 degrees off straight
    const d = Math.PI / 180;
    let i0 = c.sgn * (band.from - c.off), i1 = c.sgn * (band.to - c.off);
    if (i0 > i1) { const t = i0; i0 = i1; i1 = t; }
    return [base + dir * i0 * d, base + dir * i1 * d, dir < 0, dir];
  }

  // What the rep counter must know about the limits so a limit never makes the normal rep unreachable.
  // flexCap: the largest knee bend a squat may reach; respectLimit: a limit sits on the joint being counted.
  function counterOptions(limits, exerciseName) {
    const profile = profileFor(exerciseName);
    const out = { flexCap: null, flexMargin: 5, respectLimit: false, countable: true };
    (limits || []).forEach((l) => {
      const m = LIMIT_MEASURES[l.measure];
      if (!m || ![].concat(m.counts).some((c) => profile.measures.indexOf(c) >= 0)) return;
      out.respectLimit = true;
      if (profile.kind === 'squat' && l.measure === 'knee_flexion' && typeof l.maxAngle === 'number') {
        if (out.flexCap == null || l.maxAngle < out.flexCap) { out.flexCap = l.maxAngle; out.flexMargin = Math.max(5, l.margin == null ? 10 : l.margin); }
      }
      // A range too small for one rep (a squat needs about 40 degrees of bend, a raise its full excursion)
      // cannot be counted at all. Say so, so the camera can check the form without a rep count.
      const lo = typeof l.minAngle === 'number' ? l.minAngle : m.range[0], hi = typeof l.maxAngle === 'number' ? l.maxAngle : m.range[1];
      if (profile.kind === 'squat' && l.measure === 'knee_flexion' && (hi < 40 || lo > 180 - STAND_ANGLE - 3)) out.countable = false;
      if (profile.kind === 'movement' && MEASURES[profile.measures[0]] && hi - lo < MEASURES[profile.measures[0]].delta) out.countable = false;
    });
    return out;
  }

  // The head ring and neck, in screen pixels. Seen from the side the two ears overlap, so the ring used to shrink to its
  // floor and the neck ran to a point under the nose (about twice a real neck). The ring now also scales with the torso,
  // and the neck stops on the ring edge that faces the body. earL/earR/hipMid are null when not seen.
  const HEAD_PER_TORSO = 0.2;
  function neckGeometry(nose, sl, sr, earL, earR, hipMid) {
    const mid = [(sl[0] + sr[0]) / 2, (sl[1] + sr[1]) / 2];
    const sw = Math.hypot(sl[0] - sr[0], sl[1] - sr[1]);
    const head = earL && earR ? Math.hypot(earL[0] - earR[0], earL[1] - earR[1]) * 0.75 : sw * 0.3;
    const torso = hipMid ? Math.hypot(mid[0] - hipMid[0], mid[1] - hipMid[1]) * HEAD_PER_TORSO : 0;
    const R = Math.max(14, head, torso);
    const dx = nose[0] - mid[0], dy = nose[1] - mid[1], d = Math.hypot(dx, dy);
    return { R, mid, end: d > R ? [nose[0] - dx / d * R, nose[1] - dy / d * R] : mid };   // a nose inside the ring has no neck to draw, so the neck has zero length
  }

  // ── phone layout: keep the camera picture above the panel ───────────────────
  // keepHeight: the picture is fitted by its height, so its feet are never cropped (a narrower picture shows side bars).
  function stageFit(vw, vh, w, h, keepHeight) {
    const narrower = vw / vh < w / h;
    const scale = keepHeight && narrower ? h / vh : Math.max(w / vw, h / vh);
    const dw = vw * scale, dh = vh * scale;
    return { scale, dw, dh, ox: (w - dw) / 2, oy: (h - dh) / 2, objectFit: keepHeight && narrower ? 'contain' : 'cover' };
  }
  // How many px of the bottom of the dialog the panel takes, in portrait only. It never shrinks during a run, so the picture does not jump.
  function stageReserve(w, h, panelTop, prev) {
    if (!(h > w) || !(panelTop >= 0) || panelTop >= h) return 0;
    return Math.max(prev || 0, Math.ceil(h - panelTop + 8));
  }

  // ── one number per joint ───────────────────────────────────────────────────
  // The counter works in interior angles (straight = 180); limits use the coach's goniometer angle (neutral = 0).
  // Everything a client reads is shown in the coach convention, so a joint never shows two different numbers.
  function shownAngle(joint, v) {
    const m = MEASURES[joint], l = m && m.limit ? LIMIT_MEASURES[m.limit] : null;
    return l && typeof v === 'number' ? l.conv.off + l.conv.sgn * v : v;
  }

  const _ZONE_RANK = { red: 0, amber: 1, green: 2 };
  // A coach limit "owns" the joint the counter is counting: its reading replaces the counter's.
  const _vertexKey = (st) => (st && st.points ? (st.points.length >= 3 ? st.points[1] : st.points[0]) : null);
  // Same measure AND the same leg or arm: a limit on the right knee does not own the counted left knee.
  const _owns = (arm, st) => {
    const m = st && st.joint && LIMIT_MEASURES[arm.measure];
    return !!m && [].concat(m.counts).indexOf(st.joint) >= 0 && (!!m.mid || (arm.points && arm.points[1] === _vertexKey(st)));
  };

  const ownsJoint = (view, st) => !!(view && view.arms && view.arms.some((a) => _owns(a, st)));

  // One reading per joint: [{ key, text, zone }] (zone null = the counter's own reading). key = the vertex landmark.
  function jointReadings(st, view) {
    const arms = (view && view.arms) || [];
    const out = new Map();
    arms.filter((a) => a.zone !== 'unknown' && a.angle != null && LIMIT_MEASURES[a.measure]).forEach((a) => {
      const m = LIMIT_MEASURES[a.measure], key = m.mid ? 'mid' : a.points[1];
      const cur = out.get(key);
      if (!cur || _ZONE_RANK[a.zone] < _ZONE_RANK[cur.zone]) out.set(key, { key, text: `${m.short} ${Math.round(a.angle)}°`, zone: a.zone });
    });
    const owned = arms.some((a) => _owns(a, st));
    if (st && st.angle != null && st.label && st.points && !owned) {
      const key = st.points.length >= 3 ? st.points[1] : st.points[0];
      if (!out.has(key)) out.set(key, { key, text: `${st.label} ${Math.round(shownAngle(st.joint, st.angle))}${st.unit || '°'}`, zone: null });
    }
    return Array.from(out.values());
  }

  // The text for the panel line. Same number as the pill beside the joint; no number while the owning limit is out of view.
  function panelReading(st, view) {
    if (!st || !st.label) return '';
    const arms = (view && view.arms) || [];
    const mine = arms.filter((a) => _owns(a, st));
    if (mine.length) {
      const seen = mine.filter((a) => a.zone !== 'unknown' && a.angle != null).sort((a, b) => _ZONE_RANK[a.zone] - _ZONE_RANK[b.zone])[0];
      return seen ? `${LIMIT_MEASURES[seen.measure].short} ${Math.round(seen.angle)}°` : st.label;
    }
    return st.angle == null ? '' : `${st.label} ${Math.round(shownAngle(st.joint, st.angle))}${st.unit || '°'}`;
  }

  // ── where the pills go ─────────────────────────────────────────────────────
  // items: [{ key, x, y, out: {x, y} (unit vector away from the bend), w, h }]; box: { w, bottom }; prev: { key: mode } from last frame.
  // Returns { key: { x, y, mode } } with the centre of each pill. A pill that cannot be placed near its joint is dropped.
  function placeLabels(items, box, prev) {
    const GAP = 18, PAD = 4, MAXMOVE = 80;
    const placed = [], out = {};
    const hit = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 + PAD && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + PAD;
    const inside = (r) => r.x - r.w / 2 >= 0 && r.x + r.w / 2 <= box.w && r.y - r.h / 2 >= 0 && r.y + r.h / 2 <= box.bottom;
    (items || []).slice().sort((a, b) => String(a.key).localeCompare(String(b.key))).forEach((it) => {
      const o = it.out || { x: 1, y: 0 };
      const cand = {
        out: { x: it.x + o.x * (GAP + it.w / 2), y: it.y + o.y * (GAP + it.h / 2) },
        right: { x: it.x - (GAP + it.w / 2), y: it.y },    // canvas minus x is the viewer's right (the stage is mirrored)
        left: { x: it.x + (GAP + it.w / 2), y: it.y },
        above: { x: it.x, y: it.y - (GAP + it.h / 2) },
        below: { x: it.x, y: it.y + (GAP + it.h / 2) },
      };
      const modes = ['out', 'right', 'left', 'above', 'below'];
      const first = prev && prev[it.key] && cand[prev[it.key]] ? [prev[it.key]] : [];
      const order = first.concat(modes.filter((m) => first.indexOf(m) < 0));
      let pick = null;
      for (let n = 0; n < order.length && !pick; n += 1) {
        const r = { x: cand[order[n]].x, y: cand[order[n]].y, w: it.w, h: it.h };
        if (inside(r) && !placed.some((q) => hit(r, q))) pick = { r, mode: order[n] };
      }
      if (!pick) {   // nothing fits: pull the outward spot into the box, or drop it if that moves it too far from its joint
        const c = cand.out;
        const r = { x: Math.min(Math.max(c.x, it.w / 2), box.w - it.w / 2), y: Math.min(Math.max(c.y, it.h / 2), box.bottom - it.h / 2), w: it.w, h: it.h };
        if (Math.hypot(r.x - it.x, r.y - it.y) <= MAXMOVE && !placed.some((q) => hit(r, q))) pick = { r, mode: 'out' };
      }
      if (pick) { placed.push(pick.r); out[it.key] = { x: pick.r.x, y: pick.r.y, mode: pick.mode }; }
    });
    return out;
  }

  const api = { stageFit, stageReserve, neckGeometry, ownsJoint, shownAngle, jointReadings, panelReading, placeLabels, scoreReps, coach, LM, isSquat, profileFor, jointAngle, tiltAngle, createSquatCounter, createMovementCounter, createHoldCounter, createCounter, LIMIT_MEASURES, currentLimits, zoneFor, bandsFor, createLimitMonitor, createAlertGate, LIMIT_LINES, limitAlertInput, repMaySpeak, limitChip, limitArc, exerciseKey, zoneForRange, bandsForRange, limitWorstArm, counterOptions };
  root.FormCheckEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
