import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const SQL = read('supabase/migrations/20261229000200_client_transfer_requests.sql');
const ACCESS = read('supabase/migrations/20261229000100_access_follows_coach.sql');
const fn = (name) => SQL.slice(SQL.indexOf(`function public.${name}(`)).split('$function$;')[0];

test('transfer rows can be written only through the functions', () => {
  assert.match(SQL, /enable row level security/);
  assert.match(SQL, /revoke all on public\.client_transfer_requests from anon, authenticated;/);
  assert.ok(!/create policy/.test(SQL));
});

test('finishing needs the current coach and both approvals', () => {
  const body = fn('finish_client_transfer');
  assert.match(body, /v_uid is distinct from r\.from_coach_id/);
  assert.match(body, /r\.from_approved_at is null or r\.to_approved_at is null/);
  assert.match(body, /v_current is distinct from r\.from_coach_id/);
});

test('the client never supplies the current coach', () => {
  assert.match(SQL, /request_client_transfer\(p_to_coach uuid, p_recommended_by text default null\)/);
});

test('the access policies are restrictive, so a previous coach is shut out', () => {
  const all = ACCESS.match(/create policy \w+_follows_coach/g);
  assert.equal(all.length, ACCESS.match(/as restrictive/g).length);
  assert.equal(all.length, 14);
});
