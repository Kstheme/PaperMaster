import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observationFeedback } from '../server/guided-observation-feedback.js';

test('a controlled comparison needs two distinct settings of the named input', () => {
  const inputs = [{ id: 'T', label: 'Temperature' }, { id: 'L', label: 'Logit' }];
  const comparison = { kind: 'singleComparison', variable: 'T', status: 'sufficient',
    feedback: 'Temperature doubled with the logit held fixed.', citations: [1, 2] };
  const first = { values: { T: 1, L: 6 } };
  const assess = (second, raw = comparison) => observationFeedback(raw, inputs, [first, { values: second }], 'en');
  assert.match(assess(first.values).feedback, /Temperature = 1/);
  assert.equal(assess(first.values).status, 'insufficient');
  assert.match(assess({ T: 2, L: 8 }).feedback, /Logit \(6 → 8\)/);
  assert.deepEqual(assess({ T: 2, L: 6 }), comparison);
  for (const patch of [{ variable: 'unknown' }, { citations: [1, 3] }, { citations: [1, 1] }, { status: 'notRequired' }]) {
    assert.throws(() => assess(first.values, { ...comparison, ...patch }), { code: 'invalid_model_output' });
  }
});
