// ═══════════════════════════════════════════════════════════════
//  js/subscriptions.js
//  Coach Subscriptions page: list, filter, create, activate,
//  reactivate (grace/expired), delete, stat counters.
//
//  Joins:
//    public.subscriptions (raw rows)         — for full table info
//    public.v_client_subscription_state      — for effective_status,
//                                              grace_days_left, etc.
//
//  Reactivation goes through SubscriptionService (service holds the
//  single renewal path). UI never calls reactivate_subscription() directly.
// ═══════════════════════════════════════════════════════════════

const Subscriptions = (() => {

  let _filter = 'all';   // 'all' | 'active' | 'grace' | 'expired' | 'pending'
  let _rows   = [];      // last loaded raw row set, annotated with effective state

  // ── Load + render ───────────────────────────────────────────────
  async function loadAll(filter = _filter) {
    _filter = filter || 'all';
    _highlightFilter();

    const tbody = document.getElementById('subs-tbody');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:40px"><span class="spinner spinner-lg"></span></td></tr>`;

    // Parallel: raw rows + per-client effective states.
    const [rawRes, states] = await Promise.all([
      sb.from('subscriptions')
        .select('*, profiles!subscriptions_client_id_fkey(full_name, email)')
        .order('created_at', { ascending: false }),
      typeof SubscriptionService !== 'undefined'
        ? SubscriptionService.listAllStates()
        : Promise.resolve([]),
    ]);

    if (rawRes.error || !rawRes.data?.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-tertiary)">No subscriptions yet.</td></tr>`;
      _setStats({ active: 0, expiring: 0, grace: 0, expired: 0 });
      _rows = [];
      return;
    }

    // Index states by sub_id so every raw row carries its effective tag.
    const stateBySub = new Map();
    states.forEach(s => stateBySub.set(s.sub_id, s));

    _rows = rawRes.data.map(r => ({
      ...r,
      effective: stateBySub.get(r.id) || null,
    }));

    _render();
    _recalcStats();
  }

  function _filteredRows() {
    if (_filter === 'all') return _rows;
    return _rows.filter(r => (r.effective?.effective_status || 'none') === _filter);
  }

  function _render() {
    const tbody = document.getElementById('subs-tbody');
    if (!tbody) return;
    const rows = _filteredRows();
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:40px;color:var(--text-tertiary)">No subscriptions match this filter.</td></tr>`;
      return;
    }

    const today = new Date();
    tbody.innerHTML = rows.map(s => {
      const clientName = s.profiles?.full_name || s.profiles?.email || '–';
      const endDate    = new Date(s.end_date);
      const startDate  = new Date(s.start_date);
      const eff        = s.effective?.effective_status || 'none';
      const isPending  = eff === 'pending';
      const isGrace    = eff === 'grace';
      const isExpired  = eff === 'expired';
      const isActive   = eff === 'active';

      const totalDays = Math.max(1, (endDate - startDate) / 86400000);
      const daysDone  = Math.max(0, (today - startDate) / 86400000);
      const pct       = Math.min(100, Math.round((daysDone / totalDays) * 100));
      const daysLeft  = Math.max(0, Math.round((endDate - today) / 86400000));
      const graceLeft = s.effective?.grace_days_left ?? 0;

      const statusBadge = isExpired
        ? `<span class="badge badge-expired">Expired</span>`
        : isGrace
        ? `<span class="badge" style="background:rgba(244,63,94,0.12);color:#f43f5e;border:1px solid rgba(244,63,94,0.3)">Grace · ${graceLeft}d</span>`
        : isPending
        ? `<span class="badge badge-pending">Pending</span>`
        : (daysLeft <= 7 && isActive)
        ? `<span class="badge badge-pending badge-dot">Expiring · ${daysLeft}d</span>`
        : `<span class="badge badge-active badge-dot">Active · ${daysLeft}d</span>`;

      const progressColor = (isExpired || isGrace) ? 'danger'
        : (daysLeft <= 7 && isActive) ? 'danger' : '';

      const isAdmin = (typeof Auth !== 'undefined' && Auth.isAdmin && Auth.isAdmin());
      const isCoachOrAdmin = (typeof Auth !== 'undefined' && Auth.isAdminOrCoach && Auth.isAdminOrCoach());
      const reactivateBtn = (isExpired || isGrace)
        ? `<button class="btn btn-teal btn-xs" onclick="Subscriptions.reactivate('${_esc(s.client_id)}', ${parseInt(s.plan) || 3})">↺ Reactivate</button>`
        : '';

      return `
      <tr>
        <td>
          <div class="client-row-name">
            <div class="avatar avatar-sm">${(clientName || '?')[0].toUpperCase()}</div>
            <div class="client-row-info">
              <div class="name">${_esc(clientName)}</div>
            </div>
          </div>
        </td>
        <td data-label="Plan" style="font-weight:600">
          <div>${s.plan_name
            ? `<div>${_esc(s.plan_name)}</div><div style="font-size:11px;color:var(--text-tertiary);font-weight:400">${s.plan} months</div>`
            : `${s.plan} months`}</div>
        </td>
        <td data-label="Start" style="font-size:12px;color:var(--text-secondary)">${s.start_date}</td>
        <td data-label="End" style="font-size:12px;color:var(--text-secondary)">${s.end_date}</td>
        <td data-label="Status">${statusBadge}</td>
        <td data-label="Progress" style="min-width:130px">
          <div class="sub-progress-label">
            <span>${pct}% used</span>
            <span>${daysLeft}d left</span>
          </div>
          <div class="progress-bar">
            <div class="progress-fill ${progressColor}" style="width:${pct}%"></div>
          </div>
        </td>
        <td>
          <div class="sub-actions" style="display:flex;gap:6px;flex-wrap:wrap">
            ${(isPending && isAdmin) ? `<button class="btn btn-teal btn-xs" onclick="Subscriptions.activate('${_esc(s.id)}','${_esc(s.client_id)}','${_esc(s.plan)}','${_esc(s.start_date)}','${_esc(s.end_date)}')">Activate</button>` : ''}
            ${reactivateBtn}
            ${isCoachOrAdmin ? `<button class="btn btn-ghost btn-xs" onclick="Subscriptions.openEdit('${s.id}')" title="Edit label/plan/dates/status">✎ Edit</button>` : ''}
            ${isAdmin ? `
            ${isActive ? `<button class="btn btn-ghost btn-xs" onclick="Subscriptions.expireNow('${s.id}')" title="End this subscription now">⏸ End</button>` : ''}
            <button class="btn btn-rose btn-xs" onclick="Subscriptions.remove('${s.id}')" title="Delete record">✕</button>` : ''}
          </div>
        </td>
      </tr>`;
    }).join('');
  }

  function _recalcStats() {
    let active = 0, expiring = 0, grace = 0, expired = 0;
    const today = new Date();
    const in7   = new Date(); in7.setDate(in7.getDate() + 7);

    _rows.forEach(r => {
      const eff = r.effective?.effective_status || 'none';
      if (eff === 'active') {
        active++;
        const end = new Date(r.end_date);
        if (end <= in7) expiring++;
      } else if (eff === 'grace')   grace++;
      else if (eff === 'expired')   expired++;
    });

    _setStats({ active, expiring, grace, expired });
  }

  function _setStats({ active, expiring, grace, expired }) {
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    set('sub-stat-active',   active);
    set('sub-stat-expiring', expiring);
    set('sub-stat-grace',    grace);
    set('sub-stat-expired',  expired);
    // Mirror onto coach dashboard.
    set('stat-subs',     active);
    set('stat-expiring', expiring);
  }

  function _highlightFilter() {
    document.querySelectorAll('#subs-filter .subs-filter-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === _filter);
    });
  }

  // ── Public actions ──────────────────────────────────────────────
  function setFilter(filter) {
    _filter = filter || 'all';
    _highlightFilter();
    _render();
  }

  async function submit() {
    // Create goes through the SECURITY DEFINER create_client_subscription()
    // RPC, which authorizes admin OR the client's assigned coach in SQL. The
    // table stays admin-only for direct writes; coaches never write it directly.
    if (typeof SubscriptionService === 'undefined') {
      Dashboard.toast('SubscriptionService not loaded', 'error'); return;
    }
    const clientId = document.getElementById('sub-client')?.value;
    const planName = document.getElementById('sub-plan-name')?.value || '';
    const months   = parseInt(document.getElementById('sub-plan')?.value, 10);
    const start    = document.getElementById('sub-start')?.value;
    const end      = document.getElementById('sub-end')?.value;
    const activate = document.getElementById('sub-activate')?.value;
    const notes    = document.getElementById('sub-notes')?.value || '';

    if (!clientId || !start) {
      Dashboard.toast('Please select a client and a start date', 'error'); return;
    }
    if (!Number.isFinite(months) || months < 1 || months > 60) {
      Dashboard.toast('Plan must be 1–60 months', 'error'); return;
    }
    if (end && end <= start) {
      Dashboard.toast('End date must be after the start date', 'error'); return;
    }

    const status = activate === 'immediate' ? 'active' : 'pending';
    const btn = document.getElementById('sub-submit-btn');
    _setBtnLoading(btn);
    try {
      await SubscriptionService.createSubscription({
        clientId, planName, months, startDate: start,
        endDate: end || null, status, notes,
      });
      if (status === 'active') {
        await _sendEmail('subscription_activated', clientId, { plan: months, start, end });
      }
      Dashboard.toast('Subscription created!', 'success');
      Dashboard.closeModal('modal-add-subscription');
      const n = document.getElementById('sub-notes'); if (n) n.value = '';
      const pn = document.getElementById('sub-plan-name'); if (pn) pn.value = '';
      SubscriptionService?.clearCache?.(clientId);
      loadAll();
    } catch (e) {
      Dashboard.toast(e.message || 'Could not create subscription', 'error');
    } finally { _resetBtn(btn); }
  }

  async function activate(subId, clientId, plan, start, end) {
    // .select() keeps the outcome honest: an RLS-silenced 0-row update must not
    // produce a success toast (direct writes are admin-only).
    const { data, error } = await sb.from('subscriptions').update({ status: 'active' }).eq('id', subId).select('id');
    if (error) { Dashboard.toast(error.message, 'error'); return; }
    if (!data || !data.length) { Dashboard.toast('No permission to activate subscriptions', 'error'); return; }
    await _sendEmail('subscription_activated', clientId, { plan, start, end });
    Dashboard.toast('Subscription activated!', 'success');
    SubscriptionService?.clearCache?.(clientId);
    loadAll();
  }

  // Renewal delegated to SubscriptionService — single renewal path.
  async function reactivate(clientId, months = 3) {
    if (typeof SubscriptionService === 'undefined') {
      Dashboard.toast('SubscriptionService not loaded', 'error');
      return;
    }
    const ok = await Dashboard.askConfirm({
      title: 'Reactivate subscription',
      message: `This client will regain full access for ${months} more month${months === 1 ? '' : 's'}.`,
      confirmLabel: 'Reactivate',
    });
    if (!ok) return;
    try {
      await SubscriptionService.reactivate(clientId, { months });
      await _sendEmail('subscription_activated', clientId, {
        plan: months,
        start: new Date().toISOString().slice(0, 10),
      });
      Dashboard.toast('Subscription reactivated!', 'success');
      loadAll();
    } catch (e) {
      Dashboard.toast(e.message || 'Reactivation failed', 'error');
    }
  }

  async function remove(subId) {
    if (!confirm('Delete this subscription record?\n\nThe client loses this billing period from their history. This cannot be undone.')) return;
    // .select() makes the outcome honest: RLS silently deleting 0 rows must
    // never produce a success toast (admin-only write per subscriptions_admin_write).
    const { data, error } = await sb.from('subscriptions').delete().eq('id', subId).select('id');
    if (error) { Dashboard.toast(error.message, 'error'); return; }
    if (!data || !data.length) { Dashboard.toast('No permission to delete subscriptions', 'error'); return; }
    Dashboard.toast('Subscription deleted', 'info');
    SubscriptionService?.clearCache?.();
    loadAll();
  }

  // ── B5 — Edit subscription (admin-only; RLS enforces server-side) ──
  let _editSubId = null;

  function openEdit(subId) {
    const s = _rows.find((r) => r.id === subId);
    if (!s) { Dashboard.toast('Subscription not found — refresh and try again', 'error'); return; }
    _editSubId = subId;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v == null ? '' : v; };
    const who = document.getElementById('es-client');
    if (who) who.textContent = `Client: ${s.profiles?.full_name || s.profiles?.email || '—'}`;
    set('es-plan-name', s.plan_name || '');
    set('es-plan', s.plan); set('es-grace', s.grace_days ?? 7);
    set('es-start', s.start_date); set('es-end', s.end_date); set('es-status', s.status || 'active');
    set('es-notes', s.notes || '');
    // Only an admin may end (expire) access; coaches get active/pending only.
    // The RPC enforces this server-side too — this just matches the picker to it.
    const isAdmin = (typeof Auth !== 'undefined' && Auth.isAdmin && Auth.isAdmin());
    const expOpt = document.querySelector('#es-status option[value="expired"]');
    if (expOpt) { expOpt.hidden = !isAdmin; expOpt.disabled = !isAdmin; }
    document.getElementById('modal-edit-subscription')?.classList.remove('hidden');
  }

  async function submitEdit() {
    if (!_editSubId) return;
    // Edit goes through update_client_subscription() (admin OR assigned coach,
    // enforced in SQL). RPC errors surface honestly — no silent success.
    if (typeof SubscriptionService === 'undefined') {
      Dashboard.toast('SubscriptionService not loaded', 'error'); return;
    }
    const gv = (id) => document.getElementById(id)?.value ?? '';
    const planName = gv('es-plan-name');
    const plan  = parseInt(gv('es-plan'), 10);
    const grace = parseInt(gv('es-grace'), 10);
    const start = gv('es-start'), end = gv('es-end'), status = gv('es-status');
    const notes = gv('es-notes');
    if (!Number.isFinite(plan) || plan < 1 || plan > 60) { Dashboard.toast('Plan must be 1–60 months', 'error'); return; }
    if (!Number.isFinite(grace) || grace < 0 || grace > 60) { Dashboard.toast('Grace days must be 0–60', 'error'); return; }
    if (!start || !end || end <= start) { Dashboard.toast('End date must be after the start date', 'error'); return; }
    const btn = document.getElementById('es-submit-btn');
    _setBtnLoading(btn);
    try {
      await SubscriptionService.updateSubscription({
        subId: _editSubId, planName, months: plan, startDate: start,
        endDate: end, status, notes, graceDays: grace,
      });
      Dashboard.toast('Subscription updated', 'success');
      Dashboard.closeModal('modal-edit-subscription');
      _editSubId = null;
      SubscriptionService?.clearCache?.();
      loadAll();
    } catch (e) { Dashboard.toast(e.message || 'Update failed', 'error'); }
    finally { _resetBtn(btn); }
  }

  // End an active subscription immediately (admin). Status flip only — the
  // record and the client's history stay intact; the client drops to read-only
  // via the existing write-gate on next state refresh.
  async function expireNow(subId) {
    if (!confirm('End this subscription now?\n\nThe client keeps read access but can no longer log workouts until reactivated.')) return;
    const { data, error } = await sb.from('subscriptions')
      .update({ status: 'expired' }).eq('id', subId).select('id');
    if (error) { Dashboard.toast(error.message, 'error'); return; }
    if (!data || !data.length) { Dashboard.toast('No permission to end subscriptions', 'error'); return; }
    Dashboard.toast('Subscription ended', 'info');
    SubscriptionService?.clearCache?.();
    loadAll();
  }

  // ── Helpers ─────────────────────────────────────────────────────
  async function _sendEmail(type, clientId, extra = {}) {
    try {
      const token = (await sb.auth.getSession()).data.session?.access_token;
      await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body:    JSON.stringify({ type, client_id: clientId, ...extra }),
      });
    } catch (e) { console.warn('Email send error:', e?.message || String(e)); }
  }

  function _esc(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;')
      .replace(/>/g,'&gt;').replace(/'/g,'&#39;').replace(/"/g,'&quot;');
  }
  function _setBtnLoading(btn) {
    if (!btn) return;
    btn.dataset.orig = btn.innerHTML;
    btn.innerHTML = '<span class="spinner spinner-sm"></span>';
    btn.disabled = true;
  }
  function _resetBtn(btn) {
    if (!btn) return;
    btn.innerHTML = btn.dataset.orig || 'Create';
    btn.disabled = false;
  }

  // ── Wire filter UI on first render ──────────────────────────────
  function _wireFilter() {
    document.querySelectorAll('#subs-filter .subs-filter-btn').forEach(btn => {
      if (btn.dataset.wired) return;
      btn.dataset.wired = '1';
      btn.addEventListener('click', () => setFilter(btn.dataset.filter));
    });
    document.querySelectorAll('.stat-card[data-sub-filter]').forEach(card => {
      if (card.dataset.wired) return;
      card.dataset.wired = '1';
      card.addEventListener('click', () => setFilter(card.dataset.subFilter));
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _wireFilter);
  } else { _wireFilter(); }

  return { loadAll, submit, activate, reactivate, remove, setFilter, openEdit, submitEdit, expireNow };

})();

window.Subscriptions = Subscriptions;
