import test from 'node:test';
import assert from 'node:assert/strict';
import { geometryFixture } from './fixtures/geometry.mjs';
import { repositoryGraph } from '../server/repository-reading.js';
import { solveDemo } from '../server/interaction-math.js';

test('geometry steps retain their own checked formula and pinned source window', () => {
  const { graph } = geometryFixture('angle');
  assert.equal(solveDemo(graph.geometry, { raw: 259 }).inner, 101);
  const [measure, observe] = graph.nodes;
  assert.notEqual(measure.formula, observe.formula);
  assert.match(measure.snippet, /1297 .*360.0 - value_deg/);
  assert.match(observe.evidence[1].url, /1941cd7db0c6b80773e9f207c7b4d965e99f394a\/eval\/test_agentic_geo_constructer.py#L1070-L1071$/);
  assert.match(observe.snippet, /1071 .*response=result/);
});

test('unavailable sources and rejected mappings preserve independent geometry and prose', () => {
  const { graph, context, proposal } = geometryFixture('area');
  assert.equal(solveDemo(graph.geometry, { w: 4, h: 7 }).surface, 28);
  assert.match(graph.nodes[0].snippet, /49 .*area: unary/);
  assert.equal(geometryFixture('area', true).graph.nodes[0].snippet, undefined);
  assert.equal(graph.nodes[0].formula, 'A = w h');
  assert.equal(geometryFixture('angle', true).graph.nodes[1].evidence.length, 1);
  proposal.steps[0].formula = 'A = w + h';
  proposal.geometry.steps[0].expr = ['unknown', 'w'];
  const partial = repositoryGraph(proposal, 'Area', '', context);
  assert.equal(partial.geometry, undefined);
  assert.equal(partial.nodes[0].formula, undefined);
  assert.equal(partial.nodes[0].operation, graph.nodes[0].operation);
});
