import { readChapterDemo } from './chapter-demo.js';
import { AppError } from './errors.js';
import { calculateDemo } from './interaction-math.js';

function invalid() {
  throw new AppError('作答时的演示状态与当前题目不符。', 422, 'invalid_demo_state');
}

function sameReading(actual, expected) {
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length &&
    expected.every((entry, index) => sameReading(actual[index], entry));
  // Browser and server math libraries may differ by a few units of floating-point precision.
  return Number.isFinite(actual) && Math.abs(actual - expected) <= 8 * Number.EPSILON * Math.max(1, Math.abs(expected));
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function guidedDemoState(question, targetId, state) {
  const demo = readChapterDemo(question.simulation, key => key);
  return verifyState(question, targetId, demo, state);
}

export function guidedObservations(question, targetId, observations) {
  if (observations === undefined) return;
  if (!Array.isArray(observations)) invalid();
  const demo = readChapterDemo(question.simulation, key => key);
  if (!demo && observations.length) invalid();
  return observations.map(state => verifyState(question, targetId, demo, state));
}

function verifyState(question, targetId, demo, state) {
  if (!demo && state === undefined) return;
  if (!demo || !record(state) || state.questionId !== question.id || state.targetId !== targetId) invalid();
  const { step, scenario, mode, values } = state;
  if (!demo.steps.some(item => item.id === step) || !['expanded', 'inline'].includes(mode) ||
      (scenario !== null && !(Number.isInteger(scenario) && scenario >= 0 && scenario < (demo.scenarios?.length ?? 0)))) invalid();
  if (!record(values) || Object.keys(values).length !== demo.inputs.length) invalid();
  for (const input of demo.inputs) {
    const value = values[input.id];
    if (!Object.hasOwn(values, input.id) || !Number.isFinite(value) || value < input.min || value > input.max ||
        (scenario !== null && value !== (demo.scenarios[scenario].values[input.id] ?? input.value))) invalid();
  }
  const snapshot = { questionId: question.id, targetId, step, scenario, mode, values: { ...values } };
  const { readings, problem } = calculateDemo(demo, values);
  if (state.problem !== problem) invalid();
  if (readings) {
    if (!record(state.readings) || Object.keys(state.readings).length !== Object.keys(readings).length ||
        !Object.entries(readings).every(([id, expected]) => Object.hasOwn(state.readings, id) && sameReading(state.readings[id], expected))) invalid();
  } else if (state.readings !== undefined) invalid();
  return { ...snapshot, ...(readings && { readings }), ...(problem && { problem }) };
}
