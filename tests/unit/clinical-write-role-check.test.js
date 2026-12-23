import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const NAME = '20261228000000_clinical_write_role_check';
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const fwd = read(`supabase/migrations/${NAME}.sql`);
const down = read(`supabase/migrations/rollbacks/${NAME}_down.sql`);
const flat = (sql) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
const statement = (sql, head) => flat(sql).match(new RegExp(`${head} [^;]*;`))?.[0] ?? '';
const ROLE_CHECKED = [
  'assessments_coach_all',
  'rehab_obj_coach_all',
  'subj_assess_access',
  'rpm_graphs_coach_full',
  'rpm_phases_via_graph',
  'rpm_phase_ex_via_phase',
  'rpm_phase_messages_insert',
  'phase_subm_access',
  'ai_fb_coach_write',
  'peer_review_write',
  'case_shares_insert',
  'referral_insert',
  'referral_respond',
];

test('every staff write policy checks the role', () => {
  for (const policy of ROLE_CHECKED) {
    const head = /^(rpm_phase_messages_insert|referral_)/.test(policy) ? 'CREATE' : 'ALTER';
    assert.match(statement(fwd, `${head} POLICY ${policy}`), /public\.is_coach\(\)/, policy);
  }
});

test('clinical rules use the assigned coach, not the coach_id on the row', () => {
  for (const policy of ['assessments_coach_all', 'rehab_obj_coach_all', 'rpm_graphs_coach_full',
    'rpm_phases_via_graph', 'rpm_phase_ex_via_phase']) {
    const sql = statement(fwd, `ALTER POLICY ${policy}`);
    assert.match(sql, /p\.assigned_coach = \(SELECT auth\.uid\(\)\)/, policy);
    assert.doesNotMatch(sql, /coach_id/, policy);
  }
});

test('a client can only tick an exercise, post as themself, and submit a pending case share', () => {
  assert.match(flat(fwd), /REVOKE UPDATE ON public\.rpm_phase_exercises FROM authenticated; GRANT UPDATE \(client_completed, client_completed_at\)/);
  assert.match(statement(fwd, 'CREATE POLICY rpm_phase_messages_insert'), /author_id = \(SELECT auth\.uid\(\)\) AND author_role = public\.get_my_role\(\)/);
  assert.match(statement(fwd, 'ALTER POLICY case_shares_insert'), /status = 'pending'/);
});

test('a client cannot decide their own phase submission', () => {
  assert.doesNotMatch(statement(fwd, 'ALTER POLICY phase_subm_access'), /client_id = \(SELECT/);
  assert.match(statement(fwd, 'CREATE POLICY phase_subm_client_read'), /FOR SELECT/);
  assert.match(statement(fwd, 'CREATE POLICY phase_subm_client_insert'), /status = 'pending' AND coach_note IS NULL AND coach_decision_at IS NULL/);
});

test('clients cannot write subjective records; coaches refer only their own clients', () => {
  assert.doesNotMatch(statement(fwd, 'ALTER POLICY subj_assess_access'), /client_id = \(SELECT/);
  assert.match(statement(fwd, 'CREATE POLICY subj_assess_client_read'), /FOR SELECT/);
  assert.match(statement(fwd, 'CREATE POLICY referral_insert'), /from_coach_id = \(SELECT auth\.uid\(\)\) AND status = 'pending'.*p\.assigned_coach/);
});

test('the subscription gates are not touched', () => {
  assert.doesNotMatch(flat(fwd) + flat(down), /require_active_subscription/);
});

test('the rollback covers every policy and warns that it reopens the hole', () => {
  const names = (sql) => [...new Set([...flat(sql).matchAll(/(?:ALTER|CREATE|DROP) POLICY (\w+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(names(down), names(fwd));
  assert.match(down.split('BEGIN;')[0], /WARNING: this REOPENS A SECURITY HOLE/);
});
