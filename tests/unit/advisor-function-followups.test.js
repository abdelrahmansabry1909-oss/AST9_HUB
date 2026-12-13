// tests/unit/advisor-function-followups.test.js
//
// Guards 20261213000000_advisor_function_followups.sql.
//
// WHAT THESE TESTS ARE. Static checks on the SQL text. They catch the ways this
// migration could be edited into something unsafe, but they cannot execute it.
// The behavioural proof was a rehearsal against production inside a single
// DO block that ended in a deliberate exception, so nothing persisted: the same
// function text, nine impersonated callers (client, coach, admin, no identity,
// anon), all as expected. See DEV_LOG SEC1.
//
// THE HAZARD. ensure_subscription_notifications is SECURITY DEFINER and
// executable by every signed-in user. Without a caller check, any user can name
// another client and cause notifications to be written to that client and their
// coach. The check must come before the first read or write, and everything
// after it must stay exactly what production already runs, because the same
// function sits on the sign-in path for every role.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

const MIGRATION = '20261213000000_advisor_function_followups.sql';
const forward = read(`supabase/migrations/${MIGRATION}`);
const rollback = read(`supabase/migrations/rollbacks/${MIGRATION.replace(/\.sql$/, '_down.sql')}`);

// Body of production's ensure_subscription_notifications on 2026-12-13, with
// whitespace removed. Pinned so the rollback cannot drift away from what it
// claims to restore.
const PRODUCTION_BODY_MD5 = '785323394948b0345de689bb04086d06';

const noComments = (sql) => sql.replace(/--[^\n]*/g, '');
const squash = (sql) => noComments(sql).replace(/\s+/g, '');
const md5 = (text) => createHash('md5').update(text, 'utf8').digest('hex');

function ensureFunction(sql) {
  const m = sql.match(
    /CREATE OR REPLACE FUNCTION public\.ensure_subscription_notifications\(p_client_id uuid\)([\s\S]*?)\nAS \$\$([\s\S]*?)\$\$;/
  );
  assert.ok(m, 'ensure_subscription_notifications definition not found');
  return { attributes: m[1], body: m[2] };
}

const forwardFn = ensureFunction(forward);
const rollbackFn = ensureFunction(rollback);

test('the caller check runs before any data is read or written', () => {
  const body = noComments(forwardFn.body);
  const check = body.indexOf("RAISE EXCEPTION 'authentication required'");
  const denial = body.indexOf("RAISE EXCEPTION 'permission denied");
  const firstRead = body.indexOf('v_client_subscription_state');
  const firstWrite = body.indexOf('public.notify(');
  assert.ok(check > -1 && denial > -1, 'caller check is missing');
  assert.ok(firstRead > -1 && firstWrite > -1, 'notification logic is missing');
  assert.ok(denial < firstRead, 'the caller check must precede the first read');
  assert.ok(firstRead < firstWrite, 'sanity: the read precedes the first write');
});

test('the caller check allows exactly self, admin, and the assigned coach', () => {
  const body = noComments(forwardFn.body);
  const guard = body.match(
    /IF p_client_id IS DISTINCT FROM v_actor([\s\S]*?)THEN\s+RAISE EXCEPTION 'permission denied/
  );
  assert.ok(guard, 'the permission check is missing');
  const conditions = guard[1].replace(/\s+/g, ' ').trim();
  assert.equal(
    conditions,
    'AND NOT public.is_admin() AND NOT EXISTS ( SELECT 1 FROM public.profiles p WHERE p.id = p_client_id AND p.assigned_coach = v_actor )',
    'the allowed callers changed: only the client, an admin, or the assigned coach'
  );
});

test('a caller with no identity is refused rather than exempted', () => {
  const body = noComments(forwardFn.body);
  assert.match(
    body,
    /IF v_actor IS NULL THEN\s+RAISE EXCEPTION 'authentication required';\s+END IF;/
  );
  assert.doesNotMatch(
    noComments(forward),
    /service_role/,
    'service_role is not an approved caller in tests/acl-expectations.json'
  );
});

test('both functions pin search_path with pg_temp last', () => {
  assert.match(forwardFn.attributes, /SET search_path = public, pg_temp/);
  assert.match(
    noComments(forward),
    /ALTER FUNCTION public\.rpm_touch_updated_at\(\) SET search_path = public, pg_temp;/
  );
});

test('the migration restates no grants and leaves the other functions alone', () => {
  const code = noComments(forward);
  assert.doesNotMatch(code, /\b(?:GRANT|REVOKE)\b/, 'CREATE OR REPLACE preserves the existing ACL');
  assert.doesNotMatch(
    code,
    /FUNCTION\s+public\.(?:notify|client_has_write_access)\b/,
    'notify and client_has_write_access are deliberately out of scope here'
  );
});

test('apart from the caller check, the notification logic is exactly what production runs', () => {
  // Remove the one added declaration and the one added block, then the rest of
  // the forward body must equal the rollback body, which is pinned to production.
  const raw = forwardFn.body;
  const guardStart = raw.indexOf('BEGIN') + 'BEGIN'.length;
  const guardEnd = raw.indexOf('SELECT * INTO v_state');
  assert.ok(guardStart > 4 && guardEnd > guardStart, 'could not isolate the caller check');
  const withoutGuard = raw.slice(0, guardStart) + raw.slice(guardEnd);
  const withoutDeclaration = withoutGuard.replace(/\n\s*v_actor\s+uuid := auth\.uid\(\);/, '');

  assert.equal(
    squash(withoutDeclaration),
    squash(rollbackFn.body),
    'the forward function changed something other than the caller check'
  );
  assert.equal(
    md5(squash(rollbackFn.body)),
    PRODUCTION_BODY_MD5,
    'the rollback no longer restores the body production had on 2026-12-13'
  );
});

test('the rollback restores the unguarded function and unpins rpm_touch_updated_at', () => {
  assert.match(rollbackFn.attributes, /SET search_path = public\s*$/);
  assert.doesNotMatch(noComments(rollbackFn.body), /authentication required/);
  assert.match(
    noComments(rollback),
    /ALTER FUNCTION public\.rpm_touch_updated_at\(\) RESET search_path;/
  );
  assert.doesNotMatch(noComments(rollback), /\b(?:GRANT|REVOKE)\b/);
});
