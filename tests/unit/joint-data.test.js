import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanJointData } from '../../src/neucore/core/jointData.js';

test('only real answers are kept: pain above zero, a location, a measured angle', () => {
  const out = cleanJointData({
    LeftKnee: { pain_scale: 6, location: ['Medial', 'Anterior'], knee_flexion_left: 120 },
    RightHip: { pain_scale: 0 },
    Pelvis: {},
    LeftAnkle: { pain_scale: 0, location: [] },
  });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { LeftKnee: { pain_scale: 6, location: ['Medial', 'Anterior'], knee_flexion_left: 120 } });
});

test('a cleared box (NaN) and blank location text are dropped, not saved as null', () => {
  const out = cleanJointData({ LeftHip: { pain_scale: 3, hip_ir_left: NaN, location: ['', '  '] } });
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { LeftHip: { pain_scale: 3 } });
});

test('a measured angle of zero is kept, because zero degrees is a result', () => {
  const out = cleanJointData({ LeftWrist: { wrist_flexion_left: 0 } });
  assert.equal(out.LeftWrist.wrist_flexion_left, 0);
});

test('pain is capped at 10, and the saved object is a copy, not the live store', () => {
  const store = { LeftKnee: { pain_scale: 14, location: ['Medial'] } };
  const out = cleanJointData(store);
  assert.equal(out.LeftKnee.pain_scale, 10);
  out.LeftKnee.location.push('Lateral');
  assert.equal(store.LeftKnee.location.length, 1, 'changing the result must not change the panel store');
});

test('nothing in, nothing out, and bad input does not throw', () => {
  assert.deepEqual(cleanJointData({}), {});
  assert.deepEqual(cleanJointData(null), {});
  assert.deepEqual(cleanJointData(undefined), {});
  assert.deepEqual(cleanJointData({ X: null, Y: 'text' }), {});
});

test('Generate saves the panel answers into the body-map record, and no longer saves an empty object', () => {
  const dash = readFileSync(new URL('../../js/dashboard.js', import.meta.url), 'utf8');
  const start = dash.indexOf("sb.from('body_map_states').insert(");
  assert.ok(start > -1, 'body_map_states insert not found');
  const call = dash.slice(start, start + 400);
  assert.ok(/joint_data:\s*jointData/.test(call), 'joint_data must come from the panel answers');
  assert.ok(!/joint_data:\s*\{\s*\}/.test(call), 'joint_data must not be the empty object any more');
  assert.ok(/NeuCoreJointData/.test(dash), 'dashboard reads the answers through window.NeuCoreJointData');
});
