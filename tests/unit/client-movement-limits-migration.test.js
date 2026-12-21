import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FWD = 'supabase/migrations/20261224000000_client_movement_limits.sql';
const DOWN = 'supabase/migrations/rollbacks/20261224000000_client_movement_limits_down.sql';
const strip = (sql) => sql.replace(/--[^\n]*/g, '');
const fwd = strip(readFileSync(FWD, 'utf8'));
const down = strip(readFileSync(DOWN, 'utf8'));
const policies = [...fwd.matchAll(/CREATE POLICY (\w+) ON public\.client_movement_limits\s+FOR (\w+)/g)].map((m) => [m[1], m[2]]);

test('RLS is on and the only policies are cml_select (SELECT) and cml_insert (INSERT)', () => {
  assert.match(fwd, /ALTER TABLE public\.client_movement_limits ENABLE ROW LEVEL SECURITY/);
  assert.deepEqual(policies, [['cml_select', 'SELECT'], ['cml_insert', 'INSERT']]);
  assert.doesNotMatch(fwd, /FOR (UPDATE|DELETE|ALL)\b/);
});

test('every grant is taken back first; authenticated gets SELECT and a column-listed INSERT only', () => {
  assert.match(fwd, /REVOKE ALL ON public\.client_movement_limits FROM PUBLIC, anon, authenticated/);
  assert.match(fwd, /GRANT SELECT ON public\.client_movement_limits TO authenticated/);
  const ins = fwd.match(/GRANT INSERT \(([^)]*)\)\s+ON public\.client_movement_limits TO authenticated/);
  assert.ok(ins, 'column-listed INSERT grant');
  const cols = ins[1].split(',').map((c) => c.trim());
  assert.ok(!cols.includes('set_by') && !cols.includes('set_at') && !cols.includes('id'));
  assert.deepEqual(cols, ['client_id', 'region', 'measure', 'side', 'action', 'max_angle_deg', 'margin_deg', 'note', 'source']);
  assert.doesNotMatch(fwd, /GRANT (UPDATE|DELETE|TRUNCATE|ALL)/);
  assert.doesNotMatch(fwd, /TO (anon|PUBLIC)\b/);
});

test('insert is limited to admin or the assigned coach, stamps the caller, never the client themself', () => {
  const ins = fwd.slice(fwd.indexOf('CREATE POLICY cml_insert'));
  assert.match(ins, /public\.is_admin\(\)/);
  assert.match(ins, /assigned_coach = \(SELECT auth\.uid\(\)\)/);
  assert.match(ins, /\)\s*\)\s*AND set_by = \(SELECT auth\.uid\(\)\)\s*AND client_id <> \(SELECT auth\.uid\(\)\)\s*\);/);
});

test('set_by defaults to the caller; FK delete rules keep account deletion working', () => {
  assert.match(fwd, /set_by\s+uuid DEFAULT auth\.uid\(\) REFERENCES public\.profiles\(id\) ON DELETE SET NULL/);
  assert.match(fwd, /client_id\s+uuid NOT NULL REFERENCES public\.profiles\(id\) ON DELETE CASCADE/);
  assert.match(fwd, /CREATE INDEX IF NOT EXISTS client_movement_limits_set_by_idx\s+ON public\.client_movement_limits \(set_by\)/);
});

test('read is the client themself, admin, or the assigned coach', () => {
  const sel = fwd.slice(fwd.indexOf('CREATE POLICY cml_select'), fwd.indexOf('CREATE POLICY cml_insert'));
  assert.match(sel, /client_id = \(SELECT auth\.uid\(\)\)/);
  assert.match(sel, /public\.is_admin\(\)/);
  assert.match(sel, /assigned_coach = \(SELECT auth\.uid\(\)\)/);
});

test('region allows shoulder, lumbar and knee so later joints need no schema change', () => {
  assert.match(fwd, /region\s+text NOT NULL CHECK \(region IN \('shoulder', 'lumbar', 'knee'\)\)/);
});

test('a set row has an angle, a lifted row has none, and the amber margin always fits', () => {
  assert.match(fwd, /CHECK \(\(action = 'set'\) = \(max_angle_deg IS NOT NULL\)\)/);
  assert.match(fwd, /max_angle_deg - margin_deg >= 10/);
});

test('no function, no trigger (so the ACL manifest is unaffected)', () => {
  assert.doesNotMatch(fwd, /CREATE (OR REPLACE )?(FUNCTION|TRIGGER)/i);
});

test('the down file drops only this table', () => {
  const stmts = down.split(';').map((s) => s.trim()).filter((s) => s && !/^(BEGIN|COMMIT)$/i.test(s));
  assert.deepEqual(stmts, ['DROP TABLE IF EXISTS public.client_movement_limits']);
});
