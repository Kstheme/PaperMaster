import assert from 'node:assert/strict';
import test from 'node:test';
import { geometryFixture } from './fixtures/geometry.mjs';
import { guidedMaterial, guidedOverview, parseGuidedPlan } from '../server/guided-reading.js';

test('guided overview and learning route resolve wrapped PDF quotes to the original page text', () => {
  const printed = 'visually demon-\nstrating auxiliary elements';
  const material = {
    paper: { id: 'paper', title: 'Geometry' }, version: { id: 'version', name: 'paper.pdf' },
    pages: [printed + ' with a score-based model.', 'The score increased from 6 to 8.'],
  };
  const source = guidedMaterial(material);
  const reference = { kind: 'paper', page: 1, quote: 'visually demonstrating auxiliary elements' };
  const overview = {
    problem: 'Explain the construction.', gap: null, idea: null, workflow: null, mainEvidence: null,
    references: { problem: [reference], gap: [], idea: [], workflow: [], mainEvidence: [] },
  };
  const parse = item => guidedOverview('zh').parse(JSON.stringify({
    ...overview, references: { ...overview.references, problem: [item] },
  }), material, source, { key: 'overview' });
  const saved = parse(reference).evidence[0];
  assert.equal(saved.quote, printed);
  assert.equal(saved.page, 1);
  assert.equal(saved.versionId, material.version.id);
  assert.equal(parse({ ...reference, quote: printed }).evidence[0].quote, printed);

  const module = { title: 'Geometry', objective: 'Explain the method.', topics: ['idea'], evidence: [reference],
    passCriteria: 'Explain the construction.', questions: [{ prompt: { zh: '解释构造。', en: 'Explain the construction.' },
      rubric: 'Identify the auxiliary elements.', answerLanguage: 'any' }] };
  const missing = ['problem', 'workflow', 'mechanism', 'evidence', 'limitations', 'research']
    .map(topic => ({ topic, reason: 'Not supplied.' }));
  const parseRoute = () => parseGuidedPlan(JSON.stringify({ modules: [module], missing }), material, source);
  const route = parseRoute();
  assert.deepEqual(route.modules[0].evidence[0], saved);

  const question = module.questions[0];
  assert.equal(route.modules[0].questions[0].simulation, undefined);
  question.simulation = geometryFixture('area').proposal.geometry;
  const stored = parseRoute().modules[0].questions[0].simulation;
  assert.deepEqual(stored.outputs, ['surface']);
  assert.deepEqual(stored.inputs, question.simulation.inputs);
  question.simulation = { ...question.simulation, outputs: ['unknown'] };
  assert.equal(parseRoute().modules[0].questions[0].simulation, undefined);

  for (const item of [{ ...reference, page: 2 }, { ...reference, quote: 'scorebased model' },
    { ...reference, page: 2, quote: 'The score increased from 6 to 9.' }]) {
    assert.throws(() => parse(item), error => error.code === 'invalid_model_output' &&
      error.message.includes('研究问题') && error.message.includes('第 ' + item.page + ' 页'));
  }
});
