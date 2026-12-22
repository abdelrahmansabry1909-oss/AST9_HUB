/* ═════════════════════════════════════════════════
   NeuCore — Movement limits (coach screen)

   Public surface (window.MovementLimits):
     loadMine(exerciseName)      → client's own limits for Form Check: { status: 'none'|'ready'|'error', limits }
     openCoach(clientId, name)   → opens the limits dialog for one client

   A coach (or the admin) sets a safe range for one joint of one client, for all exercises or for one named
   exercise: a maximum, a minimum, or both. The client's Form Check marks anything outside it. Rows are
   append-only: changing or lifting a limit adds a new row, so the history below is the audit trail. The
   client can read the rows, including the note, but cannot change them.

   Phone-camera angles are approximate: this is a form guide, not a clinical measurement.
══════════════════════════════════════════════════ */
(() => {
  'use strict';

  const TABLE = 'client_movement_limits';
  const SHOULDER = 'shoulder_elevation';
  const PRESET = { limit: 140, margin: 10 };          // "avoid overhead"
  // One-tap starting points. The coach still checks the numbers and saves; nothing is applied by itself.
  const PRESETS = [
    { label: `Avoid overhead (${PRESET.limit}°)`, measure: SHOULDER, max: PRESET.limit },
    { label: 'No deep knee bend (90°)', measure: 'knee_flexion', max: 90 },
    { label: 'No elbow lock-out (min 10°)', measure: 'elbow_flexion', min: 10 },
    { label: 'Limit forward bend (trunk 30°)', measure: 'trunk_lean', max: 30 },
  ];
  const ALL = '';                                      // the exercise select's value for "all exercises"
  const CUSTOM = '__custom';

  let overlay = null;
  let returnFocus = null;
  let st = null;   // { clientId, name, rows, names, ref, refUsed, pending, busy, error, flat }

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const myId = () => (typeof Auth !== 'undefined' && Auth.getUser ? Auth.getUser()?.id : null) || null;
  const toast = (msg, kind) => { if (typeof Dashboard !== 'undefined' && Dashboard.toast) Dashboard.toast(msg, kind); };
  const $ = (sel) => overlay.querySelector(sel);
  const engine = () => window.FormCheckEngine;
  const measures = () => (engine() && engine().LIMIT_MEASURES) || {};

  // What the camera calls a side, per joint: the shoulder is per arm, the trunk has no side, the rest are legs or elbows.
  function sideOptions(m) {
    if (m.single) return [['both', 'Whole body']];
    if (m.region === 'shoulder') return [['both', 'Both arms'], ['left', 'Left arm'], ['right', 'Right arm']];
    return [['both', 'Both sides'], ['left', 'Left side'], ['right', 'Right side']];
  }
  const sideLabel = (m, side) => (sideOptions(m).find((o) => o[0] === side) || [0, side])[1];
  const rangeText = (l) => (l.minAngle != null && l.maxAngle != null ? `${l.minAngle}–${l.maxAngle}°` : l.maxAngle != null ? `up to ${l.maxAngle}°` : `at least ${l.minAngle}°`);

  // Mirrors the table CHECKs and the per-joint ranges the table leaves to the app. m = a LIMIT_MEASURES entry.
  // Returns an error string or ''.
  function validate(m, max, min, margin) {
    const hasMax = max != null, hasMin = min != null;
    if (!hasMax && !hasMin) return 'Enter a maximum, a minimum, or both.';
    const [lo, hi] = m.range;
    const bad = (v) => !Number.isInteger(v) || v < lo || v > hi;
    if ((hasMax && bad(max)) || (hasMin && bad(min))) return `Enter whole degrees between ${lo} and ${hi} for ${m.label.toLowerCase()}.`;
    if (!Number.isInteger(margin) || margin < 3 || margin > 30) return 'The amber margin must be between 3 and 30 degrees.';
    if (hasMax && hasMin && max - min <= 2 * margin) return 'The amber margin is too large for this range: the minimum and maximum must be more than twice the margin apart.';
    if (hasMax && !hasMin && max - margin - lo < 10) return 'The amber margin is too large for this limit: it must leave at least 10 degrees of green.';
    if (hasMin && !hasMax && hi - min - margin < 10) return 'The amber margin is too large for this limit: it must leave at least 10 degrees of green.';
    return '';
  }

  // 'none' = nothing to lift, 'direct' = a first limit, 'confirm' = changes or lifts a limit the client already has.
  // existing = the limits in force for this exercise, joint and side.
  function planSave(existing, action) {
    const has = !!(existing && existing.length);
    if (action === 'lifted') return has ? 'confirm' : 'none';
    return has ? 'confirm' : 'direct';
  }

  // The limits in force for one exercise (all-exercises rows included) on one joint and side.
  function effective(rows, exName, measure, side) {
    const E = engine();
    if (!E || !E.currentLimits) return [];
    return E.currentLimits(rows, exName || null).filter((l) => l.measure === measure && (side === 'both' || l.side === side || l.side === 'both'));
  }

  // One insert row from the form, or { error }. exName '' = all exercises.
  function buildRow(clientId, f, m, E) {
    const name = f.exercise === CUSTOM ? f.custom.trim() : f.exercise;
    if (f.exercise === CUSTOM && !name) return { error: 'Type the exercise name, or choose All exercises.' };
    let key = null;
    if (name) {
      key = E.exerciseKey(name);
      if (!key) return { error: 'That exercise name has no Latin letters or numbers, so it cannot be matched. Use the name as it appears in the program, in English letters.' };
    }
    if (m.perExerciseOnly && !key) return { error: `${m.label} needs a named exercise: it is measured against gravity, so a lying-down exercise would always read as a full lean.` };
    const max = f.max === '' ? null : Number(f.max), min = f.min === '' ? null : Number(f.min), margin = Number(f.margin);
    if (f.action === 'set') { const bad = validate(m, max, min, margin); if (bad) return { error: bad }; }
    const set = f.action === 'set';
    return { name, key, row: {
      client_id: clientId, region: m.region, measure: f.measure, side: m.single ? 'both' : f.side, action: f.action,
      max_angle_deg: set ? max : null, min_angle_deg: set ? min : null, margin_deg: set ? margin : PRESET.margin,
      note: (f.note || '').trim() || null, source: f.source || 'coach',
      exercise_key: key, exercise_name: name ? Array.from(name).slice(0, 120).join('') : null,   // by character, so an emoji is never cut in half
    } };
  }

  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay hidden';
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="ml-title" style="max-width:600px;width:92vw;max-height:90vh;overflow-y:auto">
        <div class="modal-header">
          <h3 id="ml-title">Movement limits</h3>
          <button class="btn-icon" type="button" data-ml="close" aria-label="Close">✕</button>
        </div>
        <div class="modal-body" data-ml="body"></div>
      </div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
      const act = e.target.closest('[data-ml]');
      if (!act) return;
      const a = act.getAttribute('data-ml');
      if (a === 'close') close();
      else if (a === 'preset') applyPreset(Number(act.getAttribute('data-i')));
      else if (a === 'save') requestSave('set');
      else if (a === 'lift') requestSave('lifted');
      else if (a === 'confirm') commit();
      else if (a === 'cancel') { if (st.busy) return; readForm(); st.pending = null; render(); }
      else if (a === 'retry') retryLoad();
      else if (a === 'edit') editEntry(Number(act.getAttribute('data-i')));
      else if (a === 'ref') useRef(act.getAttribute('data-side'), Number(act.getAttribute('data-deg')));
    });
    // The exercise and the joint change which fields and side choices apply, so the form is drawn again.
    overlay.addEventListener('change', (e) => {
      const f = e.target && e.target.getAttribute && e.target.getAttribute('data-ml-field');
      if (st && (f === 'exercise' || f === 'measure')) { readForm(); st.pending = null; if (f === 'measure') fitSide(); render(f === 'exercise' && draft.exercise === CUSTOM ? 'custom' : f); }
    });
    // Editing anything but the note while a confirm is open cancels it, so the saved row is always the one on screen.
    overlay.addEventListener('input', (e) => {
      const f = e.target && e.target.getAttribute && e.target.getAttribute('data-ml-field');
      if (st && st.pending && f && f !== 'note') { readForm(); st.pending = null; render(); }
      else if (st && (f === 'max' || f === 'min' || f === 'margin')) updateBar();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st && !overlay.classList.contains('hidden')) close(); });
  }

  function close() {
    overlay.classList.add('hidden'); st = null;
    if (returnFocus && returnFocus.focus) returnFocus.focus();
    returnFocus = null;
  }

  const freshDraft = () => ({ exercise: ALL, custom: '', measure: SHOULDER, side: 'both', max: '', min: '', margin: String(PRESET.margin), note: '' });
  let draft = freshDraft();

  async function openCoach(clientId, name) {
    if (typeof Auth !== 'undefined' && Auth.getRole && Auth.getRole() === 'client') return;   // staff only; RLS blocks a client's write anyway
    ensureOverlay();
    returnFocus = document.activeElement;
    draft = freshDraft();   // nothing typed for another client carries over
    const s = st = { clientId, name: name || '', rows: [], names: [], ref: null, refUsed: false, pending: null, busy: false, error: '', loading: true, loadFailed: false, flat: [] };
    overlay.classList.remove('hidden');
    render();
    await Promise.all([loadRows(s), loadRef(s), loadNames(s)]);
    if (st !== s) return;
    s.loading = false;
    render();
    const first = $('[data-ml-field="max"]'); if (first) first.focus();
  }

  async function retryLoad() {
    const s = st;
    if (!s || s.loading) return;
    s.loading = true; s.error = ''; render();
    await loadRows(s);
    if (st !== s) return;
    s.loading = false; render();
  }

  async function loadRows(s) {
    let rows = [], failed = false;
    try {
      const { data, error } = await sb.from(TABLE)
        .select('id, client_id, region, measure, side, action, max_angle_deg, min_angle_deg, margin_deg, note, source, set_by, set_at, exercise_key, exercise_name')
        .eq('client_id', s.clientId).in('measure', Object.keys(measures())).order('set_at', { ascending: false }).limit(200);
      if (error) throw error;
      rows = data || [];
    } catch (e) {
      failed = true;
      console.warn('[movement-limits] load failed:', e && e.message);
    }
    if (st !== s) return;
    s.rows = rows; s.loadFailed = failed;
    if (failed) s.error = 'Could not load the limits, so saving is switched off. Nothing was changed.';
  }

  // The exercises in this client's program, offered by name so the limit matches what the client will see. Never blocks.
  async function loadNames(s) {
    try {
      if (typeof ProgramPublish === 'undefined' || !ProgramPublish.resolveClientProgram) return;
      const res = await ProgramPublish.resolveClientProgram(s.clientId);
      const seen = new Set();
      ((res && res.workouts) || []).forEach((w) => ['warmup', 'main', 'cooldown'].forEach((g) => (w[g] || []).forEach((ex) => { if (ex && typeof ex.name === 'string' && ex.name.trim()) seen.add(ex.name.trim()); })));
      if (st === s) s.names = Array.from(seen).slice(0, 60);
    } catch (e) { console.warn('[movement-limits] program read failed:', e && e.message); }
  }

  // Newest assessment's shoulder flexion, offered as a starting point. It is never applied by itself.
  async function loadRef(s) {
    try {
      const { data, error } = await sb.from('assessments')
        .select('created_at, rehab_objective_assessments(shoulder_flexion_left, shoulder_flexion_right)')
        .eq('client_id', s.clientId).order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      const ro = data && data[0] && data[0].rehab_objective_assessments;
      const r = Array.isArray(ro) ? ro[0] : ro;
      if (r && (typeof r.shoulder_flexion_left === 'number' || typeof r.shoulder_flexion_right === 'number')) {
        if (st === s) s.ref = { left: r.shoulder_flexion_left, right: r.shoulder_flexion_right };
      }
    } catch (e) { console.warn('[movement-limits] assessment read failed:', e && e.message); }
  }

  const fmtDate = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };

  // The limits in force now, grouped by where they apply: all exercises, then each named exercise.
  // A both-arms shoulder row reads as a left and a right limit; shown (and edited) as one when they are identical.
  function mergeSides(list) {
    const out = [];
    list.forEach((l) => {
      const twin = out.find((o) => o.measure === l.measure && o.side !== 'both' && o.side !== l.side && o.maxAngle === l.maxAngle && o.minAngle === l.minAngle && o.margin === l.margin && o.setAt === l.setAt);
      if (twin) twin.side = 'both'; else out.push(Object.assign({}, l));
    });
    return out;
  }

  function scopes(rows) {
    const E = engine();
    const out = [{ name: '', title: 'All exercises', list: E.currentLimits(rows).filter((l) => l.exerciseKey == null) }];
    const names = new Map();
    rows.forEach((r) => { if (r.exercise_key && !names.has(r.exercise_key)) names.set(r.exercise_key, r.exercise_name || r.exercise_key); });
    names.forEach((nm, key) => out.push({ name: nm, title: nm, list: E.currentLimits(rows, key).filter((l) => l.exerciseKey === key) }));
    out.forEach((s) => { s.list = mergeSides(s.list); });
    return out.filter((s) => s.list.length);
  }

  // focusField: the field to put the cursor back in after the form is drawn again (default: the one that had it).
  function render(focusField) {
    if (!st) return;
    const had = focusField || (overlay.contains(document.activeElement) && document.activeElement.getAttribute && document.activeElement.getAttribute('data-ml-field'));
    $('#ml-title').textContent = st.name ? `Movement limits — ${st.name}` : 'Movement limits';
    const E = engine(), M = measures();
    const body = $('[data-ml="body"]');
    if (!E || !E.currentLimits || !E.exerciseKey || !Object.keys(M).length) { body.innerHTML = '<p class="empty-desc">The form-check module is not loaded. Reload the page and try again.</p>'; return; }

    st.flat = [];
    const sc = scopes(st.rows).map((s) => `
      <div style="margin-top:var(--sp-2)"><div style="font-size:12px;font-weight:600;color:var(--text-secondary)">${esc(s.title)}</div>
      ${s.list.map((l) => {
        st.flat.push({ scope: s.name, l });
        return `<div style="display:flex;justify-content:space-between;align-items:center;gap:var(--sp-3);padding:var(--sp-1) 0">
          <span style="font-size:13px">${esc(M[l.measure].label)} · ${esc(sideLabel(M[l.measure], l.side))}</span>
          <span><span class="badge nc-tone--amber">${esc(rangeText(l))}</span>
          <button class="btn btn-ghost btn-xs" type="button" data-ml="edit" data-i="${st.flat.length - 1}">Edit</button></span>
        </div>`;
      }).join('')}</div>`).join('');

    const m = M[draft.measure] || M[SHOULDER];
    const optHtml = (arr, cur) => arr.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
    const exOpts = [[ALL, 'All exercises']].concat(st.names.map((n) => [n, n]), [[CUSTOM, 'Another exercise…']]);
    const jointOpts = Object.keys(M).map((k) => [k, M[k].label]);
    const sugg = st.ref && draft.measure === SHOULDER ? `
      <div style="font-size:12px;color:var(--text-tertiary);margin:var(--sp-2) 0 var(--sp-3)">
        Latest assessment, shoulder flexion:
        ${typeof st.ref.left === 'number' ? `<button class="btn btn-ghost btn-xs" type="button" data-ml="ref" data-side="left" data-deg="${st.ref.left}">Use left ${st.ref.left}°</button>` : ''}
        ${typeof st.ref.right === 'number' ? `<button class="btn btn-ghost btn-xs" type="button" data-ml="ref" data-side="right" data-deg="${st.ref.right}">Use right ${st.ref.right}°</button>` : ''}
        <span style="display:block;margin-top:4px">A goniometer reading and a camera angle are not the same measurement. This only fills the form: you still choose and confirm the limit.</span>
      </div>` : '';
    const hist = st.rows.slice(0, 20).map((r) => {
      const mm = M[r.measure];
      const rng = r.action === 'lifted' ? 'Limit lifted' : rangeText({ minAngle: r.min_angle_deg, maxAngle: r.max_angle_deg });
      return `
      <div style="display:flex;justify-content:space-between;gap:var(--sp-3);padding:var(--sp-1) 0;font-size:12px;color:var(--text-secondary)">
        <span>${esc(fmtDate(r.set_at))} · ${esc(r.exercise_name || 'All exercises')} · ${esc(mm ? mm.label : r.measure)} · ${esc(rng)} · ${esc(mm ? sideLabel(mm, r.side) : r.side)}${r.note ? ` · “${esc(r.note)}”` : ''}</span>
        <span style="white-space:nowrap;color:var(--text-tertiary)">${r.set_by && r.set_by === myId() ? 'You' : 'Another staff member'}</span>
      </div>`;
    }).join('');
    const off = st.busy || st.loading || st.loadFailed ? 'disabled' : '';

    body.innerHTML = `
      <p style="font-size:12px;color:var(--text-tertiary);margin:0 0 var(--sp-3)">
        Phone-camera angles are approximate. This is a form guide, not a clinical measurement. The limit and your note are shown to the client during Form Check.
      </p>
      ${st.error ? `<p role="alert" style="font-size:13px;color:var(--rose);margin:0 0 var(--sp-3)">${esc(st.error)}</p>` : ''}
      ${st.loadFailed && !st.loading ? '<div style="margin:0 0 var(--sp-3)"><button class="btn btn-ghost btn-xs" type="button" data-ml="retry">Try again</button></div>' : ''}
      <div>${sc || (st.loading ? '' : '<p class="empty-desc">No limits in force for this client.</p>')}</div>
      ${st.loading ? '<p class="empty-desc">Loading…</p>' : ''}
      <div class="form-group" style="margin-top:var(--sp-4)">
        <label class="form-label" for="ml-ex">Exercise</label>
        <select id="ml-ex" class="form-input" data-ml-field="exercise">${optHtml(exOpts, draft.exercise)}</select>
        ${draft.exercise === CUSTOM ? '<input id="ml-custom" class="form-input" style="margin-top:var(--sp-2)" type="text" maxlength="120" data-ml-field="custom" placeholder="Exercise name, as in the program" aria-label="Exercise name">' : ''}
      </div>
      <div class="form-group">
        <label class="form-label" for="ml-joint">Joint</label>
        <select id="ml-joint" class="form-input" data-ml-field="measure">${optHtml(jointOpts, draft.measure)}</select>
        ${m.tip ? `<div style="font-size:12px;color:var(--text-tertiary);margin-top:var(--sp-1)">${esc(m.tip)}</div>` : ''}
      </div>
      <div class="form-group">
        <label class="form-label" for="ml-side">Applies to</label>
        <select id="ml-side" class="form-input" data-ml-field="side">${optHtml(sideOptions(m), draft.side)}</select>
      </div>
      <div style="display:flex;gap:var(--sp-3);flex-wrap:wrap">
        <div class="form-group" style="flex:1 1 140px">
          <label class="form-label" for="ml-max">Maximum (degrees, ${m.range[0]} to ${m.range[1]})</label>
          <input id="ml-max" class="form-input" type="number" min="${m.range[0]}" max="${m.range[1]}" step="5" inputmode="numeric" data-ml-field="max" placeholder="e.g. ${Math.round(m.range[1] * 0.75 / 5) * 5}">
        </div>
        <div class="form-group" style="flex:1 1 140px">
          <label class="form-label" for="ml-min">Minimum (optional, ${m.range[0]} to ${m.range[1]})</label>
          <input id="ml-min" class="form-input" type="number" min="${m.range[0]}" max="${m.range[1]}" step="5" inputmode="numeric" data-ml-field="min" placeholder="e.g. ${Math.round(m.range[0] + (m.range[1] - m.range[0]) * 0.1)}">
        </div>
      </div>
      <div data-ml="bar">${rangeBar(m)}</div>
      <div style="display:flex;gap:var(--sp-2);flex-wrap:wrap;margin:0 0 var(--sp-2)">${PRESETS.map((p, i) => `<button class="btn btn-ghost btn-xs" type="button" data-ml="preset" data-i="${i}">${esc(p.label)}</button>`).join('')}</div>
      ${sugg}
      <div class="form-group">
        <label class="form-label" for="ml-margin">Amber margin (degrees inside each limit, 3–30)</label>
        <input id="ml-margin" class="form-input" type="number" min="3" max="30" step="1" inputmode="numeric" value="${PRESET.margin}" data-ml-field="margin">
      </div>
      <div class="form-group">
        <label class="form-label" for="ml-note">Note for the client (optional)</label>
        <textarea id="ml-note" class="form-input" rows="2" maxlength="500" data-ml-field="note" placeholder="e.g. Keep presses below head height for now"></textarea>
      </div>
      <div data-ml="confirm-slot">${st.pending ? confirmPanel() : ''}</div>
      ${st.pending ? '' : `<div style="display:flex;gap:var(--sp-2);flex-wrap:wrap">
        <button class="btn btn-teal" type="button" data-ml="save" ${off}>Save limit</button>
        <button class="btn btn-ghost" type="button" data-ml="lift" ${off}>Lift limit</button>
      </div>`}
      <h4 style="margin:var(--sp-5) 0 var(--sp-2);font-size:13px">History</h4>
      ${hist || '<p class="empty-desc">No limits set for this client yet.</p>'}`;
    restoreForm();
    if (had && !st.pending) { const el = $(`[data-ml-field="${had}"]`); if (el && el.focus) el.focus(); }
    if (st.pending) {   // the confirm sits below the fold on a phone, and the old button that had focus is gone
      const btn = $('[data-ml="confirm"]');
      if (btn) { btn.scrollIntoView && btn.scrollIntoView({ block: 'center' }); btn.focus(); }
    }
  }

  // The form keeps what the coach typed across re-renders (the confirm step and the joint choice re-draw the dialog).
  const FIELDS = ['exercise', 'custom', 'measure', 'side', 'max', 'min', 'margin', 'note'];
  function readForm() { FIELDS.forEach((k) => { const el = $(`[data-ml-field="${k}"]`); if (el) draft[k] = el.value; }); }
  function restoreForm() { FIELDS.forEach((k) => { const el = $(`[data-ml-field="${k}"]`); if (el) el.value = draft[k]; }); }
  function fitSide() { const m = measures()[draft.measure]; if (m && !sideOptions(m).some((o) => o[0] === draft.side)) draft.side = 'both'; }

  function applyPreset(i) {
    const p = PRESETS[i]; if (!p || !st || st.busy) return;
    readForm(); draft.measure = p.measure; draft.max = p.max != null ? String(p.max) : ''; draft.min = p.min != null ? String(p.min) : '';
    draft.margin = String(PRESET.margin); st.refUsed = false; st.pending = null; fitSide();
    const needsName = measures()[p.measure].perExerciseOnly && draft.exercise === ALL;   // a trunk limit is per exercise
    if (needsName) draft.exercise = CUSTOM;
    render(needsName ? 'custom' : p.min != null ? 'min' : 'max');
  }

  // The range as the client's camera will colour it: red outside, amber near a limit, green inside. Theme tokens only.
  const ZONE_VAR = { green: 'var(--teal)', amber: 'var(--amber)', red: 'var(--rose)' };
  function rangeBar(m, d = draft) {
    const E = engine(); if (!E || !m) return '';
    const num = (v) => (String(v).trim() === '' || !isFinite(Number(v)) ? null : Number(v));
    const lim = { maxAngle: num(d.max), minAngle: num(d.min), margin: num(d.margin) };
    if (lim.maxAngle == null && lim.minAngle == null) return '';
    if (validate(m, lim.maxAngle, lim.minAngle, lim.margin)) return '';   // only draw a range that can be saved
    const [lo, hi] = m.range, span = hi - lo;
    const segs = E.bandsForRange(lim, m.range).map((b) => `<span style="flex:${((b.to - b.from) / span).toFixed(4)};background:${ZONE_VAR[b.zone]}"></span>`).join('');
    const said = `Preview of the colours the client sees: ${rangeText({ minAngle: lim.minAngle, maxAngle: lim.maxAngle })} is green or amber, outside it is red.`;
    return `<div role="img" aria-label="${esc(said)}" style="margin:var(--sp-1) 0 var(--sp-2)">
      <div style="display:flex;height:10px;border-radius:var(--r-full);overflow:hidden;opacity:.9">${segs}</div>
      <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--text-tertiary)"><span>${lo}°</span><span>${hi}°</span></div></div>`;
  }
  function updateBar() { const el = $('[data-ml="bar"]'), m = measures()[draft.measure]; if (el && m) { readForm(); el.innerHTML = rangeBar(m); } }
  function useRef(side, deg) { readForm(); draft.measure = SHOULDER; draft.side = side; draft.max = String(deg); st.refUsed = true; st.refValue = deg; render(); }

  // "Edit" on a limit in force fills the form with it, ready to change and confirm.
  function editEntry(i) {
    const it = st && st.flat[i];
    if (!it) return;
    const named = st.names.includes(it.scope);
    Object.assign(draft, { exercise: it.scope ? (named ? it.scope : CUSTOM) : ALL, custom: named ? '' : it.scope, measure: it.l.measure, side: it.l.side,
      max: it.l.maxAngle == null ? '' : String(it.l.maxAngle), min: it.l.minAngle == null ? '' : String(it.l.minAngle), margin: String(it.l.margin), note: it.l.note || '' });
    st.refUsed = false; fitSide(); render();
    const f = $('[data-ml-field="max"]'); if (f) f.focus();
  }

  function describe(list) { return list.length ? Array.from(new Set(list.map((l) => rangeText(l)))).join(', ') : 'no limit'; }

  function confirmPanel() {
    const p = st.pending;
    const q = p.action === 'lifted'
      ? `Lift the ${p.label} limit (${p.before}) for ${p.scope}, ${p.sideText}? The client's camera will stop marking a red zone for it${p.name && p.inheritsAll ? ' on this exercise; the all-exercises limit is ignored here' : ''}.`
      : `Change the ${p.label} limit for ${p.scope}, ${p.sideText}, from ${p.before} to ${p.after}? The client's camera will use it as the red zone from now on (amber margin ${p.margin}°).`;
    return `<div class="card" style="margin-bottom:var(--sp-3)"><p style="margin:0 0 var(--sp-3);font-size:13px">${esc(q)}</p>
      <div style="display:flex;gap:var(--sp-2);flex-wrap:wrap">
        <button class="btn btn-teal" type="button" data-ml="confirm" ${st.busy ? 'disabled' : ''}>${p.action === 'lifted' ? 'Lift limit' : 'Confirm change'}</button>
        <button class="btn btn-ghost" type="button" data-ml="cancel" ${st.busy ? 'disabled' : ''}>Cancel</button></div></div>`;
  }

  function requestSave(action) {
    if (st.busy || st.loading || st.loadFailed) return;
    readForm();
    st.error = '';
    const E = engine(), m = measures()[draft.measure];
    if (!E || !m) return;
    const built = buildRow(st.clientId, Object.assign({ action, source: action === 'set' && st.refUsed && draft.measure === SHOULDER && String(st.refValue) === draft.max ? 'assessment_reference' : 'coach' }, draft), m, E);
    if (built.error) { st.error = built.error; return render(); }
    const side = built.row.side;
    const before = effective(st.rows, built.name, draft.measure, side);
    const plan = planSave(before, action);
    if (plan === 'none') { st.error = 'There is no limit to lift there.'; return render(); }
    const inheritsAll = before.some((l) => l.exerciseKey == null);
    st.pending = { action, row: built.row, name: built.name, label: m.label.toLowerCase(), scope: built.name || 'all exercises', sideText: sideLabel(m, side).toLowerCase(), before: describe(before),
      after: describe([{ minAngle: built.row.min_angle_deg, maxAngle: built.row.max_angle_deg }]), margin: built.row.margin_deg, inheritsAll };
    if (plan === 'direct') return commit();   // a first limit needs no confirm
    render();
  }

  async function commit() {
    const s = st;
    if (!s || !s.pending || s.busy) return;
    readForm();   // the note may have been edited while the confirm was open
    const p = s.pending;
    s.busy = true; render();
    const row = Object.assign({}, p.row, { note: draft.note.trim() || null });
    let saved = false;
    try {
      const { error } = await sb.from(TABLE).insert(row);
      if (error) throw error;
      saved = true;
      toast(p.action === 'lifted' ? 'Limit lifted' : 'Limit saved', 'success');
    } catch (e) {
      console.warn('[movement-limits] save failed:', e && e.message);
      if (st === s) s.error = 'Could not save the limit. Nothing was changed.';
    }
    if (st !== s) return;
    s.pending = null; s.busy = false;
    if (saved) {
      s.refUsed = false; draft.max = ''; draft.min = ''; draft.note = ''; s.error = '';
      await loadRows(s);   // a failed reload sets its own error, so it is not cleared here
      if (st !== s) return;
    }
    render();
  }

  // Pure helpers, exported so tests can check them without a page.
  // The client's own limits, read once when Form Check starts. Never rejects. 'error' is not 'none': a failed read
  // must show "limits unavailable", not quietly turn the red zone off.
  // exerciseName: the exercise the client is about to do. Rows for it and all-exercises rows come back; the engine picks.
  async function loadMine(exerciseName) {
    const E = window.FormCheckEngine;
    const uid = myId();
    if (!E || !E.currentLimits || !uid) return { status: 'error', limits: [] };
    const ms = Object.keys(E.LIMIT_MEASURES);
    const regions = Array.from(new Set(ms.map((k) => E.LIMIT_MEASURES[k].region)));
    const key = E.exerciseKey ? E.exerciseKey(exerciseName) : null;   // [a-z0-9 ] only, so it is safe inside the filter
    let timer;
    try {
      let read = sb.from(TABLE)
        .select('region, measure, side, action, max_angle_deg, min_angle_deg, margin_deg, note, set_at, exercise_key')   // not set_by or source: the client never needs them
        .eq('client_id', uid).in('region', regions).in('measure', ms);
      read = (key ? read.or(`exercise_key.is.null,exercise_key.eq."${key}"`) : read.is('exercise_key', null))
        .order('set_at', { ascending: false }).limit(200);
      const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), 4000); });
      const { data, error } = await Promise.race([read, timeout]);
      if (error) throw error;
      const limits = E.currentLimits(data || [], exerciseName);
      return { status: limits.length ? 'ready' : 'none', limits };
    } catch (e) {
      console.warn('[movement-limits] client load failed:', e && e.message);
      return { status: 'error', limits: [] };
    } finally { clearTimeout(timer); }
  }

  window.MovementLimits = { openCoach, loadMine, _internal: { validate, planSave, buildRow, effective, sideOptions, scopes, PRESETS, PRESET, rangeBar } };
})();
