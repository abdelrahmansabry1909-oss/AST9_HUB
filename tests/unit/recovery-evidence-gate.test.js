// tests/unit/recovery-evidence-gate.test.js
//
// Guards 20261214000000_recovery_evidence_gate.sql.
//
// THE DEFECT. v_client_progression.recovery starts at 100 and only subtracts
// penalties, so a client who has not trained at all read "Recovery 100 - Strong".
// The migration returns NULL when there is no training evidence in the window.
//
// WHAT THESE TESTS CAN AND CANNOT PROVE. They read the SQL text, so they prove
// the gate is present, that it is the ONLY behavioural difference from the live
// definition, and that the rollback is its exact inverse. They do not run the
// view. The behavioural proof was a rehearsal against production in a transaction
// that aborted (four synthetic clients: none -> NULL, started 31 days ago and
// completed yesterday -> 100, abandoned -> 70, over-reach -> 90, plus a check
// that every other column and the grants were identical). See DEV_LOG.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8').replace(/\r\n/g, '\n');

const MIGRATION = '20261214000000_recovery_evidence_gate.sql';
const forward = read(`supabase/migrations/${MIGRATION}`);
const rollback = read(`supabase/migrations/rollbacks/${MIGRATION.replace(/\.sql$/, '_down.sql')}`);

const body = (sql) => sql.slice(sql.indexOf('CREATE OR REPLACE VIEW'));
const forwardBody = body(forward);
const rollbackBody = body(rollback);

// The two lines that carry the NULL branch, and the one that names the version.
// Output columns only: the CTEs above the final SELECT alias their own columns.
const finalSelect = (sql) => sql.slice(sql.indexOf('\n SELECT c.client_id'));

const GATE =
  'WHEN COALESCE(w30.started_30d, 0::bigint) = 0 AND COALESCE(w30.completed_30d, 0::bigint) = 0 THEN NULL::numeric';

test('the migration replaces v_client_progression and keeps security_invoker', () => {
  assert.match(forwardBody, /^CREATE OR REPLACE VIEW public\.v_client_progression\s+WITH \(security_invoker = true\) AS/);
  assert.match(rollbackBody, /^CREATE OR REPLACE VIEW public\.v_client_progression\s+WITH \(security_invoker = true\) AS/);
});

test('recovery is NULL only when nothing was started AND nothing was completed in 30 days', () => {
  assert.ok(forwardBody.includes(GATE), 'the evidence gate is missing');
  // Both counts matter: a session started 31 days ago and completed yesterday is
  // counted by completed_30d but not by started_30d. Gating on started alone
  // would blank that client's recovery.
  assert.ok(GATE.includes('started_30d') && GATE.includes('completed_30d'));
  assert.equal(forwardBody.split(GATE).length - 1, 1, 'the gate must appear exactly once (recovery only)');
});

test('the gate is wrapped around recovery, not around any other column', () => {
  const recoveryExpr = forwardBody.match(/CASE\s+WHEN COALESCE\(w30\.started_30d[\s\S]*?END AS recovery,/);
  assert.ok(recoveryExpr, 'gated expression must end with "AS recovery,"');
  assert.match(recoveryExpr[0], /ELSE round\(_clamp_score\(\(100 - 10 \* COALESCE\(w30\.overreach_30d/);
});

test('formula_version moves 1.1 -> 1.2 and the rollback restores 1.1', () => {
  assert.match(forwardBody, /'1\.2'::text AS formula_version/);
  assert.doesNotMatch(forwardBody, /'1\.1'::text AS formula_version/);
  assert.match(rollbackBody, /'1\.1'::text AS formula_version/);
  assert.doesNotMatch(rollbackBody, /'1\.2'::text AS formula_version/);
});

test('the gate is the ONLY behavioural change: undoing it reproduces the rollback exactly', () => {
  const undone = forwardBody
    .replace(
      /        CASE\n            WHEN COALESCE\(w30\.started_30d, 0::bigint\) = 0 AND COALESCE\(w30\.completed_30d, 0::bigint\) = 0 THEN NULL::numeric\n            ELSE (round\(_clamp_score\(\(100 - 10[\s\S]*?, 1\))\n        END AS recovery,/,
      '    $1 AS recovery,'
    )
    .replace("'1.2'::text AS formula_version", "'1.1'::text AS formula_version");
  assert.equal(undone, rollbackBody);
});

test('the view keeps all 20 columns in the same order (CREATE OR REPLACE VIEW requires it)', () => {
  const columns = (sql) =>
    // client_id is the one un-aliased output column, so it is named explicitly.
    ['client_id', ...[...finalSelect(sql).matchAll(/ AS ([a-z0-9_]+),?\n/g)].map((m) => m[1])];
  const names = columns(forward);
  assert.deepEqual(names, columns(rollback));
  assert.equal(names.length, 20);
  assert.deepEqual(names.slice(-2), ['formula_version', 'generated_at']);
  assert.ok(names.includes('recovery') && names.includes('overall'));
});

test('overall is deliberately untouched and still embeds the old recovery term', () => {
  const overall = forwardBody.match(/AS performance,[\s\S]*?AS overall,/)[0];
  assert.doesNotMatch(overall, /NULL::numeric/, 'overall must not pick up the gate (separate decision)');
});

test('the migration changes no grants and drops nothing', () => {
  const code = forward.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(code, /\b(GRANT|REVOKE|DROP|ALTER)\b/i);
  const rollbackCode = rollback.replace(/--[^\n]*/g, '');
  assert.doesNotMatch(rollbackCode, /\b(GRANT|REVOKE|DROP|ALTER)\b/i);
});

test('both files point at each other', () => {
  assert.ok(forward.includes(`supabase/migrations/rollbacks/${MIGRATION.replace(/\.sql$/, '_down.sql')}`));
  assert.ok(rollback.includes(`Rollback for ${MIGRATION}`));
});
