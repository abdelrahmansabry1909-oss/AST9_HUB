import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// _esc turns ' into &#39;, which the browser turns back into ' before an onclick runs, so a name inside
// a JS string in onclick can break out of it. Names and URLs go through data-* attributes instead.
const files = ['js/clients.js', 'js/exerciseUI.js'];
const FREE_TEXT = /'\$\{_esc\((c\.full_name|c\.email|ex\.name|ex\.video_url)/;

for (const f of files) {
  test(`${f}: no free-text value is placed inside a JS string in an onclick`, () => {
    const bad = readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').split('\n')
      .map((l, i) => [i + 1, l]).filter(([, l]) => l.includes('onclick=') && FREE_TEXT.test(l));
    assert.deepEqual(bad.map(([n]) => n), []);
  });
}

test('the client row name and goal are escaped where they are printed', () => {
  const js = readFileSync(new URL('../../js/clients.js', import.meta.url), 'utf8');
  assert.match(js, /<div class="name">\$\{_esc\(c\.full_name/);
  assert.match(js, /<div class="sub">\$\{_esc\(c\.goal/);
});

test('a hostile name read through dataset arrives as plain text', () => {
  // what the browser does: attribute value decoded once, handed over as a string, never parsed as code
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
  const hostile = `');alert(1);//`;
  const attr = `data-name="${esc(hostile)}"`;
  const decoded = attr.slice(11, -1).replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  assert.equal(decoded, hostile);
});

const load = (f) => readFileSync(new URL(`../../js/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const CLIENTS = load('clients.js'), DASH = load('dashboard.js'), REPORT = load('progressReport.js');
const HOSTILE = [`a');X();('`, '<img src=x onerror=1>'];
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert.ok(i >= 0 && j > i, `${a} not found`); return s.slice(i, j); };
const decode = (s) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const query = (data) => { const p = new Proxy({}, { get: (_, k) => (k === 'then' ? (r) => r({ data, count: data.length }) : () => p) }); return p; };

// Does what a click does: decode the attributes once, then run the onclick as code.
function clickAll(html) {
  const calls = []; let injected = 0;
  const spy = () => new Proxy({}, { get: (_, k) => (...a) => calls.push([k, ...a]) });
  for (const [tag] of html.matchAll(/<button\b[^"<>]*(?:"[^"]*"[^"<>]*)*>/g)) {
    const attr = (n) => { const m = tag.match(new RegExp(`\\s${n}="([^"]*)"`)); return m && decode(m[1]); };
    const code = attr('onclick');
    if (!code) continue;
    vm.runInNewContext(`(function () { ${code}\n}).call(btn)`, {
      X: () => { injected += 1; }, window: {}, Dashboard: spy(), Clients: spy(), MovementLimits: spy(),
      btn: { dataset: { name: attr('data-name'), phase: attr('data-phase') } },
    });
  }
  return { calls, injected };
}

for (const bad of HOSTILE) {
  test(`clients table and attention rows treat ${bad} as text`, async () => {
    for (const lapsed of [true, false]) {
      const els = {};
      const profiles = [{ id: 'c1', full_name: bad, email: bad, current_phase: bad, goal: bad, assigned_coach: 'c1' }];
      const pulse = [{ client_id: 'c1', severity: 3, pulse_status: 'at_risk', effective_status: lapsed ? 'expired' : 'active' }];
      const ctx = vm.createContext({
        window: {}, console,
        document: { getElementById: (id) => (els[id] ??= { innerHTML: '', nodeType: 1 }) },
        Auth: { isAdmin: () => true, isCoach: () => false, isAdminOrCoach: () => true, getUser: () => ({ id: 'u' }) },
        sb: { from: (t) => query(t === 'profiles' ? profiles : t === 'v_client_pulse' ? pulse : []) },
      });
      vm.runInContext(CLIENTS, ctx);
      await ctx.window.Clients.loadAll();
      await ctx.window.Clients.renderNeedsAttention();
      const html = els['clients-tbody'].innerHTML + els['clients-needs-attention'].innerHTML;
      assert.ok(!html.includes('<img'));
      const { calls, injected } = clickAll(html);
      assert.equal(injected, 0);
      for (const fn of ['startSessionFor', 'prepPhaseUpgrade', 'removeClient', 'openCoach', 'openRecovery', 'nudgeClient', ...(lapsed ? ['reactivateClient'] : [])]) {
        const hits = calls.filter((c) => c[0] === fn);
        assert.ok(hits.length, `${fn} button missing`);
        hits.forEach((c) => assert.equal(c[2], bad));
      }
      assert.equal(calls.find((c) => c[0] === 'startSessionFor')[3], bad);
    }
  });

  test(`toast shows ${bad} as text`, () => {
    const msg = {}, el = { querySelector: () => msg, classList: { add() {} } };
    const ctx = vm.createContext({ bad, setTimeout() {}, document: { getElementById: () => ({ children: [], appendChild() {} }), createElement: () => el } });
    vm.runInContext(`${cut(DASH, '  const _icons = {', '  async function submitChangePassword')}\ntoast(bad);`, ctx);
    assert.ok(!el.innerHTML.includes(bad));
    assert.equal(msg.textContent, bad);
  });

  test(`dashboard cards and web preview escape ${bad}`, async () => {
    const els = {}; let blob = '';
    const row = { id: 'c1', full_name: bad, email: bad, goal: bad, current_phase: bad, phase: bad, created_at: '2026-01-01', client: { full_name: bad } };
    const sel = { value: 'c1234567890', selectedIndex: 1, options: [{}, { textContent: bad }] };
    const ctx = vm.createContext({
      console, window: { open() {} }, URL: { createObjectURL() {} }, Blob: class { constructor(p) { blob = p[0]; } },
      Auth: { isAdminOrCoach: () => true, isCoach: () => false, getUser: () => ({ id: 'u' }) },
      sb: { from: () => query([row]) }, _setStat() {}, _gv: () => bad, _emptyState() {},
      document: { getElementById: (id) => (id === 'ns-client-select' ? sel : (els[id] ??= { innerHTML: '', textContent: bad })) },
    });
    vm.runInContext([
      cut(DASH, '  const esc = ', '  // ═'),
      cut(DASH, '  function _activeSessionClient', '\n  // '),
      cut(DASH, '  async function _loadSessionsStatAndRecent', '  function _setStat'),
      cut(DASH, '  async function _renderRecentClients', '  // Intelligent'),
      cut(DASH, '  function previewWeb', '  // Priority A'),
      cut(DASH, '  function _phaseBadge', '  // Stab'),
    ].join('\n'), ctx);
    await vm.runInContext('(async () => { _refreshActiveSessionChip(); previewWeb(); await _loadSessionsStatAndRecent(); await _renderRecentClients(); })()', ctx);
    for (const html of [els['gen-active-session'].innerHTML, els['recent-sessions-list'].innerHTML, els['dashboard-clients-list'].innerHTML, blob]) {
      assert.ok(html.length > 50, 'nothing rendered');
      assert.ok(!html.includes(bad));
    }
  });

  test(`progress report escapes ${bad}`, () => {
    const ctx = vm.createContext({ window: {}, args: [{ full_name: bad, current_phase: bad }, [{ phase: bad, session_date: '2026-01-01' }], [], { phase_deficiencies: { [bad]: [bad] }, worst_case_scenario: bad }] });
    vm.runInContext(load('clientUtil.js'), ctx);
    ctx.ClientUtil = ctx.window.ClientUtil;
    const html = vm.runInContext(`${cut(REPORT, '  function _buildReportHTML', '  // ─── Quick')}\n_buildReportHTML(...args)`, ctx);
    assert.ok(!html.includes(bad));
  });
}

test('clients.js inline handlers interpolate only ids and fixed filter values', () => {
  const used = [...CLIENTS.matchAll(/\son[a-z]+="([^"]*)"/g)].flatMap((m) => [...m[1].matchAll(/\$\{([^}]*)\}/g)].map((x) => x[1]));
  assert.ok(used.length);
  assert.deepEqual(used.filter((x) => !['c.id', 'id', 'val', '_esc(ex.id)'].includes(x)), []);
});

test('dashboard.js prints no raw client name, phase or program field', () => {
  assert.ok(!/>\$\{(name|clientName|phase)\}/.test(DASH));
  assert.ok(!/\$\{(activePlan|p\.(phase|days_per_week)|ex\.(name|sets|reps|intensity|rest)|t\.(name|note)|ver\.(status|change_note)|e\.message)\b[^}?]*\}(<| sets| rest| days|`)/.test(DASH));
});

test('daily routine escapes the task emoji', () => {
  assert.ok(load('dailyRoutine.js').includes('<span class="dr-emoji">${esc(task.emoji)}</span>'));
});
