import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sql = fs.readFileSync('supabase/migrations/20261222000000_client_post_notify.sql', 'utf8');
const body = sql.replace(/--.*$/gm, '');

test('a new client post notifies only the assigned coach and the admin, never the author', () => {
  assert.match(body, /AFTER INSERT ON public\.client_posts/);
  assert.match(body, /SELECT v_coach AS id WHERE v_coach IS NOT NULL/);
  assert.match(body, /a\.role = 'admin'/);
  assert.match(body, /WHERE r\.id <> NEW\.client_id/);
  assert.ok(!/recipient_id\s*=\s*NEW\.client_id/.test(body));
});

test('the trigger function is definer, pinned search_path, never callable by API roles, and cannot block the post', () => {
  assert.match(body, /SECURITY DEFINER SET search_path = public, pg_temp/);
  assert.match(body, /REVOKE ALL ON FUNCTION public\.tg_client_post_notify\(\) FROM PUBLIC, anon, authenticated/);
  assert.match(body, /EXCEPTION WHEN OTHERS THEN[\s\S]*RAISE WARNING[\s\S]*RETURN NULL/);
});

test('a paired rollback removes the trigger and the function', () => {
  const down = fs.readFileSync('supabase/migrations/rollbacks/20261222000000_client_post_notify_down.sql', 'utf8');
  assert.match(down, /DROP TRIGGER IF EXISTS trg_client_post_notify ON public\.client_posts/);
  assert.match(down, /DROP FUNCTION IF EXISTS public\.tg_client_post_notify\(\)/);
});
