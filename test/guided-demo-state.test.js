import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guidedDemoState } from '../server/guided-demo-state.js';
import { solveDemo } from '../server/interaction-math.js';
import { geometryFixture } from './fixtures/geometry.mjs';

test('repair submissions validate scenario presets and preserve a genuine domain error', () => {
  const { graph: { geometry } } = geometryFixture('angle');
  const simulation = { ...geometry, steps: [...geometry.steps, { id: 'inverse', expr: ['div', 1, 'inner'] }],
    scenarios: [{ label: 'Reverse', observe: 'Check the inner angle.', values: { raw: 220 } }] };
  const question = { id: 'core', simulation };
  const values = { raw: 220 };
  const preset = { questionId: 'core', targetId: 'repair', scenario: 0, step: 'inverse', mode: 'inline',
    values, readings: solveDemo(simulation, values) };
  const saved = guidedDemoState(question, 'repair', preset);
  assert.deepEqual(saved, preset);
  preset.values.raw = 259;
  preset.readings.arm[0] = 0;
  assert.equal(saved.values.raw, 220);
  assert.notDeepEqual(saved.readings.arm, preset.readings.arm);
  assert.throws(() => guidedDemoState(question, 'repair', { ...preset, readings: solveDemo(simulation, preset.values) }),
    { code: 'invalid_demo_state' });
  const failed = { ...preset, values: { raw: 0 }, scenario: null, problem: 'inverse：此输入超出公式定义域。' };
  delete failed.readings;
  assert.deepEqual(guidedDemoState(question, 'repair', failed), failed);
  assert.throws(() => guidedDemoState(question, 'repair', { ...failed, problem: 'other' }), { code: 'invalid_demo_state' });
  assert.throws(() => guidedDemoState(question, 'core', failed), { code: 'invalid_demo_state' });
});

test('historical questions without usable simulations accept plain answers', () => {
  for (const simulation of [undefined, { inputs: [] }]) {
    const question = { id: 'core', simulation };
    assert.equal(guidedDemoState(question, 'core', undefined), undefined);
    assert.throws(() => guidedDemoState(question, 'core', {}), { code: 'invalid_demo_state' });
  }
});
