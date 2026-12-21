/* ═════════════════════════════════════════════════
   NeuCore — Movement limits (coach screen)

   Public surface (window.MovementLimits):
     loadMine()                  → client's own limits for Form Check: { status: 'none'|'ready'|'error', limits }
     openCoach(clientId, name)   → opens the limits dialog for one client

   A coach (or the admin) sets "up to N degrees" for a client's shoulder. The client's Form Check
   reads it and marks anything past it (a later step). Rows are append-only: raising, lowering or
   lifting a limit adds a new row, so the history below is the audit trail. The client can read the
   rows, including the note, but cannot change them.

   Phone-camera angles are approximate: this is a form guide, not a clinical measurement.
══════════════════════════════════════════════════ */
(() => {
  'use strict';

  const TABLE = 'client_movement_limits';
  const MEASURE = 'shoulder_elevation';
  const PRESET = { limit: 140, margin: 10 };          // "avoid overhead"
  const SIDE_LABEL = { both: 'Both arms', left: 'Left arm', right: 'Right arm' };

  let overlay = null;
  let returnFocus = null;
  let st = null;   // { clientId, name, rows, ref, refUsed, pending, busy, error }

  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const myId = () => (typeof Auth !== 'undefined' && Auth.getUser ? Auth.getUser()?.id : null) || null;
  const toast = (msg, kind) => { if (typeof Dashboard !== 'undefined' && Dashboard.toast) Dashboard.toast(msg, kind); };
  const $ = (sel) => overlay.querySelector(sel);

  // Same limits the DB enforces (smallint 30..180, margin 3..30, max - margin >= 10). Returns an error string or ''.
  function validate(max, margin) {
    if (!Number.isInteger(max) || max < 30 || max > 180) return 'Enter a limit between 30 and 180 degrees.';
    if (!Number.isInteger(margin) || margin < 3 || margin > 30) return 'The amber margin must be between 3 and 30 degrees.';
    if (max - margin < 10) return 'The amber margin is too large for this limit: it must leave at least 10 degrees of green.';
    return '';
  }

  // 'none' = nothing to lift, 'direct' = a first limit, 'confirm' = changes or lifts an existing limit.
  function planSave(limits, side, action) {
    const existing = (limits || []).filter((l) => side === 'both' || l.side === side);
    if (action === 'lifted') return existing.length ? 'confirm' : 'none';
    return existing.length ? 'confirm' : 'direct';
  }

  function currentFor(rows) {
    const E = window.FormCheckEngine;
    return E && E.currentLimits ? E.currentLimits(rows) : null;
  }

  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay hidden';
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="ml-title" style="max-width:560px;width:92vw;max-height:90vh;overflow-y:auto">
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
      else if (a === 'preset') applyPreset();
      else if (a === 'save') requestSave('set');
      else if (a === 'lift') requestSave('lifted');
      else if (a === 'confirm') commit();
      else if (a === 'cancel') { if (st.busy) return; readForm(); st.pending = null; render(); }
      else if (a === 'retry') retryLoad();
      else if (a === 'ref') useRef(act.getAttribute('data-side'), Number(act.getAttribute('data-deg')));
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st && !overlay.classList.contains('hidden')) close(); });
  }

  function close() {
    overlay.classList.add('hidden'); st = null;
    if (returnFocus && returnFocus.focus) returnFocus.focus();
    returnFocus = null;
  }

  async function openCoach(clientId, name) {
    if (typeof Auth !== 'undefined' && Auth.getRole && Auth.getRole() === 'client') return;   // staff only; RLS blocks a client's write anyway
    ensureOverlay();
    returnFocus = document.activeElement;
    draft = { side: 'both', limit: '', margin: String(PRESET.margin), note: '' };   // nothing typed for another client carries over
    const s = st = { clientId, name: name || '', rows: [], ref: null, refUsed: false, pending: null, busy: false, error: '', loading: true, loadFailed: false };
    overlay.classList.remove('hidden');
    render();
    await Promise.all([loadRows(s), loadRef(s)]);
    if (st !== s) return;
    s.loading = false;
    render();
    const first = $('[data-ml-field="limit"]'); if (first) first.focus();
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
        .select('id, client_id, region, measure, side, action, max_angle_deg, margin_deg, note, source, set_by, set_at')
        .eq('client_id', s.clientId).is('exercise_key', null).eq('region', 'shoulder').eq('measure', MEASURE).order('set_at', { ascending: false }).limit(200);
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

  function render() {
    if (!st) return;
    $('#ml-title').textContent = st.name ? `Movement limits — ${st.name}` : 'Movement limits';
    const cur = currentFor(st.rows);
    const body = $('[data-ml="body"]');
    if (cur === null) { body.innerHTML = '<p class="empty-desc">The form-check module is not loaded. Reload the page and try again.</p>'; return; }

    const arm = (side) => {
      const l = cur.find((x) => x.side === side);
      return `<div style="display:flex;justify-content:space-between;align-items:center;gap:var(--sp-3);padding:var(--sp-2) 0">
        <span style="font-size:13px;color:var(--text-secondary)">${SIDE_LABEL[side]}</span>
        ${l ? `<span class="badge nc-tone--amber">Up to ${l.maxAngle}° · amber from ${l.maxAngle - l.margin}°</span>` : '<span class="badge nc-tone--gray">No limit</span>'}
      </div>`;
    };
    const sugg = st.ref ? `
      <div style="font-size:12px;color:var(--text-tertiary);margin:var(--sp-2) 0 var(--sp-3)">
        Latest assessment, shoulder flexion:
        ${typeof st.ref.left === 'number' ? `<button class="btn btn-ghost btn-xs" type="button" data-ml="ref" data-side="left" data-deg="${st.ref.left}">Use left ${st.ref.left}°</button>` : ''}
        ${typeof st.ref.right === 'number' ? `<button class="btn btn-ghost btn-xs" type="button" data-ml="ref" data-side="right" data-deg="${st.ref.right}">Use right ${st.ref.right}°</button>` : ''}
        <span style="display:block;margin-top:4px">A goniometer reading and a camera angle are not the same measurement. This only fills the form: you still choose and confirm the limit.</span>
      </div>` : '';
    const hist = st.rows.slice(0, 20).map((r) => `
      <div style="display:flex;justify-content:space-between;gap:var(--sp-3);padding:var(--sp-1) 0;font-size:12px;color:var(--text-secondary)">
        <span>${esc(fmtDate(r.set_at))} · ${r.action === 'lifted' ? 'Limit lifted' : `Up to ${r.max_angle_deg}°`} · ${esc(SIDE_LABEL[r.side] || r.side)}${r.note ? ` · “${esc(r.note)}”` : ''}</span>
        <span style="white-space:nowrap;color:var(--text-tertiary)">${r.set_by && r.set_by === myId() ? 'You' : 'Another staff member'}</span>
      </div>`).join('');

    body.innerHTML = `
      <p style="font-size:12px;color:var(--text-tertiary);margin:0 0 var(--sp-3)">
        Phone-camera angles are approximate. This is a form guide, not a clinical measurement. The limit and your note are shown to the client during Form Check.
      </p>
      ${st.error ? `<p role="alert" style="font-size:13px;color:var(--rose);margin:0 0 var(--sp-3)">${esc(st.error)}</p>` : ''}
      ${st.loadFailed && !st.loading ? '<div style="margin:0 0 var(--sp-3)"><button class="btn btn-ghost btn-xs" type="button" data-ml="retry">Try again</button></div>' : ''}
      <div>${arm('left')}${arm('right')}</div>
      ${st.loading ? '<p class="empty-desc">Loading…</p>' : ''}
      <div class="form-group" style="margin-top:var(--sp-4)">
        <label class="form-label" for="ml-side">Applies to</label>
        <select id="ml-side" class="form-input" data-ml-field="side">
          <option value="both">Both arms</option><option value="left">Left arm</option><option value="right">Right arm</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label" for="ml-limit">Shoulder limit (degrees, 30–180)</label>
        <input id="ml-limit" class="form-input" type="number" min="30" max="180" step="5" inputmode="numeric" data-ml-field="limit" placeholder="e.g. 140">
        <div style="margin-top:var(--sp-2)"><button class="btn btn-ghost btn-xs" type="button" data-ml="preset">Avoid overhead (${PRESET.limit}°)</button></div>
        ${sugg}
      </div>
      <div class="form-group">
        <label class="form-label" for="ml-margin">Amber margin (degrees below the limit, 3–30)</label>
        <input id="ml-margin" class="form-input" type="number" min="3" max="30" step="1" inputmode="numeric" value="${PRESET.margin}" data-ml-field="margin">
      </div>
      <div class="form-group">
        <label class="form-label" for="ml-note">Note for the client (optional)</label>
        <textarea id="ml-note" class="form-input" rows="2" maxlength="500" data-ml-field="note" placeholder="e.g. Keep presses below head height for now"></textarea>
      </div>
      <div data-ml="confirm-slot">${st.pending ? confirmPanel() : ''}</div>
      ${st.pending ? '' : `<div style="display:flex;gap:var(--sp-2);flex-wrap:wrap">
        <button class="btn btn-teal" type="button" data-ml="save" ${st.busy || st.loading || st.loadFailed ? 'disabled' : ''}>Save limit</button>
        <button class="btn btn-ghost" type="button" data-ml="lift" ${st.busy || st.loading || st.loadFailed ? 'disabled' : ''}>Lift limit</button>
      </div>`}
      <h4 style="margin:var(--sp-5) 0 var(--sp-2);font-size:13px">History</h4>
      ${hist || '<p class="empty-desc">No limits set for this client yet.</p>'}`;
    restoreForm();
    if (st.pending) {   // the confirm sits below the fold on a phone, and the old button that had focus is gone
      const btn = $('[data-ml="confirm"]');
      if (btn) { btn.scrollIntoView && btn.scrollIntoView({ block: 'center' }); btn.focus(); }
    }
  }

  // The form keeps what the coach typed across re-renders (the confirm step re-draws the dialog).
  let draft = { side: 'both', limit: '', margin: String(PRESET.margin), note: '' };
  function readForm() {
    draft = { side: $('[data-ml-field="side"]').value, limit: $('[data-ml-field="limit"]').value, margin: $('[data-ml-field="margin"]').value, note: $('[data-ml-field="note"]').value };
  }
  function restoreForm() {
    $('[data-ml-field="side"]').value = draft.side;
    $('[data-ml-field="limit"]').value = draft.limit;
    $('[data-ml-field="margin"]').value = draft.margin;
    $('[data-ml-field="note"]').value = draft.note;
  }

  function applyPreset() { readForm(); draft.limit = String(PRESET.limit); draft.margin = String(PRESET.margin); st.refUsed = false; restoreForm(); }
  function useRef(side, deg) {
    readForm(); draft.side = side; draft.limit = String(deg); st.refUsed = true; st.refValue = deg; restoreForm();
  }

  function describe(rows, side) {
    const cur = currentFor(rows) || [];
    const sides = side === 'both' ? ['left', 'right'] : [side];
    return sides.map((s) => { const l = cur.find((x) => x.side === s); return `${s} ${l ? l.maxAngle + '°' : 'no limit'}`; }).join(', ');
  }

  function confirmPanel() {
    const p = st.pending;
    const q = p.action === 'lifted'
      ? `Lift the shoulder limit (${describe(st.rows, p.side)})? The client's camera will stop marking a red zone for ${p.side === 'both' ? 'both arms' : 'the ' + p.side + ' arm'}.`
      : `Change the shoulder limit from ${describe(st.rows, p.side)} to ${p.max}°? The client's camera will use ${p.max}° as the red zone from now on (amber margin ${p.margin}°).`;
    return `<div class="card" style="margin-bottom:var(--sp-3)"><p style="margin:0 0 var(--sp-3);font-size:13px">${esc(q)}</p>
      <div style="display:flex;gap:var(--sp-2);flex-wrap:wrap">
        <button class="btn btn-teal" type="button" data-ml="confirm" ${st.busy ? 'disabled' : ''}>${p.action === 'lifted' ? 'Lift limit' : 'Confirm change'}</button>
        <button class="btn btn-ghost" type="button" data-ml="cancel" ${st.busy ? 'disabled' : ''}>Cancel</button></div></div>`;
  }

  function requestSave(action) {
    if (st.busy || st.loading || st.loadFailed) return;
    readForm();
    st.error = '';
    const side = draft.side;
    const margin = Number(draft.margin);
    const max = Number(draft.limit);
    const bad = action === 'set' ? validate(max, margin) : '';
    if (bad) { st.error = bad; return render(); }
    const plan = planSave(currentFor(st.rows), side, action);
    if (plan === 'none') { st.error = 'There is no limit to lift for that arm.'; return render(); }
    st.pending = { action, side, max: action === 'set' ? max : null, margin: action === 'set' ? margin : PRESET.margin };
    if (plan === 'direct') return commit();   // a first limit needs no confirm
    render();
  }

  async function commit() {
    const s = st;
    if (!s || !s.pending || s.busy) return;
    readForm();   // the note may have been edited while the confirm was open
    const p = s.pending;
    s.busy = true; render();
    const source = p.action === 'set' && s.refUsed && s.refValue === p.max ? 'assessment_reference' : 'coach';
    const row = { client_id: s.clientId, region: 'shoulder', measure: MEASURE, side: p.side, action: p.action, max_angle_deg: p.max, margin_deg: p.margin, note: draft.note.trim() || null, source };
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
      s.refUsed = false; draft.limit = ''; draft.note = ''; s.error = '';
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

  window.MovementLimits = { openCoach, loadMine, _internal: { validate, planSave } };
})();
