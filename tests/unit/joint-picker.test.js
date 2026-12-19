import test from 'node:test';
import assert from 'node:assert/strict';
import { jointOptions } from '../../src/neucore/panels/JointPicker.js';

test('only the joints on the skeleton are offered, in the registry order, with readable labels', () => {
  const opts = jointOptions(['RightKnee', 'LeftShoulder', 'LumbarSpine']);
  assert.deepEqual(opts.map((o) => o.key), ['LeftShoulder', 'RightKnee', 'LumbarSpine']);
  assert.deepEqual(opts.map((o) => o.label), ['Left Shoulder', 'Right Knee', 'Lumbar Spine']);
});

test('a joint missing from the registry still appears, under its own key, after the known ones', () => {
  const opts = jointOptions(['Zeta', 'LeftHip', 'Alpha']);
  assert.deepEqual(opts.map((o) => o.key), ['LeftHip', 'Alpha', 'Zeta']);
  assert.equal(opts[1].label, 'Alpha');
});

test('no joints gives no options', () => {
  assert.deepEqual(jointOptions([]), []);
});

test('it accepts any iterable of keys, such as a Map key iterator', () => {
  const m = new Map([['LeftAnkle', 1], ['RightAnkle', 1]]);
  assert.deepEqual(jointOptions(m.keys()).map((o) => o.key), ['LeftAnkle', 'RightAnkle']);
});
