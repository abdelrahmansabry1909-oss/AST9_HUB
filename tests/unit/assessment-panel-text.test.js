import test from 'node:test';
import assert from 'node:assert/strict';
import { painWord, fieldLabel } from '../../src/neucore/panels/AssessmentPanel.js';

test('the pain score always has a word, so it never depends on colour', () => {
  assert.equal(painWord(0), 'No pain');
  assert.equal(painWord(0.5), 'Mild');
  assert.equal(painWord(3), 'Mild');
  assert.equal(painWord(3.5), 'Moderate');
  assert.equal(painWord(6), 'Moderate');
  assert.equal(painWord(6.5), 'Severe');
  assert.equal(painWord(10), 'Severe');
});

test('stored field keys read the way a coach would say them', () => {
  assert.equal(fieldLabel('sl_squat_score'), 'Single-leg squat score');
  assert.equal(fieldLabel('sl_rdl_score'), 'Single-leg RDL score');
  assert.equal(fieldLabel('shoulder_ir_left'), 'Shoulder IR left');
  assert.equal(fieldLabel('knee_flexion_left'), 'Knee flexion left');
});
