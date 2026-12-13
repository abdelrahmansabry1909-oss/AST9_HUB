// tests/unit/notify-direct-execute-revoked.test.js
//
// Guards 20261213000100_revoke_notify_from_authenticated.sql (ISSUE_LOG #30).
//
// THE HOLE. notify() authorizes from COALESCE(p_actor_id, auth.uid()), and
// p_actor_id is supplied by the caller. A signed-in user who names the victim as
// both actor and recipient passes the check, so they can write a notification to
// anyone. The migration closes it by removing direct execution, not by editing
// the function.
//
// THE HAZARD THIS TEST WATCHES FOR. Removing the grant is only safe while nothing
// that runs as a signed-in user calls notify() directly. Nothing does today, and
// that is a fact about the whole codebase, so it has to be checked as one: a
// browser module that starts calling sb.rpc('notify') would fail for every user
// the moment this migration is applied, with no error in any build or test.
// These tests also check the migration's text, but the behavioural proof was a
// rehearsal against production in a transaction that aborted. See DEV_LOG SEC2.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const MIGRATION = '20261213000100_revoke_notify_from_authenticated.sql';
const forward = read(`supabase/migrations/${MIGRATION}`);
const rollback = read(`supabase/migrations/rollbacks/${MIGRATION.replace(/\.sql$/, '_down.sql')}`);
const manifest = JSON.parse(read('tests/acl-expectations.json'));

const noComments = (sql) => sql.replace(/--[^\n]*/g, '');
const ARGS = String.raw`\(\s*uuid,\s*text,\s*text,\s*text,\s*text,\s*jsonb,\s*text,\s*jsonb,\s*uuid\s*\)`;

function filesUnder(dir, extensions) {
  return readdirSync(new URL(dir, root), { recursive: true })
    .filter((name) => extensions.some((ext) => name.endsWith(ext)))
    .filter((name) => !name.split(/[\\/]/).includes('node_modules'))
    .map((name) => `${dir}${name.replace(/\\/g, '/')}`);
}

test('the migration removes PUBLIC, anon and authenticated, and keeps service_role', () => {
  const code = noComments(forward);
  assert.match(
    code,
    new RegExp(String.raw`REVOKE ALL ON FUNCTION public\.notify${ARGS}\s+FROM PUBLIC, anon, authenticated;`)
  );
  assert.match(
    code,
    new RegExp(String.raw`GRANT EXECUTE ON FUNCTION public\.notify${ARGS}\s+TO service_role;`)
  );
  assert.equal(
    [...code.matchAll(/\bGRANT\b/g)].length,
    1,
    'the only GRANT is the one that keeps service_role'
  );
});

test('the migration touches notify and nothing else', () => {
  const targets = [...noComments(forward).matchAll(/ON FUNCTION\s+(public\.[a-z_]+)/g)].map((m) => m[1]);
  assert.ok(targets.length >= 2, 'expected the revoke and the grant');
  assert.deepEqual([...new Set(targets)], ['public.notify']);
  assert.doesNotMatch(noComments(forward), /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION/i, 'the function body is not changed');
});

test('the ACL manifest pins notify as service-role-only', () => {
  const entry = manifest.find((e) => e.name === 'notify');
  assert.ok(entry, 'notify is missing from the manifest');
  assert.deepEqual(entry.expected, {
    PUBLIC: false,
    anon: false,
    authenticated: false,
    service_role: true,
  });
});

test('no browser code calls notify, because a signed-in user can no longer execute it', () => {
  const files = [
    ...filesUnder('js/', ['.js']),
    ...filesUnder('src/', ['.js']),
    'app.html',
    'index.html',
  ];
  const offenders = files.filter((file) => /\.rpc\(\s*['"`]notify['"`]/.test(read(file)));
  assert.deepEqual(offenders, [], `these would fail for every user once notify is revoked: ${offenders.join(', ')}`);
});

test('every edge function that calls notify builds its client from the service-role key', () => {
  const callers = filesUnder('supabase/functions/', ['.ts', '.js'])
    .filter((file) => /\.rpc\(\s*['"`]notify['"`]/.test(read(file)));
  assert.ok(callers.length >= 1, 'expected at least pulse-alerts to call notify');
  for (const file of callers) {
    assert.match(
      read(file),
      /SUPABASE_SERVICE_ROLE_KEY/,
      `${file} calls notify but does not use the service-role key`
    );
  }
});

test('the rollback only restores the authenticated grant, and says what it reopens', () => {
  const code = noComments(rollback);
  assert.match(
    code,
    new RegExp(String.raw`GRANT EXECUTE ON FUNCTION public\.notify${ARGS}\s+TO authenticated;`)
  );
  assert.equal([...code.matchAll(/\b(?:GRANT|REVOKE)\b/g)].length, 1);
  assert.match(rollback, /reopens docs\/ISSUE_LOG\.md #30/);
});
