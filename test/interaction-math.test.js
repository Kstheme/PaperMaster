import test from 'node:test';
import assert from 'node:assert/strict';
import { readChapterDemo } from '../src/chapter-demo.js';
import { legacySoftmaxDemo } from '../src/legacy-softmax.js';
import { parseDemo } from '../server/interaction-schema.js';
import { initialDemoValues, solveDemo, substituteDemoExpression } from '../server/interaction-math.js';

test('recomputes overlap and the enclosing area when a rectangle moves', () => {
  const demo = { inputs: [{ id: 'x', min: 0, max: 6, value: 1 }], steps: [
    { id: 'a', expr: ['rectangle', [0, 0], [2, 2]] },
    { id: 'b', expr: ['rectangle', ['x', 0], [['add', 'x', 2], 2]] },
    { id: 'overlap', expr: ['area', ['intersection', 'a', 'b']] },
    { id: 'union', expr: ['sub', ['add', ['area', 'a'], ['area', 'b']], 'overlap'] },
    { id: 'enclosing', expr: ['area', ['enclosure', 'a', 'b']] },
    { id: 'giou', expr: ['sub', ['div', 'overlap', 'union'], ['div', ['sub', 'enclosing', 'union'], 'enclosing']] },
  ] };
  assert.equal(solveDemo(demo).giou, 1 / 3);
  assert.equal(solveDemo(demo, { x: 2 }).giou, 0);
  assert.ok(solveDemo(demo, { x: 3 }).giou < 0);
  assert.throws(() => solveDemo(demo, { x: 9 }), /输入超出/);
});

test('rejects unknown operators and reports undefined math', () => {
  const base = { inputs: [{ id: 'x', min: 0, max: 2, value: 0 }] };
  assert.throws(() => solveDemo({ ...base, steps: [{ id: 'o', expr: ['constructor', 'x'] }] }), /未知/);
  assert.throws(() => solveDemo({ ...base, steps: [{ id: 'o', expr: ['div', 1, 'x'] }] }), /定义域/);
});

test('the legacy fixture shares its denominator across every weight and substitution', () => {
  const demo = parseDemo(legacySoftmaxDemo(key => key));
  const defaults = initialDemoValues(demo);
  for (const A of [-1, 0, 2, 3.9, 4]) {
    const result = solveDemo(demo, { ...defaults, A });
    const exponentials = [A, 1, 0].map(Math.exp);
    const denominator = exponentials.reduce((sum, term) => sum + term);
    assert.equal(result.Z, denominator);
    demo.outputs.forEach((id, i) => assert.equal(result[id], exponentials[i] / denominator));
    assert.equal(substituteDemoExpression(demo.steps[1].expr, result), `(exp(${A}) ÷ ${denominator})`);
  }
  assert.deepEqual(initialDemoValues(demo), defaults);
  for (const A of [-1.1, 4.1, NaN, Infinity, null, '2']) assert.throws(() => solveDemo(demo, { A }));
});

test('display mappings require a computed scalar for a curve and numeric series for bars', () => {
  const demo = legacySoftmaxDemo(key => key);
  const steps = [{ id: 'p', expr: ['vec', 'A', 'B'] }, { id: 'r', expr: ['norm', 'p'] }];
  const distance = { ...demo, steps, outputs: ['r'], bars: [], curve: { input: 'B', output: 'r' } };
  assert.equal(solveDemo(parseDemo(distance), { A: 3, B: 4 }).r, 5);
  assert.throws(() => parseDemo({ ...distance, curve: { input: 'A', output: 'p' } }));
  assert.throws(() => parseDemo({ ...distance, steps: [...steps, { id: 'matrix', expr: ['p', 'p'] }], bars: ['matrix'] }));
  assert.throws(() => parseDemo({ ...distance, steps: steps.toReversed() }));
});

test('opening saved chapter data resolves legacy demos and tolerates incomplete mappings', () => {
  const translate = key => key;
  const legacy = readChapterDemo('softmax', translate);
  assert.deepEqual(legacy.inputs.map(input => input.value), [2, 1, 0]);
  assert.deepEqual(readChapterDemo(legacy, translate).outputs, legacy.outputs);
  assert.equal(readChapterDemo({ ...legacy, steps: [null] }, translate), null);
  assert.equal(readChapterDemo(undefined, translate), null);
});
