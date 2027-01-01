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
  const all = ACCESS.match(/create policy (?!cq_)\w+_follows_coach/g);
  assert.equal(ACCESS.match(/as restrictive/g).length, 18);   // 14 records, 2 questions, 2 messages
  assert.equal(all.length, 14);   // record tables; client_questions adds its own two below
  assert.match(ACCESS, /cq_read_follows_coach[\s\S]*as restrictive/);
});

test('any coach change hands over live items and closes an open request', () => {
  const body = fn('tg_profile_coach_handover');
  for (const t of ['rpm_graphs', 'exercise_alternative_requests', 'appointments', 'client_transfer_requests']) {
    assert.ok(body.includes(`update ${t} set`), t);
  }
  assert.ok(!/update appointments/.test(fn('finish_client_transfer')));
});

test('a previous coach can read old messages but not send new ones', () => {
  assert.match(ACCESS, /coach_messages_send_current[\s\S]*for insert[\s\S]*sender_id = \(select auth\.uid\(\)\) and public\.can_message/);
  assert.ok(!/coach_messages[\s\S]{0,120}for select/.test(ACCESS));
});

test('messages can only be marked read, and the old coach still lists the conversation', () => {
  assert.match(ACCESS, /revoke update, delete on public\.coach_messages from authenticated;/);
  assert.match(ACCESS, /grant update \(read_at\) on public\.coach_messages to authenticated;/);
  assert.match(read('js/community.js'), /full_name: 'Former client'/);
});
