import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const NAME = '20261227000000_program_write_role_check';
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const fwd = read(`supabase/migrations/${NAME}.sql`);
const down = read(`supabase/migrations/rollbacks/${NAME}_down.sql`);
const flat = (sql) => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
const bodyMd5 = (sql) =>
  createHash('md5').update(sql.match(/AS \$function\$([\s\S]*?)\$function\$/)[1]).digest('hex');
const POLICIES = {
  cpv_write: 'client_program_versions',
  client_programs_coach_all: 'client_programs',
  client_routines_coach_all: 'client_routines',
};

test('each write policy needs admin, or a coach assigned to that client, in USING and WITH CHECK', () => {
  for (const [policy, table] of Object.entries(POLICIES)) {
    const rule = `public.is_admin() OR (public.is_coach() AND EXISTS ( SELECT 1 FROM public.profiles p WHERE p.id = ${table}.client_id AND p.assigned_coach = (SELECT auth.uid())))`;
    assert.ok(
      flat(fwd).includes(`ALTER POLICY ${policy} ON public.${table} USING ( ${rule} ) WITH CHECK ( ${rule} );`),
      policy
    );
  }
});

test('only those three policies change, and no grant changes', () => {
  for (const sql of [fwd, down]) {
    const altered = [...flat(sql).matchAll(/(?:ALTER|CREATE|DROP) POLICY (\w+)/gi)].map((m) => m[1]);
    assert.deepEqual(altered.sort(), Object.keys(POLICIES).sort());
    assert.doesNotMatch(flat(sql), /\b(GRANT|REVOKE)\b|ROW LEVEL SECURITY/i);
  }
});

test('publish_program_version checks role and assignment, not coach_id', () => {
  assert.match(flat(fwd), /v_allowed := public\.is_admin\(\) or \(public\.is_coach\(\) and exists \(/);
  assert.doesNotMatch(flat(fwd), /v_ver\.coach_id = v_uid/);
});

test('function bodies are pinned: forward is the reviewed body, rollback is the body live before it', () => {
  assert.equal(bodyMd5(fwd), '5e9a9db87043be51828d8841227257c1');
  assert.equal(bodyMd5(down), '5d2710be22942f05388b1bdf0d5a3d7a');
});

test('the rollback warns that it reopens the hole', () => {
  assert.match(down.split('BEGIN;')[0], /WARNING: this REOPENS A SECURITY HOLE/);
});
