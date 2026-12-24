/* Client transfer requests.
   Client asks, both coaches approve, the current coach finishes. Admin is notified only.
   Every write is a database function; this file only draws state and calls them. */
window.Transfers = (() => {
  let _clientHost = null, _staffHost = null, _busy = false;

  const _esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const _open = (r) => r.status === 'pending' || r.status === 'approved';
  const _date = (d) => d ? new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';

  async function list() {
    const { data, error } = await sb.rpc('list_my_transfers');
    if (error) throw error;
    return data || [];
  }

  // Clients brought in by a finished transfer, for the "Referral" mark.
  async function referredClientIds() {
    try { return new Set((await list()).filter((r) => r.status === 'completed').map((r) => r.client_id)); }
    catch (_) { return new Set(); }
  }

  function _badge(status) {
    const [cls, label] = {
      pending:   ['badge-phase2', 'Waiting'],
      approved:  ['badge-active', 'Ready to finish'],
      completed: ['badge-active', 'Transferred'],
      declined:  ['badge-expired', 'Declined'],
      cancelled: ['badge-expired', 'Cancelled'],
    }[status] || ['badge-phase1', status];
    return `<span class="badge ${cls}">${_esc(label)}</span>`;
  }

  function _steps(r) {
    const step = (done, text) => `
      <li class="xfer-step${done ? ' is-done' : ''}"><span class="xfer-dot" aria-hidden="true">${done ? '✓' : ''}</span>
        <span>${_esc(text)}</span><span class="xfer-state">${done ? 'Approved' : 'Waiting'}</span></li>`;
    return `<ul class="xfer-steps">
      ${step(!!r.from_approved_at, `Current coach · ${r.from_name || '–'}`)}
      ${step(!!r.to_approved_at, `New coach · ${r.to_name || '–'}`)}
    </ul>`;
  }

  // ── Client ───────────────────────────────────────────────────
  async function renderClient(host) {
    _clientHost = host || _clientHost;
    const el = _clientHost;
    if (!el) return;
    const label = el.previousElementSibling;
    const hide = () => { el.innerHTML = ''; if (label) label.hidden = true; };
    if (!Auth.getProfile()?.assigned_coach) return hide();

    let rows, coaches;
    try {
      const [r, c] = await Promise.all([list(), sb.rpc('list_transfer_coaches')]);
      if (c.error) throw c.error;
      rows = r; coaches = c.data || [];
    } catch (_) { return hide(); }

    const open = rows.find(_open);
    if (label) label.hidden = false;
    if (open) {
      el.innerHTML = `
        <div class="xfer-panel">
          <div class="xfer-head"><strong>Move to ${_esc(open.to_name)}</strong>${_badge(open.status)}</div>
          ${_steps(open)}
          <p class="xfer-note">${open.status === 'approved'
            ? `Both coaches approved. ${_esc(open.from_name)} will finish the transfer.`
            : 'Nothing moves until both coaches approve.'}</p>
          <button type="button" class="btn btn-ghost xfer-wide" data-xfer="cancel" data-id="${open.id}">Cancel request</button>
        </div>`;
    } else {
      const last = rows[0];
      el.innerHTML = `
        <form class="xfer-panel" data-xfer-form>
          ${last && last.status === 'declined'
            ? `<p class="xfer-note">Your request to move to ${_esc(last.to_name)} was declined on ${_date(last.closed_at)}.</p>` : ''}
          <label class="form-label" for="xfer-coach">New coach</label>
          <select id="xfer-coach" class="form-input" required>
            <option value="">Select a coach</option>
            ${coaches.map((c) => `<option value="${c.id}">${_esc(c.full_name)}</option>`).join('')}
          </select>
          <label class="form-label" for="xfer-by">Who recommended them? (optional)</label>
          <input id="xfer-by" class="form-input" maxlength="80" autocomplete="off">
          <p class="xfer-note">Your current coach and the new coach must both approve. Your records then move with you.</p>
          <button type="submit" class="btn btn-primary xfer-wide">Send transfer request</button>
        </form>`;
    }
    _wire(el);
  }

  // ── Coach / admin ────────────────────────────────────────────
  async function renderStaff(host) {
    _staffHost = host || _staffHost;
    const el = _staffHost;
    if (!el) return;
    let rows;
    try { rows = await list(); } catch (_) { el.innerHTML = ''; return; }

    const uid = Auth.getUser()?.id;
    const shown = [...rows.filter(_open), ...rows.filter((r) => !_open(r)).slice(0, 4)];
    el.innerHTML = `
      <div class="comm-section-header"><h3 class="comm-section-title">Client transfers</h3></div>
      <div class="card xfer-card">
        ${shown.length ? shown.map((r) => _staffRow(r, uid)).join('')
          : '<div class="empty-state" style="padding:24px"><div class="empty-title">No transfer requests</div></div>'}
      </div>`;
    _wire(el);
  }

  function _staffRow(r, uid) {
    const isFrom = r.from_coach_id === uid, isTo = r.to_coach_id === uid;
    const mine = (isFrom && !r.from_approved_at) || (isTo && !r.to_approved_at);
    let actions = '';
    if (_open(r) && mine) {
      actions += `<button class="btn btn-teal" data-xfer="approve" data-id="${r.id}">Approve</button>
                  <button class="btn btn-ghost" data-xfer="decline" data-id="${r.id}">Decline</button>`;
    } else if (_open(r) && (isFrom || isTo) && r.status === 'pending') {
      actions += `<button class="btn btn-ghost" data-xfer="decline" data-id="${r.id}">Withdraw approval</button>`;
    }
    if (_open(r) && isFrom) {
      actions += `<button class="btn btn-primary" data-xfer="finish" data-id="${r.id}" data-name="${_esc(r.client_name)}"
        data-to="${_esc(r.to_name)}" ${r.status === 'approved' ? '' : 'disabled title="Both coaches must approve first"'}>Finish transfer</button>`;
    }
    return `
      <div class="referral-card">
        <div class="referral-card-top">
          <div>
            <div class="referral-card-name">${_esc(r.client_name)}</div>
            <div class="referral-card-meta">${_esc(r.from_name)} → ${_esc(r.to_name)} · ${_date(r.created_at)}${
              r.recommended_by ? ` · Recommended by ${_esc(r.recommended_by)}` : ''}</div>
          </div>
          ${_badge(r.status)}
        </div>
        ${_open(r) ? _steps(r) : ''}
        ${actions ? `<div class="xfer-actions">${actions}</div>` : ''}
      </div>`;
  }

  // ── Actions ──────────────────────────────────────────────────
  function _wire(el) {
    if (el.dataset.xferWired) return;
    el.dataset.xferWired = '1';
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-xfer]');
      if (!b) return;
      const { xfer, id, name, to } = b.dataset;
      if (xfer === 'approve') return _call('decide_client_transfer', { p_id: id, p_approve: true }, 'Approved', b);
      if (xfer === 'decline' && confirm('Decline this transfer? The client will have to send a new request.'))
        return _call('decide_client_transfer', { p_id: id, p_approve: false }, 'Declined', b);
      if (xfer === 'cancel' && confirm('Cancel your transfer request?'))
        return _call('cancel_client_transfer', { p_id: id }, 'Request cancelled', b);
      if (xfer === 'finish' && confirm(`Move ${name} and all of their records to ${to}? You will lose access, and you cannot undo this.`))
        return _call('finish_client_transfer', { p_id: id }, 'Transfer finished', b);
    });
    el.addEventListener('submit', (e) => {
      if (!e.target.matches('[data-xfer-form]')) return;
      e.preventDefault();
      _call('request_client_transfer', {
        p_to_coach: e.target.querySelector('#xfer-coach').value,
        p_recommended_by: e.target.querySelector('#xfer-by').value,
      }, 'Request sent', e.target.querySelector('[type=submit]'));
    });
  }

  async function _call(fn, args, done, button) {
    if (_busy) return;
    _busy = true; button.disabled = true;
    try {
      const { error } = await sb.rpc(fn, args);
      if (error) throw error;
      Dashboard.toast(done, 'success');
    } catch (e) {
      Dashboard.toast(e.message, 'error');
    } finally {
      _busy = false;
      // Redraw whichever view is on screen: the request may have changed under us.
      if (_clientHost?.isConnected) renderClient();
      if (_staffHost?.isConnected) renderStaff();
    }
  }

  return { list, referredClientIds, renderClient, renderStaff };
})();
