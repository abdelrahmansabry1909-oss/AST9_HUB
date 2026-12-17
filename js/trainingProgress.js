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

  function compute(sessions, logs, opts) {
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
    const exerciseKeySel = exercises.some((x) => x.key === o.exerciseKey) ? o.exerciseKey : (exercises[0] && exercises[0].key) || null;

    const strength = buckets.map((b) => { const h = exerciseKeySel && b.heaviest.get(exerciseKeySel); return h ? h.weight : null; });
    const series = {
      workouts: buckets.map((b) => b.workouts),
      sets: buckets.map((b) => b.sets),
      volume: buckets.map((b) => Math.round(b.volume)),
      strength,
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

  // ── Screen ───────────────────────────────────────────────────────
  const _esc = (s) => (root.ClientUtil ? root.ClientUtil.esc(s) : String(s));
  const PERIODS = [[7, '7 days'], [30, '30 days'], [90, '90 days'], [0, 'All']];
  const METRIC_LABEL = { workouts: 'Workouts', sets: 'Sets', strength: 'Strength', volume: 'Volume' };
  const T = {
    primary: 'var(--nc-text-primary)', second: 'var(--nc-text-secondary)', teal: 'var(--nc-teal)', border: 'var(--nc-border)',
    tint: (p) => `color-mix(in srgb, var(--nc-teal) ${p}%, transparent)`,
  };
  const fmtKg = (v) => `${Math.round(v * 10) / 10} kg`;
  const fmtCount = (v) => String(v);
  const FORMAT = { workouts: fmtCount, sets: fmtCount, strength: fmtKg, volume: (v) => `${v.toLocaleString('en-GB')} kg` };
  const CAPTION = {
    workouts: 'Workouts finished', sets: 'Sets you logged',
    strength: 'Heaviest set', volume: 'Weight lifted (reps × kg)',
  };

  function _seg(isOn) {
    return `min-height:44px;padding:0 14px;border-radius:999px;font-size:13px;font-weight:700;cursor:pointer;-webkit-tap-highlight-color:transparent;`
      + (isOn ? `background:${T.tint(16)};color:${T.teal};border:1px solid ${T.tint(45)}` : `background:transparent;color:${T.second};border:1px solid ${T.border}`);
  }

  function _chart(metric, vals, buckets, fmt) {
    const W = 320, H = 150, L = 38, R = 312, TOP = 14, BOT = 118;
    const n = vals.length;
    const known = vals.filter((v) => v != null);
    const isLine = metric === 'strength';
    let max = Math.max(1, ...known);
    let min = 0;
    if (isLine) {
      const lo = Math.min(...known);
      min = Math.max(0, Math.floor(lo - Math.max(1, (max - lo) * 0.3)));   // whole-number axis, no "9.9 kg"
      max = Math.ceil(max);
    }
    const Y = (v) => BOT - ((v - min) / ((max - min) || 1)) * (BOT - TOP);
    const slot = (R - L) / n;
    const X = (i) => L + slot * (i + 0.5);
    const grid = [0, 0.5, 1].map((f) => `<line x1="${L}" x2="${R}" y1="${BOT - f * (BOT - TOP)}" y2="${BOT - f * (BOT - TOP)}" stroke="var(--nc-track)" stroke-width="1"/>`).join('');
    const axis = (y, text) => `<text x="${L - 6}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="var(--nc-text-secondary)">${_esc(text)}</text>`;
    let marks;
    if (isLine) {
      const pts = vals.map((v, i) => (v == null ? null : [X(i), Y(v)])).filter(Boolean);
      const line = pts.map((p) => p.join(',')).join(' ');
      marks = `<polyline class="tp-draw" pathLength="1" points="${line}" fill="none" stroke="var(--nc-teal)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`
        + pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="${i === pts.length - 1 ? 5 : 3}" fill="var(--nc-teal)"/>`).join('');
    } else {
      const bw = Math.min(26, slot * 0.62);
      marks = vals.map((v, i) => {
        const h = Math.max(v > 0 ? 3 : 2, BOT - Y(v));
        const last = i === n - 1;
        return `<rect class="tp-rise" x="${X(i) - bw / 2}" y="${BOT - h}" width="${bw}" height="${h}" rx="4" fill="var(--nc-teal)" fill-opacity="${v > 0 ? (last ? 1 : 0.5) : 0.18}"/>`;
      }).join('');
    }
    const xl = (i, anchor) => `<text x="${X(i)}" y="${H - 8}" text-anchor="${anchor}" font-size="10.5" fill="var(--nc-text-secondary)">${_esc(buckets[i].label)}</text>`;
    const labels = n <= 7 ? buckets.map((_, i) => xl(i, 'middle')).join('') : xl(0, 'start') + xl(n - 1, 'end');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" aria-hidden="true" style="display:block;margin-top:6px">${grid}${axis(TOP, fmt(max))}${axis(BOT, fmt(min))}${marks}${labels}</svg>`;
  }

  function _table(model, metrics) {
    const th = (t) => `<th scope="col" style="text-align:right;padding:6px 8px;font-weight:600">${_esc(t)}</th>`;
    const rows = model.buckets.map((b, i) => `<tr><th scope="row" style="text-align:left;padding:6px 8px;font-weight:600">${_esc(b.label)}</th>`
      + metrics.map((m) => { const v = model.series[m][i]; return `<td style="text-align:right;padding:6px 8px">${v == null ? '–' : _esc(FORMAT[m](v))}</td>`; }).join('') + '</tr>').join('');
    return `<table style="width:100%;border-collapse:collapse;font-size:12.5px;color:${T.second};margin-top:8px"><thead><tr><th scope="col" style="text-align:left;padding:6px 8px;font-weight:600">${model.periodDays === 7 ? 'Day' : 'Week of'}</th>${metrics.map((m) => th(METRIC_LABEL[m])).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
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
    s.textContent = '@media (prefers-reduced-motion:no-preference){'
      + '.tp-anim .tp-draw{stroke-dasharray:1;stroke-dashoffset:1;animation:tp-d .9s .05s cubic-bezier(.16,1,.3,1) forwards}'
      + '.tp-anim .tp-rise{transform-box:fill-box;transform-origin:bottom;animation:tp-r .6s cubic-bezier(.16,1,.3,1) both}'
      + '@keyframes tp-d{to{stroke-dashoffset:0}}@keyframes tp-r{from{transform:scaleY(.05)}to{transform:scaleY(1)}}}'
      + '[data-tp] button:focus-visible,[data-tp] summary:focus-visible,[data-tp] select:focus-visible{outline:2px solid var(--nc-teal);outline-offset:2px}';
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
    const state = { period: 30, metric: 'workouts', exerciseKey: null, animate: true };
    const draw = (focus) => {
      const model = compute(rows.sessions, rows.logs, { periodDays: state.period, exerciseKey: state.exerciseKey });
      host.innerHTML = _card(model, state);
      state.animate = false;
      host.querySelectorAll('[data-tp-period]').forEach((b) => b.addEventListener('click', () => { state.period = +b.dataset.tpPeriod; draw(`[data-tp-period="${state.period}"]`); }));
      host.querySelectorAll('[data-tp-metric]').forEach((b) => b.addEventListener('click', () => { state.metric = b.dataset.tpMetric; draw(`[data-tp-metric="${state.metric}"]`); }));
      host.querySelector('[data-tp-exercise]')?.addEventListener('change', (e) => { state.exerciseKey = e.target.value; draw('[data-tp-exercise]'); });
      if (focus) { const el = host.querySelector(focus); if (el) el.focus({ preventScroll: true }); }
    };
    draw();
  }

  function _card(model, state) {
    const head = `<div role="heading" aria-level="2" style="font-size:18px;font-weight:800;letter-spacing:-.01em;color:${T.primary}">Your training</div>`;
    if (model.empty) {
      return `<section data-tp aria-label="Your training" class="tp-anim" style="margin-top:14px;border:1px solid ${T.border};border-radius:var(--nc-r-lg,16px);background:var(--nc-fill-1);padding:18px">
        ${head}<div style="font-size:14px;line-height:1.5;color:${T.second};margin-top:6px">Finish your first workout and your sets, best lifts and weekly trend will build up here.</div></section>`;
    }
    const metrics = ['workouts', 'sets'].concat(model.hasWeight ? ['strength', 'volume'] : []);
    if (!metrics.includes(state.metric)) state.metric = 'workouts';
    const m = state.metric;
    const vals = model.series[m];
    const known = vals.filter((v) => v != null);
    const enough = m === 'strength' ? known.length >= 2 : known.some((v) => v > 0);
    const fmt = FORMAT[m];
    const inPeriod = model.periodDays ? `in the last ${model.periodDays} days` : 'so far';
    const stats = [`${model.totals.workouts} workout${model.totals.workouts === 1 ? '' : 's'}`, `${model.totals.sets} set${model.totals.sets === 1 ? '' : 's'}`]
      .concat(model.streakWeeks >= 2 ? [`${model.streakWeeks} weeks in a row`] : []).join(' · ');
    const exSelect = (m === 'strength' && model.exercises.length)
      ? `<select data-tp-exercise aria-label="Exercise" class="form-input" style="margin-top:12px;width:100%;min-height:44px;border-radius:10px;font-size:14px;padding:0 12px">${model.exercises.map((x) => `<option value="${_esc(x.key)}"${x.key === model.exerciseKey ? ' selected' : ''}>${_esc(x.name)}</option>`).join('')}</select>` : '';
    const body = enough
      ? `<div aria-live="polite" style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-top:14px">
           <div style="font-size:13px;color:${T.second}">${_esc(CAPTION[m])}</div>
           <div style="font-size:13px;font-weight:700;color:${T.teal};white-space:nowrap">${m === 'strength' ? (known[0] === known[known.length - 1] ? _esc(fmt(known[0])) : `${_esc(fmt(known[0]))} → ${_esc(fmt(known[known.length - 1]))}`) : `${_esc(fmt(vals.reduce((a, b) => a + (b || 0), 0)))} ${_esc(inPeriod)}`}</div></div>
         ${_chart(m, vals, model.buckets, fmt)}`
      : `<div style="margin-top:14px;font-size:13.5px;line-height:1.5;color:${T.second}">${m === 'strength' ? 'Log this exercise with a weight in two different weeks to see a trend.' : `Nothing logged ${_esc(inPeriod)} yet.`}</div>`;
    return `<section data-tp aria-label="Your training" class="${state.animate ? 'tp-anim' : ''}" style="margin-top:14px;border:1px solid ${T.border};border-radius:var(--nc-r-lg,16px);background:var(--nc-fill-1);padding:18px">
      ${head}
      <div style="font-size:14.5px;line-height:1.5;color:${T.primary};margin-top:6px">${_esc(model.headline)}</div>
      <div style="font-size:13px;color:${T.second};margin-top:4px">${_esc(stats)}</div>
      <div role="group" aria-label="What to chart" style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap">
        ${metrics.map((k) => `<button type="button" data-tp-metric="${k}" aria-pressed="${k === m}" style="${_seg(k === m)}">${METRIC_LABEL[k]}</button>`).join('')}</div>
      ${exSelect}${body}
      <div role="group" aria-label="Time period" style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
        ${PERIODS.map(([d, l]) => `<button type="button" data-tp-period="${d}" aria-pressed="${d === model.periodDays}" style="${_seg(d === model.periodDays)};min-height:44px;padding:0 12px">${l}</button>`).join('')}</div>
      ${model.buckets.length ? `<details style="margin-top:6px"><summary style="min-height:44px;display:flex;align-items:center;cursor:pointer;font-size:13px;font-weight:600;color:${T.second}">See the numbers</summary>${_table(model, metrics)}</details>` : ''}
      ${_bestsHTML(model.bests)}
    </section>`;
  }

  root.TrainingProgress = { compute, countedSets, exerciseKey, mount };
})(typeof window !== 'undefined' ? window : globalThis);
