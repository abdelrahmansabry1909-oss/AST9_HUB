import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const FWD = 'supabase/migrations/20261223000000_revoke_trigger_fn_service_role.sql';
const DOWN = 'supabase/migrations/rollbacks/20261223000000_revoke_trigger_fn_service_role_down.sql';
const TARGETS = ["enforce_profile_protected_columns", "handle_new_user", "handle_updated_at", "rpm_touch_updated_at", "tg_aer_notify_client", "tg_aer_notify_coach", "tg_appt_notify_client", "tg_appt_touch", "tg_athletic_touch", "tg_case_share_notify_admins", "tg_case_share_notify_coach", "tg_client_post_notify", "tg_cp_revision_set", "tg_cp_revision_snap", "tg_cpv_touch", "tg_legal_touch", "tg_phase_subm_notify_client", "tg_phase_subm_notify_coach", "tg_profile_phase_upgrade", "touch_coach_subscriptions_updated_at", "touch_workout_log_updated_at", "update_updated_at"];
const ALSO_ANON_AUTH = ["rpm_touch_updated_at", "touch_coach_subscriptions_updated_at"];
const NEVER = ['is_admin', 'is_coach', 'is_admin_or_coach', 'is_coach_or_admin', 'get_my_role', 'notify', '_profile_exists'];

const strip = (sql) => sql.replace(/--[^\n]*/g, '');
const stmts = (sql) => strip(sql).split(';').map((s) => s.trim()).filter(Boolean);
const names = (list) => list.map((s) => s.match(/public\.(\w+)\(\)/)[1]).sort();

const fwd = stmts(readFileSync(FWD, 'utf8'));
const down = stmts(readFileSync(DOWN, 'utf8'));
const body = (list) => list.filter((s) => !/^(BEGIN|COMMIT)$/i.test(s));

test('forward migration only revokes, from service_role or anon+authenticated', () => {
  const b = body(fwd);
  assert.ok(b.length > 0);
  for (const s of b) assert.match(s, /^REVOKE EXECUTE ON FUNCTION public\.\w+\(\) FROM (service_role|PUBLIC, anon, authenticated)$/);
});

test('the revoked set is exactly the 22 trigger functions', () => {
  const svc = names(body(fwd).filter((s) => /FROM service_role$/.test(s)));
  assert.deepEqual(svc, [...TARGETS].sort());
  const anon = names(body(fwd).filter((s) => /FROM PUBLIC, anon, authenticated$/.test(s)));
  assert.deepEqual(anon, [...ALSO_ANON_AUTH].sort());
});

test('no role predicate, notify() or RPC is touched', () => {
  const all = names(body(fwd));
  for (const n of NEVER) assert.ok(!all.includes(n), n);
});

test('every target is pinned all-false in the manifest and is declared RETURNS trigger', () => {
  const manifest = JSON.parse(readFileSync('tests/acl-expectations.json', 'utf8'));
  const list = Array.isArray(manifest) ? manifest : (manifest.functions || manifest.entries);
  for (const t of TARGETS) {
    const e = list.find((x) => x.name === t);
    assert.ok(e, t + ' missing from manifest');
    assert.deepEqual(Object.values(e.expected), [false, false, false, false], t);
    const src = e.source === 'baseline' ? 'supabase/baseline/production_public_schema.sql' : 'supabase/migrations/' + e.source;
    assert.ok(existsSync(src), t + ' source file not found');
    assert.match(readFileSync(src, 'utf8'), new RegExp('FUNCTION\\s+("?public"?\\.)?"?' + t + '"?\\s*\\([^)]*\\)\\s*RETURNS\\s+"?trigger"?', 'i'), t);
  }
});

test('rollback grants back exactly the same set and nothing else', () => {
  const b = body(down);
  for (const s of b) assert.match(s, /^GRANT EXECUTE ON FUNCTION public\.\w+\(\) TO (service_role|PUBLIC, anon, authenticated)$/);
  assert.deepEqual(names(b.filter((s) => /TO service_role$/.test(s))), [...TARGETS].sort());
  assert.deepEqual(names(b.filter((s) => /TO PUBLIC, anon, authenticated$/.test(s))), [...ALSO_ANON_AUTH].sort());
});

test('neither file changes default privileges, policies, tables or creates anything', () => {
  for (const f of [FWD, DOWN]) {
    assert.doesNotMatch(strip(readFileSync(f, 'utf8')), /DEFAULT PRIVILEGES|POLICY|TABLE|CREATE|ALTER/i, f);
  }
});

test('the target list equals every manifest trigger function that is pinned all-false (guard_coach_payment_request_update is already clean)', () => {
  const manifest = JSON.parse(readFileSync('tests/acl-expectations.json', 'utf8'));
  const list = Array.isArray(manifest) ? manifest : (manifest.functions || manifest.entries);
  const derived = list
    .filter((e) => Object.values(e.expected).every((v) => v === false))
    .filter((e) => {
      const src = e.source === 'baseline' ? 'supabase/baseline/production_public_schema.sql' : 'supabase/migrations/' + e.source;
      return new RegExp('FUNCTION\\s+("?public"?\\.)?"?' + e.name + '"?\\s*\\([^)]*\\)\\s*RETURNS\\s+"?trigger"?', 'i').test(readFileSync(src, 'utf8'));
    })
    .map((e) => e.name)
    .filter((n) => n !== 'guard_coach_payment_request_update' && !['tg_profile_coach_name', 'tg_aer_set_coach', 'tg_profile_coach_handover'].includes(n)) // born revoked (20261229000000)
    .sort();
  assert.deepEqual(derived, [...TARGETS].sort());
});
