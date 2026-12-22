/* ═════════════════════════════════════════════════
   NeuCore — Rest timer (client, between sets)

   Public surface (window.RestTimer):
     start(seconds, { label })   → starts a rest. Call it from a tap: the tap unlocks sound.
     skip()                      → ends the rest without the alarm
     add(seconds)                → gives a little more rest
     subscribe(fn)               → fn({ running, remaining, total, label, finished }) now and on every change; returns unsubscribe
     snapshot() / resume()

   Why it exists: the old countdown was a once-a-second interval inside one screen, so it
   stopped when the phone slept, froze when the client left the screen, and never rang.
   This one stores the END TIME, so the time left is always right however long the phone was
   away, and it is independent of any screen. A small Rest pill shows on every screen.

   What a web page can and cannot do:
     • Screen on, or app in the background: rings (sound + vibration) when the time is up.
     • Screen locked: a silent audio track keeps the page awake on most phones, and the
       lock-screen media card shows "Rest" with a counting bar. Phones differ (iPhone is the
       strictest), so this is best effort.
     • A real notification that wakes a fully asleep phone needs a service worker and server
       push, which this app does not have yet.
══════════════════════════════════════════════════ */
(function (root) {
  'use strict';

  const KEY = 'nc_rest_end';
  const MAX_LATE_MS = 5 * 60 * 1000;   // coming back later than this, the alarm is stale: stay quiet

  function create(env) {
    let endAt = null, total = 0, label = '', timer = null, lastFinished = false;
    const subs = new Set();

    const remaining = () => (endAt == null ? 0 : Math.max(0, Math.ceil((endAt - env.now()) / 1000)));
    const snapshot = () => ({ running: endAt != null, remaining: remaining(), total, label, finished: lastFinished });
    function emit() {
      const s = snapshot();
      if (endAt != null) env.lockScreen.update(s);
      subs.forEach((fn) => { try { fn(s); } catch (e) { /* one broken listener must not stop the rest */ } });
    }
    const stopTick = () => { if (timer) { env.clearInterval(timer); timer = null; } };
    const persist = () => env.storage.set(KEY, JSON.stringify({ endAt, total, label }));

    function finish(ring) {
      const late = endAt == null ? 0 : env.now() - endAt;
      endAt = null; stopTick(); env.storage.remove(KEY);
      lastFinished = !!(ring && late <= MAX_LATE_MS);
      if (lastFinished) env.alarm(); else env.lockScreen.stop();
      emit();
      lastFinished = false;
    }
    function check() {
      if (endAt == null) return;
      if (env.now() >= endAt) finish(true); else emit();
    }
    function tickLoop() { stopTick(); timer = env.setInterval(check, 250); }

    function start(seconds, opts) {
      const n = Math.round(Number(seconds));
      if (!(n > 0)) return;
      endAt = env.now() + n * 1000; total = n; label = (opts && opts.label) || '';
      persist();
      env.unlock();                       // inside the tap, so sound is allowed later
      env.lockScreen.start({ label, total });
      tickLoop(); emit();
    }
    function skip() { if (endAt != null) finish(false); }
    function add(seconds) {
      if (endAt == null) return;
      endAt += Math.round(Number(seconds) || 0) * 1000; total += Math.round(Number(seconds) || 0);
      persist(); emit();
    }
    // Page loaded or came back: pick up a rest that was running.
    function resume() {
      let saved = null;
      try { saved = JSON.parse(env.storage.get(KEY) || 'null'); } catch (e) { saved = null; }
      if (!saved || typeof saved.endAt !== 'number') return;
      endAt = saved.endAt; total = saved.total || 0; label = saved.label || '';
      if (env.now() >= endAt) { finish(true); return; }
      tickLoop(); emit();
    }
    function subscribe(fn) { subs.add(fn); fn(snapshot()); return () => subs.delete(fn); }

    return { start, skip, add, resume, check, subscribe, snapshot };
  }

  // ── the real browser environment ─────────────────────────────────────────────
  function wav(seconds, tone) {
    const rate = 8000, n = Math.round(rate * seconds), data = new Uint8Array(44 + n * 2), v = new DataView(data.buffer);
    const str = (o, s) => { for (let i = 0; i < s.length; i += 1) data[o + i] = s.charCodeAt(i); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i += 1) {
      const t = i / rate;
      const on = tone && (t % 0.4) < 0.22;                                   // beep, beep, beep
      v.setInt16(44 + i * 2, on ? Math.round(Math.sin(2 * Math.PI * 880 * t) * 0.5 * 32767) : 0, true);
    }
    return URL.createObjectURL(new Blob([data], { type: 'audio/wav' }));
  }

  function browserEnv() {
    let audio = null, silentUrl = null, beepUrl = null, lastTitle = 0, ctx = null;
    const ms = typeof navigator !== 'undefined' && navigator.mediaSession ? navigator.mediaSession : null;
    const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const play = (url, loop) => {
      if (!audio) return;
      audio.src = url; audio.loop = loop;
      const p = audio.play(); if (p && p.catch) p.catch(() => {});
    };
    return {
      now: () => Date.now(),
      setInterval: (fn, ms2) => setInterval(fn, ms2),
      clearInterval: (id) => clearInterval(id),
      storage: {
        get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
        set: (k, val) => { try { localStorage.setItem(k, val); } catch (e) { /* private mode: the timer still runs */ } },
        remove: (k) => { try { localStorage.removeItem(k); } catch (e) { /* same */ } },
      },
      unlock() {
        // A second, independent sound path: Web Audio, started inside the tap so Chrome lets it ring later.
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) { ctx = ctx || new AC(); if (ctx.state === 'suspended') ctx.resume(); }
        } catch (e) { ctx = null; }
        if (!audio) { audio = new Audio(); audio.preload = 'auto'; }
        silentUrl = silentUrl || wav(1, false);
        beepUrl = beepUrl || wav(1.4, true);
      },
      lockScreen: {
        start({ label, total }) {
          play(silentUrl || wav(1, false), true);   // a silent loop keeps the page awake while the screen is locked
          if (ms && typeof MediaMetadata !== 'undefined') {
            ms.metadata = new MediaMetadata({ title: `Rest ${clock(total)}`, artist: label || 'Between sets', album: 'NeuCore' });
            ms.playbackState = 'playing';
            try { ms.setActionHandler('pause', () => root.RestTimer.skip()); ms.setActionHandler('stop', () => root.RestTimer.skip()); ms.setActionHandler('nexttrack', () => root.RestTimer.add(15)); } catch (e) { /* a control this phone lacks */ }
          }
        },
        update({ remaining, total, label }) {
          if (!ms) return;
          try { if (ms.setPositionState && total > 0) ms.setPositionState({ duration: total, position: Math.min(total, Math.max(0, total - remaining)), playbackRate: 1 }); } catch (e) { /* not supported */ }
          const t = Date.now();
          if (typeof MediaMetadata !== 'undefined' && t - lastTitle > 4000) { lastTitle = t; ms.metadata = new MediaMetadata({ title: `Rest ${clock(remaining)}`, artist: label || 'Between sets', album: 'NeuCore' }); }
        },
        stop() {
          if (audio) { audio.pause(); }
          if (ms) { ms.playbackState = 'none'; ms.metadata = null; }
        },
      },
      alarm() {
        if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 600]);
        try {
          if (ctx) {
            if (ctx.state === 'suspended') ctx.resume();
            [0, 0.45, 0.9].forEach((at) => {            // three clear beeps
              const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
              o.type = 'sine'; o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
              g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.7, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
              o.start(t); o.stop(t + 0.32);
            });
          }
        } catch (e) { /* the audio element below still rings */ }
        play(beepUrl || wav(1.4, true), false);       // real sound through the same unlocked player
        if (audio) audio.onended = () => { if (ms) { ms.playbackState = 'none'; ms.metadata = null; } };
      },
    };
  }

  // ── the small Rest pill, shown on every screen while a rest runs ─────────────
  function mountPill(timer) {
    if (!document.getElementById('nc-rest-style')) {   // the Porcelain card forces 24px padding; these small cards need less
      const st = document.createElement('style');
      st.id = 'nc-rest-style';
      st.textContent = '#nc-rest-pill{padding:8px 8px 8px 16px !important}#nc-rest-over{padding:14px 14px 14px 18px !important}#nc-rest-pill .btn{padding:0 12px !important}#nc-rest-pill,#nc-rest-over{box-shadow:var(--shadow-xl) !important;border:1px solid var(--nc-border-strong) !important}#nc-rest-pill{overflow:hidden}#nc-rest-pill:not(.hidden),#nc-rest-over:not(.hidden){animation:nc-rest-in var(--t-base) var(--ease-out)}@keyframes nc-rest-in{from{opacity:0;translate:0 8px}}#nc-rest-pill [data-rt=bar]{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--nc-teal);transform-origin:left;transition:transform 1s linear}@media (prefers-reduced-motion:reduce){#nc-rest-pill,#nc-rest-over{animation:none}#nc-rest-pill [data-rt=bar]{transition:none}}';
      document.head.appendChild(st);
    }
    const pill = document.createElement('div');
    pill.id = 'nc-rest-pill';
    pill.setAttribute('role', 'group');
    pill.setAttribute('aria-label', 'Rest timer');
    pill.className = 'card hidden';
    pill.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(84px + env(safe-area-inset-bottom));z-index:850;display:flex;align-items:center;gap:10px;max-width:calc(100vw - 24px)';
    pill.innerHTML = `
      <span aria-hidden="true" class="badge nc-tone nc-tone--teal">Rest</span>
      <span data-rt="time" style="font-size:20px;font-weight:700;font-variant-numeric:tabular-nums;min-width:3.2ch">0:00</span>
      <span data-rt="live" role="status" class="sr-only"></span>
      <button type="button" data-rt="add" class="btn btn-ghost" style="min-height:44px;min-width:44px;padding:0 12px;white-space:nowrap">+15 s</button>
      <button type="button" data-rt="skip" class="btn btn-primary" style="min-height:44px;min-width:44px;padding:0 14px">Skip</button>
      <span data-rt="bar" aria-hidden="true"></span>`;
    document.body.appendChild(pill);
    // When the rest ends, a full-width banner stays until it is tapped, so the end cannot be missed even with the phone silent.
    const over = document.createElement('div');
    over.id = 'nc-rest-over';
    over.setAttribute('role', 'alert');
    over.className = 'card hidden';
    over.style.cssText = 'position:fixed;left:12px;right:12px;top:calc(12px + env(safe-area-inset-top));z-index:900;display:flex;align-items:center;gap:12px';
    over.innerHTML = `
      <span style="flex:1;min-width:0"><span style="display:block;font-size:17px;font-weight:700">Rest over</span><span style="display:block;font-size:13px;color:var(--text-secondary);margin-top:2px">Time for your next set.</span></span>
      <button type="button" data-rt="gotit" class="btn btn-primary" style="min-height:44px;min-width:44px;padding:0 18px">Got it</button>`;
    document.body.appendChild(over);
    let overTimer = null;
    const hideOver = () => { clearTimeout(overTimer); over.classList.add('hidden'); };
    over.querySelector('[data-rt="gotit"]').addEventListener('click', hideOver);
    const q = (k) => pill.querySelector(`[data-rt="${k}"]`);
    let hideTimer = null;
    q('add').addEventListener('click', () => timer.add(15));
    q('skip').addEventListener('click', () => timer.skip());
    // A new rest starts full without sweeping up from the empty bar left by the last one.
    function setBar(s) {
      const b = q('bar'), ratio = s.total > 0 ? Math.min(1, s.remaining / s.total) : 0;
      if (ratio >= 1) { b.style.transition = 'none'; b.style.transform = 'scaleX(1)'; void b.offsetWidth; b.style.transition = ''; } else b.style.transform = `scaleX(${ratio})`;
    }
    timer.subscribe((s) => {
      clearTimeout(hideTimer);
      if (s.running) { hideOver(); pill.classList.remove('hidden'); q('time').textContent = `${Math.floor(s.remaining / 60)}:${String(s.remaining % 60).padStart(2, '0')}`; setBar(s); return; }
      if (s.finished) {
        q('time').textContent = 'Done'; q('bar').style.transform = 'scaleX(0)'; q('live').textContent = 'Rest over. Time for your next set.';
        pill.classList.remove('hidden');
        hideTimer = setTimeout(() => pill.classList.add('hidden'), 8000);
        over.classList.remove('hidden');
        clearTimeout(overTimer); overTimer = setTimeout(hideOver, 60000);
        return;
      }
      pill.classList.add('hidden');
    });
  }

  const api = { create };
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const timer = create(browserEnv());
    Object.assign(api, timer);
    api.create = create;
    const boot = () => {
      mountPill(timer);
      timer.resume();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) timer.check(); });
      window.addEventListener('pageshow', () => timer.check());
    };
    if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
  }
  root.RestTimer = api;
})(typeof window !== 'undefined' ? window : globalThis);
