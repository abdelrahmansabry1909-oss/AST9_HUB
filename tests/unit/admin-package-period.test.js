import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const NAME = '20261229000300_admin_package_clears_period';

test('an admin package grant clears the paid end date', () => {
  assert.match(read(`supabase/migrations/${NAME}.sql`), /on conflict \(coach_id\) do update[\s\S]*current_period_end = null,/);
  assert.doesNotMatch(read(`supabase/migrations/rollbacks/${NAME}_down.sql`), /current_period_end = null/);
});
