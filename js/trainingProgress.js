/* ═══════════════════════════════════════════════════════════════
   TRAINING PROGRESS — "Your training" card on the client Progress screen

   Turns what the client already logs (workout_sessions + the sets in
   workout_exercise_logs) into a plain-language summary, one chart and
   personal bests. Read-only: no schema, RLS or write changes, and
   workoutSession.js is not touched.

   Two layers in this file:
     1. compute()  — pure counting rules, unit-tested, no DOM.
     2. mount()    — loads the client's own rows and draws the card.

   Counting rules (pinned by tests/unit/training-progress.test.js):
     • A set counts when it is ticked (done === true). Older rows that
       have no `done` flag count when they hold reps or weight. A ticked
       set with no reps still counts as a set (reps unknown = 0).
     • "Workouts" are completed sessions only. Sets, reps and weight come
       from every session that has logs (an abandoned workout still had
       real sets).
     • Most logged exercises have no weight (mobility, bodyweight), so
       Workouts and Sets are always available and weight views (Strength,
       Volume) appear only when weight was actually logged.
     • Personal best per exercise = heaviest set (more reps on a tie);
       an exercise never logged with weight uses its most reps in one set.
       Key = exercise_id, else the lower-cased trimmed name.
     • Weeks in a row: consecutive Monday-weeks with a completed workout.
       A current week that is still empty does not break the run.
═══════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  const DAY = 864e5;
  const WEEK = 7 * DAY;
  const MAX_WEEKS = 52;

  const _num = (v) => (v == null || v === '' || !Number.isFinite(Number(v))) ? null : Number(v);
  const _dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const _weekStart = (ms) => { const d = new Date(_dayStart(ms)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
  const _short = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const _weekday = (ms) => new Date(ms).toLocaleDateString('en-GB', { weekday: 'short' });

  function exerciseKey(log) {
    return log.exercise_id || String(log.exercise_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }

  // The sets that count, as { reps, weight } with unknown values as 0.
  function countedSets(sets) {
    if (!Array.isArray(sets)) return [];
    return sets
      .map((s) => ({ reps: _num(s && s.reps), weight: _num(s && s.weight), done: s ? s.done : undefined }))
      .filter((s) => s.done === true || (s.done === undefined && (s.reps > 0 || s.weight > 0)))
      .map((s) => ({ reps: s.reps > 0 ? s.reps : 0, weight: s.weight > 0 ? s.weight : 0 }));
  }

  // better(a, b): is set a a better "best" than set b?
  const _betterWeighted = (a, b) => a.weight > b.weight || (a.weight === b.weight && a.reps > b.reps);
  const _betterReps = (a, b) => a.reps > b.reps;

  function _makeBuckets(periodDays, now, firstEventMs) {
    const out = [];
    if (periodDays === 7) {
      const today = _dayStart(now);
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today); d.setDate(d.getDate() - i);
        out.push({ start: d.getTime(), end: 0, label: _weekday(d.getTime()) });
      }
    } else {
      const thisWeek = _weekStart(now);
      let n;
      if (periodDays) n = Math.ceil(periodDays / 7);
      else if (firstEventMs == null) n = 0;
      else n = Math.min(MAX_WEEKS, Math.max(2, Math.round((thisWeek - _weekStart(firstEventMs)) / WEEK) + 1));
      for (let i = n - 1; i >= 0; i--) {
        const d = new Date(thisWeek); d.setDate(d.getDate() - i * 7);
        out.push({ start: d.getTime(), end: 0, label: _short(d.getTime()) });
      }
    }
    out.forEach((b, i) => {
      const next = out[i + 1];
      if (next) b.end = next.start;
      else { const e = new Date(b.start); e.setDate(e.getDate() + (periodDays === 7 ? 1 : 7)); b.end = e.getTime(); }
      b.workouts = 0; b.sets = 0; b.reps = 0; b.volume = 0; b.heaviest = new Map();
    });
    return out;
  }

  function _bucketOf(buckets, t) {
    if (!buckets.length || t < buckets[0].start || t >= buckets[buckets.length - 1].end) return null;
    for (let i = buckets.length - 1; i >= 0; i--) if (t >= buckets[i].start) return buckets[i];
    return null;
  }

  function _streakWeeks(completedTimes, now) {
    const weeks = new Set(completedTimes.map(_weekStart));
    let cursor = _weekStart(now);
    if (!weeks.has(cursor)) cursor -= WEEK;                 // an empty current week does not break the run
    let n = 0;
    while (weeks.has(cursor)) { n++; cursor -= WEEK; }
    return n;
  }

  function _bests(entries, now) {
    const byKey = new Map();
    entries.forEach((e) => { (byKey.get(e.key) || byKey.set(e.key, []).get(e.key)).push(e); });
    const out = [];
    byKey.forEach((list, key) => {
      list.sort((a, b) => a.t - b.t);
      const weighted = list.some((e) => e.weight > 0);
      const better = weighted ? _betterWeighted : _betterReps;
      let best = null, bestT = 0, hadEarlier = false;
      list.forEach((e, i) => {
        if (!best || better(e, best)) { best = e; bestT = e.t; hadEarlier = i > 0; }
      });
      if (!best || (weighted ? best.weight <= 0 : best.reps <= 0)) return;
      out.push({ key, name: list[list.length - 1].name, weight: weighted ? best.weight : 0, reps: best.reps, t: bestT,
        isNew: hadEarlier && now - bestT <= WEEK });
    });
    return out.sort((a, b) => b.t - a.t).slice(0, 5);
  }

  function _compute(sessions, logs, opts) {
    const o = opts || {};
    const now = o.now != null ? o.now : Date.now();
    const periodDays = o.periodDays === undefined ? 30 : o.periodDays;     // 7 | 30 | 90 | 0 (all)
    const sessionById = new Map();
    (sessions || []).forEach((s) => { const t = Date.parse(s.started_at); if (Number.isFinite(t)) sessionById.set(s.id, { t, status: s.status }); });

    const entries = [];
    (logs || []).forEach((l) => {
      const s = sessionById.get(l.session_id);
      if (!s) return;
      countedSets(l.sets).forEach((set) => entries.push({ t: s.t, key: exerciseKey(l), name: String(l.exercise_name || '').trim() || 'Exercise', reps: set.reps, weight: set.weight }));
    });
    const completed = [];
    sessionById.forEach((s) => { if (s.status === 'completed') completed.push(s.t); });

    const allTimes = completed.concat(entries.map((e) => e.t));
    const first = allTimes.length ? Math.min.apply(null, allTimes) : null;
    const hasWeight = entries.some((e) => e.weight > 0);
    const base = { hasWeight, empty: !allTimes.length };
    if (base.empty) return Object.assign(base, { totals: { workouts: 0, sets: 0, reps: 0, volume: 0 }, buckets: [], exercises: [], bests: [], streakWeeks: 0, headline: '', series: {} });

    const buckets = _makeBuckets(periodDays, now, first);
    completed.forEach((t) => { const b = _bucketOf(buckets, t); if (b) b.workouts++; });
    entries.forEach((e) => {
      const b = _bucketOf(buckets, e.t);
      if (!b) return;
      b.sets++; b.reps += e.reps; b.volume += e.weight * e.reps;
      if (e.weight > 0) {
        const prev = b.heaviest.get(e.key);
        if (!prev || e.weight > prev.weight) b.heaviest.set(e.key, { weight: e.weight, name: e.name });
      }
    });

    // Exercises with weight in this period, most-logged first; the caller's choice wins when valid.
    const counts = new Map();
    entries.forEach((e) => {
      if (e.weight > 0 && _bucketOf(buckets, e.t)) {
        const c = counts.get(e.key) || { key: e.key, name: e.name, n: 0 };
        c.n++; c.name = e.name; counts.set(e.key, c);
      }
    });
    const exercises = Array.from(counts.values()).sort((a, b) => b.n - a.n).map((c) => ({ key: c.key, name: c.name }));
    const exerciseKeySel = o.forceKey !== undefined ? o.forceKey : (exercises.some((x) => x.key === o.exerciseKey) ? o.exerciseKey : (exercises[0] && exercises[0].key) || null);

    const strength = buckets.map((b) => { const h = exerciseKeySel && b.heaviest.get(exerciseKeySel); return h ? h.weight : null; });
    const series = {
      workouts: buckets.map((b) => b.workouts),
      sets: buckets.map((b) => b.sets),
      volume: buckets.map((b) => Math.round(b.volume)),
      strength,
      strengthPR: strength.map((v, i) => v != null && strength.slice(0, i).some((x) => x != null) && v > Math.max.apply(null, strength.slice(0, i).filter((x) => x != null))),
    };
    const totals = buckets.reduce((t, b) => ({ workouts: t.workouts + b.workouts, sets: t.sets + b.sets, reps: t.reps + b.reps, volume: t.volume + Math.round(b.volume) }),
      { workouts: 0, sets: 0, reps: 0, volume: 0 });

    // "Started with → now" for the chosen exercise (needs two different weeks).
    const known = strength.filter((v) => v != null);
    const startedNow = known.length >= 2 && known[known.length - 1] > known[0]
      ? { name: (exercises.find((x) => x.key === exerciseKeySel) || {}).name, from: known[0], to: known[known.length - 1] } : null;

    const streakWeeks = _streakWeeks(completed, now);
    const inLabel = periodDays ? `in the last ${periodDays} days` : 'so far';
    let headline;
    if (startedNow) headline = `${startedNow.name}: your heaviest set went from ${startedNow.from} kg to ${startedNow.to} kg.`;
    else if (totals.workouts) headline = `You finished ${totals.workouts} workout${totals.workouts === 1 ? '' : 's'} ${inLabel}.`;
    else if (totals.sets) headline = `You logged ${totals.sets} set${totals.sets === 1 ? '' : 's'} ${inLabel}.`;
    else {
      const last = Math.max.apply(null, allTimes);
      const days = Math.max(0, Math.floor((now - last) / DAY));
      headline = `Nothing logged ${inLabel}. Your last workout was ${days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago'}.`;
    }

    return Object.assign(base, { periodDays, buckets, totals, series, exercises, exerciseKey: exerciseKeySel, startedNow, streakWeeks, headline,
      bests: _bests(entries, now) });
  }

  // Same period one step earlier (whole weeks, so buckets line up by position) for the ghost line and trend.
  function compute(sessions, logs, opts) {
    const m = _compute(sessions, logs, opts);
    const o = opts || {};
    const days = o.periodDays === undefined ? 30 : o.periodDays;
    if (m.empty || !days) return m;
    const now = o.now != null ? o.now : Date.now();
    const shift = (days === 7 ? 7 : Math.ceil(days / 7) * 7) * DAY;
    const p = _compute(sessions, logs, Object.assign({}, o, { now: now - shift, periodDays: days, forceKey: m.exerciseKey }));
    m.prev = p.empty ? null : { series: p.series, totals: p.totals };
    return m;
  }

  // ── Screen ───────────────────────────────────────────────────────
  const _esc = (s) => (root.ClientUtil ? root.ClientUtil.esc(s) : String(s));
  const PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All']];
  const METRIC_LABEL = { workouts: 'Workouts', sets: 'Sets', strength: 'Strength', volume: 'Volume' };
  const T = {
    primary: 'var(--nc-text-primary)', second: 'var(--nc-text-secondary)', teal: 'var(--nc-teal)', border: 'var(--nc-border)',
    tint: (p) => `color-mix(in srgb, var(--nc-teal) ${p}%, transparent)`,
  };
  const fmtKg = (v) => `${Math.round(v * 10) / 10} kg`;
  const FORMAT = { workouts: String, sets: String, strength: fmtKg, volume: (v) => `${Math.round(v).toLocaleString('en-GB')} kg` };
  const CAPTION = { workouts: 'Workouts finished', sets: 'Sets you logged', strength: 'Heaviest set', volume: 'Weight lifted (reps × kg)' };
  const GEO = { W: 320, H: 172, L: 40, R: 312, TOP: 18, BOT: 134 };
  const _unit = (periodDays) => (periodDays === 7 ? 'day' : 'week');
  const _plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const _bucketName = (b, periodDays) => (periodDays === 7
    ? new Date(b.start).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })
    : `Week of ${_short(b.start)}`);

  // One plain-language line under the chart. Pure, so it is unit-tested.
  function insight(metric, vals, buckets, periodDays, fmt) {
    const idx = vals.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
    if (idx.length < 2) return null;
    const unit = _unit(periodDays);
    if (metric === 'strength') {
      const first = vals[idx[0]], last = vals[idx[idx.length - 1]];
      const best = Math.max.apply(null, idx.map((i) => vals[i]));
      if (last > first) return `Up ${fmt(last - first)} since ${buckets[idx[0]].label}. Steady work is paying off.`;
      if (last === first) return `Holding steady at ${fmt(last)}. Steady is progress too.`;
      return `Your latest top set is a little under your best of ${fmt(best)}. Load goes up and down, and that is normal.`;
    }
    if (idx.length < 3) return null;
    const max = Math.max.apply(null, vals);
    if (!(max > 0)) return null;
    const at = vals.indexOf(max);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return `Best ${unit}: ${_bucketName(buckets[at], periodDays).replace(/^Week of /, '')} (${fmt(max)}). Average ${Math.round(avg * 10) / 10} a ${unit}.`;
  }

  function _seg(isOn) {
    return `min-height:44px;padding:0 14px;border-radius:999px;font-size:13px;font-weight:700;cursor:pointer;-webkit-tap-highlight-color:transparent;`
      + (isOn ? `background:${T.tint(16)};color:${T.teal};border:1px solid ${T.tint(45)}` : `background:transparent;color:${T.second};border:1px solid ${T.border}`);
  }

  // Monotone cubic curve through the points: smooth, and it never dips below zero or overshoots a peak.
  function _curve(pts) {
    const n = pts.length;
    if (!n) return '';
    if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
    const dx = [], m = [], t = new Array(n);
    for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; m[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
    t[0] = m[0]; t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
      const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
      if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
    }
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < n - 1; i++) {
      d += `C${pts[i][0] + dx[i] / 3},${pts[i][1] + (t[i] * dx[i]) / 3} ${pts[i + 1][0] - dx[i] / 3},${pts[i + 1][1] - (t[i + 1] * dx[i]) / 3} ${pts[i + 1][0]},${pts[i + 1][1]}`;
    }
    return d;
  }

  function _niceMax(v) {
    if (v <= 4) return Math.max(1, Math.ceil(v));
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
  }
  function _scale(metric, vals) {
    const known = vals.filter((v) => v != null);
    if (metric === 'strength') {
      const hi = Math.max.apply(null, known), lo = Math.min.apply(null, known);
      const min = Math.max(0, Math.floor(lo - Math.max(1, (hi - lo) * 0.3)));
      return { min, max: Math.max(min + 1, Math.ceil(hi)) };
    }
    return { min: 0, max: _niceMax(Math.max(1, ...known)) };
  }

  function trendOf(vals, prevVals) {
    if (!prevVals) return null;
    const sum = (a) => a.reduce((x, y) => x + (y || 0), 0);
    const now = sum(vals), before = sum(prevVals);
    if (!(before > 0)) return null;
    return { pct: Math.round(((now - before) / before) * 100), now, before };
  }

  function _chartSVG(metric, vals, prev, buckets, fmt, sc, prs) {
    const { W, H, L, R, TOP, BOT } = GEO;
    const n = vals.length;
    const X = (i) => L + (R - L) * (n === 1 ? 0.5 : i / (n - 1));
    const Y = (v) => BOT - ((v - sc.min) / ((sc.max - sc.min) || 1)) * (BOT - TOP);
    const idxs = vals.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
    const grid = [0, 0.5, 1].map((f) => `<line x1="${L}" x2="${R}" y1="${BOT - f * (BOT - TOP)}" y2="${BOT - f * (BOT - TOP)}" stroke="var(--nc-track)" stroke-width="1"/>`).join('');
    const axis = (y, text) => `<text x="${L - 6}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="var(--nc-text-secondary)">${_esc(text)}</text>`;
    let avg = '';
    if (metric !== 'strength' && idxs.length >= 3) {
      const a = vals.reduce((s, v) => s + v, 0) / n;
      if (a > 0) avg = `<line x1="${L}" x2="${R}" y1="${Y(a)}" y2="${Y(a)}" stroke="var(--nc-teal)" stroke-opacity=".4" stroke-width="1" stroke-dasharray="2 5"/>`
        + `<text x="${L + 4}" y="${Y(a) - 4}" font-size="10.5" fill="var(--nc-text-secondary)">average ${Math.round(a * 10) / 10}</text>`;
    }
    const dots = idxs.map((i) => `<circle data-tp-dot="${i}" cx="${X(i)}" cy="${BOT}" r="${n > 14 ? 0 : 2.6}" fill="var(--nc-fill-1)" stroke="var(--nc-teal)" stroke-width="1.6"/>`).join('');
    const rings = idxs.filter((i) => prs && prs[i]).map((i) => `<circle data-tp-pr="${i}" cx="${X(i)}" cy="${BOT}" r="8" fill="none" stroke="var(--nc-teal)" stroke-width="1.4" stroke-opacity=".75"/>`).join('');
    const xl = (i, anchor) => `<text x="${anchor === 'middle' ? X(i) : anchor === 'start' ? L : W - 2}" y="${H - 6}" text-anchor="${anchor}" font-size="10.5" fill="var(--nc-text-secondary)">${_esc(buckets[i].label)}</text>`;
    const labels = n <= 7 ? buckets.map((_, i) => xl(i, 'middle')).join('') : xl(0, 'start') + xl(n - 1, 'end');
    return `<svg data-tp-svg viewBox="0 0 ${W} ${H}" width="100%" aria-hidden="true" style="display:block;touch-action:pan-y;cursor:crosshair;user-select:none;-webkit-user-select:none">
      <defs>
        <linearGradient id="tp-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--nc-teal)" stop-opacity=".42"/><stop offset="1" stop-color="var(--nc-teal)" stop-opacity="0"/></linearGradient>
        <clipPath id="tp-clip"><rect data-tp-clip x="0" y="0" width="0" height="${H}"/></clipPath>
        <filter id="tp-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="3.2"/></filter>
      </defs>
      ${grid}${axis(TOP, fmt(sc.max))}${axis(BOT, fmt(sc.min))}${avg}
      <rect data-tp-band y="${TOP}" height="${BOT - TOP}" fill="var(--nc-teal)" fill-opacity=".10" style="display:none"/>
      <path data-tp-area fill="url(#tp-g)" fill-opacity=".3"/>
      <path data-tp-area fill="url(#tp-g)" clip-path="url(#tp-clip)"/>
      ${prev ? '<path data-tp-prev fill="none" stroke="var(--nc-text-secondary)" stroke-opacity=".8" stroke-width="1.6" stroke-dasharray="2 5" stroke-linecap="round"/>' : ''}
      <path data-tp-line fill="none" stroke="var(--nc-teal)" stroke-opacity=".38" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      <path data-tp-glow fill="none" stroke="var(--nc-teal)" stroke-opacity=".55" stroke-width="5" stroke-linecap="round" clip-path="url(#tp-clip)" filter="url(#tp-glow)"/>
      <path data-tp-line fill="none" stroke="var(--nc-teal)" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round" clip-path="url(#tp-clip)"/>
      ${dots}${rings}
      <line data-tp-cross y1="${TOP}" y2="${BOT}" stroke="var(--nc-teal)" stroke-opacity=".5" stroke-width="1"/>
      <circle data-tp-pulse class="tp-pulse" r="6" fill="var(--nc-teal)"/>
      <circle data-tp-sel r="6" fill="var(--nc-teal)" stroke="var(--nc-fill-1)" stroke-width="2.5"/>
      ${labels}</svg>`;
  }

  // Makes one chart alive. Spring-follows the finger, shows played vs unplayed line,
  // morphs between views, counts the readout, drag-compares two weeks, ghosts the previous period.
  function _wireChart(host, model, state, m, vals, prev, sc, fmt) {
    const wrap = host.querySelector('[data-tp-chartwrap]');
    if (!wrap) return;
    const svg = wrap.querySelector('[data-tp-svg]');
    const tip = wrap.querySelector('[data-tp-tip]');
    const q = (k) => host.querySelector(`[data-tp-${k}]`);
    const live = q('live');
    const { W, L, R, TOP, BOT } = GEO;
    const n = vals.length;
    const X = (i) => L + (R - L) * (n === 1 ? 0.5 : i / (n - 1));
    const Y = (v) => BOT - ((v - sc.min) / ((sc.max - sc.min) || 1)) * (BOT - TOP);
    const idxs = vals.map((v, i) => (v == null ? -1 : i)).filter((i) => i >= 0);
    const prs = (m === 'strength' && model.series.strengthPR) || [];
    const unit = _unit(model.periodDays);
    const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const sel$ = (k) => svg.querySelector(`[data-tp-${k}]`);
    const lines = svg.querySelectorAll('[data-tp-line]'), areas = svg.querySelectorAll('[data-tp-area]');
    const glow = sel$('glow'), clipRect = sel$('clip'), band = sel$('band');
    const dotEls = svg.querySelectorAll('[data-tp-dot]'), prEls = svg.querySelectorAll('[data-tp-pr]');
    const dropEdge = (xv) => Math.min(Math.max(xv, X(idxs[0])), X(idxs[idxs.length - 1]));

    const fill = (arr) => arr.map((v, i, a) => {
      if (v != null) return v;
      let j = i; while (j >= 0 && a[j] == null) j--;
      let k = i; while (k < a.length && a[k] == null) k++;
      return j >= 0 ? a[j] : (k < a.length ? a[k] : null);
    });
    const target = fill(vals.map((v) => (v == null ? null : Y(v)))).map((v) => (v == null ? BOT : v));
    const prevPts = prev ? prev.map((v, i) => (v == null ? null : [X(i), Y(v)])).filter(Boolean) : [];
    if (prevPts.length >= 2) svg.querySelector('[data-tp-prev]').setAttribute('d', _curve(prevPts));
    else if (prev) svg.querySelector('[data-tp-prev]').remove();

    const from = (() => {
      const p = state.prevY;
      if (!p || !p.length) return target.map(() => BOT);
      return target.map((_, i) => { const f = n === 1 ? 0 : (i * (p.length - 1)) / (n - 1); const lo = Math.floor(f), hi = Math.min(p.length - 1, lo + 1); return p[lo] + (p[hi] - p[lo]) * (f - lo); });
    })();
    let cur = reduce ? target.slice() : from.slice();

    let committed = idxs.includes(state.sel) ? state.sel : idxs[idxs.length - 1];
    let sel = committed, anchor = null, pressed = false;
    let x = X(committed), vx = 0, tx = x;
    let shown = vals[committed], goal = shown;
    let morphStart = performance.now(), raf = 0, last = 0;
    const dur = 520;

    const disp = (v) => fmt(m === 'strength' ? Math.round(v * 10) / 10 : Math.round(v));
    const yAt = (xv) => {
      const path = lines[0];
      if (idxs.length < 2) return cur[idxs[0]];
      let lo = 0, hi = path.getTotalLength();
      for (let k = 0; k < 14; k++) { const mid = (lo + hi) / 2; if (path.getPointAtLength(mid).x < xv) lo = mid; else hi = mid; }
      return path.getPointAtLength(hi).y;
    };
    const nearest = (xv) => idxs.reduce((b, i) => (Math.abs(X(i) - xv) < Math.abs(X(b) - xv) ? i : b), idxs[0]);

    const readout = () => {
      const i = sel, b = model.buckets[i];
      q('rlabel').textContent = _bucketName(b, model.periodDays);
      const dEl = q('rdelta');
      const what = (d) => (m === 'strength' ? fmtKg(Math.abs(d)) : (m === 'volume' ? FORMAT.volume(Math.abs(d)) : String(Math.abs(d))));
      const lessWord = m === 'strength' || m === 'volume' ? 'lower' : 'fewer';
      let ref, refName;
      if (anchor != null && anchor !== i) { ref = anchor; refName = `vs ${model.buckets[anchor].label}`; }
      else { ref = idxs[idxs.indexOf(i) - 1]; refName = `vs previous ${unit}`; }
      if (ref == null) dEl.textContent = '';
      else {
        const d = Math.round((vals[i] - vals[ref]) * 10) / 10;
        dEl.textContent = d === 0 ? `same ${refName}` : (d > 0 ? `+${what(d)} ${refName}` : `${what(d)} ${lessWord} ${refName}`);
        dEl.style.color = d > 0 ? 'var(--nc-teal)' : 'var(--nc-text-secondary)';
      }
      const ctx = `${_plural(b.workouts, 'workout')} · ${_plural(b.sets, 'set')}${prs[i] ? ' · new best' : ''}`;
      const was = prev && prev[i] != null ? `<span style="color:${T.second}">Previous: ${_esc(fmt(prev[i]))}</span>` : '';
      tip.innerHTML = (m === 'strength' || m === 'volume' ? `<b style="color:${T.primary}">${_esc(fmt(vals[i]))}</b>` : '') + `<span style="color:${T.second}">${_esc(ctx)}</span>${was}`;
    };
    const paint = () => {
      const pts = idxs.map((i) => [X(i), cur[i]]);
      const d = _curve(pts);
      lines.forEach((p) => p.setAttribute('d', d));
      glow.setAttribute('d', d);
      const ad = pts.length ? `${d}L${pts[pts.length - 1][0]},${BOT}L${pts[0][0]},${BOT}Z` : '';
      areas.forEach((p) => p.setAttribute('d', ad));
      dotEls.forEach((c) => c.setAttribute('cy', cur[+c.dataset.tpDot]));
      prEls.forEach((c) => c.setAttribute('cy', cur[+c.dataset.tpPr]));
      state.prevY = cur.slice();
      const y = yAt(x);
      ['sel', 'pulse'].forEach((k) => { const c = sel$(k); c.setAttribute('cx', x); c.setAttribute('cy', y); });
      const cr = sel$('cross'); cr.setAttribute('x1', x); cr.setAttribute('x2', x);
      clipRect.setAttribute('width', Math.max(0, x));
      if (anchor != null && anchor !== sel) {
        const a = Math.min(X(anchor), x), bx = Math.max(X(anchor), x);
        band.setAttribute('x', a); band.setAttribute('width', bx - a); band.style.display = '';
      } else band.style.display = 'none';
      q('rvalue').textContent = disp(shown);
      const r = wrap.getBoundingClientRect();
      const px = (x / W) * r.width, tw = tip.offsetWidth || 130;
      tip.style.left = `${Math.min(Math.max(px - tw / 2, 0), Math.max(0, r.width - tw))}px`;
    };
    const step = (now) => {
      raf = 0;
      if (!wrap.isConnected) return;
      const dt = Math.min(0.032, (now - last) / 1000 || 0.016);
      last = now;
      let busy = false;
      const k = Math.min(1, (now - morphStart) / dur);
      if (k < 1) { const e = 1 - Math.pow(1 - k, 3); cur = from.map((f, i) => f + (target[i] - f) * e); busy = true; } else cur = target.slice();
      const stiff = 320, damp = 2 * Math.sqrt(stiff) * 0.82;
      vx += (stiff * (tx - x) - damp * vx) * dt;
      x += vx * dt;
      if (Math.abs(tx - x) > 0.04 || Math.abs(vx) > 0.4) busy = true; else { x = tx; vx = 0; }
      shown += (goal - shown) * Math.min(1, dt * 14);
      if (Math.abs(goal - shown) > 0.02) busy = true; else shown = goal;
      paint();
      if (busy) run();
    };
    const run = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); } };
    const settle = () => { if (reduce) { x = tx; vx = 0; shown = goal; cur = target.slice(); paint(); } else run(); };
    const setSel = (i, buzz) => {
      if (i === sel) return;
      sel = i; goal = vals[i]; readout();
      if (buzz && navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(6);
    };
    const announce = () => { if (live) live.textContent = `${_bucketName(model.buckets[sel], model.periodDays)}: ${fmt(vals[sel])}`; };
    const vbX = (e) => { const r = svg.getBoundingClientRect(); return dropEdge(((e.clientX - r.left) / r.width) * W); };
    const follow = (e, buzz) => { const v = vbX(e); tx = v; setSel(nearest(v), buzz); settle(); };
    const home = () => { sel = committed; goal = vals[sel]; tx = X(sel); anchor = null; readout(); settle(); };

    svg.addEventListener('pointerdown', (e) => {
      pressed = true;
      try { svg.setPointerCapture(e.pointerId); } catch (_) { /* unsupported */ }
      follow(e, false);
      anchor = sel; readout();
    });
    svg.addEventListener('pointermove', (e) => {
      if (pressed) follow(e, e.pointerType === 'touch');
      else if (e.pointerType === 'mouse') follow(e, false);
    });
    const release = () => {
      if (!pressed) return;
      pressed = false; committed = sel; state.sel = sel; anchor = null; tx = X(sel); readout(); settle(); announce();
    };
    svg.addEventListener('pointerup', release);
    svg.addEventListener('pointercancel', release);
    svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !pressed) home(); });
    wrap.addEventListener('keydown', (e) => {
      const at = idxs.indexOf(sel);
      const next = { ArrowLeft: idxs[Math.max(0, at - 1)], ArrowRight: idxs[Math.min(idxs.length - 1, at + 1)], Home: idxs[0], End: idxs[idxs.length - 1] }[e.key];
      if (next == null) return;
      e.preventDefault();
      committed = next; state.sel = next; sel = next; goal = vals[next]; tx = X(next); anchor = null; readout(); settle(); announce();
    });

    readout();
    if (reduce) { paint(); } else { paint(); run(); }
  }

  function _table(model, metrics) {
    const th = (t) => `<th scope="col" style="text-align:right;padding:6px 8px;font-weight:600">${_esc(t)}</th>`;
    const rows = model.buckets.map((b, i) => `<tr><th scope="row" style="text-align:left;padding:6px 8px;font-weight:600">${_esc(b.label)}</th>`
      + metrics.map((k) => { const v = model.series[k][i]; return `<td style="text-align:right;padding:6px 8px">${v == null ? '–' : _esc(FORMAT[k](v))}</td>`; }).join('') + '</tr>').join('');
    return `<table style="width:100%;border-collapse:collapse;font-size:12.5px;color:${T.second};margin-top:8px"><thead><tr><th scope="col" style="text-align:left;padding:6px 8px;font-weight:600">${model.periodDays === 7 ? 'Day' : 'Week of'}</th>${metrics.map((k) => th(METRIC_LABEL[k])).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
  }

  function _bestsHTML(bests) {
    if (!bests.length) return '';
    const rows = bests.map((b) => `
      <div style="display:flex;align-items:center;gap:10px;padding:12px 0;border-top:1px solid ${T.border}">
        <div style="flex:1;min-width:0"><div style="font-size:14.5px;font-weight:700;color:${T.primary}">${_esc(b.name)}</div>
          <div style="font-size:12.5px;color:${T.second}">${_esc(_ago(b.t))}</div></div>
        <div style="font-size:14.5px;font-weight:800;color:${T.primary};white-space:nowrap">${b.weight ? `${_esc(fmtKg(b.weight))} × ${b.reps}` : `${b.reps} reps`}</div>
        ${b.isNew ? `<span style="font-size:12px;font-weight:700;padding:3px 9px;border-radius:999px;color:${T.teal};background:${T.tint(14)};border:1px solid ${T.tint(40)}">New</span>` : ''}
      </div>`).join('');
    return `<div style="margin-top:18px"><div style="font-size:13px;font-weight:700;color:${T.primary}">Your best sets</div>
      <div style="font-size:12.5px;color:${T.second};margin:2px 0 4px">Your top logged set for each exercise.</div>${rows}</div>`;
  }
  function _ago(t) {
    const d = Math.floor((Date.now() - t) / DAY);
    if (d <= 0) return 'Today';
    if (d === 1) return 'Yesterday';
    if (d < 14) return `${d} days ago`;
    if (d < 70) return `${Math.round(d / 7)} weeks ago`;
    return _short(t);
  }

  function _ensureStyle() {
    if (document.getElementById('tp-style')) return;
    const s = document.createElement('style');
    s.id = 'tp-style';
    s.textContent = '[data-tp] button:focus-visible,[data-tp] summary:focus-visible,[data-tp] select:focus-visible,[data-tp] [data-tp-chartwrap]:focus-visible{outline:2px solid var(--nc-teal);outline-offset:2px}'
      + '@media (prefers-reduced-motion:no-preference){.tp-pulse{transform-box:fill-box;transform-origin:center;animation:tp-p 2.2s ease-out infinite}@keyframes tp-p{0%{transform:scale(.7);opacity:.5}100%{transform:scale(2.6);opacity:0}}}'
      + '@media (prefers-reduced-motion:reduce){.tp-pulse{display:none}}'
      + '[data-tp-tip]{position:absolute;top:-4px;display:flex;flex-direction:column;gap:1px;padding:6px 10px;border-radius:10px;font-size:12.5px;line-height:1.35;white-space:nowrap;pointer-events:none;'
      + 'background:var(--nc-bg-card,var(--nc-fill-1));border:1px solid var(--nc-border);box-shadow:var(--nc-shadow-card)}';
    document.head.appendChild(s);
  }

  async function _load(clientId) {
    const since = new Date(Date.now() - 365 * DAY).toISOString();
    const { data: sessions, error } = await sb.from('workout_sessions').select('id,started_at,status')
      .eq('client_id', clientId).gte('started_at', since).order('started_at', { ascending: false }).limit(1000);
    if (error) throw new Error(error.message);
    const ids = (sessions || []).map((s) => s.id);
    const chunks = [];
    for (let i = 0; i < ids.length; i += 40) chunks.push(ids.slice(i, i + 40));
    const parts = await Promise.all(chunks.map(async (c) => {
      const { data, error: e2 } = await sb.from('workout_exercise_logs').select('session_id,exercise_id,exercise_name,sets').in('session_id', c);
      if (e2) throw new Error(e2.message);
      return data || [];
    }));
    return { sessions: sessions || [], logs: [].concat(...parts) };
  }

  async function mount(host, clientId) {
    if (!host || !clientId || typeof sb === 'undefined') return;
    _ensureStyle();
    host.innerHTML = root.ClientUtil.skeleton(180, 'var(--nc-r-xl,20px)');
    let rows;
    try { rows = await _load(clientId); }
    catch (e) {
      console.warn('[training] load:', e && e.message);
      root.ClientUtil.errorState(host, 'We could not load your training', () => mount(host, clientId));
      return;
    }
    const state = { period: 30, metric: 'workouts', exerciseKey: null, sel: null, prevY: null, compare: true };
    const reset = () => { state.sel = null; };
    const draw = (focus) => {
      const model = compute(rows.sessions, rows.logs, { periodDays: state.period, exerciseKey: state.exerciseKey });
      const view = _card(model, state);
      host.innerHTML = view.html;
      if (view.chart) _wireChart(host, model, state, view.chart.metric, view.chart.vals, view.chart.prev, view.chart.sc, view.chart.fmt);
      host.querySelectorAll('[data-tp-period]').forEach((b) => b.addEventListener('click', () => { state.period = +b.dataset.tpPeriod; reset(); draw(`[data-tp-period="${state.period}"]`); }));
      host.querySelectorAll('[data-tp-metric]').forEach((b) => b.addEventListener('click', () => { state.metric = b.dataset.tpMetric; reset(); draw(`[data-tp-metric="${state.metric}"]`); }));
      host.querySelector('[data-tp-compare]')?.addEventListener('click', () => { state.compare = !state.compare; draw('[data-tp-compare]'); });
      host.querySelector('[data-tp-exercise]')?.addEventListener('change', (e) => { state.exerciseKey = e.target.value; reset(); draw('[data-tp-exercise]'); });
      if (focus) { const el = host.querySelector(focus); if (el) el.focus({ preventScroll: true }); }
    };
    draw();
  }

  function _card(model, state) {
    const head = `<div role="heading" aria-level="2" style="font-size:18px;font-weight:800;letter-spacing:-.01em;color:${T.primary}">Your training</div>`;
    const shell = (inner) => `<section data-tp aria-label="Your training" style="margin-top:14px;border:1px solid ${T.border};border-radius:var(--nc-r-lg,16px);background:var(--nc-fill-1);padding:18px">${inner}</section>`;
    if (model.empty) {
      return { html: shell(`${head}<div style="font-size:14px;line-height:1.5;color:${T.second};margin-top:6px">Finish your first workout and your sets, best lifts and weekly trend will build up here.</div>`) };
    }
    const metrics = ['workouts', 'sets'].concat(model.hasWeight ? ['strength', 'volume'] : []);
    if (!metrics.includes(state.metric)) state.metric = 'workouts';
    const m = state.metric;
    const vals = model.series[m];
    const known = vals.filter((v) => v != null);
    const enough = m === 'strength' ? known.length >= 2 : known.some((v) => v > 0);
    const fmt = FORMAT[m];
    const inPeriod = model.periodDays ? `in the last ${model.periodDays} days` : 'so far';
    const stats = [_plural(model.totals.workouts, 'workout'), _plural(model.totals.sets, 'set')]
      .concat(model.streakWeeks >= 2 ? [`${model.streakWeeks} weeks in a row`] : []).join(' · ');
    const exSelect = (m === 'strength' && model.exercises.length)
      ? `<select data-tp-exercise aria-label="Exercise" class="form-input" style="margin-top:12px;width:100%;min-height:44px;border-radius:10px;font-size:14px;padding:0 12px">${model.exercises.map((x) => `<option value="${_esc(x.key)}"${x.key === model.exerciseKey ? ' selected' : ''}>${_esc(x.name)}</option>`).join('')}</select>` : '';
    const prevVals = enough && state.compare && model.prev ? model.prev.series[m] : null;
    const prevOk = prevVals && prevVals.filter((v) => v != null).length >= 2 ? prevVals : null;
    const sc = enough ? _scale(m, prevOk ? vals.concat(prevOk) : vals) : null;
    const trend = enough && m !== 'strength' && model.prev ? trendOf(vals, model.prev.series[m]) : null;
    const spanName = `previous ${model.buckets.length} ${_unit(model.periodDays)}s`;
    const trendLine = trend ? (trend.pct === 0 ? `Same as the ${spanName}.` : `${trend.pct > 0 ? 'Up' : 'Down'} ${Math.abs(trend.pct)}% on the ${spanName}.`) : '';
    const hasPrevLine = enough && model.prev && model.prev.series[m].filter((v) => v != null).length >= 2;
    const note = enough ? insight(m, vals, model.buckets, model.periodDays, fmt) : null;
    const body = enough
      ? `<div style="margin-top:14px;min-height:62px">
           <div data-tp-rlabel style="font-size:12.5px;color:${T.second}">${_esc(CAPTION[m])}</div>
           <div style="display:flex;align-items:baseline;gap:10px;flex-wrap:wrap"><span data-tp-rvalue style="font-size:26px;font-weight:800;letter-spacing:-.01em;color:${T.primary};font-variant-numeric:tabular-nums"></span><span data-tp-rdelta style="font-size:13px;font-weight:600"></span></div></div>
         <div data-tp-chartwrap tabindex="0" role="group" aria-roledescription="chart" aria-label="${_esc(CAPTION[m])} ${_esc(inPeriod)}. Drag across it, or use the left and right arrow keys, to see each ${_unit(model.periodDays)}."
              style="position:relative;margin-top:30px;border-radius:12px">
           ${_chartSVG(m, vals, prevOk, model.buckets, fmt, sc, m === 'strength' ? model.series.strengthPR : null)}<div data-tp-tip role="presentation"></div></div>
         ${hasPrevLine ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:2px"><span style="font-size:12.5px;color:${T.second}">${state.compare ? `Dashed line: ${spanName}` : 'Compare is off'}</span><button type="button" data-tp-compare aria-pressed="${!!state.compare}" style="${_seg(!!state.compare)};padding:0 12px">Compare</button></div>` : ''}
         <span data-tp-live aria-live="polite" class="sr-only"></span>
         ${trendLine ? `<div style="margin-top:8px;font-size:13px;font-weight:700;color:${trend.pct >= 0 ? T.teal : T.second}">${_esc(trendLine)}</div>` : ''}${note ? `<div style="margin-top:${trendLine ? 2 : 8}px;font-size:13px;line-height:1.5;color:${T.second}">${_esc(note)}</div>` : ''}`
      : `<div style="margin-top:14px;font-size:13.5px;line-height:1.5;color:${T.second}">${m === 'strength' ? 'Log this exercise with a weight in two different weeks to see a trend.' : `Nothing logged ${_esc(inPeriod)} yet.`}</div>`;
    const html = shell(`
      ${head}
      <div style="font-size:14.5px;line-height:1.5;color:${T.primary};margin-top:6px">${_esc(model.headline)}</div>
      <div style="font-size:13px;color:${T.second};margin-top:4px">${_esc(stats)}</div>
      <div role="group" aria-label="What to chart" style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        ${metrics.map((k) => `<button type="button" data-tp-metric="${k}" aria-pressed="${k === m}" style="${_seg(k === m)}">${METRIC_LABEL[k]}</button>`).join('')}</div>
      ${exSelect}${body}
      <div role="group" aria-label="Time period" style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
        ${PERIODS.map(([d, l]) => `<button type="button" data-tp-period="${d}" aria-pressed="${d === model.periodDays}" style="${_seg(d === model.periodDays)};padding:0 12px">${l}</button>`).join('')}</div>
      ${model.buckets.length ? `<details style="margin-top:6px"><summary style="min-height:44px;display:flex;align-items:center;cursor:pointer;font-size:13px;font-weight:600;color:${T.second}">See the numbers</summary>${_table(model, metrics)}</details>` : ''}
      ${_bestsHTML(model.bests)}`);
    return { html, chart: enough ? { metric: m, vals, prev: prevOk, sc, fmt } : null };
  }

  root.TrainingProgress = { compute, countedSets, exerciseKey, insight, trendOf, mount };
})(typeof window !== 'undefined' ? window : globalThis);
