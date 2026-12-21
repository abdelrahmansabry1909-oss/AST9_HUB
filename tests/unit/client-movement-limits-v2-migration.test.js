import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FWD = 'supabase/migrations/20261226000000_client_movement_limits_v2.sql';
const DOWN = 'supabase/migrations/rollbacks/20261226000000_client_movement_limits_v2_down.sql';
const strip = (sql) => sql.replace(/--[^\n]*/g, '');
const fwd = strip(readFileSync(FWD, 'utf8'));
const down = strip(readFileSync(DOWN, 'utf8'));

test('adds the three columns and nothing else about the table shape', () => {
  assert.match(fwd, /ADD COLUMN IF NOT EXISTS exercise_key\s+text/);
  assert.match(fwd, /ADD COLUMN IF NOT EXISTS exercise_name text/);
  assert.match(fwd, /ADD COLUMN IF NOT EXISTS min_angle_deg smallint/);
  assert.doesNotMatch(fwd, /DROP COLUMN|DROP TABLE|CREATE TABLE/i);
});

test('the INSERT grant is extended with exactly the new columns, never set_by/set_at', () => {
  const g = fwd.match(/GRANT INSERT \(([^)]*)\)\s+ON public\.client_movement_limits TO authenticated/);
  assert.ok(g, 'column-listed grant for the new columns');
  assert.deepEqual(g[1].split(',').map((c) => c.trim()), ['exercise_key', 'exercise_name', 'min_angle_deg']);
  assert.doesNotMatch(fwd, /GRANT (UPDATE|DELETE|TRUNCATE|ALL)/);
  assert.doesNotMatch(fwd, /TO (anon|PUBLIC)\b/);
});

test('policies, function and trigger are untouched (RLS and the ACL manifest stay as they were)', () => {
  assert.doesNotMatch(fwd, /POLICY|FUNCTION|TRIGGER|DISABLE ROW LEVEL SECURITY/i);
});

test('regions cover every measurable joint', () => {
  assert.match(fwd, /cml_region CHECK \(region IN \('shoulder', 'elbow', 'hip', 'knee', 'ankle', 'lumbar'\)\)/);
});

test('a set row needs a min or a max; a lifted row has neither', () => {
  assert.match(fwd, /CHECK \(\(action = 'set'\) = \(max_angle_deg IS NOT NULL OR min_angle_deg IS NOT NULL\)\)/);
});

test('with both ends set, green always remains between the two margins', () => {
  assert.match(fwd, /min_angle_deg IS NULL OR max_angle_deg IS NULL OR max_angle_deg - min_angle_deg > 2 \* margin_deg/);
});

test('angle ranges allow ankle and trunk values; the old 30 floor and 10-degree margin rule are gone', () => {
  assert.match(fwd, /cml_max_range CHECK \(max_angle_deg BETWEEN -90 AND 180\)/);
  assert.match(fwd, /cml_min_range CHECK \(min_angle_deg BETWEEN -90 AND 180\)/);
  assert.doesNotMatch(fwd, /margin_deg >= 10/);
});

test('exercise key is a normalised name, or NULL for every exercise', () => {
  assert.match(fwd, /char_length\(exercise_key\) <= 80 AND exercise_key ~ '\^\[a-z0-9\]\+\( \[a-z0-9\]\+\)\*\$'/);
  const re = /^[a-z0-9]+( [a-z0-9]+)*$/;   // the same pattern, to prove which keys it accepts
  for (const ok of ['squat', 'hip thrust bb', 't bar row']) assert.ok(re.test(ok), ok);
  for (const bad of ['squat ', 'hip  thrust', "farmer's carry", 'Squat', '']) assert.ok(!re.test(bad), bad);
  assert.match(fwd, /char_length\(exercise_name\) <= 120/);
});

test('every dropped constraint is re-added, and the lookup index leads with the exercise key', () => {
  for (const c of ['cml_angle_matches_action', 'cml_margin_fits']) {
    assert.match(fwd, new RegExp(`DROP CONSTRAINT IF EXISTS ${c}`));
    assert.match(fwd, new RegExp(`ADD CONSTRAINT ${c}\\b`));
  }
  assert.match(fwd, /client_movement_limits_current_idx\s+ON public\.client_movement_limits \(client_id, exercise_key, measure, side, set_at DESC\)/);
});

test('the down file removes v2 rows first, then restores the v1 constraints, index and columns', () => {
  assert.ok(down.indexOf('DELETE FROM') < down.indexOf('DROP COLUMN'));
  assert.match(down, /DROP COLUMN IF EXISTS min_angle_deg/);
  assert.match(down, /region IN \('shoulder', 'lumbar', 'knee'\)/);
  assert.match(down, /max_angle_deg BETWEEN 30 AND 180/);
  assert.match(down, /max_angle_deg - margin_deg >= 10/);
  assert.match(down, /\(client_id, region, measure, side, set_at DESC\)/);
  assert.match(down, /REVOKE INSERT \(exercise_key, exercise_name, min_angle_deg\)/);
});

test('v1 constraints are dropped by name, and the migration fails loudly if any v1 check survives', () => {
  assert.match(fwd, /DROP CONSTRAINT IF EXISTS client_movement_limits_region_check/);
  assert.match(fwd, /DROP CONSTRAINT IF EXISTS client_movement_limits_max_angle_deg_check/);
  assert.match(fwd, /RAISE EXCEPTION 'client_movement_limits v1 region\/max checks are still present'/);
});

test('the down file deletes on every v2 feature and restores the v1 action rule', () => {
  assert.match(down, /exercise_key IS NOT NULL/);
  assert.match(down, /min_angle_deg IS NOT NULL/);
  assert.match(down, /ADD CONSTRAINT cml_angle_matches_action CHECK \(\(action = 'set'\) = \(max_angle_deg IS NOT NULL\)\)/);
});
