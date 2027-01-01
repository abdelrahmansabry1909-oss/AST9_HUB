/* ═══════════════════════════════════════════════════════════════
   CLIENT PROGRAM — day-based workout experience (CX1)

   Replaces the old stacked "My Program" render with a calm, mobile-first
   master → detail → execution flow:

     Overview   — one card per scheduled day (workout title · exercise count
                  · estimated duration · word-status). Low density, scannable.
     Day detail — title, short description, estimated duration, Start Workout,
                  and compact exercise cards grouped Warm Up / Main / Cool Down
                  (name/sets/reps/rest visible; notes / cues / media /
                  alternatives behind "Show details"). Long sessions collapse
                  warm-up + cool-down by default.
     Execution  — one scrolling session: every exercise is a row with its
                  set count, the current one is open (set logging, media,
                  notes, form check). Ticking a set saves it and starts the
                  rest timer; the last set opens the next exercise.

   Reuse-first, presentation-layer only — no backend changes:
     • ProgramPublish.resolveClientProgram()  — program data + F5 libMap + F6 subs
     • WorkoutSession.{start,logExercise,finish,getActiveSession,detail,history}
       — the locked F2 data layer. F2 is NOT modified. mountWorkouts() is not
       used here; we drive the same data layer directly.
     • ExerciseLibrary / ExerciseInstructions / ExerciseUI — F5 media
     • AltExercise.openModal — F6 substitution request
     • ClientUtil + the --nc-* tokens — shared client styling / state helpers

   exercise_index uses the SAME warm-up→main→cool-down flatten order as
   WorkoutSession.mountWorkouts, so logs / resume / coach history stay
   consistent across the app.

   Client-only. Mounted from ClientTrain ("Your training plan").
   ═══════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const esc = (s) => ClientUtil.esc(s);
  const _toast = (m, t) => { if (typeof Dashboard !== 'undefined' && Dashboard.toast) Dashboard.toast(m, t); };
  const _canWrite = () => (typeof Auth !== 'undefined' && Auth.canWrite) ? Auth.canWrite() : true;

  // ── Status vocabulary (words, never percentages) ──
  const STATUS = {
    completed:   { label: 'Completed',       cls: 'nc-tone--teal',  dot: '✓' },
    in_progress: { label: 'In Progress',     cls: 'nc-tone--amber', dot: '●' },
    today:       { label: 'Today', fg: 'var(--nc-on-accent,#052e2b)', bg: 'var(--nc-today-fill,#14B8A6)', bd: 'var(--nc-today-fill,#14B8A6)', dot: '→' },
    upcoming:    { label: 'Upcoming',        cls: 'nc-tone--gray',  dot: '·' },
  };
  const GROUP = {
    warmup:   { label: 'Warm Up',      color: 'var(--nc-accent-fill,#14B8A6)' },
    main:     { label: 'Main Session', color: 'var(--nc-gold,#D4AF37)' },
    cooldown: { label: 'Cool Down',    color: 'var(--nc-band-blue,#5A9BD4)' },
  };

  let S = null;            // live mount state

  // 2-line/N-line clamp — keeps browse cards compact; full text is shown in
  // the single-exercise execution step (progressive disclosure).
  const _clampStyle = (lines) =>
    `display:-webkit-box;-webkit-line-clamp:${lines};-webkit-box-orient:vertical;overflow:hidden`;

  // Parse a rest string ("60s", "90", "2 min", "1:30") → seconds (0 = none).
  function _restSeconds(rest) {
    if (rest == null) return 0;
    const s = String(rest).trim().toLowerCase();
    if (!s) return 0;
    const clk = s.match(/^(\d+):(\d{1,2})$/);              // m:ss
    if (clk) return (+clk[1]) * 60 + (+clk[2]);
    const mm = s.match(/(\d+)\s*m/);                        // "2 min"
    const sm = s.match(/(\d+)\s*s/);                        // "30s"
    let sec = sm ? +sm[1] : 0;
    if (!mm && !sm) { const n = parseInt(s, 10); if (n > 0) sec = n; }  // bare number = seconds
    return (mm ? (+mm[1]) * 60 : 0) + sec;
  }
  const _fmtClock = (t) => `${Math.floor(t / 60)}:${String(Math.max(0, t) % 60).padStart(2, '0')}`;

  // Stop the session-elapsed ticker. Called at the top of each render so nothing
  // leaks. The rest itself lives in RestTimer and keeps running across screens.
  function _clearStepTimers() {
    if (S && S.exec && S.exec._elapsedInt) { clearInterval(S.exec._elapsedInt); S.exec._elapsedInt = null; }
  }

  // ── Small helpers ───────────────────────────────────────────────
  // Flatten a workout warm-up→main→cool-down (skips null slots). The array
  // position == exercise_index used by WorkoutSession logging.
  function _flatten(wk) {
    const out = [];
    ['warmup', 'main', 'cooldown'].forEach((g) => (wk[g] || []).forEach((ex) => { if (ex) out.push({ ex, group: g }); }));
    return out;
  }
  const _workoutById = (id) => S.workouts.find((w) => w.id === id) || S.workouts[0];
  // Library row by exercise_id, else a minimal meta from the row's own
  // snapshot video_url (Phase 13) so generated / snapshotted plans still
  // surface ▶ Watch. Null when there's neither.
  const _meta = (ex) => {
    if (!ex) return null;
    const lib = (ex.exercise_id && S.libMap) ? S.libMap.get(ex.exercise_id) : null;
    if (lib) return lib;
    const url = (typeof ExerciseLibrary !== 'undefined' && ExerciseLibrary.sanitizeUrl)
      ? ExerciseLibrary.sanitizeUrl(ex.video_url) : (ex.video_url || null);
    return url ? { id: ex.exercise_id || null, name: ex.name, video_url: url } : null;
  };
  const _scrollTop = () => { try { S.host.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (_) {} };

  // Estimated duration — historical → program-defined → computed → fallback.
  // Never returns 0 / Unknown / N/A.
  function _estDuration(workoutId, wk) {
    const durs = S.durByKey[workoutId] || [];
    if (durs.length) {
      const m = Math.round((durs.reduce((a, b) => a + b, 0) / durs.length) / 60);
      if (m > 0) return `~${m} min`;
    }
    const pd = parseInt(wk.duration_minutes || wk.est_minutes, 10);
    if (pd > 0) return `~${pd} min`;
    let mins = 0;
    _flatten(wk).forEach(({ ex }) => { mins += (parseInt(ex.sets, 10) || 3) * 1.5; });
    mins = Math.round(mins);
    if (mins > 0) { const low = Math.max(5, Math.floor(mins / 5) * 5); return `${low}–${low + 10} min`; }
    return '20–30 min';
  }

  function _synthDesc(wk) {
    const n = _flatten(wk).length;
    return n ? `A guided ${n}-exercise session. Move through it at your own pace.` : 'Your coach will add exercises here soon.';
  }

  // Client's own pulse status (RLS → self only). Calm null on any miss.
  async function _loadPulse(clientId) {
    if (!clientId || typeof sb === 'undefined') return null;
    try {
      const { data } = await sb.from('v_client_pulse')
        .select('pulse_status').eq('client_id', clientId).maybeSingle();
      return data?.pulse_status || null;
    } catch (_) { return null; }
  }

  // A small recovery-pulse chip for the mission header (reuses the shared
  // client pulse vocabulary; renders nothing when there is no row yet).
  function _pulseChip() {
    if (!S.pulseStatus) return '';
    const p = ClientUtil.pulseLabel(S.pulseStatus);
    return `<span style="display:inline-flex;align-items:center;gap:6px;padding:4px 11px;border-radius:999px;
            font-size:11px;font-weight:700;background:var(--nc-fill-1);border:1px solid var(--nc-border,rgba(255,255,255,.10));color:${p.color}">
            <span style="width:7px;height:7px;border-radius:50%;background:${p.color}"></span>${esc(p.word)}</span>`;
  }

  function _dayStatusKey(i) {
    const raw = S.statusByDay[i];
    if (raw === 'completed') return 'completed';
    if (raw === 'in_progress') return 'in_progress';
    if (i === S.todayDay) return 'today';
    return 'upcoming';
  }
  function _statusBadge(key) {
    const s = STATUS[key];
    const tone = s.cls ? `nc-tone ${s.cls}` : '';
    const solid = s.cls ? '' : `background:${s.bg};color:${s.fg};border:1px solid ${s.bd}`;   // "today" stays the solid brand chip
    return `<span class="${tone}" style="display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:999px;
            font-size:11px;font-weight:700;letter-spacing:.03em;${solid}">
            <span aria-hidden="true">${s.dot}</span>${s.label}</span>`;
  }

  // ── Entry point ─────────────────────────────────────────────────
  async function render(container, opts = {}) {
    const host = typeof container === 'string' ? document.querySelector(container) : container;
    if (!host) return;
    host.innerHTML = `<div class="nc-client-container">${ClientUtil.skeleton(120)}<div style="height:10px"></div>${ClientUtil.skeleton(74)}<div style="height:10px"></div>${ClientUtil.skeleton(74)}</div>`;

    if (typeof ProgramPublish === 'undefined' || !ProgramPublish.resolveClientProgram) {
      ClientUtil.errorState(host, 'Program module not available', () => render(host, opts));
      return;
    }

    let clientId = null;
    try { clientId = Auth.getUser()?.id; } catch (_) {}

    const res = await ProgramPublish.resolveClientProgram(clientId);
    if (!res.ok) { _renderNonOk(host, res, () => render(host, opts)); return; }

    // Session signals — one round-trip each (active + recent history + pulse).
    let active = null, hist = [], pulseStatus = null;
    try {
      [active, hist, pulseStatus] = await Promise.all([
        WorkoutSession.getActiveSession(clientId),
        WorkoutSession.history(clientId, { limit: 60 }),
        _loadPulse(clientId),
      ]);
    } catch (_) { /* calm — statuses just fall back to upcoming/today */ }

    // CX4 — live completion of the in-progress day (mission header + card).
    // One extra read only when a session is actually open.
    let activeCompleted = 0;
    if (active && active.id) {
      try {
        const d = await WorkoutSession.detail(active.id);
        activeCompleted = (d.logs || []).filter((l) => l.completed).length;
      } catch (_) { /* header just omits the ratio */ }
    }

    // Completed-this-week set + per-workout duration history.
    const weekAgo = Date.now() - 7 * 86400000;
    const completedThisWeek = new Set();
    const durByKey = {};
    (hist || []).forEach((s) => {
      if (s.status !== 'completed') return;
      if (Date.parse(s.started_at) >= weekAgo) completedThisWeek.add(s.workout_key);
      if (s.duration_seconds) (durByKey[s.workout_key] = durByKey[s.workout_key] || []).push(s.duration_seconds);
    });

    const statusByDay = res.schedule.map((id) => {
      if (active && active.workout_key === id) return 'in_progress';
      if (completedThisWeek.has(id)) return 'completed';
      return 'pending';
    });
    // "Today" = the in-progress day, else the first not-done day.
    let todayDay = statusByDay.findIndex((s) => s === 'in_progress');
    if (todayDay < 0) todayDay = statusByDay.findIndex((s) => s === 'pending');
    if (todayDay < 0) todayDay = 0;

    S = {
      host, clientId, programId: res.row.id || null,
      p: res.p, workouts: res.workouts, schedule: res.schedule, libMap: res.libMap,
      active, durByKey, statusByDay, todayDay, pulseStatus, activeCompleted,
      view: 'overview', dayIndex: todayDay, exec: null,
    };

    if (opts.openToday) _openDay(todayDay);
    else _renderOverview();
  }

  function _renderNonOk(host, res, retry) {
    if (res.reason === 'load-error') { ClientUtil.errorState(host, 'Could not load your program', retry); return; }
    if (res.reason === 'no-auth') { host.innerHTML = _calm('Sign in to view your program.'); return; }
    if (res.reason === 'no-db')   { host.innerHTML = _calm('Not connected. Check your connection and try again.'); return; }
    // empty
    host.innerHTML = `<div class="nc-client-container"><div style="border:1px solid var(--nc-border,rgba(255,255,255,.08));
      border-radius:var(--nc-r-lg,16px);background:var(--nc-fill-1);padding:26px 18px;text-align:center">
      <div style="font-size:26px;line-height:1" aria-hidden="true">◈</div>
      <div style="font-size:15px;font-weight:700;color:var(--nc-text-primary,#F8FAFC);margin-top:10px">No plan yet</div>
      <p style="font-size:13px;color:var(--nc-text-secondary,#94A3B8);margin-top:6px;line-height:1.5">Your coach hasn't published your training plan yet. It will show up here as soon as it's ready.</p>
    </div></div>`;
  }
  const _calm = (msg) => `<div class="nc-client-container"><div style="border:1px solid var(--nc-border,rgba(255,255,255,.08));
    border-radius:var(--nc-r-lg,16px);background:var(--nc-fill-1);padding:22px 18px;text-align:center;
    font-size:13px;color:var(--nc-text-secondary,#94A3B8)">${esc(msg)}</div></div>`;

  // ── Overview — day cards ────────────────────────────────────────
  function _renderOverview() {
    _clearStepTimers();
    S.view = 'overview';
    const cards = S.schedule.map((id, i) => _dayCard(id, i)).join('');
    S.host.innerHTML = `
      <div class="nc-client-container">
        <div style="margin:2px 2px 14px">
          <div style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--nc-text-muted,#64748B)">Your plan</div>
          <div style="font-size:19px;font-weight:800;letter-spacing:-.01em;color:var(--nc-text-primary,#F8FAFC);margin-top:2px">${esc(S.p.phase || 'Training Program')}</div>
          <div style="font-size:12.5px;color:var(--nc-text-secondary,#94A3B8);margin-top:2px">${S.schedule.length} day${S.schedule.length === 1 ? '' : 's'} this week${S.p.split_label ? ' · ' + esc(S.p.split_label) : ''}</div>
        </div>
        <div class="cp-day-grid" style="display:flex;flex-direction:column;gap:10px">${cards}</div>
        ${(S.p.exclusions && S.p.exclusions.length) ? `
          <div style="margin-top:14px;padding:11px 14px;border-radius:var(--nc-r-lg,16px);background:color-mix(in srgb,var(--rose) 8%,transparent);
                      border:1px solid color-mix(in srgb,var(--rose) 22%,transparent);font-size:12px;color:var(--rose)">
            <b>Avoid for now:</b> ${esc(S.p.exclusions.join(' · '))}
          </div>` : ''}
      </div>`;
    S.host.querySelectorAll('[data-cp2-day]').forEach((b) =>
      b.addEventListener('click', () => _openDay(parseInt(b.dataset.cp2Day, 10))));
  }

  function _dayCard(id, i) {
    const wk = _workoutById(id);
    const n = _flatten(wk).length;
    const key = _dayStatusKey(i);
    const isToday = key === 'today' || key === 'in_progress';
    // CX4 — an in-progress day shows live progress instead of a flat count.
    const progress = (key === 'in_progress' && n)
      ? `<div style="margin-top:9px;display:flex;align-items:center;gap:9px">
           <span style="flex:1;height:5px;border-radius:99px;background:var(--nc-track);overflow:hidden">
             <span style="display:block;height:100%;width:${Math.round((S.activeCompleted / n) * 100)}%;background:var(--nc-accent-fill,#14B8A6);border-radius:99px;transition:width .35s"></span></span>
           <span style="font-size:11.5px;font-weight:700;color:var(--nc-teal,#14B8A6);white-space:nowrap">${S.activeCompleted}/${n} done</span>
         </div>`
      : '';
    return `
      <button type="button" data-cp2-day="${i}"
        style="width:100%;text-align:left;border:1px solid ${isToday ? 'rgba(20,184,166,.4)' : 'var(--nc-border,rgba(255,255,255,.08))'};
               border-radius:var(--nc-r-lg,16px);background:${isToday ? 'rgba(20,184,166,.06)' : 'var(--nc-fill-1)'};
               padding:14px 16px;cursor:pointer;-webkit-tap-highlight-color:transparent;min-height:64px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <span style="font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--nc-text-muted,#64748B)">Day ${i + 1}</span>
          ${_statusBadge(key)}
        </div>
        <div style="font-size:16px;font-weight:700;color:var(--nc-text-primary,#F8FAFC);margin-top:7px">${esc(wk.label || ('Workout ' + id))}</div>
        <div style="font-size:12.5px;color:var(--nc-text-secondary,#94A3B8);margin-top:3px">${n} exercise${n === 1 ? '' : 's'} <span style="opacity:.5">·</span> ${_estDuration(id, wk)}</div>
        ${progress}
      </button>`;
  }

  // ── Day detail ──────────────────────────────────────────────────
  function _openDay(i) {
    _clearStepTimers();
    S.view = 'day';
    S.dayIndex = i;
    const id = S.schedule[i];
    const wk = _workoutById(id);
    const flat = _flatten(wk);
    const total = flat.length;
    const collapseLong = total > 6;          // long sessions: collapse warm-up + cool-down
    const canWrite = _canWrite();

    // Group the flat items (keeping the global exercise_index).
    const byGroup = { warmup: [], main: [], cooldown: [] };
    flat.forEach((item, idx) => byGroup[item.group].push({ ex: item.ex, idx }));

    const groupsHTML = ['warmup', 'main', 'cooldown']
      .filter((g) => byGroup[g].length)
      .map((g) => {
        const open = !collapseLong || g === 'main';
        const rows = byGroup[g].map(({ ex, idx }) => _exCard(ex, idx)).join('');
        return _groupSection(g, byGroup[g].length, rows, open);
      }).join('');

    S.host.innerHTML = `
      <div class="nc-client-container">
        <button type="button" data-cp2-back
          style="display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;cursor:pointer;
                 color:var(--nc-text-secondary,#94A3B8);font-size:13px;font-weight:600;padding:6px 2px;min-height:44px"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:2px"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>Back to plan</button>

        <div style="margin-top:4px">
          <div style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--nc-text-muted,#64748B)">Day ${i + 1}</div>
          <div style="font-size:23px;font-weight:800;letter-spacing:-.01em;line-height:1.15;color:var(--nc-text-primary,#F8FAFC);margin-top:3px">${esc(wk.label || ('Workout ' + id))}</div>
          <div style="font-size:13.5px;line-height:1.5;color:var(--nc-text-secondary,#94A3B8);margin-top:7px;${_clampStyle(3)}">${esc(wk.description || _synthDesc(wk))}</div>
          ${_missionHeader(i, id, wk, total)}
          <button type="button" data-cp2-start ${total ? '' : 'disabled'}
            style="margin-top:16px;width:100%;min-height:60px;border:0;border-radius:var(--nc-r-lg,16px);
                   background:var(--nc-accent-fill,#14B8A6);color:var(--nc-on-accent,#052e2b);display:flex;align-items:center;justify-content:center;gap:10px;
                   padding:14px 20px;cursor:pointer;font-size:16px;font-weight:700;
                   box-shadow:var(--nc-shadow-teal,0 0 40px rgba(20,184,166,.18));-webkit-tap-highlight-color:transparent;
                   ${total ? '' : 'opacity:.5;cursor:not-allowed'}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg> ${canWrite ? 'Start Workout' : 'Preview Workout'}
          </button>
        </div>

        <div style="margin-top:18px;display:flex;flex-direction:column;gap:14px">${groupsHTML}</div>
      </div>`;

    // Wire: back + start.
    S.host.querySelector('[data-cp2-back]')?.addEventListener('click', () => { _renderOverview(); _scrollTop(); });
    S.host.querySelector('[data-cp2-start]')?.addEventListener('click', () => { if (total) _startExecution(i); });

    // Wire: group collapse toggles.
    S.host.querySelectorAll('[data-cp2-group-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const wrap = btn.closest('[data-cp2-group]');
        const body = wrap?.querySelector('[data-cp2-group-body]');
        const chev = btn.querySelector('[data-cp2-group-chev]');
        if (!body) return;
        const hidden = body.classList.toggle('hidden');
        if (chev) chev.style.transform = hidden ? '' : 'rotate(180deg)';
      });
    });

    // Wire: per-card show-details + media + alt.
    S.host.querySelectorAll('.cp2-card').forEach((card) => {
      const idx = parseInt(card.dataset.cp2Idx, 10);
      const ex = flat[idx]?.ex;
      const m = _meta(ex);
      const toggle = card.querySelector('[data-cp2-toggle]');
      toggle?.addEventListener('click', () => {
        const det = card.querySelector('[data-cp2-details]');
        const chev = card.querySelector('[data-cp2-chev]');
        const lbl = card.querySelector('[data-cp2-toggle-label]');
        if (!det) return;
        const hidden = det.classList.toggle('hidden');
        if (chev) chev.style.transform = hidden ? '' : 'rotate(180deg)';
        if (lbl) lbl.textContent = hidden ? 'Show details' : 'Hide details';
      });
      _wireMedia(card, m);
      _wireAlt(card, ex, idx, id);
    });

    _scrollTop();
  }

  // CX4 — the mission header: a premium stat strip beneath the day title.
  // Completion ring (live for the in-progress day, 100% when done, "ready"
  // otherwise) + exercise count + duration + status + recovery-pulse chip.
  // Answers, at a glance: what today's goal is, where I am, what remains.
  function _missionHeader(i, id, wk, total) {
    const key = _dayStatusKey(i);
    const done = key === 'in_progress' ? S.activeCompleted : key === 'completed' ? total : 0;
    const pct  = total ? (done / total) * 100 : 0;
    const caption = key === 'in_progress' ? `${done} of ${total} done`
      : key === 'completed' ? 'Completed' : 'Ready to start';
    const ring = (key === 'in_progress' || key === 'completed')
      ? ClientUtil.progressRing(pct, 56)
      : `<div style="width:56px;height:56px;border-radius:50%;border:2px dashed var(--nc-border,rgba(255,255,255,.16));
           display:flex;align-items:center;justify-content:center;flex:none;font-size:18px;color:var(--nc-teal,#14B8A6)">▶</div>`;
    return `
      <div style="margin-top:14px;display:flex;align-items:center;gap:16px;border:1px solid var(--nc-border,rgba(255,255,255,.08));
           border-radius:var(--nc-r-lg,16px);background:var(--nc-fill-1);padding:14px 16px">
        ${ring}
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            ${_statusBadge(key)}${_pulseChip()}
          </div>
          <div style="font-size:12.5px;color:var(--nc-text-secondary,#94A3B8);margin-top:7px">
            <b style="color:var(--nc-text-primary,#F8FAFC)">${total}</b> exercise${total === 1 ? '' : 's'}
            <span style="opacity:.4">·</span> ${_estDuration(id, wk)}
            <span style="opacity:.4">·</span> ${esc(caption)}
          </div>
        </div>
      </div>`;
  }

  function _groupSection(g, count, rowsHTML, open) {
    const gm = GROUP[g];
    return `
      <div data-cp2-group="${g}" style="margin-bottom:12px">
        <button type="button" data-cp2-group-toggle
          style="width:100%;display:flex;align-items:center;justify-content:space-between;background:transparent;border:0;
                 cursor:pointer;padding:8px 2px;margin-bottom:8px;-webkit-tap-highlight-color:transparent;min-height:44px">
          <span style="font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${gm.color}">
            ${gm.label} <span style="color:var(--nc-text-muted,#64748B);font-weight:600">· ${count}</span></span>
          <span data-cp2-group-chev style="font-size:14px;color:var(--nc-text-muted,#64748B);transition:transform .18s;display:flex;align-items:center;${open ? 'transform:rotate(180deg)' : ''}"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></span>
        </button>
        <div data-cp2-group-body class="${open ? '' : 'hidden'}" class="cp-ex-grid" style="display:flex;flex-direction:column;gap:12px">${rowsHTML}</div>
      </div>`;
  }

  // Compact exercise card (browse). Visible: name / sets×reps / rest.
  // Hidden behind "Show details": notes, tempo cue, coach response, media, alt.
  function _exCard(ex, idx) {
    const m = _meta(ex);
    const setsReps = (ex.sets || ex.reps)
      ? `${esc(ex.sets || '')}${ex.sets && ex.reps ? ' × ' : ''}${esc(ex.reps || '')}` : '';
    const sub = ex._substitutedFrom ? _subBadge(ex) : '';
    const hasMedia = !!(m && (m.video_url || (typeof ExerciseInstructions !== 'undefined' && ExerciseInstructions.build(m).hasContent)));
    const hasDetails = !!(ex.notes || ex.tempo || ex._substituteResponse || hasMedia || typeof AltExercise !== 'undefined');
    return `
      <div class="cp2-card" data-cp2-idx="${idx}"
           style="border:1px solid var(--nc-border,rgba(255,255,255,.08));border-radius:16px;background:var(--nc-fill-1);padding:16px 18px;margin-bottom:12px">
        <div style="display:flex;gap:14px;align-items:flex-start">
          <span style="width:28px;height:28px;border-radius:50%;background:rgba(20,184,166,.12);border:1px solid rgba(20,184,166,.3);
                       color:var(--nc-teal,#14B8A6);font-size:12.5px;font-weight:700;display:flex;align-items:center;justify-content:center;
                       flex-shrink:0;margin-top:1px">${idx + 1}</span>
          <div style="flex:1;min-width:0">
            <div style="font-size:15px;font-weight:700;color:var(--nc-text-primary,#F8FAFC);line-height:1.35">${esc(ex.name || 'Exercise')}${sub}</div>
            ${ex.rest ? `<div style="font-size:12px;color:var(--nc-text-muted,#64748B);margin-top:4px">rest ${esc(ex.rest)}</div>` : ''}
          </div>
          ${setsReps ? `<div style="font-size:14px;font-weight:700;color:var(--nc-teal,#14B8A6);white-space:nowrap;margin-top:1px">${setsReps}</div>` : ''}
        </div>
        ${hasDetails ? `
          <button type="button" data-cp2-toggle
            style="margin-top:12px;background:transparent;border:0;color:var(--nc-text-secondary,#94A3B8);font-size:13px;font-weight:600;
                   cursor:pointer;padding:6px 0;display:inline-flex;align-items:center;gap:8px;min-height:44px">
            <span data-cp2-toggle-label>Show details</span>
            <span data-cp2-chev style="font-size:12px;transition:transform .18s;display:flex;align-items:center"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg></span>
          </button>
          <div data-cp2-details class="hidden" style="margin-top:8px;border-top:1px solid var(--nc-border,rgba(255,255,255,.08));padding-top:12px">
            ${_detailsInner(ex, m)}
          </div>` : ''}
      </div>`;
  }

  function _detailsInner(ex, m) {
    return `
      ${ex.notes ? `<div style="font-size:13px;line-height:1.55;color:var(--nc-text-secondary,#94A3B8);margin-bottom:8px;${_clampStyle(5)}">${esc(ex.notes)}</div>` : ''}
      ${ex.tempo ? `<div style="font-size:12px;color:var(--nc-text-muted,#64748B);margin-bottom:8px">Tempo ${esc(ex.tempo)}</div>` : ''}
      ${ex._substituteResponse ? `<div style="font-size:12px;color:var(--nc-teal,#14B8A6);margin-bottom:8px">Coach: ${esc(ex._substituteResponse)}</div>` : ''}
      ${_mediaBlock(m)}
      ${_altButton()}`;
  }

  function _subBadge(ex) {
    return `<span title="Originally: ${esc(ex._substitutedFrom)}${ex._substituteResponse ? ' — ' + esc(ex._substituteResponse) : ''}"
      style="display:inline-flex;align-items:center;gap:4px;margin-left:6px;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:600;
             background:rgba(20,184,166,.14);color:var(--nc-teal,#14B8A6);border:1px solid rgba(20,184,166,.35);cursor:help;vertical-align:1px">
             <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="margin-right:3px;vertical-align:-1px"><polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path></svg>Substituted</span>`;
  }

  // ── Shared media + alt (browse cards AND execution steps) ────────
  // CX4 — media block buttons refined to meet modern accessibility criteria.
  function _mediaBlock(m) {
    if (!m) return '';
    const hasVideo = !!m.video_url;
    const hasInstr = !!(typeof ExerciseInstructions !== 'undefined' && ExerciseInstructions.build(m).hasContent);
    if (!hasVideo && !hasInstr) return '';
    return `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
        ${hasVideo ? `<button type="button" data-cp2-preview class="btn btn-ghost" style="padding:10px 16px;font-size:13px;min-height:44px;border-radius:10px;display:inline-flex;align-items:center"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>Watch Video</button>` : ''}
        ${hasInstr ? `<button type="button" data-cp2-info class="btn btn-ghost" style="padding:10px 16px;font-size:13px;min-height:44px;border-radius:10px;display:inline-flex;align-items:center"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>Instructions</button>` : ''}
      </div>
      <div data-cp2-video class="hidden" style="margin-bottom:12px;border:1px solid var(--nc-border,rgba(255,255,255,.08));border-radius:12px;overflow:hidden"></div>
      <div data-cp2-instr class="hidden" style="margin-bottom:12px"></div>`;
  }
  function _altButton() {
    if (typeof AltExercise === 'undefined') return '';
    return `<button type="button" data-cp2-alt class="btn btn-ghost btn-xs" style="padding:5px 11px;font-size:11px;min-height:44px;display:inline-flex;align-items:center"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:4px"><polyline points="16 3 21 8 16 13"></polyline><line x1="21" y1="8" x2="9" y2="8"></line><polyline points="8 21 3 16 8 11"></polyline><line x1="3" y1="16" x2="15" y2="16"></line></svg>Request alternative</button>`;
  }
  function _wireMedia(scope, m) {
    if (!m) return;
    scope.querySelector('[data-cp2-preview]')?.addEventListener('click', () => {
      const slot = scope.querySelector('[data-cp2-video]');
      if (!slot || !m.video_url) return;
      if (!slot.classList.contains('hidden')) { slot.classList.add('hidden'); slot.innerHTML = ''; return; }
      if (window.innerWidth < 640 && typeof ExerciseUI !== 'undefined') { ExerciseUI.openVideoModal(m.id, m.name, m.video_url); return; }
      const embed = (typeof ExerciseLibrary?.getEmbedUrl === 'function') ? ExerciseLibrary.getEmbedUrl(m.video_url) : m.video_url;
      slot.innerHTML = `<div style="position:relative;width:100%;padding-top:56.25%;background:#000">
        <iframe src="${esc(embed || '')}" allowfullscreen style="position:absolute;inset:0;width:100%;height:100%;border:0"></iframe></div>`;
      slot.classList.remove('hidden');
    });
    scope.querySelector('[data-cp2-info]')?.addEventListener('click', () => {
      const slot = scope.querySelector('[data-cp2-instr]');
      if (!slot || typeof ExerciseInstructions === 'undefined') return;
      if (!slot.classList.contains('hidden')) { slot.classList.add('hidden'); slot.innerHTML = ''; return; }
      slot.innerHTML = ExerciseInstructions.renderFull(m);
      slot.classList.remove('hidden');
    });
  }
  function _wireAlt(scope, ex, idx, workoutKey) {
    scope.querySelector('[data-cp2-alt]')?.addEventListener('click', () => {
      if (typeof AltExercise === 'undefined') { _toast('Alt-exercise module not loaded', 'error'); return; }
      AltExercise.openModal({
        programId: S.programId, workoutKey, exerciseIndex: idx,
        exerciseName: ex.name || `Exercise ${idx + 1}`, exerciseId: ex.exercise_id || null,
      });
    });
  }

  // ── Execution — one scrolling session, every exercise visible ───
  // The client sees the whole workout as a list. One exercise is open at a time
  // (its set logger, media, notes); ticking a set saves it and starts the rest
  // timer; finishing the last set opens the next exercise.
  const _CHEV = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';
  const _CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';
  const _plannedSets = (ex) => { const n = parseInt(ex.sets, 10); return n > 0 ? Math.min(n, 10) : 1; };
  const _repsHint = (ex) => { const r = String(ex.reps || '').trim(); return r && r.length <= 6 ? r : 'reps'; };
  const _cardOf = (idx) => S.host.querySelector(`[data-cp2-ex="${idx}"]`);
  const _isDone = (e, idx) => !!(e.logsByIdx.get(idx) || {}).completed;
  const _prefersReducedMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  async function _startExecution(i) {
    const id = S.schedule[i];
    const wk = _workoutById(id);
    const flat = _flatten(wk);
    if (!flat.length) { _toast('No exercises in this workout yet.', 'info'); return; }

    let sessionId = null;
    const logsByIdx = new Map();
    if (_canWrite()) {
      try {
        const sess = await WorkoutSession.start({
          clientId: S.clientId, programId: S.programId,
          workoutKey: id, workoutLabel: wk.label || ('Workout ' + id),
        });
        sessionId = sess?.id || null;
        if (sessionId) {
          const d = await WorkoutSession.detail(sessionId);
          (d.logs || []).forEach((l) => logsByIdx.set(l.exercise_index, l));
        }
      } catch (e) {
        if (e.message !== 'subscription_inactive') {
          _toast('Could not start the workout. Check your connection and try again.', 'error');
          return;   // stay on the day so the client can retry; read-only is only for a lapsed plan
        }
        // lapsed plan → read-only preview
      }
    }

    // Session start anchor for the elapsed timer. Resuming an existing session
    // keeps its original start; a fresh start uses now.
    const startedAt = (S.active && S.active.id === sessionId && S.active.started_at)
      ? Date.parse(S.active.started_at) : Date.now();
    const firstUnfinished = flat.findIndex((_, idx) => !(logsByIdx.get(idx) || {}).completed);
    S.exec = { dayIndex: i, workoutId: id, workout: wk, flat, open: firstUnfinished < 0 ? 0 : firstUnfinished,
               sessionId, readOnly: !sessionId, logsByIdx, startedAt, dirty: new Set() };
    S.view = 'exec';
    _renderStep();
  }

  function _exRow(e, idx) {
    const { ex } = e.flat[idx];
    const m = _meta(ex);
    const log = e.logsByIdx.get(idx) || {};
    const done = !!log.completed;
    const dose = [
      (ex.sets || ex.reps) ? `${esc(ex.sets || '')}${ex.sets && ex.reps ? ' × ' : ''}${esc(ex.reps || '')}` : '',
      ex.rest ? `rest ${esc(ex.rest)}` : '',
    ].filter(Boolean).join(' · ');
    const planned = _plannedSets(ex);
    const ticked = (log.sets || []).filter((s) => s.done).length;
    const isOpen = idx === e.open;
    const restSecs = _restSeconds(ex.rest);
    return `
      <div class="cp2-card" data-cp2-ex="${idx}" data-cp2-idx="${idx}"
           style="border:1px solid ${isOpen ? 'rgba(20,184,166,.4)' : 'var(--nc-border,rgba(255,255,255,.08))'};border-radius:16px;
                  background:${isOpen ? 'rgba(20,184,166,.05)' : 'var(--nc-fill-1)'};transition:border-color .18s, background .18s">
        <button type="button" data-cp2-head aria-expanded="${isOpen}" aria-controls="cp2-body-${idx}"
          style="width:100%;display:flex;align-items:center;gap:12px;text-align:left;background:transparent;border:0;cursor:pointer;
                 padding:12px 14px;min-height:64px;color:inherit;-webkit-tap-highlight-color:transparent">
          <span data-cp2-mark aria-hidden="true"
            style="width:30px;height:30px;border-radius:50%;flex:none;display:flex;align-items:center;justify-content:center;font-size:12.5px;font-weight:700;
                   ${done ? 'background:var(--nc-accent-fill,#14B8A6);color:var(--nc-on-accent,#052e2b);border:1px solid var(--nc-accent-fill,#14B8A6)'
                          : 'background:rgba(20,184,166,.12);color:var(--nc-teal,#14B8A6);border:1px solid rgba(20,184,166,.3)'}">${done ? _CHECK : idx + 1}</span>
          <span style="flex:1;min-width:0">
            <span style="display:block;font-size:15px;font-weight:700;line-height:1.3;color:var(--nc-text-primary,#F8FAFC)">${esc(ex.name || 'Exercise')}${ex._substitutedFrom ? _subBadge(ex) : ''}<span data-cp2-donetext class="sr-only">${done ? ', done' : ''}</span></span>
            ${dose ? `<span style="display:block;font-size:12.5px;color:var(--nc-text-secondary,#94A3B8);margin-top:2px">${dose}</span>` : ''}
          </span>
          ${e.readOnly ? '' : `<span data-cp2-count style="font-size:12.5px;font-weight:700;color:${ticked ? 'var(--nc-teal,#14B8A6)' : 'var(--nc-text-muted,#64748B)'};white-space:nowrap">${ticked}/${planned}</span>`}
          <span data-cp2-chev aria-hidden="true" style="flex:none;color:var(--nc-text-muted,#64748B);display:flex;transition:transform .18s;${isOpen ? 'transform:rotate(180deg)' : ''}">${_CHEV}</span>
        </button>
        <div id="cp2-body-${idx}" data-cp2-body class="${isOpen ? '' : 'hidden'}" style="padding:0 14px 14px">
          ${ex.tempo ? `<div style="font-size:12px;color:var(--nc-text-muted,#64748B);margin-bottom:8px">Tempo ${esc(ex.tempo)}</div>` : ''}
          ${ex.notes ? `<div style="margin-bottom:10px;font-size:13px;line-height:1.55;color:var(--nc-text-secondary,#94A3B8);
              background:var(--nc-fill-1);border:1px solid var(--nc-border,rgba(255,255,255,.08));border-radius:12px;padding:12px 14px">${esc(ex.notes)}</div>` : ''}
          ${_mediaBlock(m)}
          ${e.readOnly ? _readOnlyNote() : _setLogger(ex, log)}
          ${e.readOnly ? '' : `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
            ${_formCheckControl()}
            ${restSecs ? `<button type="button" data-cp2-rest-btn data-secs="${restSecs}" class="btn btn-ghost" style="min-height:44px;padding:0 16px;border-radius:12px;font-size:13px;font-weight:600">Start rest · ${_fmtClock(restSecs)}</button>` : ''}
          </div>`}
          <div style="margin-top:10px">${_altButton()}</div>
        </div>
      </div>`;
  }

  function _renderStep() {
    _clearStepTimers();
    const e = S.exec;
    const total = e.flat.length;
    let lastGroup = null;
    const rows = e.flat.map(({ group }, idx) => {
      const head = group !== lastGroup
        ? `<div style="font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:${GROUP[group].color};margin:${lastGroup ? '10px' : '0'} 2px 0">${GROUP[group].label}</div>` : '';
      lastGroup = group;
      return head + _exRow(e, idx);
    }).join('');

    S.host.innerHTML = `
      <div class="nc-client-container">
        <button type="button" data-cp2-exit
          style="display:inline-flex;align-items:center;gap:6px;background:transparent;border:0;cursor:pointer;
                 color:var(--nc-text-secondary,#94A3B8);font-size:13px;font-weight:600;padding:6px 2px;min-height:44px"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:2px"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>Back to day</button>
        <div style="margin-top:2px">
          <div style="font-size:21px;font-weight:800;letter-spacing:-.01em;color:var(--nc-text-primary,#F8FAFC)">${esc(e.workout.label || 'Workout')}</div>
          <div style="font-size:12.5px;color:var(--nc-text-secondary,#94A3B8);margin-top:3px">
            <span data-cp2-donecount>0</span>/${total} done${(!e.readOnly && e.startedAt) ? ` <span style="opacity:.4">·</span> <span data-cp2-elapsed>0:00</span>` : ''}
          </div>
          <div style="height:6px;border-radius:99px;background:var(--nc-track);margin-top:10px;overflow:hidden">
            <div data-cp2-bar style="height:100%;width:0;background:var(--nc-accent-fill,#14B8A6);border-radius:99px;transition:width .25s"></div>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:16px">${rows}</div>
        <button type="button" data-cp2-finish-all
          style="margin-top:20px;width:100%;min-height:56px;border-radius:var(--nc-r-lg,16px);border:0;background:var(--nc-accent-fill,#14B8A6);color:var(--nc-on-accent,#052e2b);
                 font-size:15px;font-weight:700;cursor:pointer;box-shadow:var(--nc-shadow-teal,0 0 30px rgba(20,184,166,.16))">${e.readOnly ? 'Done browsing' : 'Finish workout'}</button>
        <div data-cp2-remaining aria-live="polite" style="text-align:center;font-size:12.5px;color:var(--nc-text-muted,#64748B);margin-top:8px"></div>
        ${(!e.readOnly && e.sessionId) ? `
        <div style="text-align:center;margin-top:6px">
          <button type="button" data-cp2-cancel
            style="background:transparent;border:0;cursor:pointer;min-height:44px;padding:8px 14px;
                   color:var(--nc-rose,#F5426C);font-size:12.5px;font-weight:600;opacity:.85;-webkit-tap-highlight-color:transparent">Cancel workout</button>
        </div>` : ''}
      </div>`;

    e.flat.forEach(({ ex }, idx) => _wireCard(_cardOf(idx), ex, idx));
    _syncHeader();
    _wireElapsed();

    S.host.querySelector('[data-cp2-exit]')?.addEventListener('click', () => { _persistAll(); _openDay(e.dayIndex); });
    S.host.querySelector('[data-cp2-finish-all]')?.addEventListener('click', () => {
      _persistAll();
      if (!e.readOnly && typeof RestTimer !== 'undefined') RestTimer.skip();
      _renderFinish();
    });
    // Cancel = explicit abandon (F2 status transition; logged sets stay in
    // history). Back to day is the pause path — the session stays active.
    S.host.querySelector('[data-cp2-cancel]')?.addEventListener('click', async () => {
      if (!confirm('Cancel this workout? Anything you logged is kept — the session is just marked as not finished.')) return;
      _persistAll();
      try {
        await WorkoutSession.abandon(e.sessionId);
        if (typeof RestTimer !== 'undefined') RestTimer.skip();
        _toast('Workout cancelled — see you next session.', 'info');
      } catch (err) {
        if (err?.message !== 'subscription_inactive') _toast(err?.message || 'Could not cancel the workout', 'error');
        return;   // honest failure: stay in the session
      }
      S.exec = null;
      _openDay(e.dayIndex);
    });
    _scrollTop();
  }

  function _wireCard(card, ex, idx) {
    const e = S.exec;
    card.querySelector('[data-cp2-head]').addEventListener('click', () => _openCard(e.open === idx ? -1 : idx, false));
    _wireMedia(card, _meta(ex));
    _wireAlt(card, ex, idx, e.workoutId);
    if (e.readOnly) return;
    _wireSetLogger(card, ex, idx);
    _wireFormCheck(card, ex);
    card.querySelector('[data-cp2-rest-btn]')?.addEventListener('click', (ev) => {
      if (typeof RestTimer !== 'undefined') RestTimer.start(parseInt(ev.currentTarget.dataset.secs, 10) || 0, { label: ex.name });
    });
    card.addEventListener('input', () => e.dirty.add(idx));
    card.addEventListener('change', () => _persistEx(idx));
  }

  // Open one exercise (or none with -1); only one stays open at a time.
  function _openCard(idx, scroll) {
    const e = S.exec;
    e.open = idx;
    e.flat.forEach((_, i) => {
      const card = _cardOf(i);
      const isOpen = i === idx;
      card.querySelector('[data-cp2-body]').classList.toggle('hidden', !isOpen);
      card.querySelector('[data-cp2-head]').setAttribute('aria-expanded', String(isOpen));
      card.querySelector('[data-cp2-chev]').style.transform = isOpen ? 'rotate(180deg)' : '';
      card.style.borderColor = isOpen ? 'rgba(20,184,166,.4)' : 'var(--nc-border,rgba(255,255,255,.08))';
      card.style.background = isOpen ? 'rgba(20,184,166,.05)' : 'var(--nc-fill-1)';
    });
    if (scroll && idx >= 0) _cardOf(idx).scrollIntoView({ block: 'nearest', behavior: _prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  // Header progress + the card's own count / check, from what is on screen now.
  function _syncHeader() {
    const e = S.exec;
    const done = e.flat.filter((_, i) => _isDone(e, i)).length;
    const total = e.flat.length;
    const set = (sel, fn) => { const el = S.host.querySelector(sel); if (el) fn(el); };
    set('[data-cp2-donecount]', (el) => { el.textContent = String(done); });
    set('[data-cp2-bar]', (el) => { el.style.width = `${total ? Math.round((done / total) * 100) : 0}%`; });
    set('[data-cp2-remaining]', (el) => {
      el.textContent = (!e.readOnly && done < total) ? `${total - done} not marked done yet. You can still finish.` : '';
    });
  }
  function _syncCard(idx) {
    const e = S.exec;
    const card = _cardOf(idx);
    const rows = Array.from(card.querySelectorAll('[data-cp2-set-row]'));
    const ticked = rows.filter((r) => r.querySelector('[data-cp2-setdone]')?.checked).length;
    const done = card.querySelector('[data-cp2-done]')?.checked;
    const count = card.querySelector('[data-cp2-count]');
    if (count) {
      count.textContent = `${ticked}/${Math.max(rows.length, _plannedSets(e.flat[idx].ex))}`;
      count.style.color = ticked ? 'var(--nc-teal,#14B8A6)' : 'var(--nc-text-muted,#64748B)';
    }
    const doneText = card.querySelector('[data-cp2-donetext]');
    if (doneText) doneText.textContent = done ? ', done' : '';
    const mark = card.querySelector('[data-cp2-mark]');
    if (mark) {
      mark.innerHTML = done ? _CHECK : String(idx + 1);
      mark.style.background = done ? 'var(--nc-teal,#14B8A6)' : 'rgba(20,184,166,.12)';
      mark.style.color = done ? 'var(--nc-on-accent,#052e2b)' : 'var(--nc-teal,#14B8A6)';
    }
  }

  // Live session-elapsed ticker. Cleared by _clearStepTimers on every re-render.
  function _wireElapsed() {
    const el = S.host.querySelector('[data-cp2-elapsed]');
    if (!el || !S.exec || !S.exec.startedAt) return;
    const tick = () => {
      const sec = Math.max(0, Math.floor((Date.now() - S.exec.startedAt) / 1000));
      const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
      el.textContent = h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
    };
    tick();
    S.exec._elapsedInt = setInterval(tick, 1000);
  }

  function _readOnlyNote() {
    return `<div style="margin-top:12px;border:1px dashed var(--nc-border,rgba(255,255,255,.12));border-radius:14px;padding:14px;
            font-size:12.5px;color:var(--nc-text-secondary,#94A3B8)">Your plan is read-only right now — renew with your coach to log sets again. You can still browse and watch every exercise.</div>`;
  }

  // Form check: the camera counts the reps and fills the set the client is logging.
  function _formCheckControl() {
    if (typeof FormCheck === 'undefined' || (!FormCheck.locked && !FormCheck.supports())) return '';
    return `<button type="button" data-cp2-form-check class="btn btn-ghost" ${FormCheck.locked ? 'disabled' : ''}
      style="min-height:44px;padding:0 16px;border-radius:12px;font-size:13px;font-weight:700;color:var(--nc-teal,#14B8A6);border:1px solid rgba(20,184,166,.4)">${FormCheck.locked ? 'Form check · Coming soon' : 'Form check with camera'}</button>`;
  }
  function _wireFormCheck(card, ex) {
    card.querySelector('[data-cp2-form-check]')?.addEventListener('click', () => FormCheck.open({
      exerciseName: ex.name,
      onUse: (reps) => {
        let input = Array.from(card.querySelectorAll('[data-cp2-reps]')).find((i) => i.value === '');
        if (!input) {                                    // every set already has reps: add a new one, never overwrite
          card.querySelector('[data-cp2-add-set]')?.click();
          const all = card.querySelectorAll('[data-cp2-reps]');
          input = all[all.length - 1];
        }
        if (input) { input.value = String(reps); input.dispatchEvent(new Event('change', { bubbles: true })); }
      },
    }));
  }

  function _setLogger(ex, log) {
    const planned = _plannedSets(ex);
    const sets = (log.sets && log.sets.length) ? log.sets.slice() : [];
    while (sets.length < planned) sets.push({});
    const hint = _repsHint(ex);
    return `
      <div style="margin-top:12px;border:1px solid var(--nc-border,rgba(255,255,255,.08));border-radius:14px;padding:14px;background:rgba(20,184,166,.04)">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <span style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--nc-text-secondary,#94A3B8)">Your sets</span>
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;color:var(--nc-text-secondary,#94A3B8);cursor:pointer;min-height:44px">
            <input type="checkbox" data-cp2-done ${log.completed ? 'checked' : ''} style="width:20px;height:20px;accent-color:var(--nc-teal,#14B8A6)">Exercise done</label>
        </div>
        <div data-cp2-sets style="display:flex;flex-direction:column;gap:8px">${sets.map((s, i) => _setRow(s, i, hint)).join('')}</div>
        <button type="button" data-cp2-add-set
          style="margin-top:8px;background:transparent;border:0;color:var(--nc-teal,#14B8A6);font-size:13px;font-weight:600;cursor:pointer;padding:6px 0;min-height:44px">+ Add set</button>
        <input type="text" data-cp2-notes placeholder="Notes (optional)" aria-label="Notes for ${esc(ex.name || 'this exercise')}" class="form-input"
               value="${esc(log.notes || '')}" style="margin-top:8px;width:100%;padding:12px;font-size:14px;min-height:44px;border-radius:10px">
      </div>`;
  }
  function _setRow(s, i, hint) {
    const done = !!s.done;
    return `
      <div data-cp2-set-row style="display:grid;grid-template-columns:26px 1fr 1fr 44px;gap:10px;align-items:center;${done ? 'opacity:.6' : ''}">
        <span style="font-size:13px;color:var(--nc-text-muted,#64748B);font-weight:700;text-align:center">${i + 1}</span>
        <input type="number" inputmode="numeric" min="0" step="1" placeholder="${esc(hint || 'reps')}" aria-label="Set ${i + 1} reps" data-cp2-reps
               value="${s.reps != null ? esc(s.reps) : ''}" class="form-input" style="padding:10px;font-size:15px;min-height:44px;border-radius:10px;text-align:center">
        <input type="number" inputmode="decimal" min="0" step="0.5" placeholder="kg" aria-label="Set ${i + 1} weight in kilograms" data-cp2-weight
               value="${s.weight != null ? esc(s.weight) : ''}" class="form-input" style="padding:10px;font-size:15px;min-height:44px;border-radius:10px;text-align:center">
        <label style="display:flex;align-items:center;justify-content:center;cursor:pointer;min-width:44px;min-height:44px">
          <input type="checkbox" data-cp2-setdone aria-label="Set ${i + 1} done" ${done ? 'checked' : ''} style="width:24px;height:24px;accent-color:var(--nc-teal,#14B8A6)"></label>
      </div>`;
  }

  // Ticking a set: dim it, start the rest, and when the last set is ticked mark
  // the exercise done and open the next unfinished one.
  function _wireSetLogger(card, ex, idx) {
    const e = S.exec;
    const onTick = (box) => {
      const row = box.closest('[data-cp2-set-row]');
      if (row) row.style.opacity = box.checked ? '.6' : '';
      const rows = Array.from(card.querySelectorAll('[data-cp2-set-row]'));
      const allDone = rows.length > 0 && rows.every((r) => r.querySelector('[data-cp2-setdone]')?.checked);
      const exDone = card.querySelector('[data-cp2-done]');
      if (allDone && exDone && !exDone.checked) exDone.checked = true;
      if (!box.checked) return;
      const secs = _restSeconds(ex.rest);
      if (!allDone && secs && typeof RestTimer !== 'undefined') RestTimer.start(secs, { label: ex.name });
      if (allDone) {
        const next = e.flat.findIndex((_, i) => i > idx && !_isDone(e, i));
        _openCard(next < 0 ? -1 : next, true);
      }
    };
    const bind = (box) => box.addEventListener('change', () => { onTick(box); _syncCard(idx); });
    card.querySelectorAll('[data-cp2-setdone]').forEach(bind);
    card.querySelector('[data-cp2-done]')?.addEventListener('change', () => _syncCard(idx));
    card.querySelector('[data-cp2-add-set]')?.addEventListener('click', () => {
      const list = card.querySelector('[data-cp2-sets]');
      const tmp = document.createElement('div');
      tmp.innerHTML = _setRow({}, list.querySelectorAll('[data-cp2-set-row]').length, _repsHint(ex));
      const rowEl = tmp.firstElementChild;
      list.appendChild(rowEl);
      bind(rowEl.querySelector('[data-cp2-setdone]'));
      _syncCard(idx);
    });
  }

  // Save one exercise's sets/notes/completed through the F2 data layer, and
  // cache it so the header and a re-render show what was entered.
  function _persistEx(idx) {
    const e = S.exec;
    const card = e && _cardOf(idx);
    if (!card || e.readOnly || !e.sessionId || !_canWrite()) return;
    const { ex } = e.flat[idx];
    const sets = Array.from(card.querySelectorAll('[data-cp2-set-row]')).map((r, i) => {
      const reps = r.querySelector('[data-cp2-reps]').value;
      const weight = r.querySelector('[data-cp2-weight]').value;
      const done = !!r.querySelector('[data-cp2-setdone]')?.checked;
      if (reps === '' && weight === '' && !done) return null;
      return { n: i + 1, reps: reps === '' ? null : Number(reps), weight: weight === '' ? null : Number(weight), done };
    }).filter(Boolean);
    const notes = card.querySelector('[data-cp2-notes]')?.value || null;
    const completed = !!card.querySelector('[data-cp2-done]')?.checked;
    if (!sets.length && !notes && !completed && !e.logsByIdx.has(idx)) return;   // nothing entered, nothing stored

    e.dirty.delete(idx);
    e.logsByIdx.set(idx, { sets, notes, completed, exercise_index: idx });
    _syncHeader();
    WorkoutSession.logExercise(e.sessionId, {
      exerciseIndex: idx, exerciseName: ex.name || `Exercise ${idx + 1}`,
      exerciseId: ex.exercise_id || null, sets, notes, completed,
    }).catch((err) => { if (err.message !== 'subscription_inactive') console.warn('[clientProgram] log:', err.message); });
  }
  // Leaving the screen: only re-send exercises edited since their last save.
  function _persistAll() { if (S.exec) Array.from(S.exec.dirty).forEach(_persistEx); }

  function _renderFinish() {
    _clearStepTimers();
    const e = S.exec;
    if (e.readOnly || !e.sessionId) {
      S.host.innerHTML = `
        <div class="nc-client-container" style="text-align:center;padding-top:14px">
          <div style="font-size:38px" aria-hidden="true">✓</div>
          <div style="font-size:21px;font-weight:800;color:var(--nc-text-primary,#F8FAFC);margin-top:8px">That's the session</div>
          <div style="font-size:13.5px;color:var(--nc-text-secondary,#94A3B8);margin-top:6px">You browsed every exercise. Renew with your coach to log your sets.</div>
          <button type="button" data-cp2-done-back style="margin-top:20px;width:100%;min-height:54px;border-radius:var(--nc-r-lg,16px);border:0;
                  background:var(--nc-accent-fill,#14B8A6);color:var(--nc-on-accent,#052e2b);font-size:15px;font-weight:700;cursor:pointer">Back to plan</button>
        </div>`;
      S.host.querySelector('[data-cp2-done-back]')?.addEventListener('click', () => render(S.host));
      _scrollTop();
      return;
    }

    S.host.innerHTML = `
      <div class="nc-client-container" style="text-align:center;padding-top:8px">
        <div style="width:52px;height:52px;margin:0 auto;border-radius:50%;background:rgba(20,184,166,.12);
             border:1px solid rgba(20,184,166,.4);display:flex;align-items:center;justify-content:center;
             font-size:24px;color:var(--nc-teal,#14B8A6)" aria-hidden="true">✓</div>
        <div style="font-size:22px;font-weight:800;color:var(--nc-text-primary,#F8FAFC);margin-top:12px">Final step</div>
        <div style="font-size:13.5px;color:var(--nc-text-secondary,#94A3B8);margin-top:6px">Note how this session felt — it helps tune your recovery.</div>
        <div style="text-align:left;margin-top:20px;border:1px solid var(--nc-border,rgba(255,255,255,.08));border-radius:16px;padding:16px;background:var(--nc-fill-1)">
          <label style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--nc-text-secondary,#94A3B8)">
            Intensity — <span data-cp2-int-val>7</span>/10</label>
          <input type="range" data-cp2-intensity aria-label="How hard was this session, 1 to 10" min="1" max="10" step="1" value="7" style="width:100%;margin-top:8px">
          <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--nc-text-muted,#64748B)"><span>Easy</span><span>Maximal</span></div>
          <textarea data-cp2-fnotes class="form-input" placeholder="How did it feel? Any pain, fatigue, wins?"
                    style="margin-top:12px;width:100%;min-height:74px;font-size:13px"></textarea>
        </div>
        <div style="display:flex;gap:10px;margin-top:18px">
          <button type="button" data-cp2-back-steps style="flex:1;min-height:54px;border-radius:var(--nc-r-lg,16px);
                  border:1px solid var(--nc-border,rgba(255,255,255,.12));background:transparent;color:var(--nc-text-primary,#F8FAFC);
                  font-size:14px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>Back</button>
          <button type="button" data-cp2-finish style="flex:2;min-height:54px;border-radius:var(--nc-r-lg,16px);border:0;
                  background:var(--nc-accent-fill,#14B8A6);color:var(--nc-on-accent,#052e2b);font-size:15px;font-weight:700;cursor:pointer;
                  box-shadow:var(--nc-shadow-teal,0 0 30px rgba(20,184,166,.16));display:inline-flex;align-items:center;justify-content:center;gap:6px">Finish &amp; Save</button>
        </div>
      </div>`;

    const range = S.host.querySelector('[data-cp2-intensity]');
    const val = S.host.querySelector('[data-cp2-int-val]');
    range?.addEventListener('input', () => { if (val) val.textContent = range.value; });
    S.host.querySelector('[data-cp2-back-steps]')?.addEventListener('click', () => { _renderStep(); });
    S.host.querySelector('[data-cp2-finish]')?.addEventListener('click', async () => {
      const btn = S.host.querySelector('[data-cp2-finish]');
      if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
      try {
        const elapsedSec = e.startedAt ? Math.floor((Date.now() - e.startedAt) / 1000) : 0;
        await WorkoutSession.finish(e.sessionId, {
          intensityRating: parseInt(range?.value || '7', 10),
          sessionNotes: (S.host.querySelector('[data-cp2-fnotes]')?.value || '').trim() || null,
        });
        _toast('Workout saved.', 'success');
        _renderComplete({ label: e.workout.label || 'Session', total: e.flat.length, elapsedSec });
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = 'Finish & Save'; }
        if (err.message !== 'subscription_inactive') _toast(err.message, 'error');
      }
    });
    _scrollTop();
  }

  // CX5 — the completion moment. Calm confidence, not confetti: a clean
  // "Session complete", a one-line emotional connection to Recovery Pulse
  // (reads the cached pulse status; never changes Pulse logic), and a quiet
  // summary. The single Back action refreshes the plan with new statuses.
  function _recoveryConnection() {
    switch (S.pulseStatus) {
      case 'on_track':   return 'You’ve reinforced your momentum today.';
      case 'slipping':   return 'A strong step back into your rhythm.';
      case 'at_risk':
      case 'regressing': return 'Every session rebuilds momentum — this one counts.';
      default:           return 'A strong start. Momentum builds from here.';
    }
  }

  function _renderComplete(summary) {
    _clearStepTimers();
    S.exec = null;
    const mins = Math.round((summary.elapsedSec || 0) / 60);
    const timeLine = mins >= 1 ? `${mins} min` : 'a few minutes';
    S.host.innerHTML = `
      <div class="nc-client-container" style="text-align:center;padding-top:18px">
        <div style="width:72px;height:72px;margin:0 auto;border-radius:50%;background:rgba(20,184,166,.12);
             border:1px solid rgba(20,184,166,.45);display:flex;align-items:center;justify-content:center;
             box-shadow:0 0 44px rgba(20,184,166,.22);font-size:32px;color:var(--nc-teal,#14B8A6)" aria-hidden="true">✓</div>
        <div style="font-size:13px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--nc-text-muted,#64748B);margin-top:20px">Session complete</div>
        <div style="font-size:25px;font-weight:800;letter-spacing:-.01em;color:var(--nc-text-primary,#F8FAFC);margin-top:4px">${esc(summary.label)}</div>
        <div style="font-size:14.5px;line-height:1.5;color:var(--nc-teal,#14B8A6);font-weight:600;margin-top:10px">${esc(_recoveryConnection())}</div>
        <div style="display:flex;gap:10px;justify-content:center;margin-top:22px">
          <div style="border:1px solid var(--nc-border,rgba(255,255,255,.08));border-radius:14px;padding:12px 18px;background:var(--nc-fill-1)">
            <div style="font-size:20px;font-weight:800;color:var(--nc-text-primary,#F8FAFC)">${summary.total}</div>
            <div style="font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--nc-text-muted,#64748B);margin-top:2px">Exercises</div>
          </div>
          <div style="border:1px solid var(--nc-border,rgba(255,255,255,.08));border-radius:14px;padding:12px 18px;background:var(--nc-fill-1)">
            <div style="font-size:20px;font-weight:800;color:var(--nc-text-primary,#F8FAFC)">${esc(timeLine)}</div>
            <div style="font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--nc-text-muted,#64748B);margin-top:2px">Duration</div>
          </div>
        </div>
        <button type="button" data-cp2-complete-back style="margin-top:26px;width:100%;min-height:54px;border-radius:var(--nc-r-lg,16px);
                border:0;background:var(--nc-accent-fill,#14B8A6);color:var(--nc-on-accent,#052e2b);font-size:15px;font-weight:700;cursor:pointer;
                box-shadow:var(--nc-shadow-teal,0 0 30px rgba(20,184,166,.16))">Back to plan</button>
      </div>`;
    S.host.querySelector('[data-cp2-complete-back]')?.addEventListener('click', () => render(S.host));
    _scrollTop();
  }

  window.ClientProgram = { render };
})();
