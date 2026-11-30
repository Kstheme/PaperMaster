import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDemo } from '../server/interaction-schema.js';
import { calculateDemo, initialDemoValues } from '../server/interaction-math.js';
import { guidedDemoState } from '../server/guided-demo-state.js';
import { circumcenter } from './fixtures/circumcenter.mjs';

test('construction references require unique IDs, compatible types and earlier parents', () => {
  for (const item of [
    { id: 'foo', type: 'midpoint', parents: ['BC', 'B'] },
    { id: 'foo', type: 'line', parents: ['A', 'foo'] },
    { id: 'foo', type: 'eval', parents: ['A', 'B'] },
    { id: 'ax', type: 'line', parents: ['A', 'B'] },
    { id: 'dA', type: 'line', parents: ['A', 'B'] },
    { id: 'A', type: 'line', parents: ['A', 'B'] },
    { id: 'foo', type: 'point', parents: ['unknown', 'cy'] },
  ]) assert.throws(() => parseDemo({ ...circumcenter, construction: [...circumcenter.construction, item] }), { code: 'interactive_content' });
});

test('constructed distances, partial readings, validated replay and recovery', () => {
  const demo = parseDemo(circumcenter);
  const values = initialDemoValues(demo);
  // Solving x=0 and |O-A|²=|O-C|² gives y=(cx²+cy²-9)/(2cy).
  for (const [cx, cy] of [[0, 3], [1, 4], [-2, -1]]) {
    const { readings: r, problem } = calculateDemo(demo, { ...values, cx, cy });
    const y = (cx * cx + cy * cy - 9) / (2 * cy);
    assert.equal(problem, undefined);
    assert.deepEqual(r.O, [0, y]);
    for (const id of ['dA', 'dB', 'dC']) assert.ok(Math.abs(r[id] - Math.hypot(3, y)) < 1e-12);
    assert.deepEqual(r.circumcircle.slice(0, 2), [0, y]);
    assert.ok(Math.abs(r.circumcircle[2] - r.dA) < 1e-12);
    assert.deepEqual(r.throughC, [cx, cy, 6, 0]);
  }
  values.cy = 0;
  const state = { questionId: 'core', targetId: 'core', mode: 'inline', scenario: null, step: 'dA', values, ...calculateDemo(demo, values) };
  assert.match(state.problem, /O.*平行/);
  for (const id of ['O', 'circumcircle', 'dA', 'dB', 'dC']) assert.equal(Object.hasOwn(state.readings, id), false);
  assert.equal(state.readings.base, 6);
  const validate = state => guidedDemoState({ id: 'core', simulation: demo }, 'core', state);
  const saved = validate(state);
  assert.deepEqual(saved, state);
  for (const forged of [{ problem: 'unknown' }, { readings: { ...state.readings, O: [0, 0] } }, { readings: {} }]) {
    assert.throws(() => validate({ ...state, ...forged }), { code: 'invalid_demo_state' });
  }
  values.cy = 3;
  assert.equal(calculateDemo(demo, values).readings.dC, 3);
  assert.equal(saved.values.cy, 0);
});

test('degenerate presets survive parsing while out-of-range presets are dropped', () => {
  const preset = { label: 'Collinear', observe: 'Inspect the two bisectors.', values: { cy: 0 } };
  const demo = parseDemo({ ...circumcenter, scenarios: [preset, { ...preset, values: { cy: 20 } }] });
  assert.deepEqual(demo.scenarios, [preset]);
  assert.match(calculateDemo(demo, preset.values).problem, /O.*平行/);
});

test('intersections respect tangency, segment bounds and non-unique crossings', () => {
  const object = (id, type, ...parents) => ({ id, type, parents });
  const initial = { ax: 0, ay: 0, bx: 2, by: 0, cx: 4, cy: 0 };
  const demo = parseDemo({ ...circumcenter,
    inputs: circumcenter.inputs.map(input => ({ ...input, value: initial[input.id] })),
    construction: [...circumcenter.construction.slice(0, 3),
      object('left', 'circle', 'A', 'B'), object('right', 'circle', 'C', 'B'),
      object('first', 'segment', 'A', 'B'), object('second', 'segment', 'B', 'C'),
      object('touch', 'intersection', 'left', 'right'), object('endpoint', 'intersection', 'first', 'second'),
      object('crossing', 'intersection', 'first', 'left')],
    steps: [{ id: 'gap', expr: ['distance', 'touch', 'crossing'] }], outputs: ['gap'],
  });
  const tangent = calculateDemo(demo);
  for (const id of ['touch', 'endpoint', 'crossing']) assert.deepEqual(tangent.readings[id], [2, 0]);
  assert.equal(tangent.readings.gap, 0);
  const { readings, problem } = calculateDemo(demo, { cx: 1, cy: 2 });
  assert.match(problem, /touch/);
  assert.equal(Object.hasOwn(readings, 'gap'), false);
  assert.deepEqual(readings.crossing, [2, 0]);
});
