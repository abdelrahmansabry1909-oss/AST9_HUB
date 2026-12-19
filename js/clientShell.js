/* ═══════════════════════════════════════════════════════════════
   js/clientShell.js — Mobile client shell (Recovery Journey, S0)

   A role-gated bottom tab bar for clients on mobile. It is purely
   additive: it drives the EXISTING Dashboard.showSection() router, so
   no existing section, coach flow, or desktop layout is changed.

   Tabs (current routing):
     Today    -> dashboard         client home (status-first, S1)
     Train    -> client-train      guided recovery journey (S2)
     Progress -> client-progress   recovery momentum home (S3)
     Coach    -> client-coach      recovery support screen (S4)
     More     -> bottom sheet      Recovery / Wellness / Resources / Account (S4)

   init() is called from UI._showApp() after Dashboard.initShell(). For
   non-clients it removes the body flag and does nothing else.
   ═══════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  // Primary tab id -> existing section id (routed via Dashboard.showSection).
  const TAB_SECTION = {
    today:    'dashboard',
    train:    'client-train',
    progress: 'client-progress',
    coach:    'client-coach',
  };

  let _wired = false;

  // ── Appearance: Dark (default, as shipped) or Light (Porcelain) ─────────────
  // One word per device in local storage; nothing is sent anywhere. See docs/CLIENT_LIGHT_THEME_PLAN.md.
  const THEME_KEY = 'nc-client-theme';
  function getTheme() {
    try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; } catch (_) { return 'dark'; }
  }
  function _syncThemeControls(theme) {
    document.querySelectorAll('.nc-theme-switch [data-theme]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.theme === theme));
    });
  }
  function _applyTheme(theme) {
    document.body.classList.toggle('nc-client-light', theme === 'light');
    _syncThemeControls(theme);
  }
  function setTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    if (next === getTheme() && document.body.classList.contains('nc-client-light') === (next === 'light')) { _syncThemeControls(next); return; }
    try { localStorage.setItem(THEME_KEY, next); } catch (_) { /* private mode: the choice lasts until reload */ }
    _applyTheme(next);
    // Screens built in the old theme (charts, inline colours) are rebuilt by showing the current one again.
    const current = document.querySelector('.section.active')?.id?.replace(/^section-/, '');
    if (current && typeof Dashboard !== 'undefined') Dashboard.showSection(current);
    window.dispatchEvent(new CustomEvent('nc-theme-change', { detail: { theme: next } }));
  }
  function _switchHTML() {
    return `<div class="nc-theme-switch" role="group" aria-label="Appearance">
      <span class="nc-theme-switch__label">Appearance</span>
      <button type="button" data-theme="dark" aria-pressed="true">Dark</button>
      <button type="button" data-theme="light" aria-pressed="false">Light</button>
    </div>`;
  }
  function _mountThemeSwitch() {
    if (document.querySelector('.nc-theme-switch')) return;
    const account = [...document.querySelectorAll('#nc-more-sheet .nc-sheet-group')].find((g) => g.textContent.trim() === 'Account');
    if (account) account.insertAdjacentHTML('afterend', _switchHTML());
    document.querySelector('.sidebar-footer')?.insertAdjacentHTML('afterbegin', _switchHTML());
    document.querySelectorAll('.nc-theme-switch [data-theme]').forEach((b) => {
      b.addEventListener('click', () => setTheme(b.dataset.theme));
    });
    _syncThemeControls(getTheme());
  }

  function init() {
    const isClient = (typeof Auth !== 'undefined' && Auth.getRole && Auth.getRole() === 'client');
    if (!isClient) { document.body.classList.remove('nc-client', 'nc-client-light'); return; }
    document.body.classList.add('nc-client');
    _applyTheme(getTheme());           // before the first screen is built, so there is no flash
    _mountThemeSwitch();
    _wireOnce();
    setActive('today');            // _showApp lands on the client dashboard
  }

  function _wireOnce() {
    if (_wired) return;
    _wired = true;

    document.querySelectorAll('#nc-tabbar .nc-tab').forEach((btn) => {
      btn.addEventListener('click', () => go(btn.dataset.tab));
    });

    const sheet = document.getElementById('nc-more-sheet');
    sheet?.querySelector('.nc-sheet-scrim')?.addEventListener('click', closeMore);
    sheet?.querySelectorAll('[data-section]').forEach((link) => {
      link.addEventListener('click', () => {
        const id = link.dataset.section;
        closeMore();
        if (id === '__logout') { (typeof UI !== 'undefined') && UI.handleLogout?.(); return; }
        // Optional deep-link into a Progress disclosure (Recovery group).
        if (link.dataset.open) window._cpOpen = link.dataset.open;
        if (typeof Dashboard !== 'undefined') Dashboard.showSection(id);
        setActive(null);           // More destinations are not a primary tab
      });
    });
  }

  function go(tab) {
    if (tab === 'more') { openMore(); return; }
    const section = TAB_SECTION[tab];
    if (!section || typeof Dashboard === 'undefined') return;
    // Section content is mounted by the Dashboard.showSection loaders, shared
    // by these mobile tabs and the desktop client sidebar items (S3).
    Dashboard.showSection(section);
    setActive(tab);
  }

  function setActive(tab) {
    document.querySelectorAll('#nc-tabbar .nc-tab').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.tab === tab));
    });
  }

  let _morePrevFocus = null;
  function _moreKey(e) {
    const sheet = document.getElementById('nc-more-sheet');
    if (!sheet) return;
    if (e.key === 'Escape') { closeMore(); return; }
    ClientUtil.trapTab(e, sheet, '.nc-sheet-link');
  }
  function openMore() {
    const sheet = document.getElementById('nc-more-sheet');
    if (!sheet) return;
    _morePrevFocus = document.activeElement;
    sheet.classList.add('is-open');
    document.body.style.overflow = 'hidden';          // scroll-lock behind the sheet
    document.addEventListener('keydown', _moreKey);
    sheet.querySelector('.nc-sheet-link')?.focus();   // move focus into the sheet
  }
  function closeMore() {
    const sheet = document.getElementById('nc-more-sheet');
    if (!sheet) return;
    sheet.classList.remove('is-open');
    document.body.style.overflow = '';                // restore scroll
    document.removeEventListener('keydown', _moreKey);
    try { _morePrevFocus && _morePrevFocus.focus && _morePrevFocus.focus(); } catch (_) {}
  }

  window.ClientShell = { init, go, getTheme, setTheme };
})();
