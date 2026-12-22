// ═══════════════════════════════════════════════════════════════
//  js/dashboard.js
//  Handles: app shell rendering, navigation, stat cards,
//           recent sessions, program generation + output,
//           toast, modal helpers, celebration overlay.
// ═══════════════════════════════════════════════════════════════

const Dashboard = (() => {

  // In-memory PDF handoff between Generate and Export buttons (per-tab).
  let _lastBundle = null;
  let _selectedProgramClientId = null;
  let _sprintView = null;
  let _sprintMountRevision = 0;

  async function refreshSprintView() {
    const revision = ++_sprintMountRevision;
    _sprintView?.dispose();
    _sprintView = null;
    if (!Auth.isAdminOrCoach()) return;
    const twin = document.querySelector('#section-athletic-movement-twin.active');
    const record = document.querySelector('#section-new-session.active #tab-sprint.active');
    const container = twin?.querySelector('#twin-sprint-view') || record;
    if (!container) return;
    const pickerId = twin ? 'twin-athlete-select' : 'ns-client-select';
    container.textContent = 'Loading sprint view...';
    try {
      const { mountSprintView } = await window.loadSprintView();
      if (revision !== _sprintMountRevision) return;
      _sprintView = mountSprintView(container, { clientId: document.getElementById(pickerId).value });
    } catch (error) {
      if (revision !== _sprintMountRevision) return;
      console.error('[Dashboard] sprint view unavailable:', error);
      container.textContent = 'Sprint view could not be loaded. Please reopen this view to retry.';
    }
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])
  );

  // ═══════════════════════════════════════════════════════════
  //  SHELL / SIDEBAR
  // ═══════════════════════════════════════════════════════════

  function initShell() {
    const p = Auth.getProfile();
    const role = Auth.getRole();

    // Role-exclusive shell class — set deterministically from the role BEFORE
    // any section renders. This (a) removes the boot flash where a client
    // briefly rendered the coach shell because `nc-client` was only added
    // afterwards by the optional ClientShell.init(), and (b) no longer depends
    // on that module loading. Mutually exclusive, so a stale class from a prior
    // state can never leak the wrong shell. CSS keys off `nc-client`; the
    // `nc-coach`/`nc-admin` hooks are inert today (no rule targets them).
    document.body.classList.remove('nc-client', 'nc-coach', 'nc-admin');
    document.body.classList.add(
      role === 'client' ? 'nc-client' : role === 'admin' ? 'nc-admin' : 'nc-coach'
    );

    // Desktop rail: it expands on :hover or :focus-within. A mouse click leaves focus on the clicked item, so :focus-within kept the
    // drawer open after the pointer had left. Release focus after a pointer click; a keyboard activation (click detail 0) keeps it,
    // so Tab and Enter users still get the expanded drawer.
    const railEl = document.getElementById('sidebar');
    if (railEl && !railEl.dataset.railBlur) {
      railEl.dataset.railBlur = '1';
      railEl.addEventListener('click', (e) => {
        if (e.detail === 0) return;
        const item = e.target.closest('.nav-item, .nc-service-btn');
        if (item) item.blur();
      });
    }

    // Wordmark
    document.getElementById('sb-avatar-char').textContent = (p?.full_name || p?.email || '?')[0].toUpperCase();
    document.getElementById('sb-user-name').textContent = p?.full_name || p?.email || '–';
    document.getElementById('sb-user-role').textContent = _roleLabel(role);

    // Dashboard welcome header (Phase G) — "Welcome back, <name>" with an
    // intelligent text reveal; the eyebrow carries the time-of-day + date.
    const now = new Date();
    const hour = now.getHours();
    const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const firstName = (p?.full_name || '').split(' ')[0] || 'Coach';
    const greetEl = document.getElementById('nc-dashboard-greeting');
    if (greetEl) {
      greetEl.textContent = `Welcome back, ${firstName}`;
      _revealText(greetEl);
    }
    const ctxEl = document.getElementById('nc-dash-context');
    if (ctxEl) {
      const dateStr = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
      ctxEl.textContent = `${greet} · ${dateStr}`;
    }

    // Role-based nav visibility.
    // NOTE: nav items carry BOTH a role class and `rehab-only`, and the
    // service-switcher rule `body.service-rehab .rehab-only { display: flex
    // !important }` (neucore-premium.css) OVERRIDES a plain inline `display:none`
    // — which was silently leaking wrong-role items (a coach seeing client/admin
    // nav, a client seeing coach nav). So HIDE with an inline `!important`
    // (inline important wins over an external important), and SHOW by removing
    // the inline rule so the service rule governs (matches the old `display=''`).
    const setRoleVisibility = (selector, visible) => {
      document.querySelectorAll(selector).forEach(el => {
        if (visible) el.style.removeProperty('display');
        else el.style.setProperty('display', 'none', 'important');
      });
    };
    setRoleVisibility('.role-coach-admin', Auth.isAdminOrCoach());
    setRoleVisibility('.role-admin-only', Auth.isAdmin());
    // Phase 3 — clients only see "My Graph"; coaches/admins use the Graph Builder
    setRoleVisibility('.role-client-only', Auth.getRole() === 'client');

    // Update Service Switcher label for coaches
    const switcherAthleticBtn = document.getElementById('switcher-athletic');
    if (switcherAthleticBtn) {
      if (Auth.getRole() === 'coach') {
        switcherAthleticBtn.innerHTML = 'Performance 🔒';
      } else {
        switcherAthleticBtn.innerHTML = 'Performance';
      }
    }

    // Admin email
    const adminEmailEl = document.getElementById('admin-email-display');
    if (adminEmailEl) adminEmailEl.textContent = p?.email || '–';

    // Populate topbar profile details (Phase R1G)
    const topbarAvatar = document.getElementById('topbar-avatar-char');
    if (topbarAvatar) topbarAvatar.textContent = (p?.full_name || p?.email || '?')[0].toUpperCase();
    const topbarName = document.getElementById('topbar-user-name');
    if (topbarName) topbarName.textContent = (p?.full_name || p?.email || 'Coach').split(' ')[0];

    if (role === 'client') {
      const tbUser = document.querySelector('.nc-topbar-user');
      if (tbUser) tbUser.setAttribute('onclick', "Dashboard.showSection('client-settings')");
      if (topbarName) topbarName.textContent = (p?.full_name || p?.email || 'Client').split(' ')[0];
    }

    loadDashboardStats();
    _populateClientSelects();
    setService('rehab');
  }

  function setService(service) {
    const validServices = ['rehab', 'athletic'];
    if (!validServices.includes(service)) service = 'rehab';

    // Gate Athletic Performance for non-admins
    if (service === 'athletic' && Auth.getRole() !== 'admin') {
      openModal('modal-athletic-locked');
      // Reset active button state to Rehab
      const rehabBtn = document.getElementById('switcher-rehab');
      const athleticBtn = document.getElementById('switcher-athletic');
      if (rehabBtn) rehabBtn.classList.add('active');
      if (athleticBtn) athleticBtn.classList.remove('active');
      document.body.classList.remove('service-athletic');
      document.body.classList.add('service-rehab');
      return false;
    }

    document.body.classList.remove('service-rehab', 'service-athletic');
    document.body.classList.add('service-' + service);

    document.querySelectorAll('.nc-service-btn').forEach(btn => {
      btn.classList.remove('active');
    });
    const activeBtn = document.getElementById('switcher-' + service);
    if (activeBtn) activeBtn.classList.add('active');

    if (service === 'athletic') {
      showSection('athletic-dashboard');
    } else {
      showSection('dashboard');
    }
  }

  function _roleLabel(role) {
    return { admin: '⬡ Admin', coach: '◉ Coach', client: '◌ Client' }[role] || role;
  }

  // ═══════════════════════════════════════════════════════════
  //  NAVIGATION
  // ═══════════════════════════════════════════════════════════

  // Role-routing safety (Phase 1). RLS already blocks the *data* a wrong
  // role could request; these allow-lists stop the wrong *shell* from
  // rendering at all — a client who manually calls showSection('clients')
  // (stale deep-link, old nav path, console) is bounced home instead of
  // landing on an empty/broken coach screen. Source of truth mirrors the
  // nav role-classes in app.html. Coaches/admins are unaffected.
  const CLIENT_SAFE_SECTIONS = new Set([
    'dashboard', 'client-dashboard',
    'client-train', 'client-progress', 'client-coach', 'client-settings',
    'my-graph', 'nutrition-plan', 'case-studies', 'community', 'services',
    'daily-routine',                 // clients keep their own check-in page (the section already mounts the client tracker)
  ]);
  const ADMIN_ONLY_SECTIONS = new Set(['coaches', 'admin-business', 'settings']);
  const ATHLETIC_SECTIONS = new Set([
    'athletic-dashboard',
    'athlete-story-intake',
    'athletic-movement-assessment',
    'athletic-movement-twin',
    'athlete-profile',
    'movement-deficit-profile',
    'athletic-program-design',
    'periodization-calendar',
    'performance-reports',
    'ml-insights'
  ]);

  function showSection(id) {
    if (typeof Auth !== 'undefined' && Auth.getRole?.() === 'client' && typeof WorkoutSession !== 'undefined' && WorkoutSession.checkStaleSessions) {
      if (id === 'dashboard' || id === 'client-train') {
        WorkoutSession.checkStaleSessions();
      }
    }
    // BUG 3 — capture the section we're leaving so we can tear down its
    // Community realtime subscriptions (below) instead of letting them linger.
    const _leavingSection = document.querySelector('.section.active')?.id || null;
    // Phase 1 guard — keep each role inside the sections it may use.
    const _role = (typeof Auth !== 'undefined' && Auth.getRole) ? Auth.getRole() : 'client';
    if (ATHLETIC_SECTIONS.has(id) && _role !== 'admin') {
      if (_role === 'client') {
        id = 'dashboard';
      } else {
        id = 'dashboard';
        openModal('modal-athletic-locked');
      }
    } else if (_role === 'client' && !CLIENT_SAFE_SECTIONS.has(id)) {
      id = 'dashboard';                          // client → own home
    } else if (_role !== 'admin' && ADMIN_ONLY_SECTIONS.has(id)) {
      id = 'dashboard';                          // coach → coach home (admin-only blocked)
    }

    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

    // Role-aware Home: the same #nav-dashboard activates the new client
    // dashboard for role=client, the existing coach dashboard for the rest.
    const isClient    = (typeof Auth !== 'undefined' && Auth.getRole?.() === 'client');
    const sectionId   = (id === 'dashboard' && isClient) ? 'client-dashboard' : id;

    const section = document.getElementById('section-' + sectionId);
    const navItem = document.getElementById(isClient && id === 'daily-routine' ? 'nav-client-routine' : 'nav-' + id);
    if (section) section.classList.add('active');
    if (navItem)  navItem.classList.add('active');

    // Update client desktop navigation active states
    document.querySelectorAll('.nc-desktop-nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === id || (id === 'client-dashboard' && btn.dataset.tab === 'dashboard'));
    });

    // Lazy-load section data
    const loaders = {
      'clients':          () => Clients.loadAll(),
      'subscriptions':    () => Subscriptions.loadAll(),
      'billing':          () => (typeof Billing !== 'undefined' && Billing.render?.()),
      'coach-profile':    () => (typeof CoachProfile !== 'undefined' && CoachProfile.render?.()),
      'coaches':          () => Clients.loadCoaches(),
      'admin-business':   () => (typeof AdminBusiness !== 'undefined' && AdminBusiness.load()),
      'dashboard':        () => {
                            // Clients land on the new Client Dashboard;
                            // coaches/admins keep the existing stats page.
                            if (isClient && typeof ClientDashboard !== 'undefined') {
                              ClientDashboard.render?.();
                            } else {
                              loadDashboardStats();
                            }
                          },
      'nutrition-plan':   () => { /* Phase A stub — static HTML only */ },
      'programs':         () => renderProgramsList(),
      'exercise-library': () => Clients.loadExercises?.(),
      // ── Appointments (coach/admin) — internal scheduling V1 ──
      'appointments':     () => {
                            if (typeof Appointments === 'undefined') return;
                            Appointments.mountCoachView(document.getElementById('appointments-root'));
                          },
      // ── NeuCore Intelligence (Task 5 + Phase B) ───────────
      'services':         () => { /* static content */ },
      'gait':             () => { /* placeholder — wired in future phase */ },
      'case-studies':     () => (typeof PlatformExtras !== 'undefined' && PlatformExtras.initCaseStudiesCarousel?.()),
      'analytics':        () => (typeof Charts !== 'undefined' && Charts.renderDashboardAnalytics?.()),
      // ── Community (everyone) — role-aware sub-tabs; renders the correct
      //    default panel on open so the first view is never blank (CX2). ──
      'community':        () => (typeof CommunityUI !== 'undefined' && CommunityUI.initCommunitySection?.()),
      // ── Phase 3 — Reactive Graph ───────────────────────────
      // graph builder now lives as the tab-graph panel inside New Session
      'my-graph':         () => (typeof RPMGraphViewer  !== 'undefined' && RPMGraphViewer.init?.()),
      // ── Phase 4 — Approval queue (RPM phases + case-study moderation) ──
      'rpm-approvals':    () => {
                            if (typeof RPMApproval !== 'undefined') RPMApproval.init?.();
                            if (typeof CommunityUI !== 'undefined') CommunityUI.renderCaseApprovals?.();
                          },
      // ── Daily Routine — role-aware (client tracker / coach dashboard) ──
      'daily-routine':    () => _mountDailyRoutineSection(),
      // ── Recovery Journey redesign — client Train + Progress (client-only).
      //    Shared by the mobile tab bar (clientShell) and the desktop client
      //    sidebar items. Coaches/admins never navigate to these sections.
      'client-train':     () => (typeof ClientTrain !== 'undefined'
                                 && ClientTrain.render && ClientTrain.render('#client-train-root')),
      'client-progress':  () => {
                            if (typeof ClientProgress === 'undefined' || !ClientProgress.render) return;
                            // Optional deep-link from More → Recovery (open a panel).
                            const open = window._cpOpen || null;
                            window._cpOpen = null;
                            ClientProgress.render('#client-progress-root', { open });
                          },
      'client-coach':     () => (typeof ClientCoach !== 'undefined'
                                 && ClientCoach.render && ClientCoach.render('#client-coach-root')),
      // ── Workout History (coach) — WorkoutSession.mountCoachView ──
      'workout-history':  () => {
                            if (typeof WorkoutSession === 'undefined') return;
                            const host = document.getElementById('workout-history-root');
                            const preselect = window._wsPreselectClient || null;
                            window._wsPreselectClient = null;
                            WorkoutSession.mountCoachView(host, { preselectClientId: preselect });
                          },
      // ── Client Settings (client-only) — change password + view sub state ──
      'client-settings':  () => _renderClientSettings(),
      // ── Progression (coach) — 4-score overview + per-client detail ──
      'progression':      () => {
                            if (typeof Progression === 'undefined') return;
                            const host = document.getElementById('progression-root');
                            Progression.mountCoachOverview(host);
                          },
      // ── Notifications inbox (everyone) + coach Alt-Exercise inbox ──
      'notifications':    () => {
                            const inboxHost = document.getElementById('notifications-root');
                            const altHost   = document.getElementById('alt-requests-root');
                            if (typeof Notifications !== 'undefined') {
                              Notifications.mountInbox(inboxHost);
                            }
                            if (typeof AltExercise !== 'undefined' && Auth.isAdminOrCoach?.()) {
                              // Optional deep-link preselect via notification link_params.
                              const p = window._notifParams || {};
                              window._notifParams = null;
                              AltExercise.mountInbox(altHost, {
                                preselectClientId: p.client_id || null,
                              });
                            } else if (altHost) {
                              altHost.innerHTML = '';
                            }
                          },
      'athletic-dashboard': () => {
                            if (typeof AthleticService !== 'undefined') {
                              AthleticService.populateAthleteSelects();
                              AthleticService.loadDashboard();
                            }
                          },
      'athlete-story-intake': () => {
                            if (typeof AthleticService !== 'undefined') {
                              AthleticService.populateAthleteSelects();
                              AthleticService.loadStoryIntake();
                            }
                          },
      'athletic-movement-assessment': () => {
                            if (typeof AthleticService !== 'undefined') {
                              AthleticService.populateAthleteSelects();
                              AthleticService.loadMovementAssessment();
                            }
                          },
      'athlete-profile': () => {
                            if (typeof AthleticService !== 'undefined') {
                              AthleticService.populateAthleteSelects();
                              AthleticService.loadAthleteProfile();
                            }
                          },
      'athletic-movement-twin': () => AthleticService.populateAthleteSelects(),
    };
    // BUG 3 — leaving Community: drop its realtime channels so they don't
    // linger or double-deliver if the section is re-opened.
    if (_leavingSection === 'section-community' && id !== 'community'
        && typeof CommunityUI !== 'undefined') {
      CommunityUI.teardown?.();
    }
    loaders[id]?.();
    refreshSprintView();
  }

  // Client Settings — populated each visit so subscription state is fresh.
  function _renderClientSettings() {
    const profile = (typeof Auth !== 'undefined' && Auth.getProfile) ? Auth.getProfile() : null;
    const setText = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    setText('cs-email-display', profile?.email || '–');
    setText('cs-name-display',  profile?.full_name || '–');

    const state = (typeof Auth !== 'undefined' && Auth.getSubscriptionState)
      ? Auth.getSubscriptionState() : null;
    const host  = document.getElementById('cs-sub-state');
    if (!host) return;

    if (!state || state.effective_status === 'none') {
      host.innerHTML = `<div class="empty-state" style="padding:16px 0">
        <div class="empty-title" style="font-size:14px">No subscription on file</div>
        <p class="empty-desc">Contact your coach to set up access.</p>
      </div>`;
      return;
    }
    const pill = (typeof SubscriptionService !== 'undefined')
      ? SubscriptionService.formatPill(state)
      : { label: state.effective_status, tone: 'gray' };
    const toneClass = { teal: 'nc-tone--teal', amber: 'nc-tone--amber', rose: 'nc-tone--rose', gray: 'nc-tone--gray' };
    host.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
        <span class="nc-tone ${toneClass[pill.tone] || toneClass.gray}" style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;
                     font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase">
          <span style="width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.7"></span>
          ${pill.label}
        </span>
      </div>
      <div style="font-size:12px;color:var(--text-secondary);line-height:1.7">
        <div><b style="color:var(--text-primary)">Plan:</b> ${state.plan ? state.plan + ' months' : '—'}</div>
        <div><b style="color:var(--text-primary)">Start:</b> ${state.start_date || '—'}</div>
        <div><b style="color:var(--text-primary)">Ends:</b> ${state.end_date || '—'}</div>
        ${state.effective_status === 'grace' ? `
          <div style="color:var(--rose)"><b>Grace until:</b> ${state.grace_until || '—'} (${state.grace_days_left} day(s) left)</div>` : ''}
        ${state.effective_status === 'active' && state.days_remaining != null ? `
          <div><b style="color:var(--text-primary)">Days remaining:</b> ${state.days_remaining}</div>` : ''}
      </div>`;
  }

  // Populate the coach Progress Charts client picker. Called once after
  // _showApp; silently no-ops for clients/admins-without-clients.
  async function populateProgressClientSelect() {
    const sel = document.getElementById('progress-client-select');
    if (!sel) return;
    if (typeof Auth === 'undefined' || !Auth.isAdminOrCoach || !Auth.isAdminOrCoach()) return;
    let q = sb.from('profiles').select('id, full_name, email')
      .eq('role', 'client').order('full_name');
    if (Auth.isCoach && Auth.isCoach()) q = q.eq('assigned_coach', Auth.getUser()?.id);
    const { data } = await q;
    if (!data?.length) return;
    // Keep the placeholder option, append clients.
    const placeholder = sel.options[0];
    sel.innerHTML = '';
    if (placeholder) sel.appendChild(placeholder);
    data.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.full_name || c.email;
      sel.appendChild(opt);
    });
  }

  // Daily Routine section — clients get the check-off tracker, coaches/admins
  // get the adherence dashboard.
  function _mountDailyRoutineSection() {
    const host = document.getElementById('daily-routine-host');
    const sub  = document.getElementById('daily-routine-sub');
    if (!host || typeof DailyRoutine === 'undefined') return;
    let isCoach = false;
    try { isCoach = Auth.isAdminOrCoach && Auth.isAdminOrCoach(); } catch {}
    if (isCoach) {
      if (sub) sub.textContent = 'Track how consistently your clients complete their daily routine.';
      DailyRoutine.mountCoachView(host);
    } else {
      if (sub) sub.textContent = 'Move. Breathe. Reset. — your check-ins are shared with your coach.';
      // Read-only when the subscription has lapsed: the routine stays viewable but check-ins are disabled (this guard used to live on the Train page).
      const subState = (typeof Auth !== 'undefined' && Auth.getSubscriptionState) ? Auth.getSubscriptionState() : null;
      const canWrite = (typeof SubscriptionService !== 'undefined' && SubscriptionService.canWrite)
        ? SubscriptionService.canWrite(subState) : true;
      DailyRoutine.mountTracker(host, { clientId: Auth.getUser?.()?.id, readOnly: !canWrite });
    }
  }

  // Tab switching (in-page tabs)
  function initTabs(containerSelector) {
    const rows = document.querySelectorAll(`${containerSelector} .tab-row`);
    rows.forEach(row => {
      row.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          row.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          const target = btn.dataset.tab;
          const panels = row.parentElement.querySelectorAll('.tab-panel');
          panels.forEach(p => p.classList.remove('active'));
          const targetPanel = document.getElementById(target);
          if (targetPanel) targetPanel.classList.add('active');
          // Refresh Generate-tab's active-session chip whenever it opens.
          if (target === 'tab-generate') _refreshActiveSessionChip();
          if (row.id === 'session-tabs') refreshSprintView();
        });
      });
    });
  }

  // ───────────────────────────────────────────────────────────
  // Active-session chip on the Generate tab — shows the client
  // currently selected in Client Info. Replaces the legacy
  // ns-save-client dropdown so Generate has no client picker of its own.
  // ───────────────────────────────────────────────────────────
  function _activeSessionClient() {
    const sel  = document.getElementById('ns-client-select');
    const id   = sel?.value || null;
    const name = (sel && sel.selectedIndex > 0) ? sel.options[sel.selectedIndex].textContent.trim() : '';
    return { id, name };
  }

  function _refreshActiveSessionChip() {
    const host = document.getElementById('gen-active-session');
    if (!host) return;
    const { id, name } = _activeSessionClient();
    if (!id) {
      host.innerHTML = `
        <div style="color:var(--rose-700);font-weight:500;margin-bottom:6px">⚠ No active client session.</div>
        <div style="color:var(--text-secondary);font-size:12px;margin-bottom:10px">
          Please start a client session first.
        </div>
        <button type="button" class="btn btn-ghost btn-sm" onclick="Dashboard.openClientInfoTab()">
          → Go to Client Info
        </button>`;
      return;
    }
    const initials = (name || '?').split(/\s+/).map(w => w[0]).join('').slice(0,2).toUpperCase();
    host.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px">
        <span style="
          display:inline-flex;align-items:center;justify-content:center;
          width:34px;height:34px;border-radius:50%;
          background:linear-gradient(135deg,#14B8A6,#67E8F9);color:#07111A;
          font-weight:600;font-size:13px;">${esc(initials)}</span>
        <div>
          <div style="font-size:14px;font-weight:500;color:var(--text-primary)">${esc(name || 'Selected client')}</div>
          <div style="font-size:11px;color:var(--text-tertiary);font-family:ui-monospace,monospace">${id.slice(0, 8)}…</div>
        </div>
      </div>`;
  }

  function openClientInfoTab() {
    // Switch the in-page tabs back to Client Info
    const btn = document.querySelector('[data-tab="tab-info"]');
    btn?.click();
  }

  // ═══════════════════════════════════════════════════════════
  //  DASHBOARD STATS
  // ═══════════════════════════════════════════════════════════

  async function loadDashboardStats() {
    const role = Auth.getRole();

    if (Auth.isAdminOrCoach()) {
      const me = Auth.getUser()?.id;
      const coachScope = Auth.isCoach();

      // KPI · Clients (coach = assigned roster, admin = all)
      let cq = sb.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'client');
      if (coachScope && me) cq = cq.eq('assigned_coach', me);
      const { count: clientCount } = await cq;
      _setStat('stat-clients', clientCount ?? 0);

      // KPI · Active Programs (published; RLS scopes to the coach's clients)
      const { count: programCount } = await sb.from('client_programs')
        .select('*', { count: 'exact', head: true }).eq('published', true);
      _setStat('stat-programs', programCount ?? 0);

      // KPI · Assessments (movement evaluations; coach = mine, admin = all)
      let aq = sb.from('assessments').select('*', { count: 'exact', head: true });
      if (coachScope && me) aq = aq.eq('coach_id', me);
      const { count: assessCount } = await aq;
      _setStat('stat-assessments', assessCount ?? 0);

      // Intelligence rail + KPI · Recovery Alerts (reuses the S5 pulse panel)
      await _renderBusinessGrowth();
      _renderRecoveryCenter();
    }

    // ── Reliability Sweep / Priority A ─────────────────────────────
    //  Sessions count + Recent Sessions now read from the `sessions`
    //  DB table (not localStorage `_sessions`). For coaches we scope
    //  to coach_id = me; admins see all. Filtering is client-side
    //  because the live `sessions` RLS policy "Coaches read all
    //  sessions" is permissive across coaches — that's a separate
    //  multi-tenant leak logged in RELIABILITY_SWEEP_ARCHITECTURE.md
    //  §9 to fix in a future RLS-tightening pass.
    if (Auth.isAdminOrCoach()) {
      await _loadSessionsStatAndRecent();
    } else {
      // Clients never landed here pre-sweep either; defensive no-op.
      _setStat('stat-sessions', 0);
      const el = document.getElementById('recent-sessions-list');
      if (el) el.innerHTML = '';
    }

    // Recent clients
    await _renderRecentClients();
  }

  // Priority A — single round-trip: count + last 5 rows for this coach
  // (admins get the whole platform). Joined to profiles for client name.
  async function _loadSessionsStatAndRecent() {
    const me = Auth.getUser()?.id;
    const coachScope = Auth.isCoach();

    // ── Count
    let countQ = sb.from('sessions').select('*', { count: 'exact', head: true });
    if (coachScope && me) countQ = countQ.eq('coach_id', me);
    const { count } = await countQ;
    _setStat('stat-sessions', count ?? 0);

    // ── Recent 5 (joined to profile for client name)
    let recentQ = sb.from('sessions')
      .select('id, client_id, phase, created_at, coach_id, '
            + 'client:profiles!sessions_client_id_fkey(full_name, email)')
      .order('created_at', { ascending: false })
      .limit(5);
    if (coachScope && me) recentQ = recentQ.eq('coach_id', me);
    const { data: rows, error } = await recentQ;

    const el = document.getElementById('recent-sessions-list');
    if (!el) return;
    if (error || !rows || !rows.length) {
      el.innerHTML = _emptyState('◈', 'No sessions yet',
        'Generate your first session to see it here.');
      return;
    }
    el.innerHTML = rows.map((s) => {
      const name = s.client?.full_name || s.client?.email || '—';
      const phase = s.phase || 'Phase 1';
      return `
        <div class="flex items-center gap-3" style="padding:11px 0; border-bottom:1px solid var(--border-subtle)">
          <div class="avatar avatar-sm" style="background:conic-gradient(from 180deg,var(--teal),var(--amber))">${(name||'?')[0].toUpperCase()}</div>
          <div class="flex-1 truncate">
            <div style="font-size:13px;font-weight:600;color:var(--text-primary)">${esc(name)}</div>
            <div style="font-size:11px;color:var(--text-tertiary)">${new Date(s.created_at).toLocaleDateString()}</div>
          </div>
          <span class="badge ${_phaseBadge(phase)}">${esc(phase)}</span>
        </div>`;
    }).join('');
  }

  function _setStat(id, val) {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = '0';
      _animateNumber(el, parseInt(val) || 0);
    }
    // `stat-alerts` counts clients needing attention. It used to be copied into
    // the topbar bell badge, which made that badge show a client metric while
    // wearing a notification icon — so it never responded to reading or
    // clearing notifications, and no amount of "mark all read" could move it.
    // The bell now belongs to Notifications.bindBell; the count still has its
    // own KPI tile on the dashboard.
  }

  function handleGlobalSearch(query) {
    const q = (query || '').toLowerCase().trim();
    const clientRows = document.querySelectorAll('#dashboard-clients-list > div');
    clientRows.forEach(row => {
      const text = (row.textContent || '').toLowerCase();
      row.style.display = (!q || text.includes(q)) ? '' : 'none';
    });
    const recoveryRows = document.querySelectorAll('#dash-recovery-center tr, #dash-recovery-center .flex');
    recoveryRows.forEach(row => {
      const text = (row.textContent || '').toLowerCase();
      row.style.display = (!q || text.includes(q)) ? '' : 'none';
    });
  }



  function _animateNumber(el, target) {
    const start = 0;
    const duration = 800;
    const startTime = performance.now();
    const update = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = Math.round(start + (target - start) * eased);
      if (progress < 1) requestAnimationFrame(update);
    };
    requestAnimationFrame(update);
  }

  async function _renderRecentClients() {
    const el = document.getElementById('dashboard-clients-list');
    if (!el) return;
    if (!Auth.isAdminOrCoach()) { el.innerHTML = ''; return; }

    // Three, not five: this card sits beside the welcome panel in the first
    // fold, and at five rows it ran ~230px taller, leaving the left column
    // stranded in whitespace. Three brings the two columns within ~70px.
    // The "All ↗" header link already carries the full roster.
    const { data } = await sb.from('profiles').select('*')
      .eq('role','client').order('created_at', { ascending: false }).limit(3);

    if (!data?.length) {
      el.innerHTML = _emptyState('◉', 'No clients yet', 'Add your first client to get started.');
      return;
    }
    el.innerHTML = data.map(c => `
      <div class="flex items-center gap-3" style="padding:8px 0;border-bottom:1px solid var(--border-subtle)">
        <div class="avatar avatar-sm">${(c.full_name||c.email||'?')[0].toUpperCase()}</div>
        <div class="flex-1 truncate">
          <div style="font-size:13px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.full_name||c.email)}</div>
          <div style="font-size:11px;color:var(--text-tertiary)">${esc(c.goal||'No goal set')}</div>
        </div>
        <span class="badge ${_phaseBadge(c.current_phase)}">${esc(c.current_phase||'P1')}</span>
      </div>`).join('');
  }

  // Intelligent text reveal (Phase G) — splits a line into word spans
  // that ease in sequentially. Respects reduced-motion (instant render).
  function _revealText(el) {
    if (!el) return;
    const text = (el.textContent || '').trim();
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !text) { el.textContent = text; return; }
    const words = text.split(/\s+/);
    el.textContent = '';
    words.forEach((w, i) => {
      const span = document.createElement('span');
      span.className = 'nc-reveal-word';
      span.textContent = w;
      span.style.setProperty('--d', `${i * 90}ms`);
      el.appendChild(span);
      if (i < words.length - 1) el.appendChild(document.createTextNode(' '));
    });
  }

  // Business Growth — subscriptions snapshot (active plans, expiring,
  // committed months). Reuses the same subscriptions read the page relies on.
  async function _renderBusinessGrowth() {
    const el = document.getElementById('dash-business');
    if (!el) return;
    const { data: subs, error } = await sb.from('subscriptions').select('status, plan, end_date');
    if (error) { el.innerHTML = _emptyState('◌', 'Plans unavailable', 'Could not load subscriptions.'); return; }
    const active = (subs || []).filter(s => s.status === 'active');
    const now = new Date();
    const in7 = new Date(); in7.setDate(in7.getDate() + 7);
    const expiring = active.filter(s => { const e = new Date(s.end_date); return e >= now && e <= in7; });
    const months = active.reduce((sum, s) => sum + (parseInt(s.plan, 10) || 0), 0);
    el.innerHTML =
      `<div class="nc-biz-row"><span class="nc-biz-k">Active plans</span><span class="nc-biz-v">${active.length}</span></div>`
    + `<div class="nc-biz-row"><span class="nc-biz-k">Expiring in 7 days</span><span class="nc-biz-v">${expiring.length}</span></div>`
    + `<div class="nc-biz-row"><span class="nc-biz-k">Committed months</span><span class="nc-biz-v">${months}<small> mo</small></span></div>`;
  }

  // Recovery Command Center — reuses the S5 Needs-Attention renderer (the
  // single source of the pulse ranking) into the dashboard host, capped to
  // the top few; its row count drives the Recovery Alerts KPI.
  function _renderRecoveryCenter() {
    const host = document.getElementById('dash-recovery-center');
    if (!host) return;
    if (typeof Clients === 'undefined' || !Clients.renderNeedsAttention) { _setStat('stat-alerts', 0); return; }
    Clients.renderNeedsAttention(host, {
      limit: 4,
      compact: true,
      onCount: (n) => _setStat('stat-alerts', n || 0),
    });
  }

  // ═══════════════════════════════════════════════════════════
  //  PROGRAM GENERATION
  // ═══════════════════════════════════════════════════════════

  function _gv(id) { const e = document.getElementById(id); return e ? e.value.trim() : ''; }

  function buildPrompt() {
    return `You are an elite Movement Specialist and Rehabilitation Coach integrating Donald Neumann Kinesiology, PRI (Postural Restoration Institute), Integrated Kinematic Neurology, Expansion/Compression & Limb Arc Model, and FRC (Functional Range Conditioning).

🔹 CLIENT INPUT
Name: ${_gv('ns-name')||'Unknown'} | Age: ${_gv('ns-age')||'–'} | Phase: ${_gv('ns-phase')} | Goal: ${_gv('ns-goal')||'–'}
Injury History: ${_gv('ns-injury')||'None'}

🔹 SUBJECTIVE: ${_gv('ns-subjective')||'None provided'}

🔹 OBJECTIVE ASSESSMENT:
Toe Touch (0-3, -1 = pain): ${_gv('ns-toetouch-score')||'–'} | Ankle DF: L(${_gv('ns-ankle-df-l')||'–'}) R(${_gv('ns-ankle-df-r')||'–'}) | Pronation: L(${_gv('ns-pronation-l')||'–'}) R(${_gv('ns-pronation-r')||'–'}) | Supination: L(${_gv('ns-supination-l')||'–'}) R(${_gv('ns-supination-r')||'–'})
Tibia IR: L(${_gv('ns-tib-ir-l')||'–'}) R(${_gv('ns-tib-ir-r')||'–'})
Hip — IR: L(${_gv('ns-hip-ir-l')||'–'}) R(${_gv('ns-hip-ir-r')||'–'}) | ER: L(${_gv('ns-hip-er-l')||'–'}) R(${_gv('ns-hip-er-r')||'–'}) | Flex: L(${_gv('ns-hip-flex-l')||'–'}) R(${_gv('ns-hip-flex-r')||'–'}) | Ext: L(${_gv('ns-hip-ext-l')||'–'}) R(${_gv('ns-hip-ext-r')||'–'}) | Abd: L(${_gv('ns-hip-abd-l')||'–'}) R(${_gv('ns-hip-abd-r')||'–'})
Spine — Lumbar Flex: ${_gv('ns-lumb-flex')||'–'} | Lumbar Ext: ${_gv('ns-lumb-ext')||'–'} | Thoracic Flex: ${_gv('ns-thor-flex')||'–'} | Thoracic Ext: ${_gv('ns-thor-ext')||'–'} | Thoracic Rotation: L(${_gv('ns-thor-rot-l')||'–'}) R(${_gv('ns-thor-rot-r')||'–'})
Shoulder — Flex: L(${_gv('ns-sh-flex-l')||'–'}) R(${_gv('ns-sh-flex-r')||'–'}) | Ext: L(${_gv('ns-sh-ext-l')||'–'}) R(${_gv('ns-sh-ext-r')||'–'}) | IR: L(${_gv('ns-sh-ir-l')||'–'}) R(${_gv('ns-sh-ir-r')||'–'}) | ER: L(${_gv('ns-sh-er-l')||'–'}) R(${_gv('ns-sh-er-r')||'–'})
Load Tolerance (0-3): SL Squat L(${_gv('ns-sl-squat-l')||'–'}) R(${_gv('ns-sl-squat-r')||'–'}) | SL RDL L(${_gv('ns-sl-rdl-l')||'–'}) R(${_gv('ns-sl-rdl-r')||'–'}) | OH Squat: ${_gv('ns-oh-squat')||'–'}

🔹 TASKS: Pattern Recognition → Gait Phase Analysis → Breathing Analysis → Root Cause Chain (Foot→Tibia→Hip→Pelvis→Spine→Shoulder) → Phase Classification

🔹 PROGRAM (${_gv('ns-phase')}):
WARM UP: 1.Breathing 2.Mobility 3.PAILs/RAILs 4.Core
CONDITIONING: 2–3 compound + 2–3 accessory (match EXACTLY to dysfunction)
COOLDOWN: Breathing + Mobility
HOMEWORK: 1–2 breathing, 1–2 mobility, 1–2 activation

🔹 OUTPUT FORMAT (STRICT):
--- ANALYSIS ---
Key Findings: •...
Gait Phase Issue: •...
Breathing Pattern: •...
Root Cause Chain: Foot→Tibia→Hip→Pelvis→Spine→Shoulder

--- PROGRAM ---
WARM UP: 1. 2. 3. 4.
CONDITIONING: 1. 2. 3.
COOLDOWN: 1. 2.

--- HOMEWORK ---
Daily: 1. 2. 3.

Keep output clean, structured, and professionally precise.`;
  }

  // Read the Program Setup card — coach's chosen program shape.
  function _readProgramConfig() {
    const num = (id, def, min, max) => {
      const v = parseInt(document.getElementById(id)?.value, 10);
      if (!Number.isFinite(v)) return def;
      return Math.max(min, Math.min(max, v));
    };
    const days  = num('cfg-days', 3, 1, 7);
    const split = document.getElementById('cfg-split')?.value || 'same';
    // Translate the split choice into a number of distinct workouts.
    const distinct = split === 'ab' ? 2
      : split === 'abc' ? 3
      : split === 'unique' ? days
      : 1;
    return {
      days,
      split,
      distinctWorkouts: Math.max(1, Math.min(days, distinct)),
      warmup:   num('cfg-warmup', 3, 1, 10),
      main:     num('cfg-main', 5, 1, 14),
      cooldown: num('cfg-cooldown', 2, 1, 8),
      daily:    num('cfg-daily', 6, 2, 12),
    };
  }

  // Phase 5 — open the manual program builder for the active client. Reuses
  // the ProgramPublish editor with a blank scaffold (the same jsonb shape
  // the client Train view + publish path already understand), so manual and
  // generated programs publish + render identically.
  function buildManualProgram() {
    const { id: activeClientId, name: activeClientName } = _activeSessionClient();
    if (!activeClientId) {
      toast('Please start a client session first.', 'error');
      _refreshActiveSessionChip();
      return;
    }
    if (typeof ProgramPublish === 'undefined') { toast('Builder not loaded.', 'error'); return; }
    const program = {
      phase:               _gv('ns-phase') || 'Phase 1',
      days_per_week:       1,
      split_label:         'Manual program',
      workouts:            [{ id: 'A', label: 'Day 1', warmup: [], main: [], cooldown: [] }],
      schedule:            ['A'],
      daily_routine_tasks: [],
      manual:              true,
    };
    document.getElementById('program-panel')?.classList.add('hidden');
    document.getElementById('daily-routine-panel')?.classList.add('hidden');
    ProgramPublish.render({ program, clientId: activeClientId, clientName: activeClientName });
    document.getElementById('program-review-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('Manual builder ready — add days and exercises, then publish.', 'info');
  }

  async function generateProgram() {
    // Read client from the active session (Client Info tab) — Generate no
    // longer has its own client picker.
    const { id: activeClientId, name: activeClientName } = _activeSessionClient();
    const typedName = _gv('ns-name');
    const name = activeClientName || typedName;

    if (!activeClientId) {
      toast('Please start a client session first.', 'error');
      _refreshActiveSessionChip();
      return;
    }
    if (!name) { toast('Please enter client name first', 'error'); return; }

    const btn = document.getElementById('generate-btn');
    if (!btn) return;
    const origHTML = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> Analysing...';
    btn.disabled = true;

    try {
      // ── STEP 1: Local engines (instant, no network) ──────────
      const assessment = ScoringEngine.readForm();
      const scores     = ScoringEngine.calculate(assessment);
      const gait       = GaitEngine.analyze(assessment);
      if (window._setLastGait) window._setLastGait(gait);
      const cfg        = _readProgramConfig();
      const program    = ProgramGenerator.generate(assessment, scores, gait, {
        phase:            _gv('ns-phase'),
        daysPerWeek:      cfg.days,
        distinctWorkouts: cfg.distinctWorkouts,
        counts:           { warmup: cfg.warmup, main: cfg.main, cooldown: cfg.cooldown, daily: cfg.daily },
      });

      // ── STEP 2: Render engine outputs into score/gait panels ─
      ScoringEngine.renderScores(scores);
      GaitEngine.renderGaitAnalysis(gait);
      // The editable Review & Publish panel supersedes the old read-only
      // program/daily-routine panels (it shows every workout in the split).
      document.getElementById('program-panel')?.classList.add('hidden');
      document.getElementById('daily-routine-panel')?.classList.add('hidden');
      if (typeof ProgramPublish !== 'undefined') {
        ProgramPublish.render({ program, clientId: activeClientId, clientName: activeClientName });
      }

      // ── STEP 3: Update 3D body map if initialised ────────────
      if (window.BodyMap3D?.inited) {
        BodyMap3D.updateFromAssessment(assessment);
        if (gait.total_deficits > 0) {
          BodyMap3D.startGaitAnimation(gait.phase_deficiencies);
        }
      }

      // ── STEP 4: AI narrative (via the generate-program edge function)
      //
      // Reliability Sweep / Priority B — the previous in-browser
      // fetch() to api.anthropic.com (no key, CORS-blocked, silent
      // fallback that produced a fake success toast) is replaced with
      // a Supabase Functions invocation. The edge function holds the
      // GEMINI_API_KEY as a server-side secret and calls Gemini 2.0
      // Flash. Response shape from the function = raw Gemini envelope:
      //   { candidates: [{ content: { parts: [{ text: "..." }] } }], ... }
      // or, on error, the function returns the upstream error JSON.
      //
      // Per Q-B1: NO health-check ping. We attempt the call at
      // generate-time and surface a clear runtime warning toast on
      // failure — coach is never lied to about AI availability.
      btn.innerHTML = '<span class="spinner"></span> Generating AI analysis...';
      let aiText = '';
      let aiUnavailable = false;
      try {
        const { data: aiData, error: aiErr } = await sb.functions.invoke(
          'generate-program', { body: { prompt: buildPrompt() } });
        if (aiErr) throw aiErr;
        // Gemini happy path
        const parts = aiData?.candidates?.[0]?.content?.parts || [];
        aiText = parts.map((p) => p?.text || '').join('\n').trim();
        // Function may also pass through an upstream error JSON with no candidates
        if (!aiText) {
          const upstream = aiData?.error || aiData?.message;
          throw new Error(upstream || 'AI returned no narrative text');
        }
      } catch(aiErr) {
        console.warn('AI narrative unavailable:', aiErr?.message || String(aiErr));
        aiUnavailable = true;
        // Local fallback narrative built from engine output — keeps the
        // PDF and Programs view useful even when AI is down. Coach knows
        // because of the warning toast emitted further below.
        aiText = `[AI narrative unavailable]\n\nScores: ROM ${scores.rom_score}% · Control ${scores.control_score}% · Force ${scores.force_score}% · Neurology ${scores.neurology_score}%\nComposite: ${scores.composite_score}% → ${scores.phase_recommendation}`;
      }

      const outEl = document.getElementById('program-output-text');
      const panel = document.getElementById('output-panel');
      if (outEl) outEl.textContent = aiText;
      if (panel) panel.classList.remove('hidden');

      // ── STEP 5: PDF handoff (in-memory only) ─────────────────
      // Stabilization Pass: removed the localStorage cache write that
      // used to mirror this bundle. Persistence happens in the next
      // step via _saveToSupabase → public.sessions (single source of
      // truth). _lastBundle stays as an in-memory handoff so the
      // "Export Professional PDF" button (which fires from the same
      // tab) can rebuild the report without an extra DB round-trip.
      _lastBundle = { name, assessment, scores, gait, program, aiText, clientId: activeClientId };

      // ── STEP 6: Persist to Supabase ──────────────────────────
      // Client is the one selected in the active session (Client Info tab).
      // AWAITED on purpose. This used to be fire-and-forget with the success
      // toast on the very next line, so the coach was told the program was
      // generated before the save had even been attempted — and a failed save
      // looked exactly like a successful one (ISSUE_LOG #29).
      const saved = await _saveToSupabase(activeClientId, scores, program, aiText, gait, assessment);
      if (saved?.ok) _nsMarkSaved();

      // Reliability Sweep / Priority B — honest toasts. Program is
      // always "generated" (engines + JSON are local), but if the
      // AI narrative leg failed we surface that as a separate
      // warning so the coach knows the analysis text is the fallback.
      // One message, not two that contradict each other. The technical reason is already in the console (above); the owner-only secret
      // name is not something a coach can act on, so it is not shown.
      if (aiUnavailable) {
        toast('Program generated. The written analysis could not be produced just now, so a score summary is shown instead.', 'warning', 6000);
      } else {
        toast('Program generated.', 'success');
      }
      // The same honesty, applied to the leg that actually loses data. The
      // program is on screen and still exportable; what failed is storing it.
      if (!saved?.ok) {
        toast(`Not saved — the ${saved?.stage || 'assessment'} could not be stored. `
            + 'The program is still on screen and can be exported, but this assessment '
            + 'is not in the client record. Keep this tab open and try again.',
            'warning', 12000);
      }

    } catch(e) {
      toast('Generation failed: ' + e.message, 'error');
      console.error('[dashboard] generation failed:', e?.message || String(e));
    } finally {
      btn.innerHTML = origHTML;
      btn.disabled = false;
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  PROFESSIONAL PDF EXPORT
  // ═══════════════════════════════════════════════════════════

  // Format a left/right pair as "L 32 / R 38" (skips missing sides).
  function _pair(l, r, unit) {
    const u = unit || '';
    const bits = [];
    if (l != null && l !== '') bits.push(`L ${l}${u}`);
    if (r != null && r !== '') bits.push(`R ${r}${u}`);
    return bits.join('  /  ');
  }

  // Curated ROM rows from the objective assessment form.
  function _objectiveRomRows(a) {
    a = a || {};
    return [
      { label: 'Hip Internal Rotation',  value: _pair(a.hip_ir_l,  a.hip_ir_r,  '°') },
      { label: 'Hip External Rotation',  value: _pair(a.hip_er_l,  a.hip_er_r,  '°') },
      { label: 'Hip Extension',          value: _pair(a.hip_ext_l, a.hip_ext_r, '°') },
      { label: 'Hip Abduction',          value: _pair(a.hip_abd_l, a.hip_abd_r, '°') },
      { label: 'Shoulder Internal Rot.', value: _pair(a.sh_ir_l,   a.sh_ir_r,   '°') },
      { label: 'Shoulder External Rot.', value: _pair(a.sh_er_l,   a.sh_er_r,   '°') },
      { label: 'Ankle Dorsiflexion',     value: _pair(a.ankle_df_l, a.ankle_df_r, ' cm') },
      { label: 'Balance — Eyes Open',    value: _pair(a.bal_eo_l,  a.bal_eo_r,  ' s') },
      { label: 'Balance — Eyes Closed',  value: _pair(a.bal_ec_l,  a.bal_ec_r,  ' s') },
    ].filter(r => r.value);
  }

  // Assessment findings (posture / movement screens / compensations).
  function _objectiveFindingRows(a, gait) {
    a = a || {};
    const rows = [
      { label: 'Foot Pronation',          value: _pair(a.pronation_l,  a.pronation_r) },
      { label: 'Foot Supination',         value: _pair(a.supination_l, a.supination_r) },
      { label: 'Toe Touch Score',         value: a.toetouch_score },
      { label: 'Single-Leg Squat',        value: _pair(a.sl_squat_l,   a.sl_squat_r) },
      { label: 'Single-Leg RDL',          value: _pair(a.sl_rdl_l,     a.sl_rdl_r) },
      { label: 'Overhead Squat',          value: a.oh_squat },
      { label: 'Spine Flexion Pain',      value: a.sp_flex_pain ? 'Present' : '' },
      { label: 'Thoracic Rotation Pain',  value: (a.sp_rotl_pain || a.sp_rotr_pain) ? 'Present' : '' },
      { label: 'Movement / Load Notes',   value: a.load_text },
    ];
    if (gait) {
      if (gait.total_deficits != null) rows.push({ label: 'Gait Deficits Detected', value: String(gait.total_deficits) });
      if (Array.isArray(gait.exercise_priorities) && gait.exercise_priorities.length) {
        rows.push({ label: 'Gait Priorities', value: gait.exercise_priorities.slice(0, 4).join(', ') });
      }
    }
    return rows.filter(r => r.value != null && r.value !== '');
  }

  // Assemble the full report data object for NeuPDF.
  async function _buildPdfData() {
    const b = _lastBundle || {};
    let coachName = '';
    try {
      const u = Auth.getUser();
      coachName = Auth.getProfile()?.full_name || u?.user_metadata?.full_name || u?.email || '';
    } catch {}

    const client = {
      name:          _gv('ns-name') || b.name || '',
      age:           _gv('ns-age'),
      gender:        '',
      height:        '',
      weight:        '',
      goal:          _gv('ns-goal'),
      caseType:      _gv('ns-phase') ? (_gv('ns-phase') + ' rehabilitation') : '',
      experience:    '',
      painAreas:     (b.scores && Array.isArray(b.scores.pain_flags)) ? b.scores.pain_flags.join(', ') : '',
      injuryHistory: _gv('ns-injury'),
      phase:         (b.program && b.program.phase) || _gv('ns-phase'),
      date:          new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }),
      coach:         coachName,
    };

    // Subjective — pull the latest record from Supabase when a client is linked.
    let subjective = [];
    if (b.clientId && typeof RPMGraph !== 'undefined' && RPMGraph.pullSubjectiveSummary) {
      try {
        const s = await RPMGraph.pullSubjectiveSummary(b.clientId);
        if (s) {
          const arr = (v) => Array.isArray(v) ? v.join(', ') : v;
          subjective = [
            { label: 'Dream Outcome',         value: s.dream_outcome },
            { label: 'Life Impact',           value: s.life_impact },
            { label: 'Chief Complaint / Pain', value: s.external_pain },
            { label: 'Mechanism of Injury',   value: s.mechanism_of_injury },
            { label: 'Aggravating Factors',   value: arr(s.aggravating_factors) },
            { label: 'Relieving Factors',     value: arr(s.easing_factors) },
            { label: 'Confidence Score',      value: s.confidence_score != null ? s.confidence_score + ' / 10' : '' },
            { label: 'Importance Score',      value: s.importance_score != null ? s.importance_score + ' / 10' : '' },
            { label: 'Fast-Start Opportunity', value: s.fast_start_opportunity },
            { label: 'Yellow Flags',          value: arr(s.yellow_flags) },
            { label: 'Recap Notes',           value: s.recap_notes },
            { label: 'Additional Notes',      value: s.free_form_notes },
          ].filter(r => r.value != null && r.value !== '');
        }
      } catch (e) { console.warn('[pdf] subjective pull failed:', e?.message || String(e)); }
    }

    return {
      client,
      subjective,
      objective: {
        scores:   b.scores || {},
        rom:      _objectiveRomRows(b.assessment),
        findings: _objectiveFindingRows(b.assessment, b.gait),
      },
      program: b.program,
      gait:    b.gait,
    };
  }

  async function exportProfessionalPDF() {
    const btn = document.getElementById('btn-export-pdf');
    if (!_lastBundle || !_lastBundle.program) {
      toast('Generate a program first, then export.', 'error');
      return;
    }
    if (typeof NeuPDF === 'undefined' || !NeuPDF.isReady()) {
      toast('PDF engine is still loading — please try again in a moment.', 'error');
      return;
    }
    const origHTML = btn ? btn.innerHTML : null;
    if (btn) {
      btn.disabled  = true;
      btn.innerHTML = '<span class="spinner"></span> Building PDF…';
    }
    try {
      const data = await _buildPdfData();
      NeuPDF.exportReport(data);
      toast('Professional PDF exported ✓', 'success');
    } catch (e) {
      console.error('[pdf] export failed:', e?.message || String(e));
      toast('PDF export failed: ' + (e.message || 'unknown error'), 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = origHTML; }
    }
  }

  // Persists the assessment. Returns { ok:true } or { ok:false, stage, message }.
  //
  // It deliberately does NOT throw: the program on screen is generated locally
  // and stays valid whether or not the save lands. But it must not be silent
  // either. Every failure is reported to the caller, which tells the coach.
  //
  // Four things used to make a failed save invisible (ISSUE_LOG #29):
  //   1. the caller never awaited this, and toasted success on the next line;
  //   2. one try/catch around everything ended in a bare console.warn;
  //   3. `if (!aRow) return` exited silently, skipping every dependent insert;
  //   4. the real one — supabase-js RETURNS `{ error }` rather than throwing,
  //      and none of these calls destructured it. An RLS denial or an unknown
  //      column produced no exception at all, so the catch never even ran.
  // Every insert below is therefore checked for its returned error, matching
  // how the rest of this file already handles Supabase results.
  async function _saveToSupabase(clientId, scores, program, aiOutput, gait, assessment) {
    const fail = (stage, err) => {
      const message = err?.message || String(err);
      console.error(`[dashboard] assessment save failed at "${stage}":`, message);
      // Silent data loss deserves an alert, not just a console line.
      try {
        window.Sentry?.captureException?.(
          err instanceof Error ? err : new Error(message),
          { tags: { area: 'assessment_save', stage } },
        );
      } catch { /* monitoring must never break the save path */ }
      return { ok: false, stage, message };
    };

    try {
      const coachId = Auth.getUser()?.id;
      const phase   = _gv('ns-phase');
      const goal    = _gv('ns-goal');

      // Always write to legacy sessions (preserves existing dashboard stats)
      const { error: sessionErr } = await sb.from('sessions').insert({
        client_id: clientId, coach_id: coachId, phase, goal, output: aiOutput,
      });
      if (sessionErr) return fail('session', sessionErr);

      // Write structured assessment
      const { data: aRow, error: assessErr } = await sb.from('assessments').insert({
        client_id: clientId, coach_id: coachId,
        session_date: new Date().toISOString().split('T')[0], goals: goal,
      }).select().single();

      if (assessErr) return fail('assessment', assessErr);
      if (!aRow) return fail('assessment', new Error('the assessment row came back empty'));

      // Objective assessment + computed scores. This is the one whose loss
      // actually matters: it is the assessment the coach just performed, and
      // the values exist nowhere else once this tab is closed.
      const a = assessment;
      const { error: objectiveErr } = await sb.from('rehab_objective_assessments').insert({
        assessment_id:        aRow.id,
        toe_touch_score:      a.toe_touch_score,
        ankle_df_left_cm:     a.ankle_df_l,  ankle_df_right_cm:    a.ankle_df_r,
        ankle_pronation_left: a.pronation_l, ankle_pronation_right: a.pronation_r,
        tibia_ir_left:        a.tib_ir_l,   tibia_ir_right:        a.tib_ir_r,
        hip_ir_left:          a.hip_ir_l,   hip_ir_right:          a.hip_ir_r,
        hip_er_left:          a.hip_er_l,   hip_er_right:          a.hip_er_r,
        hip_flexion_left:     a.hip_flex_l, hip_flexion_right:     a.hip_flex_r,
        hip_extension_left:   a.hip_ext_l,  hip_extension_right:   a.hip_ext_r,
        hip_abduction_left:   a.hip_abd_l,  hip_abduction_right:   a.hip_abd_r,
        shoulder_flexion_left: a.sh_flex_l, shoulder_flexion_right: a.sh_flex_r,
        shoulder_ir_left:     a.sh_ir_l,   shoulder_ir_right:      a.sh_ir_r,
        shoulder_er_left:     a.sh_er_l,   shoulder_er_right:      a.sh_er_r,
        // These four have had columns since the table was created and were
        // never written, so the values were discarded on every save long
        // before the upper-body work. Not new columns — just never wired.
        shoulder_extension_left: a.sh_ext_l, shoulder_extension_right: a.sh_ext_r,
        ankle_supination_left: a.supination_l, ankle_supination_right: a.supination_r,
        // Upper body and spine (columns added 20260809000000). Collected,
        // scored, charted and previously thrown away — see KNOWN_LIMITATIONS L21.
        shoulder_abduction_left: a.sh_abd_l,   shoulder_abduction_right: a.sh_abd_r,
        thoracic_rotation_left:  a.thor_rot_l, thoracic_rotation_right:  a.thor_rot_r,
        thoracic_extension:      a.thor_ext,   thoracic_flexion:         a.thor_flex,
        cervical_rotation_left:  a.cerv_rot_l, cervical_rotation_right:  a.cerv_rot_r,
        // Free text ("P" / "NP"), stored as written rather than coerced into a
        // boolean that would lose the coach's qualifier.
        cervical_flexion_note:   a.cerv_flex,  cervical_extension_note:  a.cerv_ext,
        elbow_flexion_left:      a.elbow_flex_l, elbow_flexion_right:    a.elbow_flex_r,
        elbow_extension_left:    a.elbow_ext_l,  elbow_extension_right:  a.elbow_ext_r,
        wrist_flexion_left:      a.wrist_flex_l, wrist_flexion_right:    a.wrist_flex_r,
        wrist_extension_left:    a.wrist_ext_l,  wrist_extension_right:  a.wrist_ext_r,
        // Stored verbatim so the engine's number-parse stays re-runnable.
        lumbar_flexion_range:    a.lumb_flex,  lumbar_extension_range:   a.lumb_ext,
        sl_squat_left_score:  a.sl_squat_l, sl_squat_right_score:  a.sl_squat_r,
        sl_rdl_left_score:    a.sl_rdl_l,  sl_rdl_right_score:     a.sl_rdl_r,
        oh_squat_score:       a.oh_squat,
        sl_balance_eo_left:   a.bal_eo_l,  sl_balance_eo_right:    a.bal_eo_r,
        sl_balance_ec_left:   a.bal_ec_l,  sl_balance_ec_right:    a.bal_ec_r,
        sl_reach_left:        a.reach_l,   sl_reach_right:         a.reach_r,
        si_joint_pain:           a.si_pain,
        rom_score:        scores.rom_score,
        control_score:    scores.control_score,
        force_score:      scores.force_score,
        neurology_score:  scores.neurology_score,
        composite_score:  scores.composite_score,
        phase_recommendation: scores.phase_recommendation,
        pain_flags:       scores.pain_flags,
        asymmetry_flags:  scores.asymmetry_flags,
        gait_flags:       gait.exercise_priorities?.slice(0, 5) || [],
        referral_required: scores.referral_required,
      });
      if (objectiveErr) return fail('objective assessment', objectiveErr);

      // Gait assessment
      const { error: gaitErr } = await sb.from('gait_assessments').insert({
        client_id:          clientId,
        assessment_id:      aRow.id,
        phase_deficiencies: gait.phase_deficiencies,
        symmetry_index:     gait.symmetry_index,
        worst_case_scenario: gait.worst_case_scenario,
        exercise_priorities: gait.exercise_priorities,
      });

      if (gaitErr) return fail('gait assessment', gaitErr);
      // Body map state: the per-joint pain, location and angles the coach recorded on the body map. They used to be
      // dropped here ({}), so they vanished when the page closed. The 3D layer (src/main.js) hands over a tidied copy.
      const jointData = typeof window.NeuCoreJointData === 'function' ? window.NeuCoreJointData() : {};
      const { error: bodyMapErr } = await sb.from('body_map_states').insert({
        client_id: clientId, assessment_id: aRow.id,
        joint_data: jointData, animation_state: 'idle',
      });
      if (bodyMapErr) return fail('body map', bodyMapErr);

      return { ok: true };
    } catch(e) {
      // supabase-js returns errors rather than throwing, so reaching here means
      // something unexpected broke — a network failure, or a bug above.
      return fail('unexpected', e);
    }
  }

  function previewWeb() {
    const text = document.getElementById('program-output-text')?.textContent || '';
    const name  = _gv('ns-name');
    const phase = _gv('ns-phase');
    const phaseColor = phase === 'Phase 1' ? '#3df5c1' : phase === 'Phase 2' ? '#f5c842' : '#f5426c';

    const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Program — ${esc(name)}</title>
<link href="https://api.fontshare.com/v2/css?f[]=cabinet-grotesk@800,700&f[]=satoshi@500,400&display=swap" rel="stylesheet">
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Satoshi',sans-serif;background:#060709;color:#f0f2f7;min-height:100vh}
.hero{background:linear-gradient(135deg,#10131a,#060709);border-bottom:1px solid rgba(255,255,255,0.05);padding:52px 0 36px}
.c{max-width:760px;margin:0 auto;padding:0 32px}
.logo{font-family:'Cabinet Grotesk',sans-serif;font-size:18px;font-weight:800;color:${phaseColor};margin-bottom:32px;letter-spacing:-0.5px}
h1{font-family:'Cabinet Grotesk',sans-serif;font-size:clamp(36px,6vw,56px);font-weight:800;letter-spacing:-2px;line-height:0.95}
h1 em{color:${phaseColor};font-style:normal}
.meta{display:flex;gap:20px;margin-top:16px;flex-wrap:wrap}
.mi{font-size:11px;color:#7a8399;text-transform:uppercase;letter-spacing:1.5px}
.mi strong{color:#f0f2f7}
.ph{display:inline-block;padding:4px 14px;border-radius:99px;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;border:1px solid ${phaseColor}44;color:${phaseColor};margin-top:16px;background:${phaseColor}10}
.content{padding:44px 0}
pre{font-family:'JetBrains Mono','Courier New',monospace;font-size:13px;line-height:1.9;color:#7a8399;white-space:pre-wrap;background:#10131a;border:1px solid rgba(255,255,255,0.05);border-radius:12px;padding:28px}
.footer{text-align:center;padding:32px;color:#2d3344;font-size:12px;border-top:1px solid rgba(255,255,255,0.04)}
@media print{body,pre{background:#fff;color:#111}.hero{background:#f5f5f5;border:none}pre{border-color:#ddd}.footer{color:#999}}
</style></head>
<body>
<div class="hero"><div class="c">
  <div class="logo">⚡ AST9</div>
  <h1>Movement<br><em>Program</em></h1>
  <div class="meta">
    <div class="mi">Client: <strong>${esc(name)}</strong></div>
    <div class="mi">Generated: <strong>${new Date().toLocaleDateString()}</strong></div>
  </div>
  <div class="ph">${esc(phase)}</div>
</div></div>
<div class="c"><div class="content"><pre>${esc(text)}</pre></div></div>
<div class="footer">AST9 Elite Coaching Platform · Confidential Client Document · Print with Ctrl+P to save PDF</div>
</body></html>`;
    const blob = new Blob([html], { type: 'text/html' });
    window.open(URL.createObjectURL(blob), '_blank');
  }

  // Priority A — Programs page now reads from client_programs (the
  // F5/F6 source of truth), NOT localStorage. RLS scopes the result
  // automatically per `client_programs_coach_all`: admin sees all,
  // coach sees their own + assigned-clients. Per Q-A1 the card links
  // to detail rather than rendering the inline AI narrative (the
  // narrative lives in sessions.output, not in client_programs).
  function handleProgramClientChange(clientId) {
    _selectedProgramClientId = clientId || null;
    renderProgramsList();
  }

  async function renderProgramsList() {
    // Ensure selector is populated if it has only the placeholder
    const selectEl = document.getElementById('program-client-select');
    if (selectEl && selectEl.options.length <= 1) {
      await _populateClientSelects();
    }

    if (selectEl && _selectedProgramClientId) {
      selectEl.value = _selectedProgramClientId;
    }
    
    if (_selectedProgramClientId) {
      await _renderClientProgramWorkspace(_selectedProgramClientId);
      return;
    }
    
    // Renders the overview grid of all clients
    const el = document.getElementById('programs-workspace');
    if (!el) return;
    el.innerHTML = `<div style="text-align:center;padding:40px"><span class="spinner spinner-lg"></span></div>`;
    
    try {
      let q = sb.from('profiles')
        .select('id, full_name, email, current_phase')
        .eq('role', 'client')
        .order('full_name');

      if (Auth.isCoach && Auth.isCoach()) {
        q = q.eq('assigned_coach', Auth.getUser()?.id);
      }

      const { data: clients, error } = await q;
      if (error) throw error;
      
      if (!clients || !clients.length) {
        el.innerHTML = `
          <div class="empty-state" style="padding:40px 20px; text-align:center;">
            <span class="empty-icon" style="font-size:24px; margin-bottom:8px; display:block;">👥</span>
            <div class="empty-title" style="font-weight:600; color:var(--text-primary); margin-bottom:4px;">No clients found yet</div>
            <p class="empty-desc" style="font-size:12px; color:var(--text-muted); margin-bottom:0;">Add a client first, then return here to build and publish programs.</p>
          </div>
        `;
        return;
      }
      
      const clientCards = await Promise.all(clients.map(async (c) => {
        const name = c.full_name || c.email || ('Client ' + c.id.substring(0, 8));
        
        // Find counts of drafts and active status for each client
        let activePlan = 'No active program';
        let draftCount = 0;
        try {
          const { data: vers } = await sb.from('client_program_versions')
            .select('published, status, change_note')
            .eq('client_id', c.id);
          
          (vers || []).forEach(v => {
            if (v.published && v.status === 'active') {
              activePlan = 'Active (' + (v.change_note || 'Current Plan') + ')';
            } else if (!v.published || v.status === 'draft') {
              draftCount++;
            }
          });
        } catch {}
        
        return `
          <div class="card card-hover" style="margin-bottom:10px; padding:12px; display:flex; justify-content:space-between; align-items:center; background:var(--bg-card); border:1px solid var(--border-subtle);">
            <div style="display:flex; align-items:center; gap:12px;">
              <div class="avatar" style="background:conic-gradient(from 180deg,var(--nc-teal),var(--nc-indigo))">${(name||'?')[0].toUpperCase()}</div>
              <div>
                <div style="font-weight:600; font-size:13.5px; color:var(--text-primary);">${esc(name)}</div>
                <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">
                  ${esc(activePlan)} ${draftCount > 0 ? ' · ' + draftCount + ' draft(s)' : ''}
                </div>
              </div>
            </div>
            <button class="btn btn-ghost btn-sm" onclick="Dashboard.handleProgramClientChange('${c.id}')">Manage Program →</button>
          </div>
        `;
      }));

      el.innerHTML = `
        <div class="empty-state" style="margin-bottom:20px; padding:20px 0;">
          <span class="empty-icon">📂</span>
          <div class="empty-title">Select Client Program</div>
          <p class="empty-desc">Select a client below or from the dropdown above to view Version Timeline, manage Draft Programs, and publish Client Programs.</p>
        </div>
        <div style="font-size:11px; font-weight:700; letter-spacing:1px; text-transform:uppercase; color:var(--text-tertiary); margin-bottom:10px;">Client Program List</div>
        <div style="display:flex; flex-direction:column; gap:10px;">
          ${clientCards.join('')}
        </div>
      `;
    } catch (e) {
      el.innerHTML = `
        <div class="alert alert-error" style="padding:16px; border-radius:8px; background:color-mix(in srgb,var(--rose) 10%,transparent); border:1px solid color-mix(in srgb,var(--rose) 25%,transparent); color:var(--rose); font-size:13px; text-align:center;">
          Could not load Program Workspace. Please refresh and try again.
        </div>
      `;
      console.error('Failed to load roster overview:', e?.message || String(e));
    }
  }

  async function _renderClientProgramWorkspace(clientId) {
    const el = document.getElementById('programs-workspace');
    if (!el) return;
    
    if (!clientId) {
      el.innerHTML = `
        <div class="empty-state" style="margin-top:20px;">
          <span class="empty-icon">📂</span>
          <div class="empty-title">Select a Client Workspace</div>
          <p class="empty-desc">Choose a client from the dropdown above to manage drafts, scheduled versions, and publish logs.</p>
        </div>
      `;
      return;
    }

    el.innerHTML = `<div style="text-align:center;padding:40px"><span class="spinner spinner-lg"></span></div>`;

    try {
      // 1. Fetch Client Profile details
      const { data: clientProfile, error: profileErr } = await sb.from('profiles')
        .select('full_name, email, current_phase')
        .eq('id', clientId)
        .single();
      if (profileErr) throw profileErr;
      
      const clientName = clientProfile.full_name || clientProfile.email || ('Client ' + clientId.substring(0, 8));

      // 2. Query Client Program Versions
      const { data: versions, error: versionsErr } = await sb.from('client_program_versions')
        .select('id, program, status, published, change_note, published_at, created_at')
        .eq('client_id', clientId)
        .order('created_at', { ascending: false });
      if (versionsErr) throw versionsErr;

      // If no program versions exist for this client, show the empty state with Create New Draft button.
      if (!versions || !versions.length) {
        el.innerHTML = `
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
            <h2 style="font-size:15px; font-weight:700; color:var(--text-primary); margin:0;">${esc(clientName)}'s Program Workspace</h2>
            <button class="btn btn-primary btn-sm" onclick="Dashboard.createBlankDraft('${clientId}')">+ Build New Program</button>
          </div>
          <div class="empty-state" style="padding:40px 20px; text-align:center; border:1px dashed var(--border-subtle); border-radius:12px; background:var(--bg-card);">
            <span class="empty-icon" style="font-size:24px; margin-bottom:8px; display:block;">📂</span>
            <div class="empty-title" style="font-weight:600; color:var(--text-primary); margin-bottom:4px;">No program versions yet</div>
            <p class="empty-desc" style="font-size:12px; color:var(--text-muted); margin-bottom:16px;">Build New Program to start this client’s first program.</p>
            <button class="btn btn-primary btn-sm" onclick="Dashboard.createBlankDraft('${clientId}')">+ Build New Program</button>
          </div>
        `;
        return;
      }

      // Group versions: Active, Drafts, History
      let activeVer = null;
      const drafts = [];
      const history = [];

      versions.forEach(v => {
        if (v.published && v.status === 'active') {
          activeVer = v;
        } else if (!v.published || v.status === 'draft') {
          drafts.push(v);
        } else {
          history.push(v);
        }
      });

      // Render Active Program Card
      let activeCardHtml = '';
      if (!activeVer) {
        activeCardHtml = `
          <div style="padding:20px; text-align:center; color:var(--text-tertiary); border:1px dashed var(--border-subtle); border-radius:12px; background:var(--bg-card);">
            No currently active published program for this client.
          </div>
        `;
      } else {
        const p = activeVer.program || {};
        const when = activeVer.published_at ? new Date(activeVer.published_at).toLocaleDateString() : '—';
        let republishBtnHtml = '';
        if (drafts.length > 0) {
          republishBtnHtml = `<button class="btn btn-ghost btn-sm" onclick="Dashboard.publishDraftDirect('${drafts[0].id}', '${clientId}')">📤 Republish Latest Draft</button>`;
        }
        activeCardHtml = `
          <div class="card" style="border-left:4px solid var(--nc-teal); background:var(--bg-card); padding:16px;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:12px;">
              <div>
                <span class="badge badge-success" style="background:rgba(20,184,166,0.1); color:var(--nc-teal); border:1px solid rgba(20,184,166,0.25);">Current Published Program</span>
                <h3 style="font-size:16px; font-weight:700; margin:6px 0 2px 0; color:var(--text-primary);">${esc(p.phase || 'Phase 1')}</h3>
                <div style="font-size:12px; color:var(--text-muted);">Published ${when} · ${esc(p.days_per_week || 3)} days/wk</div>
              </div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button class="btn btn-primary btn-sm" onclick="Dashboard.editCurrentProgram('${clientId}', '${activeVer.id}')">✏ Edit Current Program</button>
                <button class="btn btn-ghost btn-sm" onclick="Dashboard.previewVersion('${activeVer.id}')">👁 View Client Version</button>
                ${republishBtnHtml}
              </div>
            </div>
            ${activeVer.change_note ? `
              <div style="padding:10px; border-radius:8px; background:var(--bg-raised); border:1px solid var(--border-subtle); font-size:12px; color:var(--text-secondary); line-height:1.4;">
                <strong>Change Note:</strong> ${esc(activeVer.change_note)}
              </div>
            ` : ''}
          </div>
        `;
      }

      // Render Drafts List
      let draftsHtml = '';
      if (!drafts.length) {
        draftsHtml = `
          <div style="padding:16px; text-align:center; color:var(--text-tertiary); font-size:12.5px;">
            No draft programs in progress.
          </div>
        `;
      } else {
        draftsHtml = drafts.map(d => {
          const p = d.program || {};
          const created = d.created_at ? new Date(d.created_at).toLocaleDateString() : '—';
          return `
            <div class="card card-hover" style="margin-bottom:10px; padding:12px; display:flex; justify-content:space-between; align-items:center; background:var(--bg-card); border:1px solid var(--border-subtle);">
              <div>
                <div style="font-weight:600; font-size:13.5px; color:var(--text-primary);">${esc(p.phase || 'Phase 1')} Draft</div>
                <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">
                  Created ${created} · ${esc(p.days_per_week || 3)} days/wk
                </div>
              </div>
              <div style="display:flex; gap:6px;">
                <button class="btn btn-primary btn-xs" onclick="Dashboard.publishDraftDirect('${d.id}', '${clientId}')">📤 Publish to Client</button>
                <button class="btn btn-ghost btn-xs" onclick="Dashboard.editDraft('${d.id}', '${clientId}')">✏ Edit</button>
                <button class="btn btn-ghost btn-xs text-rose" onclick="Dashboard.archiveDraft('${d.id}', '${clientId}')">🗄 Archive</button>
              </div>
            </div>
          `;
        }).join('');
      }

      // Render History / Scheduled List
      let historyHtml = '';
      if (!history.length) {
        historyHtml = `
          <div style="padding:16px; text-align:center; color:var(--text-tertiary); font-size:12.5px;">
            No timeline logs found yet.
          </div>
        `;
      } else {
        historyHtml = history.map(h => {
          const p = h.program || {};
          const dateStr = h.published_at ? new Date(h.published_at).toLocaleDateString() : '—';
          
          let badgeClass = 'badge-secondary';
          let statusText = h.status;
          if (h.status === 'superseded') {
            badgeClass = 'badge-neutral';
            statusText = 'Superseded';
          } else if (h.status === 'archived') {
            badgeClass = 'badge-neutral';
            statusText = 'Archived';
          } else if (h.status === 'scheduled') {
            badgeClass = 'badge-info';
            statusText = 'Scheduled';
          }

          return `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid var(--border-subtle);">
              <div>
                <div style="display:flex; align-items:center; gap:8px;">
                  <span class="badge ${badgeClass}" style="font-size:11px; padding:1px 5px;">${statusText}</span>
                  <span style="font-weight:600; font-size:13px; color:var(--text-primary);">${esc(p.phase || 'Phase 1')}</span>
                </div>
                <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">
                  Published ${dateStr} ${h.change_note ? ' · ' + esc(h.change_note) : ''}
                </div>
              </div>
              <div style="display:flex; gap:4px;">
                <button class="btn btn-ghost btn-xs" onclick="Dashboard.previewVersion('${h.id}')">👁 View Client Version</button>
                <button class="btn btn-ghost btn-xs" onclick="Dashboard.duplicateAsDraft('${h.id}', '${clientId}')">📋 Revise as Draft</button>
              </div>
            </div>
          `;
        }).join('');
      }

      el.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
          <h2 style="font-size:15px; font-weight:700; color:var(--text-primary); margin:0;">${esc(clientName)}'s Program Workspace</h2>
          <button class="btn btn-primary btn-sm" onclick="Dashboard.createBlankDraft('${clientId}')">+ Build New Program</button>
        </div>

        <div class="row">
          <div class="col-8" style="display:flex; flex-direction:column; gap:20px;">
            <!-- Active Program -->
            <div>
              <div style="font-size:11px; font-weight:700; letter-spacing:1px; text-transform:uppercase; color:var(--text-tertiary); margin-bottom:8px;">Current Published Program</div>
              ${activeCardHtml}
            </div>

            <!-- Drafts -->
            <div>
              <div style="font-size:11px; font-weight:700; letter-spacing:1px; text-transform:uppercase; color:var(--text-tertiary); margin-bottom:8px;">Draft Program</div>
              ${draftsHtml}
            </div>
          </div>

          <!-- History Timeline -->
          <div class="col-4">
            <div class="card" style="padding:16px; background:var(--bg-card);">
              <div style="font-size:11px; font-weight:700; letter-spacing:1px; text-transform:uppercase; color:var(--text-tertiary); margin-bottom:12px;">Version Timeline</div>
              <div style="display:flex; flex-direction:column; max-height:450px; overflow-y:auto; padding-right:4px;">
                ${historyHtml}
              </div>
            </div>
          </div>
        </div>
      `;
    } catch (e) {
      el.innerHTML = `
        <div class="alert alert-error" style="padding:16px; border-radius:8px; background:color-mix(in srgb,var(--rose) 10%,transparent); border:1px solid color-mix(in srgb,var(--rose) 25%,transparent); color:var(--rose); font-size:13px; text-align:center;">
          Could not load Program Workspace. Please refresh and try again.
        </div>
      `;
      console.error('Error rendering program workspace:', e?.message || String(e));
    }
  }

  // Change-note markers used to tell the two draft workflows apart without a
  // schema change. The publish flow overwrites change_note with the coach's real
  // note, so these never linger past publish.
  const EDIT_DRAFT_NOTE  = 'Editing current program';
  const BLANK_DRAFT_NOTE = 'New blank program';

  // Insert one draft version row and return its id. RLS (cpv_write) restricts
  // this to admin or the client's assigned coach; a client cannot insert.
  async function _createDraftVersion(clientId, program, changeNote) {
    let coachId = null;
    try { coachId = Auth.getUser()?.id || null; } catch {}
    const { data, error } = await sb.from('client_program_versions').insert({
      client_id:  clientId,
      coach_id:   coachId,
      program,
      published:  false,
      status:     'draft',
      change_note: changeNote,
      created_by: coachId,
    }).select('id').single();
    if (error) throw error;
    return data.id;
  }

  // Edit Current Program — clone the client's ACTIVE published version into a
  // draft and open it in the editor. Never mutates client_programs.program; the
  // live program only changes when the draft is published via the RPC.
  // Dup-guard: if an edit-of-current draft is already in progress, reopen the
  // newest one instead of spawning a duplicate on repeated clicks.
  async function editCurrentProgram(clientId, activeVersionId) {
    if (!clientId || !activeVersionId) return;
    try {
      const { data: existing } = await sb.from('client_program_versions')
        .select('id')
        .eq('client_id', clientId)
        .eq('status', 'draft')
        .eq('published', false)
        .eq('change_note', EDIT_DRAFT_NOTE)
        .order('created_at', { ascending: false })
        .limit(1);
      if (existing && existing[0]) {
        toast('Reopening your in-progress edit of the current program.', 'info');
        await editDraft(existing[0].id, clientId);
        return;
      }
      // Clone the active published version's program into a fresh draft.
      const { data: active, error: fetchErr } = await sb.from('client_program_versions')
        .select('program')
        .eq('id', activeVersionId)
        .single();
      if (fetchErr) throw fetchErr;
      const draftId = await _createDraftVersion(clientId, active.program, EDIT_DRAFT_NOTE);
      toast('Editing a copy of the current program. Publishing will make it live.', 'success');
      await renderProgramsList();
      await editDraft(draftId, clientId);
    } catch (e) {
      toast('Failed to open the current program for editing: ' + e.message, 'error');
    }
  }

  // Build New Program — start from a blank scaffold (does NOT clone the active
  // program). Draft-only until explicitly published.
  async function createBlankDraft(clientId) {
    if (!clientId) return;
    try {
      // Guard against accidental duplicate drafts from repeated clicks.
      const { data: anyDraft } = await sb.from('client_program_versions')
        .select('id')
        .eq('client_id', clientId)
        .eq('status', 'draft')
        .eq('published', false)
        .limit(1);
      if (anyDraft && anyDraft[0]) {
        if (!confirm('This client already has a draft in progress. Start a separate blank program anyway?')) return;
      }
      const blankProgram = {
        phase: 'Phase 1',
        days_per_week: 3,
        split_label: 'Full Body Split',
        workouts: [
          { id: 'A', label: 'Workout A', warmup: [], main: [], cooldown: [] }
        ],
        schedule: ['A', 'A', 'A'],
        daily_routine_tasks: []
      };
      const draftId = await _createDraftVersion(clientId, blankProgram, BLANK_DRAFT_NOTE);
      toast('Blank program draft created. Opening editor...', 'success');
      await renderProgramsList();
      await editDraft(draftId, clientId);
    } catch (e) {
      toast('Failed to create blank draft: ' + e.message, 'error');
    }
  }

  // Revise a specific (usually historical) version into a new draft. Used by the
  // History list; distinct from editing the single current program.
  async function duplicateAsDraft(versionId, clientId) {
    if (!versionId) return;
    try {
      const { data: ver, error: fetchErr } = await sb.from('client_program_versions')
        .select('program')
        .eq('id', versionId)
        .single();
      if (fetchErr) throw fetchErr;
      const draftId = await _createDraftVersion(clientId, ver.program, 'Revised from a previous version');
      toast('Program duplicated as draft. Opening editor...', 'success');
      await renderProgramsList();
      await editDraft(draftId, clientId);
    } catch (e) {
      toast('Failed to duplicate: ' + e.message, 'error');
    }
  }

  async function editDraft(versionId, clientId) {
    if (!versionId) return;
    try {
      const { data: ver, error } = await sb.from('client_program_versions')
        .select('program, client:profiles!client_program_versions_client_id_fkey(full_name, email)')
        .eq('id', versionId)
        .single();
      if (error) throw error;
      
      const name = ver.client?.full_name || ver.client?.email || 'Client';
      
      // Load editor container inside modal
      ProgramPublish.render({
        program: ver.program,
        clientId: clientId,
        clientName: name,
        isDraft: true,
        versionId: versionId,
        containerId: 'program-edit-container'
      });
      
      openModal('modal-program-edit');
    } catch (e) {
      toast('Failed to load draft editor: ' + e.message, 'error');
    }
  }

  async function publishDraftDirect(versionId, clientId) {
    if (!versionId) return;
    try {
      const { data: ver, error } = await sb.from('client_program_versions')
        .select('program, client:profiles!client_program_versions_client_id_fkey(full_name, email)')
        .eq('id', versionId)
        .single();
      if (error) throw error;
      
      const name = ver.client?.full_name || ver.client?.email || 'Client';
      
      // Load into ProgramPublish silently so we can trigger the modal directly
      ProgramPublish.render({
        program: ver.program,
        clientId: clientId,
        clientName: name,
        isDraft: true,
        versionId: versionId,
        containerId: 'program-edit-container'
      });
      
      // Open modal trigger
      const panel = document.getElementById('program-edit-container');
      const pubBtn = panel ? panel.querySelector('#pp-publish') : null;
      if (pubBtn) {
        pubBtn.click();
      }
    } catch (e) {
      toast('Failed to open publish modal: ' + e.message, 'error');
    }
  }

  async function archiveDraft(versionId, clientId) {
    if (!versionId) return;
    if (!confirm('Archive this draft program? It will be moved to History.')) return;
    try {
      const { error } = await sb.from('client_program_versions')
        .update({ status: 'archived', updated_at: new Date().toISOString() })
        .eq('id', versionId);
      if (error) throw error;
      
      toast('Draft archived.', 'success');
      renderProgramsList();
    } catch (e) {
      toast('Failed to archive draft: ' + e.message, 'error');
    }
  }

  async function previewVersion(versionId) {
    if (!versionId) return;
    const body = document.getElementById('prev-modal-body');
    const title = document.getElementById('prev-modal-title');
    if (!body || !title) return;
    
    body.innerHTML = '<div style="text-align:center;padding:40px"><span class="spinner"></span></div>';
    title.textContent = 'Program Preview';
    openModal('modal-program-preview');

    try {
      const { data: ver, error } = await sb.from('client_program_versions')
        .select('program, change_note, status, published_at, client:profiles!client_program_versions_client_id_fkey(full_name, email)')
        .eq('id', versionId)
        .single();
      if (error) throw error;
      
      const clientName = ver.client?.full_name || ver.client?.email || 'Client';
      const p = ver.program || {};
      const workouts = p.workouts || [];
      const dailyTasks = p.daily_routine_tasks || [];
      const when = ver.published_at ? new Date(ver.published_at).toLocaleString() : 'Unpublished (Draft)';
      
      title.textContent = `${clientName} — ${p.phase || 'Program'} Preview`;
      
      let workoutsHtml = '';
      if (!workouts.length) {
        workoutsHtml = '<p style="color:var(--text-tertiary);">No workouts structured.</p>';
      } else {
        workoutsHtml = workouts.map((wk, wi) => {
          const wKey = wk.id || String.fromCharCode(65 + wi);
          const name = wk.label || `Day ${wi + 1}`;
          
          const sectionHtml = (secName, list) => `
            <div style="margin-top:10px;">
              <strong style="font-size:11.5px; text-transform:uppercase; color:var(--nc-teal);">${secName}</strong>
              <ul style="margin:5px 0 0 20px; padding:0; font-size:13px; line-height:1.5; color:var(--text-primary);">
                ${list && list.length ? list.map(ex => `
                  <li>
                    <strong>${esc(ex.name || 'Exercise')}</strong>
                    ${ex.sets ? ` · ${esc(ex.sets)} sets` : ''}
                    ${ex.reps ? ` · ${esc(ex.reps)}` : ''}
                    ${ex.intensity ? ` · ${esc(ex.intensity)}` : ''}
                    ${ex.rest ? ` · ${esc(ex.rest)} rest` : ''}
                  </li>
                `).join('') : '<li style="color:var(--text-muted)">Empty</li>'}
              </ul>
            </div>
          `;
          
          return `
            <div class="card" style="margin-bottom:12px; padding:12px; background:var(--bg-raised); border:1px solid var(--border-subtle);">
              <div style="font-weight:700; font-size:13.5px; color:var(--text-primary); border-bottom:1px solid var(--border-subtle); padding-bottom:6px; margin-bottom:8px;">
                ${esc(name)} (ID: ${esc(wKey)})
              </div>
              ${sectionHtml('Warmup', wk.warmup)}
              ${sectionHtml('Conditioning', wk.main)}
              ${sectionHtml('Cooldown', wk.cooldown)}
            </div>
          `;
        }).join('');
      }

      let routineHtml = '';
      if (!dailyTasks.length) {
        routineHtml = '<p style="color:var(--text-tertiary);">No daily routine tasks.</p>';
      } else {
        routineHtml = `
          <ul style="margin:5px 0 0 20px; padding:0; font-size:13px; line-height:1.5; color:var(--text-primary);">
            ${dailyTasks.map(t => `<li><strong>${esc(t.label || t.name)}</strong>${t.meta || t.note ? ` — ${esc(t.meta || t.note)}` : ''}</li>`).join('')}
          </ul>
        `;
      }

      body.innerHTML = `
        <div style="margin-bottom:14px; font-size:12.5px; color:var(--text-secondary); border-bottom:1px solid var(--border-subtle); padding-bottom:10px;">
          <strong>Status:</strong> <span class="badge">${esc(ver.status)}</span><br/>
          <strong>Updated:</strong> ${when}<br/>
          <strong>Change Note:</strong> <em>${esc(ver.change_note || 'None')}</em>
        </div>
        
        <h4 style="margin-top:14px; margin-bottom:10px; font-size:14px; font-weight:700; color:var(--text-primary);">Program Split &amp; Workouts</h4>
        ${workoutsHtml}
        
        <h4 style="margin-top:18px; margin-bottom:10px; font-size:14px; font-weight:700; color:var(--text-primary);">Daily Routine Tracker Tasks</h4>
        ${routineHtml}
      `;
    } catch (e) {
      body.innerHTML = `<div class="alert alert-error">Failed to load preview: ${esc(e.message)}</div>`;
    }
  }


  // ═══════════════════════════════════════════════════════════
  //  POPULATE CLIENT SELECTS
  // ═══════════════════════════════════════════════════════════

  async function _populateClientSelects() {
    if (!Auth.isAdminOrCoach()) return;
    try {
      let q = sb.from('profiles')
        .select('id, full_name, email, current_phase')
        .eq('role', 'client')
        .order('full_name');
      
      if (Auth.isCoach && Auth.isCoach()) {
        q = q.eq('assigned_coach', Auth.getUser()?.id);
      }
      
      const { data, error } = await q;
      if (error) throw error;
      if (!data) return;

      ['ns-client-select','sub-client','pu-client','program-client-select'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const placeholder = el.options[0];
        const keep = el.value;   // rebuilding the list used to wipe the coach's current pick (Phase Upgrade, Add Client)
        el.innerHTML = '';
        if (placeholder) el.appendChild(placeholder);
        data.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.id;
          opt.textContent = c.full_name || c.email || ('Client ' + c.id.substring(0, 8));
          opt.dataset.phase = c.current_phase || 'Phase 1';
          el.appendChild(opt);
        });
        if (keep && [...el.options].some(o => o.value === keep)) el.value = keep;
      });

      // Coach dropdown for Add Client — admin-only (BUG 4). A coach never picks
      // the owning coach (their new clients auto-assign to them), so we hide the
      // selector and show a short note instead.
      const coachSel   = document.getElementById('ac-coach');
      const coachGroup = document.getElementById('ac-coach-group');
      const coachNote  = document.getElementById('ac-coach-note');
      if (Auth.isAdmin && Auth.isAdmin()) {
        if (coachGroup) coachGroup.style.display = '';
        if (coachNote)  coachNote.style.display  = 'none';
        const { data: coaches } = await sb.from('profiles')
          .select('id, full_name, email').in('role',['coach','admin']);
        if (coachSel && coaches) {
          // Reset to the placeholder before repopulating so repeated refreshes
          // (e.g. after creating a client) never duplicate the options.
          const placeholder = coachSel.options[0];
          coachSel.innerHTML = '';
          if (placeholder) coachSel.appendChild(placeholder);
          coaches.forEach(c => {
            const opt = document.createElement('option');
            opt.value = c.id;
            opt.textContent = c.full_name || c.email;
            coachSel.appendChild(opt);
          });
        }
      } else {
        if (coachGroup) coachGroup.style.display = 'none';
        if (coachNote)  coachNote.style.display  = '';
      }
    } catch (err) {
      console.error('[Dashboard] Failed to populate client selects:', err?.message || String(err));
    }
  }

  // BUG 1 — after the client roster changes (e.g. a new client is created),
  // refresh the KPI cards and Billing slot usage *if* the user is looking at
  // them. The roster table and <select>s are refreshed by their own callers.
  function refreshAfterRosterChange() {
    const isActive = (id) => document.getElementById('section-' + id)?.classList.contains('active');
    if (isActive('dashboard') && Auth.isAdminOrCoach && Auth.isAdminOrCoach()) {
      loadDashboardStats();
    }
    if (isActive('billing') && typeof Billing !== 'undefined') {
      Billing.render?.();
    }
  }

  // "+ Session" on the Clients list. It used to fill only the name and phase, so the wizard, the transcript assistant and
  // the Reactive Graph did not know which client was open. This picks the client in the dropdown and takes the same
  // path as choosing them by hand.
  async function startSessionFor(clientId, name, phase) {
    showSection('new-session');
    const picked = () => {
      const sel = document.getElementById('ns-client-select');
      if (!sel || ![...sel.options].some(o => o.value === clientId)) return false;
      sel.value = clientId;
      fillClientFromSelect();
      return true;
    };
    if (picked()) return;
    await _populateClientSelects();          // the list may not have loaded yet
    if (picked()) return;
    const nameEl = document.getElementById('ns-name');
    const phaseEl = document.getElementById('ns-phase');
    if (nameEl) nameEl.value = name || '';
    if (phaseEl) phaseEl.value = phase || 'Phase 1';
  }
  // ── Unsaved Objective entries ──────────────────────────────────
  // The Objective form is stored only when the coach presses Generate. Switching client kept the previous client's numbers
  // in the form, and closing the tab dropped anything typed. "Dirty" means: differs from the form's own defaults, or from
  // the values at the last successful save. Nothing is stored anywhere new.
  const _NS_AUTOFILLED = new Set(['ns-client-select', 'ns-name', 'ns-phase']);
  let _nsBaseline = null;       // null = compare with the form's defaults
  let _nsActiveClient = '';     // the client the form currently belongs to
  const _nsFields = () => [...document.querySelectorAll('#section-new-session [id^="ns-"]')]
    .filter(el => !_NS_AUTOFILLED.has(el.id) && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName));
  const _nsIsToggle = (el) => el.type === 'checkbox' || el.type === 'radio';
  const _nsDefaultOf = (el) => {
    if (_nsIsToggle(el)) return String(el.defaultChecked);
    if (el.tagName === 'SELECT') return (el.querySelector('option[selected]') || el.options[0] || {}).value ?? '';
    return el.defaultValue;
  };
  const _nsSnapshot = () => JSON.stringify(_nsFields().map(el => [el.id, _nsIsToggle(el) ? String(el.checked) : el.value]));
  const _nsDefaultSnapshot = () => JSON.stringify(_nsFields().map(el => [el.id, _nsDefaultOf(el)]));
  const _nsIsDirty = () => _nsSnapshot() !== (_nsBaseline ?? _nsDefaultSnapshot());
  const _nsMarkSaved = () => { _nsBaseline = _nsSnapshot(); };
  function _nsClear() {
    _nsFields().forEach(el => {
      if (_nsIsToggle(el)) el.checked = el.defaultChecked; else el.value = _nsDefaultOf(el);
      el.dispatchEvent(new Event('input', { bubbles: true }));   // lets the body map and scores follow the cleared form
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    window.NeuCoreResetJoints?.();
    _nsBaseline = null;
  }
  window.addEventListener('beforeunload', (e) => {
    if (_nsIsDirty()) { e.preventDefault(); e.returnValue = ''; }
  });
  // ── Phone navigation drawer ──────────────────────────────────
  // The menu button (and the dark overlay behind the drawer) call these. They were deleted in an old rewrite, which left the
  // phone's only route to Clients, Settings and Sign out dead.
  function _setDrawer(open) {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    const btn = document.getElementById('hamburger-btn');
    if (!sidebar) return;
    sidebar.classList.toggle('open', open);
    overlay?.classList.toggle('visible', open);
    btn?.setAttribute('aria-expanded', String(open));
  }
  function toggleSidebar() { _setDrawer(!document.getElementById('sidebar')?.classList.contains('open')); }
  function closeSidebar() { _setDrawer(false); }
  (function _wireDrawerOnce() {
    if (window.__ncDrawerWired) return;
    window.__ncDrawerWired = true;
    // choosing a destination closes the drawer; Escape closes it too
    document.addEventListener('click', (e) => {
      const sb = document.getElementById('sidebar');
      if (sb?.classList.contains('open') && e.target.closest('#sidebar .nav-item, #sidebar .nc-service-btn, #sidebar-signout')) closeSidebar();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSidebar(); });
  })();

  async function fillClientFromSelect() {
    const sel = document.getElementById('ns-client-select');
    if (!sel) return;
    const next = sel.value || '';
    if (next !== _nsActiveClient) {
      if (_nsIsDirty()) {
        const ok = await askConfirm({
          title: 'Switch client?',
          message: 'This assessment has entries that are not saved yet. Switching to another client clears them.\n\nPress Generate first if you want to keep them.',
          confirmLabel: 'Clear and switch',
          cancelLabel: 'Stay on this client',
          danger: true,
        });
        if (!ok) { sel.value = _nsActiveClient; return; }
      }
      _nsClear();
      _nsActiveClient = next;
    }
    refreshSprintView();
    const opt = sel.options[sel.selectedIndex];
    if (opt?.dataset?.phase) {
      const nameEl = document.getElementById('ns-name');
      const phaseEl = document.getElementById('ns-phase');
      if (nameEl) nameEl.value = opt.textContent;
      if (phaseEl) phaseEl.value = opt.dataset.phase;
    }
    // Phase 2 — boot the dual-mode subjective wizard for this client
    const clientId = sel.value || null;
    if (clientId && typeof RPMSubjective !== 'undefined') {
      RPMSubjective.init(clientId);
    }
    // Keep the Generate tab's active-session chip in sync.
    _refreshActiveSessionChip();
  }

  // ═══════════════════════════════════════════════════════════
  //  PHASE UPGRADE
  // ═══════════════════════════════════════════════════════════

  async function submitPhaseUpgrade() {
    const clientId = document.getElementById('pu-client')?.value;
    const newPhase = document.getElementById('pu-phase')?.value;
    const message  = document.getElementById('pu-message')?.value;

    if (!clientId) { toast('Select a client', 'error'); return; }

    // Reliability Sweep / Priority D — defensive re-validation.
    // Re-fetch current phase server-side (don't trust the modal dataset
    // alone — defends against direct call / DOM tampering / stale modal).
    const { data: prof } = await sb.from('profiles')
      .select('current_phase').eq('id', clientId).maybeSingle();
    const currentPhase = prof?.current_phase || 'Phase 1';

    const ord = (p) => {
      const m = String(p || '').match(/(\d+)/);
      return m ? parseInt(m[1], 10) : 0;
    };
    const curOrd = ord(currentPhase);
    const newOrd = ord(newPhase);

    if (newOrd === 0) { toast('Select a target phase', 'error'); return; }
    if (newOrd === curOrd) {
      toast(`Client is already on ${currentPhase}. No change made.`, 'info');
      return;
    }
    if (newOrd < curOrd) {
      toast('Downgrade not supported via this flow. Contact an admin.', 'error');
      return;
    }
    // Skip-phase upgrade confirmation (e.g. Phase 1 → Phase 3 directly).
    if (newOrd - curOrd >= 2) {
      if (!confirm(`Skip-phase upgrade from ${currentPhase} to ${newPhase} — proceed?`)) {
        return;
      }
    }

    // Fix C1 — authoritative, server-side phase change via RPC.
    // set_client_phase() enforces authorization (admin OR assigned coach),
    // valid phase, and the no-downgrade / no-same-phase rules, then performs
    // the protected UPDATE under the Fix-C2 bypass token. We celebrate ONLY
    // when the DB returns the updated row — never optimistically (the old
    // direct UPDATE silently no-op'd for non-admin coaches yet "succeeded").
    const { data: updated, error } = await sb.rpc('set_client_phase', {
      p_client_id: clientId,
      p_new_phase: newPhase,
    });
    if (error) { toast(error.message, 'error'); return; }
    const confirmedPhase = Array.isArray(updated) ? updated[0]?.current_phase : updated?.current_phase;
    if (confirmedPhase !== newPhase) {
      toast('Phase change did not take effect — please retry.', 'error');
      return;
    }

    // Best-effort celebration email. Its failure must NOT fake success —
    // the DB change is already confirmed above.
    try {
      const token = (await sb.auth.getSession()).data.session?.access_token;
      await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ type: 'phase_upgrade', client_id: clientId, new_phase: confirmedPhase, message })
      });
    } catch(e) { console.warn('Email send failed:', e?.message || String(e)); }

    toast(`Client upgraded to ${confirmedPhase}! 🎉`, 'success');
    showCelebration(confirmedPhase);
    closeModal('modal-phase-upgrade');
    await Clients.loadAll?.();
    await _populateClientSelects();
  }

  // ═══════════════════════════════════════════════════════════
  //  CELEBRATION OVERLAY
  // ═══════════════════════════════════════════════════════════

  function showCelebration(newPhase) {
    const overlay = document.getElementById('celebration-overlay');
    const phaseEl = document.getElementById('celebration-phase');
    if (overlay) overlay.classList.remove('hidden');
    if (phaseEl) phaseEl.textContent = newPhase;
    _launchConfetti();
  }

  function closeCelebration() {
    document.getElementById('celebration-overlay')?.classList.add('hidden');
    _stopConfetti();
  }

  let _confettiAF = null;
  function _launchConfetti() {
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width  = canvas.offsetWidth;
    canvas.height = canvas.offsetHeight;
    const colors = ['#c8f04a','#3df5c1','#f5426c','#f5c842','#ffffff'];
    const pieces = Array.from({ length: 80 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height - canvas.height,
      r: Math.random() * 6 + 3,
      c: colors[Math.floor(Math.random() * colors.length)],
      vx: (Math.random() - 0.5) * 2.5,
      vy: Math.random() * 3 + 1.5,
      angle: Math.random() * 360,
      spin: (Math.random() - 0.5) * 5,
    }));
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      pieces.forEach(p => {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angle * Math.PI / 180);
        ctx.fillStyle = p.c; ctx.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
        ctx.restore();
        p.x += p.vx; p.y += p.vy; p.angle += p.spin;
        if (p.y > canvas.height) { p.y = -10; p.x = Math.random() * canvas.width; }
      });
      _confettiAF = requestAnimationFrame(draw);
    };
    draw();
  }
  function _stopConfetti() {
    if (_confettiAF) { cancelAnimationFrame(_confettiAF); _confettiAF = null; }
  }

  // ═══════════════════════════════════════════════════════════
  //  MODAL HELPERS
  // ═══════════════════════════════════════════════════════════

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
    if (id === 'modal-add-subscription') {
      const startEl = document.getElementById('sub-start');
      if (startEl) { startEl.value = new Date().toISOString().split('T')[0]; }
      calcSubEndDate();
    }
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
  }

  // ── Themed dialogs ──────────────────────────────────────────────
  // `window.prompt` and `window.confirm` draw the browser's own dialog, which
  // sits outside the page entirely and cannot be styled — so every one of them
  // breaks out of the porcelain shell. These build the same thing from the
  // app's modal markup, so they inherit the real theme, radii and 44px targets.
  //
  // Both resolve a Promise: askText → string | null, askConfirm → boolean.
  // Cancel, Escape and a backdrop click all resolve the "declined" value, so a
  // caller can keep the `if (!answer) return;` shape it used with the native
  // dialog.
  function _dialog({ title, message, kind, defaultValue, confirmLabel, cancelLabel, danger, inputAttrs }) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'modal-overlay';
      const inputId = 'nc-dlg-input';
      overlay.innerHTML = `
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="nc-dlg-title">
          <div class="modal-header"><h3 id="nc-dlg-title"></h3></div>
          <div class="modal-body">
            <p class="nc-dlg-msg" style="margin:0;white-space:pre-line"></p>
            ${kind === 'text' ? `<div class="form-group" style="margin-top:14px">
              <input id="${inputId}" class="form-input" ${inputAttrs || ''}>
            </div>` : ''}
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" data-dlg="cancel"></button>
            <button type="button" class="btn btn-primary" data-dlg="ok"${danger ? ' style="background:var(--rose-700,#BE123C);border-color:var(--rose-700,#BE123C)"' : ''}></button>
          </div>
        </div>`;
      // textContent, not innerHTML — these strings carry client names.
      overlay.querySelector('#nc-dlg-title').textContent = title || '';
      overlay.querySelector('.nc-dlg-msg').textContent = message || '';
      overlay.querySelector('[data-dlg="cancel"]').textContent = cancelLabel || 'Cancel';
      overlay.querySelector('[data-dlg="ok"]').textContent = confirmLabel || 'Confirm';
      document.body.appendChild(overlay);

      const input = overlay.querySelector('#' + inputId);
      if (input && defaultValue != null) input.value = defaultValue;

      const declined = kind === 'text' ? null : false;
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        document.removeEventListener('keydown', onKey, true);
        overlay.remove();
        resolve(value);
      };
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); finish(declined); }
        else if (e.key === 'Enter' && kind === 'text') { e.preventDefault(); finish(input ? input.value : ''); }
      }
      overlay.querySelector('[data-dlg="cancel"]').onclick = () => finish(declined);
      overlay.querySelector('[data-dlg="ok"]').onclick = () => finish(kind === 'text' ? (input ? input.value : '') : true);
      overlay.onclick = (e) => { if (e.target === overlay) finish(declined); };
      document.addEventListener('keydown', onKey, true);

      (input || overlay.querySelector('[data-dlg="ok"]')).focus();
      if (input) input.select();
    });
  }

  const askText = (opts) => _dialog({ ...opts, kind: 'text' });
  const askConfirm = (opts) => _dialog({ ...opts, kind: 'confirm' });

  function calcSubEndDate() {
    const start  = document.getElementById('sub-start')?.value;
    const months = parseInt(document.getElementById('sub-plan')?.value || '3');
    if (!start) return;
    const end = new Date(start);
    end.setMonth(end.getMonth() + months);
    const endEl = document.getElementById('sub-end');
    if (endEl) endEl.value = end.toISOString().split('T')[0];
  }

  // ═══════════════════════════════════════════════════════════
  //  TOAST SYSTEM
  // ═══════════════════════════════════════════════════════════

  const _icons = { success: '✓', error: '✕', info: '◆', warning: '⚠' };

  function toast(msg, type = 'info', duration = 3500) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.innerHTML = `<span class="toast-icon">${_icons[type] || '◆'}</span><span class="toast-msg"></span>`;
    t.querySelector('.toast-msg').textContent = msg;
    // At most two on screen: older ones make way, so they never pile up over the page.
    while (container.children.length >= 2) container.firstElementChild.remove();
    container.appendChild(t);
    setTimeout(() => {
      t.classList.add('toast-leaving');
      setTimeout(() => t.remove(), 260);
    }, duration);
  }

  // ═══════════════════════════════════════════════════════════
  //  CHANGE PASSWORD
  // ═══════════════════════════════════════════════════════════

  async function submitChangePassword() {
    const newPass  = document.getElementById('cp-new')?.value;
    const confirm  = document.getElementById('cp-confirm')?.value;
    if (!newPass || newPass.length < 8) { toast('Password must be at least 8 characters', 'error'); return; }
    if (newPass !== confirm) { toast('Passwords do not match', 'error'); return; }
    try {
      await Auth.updatePassword(newPass);
      toast('Password updated successfully!', 'success');
      closeModal('modal-change-password');
      document.getElementById('cp-new').value = '';
      document.getElementById('cp-confirm').value = '';
    } catch(e) {
      toast(e.message, 'error');
    }
  }

  // ═══════════════════════════════════════════════════════════
  //  HELPERS
  // ═══════════════════════════════════════════════════════════

  function _phaseBadge(phase) {
    return phase === 'Phase 1' ? 'badge-phase1' : phase === 'Phase 2' ? 'badge-phase2' : 'badge-phase3';
  }

  // Stabilization Pass: shared empty-state helper. Every dashboard
  // module should call this (or window.UI.emptyState) instead of
  // hand-rolling the markup, so Assessment / Programs / Progression /
  // Notifications / Workouts all look identical. Optional `cta` =
  // { label, onclick } renders a button under the description.
  function _emptyState(icon, title, desc, cta) {
    const btn = cta
      ? `<button class="btn btn-primary" style="margin-top:14px" onclick="${cta.onclick}">${cta.label}</button>`
      : '';
    return `<div class="empty-state"><span class="empty-icon">${icon}</span>`
         + `<div class="empty-title">${title}</div>`
         + `<p class="empty-desc">${desc}</p>${btn}</div>`;
  }

  return {
    initShell, showSection, initTabs, setService, refreshSprintView,
    loadDashboardStats,
    refreshClientSelects: _populateClientSelects,
    refreshAfterRosterChange,
    generateProgram, buildManualProgram, previewWeb, renderProgramsList,
    exportProfessionalPDF,
    fillClientFromSelect, startSessionFor, toggleSidebar, closeSidebar,
    openClientInfoTab,
    submitPhaseUpgrade, showCelebration, closeCelebration,
    openModal, closeModal, askText, askConfirm, calcSubEndDate,
    submitChangePassword,
    populateProgressClientSelect,
    toast,
    emptyState: _emptyState,
    handleGlobalSearch,
    handleProgramClientChange,
    reloadCurrentPrograms: renderProgramsList,
    editCurrentProgram,
    createBlankDraft,
    duplicateAsDraft,
    editDraft,
    publishDraftDirect,
    archiveDraft,
    previewVersion,
  };

})();

window.Dashboard = Dashboard;
// Shortcut for HTML onclick
window.toast = Dashboard.toast;
