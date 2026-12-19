import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function progressionRow(recovery) {
  return {
    client_id: 'client-1', recovery, overall: 82, compliance: 82, performance: 82,
    workouts_completed_30d: 0, workouts_abandoned_30d: 0, alt_requests_30d: 0,
    routine_days_logged_30d: 0, exercises_tracked_30d: 0, delta_7d_routine: 0,
    generated_at: '2026-12-13T00:00:00Z',
  };
}

function element() {
  return {
    innerHTML: '', attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
}

function loadBrowser(rows, elements = {}) {
  const sandbox = {
    console,
    document: { getElementById: (id) => elements[id] || null },
    Auth: { getProfile: () => ({ id: 'client-1', current_phase: '1' }) },
    sb: {
      from(table) {
        if (table === 'profiles') return {
          select: () => ({ in: async () => ({ data: [{ id: 'client-1', full_name: 'Test client' }] }) }),
        };
        assert.equal(table, 'v_client_progression');
        return {
          select: () => ({
            data: rows, error: null,
            eq: (column, id) => ({ maybeSingle: async () => ({ data: rows.find(row => row[column] === id), error: null }) }),
          }),
        };
      },
    },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['js/progressionEngine.js', 'js/clientUtil.js', 'js/clientDashboard.js']) {
    vm.runInContext(read(file), sandbox, { filename: file });
  }
  return sandbox;
}

// Missing evidence (null/undefined) must never become the genuine zero/Critical state.
for (const recovery of [null, undefined, 0]) {
  test(`coach Recovery gauge distinguishes ${recovery} from missing evidence`, async () => {
    const row = progressionRow(recovery);
    const browser = loadBrowser([row]);
    const host = element();
    await browser.Progression.mountCoachDetail(host, row.client_id, row);
    const gauge = host.innerHTML.split('<div class="prog-gauge"').find(card => />\s*Recovery\s*</.test(card));
    assert.ok(gauge, 'Recovery card is rendered');
    const svg = gauge.match(/<svg\b[\s\S]*?<\/svg>/)[0];
    const displayedText = [...svg.matchAll(/<text\b[^>]*>(.*?)<\/text>/gs)].map(match => match[1]);
    assert.deepEqual(displayedText, [recovery == null ? '–' : '0', '/ 100']);
    assert.equal((svg.match(/<path\b/g) || []).length, recovery == null ? 1 : 2);
    assert.match(svg, /d="M16 80 A 64 64 0 0 1 144 80"/);
    if (recovery == null) {
      assert.match(gauge, /color:var\(--text-tertiary\)[^"]*">Not yet<\/div>/);
      assert.match(gauge, /No training in the last 30 days/);
      assert.doesNotMatch(gauge, /Critical|abandoned|alt requests/);
    } else {
      assert.match(gauge, />Critical<\/div>/);
      assert.match(gauge, /0 abandoned · 0 alt requests/);
      assert.doesNotMatch(gauge, /Not yet|No training/);
    }
  });
}

for (const recovery of [null, undefined, 0, 73.4]) {
  test(`coach Recovery table cell displays ${recovery} without coercing missing evidence`, async () => {
    const browser = loadBrowser([progressionRow(recovery)]);
    const table = element();
    const host = element();
    host.querySelector = (selector) => selector === '#prog-table-host' ? table : null;
    await browser.Progression.mountCoachOverview(host);
    const tbody = table.innerHTML.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
    const cells = [...tbody.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)];
    const recoveryCell = cells[3];
    assert.equal(recoveryCell[1], recovery == null ? '–' : String(Math.round(recovery)));
    assert.match(recoveryCell[0], /padding:10px 6px;text-align:center;font-weight:700/);
    if (recovery == null) assert.match(recoveryCell[0], /color:var\(--text-tertiary\)/);
  });
}

for (const recovery of [null, undefined, 0, 82]) {
  test(`client Recovery dial explains the workout basis for ${recovery}`, async () => {
    const dial = element();
    const browser = loadBrowser([progressionRow(recovery)], {
      'client-dashboard-root': element(), 'cd-dial': dial,
    });
    browser.ClientDashboard.render();
    // render() starts the async data load without returning its promise.
    await new Promise(resolve => setImmediate(resolve));
    if (recovery == null) {
      assert.match(dial.innerHTML, />–<\/div>/);
      assert.match(dial.innerHTML, />Not yet<\/div>/);
      assert.match(dial.innerHTML, /Your training balance appears after your first workout\./);
      assert.doesNotMatch(dial.innerHTML, /Based on your last 30 days|Complete your first assessment/);
      assert.equal(dial.attributes['aria-label'], 'Training balance is not available yet. Tap to view your progress.');
    } else {
      const word = recovery === 82 ? 'Strong' : 'Getting started';
      assert.ok(dial.innerHTML.includes(`>${recovery}</div>`));
      assert.ok(dial.innerHTML.includes(`>${word}</div>`));
      assert.match(dial.innerHTML, /<div style="margin-top:6px;font-size:12px;color:var\(--nc-text-secondary,#94A3B8\)">Based on your last 30 days of training<\/div>/);
      assert.equal((dial.innerHTML.match(/Based on your last 30 days of training/g) || []).length, 1);
      assert.doesNotMatch(dial.innerHTML, /Not yet|Your training balance appears/);
      assert.equal(dial.attributes['aria-label'], `Training balance ${recovery}, ${word}. Tap to view your progress.`);
    }
  });
}
